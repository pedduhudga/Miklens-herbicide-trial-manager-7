// src/services/ai/crossTrialIntelligence.js
// Stratified Multi-Dataset Cross-Trial Intelligence Engine
// Groups trials into comparable (Formulation + Target + Dosage) cohorts, pairs efficacy with
// duration on the SAME trial, computes 95% confidence intervals, and flags confounding limitations.

import { safeJsonParse } from '../../utils/helpers.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays } from '../../utils/trialLifecycle.js';
import { extractCleanDosage } from '../../utils/trialDoctorFixer.js';

function mean(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function stdDev(arr) {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  const variance = arr.reduce((a, b) => a + (b - m) ** 2, 0) / (arr.length - 1);
  return Math.sqrt(variance);
}

function compute95CI(arr) {
  if (arr.length < 2) return null;
  const m = mean(arr);
  const se = stdDev(arr) / Math.sqrt(arr.length);
  const margin = 1.96 * se;
  return {
    lower: Math.max(0, Math.round((m - margin) * 10) / 10),
    upper: Math.min(100, Math.round((m + margin) * 10) / 10)
  };
}

/**
 * Computes stratified cross-trial intelligence across all trials in a category.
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
  const cohortStats = new Map(); // Stratified by formulation + target + dosage
  const dosageStats = new Map();
  const locationStats = new Map();
  const incompleteTrials = [];
  const pairedPoorPersistenceTrials = []; // Paired SAME-TRIAL peak >=80% & duration <10d

  catTrials.forEach(t => {
    const tid = String(t.ID || t.id);
    const fname = t.FormulationName || 'Unknown';
    const target = (t.WeedSpecies || t.WeedTarget || t.DiseaseTarget || t.PestTarget || t.NutrientType || t.BiostimulantType || t.Target || '').trim();
    const dose = extractCleanDosage(t);
    const normDose = (dose || 'unspecified').toLowerCase().replace(/\s+/g, '');
    const loc = (t.Location || 'Unspecified Station').trim();
    const crop = (t.Crop || 'Unspecified').trim();
    const stage = (t.WeedGrowthStage || t.GrowthStage || 'Unspecified').trim();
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

    // Paired SAME-TRIAL check: high peak efficacy (>=80%) yet short persistence (1..9d)
    if (eff !== null && eff >= 80 && days > 0 && days < 10) {
      pairedPoorPersistenceTrials.push({
        trialId: tid,
        formulation: fname,
        target: target || 'Unspecified',
        dosage: dose,
        efficacy: Math.round(eff),
        duration: days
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

    // Stratified cohort key: formulation + target + dosage
    const cohortKey = `${fname.toLowerCase()}||${(target || 'unspecified').toLowerCase()}||${normDose}`;
    if (!cohortStats.has(cohortKey)) {
      cohortStats.set(cohortKey, {
        formulation: fname,
        target: target || 'Unspecified',
        dosage: dose,
        locations: new Set(),
        crops: new Set(),
        stages: new Set(),
        effs: [],
        pairedPairs: []
      });
    }
    const cs = cohortStats.get(cohortKey);
    cs.locations.add(loc);
    cs.crops.add(crop);
    cs.stages.add(stage);
    if (eff !== null) {
      cs.effs.push(eff);
      if (days > 0) cs.pairedPairs.push({ eff, days, trialId: tid });
    }

    if (dose && dose !== 'Standard Rate') {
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

  // 1. Targets repeatedly showing poor control (<threshold in >=2 trials)
  const poorControlTargets = Array.from(targetStats.values())
    .filter(t => t.effs.length >= 2 && t.poorCount >= 2)
    .map(t => ({
      target: t.target,
      trials: t.effs.length,
      poorTrials: t.poorCount,
      meanEfficacy: Math.round(mean(t.effs)),
      ci95: compute95CI(t.effs)
    }))
    .sort((a, b) => (b.poorTrials / b.trials) - (a.poorTrials / a.trials) || a.meanEfficacy - b.meanEfficacy)
    .slice(0, 8);

  // 2. Stratified inconsistent cohorts (same formulation + target + dosage with SD >= 15 across >= 3 trials)
  const inconsistentFormulations = Array.from(cohortStats.values())
    .filter(c => c.effs.length >= 3)
    .map(c => ({
      formulation: c.formulation,
      target: c.target,
      dosage: c.dosage,
      trials: c.effs.length,
      meanEfficacy: Math.round(mean(c.effs)),
      minEfficacy: Math.round(Math.min(...c.effs)),
      maxEfficacy: Math.round(Math.max(...c.effs)),
      stdDev: Math.round(stdDev(c.effs) * 10) / 10,
      ci95: compute95CI(c.effs),
      confounders: [
        c.locations.size > 1 ? `${c.locations.size} locations` : null,
        c.stages.size > 1 ? `${c.stages.size} growth stages` : null
      ].filter(Boolean)
    }))
    .filter(c => c.stdDev >= 15)
    .sort((a, b) => b.stdDev - a.stdDev)
    .slice(0, 8);

  // 3. Dosage ranges with sufficient evidence (>= 3 evaluated trials)
  const dosageEvidence = Array.from(dosageStats.values())
    .filter(d => d.effs.length >= 3)
    .map(d => ({
      dosage: d.dosage,
      trials: d.effs.length,
      meanEfficacy: Math.round(mean(d.effs)),
      ci95: compute95CI(d.effs)
    }))
    .sort((a, b) => b.trials - a.trials)
    .slice(0, 10);

  // 4. Ingredients occurring in stratified successful cohorts (mean >= threshold)
  const ingSuccessMap = new Map();
  const successfulFormNames = new Set(
    Array.from(cohortStats.values())
      .filter(c => c.effs.length >= 1 && mean(c.effs) >= effThreshold)
      .map(c => c.formulation.toLowerCase())
  );

  catForms.forEach(f => {
    const fName = (f.Name || f.FormulationName || '').toLowerCase();
    if (!successfulFormNames.has(fName)) return;
    const matchingCohorts = Array.from(cohortStats.values()).filter(c => c.formulation.toLowerCase() === fName && mean(c.effs) >= effThreshold);
    const cohortMean = matchingCohorts.length ? mean(matchingCohorts.flatMap(c => c.effs)) : 0;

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
      entry.efficacies.push(cohortMean);
    });
  });

  const winningIngredients = Array.from(ingSuccessMap.values())
    .map(i => ({
      ingredient: i.ingredient,
      successfulFormulations: i.successfulFormulations,
      avgEfficacy: Math.round(mean(i.efficacies))
    }))
    .sort((a, b) => b.successfulFormulations - a.successfulFormulations || b.avgEfficacy - a.avgEfficacy)
    .slice(0, 10);

  // 5. Locations showing different treatment responses
  const locationVariance = Array.from(locationStats.values())
    .filter(l => l.effs.length >= 2)
    .map(l => ({
      location: l.location,
      trials: l.effs.length,
      meanEfficacy: Math.round(mean(l.effs)),
      stdDev: Math.round(stdDev(l.effs) * 10) / 10,
      ci95: compute95CI(l.effs)
    }))
    .sort((a, b) => b.trials - a.trials)
    .slice(0, 8);

  // 6. Paired high-efficacy (>=80%) but poor-persistence (<10d) aggregated from SAME-TRIAL pairs
  const poorPersistMap = new Map();
  pairedPoorPersistenceTrials.forEach(pt => {
    if (!poorPersistMap.has(pt.formulation)) {
      poorPersistMap.set(pt.formulation, { formulation: pt.formulation, trials: 0, effs: [], durations: [], sampleTrialIds: [] });
    }
    const p = poorPersistMap.get(pt.formulation);
    p.trials++;
    p.effs.push(pt.efficacy);
    p.durations.push(pt.duration);
    p.sampleTrialIds.push(pt.trialId);
  });

  const poorPersistenceFormulations = Array.from(poorPersistMap.values())
    .map(p => ({
      formulation: p.formulation,
      trials: p.trials,
      peakEfficacy: Math.round(Math.max(...p.effs)),
      avgDuration: Math.round(mean(p.durations)),
      sampleTrialIds: p.sampleTrialIds.slice(0, 3)
    }))
    .sort((a, b) => b.peakEfficacy - a.peakEfficacy)
    .slice(0, 8);

  const limitations = [
    'Observational portfolio aggregation: unless trials share the same RCBD/CRD study, differences across locations, crops, and growth stages act as potential confounders.',
    'Ingredient association reflects co-occurrence in successful formulations, not isolated single-ingredient causal proof.'
  ];
  if (incompleteTrials.length > 0) {
    limitations.push(`${incompleteTrials.length} trial(s) had <2 observations or missing final efficacy and were excluded from efficacy means.`);
  }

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
    poorPersistenceFormulations,
    limitations
  };
}
