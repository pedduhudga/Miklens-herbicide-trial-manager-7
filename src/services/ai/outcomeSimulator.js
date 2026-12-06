// src/services/ai/outcomeSimulator.js
// Comprehensive Historical Evidence & Product-Improvement Engine for Outcome Lab
// Scans 100% of category trials, formulations, ingredients, microclimate logs, and synergy rules
// to ground outcome predictions and generate concrete formula improvement & new recipe suggestions.

import { safeJsonParse, isControlPlotTrial } from '../../utils/helpers.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays } from '../../utils/trialLifecycle.js';
import { extractCleanDosage } from '../../utils/trialDoctorFixer.js';
import { calculateFormulationCost } from '../../utils/costUtils.js';
import { analyzeFormulationSynergy } from '../../utils/hracSynergy.js';
import { runFormulationIntelligenceWorkflow } from './formulationIntelligence.js';

function mean(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function parseDosageNumeric(doseStr) {
  const m = String(doseStr || '').match(/(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}

/**
 * Aggregates full historical evidence across ALL category trials, formulations, and ingredients.
 */
export function buildComprehensiveSimulationContext({
  trials = [],
  formulations = [],
  ingredients = [],
  activeCategory = 'herbicide',
  selectedForm = null,
  customFormName = '',
  target = '',
  crop = '',
  dosage = '',
  temperature = '28°C',
  rainWindow = 'No Rain (Dry 24h)'
}) {
  const cat = (activeCategory || 'herbicide').toLowerCase();
  const isGrowthCat = cat === 'nutrition' || cat === 'biostimulant';
  const effThreshold = isGrowthCat ? 15 : 70;

  const catTrials = trials.filter(t => (t.Category || 'herbicide').toLowerCase() === cat && !isControlPlotTrial(t));
  const catForms = formulations.filter(f => (f.Category || 'herbicide').toLowerCase() === cat);
  const catIngs = ingredients.filter(i => !i.Category || String(i.Category).toLowerCase() === cat);

  const formName = selectedForm ? selectedForm.Name : String(customFormName || '').trim();
  const formNameLower = formName.toLowerCase();
  const targetLower = String(target || '').trim().toLowerCase();
  const cropLower = String(crop || '').trim().toLowerCase();

  const getTargetStr = (t) =>
    (t.WeedSpecies || t.WeedTarget || t.DiseaseTarget || t.PestTarget || t.NutrientType || t.BiostimulantType || t.Target || '').trim();

  // 1. Direct & partial trial matches
  const directFormAndTargetTrials = [];
  const formAllTrials = [];
  const targetAllTrials = [];

  catTrials.forEach(t => {
    const fName = (t.FormulationName || t.Product || '').toLowerCase();
    const tgt = getTargetStr(t).toLowerCase();
    const isFormMatch = selectedForm
      ? (String(t.FormulationID || t.formulationId) === String(selectedForm.ID) || (selectedForm.Name && fName.includes(selectedForm.Name.toLowerCase())))
      : (formNameLower && fName.includes(formNameLower));
    const isTargetMatch = targetLower && tgt.includes(targetLower);

    if (isFormMatch && isTargetMatch) directFormAndTargetTrials.push(t);
    if (isFormMatch) formAllTrials.push(t);
    if (isTargetMatch) targetAllTrials.push(t);
  });

  // 2. Summarize metrics for any trial set
  const summarizeTrials = (list) => {
    const effs = [];
    const days = [];
    const wetEffs = [];
    const dryEffs = [];
    const hotEffs = [];
    const mildEffs = [];
    const doseMap = new Map();

    list.forEach(t => {
      const eff = getTrialCalculatedEfficacy(t, cat);
      const dur = Number(t.FinalControlDuration || calculateEffectiveControlDays(t) || 0);
      const dStr = extractCleanDosage(t) || t.Dosage || 'Std';
      if (eff !== null && !isNaN(eff)) {
        effs.push(eff);
        if (!doseMap.has(dStr)) doseMap.set(dStr, { dosage: dStr, effs: [], days: [] });
        doseMap.get(dStr).effs.push(eff);
        if (dur > 0) doseMap.get(dStr).days.push(dur);
      }
      if (dur > 0) days.push(dur);

      const obs = safeJsonParse(t.EfficacyDataJSON, []);
      if (Array.isArray(obs) && eff !== null) {
        const hasRain = obs.some(o => o.rainfastnessRisk === 'HIGH' || Number(o.rainInFirst24hMm) >= 5);
        if (hasRain) wetEffs.push(eff);
        else dryEffs.push(eff);

        const maxTemp = Math.max(...obs.map(o => Number(o.weatherTemp)).filter(Number.isFinite), Number(t.Temperature) || 0);
        if (maxTemp >= 35) hotEffs.push(eff);
        else if (maxTemp > 0) mildEffs.push(eff);
      }
    });

    const doseBreakdown = Array.from(doseMap.values()).map(d => ({
      dosage: d.dosage,
      trials: d.effs.length,
      avgEfficacy: Math.round(mean(d.effs)),
      avgDays: d.days.length ? Math.round(mean(d.days)) : 0
    })).sort((a, b) => b.avgEfficacy - a.avgEfficacy);

    return {
      count: list.length,
      avgEfficacy: effs.length ? Math.round(mean(effs)) : null,
      peakEfficacy: effs.length ? Math.round(Math.max(...effs)) : null,
      avgDays: days.length ? Math.round(mean(days)) : null,
      maxDays: days.length ? Math.round(Math.max(...days)) : null,
      wetAvg: wetEffs.length ? Math.round(mean(wetEffs)) : null,
      dryAvg: dryEffs.length ? Math.round(mean(dryEffs)) : null,
      hotAvg: hotEffs.length ? Math.round(mean(hotEffs)) : null,
      mildAvg: mildEffs.length ? Math.round(mean(mildEffs)) : null,
      doseBreakdown
    };
  };

  const directStats = summarizeTrials(directFormAndTargetTrials);
  const formStats = summarizeTrials(formAllTrials);
  const targetStats = summarizeTrials(targetAllTrials);

  // 3. Rank ALL formulations on the requested target (or overall category if target has few trials)
  const benchmarkPool = targetAllTrials.length >= 2 ? targetAllTrials : catTrials;
  const formLeaderboardMap = new Map();
  benchmarkPool.forEach(t => {
    const fn = (t.FormulationName || t.Product || '').trim();
    if (!fn) return;
    const eff = getTrialCalculatedEfficacy(t, cat);
    const dur = Number(t.FinalControlDuration || calculateEffectiveControlDays(t) || 0);
    if (!formLeaderboardMap.has(fn)) {
      formLeaderboardMap.set(fn, { formulation: fn, trials: 0, effs: [], days: [], bestDosage: extractCleanDosage(t) || t.Dosage || 'Std' });
    }
    const row = formLeaderboardMap.get(fn);
    row.trials++;
    if (eff !== null && !isNaN(eff)) row.effs.push(eff);
    if (dur > 0) row.days.push(dur);
  });

  const topBenchmarks = Array.from(formLeaderboardMap.values())
    .filter(r => r.effs.length > 0)
    .map(r => {
      const avgEff = Math.round(mean(r.effs));
      const peakEff = Math.round(Math.max(...r.effs));
      const maxDays = r.days.length ? Math.round(Math.max(...r.days)) : 0;
      return {
        formulation: r.formulation,
        trials: r.trials,
        avgEfficacy: avgEff,
        peakEfficacy: peakEff,
        maxControlDays: maxDays,
        bestDosage: r.bestDosage,
        compositeScore: avgEff * 0.65 + Math.min(maxDays, 60) * 0.6
      };
    })
    .sort((a, b) => b.compositeScore - a.compositeScore)
    .slice(0, 5);

  // 4. Ingredient & Synergy Intelligence across the entire category
  const formWorkflow = runFormulationIntelligenceWorkflow({
    trials: catTrials,
    formulations: catForms,
    ingredients: catIngs,
    activeCategory: cat,
    target
  });

  const selectedIngs = selectedForm
    ? (Array.isArray(selectedForm.Ingredients) && selectedForm.Ingredients.length ? selectedForm.Ingredients : safeJsonParse(selectedForm.IngredientsJSON, []))
    : [];
  const selectedIngNames = new Set(
    (Array.isArray(selectedIngs) ? selectedIngs : []).map(i => String(i.name || i.IngredientName || '').trim().toLowerCase()).filter(Boolean)
  );
  const selectedCostPerL = selectedForm ? calculateFormulationCost(selectedForm, catIngs) : null;
  const selectedSynergy = Array.isArray(selectedIngs) && selectedIngs.length >= 2
    ? analyzeFormulationSynergy(selectedIngs, cat)
    : null;

  // 5. Generate concrete Formula Improvements based on real database winners & chemistry
  const formulaImprovements = [];
  const bestBenchmark = topBenchmarks.find(b => b.formulation.toLowerCase() !== formNameLower);

  const currentAvgEff = directStats.avgEfficacy ?? formStats.avgEfficacy;
  const currentMaxDays = directStats.maxDays ?? formStats.maxDays;

  if (bestBenchmark && currentAvgEff !== null && bestBenchmark.avgEfficacy > currentAvgEff + 5) {
    formulaImprovements.push(
      `Benchmark Gap: "${bestBenchmark.formulation}" (${bestBenchmark.bestDosage}) achieved ${bestBenchmark.avgEfficacy}% avg / ${bestBenchmark.maxControlDays}d across ${bestBenchmark.trials} trial(s), outperforming "${formName}" (${currentAvgEff}% avg / ${currentMaxDays || 0}d).`
    );
  }

  // Recommend missing winning ingredients / adjuvants proven in top formulations
  const missingWinningIngs = (formWorkflow.winningIngredients || [])
    .filter(wi => !selectedIngNames.has(wi.ingredient.toLowerCase()))
    .slice(0, 3);
  if (missingWinningIngs.length > 0) {
    formulaImprovements.push(
      `Add/test proven co-actives or adjuvants from your top-performing ${cat} winners: ${missingWinningIngs.map(w => `${w.ingredient} (${w.successfulFormulations} winning formulas)`).join(', ')}.`
    );
  }

  if (selectedSynergy?.hasAntagonism && selectedSynergy.antagonismAlerts?.length > 0) {
    formulaImprovements.push(
      `Compatibility Alert: ${selectedSynergy.antagonismAlerts.map(a => a.title).join('; ')}. Split or buffer tank-mix sequence.`
    );
  }

  // Dosage optimization from historical dose breakdown
  const doseList = (directStats.doseBreakdown.length ? directStats.doseBreakdown : formStats.doseBreakdown);
  if (doseList.length >= 2) {
    const bestDose = doseList[0];
    formulaImprovements.push(
      `Rate Optimization: Historically, "${formName}" performed best at ${bestDose.dosage} (${bestDose.avgEfficacy}% avg across ${bestDose.trials} plot(s), ${bestDose.avgDays}d residual).`
    );
  }

  if (String(rainWindow).toLowerCase().includes('rain')) {
    formulaImprovements.push(
      `Rainfastness Upgrade: Add an organosilicone or methylated seed oil (MSO) sticker-penetrant (0.5–1.0 ml/L) to protect foliar uptake under ${rainWindow}.`
    );
  }

  if (formulaImprovements.length === 0) {
    formulaImprovements.push(
      `No direct historical performance deficit detected for "${formName}"; validate against "${bestBenchmark?.formulation || 'top category standard'}" in a replicated RCBD trial.`
    );
  }

  // 6. Generate 2 New / Upgraded Candidate Formula Suggestions grounded in inventory + winners
  const newFormulaSuggestions = [];
  const topWinnerForm = bestBenchmark
    ? catForms.find(f => (f.Name || '').toLowerCase() === bestBenchmark.formulation.toLowerCase())
    : null;

  if (selectedForm && missingWinningIngs.length > 0) {
    const baseIngs = (Array.isArray(selectedIngs) ? selectedIngs : []).slice(0, 3).map(i => ({
      name: i.name || i.IngredientName,
      quantity: i.quantity || i.qty || 10,
      unit: i.unit || 'ml'
    }));
    const booster = missingWinningIngs[0];
    const upgradedIngs = [...baseIngs, { name: booster.ingredient, quantity: 5, unit: 'ml' }];
    const estCost = calculateFormulationCost({ Ingredients: upgradedIngs }, catIngs);
    newFormulaSuggestions.push({
      name: `${formName} + ${booster.ingredient} (Upgraded Mix)`,
      rationale: `Combines ${formName}'s base chemistry with ${booster.ingredient}, which appears in ${booster.successfulFormulations} high-performing ${cat} formulations in your database.`,
      ingredients: upgradedIngs,
      predictedEfficacy: Math.min(98, (currentAvgEff ?? targetStats.avgEfficacy ?? 80) + 8),
      predictedDays: Math.min(60, (currentMaxDays ?? targetStats.avgDays ?? 20) + 7),
      estimatedCostPerL: estCost > 0 ? `₹${estCost.toFixed(2)}/L` : 'Check ingredient pricing'
    });
  }

  if (bestBenchmark && bestBenchmark.formulation.toLowerCase() !== formNameLower) {
    const winnerIngs = topWinnerForm
      ? (Array.isArray(topWinnerForm.Ingredients) && topWinnerForm.Ingredients.length ? topWinnerForm.Ingredients : safeJsonParse(topWinnerForm.IngredientsJSON, []))
      : [];
    const secondBooster = missingWinningIngs[1] || formWorkflow.winningIngredients?.[0];
    const hybridName = secondBooster && !String(bestBenchmark.formulation).toLowerCase().includes(secondBooster.ingredient.toLowerCase())
      ? `${bestBenchmark.formulation} + ${secondBooster.ingredient} Synergy`
      : `${bestBenchmark.formulation} Optimized @ ${bestBenchmark.bestDosage}`;
    newFormulaSuggestions.push({
      name: hybridName,
      rationale: `Built on "${bestBenchmark.formulation}" — your #1 historical performer for ${target || cat} (${bestBenchmark.avgEfficacy}% avg, ${bestBenchmark.peakEfficacy}% peak, ${bestBenchmark.maxControlDays}d control across ${bestBenchmark.trials} trials).`,
      ingredients: Array.isArray(winnerIngs) ? winnerIngs.slice(0, 4).map(i => ({
        name: i.name || i.IngredientName,
        quantity: i.quantity || i.qty || 10,
        unit: i.unit || 'ml'
      })) : [],
      predictedEfficacy: Math.min(99, bestBenchmark.peakEfficacy),
      predictedDays: bestBenchmark.maxControlDays || 28,
      estimatedCostPerL: topWinnerForm ? (() => { const c = calculateFormulationCost(topWinnerForm, catIngs); return c > 0 ? `₹${c.toFixed(2)}/L` : 'N/A'; })() : 'N/A'
    });
  }

  // 7. Compute empirical baseline simulation (adjusted for dosage, temperature, rain)
  const rawBaseEff = directStats.avgEfficacy ?? formStats.avgEfficacy ?? targetStats.avgEfficacy ?? (isGrowthCat ? 22 : 78);
  const rawBaseDays = directStats.avgDays ?? formStats.avgDays ?? targetStats.avgDays ?? 21;

  let effAdj = 0;
  let daysAdj = 0;
  const reqDoseNum = parseDosageNumeric(dosage);
  const bestDoseNum = doseList[0] ? parseDosageNumeric(doseList[0].dosage) : null;
  if (reqDoseNum !== null && bestDoseNum !== null && bestDoseNum > 0) {
    const ratio = reqDoseNum / bestDoseNum;
    if (ratio < 0.75) { effAdj -= 8; daysAdj -= 5; }
    else if (ratio > 1.2) { effAdj += 3; daysAdj += 2; }
  }

  const tempNum = parseDosageNumeric(temperature) ?? 28;
  if (tempNum >= 35) { effAdj -= 4; daysAdj -= 3; }
  if (String(rainWindow).includes('Heavy Rain')) { effAdj -= 14; daysAdj -= 6; }
  else if (String(rainWindow).includes('Rain in 2h')) { effAdj -= 7; daysAdj -= 3; }

  const predictedEfficacy = Math.max(5, Math.min(99, Math.round(rawBaseEff + effAdj)));
  const residualDays = Math.max(1, Math.round(rawBaseDays + daysAdj));
  const phytoRisk = (reqDoseNum && bestDoseNum && reqDoseNum > bestDoseNum * 1.4) || tempNum >= 38 ? 'Moderate' : 'Low';
  const cropSafetyScore = phytoRisk === 'Moderate' ? 7.6 : 9.0;

  // Build prompt text summarizing ALL database evidence for Gemini
  const promptContextText = `FULL DATABASE EVIDENCE SCAN (${catTrials.length} total ${cat} trials, ${catForms.length} registered formulations, ${catIngs.length} ingredients):
- Direct "${formName}" + "${target}" trials: ${directStats.count} (Avg Efficacy: ${directStats.avgEfficacy ?? 'N/A'}%, Peak: ${directStats.peakEfficacy ?? 'N/A'}%, Avg Control: ${directStats.avgDays ?? 'N/A'}d, Max: ${directStats.maxDays ?? 'N/A'}d)
- All "${formName}" trials across targets: ${formStats.count} (Avg: ${formStats.avgEfficacy ?? 'N/A'}%, Max Days: ${formStats.maxDays ?? 'N/A'}d, Wet vs Dry: ${formStats.wetAvg ?? 'N/A'}% vs ${formStats.dryAvg ?? 'N/A'}%)
- All "${target}" trials across formulations: ${targetStats.count} (Avg: ${targetStats.avgEfficacy ?? 'N/A'}%, Peak: ${targetStats.peakEfficacy ?? 'N/A'}%)
- Selected Formula Cost: ${selectedCostPerL ? `₹${selectedCostPerL.toFixed(2)}/L` : 'N/A'}
- Top Database Benchmarks for ${target || cat}: ${topBenchmarks.map(b => `${b.formulation} (${b.avgEfficacy}% avg, ${b.peakEfficacy}% peak, ${b.maxControlDays}d, ${b.trials} trials @ ${b.bestDosage})`).join(' | ') || 'None'}
- Winning Ingredients in Category: ${(formWorkflow.winningIngredients || []).slice(0, 6).map(w => `${w.ingredient} (${w.successfulFormulations} wins)`).join(', ') || 'None'}
- Historical Rate Breakdown: ${doseList.slice(0, 4).map(d => `${d.dosage}: ${d.avgEfficacy}% (${d.trials}t)`).join(' | ') || 'N/A'}`;

  return {
    cat,
    formName,
    totalDatabaseTrials: catTrials.length,
    totalFormulationsScanned: catForms.length,
    directStats,
    formStats,
    targetStats,
    topBenchmarks,
    formulaImprovements,
    newFormulaSuggestions,
    selectedCostPerL,
    empiricalPrediction: {
      predictedEfficacy,
      residualDays,
      cropSafetyScore,
      phytotoxicityRisk: phytoRisk,
      knockdownSpeed: predictedEfficacy >= 85 ? 'Fast (24-48h)' : predictedEfficacy >= 65 ? 'Moderate (3-5d)' : 'Slow (7-14d)',
      rainfastness: String(rainWindow).includes('Heavy') ? 'Low (Washoff Risk >20mm)' : 'Moderate (3-4h)',
      scientificSummary: `Computed from ${directStats.count} direct "${formName} + ${target}" trial(s), ${formStats.count} total "${formName}" trial(s), and ${targetStats.count} "${target}" trials across ${catTrials.length} ${cat} records (baseline ${rawBaseEff}% / ${rawBaseDays}d, adjusted for ${dosage}, ${temperature}, ${rainWindow}).`,
      keyRiskFactors: [
        ...(tempNum >= 35 ? [`High temperature (${temperature}) increases evaporation & volatilization risk`] : []),
        ...(String(rainWindow).includes('Rain') ? [`Post-spray rainfall (${rainWindow}) risks foliar wash-off before absorption`] : []),
        ...(directStats.count === 0 ? [`No prior direct trials of "${formName}" specifically on "${target}" — prediction inferred from ${formStats.count} formula + ${targetStats.count} target trials`] : [])
      ],
      agronomicRecommendations: formulaImprovements.slice(0, 3)
    },
    promptContextText
  };
}
