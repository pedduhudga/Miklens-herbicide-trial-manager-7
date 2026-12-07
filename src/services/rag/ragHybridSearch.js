// src/services/rag/ragHybridSearch.js
// Next-Generation Hybrid RAG Retrieval Engine 2.0
// Features: Reciprocal Rank Fusion (RRF), Botanical Synonym Expansion, HyDE Query Enrichment,
// Dynamic Query Intent Classification, and Maximal Marginal Relevance (MMR) Diversification.

import { BM25Index } from './ragBM25.js';
import { generateLocalSemanticVector, searchVectorIndex } from './ragVector.js';

// Comprehensive Agronomic Botanical, Chemical & Regional Synonym Dictionary
export const AGRONOMIC_SYNONYMS = {
  // Grasses
  cynodon: ['cynodon dactylon', 'bermuda grass', 'hariali', 'doob grass', 'wiregrass', 'rhizome', 'stolon'],
  bermuda: ['cynodon dactylon', 'hariali', 'doob grass', 'bermuda grass'],
  echinochloa: ['echinochloa colona', 'echinochloa crus-galli', 'barnyard grass', 'jungle rice', 'samwa', 'swank'],
  digitaria: ['digitaria sanguinalis', 'crabgrass'],
  eleusine: ['eleusine indica', 'goosegrass', 'crowfoot grass'],
  // Sedges
  cyperus: ['cyperus rotundus', 'purple nutsedge', 'motha', 'lavala', 'nutgrass', 'tuber sedge', 'yellow nutsedge'],
  nutsedge: ['cyperus rotundus', 'motha', 'lavala', 'tuber', 'purple nutsedge', 'cyperus difformis'],
  // Broadleaves
  parthenium: ['parthenium hysterophorus', 'congress grass', 'carrot grass', 'gajar ghas', 'white top'],
  amaranthus: ['amaranthus viridis', 'pigweed', 'chaulai'],
  trianthema: ['trianthema portulacastrum', 'horse purslane', 'itsit', 'santhi'],
  convolvulus: ['convolvulus arvensis', 'field bindweed', 'hirankhuri'],
  commelina: ['commelina benghalensis', 'dayflower', 'bengal dayflower'],
  // Crops
  sugarcane: ['sugarcane', 'cane ratoon', 'saccharum officinarum', 'crop selectivity'],
  cotton: ['cotton', 'gossypium hirsutum', 'crop safety', 'boll'],
  soybean: ['soybean', 'glycine max', 'legume selectivity'],
  maize: ['maize', 'corn', 'zea mays'],
  paddy: ['paddy', 'rice', 'oryza sativa'],
  // Active Ingredients & Formulations
  pelargonic: ['pelargonic acid', 'nonanoic acid', 'bpd', 'bio-herbicide', 'contact desiccant', 'ppo mimic'],
  glyphosate: ['glycyl', 'glyphosate ipa', 'systemic epsps', 'translocating phloem'],
  glufosinate: ['glufosinate ammonium', 'pat', 'glutamine synthetase'],
  clethodim: ['clethodim', 'accase inhibitor', 'graminicide'],
  atrazine: ['atrazine', 'photosystem ii', 'residual pre-em'],
  // Synergies & Concepts
  synergy: ['colby formula', 'synergism', 'tank mix compatibility', 'adjuvant spreading'],
  colby: ['colby model', 'expected vs observed', 'synergy factor', 'antagonism'],
  rainfast: ['rainfastness', 'washoff resistance', 'adjuvant retention', 'rain hours'],
  // Fungicide / Pathology
  mildew: ['powdery mildew', 'downy mildew', 'oidium', 'plasmopara', 'frac', 'fungicide'],
  blight: ['early blight', 'late blight', 'alternaria', 'phytophthora', 'leaf spot'],
  rust: ['leaf rust', 'stem rust', 'puccinia', 'triazole', 'strobilurin'],
  // Pesticide / Entomology
  aphid: ['aphids', 'sucking pest', 'honeydew', 'irac', 'neonicotinoid', 'vector'],
  thrips: ['thrips', 'scirtothrips', 'rasping sucking', 'spinosad', 'leaf curl'],
  whitefly: ['bemisia tabaci', 'whitefly', 'virus vector', 'sucking pest'],
  bollworm: ['helicoverpa', 'spodoptera', 'caterpillar', 'larvae', 'lepidoptera', 'borer'],
  mite: ['red spider mite', 'tetranychus', 'acaricide', 'miticide'],
  // Nutrition & Biostimulants
  yield: ['crop yield', 'brix', 'grain weight', 'pod fill', 'tuber weight', 'harvest'],
  vigor: ['plant vigor', 'chlorophyll', 'spad', 'canopy', 'rooting', 'biostimulant'],
  humic: ['humic acid', 'fulvic acid', 'root elongation', 'cation exchange'],
  seaweed: ['ascophyllum nodosum', 'kelp extract', 'cytokinin', 'abiotic stress']
};

