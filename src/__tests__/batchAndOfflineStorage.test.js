// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── 1. Firestore batch chunking tests ────────────────────────────────────────
const committedBatches = [];
const mockWriteBatch = vi.fn(() => {
  const ops = [];
  let committed = false;
  return {
    set: vi.fn((ref, data) => {
      if (committed) throw new Error('Cannot write to a committed batch');
      ops.push({ type: 'set', ref, data });
    }),
    update: vi.fn((ref, data) => {
      if (committed) throw new Error('Cannot write to a committed batch');
      ops.push({ type: 'update', ref, data });
    }),
    commit: vi.fn(async () => {
      if (committed) throw new Error('Batch already committed');
      committed = true;
      committedBatches.push(ops);
    }),
  };
});

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  collection: vi.fn((_db, name) => ({ name })),
  doc: vi.fn((_db, col, id) => ({ col, id })),
  getDocs: vi.fn(async () => ({ docs: [] })),
  getDoc: vi.fn(async () => ({ exists: () => false })),
  setDoc: vi.fn(async () => {}),
  updateDoc: vi.fn(async () => {}),
  deleteDoc: vi.fn(async () => {}),
  query: vi.fn((...args) => args),
  where: vi.fn((...args) => args),
  orderBy: vi.fn((...args) => args),
  onSnapshot: vi.fn(() => () => {}),
  writeBatch: (...args) => mockWriteBatch(...args),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  enableIndexedDbPersistence: vi.fn(async () => {}),
}));

vi.mock('../services/firebase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getFirebaseDB: vi.fn(() => ({})),
    getFirebaseAuth: vi.fn(() => ({ currentUser: { uid: 'u_admin', email: 'admin@miklens.com' } })),
  };
});

// ── 2. In-memory Dexie mock for offlineStorage tests ─────────────────────────
function createMemoryTable(keyField = 'ID') {
  const store = new Map();
  return {
    _store: store,
    clear: vi.fn(async () => { store.clear(); }),
    toArray: vi.fn(async () => Array.from(store.values())),
    bulkPut: vi.fn(async (items) => {
      for (const item of items) {
        store.set(String(item[keyField]), item);
      }
    }),
    bulkDelete: vi.fn(async (keys) => {
      for (const k of keys) {
        store.delete(String(k));
      }
    }),
    put: vi.fn(async (item) => { store.set(String(item[keyField]), item); }),
    get: vi.fn(async (k) => store.get(String(k))),
  };
}

const mockTables = {
  trials: createMemoryTable('ID'),
  projects: createMemoryTable('ID'),
  formulations: createMemoryTable('ID'),
  ingredients: createMemoryTable('ID'),
  blocks: createMemoryTable('ID'),
  syncQueue: createMemoryTable('id'),
  trialPhotos: createMemoryTable('ID'),
  sheetMirrorQueue: createMemoryTable('id'),
};

vi.mock('../services/dexieDB.js', () => ({
  db: {
    ...mockTables,
    isOpen: () => true,
    open: vi.fn(async () => {}),
    transaction: vi.fn(async (_mode, _table, fn) => await fn()),
  },
}));

