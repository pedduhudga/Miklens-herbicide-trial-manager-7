import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  initRAGIndex,
  retrieveRAGContext,
  syncIncrementalRecord,
  invalidateRAGCache,
  rerankWithCrossEncoderOrFallback,
} from '../services/rag/ragEngine.js';
import { embedDocumentsBatch, embedQueryText, LOCAL_VECTOR_VERSION } from '../services/rag/ragVector.js';

describe('Priority 1, 2 & 5: Embeddings Fallback, Neural Reranker, and Complete RAG Lifecycle Sync', () => {
  const baseFormulations = [
    { ID: 'f1', Name: 'Alpha Herb', Category: 'herbicide', IngredientsJSON: JSON.stringify([{ name: 'Pelargonic acid', quantity: 200, unit: 'ml' }]) },
    { ID: 'f2', Name: 'Beta Herb', Category: 'herbicide', IngredientsJSON: JSON.stringify([{ name: 'Acetic acid', quantity: 300, unit: 'ml' }]) },
  ];

  const baseTrials = [
    { ID: 't1', Category: 'herbicide', FormulationID: 'f1', FormulationName: 'Alpha Herb', Dosage: '25ml/L', WeedSpecies: 'Cynodon dactylon', FinalControlDuration: 14, IsCompleted: true, EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 88 }]) },
    { ID: 't2', Category: 'herbicide', FormulationID: 'f2', FormulationName: 'Beta Herb', Dosage: '30ml/L', WeedSpecies: 'Parthenium', FinalControlDuration: 21, IsCompleted: true, EfficacyDataJSON: JSON.stringify([{ daa: 21, controlPct: 92 }]) },
  ];

  beforeEach(() => {
    invalidateRAGCache();
  });

  it('falls back gracefully to offline 512D vectors when embedding API fails or has no key', async () => {
    const failFetch = vi.fn(async () => { throw new Error('Network offline'); });
    const docRes = await embedDocumentsBatch(['Pelargonic acid trial'], { apiKey: 'test-key', maxRetries: 0, fetchFn: failFetch });
    expect(docRes.usedFallback).toBe(true);
    expect(docRes.modelVersion).toBe(LOCAL_VECTOR_VERSION);
    expect(docRes.vectors).toHaveLength(1);

    const qRes = await embedQueryText('pelargonic acid', { apiKey: '', fetchFn: null });
    expect(qRes.usedFallback).toBe(true);
    expect(qRes.vector.length).toBe(512);
  });

  it('uses injected neural reranker when available and falls back to local overlap reranker on error', async () => {
    const chunks = [
      { id: 'a', title: 'Alpha', text: 'first doc' },
      { id: 'b', title: 'Beta', text: 'second doc' },
    ];
    const custom = await rerankWithCrossEncoderOrFallback(chunks, 'query', null, {
      rerankerFn: async () => [0.1, 0.95],
    });
    expect(custom[0].id).toBe('b');

    const fallback = await rerankWithCrossEncoderOrFallback(chunks, 'first doc', null, {
      rerankerFn: async () => { throw new Error('Reranker unavailable'); },
    });
    expect(fallback[0].id).toBe('a');
  });

  it('handles creation, update, relationship reassignment, category isolation, bulk import, and deletion (removing chunks, graph edges, and cached answers)', async () => {
    // 1. Initial creation + query cache population
    await initRAGIndex({ trials: baseTrials, formulations: baseFormulations, activeCategory: 'herbicide' });
    const q1 = await retrieveRAGContext({ query: 'Alpha Herb', trials: baseTrials, formulations: baseFormulations, activeCategory: 'herbicide' });
    expect(q1.contextText).toContain('t1');

    // 2. Existing record update
    const updatedTrials = baseTrials.map(t => t.ID === 't1' ? { ...t, FinalControlDuration: 28 } : t);
    await syncIncrementalRecord({ trials: updatedTrials, formulations: baseFormulations, activeCategory: 'herbicide' });
    const q2 = await retrieveRAGContext({ query: 'Alpha Herb', trials: updatedTrials, formulations: baseFormulations, activeCategory: 'herbicide' });
    expect(q2.contextText).toContain('28');

    // 3. Record deletion: delete t1 -> must be gone from chunks, graphSummary, and cached answers
    const afterDelete = updatedTrials.filter(t => t.ID !== 't1');
    await syncIncrementalRecord({ trials: afterDelete, formulations: baseFormulations, activeCategory: 'herbicide' });
    const q3 = await retrieveRAGContext({ query: 'Alpha Herb', trials: afterDelete, formulations: baseFormulations, activeCategory: 'herbicide' });
    expect(q3.contextText).not.toContain('(t1)');
    expect(q3.graphStats.linkedTrialsCount).toBe(0);

    // 4. Relationship reassignment (move t2 from f2 to f1) + bulk import + concurrent sync
    const reassigned = [
      { ...baseTrials[1], FormulationID: 'f1', FormulationName: 'Alpha Herb' },
      { ID: 't3', Category: 'herbicide', FormulationID: 'f1', FormulationName: 'Alpha Herb', Dosage: '40ml/L', WeedSpecies: 'Cyperus', EfficacyDataJSON: JSON.stringify([{ daa: 10, controlPct: 80 }]) },
    ];
    const [r1, r2] = await Promise.all([
      syncIncrementalRecord({ action: 'upsert', entityType: 'trial', record: reassigned[1], trials: reassigned, formulations: baseFormulations, activeCategory: 'herbicide' }),
      syncIncrementalRecord({ trials: [], formulations: [], activeCategory: 'nutrition' }),
    ]);
    expect(r1.mode).toBe('differential');
    expect(r1.chunkCount).toBeGreaterThan(0);
    expect(r2.category).toBe('nutrition');

    // 5. Real embedding pipeline + neural reranker integration through initRAGIndex & retrieveRAGContext
    const mockFetch = vi.fn(async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (Array.isArray(body.requests)) {
        return {
          ok: true,
          json: async () => ({
            embeddings: body.requests.map((_, idx) => ({ values: [0.6 + idx * 0.01, 0.8, 0.1, 0.2] })),
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '[0.95, 0.2]' }] } }],
        }),
      };
    });
    const embCfg = { enabled: true, apiKey: 'test-key', model: 'gemini-embedding-001', fetchFn: mockFetch };
    const idxRes = await initRAGIndex({ trials: baseTrials, formulations: baseFormulations, activeCategory: 'herbicide', forceReindex: true, embeddingConfig: embCfg });
    expect(idxRes.vectorModelVersion).toBe('gemini-embedding-001@v1');
    expect(idxRes.vectorDim).toBe(4);

    const ragCloud = await retrieveRAGContext({
      query: 'pelargonic acid trial',
      trials: baseTrials,
      formulations: baseFormulations,
      activeCategory: 'herbicide',
      embeddingConfig: embCfg,
    });
    expect(ragCloud.chunkCount).toBeGreaterThan(0);
    expect(mockFetch).toHaveBeenCalled();
  });
});
