// src/utils/formulationIntelligence.js
// Phase 13: Multi-Category Portfolio Scoring & Confounder Engine
// Deterministic, empirically grounded scoring across all 5 categories:
// herbicide, fungicide, pesticide, nutrition, and biostimulant.

import { safeJsonParse, isControlPlotTrial } from './helpers.js';
import { getObservationPrimaryValue, calculateEfficacy } from './categoryConfig.js';
import { getTrialCalculatedEfficacy, isTrialLinkedToFormulation } from './formulationTrialUtils.js';
import { fitDoseResponse, fitLinearDoseResponse, extractDoseResponseData } from './doseResponseUtils.js';
import { getFormulationCostDetails } from './costUtils.js';
import { extractCleanDosage } from './trialDoctorFixer.js';
import { calculateEffectiveControlDays } from './trialLifecycle.js';

const ALL_CATEGORIES = ['herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant'];

function normalizeCategory(category) {
  const cat = String(category || 'herbicide').trim().toLowerCase();
  return ALL_CATEGORIES.includes(cat) ? cat : 'herbicide';
}

function parseOptionalNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/[^0-9.-]/g, '');
  if (!cleaned) return null;
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Extracts numeric dosage and unit from a trial, normalizing volume/weight expressions.
 */
export function parseTrialDosage(trial, fallbackUnit = 'ml/L') {
  if (!trial) return { numericDosage: null, dosageUnit: fallbackUnit, rawDosage: 'Standard Dose' };
  const raw = String(extractCleanDosage(trial) || trial.Dosage || trial.DosageRate || '').trim();
  const match = raw.match(/(\d+(?:\.\d+)?)\s*(ml\/l|ml\/10l|ml|cc|g\/l|gm\/l|g|gm|l\/ha|kg\/ha|l|kg|ppm)?/i);
  if (!match) {
    return { numericDosage: null, dosageUnit: fallbackUnit, rawDosage: raw || 'Standard Dose' };
  }
  const numericDosage = parseFloat(match[1]);
  const dosageUnit = match[2] ? match[2] : fallbackUnit;
  return {
    numericDosage: Number.isFinite(numericDosage) && numericDosage > 0 ? numericDosage : null,
    dosageUnit,
    rawDosage: raw
  };
}

/**
 * Converts a rate expressed in dosageUnit into L (or kg) factor relative to formulation batch costPerLiter.
 */
export function getDoseToBatchUnitFactor(unit = 'ml/L') {
  const u = String(unit || 'ml/L').trim().toLowerCase();
  if (u === 'l' || u === 'l/ha' || u === 'litre' || u === 'liter' || u === 'kg' || u === 'kg/ha') return 1;
  if (u === 'ml/10l' || u === 'g/10l') return 1 / 10000;
  if (u.startsWith('mg')) return 1 / 1000000;
  if (u.startsWith('ml') || u === 'cc' || u.startsWith('g') || u.startsWith('gm')) return 1 / 1000;
  return 1 / 1000;
}

function normalizeDosageToTargetUnit(numericDosage, fromUnit, targetUnit) {
  if (numericDosage === null || !Number.isFinite(numericDosage) || numericDosage <= 0) return null;
  const fromNorm = String(fromUnit || '').trim().toLowerCase();
  const toNorm = String(targetUnit || '').trim().toLowerCase();
  if (!fromNorm || !toNorm || fromNorm === toNorm) return numericDosage;
  const sprayVolUnits = new Set(['ml/l', 'ml/10l', 'cc/l', 'cc', 'ml', 'l/l', 'l/10l']);
  const sprayWtUnits = new Set(['g/l', 'gm/l', 'g/10l', 'gm/10l', 'mg/l']);
  if ((sprayVolUnits.has(fromNorm) && sprayVolUnits.has(toNorm)) || (sprayWtUnits.has(fromNorm) && sprayWtUnits.has(toNorm))) {
    const fromFactor = getDoseToBatchUnitFactor(fromNorm);
    const toFactor = getDoseToBatchUnitFactor(toNorm);
    if (fromFactor > 0 && toFactor > 0) {
      return Number((numericDosage * (fromFactor / toFactor)).toFixed(4));
    }
  }
  return numericDosage;
}

