// src/services/firebase.js
// Firebase initialization — config is loaded from app settings at runtime.

import { initializeApp, getApps } from 'firebase/app';
import { initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { toastService } from './toastService.js';

let _app = null;
let _db = null;
let _auth = null;

/**
 * Initialize (or re-initialize) Firebase with the supplied config object.
 * Safe to call multiple times — re-uses the existing app unless the config changes.
 */
export function initFirebase(config) {
  if (!config || !config.apiKey || !config.projectId) {
    throw new Error('Firebase config is incomplete. Provide apiKey and projectId at minimum.');
  }

  // If an app already exists with the same projectId, reuse it.
  const existing = getApps().find(a => a.options.projectId === config.projectId);
  if (existing) {
    _app = existing;
  } else if (getApps().length > 0) {
    // Initialize a named app when another projectId is already registered
    _app = initializeApp(config, config.projectId);
  } else {
    _app = initializeApp(config);
  }

  // Use modern persistence API (replaces deprecated enableIndexedDbPersistence)
  // experimentalAutoDetectLongPolling prevents silent WebChannel stalls on mobile 4G/5G NATs
  try {
    _db = initializeFirestore(_app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      experimentalAutoDetectLongPolling: true,
    });
  } catch (err) {
    // If Firestore is already initialized (e.g. re-init), fall back to getFirestore
    if (err.code === 'failed-precondition' || err.message?.includes('already been called')) {
      _db = getFirestore(_app);
      console.warn('[Firebase] Firestore already initialized, reusing existing instance.');
    } else {
      console.warn('[Firebase] Persistence initialization failed:', err.message);
      // Dispatch toast event to notify the user
      if (typeof window !== 'undefined') {
        const message = err.code === 'unimplemented'
          ? 'Offline persistence not supported by this browser.'
          : 'Failed to enable offline data caching.';
        toastService.show({ msg: message, type: 'warn' });
      }
      _db = getFirestore(_app);
    }
  }

  _auth = getAuth(_app);

  return { app: _app, db: _db, auth: _auth };
}

export function getFirebaseDB() {
  if (!_db) throw new Error('Firebase not initialized. Call initFirebase(config) first.');
  return _db;
}

export function getFirebaseAuth() {
  if (!_auth) throw new Error('Firebase not initialized. Call initFirebase(config) first.');
  return _auth;
}

export function getFirebaseApp() {
  return _app;
}

export function isFirebaseReady() {
  return !!_db && !!_auth;
}

/**
 * Recovers from a wedged/blocked Mobile PWA `firebaseLocalStorageDb` IndexedDB lock
 * by initializing a lightweight Firebase Auth instance backed only by browserLocalStorage
 * / inMemoryPersistence (zero IndexedDB) and promoting it as the active Auth client.
 */
export async function recoverNonIndexedDbAuth() {
  if (!_app?.options?.apiKey || !_app?.options?.projectId) {
    return null;
  }
  const authMod = await import('firebase/auth');
  const { initializeAuth, browserLocalPersistence, inMemoryPersistence } = authMod;
  if (typeof initializeAuth !== 'function') {
    return _auth;
  }
  const fallbackName = `miklens_auth_fallback_${_app.options.projectId}`;
  let fallbackApp = getApps().find((a) => a.name === fallbackName);
  if (!fallbackApp) {
    fallbackApp = initializeApp(_app.options, fallbackName);
  }
  try {
    _auth = initializeAuth(fallbackApp, {
      persistence: [browserLocalPersistence, inMemoryPersistence].filter(Boolean),
    });
  } catch {
    // Already initialized on fallbackApp
    _auth = getAuth(fallbackApp);
  }
  return _auth;
}

/**
 * Firestore collection names — legacy (backward-compatible, map to herbicide).
 */
export const COLLECTIONS = {
  // Legacy names → point to original collections to preserve existing data
  trials: 'trials',
  formulations: 'formulations',
  ingredients: 'ingredients',
  organisations: 'organisations',
  projects: 'projects',
  blocks: 'blocks',
  users: 'users',
  settings: 'settings',
  analysisLog: 'analysisLog',
  syncConflicts: 'syncConflicts',
  aiChatSessions: 'aiChatSessions',
  sprayLogs: 'sprayLogs',
  massObservations: 'massObservations',
};

/**
 * Get the collection name for a specific category.
 * @param {string} categoryId - 'herbicide' | 'fungicide' | 'pesticide' | 'nutrition' | 'biostimulant'
 * @param {string} collectionType - 'trials' | 'projects' | 'formulations' | 'ingredients' | 'blocks'
 * @returns {string} Firestore collection name
 */
export function getCategoryCollection(categoryId, collectionType) {
  // Shared collections (not category-specific)
  const sharedCollections = ['users', 'settings', 'analysisLog', 'syncConflicts', 'aiChatSessions', 'sprayLogs', 'massObservations', 'organisations'];
  if (sharedCollections.includes(collectionType)) {
    return collectionType;
  }
  // Category-specific collections
  const validCategories = ['herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant'];
  const normalizedCat = String(categoryId || 'herbicide').trim().toLowerCase();
  const cat = validCategories.includes(normalizedCat) ? normalizedCat : 'herbicide';
  
  // Use legacy non-prefixed collection names for Herbicide category to keep existing user data
  if (cat === 'herbicide') {
    return collectionType;
  }
  return `${cat}_${collectionType}`;
}
