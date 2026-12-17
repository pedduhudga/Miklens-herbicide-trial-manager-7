export function buildAIResponseCacheKey({
  promptVersion = 'v4',
  modelName = 'default',
  category = 'herbicide',
  projectId = 'default',
  userId = 'local',
  corpusSig = '',
  query = ''
} = {}) {
  return `${promptVersion}::${modelName}::${String(userId || 'local')}::${String(category || 'herbicide').toLowerCase()}::${String(projectId || 'default')}::${corpusSig}::${String(query || '').toLowerCase().trim()}`;
}

/**
 * Ensures intelligent follow-up suggestions are always available
 */
export function getContextualFollowUps(query, replyText, activeCategory, parsedSuggestions = []) {
  if (parsedSuggestions && parsedSuggestions.length > 0) {
    return parsedSuggestions;
  }
  const q = String(query || '').toLowerCase();
  const targetWord = activeCategory === 'fungicide' ? 'diseases' : activeCategory === 'pesticide' ? 'pests' : activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? 'crop vigor & yield' : 'weeds';

  if (q.includes('among these') || q.includes('which is the best') || q.includes('which one is best') || q.includes('between these')) {
    return [
      `Show the exact recipe ingredients and estimated cost of the #1 winner`,
      `How does the top ${activeCategory} formula perform across different ${targetWord}?`,
      `Show tested field application dosages and water volumes for this winner`
    ];
  }

  if (q.includes('benchmark') || q.includes('top') || q.includes('best') || q.includes('leaderboard')) {
    return [
      `Compare top 2 ${activeCategory} formulas head-to-head`,
      activeCategory === 'nutrition' || activeCategory === 'biostimulant'
        ? `Which formula delivers the highest sustained vigor and yield boost?`
        : `Which formula delivers the longest control duration without breakdown?`,
      `Show me field trials conducted under challenging weather conditions`
    ];
  }
  if (q.includes('suggest') || q.includes('novel') || q.includes('recipe') || q.includes('synergy')) {
    return [
      `How can we reduce the recipe cost of this candidate?`,
      activeCategory === 'nutrition' || activeCategory === 'biostimulant'
        ? `Predict crop vigor, yield response, and nutrient safety on sensitive cultivars`
        : `Predict crop safety and phytotoxicity risk on sensitive cultivars`,
      `Generate an interactive dose-response curve for this recipe`
    ];
  }
  if (q.includes('weed') || q.includes('disease') || q.includes('pest') || q.includes('target') || String(replyText || '').toLowerCase().includes('target')) {
    return [
      `Which ${activeCategory} formulation achieves highest efficacy on this target?`,
      `What is the recommended dosage rate based on our trial results?`,
      `Are there any large-scale field trial validations for this?`
    ];
  }
  return [
    `Benchmark our top performing ${activeCategory} formulations`,
    `Suggest 2 novel candidate formulas based on our ingredient inventory`,
    `Analyze weather, rainfall, and temperature impact on trial efficacy`
  ];
}

/**
 * Parses message text to separate regular text from novel candidate formula and rich visual artifact blocks
 */
