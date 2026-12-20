import { describe, it, expect } from 'vitest';
import { routeAgronomicQuery, RESEARCH_INTENTS } from '../services/ai/queryRouter.js';
import { answerStructuredDatabaseQuery } from '../services/ai/databaseIntelligence.js';
import { auditResponseFaithfulness } from '../services/rag/ragFaithfulness.js';
import { generateCategoryChunks } from '../services/rag/ragChunker.js';
import { filterTrialsByTemporalWindow } from '../services/rag/ragEngine.js';
import { verifyEvidenceBeforeAnswer } from '../services/ai/evidenceVerifier.js';

const MOCK_FORMULATIONS = [
  { ID: 'f1', Name: 'Alpha-X', Category: 'herbicide' },
  { ID: 'f2', Name: 'Beta-Y', Category: 'herbicide' },
];

const MOCK_TRIALS = [
  {
    ID: 't1',
    Category: 'herbicide',
    FormulationName: 'Alpha-X',
    FormulationID: 'f1',
    WeedSpecies: 'Cyperus rotundus',
    Crop: 'Rice',
    Dosage: '5 ml/L',
    FinalEfficacy: 88,
    FinalControlDuration: 21,
    IsCompleted: true,
    ControlFinalized: true,
    Date: '2026-08-10',
    Rainfall: 0,
    EfficacyDataJSON: JSON.stringify([
      { daa: 0, controlPct: 0 },
      { daa: 7, controlPct: 82 },
      { daa: 14, controlPct: 88 },
    ]),
  },
  {
    ID: 't2',
    Category: 'herbicide',
    FormulationName: 'Beta-Y',
    FormulationID: 'f2',
    WeedSpecies: 'Cyperus rotundus',
    Crop: 'Maize',
    Dosage: '10 ml/L',
    FinalEfficacy: 55,
    FinalControlDuration: 7,
    IsCompleted: false,
    ControlFinalized: false,
    Date: '2026-09-15',
    Rainfall: 12,
    // Contains a null efficacy entry that MUST NOT be coerced to 0%
    EfficacyDataJSON: JSON.stringify([
      { daysAfterApplication: 0, Control: 0 },
      { daysAfterApplication: 7, Control: 60 },
      { daysAfterApplication: 10, Control: null },
      { daysAfterApplication: 14, Control: 55 },
    ]),
  },
  {
    ID: 't3',
    Category: 'herbicide',
    FormulationName: 'Alpha-X',
    FormulationID: 'f1',
    WeedSpecies: 'Parthenium hysterophorus',
    Crop: 'Non-Crop',
    Dosage: '2.5%',
    FinalEfficacy: 92,
    FinalControlDuration: 28,
    IsCompleted: true,
    ControlFinalized: true,
    Date: '2026-10-05',
    Rainfall: 8,
    // Only null after valid 7 DAA reading -> must NOT register a false drop to 0%
    EfficacyDataJSON: JSON.stringify([
      { daysAfterApplication: 0, wce: 0 },
      { daysAfterApplication: 7, wce: 90 },
      { daysAfterApplication: 14, wce: '' },
      { daysAfterApplication: 21, wce: 92 },
    ]),
  },
  {
    ID: 't4',
    Category: 'fungicide',
    FormulationName: 'Fungi-Z',
    WeedSpecies: 'Leaf Blight',
    Crop: 'Tomato',
    FinalEfficacy: 85,
    IsCompleted: true,
    Date: '2026-10-10',
  },
];

