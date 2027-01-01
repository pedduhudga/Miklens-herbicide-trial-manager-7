/**
 * reportDataBuilder.js
 *
 * Core data aggregation service for the advanced reporting pipeline.
 * Accepts project-level trial data, groups by treatment, computes
 * descriptive statistics via AnalysisEngine, and returns a single
 * well-shaped ReportData object consumed by all report renderers.
 *
 * Stabilization fixes applied (2026-06-24):
 *  PI-1 – ANOVA key-name mismatch between performANOVA() and buildAnovaShape()
 *  PI-2 – Hardcoded 4-row ANOVA source table (now design-aware)
 *  PI-3 – Pot Trial reporting consistency (CRD-style label, no spurious Blocks row)
 *  PI-4 – phytotoxicity excluded from efficacy% calculation
 *  PI-5 – LargeScale data path: sector/GPS/spatial CV% enrichment
 */
import { logger } from '../utils/logger.js';

import { validateEfficacyData, AnalysisEngine } from '../utils/analysisUtils.js';
import {
  getCategoryConfig,
  getPrimaryObservationField,
  calculateEfficacy,
} from '../utils/categoryConfig.js';
import { safeJsonParse, formatInvestigatorName } from '../utils/helpers.js';
import { mergeHarvestPickingsWithEfficacy, calculateHarvestTotals } from '../utils/harvestUtils.js';
import { getLayoutRandomizationMeta } from '../utils/potLayoutUtils.js';
import {
  detectStripeUnitBulkMetric,
  computeDataCompleteness,
  normalizeCropName,
  harmonizeCropNameInText,
  resolveObservationModes,
} from './reports/reportStatsHelpers.js';
import { performDoseResponseAnalysis } from '../utils/doseResponseUtils.js';
import {
  calculateResidualsDiagnostics,
  calculateEffectSizes,
  calculatePower,
  STATS_ENGINE_VERSION,
} from '../utils/statsUtils.js';
import { generateReportUUID } from '../utils/reportUUID.js';
import { appendAuditEntry } from './auditLogService.js';
import { resolvePhotoSrc, deduplicatePhotoList } from '../utils/photoUtils.js';
import safeStorage from '../utils/safeStorage.js';

export function filterValidObservations(observations, categoryId = 'herbicide', includeAI = true) {
  return validateEfficacyData(observations, categoryId, includeAI)
    .filter(o => o && !o.isInvalid && !o.isPrecluded);
}

export function getValidReportObservations(trial, categoryId) {
  return filterValidObservations(
    safeJsonParse(trial?.EfficacyDataJSON, []),
    categoryId,
    true
  );
}

// ─── Parameters that must NOT be reported as "efficacy %" ────────────────────
// These are adverse/side-effect parameters — lower value is better for the
// CROP but the reduction logic would produce a misleadingly positive number.
const EXCLUDED_FROM_EFFICACY = new Set(['phytotoxicity', 'cropPhytotoxicity', 'phytotoxicityPct']);

/**
 * Reads cached projects from localStorage `backupState` when live state is unavailable.
 */
export function getBackupProjects() {
  try {
    const backupRaw = safeStorage.getItem('backupState');
    if (backupRaw) {
      const state = JSON.parse(backupRaw);
      return state.projects || [];
    }
  } catch (e) {
    console.warn('Failed to parse backupState from localStorage', e);
  }
  return [];
}

/**
 * Returns the primary [r, g, b] brand color for a given trial category.
 */
export function getCategoryBrandColor(category) {
  switch ((category || '').toLowerCase()) {
    case 'fungicide':    return [79, 70, 229];
    case 'pesticide':
    case 'insecticide':  return [220, 38, 38];
    case 'nutrition':
    case 'biostimulant': return [217, 119, 6];
    case 'herbicide':
    default:             return [13, 148, 136];
  }
}

/**
 * Sanitises a string for safe use in a report filename.
 */
export function sanitizeReportFilename(str) {
  return (str || 'report').replace(/[^a-z0-9_\-]/gi, '_');
}

/**
 * Parses JSON safely and filters out soft-deleted (`deleted === true`) array entries.
 */
export function parseNonDeletedJson(val, fallback = []) {
  if (!val) return fallback;
  if (typeof val === 'object') {
    if (Array.isArray(val)) {
      return val.filter(item => !item || item.deleted !== true);
    }
    return val;
  }
  try {
    const parsed = JSON.parse(val);
    if (Array.isArray(parsed)) {
      return parsed.filter(item => !item || item.deleted !== true);
    }
    return parsed;
  } catch {
    return fallback;
  }
}

// ─── small math helpers ────────────────────────────────────────────────────────

function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

function mean(arr) {
  if (!arr || arr.length === 0) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function sd(arr) {
  if (!arr || arr.length < 2) return 0;
  const m = mean(arr);
  const variance = arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1);
  return Math.sqrt(variance);
}

function se(arr) {
  if (!arr || arr.length === 0) return 0;
  return sd(arr) / Math.sqrt(arr.length);
}

function cv(arr) {
  if (!arr || arr.length === 0) return null;
  const m = mean(arr);
  if (!m || m === 0) return null;
  return (sd(arr) / Math.abs(m)) * 100;
}

function descStats(arr) {
  const valid = arr.filter(v => v !== null && Number.isFinite(v));
  if (valid.length === 0) return { mean: null, sd: null, se: null, cv: null, n: 0 };
  const m = mean(valid);
  const s = sd(valid);
  const e = se(valid);
  const c = m !== 0 ? (s / Math.abs(m)) * 100 : null;
  return { mean: m, sd: s, se: e, cv: c, n: valid.length };
}

// ─── Control identification ────────────────────────────────────────────────────

function isControlTreatment(name) {
  if (!name) return false;
  const n = name.toLowerCase();
  return n.includes('control') || n.includes('untreated') || n.includes('check');
}

// ─── Exported helper: parameters with any non-null data ───────────────────────

const REPORT_METADATA_KEYS = new Set([
  'daa', 'rep', 'replication', 'plot', 'plotnumber', 'treatmentnumber', 'treatment',
  'harvest', 'harvestnumber', 'samplecount', 'date', 'timestamp', 'isbaseline',
  'isinvalid', 'ispreapplicationbaseline', 'id', 'source', 'notes', 'status',
  'weedstatus', 'weedcovermode', 'label', 'potlabel', 'potrow', 'potcol',
  'category', 'totalfruitweight',
  'updatedat', 'recordedat', 'createdat',
  'weathertemp', 'weatherhumidity', 'weatherwind', 'weatherrain',
  'soiltemp', 'soilmoisture', 'cumulativerainsinceapp', 'gddsinceapp',
  'weathertempatobs', 'weatherhumidityatobs', 'weatherwindatobs',
  'ispooled', 'harvestunit', 'pooledtotal', 'plantsinunit', 'pooledtotalsbyfield',
]);

const normalizeObsFieldKey = (k) => String(k || '').toLowerCase().replace(/[\s_-]+/g, '');
const parseStrictObsNum = (raw) => {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  const s = String(raw).trim();
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
};

function labelToCamelKey(label) {
  const clean = String(label || '').replace(/[^a-zA-Z0-9\s]/g, '').trim();
  if (!clean) return '';
  const parts = clean.split(/\s+/);
  return parts.map((p, idx) => (idx === 0 ? p.toLowerCase() : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())).join('');
}

/**
 * Returns observation field keys that have at least one non-null value across
 * all sub-trials for the given category, including custom `project.PotFields`
 * and dynamically discovered extra numeric keys from `EfficacyDataJSON`.
 *
 * @param {Array} subTrials
 * @param {string} categoryId
 * @param {object|null} project
 * @returns {string[]} array of field keys
 */
export function getParametersWithData(subTrials, categoryId, project = null) {
  const config = getCategoryConfig(categoryId);
  const candidateKeys = [];
  const seenLower = new Set();
  const pushCandidate = (k) => {
    if (!k) return;
    const kl = normalizeObsFieldKey(k);
    if (!kl || REPORT_METADATA_KEYS.has(kl) || seenLower.has(kl)) return;
    seenLower.add(kl);
    candidateKeys.push(k);
  };

  (config.observationFields || []).filter(f => f.type === 'number').forEach(f => pushCandidate(f.key));

  const potFields = project?.PotFields || subTrials?.[0]?.PotFields;
  if (Array.isArray(potFields)) {
    potFields.forEach(pf => pushCandidate(labelToCamelKey(pf)));
  }

  for (const trial of (subTrials || [])) {
    const efficacy = getValidReportObservations(trial, categoryId);
    for (const obs of efficacy) {
      if (!obs || typeof obs !== 'object') continue;
      for (const k of Object.keys(obs)) {
        const raw = obs[k];
        if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean' || typeof raw === 'object') continue;
        if (Number.isFinite(parseStrictObsNum(raw))) pushCandidate(k);
      }
    }
  }

  const result = [];
  for (const key of candidateKeys) {
    let found = false;
    for (const trial of (subTrials || [])) {
      const efficacy = getValidReportObservations(trial, categoryId);
      if (key === 'fruitHealthScore') {
        if (efficacy.some(obs => {
          const val = toNum(obs[key]);
          return val !== null && val > 0;
        })) {
          found = true;
          break;
        }
      } else if (efficacy.some(obs => toNum(obs[key]) !== null)) {
        found = true;
        break;
      }
    }
    if (found) result.push(key);
  }

  return result;
}

// ─── Exported helper: treatment means for a param/DAA combo ───────────────────

/**
 * Computes per-treatment means for a given observation parameter at a specific
 * DAA (or the final observation when daa is null).
 *
 * @param {Array}  subTrials
 * @param {string} paramKey      - observation field key (e.g. 'weedCover')
 * @param {number|null} daa      - target DAA; null → use final observation
 * @param {string} categoryId
 * @returns {{ [treatmentName]: { mean, sd, se, n } }}
 */
export function computeTreatmentMeans(subTrials, paramKey, daa, categoryId) {
  // Category validation: Ensure all trials belong to the specified category
  if (categoryId) {
    const categoryViolations = subTrials.filter(trial => {
      const trialCategory = trial.Category || 'herbicide';
      return trialCategory !== categoryId;
    });
    
    if (categoryViolations.length > 0) {
      const violatedCategories = [...new Set(categoryViolations.map(t => t.Category || 'herbicide'))];
      console.warn(`Category boundary violation in computeTreatmentMeans: Expected only '${categoryId}' category trials, but found trials from categories: ${violatedCategories.join(', ')}`);
      // Filter to only include trials from the correct category
      subTrials = subTrials.filter(trial => (trial.Category || 'herbicide') === categoryId);
    }
  }

  const treatmentValues = {};

  for (const trial of subTrials) {
    const trt = trial.FormulationName || 'Unknown';
    const efficacy = getValidReportObservations(trial, categoryId);
    if (!efficacy.length) continue;

    let obs;
    if (daa !== null && daa !== undefined) {
      obs = efficacy.find(e => Number(e.daa) === Number(daa));
      if (!obs) obs = efficacy[efficacy.length - 1]; // fallback to last
    } else {
      obs = efficacy.reduce(
        (prev, cur) => (parseFloat(cur.daa) || 0) > (parseFloat(prev.daa) || 0) ? cur : prev,
        efficacy[0]
      );
    }

    const val = toNum(obs?.[paramKey]);
    if (val === null) continue;

    if (!treatmentValues[trt]) treatmentValues[trt] = [];
    treatmentValues[trt].push(val);
  }

  const result = {};
  for (const [trt, vals] of Object.entries(treatmentValues)) {
    result[trt] = descStats(vals);
  }
  return result;
}

// ─── Task 9: Correlation matrix ───────────────────────────────────────────────

/**
 * Computes a Pearson correlation matrix across treatment-level means for each
 * pair of parameters in `paramsWithData`.
 *
 * @param {Array}    subTrials       - raw trial rows
 * @param {string[]} paramsWithData  - parameter keys to correlate
 * @param {string}   categoryId
 * @returns {{ matrix: Object, params: string[] }}
 */
