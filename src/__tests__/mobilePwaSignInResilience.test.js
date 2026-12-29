// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { purgeAllSensitiveBrowserCaches } from '../utils/security.js';
import safeStorage from '../utils/safeStorage.js';

const {
  mockSignIn,
  mockSignOut,
  mockGetDoc,
  mockRecoverNonIndexedDbAuth,
  mockFetch,
} = vi.hoisted(() => ({
  mockSignIn: vi.fn(),
  mockSignOut: vi.fn().mockResolvedValue(undefined),
  mockGetDoc: vi.fn(),
  mockRecoverNonIndexedDbAuth: vi.fn(),
  mockFetch: vi.fn(),
}));

vi.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword: vi.fn(),
  signInWithEmailAndPassword: (...args) => mockSignIn(...args),
  signOut: (...args) => mockSignOut(...args),
  onAuthStateChanged: vi.fn(),
  updatePassword: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  getAuth: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db, coll, id) => ({ coll, id })),
  getDoc: (...args) => mockGetDoc(...args),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
  collection: vi.fn((_db, coll) => ({ coll })),
  getDocs: vi.fn().mockResolvedValue({ empty: true, docs: [] }),
  query: vi.fn(),
  where: vi.fn(),
}));

vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(),
  getApps: vi.fn(() => []),
}));

vi.mock('../services/firebase.js', () => ({
  getFirebaseAuth: vi.fn(() => ({ id: 'primary-auth', currentUser: null })),
  getFirebaseDB: vi.fn(() => ({})),
  getFirebaseApp: vi.fn(() => ({ options: { projectId: 'miklens-prod' } })),
  recoverNonIndexedDbAuth: (...args) => mockRecoverNonIndexedDbAuth(...args),
  COLLECTIONS: { users: 'users' },
}));

vi.mock('../services/firebaseDB.js', () => ({
  fbReclaimOrphanedUserData: vi.fn().mockResolvedValue(undefined),
}));

import { fbLogin, fbGetUserProfile } from '../services/firebaseAuth.js';

