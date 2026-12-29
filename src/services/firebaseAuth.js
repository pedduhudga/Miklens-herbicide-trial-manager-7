// src/services/firebaseAuth.js
// Firebase Authentication — email/password.
// Also syncs the user profile record in Firestore (COLLECTIONS.users).

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updatePassword,
  sendPasswordResetEmail,
  getAuth as getFirebaseAuthInstance,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp, collection, getDocs, query, where } from 'firebase/firestore';
import { initializeApp, getApps } from 'firebase/app';
import { getFirebaseAuth, getFirebaseDB, COLLECTIONS } from './firebase.js';
import { DEFAULT_CATEGORY_ACCESS } from '../utils/categoryConfig.js';
import { fbReclaimOrphanedUserData, invalidateCollectionCache } from './firebaseDB.js';
import { fetchWithTimeout } from '../utils/fetchWithTimeout.js';

const USERS_CACHE_TTL_MS = 15 * 60 * 1000;
let _usersCache = null;
let _usersCacheTs = 0;
let _usersInFlight = null;

export function invalidateUsersCache() {
  _usersCache = null;
  _usersCacheTs = 0;
  _usersInFlight = null;
}

const SIGN_IN_IDB_TIMEOUT_MS = 9000;
const USER_PROFILE_SDK_TIMEOUT_MS = 4000;
const PROFILE_CREATE_TIMEOUT_MS = 7000;

function raceTimeout(promise, ms, message) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(message);
        err.isTimeout = true;
        reject(err);
      }, ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function decodeFirestoreRestValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    const items = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return items.map(decodeFirestoreRestValue);
  }
  if ('mapValue' in val) {
    const out = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreRestValue(v);
    }
    return out;
  }
  return null;
}

