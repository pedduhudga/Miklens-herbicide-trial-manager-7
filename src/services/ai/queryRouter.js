// src/services/ai/queryRouter.js
// Intelligent Agronomic Query Router
// Classifies research intent, extracts category/target/dosage/formulation constraints,
// and determines which specialist engine should handle the request.

import { findFuzzyEntityInQuery, KNOWN_AGRONOMIC_TARGETS } from '../rag/ragHybridSearch.js';

export const RESEARCH_INTENTS = {
  ROOT_CAUSE_DIAGNOSIS: 'ROOT_CAUSE_DIAGNOSIS',
  EXPERIMENT_DESIGN: 'EXPERIMENT_DESIGN',
  CROSS_TRIAL_INTELLIGENCE: 'CROSS_TRIAL_INTELLIGENCE',
  FORMULATION_INTELLIGENCE: 'FORMULATION_INTELLIGENCE',
  COMPARISON: 'COMPARISON',
  ANOVA: 'ANOVA',
  SPRAY_WINDOW: 'SPRAY_WINDOW',
  TRIAL_DOCTOR: 'TRIAL_DOCTOR',
  DATABASE_QUERY: 'DATABASE_QUERY',
  GENERAL_RESEARCH: 'GENERAL_RESEARCH'
};

const ROUTER_FORM_STOPWORDS = new Set([
  'control', 'utc', 'check', 'untreated', 'untreated check', 'standard',
  'test', 'sample', 'water', 'blank', 'none', 'unknown', 'n/a'
]);

