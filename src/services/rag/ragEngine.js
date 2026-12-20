// src/services/rag/ragEngine.js
// Master Next-Generation RAG Engine 2.0 for Miklens Trial Manager
// Completely free, zero Firebase quota consumption, ultra-fast client-side hybrid retrieval (BM25 + 512D Vector).

import { generateCategoryChunks } from './ragChunker.js';
import { BM25Index } from './ragBM25.js';
import { generateLocalSemanticVector, VECTOR_DIM, LOCAL_VECTOR_VERSION, EMBEDDING_MODEL_VERSION, embedDocumentsBatch, embedQueryText } from './ragVector.js';
import { executeHybridRAGSearch, findFuzzyEntityInQuery, KNOWN_AGRONOMIC_TARGETS } from './ragHybridSearch.js';
import { getStoredChunks, putStoredChunks, clearCategoryRAG, getRAGMeta, setRAGMeta, getStoredEmbeddings, putStoredEmbeddings, deleteChunksForEntities } from './ragStore.js';
import { buildAgronomicKnowledgeGraph, traverseKnowledgeGraph, solveFactQueryLocally } from './ragGraph.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays } from '../../utils/trialLifecycle.js';
import { extractCleanDosage } from '../../utils/trialDoctorFixer.js';
import { isControlPlotTrial } from '../../utils/helpers.js';
import { logger } from '../../utils/logger.js';

export const FORMULATION_ENTITY_STOPWORDS = new Set([
  'control', 'untreated', 'check', 'herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant',
  'trial', 'trials', 'formula', 'formulas', 'formulation', 'formulations', 'weed', 'weeds',
  'disease', 'pest', 'crop', 'best', 'top', 'good', 'poor', 'fair', 'excellent', 'weather',
  'rain', 'rainfall', 'temp', 'temperature', 'wind', 'humidity', 'last', 'month', 'this',
  'recent', 'active', 'finalized', 'target', 'dosage', 'dose', 'rate', 'days', 'day', 'plot',
  'plots', 'std', 'standard', 'water', 'mix', 'same', 'all', 'summary', 'overview', 'report'
]);

/**
 * Filters category trials by natural-language temporal phrases ("last month", "this month", "recent", "last week")
 * relative to `nowDate`, safely skipping records without parseable dates.
 */
export function filterTrialsByTemporalWindow(trials = [], query = '', nowDate = new Date()) {
  const qLower = String(query || '').toLowerCase();
  const isLastMonth = /\blast\s+month\b/i.test(qLower);
  const isThisMonth = /\bthis\s+month\b/i.test(qLower);
  const isLastWeek = /\b(?:last\s+week|past\s+7\s+days)\b/i.test(qLower);
  const isThisWeek = /\bthis\s+week\b/i.test(qLower);
  const isRecent = /\b(?:recent|recently|latest|last\s+30\s+days|past\s+month)\b/i.test(qLower);

  const monthLookup = {
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11,
  };
  const namedMonthMatch = qLower.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s*,?\s*(20\d{2}))?\b/i);
  const yearOnlyMatch = !namedMonthMatch ? qLower.match(/\b(?:in|of|from|during|year)\s+(20\d{2})\b/i) : null;

  if (!isLastMonth && !isThisMonth && !isLastWeek && !isThisWeek && !isRecent && !namedMonthMatch && !yearOnlyMatch) {
    return { matched: false, label: '', windowTrials: trials };
  }

  const ref = nowDate instanceof Date && Number.isFinite(nowDate.getTime()) ? nowDate : new Date();
  let startMs = null;
  let endMs = null;
  let label = '';

  if (namedMonthMatch) {
    const mKey = namedMonthMatch[1].toLowerCase();
    const mIdx = monthLookup[mKey];
    let yr = namedMonthMatch[2] ? parseInt(namedMonthMatch[2], 10) : ref.getFullYear();
    if (!namedMonthMatch[2] && mIdx > ref.getMonth()) yr -= 1;
    startMs = new Date(yr, mIdx, 1).getTime();
    endMs = new Date(yr, mIdx + 1, 0, 23, 59, 59, 999).getTime();
    const prettyMonth = new Date(yr, mIdx, 1).toLocaleString('en-US', { month: 'long' });
    label = `${prettyMonth} ${yr}`;
  } else if (yearOnlyMatch) {
    const yr = parseInt(yearOnlyMatch[1], 10);
    startMs = new Date(yr, 0, 1).getTime();
    endMs = new Date(yr, 11, 31, 23, 59, 59, 999).getTime();
    label = `${yr}`;
  } else if (isThisMonth) {
    startMs = new Date(ref.getFullYear(), ref.getMonth(), 1).getTime();
    endMs = new Date(ref.getFullYear(), ref.getMonth() + 1, 0, 23, 59, 59, 999).getTime();
    label = 'this month';
  } else if (isLastMonth) {
    const prevMonthYear = ref.getMonth() === 0 ? ref.getFullYear() - 1 : ref.getFullYear();
    const prevMonthIdx = ref.getMonth() === 0 ? 11 : ref.getMonth() - 1;
    startMs = new Date(prevMonthYear, prevMonthIdx, 1).getTime();
    endMs = new Date(prevMonthYear, prevMonthIdx + 1, 0, 23, 59, 59, 999).getTime();
    label = 'last month';
  } else if (isLastWeek || isThisWeek) {
    const dayMs = 86400000;
    endMs = ref.getTime() + dayMs;
    startMs = ref.getTime() - (isLastWeek ? 14 : 7) * dayMs;
    label = isLastWeek ? 'last week' : 'this week';
  } else if (isRecent) {
    endMs = ref.getTime() + 86400000;
    startMs = ref.getTime() - 30 * 86400000;
    label = 'last 30 days';
  }

  const windowTrials = (trials || []).filter(t => {
    const rawDate = t?.ApplicationDate || t?.Date || t?.StartDate || t?.CreatedAt || t?.createdAt || t?.Timestamp;
    if (!rawDate) return false;
    const ms = Date.parse(rawDate);
    if (!Number.isFinite(ms)) return false;
    return ms >= startMs && ms <= endMs;
  });

  return { matched: true, label, windowTrials };
}

// In-Memory Active Category Cache
const activeIndexCache = new Map();

// Deduplicate concurrent initRAGIndex calls for the same category + corpusHash + modelVersion
const inFlightInitCache = new Map();

// In-Memory Query LRU Cache
const queryCache = new Map();
const MAX_QUERY_CACHE_SIZE = 60;

function fnv1a64Hex(str = '') {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return ((h1 >>> 0).toString(16).padStart(8, '0')) + ((h2 >>> 0).toString(16).padStart(8, '0'));
}

/**
 * Computes a fast, collision-resistant content-addressed signature hash (v4) for a category's corpus.
 * Hashes normalized observation content (not just length), weather, formulation ingredients,
 * raw-material costs, and project metadata so any edit invalidates stale RAG caches.
 */