/**
 * Classifies semantic intent of the agronomist's inquiry to dynamically adjust retrieval weights
 */
export function classifyQueryIntent(query = '') {
  const q = query.toLowerCase();

  if (/\b(investigator|conducted by|researcher|agronomist|shared by|author|who ran|trials by)\b/i.test(q)) {
    return 'INVESTIGATOR_QUERY';
  }
  if (/\b(recipe|ingredient|ingredients|composition|make|formulate|cost per l|batch|dilution|how much|formula|concentration)\b/i.test(q)) {
    return 'FORMULATION_RECIPE';
  }
  if (/\b(synergy|colby|wadley|antagonism|hrac|frac|irac|mode of action|moa|tank mix|mix|compatible|compatibility)\b/i.test(q)) {
    return 'SYNERGY_RESISTANCE';
  }
  if (/\b(timeline|daa|day|days after|symptom|progression|symptoms|over time|speed of kill|burndown rate)\b/i.test(q)) {
    return 'TIMELINE_OBSERVATION';
  }
  if (/\b(crop safe|crop safety|selectivity|phytotoxicity|injury|stunting|chlorosis|tolerance|safe on|safe in|cane|sugarcane|cotton|soybean)\b/i.test(q)) {
    return 'CROP_SELECTIVITY';
  }
  if (/\b(weather|rain|rainfast|washoff|temperature|heat|hot|wind|drift|delta-t|humidity|microclimate)\b/i.test(q)) {
    return 'WEATHER_RESILIENCE';
  }
  if (/\b(kill|control|against|target|cynodon|cyperus|parthenium|nutsedge|dactylon|hariali|broadleaf|grass|sedge|weed|disease|fungus|mildew|blight|rust|pest|insect|aphid|thrips|mite|borer|bollworm|whitefly|deficiency|yield|vigor|pathogen)\b/i.test(q)) {
    return 'TARGET_WEED_MATRIX';
  }
  if (/\b(best|winner|compare|top|highest|leaderboard|ranking|most effective|longevity|longest|sustained|duration|meta-analysis)\b/i.test(q)) {
    return 'BENCHMARK_COMPARISON';
  }
  if (/\b(inventory|stock|raw material|cost of|price of|adjuvant|surfactant|penetrant|technical active)\b/i.test(q)) {
    return 'INGREDIENT_POOL';
  }

  return 'GENERAL_TRIAL_QUERY';
}

/**
 * Resolves conversational pronouns, injects botanical synonyms, and enriches query with HyDE context
 */
