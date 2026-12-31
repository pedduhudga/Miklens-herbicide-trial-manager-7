import { getCategoryConfig } from '../utils/categoryConfig.js';
import { resolvePhotoSrc } from '../utils/photoUtils.js';
import { DEFAULT_GEMINI_MODEL, GEMINI_FALLBACK_MODELS, VISION_GEMINI_MODELS } from '../utils/aiConstants.js';
import { validateAIAnalysisCategory } from '../utils/aiCategoryIsolation.js';
import { apiCall } from './db.js';
import { getBridgedAppState } from './appStateBridge.js';
import { logger } from '../utils/logger.js';
import { analyzeWeedCover } from '../utils/imageAnalysis.js';
import safeStorage from '../utils/safeStorage.js';
import { fetchWithTimeout } from '../utils/fetchWithTimeout.js';

// Provider order = fallback priority (first = tried first).
// Free tier limits per Google AI Studio / Groq free plan.
// All Gemini models support: Text + Image + Video + Audio + PDF inputs.
const PROVIDERS = [
  // ── Gemini Production Lineup (Google AI Studio Free Tier) ──
  {
    // High free-tier throughput — 15 RPM / 1000 RPD free — rock-solid availability & instant vision for batch photos
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    dailyLimit: 1000,
  },
  {
    // High-capacity lightweight fallback — 15 RPM / 1000 RPD free — multi-user resilience
    id: 'gemini-3.1-flash-lite',
    name: 'Gemini 3.1 Flash-Lite',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent',
    dailyLimit: 1000,
  },
  {
    // Canonical alias: always routes to the highest-availability production flash model
    id: 'gemini-flash-latest',
    name: 'Gemini Flash (Latest Stable)',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent',
    dailyLimit: 500,
  },
  {
    // Production model — fast, accurate agronomic vision (500 RPD free)
    id: 'gemini-3.5-flash',
    name: 'Gemini 3.5 Flash',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent',
    dailyLimit: 500,
  },
  {
    // Oct 2026 GA — available as option, but strict free tier quota
    id: 'gemini-3.6-flash',
    name: 'Gemini 3.6 Flash',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent',
    dailyLimit: 500,
  },
  {
    // GA since Sept 2, 2026 — frontier reasoning & vision (Strict Free Tier: 5 RPM / 20 RPD)
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent',
    dailyLimit: 20,
  },
  // ── Groq (Active vision model: qwen3.8-27b) ────
  {
    // Active | Free tier — vision-capable, 3 images/req, 131K context
    id: 'groq-qwen',
    name: 'Groq Qwen 3.8 Vision',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'qwen/qwen3.8-27b',
    dailyLimit: 500,
  },
  // ── Mistral (Active vision: mistral-medium-latest) ──
  {
    // Active | Vision-capable — replaces retired pixtral-large-2411
    id: 'mistral',
    name: 'Mistral Medium 3.5',
    endpoint: 'https://api.mistral.ai/v1/chat/completions',
    model: 'mistral-medium-latest',
    dailyLimit: 50,
  },
];

// Track temporary provider/model outages (503 high demand, 404 deprecated)
// Synchronized seamlessly with ai.js window._geminiBlockedModels
const providerBlockedUntil = new Proxy({}, {
  get(target, prop) {
    if (typeof window !== 'undefined' && window._geminiBlockedModels && window._geminiBlockedModels[prop]) {
      return Math.max(target[prop] || 0, window._geminiBlockedModels[prop]);
    }
    return target[prop] || 0;
  },
  set(target, prop, value) {
    target[prop] = value;
    if (typeof window !== 'undefined') {
      window._geminiBlockedModels = window._geminiBlockedModels || {};
      window._geminiBlockedModels[prop] = value;
      safeStorage.setJson('ai_blocked_models', window._geminiBlockedModels);
    }
    return true;
  }
});

// Track key-level cooldowns (e.g. 429 quota exhaustion per project/account)
const keyBlockedUntil = {};

function getKeyBlockKey(providerId, apiKey, ki) {
  const shortKey = typeof apiKey === 'string' ? apiKey.slice(-6) : `k${ki}`;
  return `${providerId}_k${ki}_${shortKey}`;
}

function isKeyBlocked(providerId, apiKey, ki) {
  const bk = getKeyBlockKey(providerId, apiKey, ki);
  return keyBlockedUntil[bk] && Date.now() < keyBlockedUntil[bk];
}

function blockKey(providerId, apiKey, ki, durationMs = 60000) {
  const bk = getKeyBlockKey(providerId, apiKey, ki);
  keyBlockedUntil[bk] = Date.now() + durationMs;
}

// Track active/working key cursor per provider for smooth round-robin / persistent key selection
const activeKeyIndex = {};

function getOrderedProviders(options = {}) {
  const { preferAccurateVision = false } = options;
  const settings = getSettings();
  let selectedModelId = settings.selectedModel || settings.apiModel || DEFAULT_GEMINI_MODEL;

  // For multi-species photo/weed identification, prioritize full vision models
  // (gemini-3.5-flash) over flash-lite when the user is on the default lite model.
  if (preferAccurateVision && (selectedModelId === 'gemini-3.5-flash-lite' || selectedModelId === 'gemini-3.1-flash-lite')) {
    selectedModelId = VISION_GEMINI_MODELS[0];
  }
  
  // If the selected model is blocked/exhausted across all keys, automatically fall back
  if (providerBlockedUntil[selectedModelId] && Date.now() < providerBlockedUntil[selectedModelId]) {
    selectedModelId = preferAccurateVision ? VISION_GEMINI_MODELS[0] : DEFAULT_GEMINI_MODEL;
  }

  const providers = [...PROVIDERS];
  if (preferAccurateVision) {
    // Sort Gemini models by VISION_GEMINI_MODELS accuracy priority
    const visionRank = (id) => {
      const i = VISION_GEMINI_MODELS.indexOf(id);
      return i >= 0 ? i : 99;
    };
    providers.sort((a, b) => {
      const aGem = a.id.startsWith('gemini');
      const bGem = b.id.startsWith('gemini');
      if (aGem && bGem) return visionRank(a.id) - visionRank(b.id);
      return 0;
    });
  }

  const idx = providers.findIndex(p => p.id === selectedModelId);
  if (idx > 0) {
    const [selected] = providers.splice(idx, 1);
    providers.unshift(selected);
  }

  // Ensure all Gemini models and their keys across all projects/accounts are fully exhausted
  // before falling back to non-Gemini providers (Groq/Mistral),
  // unless the user explicitly chose an external model (e.g. Groq) as their primary in Settings.
  const isExplicitExternal = selectedModelId.startsWith('groq') || selectedModelId === 'mistral' || selectedModelId === 'pixtral';
  if (!isExplicitExternal) {
    const geminiModels = providers.filter(p => p.id.startsWith('gemini'));
    const externalModels = providers.filter(p => !p.id.startsWith('gemini'));
    return [...geminiModels, ...externalModels];
  }

  return providers;
}


function getSettings() {
  try {
    const settings = safeStorage.getJson('appSettings', {}) || {};
    if (!settings.selectedModel && !settings.apiModel) {
      settings.selectedModel = DEFAULT_GEMINI_MODEL;
      settings.apiModel = DEFAULT_GEMINI_MODEL;
      safeStorage.setJson('appSettings', settings);
    }
    return settings;
  } catch { return {}; }
}

function getAPIKeys(providerId) {
  const settings = getSettings();
  const isGemini = providerId.startsWith('gemini');
  const isGroq = providerId.startsWith('groq');
  const isMistral = providerId === 'mistral' || providerId === 'pixtral';
  const baseId = isGemini ? 'gemini' : isGroq ? 'groq' : isMistral ? 'mistral' : providerId;

  const keys = [];

  const extractKeyStr = (val) => {
    if (!val) return '';
    if (typeof val === 'string') return val.trim();
    if (typeof val === 'object') {
      return (val.key || val.apiKey || val.value || '').trim();
    }
    return '';
  };

  const settingsKeys = [
    settings?.apiKeys,
    settings?.geminiApiKeys,
    settings?.geminiApiKey ? [settings.geminiApiKey] : null,
  ];
  if (isGemini) {
    settingsKeys.forEach(k => {
      if (Array.isArray(k)) {
        k.forEach(item => {
          const raw = extractKeyStr(item);
          if (raw) keys.push(raw);
        });
      } else {
        const raw = extractKeyStr(k);
        if (raw) keys.push(raw);
      }
    });
  }
  if (isGroq) {
    const raw = extractKeyStr(settings?.groqApiKey);
    if (raw) keys.push(raw);
    if (Array.isArray(settings?.groqApiKeys)) {
      settings.groqApiKeys.forEach(k => {
        const rawKey = extractKeyStr(k);
        if (rawKey) keys.push(rawKey);
      });
    }
  }
  if (isMistral) {
    const raw = extractKeyStr(settings?.mistralApiKey) || extractKeyStr(settings?.pixtralApiKey);
    if (raw) keys.push(raw);
    if (Array.isArray(settings?.mistralApiKeys)) {
      settings.mistralApiKeys.forEach(k => {
        const rawKey = extractKeyStr(k);
        if (rawKey) keys.push(rawKey);
      });
    }
  }

  // Also check safeStorage directly
  const lsBase = safeStorage.getItem(`AI_KEY_${baseId.toUpperCase()}`);
  if (lsBase) {
    const raw = extractKeyStr(lsBase);
    if (raw) keys.push(raw);
  }
  if (isMistral) {
    const lsPix = safeStorage.getItem('AI_KEY_PIXTRAL');
    if (lsPix) {
      const rawPix = extractKeyStr(lsPix);
      if (rawPix) keys.push(rawPix);
    }
  }
  for (let i = 1; i <= 5; i++) {
    const k = safeStorage.getItem(`AI_KEY_${baseId.toUpperCase()}_${i}`);
    if (k) {
      const raw = extractKeyStr(k);
      if (raw) keys.push(raw);
    }
  }

  return [...new Set(keys.filter(Boolean))];
}

function loadUsage() {
  try {
    const data = safeStorage.getJson('ai_provider_usage', {}) || {};
    const today = new Date().toISOString().split('T')[0];
    if (data.date !== today) return {};
    return data.usage || {};
  } catch { return {}; }
}

function saveUsage(usage) {
  const today = new Date().toISOString().split('T')[0];
  safeStorage.setJson('ai_provider_usage', { date: today, usage });
}

function hasQuota(provider, keyIndex, usage) {
  const key = `${provider.id}_${keyIndex}`;
  return (usage[key] || 0) < provider.dailyLimit;
}

function incrementUsage(provider, keyIndex, usage) {
  const key = `${provider.id}_${keyIndex}`;
  const updated = { ...usage, [key]: (usage[key] || 0) + 1 };
  saveUsage(updated);
  return updated;
}