export function computeCorpusSignature({ trials = [], formulations = [], projects = [], ingredients = [], cat = 'herbicide' }) {
  const SCHEMA_VERSION = 'v5';
  const tSig = trials
    .filter(t => (t.Category || 'herbicide').toLowerCase() === cat)
    .map(t => {
      const obsHash = fnv1a64Hex(String(t.EfficacyDataJSON || '').trim());
      const wxSig = `${t.Temperature ?? ''},${t.Humidity ?? ''},${t.Rainfall ?? ''},${t.WindSpeed ?? ''}`;
      const targetSig = `${t.WeedSpecies || ''}|${t.WeedTarget || ''}|${t.DiseaseTarget || ''}|${t.PestTarget || ''}|${t.NutrientType || ''}|${t.BiostimulantType || ''}|${t.Target || ''}|${t.Crop || ''}`;
      const metaSig = `${t.Location || ''}|${t.InvestigatorName || ''}|${t.ProjectID || t.ProjectId || ''}|${fnv1a64Hex(String(t.Notes || t.Description || ''))}`;
      const photoSig = fnv1a64Hex(`${t.PhotoURLs || ''}|${t.WeedPhotosJSON || ''}`);
      return `${t.ID || t.id}:${t.FormulationName || ''}:${t.FormulationID || ''}:${t.Dosage || ''}:${t.IsCompleted || t.ControlFinalized ? 1 : 0}:${obsHash}:${t.FinalControlDuration ?? ''}:${wxSig}:${targetSig}:${metaSig}:${photoSig}:${t.UpdatedAt || t.Date || ''}`;
    })
    .sort()
    .join('|');
  const fSig = formulations
    .filter(f => (f.Category || 'herbicide').toLowerCase() === cat)
    .map(f => {
      const ingRaw = Array.isArray(f.Ingredients) ? JSON.stringify(f.Ingredients) : String(f.IngredientsJSON || '');
      const ingHash = fnv1a64Hex(ingRaw);
      const descHash = fnv1a64Hex(`${f.Notes || ''}|${f.Description || ''}`);
      return `${f.ID || f.id}:${f.Name || f.FormulationName || ''}:${f.Code || ''}:${f.Dosage || f.RecommendedDosage || ''}:${ingHash}:${descHash}:${f.UpdatedAt || ''}`;
    })
    .sort()
    .join('|');
  const iSig = ingredients
    .filter(i => (i.Category || 'herbicide').toLowerCase() === cat || !i.Category)
    .map(i => `${i.ID || i.id || i.Name}:${i.Name || i.IngredientName || ''}:${i.Type || ''}:${i.CostPerUnit || ''}:${i.Unit || ''}:${i.Supplier || ''}:${i.HRAC || i.ModeOfAction || ''}:${i.Notes || ''}`)
    .sort()
    .join('|');
  const pSig = projects
    .filter(p => (p.Category || 'herbicide').toLowerCase() === cat)
    .map(p => `${p.ID || p.id}:${p.ProjectName || p.Name || ''}:${p.Design || ''}:${p.Location || ''}:${p.Crop || ''}:${p.InvestigatorName || ''}:${p.Description || ''}`)
    .sort()
    .join('|');
  return fnv1a64Hex(`${SCHEMA_VERSION}_${VECTOR_DIM}_${cat}_${fnv1a64Hex(tSig)}_${fnv1a64Hex(fSig)}_${fnv1a64Hex(iSig)}_${fnv1a64Hex(pSig)}`);
}

/**
 * Initializes or incrementally updates the RAG index for a category
 * Runs non-blockingly without affecting UI responsiveness.
 */
