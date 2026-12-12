/**
 * chatFastPath.js
 * Zero-API conversational fast-path and database-vs-general query classification
 * for Miklens AI Assistant.
 */

export function getCategoryAiLabels(activeCategory = 'herbicide') {
  const cat = String(activeCategory || 'herbicide').toLowerCase();
  if (cat === 'nutrition') {
    return {
      targetPlural: 'crops & nutrient deficiencies',
      targetSingular: 'crop / nutrient target',
      metricName: 'vigor & yield boost',
      durationName: 'monitoring window',
      windowTitle: 'Application Window',
      checkWindowBtn: 'Check Application Window',
      windowAdvisorTitle: '🌦️ Application Weather Window Advisor',
      curveTitle: 'Response Progression',
      curveSub: 'Vigor & yield progression curves',
      curveAdvisorTitle: '📉 Crop Vigor & Response Progression Curves',
      curvePrompt: 'Show crop vigor, chlorophyll, and yield boost progression curves across our top nutrition formulations.',
      synergyPrompt: 'Evaluate nutrient synergy and ingredient batch cost (₹/L) for combining our top micronutrient formulation with a foliar bio-enhancer. Provide predicted crop vigor response and check for chemical incompatibility.',
      sensorGreenLabel: 'Healthy green canopy / chlorophyll tissue ratio',
      sensorStressLabel: 'Chlorotic / nutrient-stressed tissue ratio',
      sensorDirective: 'Anchor your crop vigor, chlorosis/deficiency, and canopy greenness diagnosis strictly to these physical sensor measurements.',
    };
  }
  if (cat === 'biostimulant') {
    return {
      targetPlural: 'crops & stress recovery traits',
      targetSingular: 'crop / vigor target',
      metricName: 'vigor & stress recovery boost',
      durationName: 'monitoring window',
      windowTitle: 'Application Window',
      checkWindowBtn: 'Check Application Window',
      windowAdvisorTitle: '🌦️ Application Weather Window Advisor',
      curveTitle: 'Vigor Progression',
      curveSub: 'Growth & recovery progression curves',
      curveAdvisorTitle: '📉 Biostimulant Vigor & Recovery Curves',
      curvePrompt: 'Show crop vigor, stress recovery, and yield response curves across our top biostimulant formulations.',
      synergyPrompt: 'Evaluate formulation synergy and ingredient batch cost (₹/L) for combining our top biostimulant extract with an amino/humic carrier. Provide predicted crop vigor response and check for compatibility.',
      sensorGreenLabel: 'Healthy vigorous canopy tissue ratio',
      sensorStressLabel: 'Chlorotic / abiotic-stressed tissue ratio',
      sensorDirective: 'Anchor your crop vigor, canopy expansion, and stress-recovery diagnosis strictly to these physical sensor measurements.',
    };
  }
  if (cat === 'fungicide') {
    return {
      targetPlural: 'plant diseases & pathogens',
      targetSingular: 'disease / pathogen',
      metricName: 'disease control efficacy (DCE)',
      durationName: 'protection duration',
      windowTitle: 'Spray Window',
      checkWindowBtn: 'Check Spray Window',
      windowAdvisorTitle: '🌦️ Spray Weather Window Advisor',
      curveTitle: 'Disease Progression',
      curveSub: 'Protection & disease suppression curves',
      curveAdvisorTitle: '📉 Disease Suppression & Protection Curves',
      curvePrompt: 'Show disease suppression and protection longevity curves across our top fungicide formulations.',
      synergyPrompt: 'Evaluate Colby synergy and ingredient batch cost (₹/L) for combining our top systemic fungicide with a protectant partner. Provide predicted disease sensitivity spectrum and check for chemical antagonism.',
      sensorGreenLabel: 'Healthy green leaf tissue ratio',
      sensorStressLabel: 'Lesion / blighted / necrotic tissue ratio',
      sensorDirective: 'Anchor your disease lesion severity, foliar infection %, and healthy canopy estimates strictly to these physical sensor measurements.',
    };
  }
  if (cat === 'pesticide') {
    return {
      targetPlural: 'insect pests & crop damage',
      targetSingular: 'pest target',
      metricName: 'pest knockdown & mortality',
      durationName: 'residual protection',
      windowTitle: 'Spray Window',
      checkWindowBtn: 'Check Spray Window',
      windowAdvisorTitle: '🌦️ Spray Weather Window Advisor',
      curveTitle: 'Knockdown & Residual',
      curveSub: 'Pest suppression & residual curves',
      curveAdvisorTitle: '📉 Pest Knockdown & Residual Protection Curves',
      curvePrompt: 'Show pest knockdown and residual protection curves across our top pesticide formulations.',
      synergyPrompt: 'Evaluate Colby synergy and ingredient batch cost (₹/L) for combining our top systemic insecticide with a contact knockdown partner. Provide predicted pest sensitivity spectrum and check for chemical antagonism.',
      sensorGreenLabel: 'Healthy undamaged foliage ratio',
      sensorStressLabel: 'Damaged / chlorotic foliage ratio',
      sensorDirective: 'Anchor your pest damage severity, defoliation, and healthy canopy estimates strictly to these physical sensor measurements.',
    };
  }
  return {
    targetPlural: 'weeds',
    targetSingular: 'weed species',
    metricName: 'weed control efficiency (WCE)',
    durationName: 'control duration',
    windowTitle: 'Spray Window',
    checkWindowBtn: 'Check Spray Window',
    windowAdvisorTitle: '🌦️ Spray Weather Window Advisor',
    curveTitle: 'Decay & Rainfastness',
    curveSub: 'Survival & regrowth curves',
    curveAdvisorTitle: '📉 Regrowth & Rainfastness Survival Curves',
    curvePrompt: 'Show regrowth and rainfastness survival decay curves across our top herbicide formulations.',
    synergyPrompt: 'Evaluate Colby synergy and ingredient batch cost (₹/L) for combining our top systemic formulation with a bio-penetrant adjuvant. Provide predicted weed sensitivity spectrum and check for chemical antagonism.',
    sensorGreenLabel: 'Green living weed tissue ratio',
    sensorStressLabel: 'Necrotic/dead desiccation tissue ratio',
    sensorDirective: 'Anchor your weed species diagnosis, burn rate, and living cover estimates strictly to these physical sensor measurements.',
  };
}

