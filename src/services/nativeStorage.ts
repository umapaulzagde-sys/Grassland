/**
 * Native Android Folder Storage Service (Capacitor Filesystem)
 *
 * Provides persistent device-level folder storage under `Directory.Documents` when running
 * inside the standalone Android APK (Capacitor), and cleanly signals web fallback to IndexedDB
 * when running inside a standard desktop/mobile browser.
 *
 * Persistent Android folders automatically created on startup:
 *   - Documents/GrassFieldNotebook/species_images
 *   - Documents/GrassFieldNotebook/ai_audio
 *   - Documents/GrassFieldNotebook/field_notes
 */

import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

export const NATIVE_ROOT_DIR = 'GrassFieldNotebook';
export const NATIVE_IMAGES_DIR = `${NATIVE_ROOT_DIR}/species_images`;
export const NATIVE_AUDIO_DIR = `${NATIVE_ROOT_DIR}/ai_audio`;
export const NATIVE_NOTES_DIR = `${NATIVE_ROOT_DIR}/field_notes`;

const NATIVE_IMAGE_INDEX_KEY = 'gfn_native_image_index_v1';
const NATIVE_AUDIO_INDEX_KEY = 'gfn_native_audio_index_v1';

export type SupportedAudioExt = 'pcm' | 'wav' | 'mp3';

export interface NativeImageEntry {
  filename: string;
  path: string;
  webviewUri: string;
  sizeBytes: number;
  speciesId?: string;
  savedAt: number;
}

export interface NativeAudioEntry {
  filename: string;
  path: string;
  webviewUri: string;
  ext: SupportedAudioExt;
  sizeBytes: number;
  speciesId: string;
  lang: string;
  voicePersona: string;
  savedAt: number;
}

export interface BundledAudioManifestItem {
  speciesId: string;
  lang: string;
  voicePersona: string;
  file: string;
  format?: SupportedAudioExt;
  sampleRate?: number;
}

export interface NativeStorageInitResult {
  isNative: boolean;
  initialized: boolean;
  folders: string[];
  permissionGranted: boolean;
}

