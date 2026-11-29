import React, { useEffect, useMemo, useState } from 'react';
import { dbService } from '../services/db';
import { nativeStorage } from '../services/nativeStorage';
import { offlineCacheService } from '../services/offlineCacheService';
import { offlineImageQueue } from '../services/offlineImageQueue';

interface CachedImgProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  /** Optional ordered fallback URLs (e.g. gallery photos + botanical SVG) tried automatically if primary fails */
  fallbackSrcs?: string[];
  fallback?: React.ReactNode;
  /** Species ID for Pre-fetch Offline Image Queue micro-thumbnail & progressive full-res support */
  speciesId?: string;
  /**
   * 'thumbnail': In low-bandwidth or offline mode, avoids heavy remote full-res downloads and displays
   *              pre-fetched offline placeholder thumbnails (IndexedDB micro-thumb or botanical SVG).
   * 'progressive': Used when user selects a specific species — displays placeholder thumbnail instantly
   *                while progressively loading & caching the full-resolution version for offline use.
   */
  lowBandwidthMode?: 'thumbnail' | 'progressive';
}

/**
 * Browser-Cache, IndexedDB & Pre-fetch Offline Image Queue Component:
 * 1. Synchronously uses hydrated in-memory ObjectURL if available (0ms load, zero network).
 * 2. On low-bandwidth / offline connections in 'thumbnail' mode, serves pre-fetched tiny
 *    IndexedDB thumbnails or botanical SVG placeholders without burning mobile data.
 * 3. In 'progressive' mode (selected species), shows the placeholder thumbnail immediately
 *    and crossfades smoothly into full-resolution as it downloads and saves into IndexedDB.
 */
