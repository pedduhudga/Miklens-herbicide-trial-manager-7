import { safeJsonParse } from './helpers.js';
import { getCategoryConfig, getObservationPrimaryValue, calculateEfficacy } from './categoryConfig.js';
import { validateEfficacyData } from './analysisUtils.js';
import { calculateEffectiveControlDays } from './trialLifecycle.js';
import { getUserIdentifiers } from './permissions.js';

/**
 * Accurately extracts or calculates efficacy % for a trial in any category.
 * Grounded in EfficacyDataJSON (comparing latest to baseline via category rules) or trial.Result.
 *
 * @param {Object} trial - Trial record
 * @param {string} category - Active category (e.g. 'herbicide', 'fungicide')
 * @returns {number|null} Efficacy percentage (0 - 100) or null if insufficient data
 */
export function getTrialCalculatedEfficacy(trial, category = 'herbicide') {
  if (!trial) return null;

  // 1. Direct explicit numeric efficacy field if already populated
  if (trial.FinalEfficacy !== undefined && trial.FinalEfficacy !== null && !isNaN(Number(trial.FinalEfficacy)) && Number(trial.FinalEfficacy) > 0) {
    return Math.round(Number(trial.FinalEfficacy));
  }
  if (trial.Efficacy !== undefined && trial.Efficacy !== null && !isNaN(Number(trial.Efficacy)) && Number(trial.Efficacy) > 0) {
    return Math.round(Number(trial.Efficacy));
  }

  // 2. Derive dynamically from EfficacyDataJSON
  const parsedEffData = safeJsonParse(trial.EfficacyDataJSON, []);
  const rawEffData = Array.isArray(parsedEffData) ? parsedEffData : (parsedEffData && Array.isArray(parsedEffData.observations) ? parsedEffData.observations : []);
  if (Array.isArray(rawEffData) && rawEffData.length > 0) {
    const sorted = [...rawEffData].sort((a, b) => Number(a.daa ?? 0) - Number(b.daa ?? 0));
    const baseObs = sorted.find(o => o.isBaseline || Number(o.daa) === 0) || sorted[0];
    const latestObs = sorted[sorted.length - 1];

    if (baseObs && latestObs && latestObs !== baseObs) {
      const getVal = (obs) => {
        const v = getObservationPrimaryValue(category, obs);
        if (v !== null && v !== undefined && !isNaN(Number(v))) return Number(v);
        if (obs.weedCover !== undefined && !isNaN(Number(obs.weedCover))) return Number(obs.weedCover);
        if (obs.weedCoverage !== undefined && !isNaN(Number(obs.weedCoverage))) return Number(obs.weedCoverage);
        if (obs.diseaseSeverity !== undefined && !isNaN(Number(obs.diseaseSeverity))) return Number(obs.diseaseSeverity);
        if (obs.pestCount !== undefined && !isNaN(Number(obs.pestCount))) return Number(obs.pestCount);
        if (obs.visualVigor !== undefined && !isNaN(Number(obs.visualVigor))) return Number(obs.visualVigor);
        if (obs.overallVigor !== undefined && !isNaN(Number(obs.overallVigor))) return Number(obs.overallVigor);
        return null;
      };

      const baseVal = getVal(baseObs);
      const latestVal = getVal(latestObs);
      if (baseVal !== null && latestVal !== null && baseVal > 0) {
        const calculated = calculateEfficacy(category, latestVal, baseVal);
        if (calculated !== null && !isNaN(calculated)) {
          return Math.round(Math.min(100, Math.max(0, calculated)));
        }
      }
    }

    // Direct control/efficacy metric embedded in observation
    for (let i = sorted.length - 1; i >= 0; i--) {
      const o = sorted[i];
      if (o.controlPct !== undefined && o.controlPct !== null && !isNaN(Number(o.controlPct))) {
        return Math.round(Number(o.controlPct));
      }
      if (o.control !== undefined && o.control !== null && !isNaN(Number(o.control))) {
        return Math.round(Number(o.control));
      }
      if (o.Control !== undefined && o.Control !== null && !isNaN(Number(o.Control))) {
        return Math.round(Number(o.Control));
      }
      if (o.wce !== undefined && o.wce !== null && !isNaN(Number(o.wce))) {
        return Math.round(Number(o.wce));
      }
      if (o.efficacy !== undefined && o.efficacy !== null && !isNaN(Number(o.efficacy))) {
        return Math.round(Number(o.efficacy));
      }
      if (o.Efficacy !== undefined && o.Efficacy !== null && !isNaN(Number(o.Efficacy))) {
        return Math.round(Number(o.Efficacy));
      }
      if (o.percentControl !== undefined && o.percentControl !== null && !isNaN(Number(o.percentControl))) {
        return Math.round(Number(o.percentControl));
      }
      if (o.PercentControl !== undefined && o.PercentControl !== null && !isNaN(Number(o.PercentControl))) {
        return Math.round(Number(o.PercentControl));
      }
      if (o.mortality !== undefined && o.mortality !== null && !isNaN(Number(o.mortality))) {
        return Math.round(Number(o.mortality));
      }
      if (o.Mortality !== undefined && o.Mortality !== null && !isNaN(Number(o.Mortality))) {
        return Math.round(Number(o.Mortality));
      }
    }
  }

  // 3. Fallback to qualitative Result assessment
  const res = (trial.Result || '').trim().toLowerCase();
  if (res === 'excellent') return 90;
  if (res === 'good') return 75;
  if (res === 'fair') return 55;
  if (res === 'poor') return 25;

  return null;
}

