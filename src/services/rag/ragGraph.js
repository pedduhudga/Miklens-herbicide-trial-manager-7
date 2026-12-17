// src/services/rag/ragGraph.js
// Lightweight Zero-Token Client-Side Agronomic Knowledge Graph (GraphRAG)
// Links Ingredients <-> Formulations <-> Trials <-> Targets <-> Weather/Locations in <3ms
// Enables multi-hop retrieval and compact, token-dense context injection without extra LLM calls.

import { safeJsonParse } from '../../utils/helpers.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays } from '../../utils/trialLifecycle.js';
import { extractCleanDosage } from '../../utils/trialDoctorFixer.js';

function norm(str = '') {
  return String(str || '').trim().toLowerCase();
}

function getTrialControlDays(t) {
  const hasExpDur = t.FinalControlDuration !== undefined && t.FinalControlDuration !== null && String(t.FinalControlDuration).trim() !== '';
  return hasExpDur ? Number(t.FinalControlDuration) : Number(calculateEffectiveControlDays(t) || 0);
}

/**
 * Builds an in-memory Knowledge Graph for the active category.
 */
export function buildAgronomicKnowledgeGraph({
  trials = [],
  formulations = [],
  ingredients = [],
  activeCategory = 'herbicide'
}) {
  const cat = norm(activeCategory || 'herbicide');
  const catTrials = (trials || []).filter(t => norm(t.Category || 'herbicide') === cat);
  const catFormulations = (formulations || []).filter(f => norm(f.Category || 'herbicide') === cat);
  const catIngredients = (ingredients || []).filter(i => !i.Category || norm(i.Category) === cat);

  const formulationNodes = new Map(); // id -> node
  const formNameToId = new Map();
  const ingredientToFormIds = new Map();
  const moaToIngredientNames = new Map();
  const trialNodes = new Map(); // id -> node
  const targetToTrialIds = new Map();
  const investigatorToTrialIds = new Map();
  const cropToTrialIds = new Map();
  const projectToTrialIds = new Map();
  const rainyTrialIds = new Set();

  // Index Ingredient MoA metadata
  for (const ing of catIngredients) {
    const ingName = String(ing.Name || ing.IngredientName || '').trim();
    const moa = String(ing.HRAC || ing.ModeOfAction || '').trim();
    if (ingName && moa) {
      const mKey = norm(moa);
      if (!moaToIngredientNames.has(mKey)) moaToIngredientNames.set(mKey, new Set());
      moaToIngredientNames.get(mKey).add(ingName);
    }
  }

  // 1. Index Formulations & Ingredient -> Formulation edges
  for (const f of catFormulations) {
    const fid = String(f.ID || f.id || f.Name || '');
    const fname = String(f.Name || f.FormulationName || '').trim();
    if (!fid || !fname) continue;

    let ingList = [];
    const parsed = Array.isArray(f.Ingredients) && f.Ingredients.length > 0
      ? f.Ingredients
      : safeJsonParse(f.IngredientsJSON, []);
    if (Array.isArray(parsed)) {
      ingList = parsed
        .map(i => ({
          name: String(i?.name || i?.IngredientName || '').trim(),
          qty: i?.quantity ?? i?.Amount ?? i?.qty ?? '',
          unit: i?.unit || 'ml'
        }))
        .filter(i => i.name.length > 0);
    }

    formulationNodes.set(fid, {
      id: fid,
      name: fname,
      code: f.Code || '',
      ingredients: ingList,
      trialIds: []
    });
    formNameToId.set(norm(fname), fid);

    for (const ing of ingList) {
      const ingKey = norm(ing.name);
      if (!ingredientToFormIds.has(ingKey)) ingredientToFormIds.set(ingKey, new Set());
      ingredientToFormIds.get(ingKey).add(fid);
    }
  }

  // 2. Index Trials & Formulation -> Trial & Trial -> Target edges
  for (const t of catTrials) {
    const tid = String(t.ID || t.id || '');
    if (!tid) continue;
    const fname = String(t.FormulationName || '').trim();
    const fid = String(t.FormulationID || t.FormulationId || '') || formNameToId.get(norm(fname)) || '';
    const target = String(
      t.WeedSpecies || t.WeedTarget || t.DiseaseTarget || t.PestTarget ||
      t.NutrientType || t.BiostimulantType || t.Target || ''
    ).trim();
    const eff = getTrialCalculatedEfficacy(t, cat);
    const effNum = eff !== null && !isNaN(eff) ? Math.round(eff) : null;
    const days = getTrialControlDays(t);
    const finalized = Boolean(t.IsCompleted || t.ControlFinalized);
    const investigator = String(t.InvestigatorName || t.InvestigatorEmail || t.SharedBy || t.CreatedBy || '').trim();
    const crop = String(t.Crop || '').trim();
    const projectId = String(t.ProjectID || t.ProjectId || '').trim();
    const rainfall = Number(t.Rainfall || 0);
    const isRainy = rainfall > 0 || /\brain|washoff|monsoon\b/i.test(String(t.Notes || ''));
    const photoCount = (Array.isArray(safeJsonParse(t.PhotoURLs, [])) ? safeJsonParse(t.PhotoURLs, []).length : 0) +
      (Array.isArray(safeJsonParse(t.WeedPhotosJSON, [])) ? safeJsonParse(t.WeedPhotosJSON, []).length : 0);

    const tNode = {
      id: tid,
      formulationId: fid,
      formulationName: fname,
      dosage: extractCleanDosage(t),
      target: target || 'Mixed',
      crop: crop || 'Non-Crop',
      investigator: investigator || 'Unassigned',
      projectId,
      rainfall,
      isRainy,
      photoCount,
      efficacy: effNum,
      controlDays: days,
      finalized
    };
    trialNodes.set(tid, tNode);

    if (fid && formulationNodes.has(fid)) {
      formulationNodes.get(fid).trialIds.push(tid);
    }

    if (target) {
      const tgtKey = norm(target);
      if (!targetToTrialIds.has(tgtKey)) targetToTrialIds.set(tgtKey, new Set());
      targetToTrialIds.get(tgtKey).add(tid);
    }
    if (investigator) {
      const invKey = norm(investigator);
      if (!investigatorToTrialIds.has(invKey)) investigatorToTrialIds.set(invKey, new Set());
      investigatorToTrialIds.get(invKey).add(tid);
    }
    if (crop) {
      const cropKey = norm(crop);
      if (!cropToTrialIds.has(cropKey)) cropToTrialIds.set(cropKey, new Set());
      cropToTrialIds.get(cropKey).add(tid);
    }
    if (projectId) {
      if (!projectToTrialIds.has(projectId)) projectToTrialIds.set(projectId, new Set());
      projectToTrialIds.get(projectId).add(tid);
    }
    if (isRainy) {
      rainyTrialIds.add(tid);
    }
  }

  return {
    category: cat,
    formulationNodes,
    formNameToId,
    ingredientToFormIds,
    moaToIngredientNames,
    trialNodes,
    targetToTrialIds,
    investigatorToTrialIds,
    cropToTrialIds,
    projectToTrialIds,
    rainyTrialIds,
    ingredientCount: catIngredients.length,
    nodeCount: formulationNodes.size + trialNodes.size + ingredientToFormIds.size + targetToTrialIds.size + investigatorToTrialIds.size + cropToTrialIds.size + projectToTrialIds.size
  };
}