export async function initRAGIndex({
  trials = [],
  formulations = [],
  projects = [],
  ingredients = [],
  activeCategory = 'herbicide',
  forceReindex = false,
  embeddingConfig = null
}) {
  const cat = (activeCategory || 'herbicide').toLowerCase();

  // Compute content-sensitive corpus signature hash (v5)
  const corpusHash = computeCorpusSignature({ trials, formulations, projects, ingredients, cat });
  const targetModelVersion = (embeddingConfig?.enabled && (embeddingConfig?.apiKey || embeddingConfig?.proxyUrl))
    ? (embeddingConfig.model ? `${embeddingConfig.model}@v1` : EMBEDDING_MODEL_VERSION)
    : LOCAL_VECTOR_VERSION;

  // Check in-memory cache first
  const existing = activeIndexCache.get(cat);
  if (!forceReindex && existing && existing.corpusHash === corpusHash && existing.vectorModelVersion === targetModelVersion) {
    return existing;
  }

  const flightKey = `${cat}::${corpusHash}::${targetModelVersion}`;
  if (!forceReindex && inFlightInitCache.has(flightKey)) {
    return inFlightInitCache.get(flightKey);
  }

  const initPromise = (async () => {

  // Check persistent IndexedDB cache
  const storedHash = await getRAGMeta(`hash_v4_${cat}`);
  let chunks = [];

  if (!forceReindex && storedHash === corpusHash) {
    chunks = await getStoredChunks(cat);
    if (chunks && chunks.length > 0) {
      logger.log(`[RAG Engine] Loaded ${chunks.length} cached chunks from IndexedDB for ${cat} in <5ms`);
    }
  }

  // Clear stale chunks/embeddings whenever the corpus signature changes or forceReindex is requested
  if (forceReindex || (storedHash && storedHash !== corpusHash)) {
    await clearCategoryRAG(cat).catch((err) => logger.warn('[RAG] Failed to clear stale category cache:', err?.message || err));
  }

  // If no valid cached chunks, generate fresh chunks from in-memory data
  if (!chunks || chunks.length === 0) {
    logger.log(`[RAG Engine] Building fresh multi-dimensional RAG chunks for ${cat}...`);
    chunks = generateCategoryChunks({
      trials,
      formulations,
      projects,
      ingredients,
      activeCategory: cat
    });

    // Clear category rows before writing the new chunk set so deleted trials never persist
    await clearCategoryRAG(cat).catch((err) => logger.warn('[RAG] Failed to clear category rows:', err?.message || err));
    await putStoredChunks(chunks).catch((err) => logger.warn('[RAG] Failed to persist chunks:', err?.message || err));
    await setRAGMeta(`hash_v4_${cat}`, corpusHash).catch((err) => logger.warn('[RAG] Failed to persist corpus hash:', err?.message || err));
  }

  // Build BM25 Inverted Index
  const bm25Index = new BM25Index().buildIndex(chunks);

  // Build / load versioned vector embeddings (never mix incompatible local and cloud vectors)
  const storedEmbList = (typeof getStoredEmbeddings === 'function')
    ? await getStoredEmbeddings(cat).catch(() => [])
    : [];
  const storedEmbMap = new Map(
    (Array.isArray(storedEmbList) ? storedEmbList : [])
      .filter(e => e && e.modelVersion === targetModelVersion && (Array.isArray(e.vector) || ArrayBuffer.isView(e.vector)) && e.vector.length > 0)
      .map(e => [e.id, e])
  );

  let activeModelVersion = targetModelVersion;
  let vectorEntries;
  const missingChunks = [];
  const reusableMap = new Map();

  for (const c of chunks) {
    const cachedEmb = storedEmbMap.get(c.id);
    if (cachedEmb && (!c.hash || cachedEmb.hash === c.hash)) {
      reusableMap.set(c.id, new Float32Array(cachedEmb.vector));
    } else {
      missingChunks.push(c);
    }
  }

  if (missingChunks.length > 0 && targetModelVersion !== LOCAL_VECTOR_VERSION) {
    const embRes = await embedDocumentsBatch(
      missingChunks.map(c => `${c.title || ''} ${c.text || ''}`),
      embeddingConfig
    );
    if (embRes.usedFallback) {
      // Embedding call failed or rate-limited: keep all vectors in compatible local 512D space
      activeModelVersion = LOCAL_VECTOR_VERSION;
      vectorEntries = chunks.map(chunk => ({
        id: chunk.id,
        vector: generateLocalSemanticVector(`${chunk.title || ''} ${chunk.text || ''}`),
        chunk
      }));
    } else {
      missingChunks.forEach((c, idx) => {
        reusableMap.set(c.id, embRes.vectors[idx]);
      });
      activeModelVersion = embRes.modelVersion;
      vectorEntries = chunks.map(chunk => ({
        id: chunk.id,
        vector: reusableMap.get(chunk.id) || generateLocalSemanticVector(`${chunk.title || ''} ${chunk.text || ''}`),
        chunk
      }));
      if (typeof putStoredEmbeddings === 'function') {
        await putStoredEmbeddings(
          missingChunks.map((c, idx) => ({
            id: c.id,
            category: cat,
            modelVersion: activeModelVersion,
            hash: c.hash || '',
            vector: embRes.vectors[idx]
          }))
        ).catch((err) => logger.warn('[RAG] Failed to persist embeddings:', err?.message || err));
      }
    }
  } else if (missingChunks.length === 0 && reusableMap.size === chunks.length && chunks.length > 0) {
    vectorEntries = chunks.map(chunk => ({
      id: chunk.id,
      vector: reusableMap.get(chunk.id),
      chunk
    }));
  } else {
    activeModelVersion = LOCAL_VECTOR_VERSION;
    const newlyComputedLocal = [];
    vectorEntries = chunks.map(chunk => {
      const existingVec = reusableMap.get(chunk.id);
      if (existingVec) {
        return { id: chunk.id, vector: existingVec, chunk };
      }
      const vec = generateLocalSemanticVector(`${chunk.title || ''} ${chunk.text || ''}`);
      newlyComputedLocal.push({
        id: chunk.id,
        category: cat,
        modelVersion: LOCAL_VECTOR_VERSION,
        hash: chunk.hash || '',
        vector: vec
      });
      return { id: chunk.id, vector: vec, chunk };
    });
    if (newlyComputedLocal.length > 0 && typeof putStoredEmbeddings === 'function') {
      // Persist local 512D vectors in background so subsequent loads skip recomputation
      putStoredEmbeddings(newlyComputedLocal).catch((err) =>
        logger.warn('[RAG] Failed to persist local embeddings:', err?.message || err)
      );
    }
  }

  const resolvedDim = vectorEntries[0]?.vector?.length || VECTOR_DIM;

  // Build Knowledge Graph for zero-token multi-hop traversal
  const knowledgeGraph = buildAgronomicKnowledgeGraph({
    trials,
    formulations,
    ingredients,
    activeCategory: cat
  });

  // Analyze chunk type distribution
  const typeDistribution = {};
  chunks.forEach(c => {
    const t = c.metadata?.chunkType || 'record';
    typeDistribution[t] = (typeDistribution[t] || 0) + 1;
  });

  const indexData = {
    category: cat,
    corpusHash,
    chunks,
    bm25Index,
    vectorEntries,
    knowledgeGraph,
    chunkCount: chunks.length,
    vectorDim: resolvedDim,
    vectorModelVersion: activeModelVersion,
    typeDistribution,
    timestamp: Date.now()
  };

  activeIndexCache.set(cat, indexData);
  logger.log(`[RAG Engine] Ready: ${chunks.length} chunks indexed for ${cat} (${activeModelVersion === LOCAL_VECTOR_VERSION ? 'BM25 + concept-cluster retrieval' : `BM25 + ${activeModelVersion}`})`);
  return indexData;
  })();

  inFlightInitCache.set(flightKey, initPromise);
  try {
    return await initPromise;
  } finally {
    inFlightInitCache.delete(flightKey);
  }
}

/**
 * Returns diagnostic statistics for the active category RAG index
 */
export function getRAGIndexStats(activeCategory = 'herbicide') {
  const cat = (activeCategory || 'herbicide').toLowerCase();
  const cached = activeIndexCache.get(cat);
  if (!cached) {
    return {
      isReady: false,
      category: cat,
      chunkCount: 0,
      vectorDim: VECTOR_DIM,
      typeDistribution: {}
    };
  }
  return {
    isReady: true,
    category: cat,
    chunkCount: cached.chunkCount,
    vectorDim: cached.vectorDim || VECTOR_DIM,
    typeDistribution: cached.typeDistribution || {},
    timestamp: cached.timestamp
  };
}

/**
 * Master Retrieval Function: Returns structured, citation-grounded RAG context
 * Latency: ~10-30ms
 */
/**
 * Performs a deterministic O(N) full-corpus scan across ALL category trials
 * so queries with 500+ trials (e.g. "best at 25ml/L and more control days")
 * never miss historical winners outside top-K semantic chunks.
 */
/**
 * Resolves a formulation entity from explicit `@pin`, current query, ingredient-list overlap,
 * or referential follow-ups while preventing generic stopwords ("control", "herbicide") and
 * broad/temporal follow-ups from locking stale/wrong entities.
 */