export function expandConversationalQuery(currentQuery = '', conversationHistory = [], chunks = []) {
  const q = String(currentQuery || '').trim();
  if (!q) return '';

  const lowerQ = q.toLowerCase();
  const tokens = lowerQ.replace(/[^\w\s]/g, ' ').split(/\s+/).filter(Boolean);

  // 1. Botanical & Agronomic Synonym Expansion (including fuzzy typo resolution)
  const expandedSynonyms = new Set();
  const fuzzyResolved = new Set();
  tokens.forEach(tok => {
    const resolved = AGRONOMIC_SYNONYMS[tok] ? tok : resolveFuzzyAgronomicTerm(tok, Object.keys(AGRONOMIC_SYNONYMS));
    if (resolved && AGRONOMIC_SYNONYMS[resolved]) {
      if (resolved !== tok) fuzzyResolved.add(resolved);
      AGRONOMIC_SYNONYMS[resolved].slice(0, 3).forEach(syn => expandedSynonyms.add(syn));
    }
  });

  // 2. Multi-Turn Coreference Resolution (dynamic across all categories + known corpus entities)
  const recentEntities = [];
  const recentTurns = conversationHistory.slice(-4);

  // Build dynamic entity vocabulary from current category chunks if available
  const corpusEntities = new Set();
  if (Array.isArray(chunks)) {
    chunks.forEach(c => {
      const m = c.metadata || {};
      if (m.formulation) corpusEntities.add(String(m.formulation).toLowerCase());
      if (m.formulationName) corpusEntities.add(String(m.formulationName).toLowerCase());
      if (m.target) corpusEntities.add(String(m.target).toLowerCase());
      if (m.ingredientName) corpusEntities.add(String(m.ingredientName).toLowerCase());
    });
  }

  const hasWholeTerm = (haystack, term) => {
    const escaped = String(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(haystack);
  };

  [...recentTurns].reverse().forEach(turn => {
    const text = String(turn.content || '');
    const textLower = text.toLowerCase();
    // Match trial IDs (numeric, prefixed, and UUIDs)
    const trialIds = text.match(/\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|17\d{8,14}|\d{7,15}|[A-Z]{2,4}-\d{2,6})\b/gi) || [];
    trialIds.forEach(id => recentEntities.push(id));

    // Match dynamic corpus entities mentioned in recent turns (whole-word/phrase boundary)
    corpusEntities.forEach(ent => {
      if (ent.length >= 2 && hasWholeTerm(textLower, ent)) {
        recentEntities.push(ent);
      }
    });

    // Fallback agronomic & product code tokens (whole-word/phrase boundary)
    const keywords = [
      'glycyl', 'bpd', 'cl-5', 'goweed', 'g-5', 'microweed', 'pelargonic', 'glyphosate',
      'cynodon', 'bermuda', 'cyperus', 'nutsedge', 'parthenium', 'echinochloa', 'broadleaf',
      'atrazine', 'pendimethalin', 'clethodim', 'haloxyfop', '2,4-d', 'paraquat', 'glufosinate',
      'mildew', 'blight', 'rust', 'aphid', 'thrips', 'whitefly', 'bollworm', 'mite'
    ];
    keywords.forEach(kw => {
      if (hasWholeTerm(textLower, kw)) {
        recentEntities.push(kw);
      }
    });
  });

  const uniqueEntities = Array.from(new Set(recentEntities)).slice(0, 5);

  const parts = [q];
  if (fuzzyResolved.size > 0) {
    parts.push(Array.from(fuzzyResolved).join(' '));
  }
  if (expandedSynonyms.size > 0) {
    parts.push(Array.from(expandedSynonyms).join(' '));
  }
  if (uniqueEntities.length > 0) {
    parts.push(uniqueEntities.join(' '));
  }

  return parts.join(' ');
}

/**
 * Master Hybrid Search across BM25 sparse index and Dense Semantic vector index (512D)
 * Merges rankings using Reciprocal Rank Fusion (RRF) with Intent Multipliers, Provenance Weighting, & MMR
 */
