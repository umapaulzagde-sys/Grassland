/**
 * Persistent Offline AI Voice Vault (Native Android Folder + Bundled APK Media + IndexedDB Fallback)
 *
 * Resolution Priority:
 *   1. Native Android persistent folder: `Documents/GrassFieldNotebook/ai_audio` (via Capacitor Filesystem)
 *   2. Pre-baked bundled static audio inside `public/bundled-media/audio/` (ships inside APK)
 *   3. IndexedDB (`pench_ai_voice_vault_v1`) fallback when running on desktop web browsers
 *
 * Stores generated 24kHz 16-bit PCM (or WAV/MP3) AI voice clips per species + language + persona
 * so species opened in Airplane Mode / deep forest play the exact HD AI-generated voice with zero internet.
 */

import { Capacitor } from '@capacitor/core';
import { nativeStorage, SupportedAudioExt } from './nativeStorage';

/**
 * Returns true when running inside a standalone Capacitor Android/iOS APK
 * or local WebView bundle (where Express `/api/*` routes do not exist).
 */
export function isStandaloneNativeApp(): boolean {
  try {
    if (Capacitor.isNativePlatform()) return true;
  } catch {}
  if (typeof window !== 'undefined') {
    const proto = window.location?.protocol || '';
    if (proto === 'file:' || proto === 'capacitor:' || proto === 'ionic:') {
      return true;
    }
  }
  return nativeStorage.isNativePlatform();
}

/**
 * Resolves the TTS backend base URL safely:
 * - In standalone APK mode, NEVER returns a relative `/api/*` path; only returns
 *   an explicit `VITE_API_BASE_URL` if configured at build time, otherwise `null`.
 * - In web/server mode, returns `''` so `/api/encyclopedia/speak-stream` works.
 */
export function getVoiceApiBaseUrl(): string | null {
  const configured =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL
      ? String((import.meta as any).env.VITE_API_BASE_URL).trim().replace(/\/+$/, '')
      : '';
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  if (isStandaloneNativeApp()) {
    return null;
  }
  return '';
}

const DB_NAME = 'pench_ai_voice_vault_v1';
const STORE_NAME = 'voice_clips';
const DB_VERSION = 1;
const MAX_STORED_CLIPS = 300;

interface StoredVoiceClip {
  key: string;
  speciesId: string;
  lang: string;
  voicePersona: string;
  pcmBuffer: ArrayBuffer;
  savedAt: number;
}