export function resolveFormulationFilter({ q = '', conversationHistory = [], catTrials = [], catFormulations = [] }) {
  const rawQuery = String(q || '');
  const qLower = rawQuery.toLowerCase();

  const candidateSet = new Set();
  (catTrials || []).forEach(t => {
    if (!t || isControlPlotTrial(t)) return;
    const name = String(t.FormulationName || '').trim();
    if (name && name.length >= 2 && !FORMULATION_ENTITY_STOPWORDS.has(name.toLowerCase())) {
      candidateSet.add(name);
    }
  });
  (catFormulations || []).forEach(f => {
    const name = String(f?.Name || f?.FormulationName || '').trim();
    if (name && name.length >= 2 && !FORMULATION_ENTITY_STOPWORDS.has(name.toLowerCase()) && !isControlPlotTrial({ FormulationName: name })) {
      candidateSet.add(name);
    }
  });
  const uniqueFormNames = Array.from(candidateSet).sort((a, b) => b.length - a.length);

  // 0. Respect explicit `@<formulation>` pin in current query
  const atPinMatch = rawQuery.match(/@([a-z0-9][a-z0-9+._ -]{1,40})/i);
  if (atPinMatch && atPinMatch[1]) {
    const pinTarget = atPinMatch[1].trim().toLowerCase();
    const pinnedMatch = uniqueFormNames.find(fn => fn.toLowerCase() === pinTarget)
      || findFuzzyEntityInQuery(pinTarget, uniqueFormNames);
    if (pinnedMatch && !FORMULATION_ENTITY_STOPWORDS.has(pinnedMatch.toLowerCase())) {
      return pinnedMatch;
    }
  }

  let formulationFilter = findFuzzyEntityInQuery(qLower, uniqueFormNames) || '';
  if (formulationFilter && FORMULATION_ENTITY_STOPWORDS.has(formulationFilter.toLowerCase())) {
    formulationFilter = '';
  }

  if (!formulationFilter && catFormulations.length > 0) {
    let bestIngHits = 0;
    let bestIngFormName = '';
    for (const f of catFormulations) {
      const fName = f.Name || f.FormulationName || '';
      if (!fName || FORMULATION_ENTITY_STOPWORDS.has(fName.toLowerCase()) || isControlPlotTrial({ FormulationName: fName })) continue;
      let ingNames = [];
      try {
        const parsed = Array.isArray(f.Ingredients) ? f.Ingredients : JSON.parse(f.IngredientsJSON || '[]');
        if (Array.isArray(parsed)) {
          ingNames = parsed.map(i => String(i?.name || i?.IngredientName || '').trim().toLowerCase()).filter(n => n.length >= 2);
        }
      } catch (parseErr) {
        logger.debug?.('[RAG] Skipped malformed IngredientsJSON for formulation:', fName, parseErr?.message || parseErr);
      }
      if (ingNames.length === 0 && f.IngredientNames) {
        ingNames = String(f.IngredientNames).split(/[,;+]/).map(s => s.trim().toLowerCase()).filter(n => n.length >= 2);
      }
      const hits = ingNames.filter(ing => qLower.includes(ing)).length;
      if (hits >= 2 && hits > bestIngHits) {
        bestIngHits = hits;
        bestIngFormName = fName;
      }
    }
    if (bestIngFormName) formulationFilter = bestIngFormName;
  }

  // Carry over previous formulation ONLY on referential follow-ups and NEVER onto global/weather/date queries
  const isBroadOrTemporalQuery = /\b(last\s+month|this\s+month|recent|latest|last\s+week|this\s+week|all\s+trials|all\s+formulas?|portfolio|leaderboard|rank|best|compare|weather|rain|rainfall|temperature|wind|humidity|overview|summary)\b/i.test(qLower);
  const isReferentialFollowUp = /\b(it|its|that|this|those|them|same|above|previous|dose|dosage|ingredients?|recipe|how\s+long|how\s+many\s+days|why)\b/i.test(qLower);

  if (!formulationFilter && !isBroadOrTemporalQuery && isReferentialFollowUp && Array.isArray(conversationHistory) && conversationHistory.length > 0) {
    const recentUserFirst = [
      ...conversationHistory.slice(-4).reverse().filter(t => t?.role === 'user'),
      ...conversationHistory.slice(-4).reverse().filter(t => t?.role !== 'user')
    ];
    for (const turn of recentUserFirst) {
      const turnText = String(turn?.content || '').toLowerCase();
      if (!turnText) continue;
      const histMatch = findFuzzyEntityInQuery(turnText, uniqueFormNames);
      if (histMatch && !FORMULATION_ENTITY_STOPWORDS.has(histMatch.toLowerCase())) {
        formulationFilter = histMatch;
        break;
      }
    }
  }

  return formulationFilter;
}

/**
 * Decomposes compound comparison or multi-part research queries into up to 3 focused sub-queries.
 */
export function decomposeAgronomicQuery(query = '') {
  const q = String(query || '').trim();
  if (!q) return [];
  const parts = q
    .split(/\b(?:vs\.?|versus|compared\s+to|and\s+also)\b|;/i)
    .map(s => s.trim())
    .filter(s => s.length >= 4);
  if (parts.length <= 1) return [q];
  return Array.from(new Set([q, ...parts.slice(0, 3)]));
}

