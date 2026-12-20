// src/services/ai/databaseIntelligence.js
// Deterministic Complete Database Intelligence Engine (0 API Tokens, 100% Exact Calculations)
// Answers structured counts, aggregations, investigator leaderboards, incomplete-data audits,
// rainfall-impact queries, date-filtered queries, and complete formulation histories directly from DB records.

import { safeJsonParse } from '../../utils/helpers.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays } from '../../utils/trialLifecycle.js';
import { extractCleanDosage } from '../../utils/trialDoctorFixer.js';
import { findFuzzyEntityInQuery, KNOWN_AGRONOMIC_TARGETS } from '../rag/ragHybridSearch.js';
import { getSchemaForCategory } from './databaseSchemaRegistry.js';

function norm(s = '') {
  return String(s || '').trim().toLowerCase();
}

function getTrialDays(t) {
  const hasExp = t.FinalControlDuration !== undefined && t.FinalControlDuration !== null && String(t.FinalControlDuration).trim() !== '';
  return hasExp ? Number(t.FinalControlDuration) : Number(calculateEffectiveControlDays(t) || 0);
}

function getTrialTarget(t) {
  return t.WeedSpecies || t.WeedTarget || t.DiseaseTarget || t.PestTarget || t.NutrientType || t.BiostimulantType || t.Target || 'Mixed';
}

const INVESTIGATOR_STOPWORDS = new Set([
  'the', 'and', 'for', 'both', 'best', 'top', 'trial', 'trials', 'single', 'which',
  'who', 'what', 'show', 'list', 'find', 'give', 'suggest', 'them', 'their', 'from',
  'with', 'admin', 'user', 'users', 'scientist', 'viewer', 'developer', 'unassigned',
  'miklens', 'herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant',
  'plot', 'plots', 'control', 'efficacy', 'formulation', 'formula', 'crop', 'weed',
  'test', 'tested', 'compare', 'vs', 'versus', 'one', 'all', 'our', 'new', 'old',
  'active', 'completed', 'finalized', 'month', 'year', 'days', 'day', 'date', 'name'
]);

