import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  Download,
  HardDrive,
  Headphones,
  Image as ImageIcon,
  Languages,
  Leaf,
  Loader2,
  Mail,
  Play,
  RefreshCw,
  Settings,
  Smartphone,
  Square,
  Sun,
  Trash2,
  Type,
  User,
  Volume2,
  WifiOff,
  X
} from 'lucide-react';
import {
  AppSettings,
  BotanicalCorrection,
  GrassPhoto,
  GrassSpecies,
  Language,
  MonitorHealthState
} from '../types';
import { dbService } from '../services/db';
import {
  IncrementalSyncResult,
  offlineCacheService
} from '../services/offlineCacheService';
import { healthMonitor } from '../services/healthMonitor';
import {
  aiVoicePlayer,
  AiVoicePersona,
  AiVoiceSnapshot,
  VoiceDiagnosticResult
} from '../services/aiVoicePlayer';
import { getOfflineVoiceStats, isStandaloneNativeApp } from '../services/offlineVoiceVault';
import {
  applyFontScale,
  FONT_SCALE_STEPS,
  getSavedFontScale
} from '../utils/fontScale';
import { applySunlightMode, getSavedSunlightMode } from '../utils/sunlightMode';
import { triggerHaptic } from '../services/mobileAppCapabilities';
import { toMarathiNumerals } from '../utils/translationEngine';