function buildWeedTrackingHistoryPrompt(trial, currentDaa) {
  if (!trial || typeof trial !== 'object') return '';
  const category = String(trial.Category || 'herbicide').trim().toLowerCase();

  let obsList;
  try {
    obsList = typeof trial.EfficacyDataJSON === 'string'
      ? JSON.parse(trial.EfficacyDataJSON)
      : (Array.isArray(trial.EfficacyDataJSON) ? trial.EfficacyDataJSON : []);
  } catch {
    obsList = [];
  }
  if (!Array.isArray(obsList)) obsList = [];

  const sortedObs = [...obsList]
    .filter(o => o && typeof o === 'object' && !o.isInvalid)
    .sort((a, b) => Number(a.daa ?? 0) - Number(b.daa ?? 0));

  const seen = new Map();
  for (const obs of sortedObs) {
    const obsDaa = Number(obs.daa ?? 0);
    if (currentDaa !== undefined && currentDaa !== null && obsDaa > Number(currentDaa)) continue;
    const targets = Array.isArray(obs.weedDetails)
      ? obs.weedDetails
      : (Array.isArray(obs.weeds) ? obs.weeds : (Array.isArray(obs.targets) ? obs.targets : []));
    for (const w of targets) {
      const sp = String(w?.species || w?.name || '').trim();
      const spLow = sp.toLowerCase();
      if (!sp || spLow === 'unknown' || spLow === 'no weeds detected' || spLow.startsWith('healthy crop')) continue;
      const key = spLow;
      const prev = seen.get(key);
      const val = w.cover ?? w.value ?? w.weedCover ?? null;
      seen.set(key, {
        species: prev?.species || sp,
        baselineCover: prev ? prev.baselineCover : val,
        latestCover: val,
        latestStatus: w.status || 'Recorded',
        firstDaa: prev ? prev.firstDaa : obsDaa,
        latestDaa: obsDaa,
      });
    }
  }

  // Also include trial-level starting target if not already present
  const rawTargets = [
    trial.WeedSpecies,
    trial.Target,
    trial.WeedTarget,
    trial.DiseaseTarget,
    trial.PestTarget,
    trial.NutrientTarget,
  ]
    .filter(Boolean)
    .flatMap(v => String(v).split(/[,;|]+/))
    .map(s => s.trim())
    .filter(Boolean);
  for (const tName of rawTargets) {
    const key = tName.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, {
        species: tName,
        baselineCover: null,
        latestCover: null,
        latestStatus: 'Baseline target',
        firstDaa: 0,
        latestDaa: 0,
      });
    }
  }

  if (seen.size === 0) return '';

  const lines = Array.from(seen.values()).map(item => {
    const coverInfo = item.latestCover !== null && item.latestCover !== undefined
      ? `latest value ${item.latestCover} at DAA ${item.latestDaa}`
      : `recorded at DAA ${item.firstDaa}`;
    return `- ${item.species} (${coverInfo}, status: ${item.latestStatus})`;
  });

  if (category !== 'herbicide') {
    const resolvedStatus = category === 'nutrition' ? 'Sufficient' : (category === 'biostimulant' ? 'Vigorous' : 'Healthy');
    return `BASELINE & PREVIOUSLY RECOGNIZED TARGETS (MANDATORY LONGITUDINAL TRACKING):
The following ${category} targets were recognized in starting/earlier observations of this trial:
${lines.join('\n')}

LONGITUDINAL TRACKING RULES FOR THIS DAA ${currentDaa ?? 0} PHOTO (ANGLE & CONTINUITY AWARE):
1. CAMERA ANGLE VARIATION: Daily follow-up photos may be captured from a different camera angle, zoom, or leaf orientation than DAA 0. Match previously recognized diseases/pests/deficiencies/indicators to the EXACT SAME target name above rather than renaming them.
2. RESOLVED / ABSENT TARGETS: If a previously recognized target has resolved or is no longer active in this photo, include it with value: 0 and status "${resolvedStatus}".
3. NEWLY SPOTTED / PREVIOUSLY MISSED TARGETS: If a distinct new target/symptom is clearly visible in this photo that was missed earlier, include it normally in "targets" without suppressing or flagging it.`;
  }

  return `BASELINE & PREVIOUSLY RECOGNIZED WEEDS (MANDATORY LONGITUDINAL TRACKING):
The following weed species were recognized in starting/earlier observations of this trial:
${lines.join('\n')}

LONGITUDINAL TRACKING RULES FOR THIS DAA ${currentDaa ?? 0} PHOTO (ANGLE & CONTINUITY AWARE):
1. CAMERA ANGLE VARIATION: Daily follow-up photos may be captured from a different camera angle, zoom, or orientation than DAA 0. Do NOT split or rename an already-recognized species because it looks slightly different from another angle — match it to the EXACT SAME species name above when morphology/habit is consistent.
2. CONTROLLED / DESICCATED / OBSCURED SPECIES: If a previously recognized weed is now controlled, brown/desiccated, or only faintly visible in this angle, DO NOT omit it — include it with its current living green cover (0 or trace %) and status "Controlled" or "Dead/Desiccated".
3. NEWLY SPOTTED / PREVIOUSLY MISSED WEEDS: If a distinct weed species is clearly visible in this photo that was missed or not visible in earlier photos, include it normally in "weeds" with its accurate cover and status — do NOT suppress or flag it as invalid just because it was absent earlier.`;
}

