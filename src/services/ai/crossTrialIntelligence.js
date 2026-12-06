// src/services/ai/crossTrialIntelligence.js
// Multi-Dataset Cross-Trial Intelligence Engine
// Answers portfolio-wide research questions across all 500+ trials, formulations, and ingredients.

import { safeJsonParse } from '../../utils/helpers.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays } from '../../utils/trialLifecycle.js';
import { extractCleanDosage } from '../../utils/trialDoctorFixer.js';

/**
 * Computes comprehensive cross-trial intelligence across all trials in a category
 */
export function analyzeCrossTrialPatterns({
  trials = [],
  formulations = [],
  activeCategory = 'herbicide'
}) {
  const cat = (activeCategory || 'herbicide').toLowerCase();
  const catTrials = trials.filter(t => (t.Category || 'herbicide').toLowerCase() === cat);
  const catForms = formulations.filter(f => (f.Category || 'herbicide').toLowerCase() === cat);
  const isGrowthCat = cat === 'nutrition' || cat === 'biostimulant';
  const effThreshold = isGrowthCat ? 15 : 70;

  const targetStats = new Map();
  const formStats = new Map();
  const dosageStats = new Map();
  const locationStats = new Map();
  const incompleteTrials = [];

  catTrials.forEach(t => {
    const tid = String(t.ID || t.id);
    const fname = t.FormulationName || 'Unknown';
    const target = (t.WeedSpecies || t.WeedTarget || t.DiseaseTarget || t.PestTarget || t.NutrientType || t.BiostimulantType || t.Target || '').trim();
    const dose = extractCleanDosage(t);
    const loc = (t.Location || 'Unspecified Station').trim();
    const eff = getTrialCalculatedEfficacy(t, cat);
    const days = Number(t.FinalControlDuration || calculateEffectiveControlDays(t) || 0);
    const obs = safeJsonParse(t.EfficacyDataJSON, []);

    if (!Array.isArray(obs) || obs.length < 2 || eff === null) {
      incompleteTrials.push({
        trialId: tid,
        formulation: fname,
        target: target || 'Unspecified',
        obsCount: Array.isArray(obs) ? obs.length : 0,
        reason: !Array.isArray(obs) || obs.length === 0 ? 'No observations' : obs.length < 2 ? 'Baseline only (<2 obs)' : 'Missing efficacy value'
      });
    }

    if (target) {
      if (!targetStats.has(target)) targetStats.set(target, { target, total: 0, poorCount: 0, effs: [] });
      const ts = targetStats.get(target);
      ts.total++;
      if (eff !== null) {
        ts.effs.push(eff);
        if (eff < effThreshold) ts.poorCount++;
      }
    }

    if (!formStats.has(fname)) formStats.set(fname, { formulation: fname, total: 0, effs: [], daysList: [] });
    const fs = formStats.get(fname);
    fs.total++;
    if (eff !== null) fs.effs.push(eff);
    if (days > 0) fs.daysList.push(days);

    if (dose && dose !== 'Standard Rate') {
      const normDose = dose.toLowerCase().replace(/\s+/g, '');
      if (!dosageStats.has(normDose)) dosageStats.set(normDose, { dosage: dose, count: 0, effs: [] });
      const ds = dosageStats.get(normDose);
      ds.count++;
      if (eff !== null) ds.effs.push(eff);
    }

    if (loc && loc !== 'Unspecified Station') {
      if (!locationStats.has(loc)) locationStats.set(loc, { location: loc, count: 0, effs: [] });
      const ls = locationStats.get(loc);
      ls.count++;
      if (eff !== null) ls.effs.push(eff);
    }
  });

  const stdDev = (arr) => {
    if (arr.length < 2) return 0;
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    const variance = arr.reduce((a, b) => a + (b - mean) ** 2, 0) / (arr.length - 1);
    return Math.round(Math.sqrt(variance) * 10) / 10;
  };

  // 1. Targets repeatedly showing poor control (<70% in >=2 trials)
  const poorControlTargets = Array.from(targetStats.values())
    .filter(t => t.effs.length >= 2 && t.poorCount >= 2)
    .map(t => ({
      target: t.target,
      trials: t.effs.length,
      poorTrials: t.poorCount,
      meanEfficacy: Math.round(t.effs.reduce((a, b) => a + b, 0) / t.effs.length)
    }))
    .sort((a, b) => (b.poorTrials / b.trials) - (a.poorTrials / a.trials) || a.meanEfficacy - b.meanEfficacy)
    .slice(0, 8);

  // 2. Formulations performing inconsistently (SD >= 15 across >= 3 trials)
  const inconsistentFormulations = Array.from(formStats.values())
    .filter(f => f.effs.length >= 3)
    .map(f => ({
      formulation: f.formulation,
      trials: f.effs.length,
      meanEfficacy: Math.round(f.effs.reduce((a, b) => a + b, 0) / f.effs.length),
      minEfficacy: Math.round(Math.min(...f.effs)),
      maxEfficacy: Math.round(Math.max(...f.effs)),
      stdDev: stdDev(f.effs)
    }))
    .filter(f => f.stdDev >= 15)
    .sort((a, b) => b.stdDev - a.stdDev)
    .slice(0, 8);

  // 3. Dosage ranges with sufficient evidence (>= 3 evaluated trials)
  const dosageEvidence = Array.from(dosageStats.values())
    .filter(d => d.effs.length >= 3)
    .map(d => ({
      dosage: d.dosage,
      trials: d.effs.length,
      meanEfficacy: Math.round(d.effs.reduce((a, b) => a + b, 0) / d.effs.length)
    }))
    .sort((a, b) => b.trials - a.trials)
    .slice(0, 10);

  // 4. Ingredients frequent in successful (>= threshold) formulations
  const ingSuccessMap = new Map();
  catForms.forEach(f => {
    const fName = (f.Name || f.FormulationName || '').toLowerCase();
    const fStat = Array.from(formStats.values()).find(s => s.formulation.toLowerCase() === fName);
    if (!fStat || fStat.effs.length === 0) return;
    const meanEff = fStat.effs.reduce((a, b) => a + b, 0) / fStat.effs.length;
    if (meanEff < effThreshold) return;

    const ings = Array.isArray(f.Ingredients) && f.Ingredients.length > 0
      ? f.Ingredients
      : safeJsonParse(f.IngredientsJSON, []);
    if (!Array.isArray(ings)) return;
    ings.forEach(ing => {
      const iName = (ing.name || ing.IngredientName || '').trim();
      if (!iName) return;
      if (!ingSuccessMap.has(iName)) ingSuccessMap.set(iName, { ingredient: iName, successfulFormulations: 0, efficacies: [] });
      const entry = ingSuccessMap.get(iName);
      entry.successfulFormulations++;
      entry.efficacies.push(meanEff);
    });
  });

  const winningIngredients = Array.from(ingSuccessMap.values())
    .map(i => ({
      ingredient: i.ingredient,
      successfulFormulations: i.successfulFormulations,
      avgEfficacy: Math.round(i.efficacies.reduce((a, b) => a + b, 0) / i.efficacies.length)
    }))
    .sort((a, b) => b.successfulFormulations - a.successfulFormulations || b.avgEfficacy - a.avgEfficacy)
    .slice(0, 10);

  // 5. Locations showing different treatment responses
  const locationVariance = Array.from(locationStats.values())
    .filter(l => l.effs.length >= 2)
    .map(l => ({
      location: l.location,
      trials: l.effs.length,
      meanEfficacy: Math.round(l.effs.reduce((a, b) => a + b, 0) / l.effs.length),
      stdDev: stdDev(l.effs)
    }))
    .sort((a, b) => b.trials - a.trials)
    .slice(0, 8);

  // 6. High efficacy (>= 80%) but poor persistence (< 10d)
  const poorPersistenceFormulations = Array.from(formStats.values())
    .filter(f => f.effs.length > 0 && f.daysList.length > 0)
    .map(f => ({
      formulation: f.formulation,
      trials: f.total,
      peakEfficacy: Math.round(Math.max(...f.effs)),
      avgDuration: Math.round(f.daysList.reduce((a, b) => a + b, 0) / f.daysList.length)
    }))
    .filter(f => f.peakEfficacy >= 80 && f.avgDuration < 10)
    .sort((a, b) => b.peakEfficacy - a.peakEfficacy)
    .slice(0, 8);

  return {
    category: cat,
    totalTrialsScanned: catTrials.length,
    poorControlTargets,
    inconsistentFormulations,
    dosageEvidence,
    winningIngredients,
    locationVariance,
    incompleteTrialsCount: incompleteTrials.length,
    incompleteTrialsSample: incompleteTrials.slice(0, 10),
    poorPersistenceFormulations
  };
}
