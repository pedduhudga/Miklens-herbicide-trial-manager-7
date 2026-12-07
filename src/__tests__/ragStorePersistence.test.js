import { describe, it, expect, vi, beforeEach } from 'vitest';

const storeState = vi.hoisted(() => ({
  chunks: new Map(),
  meta: new Map(),
  callOrder: [],
}));

vi.mock('../services/rag/ragStore.js', () => ({
  getStoredChunks: vi.fn(async (cat) =>
    Array.from(storeState.chunks.values()).filter(c => c.category === cat)
  ),
  putStoredChunks: vi.fn(async (chunks) => {
    storeState.callOrder.push('put');
    for (const c of chunks) {
      storeState.chunks.set(c.id, c);
    }
    return true;
  }),
  clearCategoryRAG: vi.fn(async (cat) => {
    storeState.callOrder.push('clear');
    for (const [id, c] of storeState.chunks.entries()) {
      if (c.category === cat) storeState.chunks.delete(id);
    }
    storeState.meta.delete(`hash_${cat}`);
    storeState.meta.delete(`hash_v4_${cat}`);
    return true;
  }),
  getRAGMeta: vi.fn(async (key) => storeState.meta.get(key) ?? null),
  setRAGMeta: vi.fn(async (key, val) => {
    storeState.meta.set(key, val);
    return true;
  }),
  getStoredEmbeddings: vi.fn(async () => []),
  putStoredEmbeddings: vi.fn(async () => true),
  deleteChunksForEntities: vi.fn(async () => true),
}));

import { initRAGIndex, invalidateRAGCache } from '../services/rag/ragEngine.js';
import { getStoredChunks, clearCategoryRAG, putStoredChunks } from '../services/rag/ragStore.js';

describe('RAG Store Persistence - Deleted Trials Cleanup', () => {
  beforeEach(() => {
    storeState.chunks.clear();
    storeState.meta.clear();
    storeState.callOrder.length = 0;
    invalidateRAGCache();
    vi.clearAllMocks();
  });

  it('clears category rows before writing new chunks so deleted trial A disappears after rebuild with only B', async () => {
    const trialA = {
      ID: 'trial-A',
      Category: 'herbicide',
      FormulationName: 'Formula Alpha',
      Dosage: '20ml/L',
      EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 85 }]),
    };
    const trialB = {
      ID: 'trial-B',
      Category: 'herbicide',
      FormulationName: 'Formula Beta',
      Dosage: '30ml/L',
      EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 90 }]),
    };

    // Build 1: Trial A and Trial B
    await initRAGIndex({ trials: [trialA, trialB], activeCategory: 'herbicide' });
    let stored = await getStoredChunks('herbicide');
    expect(stored.some(c => c.entityId === 'trial-A')).toBe(true);
    expect(stored.some(c => c.entityId === 'trial-B')).toBe(true);

    // Build 2: Rebuild with Trial A deleted (only Trial B remains)
    storeState.callOrder.length = 0;
    await initRAGIndex({ trials: [trialB], activeCategory: 'herbicide' });

    expect(clearCategoryRAG).toHaveBeenCalledWith('herbicide');
    expect(putStoredChunks).toHaveBeenCalled();
    expect(storeState.callOrder.indexOf('clear')).toBeLessThan(storeState.callOrder.indexOf('put'));

    stored = await getStoredChunks('herbicide');
    expect(stored.some(c => c.entityId === 'trial-A')).toBe(false);
    expect(stored.some(c => c.entityId === 'trial-B')).toBe(true);
  });
});