/**
 * Accurately extracts the target species (weed, disease, pest, crop) for any trial.
 *
 * @param {Object} trial - Trial record
 * @param {string} category - Active category
 * @returns {string} Clean target species name
 */
export function getTrialTargetSpecies(trial, category = 'herbicide') {
  if (!trial) return 'General';
  const cConf = getCategoryConfig(category);
  const targetKey = cConf?.targetField || 'WeedSpecies';

  const val = trial[targetKey] || trial.WeedSpecies || trial.TargetWeed || trial.TargetWeeds || trial.DiseaseTarget || trial.PestTarget || trial.CropTarget || trial.Crop;
  if (!val || typeof val !== 'string') return 'General';
  const clean = val.trim();
  return clean || 'General';
}

/**
 * Robustly matches whether a trial is associated with a formulation.
 * Supports legacy trials as-is, while upgrading matching for new trials with codes,
 * dosages (e.g. "CL-5 @ 2.5 ml/L", "CL-5 - 40ml"), and ID references.
 *
 * @param {Object} trial - Trial record
 * @param {Object} formulation - Formulation object
 * @returns {boolean} True if linked
 */
export function isTrialLinkedToFormulation(arg1, arg2) {
  if (!arg1 || !arg2) return false;

  // Flexible argument order: detect whether (trial, formulation) or (formulation, trial) was passed
  let trial = arg1;
  let formulation = arg2;
  if (
    (arg1.Ingredients || (arg1.Code && !arg1.FormulationID && !arg1.FormulationName)) &&
    (arg2.FormulationID !== undefined || arg2.FormulationName !== undefined || arg2.WeedSpecies !== undefined || arg2.TargetWeed !== undefined || arg2.PlotSize !== undefined || arg2.EfficacyDataJSON !== undefined)
  ) {
    trial = arg2;
    formulation = arg1;
  }

  const fId = String(formulation.ID || formulation.id || '').trim().toLowerCase();
  const fName = String(formulation.Name || formulation.name || '').trim().toLowerCase();
  const fCode = String(formulation.Code || formulation.code || '').trim().toLowerCase();

  const tFormId = String(trial.FormulationID || trial.formulationId || '').trim().toLowerCase();
  // 1. Direct ID match (handles both internal ID and formulation Code)
  if (tFormId) {
    if (fId && tFormId === fId) return true;
    if (fCode && tFormId === fCode) return true;
    if (fName && tFormId === fName) return true;
  }

  const tFormName = String(trial.FormulationName || trial.formulationName || trial.Product || '').trim().toLowerCase();
  if (!tFormName) return false;

  // 2. Direct Name or Code match
  if (fName && tFormName === fName) return true;
  if (fCode && tFormName === fCode) return true;

  // 3. Handle dosage, test suffix or project tags:
  // e.g. "CL-5 @ 2.5 ml/L", "CL-5 - 30ml", "CL-5(Trial 1)", "CL-5/Plot 2", "CL-5 (F-HER-01)"
  if (fName) {
    if (
      tFormName.startsWith(fName + ' ') ||
      tFormName.startsWith(fName + '@') ||
      tFormName.startsWith(fName + '-') ||
      tFormName.startsWith(fName + '/') ||
      tFormName.startsWith(`${fName}(`) ||
      tFormName.includes(` ${fName} `) ||
      tFormName.includes(`(${fName})`) ||
      tFormName.endsWith(` ${fName}`)
    ) {
      return true;
    }
  }

  // 4. Code within trial name
  if (fCode && (
    tFormName.startsWith(fCode + ' ') ||
    tFormName.startsWith(fCode + '@') ||
    tFormName.includes(` ${fCode} `) ||
    tFormName.includes(`(${fCode})`) ||
    tFormName.endsWith(` ${fCode}`)
  )) {
    return true;
  }

  // 5. Normalized alphanumeric match for punctuation variations (e.g. "CL-5" vs "CL 5", "NPK 19-19-19" vs "NPK 19:19:19")
  const normFName = fName.replace(/[^a-z0-9]/g, '');
  const normTName = tFormName.replace(/[^a-z0-9]/g, '');
  if (normFName && normTName && normFName.length >= 3) {
    if (normTName === normFName || normTName.startsWith(normFName)) {
      return true;
    }
  }

  return false;
}