function parseDaaToken(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const raw = String(val).trim();
  if (!raw) return null;
  if (/^(?:baseline|pre[- ]?(?:spray|treat(?:ment)?|app(?:lication)?)|initial)$/i.test(raw)) {
    return 0;
  }
  const m = raw.match(/^(?:day\s*)?(-?\d+(?:\.\d+)?)\s*(?:d|daa|days?)?(?:\b|\s|$)/i);
  if (m) {
    const num = parseFloat(m[1]);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function resolveObsDaa(obs, trial) {
  if (!obs || typeof obs !== 'object') return 0;
  const direct = parseDaaToken(obs.daa ?? obs.daysAfterApplication ?? obs.DAA ?? obs.daysAfterTreatment ?? obs.stage ?? obs.timepoint);
  if (direct !== null) return direct;
  if (obs.isBaseline === true) return 0;
  const obsDateRaw = obs.observationDate ?? obs.ObservationDate ?? obs.date;
  const appDateRaw = trial?.ApplicationDate ?? trial?.applicationDate ?? trial?.Date ?? trial?.StartDate;
  if (obsDateRaw && appDateRaw) {
    const obsMs = Date.parse(obsDateRaw);
    const appMs = Date.parse(appDateRaw);
    if (Number.isFinite(obsMs) && Number.isFinite(appMs)) {
      return Math.round((obsMs - appMs) / 86400000);
    }
  }
  return 0;
}

function getSortedObservations(trial) {
  const rawSources = [
    trial?.EfficacyDataJSON,
    trial?.ObservationsJSON,
    trial?.observations,
    trial?.Observations
  ];
  let arr = [];
  for (const src of rawSources) {
    if (!src) continue;
    const parsed = Array.isArray(src) ? src : safeJsonParse(src, []);
    const candidate = Array.isArray(parsed)
      ? parsed
      : (parsed && Array.isArray(parsed.observations) ? parsed.observations : []);
    if (candidate.length > 0) {
      arr = candidate;
      break;
    }
  }
  return arr
    .filter(o => o && typeof o === 'object')
    .sort((a, b) => resolveObsDaa(a, trial) - resolveObsDaa(b, trial));
}

function readWeatherSignals(trial, obsList) {
  const wJson = safeJsonParse(trial?.WeatherJSON, {});
  const appJson = safeJsonParse(trial?.ApplicationDataJSON, {});
  const firstObs = obsList[0] || {};

  const temp = parseOptionalNumber(
    wJson?.temp ?? wJson?.temperature ?? appJson?.temp ?? appJson?.temperature ??
    trial?.Temperature ?? trial?.Temp ?? firstObs?.weatherTempAtObs
  );
  const wind = parseOptionalNumber(
    wJson?.wind ?? wJson?.windspeed ?? wJson?.windSpeed ?? appJson?.wind ?? appJson?.windSpeed ??
    trial?.Windspeed ?? trial?.Wind ?? firstObs?.weatherWindAtObs
  );
  const humidity = parseOptionalNumber(
    wJson?.humidity ?? wJson?.rh ?? appJson?.humidity ?? appJson?.rh ??
    trial?.Humidity ?? trial?.RH ?? firstObs?.weatherHumidityAtObs
  );

  const rainRaw = wJson?.rain ?? wJson?.precipitation ?? appJson?.rain ?? trial?.Rain;
  let hasRainRisk = false;
  if (typeof rainRaw === 'boolean') {
    hasRainRisk = rainRaw;
  } else if (typeof rainRaw === 'number') {
    hasRainRisk = rainRaw > 1;
  } else if (typeof rainRaw === 'string') {
    const rLow = rainRaw.trim().toLowerCase();
    if (/(rain|shower|drizzle|storm|wet|heavy)/i.test(rLow) && !/(no rain|dry|none|clear|nil)/i.test(rLow)) {
      hasRainRisk = true;
    } else {
      const rNum = parseFloat(rLow);
      if (Number.isFinite(rNum) && rNum > 1) hasRainRisk = true;
    }
  }

  return { temp, wind, humidity, hasRainRisk };
}

function detectLateGrowthStage(trial, obsList) {
  const stageText = String(
    trial?.WeedGrowthStage || trial?.GrowthStage || trial?.CropStageAtApplication ||
    trial?.PestStage || ''
  ).trim();
  const bbchFromObs = obsList.map(o => parseOptionalNumber(o.bbch ?? o.BBCH)).find(v => v !== null);
  const bbchNum = parseOptionalNumber(trial?.BBCH ?? trial?.bbch ?? stageText.match(/bbch\s*[-:]?\s*(\d+)/i)?.[1]) ?? bbchFromObs;

  if (bbchNum !== null && bbchNum >= 30) {
    return `Late growth stage (BBCH ${bbchNum})`;
  }
  if (/\b(late|mature|maturity|flowering|reproductive|fruiting|adult)\b/i.test(stageText)) {
    return `Late growth stage (${stageText})`;
  }
  return null;
}

/**
 * Evaluates environmental and execution confounders for a trial so poor spray weather
 * or missing untreated controls do not unfairly distort chemistry scoring.
 *
 * @param {Object} trial
 * @param {string} [category='herbicide']
 * @param {Object} [options={}]
 * @returns {{ qualityWeight: number, confounderFlags: string[], qualityGrade: string }}
 */
export function scoreTrialConfounders(trial, category = 'herbicide', options = {}) {
  const cat = normalizeCategory(category);
  if (!trial) {
    return { qualityWeight: 0.2, confounderFlags: ['Missing trial record'], qualityGrade: 'Low' };
  }

  const obsList = getSortedObservations(trial);
  const { temp, wind, humidity, hasRainRisk } = readWeatherSignals(trial, obsList);
  const confounderFlags = [];
  let weight = 1.0;

  if (hasRainRisk) {
    confounderFlags.push('Rain risk at application');
    weight -= 0.30;
  }
  if (wind !== null && wind > 15) {
    confounderFlags.push(`High wind (${wind} km/h > 15)`);
    weight -= 0.20;
  }
  if (temp !== null && temp > 35) {
    confounderFlags.push(`Extreme heat (${temp}°C > 35°C)`);
    weight -= 0.20;
  }
  if (humidity !== null && humidity > 0 && humidity < 35) {
    confounderFlags.push(`Low humidity (${humidity}% < 35%)`);
    weight -= 0.15;
  }

  if (cat === 'herbicide' || cat === 'fungicide' || cat === 'pesticide') {
    const lateStage = detectLateGrowthStage(trial, obsList);
    if (lateStage) {
      confounderFlags.push(lateStage);
      weight -= 0.15;
    }
  }

  let missingControl = false;
  if (options.hasUntreatedControl === false || trial.HasUntreatedControl === false || trial.NoControl === true) {
    missingControl = true;
  } else if (Array.isArray(options.projectTrials) && options.projectTrials.length > 0) {
    const hasCtrl = options.projectTrials.some(pt => isControlPlotTrial(pt));
    if (!hasCtrl) missingControl = true;
  }
  if (missingControl) {
    confounderFlags.push('Missing untreated control');
    weight -= 0.20;
  }

  const qualityWeight = Math.max(0.2, Math.min(1.0, Number(weight.toFixed(2))));
  const qualityGrade = qualityWeight >= 0.85 ? 'High' : qualityWeight >= 0.6 ? 'Moderate' : 'Low';

  return { qualityWeight, confounderFlags, qualityGrade };
}

function getObsControlPct(obs, category, baseVal) {
  if (!obs) return null;
  const isGrowth = category === 'nutrition' || category === 'biostimulant';
  const directKeys = ['controlPct', 'control', 'Control', 'wce', 'WCE', 'dce', 'DCE', 'efficacy', 'Efficacy', 'percentControl', 'PercentControl', 'mortality', 'Mortality'];
  for (const key of directKeys) {
    const v = parseOptionalNumber(obs[key]);
    if (v !== null) return isGrowth ? v : Math.max(0, Math.min(100, v));
  }
  const rawPrimary = getObservationPrimaryValue(category, obs);
  if (rawPrimary !== null && baseVal !== null && baseVal > 0) {
    const calc = calculateEfficacy(category, Number(rawPrimary), baseVal);
    if (calc !== null && Number.isFinite(calc)) {
      return isGrowth ? Number(calc.toFixed(1)) : Math.max(0, Math.min(100, Number(calc.toFixed(1))));
    }
  }
  return null;
}

function extractNutritionTraits(trial, latestObs) {
  const harvest = safeJsonParse(trial?.HarvestDataJSON, {});
  const pickings = Array.isArray(harvest?.pickings) ? harvest.pickings : [];
  const totalYieldFromPickings = pickings.reduce((sum, p) => sum + (parseOptionalNumber(p?.actualMarketableWeight) || 0), 0);

  return {
    spad: parseOptionalNumber(latestObs?.spad ?? latestObs?.chlorophyll ?? latestObs?.spadValue ?? trial?.SPAD),
    plantHeight: parseOptionalNumber(latestObs?.plantHeight ?? latestObs?.height ?? trial?.PlantHeight),
    vigor: parseOptionalNumber(latestObs?.vigorRating ?? latestObs?.visualVigor ?? latestObs?.overallVigor ?? trial?.Vigor),
    biomass: parseOptionalNumber(latestObs?.biomass ?? latestObs?.freshWeight ?? latestObs?.dryWeight ?? trial?.Biomass),
    yield: parseOptionalNumber(trial?.YieldValue ?? harvest?.actualMarketableWeight) ?? (totalYieldFromPickings > 0 ? totalYieldFromPickings : null),
    brix: parseOptionalNumber(latestObs?.brix ?? latestObs?.brixScore ?? harvest?.brixScore ?? trial?.Brix)
  };
}

/**
 * Extracts category-native trial performance metrics across all 5 categories.
 *
 * @param {Object} trial
 * @param {string} [category='herbicide']
 * @param {Object} [options={}]
 * @returns {Object}
 */
export function extractCategoryTrialMetrics(trial, category = 'herbicide', options = {}) {
  const cat = normalizeCategory(category);
  const isGrowthCat = cat === 'nutrition' || cat === 'biostimulant';
  const { numericDosage, dosageUnit, rawDosage } = parseTrialDosage(trial);
  const obsList = getSortedObservations(trial);
  const baseObs = obsList.find(o => o.isBaseline || resolveObsDaa(o, trial) === 0) || obsList[0] || null;
  const latestObs = obsList.length > 0 ? obsList[obsList.length - 1] : null;
  const baseRawVal = baseObs ? parseOptionalNumber(getObservationPrimaryValue(cat, baseObs)) : null;

  const fallbackEff = getTrialCalculatedEfficacy(trial, cat);
  const explicitControlDuration = parseOptionalNumber(trial?.FinalControlDuration ?? trial?.controlDuration ?? trial?.EffectiveControlDays);
  const explicitDaa = parseDaaToken(trial?.daysAfterApplication ?? trial?.DAA ?? trial?.daa);
  const resultTrimmed = String(trial?.Result || '').trim();
  const hasExplicitResult = Boolean(resultTrimmed && !/^(?:pending|baseline|0%?)$/i.test(resultTrimmed));
  const hasExplicitPositiveOutcome = (
    (parseOptionalNumber(trial?.FinalEfficacy) ?? 0) > 0 ||
    (parseOptionalNumber(trial?.Efficacy) ?? 0) > 0 ||
    (parseOptionalNumber(trial?.ControlPct) ?? 0) > 0 ||
    hasExplicitResult
  );
  const hasExplicitZeroPostOutcome = (
    (explicitDaa !== null && explicitDaa > 0) ||
    (explicitControlDuration !== null && explicitControlDuration > 0) ||
    /^poor$/i.test(resultTrimmed)
  );
  const hasPostObs = obsList.some(o => resolveObsDaa(o, trial) > 0 && !o.isBaseline);
  const hasGrowthMetric = isGrowthCat && (
    (parseOptionalNumber(trial?.YieldValue) ?? 0) > 0 ||
    (parseOptionalNumber(trial?.SPAD) ?? 0) > 0 ||
    (parseOptionalNumber(trial?.PlantHeight) ?? 0) > 0 ||
    (parseOptionalNumber(trial?.Biomass) ?? 0) > 0
  );
  const isBaselineOnly = (
    (obsList.length > 0 && !hasPostObs && !hasExplicitPositiveOutcome && !hasGrowthMetric) ||
    (obsList.length === 0 && !hasExplicitPositiveOutcome && !hasExplicitZeroPostOutcome && !hasGrowthMetric)
  );

  const obsEffPoints = obsList
    .filter(o => (o !== baseObs && !o.isBaseline) || resolveObsDaa(o, trial) > 0)
    .map(o => ({
      daa: resolveObsDaa(o, trial),
      eff: getObsControlPct(o, cat, baseRawVal),
      raw: parseOptionalNumber(getObservationPrimaryValue(cat, o))
    }));

  const validEffPoints = obsEffPoints.filter(p => p.eff !== null);

  if (cat === 'herbicide') {
    if (isBaselineOnly) {
      return {
        category: cat,
        numericDosage,
        dosageUnit,
        rawDosage,
        primaryScore: null,
        efficacy: null,
        peakEfficacy: null,
        finalEfficacy: null,
        burndownSpeed: null,
        regrowthSuppression: null,
        isBaselineOnly: true
      };
    }
    const peakEfficacy = validEffPoints.length > 0
      ? Math.max(...validEffPoints.map(p => p.eff))
      : fallbackEff;
    const finalEfficacy = validEffPoints.length > 0
      ? validEffPoints[validEffPoints.length - 1].eff
      : fallbackEff;
    const earlyPoints = validEffPoints.filter(p => p.daa > 0 && p.daa <= 7);
    const burndownSpeed = earlyPoints.length > 0
      ? Math.max(...earlyPoints.map(p => p.eff))
      : (validEffPoints[0]?.eff ?? fallbackEff);
    const regrowthSuppression = (peakEfficacy !== null && finalEfficacy !== null)
      ? Math.max(0, Math.min(100, Number((100 - Math.max(0, peakEfficacy - finalEfficacy)).toFixed(1))))
      : null;

    const primaryScore = finalEfficacy ?? peakEfficacy;
    return {
      category: cat,
      numericDosage,
      dosageUnit,
      rawDosage,
      primaryScore,
      efficacy: primaryScore,
      peakEfficacy,
      finalEfficacy,
      burndownSpeed,
      regrowthSuppression,
      isBaselineOnly: false
    };
  }

  if (cat === 'fungicide') {
    if (isBaselineOnly) {
      return {
        category: cat,
        numericDosage,
        dosageUnit,
        rawDosage,
        primaryScore: null,
        efficacy: null,
        diseaseSeverityReduction: null,
        audpc: null,
        protectivePersistenceDays: null,
        isBaselineOnly: true
      };
    }
    const diseaseSeverityReduction = validEffPoints.length > 0
      ? validEffPoints[validEffPoints.length - 1].eff
      : fallbackEff;

    const sevPts = obsList
      .map(o => ({
        daa: Number(o.daa ?? o.daysAfterApplication ?? 0),
        sev: parseOptionalNumber(o.diseaseSeverity ?? getObservationPrimaryValue('fungicide', o))
      }))
      .filter(p => p.sev !== null);
    let audpc = parseOptionalNumber(latestObs?.AUDPC ?? trial?.AUDPC);
    if (audpc === null && sevPts.length >= 2) {
      let sum = 0;
      for (let i = 0; i < sevPts.length - 1; i++) {
        const dt = Math.max(0, sevPts[i + 1].daa - sevPts[i].daa);
        sum += ((sevPts[i].sev + sevPts[i + 1].sev) / 2) * dt;
      }
      audpc = Number(sum.toFixed(1));
    }

    const persistentPts = validEffPoints.filter(p => p.eff >= 70);
    const protectivePersistenceDays = persistentPts.length > 0
      ? Math.max(...persistentPts.map(p => p.daa))
      : (parseOptionalNumber(trial?.FinalControlDuration) ?? (calculateEffectiveControlDays(trial) || null));

    return {
      category: cat,
      numericDosage,
      dosageUnit,
      rawDosage,
      primaryScore: diseaseSeverityReduction,
      efficacy: diseaseSeverityReduction,
      diseaseSeverityReduction,
      audpc,
      protectivePersistenceDays
    };
  }

  if (cat === 'pesticide') {
    if (isBaselineOnly) {
      return {
        category: cat,
        numericDosage,
        dosageUnit,
        rawDosage,
        primaryScore: null,
        efficacy: null,
        knockdownPct: null,
        peakMortalityPct: null,
        residualControlDays: null,
        isBaselineOnly: true
      };
    }
    const earlyPts = validEffPoints.filter(p => p.daa > 0 && p.daa <= 3);
    const earlyWeekPts = validEffPoints.filter(p => p.daa > 0 && p.daa <= 7);
    const knockdownPct = earlyPts.length > 0
      ? Math.max(...earlyPts.map(p => p.eff))
      : (earlyWeekPts.length > 0 ? earlyWeekPts[0].eff : (validEffPoints[0]?.eff ?? fallbackEff));
    const peakMortalityPct = validEffPoints.length > 0
      ? Math.max(...validEffPoints.map(p => p.eff))
      : fallbackEff;
    const residualPts = validEffPoints.filter(p => p.eff >= 70);
    const residualControlDays = residualPts.length > 0
      ? Math.max(...residualPts.map(p => p.daa))
      : (parseOptionalNumber(trial?.FinalControlDuration) ?? (calculateEffectiveControlDays(trial) || null));

    const primaryScore = peakMortalityPct ?? knockdownPct;
    return {
      category: cat,
      numericDosage,
      dosageUnit,
      rawDosage,
      primaryScore,
      efficacy: primaryScore,
      knockdownPct,
      peakMortalityPct,
      residualControlDays
    };
  }

  // Nutrition & Biostimulant: % gain over untreated check across SPAD, height, vigor, biomass, yield, brix
  const treatedTraits = extractNutritionTraits(trial, latestObs);
  const ctrlTrial = options.controlTrial || null;
  const ctrlObsList = ctrlTrial ? getSortedObservations(ctrlTrial) : [];
  const ctrlLatest = ctrlObsList.length > 0 ? ctrlObsList[ctrlObsList.length - 1] : null;
  const ctrlTraits = ctrlTrial ? extractNutritionTraits(ctrlTrial, ctrlLatest) : {};

  const traitGains = {};
  const gainValues = [];
  ['spad', 'plantHeight', 'vigor', 'biomass', 'yield', 'brix'].forEach(k => {
    const tv = treatedTraits[k];
    const cv = ctrlTraits[k];
    if (tv !== null && cv !== null && cv > 0) {
      const pct = Number((((tv - cv) / cv) * 100).toFixed(1));
      traitGains[`${k}Pct`] = pct;
      gainValues.push(pct);
    }
  });

  let pctGainOverControl = gainValues.length > 0
    ? Number((gainValues.reduce((a, b) => a + b, 0) / gainValues.length).toFixed(1))
    : null;

  if (pctGainOverControl === null && baseRawVal !== null && baseRawVal > 0 && obsEffPoints.length > 0) {
    const latestRaw = obsEffPoints[obsEffPoints.length - 1].raw;
    if (latestRaw !== null) {
      pctGainOverControl = Number((((latestRaw - baseRawVal) / baseRawVal) * 100).toFixed(1));
    }
  }
  if (pctGainOverControl === null && !isBaselineOnly) {
    pctGainOverControl = fallbackEff;
  }

  return {
    category: cat,
    numericDosage,
    dosageUnit,
    rawDosage,
    primaryScore: pctGainOverControl,
    efficacy: pctGainOverControl,
    pctGainOverControl,
    traitGains,
    isBaselineOnly: isBaselineOnly && pctGainOverControl === null
  };
}

function fitMonotoneDoseResponse(dosePoints) {
  if (!Array.isArray(dosePoints) || dosePoints.length < 2) {
    return { ed50: null, ed90: null, fitMethod: 'none' };
  }

  // Group replicated trials by exact dose (quality-weighted mean)
  const byDoseMap = new Map();
  dosePoints.forEach(p => {
    if (!(p.dose > 0) || p.response === null || !Number.isFinite(p.response)) return;
    const key = Number(p.dose.toFixed(4));
    if (!byDoseMap.has(key)) byDoseMap.set(key, { dose: key, wSum: 0, wrSum: 0 });
    const entry = byDoseMap.get(key);
    const w = p.qualityWeight || 1;
    entry.wSum += w;
    entry.wrSum += p.response * w;
  });

  const aggPts = Array.from(byDoseMap.values())
    .map(e => ({ dose: e.dose, response: e.wrSum / e.wSum }))
    .sort((a, b) => a.dose - b.dose);

  if (aggPts.length < 2) {
    return { ed50: null, ed90: null, fitMethod: 'none' };
  }

  const maxDose = aggPts[aggPts.length - 1].dose;
  const minResp = aggPts[0].response;
  const maxResp = aggPts[aggPts.length - 1].response;

  // Try 4PL curve fitting first when 4+ distinct doses exist
  if (aggPts.length >= 4) {
    const fit4 = fitDoseResponse(aggPts);
    if (
      fit4?.success &&
      Number.isFinite(fit4.ed50) &&
      Number.isFinite(fit4.ed90) &&
      fit4.ed50 > 0 &&
      fit4.ed90 > fit4.ed50 &&
      fit4.ed90 <= maxDose * 4 &&
      (fit4.r2 ?? 0) >= 0.65
    ) {
      return {
        ed50: Number(fit4.ed50.toFixed(2)),
        ed90: Number(fit4.ed90.toFixed(2)),
        fitMethod: '4PL'
      };
    }
  }

  // Fallback for 2-3 dose screening designs or local minima: monotone log-dose linear / interpolation
  if (maxResp <= minResp) {
    return { ed50: null, ed90: null, fitMethod: 'none' };
  }

  const solveAtTarget = (targetVal) => {
    // Check if two adjacent points bracket targetVal cleanly
    for (let i = 0; i < aggPts.length - 1; i++) {
      const p1 = aggPts[i];
      const p2 = aggPts[i + 1];
      if ((p1.response <= targetVal && p2.response >= targetVal) || (p1.response === targetVal)) {
        if (Math.abs(p2.response - p1.response) < 1e-6) return p1.dose;
        const frac = (targetVal - p1.response) / (p2.response - p1.response);
        const logDose = Math.log10(p1.dose) + frac * (Math.log10(p2.dose) - Math.log10(p1.dose));
        return Math.pow(10, logDose);
      }
    }
    const lin = fitLinearDoseResponse(aggPts, { transform: 'log' });
    if (lin?.success && lin.parameters?.slope > 0) {
      const estLog = (targetVal - lin.parameters.intercept) / lin.parameters.slope;
      const estDose = Math.pow(10, estLog);
      if (Number.isFinite(estDose) && estDose > 0 && estDose <= maxDose * 4) {
        return estDose;
      }
    }
    return null;
  };

  const ed50Raw = solveAtTarget(50);
  const ed90Raw = solveAtTarget(90);

  return {
    ed50: ed50Raw !== null ? Number(ed50Raw.toFixed(2)) : null,
    ed90: ed90Raw !== null ? Number(ed90Raw.toFixed(2)) : null,
    fitMethod: 'log-linear'
  };
}

function getMedian(nums) {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Analyzes an entire formulation portfolio for a given category, returning
 * quality-weighted efficacy, ED50/ED90, cost metrics, dosage-gap ratio, and 4-quadrant classifications.
 *
 * @param {Object} params
 * @returns {Object} Portfolio analytics and summary
 */
export function analyzeFormulationPortfolio({
  trials = [],
  formulations = [],
  ingredients = [],
  category = 'herbicide',
  targetDosage = 25,
  targetUnit = 'ml/L',
  targetEfficacy = null
} = {}) {
  const cat = normalizeCategory(category);
  const isGrowthCat = cat === 'nutrition' || cat === 'biostimulant';
  const effPassThreshold = targetEfficacy !== null && targetEfficacy !== undefined
    ? Number(targetEfficacy)
    : (isGrowthCat ? 20 : 85);
  const parsedTargetDose = Number(targetDosage) > 0 ? Number(targetDosage) : 25;
  const unitFactor = getDoseToBatchUnitFactor(targetUnit);

  const catAllTrials = (trials || []).filter(t => normalizeCategory(t.Category) === cat);
  const catForms = (formulations || []).filter(f => normalizeCategory(f.Category) === cat);
  const catIngs = (ingredients || []).filter(i => !i.Category || normalizeCategory(i.Category) === cat);

  // Map project controls and project trials
  const projectTrialsMap = new Map();
  const projectControlMap = new Map();
  catAllTrials.forEach(t => {
    const pid = String(t.ProjectID || '__default__');
    if (!projectTrialsMap.has(pid)) projectTrialsMap.set(pid, []);
    projectTrialsMap.get(pid).push(t);
    if (isControlPlotTrial(t) && !projectControlMap.has(pid)) {
      projectControlMap.set(pid, t);
    }
  });

  const nonControlTrials = catAllTrials.filter(t => !isControlPlotTrial(t));

  // Build formulation entries (registered + any unregistered named products found in trials)
  const entriesToAnalyze = catForms.map(f => ({ formulation: f, isRegistered: true }));
  const unmatchedNames = new Set();
  nonControlTrials.forEach(t => {
    const matched = catForms.some(f => isTrialLinkedToFormulation(t, f));
    const tName = String(t.FormulationName || t.Product || '').trim();
    if (!matched && tName && !unmatchedNames.has(tName.toLowerCase())) {
      unmatchedNames.add(tName.toLowerCase());
      entriesToAnalyze.push({
        formulation: { ID: `virtual_${tName}`, Name: tName, Category: cat, IngredientsJSON: '[]' },
        isRegistered: false
      });
    }
  });

  const rawRows = entriesToAnalyze.map(({ formulation, isRegistered }) => {
    const linked = nonControlTrials.filter(t => isTrialLinkedToFormulation(t, formulation));
    const confounderCounts = new Map();
    const trialDetails = [];
    const dosePoints = [];

    let weightedSum = 0;
    let totalWeight = 0;
    let unweightedSum = 0;
    let validEffCount = 0;
    let baselineOnlyTrialsCount = 0;
    let peakEfficacy = null;
    const testedDosages = [];

    linked.forEach(t => {
      const pid = String(t.ProjectID || '__default__');
      const projectTrials = projectTrialsMap.get(pid) || [];
      const controlTrial = projectControlMap.get(pid) || null;
      const conf = scoreTrialConfounders(t, cat, { projectTrials });
      const metrics = extractCategoryTrialMetrics(t, cat, { controlTrial });

      if (metrics.isBaselineOnly) {
        baselineOnlyTrialsCount++;
        trialDetails.push({
          trialId: t.ID || t.id,
          dosage: metrics.rawDosage,
          numericDosage: metrics.numericDosage,
          primaryScore: null,
          isBaselineOnly: true,
          qualityWeight: conf.qualityWeight,
          confounderFlags: conf.confounderFlags
        });
        return;
      }

      conf.confounderFlags.forEach(flag => {
        confounderCounts.set(flag, (confounderCounts.get(flag) || 0) + 1);
      });

      const normalizedDosage = normalizeDosageToTargetUnit(metrics.numericDosage, metrics.dosageUnit, targetUnit);

      if (metrics.primaryScore !== null && Number.isFinite(metrics.primaryScore)) {
        weightedSum += metrics.primaryScore * conf.qualityWeight;
        totalWeight += conf.qualityWeight;
        unweightedSum += metrics.primaryScore;
        validEffCount++;
        if (peakEfficacy === null || metrics.primaryScore > peakEfficacy) {
          peakEfficacy = metrics.primaryScore;
        }

        if (normalizedDosage !== null && normalizedDosage > 0) {
          testedDosages.push(normalizedDosage);
          dosePoints.push({
            dose: normalizedDosage,
            response: metrics.primaryScore,
            qualityWeight: conf.qualityWeight
          });
        }
      } else if (normalizedDosage !== null && normalizedDosage > 0) {
        testedDosages.push(normalizedDosage);
      }

      trialDetails.push({
        trialId: t.ID || t.id,
        dosage: metrics.rawDosage,
        numericDosage: normalizedDosage,
        primaryScore: metrics.primaryScore,
        isBaselineOnly: false,
        qualityWeight: conf.qualityWeight,
        confounderFlags: conf.confounderFlags
      });
    });

    const minTestedDosage = testedDosages.length > 0 ? Number(Math.min(...testedDosages).toFixed(2)) : null;
    const maxTestedDosage = testedDosages.length > 0 ? Number(Math.max(...testedDosages).toFixed(2)) : null;
    const avgTestedDosage = testedDosages.length > 0
      ? Number((testedDosages.reduce((a, b) => a + b, 0) / testedDosages.length).toFixed(2))
      : null;

    const weightedEfficacy = totalWeight > 0 ? Number((weightedSum / totalWeight).toFixed(1)) : null;
    const avgEfficacy = validEffCount > 0 ? Number((unweightedSum / validEffCount).toFixed(1)) : null;
    const avgQualityWeight = trialDetails.length > 0
      ? Number((trialDetails.reduce((s, d) => s + d.qualityWeight, 0) / trialDetails.length).toFixed(2))
      : null;

    // Dose-response via extractDoseResponseData + fitMonotoneDoseResponse
    let ed50 = null;
    let ed90 = null;
    let fitMethod = 'none';
    if (!isGrowthCat) {
      const drExtracted = extractDoseResponseData(linked, formulation.Name, null, null, cat);
      const mergedPoints = dosePoints.length >= drExtracted.length
        ? dosePoints
        : drExtracted.map(d => ({ ...d, qualityWeight: 1 }));
      const drFit = fitMonotoneDoseResponse(mergedPoints);
      ed50 = drFit.ed50;
      ed90 = drFit.ed90;
      fitMethod = drFit.fitMethod;
    }

    // Efficacy near target dosage (within +-25%)
    const nearTargetPts = trialDetails.filter(
      d => d.numericDosage !== null &&
        Math.abs(d.numericDosage - parsedTargetDose) / parsedTargetDose <= 0.25 &&
        d.primaryScore !== null
    );
    const efficacyAtTargetDose = nearTargetPts.length > 0
      ? Number((nearTargetPts.reduce((s, d) => s + d.primaryScore * d.qualityWeight, 0) /
          nearTargetPts.reduce((s, d) => s + d.qualityWeight, 0)).toFixed(1))
      : null;

    const costDetails = getFormulationCostDetails(formulation, catIngs);
    const costPerLiter = costDetails.costPerUnit || 0;
    const costAtTargetDose = costPerLiter > 0
      ? Number((costPerLiter * parsedTargetDose * unitFactor).toFixed(2))
      : 0;
    const costAtEd90 = (costPerLiter > 0 && ed90 !== null)
      ? Number((costPerLiter * ed90 * unitFactor).toFixed(2))
      : null;
    const dosageGapRatio = ed90 !== null
      ? Number((ed90 / parsedTargetDose).toFixed(2))
      : null;

    const distinctDoses = new Set(dosePoints.map(p => Number(p.dose.toFixed(4)))).size;
    const n = validEffCount;
    const totalLinkedTrials = linked.length;
    const pendingEvaluation = validEffCount === 0 && baselineOnlyTrialsCount > 0;
    const confidence = (n >= 5 && (distinctDoses >= 3 || n >= 6))
      ? 'High'
      : n >= 3
      ? 'Medium'
      : 'Low';

    const parsedIngs = Array.isArray(formulation.Ingredients) && formulation.Ingredients.length
      ? formulation.Ingredients
      : safeJsonParse(formulation.IngredientsJSON, []);

    return {
      formulationId: formulation.ID || formulation.id,
      formulationName: formulation.Name,
      code: formulation.Code || '',
      category: cat,
      isRegistered,
      ingredients: Array.isArray(parsedIngs) ? parsedIngs : [],
      sampleSize: n,
      n,
      totalLinkedTrials,
      baselineOnlyTrialsCount,
      pendingEvaluation,
      distinctDoses,
      confidence,
      weightedEfficacy,
      avgEfficacy,
      peakEfficacy,
      efficacyAtTargetDose,
      minTestedDosage,
      maxTestedDosage,
      avgTestedDosage,
      avgQualityWeight,
      confounderFlags: Array.from(confounderCounts.keys()),
      ed50,
      ed90,
      fitMethod,
      dosageGapRatio,
      costPerLiter,
      costUnitLabel: costDetails.unitLabel || '/ L',
      costAtTargetDose,
      costAtEd90,
      unpricedIngredientsCount: costDetails.unpricedIngredients?.length || 0,
      trialDetails
    };
  });

  // Determine median costPerLiter across priced formulations to benchmark 'cost_heavy'
  const pricedCosts = rawRows.map(r => r.costPerLiter).filter(c => c > 0);
  const medianCostPerLiter = getMedian(pricedCosts);
  const costHeavyThreshold = medianCostPerLiter > 0 ? medianCostPerLiter * 1.25 : Infinity;

  const formulationsRanked = rawRows.map(row => {
    let quadrant;
    const evalEff = row.weightedEfficacy;
    const peakOrWeighted = row.peakEfficacy ?? evalEff;
    const hasHighPeak = peakOrWeighted !== null && peakOrWeighted >= effPassThreshold;
    const hasStrongMean = evalEff !== null && evalEff >= effPassThreshold;
    const displayedDose = row.avgTestedDosage ?? row.minTestedDosage;
    const testedAboveTarget = row.ed90 === null &&
      displayedDose !== null &&
      displayedDose > parsedTargetDose;
    const hasDosageGap = row.dosageGapRatio !== null
      ? row.dosageGapRatio > 1.15
      : (testedAboveTarget && hasHighPeak) || (
          !hasStrongMean &&
          hasHighPeak &&
          row.efficacyAtTargetDose !== null &&
          row.efficacyAtTargetDose < effPassThreshold
        );
    const isCostHeavy = row.costPerLiter > 0 && row.costPerLiter > costHeavyThreshold;

    if (row.pendingEvaluation) {
      quadrant = 'pending';
    } else if (row.n === 0 || evalEff === null) {
      quadrant = 'underperforming';
    } else if (hasDosageGap && hasHighPeak) {
      quadrant = 'dosage_gap';
    } else if (hasStrongMean && isCostHeavy) {
      quadrant = 'cost_heavy';
    } else if (hasStrongMean || (row.efficacyAtTargetDose !== null && row.efficacyAtTargetDose >= effPassThreshold)) {
      quadrant = 'star';
    } else {
      quadrant = 'underperforming';
    }

    return { ...row, quadrant };
  }).sort((a, b) => {
    const qOrder = { star: 0, dosage_gap: 1, cost_heavy: 2, underperforming: 3, pending: 4 };
    if (qOrder[a.quadrant] !== qOrder[b.quadrant]) return qOrder[a.quadrant] - qOrder[b.quadrant];
    const aValidated = a.n >= 3 ? 1 : 0;
    const bValidated = b.n >= 3 ? 1 : 0;
    if (aValidated !== bValidated) return bValidated - aValidated;
    return (b.weightedEfficacy ?? -1) - (a.weightedEfficacy ?? -1) || b.n - a.n;
  });

  const quadrantCounts = {
    star: formulationsRanked.filter(f => f.quadrant === 'star').length,
    dosage_gap: formulationsRanked.filter(f => f.quadrant === 'dosage_gap').length,
    cost_heavy: formulationsRanked.filter(f => f.quadrant === 'cost_heavy').length,
    underperforming: formulationsRanked.filter(f => f.quadrant === 'underperforming').length
  };
  const pendingEvaluationCount = formulationsRanked.filter(f => f.quadrant === 'pending').length;

  const targetDoseCosts = formulationsRanked.map(f => f.costAtTargetDose).filter(c => c > 0);
  const avgCostAtTargetDose = targetDoseCosts.length > 0
    ? Number((targetDoseCosts.reduce((a, b) => a + b, 0) / targetDoseCosts.length).toFixed(2))
    : 0;

  return {
    category: cat,
    targetDosage: parsedTargetDose,
    targetUnit,
    targetEfficacy: effPassThreshold,
    medianCostPerLiter: Number(medianCostPerLiter.toFixed(2)),
    avgCostAtTargetDose,
    totalFormulations: formulationsRanked.length,
    totalTrialsEvaluated: nonControlTrials.length,
    quadrantCounts,
    pendingEvaluationCount,
    formulations: formulationsRanked
  };
}