function buildPrompt(context) {
  if (context.isHarvest) {
    return `You are an agricultural AI yield expert analyzing a crop harvest photo.
Analyze this photo containing harvested produce/fruits/vegetables and extract:
1. **Fruit/Item Count**: Count the total number of visible fruits or items of produce.
2. **Defect & Quality Detection**: Detect symptoms of damage, cracks, sunscald, disease, rot, blemishes, or size irregularities.
3. **Suggested Yield Weight (Grams)**: Based on the count, size, and type of produce (Category/Crop: ${context.category || 'tomato'}), suggest estimated weights for:
   - Marketable Yield (grams) - clean, pristine, sellable quality.
   - Unmarketable Yield (grams) - cracked, sunburnt, small, or diseased quality.
   (NOTE: Suggest weight values ONLY if fruits are clearly visible, otherwise output 0).

OUTPUT FORMAT - JSON ONLY (no extra text, no markdown wrapper around the JSON):
{
  "fruitCount": 45,
  "marketableYieldEstimateGrams": 950,
  "unmarketableYieldEstimateGrams": 150,
  "detectedDefects": "mild sunscald, minor surface cracks on 3 items",
  "confidence": "HIGH/MEDIUM/LOW"
}`;
  }

  const resolvedHistory = context.historyPrompt || buildWeedTrackingHistoryPrompt(context.trial, context.daa);
  const historyNote = resolvedHistory ? `\n${resolvedHistory}\n` : '';
  const photoTag = context.photoTag || 'Whole Canopy';
  let tagInstruction;
  const cleanTag = photoTag.toLowerCase();
  if (cleanTag.includes('abaxial') || cleanTag.includes('underside')) {
    tagInstruction = '\nSPECIAL FOCUS: This is a LEAF CLOSE-UP (UNDERSIDE / ABAXIAL) photo. Please focus closely on the underside of the leaf, looking specifically for rust spores, insect eggs, mite colonies, whitefly feeding, or localized lesions. Do not estimate whole canopy coverage.';
  } else if (cleanTag.includes('adaxial') || cleanTag.includes('top')) {
    tagInstruction = '\nSPECIAL FOCUS: This is a LEAF CLOSE-UP (TOP / ADAXIAL) photo. Please focus closely on the upper surface of the leaf, analyzing leaf spot count, disease severity (chlorosis, necrosis), or leaf chewing damage. Do not estimate whole canopy coverage.';
  } else if (cleanTag.includes('new growth')) {
    tagInstruction = '\nSPECIAL FOCUS: This is a LEAF CLOSE-UP (NEW GROWTH) photo from the young/upper leaves. Please focus on symptoms of immobile nutrient deficiencies (such as Iron chlorosis, Calcium necrosis, or young leaf distortion) or sucking insect damage. Do not estimate whole canopy coverage.';
  } else if (cleanTag.includes('old growth')) {
    tagInstruction = '\nSPECIAL FOCUS: This is a LEAF CLOSE-UP (OLD GROWTH) photo from mature/lower leaves. Please focus on symptoms of mobile nutrient deficiencies (such as Nitrogen yellowing, Potassium leaf edge burning, or Magnesium interveinal chlorosis) or older leaf senescence. Do not estimate whole canopy coverage.';
  } else if (cleanTag.includes('leaf close-up')) {
    tagInstruction = '\nSPECIAL FOCUS: This is a LEAF CLOSE-UP photo. Focus closely on leaf spot count, chlorosis, necrosis, and localized damage. Do not estimate whole canopy coverage.';
  } else if (cleanTag.includes('stem') || cleanTag.includes('meristem')) {
    tagInstruction = '\nSPECIAL FOCUS: This is a STEM / MERISTEM CLOSE-UP photo. Focus closely on stem surfaces, node junctions, or the terminal growing tip, looking specifically for cankers, vascular lesions, thrips feeding, or terminal bud necrosis. Do not estimate whole canopy coverage.';
  } else if (cleanTag.includes('fruit') || cleanTag.includes('produce')) {
    tagInstruction = '\nSPECIAL FOCUS: This is a FRUIT / PRODUCE CLOSE-UP photo. Focus closely on fruit/produce quality, estimating count, maturity, rot/mold severity, size uniformity, sunscald, skin blemishes, or surface cracks.';
  } else {
    tagInstruction = `\nSPECIAL FOCUS: This is a CANOPY/PLANT photo (Tag: ${photoTag}). Please focus on overall plant vigor, canopy coverage (%), greenness, shoot density, and overall plant structure.`;
  }

  // If a non-herbicide category is specified, use its custom AI prompt
  if (context.category && context.category !== 'herbicide') {
    try {
      const catConfig = getCategoryConfig(context.category);
      const metricsPlaceholder = {};
      catConfig.observationFields.forEach(f => {
        if (f.key !== 'weedDetails') {
          if (f.key === 'deficiencySign') {
            metricsPlaceholder[f.key] = 'None';
          } else if (f.key === 'plantHealthScore') {
            metricsPlaceholder[f.key] = 10;
          } else if (f.key === 'leafColorScore') {
            metricsPlaceholder[f.key] = 4;
          } else if (f.key === 'visualVigor' || f.key === 'overallVigor' || f.key === 'shootVigor') {
            metricsPlaceholder[f.key] = 8;
          } else if (f.key === 'abioticStressRecovery') {
            metricsPlaceholder[f.key] = 7;
          } else if (f.key === 'greenLeafArea' || f.key === 'canopyGreennessPct' || f.key === 'canopyCoveragePct') {
            metricsPlaceholder[f.key] = 85;
          } else {
            metricsPlaceholder[f.key] = 0;
          }
        }
      });

      let categorySpecificGuide = '';
      if (context.category === 'fungicide') {
        categorySpecificGuide = `\nPLANT PATHOLOGY DIAGNOSTIC KEYS:
- Fungal/Bacterial Symptoms: Identify lesions, leaf spots with concentric rings, powdery/downy mildews, rust pustules, blights, water-soaking, chlorotic halos, anthracnose sunken spots.
- Healthy Verification: If the foliage is clean and disease-free, report diseaseSeverity: 0, diseaseIncidence: 0, greenLeafArea: 100, plantHealthScore: 10, and targets: [] — DO NOT invent imaginary pathogens on clean leaves!
- Differentiation: Distinguish disease lesions from physical tearing, insect chewing holes, chemical spray burn, sunscald, or natural senescence.`;
      } else if (context.category === 'pesticide') {
        categorySpecificGuide = `\nENTOMOLOGY DIAGNOSTIC KEYS:
- Pest Detection: Accurately identify piercing-sucking pests (aphids, thrips, whiteflies, planthoppers, mealybugs, spider mites), chewing pests (armyworms, loopers, cutworms, beetles), leafminers, or stem borers.
- Life Stages: Enumerate visible life stages (egg clusters, nymphs/larvae, pupae, adults).
- Beneficial Predators: Distinguish pests from beneficial predators (ladybird beetles, lacewing larvae, syrphid fly larvae, parasitoid mummies).
- Feeding Damage: Quantify chewing holes, windowpaning, leaf skeletonization, leaf curling, sooty mold, frass deposits, and silver stippling.
- Healthy Verification: If the foliage is clean and uninfested, report pestCount: 0, feedingDamagePct: 0, damageRating: 0, and targets: [] — DO NOT hallucinate pest presence on clean crops!`;
      } else if (context.category === 'nutrition') {
        categorySpecificGuide = `\nPLANT NUTRITION & MOBILITY KEYS:
- Mobile Nutrients (Lower/Older leaves affected first):
  * Nitrogen (N): Uniform yellowing/chlorosis starting at leaf tip and progressing along midrib (V-shape).
  * Phosphorus (P): Dark green foliage with purple/reddish-bronze anthocyanin pigments on leaf margins and stems.
  * Potassium (K): Marginal necrosis, leaf edge firing, tip scorch while central leaf remains green.
  * Magnesium (Mg): Distinct interveinal chlorosis on mature leaves (veins stay green while lamina yellows).
- Immobile Nutrients (Upper/Younger leaves affected first):
  * Iron (Fe): Sharp interveinal chlorosis on youngest emerging leaves (turns ivory-white under acute deficiency).
  * Calcium (Ca): Hooked distorted young leaf tips, marginal necrosis, blossom end rot.
  * Zinc (Zn): Interveinal chlorotic bands, "little leaf", rosetting of terminal nodes.
  * Boron (B): Thick, brittle, curled terminal leaves, cracked/hollow stems.
  * Sulfur (S): Uniform pale green chlorosis on upper leaves.
- Healthy Verification: If the foliage is lush, uniform, and dark green, report deficiencySign: "None", deficiencySeverity: 0, leafColorScore: 4, visualVigor: 9, and targets: [] — DO NOT invent false deficiencies on healthy crops!`;
      } else if (context.category === 'biostimulant') {
        categorySpecificGuide = `\nPLANT PHYSIOLOGY & VIGOR KEYS:
- Growth Enhancement: Evaluate canopy leaf expansion, shoot density, tiller proliferation, foliar luster/gloss, and internode spacing.
- Abiotic Stress Recovery: Assess leaf turgidity vs wilting, absence of leaf rolling, and recovery from drought, heat, cold, or salinity shock.
- Root Architecture (if root photo): Evaluate root branching density, lateral root proliferation, and nodulation.
- Factual Auditing: Report genuine, verifiable visual differences only. DO NOT fabricate miraculous growth spurts or unsubstantiated claims.`;
      }

      return `${catConfig.aiPhotoPrompt}
${tagInstruction}
${categorySpecificGuide}

PLANT & PLOT INFORMATION:
- Category: ${catConfig.name}
- Crop Type: ${context.crop || context.Crop || 'General Crop'}
- Target Specified in Trial: ${context.targetPest || context.PestTarget || context.DiseaseTarget || context.targetDisease || context.targetValue || 'None Specified'}
- Treatment/Product: ${context.treatment || 'Unknown'}
- Trial Design: ${context.trialDesign || 'Pot / Field Trial'}
- Days After Application (DAA): ${context.daa ?? 0}
- Replication: ${context.rep || 1}
${historyNote}

ADDITIONAL ANALYSIS FEATURES: ${catConfig.aiFeatures.join(', ')}

RULES FOR SCIENTIFIC ASSESSMENT (CRITICAL - ZERO FALSE INFO & AVOID HALLUCINATION):
0. IMAGE VALIDITY PRE-CHECK (CANOPY & POT TRIAL VERIFICATION):
   - Experimental crop plots include BOTH open-field plots AND pot/container/greenhouse/shadehouse trials (e.g. plants in plastic/terracotta pots, nursery polybags, planters, or bench containers). All potted experimental plants and crop canopies ARE 100% VALID CROP PLOTS! You MUST set "isValidPlotPhoto": true and extract scientific metrics.
   - ONLY set "isValidPlotPhoto": false if the image SOLELY depicts fertilizer bags, chemical bottles, marketing flyers, documents, machinery, people, or non-plant items with NO experimental crop plant present.
1. STAGE & METRIC ACCURACY: Estimate values only for metrics and symptoms that are directly and clearly visible in the crop plot photo. Do NOT invent or assume data. If clean and healthy, report 0 severity.
2. STAGE-APPROPRIATE METRICS (GROWTH-STAGE FILTERING): If the BBCH Growth Stage is early/vegetative (BBCH stage label starting with BBCH 00 through BBCH 59, i.e., before flowering and fruiting), reproductive and yield metrics (such as "fruitCount", "marketableYield", "unmarketableYield", "marketableYieldEstimateGrams", "unmarketableYieldEstimateGrams") are biologically not applicable. For these metrics in the "metrics" JSON object, you MUST set them to null. Do NOT return 0 or "Not detected". Only return numerical estimations for these if the BBCH stage is BBCH 61 or later (flowering/fruiting/ripening) and fruits are actually visible.
3. PHYSICAL, SENSOR & LABORATORY LIMITATION: Physical parameters like plant height in cm without reference scale, sensor measurements like chlorophyll index (SPAD readings), and laboratory chemical tissue tests CANNOT be measured or determined from a 2D photo. You MUST set these to null in the "metrics" JSON object. Do NOT guess or estimate these values under any circumstances.
4. STRICT VERIFICATION & CONFIDENCE: Only report disease lesions, insect pests, nutrient deficiencies, or vigor differences that you are 100% sure exist based on visual evidence. If a symptom is ambiguous or invisible, set its estimated metric value to 0 or leave it out of targets.
5. CONCISE, FACTUAL NARRATIVES: Keep the "overallAssessment" and "notes" fields extremely brief, direct, and factual (1-2 sentences maximum). Do not use fluff, advice, or recommendations.
6. TARGET LEVEL CONFIDENCE: For each item in the "targets" list, you MUST include a "confidence" field containing an estimated percentage confidence (integer 0-100) based on visual clarity and characteristic symptom presentation.
7. OPEN DYNAMIC UNCONSTRAINED MULTI-TARGET IDENTIFICATION (ZERO HARDCODING & NO FIXED LISTS):
   - Do NOT restrict, constrain, or limit your identification to any hardcoded list, preset options, or fixed choices, and NEVER stop at only 1 dominant target if multiple targets/symptoms co-occur!
   - Scan upper foliage, lower/older leaves, stems, margins, and fruits across the entire frame to capture ALL visible diseases, insect pests, nutrient deficiencies, or vigor indicators in the "targets" array.
   - You have 100% open-domain vision capability to dynamically identify ANY plant disease pathogen (fungal, bacterial, viral), ANY crop pest insect (nymph, larva, adult, mite), ANY weed species, or ANY nutrient deficiency visually present in the photo worldwide.
   - Use visual diagnostic keys (lesion morphology, concentric rings, spore pustules, chewing damage, stippling, honeydew) to accurately determine the true target species.
   - Always format detected target names dynamically as "Common Name (Scientific name)" (e.g. "Fall Armyworm (Spodoptera frugiperda)", "Late Blight (Phytophthora infestans)", "Cercospora Leaf Spot (Cercospora beticola)", "Mealybug (Planococcus citri)", etc.).
8. CATEGORY STATUS LABELS: You MUST ONLY use plant-health/crop-health status values for targets status: "Sufficient", "Deficient", "Marginal", "Healthy", "Symptomatic", "Stressed", or "Vigorous". You are strictly PROHIBITED from using herbicide-specific status terms like "Unaffected", "Controlled", "Burndown", "Slight/Moderate/Severe Injury", or "Dead/Desiccated".
9. BBCH GROWTH STAGE: Identify the overall growth stage of the crop and select the exact matching label from: "BBCH 00: Dry seed / Winter dormancy", "BBCH 09: Emergence / Bud burst", "BBCH 10: First leaf unfolded", "BBCH 13: 3 leaves unfolded", "BBCH 19: 9 or more leaves unfolded", "BBCH 20: No tillers", "BBCH 25: 5 tillers visible", "BBCH 29: Main shoot maximum tillers", "BBCH 30: Beginning of stem elongation", "BBCH 39: Flag leaf fully unrolled", "BBCH 49: First awns visible", "BBCH 51: Inflorescence beginning to emerge", "BBCH 59: Inflorescence fully emerged", "BBCH 61: Beginning of flowering", "BBCH 65: Full flowering", "BBCH 69: End of flowering", "BBCH 71: Watery ripe grain / young fruit", "BBCH 79: Fruit/grain reached maximum size", "BBCH 83: Early dough stage", "BBCH 89: Fully ripe", "BBCH 92: Leaves begin to discolour", "BBCH 99: Harvested product / Dormant plant".

OUTPUT FORMAT - JSON ONLY (no extra text, no markdown wrapper around the JSON):
{
  "isValidPlotPhoto": true,
  "invalidationReason": null,
  "metrics": ${JSON.stringify(metricsPlaceholder, null, 2)},
  "targets": [
    {"name": "Primary Target Name (Scientific name)", "value": 15, "status": "Sufficient/Deficient/Marginal/Healthy/Symptomatic/Stressed/Vigorous", "confidence": 95, "notes": "Brief observation details"},
    {"name": "Secondary Target Name (if co-occurring)", "value": 5, "status": "Symptomatic", "confidence": 88, "notes": "Additional co-occurring symptom if present"}
  ],
  "overallAssessment": "Factual scientific assessment of the plot",
  "confidence": "HIGH/MEDIUM/LOW",
  "notes": "Any other notable field observations",
  "bbchStage": "Selected exact BBCH stage label"
}`;
    } catch {
      // Fallback to herbicide prompt if config fails
    }
  }

  // Default herbicide prompt — upgraded with systematic grid analysis
  // Inject pixel sensor data if available from context
  const pixelSensorNote = (context.pixelVerdict || context.pixelGreenPct !== undefined)
    ? `\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
OBJECTIVE PIXEL SENSOR DATA — MANDATORY CALIBRATION INPUT:
${context.pixelVerdict || ''}
${context.pixelGreenPct !== undefined ? `Computed green pixel ratio: ${context.pixelGreenPct.toFixed(1)}% | Dead/tan/brown pixel ratio: ${(context.pixelDeadPct || 0).toFixed(1)}%` : ''}

CALIBRATION RULES (NON-NEGOTIABLE):
- Your totalWeedCover MUST be within ±10% of the pixel green ratio above.
- If dead ratio >50%, do NOT assign "Regrowth" status — use "Dead/Desiccated" or "Controlled".
- "Regrowth" status requires BOTH (a) clearly visible vibrant green NEW shoots AND (b) pixel green ratio >15%.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`
    : '';

  return `You are a senior agronomist and weed scientist conducting a scientific herbicide trial evaluation. Analyze this plot photo with maximum precision and rigor. Follow ALL steps below sequentially.
${tagInstruction}

PLOT INFORMATION:
- Treatment/Herbicide: ${context.treatment || 'Unknown'}
- Days After Application (DAA): ${context.daa ?? 0}
- Replication: ${context.rep || 1}
${historyNote}
${pixelSensorNote}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 0 — CANOPY VALIDITY & DOMAIN VERIFICATION (CRITICAL)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
First evaluate if this image authentically shows an agricultural field crop plot, trial bed, pot/container trial, or living/dead weed canopy.
(NOTE: Pot trials, potted plants in plastic/terracotta containers, nursery bags, or greenhouse benches ARE 100% VALID CROP PLOTS!)
If the image depicts:
  • Commercial product packaging, fertilizer bags, chemical bottles, marketing flyers, advertisements, brochures, product spec posters;
  • Non-field items (indoor office rooms, documents, computer screens, blank frames) with NO living or dead crop/weed plants present;
YOU MUST RETURN:
  "isValidPlotPhoto": false,
  "invalidationReason": "Depicts commercial product packaging / non-plot asset rather than an experimental plot canopy.",
  "totalWeedCover": null,
  "weeds": [],
  "confidence": "LOW",
  "efficacyAssessment": "Evaluation precluded: Submitted media depicts commercial product packaging or promotional materials rather than an experimental crop canopy.",
  "notes": "Evaluation precluded: Non-plot image asset."
CRITICAL: Do NOT report 0% weed cover or imply 100% control when an image is non-plot / packaging! Setting weed cover to 0 on an advertisement is strictly prohibited.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 1 — SYSTEMATIC VISUAL SCAN (3×3 GRID METHOD)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Mentally divide the photo into 9 equal sections (3 rows × 3 columns):
Top-Left | Top-Center | Top-Right
Mid-Left | Mid-Center | Mid-Right
Bot-Left | Bot-Center | Bot-Right

For EACH section, classify what you see into these exclusive tissue categories:
  A) VIBRANT GREEN (actively photosynthesising, saturated green colour, turgid leaves) — counts as LIVING COVER
  B) PALE/FADED GREEN (desaturated, greyish-green, low vigour — injured but not fully dead) — counts as INJURED, NOT full living cover
  C) CHLOROTIC YELLOW (yellow colouring from chlorophyll loss — herbicide injury) — counts as INJURED, NOT living cover
  D) TAN / STRAW (dry, fibrous, straw-coloured, or beige material — dead grass thatch) — counts as DEAD, NOT living cover
  E) BROWN / NECROTIC (brown dried tissue, completely dead leaves or stems) — counts as DEAD
  F) BLEACHED / WHITE (carotenoid bleaching, chalk-white tissue — HPPD/ALS herbicide burndown) — counts as DEAD
  G) BARE SOIL (dark brown/grey earth visible between plants) — counts as SOIL
  H) SHADOW / DEBRIS (deep shadow, leaf litter, mulch) — ignore

This step MUST be done before any numbers are estimated.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 2 — TISSUE TYPE DISCRIMINATION (CRITICAL FOR BERMUDA GRASS AND STOLONIFEROUS SPECIES)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
For grasses (especially Bermuda grass / Cynodon dactylon):
  • PRIMARY LEAF BLADES & TILLERS: Thin, upright or horizontal green grass blades distributed across the frame. When green grass blades are seen dispersed throughout the brown/tan background, examine their overall density:
    - If green blades cover 30-70% of the grid squares (even if interlaced over dead lower thatch), living green cover is MODERATE TO HIGH (40-75%), NOT 5-10%!
    - Do NOT mistake a dense network of living green blades for "isolated flecks". If you see green blades from top to bottom of the frame, this is SUBSTANTIAL LIVING VEGETATION.
  • REGROWTH / RE-INFESTATION DISCRIMINATION:
    - If a post-spray observation (e.g. DAA 7, DAA 9, DAA 14+) shows vibrant green grass blades actively spreading or emerging over a base of brown desiccated thatch/stolons, this represents ACTIVE REGROWTH (or incomplete burndown with active recovery).
    - Status for such recovering grass MUST BE "Regrowth" (or "Suppressed" if partial recovery), with cover representing the true living blade surface area (e.g., 40-70%).
  • DEAD THATCH / STOLONS: The dry, fibrous tan/straw/brown material underneath. Only count as dead if there are NO green leaves emerging.

For broadleaf weeds:
  • WILTED LEAVES: Flaccid, drooping, losing colour — injured but may still be alive if green.
  • NECROTIC PATCHES: Brown/black spots or patches on otherwise green leaves — partial injury.
  • FULLY NECROTIC: Entirely brown/collapsed leaf — dead.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 3 — QUANTITATIVE COVER ESTIMATION
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Estimate cover percentages ONLY from Category A & B (living/green) tissue:
- Cover = % of total photo frame covered by living green leaf tissue.
- Assess overall blade density across the entire photo:
  * Sparse green flecks (<10% of frame green): 2-10% cover.
  * Moderate green blades across multiple quadrants (15-35% green): 15-35% cover.
  * Dense green blades throughout the canopy interlacing over brown thatch: 45-75% cover.
  * Fully green dense sward: 80-100% cover.
- Do NOT underestimate cover when green blades are thin and fine. Sum up the visual impact across all 9 grid zones.
- Provide estimates for each weed species separately.
- CRITICAL COVER RULE: "cover" and "totalWeedCover" measure ONLY LIVING GREEN weed tissue (0-100%). If a weed is "Dead/Desiccated", "Top-kill", or "Burndown" with no green leaves, its "cover" MUST be 0 (NEVER report the area of dead brown straw as cover!). If "Controlled", its "cover" MUST be 0-5%.
- For total cover: if species overlap, use probabilistic union: total = 1-(1-a/100)(1-b/100)... × 100

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 4 — HERBICIDAL INJURY CLASSIFICATION (PER SPECIES)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Use ONLY these status labels:
  • "Unaffected"      — All tissue vibrant green, healthy, actively growing. Use ONLY at DAA 0 or on truly untreated plants.
  • "Slight Injury"   — <20% of leaf area chlorotic/bleached; plant still largely green and turgid.
  • "Moderate Injury" — 20-50% of leaf area chlorotic, necrotic, or browning. Plant visibly stressed.
  • "Severe Injury"   — >50% of leaf area necrotic/chlorotic; wilting/collapsing but some green surviving.
  • "Dead/Desiccated" — Entire plant brown, tan, straw, bleached. NO green tissue remaining.
  • "Top-kill"        — Visible aboveground tissue completely desiccated and brown, 0% green.
  • "Burndown"        — Rapid brown collapse from contact herbicide action.
  • "Regrowth"        — Active resurgence or emergence of green shoots/blades over previous damage or thatch at later post-spray timepoints (DAA 7-28+).
  • "Suppressed"      — Weed growth is stunted or partially chlorotic with 15-40% surviving green tissue.
  • "Controlled"      — Near-complete control with dominant brown/tan appearance and only trace green (<5%).
  • "Resistant"       — Weed appears fully unaffected at high DAA when others are controlled (strong survivor).

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 5 — SPECIES IDENTIFICATION
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Write each species as: "Common Name (Scientific name)" — Genus capitalised, species lowercase.
Examples: "Bermuda Grass (Cynodon dactylon)", "Barnyard Grass (Echinochloa crus-galli)", "Horse Purslane (Trianthema portulacastrum)"
Rules (MULTI-SPECIES FULL-FRAME INVENTORY & HIGH-CONFIDENCE PRECISION — CRITICAL):
  - Scan ALL 9 grid zones (top/middle/bottom × left/center/right, corners, foreground, background, and under/between canopies) and identify EVERY distinct weed species you can confidently recognize (grasses, broadleaves, sedges, and creeping vines) — NEVER stop at just 1–2 dominant weeds!
  - Include secondary and minor co-occurring species (>= 1% cover, or distinct desiccated/injured weeds) as separate entries in "weeds" so the trial's full weed spectrum is accurately recorded.
  - When multiple distinct morphotypes are visible (e.g., narrow grass blades alongside broadleaf leaves, triangular sedges, or vines), list each distinct confident species as a separate entry.
  - STRICT PRECISION RULE: Rate EACH species with "confidence": "HIGH" (clear diagnostic features visible: leaf shape, venation, margin, stem, habit), "MEDIUM" (probable match from clear morphotype), or "LOW" (uncertain/blurry guess). NEVER fabricate or guess a specific species name if you are unsure — omit uncertain/LOW guesses completely.
  - Only use generic placeholders ("Unknown Grass Species (Poaceae spp.)", "Unknown Sedge (Cyperaceae spp.)", "Broadleaf weed (unidentified)") when a distinct living morphotype genuinely covers >= 5% of the plot and cannot be named to species level.
  - Rank species by their cover, listing dominant species first.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
ADDITIONAL OBSERVATIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
- **Infestation Level**: Classify living green weed pressure as: None, Low (<10%), Moderate (10-30%), High (30-70%), or Severe (>70%).
- **Application Timing**: PRE / E-POST / POST / L-POST. Use L-POST if weeds are Mature or Flowering.
- **Overall Weed Growth Stage**: Describe dominant stage (e.g., '2-4 leaf stage', 'tillering', 'seedling', 'flowering', 'mature', 'dead thatch').
- **BBCH Growth Stage**: Select exact label from: "BBCH 00: Dry seed / Winter dormancy", "BBCH 09: Emergence / Bud burst", "BBCH 10: First leaf unfolded", "BBCH 13: 3 leaves unfolded", "BBCH 19: 9 or more leaves unfolded", "BBCH 20: No tillers", "BBCH 25: 5 tillers visible", "BBCH 29: Main shoot maximum tillers", "BBCH 30: Beginning of stem elongation", "BBCH 39: Flag leaf fully unrolled", "BBCH 59: Inflorescence fully emerged", "BBCH 61: Beginning of flowering", "BBCH 65: Full flowering", "BBCH 92: Leaves begin to discolour", "BBCH 99: Harvested product / Dormant plant".
- **Confidence**: Rate your overall image confidence as HIGH (clear photo, definitive identification), MEDIUM (some uncertainty), or LOW (blurry/obstructed photo).

LANGUAGE RULES:
- The "efficacyAssessment" must describe ONLY what is VISUALLY OBSERVED at this exact DAA — no future projections, no advice.
- Do NOT use the words "phytotoxic" or "phytotoxicity".
- Keep all text factual, concise, and observation-based.
- Quantify wherever possible (e.g., "approximately 8% of the frame shows vibrant green leaf blades")

OUTPUT FORMAT — JSON ONLY (no markdown, no text before or after the JSON):
{
  "isValidPlotPhoto": true,
  "invalidationReason": null,
  "weeds": [
    {"species": "Bermuda Grass (Cynodon dactylon)", "cover": 5, "status": "Controlled", "confidence": "HIGH", "growthStage": "Tillering", "notes": "Predominantly brown/tan desiccated thatch with only trace (~5%) green shoots."},
    {"species": "Parthenium Weed (Parthenium hysterophorus)", "cover": 0, "status": "Dead/Desiccated", "confidence": "HIGH", "growthStage": "Dead thatch", "notes": "Completely brown and necrosed; 0% living green tissue."},
    {"species": "Purple Nutsedge (Cyperus rotundus)", "cover": 3, "status": "Suppressed", "confidence": "HIGH", "growthStage": "Vegetative", "notes": "Triangular stems with pale green blades along left edge."},
    {"species": "Pigweed (Amaranthus viridis)", "cover": 2, "status": "Severe Injury", "confidence": "MEDIUM", "growthStage": "2-4 leaf stage", "notes": "Small broadleaf seedlings with marginal chlorosis in foreground."}
  ],
  "totalWeedCover": 5,
  "infestationLevel": "Low",
  "dominantSpecies": "Primary species name",
  "confidence": "HIGH",
  "efficacyAssessment": "At DAA ${context.daa ?? 0}, the plot shows predominant brown/tan desiccation across the canopy. Living green tissue limited to isolated patches.",
  "notes": "Dominant tissue colour: tan/brown (dead thatch). Green leaf blades visible only in isolated patches approx 8% of frame.",
  "applicationTiming": "L-POST",
  "overallWeedGrowthStage": "dead thatch",
  "bbchStage": "BBCH 92: Leaves begin to discolour"
}`;
}