/**
 * Computes consolidated, highly accurate trial performance analytics for a formulation.
 *
 * @param {Object} formulation - Formulation record
 * @param {Array} allTrials - All trials in state
 * @param {Array} allProjects - All projects in state
 * @param {string} category - Active category
 * @returns {Object} Comprehensive stats object
 */
export function getFormulationTrialStats(formulation, allTrials = [], allProjects = [], category = 'herbicide') {
  if (!formulation) {
    return {
      linkedTrials: [],
      total: 0,
      microplotCount: 0,
      fieldCount: 0,
      finalizedCount: 0,
      activeCount: 0,
      winCount: 0,
      winRate: 0,
      avgEfficacy: null,
      peakEfficacy: null,
      avgCtrlDays: null,
      targetMap: {},
      dosageMap: {}
    };
  }

  // Filter linked trials matching category and formulation
  const linkedTrials = (allTrials || []).filter(t => {
    const trialCat = (t.Category || 'herbicide').toLowerCase();
    if (trialCat !== category.toLowerCase()) return false;
    return isTrialLinkedToFormulation(t, formulation);
  });

  const projectMap = new Map();
  (allProjects || []).forEach(p => projectMap.set(String(p.ID || p.id), p));

  let microplotCount = 0;
  let fieldCount = 0;
  let finalizedCount = 0;
  let winCount = 0;
  const efficacies = [];
  const ctrlDaysList = [];
  const targetMap = {};
  const dosageMap = {};

  linkedTrials.forEach(t => {
    const proj = projectMap.get(String(t.ProjectID));
    const isField = (proj && proj.Design === 'LargeScale') || t.Design === 'LargeScale' || t.ProjectDesign === 'LargeScale';

    if (isField) {
      fieldCount++;
    } else {
      microplotCount++;
    }

    const isFinalized = t.IsCompleted === true || t.IsCompleted === 'true' || t.ControlFinalized === true || t.Status === 'Finalized';
    if (isFinalized) finalizedCount++;

    // Calculated Efficacy %
    const eff = getTrialCalculatedEfficacy(t, category);
    if (eff !== null && !isNaN(eff) && eff > 0) {
      efficacies.push(eff);
    }

    // Rating & Win count (Category-aware scientific standard: >= 15% vigor for nutrition/biostimulant, >= 70% control otherwise)
    const r = (t.Result || '').trim().toLowerCase();
    const isPositiveCat = category === 'nutrition' || category === 'biostimulant';
    const winThreshold = isPositiveCat ? 15 : 70;
    const isWin = (r === 'excellent' || r === 'good') || (eff !== null && eff >= winThreshold);
    if (isWin) {
      winCount++;
    }

    // Control / Monitoring Duration: nutrition & biostimulant track elapsed monitoring days; protection categories track effective control days
    let ctrlDays = null;
    if (t.FinalControlDuration) {
      const days = parseInt(t.FinalControlDuration, 10);
      if (!isNaN(days) && days > 0) ctrlDays = days;
    }
    if (ctrlDays === null && isPositiveCat) {
      if (t.Date) {
        const days = Math.max(0, Math.round((new Date() - new Date(t.Date)) / 86400000));
        if (days > 0) ctrlDays = days;
      }
    } else if (ctrlDays === null) {
      // Calculate effective days based on sustained efficacy (WCE >= 70% before regrowth breakdown)
      const effDays = calculateEffectiveControlDays(t);
      if (effDays > 0) ctrlDays = effDays;
    }
    if (ctrlDays === null && isFinalized && t.Date && t.FinalizationDate) {
      const days = Math.max(0, Math.round((new Date(t.FinalizationDate) - new Date(t.Date)) / 86400000));
      if (days > 0) ctrlDays = days;
    }
    if (ctrlDays !== null && ctrlDays > 0) {
      ctrlDaysList.push(ctrlDays);
    }

    // Target breakdown
    const tgt = getTrialTargetSpecies(t, category);
    if (!targetMap[tgt]) {
      targetMap[tgt] = { target: tgt, count: 0, wins: 0, effs: [] };
    }
    targetMap[tgt].count++;
    if (r === 'excellent' || r === 'good') targetMap[tgt].wins++;
    if (eff !== null && !isNaN(eff)) targetMap[tgt].effs.push(eff);

    // Dosage breakdown
    const dose = String(t.Dosage || t.DosageRate || 'Standard Rate').trim();
    if (!dosageMap[dose]) {
      dosageMap[dose] = { dosage: dose, count: 0, wins: 0, effs: [] };
    }
    dosageMap[dose].count++;
    if (r === 'excellent' || r === 'good') dosageMap[dose].wins++;
    if (eff !== null && !isNaN(eff)) dosageMap[dose].effs.push(eff);
  });

  const total = linkedTrials.length;
  const avgEff = efficacies.length > 0 ? Math.round(efficacies.reduce((a, b) => a + b, 0) / efficacies.length) : null;
  const peakEff = efficacies.length > 0 ? Math.max(...efficacies) : null;
  const avgCtrlDays = ctrlDaysList.length > 0 ? Math.round(ctrlDaysList.reduce((a, b) => a + b, 0) / ctrlDaysList.length) : null;
  const winRate = total > 0 ? Math.round((winCount / total) * 100) : 0;

  // Process target map with win rates and average efficacy
  Object.keys(targetMap).forEach(k => {
    const item = targetMap[k];
    item.winRate = Math.round((item.wins / item.count) * 100);
    item.avgEff = item.effs.length > 0 ? Math.round(item.effs.reduce((a, b) => a + b, 0) / item.effs.length) : null;
  });

  // Process dosage map with win rates and average efficacy
  Object.keys(dosageMap).forEach(k => {
    const item = dosageMap[k];
    item.winRate = Math.round((item.wins / item.count) * 100);
    item.avgEff = item.effs.length > 0 ? Math.round(item.effs.reduce((a, b) => a + b, 0) / item.effs.length) : null;
  });

  const maxCtrlDays = ctrlDaysList.length > 0 ? Math.max(...ctrlDaysList) : null;
  const targetCount = Object.keys(targetMap).length;

  // Composite agronomic performance score (0 - 100):
  // 45% Kill Rate (Efficacy), 45% Sustained Control Longevity (normalized to 30 days max benchmark), 10% Weed Spectrum Diversity
  const effScore = avgEff !== null ? avgEff : (winRate > 0 ? winRate * 0.75 : 0);
  const ctrlScore = avgCtrlDays !== null ? Math.min(100, Math.round((avgCtrlDays / 30) * 100)) : (avgEff ? 15 : 0);
  const specScore = Math.min(100, targetCount * 25);
  const agronomicScore = Math.round(effScore * 0.45 + ctrlScore * 0.45 + specScore * 0.10);

  return {
    linkedTrials,
    total,
    microplotCount,
    fieldCount,
    finalizedCount,
    activeCount: total - finalizedCount,
    winCount,
    winRate,
    avgEfficacy: avgEff,
    peakEfficacy: peakEff,
    avgCtrlDays,
    maxCtrlDays,
    targetCount,
    agronomicScore,
    targetMap,
    dosageMap
  };
}