describe('Item 3: Firestore Batch Chunking & Offline Storage Isolation', () => {
  beforeEach(() => {
    committedBatches.length = 0;
    mockWriteBatch.mockClear();
    Object.values(mockTables).forEach((t) => t._store.clear());
  });

  it('fbBatchWrite chunks >450 records across multiple fresh writeBatch commits', async () => {
    const { fbBatchWrite } = await import('../services/firebaseDB.js');
    const records = Array.from({ length: 920 }, (_, i) => ({
      ID: `rec_${i}`,
      FormulationName: `Test ${i}`,
    }));

    const res = await fbBatchWrite('trials', records, 'user_1');
    expect(res.success).toBe(true);
    expect(res.count).toBe(920);
    expect(committedBatches.length).toBe(3);
    expect(committedBatches[0].length).toBe(450);
    expect(committedBatches[1].length).toBe(450);
    expect(committedBatches[2].length).toBe(20);
  });

  it('fbReclaimOrphanedUserData reassigns batch after committing 450 docs', async () => {
    const { getDocs } = await import('firebase/firestore');
    const fakeDocs = Array.from({ length: 500 }, (_, i) => ({
      id: `doc_${i}`,
      ref: { id: `doc_${i}` },
      data: () => ({ CreatedBy: 'old_uid' }),
    }));
    let callCount = 0;
    getDocs.mockImplementation(async () => {
      callCount += 1;
      // Call 1 scans `users` collection; call 2+ scans data collections
      return callCount === 2 ? { docs: fakeDocs } : { docs: [] };
    });

    const { fbReclaimOrphanedUserData } = await import('../services/firebaseDB.js');
    const result = await fbReclaimOrphanedUserData('new_uid', 'user@miklens.com');
    expect(result.count).toBe(500);
    expect(committedBatches.length).toBe(2);
    expect(committedBatches[0].length).toBe(450);
    expect(committedBatches[1].length).toBe(50);
  });

  it('offlineStorage isolates all category-scoped stores without wiping other categories', async () => {
    const { saveOfflineData, loadOfflineData } = await import('../services/offlineStorage.js');
    const safeStorage = (await import('../utils/safeStorage.js')).default;

    // Save herbicide data
    safeStorage.setItem('activeCategory', 'herbicide');
    await saveOfflineData('trials', [{ ID: 'h_t1', Category: 'herbicide', FormulationName: 'Herb A' }]);
    await saveOfflineData('projects', [{ ID: 'h_p1', Category: 'herbicide', Name: 'Herb Proj' }]);
    await saveOfflineData('formulations', [{ ID: 'h_f1', Category: 'herbicide', Name: 'Herb Form' }]);
    await saveOfflineData('ingredients', [{ ID: 'h_i1', Category: 'herbicide', Name: 'Herb Ing' }]);
    await saveOfflineData('blocks', [{ ID: 'h_b1', Category: 'herbicide', Name: 'Herb Block' }]);

    // Switch to fungicide and save fungicide data
    safeStorage.setItem('activeCategory', 'fungicide');
    await saveOfflineData('trials', [{ ID: 'f_t1', Category: 'fungicide', FormulationName: 'Fung A' }]);
    await saveOfflineData('projects', [{ ID: 'f_p1', Category: 'fungicide', Name: 'Fung Proj' }]);
    await saveOfflineData('formulations', [{ ID: 'f_f1', Category: 'fungicide', Name: 'Fung Form' }]);
    await saveOfflineData('ingredients', [{ ID: 'f_i1', Category: 'fungicide', Name: 'Fung Ing' }]);
    await saveOfflineData('blocks', [{ ID: 'f_b1', Category: 'fungicide', Name: 'Fung Block' }]);

    // Fungicide load returns only fungicide records
    expect((await loadOfflineData('trials')).map((x) => x.ID)).toEqual(['f_t1']);
    expect((await loadOfflineData('projects')).map((x) => x.ID)).toEqual(['f_p1']);
    expect((await loadOfflineData('formulations')).map((x) => x.ID)).toEqual(['f_f1']);
    expect((await loadOfflineData('ingredients')).map((x) => x.ID)).toEqual(['f_i1']);
    expect((await loadOfflineData('blocks')).map((x) => x.ID)).toEqual(['f_b1']);

    // Switch back to herbicide: herbicide records MUST still exist
    safeStorage.setItem('activeCategory', 'herbicide');
    expect((await loadOfflineData('trials')).map((x) => x.ID)).toEqual(['h_t1']);
    expect((await loadOfflineData('projects')).map((x) => x.ID)).toEqual(['h_p1']);
    expect((await loadOfflineData('formulations')).map((x) => x.ID)).toEqual(['h_f1']);
    expect((await loadOfflineData('ingredients')).map((x) => x.ID)).toEqual(['h_i1']);
    expect((await loadOfflineData('blocks')).map((x) => x.ID)).toEqual(['h_b1']);
  });

  it('saveSyncQueueOffline sets both id and ID, deep-clones photo, and handles malformed MIME', async () => {
    const { saveSyncQueueOffline } = await import('../services/offlineStorage.js');
    const originalPhoto = { fileData: 'data:;base64,SGVsbG8=' };
    const queue = [{ ID: 'q1', photo: originalPhoto }];

    const ok = await saveSyncQueueOffline(queue);
    expect(ok).toBe(true);
    // In-memory caller object must NOT be mutated into a Blob
    expect(typeof originalPhoto.fileData).toBe('string');

    const stored = mockTables.syncQueue._store.get('q1');
    expect(stored.id).toBe('q1');
    expect(stored.ID).toBe('q1');
    expect(stored.photo.fileData).toBeInstanceOf(Blob);
    expect(stored.photo.fileData.type).toBe('image/jpeg');
  });

  it('trialAutoFinalize recognizes capitalized Role: Admin case-insensitively', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/trialAutoFinalize.js'),
      'utf-8'
    );
    expect(src).toContain('user?.Role || user?.role');
    expect(src).toContain("role === 'admin' || role === 'developer'");
  });
});