export function sanitizeAIPlotResult(parsed) {
  if (!parsed || typeof parsed !== 'object') return parsed;
  if (Array.isArray(parsed)) return parsed;

  const hasTargetsOrWeeds = (Array.isArray(parsed.targets) && parsed.targets.length > 0) ||
                            (Array.isArray(parsed.weeds) && parsed.weeds.length > 0) ||
                            (Array.isArray(parsed.identifications) && parsed.identifications.length > 0);
  const hasCanopyMetrics = parsed.metrics && typeof parsed.metrics === 'object' && 
                           Object.values(parsed.metrics).some(v => typeof v === 'number' && v > 0);

  // If the vision model identified real plant targets, weeds, or canopy metrics, it is a valid plot photo!
  // CRITICAL: Do NOT invalidate images based on the words "commercial product" or "packaging", because
  // trials frequently evaluate products named "Commercial Product" or "Commercial Zn c b", and pot trials use nursery pots.
  if (parsed.isValidPlotPhoto === true || hasTargetsOrWeeds || hasCanopyMetrics) {
    return {
      ...parsed,
      isValidPlotPhoto: true,
      isPlotPhoto: true,
      invalidationReason: null
    };
  }

  const explicitlyInvalid = parsed.isValidPlotPhoto === false || parsed.isPlotPhoto === false;
  const textBlob = `${parsed.efficacyAssessment || ''} ${parsed.overallAssessment || ''} ${parsed.notes || ''} ${parsed.invalidationReason || ''}`.toLowerCase();
  const preclusionTrigger = /(?:evaluation precluded: non-plot|rather than an experimental crop canopy|not an experimental (?:crop|plot|canopy)|non-plot asset)/i.test(textBlob);

  if (explicitlyInvalid || preclusionTrigger) {
    const reason = parsed.invalidationReason || parsed.efficacyAssessment || parsed.overallAssessment || 'Image depicts non-plot asset rather than an experimental crop canopy.';
    return {
      ...parsed,
      isValidPlotPhoto: false,
      isPlotPhoto: false,
      invalidationReason: reason,
      totalWeedCover: null,
      weeds: [],
      targets: [],
      identifications: [],
      confidence: 'LOW',
      notes: parsed.notes ? `[Non-plot image]: ${parsed.notes}` : `Evaluation precluded: ${reason}`,
      efficacyAssessment: parsed.efficacyAssessment || reason,
    };
  }

  return parsed;
}

/**
 * Filters out low-confidence or uncertain weed species guesses so only reliable
 * detections are recorded on trial cards and observations.
 * - Drops explicit LOW confidence strings or numeric confidence < 0.7
 * - Drops generic "Unknown ..." placeholders below 5% cover when other species exist
 */
export function filterHighConfidenceWeeds(list) {
  if (!Array.isArray(list) || list.length === 0) return [];
  const UNKNOWN_RE = /^(?:unknown\b|unidentified\b)/i;

  const isLowConfidence = (item) => {
    if (!item || typeof item !== 'object') return true;
    const c = item.confidence;
    if (c === undefined || c === null || c === '') return false; // Legacy/unannotated model output
    if (typeof c === 'number') return c < 0.7;
    const str = String(c).trim().toLowerCase();
    if (str === 'low') return true;
    const num = parseFloat(str);
    if (!isNaN(num) && num <= 1) return num < 0.7;
    if (!isNaN(num) && num > 1) return num < 70;
    return false;
  };

  const kept = list.filter(item => !isLowConfidence(item));

  // If named high-confidence species exist, drop trivial <5% "Unknown ..." noise
  const named = kept.filter(item => {
    const label = String(item?.species || item?.name || item?.commonName || '').trim();
    return label && !UNKNOWN_RE.test(label);
  });
  if (named.length > 0) {
    return kept.filter(item => {
      const label = String(item?.species || item?.name || item?.commonName || '').trim();
      if (!UNKNOWN_RE.test(label)) return true;
      const cov = typeof item.cover === 'number' ? item.cover : (parseFloat(item.cover ?? 0) || 0);
      return cov >= 5;
    });
  }

  return kept;
}

/**
 * Reconcile & cross-validate herbicide AI photo analysis against status semantics,
 * textual assessment, and objective pixel sensor data (analyzeWeedCover).
 * Prevents completely burned/desiccated plots from being flagged as high cover / Poor.
 */