function buildFullCorpusQueryScan({ query = '', conversationHistory = [], trials = [], formulations = [], cat = 'herbicide' }) {
  const catTrials = trials.filter(t => (t.Category || 'herbicide').toLowerCase() === cat);
  const catFormulations = formulations.filter(f => (f.Category || 'herbicide').toLowerCase() === cat);
  if (catTrials.length === 0 && catFormulations.length === 0) return '';

  const q = String(query || '').toLowerCase();
  const doseMatch = q.match(/\b(\d+(?:\.\d+)?)\s*(ml\/l|ml|l\/ha|g\/l|g\/ha|kg\/ha|%)\b/i);
  const dosageFilter = doseMatch ? `${doseMatch[1]}${doseMatch[2].toLowerCase()}` : '';
  const dosageNum = doseMatch ? doseMatch[1] : null;

  const isDurationPriority = /\b(control days|more days|most days|longest|residual|duration|sustained|longevity|how many days|days of control|finalized)\b/i.test(q);
  const temporalWindow = filterTrialsByTemporalWindow(catTrials, q);
  const isRankingOrBroad = /\b(best|top|rank|compare|which formula|all formulas|worked at|at \d+|what worked|show trials|list trials|trials by)\b/i.test(q) || Boolean(dosageFilter) || temporalWindow.matched;

  const isGrowthCat = cat === 'nutrition' || cat === 'biostimulant';
  const effThreshold = isGrowthCat ? 15 : 70;
  const partialThreshold = isGrowthCat ? 5 : 50;

  // Detect optional target or formulation filter in query (typo-tolerant)
  const targetFilter = findFuzzyEntityInQuery(q, KNOWN_AGRONOMIC_TARGETS) || '';

  // Resolve formulation filter using query, ingredient overlap, or recent conversation history
  const formulationFilter = resolveFormulationFilter({ q, conversationHistory, catTrials, catFormulations });

  if (!isRankingOrBroad && !isDurationPriority && !targetFilter && !formulationFilter) return '';

  const matchedFormIds = new Set(
    formulationFilter
      ? catFormulations
          .filter(f => {
            const fn = String(f.Name || f.FormulationName || '').toLowerCase();
            return fn === formulationFilter.toLowerCase() || fn.includes(formulationFilter.toLowerCase());
          })
          .map(f => String(f.ID || f.id))
      : []
  );

  const temporalIdSet = temporalWindow.matched
    ? new Set(temporalWindow.windowTrials.map(t => String(t.ID || t.id)))
    : null;

  let filtered = catTrials.filter(t => {
    if (temporalIdSet && !temporalIdSet.has(String(t.ID || t.id))) return false;
    if (dosageFilter) {
      const rawDose = `${extractCleanDosage(t)} ${t.Dosage || ''} ${t.FormulationName || ''} ${t.Title || ''}`.toLowerCase().replace(/\s+/g, '');
      const matchDose = rawDose.includes(dosageFilter) || (dosageNum && (rawDose.includes(`${dosageNum}ml`) || rawDose.includes(`${dosageNum}g`) || rawDose.includes(`${dosageNum}l`)));
      if (!matchDose) return false;
    }
    if (targetFilter) {
      const tgt = `${t.WeedSpecies || ''} ${t.WeedTarget || ''} ${t.DiseaseTarget || ''} ${t.PestTarget || ''} ${t.NutrientType || ''} ${t.BiostimulantType || ''} ${t.Target || ''}`.toLowerCase();
      if (!tgt.includes(targetFilter)) return false;
    }
    if (formulationFilter) {
      const tFname = (t.FormulationName || '').toLowerCase();
      const tFid = String(t.FormulationID || t.FormulationId || '');
      if (!tFname.includes(formulationFilter.toLowerCase()) && !matchedFormIds.has(tFid)) return false;
    }
    return true;
  });

  // Strict entity scoping: NEVER fall back to unrelated trials when a specific formulation was requested
  if (formulationFilter && filtered.length === 0) {
    return `\n=== FULL-DATABASE EXACT FILTER SCAN FOR FORMULATION "${formulationFilter}" (0/${catTrials.length} ${cat.toUpperCase()} TRIALS) ===
No field plot trials were found in ${cat.toUpperCase()} for formulation "${formulationFilter}". Report 0 recorded trials honestly and do NOT cite efficacy or control days from other formulations.
=== END FULL-DATABASE SCAN ===`;
  }

  let fallbackNote = '';
  if (filtered.length === 0 && (dosageFilter || targetFilter)) {
    // Broaden to Best Available Bets (drop dosage first, then target)
    filtered = targetFilter
      ? catTrials.filter(t => `${t.WeedSpecies || ''} ${t.WeedTarget || ''} ${t.DiseaseTarget || ''} ${t.PestTarget || ''} ${t.NutrientType || ''} ${t.BiostimulantType || ''} ${t.Target || ''}`.toLowerCase().includes(targetFilter))
      : catTrials;
    if (filtered.length === 0) filtered = catTrials;
    fallbackNote = `\nNOTE: Exact filter (${[dosageFilter, targetFilter].filter(Boolean).join(', ')}) had 0 exact plots — showing BEST AVAILABLE BETS from broader ${cat.toUpperCase()} trials.`;
  }

  if (filtered.length === 0) {
    return `\n=== FULL-DATABASE EXACT FILTER SCAN (${catTrials.length} ${cat.toUpperCase()} TRIALS) ===\nNo trials recorded in ${cat.toUpperCase()}.\n=== END FULL-DATABASE SCAN ===`;
  }

  const scored = filtered
    .map(t => {
      const eff = getTrialCalculatedEfficacy(t, cat);
      const hasExpDur = t.FinalControlDuration !== undefined && t.FinalControlDuration !== null && String(t.FinalControlDuration).trim() !== '';
      const days = hasExpDur ? Number(t.FinalControlDuration) : Number(calculateEffectiveControlDays(t) || 0);
      const effNum = eff !== null && !isNaN(eff) ? Math.round(eff) : 0;
      const tier = (effNum >= effThreshold && days >= 7) ? 3
        : (effNum >= effThreshold && days > 0) ? 2
        : (effNum >= partialThreshold && days > 0) ? 1
        : 0;
      const score = isDurationPriority
        ? (days * 1.5 + effNum * 0.5)
        : (effNum * 0.65 + Math.min(days, 60) * 0.6);
      return { t, effNum, days, tier, score };
    })
    .filter(item => Boolean(formulationFilter) || item.effNum > 0 || item.days > 0)
    .sort((a, b) => (b.tier - a.tier) || (b.score - a.score) || (b.days - a.days) || (b.effNum - a.effNum));

  // Aggregate by formulation across ALL matching trials
  const formAgg = new Map();
  scored.forEach(({ t, effNum, days, tier }) => {
    const fname = t.FormulationName || 'Unknown';
    if (!formAgg.has(fname)) formAgg.set(fname, { fname, plots: 0, effs: [], daysList: [], bestEffectiveDays: 0, bestTrial: t, bestDays: days, bestEff: effNum, bestTier: tier });
    const entry = formAgg.get(fname);
    entry.plots++;
    if (effNum > 0) entry.effs.push(effNum);
    if (days > 0) entry.daysList.push(days);
    if (effNum >= effThreshold && days > entry.bestEffectiveDays) {
      entry.bestEffectiveDays = days;
    }
    if (tier > entry.bestTier || (tier === entry.bestTier && (days > entry.bestDays || (days === entry.bestDays && effNum > entry.bestEff)))) {
      entry.bestTrial = t;
      entry.bestDays = days;
      entry.bestEff = effNum;
      entry.bestTier = tier;
    }
  });

  const topFormLines = Array.from(formAgg.values())
    .map(a => {
      const avgEff = a.effs.length ? Math.round(a.effs.reduce((x, y) => x + y, 0) / a.effs.length) : 0;
      const maxEff = a.effs.length ? Math.max(...a.effs) : 0;
      const maxDays = a.daysList.length ? Math.max(...a.daysList) : 0;
      const avgDays = a.daysList.length ? Math.round(a.daysList.reduce((x, y) => x + y, 0) / a.daysList.length) : 0;
      const tier = (maxEff >= effThreshold && a.bestEffectiveDays >= 7) ? 3
        : (maxEff >= effThreshold && a.bestEffectiveDays > 0) ? 2
        : (maxEff >= partialThreshold && maxDays > 0) ? 1
        : 0;
      const effectiveDays = a.bestEffectiveDays || (maxEff >= partialThreshold ? maxDays : 0);
      const sortScore = isDurationPriority ? (effectiveDays * 1.5 + avgEff * 0.5) : (avgEff * 0.65 + Math.min(effectiveDays, 60) * 0.6);
      const bestId = String(a.bestTrial.ID || a.bestTrial.id);
      const bestDose = extractCleanDosage(a.bestTrial);
      return {
        tier,
        sortScore,
        line: `• [🧪 Formula: ${a.fname}](#/formulations?focus=${encodeURIComponent(a.fname)}): ${a.plots} plot(s), Mean ${avgEff}% (Peak ${a.bestEff}%), Effective Control: ${effectiveDays > 0 ? `${effectiveDays}d (Avg ${avgDays}d)` : '0d / below threshold'} | Best Plot: [🔬 Trial: ${a.fname} @ ${bestDose} (${bestId})](#/trials?focus=${bestId})`
      };
    })
    .sort((a, b) => (b.tier - a.tier) || (b.sortScore - a.sortScore))
    .slice(0, 12)
    .map(x => x.line)
    .join('\n');

  const topTrialLines = scored.slice(0, 15).map(({ t, effNum, days }, i) => {
    const tid = String(t.ID || t.id);
    const fname = t.FormulationName || 'Unknown';
    const dose = extractCleanDosage(t);
    const tgt = t.WeedSpecies || t.WeedTarget || t.DiseaseTarget || t.PestTarget || t.NutrientType || t.BiostimulantType || t.Target || 'Mixed';
    const status = (t.IsCompleted || t.ControlFinalized) ? 'Finalized' : 'Active';
    return `${i + 1}. [🔬 Trial: ${fname} @ ${dose} (${tid})](#/trials?focus=${tid}) | Target: ${tgt} | Efficacy: ${effNum}% | Control: ${days > 0 ? `${days}d` : '0d (single-day only)'} | ${status}`;
  }).join('\n');

  const hasEffectiveWinner = scored.some(s => s.tier >= 2);
  const thresholdNote = !hasEffectiveWinner
    ? `\nNOTE: No candidate reached >=${effThreshold}% in this subset — showing BEST AVAILABLE BETS ranked by highest achieved efficacy & duration.`
    : '';

  return `\n=== FULL-DATABASE EXACT FILTER SCAN (${filtered.length}/${catTrials.length} ${cat.toUpperCase()} TRIALS${dosageFilter ? ` MATCHING ${dosageFilter.toUpperCase()}` : ''}) ===${fallbackNote}${thresholdNote}
TOP FORMULATIONS ACROSS ALL MATCHING TRIALS (Sorted by ${isDurationPriority ? 'Longest Sustained Control Days' : 'Sustained Control + Efficacy'}):
${topFormLines || 'None'}

TOP INDIVIDUAL PLOTS ACROSS ENTIRE DATABASE:
${topTrialLines || 'None'}
=== END FULL-DATABASE SCAN ===`;
}

