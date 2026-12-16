import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSignIn = vi.fn();
const mockSignOut = vi.fn().mockResolvedValue(undefined);
const mockGetDoc = vi.fn();
const mockGetDocs = vi.fn();
const mockSetDoc = vi.fn();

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
  setDoc: (...args) => mockSetDoc(...args),
  updateDoc: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
  collection: vi.fn((_db, coll) => ({ coll })),
  getDocs: (...args) => mockGetDocs(...args),
  query: vi.fn(),
  where: vi.fn(),
}));

vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(),
  getApps: vi.fn(() => []),
}));

vi.mock('../services/firebase.js', () => ({
  getFirebaseAuth: vi.fn(() => ({ currentUser: null })),
  getFirebaseDB: vi.fn(() => ({})),
  COLLECTIONS: { users: 'users' },
}));

vi.mock('../services/firebaseDB.js', () => ({
  fbReclaimOrphanedUserData: vi.fn(),
}));

import { fbLogin } from '../services/firebaseAuth.js';

describe('fbLogin unprovisioned user handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSignIn.mockResolvedValue({
      user: {
        uid: 'unprovisioned-uid',
        getIdToken: vi.fn().mockResolvedValue('mock-token'),
      },
    });
    mockGetDoc.mockResolvedValue({ exists: () => false });
    mockGetDocs.mockRejectedValue(new Error('Missing or insufficient permissions.'));
    mockSetDoc.mockRejectedValue(new Error('Missing or insufficient permissions.'));
  });

  it('signs out and returns an explicit provisioning error when profile creation is blocked', async () => {
    const res = await fbLogin('newuser@miklens.com', 'Secret123!');

    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(res).toEqual({
      success: false,
      message: 'Account not provisioned by administrator. Please contact your admin for access.',
    });
  });
});