async function fetchUserProfileViaRest(uid, idToken) {
  if (!uid || !idToken) return { status: 'skip', profile: null };
  const fbMod = await import('./firebase.js').catch(() => null);
  const app = typeof fbMod?.getFirebaseApp === 'function' ? fbMod.getFirebaseApp() : null;
  const projectId = app?.options?.projectId;
  if (!projectId) return { status: 'skip', profile: null };

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${COLLECTIONS.users}/${encodeURIComponent(uid)}`;
  const res = await fetchWithTimeout(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: 'application/json',
    },
    cache: 'no-store',
  }, 6000);

  if (res.status === 404) {
    return { status: 'missing', profile: null };
  }
  if (!res.ok) {
    throw new Error(`Profile REST HTTP ${res.status}`);
  }
  const docJson = await res.json();
  const data = {};
  const fields = docJson?.fields || {};
  for (const [k, v] of Object.entries(fields)) {
    data[k] = decodeFirestoreRestValue(v);
  }
  delete data.Password;
  delete data.password;
  return { status: 'ok', profile: { ...data, uid } };
}

// ─── helpers ────────────────────────────────────────────────────────────────

async function getUserProfile(uid, idToken = null) {
  const db = getFirebaseDB();
  try {
    const snap = await raceTimeout(
      getDoc(doc(db, COLLECTIONS.users, uid)),
      USER_PROFILE_SDK_TIMEOUT_MS,
      'Profile SDK lookup timed out'
    );
    if (snap.exists()) {
      const data = { ...snap.data() };
      delete data.Password;
      delete data.password;
      return { ...data, uid };
    }
    return null;
  } catch (sdkErr) {
    // Fallback to direct stateless Firestore REST API when Mobile PWA IndexedDB or WebChannel stalls
    let tokenToUse = idToken;
    if (!tokenToUse) {
      try {
        tokenToUse = await raceTimeout(getFirebaseAuth().currentUser?.getIdToken(), 3000, 'Token lookup timed out');
      } catch { /* ignore */ }
    }
    if (tokenToUse) {
      try {
        const restRes = await fetchUserProfileViaRest(uid, tokenToUse);
        if (restRes.status === 'ok' || restRes.status === 'missing') {
          return restRes.profile;
        }
      } catch (restErr) {
        console.warn('[Firebase] User profile REST fallback failed:', restErr?.message || restErr);
      }
    }
    throw sdkErr;
  }
}

async function createUserProfile(uid, profileData) {
  const db = getFirebaseDB();

  // Auto-promote first user or admin emails to Admin
  let isFirstUser = false;
  let previousUids = [];
  try {
    const snap = await getDocs(collection(db, COLLECTIONS.users));
    if (snap.empty) {
      isFirstUser = true;
    } else if (profileData.email) {
      // Find old user profiles that matched this email (e.g. deleted or re-created)
      const emailLower = profileData.email.toLowerCase().trim();
      snap.docs.forEach(d => {
        const u = d.data();
        if (d.id !== uid && (u.Username?.toLowerCase() === emailLower || u.email?.toLowerCase() === emailLower)) {
          previousUids.push(d.id);
          if (Array.isArray(u.previousUids)) {
            previousUids.push(...u.previousUids);
          }
        }
      });
      previousUids = [...new Set(previousUids)];
    }
  } catch {
    // If rules block listing users, we assume not first
  }

  const autoAdmin = isFirstUser;

  const record = {
    ID: uid,
    Username: profileData.email,
    Name: profileData.name || profileData.displayName || profileData.email,
    Role: profileData.role || (autoAdmin ? 'Admin' : 'User'),
    IsActive: true,
    DriveFolderId: profileData.DriveFolderId || '',
    ApiKeysJSON: '[]',
    categoryAccess: profileData.categoryAccess || { ...DEFAULT_CATEGORY_ACCESS },
    tabPermissions: profileData.tabPermissions || {},
    previousUids,
    CreatedAt: new Date().toISOString(),
    UpdatedAt: new Date().toISOString(),
    _createdAt: serverTimestamp(),
  };
  await setDoc(doc(db, COLLECTIONS.users, uid), record);
  invalidateUsersCache();

  // Run data recovery/re-linking in the background so account creation never hangs
  Promise.resolve().then(() =>
    fbReclaimOrphanedUserData(profileData.email, uid, previousUids)
  ).catch(reclaimErr => {
    console.warn('[Firebase] Data auto-reclaim warning:', reclaimErr);
  });

  return record;
}

// ─── Auth actions ────────────────────────────────────────────────────────────

/**
 * Sign in with email + password.
 * Returns { success, user, uid, token } or { success: false, message }.
 */
export async function fbLogin(email, password) {
  try {
    const cleanEmail = String(email || '').trim();
    const auth = getFirebaseAuth();

    let cred;
    try {
      cred = await raceTimeout(
        signInWithEmailAndPassword(auth, cleanEmail, password),
        SIGN_IN_IDB_TIMEOUT_MS,
        'Primary sign-in timed out'
      );
    } catch (signInErr) {
      // Only switch off IndexedDB persistence if signInWithEmailAndPassword stalled (not on invalid credentials/network failure)
      if (!signInErr?.isTimeout) {
        throw signInErr;
      }
      const fbMod = await import('./firebase.js').catch(() => null);
      if (typeof fbMod?.recoverNonIndexedDbAuth !== 'function') {
        throw signInErr;
      }
      console.warn('[Firebase] Sign-in stalled (likely Mobile PWA IndexedDB lock); retrying via non-IndexedDB Auth persistence...');
      const fallbackAuth = await fbMod.recoverNonIndexedDbAuth();
      if (!fallbackAuth) throw signInErr;
      cred = await raceTimeout(
        signInWithEmailAndPassword(fallbackAuth, cleanEmail, password),
        9000,
        'Sign-in timed out. Please check your internet connection and try again.'
      );
    }

    const token = await raceTimeout(
      cred.user.getIdToken(),
      5000,
      'Timed out obtaining authentication token.'
    );

    let profile = await raceTimeout(
      getUserProfile(cred.user.uid, token),
      10000,
      'Login timed out while loading your profile. Please check your connection and try again.'
    );

    if (!profile) {
      try {
        profile = await raceTimeout(
          createUserProfile(cred.user.uid, { email: cleanEmail }),
          PROFILE_CREATE_TIMEOUT_MS,
          'Profile provisioning timed out.'
        );
      } catch (profileErr) {
        console.error('[Firebase] Failed to create user profile in Firestore:', profileErr);
        const activeAuth = getFirebaseAuth();
        await signOut(activeAuth).catch(() => {});
        throw new Error('Account not provisioned by administrator. Please contact your admin for access.', { cause: profileErr });
      }
    }
    if (profile.IsActive === false) {
      await signOut(getFirebaseAuth()).catch(() => {});
      throw new Error('Account is disabled. Contact administrator.');
    }

    // Run orphaned-data check in the background so it NEVER blocks or hangs sign-in
    const prevUids = profile.previousUids || [];
    Promise.resolve().then(() =>
      fbReclaimOrphanedUserData(cleanEmail, cred.user.uid, prevUids)
    ).catch(recErr => {
      console.warn('[Firebase] Background login auto-reclaim warning:', recErr);
    });

    return { success: true, user: { ...profile, uid: cred.user.uid }, uid: cred.user.uid, token };
  } catch (err) {
    const map = {
      'auth/invalid-credential': 'Invalid email or password.',
      'auth/user-not-found': 'No account found with that email.',
      'auth/wrong-password': 'Incorrect password.',
      'auth/too-many-requests': 'Too many failed attempts. Please wait before retrying.',
      'auth/user-disabled': 'Account is disabled.',
      'auth/network-request-failed': 'Network error connecting to authentication server. Please check your internet connection.',
    };
    return { success: false, message: map[err.code] || err.message };
  }
}

export async function fbRegisterUser(email, password, profileData = {}) {
  try {
    const apps = getApps();
    if (apps.length === 0) {
      throw new Error('Primary Firebase App not initialized.');
    }
    const config = apps[0].options;
    const tempAppName = `tempApp_${Date.now()}`;
    const tempApp = initializeApp(config, tempAppName);
    try {
      const tempAuth = getFirebaseAuthInstance(tempApp);
      const cred = await createUserWithEmailAndPassword(tempAuth, email, password);
      const profile = await createUserProfile(cred.user.uid, { email, ...profileData });
      return { success: true, uid: cred.user.uid, user: profile };
    } finally {
      try {
        await tempApp.delete();
      } catch (e) {
        console.warn('[Firebase] Temp App cleanup failed:', e);
      }
    }
  } catch (err) {
    const map = {
      'auth/email-already-in-use': 'An account with this email already exists.',
      'auth/weak-password': 'Password must be at least 6 characters.',
      'auth/invalid-email': 'Invalid email address.',
    };
    return { success: false, message: map[err.code] || err.message };
  }
}

export async function fbLogout() {
  invalidateUsersCache();
  invalidateCollectionCache(null, { clearDeltaWatermark: true });
  const auth = getFirebaseAuth();
  await signOut(auth);
  return { success: true };
}

export async function fbResetPassword(email) {
  try {
    const db = getFirebaseDB();
    const emailLower = email.toLowerCase().trim();
    let exists = false;
    try {
      const q = query(collection(db, COLLECTIONS.users), where("Username", "==", emailLower));
      const snap = await getDocs(q);
      if (!snap.empty) {
        exists = true;
      }
    } catch (fsErr) {
      console.warn('[Firebase] Firestore check failed (likely security rules):', fsErr);
      // Fallback: assume user exists and let Firebase Auth attempt sending reset link
      exists = true;
    }

    if (!exists) {
      return { success: false, message: 'No account found with that email address.' };
    }

    const auth = getFirebaseAuth();
    await sendPasswordResetEmail(auth, emailLower);
    return { success: true };
  } catch (err) {
    const map = {
      'auth/user-not-found': 'No account found with that email address.',
      'auth/invalid-email': 'Invalid email address.',
    };
    return { success: false, message: map[err.code] || err.message };
  }
}

/**
 * Get current Firebase Auth user token (refreshed).
 */
export async function fbGetCurrentToken() {
  const auth = getFirebaseAuth();
  const user = auth.currentUser;
  if (!user) return null;
  return user.getIdToken(true);
}

/**
 * Subscribe to auth state changes — returns an unsubscribe function.
 */
export function fbOnAuthStateChanged(callback) {
  const auth = getFirebaseAuth();
  return onAuthStateChanged(auth, async (fbUser) => {
    if (fbUser) {
      try {
        const profile = await getUserProfile(fbUser.uid);
        const token = await fbUser.getIdToken();
        callback({ fbUser, profile, token });
      } catch (err) {
        console.warn('[Firebase] Auth state profile hydration failed:', err?.message || err);
        callback({ fbUser, profile: null, token: null });
      }
    } else {
      callback(null);
    }
  });
}

// ─── User management (admin) ─────────────────────────────────────────────────

export async function fbGetAllUsers(options = {}) {
  const forceRefresh = Boolean(options?.forceRefresh);
  if (!forceRefresh && _usersCache && (Date.now() - _usersCacheTs) < USERS_CACHE_TTL_MS) {
    return _usersCache;
  }
  if (!forceRefresh && _usersInFlight) {
    return _usersInFlight;
  }

  _usersInFlight = (async () => {
    const db = getFirebaseDB();
    const snap = await getDocs(collection(db, COLLECTIONS.users));
    const rows = snap.docs.map(d => {
      const data = d.data();
      return { uid: d.id, ...data };
    });
    _usersCache = rows;
    _usersCacheTs = Date.now();
    return rows;
  })();

  try {
    return await _usersInFlight;
  } finally {
    _usersInFlight = null;
  }
}

export async function fbUpdateUserProfile(uid, updates) {
  const db = getFirebaseDB();
  await updateDoc(doc(db, COLLECTIONS.users, uid), {
    ...updates,
    UpdatedAt: new Date().toISOString(),
    _updatedAt: serverTimestamp(),
  });
  invalidateUsersCache();
  return { success: true, uid };
}

export async function fbGetUserProfile(uid, idToken = null) {
  return getUserProfile(uid, idToken);
}

export async function fbAdminUpdateUserPassword(email, currentPassword, newPassword) {
  let tempApp = null;
  try {
    const apps = getApps();
    if (apps.length === 0) throw new Error('Primary Firebase App not initialized.');
    const config = apps[0].options;
    const tempAppName = `tempApp_update_${Date.now()}`;
    tempApp = initializeApp(config, tempAppName);
    const tempAuth = getFirebaseAuthInstance(tempApp);

    // Sign in as the target user using their current password
    await signInWithEmailAndPassword(tempAuth, email, currentPassword);
    
    // Update their password in Firebase Auth
    if (tempAuth.currentUser) {
      await updatePassword(tempAuth.currentUser, newPassword);
    } else {
      throw new Error('Authentication failed or user session not established.');
    }

    return { success: true };
  } catch (err) {
    const map = {
      'auth/wrong-password': 'Current password stored in Firestore is incorrect.',
      'auth/weak-password': 'New password must be at least 6 characters.',
    };
    return { success: false, message: map[err.code] || err.message };
  } finally {
    if (tempApp) {
      try {
        await tempApp.delete();
      } catch (e) {
        console.warn('[Firebase] Temp App cleanup failed:', e);
      }
    }
  }
}

export { fbReclaimOrphanedUserData };

