// src/services/ai/hybridRouter.js
// Phase 15 — Hybrid Agronomic Router
// Tier 1: Fast Deterministic Local Path (0ms, 0 API tokens)
// Tier 2: Native Gemini Function Calling Fallback (only when Tier 1 is ambiguous/GENERAL_RESEARCH)
// Tier 3: Graceful RAG Fallback (never throws, never drops a query or blanks a reply)

import { routeAgronomicQuery, RESEARCH_INTENTS } from './queryRouter.js';
import { designExperimentProtocol } from './experimentDesigner.js';
import { analyzeCrossTrialPatterns } from './crossTrialIntelligence.js';
import { _callGeminiApiWithRetries, getActiveApiModel } from '../ai.js';
import { DEFAULT_GEMINI_MODEL } from '../../utils/aiConstants.js';
import { logger } from '../../utils/logger.js';

export const VALID_CATEGORIES = new Set([
  'herbicide',
  'fungicide',
  'pesticide',
  'nutrition',
  'biostimulant',
]);

export const MAX_CHAINED_TOOL_CALLS = 3;
export const TIER2_TIMEOUT_MS = 6000;

/**
 * Normalizes and strictly enforces an allowed agronomic category.
 */
function normalizeCategory(cat) {
  const lower = String(cat || 'herbicide').trim().toLowerCase();
  return VALID_CATEGORIES.has(lower) ? lower : 'herbicide';
}

/**
 * Strictly typed Gemini functionDeclarations mirroring verified local executors.
 */
export const GEMINI_TOOL_DECLARATIONS = [
  {
    name: 'analyze_formulation_portfolio',
    description: 'Ranks and benchmarks all formulations in the active category portfolio, including efficacy, cost, and target-dosage fit.',
    parameters: {
      type: 'OBJECT',
      properties: {
        targetDosage: { type: 'NUMBER', description: 'Optional target dosage numeric value to evaluate against.' },
        targetUnit: { type: 'STRING', description: 'Optional dosage unit (e.g. ml/L, g/L, L/ha, kg/ha).' },
      },
    },
  },
  {
    name: 'optimize_formulation_for_target',
    description: 'Optimizes a named formulation for cost-dosage efficiency, ED90 reduction, or target fit.',
    parameters: {
      type: 'OBJECT',
      properties: {
        formulaName: { type: 'STRING', description: 'Name or code of the formulation to optimize.' },
        targetDosage: { type: 'NUMBER', description: 'Target dosage numeric value.' },
        targetUnit: { type: 'STRING', description: 'Dosage unit (e.g. ml/L, g/L, L/ha).' },
      },
      required: ['formulaName'],
    },
  },
  {
    name: 'query_database_aggregator',
    description: 'Searches, filters, and ranks field plot trials by target, formulation, dosage, crop, location, or minimum efficacy.',
    parameters: {
      type: 'OBJECT',
      properties: {
        target: { type: 'STRING', description: 'Target weed, disease, pest, nutrient, or trait.' },
        formulation: { type: 'STRING', description: 'Optional formulation name filter.' },
        dosage: { type: 'STRING', description: 'Optional dosage filter string.' },
        crop: { type: 'STRING', description: 'Optional crop filter.' },
        location: { type: 'STRING', description: 'Optional location filter.' },
        minEfficacy: { type: 'NUMBER', description: 'Minimum efficacy percentage filter (0-100).' },
      },
    },
  },
  {
    name: 'head_to_head_benchmark',
    description: 'Compares two formulations head-to-head on efficacy, control duration, and consistency.',
    parameters: {
      type: 'OBJECT',
      properties: {
        formulaA: { type: 'STRING', description: 'First formulation name.' },
        formulaB: { type: 'STRING', description: 'Second formulation name.' },
        target: { type: 'STRING', description: 'Optional target species filter.' },
      },
    },
  },
  {
    name: 'run_anova',
    description: 'Runs One-Way ANOVA statistical variance analysis across trials for a target or design.',
    parameters: {
      type: 'OBJECT',
      properties: {
        target: { type: 'STRING', description: 'Optional target species filter.' },
        metric: { type: 'STRING', description: 'Metric key to analyze (default controlPct).' },
        design: { type: 'STRING', description: 'Experimental design (e.g. RCBD, CRD).' },
      },
    },
  },
  {
    name: 'design_experiment_protocol',
    description: 'Designs a structured RCBD experimental protocol with treatments, controls, replications, and observation schedule.',
    parameters: {
      type: 'OBJECT',
      properties: {
        target: { type: 'STRING', description: 'Target species or objective.' },
        dosage: { type: 'STRING', description: 'Proposed dosage rate if specified.' },
      },
    },
  },
  {
    name: 'diagnose_trial_variance',
    description: 'Performs root-cause diagnosis for poor efficacy, regrowth, weather wash-off, or inconsistent trial outcomes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        formulation: { type: 'STRING', description: 'Optional formulation name to diagnose.' },
        target: { type: 'STRING', description: 'Optional target species to diagnose.' },
      },
    },
  },
  {
    name: 'cross_trial_intelligence',
    description: 'Aggregates cross-trial patterns across the active category (repeated failures, persistence gaps, incomplete records).',
    parameters: {
      type: 'OBJECT',
      properties: {
        scope: { type: 'STRING', description: 'Optional focus scope such as persistence, locations, or completeness.' },
      },
    },
  },
  {
    name: 'check_spray_window',
    description: 'Checks weather conditions, Delta-T, rainfastness risk, and optimal application window.',
    parameters: {
      type: 'OBJECT',
      properties: {
        location: { type: 'STRING', description: 'Optional location or field station name.' },
        targetDate: { type: 'STRING', description: 'Optional ISO target date (YYYY-MM-DD).' },
      },
    },
  },
  {
    name: 'audit_trial_doctor',
    description: 'Audits field plot trials for anomalies, missing observations, timeline inconsistencies, and data quality issues.',
    parameters: {
      type: 'OBJECT',
      properties: {
        scope: { type: 'STRING', description: 'Optional audit scope.' },
      },
    },
  },
  {
    name: 'dose_response_simulator',
    description: 'Simulates dose-response curves and estimates ED50/ED90 values for a formulation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        formulaName: { type: 'STRING', description: 'Formulation name to analyze.' },
        target: { type: 'STRING', description: 'Optional target species.' },
      },
    },
  },
];