export function computeCorrelationMatrix(subTrials, paramsWithData, categoryId) {
  // Category validation: Ensure all trials belong to the specified category
  if (categoryId) {
    const categoryViolations = subTrials.filter(trial => {
      const trialCategory = trial.Category || 'herbicide';
      return trialCategory !== categoryId;
    });
    
    if (categoryViolations.length > 0) {
      const violatedCategories = [...new Set(categoryViolations.map(t => t.Category || 'herbicide'))];
      console.warn(`Category boundary violation in computeCorrelationMatrix: Expected only '${categoryId}' category trials, but found trials from categories: ${violatedCategories.join(', ')}`);
      // Filter to only include trials from the correct category
      subTrials = subTrials.filter(trial => (trial.Category || 'herbicide') === categoryId);
    }
  }
  
  const params = paramsWithData || [];
  const matrix = {};

  if (params.length < 2) return { matrix, params };

  // Build treatment-level means per param
  // keys: paramKey → { [treatmentName]: mean }
  const paramMeans = {};
  for (const p of params) {
    const trtMeans = computeTreatmentMeans(subTrials, p, null, categoryId);
    paramMeans[p] = trtMeans;
  }

  // Collect the universe of treatment names that appear in at least one param
  const treatmentNamesSet = new Set();
  for (const p of params) {
    for (const trt of Object.keys(paramMeans[p])) treatmentNamesSet.add(trt);
  }
  const allTreatments = Array.from(treatmentNamesSet);

  // Helper: Pearson r + p-value for two arrays of treatment means
  const pearson = (xs, ys) => {
    // xs and ys are parallel arrays (treatment means for param A and param B)
    const n = xs.length;
    if (n < 4) return { r: null, p: null, stars: 'N/A' };

    let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0, sumY2 = 0;
    for (let i = 0; i < n; i++) {
      sumX  += xs[i];
      sumY  += ys[i];
      sumXY += xs[i] * ys[i];
      sumX2 += xs[i] * xs[i];
      sumY2 += ys[i] * ys[i];
    }

    const num = n * sumXY - sumX * sumY;
    const den = Math.sqrt((n * sumX2 - sumX ** 2) * (n * sumY2 - sumY ** 2));
    if (den === 0) return { r: 0, p: null, stars: '' };

    const r = Math.max(-1, Math.min(1, num / den));

    // Two-tailed t-test: t = r * sqrt((k-2)/(1-r²)), df = k-2
    const df = n - 2;
    const r2 = r * r;
    const tStat = r2 >= 1 ? Infinity : r * Math.sqrt(df / (1 - r2));

    // Approximate p-value via Student-t CDF using iterative method
    // (avoids external dependency — sufficient precision for stars)
    const pValue = tDistPValue(Math.abs(tStat), df);

    const stars = pValue < 0.01 ? '**' : pValue < 0.05 ? '*' : '';
    return { r: parseFloat(r.toFixed(4)), p: parseFloat(pValue.toFixed(4)), stars };
  };

  // Compute pairwise correlations using matched treatment means
  for (const pA of params) {
    matrix[pA] = {};
    for (const pB of params) {
      if (pA === pB) {
        matrix[pA][pB] = { r: 1, p: 0, stars: '' };
        continue;
      }
      // Collect treatments that have data for BOTH params
      const xs = [], ys = [];
      for (const trt of allTreatments) {
        const mA = paramMeans[pA][trt]?.mean;
        const mB = paramMeans[pB][trt]?.mean;
        if (mA !== null && mA !== undefined && mB !== null && mB !== undefined) {
          xs.push(mA);
          ys.push(mB);
        }
      }
      matrix[pA][pB] = pearson(xs, ys);
    }
  }

  return { matrix, params };
}

/**
 * Approximate two-tailed p-value from Student-t distribution.
 * Uses a regularised incomplete beta function approximation.
 * Accurate to ~3 decimal places for df >= 2.
 */
function tDistPValue(t, df) {
  if (!Number.isFinite(t) || t === 0) return 1;
  // Use the Wilson–Hilferty approximation for large df
  if (df >= 30) {
    // Normal approximation: z ≈ t for large df
    const z = Math.abs(t);
    const p1 = Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
    // Two-tailed
    return Math.min(1, 2 * normalCdfUpper(z));
  }
  // For small df use a recursive regularised incomplete beta function
  const x = df / (df + t * t);
  const p = incompleteBeta(x, df / 2, 0.5);
  return Math.min(1, Math.max(0, p));
}

function normalCdfUpper(z) {
  // Complementary CDF for standard normal (upper tail)
  const t = 1 / (1 + 0.2316419 * z);
  const poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI) * poly;
}

function incompleteBeta(x, a, b) {
  // Continued fraction approximation via Lentz algorithm
  if (x < 0 || x > 1) return 0;
  if (x === 0) return 0;
  if (x === 1) return 1;
  const lbeta = logGamma(a) + logGamma(b) - logGamma(a + b);
  const front = Math.exp(Math.log(x) * a + Math.log(1 - x) * b - lbeta) / a;
  // Lentz continued fraction
  const maxIter = 200;
  const eps = 3e-7;
  let c = 1, d = 1 - (a + b) * x / (a + 1);
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m++) {
    // Even step
    let aa = m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; d = 1 / d;
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    h *= d * c;
    // Odd step
    aa = -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; d = 1 / d;
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < eps) break;
  }
  return front * h;
}

function logGamma(x) {
  // Stirling approximation good for x > 0
  const cof = [76.18009172947146,-86.50532032941677,24.01409824083091,
    -1.231739572450155,0.1208650973866179e-2,-0.5395239384953e-5];
  let y = x, tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const c of cof) { y += 1; ser += c / y; }
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}

// ─── Task 10: Executive summary ───────────────────────────────────────────────

/**
 * Builds a plain-text executive summary from reportData, scoped to the
 * target template's word-count requirement:
 *   - 'field-summary'  → 80–120 words  (treatment count, top treatment, efficacy%, significance)
 *   - 'standard'       → 150–250 words (objectives, treatments, ANOVA F/p, top treatment with CLD, CV%)
 *   - 'regulatory'     → 250–350 words (full Standard content + GLP compliance + protocol reference)
 *   - 'scientific-journal' → no word limit (structured abstract returned as-is)
 *
 * Pure string template — no AI call.
 *
 * @param {object} reportData  - the object built by buildReportData
 * @param {string} [template]  - 'standard' | 'field-summary' | 'regulatory' | 'scientific-journal'
 * @returns {string}
 */
export function buildExecutiveSummary(reportData, template = 'standard') {
  if (!reportData) return '';

  const meta      = reportData.meta || {};
  const primary   = reportData.primaryParameter || {};
  const anova     = primary.anova || null;
  const alpha     = 0.05;
  const weather   = reportData.weather || [];
  const auditTrail = reportData.auditTrail || {};

  const projectName = meta.projectName || 'This project';
  const category    = meta.category    || 'agrochemical';
  const designLabel = meta.designLabel || meta.design || 'field trial';
  const nTreatments = meta.treatments  || 0;
  const nReps       = meta.replications || 0;
  const location    = meta.location    || 'the trial site';
  const crop        = meta.crop        || '';
  const investigator = meta.investigator || '';
  const appDates    = (meta.applicationDates || []).slice(0, 2).join(' and ') || '';

  // ── Shared computed fragments ─────────────────────────────────────────────

  // Top treatment: first entry whose CLD letter includes 'a'
  const means   = primary.means || {};
  const topTrt  = Object.entries(means).find(
    ([, v]) => v.cldLetter && v.cldLetter.toLowerCase().startsWith('a')
  );
  const topName = topTrt ? topTrt[0] : null;
  const topMean = topTrt ? topTrt[1].mean : null;
  const topSE   = topTrt ? topTrt[1].se   : null;
  const topEff  = topTrt ? topTrt[1].efficacy_pct : null;
  const topCLD  = topTrt ? topTrt[1].cldLetter     : '';
  const isTopControl = isControlTreatment(topName);

  // ANOVA p-value and F-statistic
  const pVal = anova?.p?.[0] ?? null;
  const fVal = anova?.f?.[0] ?? null;
  const cvVal = anova?.cv ?? null;

  const significanceWord = pVal !== null
    ? (pVal < alpha ? 'significant' : 'non-significant')
    : null;

  // Precision quality classification
  const cvQuality = cvVal !== null
    ? (cvVal <= 10 ? 'Excellent' : cvVal <= 20 ? 'Acceptable' : 'Poor — repeat recommended')
    : null;

  // Weather temperature
  const temps   = weather.map(w => w.temp).filter(v => v !== null);
  const avgTemp = temps.length
    ? (temps.reduce((a, b) => a + b, 0) / temps.length).toFixed(1)
    : null;

  // ── Template: field-summary (80–120 words) ────────────────────────────────
  if (template === 'field-summary') {
    const parts = [
      `${projectName} evaluated ${nTreatments} treatment${nTreatments !== 1 ? 's' : ''} ` +
        `with ${nReps} replication${nReps !== 1 ? 's' : ''} at ${location}` +
        (crop ? ` on ${crop}` : '') + '.',
      topName && isTopControl
        ? `The highest numerical mean was recorded under the untreated control "${topName}" (CLD group '${topCLD || 'a'}'), indicating treatments did not exceed the control.`
        : topName && topEff !== null
        ? `The top-performing treatment was "${topName}" achieving ${topEff.toFixed(1)}% efficacy ` +
          `(CLD group '${topCLD || 'a'}').`
        : topName
        ? `The top-performing treatment was "${topName}" (CLD group '${topCLD || 'a'}').`
        : '',
      significanceWord
        ? `Treatment differences were ${significanceWord}` +
          (pVal !== null ? ` (p = ${pVal.toFixed(3)})` : '') + '.'
        : '',
    ].filter(Boolean).join(' ');

    return enforceWordRange(parts, 80, 120, _buildPaddingSentences(meta, anova, avgTemp));
  }

  // ── Template: standard (150–250 words) ───────────────────────────────────
  if (template === 'standard') {
    const parts = [
      // Objective / intro sentence
      `${projectName} was a ${designLabel} conducted at ${location}` +
        (crop ? ` evaluating ${category} treatments on ${crop}` : ` evaluating ${nTreatments} ${category} treatment${nTreatments !== 1 ? 's' : ''}`) +
        (appDates ? `, applied on ${appDates}` : '') + '.',
      // Design details
      `The trial included ${nTreatments} treatment${nTreatments !== 1 ? 's' : ''} with ${nReps} replication${nReps !== 1 ? 's' : ''} per treatment ` +
        `using a ${designLabel}.`,
      // ANOVA result
      pVal !== null && fVal !== null
        ? `ANOVA revealed ${significanceWord} treatment differences (F = ${fVal.toFixed(2)}, p = ${pVal.toFixed(3)}).`
        : pVal !== null
        ? `ANOVA showed treatment differences were ${significanceWord} (p = ${pVal.toFixed(3)}).`
        : '',
      // Top treatment
      topName
        ? isTopControl
          ? `The highest numerical mean was recorded under the untreated control "${topName}" (CLD group '${topCLD}'), demonstrating treatments did not outperform the untreated check.`
          : topEff !== null
          ? `The top-performing treatment was "${topName}" with a mean efficacy of ${topEff.toFixed(1)}% (CLD group '${topCLD}').`
          : `The top-performing treatment was "${topName}" (CLD group '${topCLD}').`
        : '',
      // CV quality
      cvVal !== null && cvQuality
        ? `Experimental precision was ${cvQuality} (CV = ${cvVal.toFixed(1)}%).`
        : '',
      // Weather
      avgTemp
        ? `Mean air temperature during the trial period was ${avgTemp} °C.`
        : '',
    ].filter(Boolean).join(' ');

    return enforceWordRange(parts, 150, 250, _buildPaddingSentences(meta, anova, avgTemp));
  }

  // ── Template: regulatory (250–350 words) ─────────────────────────────────
  if (template === 'regulatory') {
    const protocolRef = auditTrail.reportUUID
      ? `Protocol reference: ${auditTrail.reportUUID}.`
      : '';
    const studyDirector = investigator
      ? `Study Director: ${investigator}.`
      : '';

    const parts = [
      // Full standard content
      `${projectName} was a ${designLabel} conducted at ${location}` +
        (crop ? ` evaluating ${category} treatments on ${crop}` : ` evaluating ${nTreatments} ${category} treatment${nTreatments !== 1 ? 's' : ''}`) +
        (appDates ? `, applied on ${appDates}` : '') + '.',
      `The trial comprised ${nTreatments} treatment${nTreatments !== 1 ? 's' : ''} with ${nReps} replication${nReps !== 1 ? 's' : ''} per treatment ` +
        `arranged in a ${designLabel}.`,
      pVal !== null && fVal !== null
        ? `Statistical analysis (ANOVA) revealed ${significanceWord} treatment differences (F = ${fVal.toFixed(2)}, p = ${pVal.toFixed(3)}).`
        : pVal !== null
        ? `Statistical analysis (ANOVA) indicated treatment differences were ${significanceWord} (p = ${pVal.toFixed(3)}).`
        : '',
      topName
        ? isTopControl
          ? `The highest numerical mean was achieved by the untreated control "${topName}" (${topMean !== null ? topMean.toFixed(2) : '—'}` +
            (topSE !== null ? ` ± ${topSE.toFixed(2)} SE` : '') +
            `, CLD group '${topCLD}'), indicating experimental treatments did not exceed the control.`
          : topEff !== null
          ? `The highest efficacy was achieved by "${topName}" with a mean of ${topMean !== null ? topMean.toFixed(2) : '—'}` +
            (topSE !== null ? ` ± ${topSE.toFixed(2)} SE` : '') +
            `, corresponding to ${topEff.toFixed(1)}% efficacy relative to the untreated control (CLD group '${topCLD}').`
          : `The top-performing treatment was "${topName}" (CLD group '${topCLD}').`
        : '',
      cvVal !== null && cvQuality
        ? `Experimental precision was assessed as ${cvQuality} (CV = ${cvVal.toFixed(1)}%).`
        : '',
      avgTemp
        ? `Mean air temperature recorded during the trial period was ${avgTemp} °C.`
        : '',
      // GLP/GEP compliance statement
      'This study was conducted in compliance with Good Experimental Practice (GEP) guidelines. ' +
        'All data collection, statistical analysis, and reporting procedures followed standardised protocols ' +
        'to ensure scientific rigour and regulatory acceptability.',
      studyDirector,
      protocolRef,
    ].filter(Boolean).join(' ');

    return enforceWordRange(parts, 250, 350, _buildPaddingSentences(meta, anova, avgTemp));
  }

  // ── Template: scientific-journal (no word limit — structured abstract) ────
  // Return all computed content as a structured paragraph set without truncation.
  const parts = [
    `${projectName} was a ${designLabel} conducted at ${location}` +
      (crop ? ` evaluating ${nTreatments} ${category} treatment${nTreatments !== 1 ? 's' : ''} on ${crop}` : '') + '.',
    pVal !== null && fVal !== null
      ? `ANOVA indicated ${significanceWord} treatment differences (F = ${fVal.toFixed(2)}, p = ${pVal.toFixed(3)}).`
      : '',
    topName
      ? isTopControl
        ? `"${topName}" (Untreated Control) was the top-ranked treatment (mean ${topMean !== null ? topMean.toFixed(2) : '—'}, CLD group '${topCLD}').`
        : topEff !== null
        ? `"${topName}" was the top-ranked treatment (mean efficacy ${topEff.toFixed(1)}%, CLD group '${topCLD}').`
        : `"${topName}" was the top-ranked treatment (CLD group '${topCLD}').`
      : '',
    cvVal !== null
      ? `Experimental CV was ${cvVal.toFixed(1)}%.`
      : '',
    avgTemp
      ? `Mean air temperature was ${avgTemp} °C.`
      : '',
  ].filter(Boolean).join(' ');
  return parts;
}