/**
 * Formats a clean, professional rating badge object with label, text color, and background.
 *
 * @param {number|null} avgEff - Average efficacy percentage (0 - 100)
 * @param {string|null} fallbackResult - Qualitative result fallback ('Excellent', 'Good', etc.)
 * @returns {Object} { label: string, shortLabel: string, colorClass: string, dotColor: string, isUntested: boolean }
 */
export function getEfficacyRatingBadge(avgEff, fallbackResult = null, category = 'herbicide') {
  const isPositiveCat = category === 'nutrition' || category === 'biostimulant';
  if (avgEff !== null && avgEff !== undefined && !isNaN(avgEff)) {
    const formatted = `${isPositiveCat && avgEff > 0 ? '+' : ''}${avgEff}%`;
    const tExc = isPositiveCat ? 20 : 70;
    const tGood = isPositiveCat ? 10 : 55;
    const tFair = isPositiveCat ? 5 : 40;
    if (avgEff >= tExc) {
      return {
        label: `${formatted} • Excellent`,
        shortLabel: formatted,
        colorClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        dotColor: 'bg-emerald-500',
        isUntested: false
      };
    }
    if (avgEff >= tGood) {
      return {
        label: `${formatted} • Good`,
        shortLabel: formatted,
        colorClass: 'bg-blue-50 text-blue-700 border-blue-200',
        dotColor: 'bg-blue-500',
        isUntested: false
      };
    }
    if (avgEff >= tFair) {
      return {
        label: `${formatted} • Fair`,
        shortLabel: formatted,
        colorClass: 'bg-amber-50 text-amber-700 border-amber-200',
        dotColor: 'bg-amber-500',
        isUntested: false
      };
    }
    return {
      label: `${formatted} • Poor`,
      shortLabel: formatted,
      colorClass: 'bg-rose-50 text-rose-700 border-rose-200',
      dotColor: 'bg-rose-500',
      isUntested: false
    };
  }

  if (fallbackResult) {
    const r = String(fallbackResult).trim().toLowerCase();
    if (r === 'excellent') {
      return { label: 'Excellent', shortLabel: 'Exc', colorClass: 'bg-emerald-50 text-emerald-700 border-emerald-200', dotColor: 'bg-emerald-500', isUntested: false };
    }
    if (r === 'good') {
      return { label: 'Good', shortLabel: 'Good', colorClass: 'bg-blue-50 text-blue-700 border-blue-200', dotColor: 'bg-blue-500', isUntested: false };
    }
    if (r === 'fair') {
      return { label: 'Fair', shortLabel: 'Fair', colorClass: 'bg-amber-50 text-amber-700 border-amber-200', dotColor: 'bg-amber-500', isUntested: false };
    }
    if (r === 'poor') {
      return { label: 'Poor', shortLabel: 'Poor', colorClass: 'bg-rose-50 text-rose-700 border-rose-200', dotColor: 'bg-rose-500', isUntested: false };
    }
  }

  return {
    label: 'Untested',
    shortLabel: 'Untested',
    colorClass: 'bg-slate-100 text-slate-500 border-slate-200',
    dotColor: 'bg-slate-400',
    isUntested: true
  };
}