// Explicit per-tool schema allow-list for validation & unknown-key stripping
const TOOL_PARAM_SCHEMAS = {
  analyze_formulation_portfolio: {
    targetDosage: 'number',
    targetUnit: 'string',
  },
  optimize_formulation_for_target: {
    formulaName: { type: 'string', required: true },
    targetDosage: 'number',
    targetUnit: 'string',
  },
  query_database_aggregator: {
    target: 'string',
    formulation: 'string',
    dosage: 'string',
    crop: 'string',
    location: 'string',
    minEfficacy: 'number',
  },
  head_to_head_benchmark: {
    formulaA: 'string',
    formulaB: 'string',
    target: 'string',
  },
  run_anova: {
    target: 'string',
    metric: 'string',
    design: 'string',
  },
  design_experiment_protocol: {
    target: 'string',
    dosage: 'string',
  },
  diagnose_trial_variance: {
    formulation: 'string',
    target: 'string',
  },
  cross_trial_intelligence: {
    scope: 'string',
  },
  check_spray_window: {
    location: 'string',
    targetDate: 'string',
  },
  audit_trial_doctor: {
    scope: 'string',
  },
  dose_response_simulator: {
    formulaName: 'string',
    target: 'string',
  },
};

/**
 * Validates and sanitizes a raw Gemini functionCall object.
 * - Rejects unknown tool names.
 * - Strips unknown keys (including any injected `category` / `Category`).
 * - Safely coerces numeric arguments and checks required fields.
 * - Always stamps the trusted `activeCategory`.
 */
