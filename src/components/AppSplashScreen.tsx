import React from 'react';
import { Language } from '../types';

export interface StartupTaskItem {
  id: string;
  labelMr: string;
  labelHi: string;
  labelEn: string;
  status: 'pending' | 'running' | 'done';
  detail?: string;
}

interface AppSplashScreenProps {
  visible: boolean;
  fadingOut: boolean;
  progress: number;
  currentStepLabel: string;
  tasks: StartupTaskItem[];
  lang: Language;
}

/**
 * Pure, minimal launch splash displaying ONLY the custom Pench Flora Field Atlas logo
 * with no extra text or info while background initialization completes.
 */
export const AppSplashScreen: React.FC<AppSplashScreenProps> = ({
  visible,
  fadingOut
}) => {
  if (!visible) return null;

  return (
    <div
      data-no-dom-translate="true"
      aria-label="Pench Flora Field Atlas"
      className={`fixed inset-0 z-[100] flex items-center justify-center p-6 overflow-hidden transition-opacity duration-400 ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
      style={{
        background:
          'radial-gradient(ellipse 85% 65% at 50% 35%, #155136 0%, #0A2E1D 55%, #05160E 100%)'
      }}
    >
      {/* Subtle sunlit glow behind emblem */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-72 h-72 rounded-full blur-3xl opacity-30"
        style={{
          background: 'radial-gradient(circle, #F8BC1C 0%, #10B981 55%, transparent 75%)'
        }}
      />

      {/* Custom Field Atlas Emblem + Attribution */}
      <div className="relative z-10 flex flex-col items-center gap-4">
        <div className="relative">
          <div className="absolute -inset-3 rounded-[36px] bg-gradient-to-br from-emerald-300/30 via-amber-200/20 to-emerald-500/30 blur-lg" />
          <div className="relative w-36 h-36 sm:w-44 sm:h-44 rounded-[30px] overflow-hidden shadow-[0_24px_60px_rgba(0,0,0,0.55)] ring-2 ring-emerald-200/45 bg-[#2B5934]">
            <img
              src="./assets/aistudio/Gallery_1795653336761_4f76919b.png"
              alt="Pench Flora Field Atlas Logo"
              className="w-full h-full object-cover scale-[1.06] block"
            />
          </div>
        </div>
        <p className="text-xs sm:text-sm font-semibold tracking-wide text-emerald-100/85">
          app by govind mendhe
        </p>
      </div>
    </div>
  );
};