/**
 * Counts the number of distinct valid ingredients in a formulation.
 *
 * @param {Object} formulation - Formulation record
 * @returns {number} Count of valid ingredients
 */
export function getFormulationIngredientsCount(formulation) {
  if (!formulation) return 0;
  const raw = formulation.IngredientsJSON || formulation.Ingredients || formulation.ingredients;
  const ings = safeJsonParse(raw, Array.isArray(raw) ? raw : []);
  if (!Array.isArray(ings)) return 0;
  return ings.filter(i => {
    if (!i) return false;
    if (typeof i === 'string') return i.trim().length > 0;
    const name = i.name || i.Name || i.ingredient || i.Ingredient;
    return typeof name === 'string' && name.trim().length > 0;
  }).length;
}

/**
 * Checks if a formulation is valid and eligible to be linked to any new trial.
 * Any saved formulation with at least 1 valid ingredient is eligible.
 *
 * @param {Object} formulation - Formulation record
 * @returns {boolean} True if eligible
 */
export function isFormulationEligibleForTrial(formulation) {
  if (!formulation) return false;
  return getFormulationIngredientsCount(formulation) >= 1;
}

/**
 * Parses a timestamp value (ISO string, epoch ms/s number, or Firestore Timestamp) into epoch ms.
 *
 * @param {*} value - Candidate timestamp field value
 * @returns {number} Epoch milliseconds, or 0 if invalid/absent
 */
