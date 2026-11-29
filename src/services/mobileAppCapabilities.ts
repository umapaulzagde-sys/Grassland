/**
 * Native Mobile App Capabilities & Dedicated Storage Workspace (Android APK / Play Store TWA / PWA)
 * - Creates & maintains a structured app folder hierarchy (`PenchFloraAtlas/`) in device storage (OPFS)
 *   with subfolders: `catalog/`, `photos/`, `observations/`, `exports/`, `translations/`
 * - Requests persistent storage (`navigator.storage.persist()`) so Android never evicts offline atlas data
 * - Provides live storage quota inspection, haptic feedback, wake lock, and native file sharing/export
 */

import { nativeStorage, NATIVE_ROOT_DIR, NATIVE_IMAGES_DIR, NATIVE_AUDIO_DIR, NATIVE_NOTES_DIR } from './nativeStorage';

export interface AppFolderStatus {
  initialized: boolean;
  rootFolderName: string;
  subfolders: string[];
  opfsSupported: boolean;
  nativeFsSupported?: boolean;
  persisted: boolean;
  isStandaloneApp: boolean;
  fileCount: number;
  usageBytes: number;
  quotaBytes: number;
  lastInitializedAt: number;
  appVersion: string;
}

export const APP_VERSION = '2.4.0';
export const APP_PACKAGE_ID = 'in.pench.flora.atlas';
export const APP_ROOT_FOLDER = NATIVE_ROOT_DIR;
export const APP_SUBFOLDERS = ['species_images', 'ai_audio', 'field_notes'] as const;

const WORKSPACE_META_KEY = 'pench_atlas_workspace_meta_v1';

let cachedFolderStatus: AppFolderStatus | null = null;
let wakeLockSentinel: any = null;

export function isRunningAsInstalledApp(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
    document.referrer.startsWith('android-app://')
  );
}

export function triggerHaptic(pattern: number | number[] = 12) {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(pattern);
    }
  } catch {}
}

export async function requestFieldWakeLock(): Promise<boolean> {
  try {
    const nav = navigator as any;
    if (nav?.wakeLock?.request) {
      wakeLockSentinel = await nav.wakeLock.request('screen');
      return true;
    }
  } catch {}
  return false;
}

export async function releaseFieldWakeLock(): Promise<void> {
  try {
    if (wakeLockSentinel) {
      await wakeLockSentinel.release();
      wakeLockSentinel = null;
    }
  } catch {}
}

async function writeOpfsJsonFile(dir: any, fileName: string, payload: unknown): Promise<boolean> {
  try {
    const fileHandle = await dir.getFileHandle(fileName, { create: true });
    if (typeof fileHandle.createWritable === 'function') {
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(payload, null, 2));
      await writable.close();
      return true;
    }
  } catch {}
  return false;
}

async function countOpfsFiles(dir: any): Promise<number> {
  let count = 0;
  try {
    if (typeof dir.values === 'function') {
      for await (const entry of dir.values()) {
        if (entry.kind === 'file') {
          count++;
        } else if (entry.kind === 'directory') {
          count += await countOpfsFiles(entry);
        }
      }
    }
  } catch {}
  return count;
}

/**
 * Initializes the dedicated mobile app folder hierarchy (`PenchFloraAtlas/`) and requests persistent storage.
 * Safe across Android Chrome TWA, WebViews, iOS Safari, and Desktop browsers.
 */
