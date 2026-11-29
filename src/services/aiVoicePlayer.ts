import { GrassSpecies, Language } from '../types';
import {
  getOfflineVoiceClip,
  getOfflineVoiceClipRecord,
  saveOfflineVoiceClip,
  hasOfflineVoiceClip
} from './offlineVoiceVault';
import { buildDetailedSpeciesVoiceScript } from '../utils/speciesVoiceScript';

export type AiVoicePersona = 'Kore' | 'Puck' | 'Charon';
export type AiVoiceStatus = 'idle' | 'connecting' | 'playing' | 'awaiting_gesture';
export type AiVoiceEngine = 'ai_stream' | 'offline_ai_vault' | 'offline_speech' | null;

export interface AiVoiceSnapshot {
  status: AiVoiceStatus;
  activeSpeciesId: string | null;
  engine: AiVoiceEngine;
  voicePersona: AiVoicePersona;
  autoPlayEnabled: boolean;
  isCurrentSavedOffline: boolean;
  quotaLimited: boolean;
  errorMessage: string | null;
}

type Listener = (snapshot: AiVoiceSnapshot) => void;

const AUTO_PLAY_KEY = 'pench_auto_voice_guide_v1';
const VOICE_PERSONA_KEY = 'pench_ai_voice_persona_v1';
const PCM_SAMPLE_RATE = 24000;

class AiVoicePlayerService {
  private audioCtx: AudioContext | null = null;
  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private activeAudioElement: HTMLAudioElement | null = null;
  private abortController: AbortController | null = null;
  private offlinePauseTimer: ReturnType<typeof setTimeout> | null = null;
  private playbackToken = 0;
  private nextStartTime = 0;
  private streamFinished = false;
  private pcmMemoryCache = new Map<string, Uint8Array>();
  private listeners = new Set<Listener>();
  private pendingReplayArgs: {
    speciesId: string;
    text: string;
    lang: Language;
    voiceName?: AiVoicePersona;
  } | null = null;
  private gestureHookAttached = false;
  private cloudTtsCooldownUntil = 0;
  private batchDownloadCancelled = false;

  private state: AiVoiceSnapshot = {
    status: 'idle',
    activeSpeciesId: null,
    engine: null,
    voicePersona: this.readSavedPersona(),
    autoPlayEnabled: this.readSavedAutoPlay(),
    isCurrentSavedOffline: false,
    quotaLimited: false,
    errorMessage: null
  };

  private readSavedAutoPlay(): boolean {
    try {
      const raw = localStorage.getItem(AUTO_PLAY_KEY);
      if (raw === null) return true; // Enabled automatically by default
      return raw === 'true';
    } catch {
      return true;
    }
  }

  private readSavedPersona(): AiVoicePersona {
    try {
      const raw = localStorage.getItem(VOICE_PERSONA_KEY);
      if (raw === 'Puck' || raw === 'Charon' || raw === 'Kore') return raw;
    } catch {}
    return 'Kore';
  }

  private emit() {
    const snap = { ...this.state };
    this.listeners.forEach((fn) => {
      try {
        fn(snap);
      } catch {}
    });
  }

  private setState(partial: Partial<AiVoiceSnapshot>) {
    this.state = { ...this.state, ...partial };
    this.emit();
  }

