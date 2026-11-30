import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { GrassSpecies, Language } from '../types';
import {
  getOfflineVoiceClip,
  getOfflineVoiceClipRecord,
  getOfflineVoiceStats,
  getVoiceApiBaseUrl,
  hasOfflineVoiceClip,
  isStandaloneNativeApp,
  saveOfflineVoiceClip
} from './offlineVoiceVault';
import { buildDetailedSpeciesVoiceScript } from '../utils/speciesVoiceScript';

export type AiVoicePersona = 'Kore' | 'Puck' | 'Charon';
export type AiVoiceStatus = 'idle' | 'connecting' | 'playing' | 'awaiting_gesture';
export type AiVoiceEngine =
  | 'ai_stream'
  | 'offline_ai_vault'
  | 'native_tts'
  | 'offline_speech'
  | null;
export type VoiceStatusBadge =
  | 'Offline Studio Audio'
  | 'Device Voice'
  | 'Download Audio'
  | null;

export interface AiVoiceSnapshot {
  status: AiVoiceStatus;
  activeSpeciesId: string | null;
  engine: AiVoiceEngine;
  statusBadge: VoiceStatusBadge;
  voicePersona: AiVoicePersona;
  autoPlayEnabled: boolean;
  isCurrentSavedOffline: boolean;
  quotaLimited: boolean;
  errorMessage: string | null;
  voiceWarning: string | null;
}

export interface VoiceDiagnosticResult {
  ok: boolean;
  engineLabel: string;
  statusBadge: VoiceStatusBadge;
  isStandaloneApk: boolean;
  marathiSupported: boolean | null;
  englishSupported: boolean | null;
  savedAudioCount: number;
  detail: string;
  warning?: string;
}

type Listener = (snapshot: AiVoiceSnapshot) => void;

const AUTO_PLAY_KEY = 'pench_auto_voice_guide_v1';
const VOICE_PERSONA_KEY = 'pench_ai_voice_persona_v1';
const PCM_SAMPLE_RATE = 24000;

/**
 * Prepends a valid 44-byte RIFF/WAVE header onto raw 24kHz 16-bit signed LE mono PCM bytes
 * so Android WebView (HTMLAudioElement and AudioContext.decodeAudioData) can decode and play it cleanly.
 */
