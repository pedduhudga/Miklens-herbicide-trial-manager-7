import { describe, it, expect, vi } from 'vitest';
import { computeCorpusSignature, retrieveRAGContext, invalidateRAGCache } from '../services/rag/ragEngine.js';
import {
  toolHeadToHeadBenchmark,
  toolRunAnova,
  toolCheckSprayWindow,
  toolDiagnoseTrialVariance,
  toolParseVoiceScout
} from '../services/aiTools.js';
import { routeAgronomicQuery, RESEARCH_INTENTS } from '../services/ai/queryRouter.js';
import { designExperimentProtocol, createProjectFromApprovedProtocol } from '../services/ai/experimentDesigner.js';
import { analyzeCrossTrialPatterns } from '../services/ai/crossTrialIntelligence.js';
import { runFormulationIntelligenceWorkflow } from '../services/ai/formulationIntelligence.js';
import { auditResponseFaithfulness } from '../services/rag/ragFaithfulness.js';
import { loadResearchMemory, updateResearchMemory } from '../services/ai/researchMemory.js';
import { buildAIResponseCacheKey } from '../pages/AIAssistant.jsx';

vi.mock('../services/sprayAdvisor.js', () => ({
  analyzeSprayWindow: vi.fn(async () => ({
    currentScore: 82,
    bestWindow: {
      hour: 7,
      score: 88,
      deltaT: 4.5,
      riskLevel: { label: 'Optimal' },
      conditions: { temperature: 24, windSpeed: 6, humidity: 65, precipitation: 0 }
    },
    windows: []
  }))
}));