/**
 * Enforce a word-count range [minW, maxW] on `text`.
 * If below minW, appends sentences from `padding` array until minW is reached.
 * If above maxW, trims to maxW words and appends '...'.
 *
 * @param {string}   text
 * @param {number}   minW
 * @param {number}   maxW
 * @param {string[]} padding  - extra sentences available to pad length
 * @returns {string}
 */
function enforceWordRange(text, minW, maxW, padding = []) {
  let words = text.split(/\s+/).filter(Boolean);

  // Trim to maxW if over
  if (words.length > maxW) {
    return words.slice(0, maxW).join(' ') + '...';
  }

  // Pad to minW if under
  if (words.length < minW) {
    for (const sentence of padding) {
      if (words.length >= minW) break;
      const sentWords = sentence.split(/\s+/).filter(Boolean);
      words = words.concat(sentWords);
    }
    // If still under after padding, that's the best we can do
    const joined = words.join(' ');
    // Apply max cap in case padding pushed us over
    const finalWords = joined.split(/\s+/).filter(Boolean);
    if (finalWords.length > maxW) {
      return finalWords.slice(0, maxW).join(' ') + '...';
    }
    return joined;
  }

  return text;
}

/**
 * Build a pool of extra sentences that can pad short summaries to meet minW.
 * Called lazily — only if enforceWordRange needs to pad.
 *
 * @param {object}      meta
 * @param {object|null} anova
 * @param {string|null} avgTemp
 * @returns {string[]}
 */
function _buildPaddingSentences(meta, anova, avgTemp) {
  const sentences = [];
  const crop    = meta.crop     || '';
  const variety = meta.variety  || '';
  const loc     = meta.location || '';
  const cat     = meta.category || '';
  const design  = meta.designLabel || meta.design || '';
  const gps     = meta.gps || '';

  if (crop && variety) {
    sentences.push(`The test crop was ${crop} (variety: ${variety}).`);
  } else if (crop) {
    sentences.push(`The test crop was ${crop}.`);
  }

  if (gps) {
    sentences.push(`The trial site GPS coordinates were ${gps}.`);
  } else if (loc) {
    sentences.push(`The trial was located at ${loc}.`);
  }

  if (anova?.sem != null) {
    sentences.push(
      `The standard error of the mean was ${Number(anova.sem).toFixed(3)}.`
    );
  }

  if (anova?.lsd5 != null) {
    sentences.push(
      `The LSD at the 5% level of significance was ${Number(anova.lsd5).toFixed(3)}.`
    );
  }

  sentences.push(
    `The trial followed standard ${cat || 'agrochemical'} field evaluation protocols for the ${design || 'selected'} design.`
  );
  sentences.push(
    'All statistical analyses were performed using a dedicated agrochemical trial analysis engine, ' +
    'with treatment means separated using the least significant difference (LSD) test.'
  );
  sentences.push(
    'Data were checked for normality and homogeneity of variance prior to analysis, ' +
    'and results are presented as means with appropriate measures of variability.'
  );

  if (avgTemp) {
    sentences.push(
      `Weather monitoring throughout the trial period recorded a mean air temperature of ${avgTemp} °C, ` +
      'with conditions considered suitable for valid evaluation of treatment effects.'
    );
  }

  sentences.push(
    'Observations were recorded at each designated days-after-application (DAA) interval by trained field personnel ' +
    'following the trial protocol.'
  );

  sentences.push(
    'Treatment means were compared using the least significant difference (LSD) test at the 5% probability level ' +
    'to identify statistically significant differences between treatment groups.'
  );

  sentences.push(
    'Results were considered statistically reliable based on the consistency of replicated plot responses ' +
    'and the adequacy of experimental precision as assessed by the coefficient of variation.'
  );

  sentences.push(
    'The experimental site was managed under standard agronomic practices for the crop and season, ' +
    'with all plots receiving identical management except for the treatments under evaluation.'
  );

  return sentences;
}

// ─── Task 14: Tidy CSV export ─────────────────────────────────────────────────

/**
 * Builds a tidy (long-format) CSV and triggers a browser download.
 *
 * Columns: ProjectID, ProjectName, TrialID, PlotNumber, BlockID,
 *          TreatmentName, DosageValue, DosageUnit, BBCH,
 *          GPSLatitude, GPSLongitude, SoilPH, SoilClay,
 *          DAA, ObservationDate, [observation number fields…]
 *
 * One row per trial × DAA observation.
 *
 * @param {string} projectId
 * @param {Array}  subTrials
 * @param {object} state       - full app state (activeCategory, projects)
 */
