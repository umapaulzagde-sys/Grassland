import React, { useState, useEffect } from 'react';
import {
  Download,
  Mic,
  ShieldCheck,
  BookOpen,
  CheckCircle2,
  Database,
  Globe,
  Loader2,
  Trash2,
  Wifi,
  WifiOff,
  HardDrive,
  Languages,
  RefreshCw,
  CalendarCheck,
  Activity,
  Terminal,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  MapPin,
  Trees,
  Sprout,
  Sun,
  Waves,
  UserCheck,
  ChevronRight,
  Mail,
  Award,
  FolderOpen,
  FolderCheck,
  Share2,
  FileText,
  Smartphone,
  X,
  Type,
  Minus,
  Plus,
  Eye,
  Volume2,
  VolumeX,
  Square
} from 'lucide-react';
import { AppSettings, Language, GrassSpecies, GrassPhoto, MonitorHealthState, BotanicalCorrection } from '../types';
import { healthMonitor } from '../services/healthMonitor';
import { dbService } from '../services/db';
import {
  offlineCacheService,
  OFFLINE_READY_FLAG_KEY,
  OfflineStorageStats,
  IncrementalSyncResult,
  SwCacheDiagnosticReport
} from '../services/offlineCacheService';
import {
  isAllSpeciesEncyclopediaOfflineReady,
  clearAllSpeciesEncyclopediaOfflineReady
} from '../services/encyclopediaCache';
import { syncFirestoreNetworkState } from '../services/firebase';
import { t } from '../utils/strings';
import { toMarathiNumerals } from '../utils/translationEngine';
import { PWAInstallButton } from './PWAInstallButton';
import {
  AppFolderStatus,
  APP_PACKAGE_ID,
  APP_VERSION,
  getWorkspaceFolderStatus,
  initializeAppWorkspace,
  exportWorkspaceBackupFile,
  triggerHaptic
} from '../services/mobileAppCapabilities';
import { FONT_SCALE_STEPS, getSavedFontScale, applyFontScale } from '../utils/fontScale';
import { getSavedSunlightMode, applySunlightMode, SUNLIGHT_MODE_EVENT } from '../utils/sunlightMode';
import { aiVoicePlayer, AiVoicePersona, AiVoiceSnapshot } from '../services/aiVoicePlayer';