export function buildConversationalFastPathReply({
  userMsg = '',
  activeCategory = 'herbicide',
  categoryName = 'Herbicide',
  trialsCount = 0,
  formulationsCount = 0,
  responseMode = 'deep',
} = {}) {
  const normalizedCasual = String(userMsg || '')
    .toLowerCase()
    .replace(/[!?.~,]+/g, '')
    .trim();

  const isGreeting = /^(hi+|hello+|hey+|hola|namaste|good\s*(morning|afternoon|evening)|yo|sup)(\s+(there|ai|assistant|bot|team))?$/i.test(normalizedCasual);
  const isThanksOrAck = /^(thanks|thank\s*you|thx|ty|ok|okay|got\s*it|cool|nice|great|awesome|perfect|sounds\s*good|bye|goodbye)$/i.test(normalizedCasual);
  const isHelpOrMeta = /^(who\s+are\s+you|what\s+can\s+you\s+do|help|how\s+to\s+use|commands?|features?)$/i.test(normalizedCasual);

  if (!isGreeting && !isThanksOrAck && !isHelpOrMeta) {
    return null;
  }

  const labels = getCategoryAiLabels(activeCategory);
  let content;
  let suggestions;

  if (isGreeting) {
    content = `Hi! I'm your **Miklens ${categoryName} AI Assistant** — connected to **${trialsCount} ${activeCategory} trials** and **${formulationsCount} formulations**.\n\nWhat would you like to check or analyze today?`;
    suggestions = [
      `Benchmark our top performing ${activeCategory} formulations`,
      `Run a Trial Doctor audit on recent active trials`,
      `Compare top 2 ${activeCategory} formulations by ${labels.metricName}`,
    ];
  } else if (isThanksOrAck) {
    content = `You're welcome! Let me know whenever you want to inspect a ${activeCategory} trial, compare formulations, run ANOVA/ED50 stats, or design a new recipe.`;
    suggestions = [
      `Show top-performing ${activeCategory} trials`,
      `Check ${labels.windowTitle.toLowerCase()} weather risks for active trials`,
    ];
  } else {
    content = `I can help you with your **${categoryName}** research (**${trialsCount} trials**, **${formulationsCount} formulations**):\n\n- **Search & Rank:** Find best formulations by ${labels.metricName}, ${labels.durationName}, and ${labels.targetPlural}\n- **Diagnostics & Stats:** Run **Trial Doctor** audits, **One-Way ANOVA**, synergy analysis, or **ED50** dose-response\n- **Formulation Design:** Suggest new ${activeCategory} recipes with cost & compatibility checks (avoiding duplicates)\n- **Field Photos & Weather:** Analyze plot photos or check optimal ${labels.windowTitle.toLowerCase()} conditions\n\nType \`/\` for quick commands or \`@\` to pin a specific formulation.`;
    suggestions = [
      `Rank top 5 ${activeCategory} formulations`,
      `Run Trial Doctor diagnostic check`,
      `Design a new ${activeCategory} candidate formulation`,
    ];
  }

  return {
    role: 'assistant',
    content,
    suggestions,
    meta: {
      duration: '0.0s (Instant)',
      model: 'Local Assistant',
      responseMode,
      provenance: 'Instant Assistant',
      timestamp: new Date().toLocaleTimeString(),
    },
  };
}

