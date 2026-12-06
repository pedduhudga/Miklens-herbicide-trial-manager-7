import { describe, it, expect, vi } from 'vitest';
import { computeCorpusSignature, retrieveRAGContext, invalidateRAGCache } from '../services/rag/ragEngine.js';
import {
  toolHeadToHeadBenchmark,
  toolRunAnova,
  toolCheckSprayWindow,
  toolDiagnoseTrialVariance
} from '../services/aiTools.js';
import { routeAgronomicQuery, RESEARCH_INTENTS } from '../services/ai/queryRouter.js';
import { designExperimentProtocol } from '../services/ai/experimentDesigner.js';
import { analyzeCrossTrialPatterns } from '../services/ai/crossTrialIntelligence.js';
import { runFormulationIntelligenceWorkflow } from '../services/ai/formulationIntelligence.js';
import { auditResponseFaithfulness } from '../services/rag/ragFaithfulness.js';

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

describe('Permanent AI & RAG Evaluation Benchmark Suite', () => {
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
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 92 }, { daa: 32, controlPct: 90 }])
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
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 8, controlPct: 48 }])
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
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 28, controlPct: 89 }])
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
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 5, controlPct: 86 }])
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
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 6, controlPct: 84 }])
    }
  ];

  const evalFormulations = [
    { ID: 'F-1', Name: 'AlphaWeed', Category: 'herbicide', Code: 'AW-1', Ingredients: [{ name: 'Active X', quantity: 200, unit: 'ml' }] },
    { ID: 'F-2', Name: 'UntestedNew', Category: 'herbicide', Code: 'UN-2', Ingredients: [{ name: 'Active Y', quantity: 150, unit: 'ml' }] }
  ];

  it('1. Content-addressed RAG signature detects identical-length observation edits', () => {
    const tA = [{ ID: '1', Category: 'herbicide', EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 50 }]) }];
    const tB = [{ ID: '1', Category: 'herbicide', EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 95 }]) }];
    expect(tA[0].EfficacyDataJSON.length).toBe(tB[0].EfficacyDataJSON.length);

    const sigA = computeCorpusSignature({ trials: tA, cat: 'herbicide' });
    const sigB = computeCorpusSignature({ trials: tB, cat: 'herbicide' });
    expect(sigA).not.toBe(sigB);
  });

  it('2. toolHeadToHeadBenchmark never invents 85%/95%/30d for untested formulations and separates numerical vs statistical claims', async () => {
    const resUntested = await toolHeadToHeadBenchmark(
      { formulaA: 'AlphaWeed', formulaB: 'UntestedNew' },
      { trials: evalTrials, formulations: evalFormulations, activeCategory: 'herbicide' }
    );
    expect(resUntested.data.formulaB.meanEfficacy).toBeNull();
    expect(resUntested.data.formulaB.peakEfficacy).toBeNull();
    expect(resUntested.data.formulaB.controlDuration).toBeNull();
    expect(resUntested.data.formulaB.status).toBe('Not tested');
    expect(resUntested.data.verdict).toContain('Insufficient comparative data');

    const resUnreplicated = await toolHeadToHeadBenchmark(
      { formulaA: 'AlphaWeed', formulaB: 'SinglePlotOnly' },
      {
        trials: [
          ...evalTrials,
          {
            ID: 'T-SINGLE',
            FormulationName: 'SinglePlotOnly',
            Category: 'herbicide',
            FinalControlDuration: 12,
            EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 12, controlPct: 60 }])
          }
        ],
        formulations: evalFormulations,
        activeCategory: 'herbicide'
      }
    );
    expect(resUnreplicated.data.isStatisticallyTested).toBe(false);
    expect(resUnreplicated.data.verdict).not.toContain('statistically superior');
  });

  it('3. toolRunAnova reports replication checks, df, p-value, effect size, and limitations', async () => {
    const res = await toolRunAnova(
      { target: 'Parthenium', metric: 'controlPct' },
      { trials: evalTrials, activeCategory: 'herbicide' }
    );
    // Only 2 trials for Parthenium -> insufficient (< 3)
    expect(res.success).toBe(false);

    const resAll = await toolRunAnova(
      { target: '', metric: 'controlPct', design: 'CRD' },
      { trials: evalTrials, activeCategory: 'herbicide' }
    );
    expect(resAll.success).toBe(true);
    expect(resAll.data.hasValidReplication).toBe(true);
    expect(resAll.data.dfTreatments).toBe(1);
    expect(resAll.data.dfError).toBe(3);
    expect(resAll.data.pValue).not.toBe('N/A');
  });

  it('4. toolCheckSprayWindow uses explicit Bangalore, Karnataka fallback when no coordinates exist', async () => {
    const res = await toolCheckSprayWindow({}, { trials: [] });
    expect(res.success).toBe(true);
    expect(res.data.isFallbackLocation).toBe(true);
    expect(res.data.location).toContain('Bangalore, Karnataka');
    expect(res.data.coordinates.lat).toBeCloseTo(12.9716, 3);
  });

  it('5. Query Router, Root-Cause Diagnosis, Experiment Designer, Cross-Trial & Formulation Intelligence work end-to-end', async () => {
    const rDiag = routeAgronomicQuery('Why did AlphaWeed perform poorly in the second trial?', { trials: evalTrials, formulations: evalFormulations, activeCategory: 'herbicide' });
    expect(rDiag.intent).toBe(RESEARCH_INTENTS.ROOT_CAUSE_DIAGNOSIS);

    const diag = await toolDiagnoseTrialVariance({ formulation: 'AlphaWeed' }, { trials: evalTrials, activeCategory: 'herbicide' });
    expect(diag.data.confirmedFindings.length).toBeGreaterThan(0);
    expect(diag.data.hypotheses.length).toBeGreaterThan(0);
    expect(diag.data.nextExperiment).toBeTruthy();

    const rExp = routeAgronomicQuery('Design a trial to compare three herbicide formulations on Bermuda grass.', { trials: evalTrials, formulations: evalFormulations, activeCategory: 'herbicide' });
    expect(rExp.intent).toBe(RESEARCH_INTENTS.EXPERIMENT_DESIGN);

    const proto = designExperimentProtocol({ query: 'Design a trial to compare three herbicide formulations on Bermuda grass.', formulations: evalFormulations, target: 'Bermuda grass', activeCategory: 'herbicide' });
    expect(proto.data.status).toBe('NEEDS_INPUT');
    expect(proto.data.missingInputs.length).toBeGreaterThan(0);
    expect(proto.data.design).toContain('RCBD');
    expect(proto.data.statisticalPlan).toContain('Two-way ANOVA');

    const protoCrd = designExperimentProtocol({
      query: 'Design a CRD pot trial for AlphaWeed and FlashKnock at 25 ml/L in 400 L/ha',
      formulations: evalFormulations,
      target: 'Bermuda grass',
      dosage: '25 ml/L',
      sprayVolume: '400 L/ha',
      replications: 3,
      design: 'CRD',
      activeCategory: 'herbicide'
    });
    // T1 (AlphaWeed) + Positive Reference + UTC = 3 treatments, 3 reps -> CRD dfError = 3*(3-1) = 6
    expect(protoCrd.data.dfError).toBe(protoCrd.data.treatments.length * (3 - 1));
    expect(protoCrd.data.statisticalPlan).toContain('One-way ANOVA for CRD');

    const rComp = routeAgronomicQuery('What is the difference between AlphaWeed and FlashKnock?', { trials: evalTrials, formulations: evalFormulations, activeCategory: 'herbicide' });
    expect(rComp.intent).toBe(RESEARCH_INTENTS.COMPARISON);

    const noChunkAudit = auditResponseFaithfulness('AlphaWeed achieved 92% control.', []);
    expect(noChunkAudit.faithfulnessScore).toBe(0);
    expect(noChunkAudit.isFaithful).toBe(false);

    const scopedAudit = auditResponseFaithfulness(
      'Trial T-001 achieved 86% control.',
      [
        { id: 'c1', title: 'Trial AlphaWeed (T-001)', text: 'Trial T-001 achieved 92% control.', metadata: { trialId: 'T-001', formulation: 'AlphaWeed' } },
        { id: 'c2', title: 'Trial FlashKnock (T-004)', text: 'Trial T-004 achieved 86% control.', metadata: { trialId: 'T-004', formulation: 'FlashKnock' } }
      ]
    );
    expect(scopedAudit.unverifiedClaimsCount).toBe(1); // 86% belongs to T-004, not T-001!

    const cross = analyzeCrossTrialPatterns({ trials: evalTrials, formulations: evalFormulations, activeCategory: 'herbicide' });
    expect(cross.poorPersistenceFormulations.some(f => f.formulation === 'FlashKnock')).toBe(true);
    expect(cross.winningIngredients.some(i => i.ingredient === 'Active X')).toBe(true);

    const formIntel = runFormulationIntelligenceWorkflow({ trials: evalTrials, formulations: evalFormulations, ingredients: [], activeCategory: 'herbicide' });
    expect(formIntel.evidenceRule).toContain('THEORETICAL ONLY');
  });

  it('6. Permanent 512D + Hybrid RAG benchmark retrieves expected trial IDs for real agronomic queries', async () => {
    invalidateRAGCache();
    const res = await retrieveRAGContext({
      query: 'AlphaWeed efficacy on Cynodon dactylon at 25 ml/L',
      trials: evalTrials,
      formulations: evalFormulations,
      activeCategory: 'herbicide',
      topK: 10
    });
    expect(res.contextText).toContain('T-001');
    expect(res.contextText).toContain('AlphaWeed');
  });
});
