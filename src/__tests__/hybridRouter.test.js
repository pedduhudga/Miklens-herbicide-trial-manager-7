import { describe, it, expect, vi } from 'vitest';
import {
  GEMINI_TOOL_DECLARATIONS,
  MAX_CHAINED_TOOL_CALLS,
  validateAndSanitizeToolCall,
  isEmptyDatabaseQueryTool,
  routeWithHybridEngine,
} from '../services/ai/hybridRouter.js';

const SYNTHETIC_FORMULATIONS = [
  { ID: 'syn-f1', Name: 'SynthForm-A', Category: 'herbicide', Dosage: '10 ml/L', IngredientsJSON: '[]' },
  { ID: 'syn-f2', Name: 'SynthForm-B', Category: 'herbicide', Dosage: '20 ml/L', IngredientsJSON: '[]' },
  { ID: 'syn-f3', Name: 'SynthFungi-1', Category: 'fungicide', Dosage: '5 ml/L', IngredientsJSON: '[]' },
];

const SYNTHETIC_TRIALS = [
  {
    ID: 'syn-t1',
    Category: 'herbicide',
    FormulationName: 'SynthForm-A',
    FormulationID: 'syn-f1',
    WeedSpecies: 'TestWeed',
    Crop: 'TestCrop',
    Dosage: '10 ml/L',
    FinalEfficacy: 85,
    FinalControlDuration: 18,
    IsCompleted: true,
    EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 85 }]),
  },
  {
    ID: 'syn-t2',
    Category: 'herbicide',
    FormulationName: 'SynthForm-B',
    FormulationID: 'syn-f2',
    WeedSpecies: 'TestWeed',
    Crop: 'TestCrop',
    Dosage: '20 ml/L',
    FinalEfficacy: 78,
    FinalControlDuration: 14,
    IsCompleted: true,
    EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 78 }]),
  },
  {
    ID: 'syn-t3',
    Category: 'fungicide',
    FormulationName: 'SynthFungi-1',
    FormulationID: 'syn-f3',
    DiseaseTarget: 'TestDisease',
    Crop: 'TestCrop',
    Dosage: '5 ml/L',
    FinalEfficacy: 90,
    FinalControlDuration: 20,
    IsCompleted: true,
    EfficacyDataJSON: JSON.stringify([{ daa: 0, controlPct: 0 }, { daa: 14, controlPct: 90 }]),
  },
];