export function reconcileHerbicidePhotoResult(parsed, pixelData = null) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return parsed;
  if (parsed.isValidPlotPhoto === false || parsed.isPlotPhoto === false) return parsed;

  const DEAD_STATUS_RE = /^(dead\/desiccated|dead|desiccated|top-kill|topkill|completely\s*burned|burned)$/i;
  const CONTROLLED_STATUS_RE = /^(controlled)$/i;
  const BURNDOWN_TEXT_RE = /\b(100%\s*(?:dead|burned|desiccated|control)|completely\s*(?:burned|dead|desiccated|brown|necrotic)|no\s*(?:living|green)\s*(?:weeds|tissue|foliage)|0%\s*(?:living|green)\s*(?:cover|weeds|tissue))\b/i;

  const rawWeeds = Array.isArray(parsed.weeds)
    ? parsed.weeds
    : (Array.isArray(parsed.weedDetails) ? parsed.weedDetails : []);
  const confidentWeeds = filterHighConfidenceWeeds(rawWeeds);

  const pixelGreenPct = (pixelData && typeof pixelData.greenRatio === 'number')
    ? Math.round(pixelData.greenRatio * 100)
    : null;
  const pixelDeadPct = (pixelData && typeof pixelData.deadRatio === 'number')
    ? Math.round(pixelData.deadRatio * 100)
    : null;
  const pixelDeadDominant = pixelDeadPct !== null && pixelDeadPct > 50;

  // 1. Enforce status vs living-cover consistency per species
  let weeds = confidentWeeds.map(w => {
    const status = String(w.status || '').trim();
    let cover = typeof w.cover === 'number' ? w.cover : (parseFloat(w.cover ?? 0) || 0);
    let notes = String(w.notes || '');

    if (DEAD_STATUS_RE.test(status) && cover > 0) {
      notes = notes ? `${notes} [Cover zeroed: ${status} tissue]` : `[Cover zeroed: ${status} tissue]`;
      cover = 0;
    } else if (CONTROLLED_STATUS_RE.test(status) && cover > 5) {
      const capped = pixelGreenPct !== null ? Math.min(5, pixelGreenPct) : 5;
      notes = notes ? `${notes} [Cover capped from ${cover}% to ${capped}% for Controlled status]` : `[Cover capped to ${capped}%]`;
      cover = capped;
    }

    return { ...w, cover: Math.max(0, Math.min(100, Math.round(cover * 10) / 10)), notes };
  });

  // 2. Compute probabilistic union of living weed covers as baseline total
  const computeUnionCover = (list) => {
    if (!list.length) return 0;
    const survivalProb = list.reduce((acc, w) => acc * (1 - Math.min(100, Math.max(0, w.cover || 0)) / 100), 1);
    return Math.round((1 - survivalProb) * 100);
  };

  let totalWeedCover = (typeof parsed.totalWeedCover === 'number' && Number.isFinite(parsed.totalWeedCover))
    ? Math.max(0, Math.min(100, parsed.totalWeedCover))
    : computeUnionCover(weeds);

  const unionFromWeeds = computeUnionCover(weeds);
  // If AI listed all weeds as dead/zero (union === 0) or individual covers are much lower than totalWeedCover
  if (weeds.length > 0 && unionFromWeeds === 0 && totalWeedCover > 10 && (pixelGreenPct === null || pixelGreenPct <= 15)) {
    totalWeedCover = pixelGreenPct !== null ? pixelGreenPct : 0;
  }

  // 3. Textual contradiction check (notes/assessment say 100% burned/no green, yet cover is high)
  const textBlob = `${parsed.efficacyAssessment || ''} ${parsed.overallAssessment || ''} ${parsed.notes || ''}`;
  if (BURNDOWN_TEXT_RE.test(textBlob) && totalWeedCover > 15 && (pixelGreenPct === null || pixelGreenPct <= 15)) {
    const anchor = pixelGreenPct !== null ? pixelGreenPct : 0;
    totalWeedCover = anchor;
    weeds = weeds.map(w => ({ ...w, cover: Math.min(w.cover || 0, anchor) }));
  }

  // 4. Objective pixel-sensor cross-validation (ground truth anchor)
  if (pixelGreenPct !== null) {
    if (totalWeedCover - pixelGreenPct > 15) {
      const scaleFactor = totalWeedCover > 0 ? Math.max(0, pixelGreenPct) / totalWeedCover : 0;
      weeds = weeds.map(w => ({
        ...w,
        cover: Math.round((w.cover || 0) * scaleFactor),
      }));
      // If dead tissue clearly dominates (>40% dead), snap tightly to pixelGreenPct
      totalWeedCover = pixelDeadPct !== null && pixelDeadPct > 40
        ? pixelGreenPct
        : Math.min(totalWeedCover, pixelGreenPct + 5);
    }

    if (pixelDeadDominant || pixelGreenPct <= 5) {
      weeds = weeds.map(w => {
        const st = String(w.status || '').toLowerCase();
        if ((st === 'regrowth' || st === 're-emerged' || st === 'unaffected') && (w.cover || 0) < 15) {
          return {
            ...w,
            status: (w.cover || 0) === 0 ? 'Dead/Desiccated' : 'Controlled',
            notes: (w.notes ? w.notes + ' ' : '') + `[Pixel-verified: ${pixelGreenPct}% green, ${pixelDeadPct ?? 0}% dead]`
          };
        }
        return w;
      });
    }
  }

  // 5. Sync infestationLevel with final reconciled totalWeedCover
  let infestationLevel;
  if (totalWeedCover === 0) infestationLevel = 'None';
  else if (totalWeedCover < 10) infestationLevel = 'Low';
  else if (totalWeedCover < 30) infestationLevel = 'Moderate';
  else if (totalWeedCover < 70) infestationLevel = 'High';
  else infestationLevel = 'Severe';

  return {
    ...parsed,
    weeds,
    weedDetails: weeds,
    totalWeedCover: Math.round(totalWeedCover * 10) / 10,
    infestationLevel,
    ...(pixelData ? {
      weedCoverEstimate: {
        cover: pixelData.cover,
        deadCover: pixelData.deadCover || 0,
        greenRatio: pixelData.greenRatio,
        deadRatio: pixelData.deadRatio || 0,
        vari: pixelData.vari,
        vegetationIndex: pixelData.vegetationIndex,
        confidence: pixelData.confidence,
        pixelVerdict: pixelData.pixelVerdict || '',
        source: 'pixel-sensor'
      }
    } : {})
  };
}

function parseAIJson(text) {
  if (!text || typeof text !== 'string') {
    throw new Error('Empty AI response');
  }
  const clean = text.trim();

  // 1. Direct parse if already valid JSON string
  try {
    return sanitizeAIPlotResult(JSON.parse(clean));
  } catch { /* ignore */ }

  // 2. Extract from markdown code fence (handles \r?\n and whitespace)
  const fenceMatch = clean.match(/```(?:json)?[\r\n\s]+([\s\S]*?)[\r\n\s]+```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return sanitizeAIPlotResult(JSON.parse(fenceMatch[1].trim()));
    } catch { /* ignore */ }
  }

  // 3. Extract JSON object from { to }
  const startIdx = clean.indexOf('{');
  const endIdx = clean.lastIndexOf('}');
  if (startIdx !== -1 && endIdx > startIdx) {
    const candidate = clean.slice(startIdx, endIdx + 1);
    try {
      return sanitizeAIPlotResult(JSON.parse(candidate));
    } catch { /* ignore */ }
  }

  // 4. Try lenient JSON repair if truncated at token limit
  if (startIdx !== -1) {
    let candidate = clean.slice(startIdx).replace(/,\s*$/, '');
    let openBraces = 0, openBrackets = 0, inString = false, escape = false;
    for (let i = 0; i < candidate.length; i++) {
      const char = candidate[i];
      if (escape) { escape = false; continue; }
      if (char === '\\') { escape = true; continue; }
      if (char === '"') { inString = !inString; continue; }
      if (!inString) {
        if (char === '{') openBraces++;
        else if (char === '}') openBraces--;
        else if (char === '[') openBrackets++;
        else if (char === ']') openBrackets--;
      }
    }
    if (inString) candidate += '"';
    while (openBrackets > 0) { candidate += ']'; openBrackets--; }
    while (openBraces > 0) { candidate += '}'; openBraces--; }
    try {
      return sanitizeAIPlotResult(JSON.parse(candidate));
    } catch { /* ignore */ }
  }

  throw new Error(`No valid JSON found in AI response (${clean.slice(0, 80)}...)`);
}

function getDriveFileId(url) {
  if (typeof url !== 'string') return null;
  if (url.startsWith('data:')) return null;
  const m = url.match(/(?:[?&]id=|\/d\/)([a-zA-Z0-9_-]{10,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{25,50}$/.test(url.trim())) {
    return url.trim();
  }
  return null;
}

function encodeImageViaCanvas(src, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const MAX = 1024;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      img.onload = null;
      img.onerror = null;
      reject(new Error(`Image load timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(val);
    };
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (!w || !h) return done(reject, new Error('Image has zero dimensions'));
      if (w > MAX || h > MAX) {
        if (w > h) { h = Math.round(h * MAX / w); w = MAX; }
        else { w = Math.round(w * MAX / h); h = MAX; }
      }
      canvas.width = w;
      canvas.height = h;
      try {
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        const jpeg = canvas.toDataURL('image/jpeg', 0.85);
        if (!jpeg || jpeg === 'data:,') return done(reject, new Error('Canvas produced empty image'));
        done(resolve, jpeg.split(',')[1]);
      } catch (e) {
        done(reject, new Error('Canvas draw failed (possible CORS taint): ' + e.message));
      }
    };
    img.onerror = () => done(reject, new Error('Image failed to load: ' + String(src || '').slice(0, 80)));
    if (typeof src === 'string' && src.startsWith('http')) {
      img.crossOrigin = 'anonymous';
    }
    img.src = src;
  });
}

async function imageToBase64(dataUrlOrUrl) {
  if (!dataUrlOrUrl) throw new Error('No image URL or data provided');

  // If already pure base64 (without data: prefix)
  if (typeof dataUrlOrUrl === 'string' && !dataUrlOrUrl.startsWith('http') && !dataUrlOrUrl.startsWith('data:') && dataUrlOrUrl.length > 200) {
    return dataUrlOrUrl;
  }

  // Already a data URL — encode via canvas to normalise format/size
  if (typeof dataUrlOrUrl === 'string' && dataUrlOrUrl.startsWith('data:')) {
    return encodeImageViaCanvas(dataUrlOrUrl);
  }

  // Google Drive URLs or File IDs: try high-speed CDN with CORS, Apps Script proxy, or local state cache
  const driveId = getDriveFileId(dataUrlOrUrl);
  if (driveId) {
    // 1. Google User Content and Thumbnail CDN endpoints that send Access-Control-Allow-Origin: *
    const cdnCandidates = [
      `https://lh3.googleusercontent.com/d/${driveId}=w1200`,
      `https://drive.google.com/thumbnail?id=${driveId}&sz=w1200`,
      `https://lh3.googleusercontent.com/d/${driveId}=w800`,
      `https://drive.google.com/thumbnail?id=${driveId}&sz=w800`,
    ];

    // Attempt 1: Fetch via CORS -> Blob -> FileReader -> Canvas resize
    for (const url of cdnCandidates) {
      try {
        const resp = await fetchWithTimeout(url, { mode: 'cors' }, 8000);
        if (resp.ok) {
          const blob = await resp.blob();
          if (blob && blob.size > 100) {
            const dataUrl = await new Promise((res, rej) => {
              const reader = new FileReader();
              reader.onloadend = () => res(reader.result);
              reader.onerror = rej;
              reader.readAsDataURL(blob);
            });
            const b64 = await encodeImageViaCanvas(dataUrl);
            if (b64) return b64;
          }
        }
      } catch { /* ignore */ }
    }

    // Attempt 2: Image object with crossOrigin='anonymous'
    for (const url of cdnCandidates) {
      try {
        const b64 = await encodeImageViaCanvas(url);
        if (b64) return b64;
      } catch { /* ignore */ }
    }

    // Attempt 3: Apps Script proxy using authenticated apiCall
    try {
      const state = getBridgedAppState();
      if (state?.settings?.scriptUrl) {
        const result = await apiCall(
          'getImageBase64',
          { imageUrl: `https://drive.google.com/uc?export=view&id=${driveId}`, fileId: driveId },
          false,
          () => state
        );
        if (result?.success && result?.base64) {
          return await encodeImageViaCanvas(`data:image/jpeg;base64,${result.base64}`);
        }
      }
    } catch (appsScriptErr) {
      console.warn('[AI] Apps Script getImageBase64 failed:', appsScriptErr.message);
    }

    // Attempt 4: Check if trial photos in app state have cached base64
    try {
      const state = getBridgedAppState();
      if (state?.trials) {
        for (const t of state.trials) {
          let photos = [];
          try { photos = typeof t.PhotoURLs === 'string' ? JSON.parse(t.PhotoURLs) : (t.PhotoURLs || []); } catch { /* ignore */ }
          const match = photos.find(p => p && (p.driveId === driveId || (typeof p.url === 'string' && p.url.includes(driveId))));
          if (match && typeof match.fileData === 'string' && match.fileData.startsWith('data:image')) {
            return await encodeImageViaCanvas(match.fileData);
          }
        }
      }
    } catch { /* ignore */ }

    // Attempt 5: CORS proxy fallback (images.weserv.nl)
    try {
      const proxyUrl = `https://images.weserv.nl/?url=${encodeURIComponent(`https://drive.google.com/uc?export=view&id=${driveId}`)}&output=jpg&w=1024`;
      const resp = await fetchWithTimeout(proxyUrl, { mode: 'cors' }, 8000);
      if (resp.ok) {
        const blob = await resp.blob();
        const dataUrl = await new Promise((res, rej) => {
          const reader = new FileReader();
          reader.onloadend = () => res(reader.result);
          reader.onerror = rej;
          reader.readAsDataURL(blob);
        });
        const b64 = await encodeImageViaCanvas(dataUrl);
        if (b64) return b64;
      }
    } catch { /* ignore */ }

    throw new Error('DRIVE_IMAGE_UNAVAILABLE: Could not retrieve image from Google Drive. Please ensure the file or folder is accessible.');
  }

  // Regular remote URL — try fetch with CORS
  try {
    const response = await fetchWithTimeout(dataUrlOrUrl, { mode: 'cors' }, 8000);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const dataUrl = await new Promise((res, rej) => {
      const reader = new FileReader();
      reader.onloadend = () => res(reader.result);
      reader.onerror = rej;
      reader.readAsDataURL(blob);
    });
    return await encodeImageViaCanvas(dataUrl);
  } catch (fetchErr) {
    console.warn('[AI] fetch failed, trying img load:', fetchErr.message);
    return await encodeImageViaCanvas(dataUrlOrUrl);
  }
}

async function callGemini(provider, imageData, context, apiKey) {
  // imageData is already base64 (pre-converted in analyzePhoto)
  const base64 = typeof imageData === 'string' && !imageData.startsWith('http') && !imageData.startsWith('data:')
    ? imageData
    : await imageToBase64(imageData);
  const imagePart = { inlineData: { mimeType: 'image/jpeg', data: base64 } };

  const controller = new AbortController();
  const timeoutMs = 30000;
  const timeoutId = setTimeout(() => {
    try {
      controller.abort(new Error(`Gemini request timed out after ${timeoutMs / 1000}s`));
    } catch {
      controller.abort();
    }
  }, timeoutMs);

  try {
    const response = await fetch(`${provider.endpoint}?key=${apiKey}`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: buildPrompt(context) },
            imagePart
          ]
        }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
          maxOutputTokens: 4096,
        }
      })
    });
    if (!response.ok) {
      let errText = '';
      try { errText = await response.text(); } catch { /* ignore */ }
      const e = new Error(`Gemini ${response.status}: ${errText.slice(0, 300)}`);
      e.status = response.status;
      throw e;
    }
    const data = await response.json();
    // Handle safety blocks
    if (data.promptFeedback?.blockReason) {
      throw new Error(`Gemini blocked: ${data.promptFeedback.blockReason}`);
    }
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('Empty Gemini response — model may be overloaded');
    return parseAIJson(text);
  } finally {
    clearTimeout(timeoutId);
  }
}