interface SettingsViewProps {
  settings: AppSettings;
  allSpecies: GrassSpecies[];
  cachedPhotos: GrassPhoto[];
  currentLang: Language;
  monitorState: MonitorHealthState;
  globalCorrections: BotanicalCorrection[];
  onOfflineDownloadProgress?: (percent: number) => void;
  onOfflineDownloadComplete: () => void;
  onUpdateSettings: (newSettings: AppSettings) => void;
  onSpeciesUpdated: (updatedSpecies: GrassSpecies[]) => void;
  onPhotosUpdated: () => void;
  onOpenTranslator?: () => void;
  onOpenGlossary?: () => void;
  onOpenMonitor?: () => void;
  dataUpdatedAt?: number;
  isSyncingIncremental?: boolean;
  onCheckIncrementalUpdates?: () => Promise<IncrementalSyncResult>;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const VOICE_TONES: Array<{ id: AiVoicePersona; labelMr: string; labelHi: string; labelEn: string }> = [
  { id: 'Kore', labelMr: 'शांत', labelHi: 'शांत', labelEn: 'Warm' },
  { id: 'Puck', labelMr: 'उत्साही', labelHi: 'जीवंत', labelEn: 'Lively' },
  { id: 'Charon', labelMr: 'गंभीर', labelHi: 'गंभीर', labelEn: 'Deep' }
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  allSpecies,
  cachedPhotos,
  currentLang,
  onOfflineDownloadProgress,
  onOfflineDownloadComplete,
  onUpdateSettings,
  onPhotosUpdated,
  onOpenTranslator,
  onOpenGlossary,
  dataUpdatedAt,
  isSyncingIncremental = false,
  onCheckIncrementalUpdates
}) => {
  const isMr = currentLang === 'mr';
  const isHi = currentLang === 'hi';
  const pick = (mr: string, hi: string, en: string) => (isMr ? mr : isHi ? hi : en);
  const fmt = (n: number | string) => (isMr ? toMarathiNumerals(String(n)) : String(n));

  // Observer profile
  const [observerName, setObserverName] = useState(settings.defaultObserverName || '');
  const [savedProfileToast, setSavedProfileToast] = useState(false);

  // Display & Reading
  const [fontScaleState, setFontScaleState] = useState<number>(() => getSavedFontScale());
  const [sunlightOn, setSunlightOn] = useState<boolean>(() => getSavedSunlightMode());

  // Offline & Storage state
  const [offlineOnlyMode, setOfflineOnlyMode] = useState<boolean>(
    () => typeof localStorage !== 'undefined' && localStorage.getItem('offline_only_mode') === 'true'
  );
  const [cachedCount, setCachedCount] = useState<number>(cachedPhotos.length);
  const [cachedBytes, setCachedBytes] = useState<number>(0);
  const [voiceClipCount, setVoiceClipCount] = useState<number>(0);

  // Photo pack download
  const [isDownloadingPack, setIsDownloadingPack] = useState(false);
  const [packProgressPct, setPackProgressPct] = useState<number>(0);
  const [packStatusNote, setPackStatusNote] = useState<string>('');
  const [packDoneMsg, setPackDoneMsg] = useState<string | null>(null);

  // Incremental sync feedback
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  // Voice pack batch download
  const [isDownloadingVoice, setIsDownloadingVoice] = useState(false);
  const [voiceDownloadPct, setVoiceDownloadPct] = useState(0);
  const [voiceDownloadNote, setVoiceDownloadNote] = useState<string | null>(null);

  // Clear cache 2-tap confirm
  const [confirmClearCache, setConfirmClearCache] = useState(false);
  const [isClearingCache, setIsClearingCache] = useState(false);

  // PWA install prompt (web only)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const standaloneApk = isStandaloneNativeApp();

  // AI Voice state + Test Voice diagnostic
  const [voiceSnap, setVoiceSnap] = useState<AiVoiceSnapshot>(() => aiVoicePlayer.getSnapshot());
  const [isTestingVoice, setIsTestingVoice] = useState(false);
  const [voiceTestResult, setVoiceTestResult] = useState<VoiceDiagnosticResult | null>(null);

  useEffect(() => aiVoicePlayer.subscribe(setVoiceSnap), []);

  useEffect(() => {
    setObserverName(settings.defaultObserverName || '');
  }, [settings.defaultObserverName]);

  const refreshStorageStats = async () => {
    try {
      const [photoStats, vStats] = await Promise.all([
        offlineCacheService.getOfflineStats(),
        getOfflineVoiceStats()
      ]);
      setCachedCount(Math.max(photoStats.count, cachedPhotos.length));
      setCachedBytes(photoStats.totalBytes);
      setVoiceClipCount(vStats.totalCount);
    } catch {}
  };

  useEffect(() => {
    void refreshStorageStats();
  }, [cachedPhotos.length]);

  useEffect(() => {
    if (standaloneApk) return;
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, [standaloneApk]);

  // Handlers
  const handleSaveObserver = async () => {
    triggerHaptic(10);
    const updated: AppSettings = { ...settings, defaultObserverName: observerName.trim() };
    await dbService.saveSettings(updated);
    onUpdateSettings(updated);
    setSavedProfileToast(true);
    setTimeout(() => setSavedProfileToast(false), 1800);
  };

  const handleToggleAutoPlay = () => {
    triggerHaptic(10);
    aiVoicePlayer.setAutoPlayEnabled(!voiceSnap.autoPlayEnabled);
  };

  const handleSelectPersona = (persona: AiVoicePersona) => {
    triggerHaptic(10);
    aiVoicePlayer.setVoicePersona(persona);
  };

  const handleTestVoice = async () => {
    triggerHaptic(18);
    if (voiceSnap.activeSpeciesId === '__voice_diagnostic_test__' && voiceSnap.status === 'playing') {
      aiVoicePlayer.stop();
      setIsTestingVoice(false);
      return;
    }
    setIsTestingVoice(true);
    try {
      const res = await aiVoicePlayer.testVoicePipeline(currentLang);
      setVoiceTestResult(res);
      await refreshStorageStats();
    } finally {
      setIsTestingVoice(false);
    }
  };

  const handleDownloadOfflinePack = async () => {
    if (isDownloadingPack) return;
    triggerHaptic(18);
    setPackDoneMsg(null);
    setPackProgressPct(2);
    setPackStatusNote('');
    setIsDownloadingPack(true);
    try {
      const success = await healthMonitor.downloadFullOfflinePackage((pct, text) => {
        setPackProgressPct(pct);
        setPackStatusNote(text || '');
        onOfflineDownloadProgress?.(pct);
      });
      const stats = await offlineCacheService.getOfflineStats().catch(() => null);
      if (stats) {
        setCachedCount(Math.max(stats.count, cachedPhotos.length));
        setCachedBytes(stats.totalBytes);
      }
      await refreshStorageStats();
      if (success) {
        onOfflineDownloadProgress?.(100);
        onOfflineDownloadComplete();
        setPackDoneMsg(
          pick(
            `${fmt(stats?.count ?? cachedCount)} फोटो ऑफलाईन जतन झाले`,
            `${stats?.count ?? cachedCount} फोटो ऑफ़लाइन सहेजे गए`,
            `${stats?.count ?? cachedCount} photos saved offline`
          )
        );
      } else {
        setPackDoneMsg(pick('इंटरनेट तपासा', 'इंटरनेट जांचें', 'Check internet connection'));
      }
    } catch {
      setPackDoneMsg(pick('इंटरनेट तपासा', 'इंटरनेट जांचें', 'Check internet connection'));
    } finally {
      setIsDownloadingPack(false);
    }
  };

  const handleDownloadAllVoice = async () => {
    if (isDownloadingVoice) {
      aiVoicePlayer.cancelBatchVoiceDownload();
      setIsDownloadingVoice(false);
      return;
    }
    triggerHaptic(18);
    setIsDownloadingVoice(true);
    setVoiceDownloadPct(0);
    setVoiceDownloadNote(null);
    try {
      const langs: Language[] = currentLang === 'mr' ? ['mr', 'en'] : [currentLang, 'mr'];
      const uniqueLangs = Array.from(new Set(langs));
      const res = await aiVoicePlayer.downloadAllSpeciesVoiceAudio(
        allSpecies,
        uniqueLangs,
        (info) => {
          setVoiceDownloadPct(info.percent);
          setVoiceDownloadNote(
            `${fmt(info.downloaded + info.alreadySaved)} / ${fmt(info.total)}`
          );
        }
      );
      await refreshStorageStats();
      if (standaloneApk && res.downloaded === 0 && res.alreadySaved >= 0) {
        setVoiceDownloadNote(
          pick(
            `ऑफलाईन डिव्हाइस आवाज सज्ज (${fmt(res.alreadySaved)} स्टुडिओ क्लिप्स)`,
            `ऑफ़लाइन डिवाइस आवाज़ तैयार (${res.alreadySaved} स्टूडियो क्लिप्स)`,
            `Device voice ready (${res.alreadySaved} studio clips)`
          )
        );
      } else {
        setVoiceDownloadNote(
          pick(
            `${fmt(res.downloaded + res.alreadySaved)} ऑडिओ क्लिप्स सज्ज`,
            `${res.downloaded + res.alreadySaved} ऑडियो क्लिप्स तैयार`,
            `${res.downloaded + res.alreadySaved} audio clips ready`
          )
        );
      }
    } finally {
      setIsDownloadingVoice(false);
    }
  };

  const handleSyncUpdates = async () => {
    if (!onCheckIncrementalUpdates || isSyncingIncremental) return;
    triggerHaptic(10);
    setSyncMessage(null);
    try {
      const res = await onCheckIncrementalUpdates();
      setSyncMessage(
        res.updatedSpecies.length > 0
          ? pick(
              `${fmt(res.updatedSpecies.length)} प्रजाती अपडेट झाल्या`,
              `${res.updatedSpecies.length} प्रजातियां अपडेट हुईं`,
              `${res.updatedSpecies.length} species updated`
            )
          : pick('सर्व डेटा अद्ययावत आहे', 'सभी डेटा अद्यतन है', 'Everything is up to date')
      );
      await refreshStorageStats();
    } catch {
      setSyncMessage(pick('सिंक अयशस्वी', 'सिंक विफल', 'Sync failed'));
    }
  };

  const handleToggleOfflineOnly = () => {
    triggerHaptic(10);
    const next = !offlineOnlyMode;
    setOfflineOnlyMode(next);
    try {
      localStorage.setItem('offline_only_mode', String(next));
      window.dispatchEvent(new Event(next ? 'offline' : 'online'));
    } catch {}
  };

  const handleClearCache = async () => {
    if (!confirmClearCache) {
      setConfirmClearCache(true);
      setTimeout(() => setConfirmClearCache(false), 3500);
      return;
    }
    triggerHaptic(18);
    setIsClearingCache(true);
    try {
      await offlineCacheService.clearOfflineCache();
      setConfirmClearCache(false);
      setPackDoneMsg(pick('कॅश साफ झाला', 'कैश साफ़ हो गया', 'Cache cleared'));
      await refreshStorageStats();
      onPhotosUpdated();
    } finally {
      setIsClearingCache(false);
    }
  };

  const handleStepFontScale = (delta: number) => {
    triggerHaptic(10);
    const idx = FONT_SCALE_STEPS.findIndex((p) => Math.abs(p.value - fontScaleState) < 0.04);
    const currentIdx = idx === -1 ? 1 : idx;
    const nextIdx = Math.max(0, Math.min(FONT_SCALE_STEPS.length - 1, currentIdx + delta));
    const nextScale = applyFontScale(FONT_SCALE_STEPS[nextIdx].value);
    setFontScaleState(nextScale);
  };

  const handleToggleSunlight = () => {
    triggerHaptic(10);
    const next = applySunlightMode(!sunlightOn);
    setSunlightOn(next);
  };

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    triggerHaptic(18);
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const storageMb = cachedBytes > 0 ? `${(cachedBytes / (1024 * 1024)).toFixed(1)} MB` : '0 MB';
  const lastSyncLabel = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleDateString(isMr ? 'mr-IN' : isHi ? 'hi-IN' : 'en-IN', {
        day: 'numeric',
        month: 'short'
      })
    : '—';

  const isTestPlaying =
    voiceSnap.activeSpeciesId === '__voice_diagnostic_test__' && voiceSnap.status === 'playing';

  return (
    <div className="max-w-2xl mx-auto space-y-4 pb-8">
      {/* Compact Page Title + 3-Tile Summary Strip */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-xl bg-emerald-500/18 border border-emerald-400/30 flex items-center justify-center">
            <Settings className="w-5 h-5 text-emerald-300" />
          </span>
          <h1 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
            {pick('सेटिंग्स', 'सेटिंग्स', 'Settings')}
          </h1>
        </div>
        <span className="text-xs font-semibold text-emerald-200/70 tabular-nums">
          {pick('सिंक:', 'सिंक:', 'Sync:')} {lastSyncLabel}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        <div className="glass-crystal-dark rounded-2xl p-3 flex flex-col items-center justify-center gap-1 border border-white/10">
          <Leaf className="w-4 h-4 text-emerald-300" />
          <span className="text-base font-extrabold text-white tabular-nums leading-none">
            {fmt(allSpecies.length)}
          </span>
          <span className="text-[11px] font-medium text-emerald-100/70">
            {pick('प्रजाती', 'प्रजातियां', 'Species')}
          </span>
        </div>

        <div className="glass-crystal-dark rounded-2xl p-3 flex flex-col items-center justify-center gap-1 border border-white/10">
          <ImageIcon className="w-4 h-4 text-amber-300" />
          <span className="text-base font-extrabold text-white tabular-nums leading-none">
            {fmt(cachedCount)}
          </span>
          <span className="text-[11px] font-medium text-emerald-100/70">
            {pick('ऑफलाईन फोटो', 'ऑफ़लाइन फोटो', 'Photos')}
          </span>
        </div>

        <div className="glass-crystal-dark rounded-2xl p-3 flex flex-col items-center justify-center gap-1 border border-white/10">
          <Headphones className="w-4 h-4 text-sky-300" />
          <span className="text-base font-extrabold text-white tabular-nums leading-none">
            {fmt(voiceClipCount)}
          </span>
          <span className="text-[11px] font-medium text-emerald-100/70">
            {pick('ऑडिओ क्लिप्स', 'ऑडियो क्लिप्स', 'Voice Clips')}
          </span>
        </div>
      </div>

      {/* SECTION 1: AI Voice Guide */}
      <section className="glass-crystal-dark rounded-2xl border border-white/12 overflow-hidden">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-amber-300 shrink-0" />
            <h2 className="text-sm font-bold text-white">
              {pick('AI आवाज मार्गदर्शक', 'AI आवाज़ गाइड', 'AI Voice Guide')}
            </h2>
          </div>

          <button
            type="button"
            onClick={handleTestVoice}
            disabled={isTestingVoice}
            className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-all active:scale-95 cursor-pointer ${
              isTestPlaying
                ? 'bg-rose-500/85 border-rose-300/50 text-white'
                : 'bg-amber-400 hover:bg-amber-300 border-amber-200/60 text-[#1B1203]'
            }`}
          >
            {isTestingVoice ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : isTestPlaying ? (
              <Square className="w-3 h-3 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            <span>
              {isTestPlaying
                ? pick('थांबवा', 'रोकें', 'Stop')
                : pick('आवाज तपासा', 'आवाज़ जांचें', 'Test Voice')}
            </span>
          </button>
        </div>

        <div className="divide-y divide-white/8">
          {/* Auto-play Toggle */}
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <span className="text-sm font-medium text-emerald-50">
              {pick('स्वयंचलित वाचन', 'ऑटो-प्ले आवाज़', 'Auto-Play Voice')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={voiceSnap.autoPlayEnabled}
              onClick={handleToggleAutoPlay}
              className={`w-12 h-7 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                voiceSnap.autoPlayEnabled ? 'bg-emerald-500' : 'bg-white/20'
              }`}
            >
              <span
                className={`block w-6 h-6 rounded-full bg-white shadow-sm transition-transform ${
                  voiceSnap.autoPlayEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Voice Tone Segmented Control */}
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <span className="text-sm font-medium text-emerald-50 shrink-0">
              {pick('आवाज शैली', 'आवाज़ शैली', 'Voice Tone')}
            </span>
            <div className="grid grid-cols-3 gap-1 bg-black/30 p-1 rounded-xl border border-white/10">
              {VOICE_TONES.map((tone) => {
                const active = voiceSnap.voicePersona === tone.id;
                return (
                  <button
                    key={tone.id}
                    type="button"
                    onClick={() => handleSelectPersona(tone.id)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      active
                        ? 'bg-emerald-500 text-[#051B10] shadow-sm'
                        : 'text-emerald-100/75 hover:text-white'
                    }`}
                  >
                    {pick(tone.labelMr, tone.labelHi, tone.labelEn)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Compact Test Voice Diagnostic Result */}
          {voiceTestResult && (
            <div className="px-4 py-3 bg-black/25 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {voiceTestResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <span className="text-xs font-bold text-white truncate">
                    {voiceTestResult.detail}
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/18 border border-emerald-400/30 text-[10px] font-bold text-emerald-200 shrink-0">
                  {voiceTestResult.statusBadge || voiceTestResult.engineLabel}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span
                  className={`px-2 py-0.5 rounded-md border font-semibold ${
                    voiceTestResult.marathiSupported === false
                      ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                      : 'bg-white/8 border-white/12 text-emerald-100/85'
                  }`}
                >
                  MR: {voiceTestResult.marathiSupported === false ? 'Missing' : 'Ready'}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-white/8 border border-white/12 text-emerald-100/85 font-semibold">
                  EN: {voiceTestResult.englishSupported === false ? 'Fallback' : 'Ready'}
                </span>
              </div>

              {voiceTestResult.warning && (
                <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/35 text-xs text-amber-100 leading-snug">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <span>{voiceTestResult.warning}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* SECTION 2: Download & Storage */}
      <section className="glass-crystal-dark rounded-2xl border border-white/12 overflow-hidden">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-emerald-300 shrink-0" />
            <h2 className="text-sm font-bold text-white">
              {pick('डाउनलोड व स्टोरेज', 'डाउनलोड व स्टोरेज', 'Download & Storage')}
            </h2>
          </div>
          <span className="text-xs font-semibold text-emerald-200/75 tabular-nums">
            {storageMb}
          </span>
        </div>

        <div className="p-4 space-y-3">
          {/* Primary One-Click Offline Pack Download */}
          {isDownloadingPack ? (
            <div className="rounded-xl bg-emerald-500/12 border border-emerald-400/30 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-emerald-100 inline-flex items-center gap-1.5 truncate">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-300 shrink-0" />
                  <span className="truncate">
                    {packStatusNote ||
                      pick('ऑफलाईन पॅक डाउनलोड सुरू...', 'ऑफ़लाइन पैक डाउनलोड जारी...', 'Downloading offline pack...')}
                  </span>
                </span>
                <span className="font-extrabold text-emerald-300 tabular-nums shrink-0">
                  {fmt(packProgressPct)}%
                </span>
              </div>
              <div className="h-2 rounded-full bg-black/40 overflow-hidden">
                <div
                  className="h-full bg-emerald-400 transition-all duration-300"
                  style={{ width: `${packProgressPct}%` }}
                />
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleDownloadOfflinePack}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#051B10] font-extrabold text-sm flex items-center justify-center gap-2 shadow-sm active:scale-[0.99] transition-all cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>{pick('संपूर्ण ऑफलाईन पॅक डाउनलोड करा', 'पूरा ऑफ़लाइन पैक डाउनलोड करें', 'Download Offline Pack')}</span>
            </button>
          )}

          {packDoneMsg && (
            <p className="text-xs font-semibold text-emerald-300 text-center">{packDoneMsg}</p>
          )}

          {/* Secondary Action Grid: Sync Updates + Download AI Voice */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleSyncUpdates}
              disabled={isSyncingIncremental}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-white/8 hover:bg-white/14 border border-white/12 text-xs font-bold text-white flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-emerald-300 shrink-0 ${isSyncingIncremental ? 'animate-spin' : ''}`} />
              <span className="truncate">{pick('अपडेट तपासा', 'अपडेट जांचें', 'Sync Updates')}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadAllVoice}
              className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer ${
                isDownloadingVoice
                  ? 'bg-amber-400/20 border-amber-300/45 text-amber-100'
                  : 'bg-white/8 hover:bg-white/14 border-white/12 text-white'
              }`}
            >
              {isDownloadingVoice ? (
                <Loader2 className="w-3.5 h-3.5 text-amber-300 animate-spin shrink-0" />
              ) : (
                <Headphones className="w-3.5 h-3.5 text-sky-300 shrink-0" />
              )}
              <span className="truncate">
                {isDownloadingVoice
                  ? `${fmt(voiceDownloadPct)}%`
                  : pick('ऑडिओ डाउनलोड', 'ऑडियो डाउनलोड', 'Offline Voice')}
              </span>
            </button>
          </div>

          {(syncMessage || voiceDownloadNote) && (
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] font-semibold text-emerald-200/85">
              {syncMessage && <span>{syncMessage}</span>}
              {voiceDownloadNote && <span>{voiceDownloadNote}</span>}
            </div>
          )}
        </div>

        <div className="divide-y divide-white/8 border-t border-white/10">
          {/* Offline-Only Mode Toggle */}
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <WifiOff className="w-4 h-4 text-sky-300 shrink-0" />
              <span className="text-sm font-medium text-emerald-50 truncate">
                {pick('फक्त ऑफलाईन मोड', 'केवल ऑफ़लाइन मोड', 'Offline-Only Mode')}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={offlineOnlyMode}
              onClick={handleToggleOfflineOnly}
              className={`w-12 h-7 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                offlineOnlyMode ? 'bg-emerald-500' : 'bg-white/20'
              }`}
            >
              <span
                className={`block w-6 h-6 rounded-full bg-white shadow-sm transition-transform ${
                  offlineOnlyMode ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Install Web App (Web browsers only) */}
          {!standaloneApk && installPrompt && (
            <button
              type="button"
              onClick={handleInstallPwa}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/6 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-4 h-4 text-emerald-300 shrink-0" />
                <span className="text-sm font-medium text-emerald-50">
                  {pick('अ‍ॅप इन्स्टॉल करा', 'ऐप इंस्टॉल करें', 'Install App')}
                </span>
              </div>
              <span className="text-xs font-bold text-emerald-300">
                {pick('इन्स्टॉल', 'इंस्टॉल', 'Install')}
              </span>
            </button>
          )}

          {/* Clear Cache Row */}
          <button
            type="button"
            onClick={handleClearCache}
            disabled={isClearingCache}
            className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/6 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <Trash2 className={`w-4 h-4 shrink-0 ${confirmClearCache ? 'text-rose-400' : 'text-emerald-200/70'}`} />
              <span className={`text-sm font-medium ${confirmClearCache ? 'text-rose-300 font-bold' : 'text-emerald-50'}`}>
                {confirmClearCache
                  ? pick('खात्रीसाठी पुन्हा टॅप करा', 'पुष्टि के लिए फिर टैप करें', 'Tap again to clear cache')
                  : pick('ऑफलाईन कॅश साफ करा', 'ऑफ़लाइन कैश साफ़ करें', 'Clear Offline Cache')}
              </span>
            </div>
            {isClearingCache && <Loader2 className="w-4 h-4 animate-spin text-rose-300 shrink-0" />}
          </button>
        </div>
      </section>

      {/* SECTION 3: Display & Reading */}
      <section className="glass-crystal-dark rounded-2xl border border-white/12 overflow-hidden divide-y divide-white/8">
        {/* Text Size Stepper */}
        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Type className="w-4 h-4 text-emerald-300 shrink-0" />
            <span className="text-sm font-medium text-emerald-50 truncate">
              {pick('अक्षर आकार', 'अक्षर आकार', 'Text Size')}
            </span>
          </div>

          <div className="flex items-center gap-1 bg-black/30 p-1 rounded-xl border border-white/10">
            <button
              type="button"
              onClick={() => handleStepFontScale(-1)}
              className="min-w-[36px] min-h-[34px] rounded-lg bg-white/8 hover:bg-white/16 text-xs font-extrabold text-white cursor-pointer"
              aria-label="Decrease text size"
            >
              A−
            </button>
            <span className="min-w-[48px] text-center text-xs font-bold text-emerald-200 tabular-nums">
              {fmt(Math.round(fontScaleState * 100))}%
            </span>
            <button
              type="button"
              onClick={() => handleStepFontScale(1)}
              className="min-w-[36px] min-h-[34px] rounded-lg bg-white/8 hover:bg-white/16 text-xs font-extrabold text-white cursor-pointer"
              aria-label="Increase text size"
            >
              A+
            </button>
          </div>
        </div>

        {/* Sunlight Mode Toggle */}
        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Sun className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="text-sm font-medium text-emerald-50 truncate">
              {pick('सूर्यप्रकाश मोड', 'धूप मोड', 'Sunlight Mode')}
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={sunlightOn}
            onClick={handleToggleSunlight}
            className={`w-12 h-7 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
              sunlightOn ? 'bg-amber-400' : 'bg-white/20'
            }`}
          >
            <span
              className={`block w-6 h-6 rounded-full bg-white shadow-sm transition-transform ${
                sunlightOn ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </section>

      {/* SECTION 4: Observer Profile & Quick Tools */}
      <section className="glass-crystal-dark rounded-2xl border border-white/12 overflow-hidden divide-y divide-white/8">
        <div className="p-4 flex items-center gap-2">
          <User className="w-4 h-4 text-emerald-300 shrink-0" />
          <input
            type="text"
            value={observerName}
            onChange={(e) => setObserverName(e.target.value)}
            placeholder={pick('निरीक्षकाचे नाव', 'पर्यवेक्षक का नाम', 'Observer name')}
            className="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl bg-black/30 border border-white/12 text-sm text-white placeholder:text-emerald-100/45 focus:outline-none focus:border-emerald-400/60"
          />
          <button
            type="button"
            onClick={handleSaveObserver}
            className="min-h-[40px] px-3.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-xs font-bold text-emerald-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            {savedProfileToast ? (
              <Check className="w-3.5 h-3.5 text-emerald-300" />
            ) : (
              <span>{pick('जतन', 'सहेजें', 'Save')}</span>
            )}
          </button>
        </div>

        {(onOpenTranslator || onOpenGlossary) && (
          <div className="grid grid-cols-2 divide-x divide-white/8">
            {onOpenTranslator && (
              <button
                type="button"
                onClick={onOpenTranslator}
                className="min-h-[48px] px-4 py-3 flex items-center justify-center gap-2 text-xs font-bold text-emerald-50 hover:bg-white/6 transition-colors cursor-pointer"
              >
                <Languages className="w-4 h-4 text-emerald-300 shrink-0" />
                <span>{pick('अनुवादक', 'अनुवादक', 'Translator')}</span>
              </button>
            )}
            {onOpenGlossary && (
              <button
                type="button"
                onClick={onOpenGlossary}
                className="min-h-[48px] px-4 py-3 flex items-center justify-center gap-2 text-xs font-bold text-emerald-50 hover:bg-white/6 transition-colors cursor-pointer"
              >
                <BookOpen className="w-4 h-4 text-amber-300 shrink-0" />
                <span>{pick('वनस्पती शब्दकोश', 'वनस्पति शब्दकोश', 'Glossary')}</span>
              </button>
            )}
          </div>
        )}
      </section>

      {/* Clean Centered Settings Footer Attribution */}
      <footer
        data-no-dom-translate="true"
        className="glass-crystal-dark rounded-2xl border border-white/10 px-4 py-5 text-center space-y-2"
      >
        <div className="inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-semibold text-white">
          <Award className="w-4 h-4 text-emerald-300 shrink-0" />
          <span>Compiled and designed by Govind Mendhe</span>
        </div>
        <div>
          <a
            href="mailto:govind.mendhe@gmail.com"
            className="inline-flex items-center justify-center gap-1.5 text-xs font-medium text-emerald-200/85 hover:text-emerald-200 transition-colors"
          >
            <Mail className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
            <span>Contact Email: govind.mendhe@gmail.com</span>
          </a>
        </div>
      </footer>
    </div>
  );
};