function escapeRegExp(s = '') {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildInvestigatorProfiles(catTrials = [], users = []) {
  const profiles = new Map();
  const addAlias = (key, label, alias) => {
    const k = norm(key);
    if (!k) return;
    if (!profiles.has(k)) {
      profiles.set(k, { key: k, label: label || key, aliases: new Set(), uids: new Set() });
    }
    const p = profiles.get(k);
    if (alias && String(alias).trim()) {
      const a = norm(alias);
      p.aliases.add(a);
      if (a.includes('@')) p.aliases.add(a.split('@')[0]);
    }
  };

  for (const u of Array.isArray(users) ? users : []) {
    const uid = String(u?.uid || u?.UID || u?.id || u?.ID || '').trim();
    const label = String(u?.DisplayName || u?.displayName || u?.Name || u?.name || u?.Username || u?.Email || u?.email || uid).trim();
    if (!label) continue;
    const key = uid || label;
    addAlias(key, label, label);
    addAlias(key, label, u?.Username || u?.username);
    addAlias(key, label, u?.Email || u?.email);
    const p = profiles.get(norm(key));
    if (uid) p.uids.add(norm(uid));
    if (Array.isArray(u?.previousUids)) u.previousUids.forEach(x => x && p.uids.add(norm(x)));
    if (Array.isArray(u?.PreviousUids)) u.PreviousUids.forEach(x => x && p.uids.add(norm(x)));
  }

  for (const t of catTrials) {
    const inv = getTrialInvestigator(t);
    if (!inv || norm(inv) === 'unassigned') continue;
    const invEmail = String(t.InvestigatorEmail || '').trim();
    const createdBy = String(t.CreatedBy || '').trim();

    // Try merging with an existing user profile by UID, email, or name
    let existingKey = null;
    for (const [k, p] of profiles.entries()) {
      if (
        (createdBy && p.uids.has(norm(createdBy))) ||
        (invEmail && p.aliases.has(norm(invEmail))) ||
        p.aliases.has(norm(inv))
      ) {
        existingKey = k;
        break;
      }
    }
    const targetKey = existingKey || inv;
    addAlias(targetKey, profiles.get(norm(targetKey))?.label || inv, inv);
    if (invEmail) addAlias(targetKey, profiles.get(norm(targetKey))?.label || inv, invEmail);
    if (createdBy) profiles.get(norm(targetKey)).uids.add(norm(createdBy));
  }

  return Array.from(profiles.values());
}

function matchMentionedInvestigators(qLower = '', profiles = []) {
  const matched = [];
  const seenKeys = new Set();

  for (const p of profiles) {
    let hit = false;
    for (const alias of p.aliases) {
      if (!alias || alias.length < 3 || INVESTIGATOR_STOPWORDS.has(alias)) continue;
      // Match full alias OR first-name token (>= 3 chars) at word boundaries
      const firstToken = alias.split(/[\s._-]+/)[0];
      const candidates = firstToken && firstToken.length >= 3 && !INVESTIGATOR_STOPWORDS.has(firstToken)
        ? [alias, firstToken]
        : [alias];
      for (const cand of candidates) {
        if (cand.length < 3 || INVESTIGATOR_STOPWORDS.has(cand)) continue;
        const re = new RegExp(`\\b${escapeRegExp(cand)}\\b`, 'i');
        if (re.test(qLower)) {
          hit = true;
          break;
        }
      }
      if (hit) break;
    }
    if (hit && !seenKeys.has(p.key)) {
      seenKeys.add(p.key);
      matched.push(p);
    }
  }
  return matched;
}

function scoreAndFormatTrial(t, activeCategory) {
  const eff = getTrialCalculatedEfficacy(t, activeCategory);
  const days = getTrialDays(t);
  const effNum = eff !== null && Number.isFinite(eff) ? Math.round(eff) : -1;
  const score = (days >= 7 ? 200 : days > 0 ? 100 : 0) + (effNum > 0 ? effNum * 0.65 : 0) + Math.min(days, 60) * 0.6;
  return {
    id: String(t.ID || t.id),
    form: t.FormulationName || 'Unknown',
    dose: extractCleanDosage(t),
    target: getTrialTarget(t),
    crop: t.Crop || 'Non-Crop',
    eff: effNum >= 0 ? effNum : null,
    days,
    score,
    investigator: getTrialInvestigator(t),
  };
}

function trialBelongsToInvestigator(t, profile) {
  const fields = [t.InvestigatorName, t.InvestigatorEmail, t.SharedBy, t.CreatedBy]
    .map(v => norm(v))
    .filter(Boolean);
  for (const f of fields) {
    if (profile.uids.has(f)) return true;
    for (const alias of profile.aliases) {
      if (!alias || alias.length < 3) continue;
      if (f === alias || f.includes(alias)) return true;
    }
  }
  return false;
}

function getTrialInvestigator(t) {
  return String(t.InvestigatorName || t.InvestigatorEmail || t.SharedBy || t.CreatedBy || 'Unassigned').trim();
}

function parseTrialDate(t) {
  const raw = t.Date || t.CreatedAt;
  if (!raw) return null;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}

function hasObservations(t) {
  const obs = safeJsonParse(t.EfficacyDataJSON, []);
  return Array.isArray(obs) && obs.length > 0;
}

/**
 * Queries and filters category trials deterministically.
 */
export function searchDatabase({
  trials = [],
  formulations = [],
  projects = [],
  activeCategory = 'herbicide',
  filters = {}
} = {}) {
  const cat = norm(activeCategory || 'herbicide');
  const catTrials = (trials || []).filter(t => norm(t.Category || 'herbicide') === cat);
  const catForms = (formulations || []).filter(f => norm(f.Category || 'herbicide') === cat);
  const catProjects = (projects || []).filter(p => norm(p.Category || 'herbicide') === cat);

  let matchedTrials = catTrials;

  if (filters.sinceDate instanceof Date) {
    matchedTrials = matchedTrials.filter(t => {
      const d = parseTrialDate(t);
      return d && d >= filters.sinceDate;
    });
  }
  if (filters.target) {
    const tgt = norm(filters.target);
    matchedTrials = matchedTrials.filter(t => norm(getTrialTarget(t)).includes(tgt));
  }
  if (filters.investigator) {
    const inv = norm(filters.investigator);
    matchedTrials = matchedTrials.filter(t => norm(getTrialInvestigator(t)).includes(inv));
  }
  if (filters.formulation) {
    const fn = norm(filters.formulation);
    const matchingFormIds = new Set(
      catForms.filter(f => norm(f.Name || f.FormulationName).includes(fn)).map(f => String(f.ID || f.id))
    );
    matchedTrials = matchedTrials.filter(t =>
      norm(t.FormulationName).includes(fn) || matchingFormIds.has(String(t.FormulationID || t.FormulationId || ''))
    );
  }
  if (filters.dosage) {
    const dose = norm(filters.dosage).replace(/\s+/g, '');
    matchedTrials = matchedTrials.filter(t =>
      norm(`${extractCleanDosage(t)} ${t.Dosage || ''}`).replace(/\s+/g, '').includes(dose)
    );
  }
  if (filters.crop) {
    const cr = norm(filters.crop);
    matchedTrials = matchedTrials.filter(t => norm(t.Crop).includes(cr));
  }
  if (filters.location) {
    const loc = norm(filters.location);
    matchedTrials = matchedTrials.filter(t => norm(t.Location).includes(loc));
  }
  if (filters.fullText) {
    const ft = norm(filters.fullText);
    matchedTrials = matchedTrials.filter(t =>
      norm(`${t.FormulationName || ''} ${getTrialTarget(t)} ${t.Crop || ''} ${t.Location || ''} ${t.Notes || ''} ${t.Description || ''} ${t.EfficacyDataJSON || ''}`).includes(ft)
    );
  }
  if (filters.missingObservations) {
    matchedTrials = matchedTrials.filter(t => !hasObservations(t));
  }
  if (filters.conditionTree) {
    matchedTrials = matchedTrials.filter(t => evaluateConditionTree(t, filters.conditionTree, cat));
  }
  if (filters.status === 'completed' || filters.status === 'finalized') {
    matchedTrials = matchedTrials.filter(t => Boolean(t.IsCompleted || t.ControlFinalized));
  } else if (filters.status === 'active') {
    matchedTrials = matchedTrials.filter(t => !t.IsCompleted && !t.ControlFinalized);
  }
  if (filters.minEfficacy != null) {
    matchedTrials = matchedTrials.filter(t => {
      const eff = getTrialCalculatedEfficacy(t, cat);
      return eff !== null && eff >= Number(filters.minEfficacy);
    });
  }
  if (filters.rainAfterSpray) {
    matchedTrials = matchedTrials.filter(t => Number(t.Rainfall || 0) > 0 || /\brain|washoff\b/i.test(String(t.Notes || '')));
  }

  return {
    category: cat,
    trials: matchedTrials,
    totalCategoryTrials: catTrials.length,
    formulations: catForms,
    projects: catProjects
  };
}

/**
 * Evaluates nested AND / OR / NOT boolean condition trees against a trial or formulation record.
 * Example: { op: 'AND', conditions: [{ op: 'OR', conditions: [{ field: 'Location', contains: 'Bengaluru' }, { field: 'Location', contains: 'Mysuru' }] }, { field: 'Efficacy', gte: 80 }] }
 */
export function evaluateConditionTree(record, node, category = 'herbicide') {
  if (!node || !record) return true;
  if (node.op === 'AND') {
    return (node.conditions || []).every(c => evaluateConditionTree(record, c, category));
  }
  if (node.op === 'OR') {
    return (node.conditions || []).some(c => evaluateConditionTree(record, c, category));
  }
  if (node.op === 'NOT') {
    return !evaluateConditionTree(record, node.condition || (node.conditions || [])[0], category);
  }

  const field = String(node.field || '');
  let val = record[field];
  if (field === 'Efficacy') val = getTrialCalculatedEfficacy(record, category);
  else if (field === 'ControlDays') val = getTrialDays(record);
  else if (field === 'IngredientsText') val = String(record.IngredientsJSON || record.IngredientNames || '');

  if (node.contains != null) return norm(val).includes(norm(node.contains));
  if (node.notContains != null) return !norm(val).includes(norm(node.notContains));
  if (node.eq != null) return norm(val) === norm(node.eq);
  if (node.gte != null) return val !== null && Number(val) >= Number(node.gte);
  if (node.gt != null) return val !== null && Number(val) > Number(node.gt);
  if (node.lte != null) return val !== null && Number(val) <= Number(node.lte);
  return true;
}

/**
 * Schema-aware generic query planner supporting ALL 8 registered collections:
 * trials, formulations, ingredients, projects, blocks, organisations, sprayLogs, analysisLogs.
 */
export function runSchemaAwareDatabaseQuery({
  collection = 'trials',
  trials = [],
  formulations = [],
  ingredients = [],
  projects = [],
  blocks = [],
  organisations = [],
  sprayLogs = [],
  analysisLogs = [],
  activeCategory = 'herbicide',
  filters = {},
  groupBy = null,
  sortBy = 'date',
  sortDir = 'desc',
  limit = 50,
  page = 1,
} = {}) {
  const schema = getSchemaForCategory(activeCategory);
  const colName = String(collection || 'trials');
  const colDef = schema.collections[colName];
  if (!colDef) {
    throw new Error(`Unknown collection "${colName}" in databaseSchemaRegistry`);
  }

  let enriched;

  if (colName === 'trials') {
    const res = searchDatabase({ trials, formulations, projects, activeCategory, filters });
    enriched = res.trials.map(t => {
      const d = parseTrialDate(t);
      const month = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : 'Unknown';
      return {
        id: String(t.ID || t.id),
        formulation: t.FormulationName || 'Unknown',
        dosage: extractCleanDosage(t),
        target: getTrialTarget(t),
        crop: t.Crop || 'Non-Crop',
        location: t.Location || 'Unspecified',
        investigator: getTrialInvestigator(t),
        date: t.Date || t.CreatedAt || 'N/A',
        month,
        efficacy: getTrialCalculatedEfficacy(t, schema.category),
        controlDays: getTrialDays(t),
        finalized: Boolean(t.IsCompleted || t.ControlFinalized),
        rainfall: Number(t.Rainfall || 0),
      };
    });
  } else {
    const sourceMap = {
      formulations,
      ingredients,
      projects,
      blocks,
      organisations,
      sprayLogs,
      analysisLogs,
    };
    const rawList = Array.isArray(sourceMap[colName]) ? sourceMap[colName] : [];
    const catFiltered = rawList.filter(r => !r?.Category || norm(r.Category) === schema.category);
    const filteredList = catFiltered.filter(r => {
      if (filters.fullText) {
        const hay = norm(JSON.stringify(r));
        if (!hay.includes(norm(filters.fullText))) return false;
      }
      if (filters.conditionTree) {
        return evaluateConditionTree(r, filters.conditionTree, schema.category);
      }
      return true;
    });
    enriched = filteredList.map(r => ({
      ...r,
      id: String(r.ID || r.id || r.Name || ''),
      date: r.Date || r.CreatedAt || 'N/A',
      efficacy: null,
      controlDays: 0,
    }));
  }

  const dir = sortDir === 'asc' ? 1 : -1;
  enriched.sort((a, b) => {
    if (sortBy === 'efficacy') return dir * ((a.efficacy ?? -1) - (b.efficacy ?? -1));
    if (sortBy === 'controlDays') return dir * (a.controlDays - b.controlDays);
    if (sortBy === 'date') {
      return dir * ((parseTrialDate({ Date: a.date })?.getTime() || 0) - (parseTrialDate({ Date: b.date })?.getTime() || 0));
    }
    const va = a[sortBy] ?? '';
    const vb = b[sortBy] ?? '';
    if (typeof va === 'number' && typeof vb === 'number') return dir * (va - vb);
    return dir * String(va).localeCompare(String(vb));
  });

  const groupFields = Array.isArray(groupBy) ? groupBy : (groupBy ? [groupBy] : null);
  const groups = groupFields
    ? Array.from(
        enriched.reduce((acc, row) => {
          const key = groupFields.map(f => String(row[f] || 'Unspecified')).join(' • ');
          if (!acc.has(key)) acc.set(key, { key, count: 0, effSum: 0, effCount: 0, maxDays: 0 });
          const g = acc.get(key);
          g.count++;
          if (row.efficacy != null) { g.effSum += row.efficacy; g.effCount++; }
          if (row.controlDays > g.maxDays) g.maxDays = row.controlDays;
          return acc;
        }, new Map()).values()
      ).map(g => ({ ...g, avgEfficacy: g.effCount > 0 ? Math.round(g.effSum / g.effCount) : null }))
    : null;

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.max(1, Number(limit) || 50);
  const offset = (safePage - 1) * safeLimit;
  const pagedRows = enriched.slice(offset, offset + safeLimit);

  return {
    collection: colName,
    schemaCategory: schema.category,
    totalMatched: enriched.length,
    showingCount: pagedRows.length,
    hiddenCount: Math.max(0, enriched.length - (offset + pagedRows.length)),
    page: safePage,
    rows: pagedRows,
    groups,
  };
}

/**
 * Returns complete historical timeline for a formulation across all trials.
 */
export function getFormulationHistory(formulationName, { trials = [], formulations = [], activeCategory = 'herbicide' } = {}) {
  const res = searchDatabase({
    trials,
    formulations,
    activeCategory,
    filters: { formulation: formulationName }
  });
  const sorted = [...res.trials].sort((a, b) => {
    const da = parseTrialDate(a)?.getTime() || 0;
    const db = parseTrialDate(b)?.getTime() || 0;
    return db - da;
  });
  return {
    formulationName,
    trialCount: sorted.length,
    trials: sorted.map(t => ({
      id: String(t.ID || t.id),
      formulation: t.FormulationName || formulationName,
      dosage: extractCleanDosage(t),
      target: getTrialTarget(t),
      date: t.Date || t.CreatedAt || 'N/A',
      efficacy: getTrialCalculatedEfficacy(t, res.category),
      controlDays: getTrialDays(t),
      finalized: Boolean(t.IsCompleted || t.ControlFinalized),
      investigator: getTrialInvestigator(t)
    }))
  };
}

/**
 * Detects and deterministically solves structured database questions (counts, since-month,
 * investigator rankings, uncompleted formulations, rainfall drops, incomplete projects, formulation history).
 */
export function answerStructuredDatabaseQuery(query = '', context = {}) {
  const q = String(query || '').trim();
  const qLower = q.toLowerCase();
  const activeCategory = norm(context.activeCategory || 'herbicide');
  const trials = Array.isArray(context.trials) ? context.trials : [];
  const formulations = Array.isArray(context.formulations) ? context.formulations : [];
  const projects = Array.isArray(context.projects) ? context.projects : [];

  const catTrials = trials.filter(t => norm(t.Category || 'herbicide') === activeCategory);
  const catForms = formulations.filter(f => norm(f.Category || 'herbicide') === activeCategory);
  const catProjects = projects.filter(p => norm(p.Category || 'herbicide') === activeCategory);
  const customThreshMatch = qLower.match(/(?:>=|above|over|at least)\s*(\d{1,3})\s*%/i);
  const effThreshold = context.efficacyThreshold != null
    ? Number(context.efficacyThreshold)
    : customThreshMatch
    ? Number(customThreshMatch[1])
    : (activeCategory === 'nutrition' || activeCategory === 'biostimulant') ? 15 : 70;

  // 1. "How many trials since <Month>?" / filtered counts (active, finalized, target, formulation, efficacy)
  const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const sinceMonthMatch = qLower.match(/\bsince\s+(january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+(\d{4}))?\b/i);
  if (sinceMonthMatch || /\bhow many\b.*\btrials\b/i.test(qLower)) {
    let sinceDate = null;
    const filterLabels = [];
    if (sinceMonthMatch) {
      const mIdx = monthNames.indexOf(sinceMonthMatch[1].toLowerCase());
      const now = new Date();
      let yr = sinceMonthMatch[2] ? parseInt(sinceMonthMatch[2], 10) : now.getFullYear();
      if (!sinceMonthMatch[2] && mIdx > now.getMonth()) yr -= 1;
      sinceDate = new Date(yr, mIdx, 1);
      filterLabels.push(`since ${sinceMonthMatch[1][0].toUpperCase()}${sinceMonthMatch[1].slice(1)} ${yr}`);
    }

    const filters = { sinceDate };
    if (/\b(active|ongoing|running|in progress)\b/i.test(qLower) && !/\b(finalized|completed)\b/i.test(qLower)) {
      filters.status = 'active';
      filterLabels.push('active');
    } else if (/\b(finalized|completed|closed)\b/i.test(qLower) && !/\b(active|ongoing)\b/i.test(qLower)) {
      filters.status = 'completed';
      filterLabels.push('finalized');
    }

    const cropNames = Array.from(new Set(catTrials.map(t => t.Crop).filter(c => c && String(c).trim().length >= 3 && norm(c) !== 'non-crop')));
    const matchedCrop = findFuzzyEntityInQuery(qLower, cropNames);
    const isCropFilter = Boolean(matchedCrop && /\b(on|in|for|crop)\b/i.test(qLower));
    if (isCropFilter) {
      filters.crop = matchedCrop;
      filterLabels.push(`on crop "${matchedCrop}"`);
    }

    const matchedTarget = findFuzzyEntityInQuery(qLower, KNOWN_AGRONOMIC_TARGETS);
    if (matchedTarget && (!isCropFilter || norm(matchedTarget) !== norm(matchedCrop))) {
      filters.target = matchedTarget;
      filterLabels.push(`targeting "${matchedTarget}"`);
    }

    const formNames = Array.from(new Set([...catForms.map(f => f.Name), ...catTrials.map(t => t.FormulationName)].filter(Boolean)));
    const matchedForm = findFuzzyEntityInQuery(qLower, formNames);
    if (matchedForm) {
      filters.formulation = matchedForm;
      filterLabels.push(`using "${matchedForm}"`);
    }

    if (customThreshMatch) {
      filters.minEfficacy = Number(customThreshMatch[1]);
      filterLabels.push(`with >= ${filters.minEfficacy}% efficacy`);
    }

    const locationNames = Array.from(new Set(catTrials.map(t => t.Location).filter(l => l && String(l).trim().length >= 3)));
    const matchedLoc = findFuzzyEntityInQuery(qLower, locationNames);
    if (matchedLoc) {
      filters.location = matchedLoc;
      filterLabels.push(`at location "${matchedLoc}"`);
    }

    const invProfilesForCount = buildInvestigatorProfiles(catTrials, context.users || []);
    const matchedInvsForCount = matchMentionedInvestigators(qLower, invProfilesForCount);
    if (matchedInvsForCount.length > 0) {
      const invSet = matchedInvsForCount;
      filterLabels.push(`by ${invSet.map(p => `"${p.label}"`).join(' / ')}`);
      const baseRes = searchDatabase({ trials, formulations, projects, activeCategory, filters });
      const filteredByInv = baseRes.trials.filter(t => invSet.some(p => trialBelongsToInvestigator(t, p)));
      const finInv = filteredByInv.filter(t => t.IsCompleted || t.ControlFinalized).length;
      const actInv = filteredByInv.length - finInv;
      const mdInv = `There are **${filteredByInv.length} ${activeCategory} Field Plot Trial(s)** ${filterLabels.join(', ')} (${actInv} active, ${finInv} finalized, out of ${baseRes.totalCategoryTrials} total ${activeCategory} trials).`;
      return {
        matched: true,
        intent: 'DATABASE_COUNT',
        provenance: 'Database Intelligence',
        summary: mdInv,
        data: { count: filteredByInv.length, total: baseRes.totalCategoryTrials, active: actInv, finalized: finInv, filtersApplied: filterLabels }
      };
    }

    const hasFilters = filterLabels.length > 0;
    const res = searchDatabase({ trials, formulations, projects, activeCategory, filters });
    const finalized = res.trials.filter(t => t.IsCompleted || t.ControlFinalized).length;
    const active = res.trials.length - finalized;
    const md = hasFilters
      ? `There are **${res.trials.length} ${activeCategory} Field Plot Trial(s)** ${filterLabels.join(', ')} (${active} active, ${finalized} finalized, out of ${res.totalCategoryTrials} total ${activeCategory} trials).`
      : `There are **${res.totalCategoryTrials} total ${activeCategory} Field Plot Trial(s)** (${active} active, ${finalized} finalized) across **${catForms.length} registered formulations**.`;
    return {
      matched: true,
      intent: 'DATABASE_COUNT',
      provenance: 'Database Intelligence',
      summary: md,
      data: { count: res.trials.length, total: res.totalCategoryTrials, active, finalized, filtersApplied: filterLabels }
    };
  }

  // 1.5. Executive database overview / status breakdown
  if (/\b(executive summary|database overview|overall summary|summarize (?:all|our|the) trials|status breakdown|portfolio overview)\b/i.test(qLower)) {
    const finalizedCount = catTrials.filter(t => t.IsCompleted || t.ControlFinalized).length;
    const activeCount = catTrials.length - finalizedCount;
    const effs = catTrials.map(t => getTrialCalculatedEfficacy(t, activeCategory)).filter(v => v !== null && Number.isFinite(v));
    const avgEff = effs.length > 0 ? Math.round(effs.reduce((a, b) => a + b, 0) / effs.length) : null;
    const passingCount = effs.filter(v => v >= effThreshold).length;
    const missingObsCount = catTrials.filter(t => !hasObservations(t)).length;
    const topTargetMap = new Map();
    catTrials.forEach(t => {
      const tgt = getTrialTarget(t);
      if (tgt && tgt !== 'Mixed') topTargetMap.set(tgt, (topTargetMap.get(tgt) || 0) + 1);
    });
    const topTargets = Array.from(topTargetMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const md =
      `### ${activeCategory.toUpperCase()} Executive Database Overview\n\n` +
      `| Metric | Value |\n| --- | --- |\n` +
      `| Total Field Plot Trials | **${catTrials.length}** (${activeCount} active, ${finalizedCount} finalized) |\n` +
      `| Registered Formulations | **${catForms.length}** |\n` +
      `| Trials Meeting >= ${effThreshold}% Threshold | **${passingCount}** / ${effs.length} evaluated |\n` +
      `| Mean Efficacy (Evaluated Plots) | **${avgEff !== null ? `${avgEff}%` : 'N/A'}** |\n` +
      `| Missing Observations | **${missingObsCount}** plot(s) |\n` +
      (topTargets.length > 0 ? `\n**Top Target Species:** ${topTargets.map(([name, c]) => `${name} (${c})`).join(', ')}` : '');
    return {
      matched: true,
      intent: 'DATABASE_OVERVIEW',
      provenance: 'Database Intelligence',
      summary: md,
      data: {
        totalTrials: catTrials.length,
        activeCount,
        finalizedCount,
        formulationsCount: catForms.length,
        avgEfficacy: avgEff,
        passingCount,
        evaluatedCount: effs.length,
        missingObsCount,
      }
    };
  }

  // 1.6. Location performance breakdown
  if (/\b(which|top|best)\b.*\blocations?\b|\blocation breakdown\b|\bby location\b/i.test(qLower)) {
    const byLoc = new Map();
    for (const t of catTrials) {
      const loc = String(t.Location || 'Unspecified Station').trim();
      if (!byLoc.has(loc)) byLoc.set(loc, { location: loc, total: 0, effSum: 0, effCount: 0, maxDays: 0, successful: 0 });
      const row = byLoc.get(loc);
      row.total++;
      const days = getTrialDays(t);
      if (days > row.maxDays) row.maxDays = days;
      const eff = getTrialCalculatedEfficacy(t, activeCategory);
      if (eff !== null && Number.isFinite(eff)) {
        row.effSum += eff;
        row.effCount++;
        if (eff >= effThreshold) row.successful++;
      }
    }
    const rankedLocs = Array.from(byLoc.values())
      .map(r => ({ ...r, avgEfficacy: r.effCount > 0 ? Math.round(r.effSum / r.effCount) : null }))
      .sort((a, b) => (b.avgEfficacy ?? -1) - (a.avgEfficacy ?? -1) || b.total - a.total);
    const md = rankedLocs.length === 0
      ? `No ${activeCategory} trials with location records found.`
      : `**${rankedLocs[0].location}** leads across **${rankedLocs.length}** location(s) (threshold >= ${effThreshold}%):\n\n| Location | Plots | Successful | Mean Efficacy | Max Duration |\n| --- | --- | --- | --- | --- |\n` +
        rankedLocs.slice(0, 12).map(r => `| ${r.location} | ${r.total} | ${r.successful} | ${r.avgEfficacy !== null ? `${r.avgEfficacy}%` : 'N/A'} | ${r.maxDays}d |`).join('\n');
    return {
      matched: true,
      intent: 'LOCATION_BREAKDOWN',
      provenance: 'Database Intelligence',
      summary: md,
      data: { rankedLocations: rankedLocs, efficacyThreshold: effThreshold }
    };
  }

  // 1.7. Temporal best/top/list trial query (e.g. "my best trial of june 2026", "top trials in 2026", "trials from last month")
  const namedMonthMatch = qLower.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s*,?\s*(20\d{2}))?\b/i);
  const yearOnlyMatch = !namedMonthMatch ? qLower.match(/\b(?:in|of|from|during|year)\s+(20\d{2})\b/i) : null;
  const relativeMonthMatch = /\b(last\s+month|this\s+month)\b/i.test(qLower);
  const isTemporalBestOrList = (namedMonthMatch || yearOnlyMatch || relativeMonthMatch)
    && !sinceMonthMatch
    && /\b(best|top|winner|highest|longest|trials?|list|show|find|rank|my)\b/i.test(qLower);
  if (isTemporalBestOrList) {
    const monthLookup = {
      jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
      may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
      sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
    };
    const now = context.nowDate instanceof Date ? context.nowDate : new Date();
    let startDate;
    let endDate;
    let periodLabel;
    if (namedMonthMatch) {
      const mIdx = monthLookup[namedMonthMatch[1].toLowerCase()];
      let yr = namedMonthMatch[2] ? parseInt(namedMonthMatch[2], 10) : now.getFullYear();
      if (!namedMonthMatch[2] && mIdx > now.getMonth()) yr -= 1;
      startDate = new Date(yr, mIdx, 1);
      endDate = new Date(yr, mIdx + 1, 0, 23, 59, 59, 999);
      periodLabel = `${startDate.toLocaleString('en-US', { month: 'long' })} ${yr}`;
    } else if (yearOnlyMatch) {
      const yr = parseInt(yearOnlyMatch[1], 10);
      startDate = new Date(yr, 0, 1);
      endDate = new Date(yr, 11, 31, 23, 59, 59, 999);
      periodLabel = `${yr}`;
    } else if (/\bthis\s+month\b/i.test(qLower)) {
      startDate = new Date(now.getFullYear(), now.getMonth(), 1);
      endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      periodLabel = startDate.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    } else {
      const py = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
      const pm = now.getMonth() === 0 ? 11 : now.getMonth() - 1;
      startDate = new Date(py, pm, 1);
      endDate = new Date(py, pm + 1, 0, 23, 59, 59, 999);
      periodLabel = startDate.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    }
    const sMs = startDate.getTime();
    const eMs = endDate.getTime();
    const matched = catTrials
      .filter(t => {
        const d = parseTrialDate(t);
        if (!d) return false;
        const ms = d.getTime();
        return ms >= sMs && ms <= eMs;
      })
      .map(t => {
        const eff = getTrialCalculatedEfficacy(t, activeCategory);
        const days = getTrialDays(t);
        const effNum = eff !== null && Number.isFinite(eff) ? Math.round(eff) : -1;
        // Prefer sustained multi-day control over 0d single-day plots
        const score = (days >= 7 ? 200 : days > 0 ? 100 : 0) + (effNum > 0 ? effNum * 0.65 : 0) + Math.min(days, 60) * 0.6;
        return { t, id: String(t.ID || t.id), form: t.FormulationName || 'Unknown', dose: extractCleanDosage(t), target: getTrialTarget(t), eff: effNum >= 0 ? effNum : null, days, score, dateStr: String(t.Date || t.CreatedAt || '').slice(0, 10) };
      })
      .sort((a, b) => b.score - a.score || (b.eff ?? -1) - (a.eff ?? -1) || b.days - a.days);

    if (matched.length === 0) {
      return {
        matched: true,
        intent: 'TEMPORAL_BEST_TRIAL',
        provenance: 'Database Intelligence',
        summary: `No **${activeCategory}** Field Plot Trials were recorded in **${periodLabel}** (out of ${catTrials.length} total ${activeCategory} trials).`,
        data: { periodLabel, count: 0, winner: null, trials: [] }
      };
    }

    const w = matched[0];
    const wEff = w.eff !== null ? `${w.eff}%` : 'Pending';
    const wDays = w.days > 0 ? `${w.days}d` : '0d (single-day / baseline only)';
    let md = `**Best ${activeCategory} Trial of ${periodLabel}:** [🔬 Trial: ${w.form} @ ${w.dose} (${w.id})](#/trials?focus=${encodeURIComponent(w.id)}) — **${wEff}** efficacy, **${wDays}** control on **${w.target}** (${matched.length} trial(s) recorded in ${periodLabel}).\n\n`;
    md += `| Trial | Target | Efficacy | Control | Date |\n| --- | --- | --- | --- | --- |\n`;
    matched.slice(0, 8).forEach(r => {
      md += `| [🔬 Trial: ${r.form} @ ${r.dose} (${r.id})](#/trials?focus=${encodeURIComponent(r.id)}) | ${r.target} | ${r.eff !== null ? `${r.eff}%` : 'Pending'} | ${r.days > 0 ? `${r.days}d` : '0d'} | ${r.dateStr} |\n`;
    });
    return {
      matched: true,
      intent: 'TEMPORAL_BEST_TRIAL',
      provenance: 'Database Intelligence',
      summary: md,
      data: { periodLabel, count: matched.length, winner: w, trials: matched.slice(0, 12) }
    };
  }

  // 1.8. Failed / poor-control / below-threshold trials
  const belowThreshMatch = qLower.match(/(?:below|under|less\s+than|<)\s*(\d{1,3})\s*%/i);
  if (/\b(failed|poor|underperform(?:ing|ed)?|worst|lowest)\b.*\btrials?\b|\btrials?\b.*\b(failed|poor|underperform(?:ing|ed)?|below\s+\d+%?|under\s+\d+%?|less\s+than\s+\d+%?)\b/i.test(qLower)) {
    const failThreshold = belowThreshMatch ? Number(belowThreshMatch[1]) : (activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? 10 : 50);
    const failedTrials = catTrials
      .map(t => {
        const eff = getTrialCalculatedEfficacy(t, activeCategory);
        const days = getTrialDays(t);
        return { t, id: String(t.ID || t.id), form: t.FormulationName || 'Unknown', dose: extractCleanDosage(t), target: getTrialTarget(t), eff: eff !== null && Number.isFinite(eff) ? Math.round(eff) : null, days };
      })
      .filter(r => r.eff !== null && r.eff < failThreshold)
      .sort((a, b) => a.eff - b.eff || a.days - b.days);
    const md = failedTrials.length === 0
      ? `No evaluated **${activeCategory}** Field Plot Trials scored below **${failThreshold}%** efficacy.`
      : `Found **${failedTrials.length} ${activeCategory} trial(s)** below **${failThreshold}%** efficacy:\n\n| Trial | Target | Efficacy | Control |\n| --- | --- | --- | --- |\n` +
        failedTrials.slice(0, 15).map(r => `| [🔬 Trial: ${r.form} @ ${r.dose} (${r.id})](#/trials?focus=${encodeURIComponent(r.id)}) | ${r.target} | ${r.eff}% | ${r.days > 0 ? `${r.days}d` : '0d'} |`).join('\n');
    return {
      matched: true,
      intent: 'FAILED_TRIALS_QUERY',
      provenance: 'Database Intelligence',
      summary: md,
      data: { count: failedTrials.length, threshold: failThreshold, trials: failedTrials.slice(0, 20) }
    };
  }

  // 1.9. Crop performance breakdown
  if (/\b(which|top|best)\b.*\bcrops?\b|\bcrop\s+breakdown\b|\bby\s+crop\b/i.test(qLower)) {
    const byCrop = new Map();
    for (const t of catTrials) {
      const crop = String(t.Crop || 'Non-Crop / Unspecified').trim();
      if (!byCrop.has(crop)) byCrop.set(crop, { crop, total: 0, effSum: 0, effCount: 0, successful: 0, maxDays: 0 });
      const row = byCrop.get(crop);
      row.total++;
      const days = getTrialDays(t);
      if (days > row.maxDays) row.maxDays = days;
      const eff = getTrialCalculatedEfficacy(t, activeCategory);
      if (eff !== null && Number.isFinite(eff)) {
        row.effSum += eff;
        row.effCount++;
        if (eff >= effThreshold) row.successful++;
      }
    }
    const rankedCrops = Array.from(byCrop.values())
      .map(r => ({ ...r, avgEfficacy: r.effCount > 0 ? Math.round(r.effSum / r.effCount) : null }))
      .sort((a, b) => (b.avgEfficacy ?? -1) - (a.avgEfficacy ?? -1) || b.total - a.total);
    const md = rankedCrops.length === 0
      ? `No ${activeCategory} trials with crop records found.`
      : `**${rankedCrops[0].crop}** leads across **${rankedCrops.length}** crop group(s) (threshold >= ${effThreshold}%):\n\n| Crop | Plots | Successful | Mean Efficacy | Max Duration |\n| --- | --- | --- | --- | --- |\n` +
        rankedCrops.slice(0, 12).map(r => `| ${r.crop} | ${r.total} | ${r.successful} | ${r.avgEfficacy !== null ? `${r.avgEfficacy}%` : 'N/A'} | ${r.maxDays}d |`).join('\n');
    return {
      matched: true,
      intent: 'CROP_BREAKDOWN',
      provenance: 'Database Intelligence',
      summary: md,
      data: { rankedCrops, efficacyThreshold: effThreshold }
    };
  }

  // 1.10. Active trials needing / missing observations
  if (/\b(need(?:s|ing)?|missing|pending|overdue|without)\b.*\bobservations?\b/i.test(qLower) && !/\bformulations?\b/i.test(qLower)) {
    const pending = catTrials.filter(t => !t.IsCompleted && !t.ControlFinalized && !hasObservations(t));
    const md = pending.length === 0
      ? `All active **${activeCategory}** Field Plot Trials have at least one logged observation.`
      : `Found **${pending.length} active ${activeCategory} trial(s)** with **0 logged observations**:\n\n` +
        pending.slice(0, 15).map(t => {
          const tid = String(t.ID || t.id);
          return `• [🔬 Trial: ${t.FormulationName || 'Unknown'} @ ${extractCleanDosage(t)} (${tid})](#/trials?focus=${encodeURIComponent(tid)}) — ${getTrialTarget(t)}`;
        }).join('\n');
    return {
      matched: true,
      intent: 'PENDING_OBSERVATIONS_QUERY',
      provenance: 'Database Intelligence',
      summary: md,
      data: { count: pending.length, trialIds: pending.map(t => String(t.ID || t.id)) }
    };
  }

  // 1.95. Per-investigator best trial lookup (e.g. "pavan and sandeep the best trial", "suggest best trial for pavan")
  const wantsBestOrSingleTrial = /\b(best|top|winner|highest|longest|single|suggest|compare|trials?)\b/i.test(qLower)
    && !/\b(how many|count)\b/i.test(qLower);
  if (wantsBestOrSingleTrial) {
    const invProfiles = buildInvestigatorProfiles(catTrials, context.users || []);
    const matchedInvs = matchMentionedInvestigators(qLower, invProfiles);
    if (matchedInvs.length > 0) {
      const results = matchedInvs.map(profile => {
        const invTrials = catTrials.filter(t => trialBelongsToInvestigator(t, profile));
        const ranked = invTrials
          .map(t => scoreAndFormatTrial(t, activeCategory))
          .sort((a, b) => b.score - a.score || (b.eff ?? -1) - (a.eff ?? -1) || b.days - a.days);
        return {
          investigator: profile.label,
          totalTrials: invTrials.length,
          bestTrial: ranked[0] || null,
          topTrials: ranked.slice(0, 3),
        };
      });

      const withWinners = results.filter(r => r.bestTrial);
      const overallWinner = withWinners.length > 0
        ? [...withWinners].sort((a, b) => b.bestTrial.score - a.bestTrial.score || (b.bestTrial.eff ?? -1) - (a.bestTrial.eff ?? -1) || b.bestTrial.days - a.bestTrial.days)[0]
        : null;

      let md = '';
      if (overallWinner) {
        const wt = overallWinner.bestTrial;
        const wEff = wt.eff !== null ? `${wt.eff}%` : 'Pending';
        const wDays = wt.days > 0 ? `${wt.days}d` : '0d (single-day / baseline only)';
        if (results.length >= 2) {
          md += `**Single Best Trial Overall (${results.map(r => r.investigator).join(' vs ')}):** [🔬 Trial: ${wt.form} @ ${wt.dose} (${wt.id})](#/trials?focus=${encodeURIComponent(wt.id)}) by **${overallWinner.investigator}** — **${wEff}** efficacy, **${wDays}** control on **${wt.target}**.\n\n`;
        } else {
          md += `**Best ${activeCategory} Trial for ${overallWinner.investigator}:** [🔬 Trial: ${wt.form} @ ${wt.dose} (${wt.id})](#/trials?focus=${encodeURIComponent(wt.id)}) — **${wEff}** efficacy, **${wDays}** control on **${wt.target}** (out of ${overallWinner.totalTrials} trial(s)).\n\n`;
        }
      } else {
        md += `No **${activeCategory}** Field Plot Trials found for ${results.map(r => `**${r.investigator}**`).join(', ')}.\n\n`;
      }

      md += `| Investigator | Plots | Best Trial | Efficacy | Control | Target |\n| --- | --- | --- | --- | --- | --- |\n`;
      for (const r of results) {
        if (!r.bestTrial) {
          md += `| **${r.investigator}** | 0 | *No ${activeCategory} trials found* | — | — | — |\n`;
        } else {
          const bt = r.bestTrial;
          md += `| **${r.investigator}** | ${r.totalTrials} | [🔬 Trial: ${bt.form} @ ${bt.dose} (${bt.id})](#/trials?focus=${encodeURIComponent(bt.id)}) | ${bt.eff !== null ? `${bt.eff}%` : 'Pending'} | ${bt.days > 0 ? `${bt.days}d` : '0d'} | ${bt.target} |\n`;
        }
      }

      return {
        matched: true,
        intent: 'INVESTIGATOR_BEST_TRIAL',
        provenance: 'Database Intelligence',
        summary: md,
        data: { investigators: results, overallWinner: overallWinner ? { investigator: overallWinner.investigator, trial: overallWinner.bestTrial } : null }
      };
    }
  }

  // 1.96. Target / crop best trial lookup across all 5 categories (e.g. "best fungicide for powdery mildew", "best trial on rice")
  if (/\b(best|top|winner|highest|longest|which)\b.*\b(trial|trials|formulation|formula|herbicide|fungicide|pesticide|nutrition|biostimulant)\b/i.test(qLower)
    && !/\binvestigator\b/i.test(qLower)
    && !/\b(compare|versus|\bvs\b|new\s+formula|novel\s+formula|create\s+formula|design\s+a?\s*formula)\b/i.test(qLower)) {
    const cropNamesQ = Array.from(new Set(catTrials.map(t => t.Crop).filter(c => c && String(c).trim().length >= 3 && norm(c) !== 'non-crop')));
    const targetNamesQ = Array.from(new Set([
      ...KNOWN_AGRONOMIC_TARGETS,
      ...catTrials.map(t => getTrialTarget(t)).filter(t => t && norm(t) !== 'mixed' && String(t).trim().length >= 3)
    ]));
    const matchedCropQ = findFuzzyEntityInQuery(qLower, cropNamesQ);
    const isCropQuery = Boolean(matchedCropQ && /\b(on|in|for|crop)\b/i.test(qLower));
    const matchedTargetQ = findFuzzyEntityInQuery(qLower, targetNamesQ);
    const useTarget = matchedTargetQ && (!isCropQuery || norm(matchedTargetQ) !== norm(matchedCropQ)) ? matchedTargetQ : null;
    const useCrop = isCropQuery ? matchedCropQ : null;

    if (useTarget || useCrop) {
      const subset = catTrials.filter(t => {
        if (useTarget && !norm(getTrialTarget(t)).includes(norm(useTarget))) return false;
        if (useCrop && !norm(t.Crop).includes(norm(useCrop))) return false;
        return true;
      });
      const ranked = subset
        .map(t => scoreAndFormatTrial(t, activeCategory))
        .sort((a, b) => b.score - a.score || (b.eff ?? -1) - (a.eff ?? -1) || b.days - a.days);
      const scopeLabel = [useTarget ? `target "${useTarget}"` : null, useCrop ? `crop "${useCrop}"` : null].filter(Boolean).join(' on ');
      if (ranked.length === 0) {
        return {
          matched: true,
          intent: 'TARGET_BEST_TRIAL',
          provenance: 'Database Intelligence',
          summary: `No **${activeCategory}** Field Plot Trials found for ${scopeLabel}.`,
          data: { target: useTarget, crop: useCrop, count: 0, winner: null, trials: [] }
        };
      }
      const w = ranked[0];
      const wEff = w.eff !== null ? `${w.eff}%` : 'Pending';
      const wDays = w.days > 0 ? `${w.days}d` : '0d (single-day / baseline only)';
      let md = `**Best ${activeCategory} Trial for ${scopeLabel}:** [🔬 Trial: ${w.form} @ ${w.dose} (${w.id})](#/trials?focus=${encodeURIComponent(w.id)}) — **${wEff}** efficacy, **${wDays}** control (${ranked.length} matching trial(s)).\n\n`;
      md += `| Trial | Target | Efficacy | Control | Crop |\n| --- | --- | --- | --- | --- |\n`;
      ranked.slice(0, 8).forEach(r => {
        md += `| [🔬 Trial: ${r.form} @ ${r.dose} (${r.id})](#/trials?focus=${encodeURIComponent(r.id)}) | ${r.target} | ${r.eff !== null ? `${r.eff}%` : 'Pending'} | ${r.days > 0 ? `${r.days}d` : '0d'} | ${r.crop} |\n`;
      });
      return {
        matched: true,
        intent: 'TARGET_BEST_TRIAL',
        provenance: 'Database Intelligence',
        summary: md,
        data: { target: useTarget, crop: useCrop, count: ranked.length, winner: w, trials: ranked.slice(0, 12) }
      };
    }
  }

  // 1.97. Projects list / count lookup
  if (/\b(list|show|all|how many|count)\b.*\bprojects?\b/i.test(qLower) && !/\bincomplete\b/i.test(qLower)) {
    const md = catProjects.length === 0
      ? `No **${activeCategory}** projects are recorded yet.`
      : `Found **${catProjects.length} ${activeCategory} project(s)**:\n\n` +
        catProjects.slice(0, 20).map(p => {
          const pid = String(p.ID || p.id);
          const pCount = catTrials.filter(t => String(t.ProjectID || t.ProjectId || '') === pid).length;
          return `• **${p.ProjectName || p.Name || pid}** — ${pCount} trial(s)`;
        }).join('\n');
    return {
      matched: true,
      intent: 'PROJECTS_SUMMARY',
      provenance: 'Database Intelligence',
      summary: md,
      data: { count: catProjects.length }
    };
  }

  // 2. "Which investigator conducted the most successful trials?"
  if (/\b(which|top|best)\b.*\binvestigator/i.test(qLower)) {
    const byInv = new Map();
    for (const t of catTrials) {
      const inv = getTrialInvestigator(t);
      if (!byInv.has(inv)) byInv.set(inv, { investigator: inv, total: 0, completed: 0, successful: 0, effSum: 0, effCount: 0, maxDays: 0 });
      const row = byInv.get(inv);
      row.total++;
      if (t.IsCompleted || t.ControlFinalized) row.completed++;
      const days = getTrialDays(t);
      if (days > row.maxDays) row.maxDays = days;
      const eff = getTrialCalculatedEfficacy(t, activeCategory);
      if (eff !== null && !isNaN(eff)) {
        row.effSum += eff;
        row.effCount++;
        if (eff >= effThreshold) row.successful++;
      }
    }
    const ranked = Array.from(byInv.values()).sort((a, b) => (b.successful - a.successful) || (b.total - a.total));
    if (ranked.length === 0) {
      return {
        matched: true,
        intent: 'INVESTIGATOR_AGGREGATION',
        provenance: 'Database Intelligence',
        summary: `No ${activeCategory} trials with investigator attribution found in the database.`,
        data: { ranked: [], efficacyThreshold: effThreshold }
      };
    }
    const top = ranked[0];
    let md = `**${top.investigator}** leads with **${top.successful}** plot(s) meeting the configured **>= ${effThreshold}%** threshold (out of **${top.total}** total plots, **${top.completed}** completed).\n\n*Evaluation rule: Success threshold >= ${effThreshold}% efficacy (configurable by asking e.g. "above 80%").*\n\n| Investigator | Successful (>=${effThreshold}%) | Completed | Total Plots | Mean Efficacy | Max Duration |\n| --- | --- | --- | --- | --- | --- |\n`;
    ranked.slice(0, 12).forEach(r => {
      const mean = r.effCount > 0 ? `${Math.round(r.effSum / r.effCount)}%` : 'N/A';
      md += `| ${r.investigator} | ${r.successful} | ${r.completed} | ${r.total} | ${mean} | ${r.maxDays}d |\n`;
    });
    return { matched: true, intent: 'INVESTIGATOR_AGGREGATION', provenance: 'Database Intelligence', summary: md, data: { ranked, efficacyThreshold: effThreshold } };
  }

  // 3. "Which formulations have no completed observations?"
  if (/\bformulations?\b.*\b(no completed|no observation|untested|without observation|incomplete)\b/i.test(qLower)) {
    const incompleteForms = catForms.filter(f => {
      const fid = String(f.ID || f.id || '');
      const fname = norm(f.Name || f.FormulationName);
      const linked = catTrials.filter(t => norm(t.FormulationName) === fname || String(t.FormulationID || '') === fid);
      if (linked.length === 0) return true;
      return !linked.some(t => (t.IsCompleted || t.ControlFinalized) && hasObservations(t));
    });
    const md = incompleteForms.length === 0
      ? `All **${catForms.length}** ${activeCategory} formulations have at least one completed trial with observations.`
      : `Found **${incompleteForms.length}** of **${catForms.length}** ${activeCategory} formulation(s) with no completed observations:\n\n${incompleteForms.slice(0, 20).map(f => `• [🧪 Formula: ${f.Name}](#/formulations?focus=${encodeURIComponent(f.Name)})`).join('\n')}`;
    return {
      matched: true,
      intent: 'UNCOMPLETED_FORMULATIONS',
      provenance: 'Database Intelligence',
      summary: md,
      data: { count: incompleteForms.length, formulations: incompleteForms.map(f => f.Name) }
    };
  }

  // 4. "Which projects have incomplete data?"
  if (/\bprojects?\b.*\bincomplete\b/i.test(qLower)) {
    const incompleteProjs = catProjects.filter(p => {
      const pid = String(p.ID || p.id || '');
      const pTrials = catTrials.filter(t => String(t.ProjectID || t.ProjectId || '') === pid);
      if (pTrials.length === 0) return true;
      return pTrials.some(t => !hasObservations(t) || getTrialCalculatedEfficacy(t, activeCategory) === null);
    });
    const md = incompleteProjs.length === 0
      ? `All **${catProjects.length}** ${activeCategory} projects have complete trial observations.`
      : `Found **${incompleteProjs.length}** of **${catProjects.length}** ${activeCategory} project(s) with missing or incomplete trial observations:\n\n${incompleteProjs.slice(0, 15).map(p => `• **${p.ProjectName || p.Name || p.ID}**`).join('\n')}`;
    return {
      matched: true,
      intent: 'INCOMPLETE_PROJECTS',
      provenance: 'Database Intelligence',
      summary: md,
      data: { count: incompleteProjs.length }
    };
  }

  // 5. "Find all trials where efficacy decreased after rainfall"
  if (/\b(efficacy|control)\b.*\b(decreased|dropped|reduced|fell)\b.*\b(rain|rainfall)\b/i.test(qLower) || /\brainfall\b.*\b(decreased|dropped|washoff)\b/i.test(qLower)) {
    const rainDropTrials = catTrials.filter(t => {
      const hadRain = Number(t.Rainfall || 0) > 0 || /\brain|washoff|rain_flush\b/i.test(String(t.Notes || ''));
      if (!hadRain) return false;
      const obs = safeJsonParse(t.EfficacyDataJSON, [])
        .map(o => {
          const rawEff = o?.controlPct ?? o?.control ?? o?.Control ?? o?.wce ?? o?.efficacy ?? o?.Efficacy ?? o?.percentControl ?? o?.PercentControl ?? o?.mortality ?? o?.Mortality ?? o?.vigorImprovementPct;
          const effVal = (rawEff === null || rawEff === undefined || rawEff === '') ? NaN : Number(rawEff);
          return {
            daa: Number(o?.daa ?? o?.daysAfterApplication ?? o?.day ?? 0),
            eff: effVal
          };
        })
        .filter(o => Number.isFinite(o.eff))
        .sort((a, b) => a.daa - b.daa);
      for (let i = 1; i < obs.length; i++) {
        if (obs[i].eff < obs[i - 1].eff) return true;
      }
      return Number(t.Rainfall || 0) > 0 && (getTrialCalculatedEfficacy(t, activeCategory) ?? 100) < effThreshold;
    });
    const md = rainDropTrials.length === 0
      ? `No ${activeCategory} trials in the database recorded both rainfall and an efficacy drop.`
      : `Found **${rainDropTrials.length} ${activeCategory} trial(s)** with recorded rainfall and an efficacy drop:\n\n| Field Plot Trial Link | Target | Rainfall | Efficacy | Control |\n| --- | --- | --- | --- | --- |\n${rainDropTrials.slice(0, 12).map(t => {
        const eff = getTrialCalculatedEfficacy(t, activeCategory);
        const days = getTrialDays(t);
        return `| [🔬 Trial: ${t.FormulationName || 'Unknown'} @ ${extractCleanDosage(t)} (${t.ID})](#/trials?focus=${encodeURIComponent(t.ID)}) | ${getTrialTarget(t)} | ${t.Rainfall || 'Logged'} mm | ${eff !== null ? `${Math.round(eff)}%` : 'N/A'} | ${days}d |`;
      }).join('\n')}`;
    return {
      matched: true,
      intent: 'RAINFALL_IMPACT_QUERY',
      provenance: 'Database Intelligence',
      summary: md,
      data: { count: rainDropTrials.length }
    };
  }

  // 6. "Show the complete history of <formulation>" (with honest pagination & hidden-record disclosure)
  if (/\bcomplete history\b|\bfull history\b|\btrial history\b/i.test(qLower)) {
    const formNames = Array.from(new Set([...catForms.map(f => f.Name), ...catTrials.map(t => t.FormulationName)].filter(Boolean)));
    const matchedForm = findFuzzyEntityInQuery(qLower, formNames);
    if (matchedForm) {
      const hist = getFormulationHistory(matchedForm, { trials, formulations, activeCategory });
      const pageSize = Number(context.historyPageSize || 50);
      const pageNum = Math.max(1, Number(context.historyPage || 1));
      const startIdx = (pageNum - 1) * pageSize;
      const pageRows = hist.trials.slice(startIdx, startIdx + pageSize);
      const hiddenCount = Math.max(0, hist.trialCount - (startIdx + pageRows.length));
      const rangeNote = hiddenCount > 0
        ? `\n\n*Showing ${startIdx + 1}–${startIdx + pageRows.length} of ${hist.trialCount} records (${hiddenCount} additional record(s) not shown in this page).*`
        : '';
      const md = hist.trialCount === 0
        ? `[🧪 Formula: ${matchedForm}](#/formulations?focus=${encodeURIComponent(matchedForm)}) has **0 recorded trials** in ${activeCategory}.`
        : `Trial history for [🧪 Formula: ${matchedForm}](#/formulations?focus=${encodeURIComponent(matchedForm)}) (**${hist.trialCount} total trial(s)**):\n\n| Field Plot Trial Link | Target | Date | Efficacy | Control | Status |\n| --- | --- | --- | --- | --- | --- |\n${pageRows.map(t => `| [🔬 Trial: ${t.formulation} @ ${t.dosage} (${t.id})](#/trials?focus=${encodeURIComponent(t.id)}) | ${t.target} | ${t.date} | ${t.efficacy !== null ? `${Math.round(t.efficacy)}%` : 'Pending'} | ${t.controlDays}d | ${t.finalized ? 'Finalized' : 'Active'} |`).join('\n')}${rangeNote}`;
      return {
        matched: true,
        intent: 'FORMULATION_HISTORY',
        provenance: 'Database Intelligence',
        summary: md,
        data: { ...hist, shownCount: pageRows.length, hiddenCount, page: pageNum }
      };
    }
  }

  // 7. "Show all formulations tested against <target>"
  if (/\ball formulations?\b.*\bagainst\b/i.test(qLower)) {
    const target = findFuzzyEntityInQuery(qLower, KNOWN_AGRONOMIC_TARGETS);
    if (target) {
      const res = searchDatabase({ trials, formulations, projects, activeCategory, filters: { target } });
      const uniqueForms = Array.from(new Set(res.trials.map(t => t.FormulationName).filter(Boolean)));
      const md = uniqueForms.length === 0
        ? `No formulations found tested against **${target}** in ${activeCategory}.`
        : `Found **${uniqueForms.length} formulation(s)** tested against **${target}** across **${res.trials.length} plot(s)**:\n\n${uniqueForms.slice(0, 20).map(fn => `• [🧪 Formula: ${fn}](#/formulations?focus=${encodeURIComponent(fn)})`).join('\n')}`;
      return {
        matched: true,
        intent: 'TARGET_FORMULATIONS',
        provenance: 'Database Intelligence',
        summary: md,
        data: { target, formulations: uniqueForms, trialCount: res.trials.length }
      };
    }
  }

  // 8. Multi-collection schema-aware lookup (blocks, organisations, sprayLogs, analysisLogs, ingredients)
  const colMatch =
    (/\bspray\s*logs?\b/i.test(qLower) && 'sprayLogs') ||
    (/\banalysis\s*logs?\b/i.test(qLower) && 'analysisLogs') ||
    (/\bblocks?\b/i.test(qLower) && /\b(list|show|all|find|get|count|how many)\b/i.test(qLower) && 'blocks') ||
    (/\borganisations?\b|\borganizations?\b/i.test(qLower) && /\b(list|show|all|find|get|count|how many)\b/i.test(qLower) && 'organisations') ||
    (/\bingredients?\b/i.test(qLower) && /\b(list|show|all|find|get|count|how many)\b/i.test(qLower) && 'ingredients') ||
    null;

  if (colMatch) {
    const colRes = runSchemaAwareDatabaseQuery({
      collection: colMatch,
      trials,
      formulations,
      ingredients: context.ingredients || [],
      projects,
      blocks: context.blocks || [],
      organisations: context.organisations || [],
      sprayLogs: context.sprayLogs || [],
      analysisLogs: context.analysisLogs || [],
      activeCategory,
      limit: 50,
    });
    const summary = colRes.totalMatched === 0
      ? `No **${colMatch}** records are currently loaded or recorded for ${activeCategory}.`
      : `Found **${colRes.totalMatched}** **${colMatch}** record(s) (showing ${colRes.showingCount}${colRes.hiddenCount > 0 ? `, ${colRes.hiddenCount} additional` : ''}):\n\n` +
        colRes.rows.slice(0, 20).map(r => `• **${r.Name || r.ProjectName || r.Type || r.TrialID || r.id}** (ID: ${r.id})`).join('\n');
    return {
      matched: true,
      intent: 'SCHEMA_COLLECTION_QUERY',
      provenance: 'Database Intelligence',
      summary,
      data: colRes,
    };
  }

  return null;
}
