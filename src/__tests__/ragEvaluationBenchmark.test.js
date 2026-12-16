import { describe, it, expect, vi } from 'vitest';
import { computeCorpusSignature, retrieveRAGContext, invalidateRAGCache } from '../services/rag/ragEngine.js';
import {
  toolHeadToHeadBenchmark,
  toolRunAnova,
  toolCheckSprayWindow,
  toolDiagnoseTrialVariance,
  toolParseVoiceScout,
  toolQueryDatabaseAggregator,
  detectAndExecuteAgronomicTool,
  toolEfficacyDecayAndRainfastness,
  toolPhotoVisualDiff
} from '../services/aiTools.js';
import { routeAgronomicQuery, RESEARCH_INTENTS } from '../services/ai/queryRouter.js';
import { designExperimentProtocol, createProjectFromApprovedProtocol } from '../services/ai/experimentDesigner.js';
import { analyzeCrossTrialPatterns } from '../services/ai/crossTrialIntelligence.js';
import { runFormulationIntelligenceWorkflow } from '../services/ai/formulationIntelligence.js';
import { auditResponseFaithfulness } from '../services/rag/ragFaithfulness.js';
import { loadResearchMemory, updateResearchMemory } from '../services/ai/researchMemory.js';
import { buildAIResponseCacheKey } from '../utils/aiChatHelpers.js';
import { safeDecodeURIComponent } from '../utils/helpers.js';
import { buildComprehensiveSimulationContext } from '../services/ai/outcomeSimulator.js';
import {
  buildFormulaStudioContext,
  generateLocalScientificCandidates,
  suggestReplacementIngredients,
  computeCandidateMetrics,
  autoOptimizeCandidate
} from '../services/ai/formulaOptimizer.js';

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
      addTrialFn: vi.fn(),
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

  it('11. Transaction-safe project creation rejects missing ID/addTrialFn, rolls back on plot error & preserves protocol metadata', async () => {
    const proto = designExperimentProtocol({
      query: 'Design an RCBD trial for AlphaWeed and FlashKnock in Rice',
      formulations: [
        { ID: 'F-1', Name: 'AlphaWeed', Category: 'herbicide' },
        { ID: 'F-2', Name: 'FlashKnock', Category: 'herbicide' }
      ],
      crop: 'Rice',
      target: 'Cynodon dactylon',
      growthStage: 'BBCH 21',
      dosage: '25 ml/L',
      treatmentDosages: { AlphaWeed: '20 ml/L', FlashKnock: '30 ml/L' },
      sprayVolume: '400 L/ha',
      applicationMethod: 'Knapsack sprayer',
      referenceProduct: 'Standard Glyphosate 41%',
      referenceDosage: '35 ml/L',
      replications: 2,
      design: 'RCBD',
      activeCategory: 'herbicide'
    }).data;
    expect(proto.isEligibleForApproval).toBe(true);

    // Must reject when addProjectFn does not return a confirmed persistent ID
    await expect(createProjectFromApprovedProtocol(proto, {
      addProjectFn: async () => ({ ok: true }),
      addTrialFn: async (t) => ({ ...t, ID: 'tr_1' }),
      activeCategory: 'herbicide'
    })).rejects.toThrow(/confirmed project id/i);

    // Must reject when addTrialFn is missing
    await expect(createProjectFromApprovedProtocol(proto, {
      addProjectFn: async (p) => ({ ...p, ID: 'proj_no_trial_fn' }),
      activeCategory: 'herbicide'
    })).rejects.toThrow(/addTrial/i);

    // Must roll back created plots and project if a later plot fails
    let trialCount = 0;
    const deleteTrialFn = vi.fn(async () => {});
    const deleteProjectFn = vi.fn(async () => {});
    await expect(createProjectFromApprovedProtocol(proto, {
      addProjectFn: async (p) => ({ ...p, ID: 'proj_rollback_1' }),
      addTrialFn: async (t) => {
        trialCount += 1;
        if (trialCount === 3) throw new Error('Plot 3 write failed');
        return { ...t, ID: `tr_rb_${trialCount}` };
      },
      deleteTrialFn,
      deleteProjectFn,
      activeCategory: 'herbicide'
    })).rejects.toThrow(/Plot 3 write failed/i);
    expect(deleteTrialFn).toHaveBeenCalledTimes(2);
    expect(deleteProjectFn).toHaveBeenCalledTimes(1);
    expect(deleteProjectFn.mock.calls[0][0]).toBe('proj_rollback_1');

    // Successful launch preserves Crop, GrowthStage, SprayVolume, ApplicationMethod & per-treatment dosages
    const capturedTrials = [];
    const launched = await createProjectFromApprovedProtocol(proto, {
      addProjectFn: async (p) => ({ ...p, ID: 'proj_ok_meta' }),
      addTrialFn: async (t) => {
        capturedTrials.push(t);
        return { ...t, ID: `tr_ok_${capturedTrials.length}` };
      },
      activeCategory: 'herbicide'
    });
    expect(launched.success).toBe(true);
    expect(capturedTrials.length).toBe(8);
    expect(capturedTrials[0].Crop).toBe('Rice');
    expect(capturedTrials[0].GrowthStage).toBe('BBCH 21');
    expect(capturedTrials[0].SprayVolume).toBe('400 L/ha');
    expect(capturedTrials[0].ApplicationMethod).toBe('Knapsack sprayer');
    const alphaPlots = capturedTrials.filter(t => t.FormulationName === 'AlphaWeed');
    const flashPlots = capturedTrials.filter(t => t.FormulationName === 'FlashKnock');
    expect(alphaPlots.every(t => t.Dosage === '20 ml/L')).toBe(true);
    expect(flashPlots.every(t => t.Dosage === '30 ml/L')).toBe(true);
  });

  it('12. Cross-trial intelligence stratifies cohorts by crop/stage/DAA and separates between-location differences', () => {
    const cohortTrials = [
      { ID: 'C-1', Category: 'herbicide', FormulationName: 'AlphaWeed', WeedSpecies: 'Cynodon', Crop: 'Rice', GrowthStage: 'BBCH 21', Dosage: '25 ml/L', Location: 'Pune', IsCompleted: true, FinalControlDuration: 30, EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 88 }]) },
      { ID: 'C-2', Category: 'herbicide', FormulationName: 'AlphaWeed', WeedSpecies: 'Cynodon', Crop: 'Rice', GrowthStage: 'BBCH 21', Dosage: '25 ml/L', Location: 'Nashik', IsCompleted: true, FinalControlDuration: 20, EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 62 }]) },
      { ID: 'C-3', Category: 'herbicide', FormulationName: 'AlphaWeed', WeedSpecies: 'Cynodon', Crop: 'Maize', GrowthStage: 'BBCH 21', Dosage: '25 ml/L', Location: 'Pune', IsCompleted: true, FinalControlDuration: 35, EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 94 }]) }
    ];
    const intel = analyzeCrossTrialPatterns({ trials: cohortTrials, formulations: [], activeCategory: 'herbicide' });
    // Rice (Pune vs Nashik) is a matched between-location cohort; Maize is a separate crop cohort
    expect(intel.betweenLocationDifferences.length).toBe(1);
    expect(intel.betweenLocationDifferences[0].crop).toBe('Rice');
    expect(intel.betweenLocationDifferences[0].betweenLocationSpreadPct).toBe(26);
  });

  it('13. Faithfulness audit validates structured observation DAA and rejects mismatched structured metadata', () => {
    const chunk = {
      id: 'trial_T-900_obs',
      entityId: 'T-900',
      title: 'Observations for Trial AlphaWeed (T-900)',
      text: 'Trial T-900 DAA 7: Control: 45%, DAA 14: Control: 92%, 30 days control duration.',
      metadata: {
        trialId: 'T-900',
        formulation: 'AlphaWeed',
        efficacy: 92,
        controlDays: 30,
        dosage: '25 ml/L',
        observations: [
          { daa: 7, efficacy: 45 },
          { daa: 14, efficacy: 92 }
        ]
      }
    };

    // Wrong DAA pairing (92% happened at DAA 14, NOT DAA 7) must be rejected
    const wrongDaaAudit = auditResponseFaithfulness('Trial T-900 achieved 92% control at 7 DAA.', [chunk]);
    expect(wrongDaaAudit.isFaithful).toBe(false);

    // Accurate DAA pairing must pass
    const validDaaAudit = auditResponseFaithfulness('Trial T-900 achieved 45% control at 7 DAA and 92% control at 14 DAA.', [chunk]);
    expect(validDaaAudit.isFaithful).toBe(true);
  });

  it('14. Control/Untreated plots are excluded from best-formula queries and safeDecodeURIComponent handles literal %', async () => {
    const trialsWithControls = [
      { ID: 'UTC-1', Category: 'herbicide', FormulationName: 'Untreated Control', Dosage: '0 mL', IsCompleted: true, FinalControlDuration: 45, EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 90 }]) },
      { ID: 'CTL-1', Category: 'herbicide', FormulationName: 'Control', Dosage: 'Standard', IsCompleted: true, FinalControlDuration: 40, EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 85 }]) },
      { ID: 'TRT-1', Category: 'herbicide', FormulationName: 'AlphaWeed', Dosage: '25 ml/L', IsCompleted: true, FinalControlDuration: 30, EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 88 }]) }
    ];
    const res = await toolQueryDatabaseAggregator({ sortBy: 'composite' }, { trials: trialsWithControls, activeCategory: 'herbicide' });
    expect(res.data.formulationRankings.map(r => r.formulation)).toEqual(['AlphaWeed']);
    const detected = await detectAndExecuteAgronomicTool(
      'Which formula is best based on highest kill rate, longest control days, and broad-spectrum weed control?',
      { trials: trialsWithControls, formulations: [], activeCategory: 'herbicide' }
    );
    expect(detected?.result?.data?.formulationRankings?.map(r => r.formulation)).toEqual(['AlphaWeed']);
    expect(safeDecodeURIComponent('Quizalofop ethyl 5% strong')).toBe('Quizalofop ethyl 5% strong');
    expect(safeDecodeURIComponent('Quizalofop%20ethyl%205%25%20strong')).toBe('Quizalofop ethyl 5% strong');
  });

  it('15. Decay & rainfastness curves, photo visual diff, and zero-quota multi-step local chaining work end-to-end', async () => {
    const richTrials = [
      {
        ID: 'D-1',
        Category: 'herbicide',
        ProjectID: 'P-10',
        FormulationName: 'AlphaWeed',
        WeedSpecies: 'Cynodon dactylon',
        Dosage: '25 ml/L',
        Location: 'Pune',
        IsCompleted: true,
        FinalControlDuration: 28,
        PhotoURLs: JSON.stringify(['https://drive.google.com/file/d/abc123456789/view']),
        EfficacyDataJSON: JSON.stringify([
          { daa: 0, controlPct: 0, rainInFirst24hMm: 0, cumulativeRainSinceApp: 0, weatherTemp: 28 },
          { daa: 7, controlPct: 92, rainInFirst24hMm: 0, cumulativeRainSinceApp: 4, weatherTemp: 29 },
          { daa: 14, controlPct: 86, cumulativeRainSinceApp: 10, weatherTemp: 30 },
          { daa: 28, controlPct: 58, cumulativeRainSinceApp: 18, weatherTemp: 31 }
        ])
      },
      {
        ID: 'D-CTRL',
        Category: 'herbicide',
        ProjectID: 'P-10',
        FormulationName: 'Untreated Control',
        WeedSpecies: 'Cynodon dactylon',
        Dosage: '0 ml/L',
        Location: 'Pune',
        IsCompleted: true,
        PhotoURLs: JSON.stringify(['https://drive.google.com/file/d/ctrl987654321/view']),
        EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 5 }])
      }
    ];

    const decay = await toolEfficacyDecayAndRainfastness({}, { trials: richTrials, activeCategory: 'herbicide' });
    expect(decay.success).toBe(true);
    expect(decay.artifact.artifactType).toBe('efficacy_decay_curve');
    expect(decay.artifact.series[0].formulation).toBe('AlphaWeed');
    expect(decay.artifact.series[0].timeToFailureDaa).toBe(28);

    const diff = await toolPhotoVisualDiff({}, { trials: richTrials, activeCategory: 'herbicide' });
    expect(diff.success).toBe(true);
    expect(diff.artifact.artifactType).toBe('photo_visual_diff');
    expect(diff.artifact.leftColumn.formulation).toBe('AlphaWeed');
    expect(diff.artifact.rightColumn.formulation).toBe('Untreated Control');

    const chained = await detectAndExecuteAgronomicTool(
      'Show decay curve and compare photos for AlphaWeed, and run Trial Doctor audit',
      { trials: richTrials, formulations: [{ ID: 'F1', Name: 'AlphaWeed', Category: 'herbicide' }], activeCategory: 'herbicide' }
    );
    expect(chained.toolName).toBe('multi_tool_bundle');
    expect(chained.result.artifact.artifactType).toBe('multi_tool_bundle');
    expect(chained.result.artifact.steps.length).toBeGreaterThanOrEqual(2);
  });

  it('16. Outcome Simulator scans full database, excludes control plots, ranks benchmarks & suggests improvements/new formulas', () => {
    const simTrials = [
      { ID: 'S-1', Category: 'herbicide', FormulationID: 'F1', FormulationName: 'BaseMix', WeedSpecies: 'Cynodon dactylon', Dosage: '20 ml/L', IsCompleted: true, FinalControlDuration: 14, EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 68 }]) },
      { ID: 'S-2', Category: 'herbicide', FormulationID: 'F2', FormulationName: 'TopWinner', WeedSpecies: 'Cynodon dactylon', Dosage: '25 ml/L', IsCompleted: true, FinalControlDuration: 36, EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 94 }]) },
      { ID: 'S-CTRL', Category: 'herbicide', FormulationName: 'Untreated Control', WeedSpecies: 'Cynodon dactylon', Dosage: '0 ml/L', IsCompleted: true, FinalControlDuration: 45, EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 90 }]) }
    ];
    const simForms = [
      { ID: 'F1', Name: 'BaseMix', Category: 'herbicide', IngredientsJSON: JSON.stringify([{ name: 'Active A', quantity: 20, unit: 'ml' }]) },
      { ID: 'F2', Name: 'TopWinner', Category: 'herbicide', IngredientsJSON: JSON.stringify([{ name: 'Active A', quantity: 20, unit: 'ml' }, { name: 'BioPenetrant', quantity: 5, unit: 'ml' }]) }
    ];
    const simIngs = [
      { Name: 'Active A', Category: 'herbicide', CostPerUnit: 500, Unit: 'L' },
      { Name: 'BioPenetrant', Category: 'herbicide', CostPerUnit: 800, Unit: 'L' }
    ];

    const ctx = buildComprehensiveSimulationContext({
      trials: simTrials,
      formulations: simForms,
      ingredients: simIngs,
      activeCategory: 'herbicide',
      selectedForm: simForms[0],
      target: 'Cynodon dactylon',
      dosage: '20 ml/L',
      temperature: '28°C',
      rainWindow: 'No Rain (Dry 24h)'
    });

    expect(ctx.totalDatabaseTrials).toBe(2); // Untreated Control excluded
    expect(ctx.topBenchmarks[0].formulation).toBe('TopWinner');
    expect(ctx.formulaImprovements.length).toBeGreaterThan(0);
    expect(ctx.newFormulaSuggestions.length).toBeGreaterThan(0);
    expect(JSON.stringify(ctx.newFormulaSuggestions)).toContain('BioPenetrant');
  });

  it('17. Formula Studio Optimizer scans all trials, generates Chemical/Organic/Hybrid & Improved Best candidates, and suggests ingredient replacements', () => {
    const trials = [
      { ID: 'T1', Category: 'herbicide', FormulationName: 'StarMix', WeedSpecies: 'Cynodon', Dosage: '25 ml/L', IsCompleted: true, FinalControlDuration: 32, EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 92 }]) },
      { ID: 'TCTRL', Category: 'herbicide', FormulationName: 'Untreated Control', WeedSpecies: 'Cynodon', Dosage: '0 ml/L', IsCompleted: true, FinalControlDuration: 40, EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 85 }]) }
    ];
    const forms = [
      { ID: 'F1', Name: 'StarMix', Category: 'herbicide', IngredientsJSON: JSON.stringify([{ name: 'Glyphosate 41% IPA', quantity: 200, unit: 'ml' }]) }
    ];
    const ings = [
      { Name: 'Glyphosate 41% IPA', Category: 'herbicide', Cost: 400, Unit: 'L' },
      { Name: 'Quizalofop Ethyl 5% EC', Category: 'herbicide', Cost: 900, Unit: 'L' },
      { Name: 'Neem Oil Extract', Category: 'herbicide', Cost: 350, Unit: 'L' },
      { Name: 'Organosilicone Surfactant', Category: 'herbicide', Cost: 1200, Unit: 'L' }
    ];

    const studio = buildFormulaStudioContext({ trials, formulations: forms, ingredients: ings, activeCategory: 'herbicide', targetProblem: 'Cynodon' });
    expect(studio.totalTrials).toBe(1);
    expect(studio.topFormulas[0].Name).toBe('StarMix');

    const allClasses = generateLocalScientificCandidates({ studioContext: studio, formulationClass: 'all', libraryIngredients: ings, activeCategory: 'herbicide' });
    expect(allClasses.map(c => c.Class)).toEqual(['Chemical', 'Organic', 'Hybrid']);

    const improved = generateLocalScientificCandidates({ studioContext: studio, formulationClass: 'improve_best', libraryIngredients: ings, activeCategory: 'herbicide' });
    expect(improved.length).toBe(1);
    expect(improved[0].Name).toContain('StarMix');

    const swaps = suggestReplacementIngredients({
      currentIngredients: allClasses[0].Ingredients,
      replaceIndex: 0,
      libraryIngredients: ings,
      studioContext: studio,
      activeCategory: 'herbicide'
    });
    expect(swaps.length).toBeGreaterThan(0);

    const metrics = computeCandidateMetrics({
      candidate: allClasses[0],
      studioContext: studio,
      libraryIngredients: ings,
      trials,
      activeCategory: 'herbicide',
      costCeiling: '500'
    });
    expect(metrics.moaCount).toBeGreaterThanOrEqual(2);
    expect(metrics.resistanceRisk).toBe('Low (Multi-MoA)');
    expect(metrics.predictedControlDays).toBeGreaterThan(0);

    const boosted = autoOptimizeCandidate({
      candidate: { Name: 'SingleMix', Ingredients: [{ name: 'Glyphosate 41% IPA', quantity: 200, unit: 'ml' }] },
      mode: 'synergy',
      studioContext: studio,
      libraryIngredients: ings,
      activeCategory: 'herbicide'
    });
    expect(boosted.Ingredients.length).toBe(2);
  });
});