async function callGroq(provider, imageData, context, apiKey) {
  // imageData is already base64 (pre-converted in analyzePhoto)
  const base64 = typeof imageData === 'string' && !imageData.startsWith('http') && !imageData.startsWith('data:')
    ? imageData
    : await imageToBase64(imageData);
  const controller = new AbortController();
  const timeoutMs = 30000;
  const timeoutId = setTimeout(() => {
    try {
      controller.abort(new Error(`Groq request timed out after ${timeoutMs / 1000}s`));
    } catch {
      controller.abort();
    }
  }, timeoutMs);

  try {
    const response = await fetch(provider.endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: provider.model,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: buildPrompt(context) },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } }
          ]
        }],
        temperature: 0.1,
        max_tokens: 4096
      })
    });
    if (!response.ok) {
      let errText = '';
      try { errText = await response.text(); } catch { /* ignore */ }
      const e = new Error(`Groq ${response.status}: ${errText.slice(0, 200)}`);
      e.status = response.status;
      throw e;
    }
    const data = await response.json();
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new Error('Empty Groq response');
    return parseAIJson(text);
  } finally {
    clearTimeout(timeoutId);
  }
}

async function callMistral(provider, imageData, context, apiKey) {
  // imageData is already base64 (pre-converted in analyzePhoto)
  const base64 = typeof imageData === 'string' && !imageData.startsWith('http') && !imageData.startsWith('data:')
    ? imageData
    : await imageToBase64(imageData);
  const controller = new AbortController();
  const timeoutMs = 30000;
  const timeoutId = setTimeout(() => {
    try {
      controller.abort(new Error(`Mistral request timed out after ${timeoutMs / 1000}s`));
    } catch {
      controller.abort();
    }
  }, timeoutMs);

  try {
    const response = await fetch(provider.endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: provider.model,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: buildPrompt(context) },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } }
          ]
        }],
        temperature: 0.1,
        max_tokens: 4096
      })
    });
    if (!response.ok) {
      let errText = '';
      try { errText = await response.text(); } catch { /* ignore */ }
      const e = new Error(`Mistral ${response.status}: ${errText.slice(0, 200)}`);
      e.status = response.status;
      throw e;
    }
    const data = await response.json();
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new Error('Empty Mistral response');
    return parseAIJson(text);
  } finally {
    clearTimeout(timeoutId);
  }
}

async function callProvider(provider, imageData, context, apiKey) {
  if (provider.id.startsWith('groq')) return callGroq(provider, imageData, context, apiKey);
  if (provider.id.startsWith('gemini')) return callGemini(provider, imageData, context, apiKey);
  if (provider.id === 'mistral' || provider.id === 'pixtral') return callMistral(provider, imageData, context, apiKey);
  throw new Error(`Unknown provider: ${provider.id}`);
}

/**
 * Analyze a single photo with AI.
 * @param {string} imageData - dataURL or remote URL
 * @param {object} context - { treatment, daa, rep, historyPrompt }
 * @param {function} onProgress - optional (message: string) => void
 * @returns {{ success: boolean, data?: object, provider?: string, error?: string }}
 */
// Errors where retrying the same image/key will NEVER help — skip to next provider immediately
function isNonRetryable(err) {
  const s = err.status;
  // 400 bad request, 401/403 auth, 404 model not found, 503 service unavailable / model doesn't exist
  if (s === 400 || s === 401 || s === 403 || s === 404 || s === 503) return true;
  const msg = err.message || '';
  if (msg.includes('Unable to process input image')) return true;
  if (msg.includes('Invalid API Key') || msg.includes('invalid_api_key')) return true;
  if (msg.includes('DRIVE_IMAGE_UNAVAILABLE') || msg.includes('DRIVE_URL_NO_BASE64') || msg.includes('Drive images cannot be fetched')) return true;
  if (msg.includes('MODEL_NOT_FOUND') || msg.includes('is not found') || msg.includes('does not exist')) return true;
  return false;
}

// Model-level outage or deprecation (503 Service Unavailable / high demand, 404 not found)
function isModelOutage(err) {
  const s = err.status;
  if (s === 503 || s === 404) return true;
  const msg = (err.message || '').toLowerCase();
  return msg.includes('high demand') || msg.includes('overloaded') || msg.includes('temporarily unavailable') || msg.includes('model_not_found') || msg.includes('is not found');
}

function isDriveSkip(err) {
  const msg = err.message || '';
  return msg.includes('DRIVE_IMAGE_UNAVAILABLE') || msg.includes('DRIVE_URL_NO_BASE64') || msg.includes('Drive images cannot be fetched');
}

// 429 = rate/quota limit hit for this key — skip key, try next
function isQuotaError(err) {
  return err.status === 429 || (err.message || '').includes('429') || (err.message || '').includes('RESOURCE_EXHAUSTED');
}

export async function analyzePhoto(imageData, context = {}, onProgress = null) {
  const resolved = typeof imageData === 'string' ? imageData : resolvePhotoSrc(imageData);
  if (!resolved) {
    return { success: false, error: 'Photo has no valid URL or image data. Re-upload the photo and try again.' };
  }
  imageData = resolved;

  // Validate category isolation if category is provided in context
  if (context.category) {
    validateAIAnalysisCategory(context.category, 'multiProvider photo analysis');
    logger.log(`[MultiProvider AI] Category isolation enforced: analyzing ${context.category} photo`);
  }

  // Pre-convert image to base64 ONCE — all providers reuse this in-memory copy
  let base64Image;
  try {
    if (onProgress) onProgress('Preparing photo for AI analysis...');
    base64Image = await imageToBase64(imageData);
  } catch (err) {
    console.warn('[AI] Failed to prepare photo base64:', err.message);
    return {
      success: false,
      error: `Could not load photo: ${err.message || 'Image inaccessible'}. Please check your internet connection or Google Drive sharing permissions.`
    };
  }
  imageData = base64Image;

  // Run objective pixel sensor analysis BEFORE calling AI providers for herbicide plots
  let earlyPixelResult = null;
  const effectiveCategory = String(context.category || 'herbicide').trim().toLowerCase();
  let enrichedContext = context;
  if (effectiveCategory === 'herbicide' && context.pixelGreenPct === undefined) {
    try {
      const pixelDataUrl = base64Image.startsWith('data:')
        ? base64Image
        : `data:image/jpeg;base64,${base64Image}`;
      earlyPixelResult = await analyzeWeedCover(pixelDataUrl, true);
      if (earlyPixelResult) {
        enrichedContext = {
          ...context,
          pixelVerdict: earlyPixelResult.pixelVerdict,
          pixelGreenPct: earlyPixelResult.greenRatio * 100,
          pixelDeadPct: (earlyPixelResult.deadRatio || 0) * 100,
        };
      }
    } catch (pixErr) {
      console.warn('[AI] Early pixel analysis skipped:', pixErr?.message || pixErr);
    }
  }

  let usage = loadUsage();
  const delay = ms => new Promise(res => setTimeout(res, ms));
  let imageErrorCount = 0; // track how many providers say the image itself is bad
  let providersAttempted = 0;

  // Prioritize full vision models (gemini-3.5-flash) for accurate multi-species weed ID,
  // automatically falling back to flash-lite / Groq / Mistral if rate-limited or unavailable.
  const orderedProviders = getOrderedProviders({ preferAccurateVision: true });

  for (const provider of orderedProviders) {
    if (providerBlockedUntil[provider.id] && Date.now() < providerBlockedUntil[provider.id]) {
      logger.log(`[AI] Skipping ${provider.name} (cooling down from recent 503/high demand outage)`);
      continue;
    }

    const keys = getAPIKeys(provider.id);
    if (!keys.length) continue;

    let skipProvider = false;
    const startIdx = (activeKeyIndex[provider.id] || 0) % keys.length;
    const keyIndices = [];
    for (let i = 0; i < keys.length; i++) {
      keyIndices.push((startIdx + i) % keys.length);
    }

    for (const ki of keyIndices) {
      if (skipProvider) break;
      if (isKeyBlocked(provider.id, keys[ki], ki)) continue;
      if (!hasQuota(provider, ki, usage)) continue;

      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          if (onProgress) onProgress(`Trying ${provider.name} (Key ${ki + 1}/${keys.length})${attempt > 1 ? ' (retry)' : ''}...`);
          providersAttempted++;
          const rawResult = await callProvider(provider, imageData, enrichedContext, keys[ki]);
          const result = effectiveCategory === 'herbicide'
            ? reconcileHerbicidePhotoResult(rawResult, earlyPixelResult)
            : rawResult;
          usage = incrementUsage(provider, ki, usage);
          activeKeyIndex[provider.id] = ki;
          if (providersAttempted > 1) {
            logger.log(`[AI] Succeeded with ${provider.name} (Key ${ki + 1}/${keys.length})`);
          }
          return { success: true, provider: provider.name, data: result };
        } catch (err) {
          console.warn(`[AI] ${provider.name} key ${ki + 1}/${keys.length} attempt ${attempt} failed (${err.status || 'net'}): ${err.message?.slice(0, 120)}`);

          // 1. Model-level overload/outage (503/404)
          if (isModelOutage(err)) {
            blockKey(provider.id, keys[ki], ki, 180000);
            const otherUnblockedKeys = keyIndices.filter(idx => idx !== ki && !isKeyBlocked(provider.id, keys[idx], idx));
            if (otherUnblockedKeys.length > 0 && attempt === 1) {
              console.warn(`[AI] ${provider.name} key ${ki + 1} experienced 503 spike. Trying next key from different account...`);
              break; // Try next key
            } else {
              console.warn(`[AI] ${provider.name} is experiencing service outage/overload (503/404). Cooling down for 300s and rotating to next Gemini model...`);
              providerBlockedUntil[provider.id] = Date.now() + 300000;
              skipProvider = true;
              break;
            }
          }

          // 2. Auth error on specific key (401, 403, invalid API key) — skip this key and try next key!
          const isAuthError = err.status === 401 || err.status === 403 || (err.message || '').includes('Invalid API Key') || (err.message || '').includes('invalid_api_key');
          if (isAuthError) {
            console.warn(`[AI] ${provider.name} key ${ki + 1} is invalid or unauthorized. Cooling down this key and trying next key...`);
            blockKey(provider.id, keys[ki], ki, 86400000);
            break; // next key
          }

          // 3. Bad image errors — count them; auth/model errors — just skip
          if (isNonRetryable(err)) {
            if (!isDriveSkip(err) && (err.status === 400 || (err.message || '').includes('Unable to process input image'))) {
              imageErrorCount++;
            }
            break; // next key
          }

          // 4. Rate / Quota Limit (429) — cool down this specific key and rotate to next key from different project/account!
          if (isQuotaError(err)) {
            blockKey(provider.id, keys[ki], ki, 300000); // 5 min cooldown for this specific key
            const otherUnblockedKeys = keyIndices.filter(idx => idx !== ki && !isKeyBlocked(provider.id, keys[idx], idx));
            if (otherUnblockedKeys.length > 0) {
              console.warn(`[AI] ${provider.name} key ${ki + 1} reached quota/rate limit. Rotating to key ${otherUnblockedKeys[0] + 1} of ${keys.length} (different project/account)...`);
              activeKeyIndex[provider.id] = otherUnblockedKeys[0];
              break; // break attempt loop, try next ki in keyIndices
            } else {
              console.warn(`[AI] All ${keys.length} API keys for ${provider.name} reached quota/rate limit. Cooling down model for 600s (10 min) and rotating to next Gemini model...`);
              providerBlockedUntil[provider.id] = Date.now() + 600000;
              skipProvider = true;
              break;
            }
          }

          // 5. Abort / timeout handling (>30s)
          const isAbort = err.name === 'AbortError' || (err.message || '').includes('aborted') || (err.message || '').includes('signal is aborted') || (err.message || '').includes('timed out');
          if (isAbort) {
            blockKey(provider.id, keys[ki], ki, 120000);
            const otherUnblockedKeys = keyIndices.filter(idx => idx !== ki && !isKeyBlocked(provider.id, keys[idx], idx));
            if (otherUnblockedKeys.length > 0) {
              console.warn(`[AI] ${provider.name} key ${ki + 1} timed out (>30s). Rotating immediately to key ${otherUnblockedKeys[0] + 1} of ${keys.length}...`);
              activeKeyIndex[provider.id] = otherUnblockedKeys[0];
              break;
            } else {
              console.warn(`[AI] ${provider.name} requests timed out across all keys. Cooling down model for 180s and rotating to next Gemini model...`);
              providerBlockedUntil[provider.id] = Date.now() + 180000;
              skipProvider = true;
              break;
            }
          }

          // Transient network error — wait before the one allowed retry
          if (attempt < 2) await delay(1500);
        }
      }
    }
  }

  // If every provider that tried said the image was bad, surface that clearly
  if (imageErrorCount >= 3) {
    return { success: false, error: 'Image could not be processed by any AI provider. Try re-capturing or cropping the photo and try again.' };
  }

  return { success: false, error: 'All AI providers exhausted or quota reached. Check your API keys in Settings, or try again later.' };
}

/**
 * Analyze multiple photos sequentially with progress callback.
 * @param {Array<{imageData, trialId, treatment, daa, rep}>} items
 * @param {function} onProgress - ({ current, total, trialId, message }) => void
 * @param {function} onResult - ({ trialId, daa, data }) => void
 */
