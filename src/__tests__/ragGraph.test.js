import { describe, it, expect, beforeEach } from 'vitest';
import { buildAgronomicKnowledgeGraph, traverseKnowledgeGraph } from '../services/rag/ragGraph.js';
import {
  retrieveRAGContext,
  invalidateRAGCache,
  rerankChunksByOverlap,
  resolveFormulationFilter,
  filterTrialsByTemporalWindow
} from '../services/rag/ragEngine.js';

describe('GraphRAG Multi-Hop Traversal & Token-Budget Pruning', () => {
  const formulations = [
    {
      ID: 'f-new4',
      Name: 'new 4',
      Code: 'N4',
      Category: 'herbicide',
      IngredientsJSON: JSON.stringify([
        { name: 'Acetic acid', quantity: 400, unit: 'ml' },
        { name: 'Pelargonic acid', quantity: 150, unit: 'ml' },
        { name: 'Tween 20', quantity: 100, unit: 'ml' }
      ])
    },
    {
      ID: 'f-other',
      Name: 'Glycyl Max',
      Code: 'GM-1',
      Category: 'herbicide',
      IngredientsJSON: JSON.stringify([
        { name: 'Glyphosate', quantity: 500, unit: 'ml' }
      ])
    }
  ];

  const trials = [
    {
      ID: 't-n4-1',
      Category: 'herbicide',
      FormulationID: 'f-new4',
      FormulationName: 'new 4',
      Dosage: '35ml',
      WeedSpecies: 'Bermuda Grass',
      IsCompleted: true,
      ControlFinalized: true,
      FinalControlDuration: 0,
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 90 }])
    },
    {
      ID: 't-other-1',
      Category: 'herbicide',
      FormulationID: 'f-other',
      FormulationName: 'Glycyl Max',
      Dosage: '25ml',
      WeedSpecies: 'Bermuda Grass',
      IsCompleted: true,
      ControlFinalized: true,
      FinalControlDuration: 28,
      EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 94 }, { daa: 28, controlPct: 90 }])
    }
  ];

  beforeEach(() => {
    invalidateRAGCache();
  });

  it('traverses Ingredient -> Formulation -> Trial in 2 hops with 0 API calls', () => {
    const graph = buildAgronomicKnowledgeGraph({ trials, formulations, activeCategory: 'herbicide' });
    const traversal = traverseKnowledgeGraph(graph, {
      query: 'show formulation with acetic acid and tween 20'
    });

    expect(traversal.matchedFormulationIds.has('f-new4')).toBe(true);
    expect(traversal.matchedTrialIds.has('t-n4-1')).toBe(true);
    expect(traversal.matchedTrialIds.has('t-other-1')).toBe(false);
    expect(traversal.graphSummary).toContain('Formula "new 4"');
    expect(traversal.graphSummary).toContain('t-n4-1');
    expect(traversal.stats.edgesTraversed).toBeGreaterThan(0);
  });

  it('reranks graph-matched chunks first and prunes context token budget for focused queries', async () => {
    const res = await retrieveRAGContext({
      query: 'how many days of control for new 4',
      trials,
      formulations,
      activeCategory: 'herbicide',
      maxContextChars: 11000
    });

    expect(res.graphStats.edgesTraversed).toBeGreaterThan(0);
    expect(res.tokenMetrics.tokenEstimate).toBeGreaterThan(0);
    expect(res.tokenMetrics.tokensSaved).toBeGreaterThanOrEqual(0);
    expect(res.contextText).toContain('GRAPHRAG MULTI-HOP ENTITY MAP');
    expect(res.localGraphAnswer).toContain('new 4');
    expect(res.localGraphAnswer).toContain('0 days (single-day / baseline only)');
    expect(res.localGraphAnswer).toContain('t-n4-1');

    const reranked = rerankChunksByOverlap(
      [
        { id: 'c1', entityId: 't-other-1', title: 'Glycyl Max', text: '28 days' },
        { id: 'c2', entityId: 't-n4-1', title: 'new 4', text: 'how many days of control new 4' }
      ],
      'how many days of control new 4',
      { matchedFormulationIds: new Set(['f-new4']), matchedTrialIds: new Set(['t-n4-1']) }
    );
    expect(reranked[0].id).toBe('c2');
  });

  it('enforces maxContextChars strictly across full output even with a large scan prefix, and reports 0 savings when nothing was pruned', async () => {
    const manyTrials = Array.from({ length: 25 }, (_, i) => ({
      ID: `trial-many-${i}`,
      Category: 'herbicide',
      FormulationID: `f-many-${i}`,
      FormulationName: `Formula Candidate ${i}`,
      Dosage: '25ml/L',
      WeedSpecies: 'Bermuda Grass',
      IsCompleted: true,
      ControlFinalized: true,
      FinalControlDuration: 14 + i,
      EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 80 + (i % 15) }])
    }));

    const budget = 1800;
    const bounded = await retrieveRAGContext({
      query: 'compare top herbicide formulas at 25ml/L',
      trials: manyTrials,
      formulations,
      activeCategory: 'herbicide',
      maxContextChars: budget,
      includeFullScan: true
    });
    expect(bounded.contextText.length).toBeLessThanOrEqual(budget);

    // Small corpus where unpruned size == formattedContext size -> tokensSaved must be 0
    const tiny = await retrieveRAGContext({
      query: 'how many days of control for new 4',
      trials: [trials[0]],
      formulations: [formulations[0]],
      activeCategory: 'herbicide',
      maxContextChars: 11000,
      includeFullScan: false
    });
    expect(tiny.tokenMetrics.tokensSaved).toBe(0);
    expect(tiny.tokenMetrics.savingsPct).toBe(0);
  });

  it('caps GraphRAG edges strictly on broad/temporal follow-ups, rejects stopwords like Control, prevents stale entity bleed, and filters temporal windows accurately', () => {
    const bigForms = Array.from({ length: 25 }, (_, i) => ({
      ID: `fb-${i}`,
      Name: `SynthMix-${i}`,
      Category: 'herbicide',
      IngredientsJSON: '[]'
    }));
    bigForms.push({ ID: 'fb-ctrl', Name: 'Control', Category: 'herbicide', IngredientsJSON: '[]' });

    const bigTrials = [];
    bigForms.forEach((f, fIdx) => {
      for (let j = 0; j < 25; j++) {
        bigTrials.push({
          ID: `tr-${fIdx}-${j}`,
          Category: 'herbicide',
          FormulationID: f.ID,
          FormulationName: f.Name,
          IsControl: f.Name === 'Control',
          Dosage: '25 ml/L',
          WeedSpecies: 'Grass',
          EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 88 }])
        });
      }
    });

    const largeGraph = buildAgronomicKnowledgeGraph({
      trials: bigTrials,
      formulations: bigForms,
      activeCategory: 'herbicide'
    });

    const historyWithGiantTable = [
      { role: 'user', content: 'Show SynthMix-3 trials' },
      {
        role: 'assistant',
        content: bigForms.map(f => `${f.Name}`).join(' | ')
      }
    ];

    const traversal = traverseKnowledgeGraph(largeGraph, {
      query: 'last month trials and weather control impact',
      conversationHistory: historyWithGiantTable
    });
    expect(traversal.stats.edgesTraversed).toBeLessThanOrEqual(60);

    // Must never lock "Control" or generic stopwords, and must not bleed SynthMix-3 into temporal/weather queries
    const lockedStopword = resolveFormulationFilter({
      q: 'which weed control trials ran last month in rain',
      conversationHistory: historyWithGiantTable,
      catTrials: bigTrials,
      catFormulations: bigForms
    });
    expect(lockedStopword).toBe('');

    // Explicit `@pin` or referential follow-up resolves cleanly without stopwords
    const pinned = resolveFormulationFilter({
      q: 'check @SynthMix-4 weather trials',
      conversationHistory: historyWithGiantTable,
      catTrials: bigTrials,
      catFormulations: bigForms
    });
    expect(pinned).toBe('SynthMix-4');

    // Temporal date-window helper handles last month / this month across Jan->Dec rollover
    const janRef = new Date('2026-01-15T10:00:00Z');
    const datedTrials = [
      { ID: 'D_DEC', ApplicationDate: '2025-12-10' },
      { ID: 'D_JAN', ApplicationDate: '2026-01-05' },
      { ID: 'D_OLD', ApplicationDate: '2025-09-20' }
    ];
    const lastMo = filterTrialsByTemporalWindow(datedTrials, 'show last month trials', janRef);
    expect(lastMo.matched).toBe(true);
    expect(lastMo.windowTrials.map(t => t.ID)).toEqual(['D_DEC']);

    const thisMo = filterTrialsByTemporalWindow(datedTrials, 'show this month trials', janRef);
    expect(thisMo.matched).toBe(true);
    expect(thisMo.windowTrials.map(t => t.ID)).toEqual(['D_JAN']);
  });
});