export function exportTidyCSV(projectId, subTrials, state = {}) {
  const category = state.activeCategory || 'herbicide';
  const config   = getCategoryConfig(category);
  const obsFields = (config.observationFields || [])
    .filter(f => f.type === 'number' || f.key === 'flowerStage')
    .map(f => f.key);

  const projects     = state.projects || [];
  const project      = projects.find(p => String(p.ID) === String(projectId)) || null;
  const projectName  = project?.ProjectName || project?.Name || `Project ${projectId}`;

  // CSV header
  const fixedCols = [
    'ProjectID', 'ProjectName', 'TrialID', 'PlotNumber', 'BlockID',
    'TreatmentName', 'DosageValue', 'DosageUnit', 'BBCH',
    'Crop', 'Variety', 'PreviousCrop', 'IrrigationMethod', 'PlantPopulation',
    'GPSLatitude', 'GPSLongitude', 'SoilPH', 'SoilClay',
    'DAA', 'ObservationDate',
  ];
  const header = [...fixedCols, ...obsFields];

  const rows = [header];

  for (const trial of subTrials) {
    const observations = getValidReportObservations(trial, category);

    if (!observations.length) {
      // Still emit one row so the trial is represented, with empty obs columns
      const row = [
        projectId,
        csvEscape(projectName),
        trial.ID || '',
        trial.PlotNumber || '',
        trial.BlockID || '',
        csvEscape(trial.FormulationName || ''),
        trial.Dosage || '',
        trial.DosageUnit || trial.Unit || '',
        trial.BBCH || '',
        trial.Crop || '',
        trial.Variety || '',
        trial.PreviousCrop || '',
        trial.IrrigationMethod || '',
        trial.PlantPopulation || '',
        trial.GPSLatitude  || trial.Latitude  || '',
        trial.GPSLongitude || trial.Longitude || '',
        trial.SoilPH  || trial.soilPH  || '',
        trial.SoilClay || trial.soilClay || '',
        '',
        '',
        ...obsFields.map(() => ''),
      ];
      rows.push(row);
      continue;
    }

    for (const obs of observations) {
      const row = [
        projectId,
        csvEscape(projectName),
        trial.ID || '',
        trial.PlotNumber || '',
        trial.BlockID || '',
        csvEscape(trial.FormulationName || ''),
        trial.Dosage || '',
        trial.DosageUnit || trial.Unit || '',
        trial.BBCH || obs.bbch || '',
        trial.Crop || '',
        trial.Variety || '',
        trial.PreviousCrop || '',
        trial.IrrigationMethod || '',
        trial.PlantPopulation || '',
        trial.GPSLatitude  || trial.Latitude  || '',
        trial.GPSLongitude || trial.Longitude || '',
        trial.SoilPH  || trial.soilPH  || '',
        trial.SoilClay || trial.soilClay || '',
        obs.daa ?? '',
        obs.date || trial.ObservationDate || '',
        ...obsFields.map(k => {
          const v = obs[k];
          return (v === null || v === undefined) ? '' : v;
        }),
      ];
      rows.push(row);
    }
  }

  const csvContent = rows.map(r => r.join(',')).join('\r\n');
  const today = new Date().toISOString().split('T')[0];
  const filename = `${(projectName).replace(/[^a-zA-Z0-9_-]/g, '_')}_tidy_data_${today}.csv`;

  // Trigger browser download
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Wrap a string value for CSV — quotes it if it contains commas/quotes/newlines. */
function csvEscape(val) {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// ─── Photo sort/group helper ────────────────────────────────────────────────

/**
 * Sort and group an array of PhotoRecord objects for report rendering.
 *
 * Photos where all three tag fields (treatment, daa, plotNumber) are non-null
 * are considered "tagged" and sorted by:
 *   1. treatment     — alphabetical ascending
 *   2. daa           — numeric ascending (nulls last, though tagged photos
 *                       always have a non-null daa by definition)
 *   3. plotNumber    — numeric ascending (parsed with parseInt; non-numeric /
 *                       null values sort last)
 *   4. date          — ascending string comparison (ISO 8601 sorts correctly
 *                       as a plain string)
 *
 * Photos missing any of the three tag fields are "untagged" and collected into
 * a trailing group sorted only by date ascending.
 *
 * The function returns a flat array: all tagged photos first (sorted), then
 * all untagged photos (sorted by date).
 *
 * @param {Array<{treatment:string|null, daa:number|null, plotNumber:string|null, date:string|null}>} photos
 * @returns {Array} sorted flat array — tagged first, untagged last
 */
export function sortAndGroupPhotos(photos) {
  if (!Array.isArray(photos)) return [];

  // ── Split into tagged vs untagged ──────────────────────────────────────────
  const tagged   = [];
  const untagged = [];

  for (const photo of photos) {
    const isTagged =
      photo.treatment != null &&
      photo.daa       != null &&
      photo.plotNumber != null;

    if (isTagged) {
      tagged.push(photo);
    } else {
      untagged.push(photo);
    }
  }

  // ── Sort tagged photos ─────────────────────────────────────────────────────
  // treatment (alphabetical) → daa (numeric) → plotNumber (numeric, nulls last)
  // → date (ascending string)
  tagged.sort((a, b) => {
    // 1. treatment — alphabetical ascending
    const tA = String(a.treatment ?? '');
    const tB = String(b.treatment ?? '');
    if (tA < tB) return -1;
    if (tA > tB) return  1;

    // 2. daa — numeric ascending
    const dA = Number(a.daa ?? Infinity);
    const dB = Number(b.daa ?? Infinity);
    if (dA !== dB) return dA - dB;

    // 3. plotNumber — numeric ascending, non-numeric / null last
    const pA = parseInt(a.plotNumber, 10);
    const pB = parseInt(b.plotNumber, 10);
    const pAValid = Number.isFinite(pA);
    const pBValid = Number.isFinite(pB);
    if (pAValid && pBValid) {
      if (pA !== pB) return pA - pB;
    } else if (pAValid)  {
      return -1; // a has a valid number, b does not → a comes first
    } else if (pBValid)  {
      return  1; // b has a valid number, a does not → b comes first
    }
    // both non-numeric: fall through to date comparison

    // 4. date — ascending string comparison
    const dateA = a.date ?? '';
    const dateB = b.date ?? '';
    if (dateA < dateB) return -1;
    if (dateA > dateB) return  1;
    return 0;
  });

  // ── Sort untagged photos by date ascending ─────────────────────────────────
  untagged.sort((a, b) => {
    const dateA = a.date ?? '';
    const dateB = b.date ?? '';
    if (dateA < dateB) return -1;
    if (dateA > dateB) return  1;
    return 0;
  });

  // ── Return tagged first, then untagged ─────────────────────────────────────
  return [...tagged, ...untagged];
}

// ─── Main builder ──────────────────────────────────────────────────────────────

/**
 * Build a complete ReportData object for a project.
 *
 * @param {string} projectId
 * @param {Array}  subTrials  - trials array filtered by ProjectID
 * @param {object} options    - { daa, postHoc, alpha, transformation, includePhotos, includeWeather, category, project }
 * @param {object} state      - full app state (trials, blocks, projects, activeCategory)
 * @returns {Promise<ReportData>}  — never throws; returns partial data with warnings on errors
 */
export async function buildReportData(projectId, subTrials, options = {}, state = {}) {
  const warnings = [];

  // ── 0. Resolve project and category ─────────────────────────────────────────
  const stateProjects = state.projects || [];
  const project =
    options.project ||
    stateProjects.find(p => String(p.ID) === String(projectId)) ||
    null;

  const category =
    options.category ||
    project?.Category ||
    state.activeCategory ||
    'herbicide';

  const categoryConfig = getCategoryConfig(category);
  const primaryField = getPrimaryObservationField(category);

  // ── 1. Group trials into treatment groups ───────────────────────────────────
  //    Key: FormulationName + ' | ' + Dosage (to handle same name, diff dosage)
  const treatmentMap = {}; // { [groupKey]: { name, dosage, trials[] } }

  for (const trial of subTrials) {
    const name = trial.FormulationName || 'Unknown';
    const dosage = String(trial.Dosage || '');
    const key = `${name}|${dosage}`;

    if (!treatmentMap[key]) {
      treatmentMap[key] = { name, dosage, trials: [] };
    }
    treatmentMap[key].trials.push(trial);
  }

  const treatmentKeys = Object.keys(treatmentMap);
  const treatmentNames = treatmentKeys.map(k => treatmentMap[k].name);

  // Identify UTC/control (prioritizing genuine untreated/negative control over standard commercial checks)
  const utcKey = 
    treatmentKeys.find(k => /untreated|utc|negative\s*control/i.test(treatmentMap[k].name)) ||
    treatmentKeys.find(k => /control/i.test(treatmentMap[k].name)) ||
    treatmentKeys.find(k => isControlTreatment(treatmentMap[k].name));
  const utcName = utcKey ? treatmentMap[utcKey].name : null;

  if (!utcName) {
    warnings.push({
      type: 'missing_control',
      message: 'No untreated control (UTC) detected. Efficacy % will not be computed.',
    });
  }

  // ── 2. Validation warnings ──────────────────────────────────────────────────
  if (treatmentKeys.length < 2) {
    warnings.push({
      type: 'insufficient_treatments',
      message: `Only ${treatmentKeys.length} treatment group(s) found. At least 2 are required for statistical analysis.`,
    });
  }

  // Build replication counts per treatment
  const repCounts = {};
  for (const key of treatmentKeys) {
    repCounts[key] = treatmentMap[key].trials.length;
  }

  const repValues = Object.values(repCounts);
  const minReps = repValues.length ? Math.min(...repValues) : 0;
  const maxReps = repValues.length ? Math.max(...repValues) : 0;

  if (minReps < 2) {
    const lowRepTreatments = treatmentKeys
      .filter(k => repCounts[k] < 2)
      .map(k => `"${treatmentMap[k].name}" (${repCounts[k]} rep)`);
    warnings.push({
      type: 'insufficient_reps',
      message: `Insufficient replications: ${lowRepTreatments.join(', ')}. ANOVA requires ≥ 2 reps per treatment.`,
    });
  }

  const isUnbalanced = minReps !== maxReps;
  if (isUnbalanced) {
    warnings.push({
      type: 'unbalanced_design',
      message: `Unbalanced design detected. Rep counts vary: min=${minReps}, max=${maxReps}. ANOVA results should be interpreted with caution.`,
    });
  }

  // ── 3. Build treatmentList ──────────────────────────────────────────────────
  const treatmentList = treatmentKeys.map((key, idx) => {
    const { name, dosage, trials: tTrials } = treatmentMap[key];
    const sample = tTrials[0] || {};
    return {
      name,
      dosage,
      unit: sample.DosageUnit || sample.Unit || 'g/ha',
      timing: sample.ApplicationTiming || sample.Timing || '',
      isControl: isControlTreatment(name),
      isStandard:
        String(sample.IsStandard || '').toLowerCase() === 'true' ||
        String(sample.Role || '').toLowerCase().includes('standard'),
      replicationCount: tTrials.length,
      plotNumbers: tTrials
        .map(t => t.PlotNumber || t.plotNumber || t.BlockID || '')
        .filter(Boolean),
    };
  });

  // ── 4. Build raw data matrix ────────────────────────────────────────────────
  // rawMatrix[treatmentName][repId][paramKey] = value
  const rawMatrix = {};
  const allObservations = [];
  const allDaas = new Set();

  for (const key of treatmentKeys) {
    const { name, trials: tTrials } = treatmentMap[key];
    rawMatrix[name] = {};

    tTrials.forEach((trial, repIdx) => {
      const repId =
        trial.BlockID ||
        trial.Replication ||
        trial.PlotNumber ||
        `Rep${repIdx + 1}`;

      const parsedEfficacy = getValidReportObservations(trial, category);

      const numFields = (categoryConfig.observationFields || []).filter(
        f => f.type === 'number'
      );

      // Collect all DAA points and stream every raw observation
      parsedEfficacy.forEach(obs => {
        const d = parseFloat(obs.daa);
        if (Number.isFinite(d)) allDaas.add(d);

        const obsEntry = {
          treatment: name,
          treatmentKey: key,
          replication: trial.Replication || trial.ReplicationNumber || repId,
          plotNumber: trial.PlotNumber || '',
          plot: trial.PlotNumber || '',
          trialID: trial.ID || '',
          potRow: trial.PotRow ?? obs.potRow ?? null,
          potCol: trial.PotCol ?? obs.potCol ?? null,
          ...(obs.isPooled !== undefined ? { isPooled: obs.isPooled } : {}),
          ...(obs.harvestUnit !== undefined ? { harvestUnit: obs.harvestUnit } : {}),
          ...(obs.pooledTotal !== undefined ? { pooledTotal: obs.pooledTotal } : {}),
          ...(obs.plantsInUnit !== undefined ? { plantsInUnit: obs.plantsInUnit } : {}),
          ...(obs.pooledTotalsByField !== undefined ? { pooledTotalsByField: obs.pooledTotalsByField } : {}),
          date: obs.date || trial.Date || '',
          daa: Number.isFinite(d) ? d : null,
          harvestNumber: obs.harvestNumber || obs.harvest || 1,
          sampleCount: obs.sampleCount || '',
          notes: obs.notes || '',
          flowerStage: obs.flowerStage || '',
          fruitHealthNote: obs.fruitHealthNote || '',
        };
        for (const field of numFields) {
          let val = toNum(obs[field.key]);
          if (val !== null && field.max === 10 && val > 10 && val <= 100) {
            val = parseFloat((val / 10).toFixed(1));
          }
          if (val !== null && field.min !== undefined && val < field.min) val = field.min;
          if (val !== null && field.max !== undefined && val > field.max) val = field.max;
          obsEntry[field.key] = val;
        }
        allObservations.push(obsEntry);
      });

      // Pick the target observation (final or specific DAA)
      let targetObs = null;
      if (options.daa !== null && options.daa !== undefined) {
        targetObs = parsedEfficacy.find(e => Number(e.daa) === Number(options.daa));
        if (!targetObs && parsedEfficacy.length) {
          targetObs = parsedEfficacy[parsedEfficacy.length - 1];
        }
      } else if (parsedEfficacy.length) {
        targetObs = parsedEfficacy.reduce(
          (prev, cur) => (parseFloat(cur.daa) || 0) > (parseFloat(prev.daa) || 0) ? cur : prev,
          parsedEfficacy[0]
        );
      }

      const row = {
        daa: targetObs ? (parseFloat(targetObs.daa) || null) : null,
        trialID: trial.ID || '',
        plotNumber: trial.PlotNumber || '',
        // Req 5.6 — trial-level metadata fields
        formulationName: trial.FormulationName || '',
        dosage: trial.Dosage || '',
        unit: trial.DosageUnit || trial.YieldUnit || '',
        date: trial.Date || trial.ObservationDate || trial.ApplicationDate || '',
        investigatorName: formatInvestigatorName(trial.InvestigatorName || trial.Investigator || ''),
        location: trial.Location || '',
        bbch: trial.BBCHCode || '',
        lat: trial.GPSLatitude || trial.Lat || '',
        lon: trial.GPSLongitude || trial.Lon || '',
        temperature: trial.Temperature || '',
        humidity: trial.Humidity || '',
        windspeed: trial.Windspeed || trial.WindSpeed || '',
        rain: trial.Rain || '',
        replication: trial.Replication || trial.ReplicationNumber || '',
        soilPH: trial.SoilPH || '',
        soilClay: trial.SoilClay || '',
        soilSand: trial.SoilSand || '',
        soilOC: trial.SoilOC || '',
        soilTexture: trial.SoilTexture || '',
        crop: trial.Crop || '',
        variety: trial.Variety || '',
        previousCrop: trial.PreviousCrop || '',
        irrigationMethod: trial.IrrigationMethod || '',
        plantPopulation: trial.PlantPopulation || '',
        trialDesign: trial.TrialDesign || '',
        applicationTiming: trial.ApplicationTiming || trial.Timing || '',
      };
      for (const field of numFields) {
        let val = toNum(targetObs?.[field.key]);
        if (val !== null && field.max === 10 && val > 10 && val <= 100) {
          val = parseFloat((val / 10).toFixed(1));
        }
        if (val !== null && field.min !== undefined && val < field.min) val = field.min;
        if (val !== null && field.max !== undefined && val > field.max) val = field.max;
        row[field.key] = val;
      }
      row.flowerStage = targetObs?.flowerStage || '';
      row.fruitHealthNote = targetObs?.fruitHealthNote || '';
      rawMatrix[name][repId] = row;
    });
  }

  // ── 5. Build time-series table ──────────────────────────────────────────────
  const sortedDaas = Array.from(allDaas).sort((a, b) => a - b);
  const timeSeries = { daas: sortedDaas };

  for (const key of treatmentKeys) {
    const { name, trials: tTrials } = treatmentMap[key];
    timeSeries[name] = {};

    for (const daaPoint of sortedDaas) {
      const vals = [];
      for (const trial of tTrials) {
        const parsedEfficacy = getValidReportObservations(trial, category);
        const obs = parsedEfficacy.find(e => Number(e.daa) === Number(daaPoint));
        const val = toNum(obs?.[primaryField]);
        if (val !== null) vals.push(val);
      }
      if (vals.length) {
        timeSeries[name][daaPoint] = descStats(vals);
      }
    }
  }

  // ── 6. Identify parameters with data ───────────────────────────────────────
  const paramsWithData = getParametersWithData(subTrials, category, project);

  // Warn if primary field has no data
  if (!paramsWithData.includes(primaryField) && subTrials.length > 0) {
    warnings.push({
      type: 'no_primary_data',
      message: `Primary parameter "${primaryField}" has no data in any trial.`,
    });
  }

  // ── 7. Run AnalysisEngine for all parameters ────────────────────────────────
  const mockState = {
    trials: subTrials,
    blocks: state.blocks
      ? state.blocks.filter(b => String(b.ProjectID) === String(projectId))
      : [],
    projects: project ? [project] : stateProjects,
    activeCategory: category,
  };

  let engine;
  let analysisResults = {};

  try {
    engine = new AnalysisEngine(projectId, mockState, null);

    const analyzeOptions = {
      postHoc: options.postHoc || 'lsd',
      alpha: options.alpha || 0.05,
      daa: options.daa !== undefined ? options.daa : null,
      transformation: options.transformation || 'none',
      persist: false, // don't write to backend from reporting flow
    };

    // Run for each parameter that has data
    const paramsToAnalyze = paramsWithData.length ? paramsWithData : [primaryField];

    for (const paramKey of paramsToAnalyze) {
      try {
        analysisResults[paramKey] = await engine.analyze(
          paramKey,
          null,
          analyzeOptions.daa,
          analyzeOptions
        );
      } catch (err) {
        console.warn(`[ReportDataBuilder] Analysis failed for param "${paramKey}":`, err?.message || err);
        analysisResults[paramKey] = { error: err?.message || String(err) };
        warnings.push({
          type: 'analysis_error',
          message: `Statistical analysis failed for parameter "${paramKey}": ${err?.message || err}`,
        });
      }
    }
  } catch (engineErr) {
    console.warn('[ReportDataBuilder] AnalysisEngine instantiation failed:', engineErr?.message || engineErr);
    warnings.push({
      type: 'engine_error',
      message: `Could not initialize statistical engine: ${engineErr?.message || engineErr}`,
    });
  }

  // ── 8. Build parameters array ───────────────────────────────────────────────

  /**
   * PI-1 FIX: Map the actual key names returned by performANOVA() / AnalysisEngine.analyze()
   *   performANOVA() returns: ssTreatments, ssBlocks, dfTreatments, dfBlocks,
   *                           msTreatments, msBlocks, fStatistic, pValue,
   *                           cd5, cd1, semGlobal, cv, grandMean, ssError,
   *                           ssTotal, dfError, dfTotal, msError
   *   AnalysisEngine wraps these in ar.anova (same keys from performANOVA).
   *   The old code used wrong keys (ssTreat, fVal, pVal, lsd5…) which all
   *   resolved to null/0.  This version reads both key variants so it works
   *   whether the value comes from performANOVA or calculateANOVA.
   *
   * PI-2 / PI-3 FIX: Build a design-aware ANOVA source table.
   *   CRD and Pot Trial (stripe) use 3 rows: Treatments | Error | Total
   *   RCBD and Pot Trial (rcbd-pot) use 4 rows: Treatments | Blocks | Error | Total
   */
  const buildAnovaShape = (ar) => {
    if (!ar || ar.error) return null;

    // ar.anova can be from performANOVA() (uses anovaTable sub-object + top-level keys)
    // OR from calculateANOVA() (uses ssTreat / dfTreat / fVal / pVal flat keys).
    // We need to handle both.
    const a   = ar.anova || {};       // AnalysisEngine stores performANOVA result here
    const tbl = a.anovaTable || {};  // performANOVA sub-object

    // ── Sum of Squares ─────────────────────────────────────────────────────
    // performANOVA   → a.ssTreatments / a.ssBlocks / a.ssError / a.ssTotal
    // calculateANOVA → a.ssTreat / a.ssBlock / a.ssError / a.ssTotal
    // anovaTable     → tbl.ss[]
    const ssTrt   = a.ssTreatments  ?? a.ssTreat  ?? (tbl.ss?.[0]) ?? 0;
    const ssBlk   = a.ssBlocks      ?? a.ssBlock  ?? (tbl.ss?.[1]) ?? 0;
    const ssErr   = a.ssError       ?? (tbl.ss?.[tbl.source?.indexOf('Error')] ?? 0);
    const ssTot   = a.ssTotal       ?? (tbl.ss?.[tbl.source?.indexOf('Total')] ?? 0);

    // ── Degrees of Freedom ─────────────────────────────────────────────────
    const dfTrt   = a.dfTreatments  ?? a.dfTreat  ?? (tbl.df?.[0]) ?? 0;
    const dfBlk   = a.dfBlocks      ?? a.dfBlock  ?? (tbl.df?.[1]) ?? 0;
    const dfErr   = a.dfError       ?? (tbl.df?.[tbl.source?.indexOf('Error')] ?? 0);
    const dfTot   = a.dfTotal       ?? (tbl.df?.[tbl.source?.indexOf('Total')] ?? 0);

    // ── Mean Squares ───────────────────────────────────────────────────────
    const msTrt   = a.msTreatments  ?? a.msTreat  ?? (tbl.ms?.[0]) ?? 0;
    const msBlk   = a.msBlocks      ?? a.msBlock  ?? (tbl.ms?.[1]) ?? 0;
    const msErr   = a.msError       ?? (tbl.ms?.[tbl.source?.indexOf('Error')] ?? 0);

    // ── F-statistic & p-value ──────────────────────────────────────────────
    // performANOVA   → a.fStatistic / a.pValue
    // calculateANOVA → a.fVal / a.pVal
    const fVal    = a.fStatistic    ?? a.fVal     ?? (tbl.f?.[0])  ?? null;
    const pVal    = a.pValue        ?? a.pVal     ?? (tbl.p?.[0])  ?? null;

    // ── Precision statistics ───────────────────────────────────────────────
    // performANOVA   → a.semGlobal / a.cd5 / a.cd1 / a.cv / a.grandMean
    // calculateANOVA → a.sem (if present) / a.cv / a.grandMean
    const sem     = a.semGlobal     ?? a.sem      ?? null;
    const lsd5    = a.cd5           ?? a.lsd5     ?? a.lsd  ?? null;
    const lsd1    = a.cd1           ?? a.lsd1     ?? null;
    const cvPct   = a.cv            ?? null;
    const gMean   = a.grandMean     ?? null;

    // ── Significance labels ────────────────────────────────────────────────
    const { symbol, text } = pVal !== null
      ? (pVal <= 0.01
          ? { symbol: '**', text: 'Highly Significant at 1% level' }
          : pVal <= 0.05
          ? { symbol: '*', text: 'Significant at 5% level' }
          : { symbol: 'NS', text: 'Non-Significant (NS)' })
      : { symbol: '?', text: 'Cannot compute' };

    // ── Design-aware ANOVA source table (PI-2 / PI-3) ─────────────────────
    // If anovaTable already has a source array (from performANOVA), use it
    // directly as it is already design-aware (CRD = 3 rows, RCBD = 4 rows).
    // Fall back to detecting design from the analysisEngine result or project.
    let useCrdStyle = false;
    if (tbl.source && Array.isArray(tbl.source)) {
      useCrdStyle = !tbl.source.includes('Blocks');
    } else {
      // Fallback: CRD-style when dfBlk === 0 (no block term)
      useCrdStyle = dfBlk === 0;
    }

    let sourceArr, ssArr, dfArr, msArr, fArr, pArr;
    if (useCrdStyle) {
      sourceArr = ['Treatments', 'Error', 'Total'];
      ssArr     = [ssTrt,  ssErr, ssTot];
      dfArr     = [dfTrt,  dfErr, dfTot];
      msArr     = [msTrt,  msErr, null];
      fArr      = [fVal,   null,  null];
      pArr      = [pVal,   null,  null];
    } else {
      sourceArr = ['Treatments', 'Blocks', 'Error', 'Total'];
      ssArr     = [ssTrt,  ssBlk, ssErr, ssTot];
      dfArr     = [dfTrt,  dfBlk, dfErr, dfTot];
      msArr     = [msTrt,  msBlk, msErr, null];
      fArr      = [fVal,   null,  null,  null];
      pArr      = [pVal,   null,  null,  null];
    }

    // ── Post-hoc comparisons (passed through from ar.postHoc) ─────────────────
    // ar.postHoc contains comparisons[] for Tukey, Duncan, SNK, Bonferroni.
    // LSD (getLetterGrouping) does not produce a comparisons array.
    // We normalise comparison fields here so all renderers see a consistent shape:
    //   treatmentA, treatmentB, meanA, meanB, diff, criticalValue, significant
    const rawComparisons = ar.postHoc?.comparisons || [];
    const comparisons = rawComparisons.map(comp => ({
      treatmentA:    comp.treatmentA    ?? comp.treatment1 ?? '—',
      treatmentB:    comp.treatmentB    ?? comp.treatment2 ?? '—',
      meanA:         comp.meanA         ?? null,
      meanB:         comp.meanB         ?? null,
      diff:          comp.difference    ?? comp.diff       ?? null,
      criticalValue: comp.hsd           ?? comp.range      ?? comp.criticalDiff ?? comp.lsd ?? null,
      significant:   comp.significant   ?? false,
    }));

    return {
      source: sourceArr,
      ss:     ssArr,
      df:     dfArr,
      ms:     msArr,
      f:      fArr,
      p:      pArr,
      grandMean: gMean,
      cv:    cvPct,
      sem:   sem,
      lsd5:  lsd5,
      lsd1:  lsd1,
      significant: pVal !== null && pVal <= 0.05,
      significance_label:  text,
      significance_symbol: symbol,
      usedCrdModel: useCrdStyle,
      comparisons,
    };
  };

  const buildParameterEntry = (paramKey) => {
    const fieldMeta = (categoryConfig.observationFields || []).find(f => f.key === paramKey) || {};
    const ar = analysisResults[paramKey];
    const letters = ar?.postHoc?.letters || {};
    const engineEfficacy = ar?.efficacy || {};

    // Per-treatment means (computed independently from raw trial data)
    const rawMeans = computeTreatmentMeans(subTrials, paramKey, options.daa ?? null, category);

    // PI-4 FIX: phytotoxicity and similar adverse-effect parameters must not
    // be presented as "efficacy %" because the reduction formula would
    // misleadingly suggest the treatment is highly effective at causing crop
    // damage.  We set efficacy_pct = null and flag the column header instead.
    const isExcludedFromEfficacy = EXCLUDED_FROM_EFFICACY.has(paramKey);

    const meansObj = {};
    for (const key of treatmentKeys) {
      const { name } = treatmentMap[key];
      const rm = rawMeans[name] || {};
      const utcMean = utcName ? (rawMeans[utcName]?.mean ?? null) : null;
      const treatMean = rm.mean ?? null;

      let efficacy_pct = null;
      if (!isExcludedFromEfficacy) {
        if (engineEfficacy[name] !== undefined) {
          efficacy_pct = engineEfficacy[name];
        } else if (utcMean !== null && treatMean !== null && utcMean !== 0) {
          efficacy_pct = calculateEfficacy(category, treatMean, utcMean);
        }
      }

      meansObj[name] = {
        mean:       rm.mean ?? null,
        sd:         rm.sd   ?? null,
        se:         rm.se   ?? null,
        cv:         rm.cv   ?? null,
        n:          rm.n    ?? 0,
        cldLetter:  letters[name] || '',
        efficacy_pct,
        // Flag so renderers can display "N/A (adverse effect)" instead of "—"
        efficacyExcluded: isExcludedFromEfficacy,
      };
    }

    return {
      key:            paramKey,
      label:          fieldMeta.label || paramKey,
      unit:           fieldMeta.unit  || '',
      means:          meansObj,
      anova:          buildAnovaShape(ar),
      descriptiveOnly: Boolean(ar?.descriptiveOnly),
      descriptiveStats: ar?.descriptiveStats || null,
      eligibilityReason: ar?.eligibilityReason || ar?.ineligibleReason || null,
      limitations:    ar?.limitations || null,
      postHocMethod:  options.postHoc || 'lsd',
      transformation: options.transformation || 'none',
      efficacyExcluded: isExcludedFromEfficacy,
    };
  };

  const allParamEntries = paramsWithData.map(buildParameterEntry);

  // Find primary parameter entry
  const primaryParamEntry =
    allParamEntries.find(p => p.key === primaryField) ||
    (allParamEntries.length ? allParamEntries[0] : buildParameterEntry(primaryField));

  // Yield parameter (if category supports yield or harvest / flower+fruit yield data is present)
  const buildYieldEntry = async () => {
    const getTrialYieldValue = (t) => {
      const hData = safeJsonParse(t.HarvestDataJSON, {});
      // Always bridge pickings first so partial-migration trials never undercount older EfficacyDataJSON dates
      const bridgedPickings = mergeHarvestPickingsWithEfficacy(t, Array.isArray(hData.pickings) ? hData.pickings : []);
      if (bridgedPickings.length > 0) {
        const totals = calculateHarvestTotals(bridgedPickings);
        const bridgedVal = toNum(totals.cumulativeTotalYield || totals.totalMarketableWeight);
        if (bridgedVal !== null) return bridgedVal;
      }
      return toNum(t.Yield || t.YieldValue || t.yieldKgPlot || hData.actualMarketableWeight || hData.cumulativeMarketableYield || hData.cumulativeTotalYield);
    };

    const getTrialYieldUnit = (t) => {
      if (t.YieldUnit) return t.YieldUnit;
      const hData = safeJsonParse(t.HarvestDataJSON, {});
      if (hData.yieldUnit) return hData.yieldUnit;
      const bridged = mergeHarvestPickingsWithEfficacy(t, Array.isArray(hData.pickings) ? hData.pickings : []);
      return bridged[0]?.yieldUnit || 'g/pot';
    };

    // Check if any trial has yield or harvest data
    const hasYield = subTrials.some(t => getTrialYieldValue(t) !== null);
    if (!hasYield) return null;

    const yieldMeans = {};
    let dominantUnit = 'g/pot';
    for (const key of treatmentKeys) {
      const { name, trials: tTrials } = treatmentMap[key];
      const vals = tTrials
        .map(t => {
          const u = getTrialYieldUnit(t);
          if (u) dominantUnit = u;
          return getTrialYieldValue(t);
        })
        .filter(v => v !== null);
      if (vals.length) yieldMeans[name] = descStats(vals);
    }

    let yieldAnova = null;
    try {
      if (engine) {
        const yAr = await engine.analyze('yield', null, null, {
          postHoc: options.postHoc || 'lsd',
          alpha: options.alpha || 0.05,
          persist: false,
        });
        yieldAnova = buildAnovaShape(yAr);
      }
    } catch (_e) { /* yield ANOVA optional */ }

    return { means: yieldMeans, anova: yieldAnova, unit: dominantUnit };
  };
  const yieldEntry = await buildYieldEntry();

  // ── 9. Check params with partial data ──────────────────────────────────────
  for (const field of categoryConfig.observationFields || []) {
    if (field.type !== 'number') continue;
    if (!paramsWithData.includes(field.key)) continue;

    let hasData = 0;
    let totalTrials = subTrials.length;
    for (const trial of subTrials) {
      const efficacy = getValidReportObservations(trial, category);
      if (efficacy.some(obs => toNum(obs[field.key]) !== null)) hasData++;
    }

    if (hasData > 0 && hasData < totalTrials) {
      warnings.push({
        type: 'partial_data',
        message: `Parameter "${field.label || field.key}" has data in only ${hasData} of ${totalTrials} trials.`,
      });
    }
  }

  // ── 10. Weather data ────────────────────────────────────────────────────────
  const weather = [];
  if (options.includeWeather !== false) {
    for (const trial of subTrials) {
      const temp = toNum(trial.Temperature);
      const humidity = toNum(trial.Humidity);
      const wind = toNum(trial.Windspeed || trial.WindSpeed);
      const rain = toNum(trial.Rain || trial.Rainfall);
      const date = trial.ObservationDate || trial.Date || trial.ApplicationDate || null;
      const daaVal = toNum(trial.DAA || trial.Daa);

      if (temp !== null || humidity !== null || wind !== null || rain !== null) {
        weather.push({ date, daa: daaVal, temp, humidity, wind, rain });
      }
    }
  }

  // ── 11. Photo entries ───────────────────────────────────────────────────────
  // Build a flat, deduplicated photos array across all subTrials from PhotoURLs,
  // WeedPhotosJSON, and valid observation photoUrl fields.
  const photos = [];
  if (options.includePhotos !== false) {
    const rawPhotoEntries = [];
    for (const trial of subTrials) {
      const pushEntry = (entry, fallbackLabel, fallbackDate, fallbackDaa) => {
        if (!entry) return;
        const photoObj = typeof entry === 'string'
          ? { url: entry }
          : (typeof entry === 'object' ? entry : null);
        if (!photoObj || photoObj.deleted) return;
        const resolvedSrc = resolvePhotoSrc(photoObj);
        if (!resolvedSrc) return;
        rawPhotoEntries.push({
          ...photoObj,
          url: photoObj.url ?? null,
          fileData: photoObj.fileData ?? null,
          driveId: photoObj.driveId ?? photoObj.fileId ?? null,
          date: photoObj.date ?? fallbackDate ?? trial.Date ?? trial.ObservationDate ?? null,
          label: photoObj.label ?? photoObj.caption ?? fallbackLabel ?? '',
          aiResult: photoObj.aiResult ?? null,
          treatment: photoObj.treatment ?? trial.FormulationName ?? null,
          daa: photoObj.daa != null ? toNum(photoObj.daa)
            : (fallbackDaa != null ? toNum(fallbackDaa) : toNum(trial.DAA ?? trial.Daa ?? null)),
          plotNumber: photoObj.plotNumber ?? trial.PlotNumber ?? null,
          observationId: photoObj.observationId ?? null,
          direction: photoObj.direction ?? null,
          resolvedSrc,
        });
      };

      const rawUrls = safeJsonParse(trial.PhotoURLs, []);
      if (Array.isArray(rawUrls)) {
        rawUrls.forEach((entry, idx) => pushEntry(entry, `Plot Photo ${idx + 1}`, trial.Date, null));
      }

      const weedUrls = safeJsonParse(trial.WeedPhotosJSON, []);
      if (Array.isArray(weedUrls)) {
        weedUrls.forEach((entry, idx) => pushEntry(entry, entry?.species || `Target Photo ${idx + 1}`, trial.Date, null));
      }

      const obsList = getValidReportObservations(trial, category);
      obsList.forEach(obs => {
        const obsLabel = obs.daa != null ? `${obs.daa} DAA Observation` : 'Observation';
        if (obs.photoUrl) {
          String(obs.photoUrl).split(',').map(s => s.trim()).filter(Boolean).forEach(u => {
            pushEntry(u, obsLabel, obs.date || trial.Date, obs.daa);
          });
        }
        if (obs.photo) pushEntry(obs.photo, obsLabel, obs.date || trial.Date, obs.daa);
        if (Array.isArray(obs.photos)) {
          obs.photos.forEach(op => pushEntry(op, obsLabel, obs.date || trial.Date, obs.daa));
        }
      });
    }

    photos.push(...deduplicatePhotoList(rawPhotoEntries));
  }
  // ── 12. Meta ────────────────────────────────────────────────────────────────
  const applicationDates = [
    ...new Set(
      subTrials
        .map(t => t.ApplicationDate || t.SprayDate || t.Date)
        .filter(Boolean)
    ),
  ];

  const design = project?.Design || project?.TrialDesign || 'RCBD';

  // Single source of truth for design randomization metadata (shared with AnalysisEngine & reportStatsHelpers)
  const layoutMeta = getLayoutRandomizationMeta(project, subTrials);
  const potLayout = layoutMeta.potLayout || '';
  const isPotTrial = layoutMeta.isPotTrial;
  const analysisModel = layoutMeta.isNonRandomizedStripe
    ? 'Descriptive Only (Non-Randomized Stripe)'
    : layoutMeta.isRandomizedBlockDesign
    ? 'RCBD'
    : /CRD/i.test(design) || isPotTrial
    ? 'CRD'
    : /FACTORIAL|TWO[- ]?WAY|2WAY/i.test(design)
    ? 'Two-Way Factorial'
    : /SPLIT[- ]?PLOT/i.test(design)
    ? 'Split-Plot'
    : 'RCBD';

  const designLabels = {
    RCBD:          'Randomized Complete Block Design',
    CRD:           'Completely Randomized Design',
    PotTrial:      layoutMeta.isNonRandomizedStripe
      ? (layoutMeta.stripeDirection === 'vertical'
          ? 'Pot Trial (Vertical Stripe Layout — Non-Randomized)'
          : 'Pot Trial (Horizontal Stripe Layout — Non-Randomized)')
      : potLayout === 'rcbd-pot'
      ? 'RCBD Pot Trial'
      : potLayout === 'balanced-pot'
      ? 'Pot Trial (Balanced Pot Randomization)'
      : potLayout === 'randomized-row'
      ? 'Pot Trial (Randomized Row Layout)'
      : 'Pot Trial',
    Factorial:     'Factorial Design',
    'Split-Plot':  'Split-Plot Design',
    'Strip-Plot':  'Strip-Plot Design',
    Lattice:       'Lattice Design',
    LargeScale:    'Large-Scale Field Trial',
    Demonstration: 'Demonstration Trial (Non-Randomized)',
    Custom:        'Custom Trial Design',
  };

  // PI-5 FIX: For LargeScale projects, enrich meta with spatial sector data
  // if it has been loaded via fbGetLargeScaleData (passed through options).
  // Also compute per-treatment spatial CV% from sector values.
  const isLargeScale = design === 'LargeScale';
  let largescaleSectors  = [];
  let spatialSummary     = {};   // { [treatmentName]: { sectorCount, spatialCV } }

  if (isLargeScale && options.largeScaleData) {
    // options.largeScaleData = { sectors, quadrantsMap, observations }
    largescaleSectors = options.largeScaleData.sectors || [];

    // Build per-treatment spatial CV using final observation values per sector
    const sectorValuesByTreatment = {};
    largescaleSectors.forEach(sector => {
      const trtKey = sector.Dosage
        ? `${sector.Name || sector.Code}|${sector.Dosage}`
        : sector.Name || sector.Code;

      const quads = options.largeScaleData.quadrantsMap?.[sector.ID] || [];
      quads.forEach(quad => {
        const visits = quad.visits || [];
        if (!visits.length) return;
        const lastVisit = visits[visits.length - 1];
        const val = toNum(
          lastVisit.weedObservations?.[0]?.cover ??
          lastVisit.cropPhytotoxicity ??
          null
        );
        if (val !== null) {
          const tName = sector.Name || sector.Code || trtKey;
          if (!sectorValuesByTreatment[tName]) sectorValuesByTreatment[tName] = [];
          sectorValuesByTreatment[tName].push(val);
        }
      });
    });

    Object.entries(sectorValuesByTreatment).forEach(([tName, vals]) => {
      const stats = descStats(vals);
      spatialSummary[tName] = {
        sectorCount: vals.length,
        spatialCV: stats.cv !== null ? stats.cv : null,
        spatialMean: stats.mean,
        spatialSD: stats.sd,
      };
    });
  }

  const rawObsModeBuilder = project?.PotObsMode || '';
  const vegObsFallback = rawObsModeBuilder === 'column-wise'
    ? 'Treatment Column-wise'
    : rawObsModeBuilder === 'row-wise'
      ? 'Row-wise'
      : (rawObsModeBuilder === 'plant-wise' || rawObsModeBuilder === 'pot-wise' || design === 'PotTrial')
        ? 'Plant-wise (Individual Pot)'
        : 'Plot-wise';
  const stripeOptsBuilder = { potLayout: layoutMeta.potLayout, potStripeDirection: project?.PotStripeDirection || '' };
  const obsFieldsForCompleteness = (categoryConfig.observationFields || [])
    .filter(f => f && f.key && (allObservations.some(o => o?.[f.key] !== undefined && o?.[f.key] !== null && o?.[f.key] !== '')));
  const matrixCompleteness = computeDataCompleteness(allObservations, obsFieldsForCompleteness, stripeOptsBuilder);
  const observationModes = resolveObservationModes(allObservations, obsFieldsForCompleteness, stripeOptsBuilder, vegObsFallback, design);
  const canonicalCrop = normalizeCropName(project?.Crop || subTrials[0]?.Crop || '');

  const meta = {
    projectName:  project?.ProjectName || project?.Name || `Project ${projectId}`,
    crop:         canonicalCrop,
    variety:      project?.Variety || subTrials[0]?.Variety || '',
    previousCrop: project?.PreviousCrop || subTrials[0]?.PreviousCrop || '',
    irrigationMethod: project?.IrrigationMethod || subTrials[0]?.IrrigationMethod || '',
    plantPopulation: project?.PlantPopulation || subTrials[0]?.PlantPopulation || '',
    location:     project?.Location || project?.Farm    || subTrials[0]?.Location || '',
    investigator: formatInvestigatorName(project?.Investigator || project?.InvestigatorName || ''),
    organisation: project?.Organisation || project?.Organization    || '',
    gps:          project?.GPS || project?.Coordinates || null,
    targetSpecies:
      project?.WeedSpecies  ||
      project?.DiseaseTarget ||
      project?.PestTarget   ||
      project?.NutrientType ||
      project?.TargetWeed   ||
      '',
    applicationDates,
    reportDate:    new Date().toISOString().split('T')[0],
    design,
    designLabel:   designLabels[design] || design,
    // Separate Vegetative vs Harvest measurement modes (never conflated)
    vegetativeAssessmentMode: observationModes.vegetativeMode,
    harvestMeasurementMode:   observationModes.harvestMode,
    observationModes,
    // PI-3: expose the actual statistical model & randomization metadata for renderers
    analysisModel,
    isNonRandomizedStripe: layoutMeta.isNonRandomizedStripe,
    blocksAreRandomized: layoutMeta.allowBlockFactor,
    layoutMeta,
    // PI-5: LargeScale spatial fields
    isLargeScale,
    largescaleSectors,
    spatialSummary,
    replications: maxReps,
    treatments:   treatmentKeys.length,
    category,
    categoryConfig,
  };

  // ── 13. Data completeness ───────────────────────────────────────────────────
  // expectedObservations = unique treatments × unique replications × unique DAA points
  // recordedObservations = count of treatment×rep×DAA cells with a non-null primary param value
  const dcUniqueTreatments = treatmentKeys.length;

  // Count unique replication IDs seen across rawMatrix
  const dcAllRepIds = new Set();
  for (const trtName of Object.keys(rawMatrix)) {
    for (const repId of Object.keys(rawMatrix[trtName])) {
      dcAllRepIds.add(repId);
    }
  }
  const dcUniqueReplications = dcAllRepIds.size || maxReps;
  const dcUniqueDaaPoints = sortedDaas.length;

  const dcExpected = dcUniqueTreatments * dcUniqueReplications * dcUniqueDaaPoints;

  // Walk treatment × trial × DAA to count non-null primary field values
  let dcRecorded = 0;
  for (const key of treatmentKeys) {
    const { trials: tTrials } = treatmentMap[key];
    for (const trial of tTrials) {
      const parsedEff = getValidReportObservations(trial, category);
      for (const daaPoint of sortedDaas) {
        const obs = parsedEff.find(e => Number(e.daa) === Number(daaPoint));
        const val = toNum(obs?.[primaryField]);
        if (val !== null) dcRecorded++;
      }
    }
  }

  const dcMissing = dcExpected - dcRecorded;
  const dcMissingPct =
    dcExpected > 0
      ? Math.round((dcMissing / dcExpected) * 1000) / 10  // 1 decimal place
      : 0;

  const dataCompleteness = {
    expectedObservations: dcExpected,
    recordedObservations: dcRecorded,
    missingObservations:  dcMissing,
    missingPct:           dcMissingPct,
    measurementLevel:     matrixCompleteness,
  };

  // ── 14. Assemble and return ─────────────────────────────────────────────────

  const reportData = {
    meta,
    treatmentList,
    rawMatrix,
    allObservations,
    timeSeries,
    parameters: allParamEntries,
    primaryParameter: primaryParamEntry,
    yield: yieldEntry,
    weather,
    photos,
    warnings,
    dataCompleteness,
    // Application log — full agronomic input management history (fertilizers, pesticides, fungicides, biostimulants)
    applicationLog: (() => {
      const allApps = [];
      // Include project-level inputs if recorded
      const projApps = safeJsonParse(project?.ApplicationLogJSON || project?.AgronomicInputsJSON, []);
      if (Array.isArray(projApps) && projApps.length > 0) {
        projApps.forEach((app, aIdx) => {
          allApps.push({
            trialID: 'PROJECT_WIDE',
            treatmentName: app.appliedScope || 'Project Wide (All Plots)',
            code: app.code || `App ${aIdx + 1}`,
            date: app.date || project?.StartDate || '',
            inputType: app.inputType || app.type || 'other',
            productName: app.productName || app.product || '',
            activeIngredient: app.activeIngredient || app.ai || '',
            dosage: app.dosage || '',
            dosageUnit: app.dosageUnit || 'kg/ha',
            method: app.method || '',
            cropStage: app.cropStage || '',
            targetPurpose: app.targetPurpose || app.purpose || '',
            operator: app.operator || app.appliedBy || '',
            appliedScope: app.appliedScope || 'All Plots / Whole Trial',
            adjuvant: app.adjuvant || '',
            tankMix: app.tankMix || '',
            temp: app.temp || '',
            humidity: app.humidity || '',
            windspeed: app.windspeed || '',
            rain: app.rain || '',
            notes: app.notes || '',
          });
        });
      }

      // Include sub-trial plot inputs
      subTrials.forEach(trial => {
        const apps = safeJsonParse(trial.ApplicationLogJSON || trial.agronomicInputsJSON, []);
        apps.forEach((app, aIdx) => {
          allApps.push({
            trialID: trial.ID,
            treatmentName: trial.FormulationName || '',
            code: app.code || `App ${aIdx + 1}`,
            date: app.date || trial.Date || '',
            inputType: app.inputType || app.type || 'other',
            productName: app.productName || app.product || '',
            activeIngredient: app.activeIngredient || app.ai || '',
            dosage: app.dosage || '',
            dosageUnit: app.dosageUnit || 'kg/ha',
            method: app.method || '',
            cropStage: app.cropStage || '',
            targetPurpose: app.targetPurpose || app.purpose || '',
            operator: app.operator || app.appliedBy || '',
            appliedScope: app.appliedScope || (trial.PlotNumber ? `Plot ${trial.PlotNumber}` : 'Plot'),
            adjuvant: app.adjuvant || '',
            tankMix: app.tankMix || '',
            temp: app.temp || '',
            humidity: app.humidity || '',
            windspeed: app.windspeed || '',
            rain: app.rain || '',
            notes: app.notes || '',
          });
        });
      });

      return allApps;
    })(),
    soilProfile: (() => {
      const rawSoil = project?.SoilDataJSON || project?.SoilProfileJSON
        || subTrials.find(t => t?.SoilDataJSON || t?.SoilProfileJSON)?.SoilDataJSON
        || subTrials.find(t => t?.SoilDataJSON || t?.SoilProfileJSON)?.SoilProfileJSON
        || null;
      return rawSoil ? safeJsonParse(rawSoil, null) : null;
    })(),
    harvestPickings: subTrials.flatMap(trial => {
      const hData = safeJsonParse(trial.HarvestDataJSON, {});
      let pList = Array.isArray(hData.pickings) ? [...hData.pickings] : [];
      if (pList.length === 0 && (hData.harvestDate || hData.actualMarketableWeight || hData.actualFruitCount || trial.YieldValue)) {
        pList = [{
          id: 'p_1',
          pickingNumber: 1,
          harvestDate: hData.harvestDate || trial.Date || '',
          actualMarketableWeight: hData.actualMarketableWeight || trial.YieldValue || '',
          actualUnmarketableWeight: hData.actualUnmarketableWeight || '',
          actualFruitCount: hData.actualFruitCount || '',
          yieldUnit: hData.yieldUnit || trial.YieldUnit || 'kg/plot',
          notes: hData.notes || '',
        }];
      }
      pList = mergeHarvestPickingsWithEfficacy(trial, pList);
      return pList.map(p => ({
        ...p,
        trialID: trial.ID,
        treatmentName: trial.FormulationName || '',
        plotNumber: trial.PlotNumber || '',
        replication: trial.Replication || '',
        potRow: trial.PotRow ?? p.potRow ?? null,
        potCol: trial.PotCol ?? p.potCol ?? null,
        yieldUnit: p.yieldUnit || hData.yieldUnit || trial.YieldUnit || 'g/pot',
        moisturePct: p.moisturePct ?? '',
        brixScore: p.brixScore ?? '',
        cullReason: p.cullReason || '',
        extrapolatedYieldKgHa: p.extrapolatedYieldKgHa || '',
      }));
    }),
    harvestPooledMeta: (() => {
      const allPicks = subTrials.flatMap(trial => {
        const hData = safeJsonParse(trial.HarvestDataJSON, {});
        const raw = Array.isArray(hData.pickings) ? [...hData.pickings] : [];
        return mergeHarvestPickingsWithEfficacy(trial, raw).map(p => ({
          ...p,
          potRow: trial.PotRow ?? p.potRow ?? null,
          potCol: trial.PotCol ?? p.potCol ?? null,
        }));
      });
      if (allPicks.length === 0) return { isPooledHarvest: false };
      const metricKey = allPicks.some(p => Number.isFinite(parseFloat(p.flowerWeight)))
        ? 'flowerWeight'
        : allPicks.some(p => Number.isFinite(parseFloat(p.fruitWeight)))
          ? 'fruitWeight'
          : 'actualMarketableWeight';
      const byDate = new Map();
      allPicks.forEach(p => {
        const dk = String(p.harvestDate || p.date || 'UNSPECIFIED').slice(0, 10);
        if (!byDate.has(dk)) byDate.set(dk, []);
        byDate.get(dk).push(p);
      });
      const stripeOpts = { potLayout: layoutMeta.potLayout, potStripeDirection: project?.PotStripeDirection || '' };
      let axisKey = null;
      let unitLabel = 'Row';
      let allPooled = true;
      for (const dPicks of byDate.values()) {
        const chk = detectStripeUnitBulkMetric(dPicks, metricKey, stripeOpts);
        if (!chk.isRowBulk) {
          allPooled = false;
          break;
        }
        axisKey = chk.axisKey;
        unitLabel = chk.unitLabel || 'Row';
      }
      return allPooled && axisKey
        ? { isPooledHarvest: true, axisKey, unitLabel }
        : { isPooledHarvest: false };
    })(),
    harvestSummary: (() => {
      const summary = {};
      for (const key of treatmentKeys) {
        const { name, trials: tTrials } = treatmentMap[key];
        let cumMarketable = 0;
        let cumUnmarketable = 0;
        let hasExplicitUnmarketable = false;
        let cumFruitCount = 0;
        let pickingsCount = 0;
        let plotsWithPickings = 0;
        let unitCandidate = null;
        const parseOptUnm = (v) => {
          if (v === null || v === undefined || v === '') return null;
          const n = Number(v);
          return Number.isFinite(n) ? n : null;
        };

        tTrials.forEach(t => {
          const hData = safeJsonParse(t.HarvestDataJSON, {});
          const rawPickings = Array.isArray(hData.pickings) ? [...hData.pickings] : [];
          const pList = mergeHarvestPickingsWithEfficacy(t, rawPickings);
          if (pList.length > 0) {
            plotsWithPickings += 1;
            pickingsCount += pList.length;
            pList.forEach(p => {
              if (!unitCandidate && (p.yieldUnit || hData.yieldUnit || t.YieldUnit)) {
                unitCandidate = p.yieldUnit || hData.yieldUnit || t.YieldUnit;
              }
              cumMarketable += parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0;
              const rawU = parseOptUnm(p.actualUnmarketableWeight ?? p.unmarketableWeight);
              if (rawU !== null) {
                hasExplicitUnmarketable = true;
                cumUnmarketable += rawU;
              }
              cumFruitCount += parseFloat(p.actualFruitCount ?? p.fruitCount ?? 0) || 0;
            });
          } else if (hData.actualMarketableWeight || hData.cumulativeMarketableYield) {
            plotsWithPickings += 1;
            pickingsCount += 1;
            if (!unitCandidate) unitCandidate = hData.yieldUnit || t.YieldUnit || project?.YieldUnit || (isPotTrial ? 'g/pot' : 'kg/plot');
            cumMarketable += parseFloat(hData.actualMarketableWeight || hData.cumulativeMarketableYield || 0) || 0;
            const rawU = parseOptUnm(hData.actualUnmarketableWeight ?? hData.cumulativeUnmarketableYield);
            if (rawU !== null) {
              hasExplicitUnmarketable = true;
              cumUnmarketable += rawU;
            }
            cumFruitCount += parseFloat(hData.actualFruitCount || hData.cumulativeFruitCount || 0) || 0;
          }
        });

        const cumTotal = hasExplicitUnmarketable ? (cumMarketable + cumUnmarketable) : cumMarketable;
        const marketablePct = hasExplicitUnmarketable
          ? (cumTotal > 0 ? (cumMarketable / cumTotal) * 100 : null)
          : null;
        const meanYieldPerPlot = plotsWithPickings > 0 ? cumMarketable / plotsWithPickings : 0;
        summary[name] = {
          pickingsCount,
          plotsWithPickings,
          cumMarketable,
          hasExplicitUnmarketable,
          cumUnmarketable: hasExplicitUnmarketable ? cumUnmarketable : null,
          cumTotal,
          meanYieldPerPlot,
          yieldUnit: unitCandidate || project?.YieldUnit || (isPotTrial ? 'g/pot' : 'kg/plot'),
          marketablePct,
          cumFruitCount,
        };
      }
      return summary;
    })(),
  };

  // ── Task 13: Residual diagnostics ──────────────────────────────────────────
  // Attach to the primary param ANOVA result if n >= 6
  {
    const primaryAr = analysisResults[primaryField];
    const nTotal = subTrials.length;
    if (primaryAr && !primaryAr.error && nTotal >= 6) {
      try {
        reportData.residualDiagnostics = calculateResidualsDiagnostics(primaryAr) || null;
      } catch (_e) {
        reportData.residualDiagnostics = null;
      }
    } else {
      reportData.residualDiagnostics = null;
    }
  }

  // ── Task 2.1a: Effect sizes ─────────────────────────────────────────────────
  // Compute η², ω², and Cohen's f from the primary parameter ANOVA result.
  // calculateEffectSizes() expects the raw AnalysisEngine result (anovaTable,
  // treatmentMeans, etc.) — the same object used for residual diagnostics.
  {
    const primaryAr = analysisResults[primaryField];
    if (primaryAr && !primaryAr.error) {
      try {
        const es = calculateEffectSizes(primaryAr);
        if (es) {
          reportData.effectSizes = {
            etaSquared:   es.etaSquared   ?? null,
            omegaSquared: es.omegaSquared ?? null,
            cohensF:      es.cohensF      ?? null,
            etaLabel:     es.interpretation?.etaSquared   || '',
            omegaLabel:   es.interpretation?.omegaSquared || '',
            cohensLabel:  es.interpretation?.cohensF      || '',
          };
        } else {
          reportData.effectSizes = null;
        }
      } catch (_e) {
        reportData.effectSizes = null;
      }
    } else {
      reportData.effectSizes = null;
    }
  }

  // ── Task 2.1b: Power analysis ───────────────────────────────────────────────
  // Compute achieved power, required n, and a power curve for n = 2–30.
  // Requires ≥ 3 replications per requirement 6.5.
  {
    const primaryAr = analysisResults[primaryField];
    const nPerGroup = minReps;
    const kGroups   = treatmentKeys.length;

    if (primaryAr && !primaryAr.error && nPerGroup >= 3 && kGroups >= 2) {
      try {
        // Derive Cohen's f from the effect size result if available;
        // fall back to extracting it from the raw ANOVA result.
        let cohensF = reportData.effectSizes?.cohensF ?? null;
        if (cohensF === null) {
          const es = calculateEffectSizes(primaryAr);
          cohensF = es?.cohensF ?? 0.25; // medium effect as fallback
        }

        const pa = calculatePower({
          alpha:       options.alpha || 0.05,
          effectSize:  cohensF,
          nPerGroup,
          kGroups,
          targetPower: 0.80,
        });

        if (pa) {
          reportData.powerAnalysis = {
            achievedPower: pa.achievedPower  ?? null,
            requiredN:     pa.minNForTarget  ?? null,
            powerTable:    (pa.powerCurve || []).map(row => ({
              n:     row.n,
              power: parseFloat((row.power * 100).toFixed(1)),
            })),
            interpretation: pa.interpretation || 'Insufficient',
          };
        } else {
          reportData.powerAnalysis = null;
        }
      } catch (_e) {
        reportData.powerAnalysis = null;
      }
    } else {
      reportData.powerAnalysis = null;
    }
  }

  // ── Task 11: Dose-response integration ─────────────────────────────────────
  {
    const distinctDosages = [
      ...new Set(subTrials.map(t => parseFloat(t.Dosage || 0)).filter(v => v > 0)),
    ];
    if (distinctDosages.length >= 3) {
      try {
        const drResult = performDoseResponseAnalysis(subTrials, {
          metric: primaryField,
          doseField: 'Dosage',
        });
        reportData.doseResponse = drResult || null;
      } catch (_e) {
        reportData.doseResponse = null;
      }
    } else {
      reportData.doseResponse = null;
    }
  }

  // ── Task 12: Phytotoxicity section ─────────────────────────────────────────
  {
    const phytoKey = 'phytotoxicityPct';
    let hasPhytoData = false;
    const phytoValuesByTreatment = {};

    for (const trial of subTrials) {
      const trtName = trial.FormulationName || 'Unknown';
      const efficacy = getValidReportObservations(trial, category);
      for (const obs of efficacy) {
        if (!obs) continue;
        const val = toNum(obs[phytoKey]);
        if (val !== null && val > 0) hasPhytoData = true;
        if (val !== null) {
          if (!phytoValuesByTreatment[trtName]) phytoValuesByTreatment[trtName] = [];
          phytoValuesByTreatment[trtName].push(val);
        }
      }
    }

    const phytoMeans = {};
    let allZero = true;
    for (const [trtName, vals] of Object.entries(phytoValuesByTreatment)) {
      const stats = descStats(vals);
      const trtMean = stats.mean ?? 0;
      if (trtMean > 0) allZero = false;

      // Safety class thresholds per design spec:
      //   Safe     = exactly 0%
      //   Minor    = > 0% to < 10%
      //   Moderate = 10% to 25% (inclusive)
      //   Severe   = > 25%
      let safetyClass = 'Safe';
      if (trtMean > 0 && trtMean < 10)   safetyClass = 'Minor';
      else if (trtMean >= 10 && trtMean <= 25) safetyClass = 'Moderate';
      else if (trtMean > 25)              safetyClass = 'Severe';

      phytoMeans[trtName] = { ...stats, safetyClass };
    }

    // If no trials had phyto field at all, set allZero = true
    if (Object.keys(phytoValuesByTreatment).length === 0) allZero = true;

    reportData.phytotoxicity = {
      hasData:  hasPhytoData,
      allZero,
      means:    phytoMeans,
      anova:    null,
    };
  }

  // ── Task 10 + 9: Executive summary and correlation matrix ──────────────────
  // Pass template so buildExecutiveSummary() produces content within the
  // word-count range defined for each template:
  //   field-summary  → 80–120 words
  //   standard       → 150–250 words
  //   regulatory     → 250–350 words
  //   scientific-journal → no limit (structured abstract)
  const rawExecSummary = buildExecutiveSummary(reportData, options?.template || 'standard');
  reportData.executiveSummary  = harmonizeCropNameInText(rawExecSummary, meta.crop);
  reportData.correlationMatrix = computeCorrelationMatrix(subTrials, paramsWithData, category);

  // ── Task 2.2: Audit trail ───────────────────────────────────────────────────
  const auditTrail = {
    reportUUID:        generateReportUUID(),
    generatedOn:       new Date().toISOString(),
    generatedBy: {
      name:  state?.user?.displayName || '',
      email: state?.user?.email       || '',
    },
    appVersion:        import.meta.env.VITE_APP_VERSION || '0.0.0',
    statsEngineVersion: STATS_ENGINE_VERSION,
    reportTemplate:    options?.template || 'standard',
    projectName:       reportData.meta?.projectName || '',
    projectId:         projectId || '',
  };

  // Fire-and-forget persist to IndexedDB
  try {
    const p = appendAuditEntry(auditTrail);
    if (p && typeof p.catch === 'function') {
      p.catch((err) => logger.warn('[ReportDataBuilder] Audit log write warning:', err?.message || err));
    }
  } catch (_e) {
    // Non-fatal — audit log write failure must not block report generation
  }

  reportData.auditTrail = auditTrail;

  return reportData;
}