export const CachedImg = React.forwardRef<HTMLImageElement, CachedImgProps>(({
  src,
  fallbackSrcs = [],
  fallback = null,
  speciesId,
  lowBandwidthMode = 'progressive',
  onError,
  onLoad,
  alt = '',
  className = '',
  referrerPolicy = 'no-referrer',
  ...rest
}, ref) => {
  const candidates = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const u of [src, ...fallbackSrcs]) {
      if (u && typeof u === 'string' && !seen.has(u)) {
        seen.add(u);
        list.push(u);
      }
    }
    return list;
  }, [src, fallbackSrcs.join('|')]);

  const svgPlaceholder = useMemo(
    () => candidates.find((u) => u.startsWith('data:image/svg+xml')) || '',
    [candidates]
  );

  const [queueMode, setQueueMode] = useState(() => offlineImageQueue.getSnapshot().networkMode);
  const [thumbVersion, setThumbVersion] = useState(0);

  useEffect(() => {
    if (!speciesId) return;
    let prevThumb = offlineImageQueue.getPlaceholderThumbUrlSync(speciesId);
    let prevMode = offlineImageQueue.getSnapshot().networkMode;
    return offlineImageQueue.subscribe((snap) => {
      if (snap.networkMode !== prevMode) {
        prevMode = snap.networkMode;
        setQueueMode(snap.networkMode);
      }
      const nextThumb = offlineImageQueue.getPlaceholderThumbUrlSync(speciesId);
      if (nextThumb && nextThumb !== prevThumb) {
        prevThumb = nextThumb;
        setThumbVersion((v) => v + 1);
      }
    });
  }, [speciesId]);

  const [candidateIndex, setCandidateIndex] = useState(0);
  const currentCandidate = candidates[candidateIndex] || '';

  const [resolvedSrc, setResolvedSrc] = useState<string>(() => {
    if (!currentCandidate) return '';

    // Priority 1: Native Android folder (GrassFieldNotebook/species_images)
    const nativeSync = nativeStorage.getImageUriSync(currentCandidate, speciesId);
    if (nativeSync) return nativeSync;

    // Priority 2: Bundled static assets inside public/bundled-media/images/
    const bundledSync = nativeStorage.getBundledImageUrlSync(speciesId, currentCandidate);
    if (bundledSync) return bundledSync;

    // Desktop browser fallback: already-hydrated memory/IndexedDB cache
    const syncHit =
      offlineCacheService.getCachedUrlSync(currentCandidate, speciesId) ||
      dbService.getCachedObjectUrlSync(currentCandidate);
    if (syncHit) return syncHit;

    // On low-bandwidth / offline list cards, immediately display placeholder thumbnail without remote fetch
    if (
      lowBandwidthMode === 'thumbnail' &&
      (queueMode === 'offline' || queueMode === 'low-bandwidth') &&
      currentCandidate.startsWith('http')
    ) {
      const tinyThumb = speciesId ? offlineImageQueue.getPlaceholderThumbUrlSync(speciesId) : null;
      return tinyThumb || svgPlaceholder || currentCandidate;
    }

    // In progressive mode on a selected species, show cached micro-thumbnail immediately while full-res resolves
    if (lowBandwidthMode === 'progressive' && speciesId && currentCandidate.startsWith('http')) {
      const tinyThumb = offlineImageQueue.getPlaceholderThumbUrlSync(speciesId);
      if (tinyThumb) return tinyThumb;
    }

    return currentCandidate;
  });

  const [isShowingPlaceholderThumb, setIsShowingPlaceholderThumb] = useState(false);
  const [failedCompletely, setFailedCompletely] = useState(false);
  const [proxyAttempted, setProxyAttempted] = useState(false);

  // Reset to first candidate whenever primary `src` changes
  useEffect(() => {
    setCandidateIndex(0);
    setFailedCompletely(false);
    setProxyAttempted(false);
  }, [src]);

  useEffect(() => {
    let active = true;
    setProxyAttempted(false);

    if (!currentCandidate) {
      setResolvedSrc('');
      setIsShowingPlaceholderThumb(false);
      return;
    }

    // Priority 1: Native Android folder (GrassFieldNotebook/species_images)
    const nativeSync = nativeStorage.getImageUriSync(currentCandidate, speciesId);
    if (nativeSync) {
      setResolvedSrc(nativeSync);
      setIsShowingPlaceholderThumb(false);
      return;
    }

    // Priority 2: Bundled static assets inside public/bundled-media/images/
    const bundledSync = nativeStorage.getBundledImageUrlSync(speciesId, currentCandidate);
    if (bundledSync) {
      setResolvedSrc(bundledSync);
      setIsShowingPlaceholderThumb(false);
      return;
    }

    const syncHit =
      offlineCacheService.getCachedUrlSync(currentCandidate, speciesId) ||
      dbService.getCachedObjectUrlSync(currentCandidate);
    if (syncHit) {
      setResolvedSrc(syncHit);
      setIsShowingPlaceholderThumb(false);
      return;
    }

    if (!currentCandidate.startsWith('http')) {
      setResolvedSrc(currentCandidate);
      setIsShowingPlaceholderThumb(false);
      return;
    }

    const isConstrained = queueMode === 'offline' || queueMode === 'low-bandwidth';

    offlineCacheService.readImageObjectUrl(currentCandidate, speciesId).then(async (localObjUrl) => {
      if (!active) return;

      // Priority 1 & 2 (& Web IndexedDB fallback): Native Android folder -> Bundled static asset -> Web cache
      if (localObjUrl) {
        setResolvedSrc(localObjUrl);
        setIsShowingPlaceholderThumb(false);
        return;
      }

      // 2. Low-bandwidth or Offline List Thumbnail Mode: NEVER fire remote full-res HTTP downloads!
      if (lowBandwidthMode === 'thumbnail' && isConstrained) {
        const tinyThumb = speciesId
          ? offlineImageQueue.getPlaceholderThumbUrlSync(speciesId) ||
            (await offlineImageQueue.readPlaceholderThumbUrl(speciesId))
          : null;
        if (!active) return;
        if (tinyThumb) {
          setResolvedSrc(tinyThumb);
          setIsShowingPlaceholderThumb(true);
          return;
        }
        if (svgPlaceholder) {
          setResolvedSrc(svgPlaceholder);
          setIsShowingPlaceholderThumb(true);
          return;
        }
      }

      // 3. Offline in Progressive Mode (selected species): display pre-fetched offline micro-thumbnail or SVG!
      if (queueMode === 'offline') {
        const tinyThumb = speciesId
          ? offlineImageQueue.getPlaceholderThumbUrlSync(speciesId) ||
            (await offlineImageQueue.readPlaceholderThumbUrl(speciesId))
          : null;
        if (!active) return;
        if (tinyThumb) {
          setResolvedSrc(tinyThumb);
          setIsShowingPlaceholderThumb(true);
          return;
        }
        if (svgPlaceholder) {
          setResolvedSrc(svgPlaceholder);
          setIsShowingPlaceholderThumb(true);
          return;
        }
      }

      // 4. Online Progressive Mode (selected species): show cached micro-thumb first, then swap to full-res cleanly
      if (lowBandwidthMode === 'progressive' && speciesId) {
        const tinyThumb =
          offlineImageQueue.getPlaceholderThumbUrlSync(speciesId) ||
          (await offlineImageQueue.readPlaceholderThumbUrl(speciesId));
        if (!active) return;
        if (tinyThumb) {
          setResolvedSrc(tinyThumb);
          setIsShowingPlaceholderThumb(true);
          const preloader = new Image();
          preloader.referrerPolicy = 'no-referrer';
          preloader.onload = () => {
            if (!active) return;
            setResolvedSrc(currentCandidate);
            setIsShowingPlaceholderThumb(false);
          };
          preloader.onerror = () => {
            if (!active) return;
            setResolvedSrc(currentCandidate);
          };
          preloader.src = currentCandidate;
          return;
        }
      }

      setResolvedSrc(currentCandidate);
      setIsShowingPlaceholderThumb(false);
    });

    return () => {
      active = false;
    };
  }, [currentCandidate, queueMode, lowBandwidthMode, speciesId, svgPlaceholder, thumbVersion]);

  const mountedRef = React.useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleImgError = async (e: React.SyntheticEvent<HTMLImageElement, Event>) => {
    // Capture DOM node synchronously BEFORE any await (React clears e.currentTarget to null asynchronously)
    const imgEl = e.currentTarget || (e.target instanceof HTMLImageElement ? e.target : null);

    // 1. Try local native folder / bundled asset / web cache before advancing
    if (currentCandidate && !resolvedSrc.startsWith('blob:') && currentCandidate.startsWith('http')) {
      const localObjUrl = await offlineCacheService.readImageObjectUrl(currentCandidate, speciesId);
      if (!mountedRef.current) return;
      if (localObjUrl && localObjUrl !== resolvedSrc) {
        setResolvedSrc(localObjUrl);
        setIsShowingPlaceholderThumb(false);
        return;
      }

      const isOnline =
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        (typeof localStorage === 'undefined' || localStorage.getItem('offline_only_mode') !== 'true');

      if (!isOnline && speciesId) {
        const tinyThumb = await offlineImageQueue.readPlaceholderThumbUrl(speciesId);
        if (!mountedRef.current) return;
        if (tinyThumb) {
          setResolvedSrc(tinyThumb);
          setIsShowingPlaceholderThumb(true);
          return;
        }
      }

      // Only attempt same-origin image proxy in browser mode (not standalone Android APK)
      if (!nativeStorage.isNativePlatform() && isOnline && !proxyAttempted && currentCandidate.startsWith('https://')) {
        try {
          const host = new URL(currentCandidate).hostname.toLowerCase();
          const proxyHosts = [
            'inaturalist-open-data.s3.amazonaws.com',
            'static.inaturalist.org',
            'upload.wikimedia.org',
            'thumb.wikimedia.org',
            'commons.wikimedia.org',
            'object.jacq.org',
            's3.amazonaws.com',
            'indiabiodiversity.org'
          ];
          if (proxyHosts.some((h) => host === h || host.endsWith(`.${h}`))) {
            setProxyAttempted(true);
            setResolvedSrc(`/api/offline-image-proxy?url=${encodeURIComponent(currentCandidate)}`);
            return;
          }
        } catch {}
      }
    }

    if (!mountedRef.current) return;

    // 2. Cascade smoothly to the next candidate URL (e.g. gallery image or SVG botanical fallback)
    if (candidateIndex + 1 < candidates.length) {
      setCandidateIndex((idx) => idx + 1);
      return;
    }

    // 3. Only if all candidates are exhausted, invoke parent onError safely with preserved currentTarget
    if (onError) {
      const prevSrc = imgEl?.src || '';
      const safeEvent =
        imgEl && !e.currentTarget
          ? (Object.create(e, {
              currentTarget: { value: imgEl, enumerable: true, configurable: true },
              target: { value: imgEl, enumerable: true, configurable: true }
            }) as React.SyntheticEvent<HTMLImageElement, Event>)
          : e;
      onError(safeEvent);
      if (imgEl?.src && imgEl.src !== prevSrc) {
        return;
      }
    }

    setFailedCompletely(true);
  };

  if (!currentCandidate || (failedCompletely && fallback)) {
    return <>{fallback}</>;
  }

  if (failedCompletely) {
    return null;
  }

  const progressiveBlurClass =
    lowBandwidthMode === 'progressive' && isShowingPlaceholderThumb && queueMode !== 'offline'
      ? 'blur-[2px] scale-[1.01] transition-all duration-300'
      : 'transition-all duration-300';

  return (
    <img
      ref={ref}
      src={resolvedSrc || currentCandidate || undefined}
      alt={alt}
      referrerPolicy={referrerPolicy}
      onLoad={onLoad}
      onError={handleImgError}
      className={`${className} ${progressiveBlurClass}`.trim()}
      {...rest}
    />
  );
});

CachedImg.displayName = 'CachedImg';
