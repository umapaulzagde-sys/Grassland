/**
 * Unified Offline Field Storage Modal (Capacitor Native Android Folders + Desktop Browser Cache Fallback)
 *
 * Preloads & verifies:
 * 1. Species Images:
 *    - On Android APK (Capacitor): persisted permanently in `Documents/GrassFieldNotebook/species_images`
 *    - On Desktop Web: cached in IndexedDB (`offline_image_blobs`) + Service Worker CacheStorage
 * 2. AI Voice Narration Audio (Marathi / English):
 *    - On Android APK (Capacitor): persisted permanently in `Documents/GrassFieldNotebook/ai_audio`
 *    - Bundled pre-generated clips ship inside `public/bundled-media/audio/`
 *    - On Desktop Web: cached in IndexedDB (`pench_ai_voice_vault_v1`)
 */

import React, { useEffect, useState } from 'react';
import {
  Download,
  CheckCircle2,
  X,
  HardDrive,
  Loader2,
  AlertTriangle,
  Database,
  Trash2,
  RefreshCw,
  Volume2,
  Square,
  FolderOpen
} from 'lucide-react';
import { Language } from '../types';
import { healthMonitor } from '../services/healthMonitor';
import { coreGrassSpecies } from '../data/grasses';
import {
  offlineCacheService,
  OfflineStorageStats,
  OFFLINE_DISMISSED_FLAG_KEY
} from '../services/offlineCacheService';
import { nativeStorage } from '../services/nativeStorage';
import { aiVoicePlayer } from '../services/aiVoicePlayer';
import { getOfflineVoiceStats } from '../services/offlineVoiceVault';
import { PWAInstallButton } from './PWAInstallButton';

interface OfflineDownloadModalProps {
  currentLang: Language;
  onClose: () => void;
  onComplete?: () => void;
  onProgressUpdate?: (progress: number) => void;
  isFirstTimePrompt?: boolean;
  onDismissPrompt?: () => void;
}

type VoiceLangChoice = 'mr' | 'en' | 'both';