function parseFormulationTimestampMs(value) {
  if (!value) return 0;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return 0;
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === 'object') {
    if (typeof value.toMillis === 'function') {
      const ms = value.toMillis();
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
    if (typeof value.seconds === 'number') {
      return value.seconds * 1000 + Math.round((value.nanoseconds || 0) / 1e6);
    }
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    if (/^\d{10,15}$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && num > 0) {
        return num < 1e12 ? num * 1000 : num;
      }
    }
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }
  return 0;
}

/**
 * Resolves the latest saved timestamp (epoch ms) for a formulation record,
 * checking UpdatedAt / CreatedAt / Firestore metadata and epoch-based IDs.
 *
 * @param {Object} formulation - Formulation record
 * @returns {number} Epoch milliseconds, or 0 when no timestamp is present
 */
export function getFormulationSavedTimestamp(formulation) {
  if (!formulation || typeof formulation !== 'object') return 0;
  const latestFieldMs = Math.max(
    parseFormulationTimestampMs(formulation.UpdatedAt),
    parseFormulationTimestampMs(formulation._updatedAt),
    parseFormulationTimestampMs(formulation.ModifiedAt),
    parseFormulationTimestampMs(formulation.CreatedAt),
    parseFormulationTimestampMs(formulation._createdAt)
  );
  if (latestFieldMs > 0) return latestFieldMs;

  const rawId = String(formulation.ID || formulation.id || '').trim();
  const idMatch = rawId.match(/^(?:OPT_)?(\d{12,15})(?:[_-]|$)/i);
  if (idMatch) {
    const idMs = Number(idMatch[1]);
    if (Number.isFinite(idMs) && idMs >= 1e12) return idMs;
  }
  return 0;
}

