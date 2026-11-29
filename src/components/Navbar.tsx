import React, { useState, useRef, useEffect } from 'react';
import { Volume2, VolumeX, Plus, Minus, Sun, Moon, Type } from 'lucide-react';
import { Language, MonitorHealthState } from '../types';
import { toMarathiNumerals } from '../utils/translationEngine';
import { PenchTigerReserveLogo } from './PenchTigerReserveLogo';
import {
  getSavedSunlightMode,
  applySunlightMode,
  SUNLIGHT_MODE_EVENT
} from '../utils/sunlightMode';
import { getSavedFontScale, applyFontScale } from '../utils/fontScale';

interface NavbarProps {
  currentLang: Language;
  onLanguageChange: (lang: Language) => void;
  monitorState?: MonitorHealthState;
  onOpenMonitor?: () => void;
  onOpenOfflineDownload?: () => void;
  onGoHome?: () => void;
  onOpenAiAudit?: () => void;
  isDownloading?: boolean;
  downloadProgress?: number;
  isOfflineReady?: boolean;
  auditFixesCount?: number;
  onOpenTranslator?: () => void;
  dataUpdatedAt?: number;
  isSyncingIncremental?: boolean;
  incrementalSyncNote?: string;
  forestSoundEnabled?: boolean;
  forestVolume?: number;
  onToggleForestSound?: () => void;
  onChangeForestVolume?: (vol: number) => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentLang,
  onLanguageChange,
  onGoHome,
  forestSoundEnabled = false,
  forestVolume = 0.22,
  onToggleForestSound,
  onChangeForestVolume
}) => {
  const [showVolumePopover, setShowVolumePopover] = useState(false);
  const [showDisplayPopover, setShowDisplayPopover] = useState(false);
  const [sunlightMode, setSunlightMode] = useState<boolean>(() => getSavedSunlightMode());
  const [fontScale, setFontScale] = useState<number>(() => getSavedFontScale());
  const volumeBoxRef = useRef<HTMLDivElement>(null);
  const displayBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onSunChange = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      setSunlightMode(typeof detail === 'boolean' ? detail : getSavedSunlightMode());
    };
    window.addEventListener(SUNLIGHT_MODE_EVENT, onSunChange);
    return () => window.removeEventListener(SUNLIGHT_MODE_EVENT, onSunChange);
  }, []);

  useEffect(() => {
    if (!showVolumePopover && !showDisplayPopover) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (volumeBoxRef.current && !volumeBoxRef.current.contains(e.target as Node)) {
        setShowVolumePopover(false);
      }
      if (displayBoxRef.current && !displayBoxRef.current.contains(e.target as Node)) {
        setShowDisplayPopover(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showVolumePopover, showDisplayPopover]);

  useEffect(() => {
    if (!forestSoundEnabled) {
      setShowVolumePopover(false);
    }
  }, [forestSoundEnabled]);

  const handleToggleSunlight = () => {
    const next = applySunlightMode(!sunlightMode);
    setSunlightMode(next);
  };

  const handleSetFontScale = (next: number) => {
    const applied = applyFontScale(next);
    setFontScale(applied);
  };

  const handleSelectLanguage = (lang: Language) => {
    onLanguageChange(lang);
    try {
      localStorage.setItem('app_language', lang);
      if (lang === 'mr') {
        localStorage.setItem('offline_marathi_saved', 'true');
        localStorage.setItem('offline_marathi_timestamp', Date.now().toString());
      }
    } catch {}
  };

  const handleSpeakerClick = () => {
    if (!onToggleForestSound) return;
    setShowDisplayPopover(false);
    if (!forestSoundEnabled) {
      onToggleForestSound();
      setShowVolumePopover(true);
    } else if (showVolumePopover) {
      onToggleForestSound();
      setShowVolumePopover(false);
    } else {
      setShowVolumePopover(true);
    }
  };

  const adjustVolume = (delta: number) => {
    if (!onChangeForestVolume) return;
    const next = Math.max(0.08, Math.min(0.95, Number((forestVolume + delta).toFixed(2))));
    onChangeForestVolume(next);
  };

  const volumePercent = Math.round((forestVolume / 0.95) * 100);

  return (
    <header className="sticky top-0 z-40 print:hidden bg-[#061810]/82 backdrop-blur-xl text-white border-b border-white/10 shadow-[0_6px_22px_rgba(0,0,0,0.28)]">
      <div className="max-w-7xl mx-auto px-3 sm:px-5 h-12 sm:h-14 flex items-center justify-between gap-2">
        {/* Left Zone: Pench Emblem + Compact Unified Brand Name */}
        <button
          type="button"
          onClick={onGoHome}
          data-no-dom-translate="true"
          className="flex items-center gap-2 min-w-0 text-left cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-xl py-0.5"
        >
          <PenchTigerReserveLogo size={28} className="shrink-0 group-hover:scale-105 transition-transform" />
          <span className="font-display-atlas text-sm sm:text-[15px] font-semibold tracking-tight text-white truncate">
            Pench Flora &amp; Grassland Field Atlas
          </span>
        </button>

        {/* Right Zone: Sunlight Mode + Font Size + Speaker + Language Switcher */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Quick Sunlight / High-Glare Field Mode & Text Size Control */}
          <div ref={displayBoxRef} className="relative flex items-center gap-1">
            <button
              type="button"
              onClick={handleToggleSunlight}
              aria-label={sunlightMode ? 'Switch to forest glass mode' : 'Switch to high-contrast sunlight mode'}
              title={
                sunlightMode
                  ? currentLang === 'mr'
                    ? 'सामान्य गडद मोड सुरू करा'
                    : 'Switch to Forest Glass Mode'
                  : currentLang === 'mr'
                  ? 'उन्हातील स्पष्ट वाचन मोड (Sunlight Mode)'
                  : 'High-Contrast Sunlight Field Mode'
              }
              className={`w-8 h-8 rounded-xl flex items-center justify-center border transition-all cursor-pointer shrink-0 ${
                sunlightMode
                  ? 'bg-amber-400/25 border-amber-500/60 text-amber-700'
                  : 'bg-white/8 border-white/12 text-amber-200/85 hover:text-amber-200 hover:bg-white/15'
              }`}
            >
              {sunlightMode ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => {
                setShowVolumePopover(false);
                setShowDisplayPopover((prev) => !prev);
              }}
              aria-label="Text size"
              title={currentLang === 'mr' ? 'अक्षर आकार बदला' : 'Adjust text size'}
              className={`w-8 h-8 rounded-xl flex items-center justify-center border transition-all cursor-pointer shrink-0 ${
                Math.abs(fontScale - 1) > 0.03 || showDisplayPopover
                  ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-300'
                  : 'bg-white/8 border-white/12 text-emerald-100/80 hover:text-white hover:bg-white/15'
              }`}
            >
              <Type className="w-3.5 h-3.5" />
            </button>

            {showDisplayPopover && (
              <div className="absolute right-0 top-10 w-56 rounded-2xl bg-[#071D12]/98 backdrop-blur-xl border border-white/15 shadow-2xl p-3 space-y-2.5 z-50">
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-white">
                  <span>{currentLang === 'mr' ? 'अक्षर आकार' : currentLang === 'hi' ? 'फ़ॉन्ट आकार' : 'Text Size'}</span>
                  <span className="font-mono text-emerald-300 tabular-nums">{Math.round(fontScale * 100)}%</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { val: 0.9, labelMr: 'लहान', labelHi: 'छोटा', labelEn: 'Small' },
                    { val: 1.0, labelMr: 'मध्यम', labelHi: 'सामान्य', labelEn: 'Medium' },
                    { val: 1.2, labelMr: 'मोठे', labelHi: 'बड़ा', labelEn: 'Large' }
                  ].map((opt) => {
                    const active = Math.abs(fontScale - opt.val) < 0.06;
                    return (
                      <button
                        key={opt.val}
                        type="button"
                        onClick={() => handleSetFontScale(opt.val)}
                        className={`min-h-[34px] px-2 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          active
                            ? 'bg-emerald-500 text-[#051B10]'
                            : 'bg-white/10 hover:bg-white/18 text-emerald-100'
                        }`}
                      >
                        {currentLang === 'mr' ? opt.labelMr : currentLang === 'hi' ? opt.labelHi : opt.labelEn}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={handleToggleSunlight}
                  className="w-full min-h-[36px] px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/18 border border-white/12 text-xs font-semibold text-white flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Sun className="w-3.5 h-3.5 text-amber-300" />
                    <span>{currentLang === 'mr' ? 'सूर्यप्रकाश मोड' : currentLang === 'hi' ? 'धूप मोड' : 'Sunlight Mode'}</span>
                  </span>
                  <span className="text-[11px] font-bold text-emerald-300">
                    {sunlightMode
                      ? currentLang === 'mr' ? 'सुरू' : 'ON'
                      : currentLang === 'mr' ? 'बंद' : 'OFF'}
                  </span>
                </button>
              </div>
            )}
          </div>

          {onToggleForestSound && (
            <div ref={volumeBoxRef} className="relative">
              <button
                type="button"
                onClick={handleSpeakerClick}
                aria-label={forestSoundEnabled ? 'Sound controls' : 'Turn sound on'}
                title={
                  forestSoundEnabled
                    ? currentLang === 'mr'
                      ? 'आवाज नियंत्रण / बंद करा'
                      : 'Volume / Mute'
                    : currentLang === 'mr'
                    ? 'सौम्य ध्वनी सुरू करा'
                    : 'Turn sound on'
                }
                className={`w-8 h-8 rounded-xl flex items-center justify-center border transition-all cursor-pointer shrink-0 ${
                  forestSoundEnabled
                    ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-300 hover:bg-emerald-500/35'
                    : 'bg-white/8 border-white/12 text-emerald-100/75 hover:text-white hover:bg-white/15'
                }`}
              >
                {forestSoundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
              </button>

              {forestSoundEnabled && showVolumePopover && onChangeForestVolume && (
                <div className="absolute right-0 mt-2 w-48 rounded-2xl bg-[#071D12]/96 backdrop-blur-xl border border-white/15 shadow-2xl p-2.5 space-y-2 z-50">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-emerald-100">
                    <span className="tabular-nums text-emerald-300">
                      {currentLang === 'mr'
                        ? `आवाज ${toMarathiNumerals(volumePercent)}%`
                        : currentLang === 'hi'
                        ? `आवाज़ ${toMarathiNumerals(volumePercent)}%`
                        : `Volume ${volumePercent}%`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onToggleForestSound();
                        setShowVolumePopover(false);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/10 hover:bg-rose-500/25 text-emerald-50 hover:text-rose-200 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <VolumeX className="w-3 h-3" />
                      <span>{currentLang === 'mr' ? 'बंद' : currentLang === 'hi' ? 'बंद' : 'Off'}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => adjustVolume(-0.14)}
                      aria-label="Decrease volume"
                      className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="range"
                      min={0.08}
                      max={0.95}
                      step={0.05}
                      value={forestVolume}
                      onChange={(e) => onChangeForestVolume(parseFloat(e.target.value))}
                      aria-label="Sound volume"
                      className="w-full h-1.5 accent-emerald-400 cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => adjustVolume(0.14)}
                      aria-label="Increase volume"
                      className="w-7 h-7 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 text-emerald-200 flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Unified Language Switcher (Crisp Vibrant Emerald Active State) */}
          <div
            data-no-dom-translate="true"
            role="group"
            aria-label="Language"
            className="flex items-center bg-white/8 rounded-xl p-0.5 border border-white/12 text-xs font-semibold"
          >
            {(['mr', 'hi', 'en'] as Language[]).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => handleSelectLanguage(lang)}
                className={`min-h-[28px] px-2 rounded-[9px] transition-all cursor-pointer whitespace-nowrap ${
                  currentLang === lang
                    ? 'bg-[#10B981] text-white font-semibold shadow-[0_2px_10px_rgba(16,185,129,0.45)]'
                    : 'text-emerald-100/80 hover:text-white hover:bg-white/8'
                }`}
              >
                {lang === 'mr' ? 'मराठी' : lang === 'hi' ? 'हिंदी' : 'Eng'}
              </button>
            ))}
          </div>
        </div>
      </div>
    </header>
  );
};

