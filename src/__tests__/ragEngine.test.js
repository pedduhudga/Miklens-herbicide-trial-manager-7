import { describe, it, expect, beforeEach } from 'vitest';
import { generateCategoryChunks } from '../services/rag/ragChunker.js';
import { BM25Index, tokenizeAgronomicText } from '../services/rag/ragBM25.js';
import { generateLocalSemanticVector, cosineSimilarity } from '../services/rag/ragVector.js';
import { expandConversationalQuery, executeHybridRAGSearch } from '../services/rag/ragHybridSearch.js';
import { initRAGIndex, retrieveRAGContext, invalidateRAGCache } from '../services/rag/ragEngine.js';
import { findTrialByFocusParam } from '../utils/formulationTrialUtils.js';
import { detectAndExecuteAgronomicTool } from '../services/aiTools.js';

describe('Next-Generation Agronomic RAG Engine', () => {
  const mockTrials = [
    {
      ID: '1783319817942',
      FormulationName: 'Glycyl',
      Category: 'herbicide',
      Dosage: '35 ml/L',
      WeedSpecies: 'Cynodon dactylon',
      Location: 'Plot 4A, Nashik Station',
      InvestigatorName: 'Dr. Ramesh Patil',
      Date: '2026-03-15',
      IsCompleted: true,
      FinalControlDuration: 38,
      Temperature: 29,
      Humidity: 55,
      EfficacyDataJSON: JSON.stringify([
        { daa: 0, controlPct: 0, notes: 'Baseline' },
        { daa: 7, controlPct: 85, notes: 'Foliar yellowing and wilting' },
        { daa: 14, controlPct: 98, notes: 'Complete rhizome desiccation' },
        { daa: 38, controlPct: 100, notes: 'Zero regrowth, finalized' }
      ])
    },
    {
      ID: '1783405027091',
      FormulationName: 'Goweed Ultra + Microweed',
      Category: 'herbicide',
      Dosage: '25 ml/L',
      WeedSpecies: 'Parthenium hysterophorus',
      Location: 'Plot 2B, Pune Field',
      InvestigatorName: 'S. Sharma',
      Date: '2026-04-10',
      IsCompleted: true,
      FinalControlDuration: 26,
      EfficacyDataJSON: JSON.stringify([
        { daa: 0, controlPct: 0 },
        { daa: 7, controlPct: 95, notes: 'Rapid broadleaf knockdown' },
        { daa: 26, controlPct: 100, notes: 'Finalized' }
      ])
    },
    {
      ID: '999000111222',
      FormulationName: 'BioFung-X',
      Category: 'fungicide', // DIFFERENT CATEGORY
      Dosage: '2 ml/L',
      DiseaseTarget: 'Powdery Mildew',
      Location: 'Grape Vineyard 1',
      IsCompleted: true
    }
  ];

  const mockFormulations = [
    {
      ID: '1783319817942',
      Name: 'Glycyl',
      Category: 'herbicide',
      Code: 'GLY-01',
      Dosage: '35 ml/L',
      Ingredients: [
        { name: 'Glyphosate 41% IPA', quantity: 350, unit: 'ml' },
        { name: 'Microweed Bio-Penetrant', quantity: 50, unit: 'ml' }
      ],
      Description: 'Ultra systemic grass translocation formula'
    },
    {
      ID: '1783405027091',
      Name: 'Goweed Ultra + Microweed',
      Category: 'herbicide',
      Code: 'GWU-02',
      Dosage: '25 ml/L',
      Ingredients: [
        { name: 'Pelargonic Acid Bio-Desiccant', quantity: 200, unit: 'ml' },
        { name: 'Microweed Bio-Penetrant', quantity: 50, unit: 'ml' }
      ]
    }
  ];

  const mockIngredients = [
    { Name: 'Glyphosate 41% IPA', Category: 'herbicide', CostPerUnit: 420, Unit: 'L', HRAC: 'Group 9' },
    { Name: 'Microweed Bio-Penetrant', Category: 'herbicide', CostPerUnit: 680, Unit: 'L', HRAC: 'Adjuvant' }
  ];

  beforeEach(() => {
    invalidateRAGCache();
  });

  describe('Agronomic Semantic Chunker', () => {
    it('creates descriptive trial summary and observation timeline chunks with deep links', () => {
      const chunks = generateCategoryChunks({
        trials: mockTrials,
        formulations: mockFormulations,
        ingredients: mockIngredients,
        activeCategory: 'herbicide'
      });

      expect(chunks.length).toBeGreaterThanOrEqual(4);

      // Check Trial Summary Chunk
      const glycylSummary = chunks.find(c => c.id === 'trial_1783319817942_summary');
      expect(glycylSummary).toBeDefined();
      expect(glycylSummary.text).toContain('[🔬 Trial: Glycyl @ 35 ml/L (1783319817942)](#/trials?focus=1783319817942)');
      expect(glycylSummary.text).toContain('[🧪 Formula: Glycyl](#/formulations?focus=Glycyl)');
      expect(glycylSummary.text).toContain('38 Days');
      expect(glycylSummary.text).toContain('Cynodon dactylon');

      // Check Observation Timeline Chunk
      const glycylObs = chunks.find(c => c.id === 'trial_1783319817942_obs');
      expect(glycylObs).toBeDefined();
      expect(glycylObs.text).toContain('DAA 14');
      expect(glycylObs.text).toContain('Complete rhizome desiccation');

      // Strict Category Isolation: Fungicide trial must NOT exist in herbicide chunks
      const fungicideChunk = chunks.find(c => c.entityId === '999000111222');
      expect(fungicideChunk).toBeUndefined();
    });

    it('generates formulation recipe chunks with active ingredients and costs', () => {
      const chunks = generateCategoryChunks({
        trials: mockTrials,
        formulations: mockFormulations,
        ingredients: mockIngredients,
        activeCategory: 'herbicide'
      });

      const formulaChunk = chunks.find(c => c.id === 'form_1783319817942_recipe');
      expect(formulaChunk).toBeDefined();
      expect(formulaChunk.text).toContain('Glyphosate 41% IPA: 350 ml');
      expect(formulaChunk.text).toContain('Microweed Bio-Penetrant: 50 ml');
      expect(formulaChunk.text).toContain('[🧪 Formula: Glycyl]');
    });
  });

  describe('BM25 Probabilistic Search Engine', () => {
    it('tokenizes agronomic codes and technical terms while preserving hyphens and numbers', () => {
      const tokens = tokenizeAgronomicText('Trial 1783319817942 tested GLY-01 at 35ml/L for Cynodon dactylon');
      expect(tokens).toContain('1783319817942');
      expect(tokens).toContain('gly-01');
      expect(tokens).toContain('35ml/l');
      expect(tokens).toContain('cynodon');
      expect(tokens).toContain('dactylon');
    });

    it('ranks exact trial ID and formula name at the top with high relevance score', () => {
      const chunks = generateCategoryChunks({
        trials: mockTrials,
        formulations: mockFormulations,
        ingredients: mockIngredients,
        activeCategory: 'herbicide'
      });

      const bm25 = new BM25Index().buildIndex(chunks);
      const results = bm25.search('1783319817942 Glycyl', 5);

      expect(results.length).toBeGreaterThan(0);
      expect(results[0].docId).toBe('trial_1783319817942_summary');
      expect(results[0].score).toBeGreaterThan(0);
    });
  });

  describe('Concept-Cluster Vector Engine', () => {
    it('generates normalized 512D vector and assigns high cosine similarity to related concepts', () => {
      const vecA = generateLocalSemanticVector('Cynodon dactylon bermudagrass root translocation systemic kill');
      const vecB = generateLocalSemanticVector('Grass perennial rhizome suppression systemic herbicide duration');
      const vecC = generateLocalSemanticVector('Powdery mildew fungal spore fruit rot fungicide');

      expect(vecA.length).toBe(512);
      expect(vecB.length).toBe(512);

      const simRelated = cosineSimilarity(vecA, vecB);
      const simUnrelated = cosineSimilarity(vecA, vecC);

      expect(simRelated).toBeGreaterThan(simUnrelated);
      expect(simRelated).toBeGreaterThan(0.2);
    });
  });

  describe('Conversational Coreference & Multi-Turn Expansion', () => {
    it('expands follow-up query pronouns using recent dialogue entities', () => {
      const history = [
        { role: 'user', content: 'Tell me about trial 1783319817942 with Glycyl.' },
        { role: 'assistant', content: 'Trial 1783319817942 tested Glycyl against Cynodon dactylon.' }
      ];

      const expanded = expandConversationalQuery('What was its dosage and how many days did it control?', history);
      expect(expanded).toContain('1783319817942');
      expect(expanded.toLowerCase()).toContain('glycyl');
    });
  });

  describe('Master RAG Engine Master Pipeline', () => {
    it('indexes data and retrieves verified ground truth context in milliseconds', async () => {
      await initRAGIndex({
        trials: mockTrials,
        formulations: mockFormulations,
        ingredients: mockIngredients,
        activeCategory: 'herbicide',
        forceReindex: true
      });

      const ragResult = await retrieveRAGContext({
        query: 'Which formulation is best for Bermudagrass rhizome kill?',
        trials: mockTrials,
        formulations: mockFormulations,
        ingredients: mockIngredients,
        activeCategory: 'herbicide',
        topK: 5
      });

      expect(ragResult.chunkCount).toBeGreaterThan(0);
      expect(ragResult.contextText).toContain('=== RETRIEVED GROUND-TRUTH AGRONOMIC KNOWLEDGE');
      expect(ragResult.contextText).toContain('Glycyl');
      expect(ragResult.contextText).toContain('1783319817942');
      expect(ragResult.retrievalDuration).toBeLessThan(500); // Fast retrieval
      expect(ragResult.sources).toBeDefined();
      expect(ragResult.sources.length).toBe(ragResult.chunkCount);
      expect(ragResult.sources[0].title).toBeDefined();
      expect(ragResult.sources[0].chunkType).toBeDefined();
    });

    it('generates granular individual ingredient profile chunks and synergy chunks', () => {
      const chunks = generateCategoryChunks({
        trials: mockTrials,
        formulations: mockFormulations,
        ingredients: mockIngredients,
        activeCategory: 'herbicide'
      });

      // Individual ingredient chunk
      const ingChunk = chunks.find(c => c.id.startsWith('ing_') && c.id.includes('glyphosate'));
      expect(ingChunk).toBeDefined();
      expect(ingChunk.text).toContain('Chemical Name: Glyphosate 41% IPA');
      expect(ingChunk.text).toContain('₹420 per L');

      // Synergy chunk for multi-active formulation
      const synergyChunk = chunks.find(c => c.id === 'form_1783319817942_synergy');
      expect(synergyChunk).toBeDefined();
      expect(synergyChunk.text).toContain('BIOCHEMICAL SYNERGY & RESISTANCE MANAGEMENT');
    });
  });

  describe('Self-RAG Ground-Truth Faithfulness Auditor', () => {
    it('audits and verifies factual claims against ground-truth database chunks', async () => {
      const { auditResponseFaithfulness } = await import('../services/rag/ragFaithfulness.js');

      const retrievedChunks = [
        {
          id: 'trial_1783319817942_summary',
          title: 'Trial Glycyl (1783319817942)',
          text: 'Trial 1783319817942 demonstrated 100% control with 38 days control duration. Application dosage: 35 ml/L.'
        }
      ];

      // Fully faithful response citing true numbers from ground truth
      const faithfulResponse = 'Trial 1783319817942 achieved 100% control over 38 days control duration at 35 ml/L.';
      const auditResult = auditResponseFaithfulness(faithfulResponse, retrievedChunks);

      expect(auditResult.faithfulnessScore).toBeGreaterThanOrEqual(80);
      expect(auditResult.isFaithful).toBe(true);
      expect(auditResult.verifiedClaimsCount).toBeGreaterThan(0);
      expect(auditResult.auditBadge).toContain('Numeric claim check');
    });

    it('excludes concentration percentages like "5% adjuvant concentrate" from efficacy claims', async () => {
      const { auditResponseFaithfulness, extractFactualClaims } = await import('../services/rag/ragFaithfulness.js');
      const claims = extractFactualClaims('Add 5% adjuvant concentrate or 2% v/v surfactant in water.');
      expect(claims.filter(c => c.type === 'efficacy')).toHaveLength(0);

      const res = auditResponseFaithfulness('Add 5% adjuvant concentrate for better wetting.', [
        { id: 'c1', title: 'Trial 1', text: 'Trial 1 efficacy 85%', metadata: { efficacy: 85 } }
      ]);
      expect(res.unsupportedClaimsCount).toBe(0);
    });
  });

  describe('Maximal Marginal Relevance (MMR) Diversification', () => {
    it('balances relevance and penalizes redundancy to diversify retrieved chunks', async () => {
      const { applyMaximalMarginalRelevance } = await import('../services/rag/ragHybridSearch.js');

      const candidates = [
        { id: 'chunk_1', score: 0.95, chunk: { id: 'chunk_1', entityId: 'trial_1', text: 'Trial 1 summary' } },
        { id: 'chunk_2', score: 0.94, chunk: { id: 'chunk_2', entityId: 'trial_1', text: 'Trial 1 timeline duplicate' } },
        { id: 'chunk_3', score: 0.88, chunk: { id: 'chunk_3', entityId: 'form_A', text: 'Formulation recipe A' } },
        { id: 'chunk_4', score: 0.82, chunk: { id: 'chunk_4', entityId: 'ing_B', text: 'Ingredient B profile' } }
      ];

      const vectorMap = new Map();
      const v1 = new Float32Array(256).fill(0.1);
      const v2 = new Float32Array(256).fill(0.1); // identical to v1
      const v3 = new Float32Array(256).fill(0.0);
      v3[0] = 1.0;
      const v4 = new Float32Array(256).fill(0.0);
      v4[1] = 1.0;

      vectorMap.set('chunk_1', v1);
      vectorMap.set('chunk_2', v2);
      vectorMap.set('chunk_3', v3);
      vectorMap.set('chunk_4', v4);

      const diversified = applyMaximalMarginalRelevance(candidates, vectorMap, null, 3, 0.6);

      expect(diversified.length).toBe(3);
      // Ensures diverse entity representation
      const entityIds = diversified.map(d => d.entityId);
      expect(entityIds).toContain('trial_1');
      expect(entityIds).toContain('form_A');
      expect(entityIds).toContain('ing_B');
    });
  });

  describe('Multi-Category Isolation, Cache Invalidation & Investigator Summary', () => {
    it('does not leak hardcoded herbicide formulas into non-herbicide benchmark chunks', () => {
      const fungTrials = [
        ...mockTrials.slice(0, 2),
        {
          ...mockTrials[2],
          EfficacyDataJSON: JSON.stringify([{ daa: 7, diseaseControl: 92, controlPct: 92 }])
        }
      ];
      const chunks = generateCategoryChunks({
        trials: fungTrials,
        formulations: [],
        ingredients: [],
        activeCategory: 'fungicide'
      });

      const benchmark = chunks.find(c => c.id === 'benchmark_leaderboard_fungicide');
      expect(benchmark).toBeDefined();
      expect(benchmark.text).not.toContain('Glycyl');
      expect(benchmark.text).not.toContain('Goweed Ultra');
      expect(benchmark.text).toContain('BioFung-X');
    });

    it('generates investigator summary chunks and dynamically resolves non-herbicide entities in follow-ups', () => {
      const chunks = generateCategoryChunks({
        trials: mockTrials,
        formulations: mockFormulations,
        ingredients: mockIngredients,
        activeCategory: 'herbicide'
      });

      const invChunk = chunks.find(c => c.id === 'investigator_summary_herbicide');
      expect(invChunk).toBeDefined();
      expect(invChunk.text).toContain('Dr. Ramesh Patil');

      const fungChunks = generateCategoryChunks({
        trials: mockTrials,
        formulations: [],
        ingredients: [],
        activeCategory: 'fungicide'
      });
      const expanded = expandConversationalQuery(
        'What dosage was used?',
        [{ role: 'user', content: 'Show me BioFung-X performance on powdery mildew' }],
        fungChunks
      );
      expect(expanded.toLowerCase()).toContain('biofung-x');
    });

    it('automatically invalidates RAG cache when a trial is edited without changing trial count', async () => {
      const initialTrials = [
        { ...mockTrials[0], FinalControlDuration: 38 }
      ];
      await initRAGIndex({
        trials: initialTrials,
        formulations: mockFormulations,
        ingredients: mockIngredients,
        activeCategory: 'herbicide',
        forceReindex: true
      });

      const updatedTrials = [
        { ...mockTrials[0], FinalControlDuration: 52 }
      ];
      const ragResult = await retrieveRAGContext({
        query: 'How many days did Glycyl control?',
        trials: updatedTrials,
        formulations: mockFormulations,
        ingredients: mockIngredients,
        activeCategory: 'herbicide',
        topK: 5
      });

      expect(ragResult.contextText).toContain('52 Days');
    });

    it('ranks sustained multi-day trials above 0-day trials in benchmark leaderboard', () => {
      const mixedDurationTrials = [
        {
          ID: 'zero_day_peak',
          FormulationName: 'FlashZero',
          Category: 'herbicide',
          Dosage: '35 ml/L',
          WeedSpecies: 'Cynodon dactylon',
          IsCompleted: true,
          FinalControlDuration: 0,
          EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 98 }])
        },
        {
          ID: 'sustained_winner',
          FormulationName: 'SustainedPro',
          Category: 'herbicide',
          Dosage: '25 ml/L',
          WeedSpecies: 'Cynodon dactylon',
          IsCompleted: true,
          FinalControlDuration: 28,
          EfficacyDataJSON: JSON.stringify([
            { daa: 0, controlPct: 0 },
            { daa: 7, controlPct: 92 },
            { daa: 28, controlPct: 92 }
          ])
        }
      ];

      const chunks = generateCategoryChunks({
        trials: mixedDurationTrials,
        formulations: [],
        ingredients: [],
        activeCategory: 'herbicide'
      });

      const benchmark = chunks.find(c => c.id === 'benchmark_leaderboard_herbicide');
      expect(benchmark).toBeDefined();
      const sustainedPos = benchmark.text.indexOf('SustainedPro');
      const zeroDayPos = benchmark.text.indexOf('FlashZero');
      expect(sustainedPos).toBeGreaterThan(-1);
      expect(zeroDayPos).toBeGreaterThan(-1);
      expect(sustainedPos).toBeLessThan(zeroDayPos);
      expect(benchmark.text).toContain('0d (single-day/baseline only)');
    });

    it('resolves slugified formulation focus params and trial IDs via findTrialByFocusParam', () => {
      const slugTrials = [
        {
          ID: 't-zero',
          FormulationName: 'Microweed alone',
          Category: 'herbicide',
          FinalControlDuration: 0,
          EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 90 }])
        },
        {
          ID: 't-sustained',
          FormulationName: 'Microweed alone',
          Category: 'herbicide',
          FinalControlDuration: 26,
          EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 26, controlPct: 95 }])
        }
      ];

      const bySlug = findTrialByFocusParam(slugTrials, 'microweed-alone', 'herbicide');
      expect(bySlug?.ID).toBe('t-sustained');

      const byId = findTrialByFocusParam(slugTrials, 't-zero', 'herbicide');
      expect(byId?.ID).toBe('t-zero');
    });

    it('finds the true longest-control 25ml/L winner across 550+ trials instead of only recent trials', async () => {
      const trials550 = Array.from({ length: 550 }, (_, idx) => ({
        ID: `recent_${idx}`,
        FormulationName: `RecentShort_${idx}`,
        Category: 'herbicide',
        Dosage: '25ml/L',
        WeedSpecies: 'Cynodon dactylon',
        IsCompleted: idx < 50,
        FinalControlDuration: idx % 4 + 1,
        EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 4, controlPct: 84 }])
      }));

      // Historical best buried at index 520 out of 551 trials
      trials550.splice(520, 0, {
        ID: 'historical_winner_25ml',
        FormulationName: 'BestOldWinner',
        Category: 'herbicide',
        Dosage: '25ml/L',
        WeedSpecies: 'Cynodon dactylon',
        IsCompleted: true,
        FinalControlDuration: 45,
        EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 45, controlPct: 96 }])
      });

      const ragResult = await retrieveRAGContext({
        query: 'SHOW ME BEST FORMULA WORKED AT 25ML/L AND MORE CONTROL DAYS',
        trials: trials550,
        formulations: [],
        ingredients: [],
        activeCategory: 'herbicide',
        topK: 20
      });

      expect(ragResult.contextText).toContain('FULL-DATABASE EXACT FILTER SCAN');
      expect(ragResult.contextText).toContain('BestOldWinner');
      expect(ragResult.contextText).toContain('45d');

      const toolCall = await detectAndExecuteAgronomicTool(
        'SHOW ME BEST FORMULA WORKED AT 25ML/L AND MORE CONTROL DAYS',
        { trials: trials550, formulations: [], activeCategory: 'herbicide' }
      );
      expect(toolCall?.toolName).toBe('query_database_aggregator');
      expect(toolCall?.result?.success).toBe(true);
      expect(toolCall?.result?.data?.formulationRankings?.[0]?.formulation).toBe('BestOldWinner');
      expect(toolCall?.result?.data?.topRows?.[0]?.duration).toBe(45);
    });

    it('never ranks low-efficacy failed plots (25%/56d or 0%/18d) above >=70% sustained winners', async () => {
      const trialsWithFailures = [
        {
          ID: 'fail_long_25pct',
          FormulationName: 'FailedLong25',
          Category: 'herbicide',
          Dosage: '25ml/L',
          WeedSpecies: 'Cynodon dactylon',
          IsCompleted: true,
          FinalControlDuration: 56,
          EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 56, controlPct: 25 }])
        },
        {
          ID: 'fail_zero_18d',
          FormulationName: 'FailedZero18',
          Category: 'herbicide',
          Dosage: '25ml/L',
          WeedSpecies: 'Cynodon dactylon',
          IsCompleted: true,
          FinalControlDuration: 18,
          EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 18, controlPct: 0 }])
        },
        {
          ID: 'true_winner_93pct',
          FormulationName: 'TrueWinner93',
          Category: 'herbicide',
          Dosage: '25ml/L',
          WeedSpecies: 'Cynodon dactylon',
          IsCompleted: true,
          FinalControlDuration: 17,
          EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 17, controlPct: 93 }])
        }
      ];

      const toolCall = await detectAndExecuteAgronomicTool(
        'SHOW ME BEST FORMULA WORKED AT 25ML/L AND MORE CONTROL DAYS',
        { trials: trialsWithFailures, formulations: [], activeCategory: 'herbicide' }
      );
      expect(toolCall?.result?.data?.formulationRankings?.[0]?.formulation).toBe('TrueWinner93');
      expect(toolCall?.result?.data?.topRows?.[0]?.treatment).toBe('TrueWinner93');

      const ragResult = await retrieveRAGContext({
        query: 'SHOW ME BEST FORMULA WORKED AT 25ML/L AND MORE CONTROL DAYS',
        trials: trialsWithFailures,
        formulations: [],
        ingredients: [],
        activeCategory: 'herbicide',
        topK: 14
      });
      const winnerIdx = ragResult.contextText.indexOf('TrueWinner93');
      const failIdx = ragResult.contextText.indexOf('FailedLong25');
      expect(winnerIdx).toBeGreaterThan(-1);
      expect(winnerIdx).toBeLessThan(failIdx);
    });

    it('enforces maxContextChars budget and supports includeFullScan: false deduplication', async () => {
      const ragNoScan = await retrieveRAGContext({
        query: 'Best formula at 25ml/L',
        trials: mockTrials,
        formulations: mockFormulations,
        ingredients: mockIngredients,
        activeCategory: 'herbicide',
        topK: 6,
        includeFullScan: false,
        maxContextChars: 3000
      });

      expect(ragNoScan.corpusHash).toBeDefined();
      expect(ragNoScan.contextText).not.toContain('FULL-DATABASE EXACT FILTER SCAN');
      expect(ragNoScan.contextText.length).toBeLessThanOrEqual(3200);
    });

    it('resolves misspelled botanical targets (CYNADON DECTLYLON) and surfaces <70% Best Available Bets', async () => {
      const subThresholdTrials = [
        {
          ID: 'ss_1_trial',
          FormulationName: 'SS 1',
          Category: 'herbicide',
          Dosage: '25ml/L',
          WeedSpecies: 'Cynodon dactylon',
          IsCompleted: true,
          FinalControlDuration: 14,
          EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 67 }])
        },
        {
          ID: 'ss_2_trial',
          FormulationName: 'SS 2',
          Category: 'herbicide',
          Dosage: '25ml/L',
          WeedSpecies: 'Cynodon dactylon',
          IsCompleted: true,
          FinalControlDuration: 10,
          EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 10, controlPct: 52 }])
        }
      ];

      const toolCall = await detectAndExecuteAgronomicTool(
        'SELECET THEBEST FORMULA WORKED ON CYNADON DECTLYLON',
        { trials: subThresholdTrials, formulations: [], activeCategory: 'herbicide' }
      );

      expect(toolCall?.toolName).toBe('query_database_aggregator');
      expect(toolCall?.result?.data?.hasEffectiveWinner).toBe(false);
      expect(toolCall?.result?.data?.querySummary).toContain('Best Available Bets');
      expect(toolCall?.result?.data?.formulationRankings?.[0]?.formulation).toBe('SS 1');

      const ragResult = await retrieveRAGContext({
        query: 'SELECET THEBEST FORMULA WORKED ON CYNADON DECTLYLON',
        trials: subThresholdTrials,
        formulations: [],
        ingredients: [],
        activeCategory: 'herbicide',
        topK: 10
      });
      expect(ragResult.contextText).toContain('BEST AVAILABLE BETS');
      expect(ragResult.contextText).toContain('SS 1');
    });
  });
});