export function pcmToWavBuffer(
  pcmBytes: Uint8Array,
  sampleRate = PCM_SAMPLE_RATE,
  numChannels = 1,
  bitsPerSample = 16
): ArrayBuffer {
  const evenByteLength = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const wavBuffer = new ArrayBuffer(44 + evenByteLength);
  const view = new DataView(wavBuffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + evenByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (Linear PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, evenByteLength, true);

  new Uint8Array(wavBuffer, 44).set(pcmBytes.subarray(0, evenByteLength));
  return wavBuffer;
}

function getLocaleForLanguage(lang: Language): string {
  if (lang === 'mr') return 'mr-IN';
  if (lang === 'hi') return 'hi-IN';
  return 'en-IN';
}

function buildMissingMarathiVoiceWarning(lang: Language): string {
  if (lang === 'mr') {
    return 'या फोनवर मराठी ऑफलाईन आवाज डेटा इन्स्टॉल नाही. Android Settings → Text-to-speech → Speech Services by Google मधून मराठी भाषा डाउनलोड करा.';
  }
  if (lang === 'hi') {
    return 'इस फ़ोन पर मराठी ऑफ़लाइन वॉइस डेटा इंस्टॉल नहीं है। Android Settings → Text-to-speech → Speech Services by Google से भाषा डाउनलोड करें।';
  }
  return 'Marathi offline voice data is not installed on this device. Open Android Settings → Text-to-speech → Speech Services by Google to install Marathi.';
}

class AiVoicePlayerService {
  private audioCtx: AudioContext | null = null;
  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private activeAudioElement: HTMLAudioElement | null = null;
  private activeBlobUrl: string | null = null;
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
    statusBadge: null,
    voicePersona: this.readSavedPersona(),
    autoPlayEnabled: this.readSavedAutoPlay(),
    isCurrentSavedOffline: false,
    quotaLimited: false,
    errorMessage: null,
    voiceWarning: null
  };

  private readSavedAutoPlay(): boolean {
    try {
      const raw = localStorage.getItem(AUTO_PLAY_KEY);
      if (raw === null) return true;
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
    return hasOfflineVoiceClip(speciesId, lang, this.state.voicePersona || 'Kore');
  }

  /**
   * Pre-fetches and saves a species' HD AI voice clip directly into persistent offline storage:
   * - Android APK: `Directory.Documents/GrassFieldNotebook/ai_audio` (when a remote API base is configured)
   * - Web: IndexedDB (`pench_ai_voice_vault_v1`)
   * Never makes dead relative `/api/*` calls inside a standalone APK.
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

    const apiBase = getVoiceApiBaseUrl();
    if (apiBase === null) {
      // Standalone APK with no remote TTS server configured — skip dead /api/* fetch
      return false;
    }

    const isOfflineOnly =
      typeof localStorage !== 'undefined' && localStorage.getItem('offline_only_mode') === 'true';
    if (
      (typeof navigator !== 'undefined' && (!navigator.onLine || isOfflineOnly)) ||
      Date.now() < this.cloudTtsCooldownUntil
    ) {
      return false;
    }

    try {
      const resp = await fetch(`${apiBase}/api/encyclopedia/speak-stream`, {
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
    const apiBase = getVoiceApiBaseUrl();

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

      if (apiBase === null) {
        // Standalone APK with no remote TTS API server — skip remote fetch cleanly
        failed++;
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
   * Call inside any click / tap handler so AudioContext is unlocked immediately on user gesture,
   * preventing silent WebView playback on Android.
   */
  public unlockAudio(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      if (!this.audioCtx) {
        this.audioCtx = new AudioCtx({ sampleRate: PCM_SAMPLE_RATE });
      }
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
    } catch {
      try {
        this.audioCtx = new AudioCtx();
        if (this.audioCtx.state === 'suspended') {
          void this.audioCtx.resume().catch(() => {});
        }
      } catch {
        return null;
      }
    }
    return this.audioCtx;
  }

  private cleanupAudioElement() {
    if (this.activeAudioElement) {
      try {
        this.activeAudioElement.onended = null;
        this.activeAudioElement.onerror = null;
        this.activeAudioElement.pause();
        this.activeAudioElement.src = '';
      } catch {}
      this.activeAudioElement = null;
    }
    if (this.activeBlobUrl) {
      try {
        URL.revokeObjectURL(this.activeBlobUrl);
      } catch {}
      this.activeBlobUrl = null;
    }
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

    this.cleanupAudioElement();

    this.nextStartTime = 0;
    this.streamFinished = true;

    if (isStandaloneNativeApp()) {
      void TextToSpeech.stop().catch(() => {});
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }

    this.setState({
      status: 'idle',
      activeSpeciesId: null,
      engine: null,
      statusBadge: null,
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
          engine: null,
          statusBadge: null
        });
      }
    };

    source.start(startAt);
  }

  /**
   * Plays raw 24kHz 16-bit mono PCM reliably in Android WebView & desktop browsers:
   * Prepends a 44-byte RIFF WAV header in memory and plays via decoded AudioBuffer or WAV Blob Audio element.
   */
  private async playPcmReliably(
    speciesId: string,
    pcm: Uint8Array,
    ctx: AudioContext | null,
    token: number,
    engine: 'ai_stream' | 'offline_ai_vault'
  ): Promise<boolean> {
    if (token !== this.playbackToken) return false;
    const wavBuffer = pcmToWavBuffer(pcm, PCM_SAMPLE_RATE);

    // Path A: Try Web Audio API decodeAudioData on the valid WAV buffer (instant, gapless)
    if (ctx && ctx.state === 'running') {
      try {
        const decoded = await ctx.decodeAudioData(wavBuffer.slice(0));
        if (token !== this.playbackToken) return false;
        this.streamFinished = true;
        const source = ctx.createBufferSource();
        source.buffer = decoded;
        source.connect(ctx.destination);
        this.activeSources.add(source);
        source.onended = () => {
          this.activeSources.delete(source);
          if (token !== this.playbackToken) return;
          if (this.activeSources.size === 0) {
            this.setState({
              status: 'idle',
              activeSpeciesId: null,
              engine: null,
              statusBadge: null
            });
          }
        };
        this.setState({
          status: 'playing',
          activeSpeciesId: speciesId,
          engine,
          statusBadge: 'Offline Studio Audio',
          isCurrentSavedOffline: true,
          quotaLimited: false,
          errorMessage: null,
          voiceWarning: null
        });
        source.start(0);
        return true;
      } catch {
        // Fall through to WAV Blob HTMLAudioElement
      }
    }

    // Path B: Play valid WAV Blob directly via HTMLAudioElement (bulletproof in Android WebView)
    try {
      this.cleanupAudioElement();
      const wavBlob = new Blob([wavBuffer], { type: 'audio/wav' });
      const blobUrl = URL.createObjectURL(wavBlob);
      this.activeBlobUrl = blobUrl;

      const audio = new Audio(blobUrl);
      audio.preload = 'auto';
      this.activeAudioElement = audio;

      audio.onended = () => {
        if (token === this.playbackToken) {
          this.cleanupAudioElement();
          this.setState({
            status: 'idle',
            activeSpeciesId: null,
            engine: null,
            statusBadge: null
          });
        }
      };
      audio.onerror = () => {
        if (token === this.playbackToken) {
          this.cleanupAudioElement();
        }
      };

      this.setState({
        status: 'playing',
        activeSpeciesId: speciesId,
        engine,
        statusBadge: 'Offline Studio Audio',
        isCurrentSavedOffline: true,
        quotaLimited: false,
        errorMessage: null,
        voiceWarning: null
      });

      await audio.play();
      return true;
    } catch {
      this.cleanupAudioElement();
    }

    // Path C: Manual PCM sample scheduling via AudioContext
    if (ctx) {
      try {
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        this.streamFinished = true;
        this.nextStartTime = ctx.currentTime + 0.03;
        this.setState({
          status: 'playing',
          activeSpeciesId: speciesId,
          engine,
          statusBadge: 'Offline Studio Audio',
          isCurrentSavedOffline: true,
          quotaLimited: false,
          errorMessage: null,
          voiceWarning: null
        });
        const SLICE_BYTES = PCM_SAMPLE_RATE * 2 * 4;
        for (let offset = 0; offset < pcm.byteLength; offset += SLICE_BYTES) {
          const end = Math.min(offset + SLICE_BYTES, pcm.byteLength);
          const evenEnd = offset + ((end - offset) - ((end - offset) % 2));
          if (evenEnd > offset) {
            this.schedulePcmChunk(pcm.subarray(offset, evenEnd), ctx, token);
          }
        }
        return true;
      } catch {
        return false;
      }
    }

    return false;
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

  private normalizeTextForTts(text: string): string[] {
    const smoothText = text
      .replace(/([^\s,;:.!?।/]+)\s*\/\s*([^\s,;:.!?।/]+)/g, '$1')
      .replace(/\s*\/\s*/g, ', ')
      .replace(/\s*[;—·|]\s*/g, ', ')
      .replace(/,\s*,+/g, ', ')
      .trim();

    if (!smoothText) return [];
    return smoothText
      .split(/(?<=[.!?।])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  /**
   * Native Android Offline Text-to-Speech via `@capacitor-community/text-to-speech`.
   * Checks language availability, surfaces clear guidance if Marathi offline data is missing,
   * and speaks sentence-by-sentence cleanly with zero network dependency.
   */
  private async speakViaNativeAndroidTts(
    speciesId: string,
    text: string,
    lang: Language,
    voice: AiVoicePersona,
    token: number
  ): Promise<boolean> {
    const sentences = this.normalizeTextForTts(text);
    if (sentences.length === 0) {
      this.setState({ status: 'idle', activeSpeciesId: null, engine: null, statusBadge: null });
      return false;
    }

    const targetLocale = getLocaleForLanguage(lang);
    let speakLocale = targetLocale;
    let missingLangWarning: string | null = null;

    try {
      const supportCheck = await TextToSpeech.isLanguageSupported({ lang: targetLocale });
      if (!supportCheck.supported) {
        if (lang === 'mr') {
          missingLangWarning = buildMissingMarathiVoiceWarning(lang);
          const hiCheck = await TextToSpeech.isLanguageSupported({ lang: 'hi-IN' }).catch(() => ({ supported: false }));
          if (hiCheck.supported) {
            speakLocale = 'hi-IN';
          } else {
            speakLocale = 'en-IN';
          }
        } else if (lang === 'hi') {
          speakLocale = 'en-IN';
        }
      }
    } catch {
      // Some Android ROMs throw on isLanguageSupported even when speak() works — proceed safely
    }

    if (token !== this.playbackToken) return false;

    const personaPitch = voice === 'Charon' ? 0.88 : voice === 'Puck' ? 1.04 : 0.98;
    const personaRate = voice === 'Charon' ? 0.9 : voice === 'Puck' ? 1.0 : 0.95;

    try {
      await TextToSpeech.stop().catch(() => {});
      if (token !== this.playbackToken) return false;

      this.setState({
        status: 'playing',
        activeSpeciesId: speciesId,
        engine: 'native_tts',
        statusBadge: 'Device Voice',
        isCurrentSavedOffline: false,
        errorMessage: null,
        voiceWarning: missingLangWarning
      });

      for (const sentence of sentences) {
        if (token !== this.playbackToken) return true;
        await TextToSpeech.speak({
          text: sentence,
          lang: speakLocale,
          rate: personaRate,
          pitch: personaPitch,
          volume: 1.0,
          category: 'ambient'
        });
      }

      if (token === this.playbackToken) {
        this.setState({
          status: 'idle',
          activeSpeciesId: null,
          engine: null,
          statusBadge: null
        });
      }
      return true;
    } catch (err: any) {
      if (token !== this.playbackToken) return false;
      const errMsg = String(err?.message || err || '');
      const isMissingLang =
        lang === 'mr' ||
        /lang|locale|missing|not supported|voice/i.test(errMsg);
      this.setState({
        status: 'idle',
        activeSpeciesId: null,
        engine: null,
        statusBadge: null,
        errorMessage: errMsg || 'Native TTS unavailable',
        voiceWarning: isMissingLang && lang === 'mr'
          ? buildMissingMarathiVoiceWarning(lang)
          : missingLangWarning
      });
      return false;
    }
  }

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

      if (/natural|neural|online|wavenet|studio/.test(vName)) score += 65;
      if (/google/.test(vName)) score += 55;
      if (/aarohi|swara|neerja|lekha|aditi|heera|kalpana|raveena|ananya|kavya|female|samantha|enhanced|premium/.test(vName)) {
        score += 40;
      }
      if (v.localService) score += 12;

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
   * Unified device TTS fallback:
   * - On standalone Android APK: uses `@capacitor-community/text-to-speech` natively
   * - On desktop/mobile web browser: uses `window.speechSynthesis`
   */
  private async speakDeviceFallback(
    speciesId: string,
    text: string,
    lang: Language,
    voice: AiVoicePersona,
    token: number
  ): Promise<void> {
    if (isStandaloneNativeApp()) {
      const nativePlayed = await this.speakViaNativeAndroidTts(speciesId, text, lang, voice, token);
      if (nativePlayed || token !== this.playbackToken) return;
    }
    this.speakBrowserSpeechChunked(speciesId, text, lang, voice, token);
  }

  private speakBrowserSpeechChunked(
    speciesId: string,
    text: string,
    lang: Language,
    voice: AiVoicePersona,
    token: number
  ) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      this.setState({
        status: 'idle',
        activeSpeciesId: null,
        engine: null,
        statusBadge: null,
        voiceWarning: lang === 'mr' ? buildMissingMarathiVoiceWarning(lang) : null
      });
      return;
    }

    const startSpeaking = () => {
      if (token !== this.playbackToken) return;
      try {
        window.speechSynthesis.cancel();
        const sentences = this.normalizeTextForTts(text);

        if (sentences.length === 0) {
          this.setState({ status: 'idle', activeSpeciesId: null, engine: null, statusBadge: null });
          return;
        }

        const targetLocale = getLocaleForLanguage(lang);
        const bestVoice = this.pickBestWarmVoice(lang);
        const voicesList = window.speechSynthesis.getVoices?.() || [];
        const hasMarathiVoice = voicesList.some((v) =>
          (v.lang || '').toLowerCase().replace('_', '-').startsWith('mr')
        );

        const personaPitch = voice === 'Charon' ? 0.86 : voice === 'Puck' ? 1.02 : 0.96;
        const personaRate = voice === 'Charon' ? 0.86 : voice === 'Puck' ? 0.96 : 0.92;

        let idx = 0;
        const speakNext = () => {
          if (token !== this.playbackToken) return;
          if (idx >= sentences.length) {
            this.setState({ status: 'idle', activeSpeciesId: null, engine: null, statusBadge: null });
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
              this.setState({ status: 'idle', activeSpeciesId: null, engine: null, statusBadge: null });
              return;
            }
            this.offlinePauseTimer = setTimeout(() => {
              this.offlinePauseTimer = null;
              speakNext();
            }, 120);
          };
          utter.onerror = () => {
            if (token === this.playbackToken) {
              this.setState({ status: 'idle', activeSpeciesId: null, engine: null, statusBadge: null });
            }
          };
          window.speechSynthesis.speak(utter);
        };

        this.setState({
          status: 'playing',
          activeSpeciesId: speciesId,
          engine: 'offline_speech',
          statusBadge: 'Device Voice',
          isCurrentSavedOffline: false,
          errorMessage: null,
          voiceWarning:
            lang === 'mr' && voicesList.length > 0 && !hasMarathiVoice
              ? buildMissingMarathiVoiceWarning(lang)
              : null
        });
        speakNext();
      } catch {
        if (token === this.playbackToken) {
          this.setState({ status: 'idle', activeSpeciesId: null, engine: null, statusBadge: null });
        }
      }
    };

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

  /**
   * Strict Playback Priority:
   *  1) Saved audio file in native folder (`Directory.Documents/GrassFieldNotebook/ai_audio`) or memory cache
   *  2) Pre-bundled studio audio in `public/bundled-media/audio/` (with 44-byte PCM->WAV header conversion)
   *  3) Online studio AI TTS stream (Web server or configured `VITE_API_BASE_URL` — NEVER dead `/api/*` in APK)
   *  4) Native Android Offline TTS (`@capacitor-community/text-to-speech`) in APK mode, or `window.speechSynthesis` on web
   */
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
    const standaloneApk = isStandaloneNativeApp();
    const apiBase = getVoiceApiBaseUrl();

    const ctx = this.unlockAudio();

    // Immediately resume AudioContext on tap gesture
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
    if (memPcm && memPcm.byteLength > 200) {
      if (ctx && ctx.state === 'suspended' && params.isAutoStart && !standaloneApk) {
        this.pendingReplayArgs = { speciesId: params.speciesId, text: cleanText, lang: params.lang, voiceName: voice };
        this.setState({
          status: 'awaiting_gesture',
          activeSpeciesId: params.speciesId,
          engine: 'offline_ai_vault',
          statusBadge: 'Offline Studio Audio',
          isCurrentSavedOffline: true
        });
        this.attachOneTimeGestureResume();
        return;
      }
      const played = await this.playPcmReliably(
        params.speciesId,
        memPcm,
        ctx,
        token,
        'offline_ai_vault'
      );
      if (played || token !== this.playbackToken) return;
    }

    // 2. Check persistent Offline AI Voice Vault:
    //    Priority: GrassFieldNotebook/ai_audio (Android) -> public/bundled-media/audio/ (APK) -> IndexedDB (Web)
    const vaultRecord = await getOfflineVoiceClipRecord(params.speciesId, params.lang, voice);
    if (token !== this.playbackToken) return;
    if (vaultRecord && vaultRecord.bytes.byteLength > 200) {
      if ((vaultRecord.ext === 'wav' || vaultRecord.ext === 'mp3') && vaultRecord.webviewUri) {
        try {
          this.cleanupAudioElement();
          const audio = new Audio(vaultRecord.webviewUri);
          this.activeAudioElement = audio;
          this.setState({
            status: 'playing',
            activeSpeciesId: params.speciesId,
            engine: 'offline_ai_vault',
            statusBadge: 'Offline Studio Audio',
            isCurrentSavedOffline: true,
            quotaLimited: false,
            errorMessage: null,
            voiceWarning: null
          });
          audio.onended = () => {
            if (token === this.playbackToken) {
              this.cleanupAudioElement();
              this.setState({ status: 'idle', activeSpeciesId: null, engine: null, statusBadge: null });
            }
          };
          audio.onerror = () => {
            if (token === this.playbackToken) {
              this.cleanupAudioElement();
              void this.speakDeviceFallback(params.speciesId, cleanText, params.lang, voice, token);
            }
          };
          await audio.play();
          return;
        } catch {
          this.cleanupAudioElement();
        }
      }

      // Raw 24kHz 16-bit mono PCM -> prepend 44-byte WAV header in memory and play cleanly
      this.pcmMemoryCache.set(memKey, vaultRecord.bytes);
      if (ctx && ctx.state === 'suspended' && params.isAutoStart && !standaloneApk) {
        this.pendingReplayArgs = { speciesId: params.speciesId, text: cleanText, lang: params.lang, voiceName: voice };
        this.setState({
          status: 'awaiting_gesture',
          activeSpeciesId: params.speciesId,
          engine: 'offline_ai_vault',
          statusBadge: 'Offline Studio Audio',
          isCurrentSavedOffline: true
        });
        this.attachOneTimeGestureResume();
        return;
      }
      const played = await this.playPcmReliably(
        params.speciesId,
        vaultRecord.bytes,
        ctx,
        token,
        'offline_ai_vault'
      );
      if (played || token !== this.playbackToken) return;
    }

    // 3. Standalone APK without a remote API base, or offline / quota cooldown:
    //    Immediately invoke Native Android Offline TTS (or browser speech) with ZERO dead /api/* requests!
    if (apiBase === null || !isOnline || !ctx || Date.now() < this.cloudTtsCooldownUntil) {
      if (isOnline && apiBase !== null && Date.now() < this.cloudTtsCooldownUntil) {
        this.setState({ quotaLimited: true });
      }
      await this.speakDeviceFallback(params.speciesId, cleanText, params.lang, voice, token);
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
        statusBadge: 'Download Audio',
        isCurrentSavedOffline: false,
        errorMessage: null
      });
      this.attachOneTimeGestureResume();
      return;
    }

    // 4. Online with valid TTS API backend: Stream HD Gemini AI Voice & save permanently to offline storage!
    this.streamFinished = false;
    this.nextStartTime = ctx.currentTime + 0.04;
    this.setState({
      status: 'connecting',
      activeSpeciesId: params.speciesId,
      engine: 'ai_stream',
      statusBadge: 'Download Audio',
      isCurrentSavedOffline: false,
      errorMessage: null,
      voiceWarning: null
    });

    const controller = new AbortController();
    this.abortController = controller;

    try {
      const response = await fetch(`${apiBase}/api/encyclopedia/speak-stream`, {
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
        await this.speakDeviceFallback(params.speciesId, cleanText, params.lang, voice, token);
        return;
      }

      if (!response.ok || !response.body) {
        await this.speakDeviceFallback(params.speciesId, cleanText, params.lang, voice, token);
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
            statusBadge: 'Offline Studio Audio',
            quotaLimited: false,
            errorMessage: null,
            voiceWarning: null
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
        await this.speakDeviceFallback(params.speciesId, cleanText, params.lang, voice, token);
        return;
      }

      // Persist complete HD AI PCM clip to memory AND Native Folder (`GrassFieldNotebook/ai_audio`) or IndexedDB!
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

        void saveOfflineVoiceClip(params.speciesId, params.lang, voice, full, 'pcm').then((saved) => {
          if (saved && token === this.playbackToken) {
            this.setState({ isCurrentSavedOffline: true });
          }
        });
      }

      if (this.activeSources.size === 0) {
        this.setState({ status: 'idle', activeSpeciesId: null, engine: null, statusBadge: null });
      }
    } catch (err: any) {
      if (token !== this.playbackToken) return;
      if (err?.name === 'AbortError') return;
      await this.speakDeviceFallback(params.speciesId, cleanText, params.lang, voice, token);
    }
  }

  /**
   * Diagnostic "Test Voice" runner for SettingsView.
   * Plays a short sample Marathi + English phrase via the active audio pipeline and reports
   * exact engine status and offline Marathi voice readiness.
   */
  public async testVoicePipeline(uiLang: Language = 'mr'): Promise<VoiceDiagnosticResult> {
    this.unlockAudio();
    const standaloneApk = isStandaloneNativeApp();
    const stats = await getOfflineVoiceStats().catch(() => ({
      nativeCount: 0,
      bundledCount: 0,
      idbCount: 0,
      totalCount: 0,
      totalBytes: 0
    }));

    let marathiSupported: boolean | null = null;
    let englishSupported: boolean | null = null;
    let warning: string | undefined;

    if (standaloneApk) {
      try {
        const [mrRes, enRes] = await Promise.all([
          TextToSpeech.isLanguageSupported({ lang: 'mr-IN' }).catch(() => ({ supported: false })),
          TextToSpeech.isLanguageSupported({ lang: 'en-IN' }).catch(() => ({ supported: true }))
        ]);
        marathiSupported = mrRes.supported;
        englishSupported = enRes.supported;
        if (!mrRes.supported) {
          warning = buildMissingMarathiVoiceWarning(uiLang);
        }
      } catch {
        marathiSupported = null;
        englishSupported = null;
      }
    } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const voices = window.speechSynthesis.getVoices?.() || [];
      if (voices.length > 0) {
        marathiSupported = voices.some((v) =>
          (v.lang || '').toLowerCase().replace('_', '-').startsWith('mr')
        );
        englishSupported = voices.some((v) =>
          (v.lang || '').toLowerCase().replace('_', '-').startsWith('en')
        );
        if (!marathiSupported && uiLang === 'mr') {
          warning = buildMissingMarathiVoiceWarning(uiLang);
        }
      }
    }

    // Play a quick Marathi & English test phrase immediately through the active pipeline
    const sampleText =
      uiLang === 'en'
        ? 'Pench Flora voice guide is active. नमस्कार, पेंच वनस्पती आवाज चाचणी यशस्वी.'
        : 'नमस्कार, पेंच वनस्पती आवाज मार्गदर्शक सुरू आहे. Pench Flora voice test active.';

    try {
      await this.speak({
        speciesId: '__voice_diagnostic_test__',
        text: sampleText,
        lang: uiLang,
        voiceName: this.state.voicePersona,
        isAutoStart: false
      });

      const snap = this.getSnapshot();
      const engineLabel =
        snap.engine === 'offline_ai_vault'
          ? 'Offline Studio Audio'
          : snap.engine === 'native_tts'
          ? 'Android Native TTS'
          : snap.engine === 'ai_stream'
          ? 'Cloud Studio Audio'
          : 'Device Voice';

      return {
        ok: true,
        engineLabel,
        statusBadge: snap.statusBadge || (standaloneApk ? 'Device Voice' : 'Offline Studio Audio'),
        isStandaloneApk: standaloneApk,
        marathiSupported,
        englishSupported,
        savedAudioCount: stats.totalCount,
        detail:
          uiLang === 'mr'
            ? `${engineLabel} कार्यरत आहे · जतन क्लिप्स: ${stats.totalCount}`
            : uiLang === 'hi'
            ? `${engineLabel} सक्रिय है · सहेजे क्लिप्स: ${stats.totalCount}`
            : `${engineLabel} active · Saved clips: ${stats.totalCount}`,
        warning: warning || snap.voiceWarning || undefined
      };
    } catch (err: any) {
      return {
        ok: false,
        engineLabel: standaloneApk ? 'Android Native TTS' : 'Device Voice',
        statusBadge: 'Device Voice',
        isStandaloneApk: standaloneApk,
        marathiSupported,
        englishSupported,
        savedAudioCount: stats.totalCount,
        detail: String(err?.message || 'Voice playback failed'),
        warning: warning || buildMissingMarathiVoiceWarning(uiLang)
      };
    }
  }
}

export const aiVoicePlayer = new AiVoicePlayerService();