class NativeStorageService {
  private initialized = false;
  private initPromise: Promise<NativeStorageInitResult> | null = null;
  private imageIndex = new Map<string, NativeImageEntry>();
  private audioIndex = new Map<string, NativeAudioEntry>();
  private bundledImagesMap: Record<string, string> | null = null;
  private bundledAudioList: BundledAudioManifestItem[] | null = null;
  private bundledImagesPromise: Promise<Record<string, string>> | null = null;
  private bundledAudioPromise: Promise<BundledAudioManifestItem[]> | null = null;
  private saveIndexTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.hydrateIndexesFromLocalStorage();
  }

  public isNativePlatform(): boolean {
    try {
      return Capacitor.isNativePlatform();
    } catch {
      return false;
    }
  }

  public convertFileUri(nativeUri: string): string {
    try {
      return Capacitor.convertFileSrc(nativeUri);
    } catch {
      return nativeUri;
    }
  }

  private hydrateIndexesFromLocalStorage(): void {
    try {
      const rawImg = localStorage.getItem(NATIVE_IMAGE_INDEX_KEY);
      if (rawImg) {
        const parsed = JSON.parse(rawImg) as Record<string, NativeImageEntry>;
        for (const [k, v] of Object.entries(parsed)) {
          if (k && v?.path && v?.webviewUri) {
            this.imageIndex.set(k, v);
          }
        }
      }
    } catch {}

    try {
      const rawAudio = localStorage.getItem(NATIVE_AUDIO_INDEX_KEY);
      if (rawAudio) {
        const parsed = JSON.parse(rawAudio) as Record<string, NativeAudioEntry>;
        for (const [k, v] of Object.entries(parsed)) {
          if (k && v?.path) {
            this.audioIndex.set(k, v);
          }
        }
      }
    } catch {}
  }

  private schedulePersistIndexes(): void {
    if (this.saveIndexTimer) return;
    this.saveIndexTimer = setTimeout(() => {
      this.saveIndexTimer = null;
      try {
        const imgObj: Record<string, NativeImageEntry> = {};
        let count = 0;
        for (const [k, v] of this.imageIndex.entries()) {
          if (count++ > 12000) break;
          imgObj[k] = v;
        }
        localStorage.setItem(NATIVE_IMAGE_INDEX_KEY, JSON.stringify(imgObj));
      } catch {}

      try {
        const audObj: Record<string, NativeAudioEntry> = {};
        for (const [k, v] of this.audioIndex.entries()) {
          audObj[k] = v;
        }
        localStorage.setItem(NATIVE_AUDIO_INDEX_KEY, JSON.stringify(audObj));
      } catch {}
    }, 250);
  }

  /**
   * Automatically creates persistent folders in Android Directory.Documents on startup:
   *  - GrassFieldNotebook/species_images
   *  - GrassFieldNotebook/ai_audio
   *  - GrassFieldNotebook/field_notes
   */
  public async initFolders(): Promise<NativeStorageInitResult> {
    if (this.initialized) {
      return {
        isNative: this.isNativePlatform(),
        initialized: true,
        folders: [NATIVE_IMAGES_DIR, NATIVE_AUDIO_DIR, NATIVE_NOTES_DIR],
        permissionGranted: true
      };
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async (): Promise<NativeStorageInitResult> => {
      // Preload bundled static manifests in background so bundled assets resolve immediately
      void this.loadBundledImageManifest();
      void this.loadBundledAudioManifest();

      if (!this.isNativePlatform()) {
        this.initialized = true;
        return {
          isNative: false,
          initialized: true,
          folders: [NATIVE_IMAGES_DIR, NATIVE_AUDIO_DIR, NATIVE_NOTES_DIR],
          permissionGranted: false
        };
      }

      let permissionGranted = true;
      try {
        const perm = await Filesystem.checkPermissions();
        if (perm.publicStorage !== 'granted') {
          const req = await Filesystem.requestPermissions();
          permissionGranted = req.publicStorage === 'granted';
        }
      } catch {
        // Android 11+ scoped Documents access often succeeds without legacy publicStorage prompt
        permissionGranted = true;
      }

      const targetFolders = [NATIVE_ROOT_DIR, NATIVE_IMAGES_DIR, NATIVE_AUDIO_DIR, NATIVE_NOTES_DIR];
      for (const folder of targetFolders) {
        try {
          await Filesystem.mkdir({
            path: folder,
            directory: Directory.Documents,
            recursive: true
          });
        } catch {
          // Directory already exists or non-fatal platform note
        }
      }

      // Reconcile any existing files already present in Documents/GrassFieldNotebook/
      await this.syncExistingNativeDirectoryIndex().catch(() => {});

      this.initialized = true;
      return {
        isNative: true,
        initialized: true,
        folders: [NATIVE_IMAGES_DIR, NATIVE_AUDIO_DIR, NATIVE_NOTES_DIR],
        permissionGranted
      };
    })();

    return this.initPromise;
  }

  private async syncExistingNativeDirectoryIndex(): Promise<void> {
    if (!this.isNativePlatform()) return;
    try {
      const imgDir = await Filesystem.readdir({
        path: NATIVE_IMAGES_DIR,
        directory: Directory.Documents
      });
      for (const f of imgDir.files || []) {
        const fname = typeof f === 'string' ? f : f.name;
        if (!fname || fname.startsWith('.')) continue;
        const relPath = `${NATIVE_IMAGES_DIR}/${fname}`;
        const keyFromName = fname.replace(/\.[^.]+$/, '');
        if (!this.imageIndex.has(keyFromName)) {
          try {
            const uriRes = await Filesystem.getUri({
              path: relPath,
              directory: Directory.Documents
            });
            const entry: NativeImageEntry = {
              filename: fname,
              path: relPath,
              webviewUri: this.convertFileUri(uriRes.uri),
              sizeBytes: typeof f === 'object' && typeof f.size === 'number' ? f.size : 0,
              savedAt: Date.now()
            };
            this.imageIndex.set(keyFromName, entry);
          } catch {}
        }
      }
      this.schedulePersistIndexes();
    } catch {}
  }

  private hashString(input: string): string {
    let hash = 2166136261;
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  public makeImageFilename(canonicalKey: string, mimeType = 'image/jpeg', speciesId?: string): string {
    const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
    const prefix = speciesId
      ? speciesId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 42)
      : 'img';
    const keySlug = canonicalKey
      .replace(/^https?:\/\//i, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 32);
    const hash = this.hashString(canonicalKey);
    return `${prefix}_${keySlug}_${hash}.${ext}`;
  }

  public makeAudioKey(speciesId: string, lang: string, voicePersona: string): string {
    const cleanSp = speciesId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const cleanLang = lang.replace(/[^a-zA-Z0-9_-]/g, '_');
    const cleanVoice = voicePersona.replace(/[^a-zA-Z0-9_-]/g, '_');
    return `${cleanSp}__${cleanLang}__${cleanVoice}`;
  }

  public makeAudioFilename(
    speciesId: string,
    lang: string,
    voicePersona: string,
    ext: SupportedAudioExt = 'pcm'
  ): string {
    return `${this.makeAudioKey(speciesId, lang, voicePersona)}.${ext}`;
  }

  private async blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = res.indexOf(',');
        resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
      };
      reader.onerror = () => reject(reader.error || new Error('Failed to encode blob to base64'));
      reader.readAsDataURL(blob);
    });
  }

  private uint8ArrayToBase64(bytes: Uint8Array): string {
    const CHUNK_SIZE = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
      const slice = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
      binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
  }

  private base64ToUint8Array(base64: string): Uint8Array {
    const clean = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
    const binary = atob(clean);
    const len = binary.length;
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }

  /**
   * Checks whether a given file exists inside Directory.Documents.
   */
  public async fileExists(relativePath: string): Promise<boolean> {
    if (!this.isNativePlatform()) return false;
    try {
      await Filesystem.stat({
        path: relativePath,
        directory: Directory.Documents
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Returns a WebView-playable URI (`Capacitor.convertFileSrc()`) if the file exists in Documents.
   */
  public async getPlayableUriIfExists(relativePath: string): Promise<string | null> {
    if (!this.isNativePlatform()) return null;
    try {
      const exists = await this.fileExists(relativePath);
      if (!exists) return null;
      const uriRes = await Filesystem.getUri({
        path: relativePath,
        directory: Directory.Documents
      });
      return this.convertFileUri(uriRes.uri);
    } catch {
      return null;
    }
  }

  /**
   * Saves an image Blob directly into `Documents/GrassFieldNotebook/species_images`.
   * Registers canonical key + aliases for instant 0ms lookups.
   */
  public async saveImageBlob(
    canonicalKey: string,
    blob: Blob,
    options?: { speciesId?: string; aliases?: string[] }
  ): Promise<NativeImageEntry | null> {
    if (!this.isNativePlatform() || !blob || blob.size < 100) return null;
    await this.initFolders();

    try {
      const filename = this.makeImageFilename(canonicalKey, blob.type || 'image/jpeg', options?.speciesId);
      const relPath = `${NATIVE_IMAGES_DIR}/${filename}`;
      const base64Data = await this.blobToBase64(blob);

      await Filesystem.writeFile({
        path: relPath,
        data: base64Data,
        directory: Directory.Documents,
        recursive: true
      });

      const uriRes = await Filesystem.getUri({
        path: relPath,
        directory: Directory.Documents
      });

      const entry: NativeImageEntry = {
        filename,
        path: relPath,
        webviewUri: this.convertFileUri(uriRes.uri),
        sizeBytes: blob.size,
        speciesId: options?.speciesId,
        savedAt: Date.now()
      };

      this.imageIndex.set(canonicalKey, entry);
      if (options?.aliases) {
        for (const a of options.aliases) {
          if (a) {
            this.imageIndex.set(a, entry);
            const stripped = a.split('?')[0];
            if (stripped) this.imageIndex.set(stripped, entry);
          }
        }
      }
      if (options?.speciesId && !this.imageIndex.has(`species_primary::${options.speciesId}`)) {
        this.imageIndex.set(`species_primary::${options.speciesId}`, entry);
      }

      this.schedulePersistIndexes();
      return entry;
    } catch (err) {
      console.warn('nativeStorage.saveImageBlob error:', err);
      return null;
    }
  }

  /**
   * Synchronous lookup for already-indexed native image WebView URI.
   */
  public getImageUriSync(keyOrUrl?: string, speciesId?: string): string | null {
    if (!this.isNativePlatform()) return null;
    if (keyOrUrl) {
      const exact = this.imageIndex.get(keyOrUrl);
      if (exact?.webviewUri) return exact.webviewUri;
      const stripped = keyOrUrl.split('?')[0];
      const hitStripped = this.imageIndex.get(stripped);
      if (hitStripped?.webviewUri) return hitStripped.webviewUri;
    }
    if (speciesId) {
      const spHit = this.imageIndex.get(`species_primary::${speciesId}`);
      if (spHit?.webviewUri) return spHit.webviewUri;
    }
    return null;
  }

  /**
   * Checks native Android folder `GrassFieldNotebook/species_images` and returns a WebView-playable URI.
   */
  public async getImageUri(
    candidateKeys: string[],
    speciesId?: string
  ): Promise<string | null> {
    if (!this.isNativePlatform()) return null;
    await this.initFolders();

    const keysToTry = new Set<string>(candidateKeys.filter(Boolean));
    for (const k of candidateKeys) {
      if (k && k.includes('?')) keysToTry.add(k.split('?')[0]);
    }
    if (speciesId) {
      keysToTry.add(`species_primary::${speciesId}`);
    }

    for (const key of keysToTry) {
      const entry = this.imageIndex.get(key);
      if (entry?.path) {
        const exists = await this.fileExists(entry.path);
        if (exists) {
          if (entry.webviewUri) return entry.webviewUri;
          const uri = await this.getPlayableUriIfExists(entry.path);
          if (uri) {
            entry.webviewUri = uri;
            this.schedulePersistIndexes();
            return uri;
          }
        } else {
          this.imageIndex.delete(key);
        }
      }
    }

    // Also probe direct deterministic species image filenames in GrassFieldNotebook/species_images/
    if (speciesId) {
      const cleanId = speciesId.replace(/[^a-zA-Z0-9_-]/g, '_');
      for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
        const directPath = `${NATIVE_IMAGES_DIR}/${cleanId}.${ext}`;
        const uri = await this.getPlayableUriIfExists(directPath);
        if (uri) {
          const entry: NativeImageEntry = {
            filename: `${cleanId}.${ext}`,
            path: directPath,
            webviewUri: uri,
            sizeBytes: 0,
            speciesId,
            savedAt: Date.now()
          };
          this.imageIndex.set(`species_primary::${speciesId}`, entry);
          this.schedulePersistIndexes();
          return uri;
        }
      }
    }

    return null;
  }

  public async hasNativeImage(canonicalKey: string, aliases: string[] = []): Promise<boolean> {
    if (!this.isNativePlatform()) return false;
    const hit = await this.getImageUri([canonicalKey, ...aliases]);
    return Boolean(hit);
  }

  public async getNativeImageStats(): Promise<{ count: number; totalBytes: number }> {
    if (!this.isNativePlatform()) return { count: 0, totalBytes: 0 };
    await this.initFolders();

    try {
      const listing = await Filesystem.readdir({
        path: NATIVE_IMAGES_DIR,
        directory: Directory.Documents
      });
      const files = (listing.files || []).filter((f) => {
        const name = typeof f === 'string' ? f : f.name;
        return Boolean(name && !name.startsWith('.'));
      });
      let totalBytes = 0;
      for (const f of files) {
        if (typeof f === 'object' && typeof f.size === 'number') {
          totalBytes += f.size;
        }
      }
      if (totalBytes === 0 && files.length > 0) {
        // Fallback sum from unique paths in manifest
        const seenPaths = new Set<string>();
        for (const entry of this.imageIndex.values()) {
          if (!seenPaths.has(entry.path)) {
            seenPaths.add(entry.path);
            totalBytes += entry.sizeBytes || 0;
          }
        }
      }
      return { count: files.length, totalBytes };
    } catch {
      return { count: 0, totalBytes: 0 };
    }
  }

  public async clearNativeImages(): Promise<void> {
    if (!this.isNativePlatform()) return;
    try {
      const listing = await Filesystem.readdir({
        path: NATIVE_IMAGES_DIR,
        directory: Directory.Documents
      });
      for (const f of listing.files || []) {
        const fname = typeof f === 'string' ? f : f.name;
        if (!fname) continue;
        await Filesystem.deleteFile({
          path: `${NATIVE_IMAGES_DIR}/${fname}`,
          directory: Directory.Documents
        }).catch(() => {});
      }
    } catch {}
    this.imageIndex.clear();
    try {
      localStorage.removeItem(NATIVE_IMAGE_INDEX_KEY);
    } catch {}
  }

  /**
   * Saves AI-generated TTS audio bytes (`.pcm`, `.wav`, or `.mp3`) directly into
   * `Documents/GrassFieldNotebook/ai_audio`.
   */
  public async saveAudioFile(
    speciesId: string,
    lang: string,
    voicePersona: string,
    audioBytes: Uint8Array,
    ext: SupportedAudioExt = 'pcm'
  ): Promise<NativeAudioEntry | null> {
    if (!this.isNativePlatform() || !audioBytes || audioBytes.byteLength < 200) return null;
    await this.initFolders();

    try {
      const key = this.makeAudioKey(speciesId, lang, voicePersona);
      const filename = this.makeAudioFilename(speciesId, lang, voicePersona, ext);
      const relPath = `${NATIVE_AUDIO_DIR}/${filename}`;
      const base64Data = this.uint8ArrayToBase64(audioBytes);

      await Filesystem.writeFile({
        path: relPath,
        data: base64Data,
        directory: Directory.Documents,
        recursive: true
      });

      const uriRes = await Filesystem.getUri({
        path: relPath,
        directory: Directory.Documents
      });

      const entry: NativeAudioEntry = {
        filename,
        path: relPath,
        webviewUri: this.convertFileUri(uriRes.uri),
        ext,
        sizeBytes: audioBytes.byteLength,
        speciesId,
        lang,
        voicePersona,
        savedAt: Date.now()
      };

      this.audioIndex.set(key, entry);
      this.schedulePersistIndexes();
      return entry;
    } catch (err) {
      console.warn('nativeStorage.saveAudioFile error:', err);
      return null;
    }
  }

  /**
   * Reads a saved TTS audio clip directly from `Documents/GrassFieldNotebook/ai_audio`.
   * Checks `.pcm`, `.wav`, and `.mp3` files and returns raw bytes + WebView-playable URI.
   */
  public async readAudioFile(
    speciesId: string,
    lang: string,
    voicePersona: string
  ): Promise<{ bytes: Uint8Array; ext: SupportedAudioExt; webviewUri: string; path: string } | null> {
    if (!this.isNativePlatform()) return null;
    await this.initFolders();

    const key = this.makeAudioKey(speciesId, lang, voicePersona);
    const indexed = this.audioIndex.get(key);
    const candidates: Array<{ path: string; ext: SupportedAudioExt }> = [];

    if (indexed?.path) {
      candidates.push({ path: indexed.path, ext: indexed.ext });
    }
    for (const ext of ['pcm', 'wav', 'mp3'] as SupportedAudioExt[]) {
      const p = `${NATIVE_AUDIO_DIR}/${this.makeAudioFilename(speciesId, lang, voicePersona, ext)}`;
      if (!candidates.some((c) => c.path === p)) {
        candidates.push({ path: p, ext });
      }
    }

    for (const candidate of candidates) {
      try {
        const exists = await this.fileExists(candidate.path);
        if (!exists) continue;
        const readRes = await Filesystem.readFile({
          path: candidate.path,
          directory: Directory.Documents
        });
        const dataStr = typeof readRes.data === 'string' ? readRes.data : '';
        if (!dataStr) continue;
        const bytes = this.base64ToUint8Array(dataStr);
        if (bytes.byteLength < 200) continue;

        const uriRes = await Filesystem.getUri({
          path: candidate.path,
          directory: Directory.Documents
        });
        const webviewUri = this.convertFileUri(uriRes.uri);

        this.audioIndex.set(key, {
          filename: candidate.path.split('/').pop() || '',
          path: candidate.path,
          webviewUri,
          ext: candidate.ext,
          sizeBytes: bytes.byteLength,
          speciesId,
          lang,
          voicePersona,
          savedAt: Date.now()
        });
        this.schedulePersistIndexes();

        return { bytes, ext: candidate.ext, webviewUri, path: candidate.path };
      } catch {}
    }

    return null;
  }

  public async hasAudioFile(
    speciesId: string,
    lang: string,
    voicePersona: string
  ): Promise<boolean> {
    if (!this.isNativePlatform()) return false;
    await this.initFolders();

    const key = this.makeAudioKey(speciesId, lang, voicePersona);
    const indexed = this.audioIndex.get(key);
    if (indexed?.path && (await this.fileExists(indexed.path))) {
      return true;
    }

    for (const ext of ['pcm', 'wav', 'mp3'] as SupportedAudioExt[]) {
      const p = `${NATIVE_AUDIO_DIR}/${this.makeAudioFilename(speciesId, lang, voicePersona, ext)}`;
      if (await this.fileExists(p)) return true;
    }
    return false;
  }

  public async getNativeAudioStats(): Promise<{ count: number; totalBytes: number }> {
    if (!this.isNativePlatform()) return { count: 0, totalBytes: 0 };
    await this.initFolders();
    try {
      const listing = await Filesystem.readdir({
        path: NATIVE_AUDIO_DIR,
        directory: Directory.Documents
      });
      const files = (listing.files || []).filter((f) => {
        const name = typeof f === 'string' ? f : f.name;
        return Boolean(name && /\.(pcm|wav|mp3)$/i.test(name));
      });
      let totalBytes = 0;
      for (const f of files) {
        if (typeof f === 'object' && typeof f.size === 'number') {
          totalBytes += f.size;
        }
      }
      return { count: files.length, totalBytes };
    } catch {
      return { count: 0, totalBytes: 0 };
    }
  }

  /**
   * Saves a JSON field note / observation record into `Documents/GrassFieldNotebook/field_notes`.
   */
  public async saveFieldNote(noteId: string, payload: Record<string, unknown>): Promise<boolean> {
    if (!this.isNativePlatform()) return false;
    await this.initFolders();
    try {
      const safeId = noteId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 72) || `note_${Date.now()}`;
      await Filesystem.writeFile({
        path: `${NATIVE_NOTES_DIR}/${safeId}.json`,
        data: JSON.stringify(payload, null, 2),
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true
      });
      return true;
    } catch {
      return false;
    }
  }

  public async readFieldNote<T = Record<string, unknown>>(noteId: string): Promise<T | null> {
    if (!this.isNativePlatform()) return null;
    await this.initFolders();
    try {
      const safeId = noteId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 72);
      const res = await Filesystem.readFile({
        path: `${NATIVE_NOTES_DIR}/${safeId}.json`,
        directory: Directory.Documents,
        encoding: Encoding.UTF8
      });
      if (typeof res.data === 'string' && res.data.trim()) {
        return JSON.parse(res.data) as T;
      }
    } catch {}
    return null;
  }

  // ---------------------------------------------------------------------------
  // Bundled Static Assets Helpers (public/bundled-media/images & /audio)
  // ---------------------------------------------------------------------------

  public async loadBundledImageManifest(): Promise<Record<string, string>> {
    if (this.bundledImagesMap) return this.bundledImagesMap;
    if (this.bundledImagesPromise) return this.bundledImagesPromise;

    this.bundledImagesPromise = (async () => {
      try {
        const res = await fetch('./bundled-media/images/manifest.json');
        if (res.ok) {
          const json = await res.json();
          if (json && typeof json.images === 'object' && json.images !== null) {
            this.bundledImagesMap = json.images as Record<string, string>;
            return this.bundledImagesMap;
          }
        }
      } catch {}
      this.bundledImagesMap = {};
      return this.bundledImagesMap;
    })();

    return this.bundledImagesPromise;
  }

  public getBundledImageUrlSync(speciesId?: string, url?: string): string | null {
    if (!this.bundledImagesMap) return null;
    if (url && this.bundledImagesMap[url]) {
      const file = this.bundledImagesMap[url];
      return file.startsWith('./') || file.startsWith('http') ? file : `./bundled-media/images/${file}`;
    }
    if (speciesId && this.bundledImagesMap[speciesId]) {
      const file = this.bundledImagesMap[speciesId];
      return file.startsWith('./') || file.startsWith('http') ? file : `./bundled-media/images/${file}`;
    }
    return null;
  }

  public async resolveBundledImageUrl(speciesId?: string, url?: string): Promise<string | null> {
    const manifest = await this.loadBundledImageManifest();
    if (url && manifest[url]) {
      const file = manifest[url];
      return file.startsWith('./') || file.startsWith('http') ? file : `./bundled-media/images/${file}`;
    }
    if (speciesId && manifest[speciesId]) {
      const file = manifest[speciesId];
      return file.startsWith('./') || file.startsWith('http') ? file : `./bundled-media/images/${file}`;
    }
    return null;
  }

  public async loadBundledAudioManifest(): Promise<BundledAudioManifestItem[]> {
    if (this.bundledAudioList) return this.bundledAudioList;
    if (this.bundledAudioPromise) return this.bundledAudioPromise;

    this.bundledAudioPromise = (async () => {
      try {
        const res = await fetch('./bundled-media/audio/manifest.json');
        if (res.ok) {
          const json = await res.json();
          if (json && Array.isArray(json.files)) {
            this.bundledAudioList = json.files as BundledAudioManifestItem[];
            return this.bundledAudioList;
          }
        }
      } catch {}
      this.bundledAudioList = [];
      return this.bundledAudioList;
    })();

    return this.bundledAudioPromise;
  }

  public async resolveBundledAudioClip(
    speciesId: string,
    lang: string,
    voicePersona: string
  ): Promise<{ bytes: Uint8Array; ext: SupportedAudioExt; url: string } | null> {
    const manifest = await this.loadBundledAudioManifest();
    const matched = manifest.find(
      (item) =>
        item.speciesId === speciesId &&
        item.lang === lang &&
        item.voicePersona === voicePersona
    );

    const candidateFiles: Array<{ url: string; ext: SupportedAudioExt }> = [];
    if (matched?.file) {
      const ext: SupportedAudioExt =
        matched.format ||
        (matched.file.endsWith('.wav') ? 'wav' : matched.file.endsWith('.mp3') ? 'mp3' : 'pcm');
      candidateFiles.push({
        url: matched.file.startsWith('./') ? matched.file : `./bundled-media/audio/${matched.file}`,
        ext
      });
    }

    for (const candidate of candidateFiles) {
      try {
        const resp = await fetch(candidate.url);
        if (!resp.ok) continue;
        const buf = await resp.arrayBuffer();
        if (buf && buf.byteLength > 200) {
          return { bytes: new Uint8Array(buf), ext: candidate.ext, url: candidate.url };
        }
      } catch {}
    }

    return null;
  }

  public async hasBundledAudioClip(
    speciesId: string,
    lang: string,
    voicePersona: string
  ): Promise<boolean> {
    const manifest = await this.loadBundledAudioManifest();
    return manifest.some(
      (item) =>
        item.speciesId === speciesId &&
        item.lang === lang &&
        item.voicePersona === voicePersona
    );
  }
}

export const nativeStorage = new NativeStorageService();