export function validateAndSanitizeToolCall(rawCall, activeCategory = 'herbicide') {
  const safeCat = normalizeCategory(activeCategory);
  if (!rawCall || typeof rawCall !== 'object') return null;

  const toolName = String(rawCall.name || '').trim();
  const schema = TOOL_PARAM_SCHEMAS[toolName];
  if (!schema) return null;

  const rawArgs = (rawCall.args && typeof rawCall.args === 'object' && !Array.isArray(rawCall.args))
    ? rawCall.args
    : {};
  const cleanArgs = {};

  for (const [key, spec] of Object.entries(schema)) {
    const expectedType = typeof spec === 'string' ? spec : spec.type;
    const isRequired = typeof spec === 'object' && Boolean(spec.required);
    const val = rawArgs[key];

    if (val === undefined || val === null || val === '') {
      if (isRequired) return null;
      continue;
    }

    if (expectedType === 'number') {
      const num = typeof val === 'number' ? val : Number(String(val).replace(/[^\d.-]/g, ''));
      if (!Number.isFinite(num)) {
        if (isRequired) return null;
        continue;
      }
      cleanArgs[key] = num;
    } else if (expectedType === 'string') {
      const str = String(val).trim();
      if (!str) {
        if (isRequired) return null;
        continue;
      }
      cleanArgs[key] = str.slice(0, 200);
    }
  }

  return {
    name: toolName,
    args: cleanArgs,
    activeCategory: safeCat,
  };
}

/**
 * Extracts functionCall objects from a Gemini generateContent response.
 */
function extractFunctionCallsFromResponse(response) {
  if (!response || typeof response !== 'object') return [];
  if (Array.isArray(response.functionCalls) && response.functionCalls.length > 0) {
    return response.functionCalls;
  }
  const parts = response?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return [];
  return parts
    .filter(p => p && p.functionCall && typeof p.functionCall === 'object')
    .map(p => p.functionCall);
}

/**
 * Executes a single validated tool call via the verified local executors in aiTools.js.
 */
export async function executeValidatedToolCall(validatedCall, context = {}, rawQuery = '') {
  const safeCat = normalizeCategory(validatedCall?.activeCategory || context?.activeCategory);
  const isolatedContext = { ...context, activeCategory: safeCat };
  const args = validatedCall?.args || {};

  // Dynamic import avoids circular dependency with aiTools.js
  const aiTools = await import('../aiTools.js');

  switch (validatedCall.name) {
    case 'analyze_formulation_portfolio':
      return {
        toolName: validatedCall.name,
        result: await aiTools.toolAnalyzeFormulationPortfolio(
          {
            targetDosage: args.targetDosage,
            targetUnit: args.targetUnit,
          },
          isolatedContext
        ),
      };

    case 'optimize_formulation_for_target':
      return {
        toolName: validatedCall.name,
        result: await aiTools.toolOptimizeFormulationForTarget(
          {
            formulaName: args.formulaName,
            rawQuery,
            targetDosage: args.targetDosage,
            targetUnit: args.targetUnit,
          },
          isolatedContext
        ),
      };

    case 'query_database_aggregator':
      return {
        toolName: validatedCall.name,
        result: await aiTools.toolQueryDatabaseAggregator(
          {
            target: args.target || '',
            formulation: args.formulation || '',
            dosage: args.dosage || '',
            crop: args.crop || '',
            location: args.location || '',
            minEfficacy: args.minEfficacy,
            rawQuery,
          },
          isolatedContext
        ),
      };

    case 'head_to_head_benchmark':
      return {
        toolName: validatedCall.name,
        result: await aiTools.toolHeadToHeadBenchmark(
          {
            formulaA: args.formulaA || null,
            formulaB: args.formulaB || null,
            target: args.target || '',
          },
          isolatedContext
        ),
      };

    case 'run_anova':
      return {
        toolName: validatedCall.name,
        result: await aiTools.toolRunAnova(
          {
            target: args.target || '',
            metric: args.metric || 'controlPct',
            design: args.design || 'RCBD',
          },
          isolatedContext
        ),
      };

    case 'design_experiment_protocol':
      return {
        toolName: 'experiment_designer',
        result: designExperimentProtocol({
          query: rawQuery,
          formulations: isolatedContext.formulations || [],
          target: args.target || null,
          dosage: args.dosage || null,
          activeCategory: safeCat,
        }),
      };

    case 'diagnose_trial_variance':
      return {
        toolName: validatedCall.name,
        result: await aiTools.toolDiagnoseTrialVariance(
          {
            formulation: args.formulation || null,
            target: args.target || null,
          },
          isolatedContext
        ),
      };

    case 'cross_trial_intelligence': {
      const crossData = analyzeCrossTrialPatterns({
        trials: isolatedContext.trials || [],
        formulations: isolatedContext.formulations || [],
        activeCategory: safeCat,
      });
      return {
        toolName: validatedCall.name,
        result: {
          success: true,
          data: crossData,
          artifact: {
            artifactType: 'cross_trial_intelligence',
            ...crossData,
          },
        },
      };
    }

    case 'check_spray_window':
      return {
        toolName: validatedCall.name,
        result: await aiTools.toolCheckSprayWindow(
          {
            location: args.location || '',
            targetDate: args.targetDate || null,
          },
          isolatedContext
        ),
      };

    case 'audit_trial_doctor':
      return {
        toolName: validatedCall.name,
        result: await aiTools.toolAuditTrialDoctor({}, isolatedContext),
      };

    case 'dose_response_simulator':
      return {
        toolName: validatedCall.name,
        result: await aiTools.toolDoseResponseSimulator(
          {
            formulaName: args.formulaName || '',
            target: args.target || '',
          },
          isolatedContext
        ),
      };

    default:
      return null;
  }
}