describe('Permanent AI & RAG Evaluation Benchmark Suite (Miklens AI 2.1)', () => {
  const evalTrials = [
    {
      ID: 'T-001',
      FormulationName: 'AlphaWeed',
      Category: 'herbicide',
      Dosage: '25 ml/L',
      WeedSpecies: 'Cynodon dactylon',
      Location: 'Station A',
      Temperature: 28,
      Humidity: 60,
      FinalControlDuration: 32,
      IsCompleted: true,
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 92 }, { daa: 28, controlPct: 90 }])
    },
    {
      ID: 'T-002',
      FormulationName: 'AlphaWeed',
      Category: 'herbicide',
      Dosage: '15 ml/L',
      WeedSpecies: 'Cynodon dactylon',
      Location: 'Station B',
      Temperature: 36,
      Humidity: 35,
      Rainfall: 12,
      FinalControlDuration: 8,
      IsCompleted: true,
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 48 }])
    },
    {
      ID: 'T-003',
      FormulationName: 'AlphaWeed',
      Category: 'herbicide',
      Dosage: '25 ml/L',
      WeedSpecies: 'Parthenium hysterophorus',
      Location: 'Station A',
      FinalControlDuration: 28,
      IsCompleted: true,
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 89 }])
    },
    {
      ID: 'T-004',
      FormulationName: 'FlashKnock',
      Category: 'herbicide',
      Dosage: '20 ml/L',
      WeedSpecies: 'Parthenium hysterophorus',
      Location: 'Station A',
      FinalControlDuration: 5,
      IsCompleted: true,
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 86 }])
    },
    {
      ID: 'T-005',
      FormulationName: 'FlashKnock',
      Category: 'herbicide',
      Dosage: '20 ml/L',
      WeedSpecies: 'Cynodon dactylon',
      Location: 'Station B',
      FinalControlDuration: 6,
      IsCompleted: true,
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 84 }])
    }
  ];

  const evalFormulations = [
    { ID: 'F-1', Name: 'AlphaWeed', Category: 'herbicide', Code: 'AW-1', Ingredients: [{ name: 'Active X', quantity: 200, unit: 'ml' }] },
    { ID: 'F-2', Name: 'UntestedNew', Category: 'herbicide', Code: 'UN-2', Ingredients: [{ name: 'Active Y', quantity: 150, unit: 'ml' }] }
  ];

  it('1. ANOVA with different DAA values must not report inferential significance', async () => {
    const mismatchedDaaTrials = [
      { ID: 'D1', FormulationName: 'F1', Category: 'herbicide', EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 90 }]) },
      { ID: 'D2', FormulationName: 'F1', Category: 'herbicide', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 88 }]) },
      { ID: 'D3', FormulationName: 'F2', Category: 'herbicide', EfficacyDataJSON: JSON.stringify([{ daa: 21, controlPct: 70 }]) },
      { ID: 'D4', FormulationName: 'F2', Category: 'herbicide', EfficacyDataJSON: JSON.stringify([{ daa: 28, controlPct: 68 }]) }
    ];
    const res = await toolRunAnova({ target: '', metric: 'controlPct', design: 'CRD' }, { trials: mismatchedDaaTrials, activeCategory: 'herbicide' });
    expect(res.success).toBe(true);
    expect(res.data.hasCommonDaa).toBe(false);
    expect(res.data.isSignificant).toBe(false);
    expect(res.data.pValue).toBe('N/A');
    expect(res.data.significanceText).toContain('no common post-treatment DAA');

    const resShared = await toolRunAnova({ target: '', metric: 'controlPct', design: 'CRD' }, { trials: evalTrials, activeCategory: 'herbicide' });
    expect(resShared.success).toBe(true);
    expect(resShared.data.commonDaa).toBe(14);
    expect(resShared.data.dfTreatments).toBe(1);
    expect(resShared.data.dfError).toBe(3);
  });

  it('2. Head-to-head comparisons with different dosages or untested formulations must not claim significance', async () => {
    const resUntested = await toolHeadToHeadBenchmark(
      { formulaA: 'AlphaWeed', formulaB: 'UntestedNew' },
      { trials: evalTrials, formulations: evalFormulations, activeCategory: 'herbicide' }
    );
    expect(resUntested.data.formulaB.meanEfficacy).toBeNull();
    expect(resUntested.data.formulaB.status).toBe('Not tested');

    const diffDoseTrials = [
      { ID: 'H1', FormulationName: 'FormA', Category: 'herbicide', Dosage: '25 ml/L', WeedSpecies: 'Cynodon', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 95 }]) },
      { ID: 'H2', FormulationName: 'FormA', Category: 'herbicide', Dosage: '25 ml/L', WeedSpecies: 'Cynodon', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 93 }]) },
      { ID: 'H3', FormulationName: 'FormB', Category: 'herbicide', Dosage: '10 ml/L', WeedSpecies: 'Cynodon', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 65 }]) },
      { ID: 'H4', FormulationName: 'FormB', Category: 'herbicide', Dosage: '10 ml/L', WeedSpecies: 'Cynodon', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 67 }]) }
    ];
    const resDiffDose = await toolHeadToHeadBenchmark(
      { formulaA: 'FormA', formulaB: 'FormB' },
      { trials: diffDoseTrials, formulations: [], activeCategory: 'herbicide' }
    );
    expect(resDiffDose.data.isStatisticallyTested).toBe(false);
    expect(resDiffDose.data.verdict).toContain('different dosages');
  });

  it('3. Unmatched formulation evidence must not verify claims (never fall back to unrelated chunks)', () => {
    const chunks = [
      { id: 'c1', title: 'Trial AlphaWeed (T-001)', text: 'Trial T-001 achieved 92% control.', metadata: { trialId: 'T-001', formulation: 'AlphaWeed', efficacy: 92 } }
    ];
    const unmatchedAudit = auditResponseFaithfulness('UnknownFormula achieved 92% control.', chunks);
    expect(unmatchedAudit.verifiedClaimsCount).toBe(0);
    expect(unmatchedAudit.unsupportedClaimsCount).toBe(1);
    expect(unmatchedAudit.isFaithful).toBe(false);

    const noChunkAudit = auditResponseFaithfulness('AlphaWeed achieved 92% control.', []);
    expect(noChunkAudit.faithfulnessScore).toBe(0);
    expect(noChunkAudit.isFaithful).toBe(false);
  });

  it('4. Cross-trial dosage comparisons must not mix targets/formulations and use Student t CI', () => {
    const crossTrials = [
      { ID: 'C1', FormulationName: 'F1', Category: 'herbicide', Dosage: '25 ml/L', WeedSpecies: 'Cynodon', Crop: 'Cotton', Location: 'Loc1', FinalControlDuration: 20, EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 80 }]) },
      { ID: 'C2', FormulationName: 'F1', Category: 'herbicide', Dosage: '25 ml/L', WeedSpecies: 'Cynodon', Crop: 'Cotton', Location: 'Loc1', FinalControlDuration: 22, EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 84 }]) },
      { ID: 'C3', FormulationName: 'F1', Category: 'herbicide', Dosage: '25 ml/L', WeedSpecies: 'Cynodon', Crop: 'Cotton', Location: 'Loc1', FinalControlDuration: 24, EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 86 }]) },
      { ID: 'C4', FormulationName: 'F2', Category: 'herbicide', Dosage: '25 ml/L', WeedSpecies: 'Parthenium', Crop: 'Maize', Location: 'Loc2', FinalControlDuration: 5, EfficacyDataJSON: JSON.stringify([{ daa: 5, controlPct: 85 }]) }
    ];
    const cross = analyzeCrossTrialPatterns({ trials: crossTrials, formulations: evalFormulations, activeCategory: 'herbicide' });
    expect(cross.dosageEvidence.length).toBe(1);
    expect(cross.dosageEvidence[0].formulation).toBe('F1');
    expect(cross.dosageEvidence[0].target).toBe('Cynodon');
    expect(cross.dosageEvidence[0].ci95.n).toBe(3);
    expect(cross.dosageEvidence[0].ci95.tCritical).toBeGreaterThan(2.5); // Student's t for df=2 is ~4.303, not 1.96!
    expect(cross.poorPersistenceFormulations.some(f => f.formulation === 'F2')).toBe(true);
  });

  it('5. Three-replication defaults must not be silently assumed in experimentDesigner', () => {
    const proto = designExperimentProtocol({
      query: 'Design a trial to compare AlphaWeed and FlashKnock on Bermuda grass at 25 ml/L in 400 L/ha',
      formulations: evalFormulations,
      target: 'Bermuda grass',
      dosage: '25 ml/L',
      sprayVolume: '400 L/ha',
      activeCategory: 'herbicide'
    });
    expect(proto.data.replications).toBe('REQUIRED');
    expect(proto.data.isEligibleForApproval).toBe(false);
    expect(proto.data.status).toBe('NEEDS_INPUT');
    expect(proto.data.designProposed).toBe(true);
  });

  it('6. Missing voice observations must remain null and preserve original transcript', () => {
    const parsed = toolParseVoiceScout({ transcript: 'Checked AlphaWeed plot today, looks promising' }, { trials: evalTrials });
    expect(parsed.data.daa).toBeNull();
    expect(parsed.data.efficacy).toBeNull();
    expect(parsed.data.phytotoxicityPct).toBeNull();
    expect(parsed.data.cropInjury).toBeNull();
    expect(parsed.data.plot).toBeNull();
    expect(parsed.data.originalTranscript).toBe('Checked AlphaWeed plot today, looks promising');
    expect(parsed.data.requiresConfirmation).toBe(true);
  });

  it('7 & 8. Protocol approval must reject incomplete protocols/DB errors and persist real projects + plots when valid', async () => {
    const incompleteProto = designExperimentProtocol({ query: 'Design a trial', formulations: evalFormulations }).data;
    await expect(createProjectFromApprovedProtocol(incompleteProto, {
      addProjectFn: vi.fn(),
      activeCategory: 'herbicide'
    })).rejects.toThrow(/missing required inputs/i);

    const completeProto = designExperimentProtocol({
      query: 'Design an RCBD trial for AlphaWeed and FlashKnock at 25 ml/L in 400 L/ha with 2 replications',
      formulations: [
        { ID: 'F-1', Name: 'AlphaWeed', Category: 'herbicide' },
        { ID: 'F-2', Name: 'FlashKnock', Category: 'herbicide' }
      ],
      target: 'Cynodon dactylon',
      growthStage: 'BBCH 21',
      dosage: '25 ml/L',
      sprayVolume: '400 L/ha',
      referenceProduct: 'Standard Glyphosate 41%',
      referenceDosage: '30 ml/L',
      replications: 2,
      design: 'RCBD',
      activeCategory: 'herbicide'
    }).data;
    expect(completeProto.isEligibleForApproval).toBe(true);

    // Failing DB call must NOT report success
    await expect(createProjectFromApprovedProtocol(completeProto, {
      addProjectFn: async () => { throw new Error('Firestore permission denied'); },
      activeCategory: 'herbicide'
    })).rejects.toThrow('Firestore permission denied');

    // Successful DB call creates project + (4 treatments * 2 reps = 8 plots)
    const addProjectFn = vi.fn(async (p) => ({ ...p, ID: 'persisted_proj_123' }));
    const addTrialFn = vi.fn(async (t) => t);
    const launched = await createProjectFromApprovedProtocol(completeProto, {
      addProjectFn,
      addTrialFn,
      activeCategory: 'herbicide',
      originatingProjectId: 'parent_proj_1'
    });
    expect(launched.success).toBe(true);
    expect(launched.projectId).toBe('persisted_proj_123');
    expect(launched.createdPlotsCount).toBe(8);
    expect(addTrialFn).toHaveBeenCalledTimes(8);
  });

  it('9. Response caching & research memory must isolate projects and users', () => {
    const keyP1 = buildAIResponseCacheKey({ promptVersion: 'v4', modelName: 'gemini', category: 'herbicide', projectId: 'proj_A', userId: 'u1', corpusSig: 'abc', query: 'Best formula' });
    const keyP2 = buildAIResponseCacheKey({ promptVersion: 'v4', modelName: 'gemini', category: 'herbicide', projectId: 'proj_B', userId: 'u1', corpusSig: 'abc', query: 'Best formula' });
    const keyU2 = buildAIResponseCacheKey({ promptVersion: 'v4', modelName: 'gemini', category: 'herbicide', projectId: 'proj_A', userId: 'u2', corpusSig: 'abc', query: 'Best formula' });
    expect(keyP1).not.toBe(keyP2);
    expect(keyP1).not.toBe(keyU2);

    updateResearchMemory({ category: 'herbicide', projectId: 'proj_A', userId: 'u1', approvedDecision: 'Decision A' });
    const memB = loadResearchMemory('herbicide', 'proj_B', 'u1');
    expect(memB.approvedDecisions).not.toContain('Decision A');
  });

  it('10. Content-addressed RAG signature, spray fallback, root-cause diagnosis & 512D retrieval work cleanly', async () => {
    const tA = [{ ID: '1', Category: 'herbicide', EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 50 }]) }];
    const tB = [{ ID: '1', Category: 'herbicide', EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 95 }]) }];
    expect(computeCorpusSignature({ trials: tA, cat: 'herbicide' })).not.toBe(computeCorpusSignature({ trials: tB, cat: 'herbicide' }));

    const spray = await toolCheckSprayWindow({}, { trials: [] });
    expect(spray.data.isFallbackLocation).toBe(true);
    expect(spray.data.location).toContain('Bangalore, Karnataka');

    const diag = await toolDiagnoseTrialVariance({ formulation: 'AlphaWeed' }, { trials: evalTrials, activeCategory: 'herbicide' });
    expect(diag.data.confirmedFindings.length).toBeGreaterThan(0);

    const rExp = routeAgronomicQuery('Design a trial to compare three herbicide formulations on Bermuda grass.', { trials: evalTrials, formulations: evalFormulations, activeCategory: 'herbicide' });
    expect(rExp.intent).toBe(RESEARCH_INTENTS.EXPERIMENT_DESIGN);

    invalidateRAGCache();
    const rag = await retrieveRAGContext({ query: 'AlphaWeed efficacy on Cynodon dactylon at 25 ml/L', trials: evalTrials, formulations: evalFormulations, activeCategory: 'herbicide', topK: 10 });
    expect(rag.contextText).toContain('T-001');
  });
});