const GRAPHRAG_ENTITY_STOPWORDS = new Set([
  'control', 'untreated', 'check', 'herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant',
  'trial', 'trials', 'formula', 'formulas', 'formulation', 'formulations', 'weed', 'weeds',
  'disease', 'pest', 'crop', 'best', 'top', 'weather', 'rain', 'temp', 'temperature', 'wind',
  'humidity', 'last', 'month', 'this', 'recent', 'active', 'finalized', 'target', 'dosage', 'dose'
]);

const MAX_GRAPH_FORMULATIONS = 5;
const MAX_GRAPH_TRIALS_PER_FORMULATION = 15;
const MAX_GRAPH_EDGES = 60;

function hasExactOrBoundaryTerm(haystack, needle) {
  const n = norm(needle);
  if (!n || n.length < 2) return false;
  if (n.length > 4) return haystack.includes(n);
  const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(haystack);
}

/**
 * Multi-hop GraphRAG traversal for a query + conversation history.
 * Enforces strict formulation/edge budgets so broad or temporal queries never explode to hundreds of hops.
 */
export function traverseKnowledgeGraph(graph, { query = '', conversationHistory = [], resolvedFormulation = '' } = {}) {
  if (!graph) {
    return { matchedFormulationIds: new Set(), matchedTrialIds: new Set(), graphSummary: '', stats: { nodesVisited: 0, edgesTraversed: 0, linkedTrialsCount: 0 } };
  }

  const qLower = norm(query);
  const isBroadOrTemporal = /\b(last\s+month|this\s+month|recent|latest|last\s+week|this\s+week|weather|rain|rainfall|temperature|wind|humidity|all\s+trials|all\s+formulas?|portfolio|leaderboard|overview|summary)\b/i.test(qLower);
  const isReferentialFollowUp = /\b(it|its|that|this|those|them|same|above|previous|dose|dosage|ingredients?|recipe|how\s+long|how\s+many\s+days|why)\b/i.test(qLower);

  const histUserText = (Array.isArray(conversationHistory) && isReferentialFollowUp && !isBroadOrTemporal)
    ? conversationHistory.filter(m => m?.role === 'user').slice(-3).map(m => norm(m?.content || '')).join(' ')
    : '';

  const matchedFormulationIds = new Set();
  const matchedTrialIds = new Set();
  let edgesTraversed = 0;

  // Hop 0: Explicit resolved formulation or Trial ID
  if (resolvedFormulation && !GRAPHRAG_ENTITY_STOPWORDS.has(norm(resolvedFormulation))) {
    const fKey = norm(resolvedFormulation);
    if (graph.formNameToId.has(fKey)) {
      matchedFormulationIds.add(graph.formNameToId.get(fKey));
    } else {
      for (const [fid, fNode] of graph.formulationNodes.entries()) {
        if (matchedFormulationIds.size >= MAX_GRAPH_FORMULATIONS) break;
        if (norm(fNode.name).includes(fKey)) matchedFormulationIds.add(fid);
      }
    }
  }

  // Hop 1: Ingredient -> Formulation (score overlap in current query)
  const formIngHits = new Map();
  for (const [ingKey, fids] of graph.ingredientToFormIds.entries()) {
    if (edgesTraversed >= MAX_GRAPH_EDGES) break;
    if (ingKey.length >= 3 && !GRAPHRAG_ENTITY_STOPWORDS.has(ingKey) && qLower.includes(ingKey)) {
      edgesTraversed += Math.min(fids.size, MAX_GRAPH_TRIALS_PER_FORMULATION);
      for (const fid of fids) {
        formIngHits.set(fid, (formIngHits.get(fid) || 0) + 1);
      }
    }
  }
  if (formIngHits.size > 0) {
    const sortedHits = Array.from(formIngHits.entries()).sort((a, b) => b[1] - a[1]);
    const topHitCount = sortedHits[0][1];
    sortedHits.filter(([, cnt]) => cnt === topHitCount && cnt >= 1).slice(0, 2).forEach(([fid]) => {
      if (matchedFormulationIds.size < MAX_GRAPH_FORMULATIONS) {
        matchedFormulationIds.add(fid);
      }
    });
  }

  // Hop 1b: Formulation Name in query (or referential user history if none matched yet and not broad/temporal)
  if (matchedFormulationIds.size === 0) {
    const searchTexts = histUserText ? [qLower, histUserText] : [qLower];
    for (const haystack of searchTexts) {
      if (matchedFormulationIds.size > 0) break;
      for (const [fnameNorm, fid] of graph.formNameToId.entries()) {
        if (matchedFormulationIds.size >= MAX_GRAPH_FORMULATIONS || edgesTraversed >= MAX_GRAPH_EDGES) break;
        if (GRAPHRAG_ENTITY_STOPWORDS.has(fnameNorm)) continue;
        if (hasExactOrBoundaryTerm(haystack, fnameNorm)) {
          matchedFormulationIds.add(fid);
          edgesTraversed++;
        }
      }
    }
  }

  // Hop 2: Formulation -> Linked Trials (strictly capped)
  for (const fid of matchedFormulationIds) {
    if (edgesTraversed >= MAX_GRAPH_EDGES) break;
    const fNode = graph.formulationNodes.get(fid);
    if (!fNode) continue;
    let addedForForm = 0;
    for (const tid of fNode.trialIds) {
      if (addedForForm >= MAX_GRAPH_TRIALS_PER_FORMULATION || edgesTraversed >= MAX_GRAPH_EDGES) break;
      matchedTrialIds.add(tid);
      addedForForm++;
      edgesTraversed++;
    }
  }

  // Hop 1c: Target / Investigator / Crop / Rainy conditions -> Trials (multi-hop intersection when combined, capped)
  const matchedTargets = [];
  const targetHits = new Set();
  for (const [tgtKey, tids] of graph.targetToTrialIds.entries()) {
    if (edgesTraversed >= MAX_GRAPH_EDGES) break;
    if (tgtKey.length >= 3 && !GRAPHRAG_ENTITY_STOPWORDS.has(tgtKey) && qLower.includes(tgtKey)) {
      matchedTargets.push(tgtKey);
      let added = 0;
      for (const tid of tids) {
        if (added >= MAX_GRAPH_TRIALS_PER_FORMULATION || edgesTraversed >= MAX_GRAPH_EDGES) break;
        targetHits.add(tid);
        added++;
        edgesTraversed++;
      }
    }
  }
  const invHits = new Set();
  if (graph.investigatorToTrialIds) {
    for (const [invKey, tids] of graph.investigatorToTrialIds.entries()) {
      if (edgesTraversed >= MAX_GRAPH_EDGES) break;
      if (invKey.length >= 3 && !GRAPHRAG_ENTITY_STOPWORDS.has(invKey) && qLower.includes(invKey)) {
        let added = 0;
        for (const tid of tids) {
          if (added >= MAX_GRAPH_TRIALS_PER_FORMULATION || edgesTraversed >= MAX_GRAPH_EDGES) break;
          invHits.add(tid);
          added++;
          edgesTraversed++;
        }
      }
    }
  }
  const cropHits = new Set();
  if (graph.cropToTrialIds) {
    for (const [cropKey, tids] of graph.cropToTrialIds.entries()) {
      if (edgesTraversed >= MAX_GRAPH_EDGES) break;
      if (cropKey.length >= 3 && !GRAPHRAG_ENTITY_STOPWORDS.has(cropKey) && qLower.includes(cropKey)) {
        let added = 0;
        for (const tid of tids) {
          if (added >= MAX_GRAPH_TRIALS_PER_FORMULATION || edgesTraversed >= MAX_GRAPH_EDGES) break;
          cropHits.add(tid);
          added++;
          edgesTraversed++;
        }
      }
    }
  }
  const wantsRainy = /\b(rain|rainy|rainfall|monsoon|washoff|wet)\b/i.test(qLower);

  // If multiple constraints are present (e.g. formulation/ingredient + investigator + target + rainy), intersect them cleanly
  const constraintSets = [
    matchedTrialIds.size > 0 ? matchedTrialIds : null,
    targetHits.size > 0 ? targetHits : null,
    invHits.size > 0 ? invHits : null,
    cropHits.size > 0 ? cropHits : null,
    (wantsRainy && graph.rainyTrialIds?.size > 0) ? graph.rainyTrialIds : null
  ].filter(Boolean);

  if (constraintSets.length > 1) {
    const intersected = new Set(constraintSets[0]);
    for (let i = 1; i < constraintSets.length; i++) {
      for (const id of intersected) {
        if (!constraintSets[i].has(id)) intersected.delete(id);
      }
    }
    if (intersected.size > 0) {
      matchedTrialIds.clear();
      intersected.forEach(id => matchedTrialIds.add(id));
    } else {
      for (const s of constraintSets.slice(1)) s.forEach(id => matchedTrialIds.add(id));
    }
  } else if (constraintSets.length === 1) {
    constraintSets[0].forEach(id => matchedTrialIds.add(id));
  }

  // Build compact token-efficient Graph Summary (only when entities were matched)
  const lines = [];
  if (matchedFormulationIds.size > 0) {
    for (const fid of Array.from(matchedFormulationIds).slice(0, 3)) {
      const fNode = graph.formulationNodes.get(fid);
      if (!fNode) continue;
      const linked = fNode.trialIds.map(id => graph.trialNodes.get(id)).filter(Boolean);
      const trialBriefs = linked
        .sort((a, b) => (b.controlDays - a.controlDays) || ((b.efficacy ?? -1) - (a.efficacy ?? -1)))
        .slice(0, 8)
        .map(t => `${t.id}[${t.dosage}, ${t.target}, ${t.efficacy != null ? `${t.efficacy}%` : 'pending'}, ${t.controlDays}d${t.finalized ? ' FINALIZED' : ''}]`)
        .join('; ');
      lines.push(`• Formula "${fNode.name}" (${fNode.ingredients.length} ing.) -> ${linked.length} trial(s): ${trialBriefs || '0 recorded trials'}`);
    }
  }

  const graphSummary = lines.length > 0
    ? `=== GRAPHRAG MULTI-HOP ENTITY MAP ===\n${lines.join('\n')}\n=== END GRAPHRAG ===`
    : '';

  return {
    matchedFormulationIds,
    matchedTrialIds,
    matchedTargets,
    graphSummary,
    stats: {
      nodesVisited: graph.nodeCount,
      edgesTraversed,
      linkedTrialsCount: matchedTrialIds.size
    }
  };
}