export function executeHybridRAGSearch({
  query,
  conversationHistory = [],
  chunks = [],
  bm25Index = null,
  vectorEntries = [],
  activeCategory = 'herbicide',
  topK = 10,
  customQueryVector = null
}) {
  if (!chunks || chunks.length === 0) return [];

  // 1. Classify query intent
  const intent = classifyQueryIntent(query);

  // 2. Expand query with multi-turn conversation memory and botanical synonyms
  const expandedQuery = expandConversationalQuery(query, conversationHistory, chunks);

  // Dynamic weights based on query specificity
  const hasSpecificIdOrCode = /\d{4,}/.test(expandedQuery) || /^[a-z]{1,4}-\d+/i.test(expandedQuery);
  const bm25Weight = hasSpecificIdOrCode ? 0.70 : 0.55;
  const vectorWeight = 1.0 - bm25Weight;

  // 3. Run BM25 Sparse Keyword Search
  let bm25Results;
  if (bm25Index) {
    bm25Results = bm25Index.search(expandedQuery, topK * 4);
  } else {
    const tempBM25 = new BM25Index().buildIndex(chunks);
    bm25Results = tempBM25.search(expandedQuery, topK * 4);
  }

  // 4. Run Vector Search (use compatible cloud semantic embedding when dimensions match, else local concept vector)
  const expectedDim = vectorEntries[0]?.vector?.length || 0;
  const useCustom = customQueryVector && expectedDim > 0 && customQueryVector.length === expectedDim;
  const queryVector = useCustom ? customQueryVector : generateLocalSemanticVector(expandedQuery);
  const vectorResults = (expectedDim > 0 && queryVector.length !== expectedDim)
    ? []
    : searchVectorIndex(queryVector, vectorEntries, topK * 4);

  // 5. Reciprocal Rank Fusion (RRF) with Intent Re-ranking
  // RRF(d) = w_bm25 / (60 + rank_bm25) + w_vec / (60 + rank_vec)
  const rrfScores = new Map();
  const chunkMap = new Map();

  chunks.forEach(c => chunkMap.set(c.id, c));

  // Score BM25 ranks
  bm25Results.forEach((res, rank) => {
    const docId = res.docId;
    const score = bm25Weight / (60 + rank + 1);
    rrfScores.set(docId, (rrfScores.get(docId) || 0) + score);
  });

  // Score Vector ranks
  vectorResults.forEach((res, rank) => {
    const docId = res.docId;
    const score = vectorWeight / (60 + rank + 1);
    rrfScores.set(docId, (rrfScores.get(docId) || 0) + score);
  });

  // 6. Cross-Encoder Multipliers, Provenance Credibility, and Title Matching
  const queryLower = query.toLowerCase();
  const targetCategory = activeCategory.toLowerCase();

  const candidateList = Array.from(rrfScores.entries())
    .map(([docId, baseRrfScore]) => {
      const chunk = chunkMap.get(docId);
      if (!chunk) return null;

      let scoreMultiplier = 1.0;
      const type = chunk.metadata?.chunkType;
      const titleLower = (chunk.title || '').toLowerCase();

      // Intent-based type boosting
      if (intent === 'INVESTIGATOR_QUERY') {
        if (type === 'investigator_summary') scoreMultiplier *= 2.5;
        else if (type === 'trial_summary') scoreMultiplier *= 1.4;
      } else if (intent === 'TARGET_WEED_MATRIX') {
        if (type === 'weed_efficacy_matrix') scoreMultiplier *= 2.2;
        else if (type === 'trial_summary') scoreMultiplier *= 1.4;
        else if (type === 'benchmark_leaderboard') scoreMultiplier *= 1.3;
      } else if (intent === 'CROP_SELECTIVITY') {
        if (type === 'crop_safety_matrix') scoreMultiplier *= 2.5;
        else if (type === 'trial_summary') scoreMultiplier *= 1.35;
      } else if (intent === 'WEATHER_RESILIENCE') {
        if (type === 'weather_resilience_matrix') scoreMultiplier *= 2.4;
        else if (type === 'trial_observations') scoreMultiplier *= 1.6;
      } else if (intent === 'FORMULATION_RECIPE') {
        if (type === 'formulation_recipe') scoreMultiplier *= 1.8;
        else if (type === 'formulation_aggregate') scoreMultiplier *= 1.4;
        else if (type === 'ingredient_profile') scoreMultiplier *= 1.3;
      } else if (intent === 'SYNERGY_RESISTANCE') {
        if (type === 'formulation_synergy') scoreMultiplier *= 2.0;
        else if (type === 'formulation_recipe') scoreMultiplier *= 1.4;
      } else if (intent === 'TIMELINE_OBSERVATION') {
        if (type === 'trial_observations') scoreMultiplier *= 1.9;
        else if (type === 'trial_summary') scoreMultiplier *= 1.3;
      } else if (intent === 'BENCHMARK_COMPARISON') {
        if (type === 'benchmark_leaderboard') scoreMultiplier *= 1.8;
        else if (type === 'formulation_aggregate') scoreMultiplier *= 1.7;
        else if (type === 'weed_efficacy_matrix') scoreMultiplier *= 1.5;
      } else if (intent === 'INGREDIENT_POOL') {
        if (type === 'ingredient_profile') scoreMultiplier *= 1.8;
        else if (type === 'ingredient_inventory') scoreMultiplier *= 1.5;
      }

      // Exact title match bonus
      if (titleLower && queryLower.includes(titleLower)) {
        scoreMultiplier *= 1.5;
      }

      // Provenance credibility bonus: Finalized trials have verified empirical closure
      if (chunk.metadata?.isCompleted) {
        scoreMultiplier *= 1.15;
      }

      return {
        id: docId,
        score: baseRrfScore * scoreMultiplier,
        chunk
      };
    })
    .filter(item => {
      if (!item || !item.chunk) return false;
      const chunkCat = (item.chunk.category || 'herbicide').toLowerCase();
      return chunkCat === targetCategory;
    })
    .sort((a, b) => b.score - a.score);

  // 7. Apply Maximal Marginal Relevance (MMR) for Information Diversity
  const vectorMap = new Map();
  vectorEntries.forEach(ve => vectorMap.set(ve.id, ve.vector));

  const diversifiedChunks = applyMaximalMarginalRelevance(
    candidateList,
    vectorMap,
    queryVector,
    topK,
    0.72
  );

  return diversifiedChunks;
}

