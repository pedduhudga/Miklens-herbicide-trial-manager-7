/**
 * chatFastPath.js
 * Zero-API conversational fast-path and database-vs-general query classification
 * for Miklens AI Assistant.
 */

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

  let content;
  let suggestions;

  if (isGreeting) {
    content = `Hi! I'm your **Miklens ${categoryName} AI Assistant** — connected to **${trialsCount} ${activeCategory} trials** and **${formulationsCount} formulations**.\n\nWhat would you like to check or analyze today?`;
    suggestions = [
      `Which ${activeCategory} formulation is performing best so far?`,
      `Run a Trial Doctor audit on recent active trials`,
      `Compare top formulations by efficacy and control duration`,
    ];
  } else if (isThanksOrAck) {
    content = `You're welcome! Let me know whenever you want to inspect a trial, compare formulations, run ANOVA/ED50 stats, or design a new recipe.`;
    suggestions = [
      `Show top-performing ${activeCategory} trials`,
      `Check spray weather risks for active trials`,
    ];
  } else {
    content = `I can help you with your **${categoryName}** research (**${trialsCount} trials**, **${formulationsCount} formulations**):\n\n- **Search & Rank:** Find best formulations, control duration, and target-specific winners\n- **Diagnostics & Stats:** Run **Trial Doctor** audits, **One-Way ANOVA**, **Colby synergy**, or **ED50** dose-response\n- **Formulation Design:** Suggest new recipes with cost & compatibility checks (avoiding duplicates)\n- **Field Photos & Weather:** Analyze plot photos or check spray rainfastness windows\n\nType \`/\` for quick commands or \`@\` to pin a specific formulation.`;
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
