import { describe, it, expect, beforeEach, vi } from 'vitest';

const docMock = vi.fn((_db, collectionName, docId) => ({ collectionName, docId }));
const getDocMock = vi.fn();
const updateDocMock = vi.fn();

vi.mock('firebase/firestore', () => ({
  doc: (...args) => docMock(...args),
  getDoc: (...args) => getDocMock(...args),
  updateDoc: (...args) => updateDocMock(...args),
  serverTimestamp: () => 'SERVER_TS',
}));

vi.mock('../services/firebase.js', () => ({
  getFirebaseDB: () => ({ __mockDb: true }),
  getCategoryCollection: (category, base) => {
    const c = String(category || 'herbicide').toLowerCase();
    return c === 'herbicide' ? base : `${c}_${base}`;
  },
}));

import {
  fbGetLargeScaleData,
  fbAddObservation,
  fbDeleteObservation,
} from '../services/largeScaleService.js';

describe('largeScaleService — category isolation', () => {
  beforeEach(() => {
    docMock.mockClear();
    getDocMock.mockReset();
    updateDocMock.mockReset();
  });

  it('resolves "projects" for herbicide and "fungicide_projects" for fungicide in fbGetLargeScaleData', async () => {
    getDocMock.mockResolvedValue({
      exists: () => true,
      data: () => ({ observations: [{ ID: 'obs-1', SectorCode: 'S1', QuadrantCode: 'Q1', daa: 7 }] }),
    });

    const herbData = await fbGetLargeScaleData('proj-1', 'herbicide');
    expect(docMock).toHaveBeenCalledWith({ __mockDb: true }, 'projects', 'proj-1');
    expect(herbData.observations).toHaveLength(1);

    docMock.mockClear();
    const fungData = await fbGetLargeScaleData('proj-2', 'fungicide');
    expect(docMock).toHaveBeenCalledWith({ __mockDb: true }, 'fungicide_projects', 'proj-2');
    expect(fungData.observations).toHaveLength(1);
  });

  it('uses category-scoped project collection in fbAddObservation and fbDeleteObservation', async () => {
    getDocMock.mockResolvedValue({
      exists: () => true,
      data: () => ({ observations: [] }),
    });
    updateDocMock.mockResolvedValue(undefined);

    await fbAddObservation('proj-f', { ID: 'obs-f1', daa: 14 }, 'user-1', 'fungicide');
    expect(docMock).toHaveBeenCalledWith({ __mockDb: true }, 'fungicide_projects', 'proj-f');
    expect(updateDocMock).toHaveBeenCalledWith(
      { collectionName: 'fungicide_projects', docId: 'proj-f' },
      expect.objectContaining({
        observations: [expect.objectContaining({ ID: 'obs-f1', daa: 14 })],
      })
    );

    docMock.mockClear();
    updateDocMock.mockClear();
    getDocMock.mockResolvedValue({
      exists: () => true,
      data: () => ({ observations: [{ ID: 'obs-f1' }] }),
    });

    await fbDeleteObservation('proj-f', 'obs-f1', 'fungicide');
    expect(docMock).toHaveBeenCalledWith({ __mockDb: true }, 'fungicide_projects', 'proj-f');
    expect(updateDocMock).toHaveBeenCalledWith(
      { collectionName: 'fungicide_projects', docId: 'proj-f' },
      expect.objectContaining({ observations: [] })
    );
  });
});