export async function analyzePhotosBatch(items, onProgress, onResult, options = {}) {
  const delay = ms => new Promise(res => setTimeout(res, ms));
  const shouldCancel = typeof options?.shouldCancel === 'function' ? options.shouldCancel : () => false;

  for (let i = 0; i < items.length; i++) {
    if (shouldCancel()) break;
    const item = items[i];
    if (onProgress) onProgress({ current: i + 1, total: items.length, trialId: item.trialId, imageData: item.imageData, message: `Analyzing photo ${i + 1}/${items.length}` });

    const result = await analyzePhoto(item.imageData, {
      treatment: item.treatment,
      daa: item.daa,
      rep: item.rep,
      category: item.category,
    }, (msg) => {
      if (onProgress) onProgress({ current: i + 1, total: items.length, trialId: item.trialId, imageData: item.imageData, message: msg });
    });

    if (shouldCancel()) break;

    if (result.success && result.data) {
      if (onResult) await onResult({ trialId: item.trialId, daa: item.daa, data: result.data, photoDate: item.photoDate, imageData: item.imageData, success: true });
    } else {
      if (onResult) await onResult({ trialId: item.trialId, daa: item.daa, data: null, photoDate: item.photoDate, imageData: item.imageData, success: false, error: result.error || 'AI analysis skipped' });
    }

    if (i < items.length - 1 && !shouldCancel()) await delay(4000);
  }
}

/**
 * Save AI keys to localStorage (used by Settings page).
 */
export function saveAIKey(providerId, key) {
  safeStorage.setItem(`AI_KEY_${providerId.toUpperCase()}`, key.trim());
}

export function getAIKey(providerId) {
  return safeStorage.getItem(`AI_KEY_${providerId.toUpperCase()}`, '') || '';
}

export async function identifyWeedFromPhoto(imageDataUrl, category = 'herbicide') {
  const geminiKeys = getAPIKeys('gemini');
  const groqKeys = getAPIKeys('groq');
  const mistralKeys = getAPIKeys('mistral');
  if (!geminiKeys.length && !groqKeys.length && !mistralKeys.length) {
    throw new Error('No AI API key available in Settings');
  }

  let categoryInstructions;
  
  if (category === 'fungicide') {
    categoryInstructions = `
SPECIAL FOCUS: Identify early/late blight, powdery mildew, rusts, or leaf spots. Estimate pathogen/lesion coverage on leaves.
For each disease symptom found:
1. Identify the pathogen species (e.g. Phytophthora infestans, Alternaria solani).
2. Draw a bounding box around the affected leaf or crop canopy patch showing the lesions.
3. Every single disease/symptom patch you detect must have a bounding box. Do not leave any major symptomatic area unbounded.`;
  } else if (category === 'pesticide' || category === 'insecticide') {
    categoryInstructions = `
SPECIAL FOCUS: Identify caterpillars, aphids, whiteflies, thrips, spider mites, or their physical feeding damage/lesions.
For each pest/damage indicator found:
1. Identify the pest species or damage type (e.g. Bemisia tabaci, Liriomyza trifolii).
2. Draw a bounding box around the insect cluster or damaged leaves/stems.
3. Every major insect cluster or feeding site must have a bounding box.`;
  } else if (category === 'nutrition') {
    categoryInstructions = `
SPECIAL FOCUS: Identify chlorosis, necrosis, leaf tip burn, vein yellowing, or nutrient deficiency stress (nitrogen, iron, potassium, etc.).
For each nutritional symptom found:
1. Identify the deficiency type (e.g. Nitrogen Deficiency, Iron Deficiency).
2. Draw a bounding box around the leaves or canopy area expressing the deficiency.
3. Every major symptomatic leaf or canopy area must have a bounding box.`;
  } else if (category === 'biostimulant') {
    categoryInstructions = `
SPECIAL FOCUS: Identify canopy expansion, shoot density, root development, or wilting recovery indicators.
For each growth/vigor indicator found:
1. Identify the indicator type (e.g. Canopy Expansion, Vigor Indicator).
2. Draw a bounding box around the healthy/expanding vegetative areas showing biostimulation.`;
  } else {
    categoryInstructions = `
SPECIAL FOCUS: Identify weed species (broadleaves, grasses, sedges), assesses phytotoxicity, and calculate Weed Control Efficiency (WCE).
1. Identify each weed species (common & scientific names) and draw bounding boxes.
2. Estimate individual species cover % and total plot canopy cover %.
3. Assess physiological symptoms: Desiccation %, Chlorosis %, Necrosis %, or Regrowth status.
4. Calculate Weed Control Efficiency (WCE %) relative to typical untreated infestation.
5. Identify crop phytotoxicity / injury rating on 0-10 scale.`;
  }

  const promptText = `Analyze this agricultural herbicide plot photo scientifically like a Senior Weed Scientist.
You MUST search ALL 9 grid zones, quadrants, edges, and corners of the entire image frame thoroughly. Detect, identify, and draw bounding boxes around EVERY distinct weed species you can confidently recognize (grasses, broadleaves, sedges, creeping vines, and minor/secondary species alongside the dominant weed — never stop at only 1–2 weeds), plus symptomatic crop leaves if present.
STRICT CONFIDENCE RULE: Only include species you can genuinely verify from clear visual diagnostic features (leaf shape, margin, venation, stem, habit) with calibrated confidence >= 0.70. NEVER guess or fabricate a species name when blurry or uncertain.
${categoryInstructions}

Coordinates MUST be in normalized 0-1000 format [ymin, xmin, ymax, xmax].

Return a JSON object with this exact structure:
{
  "totalWeedCover": 15.5, // overall estimated plot weed cover % (0.0 to 100.0)
  "calculatedWce": 84.5, // estimated Weed Control Efficiency % (0.0 to 100.0)
  "phytotoxicity": 0, // Crop phytotoxicity rating (0 = no damage, 10 = crop death)
  "phytotoxicityNotes": "No visual crop injury detected",
  "regrowthDetected": false, // true if green regrowth shoots/buds are emerging from desiccated plants
  "overallAssessment": "High level of weed control observed with complete desiccation of broadleaf weeds.",
  "identifications": [
    {
      "name": "Scientific name",
      "commonName": "Common name",
      "cover": 10,
      "growthStage": "Vegetative/Desiccated/Regrowth/Flowering",
      "status": "Dead/Desiccated" | "Regrowth" | "Suppressed" | "Healthy",
      "wce": 90,
      "box_2d": [ymin, xmin, ymax, xmax],
      "confidence": 0.92
    }
  ]
}
JSON ONLY. Do not write any conversational text or explanation. Only output the JSON object.`;

  const base64 = await imageToBase64(imageDataUrl);
  const imagePart = { inlineData: { mimeType: 'image/jpeg', data: base64 } };

  const models = VISION_GEMINI_MODELS;
  let lastError = null;

  for (const model of models) {
    if (providerBlockedUntil[model] && Date.now() < providerBlockedUntil[model]) {
      continue;
    }

    let skipModel = false;

    for (let ki = 0; ki < geminiKeys.length; ki++) {
      const apiKey = geminiKeys[ki];
      if (skipModel) break;
      if (isKeyBlocked(model, apiKey, ki)) continue;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);
      try {
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [
              { text: promptText },
              imagePart
            ]}],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.1,
              maxOutputTokens: 4096
            }
          })
        });

        if (!resp.ok) {
          const errText = await resp.text();
          if (resp.status === 429) {
            blockKey(model, apiKey, ki, 60000);
          } else if (resp.status === 401 || resp.status === 403) {
            blockKey(model, apiKey, ki, 300000);
          }
          if (resp.status === 503 || resp.status === 404 || errText.includes('high demand') || errText.includes('overloaded')) {
            console.warn(`[identifyWeedFromPhoto] Model ${model} returned ${resp.status} (high demand/overload). Cooling down for 60s and skipping to next model.`);
            providerBlockedUntil[model] = Date.now() + 60000;
            skipModel = true;
            break;
          }
          throw new Error(`Model ${model} returned HTTP ${resp.status}: ${errText}`);
        }

        const d = await resp.json();
        const txt = d?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (txt) {
          try {
            const parsed = parseAIJson(txt);
            if (parsed && (parsed.isValidPlotPhoto === false || parsed.isPlotPhoto === false)) {
              return [];
            }
            if (Array.isArray(parsed)) return filterHighConfidenceWeeds(parsed);
            if (parsed && Array.isArray(parsed.identifications)) return filterHighConfidenceWeeds(parsed.identifications);
            if (parsed && Array.isArray(parsed.weeds)) return filterHighConfidenceWeeds(parsed.weeds);
            if (parsed && Array.isArray(parsed.targets)) return filterHighConfidenceWeeds(parsed.targets);
          } catch { /* ignore */ }
        }
        
        const jsonMatch = txt.match(/\[.*\]/s);
        if (jsonMatch) {
          try { return JSON.parse(jsonMatch[0]); } catch { /* ignore */ }
        }
        
        if (txt.trim()) {
          const lower = txt.toLowerCase();
          if (/(?:evaluation precluded: non-plot|rather than an experimental crop canopy|not an experimental (?:crop|plot|canopy))/i.test(lower)) {
            return [];
          }
          return [{ name: 'Unknown', commonName: txt.slice(0, 120), cover: 0, growthStage: '', confidence: 0.5 }];
        }
      } catch (err) {
        console.warn(`Bounds detection failed with model ${model}:`, err.message);
        lastError = err;
      } finally {
        clearTimeout(timeoutId);
      }
    }
  }

  // Fallback to Groq / Mistral vision if Gemini keys are exhausted or unavailable
  const fallbackSpecs = [
    ...groqKeys.map(key => ({
      name: 'Groq Qwen 3.8 Vision',
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      model: 'qwen/qwen3.8-27b',
      key
    })),
    ...mistralKeys.map(key => ({
      name: 'Mistral Medium 3.5',
      endpoint: 'https://api.mistral.ai/v1/chat/completions',
      model: 'mistral-medium-latest',
      key
    }))
  ];

  for (const spec of fallbackSpecs) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);
    try {
      const resp = await fetch(spec.endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Authorization': `Bearer ${spec.key}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: spec.model,
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: promptText },
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } }
            ]
          }],
          temperature: 0.1,
          max_tokens: 4096
        })
      });
      if (!resp.ok) {
        throw new Error(`${spec.name} HTTP ${resp.status}`);
      }
      const data = await resp.json();
      const txt = data?.choices?.[0]?.message?.content || '';
      if (txt) {
        const parsed = parseAIJson(txt);
        if (parsed && (parsed.isValidPlotPhoto === false || parsed.isPlotPhoto === false)) {
          return [];
        }
        if (Array.isArray(parsed)) return filterHighConfidenceWeeds(parsed);
        if (parsed && Array.isArray(parsed.identifications)) return filterHighConfidenceWeeds(parsed.identifications);
        if (parsed && Array.isArray(parsed.weeds)) return filterHighConfidenceWeeds(parsed.weeds);
        if (parsed && Array.isArray(parsed.targets)) return filterHighConfidenceWeeds(parsed.targets);
      }
    } catch (err) {
      console.warn(`[identifyWeedFromPhoto] Fallback ${spec.name} failed:`, err.message);
      lastError = err;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  throw lastError || new Error('All AI providers failed to analyze bounding boxes');
}

/**
 * OpenAI-compatible SSE streaming fallback for Groq & Mistral when Gemini is unavailable/exhausted.
 */