/**
 * Deterministic 0-Token Fact Answer Synthesizer from the Knowledge Graph.
 * Returns a verified markdown summary when a specific formulation is resolved, or null if open-ended.
 */
export function solveFactQueryLocally(graph, { query = '', conversationHistory = [], resolvedFormulation = '' } = {}) {
  if (!graph || !resolvedFormulation) return null;
  const traversal = traverseKnowledgeGraph(graph, { query, conversationHistory, resolvedFormulation });
  if (traversal.matchedFormulationIds.size === 0) return null;

  const fid = Array.from(traversal.matchedFormulationIds)[0];
  const fNode = graph.formulationNodes.get(fid);
  if (!fNode) return null;

  const linked = fNode.trialIds.map(id => graph.trialNodes.get(id)).filter(Boolean)
    .sort((a, b) => (b.controlDays - a.controlDays) || ((b.efficacy ?? -1) - (a.efficacy ?? -1)));

  const maxEff = linked.reduce((mx, t) => (t.efficacy != null && t.efficacy > mx ? t.efficacy : mx), -1);
  const maxDays = linked.reduce((mx, t) => (t.controlDays > mx ? t.controlDays : mx), 0);
  const finalizedCount = linked.filter(t => t.finalized).length;

  const ingText = fNode.ingredients.length > 0
    ? fNode.ingredients.map(i => `${i.name}${i.qty !== '' ? ` (${i.qty} ${i.unit})` : ''}`).join(', ')
    : 'No ingredients listed';

  const summaryLine = linked.length === 0
    ? `[🧪 Formula: ${fNode.name}](#/formulations?focus=${encodeURIComponent(fNode.name)}) has **0 recorded Field Plot Trials** in the ${graph.category.toUpperCase()} database.`
    : `[🧪 Formula: ${fNode.name}](#/formulations?focus=${encodeURIComponent(fNode.name)}) has **${linked.length} Field Plot Trial(s)** (${finalizedCount} finalized) with peak efficacy of **${maxEff >= 0 ? `${maxEff}%` : 'Pending'}** and maximum control duration of **${maxDays > 0 ? `${maxDays} days` : '0 days (single-day / baseline only)'}**.`;

  let md = `${summaryLine}\n\n- **Verified Recipe (${fNode.ingredients.length} ingredients):** ${ingText}\n`;

  if (linked.length > 0) {
    md += `\n| Field Plot Trial Link | Target | Peak Efficacy | Control Duration | Status |\n| --- | --- | --- | --- | --- |\n`;
    linked.slice(0, 15).forEach(t => {
      const link = `[🔬 Trial: ${fNode.name} @ ${t.dosage} (${t.id})](#/trials?focus=${t.id})`;
      const effStr = t.efficacy != null ? `${t.efficacy}%` : 'Pending';
      const daysStr = t.controlDays > 0 ? `${t.controlDays}d` : '0d (single-day)';
      const stStr = t.finalized ? 'Finalized' : 'Active';
      md += `| ${link} | ${t.target} | ${effStr} | ${daysStr} | ${stStr} |\n`;
    });
  }

  return md;
}