  public getSnapshot(): AiVoiceSnapshot {
    return { ...this.state };
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener({ ...this.state });
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setAutoPlayEnabled(enabled: boolean) {
    try {
      localStorage.setItem(AUTO_PLAY_KEY, String(enabled));
    } catch {}
    this.setState({ autoPlayEnabled: enabled });
    if (!enabled) {
      this.stop();
    }
  }

  public setVoicePersona(persona: AiVoicePersona) {
    try {
      localStorage.setItem(VOICE_PERSONA_KEY, persona);
    } catch {}
    this.setState({ voicePersona: persona });
  }

  public async checkOfflineSaved(speciesId: string, lang: Language): Promise<boolean> {
    return hasOfflineVoiceClip(speciesId, lang);
  }

  /**
   * Pre-fetches and saves a species' HD AI voice clip directly into IndexedDB offline vault
   * (called when the user taps "Keep Offline" so HD AI voice works in deep forest with zero signal).
   */
  public async prefetchToOfflineVault(
    speciesId: string,
    text: string,
    lang: Language,
    voiceName?: AiVoicePersona
  ): Promise<boolean> {
    const cleanText = String(text || '').trim();
    if (!cleanText) return false;
    const voice = voiceName || this.state.voicePersona || 'Kore';

    const already = await getOfflineVoiceClip(speciesId, lang, voice);
    if (already && already.byteLength > 200) return true;

    const isOfflineOnly =
      typeof localStorage !== 'undefined' && localStorage.getItem('offline_only_mode') === 'true';
    if (
      (typeof navigator !== 'undefined' && (!navigator.onLine || isOfflineOnly)) ||
      Date.now() < this.cloudTtsCooldownUntil
    ) {
      return false;
    }

    try {
      const resp = await fetch('/api/encyclopedia/speak-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: cleanText,
          lang,
          voiceName: voice,
          cacheId: speciesId
        })
      });
      if (resp.status === 204 || resp.headers.get('X-Voice-Fallback') === 'device') {
        const retrySec = Number(resp.headers.get('X-Retry-After-Sec') || 30);
        this.cloudTtsCooldownUntil = Date.now() + Math.min(Math.max(retrySec, 15), 30) * 1000;
        return false;
      }
      if (!resp.ok) return false;
      const arrBuf = await resp.arrayBuffer();
      if (!arrBuf || arrBuf.byteLength < 200) return false;
      const bytes = new Uint8Array(arrBuf);
      const saved = await saveOfflineVoiceClip(speciesId, lang, voice, bytes, 'pcm');
      if (saved && this.state.activeSpeciesId === speciesId) {
        this.setState({ isCurrentSavedOffline: true });
      }
      return saved;
    } catch {
      return false;
    }
  }

  public cancelBatchVoiceDownload(): void {
    this.batchDownloadCancelled = true;
  }

  /**
   * Batch downloads AI voice audio clips for all species (Marathi / English / Hindi)
   * directly into `Documents/GrassFieldNotebook/ai_audio` (Android) or IndexedDB (Desktop Web)
   * so offline forest playback works with zero internet.
   */
  public async downloadAllSpeciesVoiceAudio(
    speciesList: GrassSpecies[],
    languages: Language[],
    onProgress?: (info: {
      completed: number;
      total: number;
      downloaded: number;
      alreadySaved: number;
      failed: number;
      percent: number;
      currentLabel: string;
      quotaPaused?: boolean;
    }) => void
  ): Promise<{
    completed: number;
    total: number;
    downloaded: number;
    alreadySaved: number;
    failed: number;
    cancelled: boolean;
    quotaPaused: boolean;
  }> {
    this.batchDownloadCancelled = false;
    const voice = this.state.voicePersona || 'Kore';
    const tasks: Array<{ species: GrassSpecies; lang: Language }> = [];
    for (const lang of languages) {
      for (const sp of speciesList) {
        tasks.push({ species: sp, lang });
      }
    }

    const total = tasks.length;
    let completed = 0;
    let downloaded = 0;
    let alreadySaved = 0;
    let failed = 0;
    let quotaPaused = false;

    for (const task of tasks) {
      if (this.batchDownloadCancelled) break;

      const label = `${task.species.marathiName || task.species.englishName} (${task.lang.toUpperCase()})`;
      const exists = await hasOfflineVoiceClip(task.species.id, task.lang, voice);
      if (exists) {
        alreadySaved++;
        completed++;
        onProgress?.({
          completed,
          total,
          downloaded,
          alreadySaved,
          failed,
          percent: Math.round((completed / Math.max(1, total)) * 100),
          currentLabel: label
        });
        continue;
      }

      if (Date.now() < this.cloudTtsCooldownUntil) {
        quotaPaused = true;
        onProgress?.({
          completed,
          total,
          downloaded,
          alreadySaved,
          failed,
          percent: Math.round((completed / Math.max(1, total)) * 100),
          currentLabel: label,
          quotaPaused: true
        });
        break;
      }

      const briefing = buildDetailedSpeciesVoiceScript(task.species, task.lang);
      const ok = await this.prefetchToOfflineVault(task.species.id, briefing.fullScript, task.lang, voice);
      if (ok) {
        downloaded++;
      } else {
        failed++;
        if (Date.now() < this.cloudTtsCooldownUntil) {
          quotaPaused = true;
        }
      }

      completed++;
      onProgress?.({
        completed,
        total,
        downloaded,
        alreadySaved,
        failed,
        percent: Math.round((completed / Math.max(1, total)) * 100),
        currentLabel: label,
        quotaPaused
      });

      if (quotaPaused) break;
      // Gentle spacing between requests to stay well within TTS rate limits
      await new Promise((r) => setTimeout(r, 350));
    }

    return {
      completed,
      total,
      downloaded,
      alreadySaved,
      failed,
      cancelled: this.batchDownloadCancelled,
      quotaPaused
    };
  }

  /**
   * Call inside any click / pointerdown handler so AudioContext is already unlocked
   * before navigating into SpeciesDetail, enabling instant automatic playback.
   */
  public unlockAudio(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.audioCtx) {
      this.audioCtx = new AudioCtx({ sampleRate: PCM_SAMPLE_RATE });
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  public stop() {
    this.playbackToken += 1;
    this.pendingReplayArgs = null;

    if (this.offlinePauseTimer) {
      clearTimeout(this.offlinePauseTimer);
      this.offlinePauseTimer = null;
    }

    if (this.abortController) {
      try {
        this.abortController.abort();
      } catch {}
      this.abortController = null;
    }

    this.activeSources.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {}
    });
    this.activeSources.clear();

    if (this.activeAudioElement) {
      try {
        this.activeAudioElement.onended = null;
        this.activeAudioElement.onerror = null;
        this.activeAudioElement.pause();
        this.activeAudioElement.src = '';
      } catch {}
      this.activeAudioElement = null;
    }

    this.nextStartTime = 0;
    this.streamFinished = true;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }

    this.setState({
      status: 'idle',
      activeSpeciesId: null,
      engine: null,
      errorMessage: null
    });
  }

  private schedulePcmChunk(pcmBytes: Uint8Array, ctx: AudioContext, token: number) {
    if (token !== this.playbackToken) return;
    const sampleCount = Math.floor(pcmBytes.byteLength / 2);
    if (sampleCount <= 0) return;

    const audioBuffer = ctx.createBuffer(1, sampleCount, PCM_SAMPLE_RATE);
    const channelData = audioBuffer.getChannelData(0);
    const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, sampleCount * 2);

    for (let i = 0; i < sampleCount; i++) {
      channelData[i] = view.getInt16(i * 2, true) / 32768;
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextStartTime);
    this.nextStartTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      if (token !== this.playbackToken) return;
      if (this.streamFinished && this.activeSources.size === 0) {
        this.setState({
          status: 'idle',
          activeSpeciesId: null,
          engine: null
        });
      }
    };

    source.start(startAt);
  }

  private playCachedPcm(
    speciesId: string,
    pcm: Uint8Array,
    ctx: AudioContext,
    token: number,
    engine: 'ai_stream' | 'offline_ai_vault'
  ) {
    this.streamFinished = true;
    this.nextStartTime = ctx.currentTime + 0.03;
    this.setState({
      status: 'playing',
      activeSpeciesId: speciesId,
      engine,
      isCurrentSavedOffline: true,
      quotaLimited: false,
      errorMessage: null
    });
    // Schedule in clean ~4-second slices so stop/pause is instant and smooth on mobile
    const SLICE_BYTES = PCM_SAMPLE_RATE * 2 * 4;
    for (let offset = 0; offset < pcm.byteLength; offset += SLICE_BYTES) {
      const end = Math.min(offset + SLICE_BYTES, pcm.byteLength);
      const evenEnd = offset + ((end - offset) - ((end - offset) % 2));
      if (evenEnd > offset) {
        this.schedulePcmChunk(pcm.subarray(offset, evenEnd), ctx, token);
      }
    }
  }

  private attachOneTimeGestureResume() {
    if (this.gestureHookAttached || typeof window === 'undefined') return;
    this.gestureHookAttached = true;

    const resumeHandler = () => {
      this.gestureHookAttached = false;
      window.removeEventListener('pointerdown', resumeHandler, true);
      window.removeEventListener('keydown', resumeHandler, true);
      const pending = this.pendingReplayArgs;
      this.pendingReplayArgs = null;
      this.unlockAudio();
      if (pending && this.state.status === 'awaiting_gesture') {
        void this.speak(pending);
      }
    };

    window.addEventListener('pointerdown', resumeHandler, { capture: true, once: true });
    window.addEventListener('keydown', resumeHandler, { capture: true, once: true });
  }

  /**
   * Scores available browser/OS voices to pick the warmest, smoothest Indian voice
   * (Google / Neural / Natural / Enhanced) matching Madhuca longifolia's soothing documentary
   * sound toning, while strongly avoiding harsh mechanical voices (eSpeak / Festival / Compact).
   */
  private pickBestWarmVoice(lang: Language): SpeechSynthesisVoice | null {
    const voices = window.speechSynthesis.getVoices?.() || [];
    if (voices.length === 0) return null;

    const targetLocale = lang === 'mr' ? 'mr-in' : lang === 'hi' ? 'hi-in' : 'en-in';
    let best: SpeechSynthesisVoice | null = null;
    let bestScore = -999;

    for (const v of voices) {
      const vLang = (v.lang || '').toLowerCase().replace('_', '-');
      const vName = (v.name || '').toLowerCase();
      let score = 0;

      if (vLang === targetLocale) score += 120;
      else if (vLang.startsWith(`${lang}-`) || vLang === lang) score += 95;
      else if (lang === 'mr' && (vLang === 'hi-in' || vLang.startsWith('hi'))) score += 78;
      else if (lang === 'en' && vLang.startsWith('en')) score += 65;
      else if (vLang.includes('-in')) score += 35;
      else continue;

      // Prefer warm, natural, neural voices (matching Kore documentary timbre)
      if (/natural|neural|online|wavenet|studio/.test(vName)) score += 65;
      if (/google/.test(vName)) score += 55;
      if (/aarohi|swara|neerja|lekha|aditi|heera|kalpana|raveena|ananya|kavya|female|samantha|enhanced|premium/.test(vName)) {
        score += 40;
      }
      if (v.localService) score += 12;

      // Strongly penalize harsh/metallic robotic synthesizers
      if (/espeak|festival|eloquence|compact|mbrola|speech\s*dispatcher|pico/.test(vName)) {
        score -= 100;
      }

      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }

    return best;
  }

  /**
   * 100% Offline On-Device Speech Synthesizer tuned to the exact calm, warm documentary
   * sound toning of Madhuca longifolia across all species, with warm neural voice scoring,
   * measured unhurried cadence, and gentle breathing pauses between sentences.
   */
  private speakOfflineChunked(
    speciesId: string,
    text: string,
    lang: Language,
    voice: AiVoicePersona,
    token: number
  ) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      this.setState({ status: 'idle', activeSpeciesId: null, engine: null });
      return;
    }

    const startSpeaking = () => {
      if (token !== this.playbackToken) return;
      try {
        window.speechSynthesis.cancel();
        // Smooth out any slashes/semicolons so on-device voice glides warmly like Madhuca
        const smoothText = text
          .replace(/([^\s,;:.!?।/]+)\s*\/\s*([^\s,;:.!?।/]+)/g, '$1')
          .replace(/\s*\/\s*/g, ', ')
          .replace(/\s*[;—·|]\s*/g, ', ')
          .replace(/,\s*,+/g, ', ')
          .trim();

        const sentences = smoothText
          .split(/(?<=[.!?।])\s+/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0);

        if (sentences.length === 0) {
          this.setState({ status: 'idle', activeSpeciesId: null, engine: null });
          return;
        }

        const targetLocale = lang === 'mr' ? 'mr-IN' : lang === 'hi' ? 'hi-IN' : 'en-IN';
        const bestVoice = this.pickBestWarmVoice(lang);

        // Unified warm calm documentary sound toning (Kore = Madhuca warm resonant baseline)
        const personaPitch = voice === 'Charon' ? 0.86 : voice === 'Puck' ? 1.02 : 0.96;
        const personaRate = voice === 'Charon' ? 0.86 : voice === 'Puck' ? 0.96 : 0.89;

        let idx = 0;
        const speakNext = () => {
          if (token !== this.playbackToken) return;
          if (idx >= sentences.length) {
            this.setState({ status: 'idle', activeSpeciesId: null, engine: null });
            return;
          }
          const utter = new SpeechSynthesisUtterance(sentences[idx]);
          utter.lang = bestVoice?.lang || targetLocale;
          utter.rate = personaRate;
          utter.pitch = personaPitch;
          utter.volume = 0.96;
          if (bestVoice) utter.voice = bestVoice;
          utter.onend = () => {
            if (token !== this.playbackToken) return;
            idx += 1;
            if (idx >= sentences.length) {
              this.setState({ status: 'idle', activeSpeciesId: null, engine: null });
              return;
            }
            // Gentle 140ms documentary breath pause between sentences
            this.offlinePauseTimer = setTimeout(() => {
              this.offlinePauseTimer = null;
              speakNext();
            }, 140);
          };
          utter.onerror = () => {
            if (token === this.playbackToken) {
              this.setState({ status: 'idle', activeSpeciesId: null, engine: null });
            }
          };
          window.speechSynthesis.speak(utter);
        };

        this.setState({
          status: 'playing',
          activeSpeciesId: speciesId,
          engine: 'offline_speech',
          isCurrentSavedOffline: false,
          errorMessage: null
        });
        speakNext();
      } catch {
        if (token === this.playbackToken) {
          this.setState({ status: 'idle', activeSpeciesId: null, engine: null });
        }
      }
    };

    // Wait briefly if browser voice list hasn't hydrated yet on cold boot
    const existingVoices = window.speechSynthesis.getVoices?.() || [];
    if (existingVoices.length > 0) {
      startSpeaking();
    } else {
      let fired = false;
      const go = () => {
        if (fired) return;
        fired = true;
        window.speechSynthesis.removeEventListener?.('voiceschanged', go);
        startSpeaking();
      };
      window.speechSynthesis.addEventListener?.('voiceschanged', go);
      this.offlinePauseTimer = setTimeout(() => {
        this.offlinePauseTimer = null;
        go();
      }, 180);
    }
  }

  public async speak(params: {
    speciesId: string;
    text: string;
    lang: Language;
    voiceName?: AiVoicePersona;
    isAutoStart?: boolean;
  }): Promise<void> {
    const cleanText = String(params.text || '').trim();
    if (!cleanText) return;

    this.stop();
    const token = this.playbackToken;
    const voice = params.voiceName || this.state.voicePersona || 'Kore';

    const isOfflineOnly =
      typeof localStorage !== 'undefined' && localStorage.getItem('offline_only_mode') === 'true';
    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine && !isOfflineOnly : false;

    const ctx = this.unlockAudio();

    // Try resuming AudioContext (succeeds immediately when triggered via card tap or button click)
    if (ctx && ctx.state === 'suspended') {
      try {
        await Promise.race([
          ctx.resume(),
          new Promise((resolve) => setTimeout(resolve, 180))
        ]);
      } catch {}
    }
    if (token !== this.playbackToken) return;

    // 1. Check fast in-memory PCM cache first (0ms offline & online!)
    const memKey = `${params.speciesId}_${params.lang}_${voice}_${cleanText.slice(0, 60)}`;
    const memPcm = this.pcmMemoryCache.get(memKey);
    if (ctx && memPcm && memPcm.byteLength > 200) {
      if (ctx.state === 'suspended' && params.isAutoStart) {
        this.pendingReplayArgs = { speciesId: params.speciesId, text: cleanText, lang: params.lang, voiceName: voice };
        this.setState({ status: 'awaiting_gesture', activeSpeciesId: params.speciesId, engine: 'offline_ai_vault', isCurrentSavedOffline: true });
        this.attachOneTimeGestureResume();
        return;
      }
      this.playCachedPcm(params.speciesId, memPcm, ctx, token, isOnline ? 'ai_stream' : 'offline_ai_vault');
      return;
    }

    // 2. Check persistent Offline AI Voice Vault:
    //    Priority: GrassFieldNotebook/ai_audio (Android) -> public/bundled-media/audio/ (APK) -> IndexedDB (Web)
    const vaultRecord = await getOfflineVoiceClipRecord(params.speciesId, params.lang, voice);
    if (token !== this.playbackToken) return;
    if (vaultRecord && vaultRecord.bytes.byteLength > 200) {
      if ((vaultRecord.ext === 'wav' || vaultRecord.ext === 'mp3') && vaultRecord.webviewUri) {
        try {
          const audio = new Audio(vaultRecord.webviewUri);
          this.activeAudioElement = audio;
          this.setState({
            status: 'playing',
            activeSpeciesId: params.speciesId,
            engine: 'offline_ai_vault',
            isCurrentSavedOffline: true,
            quotaLimited: false,
            errorMessage: null
          });
          audio.onended = () => {
            if (token === this.playbackToken) {
              this.activeAudioElement = null;
              this.setState({ status: 'idle', activeSpeciesId: null, engine: null });
            }
          };
          audio.onerror = () => {
            if (token === this.playbackToken) {
              this.activeAudioElement = null;
              this.speakOfflineChunked(params.speciesId, cleanText, params.lang, voice, token);
            }
          };
          await audio.play();
          return;
        } catch {
          this.activeAudioElement = null;
        }
      }

      if (ctx) {
        this.pcmMemoryCache.set(memKey, vaultRecord.bytes);
        if (ctx.state === 'suspended' && params.isAutoStart) {
          this.pendingReplayArgs = { speciesId: params.speciesId, text: cleanText, lang: params.lang, voiceName: voice };
          this.setState({ status: 'awaiting_gesture', activeSpeciesId: params.speciesId, engine: 'offline_ai_vault', isCurrentSavedOffline: true });
          this.attachOneTimeGestureResume();
          return;
        }
        this.playCachedPcm(params.speciesId, vaultRecord.bytes, ctx, token, 'offline_ai_vault');
        return;
      }
    }

    // 3. If offline or cloud TTS is in quota cooldown, speak instantaneously via On-Device Voice Engine!
    if (!isOnline || !ctx || Date.now() < this.cloudTtsCooldownUntil) {
      if (isOnline && Date.now() < this.cloudTtsCooldownUntil) {
        this.setState({ quotaLimited: true });
      }
      this.speakOfflineChunked(params.speciesId, cleanText, params.lang, voice, token);
      return;
    }

    // If browser strictly blocked autoplay on cold refresh, queue instant resume on first touch
    if (ctx.state === 'suspended' && params.isAutoStart) {
      this.pendingReplayArgs = {
        speciesId: params.speciesId,
        text: cleanText,
        lang: params.lang,
        voiceName: voice
      };
      this.setState({
        status: 'awaiting_gesture',
        activeSpeciesId: params.speciesId,
        engine: 'ai_stream',
        isCurrentSavedOffline: false,
        errorMessage: null
      });
      this.attachOneTimeGestureResume();
      return;
    }

    // 4. Online: Stream HD Gemini AI Voice progressively (plays within ~0.5s AND saves automatically to Offline Vault!)
    this.streamFinished = false;
    this.nextStartTime = ctx.currentTime + 0.04;
    this.setState({
      status: 'connecting',
      activeSpeciesId: params.speciesId,
      engine: 'ai_stream',
      isCurrentSavedOffline: false,
      errorMessage: null
    });

    const controller = new AbortController();
    this.abortController = controller;

    try {
      const response = await fetch('/api/encyclopedia/speak-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: cleanText,
          lang: params.lang,
          voiceName: voice,
          cacheId: params.speciesId
        }),
        signal: controller.signal
      });

      if (token !== this.playbackToken) return;

      if (
        response.status === 204 ||
        response.status === 429 ||
        response.headers.get('X-Voice-Fallback') === 'device'
      ) {
        const retrySec = Number(response.headers.get('X-Retry-After-Sec') || 30);
        this.cloudTtsCooldownUntil = Date.now() + Math.min(Math.max(retrySec, 15), 30) * 1000;
        this.setState({ quotaLimited: true });
        this.speakOfflineChunked(params.speciesId, cleanText, params.lang, voice, token);
        return;
      }

      if (!response.ok || !response.body) {
        this.speakOfflineChunked(params.speciesId, cleanText, params.lang, voice, token);
        return;
      }

      const reader = response.body.getReader();
      const collectedChunks: Uint8Array[] = [];
      let carryByte: number | null = null;
      let startedPlayback = false;
      let pendingBuffer: Uint8Array = new Uint8Array(0);
      const MIN_PLAY_BYTES = 9600;

      const appendBytes = (a: Uint8Array, b: Uint8Array): Uint8Array => {
        const out = new Uint8Array(a.byteLength + b.byteLength);
        out.set(a, 0);
        out.set(b, a.byteLength);
        return out;
      };

      const flushPlayable = (force: boolean) => {
        if (pendingBuffer.byteLength < 2) return;
        if (!force && pendingBuffer.byteLength < MIN_PLAY_BYTES) return;
        const evenLen = pendingBuffer.byteLength - (pendingBuffer.byteLength % 2);
        const toPlay = pendingBuffer.slice(0, evenLen);
        pendingBuffer = pendingBuffer.slice(evenLen);

        if (!startedPlayback) {
          startedPlayback = true;
          this.nextStartTime = Math.max(ctx.currentTime + 0.03, this.nextStartTime);
          this.setState({
            status: 'playing',
            activeSpeciesId: params.speciesId,
            engine: 'ai_stream',
            quotaLimited: false,
            errorMessage: null
          });
        }
        this.schedulePcmChunk(toPlay, ctx, token);
      };

      while (true) {
        const { done, value } = await reader.read();
        if (token !== this.playbackToken) {
          try {
            reader.cancel();
          } catch {}
          return;
        }
        if (done) break;
        if (value && value.byteLength > 0) {
          let chunk: Uint8Array = value;
          if (carryByte !== null) {
            const merged = new Uint8Array(chunk.byteLength + 1);
            merged[0] = carryByte;
            merged.set(chunk, 1);
            chunk = merged;
            carryByte = null;
          }
          if (chunk.byteLength % 2 === 1) {
            carryByte = chunk[chunk.byteLength - 1];
            chunk = chunk.slice(0, chunk.byteLength - 1);
          }
          if (chunk.byteLength > 0) {
            collectedChunks.push(chunk);
            pendingBuffer = appendBytes(pendingBuffer, chunk);
            flushPlayable(false);
          }
        }
      }

      if (token !== this.playbackToken) return;
      flushPlayable(true);
      this.streamFinished = true;

      if (!startedPlayback) {
        this.speakOfflineChunked(params.speciesId, cleanText, params.lang, voice, token);
        return;
      }

      // Persist complete HD AI PCM clip to memory AND IndexedDB Offline Voice Vault!
      const totalBytes = collectedChunks.reduce((sum, c) => sum + c.byteLength, 0);
      if (totalBytes > 200 && totalBytes < 12 * 1024 * 1024) {
        const full = new Uint8Array(totalBytes);
        let offset = 0;
        for (const c of collectedChunks) {
          full.set(c, offset);
          offset += c.byteLength;
        }
        if (this.pcmMemoryCache.size >= 20) {
          const firstKey = this.pcmMemoryCache.keys().next().value;
          if (firstKey) this.pcmMemoryCache.delete(firstKey);
        }
        this.pcmMemoryCache.set(memKey, full);

        // Save permanently in IndexedDB so Airplane Mode plays the exact same HD AI Voice!
        void saveOfflineVoiceClip(params.speciesId, params.lang, voice, full).then((saved) => {
          if (saved && token === this.playbackToken) {
            this.setState({ isCurrentSavedOffline: true });
          }
        });
      }

      if (this.activeSources.size === 0) {
        this.setState({ status: 'idle', activeSpeciesId: null, engine: null });
      }
    } catch (err: any) {
      if (token !== this.playbackToken) return;
      if (err?.name === 'AbortError') return;
      this.speakOfflineChunked(params.speciesId, cleanText, params.lang, voice, token);
    }
  }
}

export const aiVoicePlayer = new AiVoicePlayerService();
