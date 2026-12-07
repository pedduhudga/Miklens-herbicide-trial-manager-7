import { describe, it, expect, beforeEach } from 'vitest';
import { buildAgronomicKnowledgeGraph, traverseKnowledgeGraph } from '../services/rag/ragGraph.js';
import { retrieveRAGContext, invalidateRAGCache, rerankChunksCrossEncoder } from '../services/rag/ragEngine.js';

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
    expect(res.tokenMetrics.savingsPct).toBeGreaterThan(30);
    expect(res.contextText).toContain('GRAPHRAG MULTI-HOP ENTITY MAP');
    expect(res.localGraphAnswer).toContain('new 4');
    expect(res.localGraphAnswer).toContain('0 days (single-day / baseline only)');
    expect(res.localGraphAnswer).toContain('t-n4-1');

    const reranked = rerankChunksCrossEncoder(
      [
        { id: 'c1', entityId: 't-other-1', title: 'Glycyl Max', text: '28 days' },
        { id: 'c2', entityId: 't-n4-1', title: 'new 4', text: 'how many days of control new 4' }
      ],
      'how many days of control new 4',
      { matchedFormulationIds: new Set(['f-new4']), matchedTrialIds: new Set(['t-n4-1']) }
    );
    expect(reranked[0].id).toBe('c2');
  });
});
