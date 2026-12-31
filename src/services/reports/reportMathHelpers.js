/**
 * reportMathHelpers.js
 *
 * Pure formatting, agronomic index, and F-distribution math helpers
 * extracted from advancedReportGenerator.js (zero side effects, zero imports).
 */

/** Convert 1-based column index to Excel column letters (e.g. 7 -> G). */
export function getColumnLetter(col) {
  let letter = '';
  while (col > 0) {
    const temp = (col - 1) % 26;
    letter = String.fromCharCode(65 + temp) + letter;
    col = Math.floor((col - temp) / 26);
  }
  return letter;
}

/**
 * Strip raw LaTeX / markdown math wrappers (e.g. "$p = 0.5764$" -> "p = 0.5764"),
 * fix p-value typos, and enforce standard regulatory phrasing.
 */
export function sanitizeExcelNarrativeText(text) {
  if (!text || typeof text !== 'string') return text;
  let cleaned = text
    .replace(/\$([^$]+)\$/g, '$1')
    .replace(/\\([a-zA-Z]+)/g, '$1');

  // Fix p-value formatting typos where leading zero or decimal was dropped (e.g. "p = 6181" -> "p = 0.6181", "p = .6181" -> "p = 0.6181", "p < 001" -> "p < 0.001")
  cleaned = cleaned.replace(/\b([pP])\s*([<>=])\s*\.(\d+)\b/g, '$1 $2 0.$3');
  cleaned = cleaned.replace(/\b([pP])\s*([<>=])\s*(?!\d*\.)(\d{2,5})\b/g, '$1 $2 0.$3');

  // Enforce regulatory scientific standard: non-significance fails to reject null hypothesis but does not establish equivalence
  cleaned = cleaned.replace(/suggesting equivalent performance(?:\s+or\s+higher\s+replication\s+variability)?/gi, 'indicating that no statistically significant treatment differences were detected');
  cleaned = cleaned.replace(/demonstrating equivalent performance/gi, 'showing no statistically significant treatment differences');
  cleaned = cleaned.replace(/performed equivalently(?:\s+to\b|\s+with\b)?/gi, 'showed no statistically significant differences from');
  cleaned = cleaned.replace(/suggesting equivalence/gi, 'indicating no evidence of treatment differences');
  cleaned = cleaned.replace(/equivalent performance/gi, 'no statistically significant treatment differences');

  return cleaned.trim();
}

/**
 * Validate that an agronomic conclusion or findings narrative is complete,
 * grammatically terminated, and not truncated mid-sentence.
 */
export function isValidNarrativeConclusion(text) {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length < 60) return false;
  if (/\b(the|a|an|statistical|and|or|with|of|in|to|that|is|are|was|were|based on)\s*$/i.test(trimmed)) {
    return false;
  }
  if (!/[.!?:"')\]]$/.test(trimmed)) {
    return false;
  }
  return true;
}

/** Scientific helper: Root-to-Shoot Ratio */
export function calculateRootToShoot(obs) {
  const root = parseFloat(obs.rootBiomass);
  const shoot = parseFloat(obs.shootBiomass);
  if (!isNaN(root) && !isNaN(shoot) && shoot > 0) {
    return parseFloat((root / shoot).toFixed(3));
  }
  return null;
}

/** Scientific helper: AUDPC (Area Under Disease Progress Curve) */
export function calculateAUDPC(plotObservations, severityKey) {
  const sorted = [...plotObservations].sort((a, b) => (parseFloat(a.daa || 0)) - (parseFloat(b.daa || 0)));
  let audpc = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    const y1 = parseFloat(sorted[i][severityKey]);
    const y2 = parseFloat(sorted[i + 1][severityKey]);
    const t1 = parseFloat(sorted[i].daa || 0);
    const t2 = parseFloat(sorted[i + 1].daa || 0);
    if (!isNaN(y1) && !isNaN(y2)) {
      audpc += ((y1 + y2) / 2) * (t2 - t1);
    }
  }
  return parseFloat(audpc.toFixed(2));
}

/** Scientific helper: Nutrient Use Efficiency (NUE) */
export function calculateNUE(tMean, cMean, rate) {
  const r = parseFloat(rate);
  if (!isNaN(r) && r > 0) {
    return parseFloat(((tMean - cMean) / r).toFixed(3));
  }
  return null;
}

