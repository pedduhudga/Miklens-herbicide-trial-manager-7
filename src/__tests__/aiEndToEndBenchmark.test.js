import { describe, it, expect, beforeEach, vi } from 'vitest';
import { retrieveRAGContext, initRAGIndex, syncIncrementalRecord, invalidateRAGCache } from '../services/rag/ragEngine.js';
import { LOCAL_VECTOR_VERSION, EMBEDDING_MODEL_VERSION } from '../services/rag/ragVector.js';
import { answerStructuredDatabaseQuery } from '../services/ai/databaseIntelligence.js';
import { routeAgronomicQuery } from '../services/ai/queryRouter.js';
import { detectAndExecuteAgronomicTool } from '../services/aiTools.js';
import { verifyEvidenceBeforeAnswer } from '../services/ai/evidenceVerifier.js';

describe('End-to-End AI Production Workflow, Cache Revalidation & Evidence Verification', () => {
  const formulations = [
    { ID: 'f1', Name: 'Formula One', Code: 'F-1', Category: 'herbicide', IngredientsJSON: JSON.stringify([{ name: 'Pelargonic acid', quantity: 200, unit: 'ml' }]) },
  ];
  const trials = [
    {
      ID: 't-e2e-1',
      Category: 'herbicide',
      FormulationID: 'f1',
      FormulationName: 'Formula One',
      Dosage: '25ml/L',
      WeedSpecies: 'Cynodon dactylon',
      IsCompleted: true,
      ControlFinalized: true,
      FinalControlDuration: 14,
      EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 84 }, { daa: 14, controlPct: 79 }]),
    },
    {
      ID: 't-e2e-missing',
      Category: 'herbicide',
      FormulationID: 'f1',
      FormulationName: 'Formula One',
      Dosage: '10ml/L',
      WeedSpecies: 'Parthenium',
      IsCompleted: false,
      EfficacyDataJSON: '[]',
    },
  ];
  const sprayLogs = [{ ID: 'sl-1', TrialID: 't-e2e-1', Date: '2026-04-01', Temperature: 29 }];
  const blocks = [{ ID: 'bl-1', ProjectID: 'p-1', Name: 'Block North', Category: 'herbicide' }];
  const organisations = [{ ID: 'org-1', Name: 'Miklens Agro', Location: 'Bengaluru' }];
  const analysisLogs = [{ ID: 'al-1', Category: 'herbicide', Type: 'ANOVA', CreatedAt: '2026-04-02' }];

  beforeEach(() => {
    invalidateRAGCache();
  });

  it('revalidates index model version on every retrieval when toggling semantic embeddings on/off and prevents mixed vectors on differential failure', async () => {
    // 1. Start with local 512D index
    const localRes = await retrieveRAGContext({ query: 'Formula One', trials, formulations, activeCategory: 'herbicide' });
    expect(localRes.chunkCount).toBeGreaterThan(0);

    // 2. Enable cloud embeddings -> must NOT hit stale local query cache or search local 512D index
    const cloudFetch = vi.fn(async (_url, opts) => {
      const body = JSON.parse(opts.body);
      return {
        ok: true,
        json: async () => ({
          embeddings: body.requests.map((_, i) => ({ values: [0.7 + i * 0.01, 0.5, 0.2, 0.1] })),
        }),
      };
    });
    const embCfg = { enabled: true, apiKey: 'test-key', model: 'gemini-embedding-001', fetchFn: cloudFetch };
    const cloudRes = await retrieveRAGContext({
      query: 'Formula One',
      trials,
      formulations,
      activeCategory: 'herbicide',
      embeddingConfig: embCfg,
    });
    expect(cloudRes.chunkCount).toBeGreaterThan(0);
    expect(cloudFetch).toHaveBeenCalled();

    // 3. Differential sync when cloud embedding fails -> must rebuild consistently in local space (never mix 512D into 4D cloud index)
    const failingFetch = vi.fn(async () => { throw new Error('Cloud embedding down'); });
    const newTrial = { ID: 't-e2e-2', Category: 'herbicide', FormulationID: 'f1', FormulationName: 'Formula One', Dosage: '30ml/L', WeedSpecies: 'Cyperus', EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 88 }]) };
    const syncRes = await syncIncrementalRecord({
      action: 'upsert',
      entityType: 'trial',
      record: newTrial,
      trials: [...trials, newTrial],
      formulations,
      activeCategory: 'herbicide',
      embeddingConfig: { enabled: true, apiKey: 'test-key', maxRetries: 0, fetchFn: failingFetch },
    });
    expect(syncRes.mode).toBe('fallback_rebuild');

    const rebuiltIdx = await initRAGIndex({ trials: [...trials, newTrial], formulations, activeCategory: 'herbicide' });
    expect(rebuiltIdx.vectorModelVersion).toBe(LOCAL_VECTOR_VERSION);
    expect(rebuiltIdx.vectorDim).toBe(512);
    expect(EMBEDDING_MODEL_VERSION).toBe('gemini-embedding-001@v1');
  });

  it('executes 8-collection queries through answerStructuredDatabaseQuery and catches percentage & duration mismatches in Evidence Verifier 3.0', async () => {
    const fullCtx = { trials, formulations, blocks, organisations, sprayLogs, analysisLogs, activeCategory: 'herbicide' };

    const sprayRes = answerStructuredDatabaseQuery('Show all spray logs', fullCtx);
    expect(sprayRes.matched).toBe(true);
    expect(sprayRes.intent).toBe('SCHEMA_COLLECTION_QUERY');
    expect(sprayRes.data.collection).toBe('sprayLogs');

    const emptyIngRes = answerStructuredDatabaseQuery('List all ingredients', fullCtx);
    expect(emptyIngRes.matched).toBe(true);
    expect(emptyIngRes.summary).toContain('No **ingredients** records');

    // End-to-end tool + routing + retrieval + adversarial evidence check
    const routed = routeAgronomicQuery('Compare Formula One trials', fullCtx);
    expect(routed.intent).toBe('COMPARISON');
    const toolRes = await detectAndExecuteAgronomicTool('Compare Formula One', fullCtx);
    expect(toolRes).toBeTruthy();

    // Percentage regex fix: "92% in the trial" (no word char after %) must be caught against [84%, 79%]
    const badPct = verifyEvidenceBeforeAnswer({
      responseText: 'Trial [🔬 Trial: Formula One @ 25ml/L (t-e2e-1)](#/trials?focus=t-e2e-1) achieved 92% in the trial.',
      trials,
      formulations,
      activeCategory: 'herbicide',
    });
    expect(badPct.verified).toBe(false);
    expect(badPct.issues.some(i => i.type === 'numeric_efficacy_mismatch')).toBe(true);

    // Duration mismatch check: "28 days" vs recorded 14 days
    const badDur = verifyEvidenceBeforeAnswer({
      responseText: 'Trial [🔬 Trial: Formula One @ 25ml/L (t-e2e-1)](#/trials?focus=t-e2e-1) lasted 28 days at 84%.',
      trials,
      formulations,
      activeCategory: 'herbicide',
    });
    expect(badDur.verified).toBe(false);
    expect(badDur.issues.some(i => i.type === 'numeric_duration_mismatch')).toBe(true);
  });
});
