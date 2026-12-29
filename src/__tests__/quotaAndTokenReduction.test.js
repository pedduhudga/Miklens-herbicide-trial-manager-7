import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetDocs = vi.fn();
const mockGetDocsFromCache = vi.fn();
const mockGetDoc = vi.fn();
const mockSetDoc = vi.fn(async () => {});
const mockDeleteDoc = vi.fn(async () => {});

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((db, name) => ({ __col: name })),
  doc: vi.fn((db, col, id) => ({ __doc: `${col}/${id}` })),
  getDoc: (...args) => mockGetDoc(...args),
  getDocs: (...args) => mockGetDocs(...args),
  getDocsFromCache: (...args) => mockGetDocsFromCache(...args),
  setDoc: (...args) => mockSetDoc(...args),
  updateDoc: vi.fn(async () => {}),
  deleteDoc: (...args) => mockDeleteDoc(...args),
  query: vi.fn((col, ...constraints) => ({ __col: col.__col, constraints })),
  where: vi.fn((f, op, val) => ({ f, op, val })),
  writeBatch: vi.fn(() => ({ set: vi.fn(), update: vi.fn(), commit: vi.fn(async () => {}) })),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  Timestamp: { fromMillis: vi.fn((ms) => ({ __tsMs: ms })) },
}));

vi.mock('../services/firebase.js', () => ({
  getFirebaseDB: vi.fn(() => ({ app: { options: { projectId: 'test-proj' } } })),
  getFirebaseAuth: vi.fn(() => ({ currentUser: { uid: 'admin-1' } })),
  COLLECTIONS: {
    trials: 'trials',
    formulations: 'formulations',
    ingredients: 'ingredients',
    organisations: 'organisations',
    projects: 'projects',
    blocks: 'blocks',
    users: 'users',
    aiChatSessions: 'aiChatSessions',
  },
  getCategoryCollection: vi.fn((cat, type) => (cat === 'herbicide' ? type : `${cat}_${type}`)),
}));

describe('Firebase quota and delta/cache optimization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (typeof localStorage !== 'undefined') localStorage.clear();
  });

  it('uses in-memory session cache and invalidates cleanly on write or forceRefresh', async () => {
    const { fbGetAll, fbAdd, fbDelete, invalidateCollectionCache } = await import('../services/firebaseDB.js');
    invalidateCollectionCache(null, { clearDeltaWatermark: true });

    mockGetDocs.mockResolvedValue({
      docs: [
        { id: 't1', data: () => ({ FormulationName: 'F-1' }) },
        { id: 't2', data: () => ({ FormulationName: 'F-2' }) },
      ],
    });

    const first = await fbGetAll('trials', ['u1']);
    expect(first).toHaveLength(2);
    expect(mockGetDocs).toHaveBeenCalledTimes(1);

    // Second call within TTL hits memory cache -> 0 additional Firestore reads
    const second = await fbGetAll('trials', ['u1']);
    expect(second).toHaveLength(2);
    expect(mockGetDocs).toHaveBeenCalledTimes(1);

    // Writing to the collection invalidates memory cache immediately
    await fbAdd('trials', { ID: 't3', FormulationName: 'F-3' }, 'u1');
    await fbGetAll('trials', ['u1']);
    expect(mockGetDocs).toHaveBeenCalledTimes(2);

    // forceRefresh bypasses cache
    await fbGetAll('trials', ['u1'], null, { forceRefresh: true });
    expect(mockGetDocs).toHaveBeenCalledTimes(3);

    // Delete invalidates cache too
    await fbDelete('trials', 't3');
    await fbGetAll('trials', ['u1']);
    expect(mockGetDocs).toHaveBeenCalledTimes(4);
  });

  it('uses getDocsFromCache + incremental _updatedAt delta query for admin full-collection sync', async () => {
    const { fbGetAll, invalidateCollectionCache } = await import('../services/firebaseDB.js');
    invalidateCollectionCache(null, { clearDeltaWatermark: true });

    // Initial load: full read populates watermark
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        { id: 't1', data: () => ({ FormulationName: 'Old Name' }) },
        { id: 't2', data: () => ({ FormulationName: 'Stable Trial' }) },
      ],
    });

    const initial = await fbGetAll('trials');
    expect(initial).toHaveLength(2);
    expect(mockGetDocs).toHaveBeenCalledTimes(1);

    // Clear ONLY memory cache (simulating page reload / new tab while IndexedDB cache + watermark remain)
    invalidateCollectionCache('trials', { clearDeltaWatermark: false });

    mockGetDocsFromCache.mockResolvedValueOnce({
      docs: [
        { id: 't1', data: () => ({ FormulationName: 'Old Name' }) },
        { id: 't2', data: () => ({ FormulationName: 'Stable Trial' }) },
      ],
    });
    // Server delta query returns only the 1 updated doc
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        { id: 't1', data: () => ({ FormulationName: 'Updated Name' }) },
      ],
    });

    const reloaded = await fbGetAll('trials');
    expect(mockGetDocsFromCache).toHaveBeenCalledTimes(1);
    expect(mockGetDocs).toHaveBeenCalledTimes(2);
    expect(reloaded.find(d => d.ID === 't1')?.FormulationName).toBe('Updated Name');
    expect(reloaded.find(d => d.ID === 't2')?.FormulationName).toBe('Stable Trial');
  });

  it('caches fbGetAllUsers across tabs and clears cache on profile updates', async () => {
    const { fbGetAllUsers, fbUpdateUserProfile, invalidateUsersCache } = await import('../services/firebaseAuth.js');
    invalidateUsersCache();

    mockGetDocs.mockResolvedValue({
      docs: [{ id: 'u1', data: () => ({ Username: 'pavan@miklens.com', Role: 'Admin' }) }],
    });

    const u1 = await fbGetAllUsers();
    const u2 = await fbGetAllUsers();
    expect(u1).toHaveLength(1);
    expect(u2).toHaveLength(1);
    expect(mockGetDocs).toHaveBeenCalledTimes(1);

    await fbUpdateUserProfile('u1', { Role: 'Admin' });
    await fbGetAllUsers();
    expect(mockGetDocs).toHaveBeenCalledTimes(2);
  });
});