/**
 * Returns true strictly when a formulation's CreatedBy explicitly matches one of the
 * signed-in user's identifiers (UID, legacy username/email, or previousUids).
 * Unlike admin ownership checks, this does not treat admins as creators of other users' formulas.
 *
 * @param {Object} formulation - Formulation record
 * @param {Object|null} user - Signed-in user profile
 * @param {Object|null} [auth=null] - Auth state slice
 * @returns {boolean} True when created by the signed-in user
 */
export function isFormulationCreatedByUser(formulation, user = null, auth = null) {
  if (!formulation || (!user && !auth)) return false;
  const creator = String(formulation.CreatedBy || '').trim();
  if (!creator) return false;
  const { identifiers } = getUserIdentifiers(user, auth);
  if (!identifiers.length) return false;
  const creatorLower = creator.toLowerCase();
  return identifiers.some(id => String(id).trim().toLowerCase() === creatorLower);
}

/**
 * Orders formulations so the signed-in scientist's own formulations appear first (newest saved first),
 * followed by shared/other formulations (newest saved first). Preserves original relative order
 * when ownership tier and timestamps tie.
 *
 * @param {Array<Object>} formulations - Candidate formulations
 * @param {Object} [options={}] - User/auth context
 * @param {Object|null} [options.user=null] - Current user object
 * @param {Object|null} [options.auth=null] - Current auth state slice
 * @returns {Array<Object>} Sorted formulations copy
 */
export function sortFormulationsForTrialSelection(formulations = [], options = {}) {
  if (!Array.isArray(formulations)) return [];
  const { user = null, auth = null } = options || {};
  const hasUserContext = Boolean(user || auth);

  return formulations
    .map((item, idx) => ({
      item,
      idx,
      isOwn: hasUserContext && isFormulationCreatedByUser(item, user, auth) ? 1 : 0,
      savedMs: getFormulationSavedTimestamp(item),
    }))
    .sort((a, b) => {
      if (a.isOwn !== b.isOwn) return b.isOwn - a.isOwn;
      if (a.savedMs !== b.savedMs) return b.savedMs - a.savedMs;
      return a.idx - b.idx;
    })
    .map(entry => entry.item);
}

/**
 * Filters formulations for the active category (case-insensitive) and optional eligibility,
 * prioritizing the signed-in scientist's newly saved formulations at the top.
 *
 * @param {Array<Object>} formulations - All formulation records
 * @param {string} activeCategory - Current category id
 * @param {boolean} [includeIneligible=false] - When true, returns all category formulations
 * @param {Object} [options={}] - Optional user/auth context for creator + recency prioritization
 * @returns {Array<Object>} Matching formulations ordered with logged-in scientist's newest saved first
 */
export function getCategoryFormulationsForTrial(formulations = [], activeCategory = 'herbicide', includeIneligible = false, options = {}) {
  if (!Array.isArray(formulations)) return [];
  const normActiveCat = String(activeCategory || 'herbicide').trim().toLowerCase();
  const filtered = formulations.filter(f => {
    if (!f) return false;
    const cat = String(f.Category || 'herbicide').trim().toLowerCase();
    if (cat !== normActiveCat) return false;
    return includeIneligible ? true : isFormulationEligibleForTrial(f);
  });
  return sortFormulationsForTrialSelection(filtered, options);
}

/**
 * Filters a formulation pool by user search text for the New/Edit Trial dropdown.
 * Shows the entire pool when the query is empty or matches the already-selected formulation name.
 *
 * @param {Array<Object>} pool - Eligible formulations pool
 * @param {string} query - Current input value
 * @param {string} [selectedId=''] - Currently linked formulation ID
 * @returns {Array<Object>} Matching formulations
 */