export function parseMessageContent(content) {
  if (!content) return [{ type: 'text', text: '' }];

  // Clean away any suggestions code block so it doesn't show up in text
  const cleanText = content.replace(/```(?:suggestions?|followups?)\s*\[[\s\S]*?\]\s*```/gi, '').trim();

  const blockRegex = /```(?:formula|json|artifact(?::\w+)?|chart|doseresponse|launch_trial|anova|spray_window|trial_doctor|trial_timeline_fix|timeline_fix|database_reconciliation|batch_repair|voice_scout)?\s*(\{[\s\S]*?\})\s*```/gi;
  const parts = [];
  let lastIndex = 0;
  let match;

  while ((match = blockRegex.exec(cleanText)) !== null) {
    const jsonStr = match[1];
    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      parsed = null;
    }

    if (!parsed) continue;

    // 1. Check for Interactive Visual Artifact blocks
    const isChartArtifact = parsed.artifactType === 'chart' || parsed.chartType || (Array.isArray(parsed.datasets) && Array.isArray(parsed.labels));
    const isDoseResponseArtifact = parsed.artifactType === 'doseresponse' || parsed.artifactType === 'dose_response' || (parsed.ed50 !== undefined && parsed.formula);
    const isLaunchTrialArtifact = parsed.artifactType === 'launch_trial' || parsed.artifactType === 'launchtrial' || parsed.launchTrial;
    const isFeasibilityArtifact = parsed.artifactType === 'feasibility' || parsed.artifactType === 'formula_feasibility' || (parsed.predictedEfficacyAvg !== undefined && Array.isArray(parsed.susceptibleWeeds));
    const isAnovaArtifact = parsed.artifactType === 'anova' || (parsed.fStatistic !== undefined && Array.isArray(parsed.treatments));
    const isSprayWindowArtifact = parsed.artifactType === 'spray_window' || (parsed.currentScore !== undefined && Array.isArray(parsed.topWindows));
    const isTrialDoctorArtifact = parsed.artifactType === 'trial_doctor' || (parsed.healthScore !== undefined && Array.isArray(parsed.issues));
    const isTimelineFixArtifact = parsed.artifactType === 'trial_timeline_fix' || parsed.artifactType === 'timeline_fix' || parsed.artifactType === 'data_fix' || (parsed.proposedTimeline && parsed.trialId);
    const isReconciliationArtifact = parsed.artifactType === 'database_reconciliation' || parsed.artifactType === 'batch_repair' || (parsed.fixedCount !== undefined && parsed.categoryCounts);
    const isVoiceScoutArtifact = parsed.artifactType === 'voice_scout' || (parsed.plot && parsed.efficacy !== undefined && parsed.formulation);

    const isComparisonArtifact = parsed.artifactType === 'comparison' || parsed.artifactType === 'head_to_head' || (parsed.formulaA && parsed.formulaB);
    const isDataTableArtifact = parsed.artifactType === 'data_table' || parsed.artifactType === 'database_query' || (Array.isArray(parsed.rows) && (parsed.title || parsed.totalCount !== undefined));

    if (isChartArtifact || isDoseResponseArtifact || isLaunchTrialArtifact || isFeasibilityArtifact || isAnovaArtifact || isSprayWindowArtifact || isTrialDoctorArtifact || isTimelineFixArtifact || isReconciliationArtifact || isVoiceScoutArtifact || isComparisonArtifact || isDataTableArtifact || (typeof parsed.artifactType === 'string' && parsed.artifactType.trim())) {
      const textBefore = cleanText.substring(lastIndex, match.index);
      if (textBefore.trim()) {
        parts.push({ type: 'text', text: textBefore });
      }
      const explicitType = typeof parsed.artifactType === 'string' && parsed.artifactType.trim()
        ? parsed.artifactType.trim()
        : null;
      const artifactType = explicitType || (
        isChartArtifact ? 'chart' :
        isDoseResponseArtifact ? 'doseresponse' :
        isFeasibilityArtifact ? 'feasibility' :
        isAnovaArtifact ? 'anova' :
        isSprayWindowArtifact ? 'spray_window' :
        isTrialDoctorArtifact ? 'trial_doctor' :
        isTimelineFixArtifact ? 'trial_timeline_fix' :
        isReconciliationArtifact ? 'database_reconciliation' :
        isVoiceScoutArtifact ? 'voice_scout' :
        isComparisonArtifact ? 'comparison' :
        isDataTableArtifact ? 'data_table' :
        'launch_trial'
      );
      parts.push({
        type: 'artifact',
        artifactType,
        data: parsed
      });
      lastIndex = blockRegex.lastIndex;
      continue;
    }

    // 2. Check for Candidate Formula blocks
    const hasName = parsed && (parsed.Name || parsed.name || parsed.formulaName);
    const hasIngredients = parsed && Array.isArray(parsed.Ingredients || parsed.ingredients);

    if (hasName && hasIngredients) {
      const textBefore = cleanText.substring(lastIndex, match.index);
      if (textBefore.trim()) {
        parts.push({ type: 'text', text: textBefore });
      }
      parts.push({
        type: 'formula',
        data: {
          Name: parsed.Name || parsed.name || parsed.formulaName,
          Code: parsed.Code || parsed.code || '',
          TargetSpecs: parsed.TargetSpecs || parsed.targetSpecs || parsed.Target || parsed.target || '',
          PredictedEfficacy: parsed.PredictedEfficacy || parsed.predictedEfficacy || '',
          Rationale: parsed.Rationale || parsed.rationale || '',
          Ingredients: parsed.Ingredients || parsed.ingredients || []
        }
      });
      lastIndex = blockRegex.lastIndex;
    }
  }

  const textAfter = cleanText.substring(lastIndex);
  if (textAfter.trim() || parts.length === 0) {
    parts.push({ type: 'text', text: textAfter || cleanText });
  }

  return parts;
}

/**
 * Interactive Ground-Truth Sources Drawer & Self-RAG Faithfulness Inspector (RAG 2.0)
 */

export const CATEGORY_PROMPTS = {
  herbicide: [
    'Which formula is best based on highest kill rate, longest control days, and broad-spectrum weed control?',
    'Rank all formulas by longest control days and complete kill rate across weed species.',
    'Rank the top 5 formulas for Bermuda Grass — show average efficacy and control days for each.',
    'Why did the same formula show different results on different dates? Compare weather conditions.',
    'Which weed species is the hardest to control? Show all formulas tried and their outcomes.',
  ],
  fungicide: [
    'Which fungicide formula has the highest average disease control across all trials?',
    'Compare preventive vs curative application timing outcomes for each disease target.',
    'Which disease target is hardest to control? Rank the top formulas tried on it.',
    'Why did the same fungicide fail on different dates? Analyze weather at application.',
    'Show trials by each investigator and average control achieved.',
  ],
  pesticide: [
    'Which pesticide formula achieved the highest pest mortality across all trials?',
    'Compare dosage rates — which dosage gives the best results for each pest species?',
    'Which pest species showed resistance or low response across all formulas tried?',
    'Why did the same formula show different results on different dates?',
    'Show me the top 3 formulas for each target pest species with their success rates.',
  ],
  nutrition: [
    'Which fertilizer formulation produced the highest yield improvement?',
    'Compare basal vs top dressing application — which gives better SPAD and yield?',
    'Which NPK composition resulted in the tallest plants and best leaf area?',
    'Show me all trials by each investigator and their average crop yield results.',
    'Which locations showed the best response to nutrition treatments?',
  ],
  biostimulant: [
    'Which biostimulant achieved the highest growth enhancement index?',
    'Compare seed coating vs foliar spray methods — which performs better?',
    'Which active biological agent (e.g. Trichoderma, seaweed) showed the best results?',
    'Why did the same biostimulant show different results in different trials?',
    'Rank the top formulas by root/shoot biomass improvement across all trials.',
  ]
};