function escapeRegExp(s = '') {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isUsableFormulationName(name = '') {
  const n = String(name || '').trim().toLowerCase();
  if (n.length < 2) return false;
  if (ROUTER_FORM_STOPWORDS.has(n)) return false;
  if (/\b(untreated|control\s+plot|check\s+plot)\b/i.test(n)) return false;
  return true;
}

/**
 * Routes a natural-language agronomic query to the appropriate specialist engine(s)
 */
export function routeAgronomicQuery(query = '', context = {}) {
  const q = String(query || '').trim();
  const qLower = q.toLowerCase();
  const activeCategory = String(context.activeCategory || 'herbicide').toLowerCase();
  const trials = Array.isArray(context.trials) ? context.trials : [];
  const formulations = Array.isArray(context.formulations) ? context.formulations : [];

  const catTrials = trials.filter(t => (t.Category || 'herbicide').toLowerCase() === activeCategory);
  const catFormNames = Array.from(new Set([
    ...catTrials.map(t => t.FormulationName).filter(isUsableFormulationName),
    ...formulations.filter(f => (f.Category || 'herbicide').toLowerCase() === activeCategory).map(f => f.Name).filter(isUsableFormulationName)
  ]));
  const catLocations = Array.from(new Set(
    catTrials.map(t => t.Location).filter(l => l && String(l).trim().length >= 3)
  ));
  const catCrops = Array.from(new Set(
    catTrials.map(t => t.Crop).filter(c => c && String(c).trim().length >= 3 && String(c).trim().toLowerCase() !== 'non-crop')
  ));

  const matchedCrop = findFuzzyEntityInQuery(qLower, catCrops) || null;
  const matchedLocation = findFuzzyEntityInQuery(qLower, catLocations) || null;
  const rawTarget = findFuzzyEntityInQuery(qLower, KNOWN_AGRONOMIC_TARGETS) || null;
  const target = (rawTarget && matchedCrop && rawTarget.toLowerCase() === matchedCrop.toLowerCase() && /\b(on|in|for|crop)\b/i.test(qLower))
    ? null
    : rawTarget;
  const matchedFormulation = findFuzzyEntityInQuery(qLower, catFormNames) || null;

  // Match up to 2 distinct formulation names for comparison prompts (longest first + word boundaries to avoid substring shadowing like "AP" in "application")
  const sortedFormNames = [...catFormNames].sort((a, b) => b.length - a.length);
  const comparisonPair = [];
  let qRemaining = qLower;
  for (const fn of sortedFormNames) {
    const fnLower = fn.toLowerCase();
    if (fnLower.length < 2) continue;
    const boundaryRe = new RegExp(`(?<![a-z0-9])${escapeRegExp(fnLower)}(?![a-z0-9])`, 'i');
    if (boundaryRe.test(qRemaining)) {
      comparisonPair.push(fn);
      qRemaining = qRemaining.replace(boundaryRe, ' ');
      if (comparisonPair.length === 2) break;
    }
  }

  const statusFilter =
    (/\b(active|ongoing|running|in progress)\b/i.test(qLower) && !/\b(finalized|completed)\b/i.test(qLower)) ? 'active' :
    (/\b(finalized|completed|closed)\b/i.test(qLower) && !/\b(active|ongoing)\b/i.test(qLower)) ? 'completed' :
    null;

  const doseMatch = qLower.match(/(?:^|[\s(])(\d+(?:\.\d+)?)\s*(ml\/l|ml\/acre|ml\/15l|ml|l\/ha|l\/acre|g\/l|g\/ha|g\/15l|kg\/ha|kg\/acre|ppm|%)(?=$|[\s),.;:!?])/i);
  const dosage = doseMatch ? `${doseMatch[1]}${doseMatch[2].toLowerCase()}` : null;

  let intent = RESEARCH_INTENTS.GENERAL_RESEARCH;
  let requiredEvidence = ['rag_chunks'];

  if (/\b(design a trial|design trial|design an experiment|protocol|experimental design|rcbd|set up a trial|plan a trial|how should i test)\b/i.test(qLower)) {
    intent = RESEARCH_INTENTS.EXPERIMENT_DESIGN;
    requiredEvidence = ['treatments', 'controls', 'replications', 'schedule', 'stats_plan'];
  } else if (/\b(compare|versus|\bvs\b|head to head|head-to-head)\b/i.test(qLower) || /\bdifference between\b.*\band\b/i.test(qLower)) {
    intent = RESEARCH_INTENTS.COMPARISON;
    requiredEvidence = ['head_to_head_stats', 'significance_check'];
  } else if (/\b(why did|why is|why was|why didn'?t|why does|perform poorly|poor control|low efficacy|low control|failed in|did not work|didn'?t work|drop in efficacy|second trial|regrowth|what went wrong|what caused|root cause|inconsistent in)\b/i.test(qLower)) {
    intent = RESEARCH_INTENTS.ROOT_CAUSE_DIAGNOSIS;
    requiredEvidence = ['linked_trials', 'weather', 'timelines', 'hypotheses'];
  } else if (/\b(repeatedly|inconsistently|sufficient evidence|occur frequently|different treatment responses|incomplete observations|poor persistence|cross-trial|across all trials|which weeds.*poor|which formulations.*inconsistent|which locations|which ingredients.*successful)\b/i.test(qLower)) {
    intent = RESEARCH_INTENTS.CROSS_TRIAL_INTELLIGENCE;
    requiredEvidence = ['cross_trial_aggregation'];
  } else if (
    /\b(new formula|novel formula|novel recipe|create formula|build formula|design a formula|design formula|suggest a (?:new |novel )?(?:formula|formulation|recipe|candidate)|formulate|optimize\s+(?:[a-z0-9._-]+\s+)?(?:formula|formulation)|optimization|ingredient compatibility|tank-mix compatibility)\b/i.test(qLower)
  ) {
    intent = RESEARCH_INTENTS.FORMULATION_INTELLIGENCE;
    requiredEvidence = ['ingredients', 'compatibility', 'historical_hits', 'predicted_disclaimer'];
  } else if (/\b(anova|f-statistic|tukey|variance analysis|statistical significance)\b/i.test(qLower)) {
    intent = RESEARCH_INTENTS.ANOVA;
    requiredEvidence = ['anova_validation'];
  } else if (/\b(spray window|when to spray|can i spray|delta-t|weather window|spray forecast)\b/i.test(qLower)) {
    intent = RESEARCH_INTENTS.SPRAY_WINDOW;
    requiredEvidence = ['weather_forecast'];
  } else if (/\b(trial doctor|audit trials|data check|anomaly|audit database)\b/i.test(qLower)) {
    intent = RESEARCH_INTENTS.TRIAL_DOCTOR;
    requiredEvidence = ['audit_report'];
  } else if (
    /\b(best|top|rank|show|list|find|worked|control days|more days|longest|trials)\b/i.test(qLower) ||
    Boolean(dosage) ||
    Boolean(target)
  ) {
    intent = RESEARCH_INTENTS.DATABASE_QUERY;
    requiredEvidence = ['full_database_scan'];
  }

  return {
    intent,
    category: activeCategory,
    entities: {
      target,
      formulation: matchedFormulation,
      dosage,
      crop: matchedCrop,
      location: matchedLocation,
      status: statusFilter,
      comparisonPair: comparisonPair.length >= 2 ? comparisonPair : null,
    },
    requiredEvidence
  };
}