export function filterFormulationsForDropdown(pool = [], query = '', selectedId = '') {
  if (!Array.isArray(pool)) return [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return pool;
  if (selectedId) {
    const selected = pool.find(f => String(f.ID || '') === String(selectedId));
    if (selected && String(selected.Name || '').trim().toLowerCase() === q) {
      return pool;
    }
  }
  return pool.filter(f => {
    const name = String(f?.Name || '').toLowerCase();
    const code = String(f?.Code || '').toLowerCase();
    return name.includes(q) || code.includes(q);
  });
}

/**
 * Resolves a trial from a URL focus parameter, Trial ID, TrialCode, or slugified formulation/title name.
 * Prioritizes exact ID matches, then active category matches with sustained control duration.
 *
 * @param {Array<Object>} trials - All trials
 * @param {string} rawTarget - Raw focus param or ID
 * @param {string} activeCategory - Optional active category filter
 * @returns {Object|null} Matching trial or null
 */
export function findTrialByFocusParam(trials = [], rawTarget = '', activeCategory = '') {
  if (!rawTarget || !Array.isArray(trials) || trials.length === 0) return null;

  let decoded = String(rawTarget);
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw string if malformed URI
  }

  const cleanBase = decoded.replace(/\.+$/, '').trim().toLowerCase();
  if (!cleanBase) return null;
  const cleanSlug = cleanBase.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const normCat = activeCategory ? String(activeCategory).toLowerCase() : '';

  const catMatches = (t) => !normCat || (t.Category || 'herbicide').toLowerCase() === normCat;

  // 1. Exact ID or TrialID match (prefer active category, fallback to any)
  const exactIdMatch =
    trials.find(t => catMatches(t) && (
      String(t.ID || t.id || '').trim().toLowerCase() === cleanBase ||
      String(t.TrialID || '').trim().toLowerCase() === cleanBase
    )) ||
    trials.find(t =>
      String(t.ID || t.id || '').trim().toLowerCase() === cleanBase ||
      String(t.TrialID || '').trim().toLowerCase() === cleanBase
    );
  if (exactIdMatch) return exactIdMatch;

  // 2. Partial UUID / timestamp ID prefix or substring (>= 6 chars)
  if (cleanBase.length >= 6) {
    const partialIdMatch =
      trials.find(t => catMatches(t) && String(t.ID || t.id || '').trim().toLowerCase().includes(cleanBase)) ||
      trials.find(t => String(t.ID || t.id || '').trim().toLowerCase().includes(cleanBase));
    if (partialIdMatch) return partialIdMatch;
  }

  // 3. Slugified / exact FormulationName or Title match (prefer sustained-duration & high-efficacy in active category)
  if (cleanBase.length >= 2) {
    const normalizeStr = (s) => String(s || '').trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
    const slugify = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    const nameMatches = trials.filter(t => {
      if (!catMatches(t)) return false;
      const tForm = String(t.FormulationName || '').trim().toLowerCase();
      const tTitle = String(t.Title || t.Name || '').trim().toLowerCase();
      return (
        tForm === cleanBase ||
        normalizeStr(tForm) === cleanSlug ||
        slugify(tForm) === cleanBase ||
        tTitle === cleanBase ||
        normalizeStr(tTitle) === cleanSlug ||
        slugify(tTitle) === cleanBase
      );
    });

    if (nameMatches.length > 0) {
      // Pick the strongest sustained trial for that formulation name
      return [...nameMatches].sort((a, b) => {
        const daysA = Number(a.FinalControlDuration || calculateEffectiveControlDays(a) || 0);
        const daysB = Number(b.FinalControlDuration || calculateEffectiveControlDays(b) || 0);
        if ((daysB > 0) !== (daysA > 0)) return daysB > 0 ? 1 : -1;
        const effA = getTrialCalculatedEfficacy(a, normCat || 'herbicide') ?? -1;
        const effB = getTrialCalculatedEfficacy(b, normCat || 'herbicide') ?? -1;
        return (daysB * 2 + effB) - (daysA * 2 + effA);
      })[0];
    }
  }

  return null;
}