export async function streamOpenAICompatibleChat({
  contents,
  config = {},
  onChunk,
} = {}) {
  const groqKeys = getAPIKeys('groq');
  const mistralKeys = getAPIKeys('mistral');
  const candidates = [
    ...groqKeys.map(key => ({
      name: 'Groq Qwen 3.8',
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      model: 'qwen/qwen3.8-27b',
      key
    })),
    ...mistralKeys.map(key => ({
      name: 'Mistral Medium 3.5',
      endpoint: 'https://api.mistral.ai/v1/chat/completions',
      model: 'mistral-medium-latest',
      key
    }))
  ];
  if (candidates.length === 0) return null;

  const messages = [];
  if (config?.systemInstruction) {
    messages.push({ role: 'system', content: String(config.systemInstruction) });
  }
  if (Array.isArray(contents)) {
    for (const turn of contents) {
      const role = turn.role === 'model' ? 'assistant' : 'user';
      const parts = Array.isArray(turn.parts) ? turn.parts : [];
      const textParts = parts.filter(p => p?.text).map(p => p.text).join('\n');
      if (textParts) messages.push({ role, content: textParts });
    }
  } else if (typeof contents === 'string') {
    messages.push({ role: 'user', content: contents });
  }

  for (const cand of candidates) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 35000);
    let fullText = '';
    try {
      const resp = await fetch(cand.endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Authorization': `Bearer ${cand.key}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: cand.model,
          messages,
          stream: true,
          temperature: config?.temperature ?? 0.3,
          max_tokens: config?.maxOutputTokens ?? 4096
        })
      });
      if (!resp.ok || !resp.body) {
        throw new Error(`${cand.name} stream HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const json = JSON.parse(payload);
            const delta = json?.choices?.[0]?.delta?.content || '';
            if (delta) {
              fullText += delta;
              if (typeof onChunk === 'function') onChunk(delta, fullText);
            }
          } catch { /* ignore partial JSON chunk */ }
        }
      }
      if (fullText) return fullText;
    } catch (err) {
      console.warn(`[AI Stream Fallback] ${cand.name} failed:`, err.message);
    } finally {
      clearTimeout(timeoutId);
    }
  }
  return null;
}

export async function generateTextWithAI(prompt, systemInstruction = '', onProgress = null, options = {}) {
  let usage = loadUsage();
  const delay = ms => new Promise(res => setTimeout(res, ms));
  const {
    timeoutMs = 45000,
    maxTotalMs = 0,
    maxAttempts = 2,
    maxProviders = 0,
  } = options || {};
  const startedAt = Date.now();
  const isBudgetExceeded = () => maxTotalMs > 0 && (Date.now() - startedAt) >= maxTotalMs;
  const allOrdered = getOrderedProviders();
  const orderedProviders = maxProviders > 0 ? allOrdered.slice(0, maxProviders) : allOrdered;

  for (const provider of orderedProviders) {
    if (isBudgetExceeded()) {
      console.warn(`[AI Text] Total time budget (${maxTotalMs}ms) reached; stopping provider rotation.`);
      break;
    }
    if (providerBlockedUntil[provider.id] && Date.now() < providerBlockedUntil[provider.id]) {
      continue;
    }
    const keys = getAPIKeys(provider.id);
    if (!keys.length) continue;

    let skipProvider = false;
    const startIdx = (activeKeyIndex[provider.id] || 0) % keys.length;
    const keyIndices = [];
    for (let i = 0; i < keys.length; i++) {
      keyIndices.push((startIdx + i) % keys.length);
    }

    for (const ki of keyIndices) {
      if (skipProvider || isBudgetExceeded()) break;
      if (isKeyBlocked(provider.id, keys[ki], ki)) continue;
      if (!hasQuota(provider, ki, usage)) continue;

      const effectiveTimeoutMs = maxTotalMs > 0
        ? Math.max(1500, Math.min(timeoutMs, maxTotalMs - (Date.now() - startedAt)))
        : timeoutMs;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (isBudgetExceeded()) {
          skipProvider = true;
          break;
        }
        try {
          if (onProgress) onProgress(`Trying ${provider.name} (Key ${ki + 1}/${keys.length})${attempt > 1 ? ' (retry)' : ''}...`);
          let responseText = '';
          const apiKey = keys[ki];

          if (provider.id.startsWith('gemini')) {
            const body = {
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: {
                maxOutputTokens: 4096
              }
            };
            if (systemInstruction) {
              body.systemInstruction = { parts: [{ text: systemInstruction }] };
            }
            const controller = new AbortController();
            const timeoutId = setTimeout(
              () => controller.abort(new Error(`${provider.name} timed out after ${Math.round(effectiveTimeoutMs / 1000)}s`)),
              effectiveTimeoutMs
            );
            let resp;
            try {
              resp = await fetch(`${provider.endpoint}?key=${apiKey}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                signal: controller.signal
              });
            } finally {
              clearTimeout(timeoutId);
            }
            if (!resp.ok) {
              const err = await resp.text();
              const e = new Error(`Gemini ${resp.status}: ${err.slice(0, 200)}`);
              e.status = resp.status;
              throw e;
            }
            const data = await resp.json();
            responseText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
          } else if (provider.id.startsWith('groq') || provider.id === 'mistral') {
            const messages = [];
            if (systemInstruction) {
              messages.push({ role: 'system', content: systemInstruction });
            }
            messages.push({ role: 'user', content: prompt });
            const controller = new AbortController();
            const timeoutId = setTimeout(
              () => controller.abort(new Error(`${provider.name} timed out after ${Math.round(effectiveTimeoutMs / 1000)}s`)),
              effectiveTimeoutMs
            );
            let resp;
            try {
              resp = await fetch(provider.endpoint, {
                method: 'POST',
                headers: {
                  'Authorization': `Bearer ${apiKey}`,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                  model: provider.model,
                  messages: messages,
                  temperature: 0.2,
                  max_tokens: 4096
                }),
                signal: controller.signal
              });
            } finally {
              clearTimeout(timeoutId);
            }
            if (!resp.ok) {
              const err = await resp.text();
              const e = new Error(`${provider.name} ${resp.status}: ${err.slice(0, 200)}`);
              e.status = resp.status;
              throw e;
            }
            const data = await resp.json();
            responseText = data.choices?.[0]?.message?.content || '';
          }

          if (responseText) {
            usage = incrementUsage(provider, ki, usage);
            return responseText;
          }
        } catch (err) {
          console.warn(`[AI Text] ${provider.name} key ${ki + 1}/${keys.length} attempt ${attempt} failed:`, err.message);
          
          if (isModelOutage(err)) {
            blockKey(provider.id, keys[ki], ki, 180000);
            const otherUnblockedKeys = keyIndices.filter(idx => idx !== ki && !isKeyBlocked(provider.id, keys[idx], idx));
            if (otherUnblockedKeys.length > 0 && attempt === 1) {
              break; // Try next key
            } else {
              providerBlockedUntil[provider.id] = Date.now() + 300000;
              skipProvider = true;
              break;
            }
          }

          const isAuthError = err.status === 401 || err.status === 403 || (err.message || '').includes('Invalid API Key') || (err.message || '').includes('invalid_api_key');
          if (isAuthError) {
            console.warn(`[AI Text] ${provider.name} key ${ki + 1} is invalid or unauthorized. Cooling down this key and trying next key...`);
            blockKey(provider.id, keys[ki], ki, 86400000);
            break;
          }

          if (isNonRetryable(err)) break;

          if (isQuotaError(err)) {
            blockKey(provider.id, keys[ki], ki, 300000);
            const otherUnblockedKeys = keyIndices.filter(idx => idx !== ki && !isKeyBlocked(provider.id, keys[idx], idx));
            if (otherUnblockedKeys.length > 0) {
              console.warn(`[AI Text] ${provider.name} key ${ki + 1} reached quota/rate limit. Rotating to key ${otherUnblockedKeys[0] + 1} of ${keys.length} (different project/account)...`);
              activeKeyIndex[provider.id] = otherUnblockedKeys[0];
              break;
            } else {
              console.warn(`[AI Text] All ${keys.length} API keys for ${provider.name} reached quota/rate limit. Cooling down model for 600s (10 min) and rotating to next Gemini model...`);
              providerBlockedUntil[provider.id] = Date.now() + 600000;
              skipProvider = true;
              break;
            }
          }

          const isAbort = err.name === 'AbortError' || (err.message || '').includes('aborted') || (err.message || '').includes('signal is aborted') || (err.message || '').includes('timed out');
          if (isAbort) {
            blockKey(provider.id, keys[ki], ki, 120000);
            const otherUnblockedKeys = keyIndices.filter(idx => idx !== ki && !isKeyBlocked(provider.id, keys[idx], idx));
            if (otherUnblockedKeys.length > 0) {
              activeKeyIndex[provider.id] = otherUnblockedKeys[0];
              break;
            } else {
              console.warn(`[AI Text] ${provider.name} requests timed out across all keys. Cooling down model for 180s and rotating to next Gemini model...`);
              providerBlockedUntil[provider.id] = Date.now() + 180000;
              skipProvider = true;
              break;
            }
          }

          if (attempt < maxAttempts && !isBudgetExceeded()) await delay(1500);
        }
      }
    }
  }

  throw new Error('All AI text generation providers exhausted. Please verify your API keys in Settings.');
}

/**
 * Vision-enabled text generation routed through multi-provider key rotation,
 * rate-limit cooldowns, and Groq/Mistral vision fallback (for inlineData).
 */
export async function generateVisionTextWithAI({
  promptText,
  inlineData = null,
  fileData = null,
  validateText = null,
  timeoutMs = 25000,
} = {}) {
  const geminiKeys = getAPIKeys('gemini');
  const groqKeys = inlineData ? getAPIKeys('groq') : [];
  const mistralKeys = inlineData ? getAPIKeys('mistral') : [];

  if (!geminiKeys.length && !groqKeys.length && !mistralKeys.length) {
    throw new Error('No AI vision API keys configured. Please add a key in Settings.');
  }

  const imagePart = fileData
    ? { fileData }
    : inlineData
      ? { inlineData }
      : null;

  let lastError = null;

  for (const model of GEMINI_FALLBACK_MODELS) {
    if (providerBlockedUntil[model] && Date.now() < providerBlockedUntil[model]) {
      continue;
    }

    let skipModel = false;
    for (let ki = 0; ki < geminiKeys.length; ki++) {
      if (skipModel) break;
      const apiKey = geminiKeys[ki];
      if (isKeyBlocked(model, apiKey, ki)) continue;

      try {
        const parts = imagePart ? [{ text: promptText }, imagePart] : [{ text: promptText }];
        const resp = await fetchWithTimeout(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts }] }),
          },
          timeoutMs,
        );

        if (!resp.ok) {
          const errText = await resp.text().catch(() => '');
          if (resp.status === 429) {
            blockKey(model, apiKey, ki, 60000);
          } else if (resp.status === 401 || resp.status === 403) {
            blockKey(model, apiKey, ki, 300000);
          }
          if (resp.status === 503 || resp.status === 404 || errText.includes('high demand') || errText.includes('overloaded')) {
            providerBlockedUntil[model] = Date.now() + 60000;
            skipModel = true;
            break;
          }
          lastError = new Error(`Model ${model} returned HTTP ${resp.status}`);
          continue;
        }

        const d = await resp.json();
        const txt = d?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (txt && (!validateText || validateText(txt))) {
          return { text: txt, model, provider: 'gemini' };
        }
      } catch (err) {
        lastError = err;
        logger.warn(`[generateVisionTextWithAI] Gemini ${model} failed:`, err?.message || err);
      }
    }
  }

  if (inlineData?.data) {
    const mimeType = inlineData.mimeType || 'image/jpeg';
    const fallbackSpecs = [
      ...groqKeys.map(key => ({
        name: 'Groq Qwen 3.8 Vision',
        endpoint: 'https://api.groq.com/openai/v1/chat/completions',
        model: 'qwen/qwen3.8-27b',
        key,
      })),
      ...mistralKeys.map(key => ({
        name: 'Mistral Medium 3.5',
        endpoint: 'https://api.mistral.ai/v1/chat/completions',
        model: 'mistral-medium-latest',
        key,
      })),
    ];

    for (const spec of fallbackSpecs) {
      try {
        const resp = await fetchWithTimeout(
          spec.endpoint,
          {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${spec.key}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: spec.model,
              messages: [{
                role: 'user',
                content: [
                  { type: 'text', text: promptText },
                  { type: 'image_url', image_url: { url: `data:${mimeType};base64,${inlineData.data}` } },
                ],
              }],
              temperature: 0.1,
              max_tokens: 2048,
            }),
          },
          timeoutMs,
        );
        if (!resp.ok) {
          lastError = new Error(`${spec.name} HTTP ${resp.status}`);
          continue;
        }
        const data = await resp.json();
        const txt = data?.choices?.[0]?.message?.content || '';
        if (txt && (!validateText || validateText(txt))) {
          return { text: txt, model: spec.model, provider: spec.name };
        }
      } catch (err) {
        lastError = err;
        logger.warn(`[generateVisionTextWithAI] Fallback ${spec.name} failed:`, err?.message || err);
      }
    }
  }

  throw lastError || new Error('All AI vision providers failed');
}

export async function parseHarvestTextLog(textInput) {
  const prompt = `You are an agricultural data assistant. Parse the following unstructured harvest log note and extract the structured values:
"${textInput}"

Extract:
1. Harvest Date (Format: YYYY-MM-DD or standard date format if mentioned, otherwise leave empty).
2. Fruit/Item Count (Number of items harvested).
3. Marketable Yield Weight in Grams.
4. Unmarketable Yield Weight in Grams.
5. Notes/Remarks (Summary of defects, grades, observations).

RULES:
- If a value is not mentioned or cannot be inferred, return null or empty string for notes.
- Convert any other weight units (e.g. kg, lbs, oz) to Grams (1 kg = 1000g, 1 lb = 453.59g, 1 oz = 28.35g).

OUTPUT FORMAT - JSON ONLY (no markdown code blocks, no explanation):
{
  "harvestDate": "YYYY-MM-DD",
  "actualFruitCount": 42,
  "actualMarketableWeight": 1200,
  "actualUnmarketableWeight": 150,
  "notes": "Extracted notes"
}`;

  const systemInstruction = "You are a precise JSON extractor. Output ONLY the raw JSON object matching the requested schema. No explanation, no markdown.";
  const rawResponse = await generateTextWithAI(prompt, systemInstruction);
  return parseAIJson(rawResponse);
}

export { PROVIDERS, getAPIKeys };

// Reciprocal exports from ai.js to unify both AI services into a single consolidated subsystem
export {
  resetGeminiState,
  getActiveApiModel,
  getGenAIClient,
  _callGeminiApiWithRetries,
  callGeminiApi,
  callGeminiApiStream,
  analyzeWithCategoryContext,
  identifyWeedsFromPhoto,
  shouldAutoIdentifyGeneralPhotoWeeds,
  analyzeGeneralPhotoWeeds,
  analyzePhotoForEfficacy,
  initAI
} from './ai.js';

