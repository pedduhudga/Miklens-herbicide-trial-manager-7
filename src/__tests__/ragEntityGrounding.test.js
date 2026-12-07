import { describe, it, expect, beforeEach } from 'vitest';
import { generateCategoryChunks } from '../services/rag/ragChunker.js';
import { retrieveRAGContext, invalidateRAGCache, decomposeAgronomicQuery } from '../services/rag/ragEngine.js';
import { expandConversationalQuery } from '../services/rag/ragHybridSearch.js';

describe('RAG Entity Grounding & Anti-Hallucination Regression', () => {
  const formulations = [
    {
      ID: 'form-new-4',
      Name: 'new 4',
      Code: 'N4',
      Category: 'herbicide',
      IngredientsJSON: JSON.stringify([
        { name: 'Acetic acid', quantity: 400, unit: 'ml' },
        { name: 'Citric acid', quantity: 50, unit: 'g' },
        { name: 'Capric acid', quantity: 200, unit: 'ml' },
        { name: 'Pelargonic acid', quantity: 150, unit: 'ml' },
        { name: 'SLS', quantity: 150, unit: 'g' },
        { name: 'Lactic acid', quantity: 100, unit: 'ml' },
        { name: 'msw', quantity: 0, unit: 'ml' },
        { name: 'Tween 20', quantity: 100, unit: 'ml' }
      ])
    },
    {
      ID: 'form-other',
      Name: 'other mix',
      Code: 'OM-1',
      Category: 'herbicide',
      IngredientsJSON: JSON.stringify([
        { name: 'Pelargonic acid', quantity: 200, unit: 'ml' }
      ])
    }
  ];

  const trials = [
    {
      ID: 'c5a272b9-2395-44ab-b422-635070056d63',
      Category: 'herbicide',
      FormulationID: 'form-new-4',
      FormulationName: 'new 4',
      Dosage: '35ml + 5l maximizer',
      WeedSpecies: 'Mixed Weeds',
      IsCompleted: true,
      ControlFinalized: true,
      FinalControlDuration: 0,
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 90 }])
    },
    {
      ID: 'ac9ca1d2-458a-487b-a281-8d9f38014350',
      Category: 'herbicide',
      FormulationID: 'form-new-4',
      FormulationName: 'new 4',
      Dosage: '35ml',
      WeedSpecies: 'Mixed Weeds',
      IsCompleted: true,
      ControlFinalized: true,
      FinalControlDuration: 0,
      EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 90 }])
    },
    {
      ID: '046b2bf0-1d80-4560-8452-f4d60fcdae41',
      Category: 'herbicide',
      FormulationID: 'form-other',
      FormulationName: 'other mix',
      Dosage: '35ml',
      WeedSpecies: 'Bermuda Grass',
      IsCompleted: true,
      ControlFinalized: true,
      FinalControlDuration: 14,
      EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 95 }, { daa: 14, controlPct: 95 }])
    }
  ];

  beforeEach(() => {
    invalidateRAGCache();
  });

  it('embeds exact linked trial IDs and 0-day finalized durations directly inside formulation chunks', () => {
    const chunks = generateCategoryChunks({ trials, formulations, activeCategory: 'herbicide' });
    const new4Chunk = chunks.find(c => c.id === 'form_form-new-4_recipe');
    expect(new4Chunk).toBeTruthy();
    expect(new4Chunk.text).toContain('c5a272b9-2395-44ab-b422-635070056d63');
    expect(new4Chunk.text).toContain('ac9ca1d2-458a-487b-a281-8d9f38014350');
    expect(new4Chunk.text).toContain('0 Days (Single-day / baseline only');
    expect(new4Chunk.text).not.toContain('046b2bf0-1d80-4560-8452-f4d60fcdae41');
  });

  it('resolves formulation by ingredient list and locks follow-up scan onto the exact formulation without leaking unrelated 14d trials', async () => {
    const turn1 = await retrieveRAGContext({
      query: 'show me the formulation which contain acetic acid, citric acid, capric acid, pelargonic acid,SLS, lactic acid, msw,tween 20 and also it\'s results',
      conversationHistory: [],
      trials,
      formulations,
      activeCategory: 'herbicide'
    });

    expect(turn1.contextText).toContain('c5a272b9-2395-44ab-b422-635070056d63');
    expect(turn1.contextText).toContain('ac9ca1d2-458a-487b-a281-8d9f38014350');

    const turn2 = await retrieveRAGContext({
      query: 'how many days of control',
      conversationHistory: [
        { role: 'user', content: 'show me the formulation which contain acetic acid, citric acid, capric acid, pelargonic acid,SLS, lactic acid, msw,tween 20' },
        { role: 'assistant', content: 'Formula: new 4 is the matching formulation.' }
      ],
      trials,
      formulations,
      activeCategory: 'herbicide'
    });

    // Full-corpus scan must stay locked onto "new 4" with 0d, never falling back to "other mix" (14d)
    const scanSection = turn2.contextText.split('=== END FULL-DATABASE SCAN ===')[0];
    expect(scanSection).toContain('new 4');
    expect(scanSection).toContain('c5a272b9-2395-44ab-b422-635070056d63');
    expect(scanSection).toContain('0d');
    expect(scanSection).not.toContain('046b2bf0-1d80-4560-8452-f4d60fcdae41');
    expect(scanSection).not.toContain('14d');
    expect(turn2.resolvedEntities?.formulation).toBe('new 4');
    expect(turn2.retrievedChunks.some(c => c.entityId === 'form-new-4')).toBe(true);
  });

  it('decomposes compound comparison queries into focused sub-queries', () => {
    const subs = decomposeAgronomicQuery('Compare new 4 vs other mix on bermuda grass');
    expect(subs.length).toBeGreaterThan(1);
    expect(subs[0]).toContain('Compare new 4');
  });

  it('uses whole-word matching in expandConversationalQuery so "limited" and "trust" do not add "mite" or "rust"', () => {
    const expanded = expandConversationalQuery(
      'nutsedge control',
      [{ role: 'assistant', content: 'The trial was limited, trust was high' }],
      [{ metadata: { target: 'mite', formulation: 'rust-x' } }]
    );
    expect(expanded.toLowerCase()).not.toMatch(/\bmite\b/);
    expect(expanded.toLowerCase()).not.toMatch(/\brust\b/);
  });
});
