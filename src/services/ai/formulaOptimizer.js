// src/services/ai/formulaOptimizer.js
// Scientific Formulation Generator, Best-Formula Improver & Ingredient Swap Engine
// Scans 100% of category trials, formulations, and inventory ingredients.

import { safeJsonParse, isControlPlotTrial } from '../../utils/helpers.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays } from '../../utils/trialLifecycle.js';
import { extractCleanDosage } from '../../utils/trialDoctorFixer.js';
import { calculateFormulationCost } from '../../utils/costUtils.js';
import { analyzeFormulationSynergy } from '../../utils/hracSynergy.js';

function mean(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

export function classifyIngredientRole(ing) {
  const text = `${ing?.Name || ing?.name || ing?.IngredientName || ''} ${ing?.Type || ''} ${ing?.Category || ''} ${ing?.Notes || ''}`.toLowerCase();
  if (/\b(neem|azadirachtin|trichoderma|pseudomonas|bacillus|beauveria|seaweed|ascophyllum|humic|fulvic|amino|extract|essential oil|citric|acetic|vinegar|clove|garlic|pongamia|karanj|botanical|organic|bio)\b/i.test(text)) {
    return 'organic';
  }
  if (/\b(surfactant|adjuvant|penetrant|sticker|spreader|silicone|organosilicone|mso|methylated|tween|sls|emulsifier|solvent|water|carrier|stabilizer|buffer|wetting|oil)\b/i.test(text)) {
    return 'adjuvant';
  }
  return 'chemical';
}

export function buildFormulaStudioContext({
  trials = [],
  formulations = [],
  ingredients = [],
  activeCategory = 'herbicide',
  targetProblem = ''
}) {
  const cat = (activeCategory || 'herbicide').toLowerCase();
  const isGrowthCat = cat === 'nutrition' || cat === 'biostimulant';
  const effThreshold = isGrowthCat ? 15 : 70;

  const catTrials = trials.filter(t => (t.Category || 'herbicide').toLowerCase() === cat && !isControlPlotTrial(t));
  const catForms = formulations.filter(f => (f.Category || 'herbicide').toLowerCase() === cat);
  const catIngs = ingredients.filter(i => !i.Category || String(i.Category).toLowerCase() === cat);

  const tgtLower = String(targetProblem || '').trim().toLowerCase();

  // Aggregate per-formulation trial metrics
  const formStatsMap = new Map();
  catTrials.forEach(t => {
    const fname = (t.FormulationName || t.Product || '').trim();
    if (!fname) return;
    const eff = getTrialCalculatedEfficacy(t, cat);
    const days = Number(t.FinalControlDuration || calculateEffectiveControlDays(t) || 0);
    const tgt = (t.WeedSpecies || t.WeedTarget || t.DiseaseTarget || t.PestTarget || t.NutrientType || t.BiostimulantType || t.Target || '').toLowerCase();
    const matchesTarget = tgtLower ? tgt.includes(tgtLower) : true;

    if (!formStatsMap.has(fname)) {
      formStatsMap.set(fname, {
        name: fname,
        trials: 0,
        targetTrials: 0,
        effs: [],
        targetEffs: [],
        days: [],
        bestDosage: extractCleanDosage(t) || t.Dosage || 'Std'
      });
    }
    const entry = formStatsMap.get(fname);
    entry.trials++;
    if (eff !== null && !isNaN(eff)) entry.effs.push(eff);
    if (days > 0) entry.days.push(days);
    if (matchesTarget) {
      entry.targetTrials++;
      if (eff !== null && !isNaN(eff)) entry.targetEffs.push(eff);
    }
  });

  const topFormulas = catForms.map(f => {
    const stat = formStatsMap.get(f.Name) || { trials: 0, targetTrials: 0, effs: [], targetEffs: [], days: [], bestDosage: 'Std' };
    const relevantEffs = stat.targetEffs.length > 0 ? stat.targetEffs : stat.effs;
    const avgEff = relevantEffs.length ? Math.round(mean(relevantEffs)) : 0;
    const peakEff = relevantEffs.length ? Math.round(Math.max(...relevantEffs)) : 0;
    const maxDays = stat.days.length ? Math.round(Math.max(...stat.days)) : 0;
    const ings = Array.isArray(f.Ingredients) && f.Ingredients.length ? f.Ingredients : safeJsonParse(f.IngredientsJSON, []);
    const cleanIngs = (Array.isArray(ings) ? ings : []).map(i => ({
      name: String(i.name || i.IngredientName || '').trim(),
      quantity: Number(i.quantity ?? i.qty) || 0,
      unit: String(i.unit || 'ml').trim()
    })).filter(i => i.name);
    const costPerL = calculateFormulationCost(cleanIngs, catIngs);
    return {
      ID: f.ID || f.id,
      Name: f.Name,
      Code: f.Code || '',
      trials: stat.trials,
      targetTrials: stat.targetTrials,
      avgEfficacy: avgEff,
      peakEfficacy: peakEff,
      maxControlDays: maxDays,
      bestDosage: stat.bestDosage,
      ingredients: cleanIngs,
      costPerL,
      score: (relevantEffs.length ? avgEff * 0.65 + Math.min(maxDays, 60) * 0.6 : -1)
    };
  }).sort((a, b) => b.score - a.score || b.trials - a.trials);

  // Winning ingredient frequency across formulas with avgEfficacy >= effThreshold
  const winningIngMap = new Map();
  topFormulas.filter(f => f.avgEfficacy >= effThreshold && f.ingredients.length > 0).forEach(f => {
    f.ingredients.forEach(ing => {
      const key = ing.name.toLowerCase();
      if (!winningIngMap.has(key)) {
        winningIngMap.set(key, { name: ing.name, wins: 0, avgEfficacies: [], role: classifyIngredientRole(ing) });
      }
      const w = winningIngMap.get(key);
      w.wins++;
      w.avgEfficacies.push(f.avgEfficacy);
    });
  });

  const winningIngredients = Array.from(winningIngMap.values())
    .map(w => ({ ...w, avgEfficacy: Math.round(mean(w.avgEfficacies)) }))
    .sort((a, b) => b.wins - a.wins || b.avgEfficacy - a.avgEfficacy);

  const categorizedInventory = {
    chemical: [],
    organic: [],
    adjuvant: []
  };
  catIngs.forEach(i => {
    const role = classifyIngredientRole(i);
    categorizedInventory[role].push(i);
  });

  const topSummaryText = topFormulas.filter(f => f.trials > 0).slice(0, 8).map((f, idx) =>
    `${idx + 1}. ${f.Name} (${f.trials} trials, Avg: ${f.avgEfficacy}%, Peak: ${f.peakEfficacy}%, Max Control: ${f.maxControlDays}d, Cost: ₹${f.costPerL.toFixed(2)}/L) — Recipe: ${f.ingredients.map(i => `${i.name} ${i.quantity}${i.unit}`).join(' + ') || 'N/A'}`
  ).join('\n');

  const winningIngText = winningIngredients.slice(0, 12).map(w =>
    `- ${w.name} [${w.role.toUpperCase()}]: ${w.wins} winning formula(s), avg ${w.avgEfficacy}%`
  ).join('\n');

  return {
    category: cat,
    totalTrials: catTrials.length,
    totalFormulations: catForms.length,
    totalIngredients: catIngs.length,
    topFormulas,
    winningIngredients,
    categorizedInventory,
    scientificPromptContext: `FULL TRIAL & FORMULATION TELEMETRY (${catTrials.length} ${cat} trials, ${catForms.length} registered formulas, ${catIngs.length} ingredients):
Top Historical Performers${targetProblem ? ` for "${targetProblem}"` : ''}:
${topSummaryText || 'No prior completed trials logged yet.'}

Top Winning Ingredients by Empirical Trial Success:
${winningIngText || 'Use inventory ingredients below.'}`
  };
}

/**
 * Generates Chemical, Organic, Hybrid, or Best-Formula-Improved candidates locally (0 API quota fallback/support).
 */
export function generateLocalScientificCandidates({
  studioContext,
  formulationClass = 'all', // 'all' | 'chemical' | 'organic' | 'hybrid' | 'improve_best'
  strategy = 'max_efficacy',
  targetProblem = '',
  targetCrop = '',
  baseFormulaId = '',
  libraryIngredients = [],
  activeCategory = 'herbicide'
}) {
  const cat = (activeCategory || 'herbicide').toLowerCase();
  const prefix = cat.substring(0, 3).toUpperCase();
  const inv = studioContext?.categorizedInventory || { chemical: [], organic: [], adjuvant: [] };
  const topWinner = studioContext?.topFormulas?.find(f => f.trials > 0 && f.ingredients.length > 0)
    || studioContext?.topFormulas?.[0]
    || null;
  const baseFormula = baseFormulaId
    ? studioContext?.topFormulas?.find(f => String(f.ID) === String(baseFormulaId)) || topWinner
    : topWinner;

  const pickIng = (pool, idx = 0, fallbackName, qty = 100, unit = 'ml') => {
    const item = pool[idx];
    if (!item) return { name: fallbackName, quantity: qty, unit };
    return {
      name: item.Name || item.name,
      quantity: qty,
      unit: item.Unit && /^(ml|gm|g|kg|l)$/i.test(item.Unit) && !/^l$/i.test(item.Unit) ? item.Unit : unit
    };
  };

  const candidates = [];

  if (formulationClass === 'improve_best' && baseFormula) {
    const baseIngs = baseFormula.ingredients.map(i => ({ ...i }));
    const existingNames = new Set(baseIngs.map(i => i.name.toLowerCase()));
    const booster = (studioContext?.winningIngredients || []).find(w => !existingNames.has(w.name.toLowerCase()))
      || (inv.adjuvant || []).map(a => ({ name: a.Name })).find(a => !existingNames.has(a.name.toLowerCase()));
    const upgradedIngs = booster
      ? [...baseIngs, { name: booster.name, quantity: 10, unit: 'ml' }]
      : [...baseIngs, { name: 'Organosilicone Super-Spreader', quantity: 5, unit: 'ml' }];
    const cost = calculateFormulationCost(upgradedIngs, libraryIngredients);
    candidates.push({
      Name: `${baseFormula.Name} + ${upgradedIngs[upgradedIngs.length - 1].name} (Optimized)`,
      Code: `F-${prefix}-OPT1`,
      Class: 'Hybrid / Improved',
      TargetSpecs: targetProblem || `Broad Spectrum ${cat}`,
      PredictedEfficacy: `${Math.min(99, (baseFormula.avgEfficacy || 84) + 6)}%`,
      Rationale: `Upgrades your historical performer "${baseFormula.Name}" (${baseFormula.avgEfficacy || 'N/A'}% avg, ${baseFormula.maxControlDays || 21}d control across ${baseFormula.trials} trials) by adding ${upgradedIngs[upgradedIngs.length - 1].name} from existing inventory to boost foliar uptake and residual persistence.`,
      Ingredients: upgradedIngs,
      cost
    });
  }

  if (formulationClass === 'all' || formulationClass === 'chemical') {
    const chem1 = pickIng(inv.chemical, 0, cat === 'fungicide' ? 'Azoxystrobin 23% SC' : cat === 'pesticide' ? 'Chlorantraniliprole 18.5% SC' : 'Glyphosate 41% IPA', 250, 'ml');
    const chem2 = pickIng(inv.chemical, 1, cat === 'fungicide' ? 'Tebuconazole 25% EC' : cat === 'pesticide' ? 'Thiamethoxam 25% WG' : 'Quizalofop Ethyl 5% EC', 100, 'ml');
    const adj = pickIng(inv.adjuvant, 0, 'Non-Ionic Surfactant', 25, 'ml');
    const ings = [chem1, chem2, adj].filter((v, idx, arr) => arr.findIndex(x => x.name === v.name) === idx);
    candidates.push({
      Name: `${chem1.name.split(' ')[0]} + ${chem2.name.split(' ')[0]} Dual-MoA`,
      Code: `F-${prefix}-CHM1`,
      Class: 'Chemical',
      TargetSpecs: `${targetProblem || cat} (${targetCrop || 'Field'})`,
      PredictedEfficacy: strategy === 'low_cost' ? '84-89%' : '90-96%',
      Rationale: `Dual site-of-action chemical blend pairing ${chem1.name} with ${chem2.name} and ${adj.name} to prevent target-site resistance and accelerate translocation.`,
      Ingredients: ings,
      cost: calculateFormulationCost(ings, libraryIngredients)
    });
  }

  if (formulationClass === 'all' || formulationClass === 'organic') {
    const org1 = pickIng(inv.organic, 0, 'Neem Oil (Azadirachtin 1500 ppm)', 200, 'ml');
    const org2 = pickIng(inv.organic, 1, 'Citric Acid Monohydrate', 30, 'gm');
    const adj = pickIng(inv.adjuvant, 0, 'Sodium Lauryl Sulphate (SLS)', 20, 'gm');
    const ings = [org1, org2, adj].filter((v, idx, arr) => arr.findIndex(x => x.name === v.name) === idx);
    candidates.push({
      Name: `BioRational ${org1.name.split(' ')[0]} + ${org2.name.split(' ')[0]}`,
      Code: `F-${prefix}-ORG1`,
      Class: 'Organic',
      TargetSpecs: `${targetProblem || cat} (Low-Residue / Organic)`,
      PredictedEfficacy: '74-84%',
      Rationale: `Botanical/bio-rational formulation utilizing ${org1.name} and ${org2.name} with ${adj.name} emulsification for residue-free crop safety.`,
      Ingredients: ings,
      cost: calculateFormulationCost(ings, libraryIngredients)
    });
  }

  if (formulationClass === 'all' || formulationClass === 'hybrid') {
    const chem1 = pickIng(inv.chemical, 0, cat === 'fungicide' ? 'Azoxystrobin 23% SC' : 'Glufosinate Ammonium 13.5% SL', 180, 'ml');
    const org1 = pickIng(inv.organic, 0, 'Seaweed Extract / Fulvic Bio-Penetrant', 60, 'ml');
    const adj = pickIng(inv.adjuvant, 0, 'Organosilicone Wetting Agent', 15, 'ml');
    const ings = [chem1, org1, adj].filter((v, idx, arr) => arr.findIndex(x => x.name === v.name) === idx);
    candidates.push({
      Name: `Hybrid ${chem1.name.split(' ')[0]} + ${org1.name.split(' ')[0]} Bio-Synergy`,
      Code: `F-${prefix}-HYB1`,
      Class: 'Hybrid',
      TargetSpecs: `${targetProblem || cat} (Reduced Chemical Load)`,
      PredictedEfficacy: '88-94%',
      Rationale: `Hybrid architecture combining reduced-rate ${chem1.name} with bio-active ${org1.name} and ${adj.name} to lower chemical load while maintaining rapid knockdown and extended residual control.`,
      Ingredients: ings,
      cost: calculateFormulationCost(ings, libraryIngredients)
    });
  }

  return candidates;
}

/**
 * Suggests ranked replacement ingredients from inventory when the user wants to swap an ingredient.
 */
export function suggestReplacementIngredients({
  currentIngredients = [],
  replaceIndex = 0,
  libraryIngredients = [],
  studioContext = null,
  activeCategory = 'herbicide'
}) {
  const targetIng = currentIngredients[replaceIndex];
  if (!targetIng) return [];
  const targetRole = classifyIngredientRole(targetIng);
  const existingNames = new Set(currentIngredients.map(i => String(i.name || '').toLowerCase()));
  const winMap = new Map((studioContext?.winningIngredients || []).map(w => [w.name.toLowerCase(), w]));

  const catIngs = libraryIngredients.filter(i => !i.Category || String(i.Category).toLowerCase() === activeCategory.toLowerCase());

  return catIngs
    .filter(i => i.Name && !existingNames.has(i.Name.toLowerCase()))
    .map(i => {
      const role = classifyIngredientRole(i);
      const winInfo = winMap.get(i.Name.toLowerCase());
      const otherIngs = currentIngredients.filter((_, idx) => idx !== replaceIndex);
      const syn = analyzeFormulationSynergy([...otherIngs, { name: i.Name }], activeCategory);
      const sameRoleBonus = role === targetRole ? 20 : 0;
      const winBonus = winInfo ? winInfo.wins * 15 : 0;
      const antagonismPenalty = syn?.hasAntagonism ? -50 : 0;
      return {
        name: i.Name,
        role,
        unit: i.Unit || targetIng.unit || 'ml',
        cost: Number(i.Cost || i.CostPerUnit || 0),
        wins: winInfo?.wins || 0,
        hasAntagonism: Boolean(syn?.hasAntagonism),
        score: sameRoleBonus + winBonus + antagonismPenalty
      };
    })
    .sort((a, b) => b.score - a.score || a.cost - b.cost)
    .slice(0, 12);
}