describe('Phase 15 — Hybrid Agronomic Router', () => {
  it('exposes strictly typed Gemini functionDeclarations with no duplicate names', () => {
    const names = GEMINI_TOOL_DECLARATIONS.map(d => d.name);
    expect(names.length).toBeGreaterThanOrEqual(8);
    expect(new Set(names).size).toBe(names.length);
    for (const decl of GEMINI_TOOL_DECLARATIONS) {
      expect(decl.description.length).toBeGreaterThan(10);
      expect(decl.parameters.type).toBe('OBJECT');
    }
  });

  it('sanitizes tool args, strips unknown keys, coerces numbers, and enforces activeCategory', () => {
    const sanitized = validateAndSanitizeToolCall(
      {
        name: 'optimize_formulation_for_target',
        args: {
          formulaName: '  SynthForm-A  ',
          targetDosage: '15 ml/L',
          targetUnit: 'ml/L',
          category: 'pesticide', // injected cross-category key MUST be stripped
          unknownEvilField: 'drop_table',
        },
      },
      'herbicide'
    );
    expect(sanitized).toEqual({
      name: 'optimize_formulation_for_target',
      args: { formulaName: 'SynthForm-A', targetDosage: 15, targetUnit: 'ml/L' },
      activeCategory: 'herbicide',
    });

    // Rejects unknown tool name
    expect(validateAndSanitizeToolCall({ name: 'delete_everything', args: {} }, 'herbicide')).toBeNull();
    // Rejects missing required argument
    expect(validateAndSanitizeToolCall({ name: 'optimize_formulation_for_target', args: {} }, 'herbicide')).toBeNull();
    // Normalizes unknown category safely to herbicide
    expect(validateAndSanitizeToolCall({ name: 'audit_trial_doctor', args: {} }, 'invalid_cat').activeCategory).toBe('herbicide');
  });

  it('routes clear queries through Tier 1 (Fast Local) with 0 Gemini calls', async () => {
    const mockGemini = vi.fn();
    const res = await routeWithHybridEngine({
      query: 'Compare SynthForm-A vs SynthForm-B',
      activeCategory: 'herbicide',
      trials: SYNTHETIC_TRIALS,
      formulations: SYNTHETIC_FORMULATIONS,
      callGeminiFn: mockGemini,
    });
    expect(res.route).toBe('fast_local');
    expect(res.routeLabel).toBe('Fast Local');
    expect(res.geminiCalls).toBe(0);
    expect(mockGemini).not.toHaveBeenCalled();
  });

  it('triggers Tier 2 (Gemini Function Calling) on ambiguous paraphrases and enforces activeCategory', async () => {
    const mockGemini = vi.fn().mockResolvedValue({
      functionCalls: [
        {
          name: 'cross_trial_intelligence',
          args: {
            category: 'herbicide', // cross-category injection attempt while activeCategory is fungicide
            scope: 'persistence',
          },
        },
      ],
    });

    const res = await routeWithHybridEngine({
      query: 'Give me a birds-eye sanity check on recurring patterns across our field work',
      activeCategory: 'fungicide',
      trials: SYNTHETIC_TRIALS,
      formulations: SYNTHETIC_FORMULATIONS,
      callGeminiFn: mockGemini,
    });

    expect(mockGemini).toHaveBeenCalledTimes(1);
    expect(res.route).toBe('function_call');
    expect(res.routeLabel).toBe('Function Call');
    expect(res.geminiCalls).toBe(1);
    expect(res.toolCallsCount).toBe(1);
    expect(res.executedTool?.toolName).toBe('cross_trial_intelligence');
    expect(res.executedTool?.result?.success).toBe(true);
    // Strict category isolation check: only the 1 fungicide trial may be analyzed
    const serialized = JSON.stringify(res.executedTool?.result?.data || {});
    expect(serialized).not.toContain('SynthForm-A');
    expect(serialized).not.toContain('SynthForm-B');
  });

  it('chains multiple Tier 2 tool calls into multi_tool_bundle and enforces MAX_CHAINED_TOOL_CALLS', async () => {
    const mockGemini = vi.fn().mockResolvedValue({
      functionCalls: [
        { name: 'cross_trial_intelligence', args: {} },
        { name: 'design_experiment_protocol', args: { target: 'TestWeed' } },
        { name: 'audit_trial_doctor', args: {} },
        { name: 'query_database_aggregator', args: { target: 'TestWeed' } }, // 4th call must be capped
      ],
    });

    const res = await routeWithHybridEngine({
      query: 'Help me untangle everything happening in our seasonal program',
      activeCategory: 'herbicide',
      trials: SYNTHETIC_TRIALS,
      formulations: SYNTHETIC_FORMULATIONS,
      callGeminiFn: mockGemini,
    });

    expect(res.route).toBe('function_call');
    expect(res.toolCallsCount).toBeLessThanOrEqual(MAX_CHAINED_TOOL_CALLS);
    expect(res.executedTool?.toolName).toBe('multi_tool_bundle');
    expect(res.executedTool?.result?.artifact?.artifactType).toBe('multi_tool_bundle');
    expect(res.executedTool?.result?.artifact?.steps.length).toBeLessThanOrEqual(MAX_CHAINED_TOOL_CALLS);
  });

  it('falls back gracefully to Tier 3 on invalid tool name, malformed args, timeout, or 429/503', async () => {
    // 1. Invalid tool name + malformed args
    const invalidRes = await routeWithHybridEngine({
      query: 'Tell me something broad about field resilience',
      activeCategory: 'herbicide',
      trials: SYNTHETIC_TRIALS,
      formulations: SYNTHETIC_FORMULATIONS,
      callGeminiFn: vi.fn().mockResolvedValue({
        functionCalls: [
          { name: 'nonexistent_tool', args: 'not_an_object' },
          { name: 'optimize_formulation_for_target', args: {} },
        ],
      }),
    });
    expect(invalidRes.route).toBe('rag_fallback');
    expect(invalidRes.routeLabel).toBe('RAG Fallback');
    expect(invalidRes.executedTool).toBeNull();

    // 2. 503 Service Unavailable
    const err503Res = await routeWithHybridEngine({
      query: 'Tell me something broad about field resilience',
      activeCategory: 'herbicide',
      trials: SYNTHETIC_TRIALS,
      formulations: SYNTHETIC_FORMULATIONS,
      callGeminiFn: vi.fn().mockRejectedValue(new Error('503 Service Unavailable')),
    });
    expect(err503Res.route).toBe('rag_fallback');
    expect(err503Res.executedTool).toBeNull();

    // 3. 429 Quota Exceeded
    const err429Res = await routeWithHybridEngine({
      query: 'Tell me something broad about field resilience',
      activeCategory: 'herbicide',
      trials: SYNTHETIC_TRIALS,
      formulations: SYNTHETIC_FORMULATIONS,
      callGeminiFn: vi.fn().mockRejectedValue(new Error('429 QUOTA_EXCEEDED')),
    });
    expect(err429Res.route).toBe('rag_fallback');
    expect(err429Res.executedTool).toBeNull();

    // 4. Local-only mode skips Gemini entirely
    const localMock = vi.fn();
    const localRes = await routeWithHybridEngine({
      query: 'Tell me something broad about field resilience',
      activeCategory: 'herbicide',
      trials: SYNTHETIC_TRIALS,
      formulations: SYNTHETIC_FORMULATIONS,
      localOnly: true,
      callGeminiFn: localMock,
    });
    expect(localRes.route).toBe('rag_fallback');
    expect(localRes.geminiCalls).toBe(0);
    expect(localMock).not.toHaveBeenCalled();
  });

  it('Hotfix: portfolio query stays Fast Local, while cost-leak and weather-pattern paraphrases escalate past empty DB queries', async () => {
    // 1. Clear portfolio query -> Fast Local (0 Gemini calls)
    const mockPortfolioGemini = vi.fn();
    const portfolioRes = await routeWithHybridEngine({
      query: 'Which of my herbicide formulations are closest to working at 25 ml/L?',
      activeCategory: 'herbicide',
      trials: SYNTHETIC_TRIALS,
      formulations: SYNTHETIC_FORMULATIONS,
      callGeminiFn: mockPortfolioGemini,
    });
    expect(portfolioRes.route).toBe('fast_local');
    expect(portfolioRes.routeLabel).toBe('Fast Local');
    expect(portfolioRes.geminiCalls).toBe(0);
    expect(mockPortfolioGemini).not.toHaveBeenCalled();

    // 2. Paraphrased cost-leak / re-test query -> escalates to Tier 2 (Function Call)
    const mockCostGemini = vi.fn().mockResolvedValue({
      functionCalls: [{ name: 'analyze_formulation_portfolio', args: { targetDosage: 25, targetUnit: 'ml/L' } }],
    });
    const costRes = await routeWithHybridEngine({
      query: "what's leaking money across my formulas around 25 ml per litre and give me a plan to re-test my weakest formula?",
      activeCategory: 'herbicide',
      trials: SYNTHETIC_TRIALS,
      formulations: SYNTHETIC_FORMULATIONS,
      callGeminiFn: mockCostGemini,
    });
    expect(mockCostGemini).toHaveBeenCalledTimes(1);
    expect(costRes.route).toBe('function_call');
    expect(costRes.routeLabel).toBe('Function Call');
    expect(costRes.executedTool?.toolName).toBe('analyze_formulation_portfolio');

    // 3. Open-ended weather pattern query -> NEVER returns an empty 0-row Full-Database Query table
    const mockWeatherGemini = vi.fn().mockResolvedValue({ functionCalls: [] });
    const weatherRes = await routeWithHybridEngine({
      query: 'what weather patterns stand out in our recent trials?',
      activeCategory: 'herbicide',
      trials: SYNTHETIC_TRIALS,
      formulations: SYNTHETIC_FORMULATIONS,
      callGeminiFn: mockWeatherGemini,
    });
    expect(mockWeatherGemini).toHaveBeenCalledTimes(1);
    expect(weatherRes.route).toBe('rag_fallback');
    expect(weatherRes.routeLabel).toBe('RAG Fallback');
    expect(weatherRes.executedTool).toBeNull();

    // 4. Empty DB query detector catches 0-row data_table artifacts
    expect(isEmptyDatabaseQueryTool({
      toolName: 'query_database_aggregator',
      result: { success: true, data: { totalMatching: 0, topRows: [] }, artifact: { artifactType: 'data_table', rows: [], totalCount: 0 } },
    })).toBe(true);
    expect(isEmptyDatabaseQueryTool({
      toolName: 'query_database_aggregator',
      result: { success: true, data: { totalMatching: 2, topRows: [{}, {}] }, artifact: { artifactType: 'data_table', rows: [{}, {}], totalCount: 2 } },
    })).toBe(false);
  });
});