export function isSubstantiveChatTitle(userMsg = '') {
  return !/^(hi+|hello+|hey+|thanks|thank\s*you|help|ok|okay)[!?.~]*$/i.test(String(userMsg || '').trim());
}

export function isGenericChatTitle(title = '') {
  const existingTitle = String(title || '').trim();
  return !existingTitle || /^(new conversation|hi+|hello+|hey+|thanks|thank\s*you|help|ok|okay)$/i.test(existingTitle);
}

export const THINKING_PHASES = [
  { icon: '⚡', label: 'Running keyword + concept-cluster retrieval...' },
  { icon: '🧬', label: 'Analyzing retrieved formulation chemistry & synergy...' },
  { icon: '📊', label: 'Synthesizing ground-truth field plot benchmarks...' },
  { icon: '✨', label: 'Finalizing context-aware agronomic synthesis...' }
];

export function extractSuggestions(content) {
  if (!content) return { cleanContent: '', suggestions: [] };
  const sugRegex = /```(?:suggestions?|followups?)\s*(\[[\s\S]*?\])\s*```/i;
  const match = content.match(sugRegex);
  if (!match) {
    return { cleanContent: content, suggestions: [] };
  }
  let suggestions = [];
  try {
    const parsed = JSON.parse(match[1]);
    if (Array.isArray(parsed)) {
      suggestions = parsed.map(s => String(s).trim()).filter(Boolean).slice(0, 3);
    }
  } catch {
    const items = match[1].replace(/[[\]"]/g, '').split(/,|\n/).map(s => s.trim().replace(/^[-*•\d.]+\s*/, '')).filter(Boolean);
    suggestions = items.slice(0, 3);
  }
  const cleanContent = content.replace(sugRegex, '').trim();
  return { cleanContent, suggestions };
}

export function isDatabaseResearchQuery({
  userMsg = '',
  hasToolGroundTruth = false,
  dbIntelMatched = false,
  responseMode = 'deep',
  routedEntities = {},
  isRecipeDesignIntent = false,
  isFeasibilityIntent = false,
  isFollowUp = false,
} = {}) {
  return Boolean(
    hasToolGroundTruth ||
    dbIntelMatched ||
    responseMode === 'strict_db' ||
    routedEntities?.formulation ||
    routedEntities?.target ||
    routedEntities?.trialId ||
    isRecipeDesignIntent ||
    isFeasibilityIntent ||
    /\b(trial|trials|plot|plots|formulation|formulations|formula|recipe|ingredient|compare|rank|top|best|worst|efficacy|wce|control|days|daa|dosage|dose|rain|weather|anova|ed50|doctor|audit|data|record|project|our|my|database|db|weed|disease|pest|crop)\b/i.test(userMsg) ||
    isFollowUp
  );
}