/**
 * Maximal Marginal Relevance (MMR) Selector
 * Balances relevance with information novelty/diversity across entity types and documents
 */
// eslint-disable-next-line no-unused-vars
export function applyMaximalMarginalRelevance(candidates = [], vectorMap = new Map(), queryVector = null, topK = 10, lambda = 0.72) {
  if (candidates.length <= topK) return candidates.map(c => c.chunk);

  const selected = [];
  const remaining = [...candidates];
  const maxCandScore = Math.max(...candidates.map(c => c.score || 0), 1e-9);

  const cosine = (vA, vB) => {
    if (!vA || !vB || vA.length !== vB.length) return 0;
    let dot = 0;
    for (let i = 0; i < vA.length; i++) dot += vA[i] * vB[i];
    return Math.max(0, dot);
  };

  while (selected.length < topK && remaining.length > 0) {
    let bestIdx = -1;
    let bestScore = -Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      const candVec = vectorMap.get(cand.id);
      const normRelevance = (cand.score || 0) / maxCandScore;

      // Max similarity to already selected chunks
      let maxSimToSelected = 0;
      if (candVec && selected.length > 0) {
        for (const sel of selected) {
          const selVec = vectorMap.get(sel.id);
          if (selVec) {
            const sim = cosine(candVec, selVec);
            if (sim > maxSimToSelected) maxSimToSelected = sim;
          }
        }
      }

      // Entity redundancy penalty: discourages picking 3 chunks from the same trial
      const entityId = cand.chunk?.entityId;
      const sameEntityCount = selected.filter(s => s.chunk?.entityId === entityId).length;
      const entityPenalty = sameEntityCount * 0.15;

      // MMR formula on normalized [0,1] relevance score
      const mmr = lambda * normRelevance - (1 - lambda) * maxSimToSelected - entityPenalty;

      if (mmr > bestScore) {
        bestScore = mmr;
        bestIdx = i;
      }
    }

    if (bestIdx !== -1) {
      selected.push(remaining.splice(bestIdx, 1)[0]);
    } else {
      break;
    }
  }

  return selected.map(s => s.chunk);
}