describe('AI Assistant Quality & Rigorous Edge-Case Fixes', () => {
  describe('queryRouter accuracy', () => {
    const ctx = { activeCategory: 'herbicide', trials: MOCK_TRIALS, formulations: MOCK_FORMULATIONS };

    it('extracts percentage, ppm, and regional dosage units accurately', () => {
      expect(routeAgronomicQuery('Show trials at 2.5%', ctx).entities.dosage).toBe('2.5%');
      expect(routeAgronomicQuery('Any plot tested at 10% dilution?', ctx).entities.dosage).toBe('10%');
      expect(routeAgronomicQuery('What happened at 500 ppm?', ctx).entities.dosage).toBe('500ppm');
      expect(routeAgronomicQuery('Check trials with 150 ml/acre', ctx).entities.dosage).toBe('150ml/acre');
    });

    it('does not hijack non-recipe queries containing "suggest" or "workflow"', () => {
      const r1 = routeAgronomicQuery('Suggest the best formulation for Cyperus', ctx);
      expect(r1.intent).toBe(RESEARCH_INTENTS.DATABASE_QUERY);
      expect(r1.intent).not.toBe(RESEARCH_INTENTS.FORMULATION_INTELLIGENCE);

      const r2 = routeAgronomicQuery('Check our spray workflow for active plots', ctx);
      expect(r2.intent).not.toBe(RESEARCH_INTENTS.FORMULATION_INTELLIGENCE);
    });

    it('still routes genuine formulation design & optimization prompts correctly', () => {
      expect(routeAgronomicQuery('Suggest a new formula for Cyperus', ctx).intent).toBe(RESEARCH_INTENTS.FORMULATION_INTELLIGENCE);
      expect(routeAgronomicQuery('Design a novel recipe using organic solvents', ctx).intent).toBe(RESEARCH_INTENTS.FORMULATION_INTELLIGENCE);
      expect(routeAgronomicQuery('Check tank-mix compatibility between Alpha-X and adjuvant', ctx).intent).toBe(RESEARCH_INTENTS.FORMULATION_INTELLIGENCE);
    });

    it('routes natural failure phrasings to ROOT_CAUSE_DIAGNOSIS', () => {
      expect(routeAgronomicQuery("Why didn't Beta-Y work on Cyperus?", ctx).intent).toBe(RESEARCH_INTENTS.ROOT_CAUSE_DIAGNOSIS);
      expect(routeAgronomicQuery('What caused low control in trial t2?', ctx).intent).toBe(RESEARCH_INTENTS.ROOT_CAUSE_DIAGNOSIS);
      expect(routeAgronomicQuery('Why was efficacy low after spray?', ctx).intent).toBe(RESEARCH_INTENTS.ROOT_CAUSE_DIAGNOSIS);
    });
  });

  describe('databaseIntelligence filtered counting & rainfall impact', () => {
    const ctx = { activeCategory: 'herbicide', trials: MOCK_TRIALS, formulations: MOCK_FORMULATIONS, projects: [] };

    it('applies active/finalized filters to "how many trials" queries', () => {
      const activeRes = answerStructuredDatabaseQuery('How many active trials do we have?', ctx);
      expect(activeRes.data.count).toBe(1);
      expect(activeRes.data.total).toBe(3);

      const finRes = answerStructuredDatabaseQuery('How many finalized trials are there?', ctx);
      expect(finRes.data.count).toBe(2);
      expect(finRes.data.total).toBe(3);
    });

    it('applies target, formulation, crop, and efficacy threshold filters to "how many trials"', () => {
      const targetRes = answerStructuredDatabaseQuery('How many trials tested Cyperus?', ctx);
      expect(targetRes.data.count).toBe(2);

      const formRes = answerStructuredDatabaseQuery('How many trials used Alpha-X?', ctx);
      expect(formRes.data.count).toBe(2);

      const effRes = answerStructuredDatabaseQuery('How many trials achieved at least 80% efficacy?', ctx);
      expect(effRes.data.count).toBe(2);

      const cropRes = answerStructuredDatabaseQuery('How many trials on Rice?', ctx);
      expect(cropRes.data.count).toBe(1);
    });

    it('handles null/empty observation values and alias keys in rainfall impact check', () => {
      const res = answerStructuredDatabaseQuery('Find trials where efficacy decreased after rainfall', ctx);
      expect(res.matched).toBe(true);
      // t2 dropped from 60 -> 55 with 12mm rain (true drop)
      // t3 had '' between 90 -> 92 with 8mm rain (MUST NOT be flagged as a false drop to 0%)
      expect(res.data.count).toBe(1);
    });
  });

  describe('ragFaithfulness non-efficacy percentage exclusion', () => {
    const chunks = [
      {
        id: 'c1',
        entityId: 't1',
        title: 'Trial Alpha-X (t1)',
        text: 'Alpha-X achieved 88% control on Cyperus at 21 days.',
        metadata: { trialId: 't1', formulation: 'Alpha-X', efficacy: 88, controlDays: 21 },
      },
    ];

    it('does not falsely flag confidence, RH, CV, or rain probability percentages as efficacy hallucinations', () => {
      const text = 'Alpha-X achieved 88% control at 21 days. Statistical confidence is 95% with 12% CV, 65% RH humidity, and 40% rain probability.';
      const audit = auditResponseFaithfulness(text, chunks);
      expect(audit.unsupportedClaimsCount).toBe(0);
      expect(audit.isFaithful).toBe(true);
    });

    it('still catches genuinely hallucinated efficacy claims for a named formulation', () => {
      const text = 'Alpha-X achieved 99% control on Cyperus.';
      const audit = auditResponseFaithfulness(text, chunks);
      expect(audit.unsupportedClaimsCount).toBeGreaterThan(0);
      expect(audit.isFaithful).toBe(false);
    });
  });

  describe('Phase 2 AI upgrades: comparisonPair, locations, overview & status', () => {
    const richTrials = [
      { ...MOCK_TRIALS[0], Location: 'Bengaluru' },
      { ...MOCK_TRIALS[1], Location: 'Mysuru' },
      { ...MOCK_TRIALS[2], Location: 'Bengaluru' },
    ];
    const richForms = [
      { ID: 'f0', Name: 'Alpha', Category: 'herbicide' },
      ...MOCK_FORMULATIONS,
    ];
    const ctx = { activeCategory: 'herbicide', trials: richTrials, formulations: richForms, projects: [] };

    it('extracts longest non-overlapping comparisonPair and structured entities', () => {
      const routed = routeAgronomicQuery('Compare Alpha-X vs Beta-Y on Rice at Bengaluru', ctx);
      expect(routed.intent).toBe(RESEARCH_INTENTS.COMPARISON);
      expect(routed.entities.comparisonPair).toEqual(['Alpha-X', 'Beta-Y']);
      expect(routed.entities.crop).toBe('Rice');
      expect(routed.entities.location).toBe('Bengaluru');
      expect(routed.entities.target).toBeNull();
    });

    it('filters "how many trials" by location', () => {
      const res = answerStructuredDatabaseQuery('How many trials at Bengaluru?', ctx);
      expect(res.data.count).toBe(2);
      expect(res.data.total).toBe(3);
    });

    it('returns deterministic executive database overview', () => {
      const res = answerStructuredDatabaseQuery('Give me an executive summary of all trials', ctx);
      expect(res.matched).toBe(true);
      expect(res.intent).toBe('DATABASE_OVERVIEW');
      expect(res.data.totalTrials).toBe(3);
      expect(res.data.activeCount).toBe(1);
      expect(res.data.finalizedCount).toBe(2);
      expect(res.data.formulationsCount).toBe(3);
    });

    it('ranks locations by mean efficacy deterministically', () => {
      const res = answerStructuredDatabaseQuery('Which location performed best?', ctx);
      expect(res.matched).toBe(true);
      expect(res.intent).toBe('LOCATION_BREAKDOWN');
      expect(res.data.rankedLocations[0].location).toBe('Bengaluru');
      expect(res.data.rankedLocations[0].avgEfficacy).toBe(90);
      expect(res.data.rankedLocations[1].location).toBe('Mysuru');
    });

    it('preserves observation aliases and excludes null/empty entries in RAG chunks', () => {
      const chunks = generateCategoryChunks({
        trials: [MOCK_TRIALS[1], MOCK_TRIALS[2]],
        formulations: MOCK_FORMULATIONS,
        projects: [],
        ingredients: [],
        activeCategory: 'herbicide',
      });
      const t2Chunk = chunks.find(c => c.entityId === 't2' && c.metadata?.observations);
      expect(t2Chunk).toBeTruthy();
      const obs10 = t2Chunk.metadata.observations.find(o => o.daa === 10);
      expect(obs10).toBeTruthy();
      expect(obs10.efficacy).toBeNull(); // Must NOT be coerced to 0!

      const t3Chunk = chunks.find(c => c.entityId === 't3' && c.metadata?.observations);
      expect(t3Chunk).toBeTruthy();
      const obs14 = t3Chunk.metadata.observations.find(o => o.daa === 14);
      expect(obs14).toBeTruthy();
      expect(obs14.efficacy).toBeNull(); // Empty string '' must NOT be coerced to 0!
      const obs21 = t3Chunk.metadata.observations.find(o => o.daa === 21);
      expect(obs21.efficacy).toBe(92);
    });

    it('answers "my the best trial of june 2026" deterministically and prefers sustained control over 0d plots', () => {
      const juneTrials = [
        {
          ID: 'j1',
          Category: 'herbicide',
          FormulationName: 'SingleDay-High',
          WeedSpecies: 'Cyperus',
          Dosage: '10 ml/L',
          FinalEfficacy: 98,
          FinalControlDuration: 0,
          Date: '2026-06-05',
        },
        {
          ID: 'j2',
          Category: 'herbicide',
          FormulationName: 'Sustained-Pro',
          WeedSpecies: 'Cyperus',
          Dosage: '5 ml/L',
          FinalEfficacy: 88,
          FinalControlDuration: 21,
          Date: '2026-06-18',
        },
        {
          ID: 'aug1',
          Category: 'herbicide',
          FormulationName: 'August-Only',
          WeedSpecies: 'Cyperus',
          Dosage: '5 ml/L',
          FinalEfficacy: 99,
          FinalControlDuration: 30,
          Date: '2026-08-12',
        },
      ];
      const tempRes = filterTrialsByTemporalWindow(juneTrials, 'my the best trial of june 2026', new Date('2026-12-20'));
      expect(tempRes.matched).toBe(true);
      expect(tempRes.label).toBe('June 2026');
      expect(tempRes.windowTrials.map(t => t.ID)).toEqual(['j1', 'j2']);

      const dbRes = answerStructuredDatabaseQuery('my the best trial of june 2026', {
        activeCategory: 'herbicide',
        trials: juneTrials,
        formulations: [],
        projects: [],
        nowDate: new Date('2026-12-20'),
      });
      expect(dbRes.matched).toBe(true);
      expect(dbRes.intent).toBe('TEMPORAL_BEST_TRIAL');
      expect(dbRes.data.periodLabel).toBe('June 2026');
      expect(dbRes.data.count).toBe(2);
      expect(dbRes.data.winner.id).toBe('j2');
    });

    it('does not misread UUID segments like "402d" or adjacent table rows in evidenceVerifier', () => {
      const uuidTrials = [
        {
          ID: '4c99f80b-0bd0-402d-a018-b07f1b135f73',
          Category: 'herbicide',
          FormulationName: 'FormulaA',
          FinalEfficacy: 85,
          FinalControlDuration: 17,
          EfficacyDataJSON: JSON.stringify([{ daa: 17, controlPct: 85 }]),
        },
        {
          ID: '14c07df0-9700-4014-80da-1d00c1ea1c3b',
          Category: 'herbicide',
          FormulationName: 'FormulaB',
          FinalEfficacy: 75,
          FinalControlDuration: 10,
          EfficacyDataJSON: JSON.stringify([{ daa: 10, controlPct: 75 }]),
        },
      ];
      const md = [
        '| [🔬 Trial: FormulaA @ 5ml/L (4c99f80b-0bd0-402d-a018-b07f1b135f73)](#/trials?focus=4c99f80b-0bd0-402d-a018-b07f1b135f73) | 85% | 17d |',
        '| [🔬 Trial: FormulaB @ 5ml/L (14c07df0-9700-4014-80da-1d00c1ea1c3b)](#/trials?focus=14c07df0-9700-4014-80da-1d00c1ea1c3b) | 75% | 10d |',
      ].join('\n');
      const res = verifyEvidenceBeforeAnswer({
        responseText: md,
        trials: uuidTrials,
        formulations: [],
        activeCategory: 'herbicide',
      });
      expect(res.issues).toEqual([]);
      expect(res.verified).toBe(true);
    });

    it('handles failed trials, crop breakdown, and active trials missing observations deterministically', () => {
      const extTrials = [
        { ID: 'c1', Category: 'herbicide', FormulationName: 'F1', Crop: 'Rice', WeedSpecies: 'Cyperus', FinalEfficacy: 90, FinalControlDuration: 21, IsCompleted: true, EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 90 }]) },
        { ID: 'c2', Category: 'herbicide', FormulationName: 'F2', Crop: 'Maize', WeedSpecies: 'Cyperus', FinalEfficacy: 40, FinalControlDuration: 5, IsCompleted: true, EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 40 }]) },
        { ID: 'c3', Category: 'herbicide', FormulationName: 'F3', Crop: 'Rice', WeedSpecies: 'Parthenium', FinalEfficacy: null, IsCompleted: false, EfficacyDataJSON: '[]' },
      ];
      const extCtx = { activeCategory: 'herbicide', trials: extTrials, formulations: [], projects: [] };

      const failed = answerStructuredDatabaseQuery('Which trials failed?', extCtx);
      expect(failed.matched).toBe(true);
      expect(failed.intent).toBe('FAILED_TRIALS_QUERY');
      expect(failed.data.count).toBe(1);
      expect(failed.data.trials[0].id).toBe('c2');

      const crops = answerStructuredDatabaseQuery('Which crop performed best?', extCtx);
      expect(crops.matched).toBe(true);
      expect(crops.intent).toBe('CROP_BREAKDOWN');
      expect(crops.data.rankedCrops[0].crop).toBe('Rice');
      expect(crops.data.rankedCrops[0].avgEfficacy).toBe(90);

      const pending = answerStructuredDatabaseQuery('Which active trials are missing observations?', extCtx);
      expect(pending.matched).toBe(true);
      expect(pending.intent).toBe('PENDING_OBSERVATIONS_QUERY');
      expect(pending.data.count).toBe(1);
      expect(pending.data.trialIds).toEqual(['c3']);
    });

    it('answers "pavan and sandeep the best trial suggest both of them single trial which is the best" per investigator and overall', () => {
      const users = [
        { uid: 'u_pavan', DisplayName: 'Pavan Kumar', Email: 'pavan@miklens.com' },
        { uid: 'u_sandeep', DisplayName: 'Sandeep R', Email: 'sandeep@miklens.com' },
      ];
      const invTrials = [
        { ID: 'p1', Category: 'herbicide', FormulationName: 'Pavan-Best', WeedSpecies: 'Cyperus', Dosage: '5 ml/L', FinalEfficacy: 90, FinalControlDuration: 20, CreatedBy: 'u_pavan', InvestigatorName: 'Pavan Kumar' },
        { ID: 'p2', Category: 'herbicide', FormulationName: 'Pavan-Low', WeedSpecies: 'Cyperus', Dosage: '5 ml/L', FinalEfficacy: 60, FinalControlDuration: 7, CreatedBy: 'u_pavan', InvestigatorName: 'Pavan Kumar' },
        { ID: 's1', Category: 'herbicide', FormulationName: 'Sandeep-Best', WeedSpecies: 'Broadleaf', Dosage: '10 ml/L', FinalEfficacy: 95, FinalControlDuration: 25, CreatedBy: 'u_sandeep', InvestigatorName: 'Sandeep R' },
        { ID: 'g1', Category: 'herbicide', FormulationName: 'Global-Other', WeedSpecies: 'Broadleaf', Dosage: '35 ml/L', FinalEfficacy: 100, FinalControlDuration: 26, CreatedBy: 'u_other', InvestigatorName: 'Ravi' },
      ];
      const res = answerStructuredDatabaseQuery(
        'pavan and sandeep the best trial suggest both of them single trial which is the best',
        { activeCategory: 'herbicide', trials: invTrials, formulations: [], projects: [], users }
      );
      expect(res.matched).toBe(true);
      expect(res.intent).toBe('INVESTIGATOR_BEST_TRIAL');
      expect(res.data.investigators).toHaveLength(2);
      expect(res.data.overallWinner.trial.id).toBe('s1'); // MUST NOT pick Ravi's global trial g1!
      const pavanRow = res.data.investigators.find(r => r.investigator.toLowerCase().includes('pavan'));
      const sandeepRow = res.data.investigators.find(r => r.investigator.toLowerCase().includes('sandeep'));
      expect(pavanRow.bestTrial.id).toBe('p1');
      expect(sandeepRow.bestTrial.id).toBe('s1');
      expect(res.summary).toContain('p1');
      expect(res.summary).toContain('s1');
      expect(res.summary).not.toContain('g1');
    });

    it('enforces word boundaries and excludes Control stopwords in queryRouter comparisonPair', () => {
      const ctx = {
        activeCategory: 'herbicide',
        trials: [
          { ID: 'x1', Category: 'herbicide', FormulationName: 'AP' },
          { ID: 'x2', Category: 'herbicide', FormulationName: 'EX' },
          { ID: 'x3', Category: 'herbicide', FormulationName: 'Control' },
          { ID: 'x4', Category: 'herbicide', FormulationName: 'UTC' },
          { ID: 'x5', Category: 'herbicide', FormulationName: 'Alpha-X' },
        ],
        formulations: [],
      };
      // "AP" inside "application" and "EX" inside "example" MUST NOT falsely match
      const r1 = routeAgronomicQuery('Compare application example vs control', ctx);
      expect(r1.entities.comparisonPair).toBeNull();

      // Exact standalone 2-letter codes still match
      const r2 = routeAgronomicQuery('Compare AP vs EX', ctx);
      expect(r2.entities.comparisonPair).toEqual(['AP', 'EX']);

      // "optimize <name> formula" routes to FORMULATION_INTELLIGENCE
      const r3 = routeAgronomicQuery('optimize Alpha-X formula', ctx);
      expect(r3.intent).toBe(RESEARCH_INTENTS.FORMULATION_INTELLIGENCE);
    });
  });
});