interface SettingsViewProps {
  settings: AppSettings;
  allSpecies: GrassSpecies[];
  cachedPhotos: GrassPhoto[];
  currentLang: Language;
  onUpdateSettings: (newSettings: AppSettings) => void;
  onOpenGlossary: () => void;
  onOpenMonitor: () => void;
  monitorState?: MonitorHealthState;
  globalCorrections?: BotanicalCorrection[];
  onOpenDownloadModal?: () => void;
  onOfflineDownloadProgress?: (pct: number) => void;
  onOfflineDownloadComplete?: () => void;
  onSpeciesUpdated?: (updatedList: GrassSpecies[]) => void;
  onPhotosUpdated?: () => void;
  onOpenTranslator?: () => void;
  dataUpdatedAt?: number;
  isSyncingIncremental?: boolean;
  onCheckIncrementalUpdates?: () => Promise<IncrementalSyncResult>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  allSpecies,
  cachedPhotos,
  currentLang,
  onUpdateSettings,
  onOpenGlossary,
  onOpenMonitor,
  monitorState,
  globalCorrections,
  onOfflineDownloadProgress,
  onOfflineDownloadComplete,
  onSpeciesUpdated,
  onPhotosUpdated,
  onOpenTranslator,
  dataUpdatedAt = 0,
  isSyncingIncremental = false,
  onCheckIncrementalUpdates
}) => {
  const [userState, setUserState] = useState<string>(settings.userState || 'Maharashtra');
  const [userDistrict, setUserDistrict] = useState<string>(settings.userDistrict || 'नागपूर (पेंच व्याघ्र प्रकल्प)');
  const [offlineOnlyMode, setOfflineOnlyMode] = useState<boolean>(() => {
    return localStorage.getItem('offline_only_mode') === 'true';
  });
  const [confirmClearCache, setConfirmClearCache] = useState(false);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [clearCacheMessage, setClearCacheMessage] = useState('');

  const toggleOfflineMode = () => {
    const next = !offlineOnlyMode;
    setOfflineOnlyMode(next);
    localStorage.setItem('offline_only_mode', String(next));
    syncFirestoreNetworkState();
    window.dispatchEvent(new Event('offline-only-mode-changed'));
  };

  const [observerName, setObserverName] = useState(settings.defaultObserverName || '');

  // One-click full offline download ("सर्व प्रजाती फोटो + कथा ऑफलाईन जतन") state
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState(0);
  const [downloadStatusText, setDownloadStatusText] = useState('');
  const [downloadCompleteMsg, setDownloadCompleteMsg] = useState('');
  const [downloadErrorMsg, setDownloadErrorMsg] = useState('');
  const [allStoriesOfflineReady, setAllStoriesOfflineReady] = useState<boolean>(() =>
    isAllSpeciesEncyclopediaOfflineReady()
  );

  const [deltaSyncFeedback, setDeltaSyncFeedback] = useState<string>('');
  const [cacheStats, setCacheStats] = useState<OfflineStorageStats | null>(null);

  const [savedSuccessMsg, setSavedSuccessMsg] = useState(false);
  const [blobStats, setBlobStats] = useState<{ count: number; totalBytes: number }>({ count: 0, totalBytes: 0 });

  // Service Worker Cache Health Check Diagnostic State (hidden behind collapsible Advanced drawer)
  const [showAdvancedDiagnostics, setShowAdvancedDiagnostics] = useState(false);
  const [isCheckingSwCaches, setIsCheckingSwCaches] = useState(false);
  const [swDiagnosticReport, setSwDiagnosticReport] = useState<SwCacheDiagnosticReport | null>(null);
  const [swDiagnosticLogs, setSwDiagnosticLogs] = useState<string[]>([]);
  const [copiedDiagLogs, setCopiedDiagLogs] = useState(false);

  // Accessible Font Size Scale + High-Glare Outdoor Sunlight Field Mode
  const [fontScale, setFontScale] = useState<number>(() => getSavedFontScale());
  const [sunlightMode, setSunlightMode] = useState<boolean>(() => getSavedSunlightMode());

  // AI Voice Guide ("ऐका आणि शिका · एआय आवाजाद्वारे मार्गदर्शन") Settings State
  const [voiceSnap, setVoiceSnap] = useState<AiVoiceSnapshot>(() => aiVoicePlayer.getSnapshot());
  useEffect(() => aiVoicePlayer.subscribe(setVoiceSnap), []);

  const isVoiceSampleActive =
    voiceSnap.activeSpeciesId === 'settings_voice_preview' &&
    (voiceSnap.status === 'playing' || voiceSnap.status === 'connecting');

  const handleToggleVoiceSample = (overridePersona?: AiVoicePersona) => {
    const persona = overridePersona || voiceSnap.voicePersona;
    if (!overridePersona && isVoiceSampleActive) {
      aiVoicePlayer.stop();
      return;
    }
    aiVoicePlayer.unlockAudio();
    const sampleText =
      currentLang === 'mr'
        ? 'नमस्कार! पेंच वनस्पती व गवत क्षेत्रीय अ‍ॅटलासमध्ये आपले स्वागत आहे. हा तुमचा निवडलेला एआय आवाज मार्गदर्शक आहे.'
        : currentLang === 'hi'
        ? 'नमस्कार! पेंच वनस्पति व घास क्षेत्रीय एटलस में आपका स्वागत है। यह आपका चुना हुआ एआई आवाज़ मार्गदर्शक है।'
        : 'Welcome to Pench Flora and Grassland Field Atlas. This is your selected AI voice guide.';
    void aiVoicePlayer.speak({
      speciesId: 'settings_voice_preview',
      text: sampleText,
      lang: currentLang,
      voiceName: persona,
      isAutoStart: false
    });
  };

  useEffect(() => {
    const onSunChange = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      setSunlightMode(typeof detail === 'boolean' ? detail : getSavedSunlightMode());
    };
    window.addEventListener(SUNLIGHT_MODE_EVENT, onSunChange);
    return () => window.removeEventListener(SUNLIGHT_MODE_EVENT, onSunChange);
  }, []);

  const handleToggleSunlightMode = () => {
    const next = applySunlightMode(!sunlightMode);
    setSunlightMode(next);
    triggerHaptic(10);
  };

  const handleSetFontScale = (nextScale: number) => {
    const applied = applyFontScale(nextScale);
    setFontScale(applied);
    triggerHaptic(8);
  };

  const handleStepFontScale = (delta: number) => {
    const next = Math.round((fontScale + delta) * 100) / 100;
    handleSetFontScale(next);
  };

  // Mobile App Folder (PenchFloraAtlas/) & Play Store Readiness State
  const [folderStatus, setFolderStatus] = useState<AppFolderStatus | null>(null);
  const [isVerifyingFolder, setIsVerifyingFolder] = useState(false);
  const [isExportingBackup, setIsExportingBackup] = useState(false);
  const [folderActionFeedback, setFolderActionFeedback] = useState('');
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [copiedPrivacyUrl, setCopiedPrivacyUrl] = useState(false);

  const handleVerifyAppFolder = async () => {
    setIsVerifyingFolder(true);
    setFolderActionFeedback('');
    triggerHaptic(10);
    try {
      const updated = await initializeAppWorkspace(allSpecies.length);
      setFolderStatus(updated);
      setFolderActionFeedback(
        currentLang === 'mr'
          ? `✓ ${updated.rootFolderName}/ फोल्डर (${updated.subfolders.length} उप-फोल्डर्स) सत्यापित व सुरक्षित आहे.`
          : currentLang === 'hi'
          ? `✓ ${updated.rootFolderName}/ फ़ोल्डर (${updated.subfolders.length} उप-फ़ोल्डर) सत्यापित व सुरक्षित है।`
          : `✓ ${updated.rootFolderName}/ workspace (${updated.subfolders.length} subfolders) verified & ready.`
      );
    } catch {
      setFolderActionFeedback(
        currentLang === 'mr'
          ? 'फोल्डर तपासणी पूर्ण झाली.'
          : 'Workspace check completed.'
      );
    } finally {
      setIsVerifyingFolder(false);
    }
  };

  const handleExportFolderBackup = async () => {
    setIsExportingBackup(true);
    setFolderActionFeedback('');
    triggerHaptic(12);
    try {
      const result = await exportWorkspaceBackupFile({
        appName: 'Pench Flora & Grassland Field Atlas',
        packageId: APP_PACKAGE_ID,
        version: APP_VERSION,
        exportedAt: new Date().toISOString(),
        speciesCount: allSpecies.length,
        cachedPhotosCount: effectiveBlobCount,
        settings: {
          language: settings.language,
          userState,
          userDistrict,
          defaultObserverName: observerName
        },
        workspace: folderStatus
      });
      setFolderActionFeedback(
        result === 'shared'
          ? currentLang === 'mr'
            ? '✓ अ‍ॅप फोल्डर बॅकअप शेअर केला गेला (GrassFieldNotebook/field_notes/ मध्येही जतन).'
            : '✓ Backup shared via device Share sheet (also saved in GrassFieldNotebook/field_notes/).'
          : result === 'downloaded'
          ? currentLang === 'mr'
            ? '✓ अ‍ॅप फोल्डर बॅकअप डाऊनलोड झाला (GrassFieldNotebook/field_notes/ मध्येही जतन).'
            : '✓ Backup downloaded to device Downloads (also saved in GrassFieldNotebook/field_notes/).'
          : currentLang === 'mr'
          ? 'बॅकअप तयार करता आला नाही.'
          : 'Could not export backup file.'
      );
    } finally {
      setIsExportingBackup(false);
    }
  };

  const handleCopyPrivacyUrl = async () => {
    try {
      const url = `${window.location.origin}/privacy-policy`;
      await navigator.clipboard.writeText(url);
      setCopiedPrivacyUrl(true);
      setTimeout(() => setCopiedPrivacyUrl(false), 2000);
    } catch {}
  };

  const handleRunSwCacheCheck = async (warmShellFirst = false) => {
    setIsCheckingSwCaches(true);
    try {
      const preLogs: string[] = [];
      if (warmShellFirst) {
        const ts = new Date().toLocaleTimeString('en-GB', { hour12: false });
        const warmRes = await offlineCacheService.ensureAppShellCached();
        preLogs.push(
          `[${ts}] App Shell warm check: ${warmRes.cachedAssets} assets verified (SW active: ${warmRes.swActive})`
        );
      }
      const report = await offlineCacheService.runCacheHealthCheck();
      setSwDiagnosticReport(report);
      setSwDiagnosticLogs((prev) => [...preLogs, ...report.logs, '----------------------------------------', ...prev].slice(0, 120));
    } catch (err: any) {
      const ts = new Date().toLocaleTimeString('en-GB', { hour12: false });
      setSwDiagnosticLogs((prev) => [`[${ts}] Diagnostic check failed: ${err?.message || 'Unknown error'}`, ...prev].slice(0, 120));
    } finally {
      setIsCheckingSwCaches(false);
    }
  };

  const handleCopyDiagLogs = async () => {
    if (swDiagnosticLogs.length === 0) return;
    try {
      await navigator.clipboard.writeText(swDiagnosticLogs.join('\n'));
      setCopiedDiagLogs(true);
      setTimeout(() => setCopiedDiagLogs(false), 2000);
    } catch {}
  };

  useEffect(() => {
    dbService.getOfflineBlobStats().then(setBlobStats).catch(() => {});
    offlineCacheService.getOfflineStats().then(setCacheStats).catch(() => {});
    getWorkspaceFolderStatus().then(setFolderStatus).catch(() => {});
  }, [cachedPhotos.length, dataUpdatedAt]);

  const formattedUpdatedDate = React.useMemo(() => {
    const ts = dataUpdatedAt && dataUpdatedAt > 0 ? dataUpdatedAt : cacheStats?.lastUpdatedAt || Date.now();
    try {
      const locale = currentLang === 'mr' ? 'mr-IN' : currentLang === 'hi' ? 'hi-IN' : 'en-IN';
      return new Date(ts).toLocaleDateString(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
      });
    } catch {
      return new Date(ts).toISOString().slice(0, 10);
    }
  }, [dataUpdatedAt, cacheStats?.lastUpdatedAt, currentLang]);

  const effectiveBlobCount = Math.max(blobStats.count, cacheStats?.count || 0);
  const effectiveBlobBytes = Math.max(blobStats.totalBytes, cacheStats?.totalBytes || 0);
  const effectiveMb = (effectiveBlobBytes / (1024 * 1024)).toFixed(1);
  const formatNum = (n: number) => (currentLang === 'en' ? String(n) : toMarathiNumerals(n));
  const isOnlineNow = monitorState ? monitorState.online : navigator.onLine;

  const handleManualDeltaCheck = async () => {
    if (!navigator.onLine) {
      setDeltaSyncFeedback(
        currentLang === 'mr'
          ? 'डेल्टा अपडेट तपासण्यासाठी इंटरनेट जोडणी आवश्यक आहे.'
          : currentLang === 'hi'
          ? 'डेल्टा अपडेट जांचने के लिए इंटरनेट कनेक्शन आवश्यक है।'
          : 'Internet connection is required to check for incremental updates.'
      );
      return;
    }
    if (!onCheckIncrementalUpdates) return;

    setDeltaSyncFeedback('');
    const res = await onCheckIncrementalUpdates();
    const latest = await offlineCacheService.getOfflineStats().catch(() => null);
    if (latest) setCacheStats(latest);

    if (res.error) {
      setDeltaSyncFeedback(
        currentLang === 'mr'
          ? `अपडेट तपासताना त्रुटी: ${res.error}`
          : `Incremental update error: ${res.error}`
      );
    } else if (!res.isInitialSetupDone) {
      setDeltaSyncFeedback(
        currentLang === 'mr'
          ? 'प्रथम सर्व ऑफलाईन फोटो ब्राउझर कॅशमध्ये डाऊनलोड करा; त्यानंतर बदललेला डेटा आपोआप अपडेट होईल.'
          : 'Please download the initial full browser offline cache first; future updates will sync only changed species.'
      );
    } else if (res.updatedCount === 0) {
      setDeltaSyncFeedback(
        currentLang === 'mr'
          ? '✓ सर्व डेटा व फोटो आधीच अद्ययावत आहेत (नवीन बदल नाहीत).'
          : currentLang === 'hi'
          ? '✓ सारा डेटा व फोटो पहले से अपडेट हैं।'
          : '✓ Everything is already up to date (0 changed species).'
      );
    } else {
      setDeltaSyncFeedback(
        currentLang === 'mr'
          ? `✓ फक्त ${toMarathiNumerals(res.updatedCount)} बदललेल्या प्रजाती व ${toMarathiNumerals(res.downloadedImagesCount)} नवीन फोटो थेट ब्राउझर कॅशमध्ये अपडेट झाले!`
          : `✓ Updated ${res.updatedCount} changed species & ${res.downloadedImagesCount} new photos in browser cache!`
      );
    }
  };

  const handleSaveSettings = async () => {
    const updated: AppSettings = {
      ...settings,
      defaultObserverName: observerName.trim(),
      userState,
      userDistrict
    };
    await dbService.saveSettings(updated);
    onUpdateSettings(updated);
    setSavedSuccessMsg(true);
    setTimeout(() => setSavedSuccessMsg(false), 2500);
  };

  const handleClearOfflineCache = async () => {
    setIsClearingCache(true);
    setClearCacheMessage('');
    try {
      await dbService.clearOfflineImageBlobs();
      if (typeof caches !== 'undefined') {
        const names = await caches.keys();
        await Promise.all(
          names
            .filter((n) => n.includes('botanical-images'))
            .map((n) => caches.delete(n))
        );
      }
      try {
        localStorage.removeItem(OFFLINE_READY_FLAG_KEY);
        localStorage.removeItem('offline_ready');
      } catch {}
      clearAllSpeciesEncyclopediaOfflineReady();
      setAllStoriesOfflineReady(false);
      setDownloadCompleteMsg('');
      setBlobStats({ count: 0, totalBytes: 0 });
      const latest = await offlineCacheService.getOfflineStats().catch(() => null);
      setCacheStats(latest);
      setConfirmClearCache(false);
      setClearCacheMessage(
        currentLang === 'mr'
          ? 'ऑफलाईन फोटो कॅश रिकामा केला आहे. सर्व प्रजाती मजकूर सुरक्षित आहे.'
          : currentLang === 'hi'
          ? 'ऑफ़लाइन फोटो कैश साफ़ किया गया। सभी प्रजाति जानकारी सुरक्षित है।'
          : 'Cached offline photos cleared. All species text remains stored.'
      );
    } catch {
      setClearCacheMessage(
        currentLang === 'mr' ? 'कॅश साफ करताना अडचण आली.' : 'Could not clear cached images.'
      );
    } finally {
      setIsClearingCache(false);
    }
  };

  // True One-Click All-Species Download: downloads ALL species data + ALL photos + ALL stories in 1 click
  const handleOneClickDownloadAll = async () => {
    if (isDownloadingAll) return;
    if (!navigator.onLine) {
      setDownloadErrorMsg(
        currentLang === 'mr'
          ? 'सर्व प्रजाती डाऊनलोड करण्यासाठी इंटरनेट कनेक्शन आवश्यक आहे.'
          : currentLang === 'hi'
          ? 'सभी प्रजातियाँ डाउनलोड करने के लिए इंटरनेट कनेक्शन आवश्यक है।'
          : 'An internet connection is required to download all species data.'
      );
      return;
    }

    triggerHaptic(14);
    setIsDownloadingAll(true);
    setDownloadPercent(2);
    setDownloadErrorMsg('');
    setDownloadCompleteMsg('');
    setClearCacheMessage('');
    setDownloadStatusText(
      currentLang === 'mr'
        ? `सर्व ${toMarathiNumerals(allSpecies.length)} प्रजातींचे फोटो + कथा डाऊनलोड सुरू करत आहे...`
        : currentLang === 'hi'
        ? `सभी ${toMarathiNumerals(allSpecies.length)} प्रजातियों के फोटो + तथ्य डाउनलोड शुरू हो रहा है...`
        : `Starting one-click download for all ${allSpecies.length} species (photos + stories)...`
    );
    onOfflineDownloadProgress?.(2);

    try {
      const res = await offlineCacheService.downloadAllOfflineData((pct, text) => {
        setDownloadPercent(pct);
        setDownloadStatusText(text);
        onOfflineDownloadProgress?.(pct);
      });

      const [latestBlobs, latestStats] = await Promise.all([
        dbService.getOfflineBlobStats().catch(() => ({ count: res.count, totalBytes: res.totalBytes })),
        offlineCacheService.getOfflineStats().catch(() => null)
      ]);
      setBlobStats(latestBlobs);
      if (latestStats) setCacheStats(latestStats);

      if (res.ok) {
        setAllStoriesOfflineReady(true);
        const mbDone = ((latestBlobs.totalBytes || res.totalBytes) / (1024 * 1024)).toFixed(1);
        const totalSpeciesSaved = res.speciesCount || allSpecies.length;
        const totalPhotosSaved = latestBlobs.count || res.count;
        setDownloadCompleteMsg(
          currentLang === 'mr'
            ? `✓ सर्व ${toMarathiNumerals(totalSpeciesSaved)} प्रजातींची संपूर्ण माहिती, ${toMarathiNumerals(totalPhotosSaved)} फोटो (${mbDone} MB) व कथा ऑफलाईन जतन झाल्या — आता इंटरनेटशिवाय १००% सज्ज!`
            : currentLang === 'hi'
            ? `✓ सभी ${toMarathiNumerals(totalSpeciesSaved)} प्रजातियों की पूरी जानकारी, ${toMarathiNumerals(totalPhotosSaved)} फोटो (${mbDone} MB) और तथ्य ऑफ़लाइन सहेजे गए — अब बिना इंटरनेट १००% तैयार!`
            : `✓ Saved all ${totalSpeciesSaved} species, ${totalPhotosSaved} photos (${mbDone} MB) & stories offline — 100% ready without internet!`
        );
        onPhotosUpdated?.();
        onOfflineDownloadComplete?.();
        healthMonitor.runDiagnosticsAndRepair();
      } else {
        setDownloadErrorMsg(
          res.error ||
            (currentLang === 'mr'
              ? 'डाऊनलोड पूर्ण होऊ शकले नाही. कृपया इंटरनेट तपासून पुन्हा प्रयत्न करा.'
              : 'Download could not complete. Please check your connection and try again.')
        );
        onOfflineDownloadProgress?.(0);
      }
    } catch (err: any) {
      setDownloadErrorMsg(
        err?.message ||
          (currentLang === 'mr'
            ? 'डाऊनलोड दरम्यान त्रुटी आली.'
            : 'An error occurred during download.')
      );
      onOfflineDownloadProgress?.(0);
    } finally {
      setIsDownloadingAll(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-4 pb-24 animate-in fade-in duration-150">
      {/* Unified Frosted Glass Header */}
      <div className="glass-card rounded-[28px] p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-bold text-[#1E563B] uppercase tracking-wider" data-no-dom-translate="true">
            Pench Flora &amp; Grassland Field Atlas
          </p>
          <h2 className="font-display-atlas text-xl sm:text-2xl font-bold text-[#0F2419] tracking-tight">
            {currentLang === 'mr'
              ? 'ऑफलाईन डाऊनलोड्स व सेटिंग्ज'
              : currentLang === 'hi'
              ? 'ऑफ़लाइन डाउनलोड व सेटिंग्स'
              : 'Downloads, Offline & Settings'}
          </h2>
          <p className="text-xs sm:text-sm text-[#465E4F]">
            {currentLang === 'mr'
              ? 'सर्व ऑफलाईन पॅकेज डाऊनलोड, ॲप इन्स्टॉल, कॅश व्यवस्थापन आणि लेखक माहिती एकाच ठिकाणी'
              : currentLang === 'hi'
              ? 'सभी ऑफ़लाइन पैकेज डाउनलोड, ऐप इंस्टॉल, कैश प्रबंधन व लेखक जानकारी एक ही स्थान पर'
              : 'All offline downloads, app installation, storage management, and atlas credits in one place'}
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          {savedSuccessMsg && (
            <span className="text-xs bg-emerald-100 text-[#14452F] font-extrabold px-3.5 py-2 rounded-xl border border-emerald-300">
              {currentLang === 'mr' ? '✓ जतन झाले' : currentLang === 'hi' ? '✓ सहेजा गया' : '✓ Saved'}
            </span>
          )}
          <span
            className={`px-3 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border ${
              isOnlineNow && !offlineOnlyMode
                ? 'bg-emerald-50/90 text-[#14452F] border-emerald-200/90'
                : 'bg-amber-50/90 text-amber-950 border-amber-200/90'
            }`}
          >
            {isOnlineNow && !offlineOnlyMode ? (
              <Wifi className="w-3.5 h-3.5 text-[#14452F]" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-amber-700" />
            )}
            <span>
              {offlineOnlyMode
                ? currentLang === 'mr'
                  ? 'ऑफलाईन मोड'
                  : 'Offline Mode'
                : isOnlineNow
                ? currentLang === 'mr'
                  ? 'ऑनलाईन'
                  : 'Online'
                : currentLang === 'mr'
                ? 'ऑफलाईन'
                : 'Offline'}
            </span>
          </span>
        </div>
      </div>

      {/* Modern 4-Tile Modular Glass Status Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-card rounded-[22px] p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-emerald-100/90 text-[#14452F] flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#465E4F] truncate">
              {currentLang === 'mr' ? 'ऑफलाईन प्रजाती' : 'Stored Species'}
            </p>
            <p className="text-lg font-extrabold text-[#0F2419] tabular-nums leading-tight">
              {formatNum(allSpecies.length)}
            </p>
          </div>
        </div>

        <div className="glass-card rounded-[22px] p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-100/90 text-amber-900 flex items-center justify-center shrink-0">
            <HardDrive className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#465E4F] truncate">
              {currentLang === 'mr' ? 'साठवलेले फोटो' : 'Cached Photos'}
            </p>
            <p className="text-lg font-extrabold text-[#0F2419] tabular-nums leading-tight">
              {formatNum(effectiveBlobCount)}{' '}
              <span className="text-xs font-bold text-[#465E4F]">({effectiveMb} MB)</span>
            </p>
          </div>
        </div>

        <div className="glass-card rounded-[22px] p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-teal-100/90 text-teal-900 flex items-center justify-center shrink-0">
            <CalendarCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#465E4F] truncate">
              {currentLang === 'mr' ? 'डेटा अद्ययावत' : 'Last Synced'}
            </p>
            <p className="text-sm sm:text-base font-extrabold text-[#0F2419] truncate leading-tight">
              {formattedUpdatedDate}
            </p>
          </div>
        </div>

        <div className="glass-card rounded-[22px] p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-sky-100/90 text-sky-900 flex items-center justify-center shrink-0">
            <MapPin className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#465E4F] truncate">
              {currentLang === 'mr' ? 'कार्यक्षेत्र जिल्हा' : 'Active District'}
            </p>
            <p className="text-xs sm:text-sm font-extrabold text-[#0F2419] truncate leading-tight">
              {userDistrict}
            </p>
          </div>
        </div>
      </div>

      {/* Direct Downloads, Offline Storage, Profile & Atlas Settings */}
      <div className="space-y-4">
          {/* Eye-Friendly Accessible Text / Font Size Control Card */}
          <div className="glass-crystal-dark rounded-[26px] p-4 sm:p-5 text-white space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
                  <Eye className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-white leading-tight">
                    {currentLang === 'mr'
                      ? 'अक्षर आकार (डोळ्यांच्या सोयीसाठी मोठे / लहान)'
                      : currentLang === 'hi'
                      ? 'फ़ॉन्ट आकार (आँखों की सुविधा हेतु बड़ा / छोटा)'
                      : 'Text Size & Reading Comfort'}
                  </h3>
                  <p className="text-xs text-emerald-200/80 mt-0.5">
                    {currentLang === 'mr'
                      ? 'वाचनासाठी संपूर्ण अ‍ॅपमधील अक्षरे तत्काळ मोठी किंवा लहान करा'
                      : currentLang === 'hi'
                      ? 'पढ़ने में आसानी के लिए पूरे ऐप के अक्षर तुरंत बड़े या छोटे करें'
                      : 'Increase or decrease text size across the entire app for comfortable reading'}
                  </p>
                </div>
              </div>
              <span className="shrink-0 font-mono text-xs font-bold text-amber-300 bg-white/10 border border-white/15 px-2.5 py-1 rounded-xl tabular-nums">
                {Math.round(fontScale * 100)}%
              </span>
            </div>

            {/* Big One-Tap Decrease / Increase Controls */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => handleStepFontScale(-0.1)}
                disabled={fontScale <= 0.85}
                className="flex-1 min-h-[46px] px-3 rounded-2xl bg-white/10 hover:bg-white/18 border border-white/15 text-white font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-35 cursor-pointer"
                aria-label="Decrease font size"
              >
                <Minus className="w-4 h-4 text-emerald-300 shrink-0" />
                <span>A−</span>
                <span className="text-xs font-medium text-emerald-100/85 hidden sm:inline">
                  {currentLang === 'mr' ? 'लहान करा' : currentLang === 'hi' ? 'छोटा करें' : 'Smaller'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleSetFontScale(1)}
                disabled={Math.abs(fontScale - 1) < 0.01}
                className="min-h-[46px] px-3.5 rounded-2xl bg-white/8 hover:bg-white/15 border border-white/12 text-emerald-200 font-semibold text-xs transition-all disabled:opacity-40 cursor-pointer shrink-0"
              >
                {currentLang === 'mr' ? 'मूळ (100%)' : currentLang === 'hi' ? 'सामान्य' : 'Reset'}
              </button>

              <button
                type="button"
                onClick={() => handleStepFontScale(0.1)}
                disabled={fontScale >= 1.45}
                className="flex-1 min-h-[46px] px-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-[#051B10] font-extrabold text-sm flex items-center justify-center gap-2 shadow-md transition-all active:scale-[0.98] disabled:opacity-35 cursor-pointer"
                aria-label="Increase font size"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>A+</span>
                <span className="text-xs font-bold hidden sm:inline">
                  {currentLang === 'mr' ? 'मोठे करा' : currentLang === 'hi' ? 'बड़ा करें' : 'Larger'}
                </span>
              </button>
            </div>

            {/* Quick Presets Row */}
            <div className="grid grid-cols-5 gap-1.5">
              {FONT_SCALE_STEPS.map((step) => {
                const isActive = Math.abs(fontScale - step.value) < 0.05;
                return (
                  <button
                    key={step.value}
                    type="button"
                    onClick={() => handleSetFontScale(step.value)}
                    className={`min-h-[38px] px-1.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex flex-col items-center justify-center leading-tight ${
                      isActive
                        ? 'bg-emerald-400 text-[#051B10] shadow-xs'
                        : 'bg-white/8 hover:bg-white/14 text-emerald-100 border border-white/10'
                    }`}
                  >
                    <span className="truncate max-w-full">
                      {currentLang === 'mr' ? step.labelMr : currentLang === 'hi' ? step.labelHi : step.labelEn}
                    </span>
                    <span className={`text-xs font-mono tabular-nums ${isActive ? 'text-[#051B10]/80' : 'text-emerald-200/70'}`}>
                      {step.pct}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Sunlight / High-Glare Outdoor Field Mode Toggle */}
            <div className="pt-2 border-t border-white/12 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-400/18 border border-amber-300/35 flex items-center justify-center shrink-0 mt-0.5">
                  <Sun className="w-4 h-4 text-amber-300" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white leading-tight">
                    {currentLang === 'mr'
                      ? 'सूर्यप्रकाश वाचन मोड (कडक उन्हासाठी)'
                      : currentLang === 'hi'
                      ? 'धूप पठन मोड (तेज़ धूप के लिए)'
                      : 'Sunlight Field Mode (High-Glare)'}
                  </p>
                  <p className="text-xs text-emerald-200/80 mt-0.5 leading-snug">
                    {currentLang === 'mr'
                      ? 'दुपारच्या कडक उन्हात कुरणांत स्पष्ट वाचण्यासाठी उच्च-कॉन्ट्रास्ट पांढरी थीम'
                      : currentLang === 'hi'
                      ? 'दोपहर की तेज़ धूप में साफ पढ़ने के लिए हाई-कॉन्ट्रास्ट लाइट थीम'
                      : 'Switches cards to crisp high-contrast daylight paper for bright outdoor readability'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={sunlightMode}
                onClick={handleToggleSunlightMode}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer shrink-0 ${
                  sunlightMode
                    ? 'bg-emerald-500 text-[#051B10] border-emerald-300 shadow-sm'
                    : 'bg-white/10 hover:bg-white/18 text-white border-white/15'
                }`}
              >
                {sunlightMode
                  ? currentLang === 'mr' ? 'सुरू आहे' : currentLang === 'hi' ? 'चालू' : 'Active'
                  : currentLang === 'mr' ? 'सुरू करा' : currentLang === 'hi' ? 'चालू करें' : 'Enable'}
              </button>
            </div>

            {/* Live Reading Preview */}
            <div className="rounded-2xl bg-black/25 border border-white/10 px-3.5 py-2.5 flex items-center gap-2.5">
              <Type className="w-4 h-4 text-emerald-300 shrink-0" />
              <p className="text-xs text-emerald-50 leading-relaxed">
                {currentLang === 'mr'
                  ? 'वाचन नमुना: मारवेल गवत (Dichanthium annulatum) — पेंच व्याघ्र प्रकल्पातील उत्कृष्ट पौष्टिक चारा गवत.'
                  : currentLang === 'hi'
                  ? 'पठन नमूना: मारवेल घास (Dichanthium annulatum) — पेंच टाइगर रिज़र्व की उत्कृष्ट पौष्टिक चारा घास।'
                  : 'Reading preview: Marvel Grass (Dichanthium annulatum) — Prime nutritious forage grass of Pench Tiger Reserve.'}
              </p>
            </div>
          </div>

          {/* AI Voice Guide Settings Card ("ऐका आणि शिका · एआय आवाजाद्वारे मार्गदर्शन") */}
          <div className="glass-crystal-dark rounded-[26px] p-4 sm:p-5 text-white space-y-3.5">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-amber-400/20 border border-amber-300/35 text-amber-300 flex items-center justify-center shrink-0">
                  <Volume2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-white leading-tight">
                    {currentLang === 'mr'
                      ? 'ऐका आणि शिका · एआय आवाजाद्वारे मार्गदर्शन'
                      : currentLang === 'hi'
                      ? 'सुनें और सीखें · एआई आवाज़ मार्गदर्शन'
                      : 'Listen & Learn · AI Voice Guide Settings'}
                  </h3>
                  <p className="text-xs text-emerald-200/80 mt-0.5">
                    {currentLang === 'mr'
                      ? 'प्रजाती उघडताच आपोआप आवाज सुरू ठेवा किंवा आवाजाची अचूक शैली निवडा (प्रजाती पानावर खालील पट्टीत ऐका बटण उपलब्ध आहे)'
                      : currentLang === 'hi'
                      ? 'प्रजाति खोलते ही ऑटो आवाज़ चालू/बंद करें या आवाज़ की शैली चुनें'
                      : 'Control auto-play and voice tone for species narration (Listen/Stop remains in the species bottom bar)'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleToggleVoiceSample()}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition-all cursor-pointer shrink-0 active:scale-[0.98] ${
                  isVoiceSampleActive
                    ? 'bg-rose-500 hover:bg-rose-400 text-white border-rose-300/60'
                    : 'bg-amber-400 hover:bg-amber-300 text-[#1A1202] border-amber-200/80'
                }`}
              >
                {voiceSnap.status === 'connecting' && voiceSnap.activeSpeciesId === 'settings_voice_preview' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : isVoiceSampleActive ? (
                  <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {isVoiceSampleActive
                    ? currentLang === 'mr' ? 'थांबवा' : currentLang === 'hi' ? 'रोकें' : 'Stop'
                    : currentLang === 'mr' ? 'आवाज ऐकून पहा' : currentLang === 'hi' ? 'आवाज़ सुनें' : 'Test Voice'}
                </span>
              </button>
            </div>

            {/* Auto-Play Switch */}
            <div className="pt-2 border-t border-white/12 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-white leading-tight">
                  {currentLang === 'mr'
                    ? 'प्रजाती उघडताच आपोआप आवाज सुरू'
                    : currentLang === 'hi'
                    ? 'प्रजाति खुलते ही ऑटो आवाज़ चालू'
                    : 'Auto-Play Voice on Species Open'}
                </p>
                <p className="text-xs text-emerald-200/75 mt-0.5">
                  {currentLang === 'mr'
                    ? 'बंद केल्यास फक्त खालील पट्टीतील "ऐका" बटण दाबल्यावरच आवाज सुरू होईल'
                    : currentLang === 'hi'
                    ? 'बंद करने पर केवल नीचे दिए "सुनें" बटन से ही आवाज़ चलेगी'
                    : 'When off, audio plays only when you tap Listen in the species bottom bar'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={voiceSnap.autoPlayEnabled}
                onClick={() => {
                  aiVoicePlayer.setAutoPlayEnabled(!voiceSnap.autoPlayEnabled);
                  triggerHaptic(10);
                }}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition-all cursor-pointer shrink-0 ${
                  voiceSnap.autoPlayEnabled
                    ? 'bg-emerald-500 text-[#051B10] border-emerald-300 shadow-sm'
                    : 'bg-white/10 hover:bg-white/18 text-white border-white/15'
                }`}
              >
                {voiceSnap.autoPlayEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {currentLang === 'mr'
                    ? voiceSnap.autoPlayEnabled ? 'आपोआप सुरू' : 'स्वयं बंद'
                    : currentLang === 'hi'
                    ? voiceSnap.autoPlayEnabled ? 'ऑटो चालू' : 'ऑटो बंद'
                    : voiceSnap.autoPlayEnabled ? 'Auto On' : 'Auto Off'}
                </span>
              </button>
            </div>

            {/* Voice Tone / Persona Selector */}
            <div className="pt-2 border-t border-white/12 space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-200/80">
                {currentLang === 'mr'
                  ? 'आवाजाची शैली (Voice Tone)'
                  : currentLang === 'hi'
                  ? 'आवाज़ की शैली (Voice Tone)'
                  : 'AI Voice Persona'}
              </p>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'Kore' as AiVoicePersona,
                      mr: 'मंजुळ (मूळ)',
                      hi: 'मधुर (डिफ़ॉल्ट)',
                      en: 'Kore (Default)',
                      subMr: 'मोह वृक्षाचा मूळ आवाज',
                      subHi: 'महुआ जैसा मधुर स्वर',
                      subEn: 'Natural warm tone'
                    },
                    {
                      id: 'Puck' as AiVoicePersona,
                      mr: 'अचूक / स्पष्ट',
                      hi: 'स्पष्ट / सटीक',
                      en: 'Puck (Clear)',
                      subMr: 'स्पष्ट व वेगवान उच्चार',
                      subHi: 'स्पष्ट व तेज़ उच्चारण',
                      subEn: 'Crisp & articulate'
                    },
                    {
                      id: 'Charon' as AiVoicePersona,
                      mr: 'गंभीर',
                      hi: 'गंभीर',
                      en: 'Charon (Deep)',
                      subMr: 'शांत व धीरगंभीर आवाज',
                      subHi: 'शांत व गहरा स्वर',
                      subEn: 'Calm deep narration'
                    }
                  ]
                ).map((v) => {
                  const active = voiceSnap.voicePersona === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        aiVoicePlayer.setVoicePersona(v.id);
                        triggerHaptic(8);
                      }}
                      className={`min-h-[54px] px-2.5 py-2 rounded-xl text-left border transition-all cursor-pointer flex flex-col justify-center ${
                        active
                          ? 'bg-emerald-500 text-[#051B10] border-emerald-300 shadow-sm'
                          : 'bg-white/8 hover:bg-white/15 text-emerald-100 border-white/12'
                      }`}
                    >
                      <span className="text-xs sm:text-sm font-extrabold leading-tight truncate">
                        {currentLang === 'mr' ? v.mr : currentLang === 'hi' ? v.hi : v.en}
                      </span>
                      <span className={`text-[11px] leading-tight mt-0.5 truncate ${active ? 'text-[#051B10]/80 font-semibold' : 'text-emerald-200/70'}`}>
                        {currentLang === 'mr' ? v.subMr : currentLang === 'hi' ? v.subHi : v.subEn}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Row 1: 2-Column Modular Glass Grid — Offline Package & Quick Controls */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Tile A (7 cols): Offline Data & Package Management */}
            <div className="lg:col-span-7 glass-card rounded-[28px] p-5 sm:p-6 space-y-4 flex flex-col justify-between">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-2xl bg-emerald-100/90 text-[#14452F] flex items-center justify-center shrink-0">
                      <Download className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base sm:text-lg font-extrabold text-[#0F2419]">
                        {currentLang === 'mr' ? 'ऑफलाईन डेटा व पॅकेज व्यवस्थापन' : 'Offline Data & Storage'}
                      </h3>
                      <p className="text-xs text-[#465E4F] mt-0.5">
                        {currentLang === 'mr'
                          ? 'जंगलात नेटवर्क नसतानाही सर्व प्रजाती व फोटो वापरण्यासाठी साठा'
                          : 'Access all species & photos without cellular network'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Honest Storage Summary */}
                <div className="p-4 bg-white/80 rounded-2xl border border-white/95 space-y-2">
                  <div className="flex items-center justify-between text-xs sm:text-sm font-extrabold text-[#0F2419]">
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-[#1E563B]" />
                      <span className="tabular-nums">
                        {currentLang === 'mr'
                          ? `एकूण प्रजाती (माहिती + कथा): ${formatNum(allSpecies.length)} प्रजाती`
                          : currentLang === 'hi'
                          ? `कुल प्रजातियाँ (जानकारी + तथ्य): ${formatNum(allSpecies.length)} प्रजातियाँ`
                          : `All Species (Info + Stories): ${allSpecies.length} taxa`}
                      </span>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#465E4F] pt-0.5">
                    <span className="tabular-nums">
                      {currentLang === 'mr'
                        ? `ऑफलाईन फोटो साठा: ${formatNum(effectiveBlobCount)} फोटो (${effectiveMb} MB)`
                        : currentLang === 'hi'
                        ? `ऑफ़लाइन फोटो भंडार: ${formatNum(effectiveBlobCount)} फोटो (${effectiveMb} MB)`
                        : `Cached Offline Photos: ${effectiveBlobCount} images (${effectiveMb} MB)`}
                    </span>
                    <span className={`font-extrabold ${effectiveBlobCount > 0 && allStoriesOfflineReady ? 'text-[#14452F]' : 'text-amber-700'}`}>
                      {effectiveBlobCount > 0 && allStoriesOfflineReady
                        ? currentLang === 'mr'
                          ? 'फोटो + कथा ऑफलाईन सज्ज ✓'
                          : currentLang === 'hi'
                          ? 'फोटो + तथ्य ऑफ़लाइन तैयार ✓'
                          : 'Photos + Stories Ready Offline ✓'
                        : effectiveBlobCount > 0
                        ? currentLang === 'mr'
                          ? 'फोटो साठवले आहेत'
                          : 'Photos Cached'
                        : currentLang === 'mr'
                        ? 'एका क्लिकवर डाऊनलोड उपलब्ध'
                        : '1-Click Download Ready'}
                    </span>
                  </div>
                </div>

                {/* Single True One-Click Full Offline Download Button (All Species Photos + Stories) */}
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={handleOneClickDownloadAll}
                    disabled={isDownloadingAll}
                    className="min-h-[52px] w-full py-3 px-4 rounded-2xl bg-[#14452F] hover:bg-[#0F3725] disabled:opacity-80 text-white font-extrabold text-xs sm:text-sm shadow-sm transition-all flex flex-col items-center justify-center gap-0.5 active:scale-[0.98] cursor-pointer"
                  >
                    <span className="flex items-center justify-center gap-2">
                      {isDownloadingAll ? (
                        <Loader2 className="w-4 h-4 animate-spin text-amber-300 shrink-0" />
                      ) : (
                        <Download className="w-4 h-4 text-amber-300 shrink-0" />
                      )}
                      <span>
                        {isDownloadingAll
                          ? currentLang === 'mr'
                            ? `सर्व प्रजाती डाऊनलोड सुरू... (${formatNum(downloadPercent)}%)`
                            : currentLang === 'hi'
                            ? `सभी प्रजातियाँ डाउनलोड हो रही हैं... (${formatNum(downloadPercent)}%)`
                            : `Downloading All Species... (${downloadPercent}%)`
                          : effectiveBlobCount > 0 && allStoriesOfflineReady
                          ? currentLang === 'mr'
                            ? 'सर्व प्रजाती (फोटो + कथा) पुन्हा ऑफलाईन अद्ययावत करा'
                            : currentLang === 'hi'
                            ? 'सभी प्रजातियाँ (फोटो + तथ्य) ऑफ़लाइन अपडेट करें'
                            : 'Update All Species (Photos + Stories) Offline'
                          : currentLang === 'mr'
                          ? 'सर्व प्रजाती (फोटो + कथा) ऑफलाईन जतन करा'
                          : currentLang === 'hi'
                          ? 'सभी प्रजातियाँ (फोटो + तथ्य) ऑफ़लाइन सहेजें'
                          : 'Download All Species (Photos + Stories) Offline'}
                      </span>
                    </span>
                    <span className="text-[11px] font-medium text-emerald-100/85">
                      {currentLang === 'mr'
                        ? `एकाच क्लिकवर सर्व ${formatNum(allSpecies.length)} प्रजातींची माहिती, फोटो व कथा जतन होतील`
                        : currentLang === 'hi'
                        ? `सिर्फ एक क्लिक में सभी ${formatNum(allSpecies.length)} प्रजातियों के फोटो व तथ्य सहेजें`
                        : `Saves all ${allSpecies.length} species info, photos & stories in one single click`}
                    </span>
                  </button>

                  {/* Live Inline Download Progress Bar */}
                  {isDownloadingAll && (
                    <div className="space-y-2 bg-white/90 p-3.5 rounded-2xl border border-emerald-200/90 text-xs">
                      <div className="flex items-center justify-between gap-2 text-[#0F2419] font-bold">
                        <span className="truncate">{downloadStatusText}</span>
                        <span className="shrink-0 font-mono tabular-nums text-[#14452F]">
                          {formatNum(downloadPercent)}%
                        </span>
                      </div>
                      <div className="w-full bg-[#E4F0E9] h-2.5 rounded-full overflow-hidden">
                        <div
                          className="bg-[#14452F] h-full rounded-full transition-all duration-300"
                          style={{ width: `${Math.max(3, Math.min(100, downloadPercent))}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {downloadCompleteMsg && (
                    <p className="text-xs font-bold text-[#14452F] bg-emerald-50/95 p-3 rounded-2xl border border-emerald-300/90 leading-relaxed">
                      {downloadCompleteMsg}
                    </p>
                  )}

                  {downloadErrorMsg && (
                    <p className="text-xs font-bold text-rose-900 bg-rose-50/95 p-3 rounded-2xl border border-rose-200 leading-relaxed">
                      {downloadErrorMsg}
                    </p>
                  )}

                  {onCheckIncrementalUpdates && (
                    <button
                      type="button"
                      onClick={handleManualDeltaCheck}
                      disabled={isSyncingIncremental || isDownloadingAll}
                      className="min-h-[42px] w-full py-2 px-4 rounded-2xl bg-white/85 hover:bg-white text-[#14452F] border border-[#14452F]/20 font-extrabold text-xs flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer"
                    >
                      {isSyncingIncremental ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14452F] shrink-0" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5 text-[#14452F] shrink-0" />
                      )}
                      <span>
                        {isSyncingIncremental
                          ? currentLang === 'mr'
                            ? 'बदल तपासत आहे...'
                            : 'Checking Updates...'
                          : currentLang === 'mr'
                          ? 'फक्त नवीन बदल अपडेट करा'
                          : currentLang === 'hi'
                          ? 'केवल नए बदलाव अपडेट करें'
                          : 'Sync Changed Updates Only'}
                      </span>
                    </button>
                  )}
                </div>

                {/* PWA Home Screen Install + Clear Cached Images Controls */}
                <div className="space-y-2">
                  <PWAInstallButton currentLang={currentLang} />

                  {effectiveBlobCount > 0 && (
                    <div className="pt-1">
                      {!confirmClearCache ? (
                        <button
                          type="button"
                          onClick={() => setConfirmClearCache(true)}
                          disabled={isDownloadingAll}
                          className="min-h-[42px] w-full px-3.5 rounded-2xl bg-white/75 hover:bg-rose-50 text-rose-800 border border-rose-200/90 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {currentLang === 'mr'
                              ? 'ऑफलाईन फोटो कॅश रिकामा करा'
                              : currentLang === 'hi'
                              ? 'ऑफ़लाइन फोटो कैश साफ़ करें'
                              : 'Clear Cached Offline Images'}
                          </span>
                        </button>
                      ) : (
                        <div className="p-3 rounded-2xl bg-rose-50/90 border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-rose-950">
                            {currentLang === 'mr'
                              ? 'सर्व साठवलेले फोटो काढून टाकायचे का?'
                              : 'Remove cached offline photos?'}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={handleClearOfflineCache}
                              disabled={isClearingCache}
                              className="px-3 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-bold cursor-pointer disabled:opacity-50"
                            >
                              {isClearingCache
                                ? (currentLang === 'mr' ? 'साफ होत आहे...' : 'Clearing...')
                                : (currentLang === 'mr' ? 'होय, काढा' : 'Confirm')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmClearCache(false)}
                              className="px-3 py-1.5 rounded-xl bg-white text-stone-700 border border-stone-200 font-bold cursor-pointer"
                            >
                              {currentLang === 'mr' ? 'रद्द करा' : 'Cancel'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {clearCacheMessage && (
                  <p className="text-xs font-bold text-[#14452F] bg-emerald-50/90 p-3 rounded-2xl border border-emerald-200/90">
                    {clearCacheMessage}
                  </p>
                )}

                {deltaSyncFeedback && (
                  <p className="text-xs font-bold text-[#14452F] bg-emerald-50/90 p-3 rounded-2xl border border-emerald-200/90">
                    {deltaSyncFeedback}
                  </p>
                )}
              </div>

              {/* Offline-Only Mode Toggle */}
              <div className="pt-3 border-t border-[#14452F]/10 flex items-center justify-between gap-3">
                <div>
                  <h4 className="text-xs sm:text-sm font-extrabold text-[#0F2419]">
                    {currentLang === 'mr' ? 'फक्त ऑफलाईन मोड' : currentLang === 'hi' ? 'केवल ऑफलाइन मोड' : 'Offline Only Mode'}
                  </h4>
                  <p className="text-xs text-[#465E4F]">
                    {currentLang === 'mr'
                      ? 'नेटवर्क विनंत्या बंद करून फक्त फोनमधील डेटा वापरा'
                      : 'Disable network calls and use local storage exclusively'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={toggleOfflineMode}
                  role="switch"
                  aria-checked={offlineOnlyMode}
                  className={`w-12 h-7 rounded-full transition-colors relative p-1 shrink-0 cursor-pointer ${
                    offlineOnlyMode ? 'bg-[#14452F]' : 'bg-[#CBD8CF]'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                      offlineOnlyMode ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Tile B (5 cols): Observer Profile & Quick Utilities */}
            <div className="lg:col-span-5 space-y-4 flex flex-col">
              {/* Observer Profile Glass Tile */}
              <div className="glass-card rounded-[28px] p-5 space-y-3.5 flex-1">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-100/90 text-amber-900 flex items-center justify-center shrink-0">
                    <UserCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-[#0F2419] text-sm sm:text-base">
                      {currentLang === 'mr'
                        ? 'अधिकारी प्रोफाइल व नोंदी'
                        : currentLang === 'hi'
                        ? 'अधिकारी प्रोफ़ाइल'
                        : 'Observer Profile'}
                    </h3>
                    <p className="text-xs text-[#465E4F]">
                      {currentLang === 'mr' ? 'आवाज नोंदी ऑफलाईन सुरक्षित राहतात' : 'Voice & field notes saved locally'}
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-[#263C2E] block">
                    {currentLang === 'mr'
                      ? 'अधिकाऱ्याचे डीफॉल्ट नाव'
                      : currentLang === 'hi'
                      ? 'अधिकारी का डिफ़ॉल्ट नाम'
                      : 'Default Observer Name'}
                  </label>
                  <input
                    type="text"
                    value={observerName}
                    onChange={(e) => setObserverName(e.target.value)}
                    placeholder={
                      currentLang === 'mr'
                        ? 'उदा. वनक्षेत्रपाल, पेंच व्याघ्र प्रकल्प'
                        : currentLang === 'hi'
                        ? 'उदा. वन क्षेत्र अधिकारी'
                        : 'e.g. Range Forest Officer (RFO)'
                    }
                    className="w-full min-h-[44px] text-xs font-medium px-3.5 rounded-2xl border border-[#14452F]/15 bg-white/85 text-[#0F2419] focus:outline-none focus:ring-2 focus:ring-[#14452F]"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleSaveSettings}
                  className="min-h-[44px] w-full rounded-2xl bg-[#14452F] hover:bg-[#0F3725] text-white font-semibold text-xs shadow-xs cursor-pointer transition-colors"
                >
                  {currentLang === 'mr' ? 'प्रोफाईल जतन करा' : currentLang === 'hi' ? 'प्रोफ़ाइल सहेजें' : 'Save Profile'}
                </button>
              </div>

              {/* Quick Field Shortcuts Glass Tile */}
              <div className="glass-card rounded-[24px] p-4 space-y-2.5">
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#465E4F]">
                  {currentLang === 'mr' ? 'त्वरित क्षेत्रीय साधने' : 'Quick Field Utilities'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {onOpenTranslator && (
                    <button
                      type="button"
                      onClick={onOpenTranslator}
                      className="min-h-[44px] px-3.5 rounded-2xl bg-white/80 hover:bg-white border border-white/95 text-[#0F2419] text-xs font-extrabold flex items-center justify-between gap-2 cursor-pointer transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Languages className="w-4 h-4 text-[#14452F]" />
                        <span>{currentLang === 'mr' ? 'भाषा अनुवादक' : 'Translator'}</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#465E4F]" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onOpenGlossary}
                    className="min-h-[44px] px-3.5 rounded-2xl bg-white/80 hover:bg-white border border-white/95 text-[#0F2419] text-xs font-extrabold flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  >
                    <span className="inline-flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-[#14452F]" />
                      <span>{currentLang === 'mr' ? 'शब्दकोश' : 'Glossary'}</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#465E4F]" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Row 2: Maharashtra Ecological Zones Modular 2x2 Glass Grid */}
          <div className="glass-card rounded-[28px] p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-100/90 text-[#14452F] flex items-center justify-center shrink-0">
                <MapPin className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-extrabold text-[#0F2419] text-sm sm:text-base">
                  {currentLang === 'mr'
                    ? 'महाराष्ट्रातील वनविभाग व परिसंस्था क्षेत्रे'
                    : currentLang === 'hi'
                    ? 'महाराष्ट्र के वन प्रभाग व पारिस्थितिकी क्षेत्र'
                    : 'Maharashtra Forest Circles & Ecological Zones'}
                </h3>
                <p className="text-xs text-[#465E4F]">
                  {currentLang === 'mr'
                    ? 'प्रत्येक प्रजातीच्या पानावर या प्रमुख वन क्षेत्रांनुसार वैज्ञानिक आढळ दिलेला आहे'
                    : 'Every species profile maps distribution across these four core ecological zones'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {[
                {
                  icon: Trees,
                  tone: 'bg-emerald-100/90 text-[#14452F]',
                  titleMr: 'विदर्भ व व्याघ्र प्रकल्प',
                  titleEn: 'Vidarbha & Tiger Reserves',
                  descMr: 'पेंच, ताडोबा, मेळघाट, नागपूर, चंद्रपूर, गडचिरोली',
                  descEn: 'Pench, Tadoba, Melghat, Nagpur, Chandrapur, Gadchiroli'
                },
                {
                  icon: Sprout,
                  tone: 'bg-amber-100/90 text-amber-900',
                  titleMr: 'पश्चिम महाराष्ट्र व पठार',
                  titleEn: 'Western MH & Deccan Plateau',
                  descMr: 'पुणे, सातारा, सोलापूर, कोल्हापूर, सांगली, अहिल्यानगर',
                  descEn: 'Pune, Satara, Solapur, Kolhapur, Sangli, Ahilyanagar'
                },
                {
                  icon: Sun,
                  tone: 'bg-orange-100/90 text-orange-900',
                  titleMr: 'मराठवाडा व खान्देश',
                  titleEn: 'Marathwada & Khandesh',
                  descMr: 'छत्रपती संभाजीनगर, नांदेड, बीड, लातूर, जळगाव, धुळे',
                  descEn: 'Chhatrapati Sambhajinagar, Nanded, Beed, Latur, Jalgaon'
                },
                {
                  icon: Waves,
                  tone: 'bg-sky-100/90 text-sky-900',
                  titleMr: 'कोकण व पश्चिम घाट',
                  titleEn: 'Konkan & Western Ghats',
                  descMr: 'ठाणे, पालघर, रायगड, रत्नागिरी, सिंधुदुर्ग, सह्याद्री',
                  descEn: 'Thane, Palghar, Raigad, Ratnagiri, Sindhudurg, Sahyadri'
                }
              ].map((zone) => {
                const Icon = zone.icon;
                return (
                  <div
                    key={zone.titleEn}
                    className="bg-white/80 rounded-2xl p-3.5 border border-white/95 space-y-2"
                  >
                    <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${zone.tone}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <h4 className="font-extrabold text-[#0F2419]">
                      {currentLang === 'mr' ? zone.titleMr : zone.titleEn}
                    </h4>
                    <p className="text-xs text-[#465E4F] leading-relaxed">
                      {currentLang === 'mr' ? zone.descMr : zone.descEn}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Row 3: Collapsible Advanced Technical Diagnostics (Hidden by default) */}
          <div className="glass-card rounded-[24px] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvancedDiagnostics(!showAdvancedDiagnostics)}
              className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-white/60 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#EEF4F0] text-[#14452F] flex items-center justify-center shrink-0">
                  <Activity className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-[#0F2419] truncate">
                    {currentLang === 'mr'
                      ? 'तांत्रिक माहिती व कॅश निदान (Advanced)'
                      : currentLang === 'hi'
                      ? 'तकनीकी जानकारी व कैश जांच (Advanced)'
                      : 'Advanced Cache & Photo Diagnostics'}
                  </h3>
                  <p className="text-xs text-[#465E4F] truncate">
                    {currentLang === 'mr'
                      ? 'सर्व्हिस वर्कर कॅश तपासणी व आरोग्य अहवाल'
                      : 'Service Worker cache verification & health diagnostics'}
                  </p>
                </div>
              </div>
              {showAdvancedDiagnostics ? (
                <ChevronUp className="w-4 h-4 text-[#465E4F] shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#465E4F] shrink-0" />
              )}
            </button>

            {showAdvancedDiagnostics && (
              <div className="px-5 pb-5 pt-3 border-t border-[#14452F]/10 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRunSwCacheCheck(false)}
                    disabled={isCheckingSwCaches}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#14452F] hover:bg-[#0F3725] text-white font-bold text-xs flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                  >
                    {isCheckingSwCaches ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                    <span>{currentLang === 'mr' ? 'कॅश आरोग्य तपासणी' : 'Run Cache Check'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleRunSwCacheCheck(true)}
                    disabled={isCheckingSwCaches}
                    className="min-h-[40px] px-3.5 rounded-xl bg-white/85 hover:bg-white text-[#14452F] border border-[#14452F]/20 font-bold text-xs flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{currentLang === 'mr' ? 'शेल जतन + तपासा' : 'Warm Shell & Check'}</span>
                  </button>
                </div>

                {swDiagnosticReport && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#465E4F] font-semibold">
                      <span>{swDiagnosticReport.swControlled ? 'SW Active' : 'SW Pending/Dev'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {currentLang === 'mr'
                          ? `SW कॅश: ${formatNum(swDiagnosticReport.totalSwCachedItems)} | IDB: ${formatNum(swDiagnosticReport.idbBlobCount)}`
                          : `SW Items: ${swDiagnosticReport.totalSwCachedItems} | IDB: ${swDiagnosticReport.idbBlobCount}`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {swDiagnosticReport.buckets.map((bucket) => (
                        <div
                          key={bucket.cacheName}
                          className="p-3 rounded-2xl border border-white/95 bg-white/80"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-bold text-[#0F2419] truncate">
                              {bucket.cacheName}
                            </span>
                            <span className="text-xs font-extrabold text-[#14452F] font-mono tabular-nums shrink-0">
                              {bucket.verifiedCount}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-[#465E4F]">
                            {bucket.exists ? `Verified ${bucket.verifiedCount}/${bucket.totalEntries}` : 'Empty'}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {swDiagnosticLogs.length > 0 && (
                  <div className="rounded-2xl bg-[#091F15] text-emerald-200 border border-white/10 overflow-hidden">
                    <div className="px-3.5 py-2 bg-[#06160F] border-b border-white/10 flex items-center justify-between text-xs">
                      <span className="font-mono font-bold text-emerald-100 flex items-center gap-1.5">
                        <Terminal className="w-3.5 h-3.5 text-amber-300" />
                        <span>Logs ({swDiagnosticLogs.length})</span>
                      </span>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={handleCopyDiagLogs}
                          className="text-emerald-100/80 hover:text-white flex items-center gap-1 cursor-pointer"
                        >
                          {copiedDiagLogs ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedDiagLogs ? 'Copied' : 'Copy'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSwDiagnosticLogs([])}
                          className="text-emerald-200/70 hover:text-rose-300 flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Clear</span>
                        </button>
                      </div>
                    </div>
                    <div className="p-3 max-h-44 overflow-y-auto font-mono text-xs leading-relaxed space-y-1">
                      {swDiagnosticLogs.map((line, i) => (
                        <div key={`${i}-${line.slice(0, 18)}`} className="text-emerald-100/85">
                          {line}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Row 3.5: Mobile App Folder & Google Play Store Readiness */}
          <div className="glass-card rounded-[28px] p-4 sm:p-5 space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-emerald-100/90 text-[#14452F] flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-extrabold text-[#0F2419] leading-tight">
                    {currentLang === 'mr'
                      ? 'मोबाईल अ‍ॅप फोल्डर व Google Play सज्जता'
                      : currentLang === 'hi'
                      ? 'मोबाइल ऐप फ़ोल्डर व Google Play तैयारी'
                      : 'Mobile App Folder & Google Play Readiness'}
                  </h3>
                  <p className="text-xs text-[#465E4F] mt-0.5 font-mono truncate" data-no-dom-translate="true">
                    {APP_PACKAGE_ID} · v{APP_VERSION}
                  </p>
                </div>
              </div>
              <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-[#14452F] text-xs font-bold">
                <FolderCheck className="w-3.5 h-3.5" />
                <span>{folderStatus?.persisted ? 'Persistent' : 'Local Ready'}</span>
              </span>
            </div>

            {/* Dedicated Device Workspace Folder Hierarchy */}
            <div className="p-3.5 rounded-2xl bg-white/80 border border-white/95 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs font-extrabold text-[#0F2419]">
                <span className="flex items-center gap-1.5 min-w-0">
                  <FolderOpen className="w-4 h-4 text-[#14452F] shrink-0" />
                  <span className="font-mono truncate" data-no-dom-translate="true">
                    {folderStatus?.rootFolderName || 'GrassFieldNotebook'}/
                  </span>
                </span>
                {folderStatus && folderStatus.quotaBytes > 0 && (
                  <span className="text-xs font-mono text-[#465E4F] shrink-0 tabular-nums">
                    {(folderStatus.usageBytes / (1024 * 1024)).toFixed(1)} MB
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5" data-no-dom-translate="true">
                {(folderStatus?.subfolders || [
                  'GrassFieldNotebook/species_images',
                  'GrassFieldNotebook/ai_audio',
                  'GrassFieldNotebook/field_notes'
                ]).map((sub) => {
                  const shortName = sub.split('/').pop() || sub;
                  return (
                    <div
                      key={sub}
                      className="px-2.5 py-1.5 rounded-xl bg-[#EEF6F1] border border-[#14452F]/12 text-xs font-mono font-semibold text-[#14452F] flex items-center gap-1.5 truncate"
                    >
                      <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                      <span className="truncate">{shortName}/</span>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleVerifyAppFolder}
                  disabled={isVerifyingFolder}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#14452F] hover:bg-[#0F3725] text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                >
                  {isVerifyingFolder ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FolderCheck className="w-3.5 h-3.5 text-amber-300" />
                  )}
                  <span>
                    {currentLang === 'mr'
                      ? 'अ‍ॅप फोल्डर तपासा / दुरुस्त करा'
                      : currentLang === 'hi'
                      ? 'ऐप फ़ोल्डर जांचें / ठीक करें'
                      : 'Verify / Repair App Folder'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleExportFolderBackup}
                  disabled={isExportingBackup}
                  className="min-h-[40px] px-3.5 rounded-xl bg-white hover:bg-emerald-50 text-[#14452F] border border-[#14452F]/20 font-bold text-xs flex items-center justify-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                >
                  {isExportingBackup ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Share2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {currentLang === 'mr'
                      ? 'फोल्डर बॅकअप शेअर / जतन करा'
                      : currentLang === 'hi'
                      ? 'फ़ोल्डर बैकअप शेयर / सेव करें'
                      : 'Export / Share Folder Backup'}
                  </span>
                </button>
              </div>

              {folderActionFeedback && (
                <p className="text-xs font-bold text-[#14452F] bg-emerald-50 px-3 py-2 rounded-xl border border-emerald-200/80">
                  {folderActionFeedback}
                </p>
              )}
            </div>

            {/* Play Store Compliance Checklist + Privacy Policy Access */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-white/75 border border-white/90 flex items-center gap-2 text-[#1A3526] font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {currentLang === 'mr'
                    ? 'कस्टम फील्ड ॲटलस लोगो आयकॉन (512px व Adaptive)'
                    : 'Custom Field Atlas Logo Icons (512px & Maskable)'}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-white/75 border border-white/90 flex items-center gap-2 text-[#1A3526] font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {currentLang === 'mr'
                    ? 'Android TWA Manifest व Asset Links सज्ज'
                    : 'Android TWA Manifest & Digital Asset Links'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#14452F]/10">
              <button
                type="button"
                onClick={() => setShowPrivacyModal(true)}
                className="min-h-[38px] px-3 rounded-xl bg-white/85 hover:bg-white text-[#14452F] border border-[#14452F]/20 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>
                  {currentLang === 'mr'
                    ? 'गोपनीयता धोरण वाचा (Privacy Policy)'
                    : currentLang === 'hi'
                    ? 'गोपनीयता नीति पढ़ें (Privacy Policy)'
                    : 'View Privacy Policy'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleCopyPrivacyUrl}
                className="min-h-[38px] px-3 rounded-xl bg-[#EEF6F1] hover:bg-emerald-100/80 text-[#14452F] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedPrivacyUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>
                  {copiedPrivacyUrl
                    ? currentLang === 'mr'
                      ? 'लिंक कॉपी झाली'
                      : 'URL Copied'
                    : currentLang === 'mr'
                    ? 'Play Store Privacy URL कॉपी करा'
                    : 'Copy Privacy Policy URL'}
                </span>
              </button>
            </div>
          </div>

          {/* Row 4: About, Independent Educational Disclaimer & Author Attribution Card */}
          <div className="glass-canopy-tile rounded-[28px] p-5 sm:p-6 text-white space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-12 h-12 rounded-2xl overflow-hidden bg-[#2B5934] ring-1 ring-emerald-200/40 shrink-0 shadow-md">
                  <img
                    src="./assets/aistudio/Gallery_1795653336761_4f76919b.png"
                    alt="Pench Flora Field Atlas Logo"
                    className="w-full h-full object-cover scale-[1.06] block"
                  />
                </div>
                <div className="space-y-1">
                  <h3 className="font-display-atlas text-lg sm:text-xl font-bold text-white leading-snug" data-no-dom-translate="true">
                    Pench Flora &amp; Grassland Field Atlas
                  </h3>
                  <p className="text-xs sm:text-sm text-emerald-100/90 leading-relaxed">
                    {currentLang === 'mr'
                      ? 'पेंच व विदर्भ परिसरातील स्थानिक गवत, वनवृक्ष, वनौषधी व गवताळ परिसंस्थेच्या अभ्यासासाठी स्वतंत्र शैक्षणिक मार्गदर्शक.'
                      : currentLang === 'hi'
                      ? 'पेंच और विदर्भ क्षेत्र की स्थानीय घास, वन वृक्षों, औषधीय पौधों और घासभूमि के अध्ययन हेतु स्वतंत्र शैक्षणिक मार्गदर्शिका।'
                      : 'An independent educational botanical field atlas for studying native grasses, forest trees, medicinal flora, and grassland habitats of the Pench & Vidarbha region.'}
                  </p>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-amber-400/12 border border-amber-300/30 text-xs sm:text-xs text-amber-100 leading-relaxed">
              <strong className="text-amber-300 font-bold">
                {currentLang === 'mr'
                  ? 'शैक्षणिक खुलासा (Non-Official Disclaimer): '
                  : currentLang === 'hi'
                  ? 'शैक्षणिक अस्वीकरण (Disclaimer): '
                  : 'Independent Educational Disclaimer: '}
              </strong>
              {currentLang === 'mr'
                ? 'हे ॲप केवळ वनस्पती अभ्यासासाठी तयार केलेले स्वतंत्र शैक्षणिक संदर्भ साधन आहे. हे महाराष्ट्र वन विभाग, पेंच व्याघ्र प्रकल्प किंवा कोणत्याही शासकीय संस्थेचे अधिकृत ॲप नाही.'
                : currentLang === 'hi'
                ? 'यह ऐप केवल वनस्पति अध्ययन के लिए बनाया गया एक स्वतंत्र शैक्षणिक संदर्भ है। यह महाराष्ट्र वन विभाग, पेंच टाइगर रिज़र्व या किसी भी सरकारी संस्था का आधिकारिक ऐप नहीं है।'
                : 'This app is an independent educational study reference only. It is NOT an official app of, and is not affiliated with or endorsed by, the Maharashtra Forest Department, Pench Tiger Reserve, or any government agency.'}
            </div>

            <div className="pt-3 border-t border-white/15 flex items-center justify-between gap-2 text-xs sm:text-sm" data-no-dom-translate="true">
              <span className="font-semibold text-emerald-300">app by govind mendhe</span>
            </div>
          </div>
      </div>

      {/* Inline Privacy Policy Modal (Dark Glassmorphic + Play Store Compliance) */}
      {showPrivacyModal && (
        <div
          className="fixed inset-0 z-50 bg-[#030F0A]/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-5"
          onClick={() => setShowPrivacyModal(false)}
        >
          <div
            className="glass-crystal-dark w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-[28px] text-white shadow-2xl border border-white/20"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-[#062315]/95 backdrop-blur-md text-white px-4 py-3.5 flex items-center justify-between gap-3 border-b border-white/12">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl overflow-hidden bg-[#2B5934] ring-1 ring-emerald-200/40 shrink-0">
                  <img
                    src="./assets/aistudio/Gallery_1795653336761_4f76919b.png"
                    alt="Pench Flora Field Atlas"
                    className="w-full h-full object-cover scale-[1.06] block"
                  />
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-extrabold truncate">Privacy Policy &amp; Disclaimer</h4>
                  <p className="text-xs text-emerald-200 truncate">Pench Flora &amp; Grassland Field Atlas</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPrivacyModal(false)}
                className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center cursor-pointer"
                aria-label="Close privacy policy"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 space-y-3 text-xs sm:text-sm leading-relaxed text-emerald-50/90">
              <p className="p-3 rounded-2xl bg-white/[0.06] border border-white/12 text-xs text-emerald-100" data-no-dom-translate="true">
                <strong className="text-white">Package:</strong> {APP_PACKAGE_ID} · <strong className="text-white">Version:</strong> {APP_VERSION}
                <br />
                <span className="font-semibold text-emerald-300">app by govind mendhe</span>
              </p>
              <p className="p-3 rounded-2xl bg-amber-400/12 border border-amber-300/30 text-xs text-amber-100">
                <strong className="text-amber-300">Independent Study App Disclaimer:</strong> This application is an
                independent educational botanical study guide. It is not an official application of, and is not
                affiliated with or endorsed by, the Maharashtra Forest Department, Pench Tiger Reserve, or any
                government entity.
              </p>
              <p>
                <strong className="text-emerald-300">1. Local Storage &amp; App Folder:</strong> The app creates a dedicated{' '}
                <code className="text-emerald-200">GrassFieldNotebook/</code> folder inside device storage (Android Documents, OPFS, IndexedDB) so
                botanical species guides, photos, AI voice audio, and field notes work 100% offline in deep forest areas.
              </p>
              <p>
                <strong className="text-emerald-300">2. Zero Ads or Tracking:</strong> This application does not sell personal data, show
                third-party advertising, or run cross-app tracking SDKs.
              </p>
              <p>
                <strong className="text-emerald-300">3. Optional Permissions:</strong> Camera, photo gallery, and GPS coordinates are requested
                strictly when you voluntarily record a field sighting or upload a botanical photo.
              </p>
              <p>
                <strong className="text-emerald-300">4. Community Records &amp; Deletion:</strong> Community species observations or botanical records you choose to submit
                may be synced securely to Firebase or the shared species catalog. To request deletion of your submissions, email{' '}
                <a href="mailto:govind.mendhe@gmail.com" className="text-emerald-300 font-bold underline">
                  govind.mendhe@gmail.com
                </a>
                .
              </p>
              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowPrivacyModal(false)}
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#042114] text-xs font-extrabold cursor-pointer transition-colors"
                >
                  {currentLang === 'mr' ? 'बंद करा' : currentLang === 'hi' ? 'बंद करें' : 'Close'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