export async function initializeAppWorkspace(speciesCount = 0): Promise<AppFolderStatus> {
  const now = Date.now();
  const isNative = nativeStorage.isNativePlatform();
  const isStandaloneApp = isNative || isRunningAsInstalledApp();
  let persisted = isNative;
  let opfsSupported = false;
  let nativeFsSupported = false;
  let fileCount = 0;
  let usageBytes = 0;
  let quotaBytes = 0;
  const createdSubfolders: string[] = [];

  // 0. Native Android Capacitor Filesystem (Documents/GrassFieldNotebook/{species_images, ai_audio, field_notes})
  const nativeInit = await nativeStorage.initFolders().catch(() => null);
  if (nativeInit?.isNative && nativeInit.initialized) {
    nativeFsSupported = true;
    createdSubfolders.push(NATIVE_IMAGES_DIR, NATIVE_AUDIO_DIR, NATIVE_NOTES_DIR);
    await nativeStorage.saveFieldNote('workspace_info', {
      appName: 'Pench Flora & Grassland Field Atlas',
      attribution: 'app by govind mendhe',
      packageId: APP_PACKAGE_ID,
      version: APP_VERSION,
      speciesCount,
      folders: createdSubfolders,
      lastStartupAt: new Date(now).toISOString()
    }).catch(() => {});

    const [imgStats, audStats] = await Promise.all([
      nativeStorage.getNativeImageStats().catch(() => ({ count: 0, totalBytes: 0 })),
      nativeStorage.getNativeAudioStats().catch(() => ({ count: 0, totalBytes: 0 }))
    ]);
    fileCount = imgStats.count + audStats.count;
    usageBytes = imgStats.totalBytes + audStats.totalBytes;
  }

  // 1. Request persistent device storage on web so browser won't auto-clear offline data
  if (!isNative) {
    try {
      if (navigator.storage?.persisted) {
        persisted = await navigator.storage.persisted();
      }
      if (!persisted && navigator.storage?.persist) {
        persisted = await navigator.storage.persist();
      }
    } catch {}

    // 2. Create dedicated GrassFieldNotebook/ directory hierarchy inside Origin Private File System on web
    try {
      const storageAny = navigator.storage as any;
      if (typeof storageAny?.getDirectory === 'function') {
        const rootDir = await storageAny.getDirectory();
        const appDir = await rootDir.getDirectoryHandle(APP_ROOT_FOLDER, { create: true });
        opfsSupported = true;

        for (const sub of APP_SUBFOLDERS) {
          const subDir = await appDir.getDirectoryHandle(sub, { create: true });
          createdSubfolders.push(`${APP_ROOT_FOLDER}/${sub}`);
          if (sub === 'field_notes') {
            await writeOpfsJsonFile(subDir, 'catalog-meta.json', {
              appName: 'Pench Flora & Grassland Field Atlas',
              attribution: 'app by govind mendhe',
              packageId: APP_PACKAGE_ID,
              version: APP_VERSION,
              speciesCount,
              updatedAt: new Date(now).toISOString()
            });
          }
        }

        await writeOpfsJsonFile(appDir, 'app-info.json', {
          appName: 'Pench Flora & Grassland Field Atlas',
          attribution: 'app by govind mendhe',
          packageId: APP_PACKAGE_ID,
          version: APP_VERSION,
          rootFolder: APP_ROOT_FOLDER,
          subfolders: createdSubfolders,
          installedStandalone: isStandaloneApp,
          persistentStorage: persisted,
          lastStartupAt: new Date(now).toISOString()
        });

        fileCount = await countOpfsFiles(appDir);
      }
    } catch {
      opfsSupported = false;
    }

    // 3. Query real device storage quota & usage
    try {
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        usageBytes = est.usage || 0;
        quotaBytes = est.quota || 0;
      }
    } catch {}
  }

  const status: AppFolderStatus = {
    initialized: true,
    rootFolderName: APP_ROOT_FOLDER,
    subfolders: createdSubfolders.length > 0 ? createdSubfolders : APP_SUBFOLDERS.map((s) => `${APP_ROOT_FOLDER}/${s}`),
    opfsSupported,
    nativeFsSupported,
    persisted,
    isStandaloneApp,
    fileCount,
    usageBytes,
    quotaBytes,
    lastInitializedAt: now,
    appVersion: APP_VERSION
  };

  cachedFolderStatus = status;
  try {
    localStorage.setItem(WORKSPACE_META_KEY, JSON.stringify(status));
  } catch {}

  return status;
}

export async function getWorkspaceFolderStatus(): Promise<AppFolderStatus> {
  if (cachedFolderStatus) {
    try {
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        cachedFolderStatus = {
          ...cachedFolderStatus,
          usageBytes: est.usage || cachedFolderStatus.usageBytes,
          quotaBytes: est.quota || cachedFolderStatus.quotaBytes
        };
      }
    } catch {}
    return cachedFolderStatus;
  }

  try {
    const raw = localStorage.getItem(WORKSPACE_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AppFolderStatus;
      if (parsed?.rootFolderName) {
        cachedFolderStatus = parsed;
        return parsed;
      }
    }
  } catch {}

  return initializeAppWorkspace();
}

/**
 * Saves an observation record directly into PenchFloraAtlas/observations/ inside app storage.
 */
export async function saveObservationToAppFolder(id: string, record: Record<string, unknown>): Promise<boolean> {
  if (nativeStorage.isNativePlatform()) {
    const savedNative = await nativeStorage.saveFieldNote(id, record);
    if (savedNative) return true;
  }
  try {
    const storageAny = navigator.storage as any;
    if (typeof storageAny?.getDirectory !== 'function') return false;
    const rootDir = await storageAny.getDirectory();
    const appDir = await rootDir.getDirectoryHandle(APP_ROOT_FOLDER, { create: true });
    const obsDir = await appDir.getDirectoryHandle('field_notes', { create: true });
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || `obs_${Date.now()}`;
    return await writeOpfsJsonFile(obsDir, `${safeId}.json`, record);
  } catch {
    return false;
  }
}

/**
 * Exports a portable backup file of the app workspace folder (via native Android Share sheet or direct download).
 */
export async function exportWorkspaceBackupFile(payload: Record<string, unknown>): Promise<'shared' | 'downloaded' | 'failed'> {
  const filename = `PenchFloraAtlas-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const jsonText = JSON.stringify(payload, null, 2);

  // Also save a copy inside PenchFloraAtlas/exports/
  try {
    const storageAny = navigator.storage as any;
    if (typeof storageAny?.getDirectory === 'function') {
      const rootDir = await storageAny.getDirectory();
      const appDir = await rootDir.getDirectoryHandle(APP_ROOT_FOLDER, { create: true });
      const expDir = await appDir.getDirectoryHandle('exports', { create: true });
      await writeOpfsJsonFile(expDir, filename, payload);
    }
  } catch {}

  // Try native Android Share Sheet with File attachment
  try {
    const file = new File([jsonText], filename, { type: 'application/json' });
    if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: 'Pench Flora & Grassland Field Atlas Backup',
        text: 'Offline field workspace backup from Pench Flora & Grassland Field Atlas',
        files: [file]
      });
      return 'shared';
    }
  } catch {}

  // Fallback to direct file download into device Downloads folder
  try {
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}