/**
 * Local Term-Overlap & Graph-Centrality Passage Reranker (0 API tokens).
 * Scores candidate chunks by exact phrase match, query term density, and GraphRAG hop centrality.
 */
export function rerankChunksByOverlap(chunks = [], query = '', graphTraversal = null) {
  const qLower = String(query || '').toLowerCase().trim();
  const qTokens = qLower.replace(/[^\w\s-]/g, ' ').split(/\s+/).filter(t => t.length >= 2);
  const mForms = graphTraversal?.matchedFormulationIds || new Set();
  const mTrials = graphTraversal?.matchedTrialIds || new Set();

  return [...chunks].sort((a, b) => {
    const scoreChunk = (c) => {
      const hay = `${c.title || ''} ${c.text || ''}`.toLowerCase();
      let s = 0;
      if (qLower.length >= 4 && hay.includes(qLower)) s += 0.6;
      if (qTokens.length > 0) {
        let hits = 0;
        for (const tok of qTokens) if (hay.includes(tok)) hits++;
        s += (hits / qTokens.length) * 0.5;
      }
      const eid = String(c.entityId || c.metadata?.trialId || c.metadata?.formId || '');
      if (mForms.has(eid) || mTrials.has(eid)) s += 0.55;
      if (c.entityType === 'formulation') s += 0.12;
      return s;
    };
    return scoreChunk(b) - scoreChunk(a);
  });
}

/**
 * Pluggable Neural Cross-Encoder Reranker with automatic local fallback.
 * If an external neural `rerankerFn(query, docs)` is provided and succeeds, uses its relevance scores;
 * otherwise falls back deterministically to `rerankChunksByOverlap`.
 */
export async function rerankWithCrossEncoderOrFallback(chunks = [], query = '', graphTraversal = null, { rerankerFn = null } = {}) {
  if (!Array.isArray(chunks) || chunks.length <= 1) return chunks;
  if (typeof rerankerFn === 'function') {
    try {
      const scores = await rerankerFn(query, chunks.map(c => `${c.title || ''}\n${c.text || ''}`));
      if (Array.isArray(scores) && scores.length === chunks.length) {
        return chunks
          .map((c, idx) => ({ c, s: Number(scores[idx] ?? 0) }))
          .sort((a, b) => b.s - a.s)
          .map(x => x.c);
      }
    } catch (rerankErr) {
      logger.debug?.('[RAG] Neural reranker unavailable, falling back to local reranker:', rerankErr?.message || rerankErr);
    }
  }
  return rerankChunksByOverlap(chunks, query, graphTraversal);
}