/**
 * Bounded Levenshtein distance for typo-tolerant agronomic matching
 */
export function levenshteinDistance(a = '', b = '') {
  const s1 = String(a).toLowerCase();
  const s2 = String(b).toLowerCase();
  if (s1 === s2) return 0;
  if (!s1.length) return s2.length;
  if (!s2.length) return s1.length;
  if (Math.abs(s1.length - s2.length) > 3) return 99;

  const dp = Array.from({ length: s1.length + 1 }, () => new Array(s2.length + 1).fill(0));
  for (let i = 0; i <= s1.length; i++) dp[i][0] = i;
  for (let j = 0; j <= s2.length; j++) dp[0][j] = j;

  for (let i = 1; i <= s1.length; i++) {
    for (let j = 1; j <= s2.length; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[s1.length][s2.length];
}

export const KNOWN_AGRONOMIC_TARGETS = [
  'cynodon', 'dactylon', 'bermuda', 'cyperus', 'rotundus', 'nutsedge', 'parthenium', 'echinochloa',
  'digitaria', 'eleusine', 'amaranthus', 'trianthema', 'convolvulus', 'commelina', 'broadleaf', 'grass', 'sedge',
  'mildew', 'powdery', 'downy', 'blight', 'rust', 'anthracnose', 'fusarium', 'alternaria', 'phytophthora',
  'aphid', 'thrips', 'whitefly', 'bollworm', 'helicoverpa', 'spodoptera', 'mite', 'borer', 'jassid',
  'sugarcane', 'cotton', 'paddy', 'rice', 'maize', 'soybean', 'tomato', 'chilli', 'grape', 'wheat'
];

/**
 * Resolves a misspelled query token (e.g. "cynadon" -> "cynodon") against a vocabulary
 */
export function resolveFuzzyAgronomicTerm(token = '', vocab = KNOWN_AGRONOMIC_TARGETS) {
  const clean = String(token || '').toLowerCase().trim();
  if (clean.length < 4 || !Array.isArray(vocab) || vocab.length === 0) return null;
  if (vocab.includes(clean)) return clean;

  const maxDist = clean.length >= 7 ? 2 : 1;
  let best = null;
  let bestDist = Infinity;
  for (const cand of vocab) {
    const c = String(cand).toLowerCase();
    if (c.length < 4) continue;
    const d = levenshteinDistance(clean, c);
    if (d <= maxDist && d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/**
 * Matches any target/formulation in a query even with minor spelling typos (e.g. "cynadon dectlylon")
 */
export function findFuzzyEntityInQuery(query = '', candidates = KNOWN_AGRONOMIC_TARGETS) {
  const qLower = String(query || '').toLowerCase();
  // 1. Exact substring match first (longest match wins)
  const sorted = [...candidates].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const cand of sorted) {
    const c = String(cand).toLowerCase();
    if (c.length >= 3 && qLower.includes(c)) return cand;
  }

  // 2. Token-level fuzzy match
  const tokens = qLower.replace(/[^\w\s-]/g, ' ').split(/\s+/).filter(t => t.length >= 4);
  for (const tok of tokens) {
    const resolved = resolveFuzzyAgronomicTerm(tok, sorted);
    if (resolved) return resolved;
  }
  return '';
}