export function logGamma(z) {
  const g = 7;
  const c = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

export function regularizedIncompleteBeta(x, a, b) {
  if (x < 0 || x > 1) return NaN;
  if (x === 0) return 0;
  if (x === 1) return 1;
  if (x > (a + 1) / (a + b + 2)) {
    return 1 - regularizedIncompleteBeta(1 - x, b, a);
  }
  const lbeta = logGamma(a) + logGamma(b) - logGamma(a + b);
  const front = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - lbeta) / a;
  const f_eps = 1e-15;
  const max_iter = 100;
  let f = 1.0;
  let c = 1.0;
  let d = 0.0;
  for (let m = 0; m <= max_iter; m++) {
    let numerator;
    if (m === 0) numerator = 1.0;
    else if (m % 2 === 0) {
      const k = m / 2;
      numerator = (k * (b - k) * x) / ((a + 2 * k - 1) * (a + 2 * k));
    } else {
      const k = (m - 1) / 2;
      numerator = -((a + k) * (a + b + k) * x) / ((a + 2 * k) * (a + 2 * k + 1));
    }
    d = 1.0 + numerator * d;
    if (Math.abs(d) < f_eps) d = f_eps;
    d = 1.0 / d;
    c = 1.0 + numerator / c;
    if (Math.abs(c) < f_eps) c = f_eps;
    const delta = c * d;
    f = f * delta;
    if (Math.abs(delta - 1.0) < f_eps) break;
  }
  return front * (f - 1.0);
}

/** Approximate p-value from F-distribution using regularized incomplete beta function */
export function approximatePValue(f, df1, df2) {
  if (f <= 0 || isNaN(f)) return 1.0;
  const x = (df1 * f) / (df1 * f + df2);
  const pVal = 1 - regularizedIncompleteBeta(x, df1 / 2, df2 / 2);
  return isNaN(pVal) ? 1.0 : Math.max(0, Math.min(1, pVal));
}

/** Normalize date formats to DD-MMM-YYYY (e.g. 17-Jun-2026) */
export function normalizeDateString(dateStr, fallbackDate = null) {
  if (!dateStr) {
    if (fallbackDate) return normalizeDateString(fallbackDate);
    return 'N/A';
  }
  try {
    let parsedDate = null;
    const parts = dateStr.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (parts) {
      const day = parseInt(parts[1], 10);
      const month = parseInt(parts[2], 10) - 1;
      const year = parseInt(parts[3], 10);
      parsedDate = new Date(year, month, day);
    } else {
      parsedDate = new Date(dateStr);
    }

    if (isNaN(parsedDate.getTime())) {
      if (fallbackDate && fallbackDate !== dateStr) return normalizeDateString(fallbackDate);
      return 'N/A';
    }
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const d = String(parsedDate.getDate()).padStart(2, '0');
    const m = months[parsedDate.getMonth()];
    const y = parsedDate.getFullYear();
    return `${d}-${m}-${y}`;
  } catch {
    if (fallbackDate) return normalizeDateString(fallbackDate);
    return 'N/A';
  }
}

export function isReductionMetric(key, category) {
  if (!key) return false;

  const cleanKey = String(key).toLowerCase();

  // Explicit higher-is-better exceptions even inside reduction categories (Pesticide / Fungicide)
  const higherIsBetterExceptions = [
    'beneficialcount', 'beneficial', 'greenleafarea', 'planthealthscore',
  ];
  if (higherIsBetterExceptions.some(ex => cleanKey.includes(ex))) {
    return false;
  }

  // Explicit lower-is-better adverse metrics across ALL categories (including increase categories)
  const adverseKeywords = [
    'deficiency', 'severity', 'chlorosis', 'necrosis', 'pest', 'disease',
    'injury', 'mortality', 'weed', 'damage', 'incidence', 'phytotoxicity',
    'infestation', 'wilting', 'score_deficiency', 'score_injury', 'control_fail',
  ];

  if (adverseKeywords.some(keyword => cleanKey.includes(keyword))) {
    return true;
  }

  if (['herbicide', 'fungicide', 'pesticide'].includes(category)) {
    const growthKeys = ['yield', 'height', 'area', 'health', 'vigor', 'color', 'beneficial', 'quality', 'mass', 'length', 'nue', 'spad', 'biomass'];
    const isGrowth = growthKeys.some(gk => cleanKey.includes(gk));
    return !isGrowth;
  }

  return false;
}
