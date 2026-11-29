/**
 * Custom & Community Species Service
 * Allows any user (NO login required) to add a species by common/local name or botanical name.
 * Auto-fills complete botanical details, category, sub-category, and verified photos via server API,
 * persists immediately to local IndexedDB + server shared catalog, and optionally syncs to Firestore
 * if already authenticated.
 */

import {
  collection,
  doc,
  setDoc,
  query
} from 'firebase/firestore';
import { db, auth, OperationType, handleFirestoreError } from './firebase';
import { subscribeWithRecovery } from './firestoreSync';
import { GrassSpecies, PhotoAttribution } from '../types';
import { dbService } from './db';

const COLLECTION_NAME = 'community_species';

export interface AddNewSpeciesParams {
  query?: string;
  localName?: string;
  scientificName?: string;
  preferredCategory?: 'auto' | 'grass' | 'legume' | 'tree' | 'medicinal' | 'weed' | 'climber_parasite' | 'fungi_algae_lichen';
  location?: string;
  notes?: string;
  photoUrl?: string;
}

export interface ProcessedSpeciesResult {
  species: GrassSpecies;
  galleryPhotos: Array<{
    url: string;
    thumbnailUrl?: string;
    attribution?: PhotoAttribution;
  }>;
  isAiEnriched?: boolean;
  photoVerified?: boolean;
}

export interface CommunitySpeciesRecord extends GrassSpecies {
  addedByUserId: string;
  addedByUserName: string;
  createdAt: string;
}

/**
 * 1. Auto-fill & classify new species via server Gemini + GBIF + iNaturalist/Wikimedia pipeline (no login required)
 */
export async function processNewSpeciesOnline(
  params: AddNewSpeciesParams
): Promise<ProcessedSpeciesResult> {
  const response = await fetch('/api/gemini/process-new-species', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(params)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success || !data.species) {
    throw new Error(data.error || `Failed to process species online (status: ${response.status})`);
  }

  return {
    species: data.species as GrassSpecies,
    galleryPhotos: Array.isArray(data.galleryPhotos) ? data.galleryPhotos : [],
    isAiEnriched: Boolean(data.isAiEnriched),
    photoVerified: Boolean(data.photoVerified)
  };
}

/**
 * Fetch all zero-login user-added species persisted on the server
 */
export async function fetchServerCustomSpecies(): Promise<GrassSpecies[]> {
  try {
    const res = await fetch('/api/custom-species', { cache: 'no-store' });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.species) ? data.species : [];
  } catch {
    return [];
  }
}

/**
 * Persist a user-added species to the server shared catalog (no login required)
 */
export async function saveServerCustomSpecies(speciesData: GrassSpecies): Promise<boolean> {
  try {
    const res = await fetch('/api/custom-species', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ species: speciesData })
    });
    return res.ok;
  } catch {
    return false;
  }
}

function stripUndefinedFields<T extends Record<string, any>>(obj: T): T {
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      clean[k] = v.filter((item) => item !== undefined);
    } else if (v && typeof v === 'object') {
      clean[k] = stripUndefinedFields(v);
    } else {
      clean[k] = v;
    }
  }
  return clean as T;
}

/**
 * 2. Save new species locally + to server catalog (no login required),
 *    and silently mirror to Firestore if already signed in.
 */
export async function publishCommunitySpecies(speciesData: GrassSpecies): Promise<string> {
  const speciesId =
    speciesData.id || `sp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const normalizedSpecies: GrassSpecies = {
    ...speciesData,
    id: speciesId,
    isDynamicallyLoaded: true,
    createdAt: speciesData.createdAt || new Date().toISOString()
  };

  // 1. Always save locally in IndexedDB first
  try {
    await dbService.saveDynamicSpecies(normalizedSpecies);
  } catch (e) {
    console.warn('Could not save new species to local IndexedDB:', e);
  }

  // 2. Always persist to server shared catalog without requiring login
  await saveServerCustomSpecies(normalizedSpecies).catch(() => false);

  // 3. Optional silent Firestore mirror ONLY if user happens to be signed in
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return speciesId;
  }

  const docRef = doc(db, COLLECTION_NAME, speciesId);
  const payload = stripUndefinedFields<CommunitySpeciesRecord>({
    ...normalizedSpecies,
    id: speciesId,
    addedByUserId: currentUser.uid,
    addedByUserName: currentUser.displayName || 'वनस्पती अभ्यासक',
    createdAt: normalizedSpecies.createdAt || new Date().toISOString()
  });

  try {
    await setDoc(docRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, COLLECTION_NAME);
  }

  return speciesId;
}

/**
 * 3. Subscribe to real-time Community Species across all users
 */
export function subscribeToCommunitySpecies(
  onUpdate: (speciesList: CommunitySpeciesRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  return subscribeWithRecovery(
    () => query(collection(db, COLLECTION_NAME)),
    COLLECTION_NAME,
    (snapshot) => {
      const items: CommunitySpeciesRecord[] = [];
      snapshot.forEach((docSnap) => {
        items.push(docSnap.data() as CommunitySpeciesRecord);
      });
      onUpdate(items);
    },
    {
      skipWhenOffline: true,
      onFatalError: onError
    }
  );
}