/**
 * Default bounded Gemini function-calling invocation (Tier 2).
 */
async function invokeGeminiFunctionCalling({
  query,
  activeCategory,
  history = [],
  getAppState,
  timeoutMs = TIER2_TIMEOUT_MS,
  signal = null,
}) {
  const safeCat = normalizeCategory(activeCategory);
  if (signal?.aborted) {
    throw new Error('HYBRID_ROUTER_ABORTED');
  }

  const activeModel = (typeof getAppState === 'function' ? getActiveApiModel(getAppState) : null) || DEFAULT_GEMINI_MODEL;
  // Prefer fast high-quota default if user is on an overloaded model
  const routingModel = /3\.6|3\.8/i.test(activeModel) ? DEFAULT_GEMINI_MODEL : activeModel;

  const recentContext = (Array.isArray(history) ? history.slice(-4) : [])
    .map(m => `${m?.role === 'user' ? 'User' : 'Assistant'}: ${String(m?.content || '').slice(0, 220)}`)
    .filter(Boolean)
    .join('\n');

  const promptText = [
    `Active agronomic category: ${safeCat.toUpperCase()} (strict isolation).`,
    recentContext ? `Recent conversation:\n${recentContext}` : '',
    `User query: ${query}`,
    `If a declared tool directly answers this query, call the minimal set of tools (at most ${MAX_CHAINED_TOOL_CALLS}). Otherwise do not call any tool.`,
  ].filter(Boolean).join('\n\n');

  let timerId = null;
  try {
    const response = await Promise.race([
      _callGeminiApiWithRetries(async (genAI) => {
        return genAI.models.generateContent({
          model: routingModel,
          contents: [{ role: 'user', parts: [{ text: promptText }] }],
          config: {
            tools: [{ functionDeclarations: GEMINI_TOOL_DECLARATIONS }],
            toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
          },
        });
      }, getAppState),
      new Promise((_, reject) => {
        timerId = setTimeout(() => reject(new Error(`Hybrid Tier 2 timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
    return response;
  } finally {
    if (timerId) clearTimeout(timerId);
  }
}

/**
 * Detects an empty 0-row database query tool result so it never hijacks
 * Tier 1 or renders a useless "0 verified record(s)" table above prose.
 */
export function isEmptyDatabaseQueryTool(executedTool) {
  if (!executedTool || !executedTool.result) return false;
  const toolName = String(executedTool.toolName || '').toLowerCase();
  const art = executedTool.result.artifact;
  const artType = String(art?.artifactType || '').toLowerCase();
  const isDbQuery =
    toolName === 'query_database_aggregator' ||
    toolName === 'database_query' ||
    artType === 'data_table' ||
    artType === 'database_query';
  if (!isDbQuery) return false;

  const data = executedTool.result.data || {};
  const totalMatching = data.totalMatching ?? art?.totalCount ?? null;
  const rowsLen = Array.isArray(data.topRows)
    ? data.topRows.length
    : Array.isArray(art?.rows)
    ? art.rows.length
    : 0;
  return (totalMatching === 0) || (rowsLen === 0);
}

/**
 * Identifies broad/analytical paraphrases where a generic DATABASE_QUERY
 * regex match (triggered by words like "trials" or a bare dosage) should
 * escalate to Tier 2 function calling or Tier 3 RAG instead of locking Fast Local.
 */
function isBroadAnalyticalQuery(query = '') {
  return /\b(weather\s+patterns?|stand\s+out|leaking\s+money|cost\s+leak|wasting\s+(?:money|budget)|re-?test|weakest\s+formula|action\s+plan|trends?\s+across)\b/i.test(String(query || ''));
}

/**
 * Main Phase 15 Hybrid Agronomic Router:
 *   Tier 1: Fast Deterministic Local Path (0ms, 0 API tokens)
 *   Tier 2: Native Gemini Function Calling Fallback (only for ambiguous/GENERAL_RESEARCH queries)
 *   Tier 3: Graceful RAG Fallback (never throws, never drops a query)
 */
export async function routeWithHybridEngine({
  query = '',
  activeCategory = 'herbicide',
  trials = [],
  formulations = [],
  projects = [],
  ingredients = [],
  history = [],
  context = null,
  getAppState = null,
  signal = null,
  localOnly = false,
  timeoutMs = TIER2_TIMEOUT_MS,
  callGeminiFn = null,
} = {}) {
  const safeCat = normalizeCategory(activeCategory);
  const q = String(query || '').trim();
  const toolContext = context
    ? { ...context, activeCategory: safeCat }
    : { trials, formulations, projects, ingredients, activeCategory: safeCat };

  // ── Tier 1: Fast Deterministic Local Path ──────────────────────────────────
  const routedQuery = routeAgronomicQuery(q, toolContext);
  let executedTool = null;

  try {
    const aiTools = await import('../aiTools.js');
    executedTool = await aiTools.detectAndExecuteAgronomicTool(q, toolContext);
  } catch (tier1Err) {
    logger.warn('[HybridRouter] Tier 1 tool execution warning:', tier1Err?.message || tier1Err);
  }

  // Never let an empty 0-row DB query hijack Tier 1 or emit a blank table card
  const isEmptyDb = isEmptyDatabaseQueryTool(executedTool);
  if (isEmptyDb) {
    executedTool = null;
  }

  const isGenericDbIntent = routedQuery.intent === RESEARCH_INTENTS.DATABASE_QUERY;
  const isBroadQuery = isBroadAnalyticalQuery(q);
  const isNonDbToolMatch = Boolean(executedTool?.result?.success) && !isBroadQuery;
  const isNonDbHighConfidenceIntent =
    routedQuery.intent !== RESEARCH_INTENTS.GENERAL_RESEARCH &&
    !isGenericDbIntent &&
    !isBroadQuery;

  // For broad analytical paraphrases (e.g. "weather patterns", "cost leaks", "re-test weakest formula"),
  // discard a naive DB table match so Tier 2 / Tier 3 answers the actual question.
  if (isBroadQuery && executedTool) {
    const tn = String(executedTool.toolName || '').toLowerCase();
    if (tn === 'query_database_aggregator' || tn === 'database_query') {
      executedTool = null;
    }
  }

  const tier1HighConfidence =
    (Boolean(executedTool?.result?.success) && !isBroadQuery) ||
    isNonDbToolMatch ||
    isNonDbHighConfidenceIntent;

  if (tier1HighConfidence) {
    return {
      route: 'fast_local',
      routeLabel: 'Fast Local',
      routedQuery,
      executedTool,
      toolCallsCount: executedTool ? 1 : 0,
      geminiCalls: 0,
    };
  }

  // Skip Tier 2 in local-only/offline mode or empty queries
  if (localOnly || !q || signal?.aborted) {
    return {
      route: 'rag_fallback',
      routeLabel: 'RAG Fallback',
      routedQuery,
      executedTool: null,
      toolCallsCount: 0,
      geminiCalls: 0,
    };
  }

  // ── Tier 2: Native Gemini Function Calling Fallback ────────────────────────
  try {
    const invokeFn = typeof callGeminiFn === 'function' ? callGeminiFn : invokeGeminiFunctionCalling;
    const response = await invokeFn({
      query: q,
      activeCategory: safeCat,
      history,
      getAppState,
      timeoutMs,
      signal,
    });

    const rawCalls = extractFunctionCallsFromResponse(response);
    const validCalls = rawCalls
      .map(c => validateAndSanitizeToolCall(c, safeCat))
      .filter(Boolean)
      .slice(0, MAX_CHAINED_TOOL_CALLS);

    if (validCalls.length === 0) {
      return {
        route: 'rag_fallback',
        routeLabel: 'RAG Fallback',
        routedQuery,
        executedTool: null,
        toolCallsCount: 0,
        geminiCalls: 1,
      };
    }

    const executedSteps = [];
    for (const call of validCalls) {
      try {
        const res = await executeValidatedToolCall(call, toolContext, q);
        if (res?.result?.success && !isEmptyDatabaseQueryTool(res)) {
          executedSteps.push({
            stepNumber: executedSteps.length + 1,
            toolName: res.toolName,
            label: res.toolName.replace(/_/g, ' '),
            summary: res.result.data?.summary || res.result.data?.querySummary || `${res.toolName} completed.`,
            artifact: res.result.artifact || null,
            data: res.result.data || {},
            rawResult: res,
          });
        }
      } catch (execErr) {
        logger.warn(`[HybridRouter] Tier 2 tool "${call.name}" failed:`, execErr?.message || execErr);
      }
    }

    if (executedSteps.length === 0) {
      return {
        route: 'rag_fallback',
        routeLabel: 'RAG Fallback',
        routedQuery,
        executedTool: null,
        toolCallsCount: 0,
        geminiCalls: 1,
      };
    }

    if (executedSteps.length === 1) {
      return {
        route: 'function_call',
        routeLabel: 'Function Call',
        routedQuery,
        executedTool: executedSteps[0].rawResult,
        toolCallsCount: 1,
        geminiCalls: 1,
      };
    }

    // Bundle 2–3 chained calls into existing `multi_tool_bundle` artifact shape
    const bundledTool = {
      toolName: 'multi_tool_bundle',
      result: {
        success: true,
        data: {
          stepCount: executedSteps.length,
          steps: executedSteps.map(s => ({
            stepNumber: s.stepNumber,
            toolName: s.toolName,
            label: s.label,
            summary: s.summary,
          })),
          summary: `Completed ${executedSteps.length}-step ${safeCat} analysis via Gemini Function Calling.`,
        },
        artifact: {
          artifactType: 'multi_tool_bundle',
          title: `Multi-Step ${safeCat.toUpperCase()} Analysis (${executedSteps.length} tools)`,
          category: safeCat,
          steps: executedSteps.map(s => ({
            stepNumber: s.stepNumber,
            toolName: s.toolName,
            label: s.label,
            summary: s.summary,
            artifact: s.artifact,
            data: s.data,
          })),
        },
      },
    };

    return {
      route: 'function_call',
      routeLabel: 'Function Call',
      routedQuery,
      executedTool: bundledTool,
      toolCallsCount: executedSteps.length,
      geminiCalls: 1,
    };
  } catch (tier2Err) {
    // ── Tier 3: Graceful Fallback (never throws, never blanks reply) ─────────
    logger.warn('[HybridRouter] Tier 2 fell back to Tier 3 RAG:', tier2Err?.message || tier2Err);
    return {
      route: 'rag_fallback',
      routeLabel: 'RAG Fallback',
      routedQuery,
      executedTool: null,
      toolCallsCount: 0,
      geminiCalls: 1,
      fallbackReason: tier2Err?.message || 'function_calling_unavailable',
    };
  }
}