export async function retrieveRAGContext({
  query,
  conversationHistory = [],
  trials = [],
  formulations = [],
  projects = [],
  ingredients = [],
  activeCategory = 'herbicide',
  topK = 14,
  includeFullScan = true,
  maxContextChars = 11000,
  rerankerFn = null,
  embeddingConfig = null
}) {
  const startTime = performance.now();
  const cat = (activeCategory || 'herbicide').toLowerCase();
  const targetModelVersion = (embeddingConfig?.enabled && (embeddingConfig?.apiKey || embeddingConfig?.proxyUrl))
    ? (embeddingConfig.model ? `${embeddingConfig.model}@v1` : EMBEDDING_MODEL_VERSION)
    : LOCAL_VECTOR_VERSION;
  const rerankKey = typeof rerankerFn === 'function' ? 'neural' : 'overlap';
  const currentHash = computeCorpusSignature({ trials, formulations, projects, ingredients, cat });
  const convSig = fnv1a64Hex(
    (Array.isArray(conversationHistory) ? conversationHistory : [])
      .slice(-4)
      .map(m => `${m?.role || ''}:${String(m?.content || '').trim().toLowerCase().slice(0, 240)}`)
      .join('|')
  );
  const cacheKey = `${cat}_${currentHash}_${targetModelVersion}_${rerankKey}_${topK}_${includeFullScan ? 1 : 0}_${maxContextChars}_${query.toLowerCase().trim()}_${convSig}`;

  // Check query cache
  if (queryCache.has(cacheKey)) {
    const cached = queryCache.get(cacheKey);
    return cached;
  }

  // Ensure index is ready and matches BOTH current corpus signature AND requested embedding model version
  let indexData = activeIndexCache.get(cat);
  if (!indexData || indexData.vectorModelVersion !== targetModelVersion || (trials.length + formulations.length + ingredients.length > 0 && indexData.corpusHash !== currentHash)) {
    if (indexData && (indexData.corpusHash !== currentHash || indexData.vectorModelVersion !== targetModelVersion)) {
      queryCache.clear();
    }
    indexData = await initRAGIndex({
      trials,
      formulations,
      projects,
      ingredients,
      activeCategory: cat,
      embeddingConfig
    });
  }

  const { chunks, bm25Index, vectorEntries, knowledgeGraph, vectorModelVersion, vectorDim } = indexData;

  // Query embedding pipeline (matches index model version; never mixes incompatible vectors)
  let customQueryVector = null;
  if (vectorModelVersion && vectorModelVersion !== LOCAL_VECTOR_VERSION && embeddingConfig?.enabled) {
    const qEmb = await embedQueryText(query, embeddingConfig);
    if (!qEmb.usedFallback && qEmb.vector && qEmb.vector.length === vectorDim) {
      customQueryVector = qEmb.vector;
    }
  }

  // Multi-Query Decomposition + Hybrid RAG Search + GraphRAG Entity-Pinned Guarantee
  const subQueries = decomposeAgronomicQuery(query);
  const perSubK = subQueries.length > 1 ? Math.max(6, Math.ceil(topK / subQueries.length) + 2) : topK;
  const fusedScores = new Map();
  const chunkById = new Map();

  subQueries.forEach((sq, idx) => {
    const subResults = executeHybridRAGSearch({
      query: sq,
      conversationHistory,
      chunks,
      bm25Index,
      vectorEntries,
      activeCategory: cat,
      topK: perSubK,
      customQueryVector: idx === 0 ? customQueryVector : null
    });
    subResults.forEach((c, rank) => {
      chunkById.set(c.id, c);
      fusedScores.set(c.id, (fusedScores.get(c.id) || 0) + (1 / (rank + 1)));
    });
  });

  // Pin exact formulation recipe + linked trial chunks when a formulation or GraphRAG edge is resolved
  const catTrials = trials.filter(t => (t.Category || 'herbicide').toLowerCase() === cat);
  const catFormulations = formulations.filter(f => (f.Category || 'herbicide').toLowerCase() === cat);
  const resolvedFormulation = resolveFormulationFilter({ q: query, conversationHistory, catTrials, catFormulations });
  const graphTraversal = traverseKnowledgeGraph(knowledgeGraph, { query, conversationHistory, resolvedFormulation });
  const localGraphAnswer = resolvedFormulation
    ? solveFactQueryLocally(knowledgeGraph, { query, conversationHistory, resolvedFormulation })
    : null;
  const pinnedChunks = [];
  const pinnedIds = new Set();

  if (resolvedFormulation || graphTraversal.matchedFormulationIds.size > 0 || graphTraversal.matchedTrialIds.size > 0) {
    const formLower = resolvedFormulation ? resolvedFormulation.toLowerCase() : '';
    for (const c of chunks) {
      const m = c.metadata || {};
      const cForm = String(m.formulationName || m.formulation || '').toLowerCase();
      const eid = String(c.entityId || m.trialId || m.formId || '');
      const matchesForm = formLower && cForm && (cForm === formLower || cForm.includes(formLower));
      const matchesGraph = graphTraversal.matchedFormulationIds.has(eid) || graphTraversal.matchedTrialIds.has(eid);
      if (matchesForm || matchesGraph) {
        if (!pinnedIds.has(c.id)) {
          pinnedIds.add(c.id);
          pinnedChunks.push(c);
        }
      }
    }
  }

  const rankedFused = await rerankWithCrossEncoderOrFallback(
    Array.from(fusedScores.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => chunkById.get(id))
      .filter(c => c && !pinnedIds.has(c.id)),
    query,
    graphTraversal,
    { rerankerFn }
  );

  // Adaptive Token-Budget Pruning: focused single-entity queries need fewer background chunks, saving 40-65% API tokens
  const isFocusedEntityLookup = Boolean(resolvedFormulation) && subQueries.length === 1;
  const maxTotalChunks = isFocusedEntityLookup ? Math.max(pinnedChunks.length + 2, 6) : Math.max(topK, pinnedChunks.length + 4);
  const retrievedChunks = [...pinnedChunks, ...rankedFused].slice(0, maxTotalChunks);

  const retrievalDuration = Math.round(performance.now() - startTime);
  const fullCorpusScan = includeFullScan ? buildFullCorpusQueryScan({ query, conversationHistory, trials, formulations, cat }) : '';

  // Format retrieved chunks within strict character budget across the full output (prefix + header + blocks + footer)
  const effectiveMaxChars = isFocusedEntityLookup ? Math.min(maxContextChars, 6200) : maxContextChars;
  const graphPrefix = graphTraversal.graphSummary ? `${graphTraversal.graphSummary}\n\n` : '';
  let scanPrefix = `${graphPrefix}${fullCorpusScan ? `${fullCorpusScan}\n\n` : ''}`;
  let formattedContext;
  let unprunedChars;

  if (retrievedChunks.length > 0) {
    const header = `=== RETRIEVED GROUND-TRUTH AGRONOMIC KNOWLEDGE (GRAPHRAG + RERANKER: ${retrievedChunks.length} RECORDS, ${retrievalDuration}ms) ===\n`;
    const footer = `\n=== END RETRIEVED GROUND TRUTH ===`;
    const overhead = header.length + footer.length;

    const candidateBlocks = [...pinnedChunks, ...rankedFused].map((chunk, idx) => {
      const typeLabel = (chunk.metadata?.chunkType || 'record').replace(/_/g, ' ').toUpperCase();
      return `### [VERIFIED RECORD ${idx + 1} - ${typeLabel}]: ${chunk.title}\n${chunk.text}`;
    });
    unprunedChars = scanPrefix.length + overhead + candidateBlocks.reduce((sum, b, i) => sum + b.length + (i > 0 ? 2 : 0), 0);

    // Drop blocks first; if prefix + overhead still exceeds budget, truncate scanPrefix so total <= effectiveMaxChars
    const minBlockAllowance = Math.min(200, Math.floor(effectiveMaxChars * 0.25));
    const maxPrefixLen = Math.max(0, effectiveMaxChars - overhead - minBlockAllowance);
    if (scanPrefix.length > maxPrefixLen) {
      const truncTag = '\n...[truncated]\n\n';
      const sliceLen = Math.max(0, maxPrefixLen - truncTag.length);
      scanPrefix = sliceLen > 0 ? `${scanPrefix.slice(0, sliceLen)}${truncTag}` : '';
    }

    let remainingBudget = Math.max(0, effectiveMaxChars - scanPrefix.length - overhead);
    const includedBlocks = [];
    for (let idx = 0; idx < retrievedChunks.length; idx++) {
      const chunk = retrievedChunks[idx];
      const typeLabel = (chunk.metadata?.chunkType || 'record').replace(/_/g, ' ').toUpperCase();
      const block = `### [VERIFIED RECORD ${idx + 1} - ${typeLabel}]: ${chunk.title}\n${chunk.text}`;
      const sep = includedBlocks.length > 0 ? 2 : 0;
      if (block.length + sep > remainingBudget) {
        if (includedBlocks.length === 0 && remainingBudget > 40) {
          includedBlocks.push(`${block.slice(0, remainingBudget - 3)}...`);
        }
        break;
      }
      includedBlocks.push(block);
      remainingBudget -= (block.length + sep);
    }

    formattedContext = `${scanPrefix}${header}${includedBlocks.join('\n\n')}${footer}`;
  } else {
    const emptyBody = `=== RETRIEVED GROUND-TRUTH AGRONOMIC KNOWLEDGE ===
No specific plot trial, matrix, or formulation records matching "${query}" were found in the ${cat.toUpperCase()} database.
=== END RETRIEVED GROUND TRUTH ===`;
    unprunedChars = scanPrefix.length + emptyBody.length;
    const maxPrefixLen = Math.max(0, effectiveMaxChars - emptyBody.length);
    if (scanPrefix.length > maxPrefixLen) {
      const truncTag = '\n...[truncated]\n\n';
      const sliceLen = Math.max(0, maxPrefixLen - truncTag.length);
      scanPrefix = sliceLen > 0 ? `${scanPrefix.slice(0, sliceLen)}${truncTag}` : '';
    }
    formattedContext = `${scanPrefix}${emptyBody}`.slice(0, effectiveMaxChars);
  }

  const sources = retrievedChunks.map((chunk) => ({
    id: chunk.id,
    entityId: chunk.entityId,
    entityType: chunk.entityType,
    title: chunk.title,
    category: chunk.category,
    chunkType: chunk.metadata?.chunkType || 'record',
    metadata: chunk.metadata || {},
    preview: (chunk.text || '').slice(0, 200).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') + '...'
  }));

  const tokenEstimate = Math.ceil(formattedContext.length / 4);
  const unprunedTokens = Math.ceil(Math.max(unprunedChars, formattedContext.length) / 4);
  const tokensSaved = unprunedChars > formattedContext.length ? Math.max(0, unprunedTokens - tokenEstimate) : 0;
  const savingsPct = (tokensSaved > 0 && unprunedTokens > 0) ? Math.round((tokensSaved / unprunedTokens) * 100) : 0;

  const result = {
    contextText: formattedContext,
    retrievedChunks,
    sources,
    retrievalDuration,
    chunkCount: retrievedChunks.length,
    vectorDim: VECTOR_DIM,
    corpusHash: currentHash,
    category: cat,
    graphStats: graphTraversal.stats,
    localGraphAnswer,
    tokenMetrics: {
      tokenEstimate,
      tokensSaved,
      savingsPct
    },
    resolvedEntities: {
      formulation: resolvedFormulation || null,
      subQueries
    }
  };

  // Cache result in LRU
  if (queryCache.size >= MAX_QUERY_CACHE_SIZE) {
    const firstKey = queryCache.keys().next().value;
    queryCache.delete(firstKey);
  }
  queryCache.set(cacheKey, result);

  return result;
}