export interface OfflineVoiceClipRecord {
  bytes: Uint8Array;
  ext: SupportedAudioExt;
  source: 'native_fs' | 'bundled_media' | 'indexeddb';
  webviewUri?: string;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('speciesId', 'speciesId', { unique: false });
          store.createIndex('savedAt', 'savedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export function makeVoiceClipKey(speciesId: string, lang: string, voicePersona: string): string {
  return `${speciesId}::${lang}::${voicePersona}`;
}

/**
 * Resolves an offline AI voice clip with full metadata (bytes, format, and optional WebView URI).
 * Priority: Native Android `GrassFieldNotebook/ai_audio` -> Bundled `public/bundled-media/audio/` -> IndexedDB.
 */
export async function getOfflineVoiceClipRecord(
  speciesId: string,
  lang: string,
  voicePersona: string
): Promise<OfflineVoiceClipRecord | null> {
  // 1. Native Android persistent folder (Documents/GrassFieldNotebook/ai_audio)
  if (nativeStorage.isNativePlatform()) {
    const nativeHit = await nativeStorage.readAudioFile(speciesId, lang, voicePersona).catch(() => null);
    if (nativeHit && nativeHit.bytes.byteLength > 200) {
      return {
        bytes: nativeHit.bytes,
        ext: nativeHit.ext,
        source: 'native_fs',
        webviewUri: nativeHit.webviewUri
      };
    }
  }

  // 2. Pre-baked bundled static audio inside public/bundled-media/audio/
  const bundledHit = await nativeStorage
    .resolveBundledAudioClip(speciesId, lang, voicePersona)
    .catch(() => null);
  if (bundledHit && bundledHit.bytes.byteLength > 200) {
    return {
      bytes: bundledHit.bytes,
      ext: bundledHit.ext,
      source: 'bundled_media',
      webviewUri: bundledHit.url
    };
  }

  // 3. Desktop Web browser fallback: IndexedDB voice vault
  const db = await openVaultDb();
  if (!db) return null;

  const tryRead = (key: string): Promise<StoredVoiceClip | null> =>
    new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve((req.result as StoredVoiceClip) || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

  for (const key of [
    makeVoiceClipKey(speciesId, lang, voicePersona),
    `${speciesId}::${lang}::${voicePersona}::sci2`
  ]) {
    const exact = await tryRead(key);
    if (exact?.pcmBuffer && exact.pcmBuffer.byteLength > 200) {
      return {
        bytes: new Uint8Array(exact.pcmBuffer),
        ext: 'pcm',
        source: 'indexeddb'
      };
    }
  }

  return null;
}

export async function getOfflineVoiceClip(
  speciesId: string,
  lang: string,
  voicePersona: string
): Promise<Uint8Array | null> {
  const rec = await getOfflineVoiceClipRecord(speciesId, lang, voicePersona);
  return rec ? rec.bytes : null;
}

export async function hasOfflineVoiceClip(
  speciesId: string,
  lang: string,
  voicePersona = 'Kore'
): Promise<boolean> {
  if (nativeStorage.isNativePlatform()) {
    const inNative = await nativeStorage.hasAudioFile(speciesId, lang, voicePersona).catch(() => false);
    if (inNative) return true;
  }

  const inBundled = await nativeStorage
    .hasBundledAudioClip(speciesId, lang, voicePersona)
    .catch(() => false);
  if (inBundled) return true;

  const db = await openVaultDb();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(makeVoiceClipKey(speciesId, lang, voicePersona));
      req.onsuccess = () => {
        const res = req.result as StoredVoiceClip | undefined;
        resolve(Boolean(res?.pcmBuffer && res.pcmBuffer.byteLength > 200));
      };
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Persists an AI-generated TTS audio clip permanently:
 * - On Android (Capacitor): writes directly to `Documents/GrassFieldNotebook/ai_audio/<file>.<ext>`
 * - On Desktop Web: writes to IndexedDB (`pench_ai_voice_vault_v1`)
 */
export async function saveOfflineVoiceClip(
  speciesId: string,
  lang: string,
  voicePersona: string,
  audioBytes: Uint8Array,
  ext: SupportedAudioExt = 'pcm'
): Promise<boolean> {
  if (!audioBytes || audioBytes.byteLength < 200) return false;

  // On native Android APK, save directly into persistent GrassFieldNotebook/ai_audio folder
  if (nativeStorage.isNativePlatform()) {
    const nativeSaved = await nativeStorage.saveAudioFile(
      speciesId,
      lang,
      voicePersona,
      audioBytes,
      ext
    );
    if (nativeSaved) {
      return true;
    }
  }

  // Fallback for standard desktop web browser: IndexedDB
  const db = await openVaultDb();
  if (!db) return false;

  const copy = new Uint8Array(audioBytes.byteLength);
  copy.set(audioBytes);

  const record: StoredVoiceClip = {
    key: makeVoiceClipKey(speciesId, lang, voicePersona),
    speciesId,
    lang,
    voicePersona,
    pcmBuffer: copy.buffer,
    savedAt: Date.now()
  };

  const saved = await new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });

  if (saved) {
    void pruneOldClipsIfNeeded(db);
  }
  return saved;
}

export async function getOfflineVoiceStats(): Promise<{
  nativeCount: number;
  bundledCount: number;
  idbCount: number;
  totalCount: number;
  totalBytes: number;
}> {
  const bundledList = await nativeStorage.loadBundledAudioManifest().catch(() => []);
  const bundledCount = bundledList.length;

  if (nativeStorage.isNativePlatform()) {
    const nativeStats = await nativeStorage
      .getNativeAudioStats()
      .catch(() => ({ count: 0, totalBytes: 0 }));
    return {
      nativeCount: nativeStats.count,
      bundledCount,
      idbCount: 0,
      totalCount: nativeStats.count + bundledCount,
      totalBytes: nativeStats.totalBytes
    };
  }

  const db = await openVaultDb();
  if (!db) {
    return { nativeCount: 0, bundledCount, idbCount: 0, totalCount: bundledCount, totalBytes: 0 };
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as StoredVoiceClip[];
        const totalBytes = rows.reduce((sum, r) => sum + (r.pcmBuffer?.byteLength || 0), 0);
        resolve({
          nativeCount: 0,
          bundledCount,
          idbCount: rows.length,
          totalCount: rows.length + bundledCount,
          totalBytes
        });
      };
      req.onerror = () =>
        resolve({ nativeCount: 0, bundledCount, idbCount: 0, totalCount: bundledCount, totalBytes: 0 });
    } catch {
      resolve({ nativeCount: 0, bundledCount, idbCount: 0, totalCount: bundledCount, totalBytes: 0 });
    }
  });
}

async function pruneOldClipsIfNeeded(db: IDBDatabase): Promise<void> {
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const countReq = store.count();
    countReq.onsuccess = () => {
      const total = countReq.result || 0;
      if (total <= MAX_STORED_CLIPS) return;
      const toRemove = total - MAX_STORED_CLIPS;
      const index = store.index('savedAt');
      let removed = 0;
      const cursorReq = index.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor && removed < toRemove) {
          cursor.delete();
          removed += 1;
          cursor.continue();
        }
      };
    };
  } catch {}
}
