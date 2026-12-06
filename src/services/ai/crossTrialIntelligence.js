// src/services/ai/crossTrialIntelligence.js
// Stratified Multi-Dataset Cross-Trial Intelligence Engine
// Groups trials into comparable (Formulation + Target + Dosage + Crop) cohorts, pairs efficacy with
// duration on the SAME trial, computes Student's t 95% CIs, and flags confounding limitations.

import { safeJsonParse } from '../../utils/helpers.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays } from '../../utils/trialLifecycle.js';
import { extractCleanDosage } from '../../utils/trialDoctorFixer.js';
import { getStudentTCritical } from '../../utils/statsUtils.js';

function mean(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function stdDev(arr) {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  const variance = arr.reduce((a, b) => a + (b - m) ** 2, 0) / (arr.length - 1);
  return Math.sqrt(variance);
}

/**
 * Computes a Student's t 95% confidence interval for the cohort mean (df = n - 1).
 * Explicitly defines sample size n and population scope.
 */
function computeStudentT95CI(arr, populationLabel = 'evaluated plots in cohort') {
  if (arr.length < 2) return null;
  const n = arr.length;
  const df = n - 1;
  const m = mean(arr);
  const se = stdDev(arr) / Math.sqrt(n);
  const tCrit = getStudentTCritical(0.05, df);
  const margin = tCrit * se;
  return {
    n,
    df,
    tCritical: Math.round(tCrit * 1000) / 1000,
    lower: Math.max(0, Math.round((m - margin) * 10) / 10),
    upper: Math.min(100, Math.round((m + margin) * 10) / 10),
    population: populationLabel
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
  const locationCohortStats = new Map(); // Stratified by location + formulation + target + dosage + crop
  const incompleteTrials = [];
  const pairedPoorPersistenceTrials = [];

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
    const lastObsDaa = (Array.isArray(obs) && obs.length > 0)
      ? Number(obs[obs.length - 1]?.daa ?? obs[obs.length - 1]?.day ?? obs[obs.length - 1]?.DAA ?? 0)
      : 0;
    const assessmentDaa = (!isNaN(lastObsDaa) && lastObsDaa > 0) ? lastObsDaa : 'unspecified';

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

    // Stratified cohort key: formulation + target + dosage + crop + growthStage + assessmentDaa
    const cohortKey = `${fname.toLowerCase()}||${(target || 'unspecified').toLowerCase()}||${normDose}||${crop.toLowerCase()}||${stage.toLowerCase()}||daa_${assessmentDaa}`;
    if (!cohortStats.has(cohortKey)) {
      cohortStats.set(cohortKey, {
        formulation: fname,
        target: target || 'Unspecified',
        dosage: dose,
        crop,
        growthStage: stage,
        assessmentDaa,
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

    // Within-location cohort: location + formulation + target + dosage + crop + growthStage + assessmentDaa
    if (loc && loc !== 'Unspecified Station') {
      const locKey = `${loc.toLowerCase()}||${cohortKey}`;
      if (!locationCohortStats.has(locKey)) {
        locationCohortStats.set(locKey, {
          location: loc,
          cohortKey,
          formulation: fname,
          target: target || 'Unspecified',
          dosage: dose,
          crop,
          growthStage: stage,
          assessmentDaa,
          effs: []
        });
      }
      if (eff !== null) locationCohortStats.get(locKey).effs.push(eff);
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
      ci95: computeStudentT95CI(t.effs, `${t.target} evaluated trials (descriptive across formulations/dosages)`)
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
      ci95: computeStudentT95CI(c.effs, `${c.formulation} on ${c.target} @ ${c.dosage}`),
      confounders: [
        c.locations.size > 1 ? `${c.locations.size} locations` : null,
        c.crops.size > 1 ? `${c.crops.size} crops` : null,
        c.stages.size > 1 ? `${c.stages.size} growth stages` : null
      ].filter(Boolean)
    }))
    .filter(c => c.stdDev >= 15)
    .sort((a, b) => b.stdDev - a.stdDev)
    .slice(0, 8);

  // 3. Stratified dosage evidence: strictly grouped by (formulation + target + dosage + crop + stage + DAA), n >= 3
  const dosageEvidence = Array.from(cohortStats.values())
    .filter(c => c.dosage && c.dosage !== 'Standard Rate' && c.effs.length >= 3)
    .map(c => ({
      formulation: c.formulation,
      target: c.target,
      dosage: c.dosage,
      crop: c.crop,
      growthStage: c.growthStage,
      assessmentDaa: c.assessmentDaa,
      trials: c.effs.length,
      meanEfficacy: Math.round(mean(c.effs)),
      ci95: computeStudentT95CI(c.effs, `${c.formulation} on ${c.target} (${c.crop}, ${c.growthStage}, DAA ${c.assessmentDaa}) @ ${c.dosage}`),
      confounders: [
        c.locations.size > 1 ? `${c.locations.size} locations` : null,
        c.crops.size > 1 ? `${c.crops.size} crops` : null,
        c.stages.size > 1 ? `${c.stages.size} growth stages` : null
      ].filter(Boolean),
      comparisonType: c.locations.size > 1 ? 'Descriptive cohort summary across locations' : 'Single-location comparable cohort'
    }))
    .sort((a, b) => b.trials - a.trials)
    .slice(0, 10);

  // 4. Ingredients co-occurring in successful stratified cohorts (descriptive association only, NOT causal proof)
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
      avgEfficacy: Math.round(mean(i.efficacies)),
      note: 'Co-occurrence association only — not isolated causal proof'
    }))
    .sort((a, b) => b.successfulFormulations - a.successfulFormulations || b.avgEfficacy - a.avgEfficacy)
    .slice(0, 10);

  // 5a. Within-Location Variability: grouped by location + formulation + target + dosage + crop + stage + DAA (n >= 2)
  const locationVariance = Array.from(locationCohortStats.values())
    .filter(l => l.effs.length >= 2)
    .map(l => ({
      variabilityScope: 'Within-Location',
      location: l.location,
      formulation: l.formulation,
      target: l.target,
      dosage: l.dosage,
      crop: l.crop,
      growthStage: l.growthStage,
      assessmentDaa: l.assessmentDaa,
      trials: l.effs.length,
      meanEfficacy: Math.round(mean(l.effs)),
      stdDev: Math.round(stdDev(l.effs) * 10) / 10,
      ci95: computeStudentT95CI(l.effs, `${l.formulation} on ${l.target} (${l.crop}, DAA ${l.assessmentDaa}) @ ${l.location}`)
    }))
    .sort((a, b) => b.trials - a.trials)
    .slice(0, 8);

  // 5b. Between-Location Differences: compare SAME (formulation + target + dosage + crop + stage + DAA) cohort across >= 2 locations
  const byCohortAcrossLocs = new Map();
  Array.from(locationCohortStats.values())
    .filter(l => l.effs.length >= 1)
    .forEach(l => {
      if (!byCohortAcrossLocs.has(l.cohortKey)) byCohortAcrossLocs.set(l.cohortKey, []);
      byCohortAcrossLocs.get(l.cohortKey).push({
        location: l.location,
        n: l.effs.length,
        meanEfficacy: Math.round(mean(l.effs)),
        formulation: l.formulation,
        target: l.target,
        dosage: l.dosage,
        crop: l.crop,
        assessmentDaa: l.assessmentDaa
      });
    });

  const betweenLocationDifferences = Array.from(byCohortAcrossLocs.values())
    .filter(locs => locs.length >= 2)
    .map(locs => {
      const means = locs.map(x => x.meanEfficacy);
      const spread = Math.round(Math.max(...means) - Math.min(...means));
      return {
        variabilityScope: 'Between-Location (Matched Cohort)',
        formulation: locs[0].formulation,
        target: locs[0].target,
        dosage: locs[0].dosage,
        crop: locs[0].crop,
        assessmentDaa: locs[0].assessmentDaa,
        locations: locs.map(x => ({ location: x.location, n: x.n, meanEfficacy: x.meanEfficacy })),
        betweenLocationSpreadPct: spread
      };
    })
    .sort((a, b) => b.betweenLocationSpreadPct - a.betweenLocationSpreadPct)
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
    'Descriptive stratified portfolio aggregation: comparisons across non-randomized trials are subject to confounding by location, crop, growth stage, and assessment timing.',
    '95% confidence intervals use Student\'s t-distribution (df = n - 1); small sample sizes (n < 5) yield wide intervals and limited inferential precision.',
    'Ingredient associations reflect co-occurrence in formulations with >=70% (or >=15% growth) cohort means, not isolated single-ingredient causal proof.'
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
    betweenLocationDifferences,
    incompleteTrialsCount: incompleteTrials.length,
    incompleteTrialsSample: incompleteTrials.slice(0, 10),
    poorPersistenceFormulations,
    limitations
  };
}
