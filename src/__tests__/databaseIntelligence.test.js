import { describe, it, expect, beforeEach } from 'vitest';
import { answerStructuredDatabaseQuery, runSchemaAwareDatabaseQuery } from '../services/ai/databaseIntelligence.js';
import { getSchemaForCategory } from '../services/ai/databaseSchemaRegistry.js';
import { verifyEvidenceBeforeAnswer } from '../services/ai/evidenceVerifier.js';
import { toolBatchRepairDatabase } from '../services/aiTools.js';
import { buildAgronomicKnowledgeGraph, traverseKnowledgeGraph } from '../services/rag/ragGraph.js';
import { computeCorpusSignature, retrieveRAGContext, invalidateRAGCache, syncIncrementalRecord } from '../services/rag/ragEngine.js';
import { auditResponseFaithfulness } from '../services/rag/ragFaithfulness.js';

describe('Database Intelligence Engine, Expanded GraphRAG & Audit Fixes', () => {
  const formulations = [
    {
      ID: 'f-1',
      Name: 'Formula Alpha',
      Code: 'FA-1',
      Category: 'herbicide',
      IngredientsJSON: JSON.stringify([{ name: 'Pelargonic acid', quantity: 200, unit: 'ml' }])
    },
    {
      ID: 'f-2',
      Name: 'Formula Untested',
      Code: 'FU-2',
      Category: 'herbicide',
      IngredientsJSON: JSON.stringify([{ name: 'Acetic acid', quantity: 300, unit: 'ml' }])
    }
  ];

  const projects = [
    { ID: 'p-1', ProjectName: 'Complete Project', Category: 'herbicide' },
    { ID: 'p-2', ProjectName: 'Incomplete Project', Category: 'herbicide' }
  ];

  const trials = [
    {
      ID: 't-1',
      Category: 'herbicide',
      ProjectID: 'p-1',
      FormulationID: 'f-1',
      FormulationName: 'Formula Alpha',
      Dosage: '25ml/L',
      WeedSpecies: 'Cynodon dactylon',
      Crop: 'Sugarcane',
      InvestigatorName: 'Dr. Rao',
      Rainfall: 12,
      Date: '2026-03-15',
      IsCompleted: true,
      ControlFinalized: true,
      FinalControlDuration: 14,
      EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 88 }, { daa: 14, controlPct: 75 }])
    },
    {
      ID: 't-2',
      Category: 'herbicide',
      ProjectID: 'p-2',
      FormulationID: 'f-1',
      FormulationName: 'Formula Alpha',
      Dosage: '30ml/L',
      WeedSpecies: 'Parthenium',
      InvestigatorName: 'Dr. Nair',
      Rainfall: 0,
      Date: '2026-02-10',
      IsCompleted: false,
      EfficacyDataJSON: '[]'
    }
  ];

  beforeEach(() => {
    invalidateRAGCache();
  });

  it('answers structured count, investigator, uncompleted formulations, rainfall drop, incomplete projects, and history queries deterministically', () => {
    const ctx = { trials, formulations, projects, activeCategory: 'herbicide' };

    const countRes = answerStructuredDatabaseQuery('How many trials have we conducted since January 2026?', ctx);
    expect(countRes.matched).toBe(true);
    expect(countRes.data.count).toBe(2);

    const invRes = answerStructuredDatabaseQuery('Which investigator conducted the most successful trials?', ctx);
    expect(invRes.matched).toBe(true);
    expect(invRes.summary).toContain('Dr. Rao');

    const uncompRes = answerStructuredDatabaseQuery('Which formulations have no completed observations?', ctx);
    expect(uncompRes.matched).toBe(true);
    expect(uncompRes.data.formulations).toContain('Formula Untested');
    expect(uncompRes.data.formulations).not.toContain('Formula Alpha');

    const rainRes = answerStructuredDatabaseQuery('Find all trials where efficacy decreased after rainfall', ctx);
    expect(rainRes.matched).toBe(true);
    expect(rainRes.data.count).toBe(1);
    expect(rainRes.summary).toContain('t-1');

    const projRes = answerStructuredDatabaseQuery('Which projects have incomplete data?', ctx);
    expect(projRes.matched).toBe(true);
    expect(projRes.summary).toContain('Incomplete Project');
    expect(projRes.summary).not.toContain('Complete Project');

    const histRes = answerStructuredDatabaseQuery('Show the complete history of Formula Alpha', ctx);
    expect(histRes.matched).toBe(true);
    expect(histRes.data.trialCount).toBe(2);

    const tgtRes = answerStructuredDatabaseQuery('Show all formulations tested against Cynodon dactylon', ctx);
    expect(tgtRes.matched).toBe(true);
    expect(tgtRes.data.formulations).toEqual(['Formula Alpha']);
  });

  it('supports multi-hop GraphRAG intersection across ingredient, investigator, target, and rainy conditions', () => {
    const graph = buildAgronomicKnowledgeGraph({ trials, formulations, activeCategory: 'herbicide' });
    const traversal = traverseKnowledgeGraph(graph, {
      query: 'Find formulations containing pelargonic acid tested by Dr. Rao against Cynodon dactylon under rainy conditions'
    });
    expect(traversal.matchedFormulationIds.has('f-1')).toBe(true);
    expect(traversal.matchedTrialIds.has('t-1')).toBe(true);
    expect(traversal.matchedTrialIds.has('t-2')).toBe(false);
  });

  it('invalidates corpus signature when investigator/location/notes change and separates conversation cache keys', async () => {
    const sig1 = computeCorpusSignature({ trials, formulations, projects, cat: 'herbicide' });
    const editedTrials = trials.map(t => t.ID === 't-1' ? { ...t, Location: 'Pune Station', Notes: 'Heavy dew' } : t);
    const sig2 = computeCorpusSignature({ trials: editedTrials, formulations, projects, cat: 'herbicide' });
    expect(sig1).not.toBe(sig2);

    const convA = await retrieveRAGContext({
      query: 'how many days of control',
      conversationHistory: [{ role: 'user', content: 'Tell me about Formula Alpha' }],
      trials,
      formulations,
      activeCategory: 'herbicide'
    });
    const convB = await retrieveRAGContext({
      query: 'how many days of control',
      conversationHistory: [{ role: 'user', content: 'Tell me about Formula Untested' }],
      trials,
      formulations,
      activeCategory: 'herbicide'
    });
    expect(convA.resolvedEntities.formulation).toBe('Formula Alpha');
    expect(convB.resolvedEntities.formulation).toBe('Formula Untested');
  });

  it('does not report 100% grounding score when zero numeric claims were extracted', () => {
    const res = auditResponseFaithfulness('This is a general agronomic discussion with no percentages or IDs.', [
      { id: 'c1', title: 'Trial 1', text: 'Trial 1', metadata: {} }
    ]);
    expect(res.totalClaims).toBe(0);
    expect(res.faithfulnessScore).toBeNull();
    expect(res.auditBadge).toBe('No numeric claims to check');
  });

  it('requires explicit user confirmation on batch repair, provides schema-aware query planning, verifies evidence links, and syncs incrementally', async () => {
    const batchRes = await toolBatchRepairDatabase({}, { trials });
    expect(batchRes.data.isBatchRepaired).toBe(false);
    expect(batchRes.data.requiresConfirmation).toBe(true);
    expect(batchRes.artifact.requiresConfirmation).toBe(true);

    const schema = getSchemaForCategory('herbicide');
    expect(schema.targetFields).toContain('WeedSpecies');

    const planned = runSchemaAwareDatabaseQuery({
      trials,
      formulations,
      projects,
      activeCategory: 'herbicide',
      filters: { crop: 'Sugarcane', status: 'completed' },
      groupBy: 'investigator',
    });
    expect(planned.totalMatched).toBe(1);
    expect(planned.groups[0].key).toBe('Dr. Rao');

    const badEvidence = verifyEvidenceBeforeAnswer({
      responseText: 'See [🔬 Trial: Wrong Name @ 25ml/L (t-1)](#/trials?focus=t-1) and [🔬 Trial: Fake (missing-id)](#/trials?focus=missing-id)',
      trials,
      formulations,
      activeCategory: 'herbicide',
    });
    expect(badEvidence.verified).toBe(false);
    expect(badEvidence.issues.some(i => i.type === 'formulation_mismatch')).toBe(true);
    expect(badEvidence.issues.some(i => i.type === 'missing_trial_record')).toBe(true);

    const syncRes = await syncIncrementalRecord({ trials, formulations, projects, activeCategory: 'herbicide' });
    expect(syncRes.category).toBe('herbicide');
    expect(syncRes.chunkCount).toBeGreaterThan(0);

    // Hotfix 4: evidenceVerifier must align with getTrialCalculatedEfficacy on baseline 0% + post-app weedCover/wce trials
    const coverTrials = [
      {
        ID: 'T_WC_83',
        Category: 'herbicide',
        FormulationName: 'Formula Alpha',
        FinalControlDuration: 46,
        FinalEfficacy: 83,
        EfficacyDataJSON: JSON.stringify([
          { daa: 0, weedCover: 100, controlPct: 0 },
          { daa: 14, weedCover: 17 }
        ])
      }
    ];
    const okVerify = verifyEvidenceBeforeAnswer({
      responseText: 'Top plot [🔬 Trial: Formula Alpha @ 25ml/L (T_WC_83)](#/trials?focus=T_WC_83) achieved 83% control over 46 days.',
      trials: coverTrials,
      formulations: [{ Name: 'Formula Alpha', Category: 'herbicide' }],
      activeCategory: 'herbicide'
    });
    expect(okVerify.issues.some(i => i.type === 'numeric_efficacy_mismatch')).toBe(false);

    const durMismatch = verifyEvidenceBeforeAnswer({
      responseText: 'Plot [🔬 Trial: Formula Alpha @ 25ml/L (T_WC_83)](#/trials?focus=T_WC_83) achieved 83% control over 56 days.',
      trials: coverTrials,
      formulations: [{ Name: 'Formula Alpha', Category: 'herbicide' }],
      activeCategory: 'herbicide'
    });
    expect(durMismatch.issues.some(i => i.type === 'numeric_duration_mismatch')).toBe(true);
  });
});