export const OfflineDownloadModal: React.FC<OfflineDownloadModalProps> = ({
  currentLang,
  onClose,
  onComplete,
  onProgressUpdate,
  isFirstTimePrompt = false,
  onDismissPrompt
}) => {
  const isNative = nativeStorage.isNativePlatform();

  // Species Photos Offline Pack State
  const [isDownloading, setIsDownloading] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [isComplete, setIsComplete] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [localStats, setLocalStats] = useState<OfflineStorageStats | null>(null);

  // AI Voice Audio Offline Download State
  const [voiceLangChoice, setVoiceLangChoice] = useState<VoiceLangChoice>(
    currentLang === 'en' ? 'en' : 'mr'
  );
  const [isDownloadingVoice, setIsDownloadingVoice] = useState(false);
  const [voiceProgress, setVoiceProgress] = useState(0);
  const [voiceStatusLabel, setVoiceStatusLabel] = useState('');
  const [voiceResultNote, setVoiceResultNote] = useState<string | null>(null);
  const [voiceQuotaPaused, setVoiceQuotaPaused] = useState(false);
  const [voiceStats, setVoiceStats] = useState<{
    nativeCount: number;
    bundledCount: number;
    idbCount: number;
    totalCount: number;
    totalBytes: number;
  } | null>(null);

  const totalCount = coreGrassSpecies.length;

  const refreshVoiceStats = () => {
    getOfflineVoiceStats().then(setVoiceStats).catch(() => {});
  };

  useEffect(() => {
    offlineCacheService.getOfflineStats().then(setLocalStats).catch(() => {});
    refreshVoiceStats();
  }, [isComplete]);

  const handleStartOfflinePackDownload = async () => {
    if (isDownloading || isClearing) return;
    setIsDownloading(true);
    setDownloadFailed(false);
    setIsComplete(false);
    setConfirmClear(false);
    setProgress(2);
    if (onProgressUpdate) onProgressUpdate(2);
    setStatusMessage(
      isNative
        ? currentLang === 'mr'
          ? 'सर्व प्रजाती नोंदी व छायाचित्रे GrassFieldNotebook/species_images फोल्डरमध्ये जतन होत आहेत...'
          : currentLang === 'hi'
          ? 'सभी प्रजाति विवरण व फोटो GrassFieldNotebook/species_images फ़ोल्डर में सहेजे जा रहे हैं...'
          : 'Saving species photographs into GrassFieldNotebook/species_images...'
        : currentLang === 'mr'
        ? 'सर्व प्रजाती नोंदी, ओळख की व प्रमाणित छायाचित्रे ब्राउझर कॅशमध्ये जतन होत आहेत...'
        : currentLang === 'hi'
        ? 'सभी प्रजाति विवरण, पहचान कुंजी व प्रमाणित फोटो ब्राउज़र कैश में सहेजे जा रहे हैं...'
        : 'Caching species monographs, identification keys & verified photographs...'
    );

    const success = await healthMonitor.downloadFullOfflinePackage((pct, text) => {
      setProgress(pct);
      if (onProgressUpdate) onProgressUpdate(pct);
      setStatusMessage(text);
    });

    const latestStats = await offlineCacheService.getOfflineStats().catch(() => null);
    if (latestStats) setLocalStats(latestStats);
    setIsDownloading(false);

    if (success) {
      setIsComplete(true);
      if (onProgressUpdate) onProgressUpdate(100);
      if (onComplete) onComplete();
    } else {
      setDownloadFailed(true);
    }
  };

  const handleDownloadAllVoiceAudio = async () => {
    if (isDownloadingVoice) return;
    setIsDownloadingVoice(true);
    setVoiceQuotaPaused(false);
    setVoiceResultNote(null);
    setVoiceProgress(1);
    setVoiceStatusLabel(
      currentLang === 'mr'
        ? 'AI आवाज फाईल्स तयार व जतन केल्या जात आहेत...'
        : 'Preparing AI voice clips for offline forest playback...'
    );

    const langs: Language[] =
      voiceLangChoice === 'both' ? ['mr', 'en'] : [voiceLangChoice];

    try {
      const summary = await aiVoicePlayer.downloadAllSpeciesVoiceAudio(
        coreGrassSpecies,
        langs,
        (info) => {
          setVoiceProgress(info.percent);
          setVoiceStatusLabel(
            `${info.currentLabel} (${info.completed}/${info.total})`
          );
          if (info.quotaPaused) {
            setVoiceQuotaPaused(true);
          }
        }
      );

      refreshVoiceStats();

      if (summary.cancelled) {
        setVoiceResultNote(
          currentLang === 'mr'
            ? `डाऊनलोड थांबवले: ${summary.downloaded} नवीन व ${summary.alreadySaved} आधीचे आवाज जतन आहेत.`
            : `Paused: ${summary.downloaded} new downloaded, ${summary.alreadySaved} already saved offline.`
        );
      } else if (summary.quotaPaused) {
        setVoiceQuotaPaused(true);
        setVoiceResultNote(
          currentLang === 'mr'
            ? `AI आवाज मर्यादेमुळे तात्पुरते थांबवले. ${summary.downloaded} नवीन व ${summary.alreadySaved} जतन आहेत — काही मिनिटांनी पुन्हा क्लिक करताच उरलेले डाऊनलोड होतील.`
            : `Paused temporarily due to TTS rate limit. ${summary.downloaded} new + ${summary.alreadySaved} saved — tap again shortly to resume remaining clips.`
        );
      } else {
        setVoiceResultNote(
          isNative
            ? currentLang === 'mr'
              ? `✓ पूर्ण! ${summary.downloaded} नवीन व ${summary.alreadySaved} आधीचे AI आवाज GrassFieldNotebook/ai_audio फोल्डरमध्ये जतन झाले.`
              : `✓ Done! ${summary.downloaded} new + ${summary.alreadySaved} existing AI voice clips stored in GrassFieldNotebook/ai_audio.`
            : currentLang === 'mr'
            ? `✓ पूर्ण! ${summary.downloaded} नवीन व ${summary.alreadySaved} आधीचे AI आवाज ऑफलाईन जतन झाले.`
            : `✓ Done! ${summary.downloaded} new + ${summary.alreadySaved} existing AI voice clips saved offline.`
        );
      }
    } catch {
      setVoiceResultNote(
        currentLang === 'mr'
          ? 'AI आवाज डाऊनलोड करताना त्रुटी आली. इंटरनेट तपासून पुन्हा प्रयत्न करा.'
          : 'Could not complete AI voice download. Check internet connection and try again.'
      );
    } finally {
      setIsDownloadingVoice(false);
    }
  };

  const handleCancelVoiceDownload = () => {
    aiVoicePlayer.cancelBatchVoiceDownload();
  };

  const handleClearCache = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setIsClearing(true);
    setConfirmClear(false);
    try {
      await offlineCacheService.clearOfflineCache();
      const latestStats = await offlineCacheService.getOfflineStats().catch(() => null);
      setLocalStats(latestStats);
      setIsComplete(false);
      setProgress(0);
      setStatusMessage('');
    } finally {
      setIsClearing(false);
    }
  };

  const handleLaterClick = () => {
    try {
      localStorage.setItem(OFFLINE_DISMISSED_FLAG_KEY, 'true');
    } catch {}
    if (onDismissPrompt) {
      onDismissPrompt();
    } else {
      onClose();
    }
  };

  const savedMb = localStats ? (localStats.totalBytes / (1024 * 1024)).toFixed(1) : '0.0';
  const hasCachedPhotos = Boolean(localStats && localStats.count > 0);
  const savedVoiceMb = voiceStats ? (voiceStats.totalBytes / (1024 * 1024)).toFixed(1) : '0.0';
  const isBusy = isDownloading || isClearing || isDownloadingVoice;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-emerald-800/20 space-y-4 animate-in fade-in zoom-in-95 duration-200 max-h-[92vh] overflow-y-auto">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center space-x-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 border border-emerald-300 flex items-center justify-center text-emerald-800 shrink-0">
              {isNative ? <FolderOpen className="w-6 h-6" /> : <Database className="w-6 h-6" />}
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-stone-900">
                {isNative
                  ? currentLang === 'mr'
                    ? 'जंगलात १००% ऑफलाईन स्टोरेज (Android फोल्डर)'
                    : currentLang === 'hi'
                    ? 'जंगल के लिए 100% ऑफ़लाइन स्टोरेज (Android फ़ोल्डर)'
                    : 'Offline Forest Pack (Android Device Storage)'
                  : isFirstTimePrompt
                  ? currentLang === 'mr'
                    ? 'जंगलात ऑफलाईन वापरण्यासाठी संपूर्ण डेटा जतन करा'
                    : currentLang === 'hi'
                    ? 'जंगल में ऑफ़लाइन उपयोग के लिए सारा डेटा सहेजें'
                    : 'Save Full App & All Photos for Offline Use'
                  : currentLang === 'mr'
                  ? 'संपूर्ण ऑफलाईन डेटा, फोटो व AI आवाज स्टोरेज'
                  : currentLang === 'hi'
                  ? 'संपूर्ण ऑफ़लाइन डेटा, फोटो व AI आवाज़ स्टोरेज'
                  : 'Complete Offline Photos & AI Voice Storage'}
              </h3>
              <p className="text-xs text-stone-500 mt-0.5">
                {isNative
                  ? 'Documents/GrassFieldNotebook/{species_images, ai_audio, field_notes}'
                  : currentLang === 'mr'
                  ? 'सर्व प्रजाती, झाडांचे फोटो व AI आवाज ऑफलाईन वापरासाठी जतन होतात'
                  : currentLang === 'hi'
                  ? 'सभी प्रजातियाँ, पेड़ों के फोटो और AI आवाज़ ऑफ़लाइन उपयोग हेतु सेव होते हैं'
                  : 'Stores species catalog, photographs, and AI audio for zero-network forest beats'}
              </p>
            </div>
          </div>

          <button
            onClick={handleLaterClick}
            disabled={isBusy}
            className="p-1.5 rounded-full hover:bg-stone-100 text-stone-400 hover:text-stone-600 transition-colors disabled:opacity-40 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Section 1: Species Photos Coverage Summary Card */}
        <div className="bg-emerald-50/75 rounded-2xl p-4 border border-emerald-200 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-emerald-950 flex items-center space-x-1.5">
              <HardDrive className="w-4 h-4 text-emerald-700" />
              <span>
                {isNative
                  ? currentLang === 'mr'
                    ? `अँड्रॉइड फोटो फोल्डर (${totalCount} प्रजाती)`
                    : `Android Species Images (${totalCount} species)`
                  : currentLang === 'mr'
                  ? `ऑफलाईन फोटो साठवणूक (${totalCount} प्रजाती)`
                  : `Offline Species Images (${totalCount} species)`}
              </span>
            </span>
            <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-emerald-200/80 text-emerald-950">
              {hasCachedPhotos
                ? `${localStats?.count} Photos • ${savedMb} MB`
                : isNative
                ? 'Native Folder'
                : 'Cache + IDB'}
            </span>
          </div>

          <ul className="space-y-1 text-stone-700 ml-5 list-disc leading-relaxed">
            <li>
              <strong>
                {currentLang === 'mr'
                  ? 'सर्व गवत, द्विदल, वनौषधी, तणे व जंगल वृक्ष:'
                  : 'All Grass, Legume, Medicinal, Weed & Forest Tree Photos:'}
              </strong>{' '}
              {currentLang === 'mr'
                ? 'मुख्य फोटो, बियाणे व जंगल झाडांचे तिन्ही ऋतू (पावसाळा/हिवाळा/उन्हाळा) + खोड/पाने/फुले/फळे सर्व फोटो साठवले जातात.'
                : 'Downloads hero, seed, gallery images plus all 3 seasonal & 4 anatomical tree photos.'}
            </li>
            <li>
              <strong>
                {isNative
                  ? currentLang === 'mr'
                    ? 'कायमस्वरूपी Android स्टोरेज:'
                    : 'Persistent Android Folder:'
                  : currentLang === 'mr'
                  ? 'पूर्ण ऑफलाईन वनस्पती कोश:'
                  : 'Complete Offline Botanical Atlas:'}
              </strong>{' '}
              {isNative
                ? currentLang === 'mr'
                  ? 'सर्व फोटो थेट GrassFieldNotebook/species_images फोल्डरमध्ये कायमस्वरूपी जतन होतात — ब्राउझर कॅश पुसला तरी फोटो सुरक्षित राहतात.'
                  : 'Images are written directly to Documents/GrassFieldNotebook/species_images on device storage for permanent zero-internet access.'
                : currentLang === 'mr'
                ? 'ॲप प्रणाली, सर्व प्रजाती नोंदी व ओळख की थेट लोकल स्टोरेज व IndexedDB मध्ये जतन होतात — शून्य नेटवर्क क्षेत्रातही पूर्ण कार्यरत.'
                : 'Application shell, taxonomic monographs & identification keys load directly from local IndexedDB & CacheStorage.'}
            </li>
          </ul>

          {hasCachedPhotos && !isDownloading && (
            <div className="mt-2 pt-2 border-t border-emerald-200 text-xs font-bold text-emerald-900 flex items-center justify-between">
              <span>
                {isNative
                  ? currentLang === 'mr'
                    ? `जतन केलेले फोटो (species_images): ${localStats?.count} (${savedMb} MB)`
                    : `Saved in species_images: ${localStats?.count} photos (${savedMb} MB)`
                  : currentLang === 'mr'
                  ? `सध्या ब्राउझरमध्ये जतन: ${localStats?.count} फोटो (${savedMb} MB)`
                  : `Currently cached locally: ${localStats?.count} photos (${savedMb} MB)`}
              </span>
              {localStats?.isReady && <span className="text-emerald-700">✓ Offline Ready</span>}
            </div>
          )}
        </div>

        {/* Photo Download Progress Display */}
        {isDownloading && (
          <div className="space-y-2 py-2 bg-stone-50 p-3.5 rounded-2xl border border-stone-200">
            <div className="flex items-center justify-between text-xs font-bold text-stone-700 gap-2">
              <span className="flex items-center space-x-1.5 text-emerald-800 min-w-0">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-700 shrink-0" />
                <span className="truncate">{statusMessage}</span>
              </span>
              <span className="font-mono text-emerald-900 shrink-0 tabular-nums">{progress}%</span>
            </div>
            <div className="w-full bg-stone-200 rounded-full h-3.5 overflow-hidden">
              <div
                className="bg-emerald-600 h-full rounded-full transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="text-xs text-stone-500">
              {currentLang === 'mr'
                ? 'कृपया डाऊनलोड पूर्ण होईपर्यंत स्क्रीन बंद करू नका. बंद पडल्यास पुन्हा क्लिक करताच उरलेले फोटो तिथून पुढे सेव्ह होतील.'
                : 'Please keep this screen open until download finishes. Interrupted downloads resume automatically from saved photos.'}
            </p>
          </div>
        )}

        {/* Failure Warning */}
        {downloadFailed && (
          <div className="bg-red-50 rounded-2xl p-3.5 border border-red-300 text-xs text-red-900 flex items-start space-x-2">
            <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            <span>
              {statusMessage ||
                (currentLang === 'mr'
                  ? 'ऑफलाईन डेटा डाऊनलोड होऊ शकला नाही. इंटरनेट तपासून पुन्हा प्रयत्न करा.'
                  : 'Offline download failed. Please check internet connection and try again.')}
            </span>
          </div>
        )}

        {/* Completed State */}
        {isComplete && (
          <div className="bg-emerald-100/90 rounded-2xl p-4 border border-emerald-400 text-center space-y-2">
            <CheckCircle2 className="w-8 h-8 text-emerald-800 mx-auto" />
            <h4 className="text-sm font-black text-emerald-950">
              {currentLang === 'mr'
                ? 'सर्व वनस्पती नोंदी व छायाचित्रे ऑफलाईन वापरासाठी सज्ज आहेत'
                : currentLang === 'hi'
                ? 'सभी प्रजाति विवरण एवं छायाचित्र ऑफ़लाइन उपयोग हेतु तैयार हैं'
                : 'Complete Botanical Atlas & Photographs Saved Offline'}
            </h4>
            <p className="text-xs text-emerald-900 font-medium">
              {isNative
                ? currentLang === 'mr'
                  ? `${localStats?.count || 0} प्रमाणित छायाचित्रे (${savedMb} MB) GrassFieldNotebook/species_images फोल्डरमध्ये जतन झाली आहेत.`
                  : `Stored ${localStats?.count || 0} verified photographs (${savedMb} MB) in Documents/GrassFieldNotebook/species_images.`
                : currentLang === 'mr'
                ? `${localStats?.count || 0} प्रमाणित छायाचित्रे (${savedMb} MB) आणि ${totalCount} प्रजाती नोंदी लोकल साठवणुकीत जतन झाल्या आहेत.`
                : `Stored ${localStats?.count || 0} verified photographs (${savedMb} MB) and ${totalCount} species monographs in local storage.`}
            </p>
            {!isNative && (
              <div className="pt-1">
                <PWAInstallButton currentLang={currentLang} />
              </div>
            )}
          </div>
        )}

        {/* Primary Photo Pack Action Buttons */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          {!isComplete ? (
            <button
              onClick={handleStartOfflinePackDownload}
              disabled={isBusy}
              className="flex-1 py-3 px-4 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white font-bold text-xs sm:text-sm flex items-center justify-center space-x-2 shadow-md transition-all disabled:opacity-60 min-h-[44px] cursor-pointer"
            >
              {hasCachedPhotos ? (
                <RefreshCw className="w-4 h-4 shrink-0" />
              ) : (
                <Download className="w-4 h-4 shrink-0" />
              )}
              <span>
                {isDownloading
                  ? currentLang === 'mr'
                    ? `जतन सुरू (${progress}%)...`
                    : `Saving (${progress}%)...`
                  : hasCachedPhotos
                  ? currentLang === 'mr'
                    ? 'उरलेले / नवीन फोटो अद्यतन करा'
                    : 'Update & Verify Missing Offline Photos'
                  : isNative
                  ? currentLang === 'mr'
                    ? 'सर्व प्रजाती फोटो Android फोल्डरमध्ये सेव्ह करा'
                    : 'Download All Species Photos to Device Folder'
                  : currentLang === 'mr'
                  ? 'सर्व डेटा व फोटो ऑफलाईन डाऊनलोड करा'
                  : currentLang === 'hi'
                  ? 'सारा डेटा व सभी फोटो ऑफ़लाइन डाउनलोड करें'
                  : 'Download All Species Data & Photos Offline'}
              </span>
            </button>
          ) : (
            <button
              onClick={onClose}
              className="flex-1 py-3 px-4 rounded-xl bg-[#2E7D32] hover:bg-[#1B5E20] text-white font-bold text-xs sm:text-sm flex items-center justify-center space-x-2 shadow-lg transition-all active:scale-95 cursor-pointer min-h-[44px]"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-300" />
              <span>
                {currentLang === 'mr'
                  ? 'ॲपमध्ये प्रवेश करा (ऑफलाईन सज्ज) ➔'
                  : 'Enter App (Offline Ready) ➔'}
              </span>
            </button>
          )}

          {!isComplete && (
            <button
              onClick={handleLaterClick}
              disabled={isBusy}
              className="px-4 py-3 rounded-xl border border-stone-300 text-stone-700 hover:bg-stone-50 text-xs font-bold transition-colors disabled:opacity-50 min-h-[44px] cursor-pointer"
            >
              {isFirstTimePrompt
                ? currentLang === 'mr'
                  ? 'नंतर करा'
                  : 'Later'
                : currentLang === 'mr'
                ? 'बंद करा'
                : 'Close'}
            </button>
          )}
        </div>

        {/* Section 2: Download All AI Voice Audio for Offline */}
        <div className="bg-amber-50/75 rounded-2xl p-4 border border-amber-200 space-y-3 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center space-x-2">
              <div className="w-8 h-8 rounded-xl bg-amber-200/80 text-amber-950 flex items-center justify-center shrink-0">
                <Volume2 className="w-4 h-4" />
              </div>
              <div>
                <h4 className="font-bold text-stone-900 text-xs sm:text-sm">
                  {currentLang === 'mr'
                    ? 'सर्व AI आवाज ऑडिओ ऑफलाईन डाऊनलोड करा'
                    : currentLang === 'hi'
                    ? 'सभी AI वॉइस ऑडियो ऑफ़लाइन डाउनलोड करें'
                    : 'Download All AI Voice Audio for Offline'}
                </h4>
                <p className="text-[11px] text-stone-600 mt-0.5">
                  {isNative
                    ? currentLang === 'mr'
                      ? 'AI मराठी/इंग्रजी आवाज थेट GrassFieldNotebook/ai_audio फोल्डरमध्ये जतन होतात (जंगलात इंटरनेटविना ऐका).'
                      : 'Saves Marathi/English AI voice clips into GrassFieldNotebook/ai_audio for zero-internet forest playback.'
                    : currentLang === 'mr'
                    ? 'ऑनलाईन असताना AI मराठी/इंग्रजी आवाज जतन करा आणि जंगलात इंटरनेटविना ऐका.'
                    : 'Pre-save Marathi/English AI voice audio while online for offline forest playback.'}
                </p>
              </div>
            </div>
            <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-amber-200/80 text-amber-950 shrink-0">
              {voiceStats ? `${voiceStats.totalCount} Clips • ${savedVoiceMb} MB` : '0 Clips'}
            </span>
          </div>

          {/* Language Selector */}
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'mr', label: currentLang === 'mr' ? 'मराठी (Marathi)' : 'Marathi (MR)' },
                { id: 'en', label: currentLang === 'mr' ? 'इंग्रजी (English)' : 'English (EN)' },
                { id: 'both', label: currentLang === 'mr' ? 'दोन्ही (MR + EN)' : 'Both (MR + EN)' }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={isDownloadingVoice}
                onClick={() => setVoiceLangChoice(opt.id)}
                className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                  voiceLangChoice === opt.id
                    ? 'bg-amber-800 text-white border-amber-900'
                    : 'bg-white text-stone-700 border-amber-300/80 hover:bg-amber-100/70'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Voice Batch Progress */}
          {isDownloadingVoice && (
            <div className="space-y-1.5 bg-white/90 p-3 rounded-xl border border-amber-200">
              <div className="flex items-center justify-between text-[11px] font-bold text-amber-950 gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-700 shrink-0" />
                  <span className="truncate">{voiceStatusLabel}</span>
                </span>
                <span className="font-mono shrink-0 tabular-nums">{voiceProgress}%</span>
              </div>
              <div className="w-full bg-amber-100 rounded-full h-2.5 overflow-hidden">
                <div
                  className="bg-amber-600 h-full rounded-full transition-all duration-300"
                  style={{ width: `${voiceProgress}%` }}
                />
              </div>
            </div>
          )}

          {voiceResultNote && (
            <p
              className={`text-[11px] font-medium p-2.5 rounded-xl border ${
                voiceQuotaPaused
                  ? 'bg-amber-100/90 text-amber-950 border-amber-300'
                  : 'bg-emerald-50 text-emerald-900 border-emerald-200'
              }`}
            >
              {voiceResultNote}
            </p>
          )}

          <div className="flex items-center gap-2">
            {!isDownloadingVoice ? (
              <button
                type="button"
                onClick={handleDownloadAllVoiceAudio}
                disabled={isDownloading || isClearing}
                className="flex-1 py-2.5 px-3.5 rounded-xl bg-amber-800 hover:bg-amber-900 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-all disabled:opacity-50 min-h-[40px] cursor-pointer"
              >
                <Volume2 className="w-4 h-4 shrink-0" />
                <span>
                  {currentLang === 'mr'
                    ? 'सर्व AI आवाज ऑडिओ ऑफलाईन डाऊनलोड करा'
                    : currentLang === 'hi'
                    ? 'सभी AI वॉइस ऑडियो ऑफ़लाइन डाउनलोड करें'
                    : 'Download All AI Voice Audio for Offline'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCancelVoiceDownload}
                className="flex-1 py-2.5 px-3.5 rounded-xl bg-stone-800 hover:bg-stone-900 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-all min-h-[40px] cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {currentLang === 'mr' ? 'आवाज डाऊनलोड थांबवा' : 'Stop Voice Download'}
                </span>
              </button>
            )}
          </div>
        </div>

        {!isNative && !isComplete && !isDownloading && (
          <div className="pt-0.5">
            <PWAInstallButton currentLang={currentLang} />
          </div>
        )}

        {/* Optional Cache Clear Footer */}
        {hasCachedPhotos && !isDownloading && (
          <div className="pt-2 border-t border-stone-200 flex items-center justify-between text-xs text-stone-500">
            <span>
              {confirmClear
                ? currentLang === 'mr'
                  ? 'खात्री आहे का? सर्व जतन केलेले फोटो पुसले जातील.'
                  : 'Tap again to confirm clearing saved offline photos.'
                : currentLang === 'mr'
                ? 'जतन केलेले फोटो साफ करायचे असल्यास:'
                : 'Need to free space or re-download cleanly?'}
            </span>
            <button
              type="button"
              onClick={handleClearCache}
              disabled={isClearing || isDownloadingVoice}
              className={`inline-flex items-center space-x-1 font-bold px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                confirmClear
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'text-red-700 hover:bg-red-50'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {confirmClear
                  ? currentLang === 'mr'
                    ? 'हो, फोटो पुसा'
                    : 'Confirm Clear'
                  : currentLang === 'mr'
                  ? 'कॅश साफ करा'
                  : 'Clear Cache'}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