/**
 * Invalidate index cache when user saves or modifies a trial or formulation
 */
export function invalidateRAGCache(category = null) {
  if (category) {
    activeIndexCache.delete(category.toLowerCase());
  } else {
    activeIndexCache.clear();
  }
  queryCache.clear();
  logger.log('[RAG Engine 2.0] Cache invalidated');
}

/**
 * 4D. Incremental Knowledge Synchronization:
 * Rebuilds the active category index & graph when a record is created, updated, or deleted,
 * invalidating affected query caches while preserving unaffected categories.
 */
export async function syncIncrementalRecord({
  action = 'upsert',
  entityType = null,
  record = null,
  trials = [],
  formulations = [],
  projects = [],
  ingredients = [],
  activeCategory = 'herbicide',
  embeddingConfig = null,
} = {}) {
  const cat = String(activeCategory || 'herbicide').toLowerCase();
  queryCache.clear();

  const existing = activeIndexCache.get(cat);
  const targetId = record ? String(record.ID || record.id || '') : '';

  // True differential path when in-memory index exists and a single record is specified
  if (existing && targetId && entityType) {
    const isAggregateChunk = (c) => !c?.entityId || c?.entityType === 'aggregate' || c?.entityType === 'summary';
    const keptChunks = existing.chunks.filter(c => String(c.entityId) !== targetId && !isAggregateChunk(c));
    const keptVectors = existing.vectorEntries.filter(v => String(v.chunk?.entityId) !== targetId && !isAggregateChunk(v.chunk));

    let newChunks = [];
    let newVectorEntries = [];
    const upsertInto = (arr, item) => {
      const list = Array.isArray(arr) ? arr : [];
      const rest = list.filter(x => String(x?.ID || x?.id || '') !== targetId);
      return action !== 'delete' && item ? [item, ...rest] : rest;
    };
    const nextTrials = entityType === 'trial' ? upsertInto(trials, record) : trials;
    const nextFormulations = entityType === 'formulation' ? upsertInto(formulations, record) : formulations;
    const nextProjects = entityType === 'project' ? upsertInto(projects, record) : projects;
    const nextIngredients = entityType === 'ingredient' ? upsertInto(ingredients, record) : ingredients;

    const allGenerated = generateCategoryChunks({
      trials: nextTrials,
      formulations: nextFormulations,
      projects: nextProjects,
      ingredients: nextIngredients,
      activeCategory: cat,
    });
    newChunks = allGenerated.filter(c => (action !== 'delete' && String(c.entityId) === targetId) || isAggregateChunk(c));

    if (newChunks.length > 0) {

      const useCloud = existing.vectorModelVersion && existing.vectorModelVersion !== LOCAL_VECTOR_VERSION && embeddingConfig?.enabled;
      if (useCloud && newChunks.length > 0) {
        const embRes = await embedDocumentsBatch(newChunks.map(c => `${c.title || ''} ${c.text || ''}`), embeddingConfig);
        if (embRes.usedFallback) {
          // NEVER mix local 512D vectors into a cloud-dimensional index: rebuild category consistently in local space
          invalidateRAGCache(cat);
          const rebuilt = await initRAGIndex({
            trials,
            formulations,
            projects,
            ingredients,
            activeCategory: cat,
            forceReindex: true,
            embeddingConfig: null,
          });
          return {
            mode: 'fallback_rebuild',
            category: cat,
            corpusHash: rebuilt.corpusHash,
            chunkCount: rebuilt.chunkCount,
            syncedAt: rebuilt.timestamp,
          };
        }
        newVectorEntries = newChunks.map((chunk, i) => ({ id: chunk.id, vector: embRes.vectors[i], chunk }));
        if (typeof putStoredEmbeddings === 'function') {
          await putStoredEmbeddings(
            newChunks.map((c, i) => ({ id: c.id, category: cat, modelVersion: embRes.modelVersion, hash: c.hash || '', vector: embRes.vectors[i] }))
          ).catch((err) => logger.warn('[RAG] Failed to persist incremental embeddings:', err?.message || err));
        }
      } else {
        newVectorEntries = newChunks.map(chunk => ({
          id: chunk.id,
          vector: generateLocalSemanticVector(`${chunk.title || ''} ${chunk.text || ''}`),
          chunk,
        }));
      }
    }

    const mergedChunks = [...keptChunks, ...newChunks];
    const mergedVectors = [...keptVectors, ...newVectorEntries];
    const bm25Index = new BM25Index().buildIndex(mergedChunks);
    const knowledgeGraph = buildAgronomicKnowledgeGraph({ trials, formulations, ingredients, activeCategory: cat });
    const corpusHash = computeCorpusSignature({ trials, formulations, projects, ingredients, cat });

    if (typeof deleteChunksForEntities === 'function') {
      await deleteChunksForEntities([targetId]).catch((err) => logger.warn('[RAG] Failed to delete stale entity chunks:', err?.message || err));
    }
    if (newChunks.length > 0) {
      await putStoredChunks(newChunks).catch((err) => logger.warn('[RAG] Failed to persist incremental chunks:', err?.message || err));
    }
    await setRAGMeta(`hash_v4_${cat}`, corpusHash).catch((err) => logger.warn('[RAG] Failed to persist incremental corpus hash:', err?.message || err));

    activeIndexCache.set(cat, {
      ...existing,
      corpusHash,
      chunks: mergedChunks,
      bm25Index,
      vectorEntries: mergedVectors,
      knowledgeGraph,
      chunkCount: mergedChunks.length,
      timestamp: Date.now(),
    });

    return {
      mode: 'differential',
      category: cat,
      corpusHash,
      chunkCount: mergedChunks.length,
      updatedChunksCount: newChunks.length,
      removedEntityId: targetId,
      syncedAt: Date.now(),
    };
  }

  // Fallback to full category rebuild when no in-memory index exists or bulk import is performed
  invalidateRAGCache(cat);
  const indexData = await initRAGIndex({
    trials,
    formulations,
    projects,
    ingredients,
    activeCategory: cat,
    forceReindex: true,
    embeddingConfig,
  });
  return {
    mode: 'full_rebuild',
    category: cat,
    corpusHash: indexData.corpusHash,
    chunkCount: indexData.chunkCount,
    syncedAt: indexData.timestamp,
  };
}