describe('Mobile PWA Sign-In & Cache Purge Resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('recovers via Firestore REST API when SDK getDoc hangs on Mobile PWA persistence or WebChannel', async () => {
    vi.useFakeTimers();
    mockSignIn.mockResolvedValue({
      user: {
        uid: 'mobile-uid-1',
        getIdToken: vi.fn().mockResolvedValue('jwt-token-123'),
      },
    });
    // Simulate hung Firestore SDK getDoc (never resolves)
    mockGetDoc.mockImplementation(() => new Promise(() => {}));
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        fields: {
          ID: { stringValue: 'mobile-uid-1' },
          Username: { stringValue: 'field@miklens.com' },
          Role: { stringValue: 'User' },
          IsActive: { booleanValue: true },
          previousUids: { arrayValue: { values: [{ stringValue: 'legacy-1' }] } },
          categoryAccess: {
            mapValue: {
              fields: {
                herbicide: { mapValue: { fields: { read: { booleanValue: true }, write: { booleanValue: true } } } },
              },
            },
          },
        },
      }),
    });

    const loginPromise = fbLogin('field@miklens.com', 'Secret123!');
    await vi.advanceTimersByTimeAsync(4500);
    const result = await loginPromise;

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toContain(
      'https://firestore.googleapis.com/v1/projects/miklens-prod/databases/(default)/documents/users/mobile-uid-1'
    );
    expect(result.success).toBe(true);
    expect(result.uid).toBe('mobile-uid-1');
    expect(result.user.Username).toBe('field@miklens.com');
    expect(result.user.previousUids).toEqual(['legacy-1']);
    expect(result.user.categoryAccess.herbicide.write).toBe(true);
  });

  it('falls back to non-IndexedDB Auth persistence when primary signInWithEmailAndPassword stalls on firebaseLocalStorageDb', async () => {
    vi.useFakeTimers();
    const fallbackAuth = { id: 'fallback-auth' };
    mockRecoverNonIndexedDbAuth.mockResolvedValue(fallbackAuth);

    // First call (primary auth with IndexedDB persistence) stalls indefinitely; second call (fallbackAuth) succeeds immediately
    mockSignIn
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({
        user: {
          uid: 'mobile-uid-2',
          getIdToken: vi.fn().mockResolvedValue('fallback-jwt'),
        },
      });

    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ Username: 'user2@miklens.com', Role: 'User', IsActive: true }),
    });

    const loginPromise = fbLogin('user2@miklens.com', 'Secret123!');
    await vi.advanceTimersByTimeAsync(9500);
    const result = await loginPromise;

    expect(mockRecoverNonIndexedDbAuth).toHaveBeenCalledTimes(1);
    expect(mockSignIn).toHaveBeenNthCalledWith(2, fallbackAuth, 'user2@miklens.com', 'Secret123!');
    expect(result.success).toBe(true);
    expect(result.uid).toBe('mobile-uid-2');
  });

  it('fails fast on wrong password without waiting for fallback or timeouts', async () => {
    const authErr = new Error('auth/invalid-credential');
    authErr.code = 'auth/invalid-credential';
    mockSignIn.mockRejectedValue(authErr);

    const res = await fbLogin('bad@miklens.com', 'wrongpass');
    expect(res).toEqual({ success: false, message: 'Invalid email or password.' });
    expect(mockRecoverNonIndexedDbAuth).not.toHaveBeenCalled();
  });

  it('fbGetUserProfile decodes Firestore REST profile cleanly when SDK times out', async () => {
    vi.useFakeTimers();
    mockGetDoc.mockImplementation(() => new Promise(() => {}));
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        fields: {
          Username: { stringValue: 'scientist@miklens.com' },
          Role: { stringValue: 'User' },
          IsActive: { booleanValue: true },
        },
      }),
    });

    const p = fbGetUserProfile('u-rest', 'token-xyz');
    await vi.advanceTimersByTimeAsync(4500);
    const profile = await p;

    expect(profile).toEqual({
      uid: 'u-rest',
      Username: 'scientist@miklens.com',
      Role: 'User',
      IsActive: true,
    });
  });

  it('purgeAllSensitiveBrowserCaches strips secrets and user auth without deleting Firebase IDBs or static PWA caches', async () => {
    safeStorage.setJson('appAuth', { uid: 'u1', token: 'secret-jwt' });
    safeStorage.setJson('appSettings', {
      firebaseEnabled: true,
      firebaseConfig: { apiKey: 'pub-key', projectId: 'miklens-prod' },
      apiKeys: ['AIza-secret'],
      geminiApiKey: 'AIza-gemini',
      appSecretToken: 'super-secret',
    });

    const deleteDbSpy = vi.fn(() => {
      const req = {};
      queueMicrotask(() => req.onsuccess?.());
      return req;
    });
    vi.stubGlobal('indexedDB', {
      deleteDatabase: deleteDbSpy,
      databases: vi.fn().mockResolvedValue([
        { name: 'firebaseLocalStorageDb' },
        { name: 'firestore/[DEFAULT]/miklens-prod/main' },
      ]),
    });

    const deletedCaches = [];
    vi.stubGlobal('caches', {
      keys: vi.fn().mockResolvedValue(['static-v3.1.0', 'dynamic-v3.1.0', 'images-v3.1.0']),
      delete: vi.fn(async (name) => {
        deletedCaches.push(name);
        return true;
      }),
    });

    await purgeAllSensitiveBrowserCaches();

    expect(safeStorage.getJson('appAuth')).toBeNull();
    const retainedSettings = safeStorage.getJson('appSettings');
    expect(retainedSettings.firebaseEnabled).toBe(true);
    expect(retainedSettings.firebaseConfig.projectId).toBe('miklens-prod');
    expect(retainedSettings.apiKeys).toEqual([]);
    expect(retainedSettings.geminiApiKey).toBe('');
    expect(retainedSettings.appSecretToken).toBe('');

    expect(deletedCaches).not.toContain('static-v3.1.0');
    expect(deletedCaches).toEqual(expect.arrayContaining(['dynamic-v3.1.0', 'images-v3.1.0']));

    const deletedDbNames = deleteDbSpy.mock.calls.map((c) => c[0]);
    expect(deletedDbNames).not.toContain('firebaseLocalStorageDb');
    expect(deletedDbNames).not.toContain('firestore/[DEFAULT]/miklens-prod/main');
  });
});
