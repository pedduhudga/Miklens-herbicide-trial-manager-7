// src/services/advancedReportGenerator.js
// Programmatically generates a 11-sheet professional Excel report matching TOK2322C Tomato Fertility Report.
// Fully client-side, using exceljs, file-saver, jstat, and chart.js/auto.

import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import Chart from 'chart.js/auto';
import { getCategoryConfig } from '../utils/categoryConfig.js';
import { generateTextWithAI } from './multiProviderAI.js';
import { getPlotAreaHectares, safeJsonParse } from '../utils/helpers.js';
import { mergeHarvestPickingsWithEfficacy } from '../utils/harvestUtils.js';
import { getBackupProjects } from './reportDataBuilder.js';
import { calculateDAA, formatDaaLabel } from '../utils/dateUtils.js';
import { SOFTWARE_BUILD_ID } from '../utils/version.js';
import { loadReportImageAsDataUrl } from '../utils/photoUtils.js';
import { normalizeReportDateKey, isOrdinalOrStageField } from '../utils/reportDateUtils.js';
export { normalizeReportDateKey, isOrdinalOrStageField };
import {
  getColumnLetter,
  sanitizeExcelNarrativeText,
  isValidNarrativeConclusion,
  calculateRootToShoot,
  calculateAUDPC,
  calculateNUE,
  normalizeDateString,
  isReductionMetric,
} from './reports/reportMathHelpers.js';
export { sanitizeExcelNarrativeText, isValidNarrativeConclusion };

// Shared helpers `safeJsonParse` and `getBackupProjects` imported above.

// Pure column/narrative/math helpers extracted to ./reports/reportMathHelpers.js

const REPORT_AI_OPTIONS = { timeoutMs: 8000, maxTotalMs: 12000, maxAttempts: 1, maxProviders: 2 };

async function runReportAiWithBudget(prompt, systemInstruction) {
  let timer;
  try {
    return await Promise.race([
      generateTextWithAI(prompt, systemInstruction, null, REPORT_AI_OPTIONS),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Report AI narrative timed out (13s limit) — using built-in statistical summary.')), 13000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Helper to summarize observations per DAA with sample size & treatment count guard
function buildGuardedObsSummary(observations, activeFields) {
  const daaMap = {};
  (observations || []).forEach(o => {
    const daa = o.daa ?? 0;
    if (!daaMap[daa]) daaMap[daa] = [];
    daaMap[daa].push(o);
  });

  const summaryParts = [];
  const fieldsToSummarize = activeFields || [];

  Object.keys(daaMap).sort((a, b) => Number(a) - Number(b)).forEach(daa => {
    const obsAtDaa = daaMap[daa];
    const distinctTrts = new Set(obsAtDaa.map(o => o.treatmentNumber || o.treatment).filter(Boolean));
    // Exclude incomplete dates with fewer than 2 treatments so AI never treats a single control plot as a trial mean
    if (distinctTrts.size < 2) {
      summaryParts.push(`DAA ${daa} (INCOMPLETE: n=${obsAtDaa.length} plot(s), ${distinctTrts.size} treatment — excluded from trial-wide averages)`);
      return;
    }
    const fieldAverages = [];
    fieldsToSummarize.forEach(f => {
      const vals = obsAtDaa.map(o => parseFloat(o[f.key])).filter(v => !isNaN(v));
      if (vals.length > 0) {
        const avg = vals.reduce((sum, v) => sum + v, 0) / vals.length;
        fieldAverages.push(`${f.label}: ${avg.toFixed(2)} (n=${vals.length})`);
      }
    });
    if (fieldAverages.length > 0) {
      summaryParts.push(`DAA ${daa} (${obsAtDaa.length} records, ${distinctTrts.size} treatments: ${fieldAverages.join(', ')})`);
    }
  });

  return summaryParts.slice(0, 20).join('; ');
}

// Pure helper to assemble category-, design-, and harvest-method-aware AI prompt rules
// (zero hardcoded SPAD / deficiency / weed / flower / blocks / cumulative assumptions).
export function buildDynamicPromptRules({
  category,
  activeFields = [],
  design,
  designLabel,
  potLayout = '',
  potStripeDirection = '',
  cropName = '',
  anovaResults = null,
  harvestPickings = [],
  observations = [],
  treatmentNames = [],
  includeRecommendations = false,
}) {
  const fieldMeta = activeFields.map(f => `${f?.key || ''} ${f?.label || ''}`).join(' ');
  const catLower = String(category || '').toLowerCase();
  const isStripe = String(potLayout || '').toLowerCase() === 'stripe';
  const isDemoOrCustom = /demo|custom/i.test(String(design || ''));
  const hasInferential = !isStripe && !isDemoOrCustom && Boolean(anovaResults && !anovaResults.error && Number.isFinite(anovaResults.p_value));
  const hasSpadOrChl = /spad|chlorophyll/i.test(fieldMeta);
  const hasDeficiency = /deficien|chloros|necros/i.test(fieldMeta);
  const hasLeafGloss = /leafgloss|luster/i.test(fieldMeta);
  const hasFlowerStage = /flowerstage/i.test(fieldMeta);
  const hasFruitHealth = /fruithealth/i.test(fieldMeta);
  const hasWeed = catLower === 'herbicide' || /weed/i.test(fieldMeta);
  const hasPhyto = catLower === 'herbicide' || /phyto|burn|injury/i.test(fieldMeta);
  const hasNue = catLower === 'nutrition' && /\bnue\b/i.test(fieldMeta);
  const catCtx = resolveCategoryReportContext(category);
  const hasAnyYield = (harvestPickings || []).length > 0 || (observations || []).some(o =>
    ['yield', 'Yield', 'yieldKgPlot', 'flowerWeight', 'fruitWeight', 'totalFruitWeight', 'biomassWeight', 'grainWeight']
      .some(k => Number.isFinite(parseFloat(o?.[k])) && parseFloat(o[k]) > 0)
  );
  const hCtx = resolveHarvestWordingContext(harvestPickings, { activeFields, potLayout, potStripeDirection });
  const observedParamLabels = activeFields.map(f => f?.label || f?.key).filter(Boolean).join(', ') || 'recorded parameters';

  const cleanCropName = normalizeCropName(cropName);
  const rules = [
    `1. Avoid causal physiological, biological, or metabolic claims unless those parameters were directly measured. Focus strictly on the actually recorded parameters (${observedParamLabels}).`,
    hasInferential
      ? '2. Differentiate clearly between numerical differences and statistically significant differences. Do NOT call observations "uniform" across replicates unless all replicate values are identical.'
      : '2. Inferential testing was NOT performed (or was ineligible) for this trial. Describe reported means strictly as descriptive summaries and NEVER claim statistical significance, "p >= 0.05", or treatment superiority.',
    `3. Refer to the experimental design strictly as "${designLabel}". NEVER mention "RCBD", "CRD", "Blocks", or "Replications" unless they apply to "${designLabel}".`,
    `3a. CATEGORY AWARENESS: This is a "${catCtx.displayName}" trial. Use strictly ${catCtx.displayName}-appropriate agronomic terminology (${catCtx.isGrowthCategory ? 'crop growth, vigor, foliage quality, nutrient response, or yield' : catCtx.isDiseaseCategory ? 'disease severity/incidence and disease control (DCE%)' : catCtx.isPestCategory ? 'pest population/incidence and pest reduction (PRE%)' : 'weed cover/control (WCE%) and crop safety'}) and NEVER introduce terminology from unrelated trial categories unless those parameters were actually recorded.`,
    ...(cleanCropName && cleanCropName !== 'N/A' && cleanCropName !== '—'
      ? [`3b. Use the EXACT crop name "${cleanCropName}" verbatim throughout the text — do NOT respell, merge, or split it.`]
      : []),
    '4. Do NOT infer inadequate sample size or statistical power unless explicitly supported by the statistical output.',
    '5. Do NOT use the word "variance" when describing percentage differences between means; use "higher/lower numerical mean".',
    '6. ZERO BIAS TOWARDS EXPERIMENTAL TREATMENTS: Untreated controls may equal or outperform experimental treatments; report such outcomes objectively.',
    hasAnyYield
      ? (hCtx.isPooled
          ? (hCtx.isMultiPicking
              ? `7. POOLED HARVEST WORDING: ${hCtx.metricYieldPhrase} data come from pooled units divided by plants per unit — NEVER describe them as "subsampled individual weights". Distinguish cumulative ${hCtx.metricLabel.toLowerCase()} yield (summed across all picking dates, ${hCtx.rateUnit}) from final-picking mean yield per ${hCtx.unitNoun} (${hCtx.rateUnit}), keeping total pooled harvest (${hCtx.weightUnit}) clearly separate.`
              : `7. POOLED HARVEST WORDING: ${hCtx.metricYieldPhrase} data come from a single pooled harvest divided by plants per unit (${hCtx.rateUnit}) — NEVER describe them as "subsampled individual weights", "cumulative", or "final-picking". Keep total pooled harvest (${hCtx.weightUnit}) clearly separate from per-${hCtx.unitNoun} means.`)
          : (hCtx.isMultiPicking
              ? `7. HARVEST WORDING: Refer accurately to ${hCtx.metricYieldPhrase} across ${hCtx.pickingDateCount} picking dates using exact unit "${hCtx.rateUnit}".`
              : `7. HARVEST WORDING: Only a single harvest date was recorded (${hCtx.metricYieldPhrase} in "${hCtx.rateUnit}") — do NOT describe it as "cumulative" or "final-picking".`))
      : '7. STRICT YIELD INTEGRITY: No harvest or yield observations were recorded. NEVER claim zero yield or no yield response; state clearly that yield has not yet been harvested/measured.',
    '8. ONLY when CV > 20% write that relatively high variability may have reduced sensitivity to detect small differences; when CV <= 10%, describe precision as excellent.',
    '9. P-VALUE & SCALE CLARITY: Format any reported p-values with a leading zero and decimal point (e.g. "p = 0.0421"; no LaTeX delimiters). Distinguish analysed parameters from excluded/descriptive ones.',
    hasInferential
      ? '10. STRICT REGULATORY EQUIVALENCE LANGUAGE: Non-significance (p >= 0.05) fails to reject H0 and does NOT prove biological or therapeutic equivalence.'
      : '10. STRICT NON-INFERENTIAL LANGUAGE: Because no eligible inferential test ran, NEVER write "p >= 0.05", "failing to reject H0", "no statistically significant differences", or "equivalent performance".',
  ];
  if (hasDeficiency) rules.push('11. Only state that deficiency/chlorosis symptoms remained absent or minimal if recorded values are actually zero or near-zero.');
  if (hasSpadOrChl) rules.push('12. Reference SPAD/chlorophyll readings strictly as recorded instrument values without unmeasured metabolic claims.');
  if (hasLeafGloss) rules.push('13. If leaf gloss / luster (leafGlossScore) is analysed, interpret higher scores (>=7) as healthy foliar luster and lower scores (<=3) as dull/stressed foliage.');
  if (hasFlowerStage) rules.push('14. If flower stage coding is mixed (e.g. BBCH mixed with 0/1 ordinal scores), report stage frequencies neutrally and flag scale verification before comparison.');
  if (hasFruitHealth) rules.push('15. Describe recorded fruit health scores and any explicitly logged fruit disorders objectively.');
  if (hasWeed) rules.push('16. Evaluate weed control/suppression strictly from recorded weed assessment parameters.');
  if (hasPhyto) rules.push('17. Report crop phytotoxicity/safety findings strictly from recorded phytotoxicity/injury ratings.');
  if (hasNue) rules.push('18. Note that Nutrient Use Efficiency (NUE) is a derived metric calculated from yield and nitrogen rate, not directly measured.');
  if (includeRecommendations) {
    rules.push(`19. Compare all evaluated treatments collectively using exact names (${treatmentNames.join(', ')}) and provide research-oriented recommendations only (no commercial claims).`);
  }
  return rules.join('\n');
}

// Helper to generate dynamic scientific narrative using Gemini AI
async function generateNarrativeWithAI(trial, category, observations, activeFields, treatmentNames, design, anovaResults, harvestPickings = [], layoutOptions = {}) {
  try {
    const obsSummary = buildGuardedObsSummary(observations, activeFields);
    const interpretation = compileAgronomicInterpretation(observations, activeFields, treatmentNames, category, design, trial?.Date, harvestPickings, layoutOptions);
    const designNoteForPrompt = layoutOptions?.designLabel || design;
    const canonicalCrop = normalizeCropName(trial?.CropCrop || trial?.Crop || '');
    const dynamicRules = buildDynamicPromptRules({
      category,
      activeFields,
      design,
      designLabel: designNoteForPrompt,
      potLayout: layoutOptions?.potLayout || '',
      potStripeDirection: layoutOptions?.potStripeDirection || '',
      cropName: canonicalCrop,
      anovaResults,
      harvestPickings,
      observations,
      treatmentNames,
      includeRecommendations: false,
    });

    const prompt = `You are a professional agronomist. Write a concise, executive-level scientific narrative (2 paragraphs) summarizing the results of this trial.
Trial: ${trial.FormulationName || 'Test formulation'} on crop ${canonicalCrop || 'N/A'}.
Category: ${category}
Design: ${designNoteForPrompt}
Treatments Evaluated: ${treatmentNames.join(', ')}
ANOVA / Statistical Summary: ${JSON.stringify(anovaResults || {})}
Detailed Agronomic Interpretation:
${interpretation}
Observations summary: ${obsSummary}
CRITICAL INSTRUCTION:
${dynamicRules}
Do NOT use markdown headers or lists. Keep it strictly scientific, professional, and factual.`;

    const text = await runReportAiWithBudget(prompt, 'You are a professional agronomist.');
    const sanitized = sanitizeExcelNarrativeText(text);
    return sanitized ? harmonizeCropNameInText(sanitized, canonicalCrop) : null;
  } catch (e) {
    console.warn('Failed to generate AI narrative during export:', e);
    return null;
  }
}

// Helper to generate dynamic conclusions using Gemini AI
async function generateConclusionsWithAI(trial, category, activeFields, observations, treatmentNames, design, anovaResults, harvestPickings = [], layoutOptions = {}) {
  try {
    const obsSummary = buildGuardedObsSummary(observations, activeFields);
    const interpretation = compileAgronomicInterpretation(observations, activeFields, treatmentNames, category, design, trial?.Date, harvestPickings, layoutOptions);
    const designNoteForPrompt = layoutOptions?.designLabel || design;
    const canonicalCrop = normalizeCropName(trial?.CropCrop || trial?.Crop || '');
    const dynamicRules = buildDynamicPromptRules({
      category,
      activeFields,
      design,
      designLabel: designNoteForPrompt,
      potLayout: layoutOptions?.potLayout || '',
      potStripeDirection: layoutOptions?.potStripeDirection || '',
      cropName: canonicalCrop,
      anovaResults,
      harvestPickings,
      observations,
      treatmentNames,
      includeRecommendations: true,
    });

    const prompt = `You are a senior agricultural scientist. Write a bulleted list of 3 scientific conclusions and practical grower recommendations based on this trial's results.
Trial: ${trial.FormulationName || 'Test treatment'}${canonicalCrop ? ` on crop ${canonicalCrop}` : ''}
Category: ${category}
Design: ${designNoteForPrompt}
Treatments Evaluated: ${treatmentNames.join(', ')}
Observations summary: ${obsSummary}
Detailed Agronomic Interpretation:
${interpretation}
Statistical Output: ${JSON.stringify(anovaResults || {})}
CRITICAL INSTRUCTION:
${dynamicRules}
Do NOT use markdown headers or lists. Keep it strictly scientific, professional, and factual.`;

    const text = await runReportAiWithBudget(prompt, 'You are a senior agricultural scientist.');
    const sanitized = sanitizeExcelNarrativeText(text);
    return sanitized ? harmonizeCropNameInText(sanitized, canonicalCrop) : null;
  } catch (e) {
    console.warn('Failed to generate AI conclusions during export:', e);
    return null;
  }
}

// Pure QC, ANOVA, and interpretation helpers extracted to ./reports/reportStatsHelpers.js
import {
  computeDataCompleteness,
  resolveCategoryReportContext,
  normalizeCropName,
  harmonizeCropNameInText,
  resolveObservationModes,
  extractNumericMetricValue,
  validateMeasurementScale,
  detectAnomalousObservations,
  runReportQualityControlAudit,
  selectIndependentAssessmentSlice,
  detectRowLevelBulkMetric,
  detectStripeUnitBulkMetric,
  calculateSplitPlotInTimeANOVA,
  calculateAnovaRCB,
  compileAgronomicInterpretation,
  formatCvWithLowMeanSafeguard,
  resolveHarvestWordingContext,
} from './reports/reportStatsHelpers.js';
export {
  computeDataCompleteness,
  resolveCategoryReportContext,
  normalizeCropName,
  harmonizeCropNameInText,
  resolveObservationModes,
  validateMeasurementScale,
  detectAnomalousObservations,
  runReportQualityControlAudit,
  selectIndependentAssessmentSlice,
  detectRowLevelBulkMetric,
  detectStripeUnitBulkMetric,
  calculateSplitPlotInTimeANOVA,
  calculateAnovaRCB,
  compileAgronomicInterpretation,
  formatCvWithLowMeanSafeguard,
  resolveHarvestWordingContext,
};

// Local helper to calculate Excess Green (ExG) index from a base64 image (NDVI surrogate)
function calculateExGFromBase64(base64Str) {
  return new Promise((resolve) => {
    if (!base64Str || !base64Str.startsWith('data:image/')) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const scale = Math.min(1, 200 / img.width);
        canvas.width = img.width * scale;
        canvas.height = img.height * scale;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const pixels = imageData.data;
        const total = canvas.width * canvas.height;
        let sumExG = 0;
        let healthy = 0;
        let stress = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i] / 255;
          const g = pixels[i + 1] / 255;
          const b = pixels[i + 2] / 255;
          const exg = 2 * g - r - b;
          sumExG += exg;
          if (exg > 0.1) healthy++;
          else if (exg >= 0) stress++;
        }
        const mean = sumExG / total;
        resolve({
          exgMean: mean,
          healthPct: (healthy / total) * 100,
          stressPct: (stress / total) * 100
        });
      } catch (e) {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = base64Str;
  });
}

async function toBase64(src, maxPx = 400) {
  return loadReportImageAsDataUrl(src, maxPx);
}

// Local helper to convert human-readable label to camelCase key
function labelToKey(label) {
  if (!label) return '';
  const clean = label.replace(/[^a-zA-Z0-9\s]/g, '').trim();
  const parts = clean.split(/\s+/);
  return parts.map((p, idx) => {
    if (idx === 0) return p.toLowerCase();
    return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
  }).join('');
}

export class AdvancedReportGenerator {
  constructor(trialOrTrials, category = 'nutrition', project = null) {
    this.category = category;
    this.config = getCategoryConfig(category);
    this.workbook = new ExcelJS.Workbook();
    this.workbook.calcProperties.fullCalcOnLoad = true;
    
    // Find representative trial to determine if it is a PotTrial
    const isArr = Array.isArray(trialOrTrials);
    const representative = isArr ? (trialOrTrials[0] || {}) : trialOrTrials;
    
    // Attempt to lookup backup project if design or custom pot fields are needed
    const projects = getBackupProjects();
    const proj = project || projects.find(p => String(p.ID) === String(representative.ProjectID));
    this.project = proj || null;
    
    // Start with category default observation fields
    const combinedFields = [...(this.config.observationFields || [])];

    // If it's a Pot Trial, also merge the custom pot fields mapped to their camelCase keys
    if (proj?.Design === 'PotTrial' || representative?.Design === 'PotTrial') {
      const potFields = proj?.PotFields || representative?.PotFields || ['Plant Height', 'Branches', 'Flowers', 'Fruit Count', 'Yield'];
      potFields.forEach(f => {
        const key = labelToKey(f);
        if (key && !combinedFields.some(existing => existing.key === key)) {
          combinedFields.push({ key, label: f });
        }
      });
    }
    this.activeFields = combinedFields;

    // Append category-specific advanced agronomic metrics
    // NOTE: These derived metrics are only included if actual data exists for them.
    // They are added tentatively here and pruned after observations are loaded (see end of constructor).
    if (this.category === 'biostimulant') {
      if (!this.activeFields.some(existing => existing.key === 'rootToShootRatio')) {
        this.activeFields.push({ key: 'rootToShootRatio', label: 'Root-to-Shoot Ratio' });
      }
    } else if (this.category === 'fungicide') {
      if (!this.activeFields.some(existing => existing.key === 'AUDPC')) {
        this.activeFields.push({ key: 'AUDPC', label: 'AUDPC' });
      }
    } else if (this.category === 'nutrition') {
      if (!this.activeFields.some(existing => existing.key === 'nue')) {
        this.activeFields.push({ key: 'nue', label: 'Nutrient Use Efficiency (NUE)' });
      }
    }

    // Visual/morphological indicators: only tentatively added for non-herbicide categories
    // (For herbicide, dynamic discovery below includes them only if actually recorded.)
    if (this.category !== 'herbicide') {
      if (!this.activeFields.some(f => f.key === 'leafGlossScore')) {
        this.activeFields.push({ key: 'leafGlossScore', label: 'Leaf Gloss / Luster (0-10)' });
      }
      if (!this.activeFields.some(f => f.key === 'fruitHealthScore')) {
        this.activeFields.push({ key: 'fruitHealthScore', label: 'Fruit Health Score (0-10)' });
      }
      if (!this.activeFields.some(f => f.key === 'flowerStage')) {
        this.activeFields.push({ key: 'flowerStage', label: 'Flower Stage' });
      }
    }

    if (Array.isArray(trialOrTrials)) {
      // It's a list of trials (project-wide consolidated export)
      this.isProjectWide = true;
      this.trials = trialOrTrials;
      
      // Let's create a combined/representative trial object for single-trial compatibility fields
      const firstTrial = trialOrTrials[0] || {};
      const isCleanMeta = (v) => v && !/^(various|n\/a|not specified|unknown|—|-)$/i.test(String(v).trim());
      const resolvedLocation = isCleanMeta(proj?.Location)
        ? String(proj.Location).trim()
        : (trialOrTrials.find(t => isCleanMeta(t?.Location))?.Location || firstTrial.Location || 'Not specified');
      const resolvedInvestigator = isCleanMeta(proj?.Investigator)
        ? String(proj.Investigator).trim()
        : (trialOrTrials.find(t => isCleanMeta(t?.InvestigatorName))?.InvestigatorName || firstTrial.InvestigatorName || 'Project Team');
      const resolvedCrop = normalizeCropName(
        isCleanMeta(proj?.Crop)
          ? String(proj.Crop)
          : (firstTrial.CropCrop || firstTrial.Crop || 'N/A')
      ) || 'N/A';
      const resolvedStartDate = proj?.StartDate || firstTrial.Date || trialOrTrials.find(t => t?.Date)?.Date || 'N/A';

      this.trial = {
        ID: proj?.ID || `PROJ-${firstTrial.ProjectID || 'ALL'}`,
        FormulationName: firstTrial.FormulationName || 'Consolidated Project Plots',
        Crop: resolvedCrop,
        CropCrop: resolvedCrop,
        InvestigatorName: resolvedInvestigator,
        Location: resolvedLocation,
        Dosage: firstTrial.Dosage || 'Various',
        Replication: 'Multiple',
        Date: resolvedStartDate,
        Temperature: firstTrial.Temperature,
        Humidity: firstTrial.Humidity,
        Windspeed: firstTrial.Windspeed,
        Rain: firstTrial.Rain,
        SoilDataJSON: firstTrial.SoilDataJSON,
        AISummariesJSON: '{}'
      };

      const uniqueTreatments = [...new Set(trialOrTrials.map(t => t.FormulationName || 'Untreated Control'))];
      let utcIdx = uniqueTreatments.findIndex(n => /untreated|utc|negative\s*control/i.test(n));
      if (utcIdx === -1) {
        utcIdx = uniqueTreatments.findIndex(n => /control/i.test(n));
      }
      if (utcIdx === -1) {
        utcIdx = uniqueTreatments.findIndex(n => /check/i.test(n));
      }
      if (utcIdx > -1) {
        const [utc] = uniqueTreatments.splice(utcIdx, 1);
        uniqueTreatments.unshift(utc);
      }
      this.design = proj?.Design || representative?.Design || 'RCBD';
      this.treatmentNames = uniqueTreatments;

      // Aggregate all observations from all sub-trials
      this.observations = [];
      this.photos = [];
      const seenProjectPhotoKeys = new Set();
      
      trialOrTrials.forEach(t => {
        const obsList = safeJsonParse(t.EfficacyDataJSON, []).filter(o => o && !o.isInvalid && !o.isPrecluded);
        const photoList = safeJsonParse(t.PhotoURLs, []);
        const trtName = t.FormulationName || (t.IsControl ? 'Untreated Check (Control)' : 'Treated');
        let trtNum = uniqueTreatments.indexOf(trtName) + 1;
        if (trtNum === 0) trtNum = 1;
        
        // Tag observations with treatment name to distinguish them in Consolidated report
        obsList.forEach(obs => {
          const cleanedObs = { ...obs };
          (this.config.observationFields || []).forEach(f => {
            if (f.type === 'number' && cleanedObs[f.key] !== undefined && cleanedObs[f.key] !== null && cleanedObs[f.key] !== '') {
              let v = parseFloat(cleanedObs[f.key]);
              if (!isNaN(v)) {
                if (f.max === 10 && v > 10 && v <= 100) {
                  v = parseFloat((v / 10).toFixed(1));
                }
                if (f.min !== undefined && v < f.min) v = f.min;
                if (f.max !== undefined && v > f.max) v = f.max;
                cleanedObs[f.key] = v;
              }
            }
          });

          const normDateStr = normalizeDateString(obs.date, t.Date);
          const refStart = resolvedStartDate && resolvedStartDate !== 'N/A' ? resolvedStartDate : t.Date;
          // Preserve signed DAA when observation predates trial start (e.g. 12-Nov vs 13-Nov -> -1)
          let effectiveDaa = obs.daa;
          if (obs.date && refStart) {
            const signedDaa = calculateDAA(obs.date, refStart);
            if (signedDaa < 0) {
              effectiveDaa = signedDaa;
            } else if (effectiveDaa === undefined || effectiveDaa === null || effectiveDaa === '') {
              effectiveDaa = signedDaa;
            }
          }

          this.observations.push({
            ...cleanedObs,
            date: normDateStr,
            daa: effectiveDaa,
            isPreApplicationBaseline: Number(effectiveDaa) < 0,
            // Prefer authoritative live trial FormulationName / index over any stale obs.treatment
            treatment: trtName,
            treatmentNumber: trtNum,
            plot: obs.plot || t.PlotNumber || 'N/A',
            plotNumber: obs.plotNumber || t.PlotNumber || '',
            potLabel: obs.potLabel || t.PotLabel || '',
            potRow: t.PotRow ?? obs.potRow ?? obs.PotRow ?? null,
            potCol: t.PotCol ?? obs.potCol ?? obs.PotCol ?? null,
            rep: obs.rep || t.Replication || 1
          });
        });

        photoList.forEach(photo => {
          if (!photo || photo.deleted) return;
          const pKey = String(photo.driveId || photo.id || photo.url || photo.src || photo.fileData || '').trim();
          if (pKey && seenProjectPhotoKeys.has(pKey)) return;
          if (pKey) seenProjectPhotoKeys.add(pKey);
          this.photos.push({
            ...photo,
            plot: photo.plot || photo.plotNumber || t.PlotNumber || '',
            rep: photo.rep || photo.replication || t.Replication || '',
            treatment: photo.treatment || t.FormulationName || 'Untreated Control',
            treatmentNumber: photo.treatmentNumber || trtNum,
            date: normalizeDateString(photo.date, t.Date),
            label: photo.label ? `[Plot ${t.PlotNumber || ''} · ${t.FormulationName}] ${photo.label}` : `Plot ${t.PlotNumber || ''} - ${t.FormulationName}`
          });
        });
      });

      const projAppRaw = safeJsonParse(this.project?.ApplicationLogJSON || this.project?.AgronomicInputsJSON, []);
      const projApps = (Array.isArray(projAppRaw) ? projAppRaw : []).map(a => ({
        ...a,
        treatmentName: a.treatmentName || a.appliedScope || 'All Treatments',
        plotNumber: a.plotNumber || 'All Plots',
      }));
      const trialApps = trialOrTrials.flatMap(t => {
        const apps = safeJsonParse(t.ApplicationLogJSON, []);
        return (Array.isArray(apps) ? apps : []).map(a => ({
          ...a,
          treatmentName: t.FormulationName || 'Treated',
          plotNumber: t.PlotNumber || '1'
        }));
      });
      const seenAppKeys = new Set();
      this.applicationLog = [...projApps, ...trialApps].filter(a => {
        const k = [a.date || '', a.productName || a.product || '', a.dosage || '', a.plotNumber || '', a.treatmentName || ''].join('|').toLowerCase();
        if (seenAppKeys.has(k)) return false;
        seenAppKeys.add(k);
        return true;
      });

      this.harvestPickings = trialOrTrials.flatMap(t => {
        const hData = safeJsonParse(t.HarvestDataJSON, {});
        let pList = Array.isArray(hData.pickings) ? [...hData.pickings] : [];
        if (pList.length === 0 && (hData.harvestDate || hData.actualMarketableWeight || hData.actualFruitCount)) {
          pList = [{
            id: 'p_1',
            pickingNumber: 1,
            harvestDate: hData.harvestDate || t.Date,
            actualMarketableWeight: hData.actualMarketableWeight,
            actualUnmarketableWeight: hData.actualUnmarketableWeight,
            actualFruitCount: hData.actualFruitCount,
            yieldUnit: hData.yieldUnit || t.YieldUnit || 'kg/plot',
            notes: hData.notes,
            photos: hData.photos || []
          }];
        }
        // Backward-compatible read bridge for Flower & Fruit Yield saved in EfficacyDataJSON
        pList = mergeHarvestPickingsWithEfficacy(t, pList);
        const tName = t.FormulationName || 'Treated';
        const trtNum = this.treatmentNames.indexOf(tName) + 1;
        return pList.map(p => ({
          ...p,
          yieldUnit: p.yieldUnit || hData.yieldUnit || t.YieldUnit || 'g/pot',
          treatmentName: tName,
          treatmentNumber: trtNum > 0 ? trtNum : undefined,
          rep: t.Replication || t.Block || 1,
          plotNumber: t.PlotNumber || t.PotLabel || '1',
          potRow: t.PotRow ?? p.potRow ?? null,
          potCol: t.PotCol ?? p.potCol ?? null,
        }));
      });

      this.soil = safeJsonParse(firstTrial.SoilDataJSON, null);
    } else {
      // Single trial mode
      this.isProjectWide = false;
      this.trial = trialOrTrials;
      this.design = proj?.Design || representative?.Design || 'RCBD';
      
      const rawObs = safeJsonParse(trialOrTrials.EfficacyDataJSON, []).filter(o => o && !o.isInvalid && !o.isPrecluded);
      const currentTrt = trialOrTrials.IsControl
        ? 'Untreated Check (Control)'
        : (trialOrTrials.FormulationName || 'Test Treatment');

      let obsTrts = [...new Set(rawObs.map(o => o.treatment).filter(Boolean))];
      if (!obsTrts.includes(currentTrt)) {
        obsTrts.push(currentTrt);
      }
      let controlIdx = obsTrts.findIndex(n => /untreated|utc|negative\s*control/i.test(n));
      if (controlIdx === -1) {
        controlIdx = obsTrts.findIndex(n => /control/i.test(n));
      }
      if (controlIdx === -1) {
        controlIdx = obsTrts.findIndex(n => /check/i.test(n));
      }
      if (controlIdx > -1) {
        const [ctl] = obsTrts.splice(controlIdx, 1);
        obsTrts.unshift(ctl);
      } else if (!trialOrTrials.IsControl) {
        // If single tested product, provide reference Control label for contrast
        obsTrts.unshift('Untreated Check (Control)');
      }
      this.treatmentNames = obsTrts;

      this.observations = rawObs.map(obs => {
        const cleanedObs = { ...obs };
        (this.config.observationFields || []).forEach(f => {
          if (f.type === 'number' && cleanedObs[f.key] !== undefined && cleanedObs[f.key] !== null && cleanedObs[f.key] !== '') {
            let v = parseFloat(cleanedObs[f.key]);
            if (!isNaN(v)) {
              if (f.max === 10 && v > 10 && v <= 100) {
                v = parseFloat((v / 10).toFixed(1));
              }
              if (f.min !== undefined && v < f.min) v = f.min;
              if (f.max !== undefined && v > f.max) v = f.max;
              cleanedObs[f.key] = v;
            }
          }
        });

        const trtName = obs.treatment || currentTrt;
        let trtNum = this.treatmentNames.indexOf(trtName) + 1;
        if (trtNum === 0) {
          this.treatmentNames.push(trtName);
          trtNum = this.treatmentNames.length;
        }
        return {
          ...cleanedObs,
          date: normalizeDateString(obs.date, trialOrTrials.Date),
          treatmentNumber: trtNum,
          treatment: trtName,
          plot: obs.plot || trialOrTrials.PlotNumber || '1',
          rep: obs.rep || trialOrTrials.Replication || 1
        };
      });

      const projAppSingle = safeJsonParse(this.project?.ApplicationLogJSON || this.project?.AgronomicInputsJSON, []);
      const apps = safeJsonParse(trialOrTrials.ApplicationLogJSON, []);
      const seenSingleAppKeys = new Set();
      this.applicationLog = [
        ...(Array.isArray(projAppSingle) ? projAppSingle : []).map(a => ({
          ...a,
          treatmentName: a.treatmentName || a.appliedScope || 'All Treatments',
          plotNumber: a.plotNumber || 'All Plots',
        })),
        ...(Array.isArray(apps) ? apps : []).map(a => ({
          ...a,
          treatmentName: currentTrt,
          plotNumber: trialOrTrials.PlotNumber || '1'
        })),
      ].filter(a => {
        const k = [a.date || '', a.productName || a.product || '', a.dosage || '', a.plotNumber || '', a.treatmentName || ''].join('|').toLowerCase();
        if (seenSingleAppKeys.has(k)) return false;
        seenSingleAppKeys.add(k);
        return true;
      });

      const hData = safeJsonParse(trialOrTrials.HarvestDataJSON, {});
      let pList = Array.isArray(hData.pickings) ? [...hData.pickings] : [];
      if (pList.length === 0 && (hData.harvestDate || hData.actualMarketableWeight || hData.actualFruitCount)) {
        pList = [{
          id: 'p_1',
          pickingNumber: 1,
          harvestDate: hData.harvestDate || trialOrTrials.Date,
          actualMarketableWeight: hData.actualMarketableWeight,
          actualUnmarketableWeight: hData.actualUnmarketableWeight,
          actualFruitCount: hData.actualFruitCount,
          yieldUnit: hData.yieldUnit || trialOrTrials.YieldUnit || 'kg/plot',
          notes: hData.notes,
          photos: hData.photos || []
        }];
      }
      // Backward-compatible read bridge for Flower & Fruit Yield saved in EfficacyDataJSON
      pList = mergeHarvestPickingsWithEfficacy(trialOrTrials, pList);
      this.harvestPickings = pList.map(p => ({
        ...p,
        yieldUnit: p.yieldUnit || hData.yieldUnit || trialOrTrials.YieldUnit || 'g/pot',
        treatmentName: currentTrt,
        treatmentNumber: this.treatmentNames.indexOf(currentTrt) + 1 || 1,
        rep: trialOrTrials.Replication || trialOrTrials.Block || 1,
        plotNumber: trialOrTrials.PlotNumber || trialOrTrials.PotLabel || '1'
      }));

      const seenSinglePhotoKeys = new Set();
      this.photos = safeJsonParse(trialOrTrials.PhotoURLs, [])
        .filter(photo => {
          if (!photo || photo.deleted) return false;
          const pKey = String(photo.driveId || photo.id || photo.url || photo.src || photo.fileData || '').trim();
          if (pKey && seenSinglePhotoKeys.has(pKey)) return false;
          if (pKey) seenSinglePhotoKeys.add(pKey);
          return true;
        })
        .map(photo => {
          return {
            ...photo,
            date: normalizeDateString(photo.date, trialOrTrials.Date)
          };
        });
      this.soil = safeJsonParse(trialOrTrials.SoilDataJSON, null);
    }

    // Dynamically discover any extra numeric observation keys (custom / ad-hoc measurements)
    const META_OBS_KEYS = new Set([
      'daa', 'rep', 'replication', 'plot', 'plotnumber', 'treatmentnumber', 'treatment',
      'harvest', 'harvestnumber', 'samplecount', 'date', 'timestamp', 'isbaseline',
      'isinvalid', 'ispreapplicationbaseline', 'id', 'source', 'notes', 'status',
      'weedstatus', 'weedcovermode', 'label', 'potlabel', 'potrow', 'potcol',
      'category', 'totalfruitweight', 'flowerstage',
      'updatedat', 'recordedat', 'createdat',
      'weathertemp', 'weatherhumidity', 'weatherwind', 'weatherrain',
      'soiltemp', 'soilmoisture', 'cumulativerainsinceapp', 'gddsinceapp',
      'weathertempatobs', 'weatherhumidityatobs', 'weatherwindatobs',
      'ispooled', 'harvestunit', 'pooledtotal', 'plantsinunit', 'pooledtotalsbyfield',
    ]);
    const normalizeFieldKey = (k) => String(k || '').toLowerCase().replace(/[\s_-]+/g, '');
    const parseStrictObsNum = (raw) => {
      if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
      const s = String(raw).trim();
      return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
    };
    const existingFieldKeysLower = new Set(this.activeFields.map(f => normalizeFieldKey(f.key)));
    const humanizeKey = (k) => k
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
    this.observations.forEach(obs => {
      if (!obs || typeof obs !== 'object') return;
      Object.keys(obs).forEach(k => {
        const kl = normalizeFieldKey(k);
        if (!kl || META_OBS_KEYS.has(kl) || existingFieldKeysLower.has(kl)) return;
        const raw = obs[k];
        if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean' || typeof raw === 'object') return;
        const num = parseStrictObsNum(raw);
        if (!Number.isFinite(num)) return;
        existingFieldKeysLower.add(kl);
        this.activeFields.push({ key: k, label: humanizeKey(k) });
      });
    });

    // Prune derived metrics (NUE, AUDPC, rootToShootRatio) that have zero actual data
    this.activeFields = this.activeFields.filter(f => {
      const isDerived = ['nue', 'AUDPC', 'audpc', 'rootToShootRatio'].includes(f.key);
      if (!isDerived) return true;
      return this.observations.some(obs => {
        const val = parseFloat(obs[f.key]);
        return !isNaN(val) && val !== 0;
      });
    });

    // Filter out any active fields that have absolutely NO observations recorded
    this.skippedFields = [];
    const fieldsToKeep = [];

    this.activeFields.forEach(f => {
      const hasAnyData = this.observations.some(obs => {
        const val = obs[f.key];
        if (val === undefined || val === null || val === '') return false;
        if (f.key === 'flowerStage') return String(val).trim().length > 0;
        const num = parseFloat(val);
        if (isNaN(num)) return false;
        if (f.key === 'fruitHealthScore') return num > 0;
        return true;
      });

      if (hasAnyData) {
        fieldsToKeep.push(f);
      } else {
        const reason = f.key === 'fruitHealthScore' ? 'No fruit present in observed plots'
          : f.key === 'flowerStage' ? 'No flowers present in observed plots'
          : 'No observations recorded';
        this.skippedFields.push({ ...f, reason });
      }
    });

    this.activeFields = fieldsToKeep;

    // Analyze for duplicate values within subsamples (subsample/pot copy warning)
    let potReplicatesCount = 0;
    let identicalPotReplicatesCount = 0;
    const trtRepGroups = {};

    this.observations.forEach(obs => {
      const key = `${obs.treatmentNumber}_${obs.replication}_${obs.date || obs.daa || ''}`;
      if (!trtRepGroups[key]) trtRepGroups[key] = [];
      trtRepGroups[key].push(obs);
    });

    Object.values(trtRepGroups).forEach(group => {
      if (group.length > 1) {
        potReplicatesCount++;
        // Check if all active fields have identical values across all observations in this group
        let allFieldsIdentical = true;
        this.activeFields.forEach(f => {
          const firstVal = group[0][f.key];
          const allSame = group.every(obs => String(obs[f.key]) === String(firstVal));
          if (!allSame) {
            allFieldsIdentical = false;
          }
        });
        if (allFieldsIdentical) {
          identicalPotReplicatesCount++;
        }
      }
    });

    this.duplicatePotWarning = false;
    if (potReplicatesCount > 0 && identicalPotReplicatesCount === potReplicatesCount) {
      this.duplicatePotWarning = true;
    }
  }

  getPotStripeOptions() {
    return {
      potLayout: this.project?.PotLayout || '',
      potStripeDirection: this.project?.PotStripeDirection || '',
    };
  }

  /**
   * Dynamically derives consistent non-randomized stripe geometry metadata
   * (zero hardcoded 8, 4, 2, or 32 constants) for parity across all worksheets.
   */
  getStripeGeometryMeta() {
    const proj = this.project || {};
    const isNonRandStripe = this.design === 'PotTrial' && String(proj?.PotLayout || '').toLowerCase() === 'stripe';
    const isHorizStripe = String(proj?.PotStripeDirection || '').toLowerCase().includes('horizontal');
    const axisProp = isHorizStripe ? 'PotRow' : 'PotCol';
    const axisLower = isHorizStripe ? 'potRow' : 'potCol';
    const axisLabel = isHorizStripe ? 'Row' : 'Column';
    const axisPlural = isHorizStripe ? 'rows' : 'columns';
    const axisPluralCap = isHorizStripe ? 'Rows' : 'Columns';

    const stripeMap = new Map();
    const stripeTrtMap = new Map();
    (this.trials || []).forEach(t => {
      const rawKey = t?.[axisProp] ?? t?.[axisLower];
      if (rawKey === undefined || rawKey === null || String(rawKey).trim() === '') return;
      const k = String(rawKey).trim();
      if (!stripeMap.has(k)) stripeMap.set(k, 0);
      stripeMap.set(k, stripeMap.get(k) + 1);
      const tName = t.FormulationName || 'Untreated Control';
      if (!stripeTrtMap.has(tName)) stripeTrtMap.set(tName, new Set());
      stripeTrtMap.get(tName).add(k);
    });

    const potRows = proj?.PotRows ? parseInt(proj.PotRows, 10) : null;
    const potCols = proj?.PotCols ? parseInt(proj.PotCols, 10) : null;
    const stripeCount = stripeMap.size || (isHorizStripe ? (potRows || 0) : (potCols || 0));
    const potsPerStripeArr = Array.from(stripeMap.values());
    let potsPerStripeLabel = '';
    if (potsPerStripeArr.length > 0) {
      const minP = Math.min(...potsPerStripeArr);
      const maxP = Math.max(...potsPerStripeArr);
      potsPerStripeLabel = minP === maxP ? String(minP) : `${minP}–${maxP}`;
    } else if (isHorizStripe && potCols) {
      potsPerStripeLabel = String(potCols);
    } else if (!isHorizStripe && potRows) {
      potsPerStripeLabel = String(potRows);
    }

    const stripesPerTrtArr = Array.from(stripeTrtMap.values()).map(s => s.size);
    let stripesPerTrtLabel = '';
    if (stripesPerTrtArr.length > 0) {
      const minS = Math.min(...stripesPerTrtArr);
      const maxS = Math.max(...stripesPerTrtArr);
      stripesPerTrtLabel = minS === maxS ? `${minS} per treatment` : `${minS}–${maxS} per treatment`;
    }

    const totalPots = (Array.isArray(this.trials) && this.trials.length > 0)
      ? this.trials.length
      : ((potRows && potCols) ? potRows * potCols : this.observations.length);

    let harvestUnitsLabel = '';
    if (Array.isArray(this.harvestPickings) && this.harvestPickings.length > 0) {
      const hUnits = new Set();
      this.harvestPickings.forEach(p => {
        const rawU = p?.[axisLower] ?? p?.[axisProp];
        if (rawU !== undefined && rawU !== null && String(rawU).trim() !== '') {
          hUnits.add(String(rawU).trim());
        }
      });
      if (hUnits.size > 0) {
        harvestUnitsLabel = `${hUnits.size} physical ${hUnits.size === 1 ? axisLabel.toLowerCase() : axisPlural}`;
      }
    }

    return {
      isNonRandStripe,
      isHorizStripe,
      axisProp,
      axisLabel,
      axisPlural,
      axisPluralCap,
      stripeCount,
      potsPerStripeLabel,
      stripesPerTrtLabel,
      physicalStripesLabel: stripeCount > 0
        ? (stripesPerTrtLabel ? `${stripeCount} (${stripesPerTrtLabel})` : String(stripeCount))
        : '—',
      totalPots,
      harvestUnitsLabel,
    };
  }

  getDesignLabel(variant = 'long') {
    const rawDesign = String(this.design || '').trim();
    const dLower = rawDesign.toLowerCase();
    if (dLower === 'crd') return 'Completely Randomized Design (CRD)';
    if (dLower === 'split-plot' || dLower === 'splitplot') return 'Split-Plot Design';
    if (dLower === 'strip-plot' || dLower === 'stripplot') return 'Strip-Plot Design';
    if (dLower === 'lattice') return 'Lattice Design';
    if (dLower === 'factorial') return 'Factorial Design';
    if (dLower === 'largescale' || dLower === 'large-scale') return 'Large-Scale Field Trial';
    if (dLower === 'demonstration' || dLower === 'demo') return 'Demonstration Trial (Non-Randomized)';
    if (dLower === 'custom') return 'Custom Trial Design';
    if (dLower === 'pottrial') {
      const rawLayout = String(this.project?.PotLayout || '').toLowerCase();
      const isHoriz = String(this.project?.PotStripeDirection || '').toLowerCase().includes('horizontal');
      if (rawLayout === 'rcbd-pot') {
        return variant === 'short'
          ? 'RCBD Pot Trial'
          : 'Randomized Complete Block Pot Trial (RCBD Pot Trial)';
      }
      if (rawLayout === 'stripe') {
        return isHoriz
          ? 'Pot Trial (Horizontal Stripe Layout — Non-Randomized)'
          : 'Pot Trial (Vertical Stripe Layout — Non-Randomized)';
      }
      if (rawLayout === 'randomized-row') {
        return 'Pot Trial (Randomized Row Layout)';
      }
      if (rawLayout === 'balanced-pot') {
        return 'Pot Trial (Balanced Pot Randomization)';
      }
      return 'Pot Trial';
    }
    if (dLower === 'rcbd' || !rawDesign) return 'Randomized Complete Block Design (RCBD)';
    return rawDesign;
  }

  matchesTreatment(obs, trtNum, trtName) {
    if (!obs) return false;
    if (obs.treatmentNumber !== undefined && obs.treatmentNumber !== null) {
      if (Number(obs.treatmentNumber) === Number(trtNum)) return true;
    }
    if (obs.treatment && trtName) {
      if (String(obs.treatment).trim().toLowerCase() === String(trtName).trim().toLowerCase()) return true;
    }
    if (!obs.treatment && !obs.treatmentNumber && Number(trtNum) === 1) return true;
    return false;
  }

  async processObservationsWithAI() {
    // SCIENTIFIC INTEGRITY GUARANTEE:
    // NEVER fabricate or impute missing field observations (e.g. visualVigor = 8,
    // plantHeight = 40 + daa*1.5, ndvi = 0.75) when a parameter was not actually recorded
    // on a given date. Unmeasured cells MUST remain empty so missing-data reporting and
    // per-date independent ANOVA reflect genuine field observations only.

    // Perform ONLY genuine derived agronomic calculations when their measured inputs exist:
    // A. Root-to-Shoot Ratio for Biostimulant trials
    if (this.category === 'biostimulant') {
      this.observations.forEach(obs => {
        const r2s = calculateRootToShoot(obs);
        if (r2s !== null) {
          obs.rootToShootRatio = r2s;
        }
      });
    }

    // B. AUDPC for Fungicide trials (only if >= 2 dates have valid diseaseSeverity)
    if (this.category === 'fungicide') {
      const plotGroups = new Map();
      this.observations.forEach(o => {
        const groupKey = `${o.treatmentNumber || o.treatment || 1}_${o.plotNumber || o.plot || 1}_${o.rep || 1}`;
        if (!plotGroups.has(groupKey)) plotGroups.set(groupKey, []);
        plotGroups.get(groupKey).push(o);
      });
      plotGroups.forEach(plotObs => {
        const validSevCount = plotObs.filter(o => o.diseaseSeverity !== undefined && o.diseaseSeverity !== null && o.diseaseSeverity !== '' && !isNaN(parseFloat(o.diseaseSeverity))).length;
        if (validSevCount >= 2) {
          const audpcVal = calculateAUDPC(plotObs, 'diseaseSeverity');
          plotObs.forEach(o => {
            o.AUDPC = audpcVal;
          });
        }
      });
    }

    // C. Nutrient Use Efficiency (NUE) for Nutrition trials — per non-control treatment using its own dosage rate
    if (this.category === 'nutrition') {
      const hasActualYield = this.observations.some(o => {
        const raw = o.yield ?? o.yieldKgPlot;
        return raw !== undefined && raw !== null && raw !== '' && Number.isFinite(parseFloat(raw));
      });
      if (hasActualYield) {
        const plotSize = this.trial.plotSize || this.trial.PlotSize || this.trial.plot_size || this.trial.Plot_Size;
        const areaHa = getPlotAreaHectares(plotSize);

        const getYieldInKgHa = (o) => {
          const raw = o.yield ?? o.yieldKgPlot;
          if (raw === undefined || raw === null || raw === '') return null;
          const rawYield = parseFloat(raw);
          if (!Number.isFinite(rawYield)) return null;
          return areaHa > 0 ? rawYield / areaHa : rawYield;
        };

        const cYields = this.observations
          .filter(o => parseInt(o.treatmentNumber || 1, 10) === 1)
          .map(getYieldInKgHa).filter(v => v !== null);

        if (cYields.length > 0) {
          const cMeanYield = cYields.reduce((a, b) => a + b, 0) / cYields.length;
          const trtNums = [...new Set(this.observations.map(o => parseInt(o.treatmentNumber || 1, 10)).filter(n => n > 1))];
          trtNums.forEach(trtNum => {
            const trtObs = this.observations.filter(o => parseInt(o.treatmentNumber || 1, 10) === trtNum);
            const tYields = trtObs.map(getYieldInKgHa).filter(v => v !== null);
            if (tYields.length === 0) return;
            const tMeanYield = tYields.reduce((a, b) => a + b, 0) / tYields.length;
            const trtName = this.treatmentNames[trtNum - 1] || trtObs[0]?.treatment;
            const matchingTrial = this.isProjectWide && Array.isArray(this.trials)
              ? this.trials.find(t => String(t.FormulationName || '').trim().toLowerCase() === String(trtName || '').trim().toLowerCase())
              : this.trial;
            const parsedDose = parseFloat(matchingTrial?.Dosage ?? this.trial?.Dosage);
            const appliedRate = Number.isFinite(parsedDose) && parsedDose > 0 ? parsedDose : 1;
            const nueVal = calculateNUE(tMeanYield, cMeanYield, appliedRate);
            if (nueVal !== null) {
              trtObs.forEach(obs => {
                obs.nue = nueVal;
              });
            }
          });
        }
      }
    }
  }

  validateData() {
    const warnings = [];
    
    // Helper to zero-out time portion of Date objects
    const getZeroedDate = (d) => {
      if (!d || isNaN(d.getTime())) return null;
      const zeroed = new Date(d);
      zeroed.setHours(0, 0, 0, 0);
      return zeroed;
    };

    // 1. Check trial start date
    let startDate = null;
    if (this.trial.Date) {
      const parts = this.trial.Date.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
      if (parts) {
        startDate = new Date(parseInt(parts[3], 10), parseInt(parts[2], 10) - 1, parseInt(parts[1], 10));
      } else {
        startDate = new Date(this.trial.Date);
      }
    }
    const sDateZero = getZeroedDate(startDate);

    // Group unique DAA by date
    const daaByDate = {};
    const seenPlotsAtDaa = {};
    const trtDaaCounts = {};
    const trtRepSets = {};

    const baselineDateCounts = {};

    // 2. Check observations
    this.observations.forEach((obs, idx) => {
      const daa = obs.daa ?? 0;
      const trt = obs.treatment || 'Untreated Check (Control)';
      const rep = obs.rep || obs.replication || 1;
      const plot = obs.plotNumber || obs.plot || (idx + 1);

      if (!trtRepSets[trt]) trtRepSets[trt] = new Set();
      trtRepSets[trt].add(rep);

      if (!trtDaaCounts[trt]) trtDaaCounts[trt] = {};
      trtDaaCounts[trt][daa] = (trtDaaCounts[trt][daa] || 0) + 1;

      const plotKey = `${daa}_${plot}_${rep}`;
      if (seenPlotsAtDaa[plotKey]) {
        warnings.push(`Duplicate Entry Warning: Replicated plot/pot combination (${plot}, Rep ${rep}) recorded multiple times at DAA ${daa}.`);
      }
      seenPlotsAtDaa[plotKey] = true;

      if (!obs.treatment) {
        warnings.push(`Observation #${idx + 1}: Missing treatment name.`);
      }

      if (obs.date && startDate && !isNaN(startDate.getTime())) {
        let obsDate = null;
        const oParts = obs.date.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
        if (oParts) {
          obsDate = new Date(parseInt(oParts[3], 10), parseInt(oParts[2], 10) - 1, parseInt(oParts[1], 10));
        } else {
          obsDate = new Date(obs.date);
        }
        
        const oDateZero = getZeroedDate(obsDate);
        if (oDateZero && sDateZero && oDateZero < sDateZero) {
          const daysBefore = Math.round((sDateZero - oDateZero) / (1000 * 60 * 60 * 24));
          const bKey = `${obs.date}|${daysBefore}`;
          baselineDateCounts[bKey] = (baselineDateCounts[bKey] || 0) + 1;
        }
      }

      if (obs.daa !== undefined && obs.daa !== null) {
        const daaNum = Number(obs.daa);
        if (obs.date) {
          const dStr = obs.date;
          if (!daaByDate[dStr]) daaByDate[dStr] = [];
          daaByDate[dStr].push(daaNum);
        }
      }

      // Check for impossible values
      this.activeFields.forEach(f => {
        const val = parseFloat(obs[f.key]);
        if (!isNaN(val)) {
          if (val < 0) {
            warnings.push(`Observation #${idx + 1}: Impossible negative value (${val}) recorded for ${f.label}.`);
          }
          if (f.key === 'ndvi' && val > 1.0) {
            warnings.push(`Observation #${idx + 1}: Impossible NDVI value (${val} > 1.0) recorded.`);
          }
          if (/spad|chlorophyll/i.test(f.key) && val > 150) {
            warnings.push(`Observation #${idx + 1}: Unrealistic chlorophyll/SPAD value (${val}) recorded.`);
          }
          if (/percent|pct|cover|severity/i.test(f.key) && val > 100) {
            warnings.push(`Observation #${idx + 1}: Percentage value (${val}% > 100%) recorded for ${f.label}.`);
          }
        }
      });

      const repVal = obs.rep || obs.replication;
      if (repVal === undefined || repVal === null || repVal === '') {
        warnings.push(`Observation #${idx + 1}: Missing replication number.`);
      }
    });

    // Verify DAA chronological progression across unique dates
    const sortedDates = Object.keys(daaByDate).sort((a,b) => {
      const aParts = a.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
      const bParts = b.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
      const aD = aParts ? new Date(parseInt(aParts[3],10), parseInt(aParts[2],10)-1, parseInt(aParts[1],10)) : new Date(a);
      const bD = bParts ? new Date(parseInt(bParts[3],10), parseInt(bParts[2],10)-1, parseInt(bParts[1],10)) : new Date(b);
      return aD - bD;
    });

    let sequenceError = false;
    let lastDaaVal = -1;
    sortedDates.forEach(dStr => {
      const daas = daaByDate[dStr];
      const avgDaa = daas.reduce((sum,v) => sum+v, 0) / daas.length;
      if (avgDaa < lastDaaVal) {
        sequenceError = true;
      }
      lastDaaVal = avgDaa;
    });

    if (sequenceError) {
      warnings.push("Chronological Warning: DAA values do not follow a strictly sequential progression over time.");
    }

    // Check missing observations for a treatment at a DAA
    const uniqueDaas = [...new Set(this.observations.map(o => o.daa ?? 0))];
    this.treatmentNames.forEach(trtName => {
      uniqueDaas.forEach(daa => {
        if (!trtDaaCounts[trtName] || !trtDaaCounts[trtName][daa]) {
          warnings.push(`Missing Observation: Treatment "${trtName}" has no data recorded at DAA ${daa}.`);
        }
      });
    });

    // Unequal replication counts check
    const repCounts = Object.entries(trtRepSets).map(([trt, set]) => ({ trt, count: set.size }));
    if (repCounts.length > 1) {
      const firstCount = repCounts[0].count;
      const isUnequal = repCounts.some(rc => rc.count !== firstCount);
      if (isUnequal) {
        const countsStr = repCounts.map(rc => `"${rc.trt}": ${rc.count} reps`).join(', ');
        warnings.push(`Experimental Bias Warning: Unequal replication counts detected across treatments (${countsStr}).`);
      }
    }

    if (this.treatmentNames.length < 2) {
      warnings.push("Experimental Design Warning: Less than 2 distinct treatments found. Efficacy comparison is limited.");
    }

    const seenTrts = new Set();
    this.treatmentNames.forEach(tName => {
      if (seenTrts.has(tName)) {
        warnings.push(`Duplicate Treatment detected: ${tName}`);
      }
      seenTrts.add(tName);
    });

    if (this.duplicatePotWarning) {
      warnings.push('Duplicate Subsamples Alert: Every pot within a treatment × replication block has identical measurements. The data appear to be plot-level measurements copied to multiple pots; recommend analysing block means rather than treating each pot as an independent replicate.');
    }

    // Summarize Pre-Application Baseline dates cleanly (1 summary entry per date instead of repeating per plot)
    Object.entries(baselineDateCounts).forEach(([bKey, count]) => {
      const [bDate, daysBefore] = bKey.split('|');
      warnings.push(`Pre-Application Baseline Date (${bDate}, DAA -${daysBefore}): ${count} plot observation(s) recorded ${daysBefore} day(s) before Trial Start Date (${this.trial.Date || 'N/A'}); classified as pre-application baseline and kept separate from post-application treatment-effect ANOVA.`);
    });

    // Measurement scale consistency check across all active fields (e.g. BBCH 61 mixed with 0/1 ordinal Flower Stage)
    this.scaleValidationReports = {};
    this.activeFields.forEach(f => {
      const report = validateMeasurementScale(this.observations, f, this.treatmentNames);
      this.scaleValidationReports[f.key] = report;
      if (report.warningMessage) {
        warnings.push(report.warningMessage);
      }
    });

    // Anomalous / extreme outlier detection on continuous numeric parameters (flags for field verification WITHOUT altering data)
    const anomalies = detectAnomalousObservations(this.observations, this.activeFields);
    this.detectedAnomalies = anomalies;
    anomalies.forEach(a => {
      warnings.push(a.message);
    });

    return warnings;
  }

  collapsePooledMetricObservations(observations, metricKey) {
    const sourceRows = Array.isArray(observations) ? observations : [];
    const stripeOpts = this.getPotStripeOptions();
    const dateGroups = new Map();
    sourceRows.forEach(o => {
      const raw = o?.[metricKey];
      if (raw === undefined || raw === null || raw === '') return;
      const num = parseFloat(raw);
      if (!Number.isFinite(num)) return;
      const dKey = normalizeReportDateKey(o?.date) || String(o?.date || 'SINGLE');
      if (!dateGroups.has(dKey)) dateGroups.set(dKey, []);
      dateGroups.get(dKey).push(o);
    });

    if (dateGroups.size === 0) {
      return { isPooled: false, axisKey: null, unitLabel: null, rows: sourceRows, dateCount: 0, physicalUnitCount: 0, totalUnitDates: 0 };
    }

    let axisKey = null;
    let unitLabel = 'Row';
    let allDatesPooled = true;
    for (const dRows of dateGroups.values()) {
      const check = detectStripeUnitBulkMetric(dRows, metricKey, stripeOpts);
      if (!check.isRowBulk) {
        allDatesPooled = false;
        break;
      }
      axisKey = check.axisKey;
      unitLabel = check.unitLabel || 'Row';
    }

    if (!allDatesPooled || !axisKey) {
      return { isPooled: false, axisKey: null, unitLabel: null, rows: sourceRows, dateCount: dateGroups.size, physicalUnitCount: 0, totalUnitDates: 0 };
    }

    const axisFallback = axisKey === 'potCol' ? 'PotCol' : 'PotRow';
    const collapsed = [];
    const physicalUnitsSeen = new Set();
    const sortedDateKeys = Array.from(dateGroups.keys()).sort();
    sortedDateKeys.forEach(dKey => {
      const dRows = dateGroups.get(dKey);
      const byUnit = new Map();
      dRows.forEach(o => {
        const uVal = String(o?.[axisKey] ?? o?.[axisFallback] ?? o?.plot ?? o?.plotNumber ?? '').trim();
        if (!byUnit.has(uVal)) byUnit.set(uVal, []);
        byUnit.get(uVal).push(o);
      });
      const sortedUnits = Array.from(byUnit.keys()).sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0));
      sortedUnits.forEach(uVal => {
        const group = byUnit.get(uVal);
        physicalUnitsSeen.add(uVal);
        collapsed.push({
          ...group[0],
          _plantsInUnit: group.length,
          _pooledAxisKey: axisKey,
          _pooledUnitKey: uVal,
        });
      });
    });

    const allUnitDateKeys = new Set(
      sourceRows.map(o => {
        const uVal = String(o?.[axisKey] ?? o?.[axisFallback] ?? o?.plot ?? o?.plotNumber ?? '').trim();
        const dKey = normalizeReportDateKey(o?.date) || String(o?.date || 'SINGLE');
        return `${uVal}__${dKey}`;
      })
    );

    return {
      isPooled: true,
      axisKey,
      unitLabel,
      rows: collapsed,
      dateCount: sortedDateKeys.length,
      physicalUnitCount: physicalUnitsSeen.size,
      totalUnitDates: allUnitDateKeys.size || collapsed.length,
    };
  }

  async generateCompleteReport() {
    try {
      // Asynchronously fetch project from Dexie DB if not passed synchronously
      if (!this.project) {
        try {
          const { db } = await import('./dexieDB.js');
          const projId = this.trial.ProjectID || (this.trials && this.trials[0] ? this.trials[0].ProjectID : null);
          if (projId) {
            const offlineProj = await db.projects.get(String(projId));
            if (offlineProj) {
              this.project = offlineProj;
              if (offlineProj.Design === 'PotTrial') {
                this.design = 'PotTrial';
                const potFields = offlineProj.PotFields || ['Plant Height', 'Branches', 'Flowers', 'Fruit Count', 'Yield'];
                potFields.forEach(f => {
                  const key = labelToKey(f);
                  if (key && !this.activeFields.some(existing => existing.key === key)) {
                    const hasAnyData = this.observations.some(obs => {
                      const val = obs[key];
                      return val !== undefined && val !== null && val !== '' && !isNaN(parseFloat(val));
                    });
                    if (hasAnyData) {
                      this.activeFields.push({ key, label: f });
                    }
                  }
                });
              }
            }
          }
        } catch (err) {
          console.warn('Failed to load project from Dexie asynchronously in generateCompleteReport:', err);
        }
      }

      // 0. Auto-process observations with Spectral ExG index AI and growth fallbacks
      await this.processObservationsWithAI();
      
      // Run Data Validation
      this.validationWarnings = this.validateData();

      // Compute ANOVA on primary metric to supply to AI narrative writer
      const primaryMetricKey = this.config.primaryMetric?.key || 'plantHeight';
      const anovaResults = calculateAnovaRCB(this.observations, primaryMetricKey, this.category, this.design, {
        trialStartDate: this.trial.Date,
        expectedTreatments: this.treatmentNames.length,
        ...this.getPotStripeOptions(),
      });

      // 1. Build Narrative Sheet
      await this.createNarrativeSheet(anovaResults);
      
      // 2. Build Trial Info Sheet
      await this.createTrialInfoSheet();
      
      // 3. Build Treatment List & Map Sheet
      await this.createTreatmentListSheet();
      
      // 3.5. Build Assessment Summary Sheet (Descriptive Statistics & Rankings)
      await this.createAssessmentSummarySheet();

      // 4. Build Assessment Data Sheet
      await this.createAssessmentDataSheet();
      
      // 5. Build Chartwork Sheet
      await this.createChartworkSheet();
      
      // 6. Build Post-Harvest Sheet (if harvest pickings, synthesized flower/fruit yield pickings,
      //    or post-harvest yield/storage observations exist; note \bloss\b so "leafGlossScore" never matches!)
      const postHarvestFieldRe = /harvest|yield|storage|firmness|\bloss\b|weightLoss|postHarvest|flowerWeight|fruitWeight|totalFruitWeight|flowerCount|fruitCount/i;
      const hasHarvestPickings = (this.harvestPickings && this.harvestPickings.length > 0);
      const hasPostHarvestObs = this.activeFields.some(f => 
        postHarvestFieldRe.test(f.key)
      ) && this.observations.some(o => 
        this.activeFields.some(f => postHarvestFieldRe.test(f.key) && o[f.key] !== undefined && o[f.key] !== null && o[f.key] !== '')
      );
      const hasPostHarvest = hasHarvestPickings || hasPostHarvestObs;
      if (hasPostHarvest) {
        await this.createPostHarvestSheet();
      }
      
      // 7. Build ANOVA/AOV sheet
      await this.createAOVMeansTable();

      // 7.5. Build ANOVA Summary sheet
      await this.createANOVASummarySheet();
      
      // 8. Build Figures sheet (dynamic images embedded)
      await this.createFiguresSheet();
      
      // 9. Build Post-Harvest Charts sheet (dynamic images embedded)
      if (hasPostHarvest) {
        await this.createChartsSheet();
      }
      
      // 10. Build Weather Sheet
      const hasWeather = this.trial.Temperature || this.trial.Humidity || this.trial.Windspeed || this.trial.Rain;
      if (hasWeather) {
        await this.createWeatherSheet();
      }
      
      // 11. Build Photos Sheet
      await this.createPhotosSheet();

      // Write to Buffer & Trigger download
      const buffer = await this.workbook.xlsx.writeBuffer();
      const filename = `Advanced_Report_${this.trial.FormulationName || 'Trial'}_${this.category}_${this.trial.ID || 'report'}.xlsx`;
      
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      saveAs(blob, filename);

      return {
        success: true,
        filename,
        sheets: 11
      };
    } catch (error) {
      console.error('Advanced report generation failed:', error);
      throw error;
    }
  }

  // 1. Narrative Sheet
  async createNarrativeSheet(anovaResults = null) {
    const ws = this.workbook.addWorksheet('Narrative');
    ws.views = [{ showGridLines: true }];
    
    // Title
    ws.mergeCells('A1:F1');
    const titleCell = ws.getCell('A1');
    titleCell.value = `${this.category.toUpperCase()} TRIAL SUMMARY REPORT — NARRATIVE`;
    titleCell.font = { name: 'Calibri', size: 16, bold: true, color: { rgb: 'FFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: this.config.color.hex.replace('#', '') } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 40;

    // Report details
    ws.getCell('A3').value = 'Report ID:';
    ws.getCell('A3').font = { bold: true };
    ws.getCell('B3').value = this.trial.ID || 'N/A';
    
    ws.getCell('D3').value = 'Date Generated:';
    ws.getCell('D3').font = { bold: true };
    ws.getCell('E3').value = new Date().toLocaleDateString();

    // Key Findings Box
    ws.mergeCells('A5:F5');
    ws.getCell('A5').value = 'KEY FINDINGS SUMMARY';
    ws.getCell('A5').font = { bold: true, size: 12 };
    ws.getCell('A5').fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'F3F4F6' } };

    const aiSaved = safeJsonParse(this.trial.AISummariesJSON, {});
    let findingsText = (aiSaved.narrative && isValidNarrativeConclusion(aiSaved.narrative))
      ? aiSaved.narrative
      : (aiSaved.cover && isValidNarrativeConclusion(aiSaved.cover))
        ? aiSaved.cover
        : null;
    
    let aiNarrativeFailed = false;
    if (!findingsText) {
      const genNarrative = await generateNarrativeWithAI(
        this.trial,
        this.category,
        this.observations,
        this.activeFields,
        this.treatmentNames,
        this.design,
        anovaResults,
        this.harvestPickings,
        { ...this.getPotStripeOptions(), designLabel: this.getDesignLabel('long') }
      );
      if (isValidNarrativeConclusion(genNarrative)) {
        findingsText = genNarrative;
      } else {
        aiNarrativeFailed = true;
      }
    }
    if (!findingsText) {
      const isNonRandStripeNarr = this.design === 'PotTrial' && String(this.project?.PotLayout || '').toLowerCase() === 'stripe';
      const isSig = !isNonRandStripeNarr && anovaResults && !anovaResults.error && anovaResults.p_value < 0.05;
      const hasValidAnovaNarr = !isNonRandStripeNarr && Boolean(anovaResults && !anovaResults.error);
      const metricsText = this.activeFields.map(f => f.label).join(', ');
      const cropLabel = normalizeCropName(this.trial.CropCrop || this.trial.Crop || this.project?.Crop || '') || 'N/A';
      const rawFormName = String(this.trial.FormulationName || '').trim();
      const isCtrlTitle = /^(untreated|control|utc|check)/i.test(rawFormName);
      if (this.isProjectWide || isCtrlTitle) {
        const projTitle = String(this.project?.Name || this.project?.Title || '').trim();
        const nonCtrlTrts = this.treatmentNames.filter(n => !/^(untreated\s*control|control|utc|negative\s*control)/i.test(String(n || '').trim()));
        const evaluatedLabel = nonCtrlTrts.length > 0 ? nonCtrlTrts.join(', ') : this.treatmentNames.join(', ');
        const studyHeader = projTitle ? `The trial "${projTitle}"` : 'This multi-treatment trial';
        findingsText = `${studyHeader} on crop "${cropLabel}" (Design: ${this.getDesignLabel('short')}, Category: ${this.category}) evaluated ${this.treatmentNames.length} treatment(s) (${evaluatedLabel}). Observations were recorded for key parameters including ${metricsText}. `;
      } else {
        findingsText = `The trial evaluating "${rawFormName || 'test formulation'}" on crop "${cropLabel}" (Design: ${this.getDesignLabel('short')}, Category: ${this.category}) was successfully conducted. Observations were recorded for key parameters including ${metricsText}. `;
      }
      if (isNonRandStripeNarr) {
        findingsText += `Inferential comparisons were not performed due to the non-randomized stripe layout; reported means are descriptive only, and statistical significance or treatment superiority cannot be established.`;
      } else if (isSig) {
        findingsText += `Statistical analysis (ANOVA) confirmed significant treatment differences (p < 0.05) across the primary evaluation parameters, demonstrating significant efficacy of the applied formulation over the control replicates.`;
      } else if (hasValidAnovaNarr) {
        findingsText += `Statistical analysis (ANOVA) showed no statistically significant differences (p >= 0.05) between the evaluated treatments and the control under the observed conditions; failing to reject the null hypothesis does not establish equivalence.`;
      } else {
        findingsText += `Inferential ANOVA was not eligible for the primary evaluation parameters; reported means are descriptive only, and statistical significance or treatment superiority cannot be established.`;
      }
      // Explicitly distinguish cumulative vs final-picking pooled derived yield in fallback narrative
      if (this.harvestPickings && this.harvestPickings.length > 0) {
        const narrPickMetric = this.harvestPickings.some(p => Number.isFinite(parseFloat(p.flowerWeight)))
          ? 'flowerWeight'
          : this.harvestPickings.some(p => Number.isFinite(parseFloat(p.fruitWeight)))
            ? 'fruitWeight'
            : 'actualMarketableWeight';
        const pDateGroupsN = new Map();
        this.harvestPickings.forEach(p => {
          const dk = normalizeReportDateKey(p.harvestDate || p.date) || String(p.harvestDate || p.date || 'SINGLE');
          if (!pDateGroupsN.has(dk)) pDateGroupsN.set(dk, []);
          pDateGroupsN.get(dk).push(p);
        });
        const stripeOptsN = this.getPotStripeOptions();
        let narrAxisKey = null;
        const narrAllDatesBulk = pDateGroupsN.size > 0 && Array.from(pDateGroupsN.values()).every(rows => {
          const chk = detectStripeUnitBulkMetric(rows, narrPickMetric, stripeOptsN);
          if (chk.isRowBulk) narrAxisKey = chk.axisKey;
          return chk.isRowBulk;
        });
        const narrPoolCheck = { isRowBulk: narrAllDatesBulk, axisKey: narrAxisKey };
        if (narrPoolCheck.isRowBulk || this.harvestPickings.some(p => p?.isPooled)) {
          const hCtxN = resolveHarvestWordingContext(this.harvestPickings, { activeFields: this.activeFields, isPooled: true });
          const unitRateN = hCtxN.rateUnit;
          const axisWordN = (narrPoolCheck.axisKey === 'potCol' || this.harvestPickings.some(p => p?.harvestUnit === 'col')) ? 'column' : 'row';
          const axisFbN = axisWordN === 'column' ? 'PotCol' : 'PotRow';
          const axisKeyN = axisWordN === 'column' ? 'potCol' : 'potRow';
          const byDateN = new Map();
          this.harvestPickings.forEach(p => {
            const dk = normalizeReportDateKey(p.harvestDate || p.date) || String(p.harvestDate || p.date || '');
            if (!dk) return;
            if (!byDateN.has(dk)) byDateN.set(dk, { label: p.harvestDate || p.date || dk, rows: [] });
            byDateN.get(dk).rows.push(p);
          });
          const sortedDatesN = Array.from(byDateN.keys()).sort();
          if (sortedDatesN.length > 0) {
            const lastEntryN = byDateN.get(sortedDatesN[sortedDatesN.length - 1]);
            const cumByUnit = new Map();
            sortedDatesN.forEach(dk => {
              const seenU = new Set();
              byDateN.get(dk).rows.forEach(p => {
                const tName = p.treatmentName || 'Treated';
                const uId = String(p[axisKeyN] ?? p[axisFbN] ?? p.plotNumber ?? '').trim();
                const uk = `${tName}__${uId}`;
                if (seenU.has(uk)) return;
                seenU.add(uk);
                const mWt = parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0;
                const flWt = parseFloat(p.flowerWeight ?? 0) || 0;
                const frWt = parseFloat(p.fruitWeight ?? 0) || 0;
                const val = mWt > 0 ? mWt : (flWt + frWt);
                if (!cumByUnit.has(uk)) cumByUnit.set(uk, { tName, total: 0 });
                cumByUnit.get(uk).total += val;
              });
            });
            const cumByTrt = new Map();
            cumByUnit.forEach(({ tName, total }) => {
              if (!cumByTrt.has(tName)) cumByTrt.set(tName, []);
              cumByTrt.get(tName).push(total);
            });
            const cumVals = Array.from(cumByTrt.values()).map(arr => arr.reduce((s, v) => s + v, 0) / arr.length);
            const seenLast = new Set();
            const lastByTrt = new Map();
            lastEntryN.rows.forEach(p => {
              const tName = p.treatmentName || 'Treated';
              const uId = String(p[axisKeyN] ?? p[axisFbN] ?? p.plotNumber ?? '').trim();
              const uk = `${tName}__${uId}`;
              if (seenLast.has(uk)) return;
              seenLast.add(uk);
              const mWt = parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0;
              const flWt = parseFloat(p.flowerWeight ?? 0) || 0;
              const frWt = parseFloat(p.fruitWeight ?? 0) || 0;
              const val = mWt > 0 ? mWt : (flWt + frWt);
              if (!lastByTrt.has(tName)) lastByTrt.set(tName, []);
              lastByTrt.get(tName).push(val);
            });
            const lastVals = Array.from(lastByTrt.values()).map(arr => arr.reduce((s, v) => s + v, 0) / arr.length);
            if (cumVals.length > 0 && lastVals.length > 0) {
              const cumMin = Math.min(...cumVals).toFixed(2);
              const cumMax = Math.max(...cumVals).toFixed(2);
              const lastMin = Math.min(...lastVals).toFixed(2);
              const lastMax = Math.max(...lastVals).toFixed(2);
              if (sortedDatesN.length > 1) {
                findingsText += ` Cumulative yield summed across all ${sortedDatesN.length} picking date(s) ranged from ${cumMin} to ${cumMax} ${unitRateN}, whereas the final-picking mean yield per ${hCtxN.unitNoun} derived from ${axisWordN}-wise pooled harvest measurements (${lastEntryN.label}; not individual plant weights) ranged from ${lastMin} to ${lastMax} ${unitRateN}.`;
              } else {
                findingsText += ` Mean ${hCtxN.metricYieldPhrase.toLowerCase()} derived from ${axisWordN}-wise pooled harvest measurements on ${lastEntryN.label} (single picking; not individual plant weights) ranged from ${lastMin} to ${lastMax} ${unitRateN}.`;
              }
            }
          }
        }
      }
    }
    
    ws.mergeCells('A6:F9');
    ws.getCell('A6').value = sanitizeExcelNarrativeText(findingsText);
    ws.getCell('A6').alignment = { wrapText: true, vertical: 'top' };

    // Methodology Summary
    ws.mergeCells('A11:F11');
    ws.getCell('A11').value = 'METHODOLOGY & TRIAL OVERVIEW';
    ws.getCell('A11').font = { bold: true, size: 12 };
    ws.getCell('A11').fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'F3F4F6' } };

    const rawLoc = this.trial.Location;
    const displayLoc = (!rawLoc || rawLoc === 'N/A' || rawLoc === 'Various') ? 'Not specified' : rawLoc;
    
    const methodParts = [];
    if (displayLoc !== 'Not specified') {
      methodParts.push(`Location: ${displayLoc}`);
    }
    if (this.trial.CropVariety && this.trial.CropVariety !== 'N/A') {
      methodParts.push(`Crop Variety: ${this.trial.CropVariety}`);
    }
    if (this.trial.InvestigatorName && this.trial.InvestigatorName !== 'N/A') {
      methodParts.push(`Investigator: ${this.trial.InvestigatorName}`);
    }
    
    // ── Derive design parameters and timeline from REAL project data ──
    const proj = this.project;
    const repsList = [...new Set(this.observations.map(o => o.replication || o.rep).filter(Boolean))];
    const computedReplications = repsList.length > 0
      ? repsList.length
      : (proj?.PotBlocks && !isNaN(proj.PotBlocks))
        ? parseInt(proj.PotBlocks)
        : (this.trial.Replication && !isNaN(this.trial.Replication))
          ? parseInt(this.trial.Replication)
          : 3;

    const designLabel = this.getDesignLabel('long');

    // Add real pot grid and exact min/max pots-per-unit distribution (handles unbalanced subsampling accurately)
    const potRows = proj?.PotRows ? parseInt(proj.PotRows) : null;
    const potCols = proj?.PotCols ? parseInt(proj.PotCols) : null;
    const trtCount = this.treatmentNames.length;
    const independentUnits = trtCount * computedReplications;
    const totalPots = (potRows && potCols) ? potRows * potCols : (this.isProjectWide ? (this.trials || []).length : this.observations.length);
    const unitPotCounts = new Map();
    if (this.isProjectWide && Array.isArray(this.trials)) {
      this.trials.forEach(t => {
        const key = `${t.FormulationName || 'Untreated'}__${t.Replication || t.Block || 1}`;
        unitPotCounts.set(key, (unitPotCounts.get(key) || 0) + 1);
      });
    }
    const countsArr = Array.from(unitPotCounts.values());
    const minPotsPerUnit = countsArr.length > 0 ? Math.min(...countsArr) : (independentUnits > 0 ? Math.max(1, Math.round(totalPots / independentUnits)) : 1);
    const maxPotsPerUnit = countsArr.length > 0 ? Math.max(...countsArr) : minPotsPerUnit;
    const potsDistributionLabel = minPotsPerUnit === maxPotsPerUnit
      ? `${minPotsPerUnit} ${minPotsPerUnit === 1 ? 'pot' : 'pots'} per treatment × block`
      : `${minPotsPerUnit}–${maxPotsPerUnit} pots per treatment × block; unbalanced subsampling collapsed to ${independentUnits} block-treatment experimental units`;

    const daaVals = this.observations
      .map(o => (o.daa !== undefined && o.daa !== null && o.daa !== '') ? Number(o.daa) : null)
      .filter(n => n !== null && !isNaN(n));
    const minDaa = daaVals.length ? Math.min(...daaVals) : 0;
    const maxDaa = daaVals.length ? Math.max(...daaVals) : 0;
    const sortChronological = (a, b) => {
      const ka = normalizeReportDateKey(a) || String(a);
      const kb = normalizeReportDateKey(b) || String(b);
      return ka.localeCompare(kb);
    };
    const uniqueObsDates = [...new Set(this.observations.map(o => o.date).filter(Boolean))].sort(sortChronological);
    const startKey = normalizeReportDateKey(this.trial.Date);
    const baselineDates = startKey
      ? [...new Set(this.observations
          .filter(o => {
            const dk = normalizeReportDateKey(o.date);
            return dk && dk < startKey;
          })
          .map(o => o.date || 'N/A'))].sort(sortChronological)
      : [];

    const timelineText = minDaa < 0
      ? `DAA ${minDaa} (Pre-App Baseline) to DAA ${maxDaa} (${uniqueObsDates.length} timings: ${uniqueObsDates.join(', ')})`
      : `DAA 0 to ${maxDaa} (${uniqueObsDates.length} timings: ${uniqueObsDates.join(', ')})`;

    let methodologyText;
    if (this.design === 'PotTrial') {
      const trtCount = this.treatmentNames.length;
      const isRcbdPot = String(proj?.PotLayout || '').toLowerCase() === 'rcbd-pot';
      const unitPhrase = isRcbdPot
        ? `${computedReplications} blocks (replications), and ${totalPots} pots (${potsDistributionLabel})`
        : `${totalPots} pots (${potRows ? `${potRows} rows` : `${computedReplications} groups`}${potCols ? ` × ${potCols} cols` : ''}; non-randomized layout)`;
      methodologyText = `${designLabel} consisting of ${trtCount} treatments, ${unitPhrase}. Assessments spanned from pre-application baseline (DAA ${minDaa}${baselineDates.length > 0 ? `, ${baselineDates.join(', ')}` : ''}) through ${maxDaa} DAA (${uniqueObsDates.length} distinct observation timings).`;
    } else {
      const isNonRandField = /demo|custom/i.test(String(this.design || ''));
      methodParts.push(
        isNonRandField
          ? `Design: ${designLabel}`
          : `Design: ${designLabel} with ${computedReplications} replicates`
      );
      if (this.trial.Dosage && this.trial.Dosage !== 'N/A') {
        methodParts.push(`Dosage applied: ${this.trial.Dosage}`);
      }
      if (potRows && potCols) {
        methodParts.push(`Pot layout: ${potRows} rows × ${potCols} columns (${potRows * potCols} total pots)`);
      }
      const rawObsMode = proj?.PotObsMode || '';
      if (rawObsMode === 'column-wise') {
        methodParts.push('Observation mode: Treatment Column-wise');
      } else if (rawObsMode === 'row-wise') {
        methodParts.push('Observation mode: Row-wise');
      } else if (rawObsMode === 'plant-wise' || rawObsMode === 'pot-wise') {
        methodParts.push('Observation mode: Plant-wise (Individual Pot)');
      }
      methodParts.push(`Timeline: ${timelineText}`);
      methodologyText = methodParts.join('. ') + '.';
    }
    
    ws.mergeCells('A12:F14');
    ws.getCell('A12').value = methodologyText;
    ws.getCell('A12').alignment = { wrapText: true, vertical: 'top' };

    const anovaOpts = { trialStartDate: this.trial.Date, expectedTreatments: this.treatmentNames.length, ...this.getPotStripeOptions() };
    const isNonRandStripeNarr = this.design === 'PotTrial' && String(this.project?.PotLayout || '').toLowerCase() === 'stripe';
    const sigParams = [];
    let eligibleAnovaCount = 0;
    this.activeFields.forEach(f => {
      const anova = calculateAnovaRCB(this.observations, f.key, this.category, this.design, anovaOpts);
      if (!anova.error) {
        eligibleAnovaCount++;
        if (anova.p_value < 0.05) sigParams.push(f.label);
      }
    });
    // Also evaluate Cumulative Yield ANOVA when harvest/yield pickings exist
    if (this.harvestPickings && this.harvestPickings.length > 0) {
      const plotCumMap = new Map();
      this.harvestPickings.forEach((p) => {
        const plotKey = `${p.treatmentNumber || p.treatmentName}_${p.plotNumber || '1'}_${p.rep || 1}`;
        const mWt = parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0;
        const flWt = parseFloat(p.flowerWeight ?? 0) || 0;
        const frWt = parseFloat(p.fruitWeight ?? 0) || 0;
        const val = mWt > 0 ? mWt : (flWt + frWt);
        if (!plotCumMap.has(plotKey)) {
          plotCumMap.set(plotKey, {
            treatment: p.treatmentName || 'Treated',
            treatmentNumber: p.treatmentNumber || (this.treatmentNames.indexOf(p.treatmentName) + 1) || 1,
            rep: p.rep || 1,
            plot: p.plotNumber || '1',
            potRow: p.potRow ?? p.PotRow ?? null,
            potCol: p.potCol ?? p.PotCol ?? null,
            date: 'CUMULATIVE',
            daa: 999,
            cumulativeYield: 0,
          });
        }
        plotCumMap.get(plotKey).cumulativeYield += val;
      });
      const cumAnova = calculateAnovaRCB(Array.from(plotCumMap.values()), 'cumulativeYield', this.category, this.design, {
        trialStartDate: null,
        expectedTreatments: this.treatmentNames.length,
        fieldLabel: 'Cumulative Yield',
        ...this.getPotStripeOptions(),
      });
      if (cumAnova && !cumAnova.error) {
        eligibleAnovaCount++;
        if (cumAnova.p_value < 0.05) {
          const isGram = this.harvestPickings.some(p => {
            const u = String(p.yieldUnit || '').toLowerCase();
            return u === 'g' || u.startsWith('g/') || u.startsWith('g_');
          });
          sigParams.push(`Cumulative Yield (${isGram ? 'g' : 'kg'})`);
        }
      }
    }
    const sigParamsList = isNonRandStripeNarr
      ? 'Not Tested (Non-Randomized)'
      : eligibleAnovaCount === 0
        ? 'Not Tested (No Eligible ANOVA)'
        : sigParams.length
          ? sigParams.join(', ')
          : 'None';

    // Conclusion
    ws.mergeCells('A16:F16');
    ws.getCell('A16').value = 'STUDY CONCLUSIONS';
    ws.getCell('A16').font = { bold: true, size: 12 };
    ws.getCell('A16').fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'F3F4F6' } };

    let conclusionText = (this.trial.Conclusion && isValidNarrativeConclusion(this.trial.Conclusion)) ? this.trial.Conclusion : null;
    if (!conclusionText && !aiNarrativeFailed) {
      const genConclusion = await generateConclusionsWithAI(
        this.trial,
        this.category,
        this.activeFields,
        this.observations,
        this.treatmentNames,
        this.design,
        anovaResults,
        this.harvestPickings,
        { ...this.getPotStripeOptions(), designLabel: this.getDesignLabel('long') }
      );
      if (isValidNarrativeConclusion(genConclusion)) {
        conclusionText = genConclusion;
      }
    }
    if (!conclusionText) {
      const isCtrlName = (name) => /untreated|utc|negative\s*control|^control$/i.test(String(name || '').trim());
      const primaryKey = this.config.primaryMetric?.key || (this.activeFields[0]?.key) || 'plantHeight';
      const isReduction = isReductionMetric(primaryKey, this.category);
      const hasValidAnova = Boolean(anovaResults && !anovaResults.error);
      const isSig = hasValidAnova && anovaResults.p_value < 0.05;

      let leadLine = '';
      if (this.isProjectWide || isCtrlName(this.trial?.FormulationName)) {
        const rankedNonCtrl = hasValidAnova && anovaResults.treatmentMeans
          ? Object.entries(anovaResults.treatmentMeans)
              .map(([trtNum, stats]) => ({
                trtNum: parseInt(trtNum, 10),
                name: this.treatmentNames[parseInt(trtNum, 10) - 1] || `Treatment ${trtNum}`,
                mean: stats.mean,
              }))
              .filter(item => item.trtNum !== 1 && !isCtrlName(item.name))
              .sort((a, b) => isReduction ? a.mean - b.mean : b.mean - a.mean)
          : [];
        const topTest = rankedNonCtrl[0];
        const cMeanVal = hasValidAnova ? (anovaResults.treatmentMeans?.[1]?.mean ?? null) : null;
        if (topTest && cMeanVal !== null && cMeanVal > 0) {
          const isBetter = isReduction ? topTest.mean < cMeanVal : topTest.mean > cMeanVal;
          const pctDiff = ((topTest.mean - cMeanVal) / cMeanVal) * 100;
          const pctStr = `${pctDiff >= 0 ? '+' : ''}${pctDiff.toFixed(1)}%`;
          if (isSig) {
            leadLine = `• Across all ${this.treatmentNames.length} evaluated treatments, statistically significant differences (p = ${anovaResults.p_value.toFixed(4)}) were detected in the primary metric; the top-ranking non-control treatment "${topTest.name}" showed a ${pctStr} ${isBetter ? 'improvement' : 'difference'} relative to the untreated control.`;
          } else {
            leadLine = `• Across all ${this.treatmentNames.length} evaluated treatments, no statistically significant differences (p = ${anovaResults.p_value.toFixed(4)}) were detected in the primary metric; numerically, the highest-ranking non-control treatment "${topTest.name}" differed by ${pctStr} relative to the untreated control.`;
          }
        } else if (isNonRandStripeNarr) {
          leadLine = `• Across all ${this.treatmentNames.length} evaluated treatments, inferential comparisons were not performed due to the non-randomized stripe layout; reported means are descriptive only, and statistical significance or treatment superiority cannot be established.`;
        } else if (sigParams.length > 0) {
          leadLine = `• Across all ${this.treatmentNames.length} evaluated treatments, statistically significant differences (p < 0.05) were detected in: ${sigParams.join(', ')}.`;
        } else if (hasValidAnova || eligibleAnovaCount > 0) {
          leadLine = `• Across all ${this.treatmentNames.length} evaluated treatments, no statistically significant differences (p >= 0.05) were confirmed by eligible parametric ANOVA; failing to reject the null hypothesis does not establish equivalence.`;
        } else {
          leadLine = `• Across all ${this.treatmentNames.length} evaluated treatments, inferential ANOVA was not eligible; observed differences are descriptive only, and statistical significance or treatment superiority cannot be established.`;
        }
      } else {
        const cMeanVal = anovaResults?.treatmentMeans?.[1]?.mean ?? 0;
        const tMeanVal = anovaResults?.treatmentMeans?.[2]?.mean ?? 0;
        const isBetterThanControl = cMeanVal > 0 ? (isReduction ? tMeanVal < cMeanVal : tMeanVal > cMeanVal) : true;
        const performanceDesc = isBetterThanControl
          ? `${isSig ? 'statistically significant' : 'numerical'} improvement`
          : `${isSig ? 'statistically significant' : 'numerical'} reduction / depression`;
        const contrastDesc = isBetterThanControl
          ? 'compared to the untreated control'
          : 'relative to the untreated control (untreated control demonstrated higher performance)';
        leadLine = hasValidAnova
          ? `• Treatment "${this.trial.FormulationName || 'test formulation'}" showed a ${performanceDesc} in primary observation metrics ${contrastDesc}.`
          : `• Treatment "${this.trial.FormulationName || 'test formulation'}" was evaluated descriptively; parametric ANOVA was not eligible for primary observation metrics.`;
      }
      const designShortLbl = this.getDesignLabel('short');
      const designResolutionLine = hasValidAnova || eligibleAnovaCount > 0
        ? `• The experimental design (${designShortLbl}) provided sufficient resolution to evaluate treatment differences statistically.`
        : `• The experimental design (${designShortLbl}) documented treatment observations descriptively; randomized replication is recommended for confirmatory inferential testing.`;
      conclusionText = `${leadLine}\n${designResolutionLine}\n• Further multi-site testing is recommended to evaluate agronomic response across varying environmental conditions.`;
    }

    ws.mergeCells('A17:F20');
    ws.getCell('A17').value = sanitizeExcelNarrativeText(conclusionText);
    ws.getCell('A17').alignment = { wrapText: true, vertical: 'top' };

    // Executive Summary Dashboard
    ws.mergeCells('A22:F22');
    ws.getCell('A22').value = 'EXECUTIVE SUMMARY DASHBOARD';
    ws.getCell('A22').font = { bold: true, size: 12 };
    ws.getCell('A22').fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'F3F4F6' } };

    const primaryMetricKey = this.config.primaryMetric?.key || (this.activeFields[0]?.key) || 'plantHeight';
    let primaryAnova = calculateAnovaRCB(this.observations, primaryMetricKey, this.category, this.design, anovaOpts);
    if (!primaryAnova || primaryAnova.error) {
      for (let i = 0; i < this.activeFields.length; i++) {
        const testAnova = calculateAnovaRCB(this.observations, this.activeFields[i].key, this.category, this.design, anovaOpts);
        if (testAnova && !testAnova.error) {
          primaryAnova = testAnova;
          break;
        }
      }
    }

    let bestTrtName = 'N/A';
    let bestTrtLabel = 'Numerically Highest Mean (Primary Parameter)';
    if (primaryAnova && !primaryAnova.error) {
      const isRed = isReductionMetric(primaryMetricKey, this.category);
      bestTrtLabel = isRed 
        ? 'Numerically Lowest Mean (Primary Parameter)' 
        : 'Numerically Highest Mean (Primary Parameter)';

      const sortedTrts = Object.entries(primaryAnova.treatmentMeans)
        .map(([trtNum, stats]) => ({
          name: this.treatmentNames[parseInt(trtNum) - 1] || `Treatment ${trtNum}`,
          mean: stats.mean
        }))
        .sort((a, b) => isRed ? a.mean - b.mean : b.mean - a.mean);
      if (sortedTrts.length > 0) {
        const bestMeanVal = sortedTrts[0].mean;
        const bestTrts = sortedTrts.filter(t => Math.abs(t.mean - bestMeanVal) < 0.0001);
        const trtNamesStr = bestTrts.map(t => t.name).join(', ');
        
        const isPrimarySig = primaryAnova.p_value < 0.05;
        bestTrtName = isPrimarySig
          ? `${trtNamesStr} (Statistically superior)`
          : `${trtNamesStr} (Not statistically different)`;
      }
    }

    const stripeMetaNarr = this.getStripeGeometryMeta();
    const sigDetectedLabel = stripeMetaNarr.isNonRandStripe
      ? 'Not Tested (Non-Randomized — Descriptive Only)'
      : eligibleAnovaCount === 0
        ? 'Not Tested (No Eligible ANOVA)'
        : sigParams.length > 0
          ? 'Yes (p < 0.05)'
          : 'No (p >= 0.05)';
    const keyRecLabel = stripeMetaNarr.isNonRandStripe
      ? 'Repeat trial using a randomized block design (RCBD) before drawing inferential conclusions'
      : sigParams.length > 0
        ? 'Proceed with commercial validation & scaling'
        : 'Additional replication and multi-site validation recommended';

    const execSummaryRows = stripeMetaNarr.isNonRandStripe
      ? [
          ['Trial Design', designLabel],
          ['Treatments Evaluated', this.treatmentNames.length],
          ['Randomized Blocks', 'N/A (Non-Randomized)'],
          [`Physical ${stripeMetaNarr.axisPluralCap} / Stripes`, stripeMetaNarr.physicalStripesLabel],
          [`Pots per ${stripeMetaNarr.axisLabel}`, stripeMetaNarr.potsPerStripeLabel || '—'],
          ['Total Pots / Measurement Units', stripeMetaNarr.totalPots],
          ...(stripeMetaNarr.harvestUnitsLabel ? [['Harvest Units', stripeMetaNarr.harvestUnitsLabel]] : []),
          ['Observation Timeline', timelineText],
          ['Statistically Significant Parameters', sigParamsList],
          [bestTrtLabel, bestTrtName],
          ['Statistical Significance Detected', sigDetectedLabel],
          ['Key Recommendation', keyRecLabel]
        ]
      : [
          ['Trial Design', designLabel],
          ['Treatments Evaluated', this.treatmentNames.length],
          ['Replications / Blocks', computedReplications],
          ['Total Pots', totalPots],
          ['Observation Timeline', timelineText],
          ['Statistically Significant Parameters', sigParamsList],
          [bestTrtLabel, bestTrtName],
          ['Statistical Significance Detected', sigDetectedLabel],
          ['Key Recommendation', keyRecLabel]
        ];

    execSummaryRows.forEach((rowVals, idx) => {
      const rIdx = 24 + idx;
      ws.getCell(`A${rIdx}`).value = rowVals[0];
      ws.getCell(`A${rIdx}`).font = { bold: true };
      ws.getCell(`B${rIdx}`).value = rowVals[1];
      ws.mergeCells(`B${rIdx}:F${rIdx}`);
    });
  }

  // 2. Trial Info Sheet
  async createTrialInfoSheet() {
    const ws = this.workbook.addWorksheet('Trial Information');
    ws.views = [{ showGridLines: true }];

    ws.mergeCells('A1:D1');
    const header = ws.getCell('A1');
    header.value = 'TRIAL OVERVIEW & METADATA';
    header.font = { bold: true, size: 13, color: { rgb: 'FFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '2C3E50' } };
    header.alignment = { horizontal: 'center' };

    const designLabel = this.getDesignLabel('short');

    // ── Derive design parameters from REAL project data ──
    const proj = this.project;
    const repsList = [...new Set(this.observations.map(o => o.replication || o.rep).filter(Boolean))];
    const computedReplications = repsList.length > 0
      ? repsList.length
      : (proj?.PotBlocks && !isNaN(proj.PotBlocks))
        ? parseInt(proj.PotBlocks)
        : (this.trial.Replication && !isNaN(this.trial.Replication))
          ? parseInt(this.trial.Replication)
          : 3;

    const trtCount = this.treatmentNames.length;
    const independentUnits = trtCount * computedReplications;

    // Read actual pot grid dimensions and exact per-unit pot counts (supports unbalanced designs)
    const potRows = proj?.PotRows ? parseInt(proj.PotRows) : null;
    const potCols = proj?.PotCols ? parseInt(proj.PotCols) : null;
    const totalPots = (potRows && potCols) ? potRows * potCols : (this.isProjectWide ? (this.trials || []).length : this.observations.length);
    const unitPotCountsInfo = new Map();
    if (this.isProjectWide && Array.isArray(this.trials)) {
      this.trials.forEach(t => {
        const key = `${t.FormulationName || 'Untreated'}__${t.Replication || t.Block || 1}`;
        unitPotCountsInfo.set(key, (unitPotCountsInfo.get(key) || 0) + 1);
      });
    }
    const infoCountsArr = Array.from(unitPotCountsInfo.values());
    const minPotsInfo = infoCountsArr.length > 0 ? Math.min(...infoCountsArr) : (independentUnits > 0 ? Math.max(1, Math.round(totalPots / independentUnits)) : 1);
    const maxPotsInfo = infoCountsArr.length > 0 ? Math.max(...infoCountsArr) : minPotsInfo;
    const potsPerUnitLabel = minPotsInfo === maxPotsInfo
      ? String(minPotsInfo)
      : `${minPotsInfo}–${maxPotsInfo}`;

    // Read real observation mode and layout randomization status from the project
    const rawLayout = proj?.PotLayout || '';
    const rawLayoutLower = String(rawLayout).toLowerCase();
    const isNonRandStripe = this.design === 'PotTrial' && rawLayoutLower === 'stripe';
    const isHorizStripe = String(proj?.PotStripeDirection || '').toLowerCase().includes('horizontal');
    const stripeAxisLabel = isHorizStripe ? 'Row' : 'Column';
    const rawObsMode = proj?.PotObsMode || '';
    let obsMode = 'N/A';
    let expUnit = 'Treatment × Replication';
    if (isNonRandStripe) {
      if (rawObsMode === 'column-wise') {
        obsMode = 'Treatment Column-wise';
        expUnit = 'Physical Column (Non-Randomized Vertical Stripe)';
      } else if (rawObsMode === 'row-wise') {
        obsMode = 'Row-wise';
        expUnit = 'Physical Row (Non-Randomized Horizontal Stripe)';
      } else if (rawObsMode === 'plant-wise' || rawObsMode === 'pot-wise') {
        obsMode = 'Plant-wise (Individual Pot)';
        expUnit = `Individual Pot within Physical ${stripeAxisLabel} (Non-Randomized Stripe)`;
      } else {
        obsMode = isHorizStripe ? 'Row-wise' : 'Treatment Column-wise';
        expUnit = `Physical ${stripeAxisLabel} (Non-Randomized Stripe)`;
      }
    } else if (rawObsMode === 'column-wise') {
      obsMode = 'Treatment Column-wise';
      expUnit = 'Treatment Column within Block';
    } else if (rawObsMode === 'row-wise') {
      obsMode = 'Row-wise';
      expUnit = 'Treatment Row within Block';
    } else if (rawObsMode === 'plant-wise' || rawObsMode === 'pot-wise') {
      obsMode = 'Plant-wise (Individual Pot)';
      expUnit = 'Individual Pot within Block';
    } else if (totalPots > independentUnits) {
      obsMode = 'Plant-wise';
      expUnit = 'Treatment × Replication (mean)';
    } else {
      obsMode = 'Treatment Column-wise';
      expUnit = 'Treatment × Block';
    }

    // Build methodology note from real data (honestly distinguishing non-randomized stripe layouts)
    let unitText;
    if (isNonRandStripe) {
      const stripeCount = isHorizStripe
        ? (potRows || new Set((this.trials || []).map(t => t.PotRow).filter(v => v !== undefined && v !== null && v !== '')).size)
        : (potCols || new Set((this.trials || []).map(t => t.PotCol).filter(v => v !== undefined && v !== null && v !== '')).size);
      const axisPlural = isHorizStripe ? 'rows' : 'columns';
      const gridDimsText = (potRows && potCols) ? `${potRows} rows × ${potCols} columns` : `${stripeCount || computedReplications} ${axisPlural}`;
      unitText = `Non-randomized ${isHorizStripe ? 'horizontal' : 'vertical'} stripe pot layout (${gridDimsText} = ${totalPots} pots). Spatial ${axisPlural} are systematic stripes rather than randomized RCBD blocks; row/column-pooled metrics are collapsed to physical ${axisPlural} as experimental units.`;
    } else if (maxPotsInfo > 1 && minPotsInfo !== maxPotsInfo) {
      unitText = `Statistical analysis was performed using ${independentUnits} experimental units (${expUnit} means), while observations were collected from ${totalPots} pots (${minPotsInfo}–${maxPotsInfo} pots per treatment × block; unbalanced subsampling collapsed to ${independentUnits} block-treatment experimental units).`;
    } else if (maxPotsInfo > 1) {
      unitText = `Statistical analysis was performed using ${independentUnits} experimental units (${expUnit} means), while observations were collected from ${totalPots} pots (${maxPotsInfo} pots per experimental unit).`;
    } else {
      unitText = `Statistical analysis was performed using ${independentUnits} independent experimental units (${totalPots} total pots).`;
    }

    // Read pot layout from project accurately (reserve "RCBD Pot Trial" strictly for rcbd-pot)
    let layoutLabel = '';
    if (rawLayout === 'rcbd-pot') layoutLabel = 'RCBD Pot Trial';
    else if (rawLayout === 'stripe') layoutLabel = this.getDesignLabel('short');
    else if (rawLayout === 'randomized-row') layoutLabel = 'Pot Trial (Randomized Row Layout)';
    else if (rawLayout) layoutLabel = rawLayout;

    const randomizationStatus = isNonRandStripe
      ? 'Non-Randomized (Systematic Stripe)'
      : (rawLayoutLower === 'rcbd-pot' || this.design === 'RCBD')
        ? 'Randomized Complete Block'
        : this.design === 'CRD'
          ? 'Completely Randomized'
          : 'Randomized';

    const exportTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

    const stripeMetaInfo = this.getStripeGeometryMeta();
    const vegFallbackInfo = rawObsMode === 'column-wise'
      ? 'Treatment Column-wise'
      : rawObsMode === 'row-wise'
        ? 'Row-wise'
        : (rawObsMode === 'plant-wise' || rawObsMode === 'pot-wise' || this.design === 'PotTrial')
          ? 'Plant-wise (Individual Pot)'
          : (obsMode !== 'N/A' ? obsMode : 'Plot-wise');
    const infoObsModes = resolveObservationModes(this.observations, this.activeFields, this.getPotStripeOptions(), vegFallbackInfo, this.design);
    const canonicalCropInfo = normalizeCropName(this.trial.CropCrop || this.trial.Crop || proj?.Crop || '');
    const rawMetadata = [
      ['Trial ID', this.trial.ID],
      ['Investigator', this.trial.InvestigatorName],
      ['Sponsor', this.trial.Sponsor],
      ['Location', this.trial.Location],
      ['Crop', canonicalCropInfo],
      ['Variety', this.trial.CropVariety || this.trial.Variety],
      ['Previous Crop', this.trial.PreviousCrop],
      ['Irrigation Method', this.trial.IrrigationMethod],
      ['Plant Population (plants/ha)', this.trial.PlantPopulation],
      ['Design Type', designLabel],
      ['Randomization Status', randomizationStatus],
      ['Pot Layout', layoutLabel],
      ['Pot Grid Dimensions', (potRows && potCols) ? `${potRows} rows × ${potCols} columns` : ''],
      ['Treatments', trtCount],
      ...(isNonRandStripe
        ? [
            ['Randomized Blocks', 'N/A (Non-Randomized)'],
            [`Physical ${stripeMetaInfo.axisPluralCap} / Stripes`, stripeMetaInfo.physicalStripesLabel],
            [`Pots per ${stripeMetaInfo.axisLabel}`, stripeMetaInfo.potsPerStripeLabel],
            ['Total Pots / Measurement Units', stripeMetaInfo.totalPots],
            ...(stripeMetaInfo.harvestUnitsLabel ? [['Harvest Units', stripeMetaInfo.harvestUnitsLabel]] : []),
            ['Independent Units Used per ANOVA', 'N/A (Non-Randomized)'],
          ]
        : [
            ['Replications / Blocks', computedReplications],
            ['Experimental Unit', expUnit],
            ['Experimental Units', independentUnits],
            ['Independent Units Used per ANOVA', independentUnits],
            ['Total Pots', totalPots],
            ['Pots per Experimental Unit', maxPotsInfo > 1 ? potsPerUnitLabel : ''],
          ]),
      ['Total Plot-Date Records', this.observations.length],
      ['Vegetative Assessment Mode', infoObsModes.vegetativeMode],
      ['Harvest Measurement Mode', infoObsModes.harvestMode],
      ['Methodology Note', unitText],
      ['Trial Start Date', this.trial.Date],
      ['Soil pH', this.soil?.ph],
      ['Soil Texture', this.soil?.texture],
      ['Soil Clay %', this.soil?.clay],
      ['Soil Sand %', this.soil?.sand],
      ['Soil Organic Carbon', this.soil?.organicCarbon],
      ['Report Version', 'v1.2'],
      ['Export Timestamp', exportTime],
      ['Software Version', SOFTWARE_BUILD_ID],
      ['Worksheets Included', 'Worksheets dynamically tailored (Post-Harvest and Harvest Charts generated only when harvest records exist)'],
      ['Statistical Engine', 'v2.1.2']
    ];

    // Filter out rows that have empty/N/A values
    const metadata = rawMetadata.filter(row => {
      const val = row[1];
      return val !== undefined && val !== null && val !== '' && val !== 'N/A' && val !== '—' && val !== '-';
    });

    metadata.forEach((row, index) => {
      const r = index + 3;
      ws.getCell(`A${r}`).value = row[0];
      ws.getCell(`A${r}`).font = { bold: true };
      ws.getCell(`B${r}`).value = row[1];
    });

    let vRow = metadata.length + 5;
    ws.mergeCells(`A${vRow}:B${vRow}`);
    ws.getCell(`A${vRow}`).value = 'DATA QUALITY & VALIDATION REPORT';
    ws.getCell(`A${vRow}`).font = { bold: true, size: 11, color: { rgb: 'FFFFFF' } };
    ws.getCell(`A${vRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'C0392B' } }; // Deep red header
    vRow++;

    const warnings = this.validationWarnings || [];
    if (warnings.length === 0) {
      ws.mergeCells(`A${vRow}:B${vRow}`);
      ws.getCell(`A${vRow}`).value = '✓ All automated data quality checks passed successfully (100% integrity).';
      ws.getCell(`A${vRow}`).font = { bold: true, color: { rgb: '27AE60' } };
      vRow++;
    } else {
      warnings.forEach(warning => {
        ws.mergeCells(`A${vRow}:B${vRow}`);
        ws.getCell(`A${vRow}`).value = `⚠ ${warning}`;
        ws.getCell(`A${vRow}`).font = { color: { rgb: 'D35400' }, bold: true };
        vRow++;
      });
    }

    if (this.duplicatePotWarning) {
      ws.mergeCells(`A${vRow}:B${vRow}`);
      ws.getCell(`A${vRow}`).value = '⚠ Duplicate Subsamples Alert: Every pot within a treatment × replication block has identical measurements. The data appear to be plot-level measurements copied to multiple pots; recommend analysing block means rather than treating each pot as an independent replicate.';
      ws.getCell(`A${vRow}`).font = { color: { rgb: 'C0392B' }, bold: true };
      vRow++;
    }

    if (this.skippedFields && this.skippedFields.length > 0) {
      vRow += 2;
      ws.mergeCells(`A${vRow}:B${vRow}`);
      ws.getCell(`A${vRow}`).value = 'PARAMETERS NOT ANALYSED (SKIPPED)';
      ws.getCell(`A${vRow}`).font = { bold: true, size: 11, color: { rgb: 'FFFFFF' } };
      ws.getCell(`A${vRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '7F8C8D' } };
      vRow++;

      this.skippedFields.forEach(f => {
        ws.getCell(`A${vRow}`).value = f.label;
        ws.getCell(`A${vRow}`).font = { bold: true };
        ws.getCell(`B${vRow}`).value = f.reason || 'No observations recorded';
        vRow++;
      });
    }

    // Automated Quality Control & Regulatory Integrity Audit Suite
    const summaryAnovaOpts = { trialStartDate: this.trial.Date, expectedTreatments: this.treatmentNames.length, ...this.getPotStripeOptions() };
    const primaryKey = this.config.primaryMetric?.key || (this.activeFields[0]?.key) || 'plantHeight';
    const primaryAnova = calculateAnovaRCB(this.observations, primaryKey, this.category, this.design, summaryAnovaOpts);
    const qcAudit = runReportQualityControlAudit(
      this.observations,
      this.activeFields,
      this.treatmentNames,
      this.design,
      primaryAnova,
      this.trial,
      this.getPotStripeOptions()
    );

    vRow += 2;
    ws.mergeCells(`A${vRow}:B${vRow}`);
    ws.getCell(`A${vRow}`).value = `AUTOMATED REPORT QUALITY CONTROL & REGULATORY AUDIT (${qcAudit.score} PASSED)`;
    ws.getCell(`A${vRow}`).font = { bold: true, size: 11, color: { rgb: 'FFFFFF' } };
    ws.getCell(`A${vRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '1E8449' } }; // Deep emerald green
    vRow++;

    qcAudit.rules.forEach(rule => {
      ws.getCell(`A${vRow}`).value = `Rule ${rule.ruleNumber}: ${rule.ruleName}`;
      ws.getCell(`A${vRow}`).font = { bold: true };
      ws.getCell(`B${vRow}`).value = rule.finding;
      ws.getCell(`B${vRow}`).font = { color: { rgb: rule.passed ? '196F3D' : 'C0392B' } };
      vRow++;
    });

    ws.column_dimensions = {
      'A': { width: 35 },
      'B': { width: 75 }
    };
  }

  async createTreatmentListSheet() {
    const ws = this.workbook.addWorksheet('Treatments & Map');
    ws.views = [{ showGridLines: true }];

    ws.getCell('A1').value = 'Treatment List';
    ws.getCell('A1').font = { bold: true, size: 12 };

    ws.getRow(2).values = ['Trt No', 'Treatment/Formulation Name', 'Dosage Rate', 'Application Timing', 'Notes'];
    ws.getRow(2).font = { bold: true };
    ws.getRow(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'BDC3C7' } };

    this.treatmentNames.forEach((trtName, index) => {
      const trtNum = index + 1;
      const trialObj = (this.trials || []).find(t => (t.FormulationName || 'Untreated Control') === trtName) || this.trial;
      const rate = trialObj.Dosage && String(trialObj.Dosage).toUpperCase() !== 'NA' ? trialObj.Dosage : 'Not Applicable';
      const notes = trtName.toLowerCase().includes('control') || trtName.toLowerCase().includes('check') || trtName.toLowerCase().includes('utc') 
        ? 'Negative control' 
        : 'Efficacy evaluation';
      
      ws.getRow(3 + index).values = [
        trtNum,
        trtName,
        rate,
        'At Planting',
        notes
      ];
    });

    const proj = this.project;
    const rawLayout = String(proj?.PotLayout || '').toLowerCase();
    const isNonRandStripe = this.design === 'PotTrial' && rawLayout === 'stripe';
    const isHorizStripe = String(proj?.PotStripeDirection || '').toLowerCase().includes('horizontal');

    const mapStartRow = 5 + this.treatmentNames.length;
    let mapHeading = 'Field Trial Layout Map (RCB Grid)';
    if (isNonRandStripe) {
      mapHeading = `Pot Trial Layout Map (${isHorizStripe ? 'Horizontal Stripes' : 'Vertical Stripes'} — Non-Randomized)`;
    } else if (this.design === 'PotTrial' && rawLayout === 'rcbd-pot') {
      mapHeading = 'Pot Trial Layout Map (RCBD Pot Grid)';
    } else if (this.design === 'PotTrial') {
      mapHeading = `Pot Trial Layout Map (${this.getDesignLabel('short')})`;
    } else if (this.design === 'CRD') {
      mapHeading = 'Field Trial Layout Map (CRD Layout)';
    }
    ws.getCell(`A${mapStartRow}`).value = mapHeading;
    ws.getCell(`A${mapStartRow}`).font = { bold: true, size: 12 };

    const repsList = [...new Set(this.observations.map(o => o.replication || o.rep).filter(Boolean))];
    const computedReplications = repsList.length > 0
      ? repsList.length
      : (proj?.PotBlocks && !isNaN(proj.PotBlocks))
        ? parseInt(proj.PotBlocks)
        : (this.trial.Replication && !isNaN(this.trial.Replication))
          ? parseInt(this.trial.Replication)
          : 3;

    const potRows = proj?.PotRows ? parseInt(proj.PotRows) : null;
    const potCols = proj?.PotCols ? parseInt(proj.PotCols) : null;
    const gridInfo = (potRows && potCols) ? ` (${potRows}×${potCols} = ${potRows * potCols} pots)` : '';

    const trtCount = this.treatmentNames.length;
    const independentUnits = trtCount * computedReplications;
    const totalPots = (potRows && potCols) ? potRows * potCols : (this.isProjectWide ? (this.trials || []).length : this.observations.length);

    let layoutText = '';
    let stripeGroupCount = 0;
    if (isNonRandStripe && this.isProjectWide && Array.isArray(this.trials) && this.trials.length > 0) {
      const axisProp = isHorizStripe ? 'PotRow' : 'PotCol';
      const innerProp = isHorizStripe ? 'PotCol' : 'PotRow';
      const axisLabel = isHorizStripe ? 'Row' : 'Col';
      const axisPlural = isHorizStripe ? 'rows' : 'columns';
      const stripeGroups = {};
      this.trials.forEach(t => {
        const gKey = t[axisProp] !== undefined && t[axisProp] !== null && String(t[axisProp]).trim() !== ''
          ? String(t[axisProp]).trim()
          : '1';
        if (!stripeGroups[gKey]) stripeGroups[gKey] = [];
        stripeGroups[gKey].push(t);
      });
      const sortedStripeKeys = Object.keys(stripeGroups).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
      stripeGroupCount = sortedStripeKeys.length;
      layoutText = `Layout Basis: ${stripeGroupCount} physical ${axisPlural}${gridInfo} — Non-Randomized ${isHorizStripe ? 'Horizontal' : 'Vertical'} Stripe\nPlots layout:\n`;
      sortedStripeKeys.forEach(gKey => {
        const ordered = [...stripeGroups[gKey]].sort((a, b) => {
          const ia = parseInt(a[innerProp], 10);
          const ib = parseInt(b[innerProp], 10);
          if (Number.isFinite(ia) && Number.isFinite(ib) && ia !== ib) return ia - ib;
          return (parseInt(a.PlotNumber, 10) || 0) - (parseInt(b.PlotNumber, 10) || 0);
        });
        const uniqueRowTrts = [...new Set(ordered.map(t => t.FormulationName || 'Untreated Control'))];
        const plots = ordered.map(t => {
          const trtName = t.FormulationName || 'Untreated Control';
          let trtNum = this.treatmentNames.indexOf(trtName) + 1;
          if (trtNum === 0) trtNum = 1;
          return `Plot ${t.PlotNumber || t.PotLabel || 'N/A'} (Trt ${trtNum})`;
        }).join(' | ');
        const trtSummary = uniqueRowTrts.length === 1 ? ` [${uniqueRowTrts[0]}]` : '';
        layoutText += `${axisLabel} ${gKey}${trtSummary}: ${plots}\n`;
      });
    } else if (this.isProjectWide && this.trials) {
      layoutText = `Replications: ${computedReplications}${gridInfo}\nPlots layout:\n`;
      const repGroups = {};
      this.trials.forEach(t => {
        const rep = t.Replication || 1;
        if (!repGroups[rep]) repGroups[rep] = [];
        repGroups[rep].push(t);
      });

      Object.keys(repGroups).sort((a,b)=>parseInt(a)-parseInt(b)).forEach(rep => {
        const ordered = [...repGroups[rep]].sort((a, b) => (parseInt(a.PlotNumber, 10) || 0) - (parseInt(b.PlotNumber, 10) || 0));
        const plots = ordered.map(t => {
          const trtName = t.FormulationName || 'Untreated Control';
          let trtNum = this.treatmentNames.indexOf(trtName) + 1;
          if (trtNum === 0) trtNum = 1;
          return `Plot ${t.PlotNumber || 'N/A'} (Trt ${trtNum})`;
        }).join(' | ');
        layoutText += `Rep ${rep}: ${plots}\n`;
      });
    } else {
      layoutText = `Replications: ${computedReplications}${gridInfo}\nPlots layout:\n`;
      // Generate dynamic layout from treatment names and computed replications
      for (let r = 1; r <= computedReplications; r++) {
        const plots = this.treatmentNames.map((name, idx) => {
          const plotNum = r * 100 + (idx + 1);
          return `Plot ${plotNum} (Trt ${idx + 1}: ${name})`;
        }).join(' | ');
        layoutText += `Rep ${r}: ${plots}\n`;
      }
    }

    const mapLines = layoutText.trim().split('\n').length;
    const mapEndRow = mapStartRow + Math.max(6, Math.min(20, mapLines));
    ws.mergeCells(`A${mapStartRow + 1}:F${mapEndRow}`);
    ws.getCell(`A${mapStartRow + 1}`).value = layoutText;
    ws.getCell(`A${mapStartRow + 1}`).alignment = { wrapText: true, vertical: 'top' };

    // Add summary metadata below the layout map
    const summaryStartRow = mapEndRow + 2;
    if (isNonRandStripe && stripeGroupCount > 0) {
      const stripeMetaMap = this.getStripeGeometryMeta();
      ws.getCell(`A${summaryStartRow}`).value = 'Randomized Blocks';
      ws.getCell(`A${summaryStartRow}`).font = { bold: true };
      ws.getCell(`B${summaryStartRow}`).value = 'N/A (Non-Randomized)';

      ws.getCell(`A${summaryStartRow + 1}`).value = `Physical ${isHorizStripe ? 'Rows' : 'Columns'} (Stripes)`;
      ws.getCell(`A${summaryStartRow + 1}`).font = { bold: true };
      ws.getCell(`B${summaryStartRow + 1}`).value = stripeMetaMap.physicalStripesLabel;

      ws.getCell(`A${summaryStartRow + 2}`).value = `Pots per ${isHorizStripe ? 'Row' : 'Column'}`;
      ws.getCell(`A${summaryStartRow + 2}`).font = { bold: true };
      ws.getCell(`B${summaryStartRow + 2}`).value = stripeMetaMap.potsPerStripeLabel || '—';

      ws.getCell(`A${summaryStartRow + 3}`).value = 'Total Pots / Measurement Units';
      ws.getCell(`A${summaryStartRow + 3}`).font = { bold: true };
      ws.getCell(`B${summaryStartRow + 3}`).value = stripeMetaMap.totalPots;
    } else {
      ws.getCell(`A${summaryStartRow}`).value = 'Experimental Units';
      ws.getCell(`A${summaryStartRow}`).font = { bold: true };
      ws.getCell(`B${summaryStartRow}`).value = independentUnits;

      ws.getCell(`A${summaryStartRow + 1}`).value = 'Total Pots';
      ws.getCell(`A${summaryStartRow + 1}`).font = { bold: true };
      ws.getCell(`B${summaryStartRow + 1}`).value = totalPots;
    }

    // Render Treatment Applications Log Table if recorded
    if (this.applicationLog && this.applicationLog.length > 0) {
      let appRow = summaryStartRow + (isNonRandStripe && stripeGroupCount > 0 ? 6 : 4);
      ws.getCell(`A${appRow}`).value = 'Sequential Treatment Applications Log';
      ws.getCell(`A${appRow}`).font = { bold: true, size: 12, color: { rgb: '2C3E50' } };
      appRow++;

      const appHeaders = ['App # / Code', 'Application Date', 'Treatment / Formulation', 'Plot #', 'Dosage', 'Application Method', 'Crop Stage', 'Weather Conditions', 'Adjuvant / Tank Mix', 'Notes'];
      ws.getRow(appRow).values = appHeaders;
      ws.getRow(appRow).font = { bold: true, color: { rgb: 'FFFFFF' } };
      ws.getRow(appRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '27AE60' } };
      appRow++;

      this.applicationLog.forEach((app, aIdx) => {
        const weatherStr = [
          app.temp ? `${app.temp}°C` : '',
          app.humidity ? `${app.humidity}% RH` : '',
          app.windspeed ? `${app.windspeed} km/h` : '',
          app.rain === 'Yes' ? 'Rain' : ''
        ].filter(Boolean).join(', ') || 'Normal';

        const mixStr = [app.adjuvant, app.tankMix].filter(Boolean).join(' + ') || '—';

        ws.getRow(appRow).values = [
          app.code || `App ${aIdx + 1}`,
          app.date || '—',
          app.treatmentName || '—',
          app.plotNumber || '—',
          app.dosage || '—',
          app.method || 'Foliar Spray',
          app.cropStage || '—',
          weatherStr,
          mixStr,
          app.notes || '—'
        ];
        if (aIdx % 2 === 1) {
          ws.getRow(appRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'F9FAFB' } };
        }
        appRow++;
      });
    }
  }

  // 4. Assessment Data Summary Sheet
  async createAssessmentDataSheet() {
    const ws = this.workbook.addWorksheet('Assessment Data Summary');
    ws.views = [
      { state: 'frozen', ySplit: 1, xSplit: 7, activeCell: 'H2', showGridLines: true }
    ];

    // Columns: Date, Days After App, Harvest, Plot, Rep, Treatment, Pot ID, and the category observation fields
    const headerRow = ['Date', 'Days After App', 'Harvest', 'Plot', 'Rep', 'Treatment', 'Pot ID'];
    const fieldsToUse = this.activeFields;

    fieldsToUse.forEach(f => {
      const poolInfo = this.collapsePooledMetricObservations(this.observations, f.key);
      headerRow.push(
        poolInfo.isPooled
          ? `${f.label} (Derived from Pooled ${poolInfo.unitLabel} — Not Independent Pot Obs)`
          : f.label
      );
    });

    ws.getRow(1).values = headerRow;
    ws.getRow(1).font = { bold: true, color: { rgb: 'FFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '2980B9' } };

    // Determine if it is a PotTrial and calculate pots per unit
    const proj = this.project;
    const isPotTrial = this.design === 'PotTrial' || proj?.Design === 'PotTrial';
    const repsList = [...new Set(this.observations.map(o => o.replication || o.rep).filter(Boolean))];
    const computedReplications = repsList.length > 0
      ? repsList.length
      : (proj?.PotBlocks && !isNaN(proj.PotBlocks))
        ? parseInt(proj.PotBlocks)
        : (this.trial.Replication && !isNaN(this.trial.Replication))
          ? parseInt(this.trial.Replication)
          : 3;
    const trtCount = this.treatmentNames.length;
    const independentUnits = trtCount * computedReplications;
    const potRows = proj?.PotRows ? parseInt(proj.PotRows) : null;
    const potCols = proj?.PotCols ? parseInt(proj.PotCols) : null;
    const totalPots = (potRows && potCols) ? potRows * potCols : (this.isProjectWide ? (this.trials || []).length : this.observations.length);
    const potsPerUnit = isPotTrial && independentUnits > 0 ? Math.round(totalPots / independentUnits) : 1;
    // In project-wide mode where each sub-trial record IS a single pot, NEVER fabricate duplicate Pot A / Pot B rows
    // (even when pots are missing/deleted from a grid — unless explicit multi-height obs.potHeights exist).
    const eachSubTrialIsOnePot = this.isProjectWide && Array.isArray(this.trials) && this.trials.length > 0;

    const uniqueDates = [...new Set(this.observations.map(o => o.date || this.trial.Date || 'N/A'))];
    let currentRow = 2;

    // Fill observations
    this.observations.forEach((obs, idx) => {
      const hasExplicitMultiPotHeights = Array.isArray(obs.potHeights) && obs.potHeights.length > 1;
      const potsCountToWrite = (isPotTrial && !eachSubTrialIsOnePot && potsPerUnit > 1)
        ? potsPerUnit
        : (hasExplicitMultiPotHeights ? obs.potHeights.length : 1);

      for (let potIdx = 0; potIdx < potsCountToWrite; potIdx++) {
        const potLetter = String.fromCharCode(65 + potIdx);
        const potIdValue = potsCountToWrite > 1
          ? `Pot ${potLetter}`
          : (obs.potLabel || obs.plotNumber || obs.plot || '—');

        const dateVal = obs.date || this.trial.Date || 'N/A';
        const dateIdx = uniqueDates.indexOf(dateVal);
        const useGreyBg = dateIdx % 2 === 1;

        if (useGreyBg) {
          for (let col = 1; col <= 7 + fieldsToUse.length; col++) {
            ws.getCell(currentRow, col).fill = {
              type: 'pattern',
              pattern: 'solid',
              fgColor: { rgb: 'F2F4F4' }
            };
          }
        }

        // Write metadata
        ws.getCell(currentRow, 1).value = dateVal;
        const rawDaaVal = obs.daa !== undefined && obs.daa !== null && obs.daa !== '' ? Number(obs.daa) : 0;
        ws.getCell(currentRow, 2).value = rawDaaVal < 0 ? formatDaaLabel(rawDaaVal) : rawDaaVal;
        ws.getCell(currentRow, 3).value = obs.harvestNumber || obs.harvest || 1;
        ws.getCell(currentRow, 4).value = obs.plotNumber || obs.plot || (idx + 1);
        ws.getCell(currentRow, 5).value = obs.replication || obs.rep || 1;
        ws.getCell(currentRow, 6).value = obs.treatment || (this.treatmentNames[Number(obs.treatmentNumber || 1) - 1]) || `Trt ${obs.treatmentNumber || 1}`;
        ws.getCell(currentRow, 7).value = potIdValue;

        // Write category-specific variables & apply critical deficiency formats
        fieldsToUse.forEach((f, fIdx) => {
          let val = obs[f.key];
          
          // If this is the plant height column and we have pot-wise data, use the specific pot value
          const cleanKey = f.key.toLowerCase().replace(/\s/g, '');
          if (cleanKey === 'plantheight' && obs.potHeights && obs.potHeights[potIdx] !== undefined && obs.potHeights[potIdx] !== '') {
            val = obs.potHeights[potIdx];
          }

          const cell = ws.getCell(currentRow, 8 + fIdx);
          cell.value = (val !== undefined && val !== null && val !== '') ? val : null;

          // Add scientific critical deficiency highlights for tissue concentrations
          if (val !== undefined && val !== null && val !== '') {
            const numVal = parseFloat(val);
            if (!isNaN(numVal)) {
              let deficient = false;
              if (f.key === 'tissueN' && numVal < 3.5) deficient = true;
              else if (f.key === 'tissueP' && numVal < 0.3) deficient = true;
              else if (f.key === 'tissueK' && numVal < 3.0) deficient = true;

              if (deficient) {
                cell.fill = {
                  type: 'pattern',
                  pattern: 'solid',
                  fgColor: { rgb: 'FCE4D6' } // Light light orange/red alert
                };
                cell.font = {
                  color: { rgb: 'C00000' }, // Dark red text
                  bold: true
                };
              }
            }
          }
        });

        currentRow++;
      }
    });

    // Formatting column widths
    headerRow.forEach((_, colIndex) => {
      ws.getColumn(colIndex + 1).width = 15;
    });
  }

  async createAssessmentSummarySheet() {
    const ws = this.workbook.addWorksheet('Assessment Summary');
    ws.views = [{ showGridLines: true }];

    // Title Block
    ws.mergeCells('A1:N1');
    const header = ws.getCell('A1');
    header.value = 'DESCRIPTIVE STATISTICS & ASSESSMENT SUMMARY';
    header.font = { name: 'Calibri', bold: true, size: 14, color: { rgb: 'FFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '2C3E50' } };
    header.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 35;

    // 1. Trial Overview Section
    ws.mergeCells('A3:D3');
    ws.getCell('A3').value = '1. TRIAL OVERVIEW';
    ws.getCell('A3').font = { name: 'Calibri', bold: true, size: 11, color: { rgb: '2980B9' } };
    
    const proj = this.project;
    const repsList = [...new Set(this.observations.map(o => o.replication || o.rep).filter(Boolean))];
    const computedReplications = repsList.length > 0
      ? repsList.length
      : (proj?.PotBlocks && !isNaN(proj.PotBlocks))
        ? parseInt(proj.PotBlocks)
        : (this.trial.Replication && !isNaN(this.trial.Replication))
          ? parseInt(this.trial.Replication)
          : 3;

    const potRows = proj?.PotRows ? parseInt(proj.PotRows) : null;
    const potCols = proj?.PotCols ? parseInt(proj.PotCols) : null;
    const totalPots = (potRows && potCols) ? potRows * potCols : (this.isProjectWide ? (this.trials || []).length : this.observations.length);
    const rawObsMode = proj?.PotObsMode || '';
    const obsMode = rawObsMode === 'column-wise' ? 'Treatment Column-wise' : rawObsMode === 'row-wise' ? 'Row-wise' : 'Plant-wise';
    const dates = [...new Set(this.observations.map(o => o.date || 'N/A'))];
    const daas = [...new Set(this.observations.map(o => o.daa ?? 0))].sort((a,b)=>a-b);
    const daaRange = daas.length > 0 ? `${daas[0]} - ${daas[daas.length - 1]} DAA` : 'N/A';

    // Real cell-level parameter completeness (separates individual-pot matrix from pooled physical-unit harvest completeness!)
    const completeness = computeDataCompleteness(this.observations, this.activeFields, this.getPotStripeOptions());
    const sumObsModes = resolveObservationModes(this.observations, this.activeFields, this.getPotStripeOptions(), obsMode, this.design);

    // Identify any pre-trial baseline assessment dates
    const startKey = normalizeReportDateKey(this.trial.Date);
    const baselineDates = startKey
      ? [...new Set(this.observations
          .filter(o => {
            const dk = normalizeReportDateKey(o.date);
            return dk && dk < startKey;
          })
          .map(o => o.date || 'N/A'))]
      : [];

    const rawLayoutLower = String(proj?.PotLayout || '').toLowerCase();
    const isNonRandStripe = this.design === 'PotTrial' && rawLayoutLower === 'stripe';
    const isHorizStripe = String(proj?.PotStripeDirection || '').toLowerCase().includes('horizontal');
    const defaultExpUnit = isNonRandStripe
      ? (isHorizStripe ? 'Physical Row (Non-Randomized Horizontal Stripe)' : 'Physical Column (Non-Randomized Vertical Stripe)')
      : (rawObsMode === 'column-wise' ? 'Treatment Column within Block' : 'Treatment × Block');

    const stripeMetaSum = this.getStripeGeometryMeta();
    const overviewRows = [
      ['Total Treatments', this.treatmentNames.length],
      ...(isNonRandStripe
        ? [
            ['Randomized Blocks', 'N/A (Non-Randomized)'],
            [`Physical ${stripeMetaSum.axisPluralCap} / Stripes`, stripeMetaSum.physicalStripesLabel],
            [`Pots per ${stripeMetaSum.axisLabel}`, stripeMetaSum.potsPerStripeLabel || '—'],
            ['Total Pots / Measurement Units', stripeMetaSum.totalPots],
            ...(stripeMetaSum.harvestUnitsLabel ? [['Harvest Units', stripeMetaSum.harvestUnitsLabel]] : []),
          ]
        : [
            ['Total Replications / Blocks', computedReplications],
            ['Total Pots / Experimental Units', totalPots],
            ['Experimental Units', proj?.ExperimentalUnit || defaultExpUnit],
          ]),
      ['Vegetative Assessment Mode', sumObsModes.vegetativeMode],
      ['Harvest Measurement Mode', sumObsModes.harvestMode],
      ['Assessment Dates Count', dates.length],
      ['Plot-Date Records Logged', this.observations.length],
      ['DAA Range Covered', daaRange],
      ['Pre-Application Baseline Dates', baselineDates.length > 0 ? `${baselineDates.join(', ')} (before Trial Start ${this.trial.Date})` : 'None'],
      ['Total Matrix Cells Evaluated', completeness.hasPooledFields
        ? `${completeness.totalExpectedCells} (${completeness.individualMatrix.rowCount} individual-pot assessment rows × ${completeness.individualMatrix.parameterCount} vegetative/individual parameters; excludes all ${completeness.rawDerivedPooledCellsExcluded} derived pot-linked harvest cells)`
        : `${completeness.totalExpectedCells} (${this.observations.length} plot records × ${completeness.parameterCount} active parameters)`],
      ['Valid Recorded Observations', `${completeness.validCells} / ${completeness.totalExpectedCells} (${completeness.completenessPct.toFixed(1)}% individual-pot completeness)`],
      ['↳ Genuine Zero Measurements', `${completeness.trueZeroCells} cells (valid biological readings, e.g. 0% symptoms / clean foliage)`],
      ['↳ Measured Non-Zero Values', `${completeness.measuredNonZeroCells} cells`],
      ['Unmeasured / Missing Cells', `${completeness.missingCells} / ${completeness.totalExpectedCells}`],
      ...(completeness.hasPooledFields
        ? [
            [
              `Pooled Harvest Observations (${completeness.pooledMatrix.unitLabel}-Date, Separate)`,
              `${completeness.pooledMatrix.validCells} / ${completeness.pooledMatrix.totalExpectedCells} (${completeness.pooledMatrix.completenessPct.toFixed(1)}% completeness; ${completeness.pooledMatrix.unitCount} physical ${completeness.pooledMatrix.unitLabel.toLowerCase()}s × ${completeness.pooledMatrix.dateCount} picking date${completeness.pooledMatrix.dateCount === 1 ? '' : 's'})`
            ],
            [
              'Derived Pot-Linked Harvest Cells Excluded',
              `${completeness.rawDerivedPooledCellsExcluded} total (${completeness.pooledMatrix.validCells} unique physical ${completeness.pooledMatrix.unitLabel.toLowerCase()}-date observations reported separately + ${completeness.duplicatedDerivedCellsExcluded} repeated derived pot cells)`
            ]
          ]
        : []),
      ['Data Completeness Definition', completeness.hasPooledFields
        ? `Individual-pot assessment completeness (numerator: valid non-pooled parameter observations; denominator: individual-pot assessment rows × non-pooled parameters) and pooled harvest completeness (numerator: unique physical ${completeness.pooledMatrix.unitLabel.toLowerCase()}-date harvest records; denominator: physical ${completeness.pooledMatrix.unitLabel.toLowerCase()}s × picking dates) are calculated independently so measurement levels are never mixed. Genuine zero values are preserved as valid biological observations.`
        : 'Unmeasured cells reflect date-specific evaluation schedules (e.g. vigor at 4 DAA, height at 5 DAA; stage-dependent metrics during early vegetative phase). Genuine zero values are preserved as valid biological observations.']
    ];

    overviewRows.forEach((row, idx) => {
      const r = 4 + idx;
      ws.getCell(`A${r}`).value = row[0];
      ws.getCell(`A${r}`).font = { name: 'Calibri', bold: true };
      ws.getCell(`B${r}`).value = row[1];
    });

    // 1.5. Variability Rating Legend Section (moved above statistics)
    let legendRow = 4 + overviewRows.length + 2;
    ws.mergeCells(`A${legendRow}:D${legendRow}`);
    ws.getCell(`A${legendRow}`).value = 'VARIABILITY RATING LEGEND';
    ws.getCell(`A${legendRow}`).font = { name: 'Calibri', bold: true, size: 10, color: { rgb: '2980B9' } };
    legendRow++;

    ws.getRow(legendRow).values = ['CV Range', 'Variability Rating', 'Scientific Quality Definition'];
    ws.getRow(legendRow).font = { name: 'Calibri', bold: true };
    legendRow++;

    const legendItems = [
      ['< 10%', 'Excellent', 'Highly consistent crop response, low experimental error'],
      ['10% - 20%', 'Good', 'Expected agricultural/greenhouse variation'],
      ['20% - 30%', 'Moderate', 'Moderate spatial/micro-climatic block variation'],
      ['> 30%', 'High', 'Relatively high variability; interpret differences with caution']
    ];
    legendItems.forEach(item => {
      ws.getRow(legendRow).values = item;
      legendRow++;
    });

    // 2. Observation Summary Section (Overall Parameter Metrics)
    let curRow = legendRow + 2;
    ws.mergeCells(`A${curRow}:P${curRow}`);
    ws.getCell(`A${curRow}`).value = '2. OVERALL OBSERVATION STATISTICS BY PARAMETER';
    ws.getCell(`A${curRow}`).font = { name: 'Calibri', bold: true, size: 11, color: { rgb: '2980B9' } };
    curRow++;

    const descHeaders = [
      'Parameter', 'Min', 'Max', 'Mean', 'Median', 'Std Dev', 'CV %', 'Range', 
      'Valid Records', 'Missing Records', 'Completeness %', 'Variability Class', 
      'Numerically Best Treatment(s)', 'Best Mean Value', 
      'Numerically Worst Treatment(s)', 'Worst Mean Value'
    ];
    ws.getRow(curRow).values = descHeaders;
    ws.getRow(curRow).font = { name: 'Calibri', bold: true, color: { rgb: 'FFFFFF' } };
    ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '34495E' } };
    curRow++;

    this.activeFields.forEach(f => {
      const poolInfo = this.collapsePooledMetricObservations(this.observations, f.key);
      const fieldObs = poolInfo.isPooled ? poolInfo.rows : this.observations;
      const vals = fieldObs.map(o => {
        if (f.key.toLowerCase().replace(/\s/g, '') === 'plantheight' && o.potHeights) {
          return o.potHeights.map(h => parseFloat(h)).filter(v => !isNaN(v));
        }
        return parseFloat(o[f.key]);
      }).flat().filter(v => !isNaN(v));

      if (!vals.length) return;

      const min = Math.min(...vals);
      const max = Math.max(...vals);
      const sum = vals.reduce((a, b) => a + b, 0);
      const mean = sum / vals.length;
      const range = max - min;
      const sampleSize = vals.length;

      const sorted = [...vals].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const median = sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;

      const variance = vals.length > 1 ? vals.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / (vals.length - 1) : 0;
      const stdDev = Math.sqrt(variance);
      const rawCv = mean > 0 ? (stdDev / mean) * 100 : 0;

      // Proper CV & Variability Class handling (NEVER report CV = 0% -> "Excellent" on n=1 or constant zeros!)
      const isStageField = isOrdinalOrStageField(f);
      const scaleReport = isStageField ? validateMeasurementScale(this.observations, f, this.treatmentNames) : null;
      const isSymptom = /deficiency|severity|chlorosis|necrosis|pest|disease|injury|mortality/i.test(f.key) || 
                       /deficiency|severity|chlorosis|necrosis|pest|disease|injury|mortality/i.test(f.label);
      const isLowMeanCV = (isSymptom && mean < 5.0) || (rawCv > 50 && mean < 10.0) || mean < 2.0;

      let cvDisplay;
      let variabilityClass;
      let suppressVarStyling = false;

      if (isStageField) {
        cvDisplay = scaleReport?.hasMixedCoding
          ? 'N/A – Mixed scale (verify coding)'
          : 'N/A – Ordinal/phenological scale';
        variabilityClass = scaleReport?.hasMixedCoding
          ? 'Scale verification required'
          : 'Ordinal / Categorical';
        suppressVarStyling = true;
      } else if (sampleSize < 2) {
        cvDisplay = 'N/A – Insufficient observations';
        variabilityClass = 'N/A – Insufficient observations';
        suppressVarStyling = true;
      } else if (stdDev === 0) {
        cvDisplay = 'N/A – Constant observations';
        variabilityClass = 'N/A – Constant observations';
        suppressVarStyling = true;
      } else if (mean === 0) {
        cvDisplay = 'N/A – Zero mean';
        variabilityClass = 'N/A – Zero mean';
        suppressVarStyling = true;
      } else if (isLowMeanCV) {
        cvDisplay = 'CV not meaningful due to low mean';
        variabilityClass = 'Low incidence / near-zero mean';
        suppressVarStyling = true;
      } else {
        cvDisplay = parseFloat(rawCv.toFixed(1)) + '%';
        if (rawCv > 30) variabilityClass = 'High';
        else if (rawCv > 20) variabilityClass = 'Moderate';
        else if (rawCv > 10) variabilityClass = 'Good';
        else variabilityClass = 'Excellent';
      }

      const fieldAnomalies = (this.detectedAnomalies || []).filter(a => a.fieldKey === f.key);
      const isFlaggedAnomalyObs = (o, val) => fieldAnomalies.some(a =>
        String(a.plot) === String(o.plot || o.plotNumber || '') &&
        String(a.date || '') === String(o.date || '') &&
        Number.isFinite(val) && Math.abs(val - Number(a.value)) < 0.0001
      );

      // Calculate treatment means strictly over POST-APPLICATION, non-anomalous valid numeric values
      // (so Section 2 rankings never contradict Section 3a by including pre-application baselines or unverified anomalies!)
      const startKeySec2 = normalizeReportDateKey(this.trial?.Date);
      const isBaselineObs = (o) => {
        if (o.isPreApplicationBaseline || (o.daa !== undefined && o.daa !== null && Number(o.daa) < 0)) return true;
        if (startKeySec2) {
          const ok = normalizeReportDateKey(o.date);
          if (ok && ok < startKeySec2) return true;
        }
        return false;
      };
      const postAppObsForField = fieldObs.filter(o => !isBaselineObs(o));
      const rankingPoolBase = postAppObsForField.length > 0 ? postAppObsForField : fieldObs;
      const nonAnomalousPool = fieldAnomalies.length > 0
        ? rankingPoolBase.filter(o => {
            const rawV = parseFloat(o[f.key]);
            return !isFlaggedAnomalyObs(o, rawV);
          })
        : rankingPoolBase;
      const rankingPool = nonAnomalousPool.length > 0 ? nonAnomalousPool : rankingPoolBase;

      const trtMeans = this.treatmentNames.map((name, idx) => {
        const trtNum = idx + 1;
        const trtVals = rankingPool.filter(o => this.matchesTreatment(o, trtNum, name))
                                   .map(o => {
                                     if (f.key.toLowerCase().replace(/\s/g, '') === 'plantheight' && o.potHeights) {
                                       return o.potHeights.map(h => parseFloat(h)).filter(v => !isNaN(v));
                                     }
                                     return parseFloat(o[f.key]);
                                   })
                                   .flat()
                                   .filter(v => Number.isFinite(v));
        if (!trtVals.length) return null;
        const avg = trtVals.reduce((sum1, v1) => sum1 + v1, 0) / trtVals.length;
        return { name, mean: avg, n: trtVals.length };
      }).filter(Boolean);

      const isRed = isReductionMetric(f.key, this.category);
      const sortedTrts = [...trtMeans].sort((a, b) => isRed ? a.mean - b.mean : b.mean - a.mean);
      
      const bestMeanVal = sortedTrts[0]?.mean;
      const worstMeanVal = sortedTrts[sortedTrts.length - 1]?.mean;

      // Check parameter eligibility for descriptive treatment ranking
      const distinctVals = new Set(vals);
      const isAllConstant = distinctVals.size <= 1;

      let bestTrtsName;
      let worstTrtsName;
      let bestMean = null;
      let worstMean = null;

      if (isStageField) {
        bestTrtsName = 'See Section 3c (Stage Frequencies)';
        worstTrtsName = 'See Section 3c (Stage Frequencies)';
      } else if (sampleSize < 2 || trtMeans.length < 2) {
        bestTrtsName = 'NOT RANKED – Insufficient valid observations';
        worstTrtsName = 'NOT RANKED – Insufficient valid observations';
      } else if (isAllConstant || stdDev === 0) {
        bestTrtsName = 'NOT RANKED – Constant observations';
        worstTrtsName = 'NOT RANKED – Constant observations';
      } else if (sortedTrts.length < this.treatmentNames.length) {
        bestTrtsName = 'NOT RANKED – Incomplete treatment coverage';
        worstTrtsName = 'NOT RANKED – Incomplete treatment coverage';
      } else {
        const bestTrts = sortedTrts.filter(t => bestMeanVal !== undefined && Math.abs(t.mean - bestMeanVal) < 0.0001);
        const worstTrts = sortedTrts.filter(t => worstMeanVal !== undefined && Math.abs(t.mean - worstMeanVal) < 0.0001);
        bestTrtsName = bestTrts.length > 1 ? `Tie (${bestTrts.map(t => t.name).join(', ')})` : (bestTrts[0]?.name || 'N/A');
        worstTrtsName = worstTrts.length > 1 ? `Tie (${worstTrts.map(t => t.name).join(', ')})` : (worstTrts[0]?.name || 'N/A');
        bestMean = bestTrts[0]?.mean ?? null;
        worstMean = worstTrts[0]?.mean ?? null;
      }

      const paramComp = completeness.perParameter[f.key] || (poolInfo.isPooled
        ? {
            validCount: sampleSize,
            missingCount: Math.max(0, poolInfo.totalUnitDates - sampleSize),
            completenessPct: poolInfo.totalUnitDates > 0
              ? parseFloat(((sampleSize / poolInfo.totalUnitDates) * 100).toFixed(1))
              : 0
          }
        : {
            validCount: sampleSize,
            missingCount: Math.max(0, this.observations.length - sampleSize),
            completenessPct: this.observations.length > 0 ? parseFloat(((sampleSize / this.observations.length) * 100).toFixed(1)) : 0
          });
      const fieldDenom = poolInfo.isPooled ? (poolInfo.totalUnitDates || sampleSize) : this.observations.length;

      const rowLabelBase = poolInfo.isPooled
        ? `${f.label} (Physical ${poolInfo.unitLabel}-Date Units — Pooled Harvest)`
        : f.label;
      const rowLabel = fieldAnomalies.length > 0
        ? `${rowLabelBase} (Raw Recorded — includes unverified readings)`
        : rowLabelBase;

      ws.getRow(curRow).values = [
        rowLabel,
        parseFloat(min.toFixed(2)),
        parseFloat(max.toFixed(2)),
        isStageField ? 'N/A (Ordinal)' : parseFloat(mean.toFixed(2)),
        parseFloat(median.toFixed(2)),
        sampleSize < 2 || isStageField ? 'N/A' : parseFloat(stdDev.toFixed(2)),
        cvDisplay,
        parseFloat(range.toFixed(2)),
        paramComp.validCount,
        paramComp.missingCount,
        `${paramComp.completenessPct.toFixed(1)}%`,
        variabilityClass,
        bestTrtsName,
        bestMean !== null ? parseFloat(bestMean.toFixed(2)) : '—',
        worstTrtsName,
        worstMean !== null ? parseFloat(worstMean.toFixed(2)) : '—'
      ];
      
      // Styling the Variability Class
      const varCell = ws.getCell(curRow, 12);
      if (suppressVarStyling) {
        varCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: scaleReport?.hasMixedCoding ? 'FCE4D6' : 'F2F4F4' } };
        varCell.font = { name: 'Calibri', color: { rgb: scaleReport?.hasMixedCoding ? 'C00000' : '7F8C8D' }, italic: !scaleReport?.hasMixedCoding, bold: Boolean(scaleReport?.hasMixedCoding) };
      } else if (rawCv > 30) {
        varCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'FCE4D6' } };
        varCell.font = { name: 'Calibri', color: { rgb: 'C00000' }, bold: true };
      } else if (rawCv < 10) {
        varCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'E2EFDA' } };
        varCell.font = { name: 'Calibri', color: { rgb: '375623' }, bold: true };
      }

      curRow++;

      // If extreme unverified observations were detected (e.g. Plot 103 = 0 cm), output an indented validated benchmark row
      if (fieldAnomalies.length > 0) {
        const validatedVals = vals.filter(v => !fieldAnomalies.some(a => Math.abs(a.value - v) < 0.0001));
        if (validatedVals.length > 0 && validatedVals.length < vals.length) {
          const vMin = Math.min(...validatedVals);
          const vMax = Math.max(...validatedVals);
          const vSum = validatedVals.reduce((a, b) => a + b, 0);
          const vMean = vSum / validatedVals.length;
          const vRange = vMax - vMin;
          const vSorted = [...validatedVals].sort((a, b) => a - b);
          const vMid = Math.floor(vSorted.length / 2);
          const vMedian = vSorted.length % 2 !== 0 ? vSorted[vMid] : (vSorted[vMid - 1] + vSorted[vMid]) / 2;
          const vVariance = validatedVals.length > 1 ? validatedVals.reduce((a, b) => a + Math.pow(b - vMean, 2), 0) / (validatedVals.length - 1) : 0;
          const vStdDev = Math.sqrt(vVariance);
          const vCv = vMean > 0 ? (vStdDev / vMean) * 100 : 0;
          const vCvDisplay = validatedVals.length < 2
            ? 'N/A – Insufficient observations'
            : vStdDev === 0
              ? 'N/A – Constant observations'
              : formatCvWithLowMeanSafeguard(vCv, vMean, f.key, f.label, { digits: 1 });
          const vVarClass = vCvDisplay === 'CV not meaningful due to low mean'
            ? 'Low incidence / near-zero mean'
            : vCvDisplay.startsWith('N/A')
              ? vCvDisplay
              : vCv > 30 ? 'High' : vCv > 20 ? 'Moderate' : vCv > 10 ? 'Good' : 'Excellent';
          const excludedText = fieldAnomalies.map(a => `Plot ${a.plot} = ${a.value}`).join(', ');

          ws.getRow(curRow).values = [
            `↳ ${f.label} (Validated Benchmark — excluding unverified ${excludedText})`,
            parseFloat(vMin.toFixed(2)),
            parseFloat(vMax.toFixed(2)),
            parseFloat(vMean.toFixed(2)),
            parseFloat(vMedian.toFixed(2)),
            parseFloat(vStdDev.toFixed(2)),
            vCvDisplay,
            parseFloat(vRange.toFixed(2)),
            validatedVals.length,
            paramComp.missingCount + (vals.length - validatedVals.length),
            `${((validatedVals.length / fieldDenom) * 100).toFixed(1)}%`,
            vVarClass,
            '—', '—', '—', '—'
          ];
          ws.getRow(curRow).font = { name: 'Calibri', italic: true, color: { rgb: '475569' } };
          curRow++;
        }
      }
    });

    if (this.detectedAnomalies && this.detectedAnomalies.length > 0) {
      this.detectedAnomalies.forEach(a => {
        ws.mergeCells(`A${curRow}:P${curRow}`);
        ws.getCell(`A${curRow}`).value = `* Data Quality Note: ${a.fieldLabel} includes unverified observation (Plot ${a.plot}, ${a.treatment}, ${a.date}: ${a.value} vs median ${a.median.toFixed(2)}). Preserved in raw dataset without deletion. Agronomist field confirmation required; validated benchmark row above reflects dataset excluding unconfirmed reading.`;
        ws.getCell(`A${curRow}`).font = { name: 'Calibri', italic: true, size: 9, color: { rgb: '9A7D0A' } };
        curRow++;
      });
    }

    // 3a. Beneficial Parameters (Higher is Better) — strictly separates numerical order from ANOVA significance
    curRow += 2;
    ws.mergeCells(`A${curRow}:H${curRow}`);
    ws.getCell(`A${curRow}`).value = '3a. BENEFICIAL PARAMETERS (HIGHER IS BETTER — LATEST VALID INDEPENDENT ASSESSMENT)';
    ws.getCell(`A${curRow}`).font = { name: 'Calibri', bold: true, size: 11, color: { rgb: '2980B9' } };
    curRow++;

    const rankHeaders = ['Parameter', 'Analyzed Date', 'Treatment', 'n', 'Mean Value', 'Numerical Rank', '% vs Control', 'Statistical & Numerical Classification'];
    ws.getRow(curRow).values = rankHeaders;
    ws.getRow(curRow).font = { name: 'Calibri', bold: true, color: { rgb: 'FFFFFF' } };
    ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '34495E' } };
    curRow++;

    const summaryAnovaOpts = { trialStartDate: this.trial.Date, expectedTreatments: this.treatmentNames.length, ...this.getPotStripeOptions() };

    const renderRankingRows = (fieldsList, isAdverse) => {
      fieldsList.forEach(f => {
        const anova = calculateAnovaRCB(this.observations, f.key, this.category, this.design, summaryAnovaOpts);
        if (anova.error) {
          ws.getRow(curRow).values = [
            f.label,
            anova.analyzedDate || 'N/A',
            '—',
            anova.nIndependentUnits || 0,
            '—',
            '—',
            '—',
            anova.error
          ];
          ws.getCell(curRow, 8).font = { name: 'Calibri', color: { rgb: '7F8C8D' }, italic: true };
          curRow++;
          return;
        }

        const isStatSig = anova.p_value < 0.05;
        const trtMeans = Object.entries(anova.treatmentMeans).map(([trtNumStr, st]) => {
          const trtNum = parseInt(trtNumStr, 10);
          return {
            name: this.treatmentNames[trtNum - 1] || `Treatment ${trtNum}`,
            trtNum,
            n: st.n || 0,
            mean: st.mean,
            group: st.group || 'a'
          };
        });

        const sortedTrts = [...trtMeans].sort((a, b) => isAdverse ? a.mean - b.mean : b.mean - a.mean);
        const controlEntry = trtMeans.find(t => t.trtNum === 1);
        const controlMean = controlEntry ? controlEntry.mean : null;

        sortedTrts.forEach((trt, sortIdx) => {
          const rank = sortIdx + 1;
          let diffStr;
          if (trt.trtNum === 1) {
            diffStr = 'Control (Ref)';
          } else if (controlMean === null || controlMean <= 0) {
            diffStr = 'N/A – Control baseline is zero';
          } else {
            const pctDiff = isAdverse
              ? ((controlMean - trt.mean) / controlMean) * 100
              : ((trt.mean - controlMean) / controlMean) * 100;
            diffStr = `${pctDiff > 0 ? '+' : ''}${pctDiff.toFixed(2)}%`;
          }

          let classification;
          if (!isStatSig) {
            if (sortIdx === 0) {
              classification = isAdverse
                ? 'Lowest numerical mean (No statistically significant difference)'
                : 'Highest numerical mean (No statistically significant difference)';
            } else if (sortIdx === sortedTrts.length - 1) {
              classification = isAdverse
                ? 'Highest numerical mean (No statistically significant difference)'
                : 'Lowest numerical mean (No statistically significant difference)';
            } else {
              classification = 'Intermediate (No statistically significant difference)';
            }
          } else {
            if (sortIdx === 0) {
              classification = isAdverse
                ? `Lowest numerical mean (Statistically significant, Group '${trt.group}')`
                : `Highest numerical mean (Statistically significant, Group '${trt.group}')`;
            } else if (sortIdx === sortedTrts.length - 1) {
              classification = isAdverse
                ? `Highest numerical mean (Group '${trt.group}')`
                : `Lowest numerical mean (Group '${trt.group}')`;
            } else {
              classification = `Intermediate (Group '${trt.group}')`;
            }
          }

          ws.getRow(curRow).values = [
            f.label,
            anova.analyzedDate || 'N/A',
            trt.name,
            trt.n,
            parseFloat(trt.mean.toFixed(2)),
            rank,
            diffStr,
            classification
          ];

          if (isStatSig && sortIdx === 0) {
            ws.getCell(curRow, 8).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'E2EFDA' } };
            ws.getCell(curRow, 8).font = { name: 'Calibri', color: { rgb: '375623' }, bold: true };
          } else if (!isStatSig) {
            ws.getCell(curRow, 8).font = { name: 'Calibri', color: { rgb: '566573' }, italic: true };
          }

          curRow++;
        });
      });
    };

    const beneficialFields = this.activeFields.filter(f => !isReductionMetric(f.key, this.category) && !isOrdinalOrStageField(f));
    renderRankingRows(beneficialFields, false);

    // 3b. Stress / Adverse Parameters (Lower is Better)
    curRow += 2;
    ws.mergeCells(`A${curRow}:H${curRow}`);
    ws.getCell(`A${curRow}`).value = '3b. STRESS / ADVERSE PARAMETERS (LOWER IS BETTER — LATEST VALID INDEPENDENT ASSESSMENT)';
    ws.getCell(`A${curRow}`).font = { name: 'Calibri', bold: true, size: 11, color: { rgb: '2980B9' } };
    curRow++;

    ws.getRow(curRow).values = rankHeaders;
    ws.getRow(curRow).font = { name: 'Calibri', bold: true, color: { rgb: 'FFFFFF' } };
    ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '34495E' } };
    curRow++;

    const stressFields = this.activeFields.filter(f => isReductionMetric(f.key, this.category) && !isOrdinalOrStageField(f));
    renderRankingRows(stressFields, true);

    // 3c. Ordinal / Phenological Stage Frequency Distributions (no ratio % improvement!)
    const ordinalStageFields = this.activeFields.filter(f => isOrdinalOrStageField(f));
    if (ordinalStageFields.length > 0) {
      curRow += 2;
      ws.mergeCells(`A${curRow}:F${curRow}`);
      ws.getCell(`A${curRow}`).value = '3c. ORDINAL / PHENOLOGICAL STAGE FREQUENCY DISTRIBUTIONS (NO RATIO % IMPROVEMENT)';
      ws.getCell(`A${curRow}`).font = { name: 'Calibri', bold: true, size: 11, color: { rgb: '2980B9' } };
      curRow++;

      ws.getRow(curRow).values = [
        'Parameter',
        'Measurement Scale Status',
        'Treatment',
        'n (Valid)',
        'Observed Stage Distribution',
        'Statistical Guidance'
      ];
      ws.getRow(curRow).font = { name: 'Calibri', bold: true, color: { rgb: 'FFFFFF' } };
      ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '34495E' } };
      curRow++;

      ordinalStageFields.forEach(f => {
        const scaleRep = validateMeasurementScale(this.observations, f, this.treatmentNames);
        const statusStr = scaleRep.hasMixedCoding
          ? `Mixed/Inconsistent Scale (${scaleRep.detectedScale.replace(/-/g, ' ')})`
          : `Ordinal / Phenological (${scaleRep.detectedScale.replace(/-/g, ' ')})`;
        const guidanceStr = scaleRep.hasMixedCoding
          ? 'Requires data correction / scale standardization before statistical analysis'
          : 'Ordinal scale: use stage frequency tables / non-parametric rank tests (no % improvement)';

        this.treatmentNames.forEach(trtName => {
          const dist = scaleRep.distributionByTreatment[trtName] || { n: 0, counts: {} };
          const distText = dist.n > 0
            ? Object.entries(dist.counts)
                .sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true }))
                .map(([code, cnt]) => `Stage ${code}: ${cnt} (${((cnt / dist.n) * 100).toFixed(0)}%)`)
                .join('; ')
            : 'No valid records';

          ws.getRow(curRow).values = [
            f.label,
            statusStr,
            trtName,
            dist.n,
            distText,
            guidanceStr
          ];
          if (scaleRep.hasMixedCoding) {
            ws.getCell(curRow, 2).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'FCE4D6' } };
            ws.getCell(curRow, 2).font = { name: 'Calibri', color: { rgb: 'C00000' }, bold: true };
          }
          curRow++;
        });
      });
    }

    // 4. DAA Trends Analysis — compares ONLY dates with adequate paired longitudinal coverage!
    curRow += 2;
    ws.mergeCells(`A${curRow}:G${curRow}`);
    ws.getCell(`A${curRow}`).value = '4. DAA-WISE DEVELOPMENTAL TRENDS (VALID PAIRED MEASUREMENTS ONLY — NO ZERO COERCION)';
    ws.getCell(`A${curRow}`).font = { name: 'Calibri', bold: true, size: 11, color: { rgb: '2980B9' } };
    curRow++;

    ws.getRow(curRow).values = [
      'Parameter',
      'Initial Valid Date (DAA, n)',
      'Initial Mean',
      'Latest Valid Date (DAA, n)',
      'Final Mean',
      'Net Change',
      'Trend Classification'
    ];
    ws.getRow(curRow).font = { name: 'Calibri', bold: true, color: { rgb: 'FFFFFF' } };
    ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '34495E' } };
    curRow++;

    const expectedUnitsForTrends = Math.max(
      this.treatmentNames.length * computedReplications,
      this.isProjectWide ? (this.trials || []).length : 0,
      4
    );
    const minDateCoverageN = Math.max(4, Math.ceil(expectedUnitsForTrends * 0.5));

    this.activeFields.forEach(f => {
      if (isOrdinalOrStageField(f)) {
        const scaleRep = validateMeasurementScale(this.observations, f, this.treatmentNames);
        ws.getRow(curRow).values = [
          f.label,
          '—',
          'N/A',
          '—',
          'N/A',
          'N/A',
          scaleRep.hasMixedCoding
            ? 'Not evaluated – Mixed/inconsistent coding scale (requires verification)'
            : 'Ordinal/phenological scale — evaluate via stage frequency progression (Section 3c)'
        ];
        curRow++;
        return;
      }

      // Group strictly by dates where THIS parameter actually has valid finite values
      const poolInfo = this.collapsePooledMetricObservations(this.observations, f.key);
      const trendObs = poolInfo.isPooled ? poolInfo.rows : this.observations;
      const bucketMap = new Map();
      trendObs.forEach(o => {
        const val = extractNumericMetricValue(o, f.key);
        if (!Number.isFinite(val)) return;
        const normDate = normalizeReportDateKey(o.date);
        const daaNum = o.daa !== undefined && o.daa !== null && o.daa !== '' ? Number(o.daa) : null;
        const key = normDate || (daaNum !== null && !isNaN(daaNum) ? `DAA:${daaNum}` : 'SINGLE');
        if (!bucketMap.has(key)) {
          bucketMap.set(key, {
            key,
            normDate,
            displayDate: o.date || normDate || 'N/A',
            daa: daaNum,
            vals: [],
            treatments: new Set(),
            unitKeys: new Set()
          });
        }
        const entry = bucketMap.get(key);
        entry.vals.push(val);
        entry.treatments.add(parseInt(o.treatmentNumber || o.treatment || 1, 10));
        entry.unitKeys.add(
          poolInfo.isPooled
            ? `UNIT:${o._pooledUnitKey}`
            : `${o.plot || o.plotNumber || ''}_${o.rep || o.replication || ''}_${o.treatmentNumber || ''}`
        );
        if (entry.daa === null && daaNum !== null && !isNaN(daaNum)) entry.daa = daaNum;
      });

      const validBuckets = Array.from(bucketMap.values()).sort((a, b) => {
        if (a.normDate && b.normDate && a.normDate !== b.normDate) return a.normDate.localeCompare(b.normDate);
        return (a.daa ?? -999) - (b.daa ?? -999);
      });

      if (validBuckets.length === 0) return;

      const firstB = validBuckets[0];
      const firstMean = firstB.vals.reduce((s, v) => s + v, 0) / firstB.vals.length;
      const firstLabel = `${firstB.displayDate} (DAA ${formatDaaLabel(firstB.daa)}, n=${firstB.vals.length})`;

      if (validBuckets.length < 2) {
        ws.getRow(curRow).values = [
          f.label,
          firstLabel,
          parseFloat(firstMean.toFixed(2)),
          '—',
          'N/A',
          'N/A',
          'Single valid assessment date only (No temporal trend)'
        ];
        curRow++;
        return;
      }

      // Exclude trailing single-plot (n=1) date buckets whose observation(s) are flagged anomalies
      // (raw data remains preserved in Assessment Data Summary and QC Audit Trail)
      const trendAnomalies = detectAnomalousObservations(this.observations, [f]);
      const isFlaggedSingleBucket = (b) => {
        if (b.vals.length > 1) return false;
        const bKey = b.normDate || b.key;
        return trendAnomalies.some(a => {
          const aKey = normalizeReportDateKey(a.date) || a.date;
          return a.fieldKey === f.key && aKey === bKey && Math.abs(Number(a.value) - b.vals[0]) <= 1e-6;
        });
      };
      const eligibleEndBuckets = [...validBuckets];
      const excludedTrailingAnomalies = [];
      while (eligibleEndBuckets.length > 1 && isFlaggedSingleBucket(eligibleEndBuckets[eligibleEndBuckets.length - 1])) {
        excludedTrailingAnomalies.push(eligibleEndBuckets.pop());
      }
      const excludedNote = excludedTrailingAnomalies.length > 0
        ? `; excluded flagged single-plot anomaly on ${excludedTrailingAnomalies.map(b => `${b.displayDate} (DAA ${formatDaaLabel(b.daa)}, n=1)`).join(', ')}`
        : '';

      if (eligibleEndBuckets.length < 2) {
        ws.getRow(curRow).values = [
          f.label,
          firstLabel,
          parseFloat(firstMean.toFixed(2)),
          '—',
          'N/A',
          'N/A',
          `Single valid assessment date only (No temporal trend${excludedNote})`
        ];
        curRow++;
        return;
      }

      const lastB = eligibleEndBuckets[eligibleEndBuckets.length - 1];
      const lastMean = lastB.vals.reduce((s, v) => s + v, 0) / lastB.vals.length;
      const lastLabel = `${lastB.displayDate} (DAA ${formatDaaLabel(lastB.daa)}, n=${lastB.vals.length})`;

      // Longitudinal coverage check: prevent classifying e.g. n=2 vs n=8 Tiller Count or n=1 vs n=20 Leaf Gloss as "Stable"!
      const effectiveMinDateCoverageN = poolInfo.isPooled
        ? Math.max(2, Math.ceil((poolInfo.physicalUnitCount || 4) * 0.5))
        : minDateCoverageN;
      const pairedUnits = [...firstB.unitKeys].filter(k => lastB.unitKeys.has(k)).length;
      const hasAdequateCoverage =
        firstB.vals.length >= effectiveMinDateCoverageN &&
        lastB.vals.length >= effectiveMinDateCoverageN &&
        firstB.treatments.size >= Math.min(2, this.treatmentNames.length) &&
        lastB.treatments.size >= Math.min(2, this.treatmentNames.length) &&
        pairedUnits >= Math.min(effectiveMinDateCoverageN, Math.max(2, this.treatmentNames.length));

      if (!hasAdequateCoverage) {
        ws.getRow(curRow).values = [
          f.label,
          firstLabel,
          parseFloat(firstMean.toFixed(2)),
          lastLabel,
          parseFloat(lastMean.toFixed(2)),
          'N/A',
          `Insufficient paired observations / Incomplete longitudinal coverage (paired n=${pairedUnits})${excludedNote}`
        ];
        ws.getCell(curRow, 7).font = { name: 'Calibri', color: { rgb: '7F8C8D' }, italic: true };
        curRow++;
        return;
      }

      const netChange = lastMean - firstMean;

      let trend = 'Stable';
      const threshold = Math.abs(firstMean) > 0 ? Math.abs(firstMean) * 0.05 : 0.05;
      if (netChange > threshold) trend = '↑ Increased';
      else if (netChange < -threshold) trend = '↓ Decreased';

      ws.getRow(curRow).values = [
        f.label,
        firstLabel,
        parseFloat(firstMean.toFixed(2)),
        lastLabel,
        parseFloat(lastMean.toFixed(2)),
        parseFloat(netChange.toFixed(2)),
        `${trend}${excludedNote}`
      ];

      curRow++;
    });

    // Formatting column widths
    const columnWidthHeaders = [
      'Parameter', 'Min', 'Max', 'Mean', 'Median', 'Std Dev', 'CV %', 'Range', 
      'Assessment Records Used', 'Variability Class', 
      'Numerically Best Treatment(s)', 'Best Mean Value', 
      'Numerically Worst Treatment(s)', 'Worst Mean Value'
    ];
    columnWidthHeaders.forEach((_, colIndex) => {
      ws.getColumn(colIndex + 1).width = 18;
    });
  }

  async createChartworkSheet() {
    const ws = this.workbook.addWorksheet('Chartwork');
    ws.views = [{ showGridLines: true }];

    ws.getCell('A1').value = 'TREATMENT MEANS BY TIMING (FORMULA CALCULATION)';
    ws.getCell('A1').font = { bold: true, size: 12 };

    // Sort assessment dates strictly chronologically (pre-application baseline first, latest last)
    const dates = [...new Set(this.observations.map(o => o.date || this.trial.Date || 'N/A'))].sort((a, b) => {
      const ka = normalizeReportDateKey(a) || String(a);
      const kb = normalizeReportDateKey(b) || String(b);
      return ka.localeCompare(kb);
    });
    const trialStartKey = normalizeReportDateKey(this.trial?.Date);
    const isBaselineDate = (d) => {
      const dk = normalizeReportDateKey(d);
      if (trialStartKey && dk && dk < trialStartKey) return true;
      const matching = this.observations.filter(o => (o.date || this.trial.Date || 'N/A') === d);
      return matching.length > 0 && matching.every(o => o.isPreApplicationBaseline || (o.daa !== undefined && o.daa !== null && Number(o.daa) < 0));
    };
    
    ws.getRow(3).values = ['Metric / Treatment', ...dates];
    ws.getRow(3).font = { bold: true };

    let r = 4;
    const hasPostHarvestSheetData = Array.isArray(this.harvestPickings) && this.harvestPickings.length > 0;
    this.activeFields.forEach((f, fIdx) => {
      const fieldCol = getColumnLetter(8 + fIdx);
      const poolInfo = this.collapsePooledMetricObservations(this.observations, f.key);
      const usePostHarvestSource = poolInfo.isPooled && hasPostHarvestSheetData;
      const postHarvestValueCol = /flowerweight/i.test(f.key)
        ? 'I'
        : /fruitweight|totalfruitweight/i.test(f.key)
          ? 'K'
          : 'G';
      const sourceObs = poolInfo.isPooled ? poolInfo.rows : this.observations;

      ws.getCell(`A${r}`).value = poolInfo.isPooled
        ? `${f.label} (Derived Mean / Plant from Pooled ${poolInfo.unitLabel} Harvests)`
        : f.label;
      ws.getCell(`A${r}`).font = { bold: true };
      
      const isRed = isReductionMetric(f.key, this.category);
      const isStageField = isOrdinalOrStageField(f);
      const stageScaleRep = isStageField ? validateMeasurementScale(this.observations, f, this.treatmentNames) : null;

      const trtMeansByDate = {}; // date -> array of means indexed by trtIdx
      dates.forEach(d => {
        trtMeansByDate[d] = [];
      });

      this.treatmentNames.forEach((trtName, trtIdx) => {
        const trtNum = trtIdx + 1;
        ws.getCell(`A${r + trtNum}`).value = `  ${trtName} (Trt ${trtNum})`;
        const escapedTrt = trtName.replace(/"/g, '""');

        dates.forEach((date, colIdx) => {
          const cLetter = getColumnLetter(2 + colIdx);
          const isoDateKey = normalizeReportDateKey(date) || date;
          
          // Calculate exact mean in JS from unique experimental units (NEVER repeated derived pot cells for pooled harvests)
          const matchingObs = sourceObs.filter(o => 
            (o.date || this.trial.Date || 'N/A') === date && this.matchesTreatment(o, trtNum, trtName)
          );
          const vals = matchingObs.map(o => {
            if (f.key.toLowerCase().replace(/\s/g, '') === 'plantheight' && o.potHeights) {
              return o.potHeights.map(h => parseFloat(h)).filter(v => !isNaN(v));
            }
            return parseFloat(o[f.key]);
          }).flat().filter(v => !isNaN(v));

          if (isStageField) {
            // Ordinal or mixed phenological stage codes (e.g. BBCH 61 mixed with 0/1) MUST NOT be mathematically averaged!
            trtMeansByDate[date][trtIdx] = null;
            if (vals.length === 0) {
              ws.getCell(`${cLetter}${r + trtNum}`).value = null;
            } else {
              ws.getCell(`${cLetter}${r + trtNum}`).value = stageScaleRep?.hasMixedCoding
                ? 'N/A – Mixed scale (verify coding)'
                : 'See Section 3c (Stage Frequencies)';
              ws.getCell(`${cLetter}${r + trtNum}`).font = { name: 'Calibri', italic: true, color: { rgb: '7F8C8D' } };
            }
          } else {
            // Missing values MUST remain null/blank — NEVER coerce to 0!
            const meanVal = vals.length > 0 ? parseFloat((vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(2)) : null;
            trtMeansByDate[date][trtIdx] = meanVal;

            if (meanVal === null) {
              ws.getCell(`${cLetter}${r + trtNum}`).value = null;
            } else if (usePostHarvestSource) {
              // Point pooled harvest formulas directly to Post-Harvest Section 1 (1 row per physical unit × picking date)
              // so unbalanced plant counts per row are NEVER weighted by repeated pot rows.
              ws.getCell(`${cLetter}${r + trtNum}`).value = {
                formula: `IFERROR(AVERAGEIFS('Post-Harvest'!${postHarvestValueCol}:${postHarvestValueCol}, 'Post-Harvest'!D:D, "${escapedTrt}", 'Post-Harvest'!B:B, "${isoDateKey}"), "")`,
                result: meanVal
              };
            } else {
              ws.getCell(`${cLetter}${r + trtNum}`).value = {
                formula: `IFERROR(AVERAGEIFS('Assessment Data Summary'!${fieldCol}:${fieldCol}, 'Assessment Data Summary'!F:F, "${escapedTrt}", 'Assessment Data Summary'!A:A, "${date}"), "")`,
                result: meanVal
              };
            }
          }
        });
      });

      let offset = this.treatmentNames.length;

      for (let i = 1; i < this.treatmentNames.length; i++) {
        const trtName = this.treatmentNames[i];
        const trtNum = i + 1;
        ws.getCell(`A${r + offset + i}`).value = isStageField
          ? `  Comparison of ${trtName} (Ordinal Stage)`
          : isRed 
            ? `  Efficacy of ${trtName} (% Control)` 
            : `  Improvement of ${trtName} (%)`;

        dates.forEach((date, colIdx) => {
          const cLetter = getColumnLetter(2 + colIdx);
          if (isBaselineDate(date)) {
            ws.getCell(`${cLetter}${r + offset + i}`).value = 'N/A – Pre-App Baseline';
            return;
          }
          const controlMean = trtMeansByDate[date]?.[0] ?? null;
          const trtMean = trtMeansByDate[date]?.[i] ?? null;

          if (controlMean === null || trtMean === null) {
            ws.getCell(`${cLetter}${r + offset + i}`).value = null;
            return;
          }

          if (isStageField) {
            ws.getCell(`${cLetter}${r + offset + i}`).value = stageScaleRep?.hasMixedCoding
              ? 'N/A – Mixed scale (verify coding)'
              : 'N/A – Ordinal/phenological scale';
            return;
          }

          if (controlMean <= 0) {
            ws.getCell(`${cLetter}${r + offset + i}`).value = 'N/A – Control baseline is zero';
            return;
          }

          const calculatedEff = isRed
            ? parseFloat(((controlMean - trtMean) / controlMean * 100).toFixed(2))
            : parseFloat(((trtMean - controlMean) / controlMean * 100).toFixed(2));

          ws.getCell(`${cLetter}${r + offset + i}`).value = {
            formula: isRed
              ? `IF(OR(${cLetter}${r + 1}="",${cLetter}${r + trtNum}=""),"",IF(${cLetter}${r + 1}>0,(${cLetter}${r + 1}-${cLetter}${r + trtNum})/${cLetter}${r + 1}*100,"N/A – Control baseline is zero"))`
              : `IF(OR(${cLetter}${r + 1}="",${cLetter}${r + trtNum}=""),"",IF(${cLetter}${r + 1}>0,(${cLetter}${r + trtNum}-${cLetter}${r + 1})/${cLetter}${r + 1}*100,"N/A – Control baseline is zero"))`,
            result: calculatedEff
          };
        });
      }

      r += offset + this.treatmentNames.length;
    });

    ws.columns = [
      { width: 35 },
      ...dates.map(() => ({ width: 18 }))
    ];
  }

  // 6. Post-Harvest Sheet
  async createPostHarvestSheet() {
    const ws = this.workbook.addWorksheet('Post-Harvest');
    ws.views = [{ showGridLines: true }];

    ws.getCell('A1').value = 'POST-HARVEST & YIELD RETENTION DATA';
    ws.getCell('A1').font = { bold: true, size: 14, color: { rgb: '2C3E50' } };

    ws.mergeCells('A3:H4');
    const hCtxSheet = resolveHarvestWordingContext(this.harvestPickings, { activeFields: this.activeFields });
    ws.getCell('A3').value = this.harvestPickings.length > 0
      ? `${hCtxSheet.isMultiPicking ? `Sequential ${hCtxSheet.metricYieldPhrase.toLowerCase()} across ${hCtxSheet.pickingDateCount} picking dates` : `Single-picking ${hCtxSheet.metricYieldPhrase.toLowerCase()} summary`}.\n${hCtxSheet.hasExplicitUnmarketable ? 'Includes explicit marketable vs unmarketable grading and treatment averages.' : 'Marketability grading was not recorded (ungraded harvest weights reported as recorded).'}`
      : `Post-harvest and yield summary section.\nNo harvest picking logs were recorded for this dataset.`;
    ws.getCell('A3').alignment = { wrapText: true, vertical: 'top' };

    let curRow = 6;

    // 1. Render Sequential Multi-Harvest Pickings Log if available
    if (this.harvestPickings && this.harvestPickings.length > 0) {
      // Respect actual picking unit (never mislabel grams as kg!)
      const isGramUnit = this.harvestPickings.some(p => {
        const u = String(p.yieldUnit || '').toLowerCase();
        return u === 'g' || u.startsWith('g/') || u.startsWith('g_');
      });
      const weightUnitLabel = isGramUnit ? 'g' : 'kg';

      const sortedPickings = [...this.harvestPickings].sort((a, b) => {
        const da = normalizeReportDateKey(a.harvestDate || a.date) || '';
        const db = normalizeReportDateKey(b.harvestDate || b.date) || '';
        if (da !== db) return da.localeCompare(db);
        return String(a.plotNumber || '').localeCompare(String(b.plotNumber || ''));
      });

      // Dynamically detect row/column-pooled harvests so Section 1 collapses to 1 row per physical unit × date
      // (never duplicating pooled weights across individual plot rows, never hardcoding plants/row!)
      const stripeOpts = this.getPotStripeOptions();
      const pickMetricKey = sortedPickings.some(p => Number.isFinite(parseFloat(p.flowerWeight)))
        ? 'flowerWeight'
        : sortedPickings.some(p => Number.isFinite(parseFloat(p.fruitWeight)))
          ? 'fruitWeight'
          : 'actualMarketableWeight';
      const dateGroups = new Map();
      sortedPickings.forEach(p => {
        const dKey = normalizeReportDateKey(p.harvestDate || p.date) || p.harvestDate || 'UNSPECIFIED';
        if (!dateGroups.has(dKey)) dateGroups.set(dKey, []);
        dateGroups.get(dKey).push(p);
      });
      let pooledUnitAxis = null;
      let pooledUnitLabel = 'Row';
      let isPooledHarvest = false;
      if (dateGroups.size > 0) {
        let allDatesPooled = true;
        for (const dPickings of dateGroups.values()) {
          const check = detectStripeUnitBulkMetric(dPickings, pickMetricKey, stripeOpts);
          if (!check.isRowBulk) {
            allDatesPooled = false;
            break;
          }
          pooledUnitAxis = check.axisKey;
          pooledUnitLabel = check.unitLabel || 'Row';
        }
        isPooledHarvest = allDatesPooled && Boolean(pooledUnitAxis);
      }

      const parseOptNonNeg = (v) => {
        if (v === null || v === undefined || v === '') return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      };

      const collapsedUnits = [];
      if (isPooledHarvest) {
        const axisFallback = pooledUnitAxis === 'potCol' ? 'PotCol' : 'PotRow';
        const sortedDates = Array.from(dateGroups.keys()).sort();
        sortedDates.forEach((dKey, dateIdx) => {
          const dPickings = dateGroups.get(dKey);
          const byUnit = new Map();
          dPickings.forEach(p => {
            const uKey = String(p[pooledUnitAxis] ?? p[axisFallback] ?? '').trim();
            if (!byUnit.has(uKey)) byUnit.set(uKey, []);
            byUnit.get(uKey).push(p);
          });
          const sortedUnits = Array.from(byUnit.keys()).sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0));
          sortedUnits.forEach(uKey => {
            const group = byUnit.get(uKey);
            const plantsHarvested = group.length;
            const sumMarketable = group.reduce((s, p) => s + (parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0), 0);
            const explicitUnmVals = group
              .map(p => parseOptNonNeg(p.actualUnmarketableWeight ?? p.unmarketableWeight))
              .filter(v => v !== null);
            const hasExplicitUnmarketable = explicitUnmVals.length > 0;
            const sumUnmarketable = hasExplicitUnmarketable
              ? explicitUnmVals.reduce((s, v) => s + v, 0)
              : null;
            const hasFlWt = group.some(p => p.flowerWeight !== null && p.flowerWeight !== undefined && p.flowerWeight !== '');
            const hasFrWt = group.some(p => p.fruitWeight !== null && p.fruitWeight !== undefined && p.fruitWeight !== '');
            const sumFlWt = hasFlWt ? group.reduce((s, p) => s + (parseFloat(p.flowerWeight ?? 0) || 0), 0) : null;
            const sumFrWt = hasFrWt ? group.reduce((s, p) => s + (parseFloat(p.fruitWeight ?? 0) || 0), 0) : null;
            const repP = group[0];
            collapsedUnits.push({
              pickingNumber: dateIdx + 1,
              harvestDate: repP.harvestDate || dKey,
              dateKey: dKey,
              unitKey: uKey,
              unitDisplay: `${pooledUnitLabel} ${uKey}`,
              treatmentName: repP.treatmentName || '—',
              treatmentNumber: repP.treatmentNumber,
              plantsHarvested,
              pooledFlowerWt: sumFlWt,
              meanFlowerWt: sumFlWt !== null ? sumFlWt / plantsHarvested : null,
              pooledFruitWt: sumFrWt,
              meanFruitWt: sumFrWt !== null ? sumFrWt / plantsHarvested : null,
              pooledUnitTotal: sumMarketable,
              meanPerPlant: sumMarketable / plantsHarvested,
              hasExplicitUnmarketable,
              unmarketableTotal: sumUnmarketable,
              source: repP.source === 'mass-observation' ? 'Mass Obs (Pooled)' : 'Harvest Log (Pooled)',
              notes: repP.notes || '—',
            });
          });
        });
      }

      if (isPooledHarvest) {
        ws.getCell(`A${curRow}`).value = `1. SEQUENTIAL HARVEST PICKINGS LOG (Collapsed to 1 Row per Physical ${pooledUnitLabel} × Date — No Duplicate Plot Rows)`;
        ws.getCell(`A${curRow}`).font = { bold: true, size: 11, color: { rgb: '2980B9' } };
        curRow++;

        ws.getRow(curRow).values = [
          'Picking #',
          'Harvest Date',
          `Physical ${pooledUnitLabel}`,
          'Treatment Name',
          'Plants Harvested',
          `Pooled Unit Total (${weightUnitLabel})`,
          `Derived Mean / Plant (${weightUnitLabel})`,
          `Pooled Flower Wt (${weightUnitLabel})`,
          `Derived Flower / Plant (${weightUnitLabel})`,
          `Pooled Fruit Wt (${weightUnitLabel})`,
          `Derived Fruit / Plant (${weightUnitLabel})`,
          `Unmarketable (${weightUnitLabel})`,
          'Source',
          'Notes'
        ];
        ws.getRow(curRow).font = { bold: true, color: { rgb: 'FFFFFF' } };
        ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '27AE60' } };
        curRow++;

        collapsedUnits.forEach((u, uIdx) => {
          ws.getRow(curRow).values = [
            `Picking ${u.pickingNumber}`,
            u.harvestDate,
            u.unitDisplay,
            u.treatmentName,
            u.plantsHarvested,
            parseFloat(u.pooledUnitTotal.toFixed(2)),
            parseFloat(u.meanPerPlant.toFixed(3)),
            u.pooledFlowerWt !== null ? parseFloat(u.pooledFlowerWt.toFixed(2)) : '—',
            u.meanFlowerWt !== null ? parseFloat(u.meanFlowerWt.toFixed(3)) : '—',
            u.pooledFruitWt !== null ? parseFloat(u.pooledFruitWt.toFixed(2)) : '—',
            u.meanFruitWt !== null ? parseFloat(u.meanFruitWt.toFixed(3)) : '—',
            u.hasExplicitUnmarketable ? parseFloat(u.unmarketableTotal.toFixed(2)) : 'Not Recorded',
            u.source,
            u.notes
          ];
          if (uIdx % 2 === 1) {
            ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'F9FAFB' } };
          }
          curRow++;
        });
      } else {
        ws.getCell(`A${curRow}`).value = '1. SEQUENTIAL HARVEST PICKINGS LOG';
        ws.getCell(`A${curRow}`).font = { bold: true, size: 11, color: { rgb: '2980B9' } };
        curRow++;

        const pickingHeaders = [
          'Picking #',
          'Harvest Date',
          'Treatment Name',
          'Plot #',
          'Flower Count',
          'Flower Weight (g)',
          'Fruit Count',
          'Fruit Weight (g)',
          `Marketable Yield (${weightUnitLabel})`,
          `Unmarketable Yield (${weightUnitLabel})`,
          `Total Yield (${weightUnitLabel})`,
          'Marketable %',
          'Source',
          'Quality Notes'
        ];
        ws.getRow(curRow).values = pickingHeaders;
        ws.getRow(curRow).font = { bold: true, color: { rgb: 'FFFFFF' } };
        ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '27AE60' } };
        curRow++;

        sortedPickings.forEach((p, pIdx) => {
          const mYield = parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0;
          const rawUYield = parseOptNonNeg(p.actualUnmarketableWeight ?? p.unmarketableWeight);
          const hasExplicitU = rawUYield !== null;
          const totYield = hasExplicitU ? (mYield + rawUYield) : mYield;
          const mPct = hasExplicitU
            ? (totYield > 0 ? ((mYield / totYield) * 100).toFixed(1) + '%' : '—')
            : 'Not Assessed';
          const flCnt = p.flowerCount !== null && p.flowerCount !== undefined && p.flowerCount !== '' ? p.flowerCount : '—';
          const flWt = p.flowerWeight !== null && p.flowerWeight !== undefined && p.flowerWeight !== '' ? parseFloat(Number(p.flowerWeight).toFixed(2)) : '—';
          const frCnt = p.fruitCount !== null && p.fruitCount !== undefined && p.fruitCount !== '' ? p.fruitCount : '—';
          const frWt = p.fruitWeight !== null && p.fruitWeight !== undefined && p.fruitWeight !== '' ? parseFloat(Number(p.fruitWeight).toFixed(2)) : '—';

          ws.getRow(curRow).values = [
            `Picking ${p.pickingNumber || (pIdx + 1)}`,
            p.harvestDate || '—',
            p.treatmentName || '—',
            p.plotNumber || '—',
            flCnt,
            flWt,
            frCnt,
            frWt,
            mYield > 0 ? parseFloat(mYield.toFixed(2)) : (p.actualMarketableWeight ?? '—'),
            hasExplicitU ? parseFloat(rawUYield.toFixed(2)) : 'Not Recorded',
            totYield > 0 ? parseFloat(totYield.toFixed(2)) : '—',
            mPct,
            p.source === 'mass-observation' ? 'Mass Obs' : 'Harvest Log',
            p.notes || '—'
          ];
          if (pIdx % 2 === 1) {
            ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'F9FAFB' } };
          }
          curRow++;
        });
      }

      curRow += 2;

      // 2. Cumulative Treatment Yield Summary (unit-normalized to prevent unbalanced count & pooled-row duplication bias!)
      ws.getCell(`A${curRow}`).value = '2. CUMULATIVE HARVEST YIELD SUMMARY BY TREATMENT';
      ws.getCell(`A${curRow}`).font = { bold: true, size: 11, color: { rgb: '2980B9' } };
      curRow++;

      const summaryHeaders = isPooledHarvest
        ? [
            'Treatment Name',
            `Harvest Units (n ${pooledUnitLabel}s)`,
            'Unit-Date Pickings',
            'Mean Flower Wt / Plant (g)',
            'Mean Fruit Wt / Plant (g)',
            `Mean Cumulative Yield / Plant (${weightUnitLabel}/plant)`,
            'Total Flower Count',
            'Total Fruit Count',
            `Total Pooled Harvest — All Plants (${weightUnitLabel})`,
            `Raw Summed Unmarketable (${weightUnitLabel})`,
            'Overall Marketable %',
            '% Yield Gain vs Control (Per Plant)'
          ]
        : [
            'Treatment Name',
            'Plots (n)',
            'Total Pickings',
            'Mean Flower Weight / Plot (g)',
            'Mean Fruit Weight / Plot (g)',
            `Mean Cumulative Yield / Plot (${weightUnitLabel}/plot)`,
            'Total Flower Count',
            'Total Fruit Count',
            `Raw Summed Marketable (${weightUnitLabel})`,
            `Raw Summed Unmarketable (${weightUnitLabel})`,
            `Raw Summed Total (${weightUnitLabel})`,
            'Overall Marketable %',
            '% Yield Gain vs Control (Per Plot)'
          ];
      ws.getRow(curRow).values = summaryHeaders;
      ws.getRow(curRow).font = { bold: true, color: { rgb: 'FFFFFF' } };
      ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '34495E' } };
      curRow++;

      // Compute cumulative per unique physical unit (pooled) or unique plot (individual)
      const trtSummaries = this.treatmentNames.map((tName, tIdx) => {
        const trtNum = tIdx + 1;
        if (isPooledHarvest) {
          const trtUnits = collapsedUnits.filter(u => {
            if (u.treatmentName && String(u.treatmentName).trim().toLowerCase() === String(tName).trim().toLowerCase()) return true;
            if (u.treatmentNumber && Number(u.treatmentNumber) === trtNum) return true;
            return tIdx === 0 && !u.treatmentName;
          });
          const unitBuckets = new Map();
          let cumUnitMean = 0;
          let cumPooledAllPlants = 0;
          let cumUnmarketable = 0;
          let hasExplicitUnmarketable = false;
          let cumFlowerMean = 0;
          let cumFruitMean = 0;
          trtUnits.forEach(u => {
            cumUnitMean += u.meanPerPlant;
            cumPooledAllPlants += u.pooledUnitTotal;
            if (u.hasExplicitUnmarketable) {
              hasExplicitUnmarketable = true;
              cumUnmarketable += u.unmarketableTotal;
            }
            cumFlowerMean += u.meanFlowerWt || 0;
            cumFruitMean += u.meanFruitWt || 0;
            unitBuckets.set(u.unitKey, (unitBuckets.get(u.unitKey) || 0) + u.meanPerPlant);
          });
          const unitCount = unitBuckets.size;
          const meanYieldPerPlot = unitCount > 0 ? cumUnitMean / unitCount : 0;
          const meanFlowerWtPerPlot = unitCount > 0 ? cumFlowerMean / unitCount : 0;
          const meanFruitWtPerPlot = unitCount > 0 ? cumFruitMean / unitCount : 0;
          const cumTotal = hasExplicitUnmarketable ? (cumPooledAllPlants + cumUnmarketable) : cumPooledAllPlants;
          const cumPct = hasExplicitUnmarketable
            ? (cumTotal > 0 ? ((cumPooledAllPlants / cumTotal) * 100).toFixed(1) + '%' : '—')
            : 'Not Assessed';
          return {
            treatmentName: tName,
            plotCount: unitCount,
            pickingsCount: trtUnits.length,
            meanFlowerWtPerPlot,
            meanFruitWtPerPlot,
            meanYieldPerPlot,
            cumFlowerCount: 0,
            cumFruitCount: 0,
            cumFlowerWeight: cumFlowerMean,
            cumFruitWeight: cumFruitMean,
            cumMarketable: cumUnitMean,
            cumPooledAllPlants,
            hasExplicitUnmarketable,
            cumUnmarketable: hasExplicitUnmarketable ? cumUnmarketable : null,
            cumTotal,
            cumPct,
          };
        }

        const trtPickings = sortedPickings.filter(p => {
          if (p.treatmentName && String(p.treatmentName).trim().toLowerCase() === String(tName).trim().toLowerCase()) return true;
          if (p.treatmentNumber && Number(p.treatmentNumber) === trtNum) return true;
          return tIdx === 0 && !p.treatmentName;
        });

        const plotBuckets = new Map();
        let cumMarketable = 0;
        let cumUnmarketable = 0;
        let hasExplicitUnmarketable = false;
        let cumFlowerCount = 0;
        let cumFlowerWeight = 0;
        let cumFruitCount = 0;
        let cumFruitWeight = 0;
        trtPickings.forEach(p => {
          const m = parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0;
          const rawU = parseOptNonNeg(p.actualUnmarketableWeight ?? p.unmarketableWeight);
          const flCnt = parseFloat(p.flowerCount ?? 0) || 0;
          const flWt = parseFloat(p.flowerWeight ?? 0) || 0;
          const frCnt = parseFloat(p.fruitCount ?? 0) || 0;
          const frWt = parseFloat(p.fruitWeight ?? 0) || 0;

          cumMarketable += m;
          if (rawU !== null) {
            hasExplicitUnmarketable = true;
            cumUnmarketable += rawU;
          }
          cumFlowerCount += flCnt;
          cumFlowerWeight += flWt;
          cumFruitCount += frCnt;
          cumFruitWeight += frWt;

          const pKey = `${p.plotNumber || '1'}_${p.rep || 1}`;
          if (!plotBuckets.has(pKey)) {
            plotBuckets.set(pKey, { total: 0, marketable: 0, flowerWt: 0, fruitWt: 0 });
          }
          const b = plotBuckets.get(pKey);
          b.marketable += m;
          b.total += m + (rawU ?? 0);
          b.flowerWt += flWt;
          b.fruitWt += frWt;
        });

        const plotCount = plotBuckets.size;
        const meanYieldPerPlot = plotCount > 0 ? cumMarketable / plotCount : 0;
        const meanFlowerWtPerPlot = plotCount > 0 ? cumFlowerWeight / plotCount : 0;
        const meanFruitWtPerPlot = plotCount > 0 ? cumFruitWeight / plotCount : 0;
        const cumTotal = hasExplicitUnmarketable ? (cumMarketable + cumUnmarketable) : cumMarketable;
        const cumPct = hasExplicitUnmarketable
          ? (cumTotal > 0 ? ((cumMarketable / cumTotal) * 100).toFixed(1) + '%' : '—')
          : 'Not Assessed';

        return {
          treatmentName: tName,
          plotCount,
          pickingsCount: trtPickings.length,
          meanFlowerWtPerPlot,
          meanFruitWtPerPlot,
          meanYieldPerPlot,
          cumFlowerCount,
          cumFruitCount,
          cumFlowerWeight,
          cumFruitWeight,
          cumMarketable,
          cumPooledAllPlants: cumMarketable,
          hasExplicitUnmarketable,
          cumUnmarketable: hasExplicitUnmarketable ? cumUnmarketable : null,
          cumTotal,
          cumPct,
        };
      });

      const controlTrt = trtSummaries.find(s => /untreated|utc|negative\s*control/i.test(s.treatmentName))
        || trtSummaries.find(s => /control/i.test(s.treatmentName))
        || trtSummaries[0];
      const ctlYieldPerPlot = controlTrt?.meanYieldPerPlot || 0;

      trtSummaries.forEach((s, sIdx) => {
        let diffStr = '—';
        if (s === controlTrt) {
          diffStr = 'Control (Ref)';
        } else if (ctlYieldPerPlot > 0 && s.meanYieldPerPlot > 0) {
          const diff = ((s.meanYieldPerPlot - ctlYieldPerPlot) / ctlYieldPerPlot) * 100;
          diffStr = `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%`;
        }

        ws.getRow(curRow).values = isPooledHarvest
          ? [
              s.treatmentName,
              s.plotCount,
              s.pickingsCount,
              s.cumFlowerWeight > 0 ? parseFloat(s.meanFlowerWtPerPlot.toFixed(3)) : '—',
              s.cumFruitWeight > 0 ? parseFloat(s.meanFruitWtPerPlot.toFixed(3)) : '—',
              parseFloat(s.meanYieldPerPlot.toFixed(3)),
              s.cumFlowerCount > 0 ? s.cumFlowerCount : '—',
              s.cumFruitCount > 0 ? s.cumFruitCount : '—',
              parseFloat(s.cumPooledAllPlants.toFixed(2)),
              s.hasExplicitUnmarketable ? parseFloat(s.cumUnmarketable.toFixed(2)) : 'Not Recorded',
              s.cumPct,
              diffStr
            ]
          : [
              s.treatmentName,
              s.plotCount,
              s.pickingsCount,
              s.cumFlowerWeight > 0 ? parseFloat(s.meanFlowerWtPerPlot.toFixed(3)) : '—',
              s.cumFruitWeight > 0 ? parseFloat(s.meanFruitWtPerPlot.toFixed(3)) : '—',
              parseFloat(s.meanYieldPerPlot.toFixed(3)),
              s.cumFlowerCount > 0 ? s.cumFlowerCount : '—',
              s.cumFruitCount > 0 ? s.cumFruitCount : '—',
              parseFloat(s.cumMarketable.toFixed(2)),
              s.hasExplicitUnmarketable ? parseFloat(s.cumUnmarketable.toFixed(2)) : 'Not Recorded',
              parseFloat(s.cumTotal.toFixed(2)),
              s.cumPct,
              diffStr
            ];
        if (sIdx % 2 === 1) {
          ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'F9FAFB' } };
        }
        curRow++;
      });

      curRow += 2;

      // 2b. RCBD ANOVA on Cumulative Yield (flower + fruit / marketable weight across all pickings per plot)
      const plotCumMap = new Map();
      sortedPickings.forEach((p) => {
        const plotKey = `${p.treatmentNumber || p.treatmentName}_${p.plotNumber || '1'}_${p.rep || 1}`;
        const mWt = parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0;
        const flWt = parseFloat(p.flowerWeight ?? 0) || 0;
        const frWt = parseFloat(p.fruitWeight ?? 0) || 0;
        const pickYield = mWt > 0 ? mWt : (flWt + frWt);
        if (!plotCumMap.has(plotKey)) {
          plotCumMap.set(plotKey, {
            treatment: p.treatmentName || 'Treated',
            treatmentNumber: p.treatmentNumber || (this.treatmentNames.indexOf(p.treatmentName) + 1) || 1,
            rep: p.rep || 1,
            plot: p.plotNumber || '1',
            potRow: p.potRow ?? p.PotRow ?? null,
            potCol: p.potCol ?? p.PotCol ?? null,
            date: 'CUMULATIVE',
            daa: 999,
            cumulativeYield: 0,
            cumulativeFlowerWeight: 0,
            cumulativeFruitWeight: 0,
          });
        }
        const entry = plotCumMap.get(plotKey);
        entry.cumulativeYield += pickYield;
        entry.cumulativeFlowerWeight += flWt;
        entry.cumulativeFruitWeight += frWt;
      });
      const cumPlotRows = Array.from(plotCumMap.values());
      const cumAnova = calculateAnovaRCB(cumPlotRows, 'cumulativeYield', this.category, this.design, {
        trialStartDate: null,
        expectedTreatments: this.treatmentNames.length,
        fieldLabel: `Cumulative Yield (${weightUnitLabel})`,
        ...this.getPotStripeOptions(),
      });
      const cumSubtitle = cumAnova?.ineligibleReason === 'non_randomized_stripe'
        ? `2b. CUMULATIVE YIELD DESCRIPTIVE SUMMARY (${weightUnitLabel} — ${cumAnova.designNote})`
        : cumAnova?.designNote
          ? `2b. CUMULATIVE YIELD ANOVA (${weightUnitLabel} — ${cumAnova.designNote})`
          : `2b. CUMULATIVE YIELD ANOVA (${weightUnitLabel} — ${hCtxSheet.isMultiPicking ? 'All Picking Dates Summed' : 'Single Picking'} per ${hCtxSheet.nounTitle})`;
      ws.getCell(`A${curRow}`).value = cumSubtitle;
      ws.getCell(`A${curRow}`).font = { bold: true, size: 11, color: { rgb: '2980B9' } };
      curRow++;
      if (cumAnova?.ineligibleReason === 'non_randomized_stripe') {
        ws.getRow(curRow).values = ['Treatment', 'n (Units)', `Mean (${weightUnitLabel})`, `Median (${weightUnitLabel})`, 'Std Dev', 'SE', 'Min', 'Max', 'CV (%)'];
        ws.getRow(curRow).font = { bold: true, color: { rgb: 'FFFFFF' } };
        ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '34495E' } };
        curRow++;
        Object.keys(cumAnova.treatmentMeans || {}).forEach((trtKey, mIdx) => {
          const tm = cumAnova.treatmentMeans[trtKey];
          const trtLabel = this.treatmentNames[parseInt(trtKey, 10) - 1] || `Treatment ${trtKey}`;
          ws.getRow(curRow).values = [
            trtLabel,
            tm.n,
            tm.mean !== null ? parseFloat(Number(tm.mean).toFixed(3)) : '—',
            tm.median !== null ? parseFloat(Number(tm.median).toFixed(3)) : '—',
            tm.sd !== null ? parseFloat(Number(tm.sd).toFixed(2)) : '—',
            tm.se !== null ? parseFloat(Number(tm.se).toFixed(2)) : '—',
            tm.min !== null ? parseFloat(Number(tm.min).toFixed(2)) : '—',
            tm.max !== null ? parseFloat(Number(tm.max).toFixed(2)) : '—',
            tm.cv !== null ? formatCvWithLowMeanSafeguard(tm.cv, tm.mean, 'cumulativeYield', `Cumulative Yield (${weightUnitLabel})`, { digits: 2 }) : '—',
          ];
          if (mIdx % 2 === 1) {
            ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'F9FAFB' } };
          }
          curRow++;
        });
        ws.mergeCells(`A${curRow}:I${curRow}`);
        ws.getCell(`A${curRow}`).value = `Limitation: ${cumAnova.limitations}`;
        ws.getCell(`A${curRow}`).font = { italic: true, size: 9, color: { rgb: '7F8C8D' } };
        curRow++;
      } else if (cumAnova && !cumAnova.error) {
        ws.getRow(curRow).values = ['Source', 'DF', 'SS', 'MS', 'F-Value', 'Pr > F', 'LSD (0.05)', 'CV (%)', 'Grand Mean'];
        ws.getRow(curRow).font = { bold: true, color: { rgb: 'FFFFFF' } };
        ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '2C3E50' } };
        curRow++;
        ws.getRow(curRow).values = [
          'Treatment',
          cumAnova.df_treatment,
          parseFloat((cumAnova.ss_treatment ?? 0).toFixed(4)),
          parseFloat((cumAnova.ms_treatment ?? 0).toFixed(4)),
          parseFloat((cumAnova.f_value ?? 0).toFixed(4)),
          `${Number(cumAnova.p_value).toFixed(4)} ${cumAnova.p_value < 0.05 ? '*' : 'ns'}`,
          cumAnova.lsd != null ? parseFloat(Number(cumAnova.lsd).toFixed(4)) : '—',
          cumAnova.cv != null ? `${Number(cumAnova.cv).toFixed(2)}%` : '—',
          cumAnova.grandMean != null ? parseFloat(Number(cumAnova.grandMean).toFixed(2)) : '—',
        ];
        curRow++;
        if (cumAnova.df_block > 0) {
          ws.getRow(curRow).values = [
            'Replications (Block)',
            cumAnova.df_block,
            parseFloat((cumAnova.ss_block ?? 0).toFixed(4)),
            parseFloat((cumAnova.ms_block ?? 0).toFixed(4)),
            parseFloat((cumAnova.f_block ?? 0).toFixed(4)),
            `${Number(cumAnova.p_block).toFixed(4)} ${cumAnova.p_block < 0.05 ? '*' : 'ns'}`,
            '',
            '',
            '',
          ];
          curRow++;
        }
        ws.getRow(curRow).values = [
          'Error',
          cumAnova.df_error,
          parseFloat((cumAnova.ss_error ?? 0).toFixed(4)),
          parseFloat((cumAnova.ms_error ?? 0).toFixed(4)),
          '',
          '',
          '',
          '',
          '',
        ];
        curRow++;
        ws.getRow(curRow).values = [
          'Total',
          cumAnova.df_total,
          parseFloat((cumAnova.ss_total ?? 0).toFixed(4)),
          '',
          '',
          '',
          '',
          '',
          '',
        ];
        curRow += 2;

        // Per-treatment Cumulative Yield Means + LSD Groupings sub-table
        if (cumAnova.treatmentMeans && Object.keys(cumAnova.treatmentMeans).length > 0) {
          ws.getCell(`A${curRow}`).value = 'Cumulative Yield Treatment Means & LSD Groupings';
          ws.getCell(`A${curRow}`).font = { bold: true, size: 10, color: { rgb: '34495E' } };
          curRow++;
          ws.getRow(curRow).values = ['Treatment', 'n (Units)', `Mean (${weightUnitLabel})`, 'LSD Group', 'Std Dev', 'SE', '95% CI Lower', '95% CI Upper'];
          ws.getRow(curRow).font = { bold: true, color: { rgb: 'FFFFFF' } };
          ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '34495E' } };
          curRow++;
          Object.keys(cumAnova.treatmentMeans).forEach((trtKey, mIdx) => {
            const tm = cumAnova.treatmentMeans[trtKey];
            const trtLabel = this.treatmentNames[parseInt(trtKey, 10) - 1] || `Treatment ${trtKey}`;
            ws.getRow(curRow).values = [
              trtLabel,
              tm.n,
              parseFloat(Number(tm.mean).toFixed(2)),
              tm.group || 'a',
              parseFloat(Number(tm.sd || 0).toFixed(2)),
              parseFloat(Number(tm.se || 0).toFixed(2)),
              parseFloat(Number(tm.ci_lower || 0).toFixed(2)),
              parseFloat(Number(tm.ci_upper || 0).toFixed(2)),
            ];
            if (mIdx % 2 === 1) {
              ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'F9FAFB' } };
            }
            curRow++;
          });
          if (Object.values(cumAnova.treatmentMeans).some(tm => tm.ci_truncated_zero)) {
            ws.mergeCells(`A${curRow}:H${curRow}`);
            ws.getCell(`A${curRow}`).value = '* Lower 95% CI truncated at 0 for non-negative weight/yield metrics (symmetric Student-t lower bound < 0 due to small n).';
            ws.getCell(`A${curRow}`).font = { italic: true, size: 9, color: { rgb: '7F8C8D' } };
            curRow++;
          }
        }
      } else {
        ws.getCell(`A${curRow}`).value = cumAnova?.error || 'NOT ANALYSED – Insufficient valid cumulative yield observations across treatments/units';
        ws.getCell(`A${curRow}`).font = { italic: true, color: { rgb: '7F8C8D' } };
        curRow++;
      }

      curRow += 2;

      // 2c. Verified Split-Plot-in-Time Repeated-Harvest ANOVA (only for eligible randomized designs — NEVER non-randomized stripes)
      if (!cumAnova?.ineligibleReason && cumAnova?.isRowExperimentalUnit) {
        const spAxisKey = cumAnova.stripeUnitAxis || 'potRow';
        const spAxisFallback = spAxisKey === 'potCol' ? 'PotCol' : 'PotRow';
        const spUnitLabel = cumAnova.stripeUnitLabel || 'Row';
        const spUnitPlural = spUnitLabel === 'Column' ? 'Columns' : 'Rows';
        const spRecords = sortedPickings
          .map(p => {
            const mWt = parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0;
            const flWt = parseFloat(p.flowerWeight ?? 0) || 0;
            const frWt = parseFloat(p.fruitWeight ?? 0) || 0;
            const val = mWt > 0 ? mWt : (flWt + frWt);
            return {
              unitKey: p[spAxisKey] ?? p[spAxisFallback] ?? null,
              dateKey: normalizeReportDateKey(p.harvestDate || p.date) || p.harvestDate || p.date,
              treatmentNumber: p.treatmentNumber || (this.treatmentNames.indexOf(p.treatmentName) + 1) || 1,
              pickYield: val,
            };
          })
          .filter(rec => rec.unitKey !== null && Number.isFinite(rec.pickYield));

        const splitAnova = calculateSplitPlotInTimeANOVA(spRecords, 'pickYield');
        if (
          splitAnova &&
          splitAnova.conservationVerified &&
          splitAnova.treatment.f !== null &&
          Math.abs(splitAnova.treatment.f - (cumAnova.f_value ?? 0)) <= 1e-6
        ) {
          ws.getCell(`A${curRow}`).value = `2c. SPLIT-PLOT-IN-TIME REPEATED-HARVEST ANOVA (${splitAnova.nRows} ${spUnitPlural} × ${splitAnova.k} Dates = ${splitAnova.nTotal} ${spUnitLabel}-Date Units)`;
          ws.getCell(`A${curRow}`).font = { bold: true, size: 11, color: { rgb: '2980B9' } };
          curRow++;
          ws.getRow(curRow).values = ['Source', 'DF', 'SS', 'MS', 'F-Value', 'Pr > F'];
          ws.getRow(curRow).font = { bold: true, color: { rgb: 'FFFFFF' } };
          ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '2C3E50' } };
          curRow++;
          const spRows = [
            ['Treatment (Whole-Plot)', splitAnova.treatment],
            [`Error(a): ${spUnitLabel}(Treatment)`, splitAnova.errorA],
            ['Harvest Date (Sub-Plot)', splitAnova.date],
            ['Treatment × Harvest Date', splitAnova.treatmentByDate],
            [`Error(b): Date × ${spUnitLabel}(Treatment)`, splitAnova.errorB],
          ];
          spRows.forEach(([label, obj]) => {
            ws.getRow(curRow).values = [
              label,
              obj.df,
              parseFloat(obj.ss.toFixed(4)),
              parseFloat(obj.ms.toFixed(4)),
              obj.f !== undefined && obj.f !== null ? parseFloat(obj.f.toFixed(4)) : '',
              obj.p !== undefined && obj.p !== null ? `${obj.p.toFixed(4)} ${obj.p < 0.05 ? '*' : 'ns'}` : '',
            ];
            curRow++;
          });
          ws.getRow(curRow).values = ['Total', splitAnova.df_total, parseFloat(splitAnova.ss_total.toFixed(4)), '', '', ''];
          curRow += 2;
        }
      }
    }

    // 3. Observation harvest fields if present (word-boundary \bloss\b so "leafGlossScore" never matches!)
    const harvestFields = this.activeFields.filter(f =>
      /harvest|yield|storage|firmness|\bloss\b|weightLoss|postHarvest|flowerWeight|fruitWeight|totalFruitWeight|flowerCount|fruitCount/i.test(f.key)
    );

    if (harvestFields.length > 0) {
      ws.getCell(`A${curRow}`).value = '3. OBSERVATION HARVEST & YIELD PARAMETERS';
      ws.getCell(`A${curRow}`).font = { bold: true, size: 11, color: { rgb: '2980B9' } };
      curRow++;

      harvestFields.forEach(f => {
        ws.getCell(`A${curRow}`).value = `${f.label} - Treatment Averages`;
        ws.getCell(`A${curRow}`).font = { bold: true, size: 10 };
        curRow++;

        const dates = [...new Set(this.observations.map(o => o.date).filter(Boolean))].sort((a, b) => {
          const ka = normalizeReportDateKey(a) || String(a);
          const kb = normalizeReportDateKey(b) || String(b);
          return ka.localeCompare(kb);
        });
        ws.getRow(curRow).values = ['Treatment Name', ...dates.map(d => `Date: ${d}`)];
        ws.getRow(curRow).font = { bold: true };
        ws.getRow(curRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'ECF0F1' } };
        curRow++;

        this.treatmentNames.forEach((trtName, trtIdx) => {
          const trtNum = trtIdx + 1;
          const rowValues = [trtName];
          dates.forEach(d => {
            const obsList = this.observations.filter(o => 
              this.matchesTreatment(o, trtNum, trtName) && o.date === d
            );
            const vals = obsList.map(o => parseFloat(o[f.key])).filter(v => !isNaN(v));
            if (vals.length > 0) {
              const avg = vals.reduce((sum, v) => sum + v, 0) / vals.length;
              rowValues.push(parseFloat(avg.toFixed(2)));
            } else {
              rowValues.push('N/A');
            }
          });
          ws.getRow(curRow).values = rowValues;
          curRow++;
        });

        curRow += 2;
      });
    }

    ws.column_dimensions = {
      'A': { width: 30 },
      'B': { width: 18 },
      'C': { width: 25 },
      'D': { width: 25 },
      'E': { width: 22 },
      'F': { width: 18 },
      'G': { width: 22 },
      'H': { width: 22 }
    };
  }

  // 7. ANOVA/AOV sheet
  async createAOVMeansTable() {
    const ws = this.workbook.addWorksheet('AOV Means Table');
    ws.views = [{ showGridLines: true }];

    let currentObs = this.observations;
    let r = 1;
    const aovOpts = { trialStartDate: this.trial.Date, expectedTreatments: this.treatmentNames.length, ...this.getPotStripeOptions() };

    this.activeFields.forEach(f => {
      const anova = calculateAnovaRCB(currentObs, f.key, this.category, this.design, aovOpts);
      if (anova.ineligibleReason === 'non_randomized_stripe') {
        const descTitle = anova.designNote || this.getDesignLabel('short');
        ws.mergeCells(`A${r}:I${r}`);
        ws.getCell(`A${r}`).value = `DESCRIPTIVE SUMMARY: ${f.label} (${descTitle}${anova.analyzedDate ? ` — ${anova.analyzedDate}, DAA ${formatDaaLabel(anova.analyzedDaa)}` : ''})`;
        ws.getCell(`A${r}`).font = { bold: true, color: { rgb: 'FFFFFF' } };
        ws.getCell(`A${r}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '34495E' } };
        r++;
        ws.getRow(r).values = ['Treatment', 'n', 'Mean', 'Median', 'Std Dev', 'SE', 'Min', 'Max', 'CV (%)'];
        ws.getRow(r).font = { bold: true };
        r++;
        Object.keys(anova.treatmentMeans || {}).forEach(trtNum => {
          const ts = anova.treatmentMeans[trtNum];
          const trtName = this.treatmentNames[parseInt(trtNum, 10) - 1] || `Treatment ${trtNum}`;
          ws.getRow(r).values = [
            trtName,
            ts.n ?? 0,
            ts.mean !== null ? parseFloat(Number(ts.mean).toFixed(2)) : '—',
            ts.median !== null ? parseFloat(Number(ts.median).toFixed(2)) : '—',
            ts.sd !== null ? parseFloat(Number(ts.sd).toFixed(2)) : '—',
            ts.se !== null ? parseFloat(Number(ts.se).toFixed(2)) : '—',
            ts.min !== null ? parseFloat(Number(ts.min).toFixed(2)) : '—',
            ts.max !== null ? parseFloat(Number(ts.max).toFixed(2)) : '—',
            ts.cv !== null ? formatCvWithLowMeanSafeguard(ts.cv, ts.mean, f.key, f.label, { digits: 2 }) : '—',
          ];
          r++;
        });
        ws.mergeCells(`A${r}:I${r}`);
        ws.getCell(`A${r}`).value = `Limitation: ${anova.limitations}`;
        ws.getCell(`A${r}`).font = { italic: true, size: 9, color: { rgb: '7F8C8D' } };
        r += 2;
        return;
      }
      if (anova.error) {
        ws.getCell(`A${r}`).value = `ANOVA for ${f.label}: ${anova.error}`;
        ws.getCell(`A${r}`).font = { italic: true, color: { rgb: '7F8C8D' } };
        r += 2;
        return;
      }

      const designTitle = anova.designNote || this.getDesignLabel('short');

      ws.mergeCells(`A${r}:H${r}`);
      const sliceBadge = anova.analyzedDate
        ? ` — Latest Valid Post-App Assessment: ${anova.analyzedDate} (DAA ${formatDaaLabel(anova.analyzedDaa)}, n = ${anova.nIndependentUnits} independent units)`
        : ` (n = ${anova.nIndependentUnits} independent units)`;
      ws.getCell(`A${r}`).value = `ANOVA: ${f.label} (${designTitle}${sliceBadge})`;
      ws.getCell(`A${r}`).font = { bold: true, color: { rgb: 'FFFFFF' } };
      ws.getCell(`A${r}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '8E44AD' } };
      r++;

      ws.getRow(r).values = ['Source', 'DF', 'Sum of Squares', 'Mean Square', 'F Value', 'Pr > F'];
      ws.getRow(r).font = { bold: true };
      r++;

      // Treatment Row
      ws.getRow(r).values = [
        'Treatment', 
        anova.df_treatment, 
        parseFloat(anova.ss_treatment.toFixed(4)), 
        parseFloat(anova.ms_treatment.toFixed(4)), 
        parseFloat(anova.f_value.toFixed(4)), 
        `${anova.p_value.toFixed(4)} ${anova.p_value < 0.05 ? '*' : 'ns'}`
      ];
      r++;

      // Block Row (RCBD and RCBD Pot Trial whenever >= 2 blocks/replications exist)
      if (anova.modelType !== 'CRD' && anova.df_block > 0) {
        ws.getRow(r).values = [
          'Replications (Block)', 
          anova.df_block, 
          parseFloat(anova.ss_block.toFixed(4)), 
          parseFloat(anova.ms_block.toFixed(4)), 
          parseFloat(anova.f_block.toFixed(4)), 
          `${anova.p_block.toFixed(4)} ${anova.p_block < 0.05 ? '*' : 'ns'}`
        ];
        r++;
      }

      // Error Row
      ws.getRow(r).values = [
        'Error', 
        anova.df_error, 
        parseFloat(anova.ss_error.toFixed(4)), 
        parseFloat(anova.ms_error.toFixed(4)), 
        '', ''
      ];
      r++;

      // Total Row
      ws.getRow(r).values = [
        'Total', 
        anova.df_total, 
        parseFloat(anova.ss_total.toFixed(4)), 
        '', '', ''
      ];
      r += 2;

      // Treatment Means
      ws.getCell(`A${r}`).value = 'Treatment Means Summary';
      ws.getCell(`A${r}`).font = { bold: true };
      r++;

      ws.getRow(r).values = ['Treatment', 'n (Units)', 'Mean', 'LSD Group', 'Std Dev', 'SE', '95% CI Lower', '95% CI Upper'];
      ws.getRow(r).font = { bold: true };
      r++;

      Object.keys(anova.treatmentMeans).forEach(trtNum => {
        const trtStats = anova.treatmentMeans[trtNum];
        const trtName = this.treatmentNames[trtNum - 1] || `Treatment ${trtNum}`;
        const sdVal = trtStats.sd === 0 ? '0.00 (Constant observations)' : parseFloat(trtStats.sd.toFixed(2));
        const seVal = trtStats.sd === 0 ? '0.00 (Constant observations)' : parseFloat(trtStats.se.toFixed(2));
        const ciLowerVal = trtStats.sd === 0 ? parseFloat(trtStats.mean.toFixed(2)) : parseFloat(trtStats.ci_lower.toFixed(2));
        const ciUpperVal = trtStats.sd === 0 ? parseFloat(trtStats.mean.toFixed(2)) : parseFloat(trtStats.ci_upper.toFixed(2));

        ws.getRow(r).values = [
          trtName,
          trtStats.n || 0,
          parseFloat(trtStats.mean.toFixed(2)),
          trtStats.group || 'a',
          sdVal,
          seVal,
          ciLowerVal,
          ciUpperVal
        ];
        r++;
      });

      // Explicit Grand Mean row (reconciles directly with ANOVA Summary even when treatment n differs)
      ws.getRow(r).values = [
        'Grand Mean (All Analyzed Independent Units)',
        anova.nIndependentUnits,
        parseFloat(anova.grandMean.toFixed(4)),
        '', '', '', '', ''
      ];
      ws.getRow(r).font = { bold: true, italic: true };
      r++;
      if (Object.values(anova.treatmentMeans || {}).some(tm => tm.ci_truncated_zero)) {
        ws.mergeCells(`A${r}:H${r}`);
        ws.getCell(`A${r}`).value = '* Lower 95% CI truncated at 0 for non-negative metric (symmetric Student-t lower bound < 0 due to small n).';
        ws.getCell(`A${r}`).font = { italic: true, size: 9, color: { rgb: '7F8C8D' } };
        r++;
      }

      // Efficacy row for each non-control treatment compared to control (Trt 1)
      for (let i = 1; i < this.treatmentNames.length; i++) {
        const trtNum = i + 1;
        const trtStats = anova.treatmentMeans[trtNum];
        const cStats = anova.treatmentMeans[1];
        if (trtStats && cStats) {
          const diffVal = trtStats.mean - cStats.mean;
          const isSameGroup = (trtStats.group || 'a') === (cStats.group || 'a');
          const significanceNote = isSameGroup ? ' (No statistically significant difference)' : '';
          let pctDisplay;
          if (cStats.mean <= 0) {
            pctDisplay = 'N/A – Control baseline is zero';
          } else {
            const pctVal = isReductionMetric(f.key, this.category)
              ? ((cStats.mean - trtStats.mean) / cStats.mean) * 100
              : ((trtStats.mean - cStats.mean) / cStats.mean) * 100;
            pctDisplay = `${pctVal > 0 ? '+' : ''}${pctVal.toFixed(1)}%${significanceNote}`;
          }

          ws.getRow(r).values = [
            `Difference from Control (${this.treatmentNames[i]})`,
            '',
            parseFloat(diffVal.toFixed(2)),
            '',
            '', '', '',
            pctDisplay
          ];
          r++;
        }
      }

      const getCvRating = (c) => {
        if (c < 10) return 'Excellent';
        if (c <= 20) return 'Good';
        if (c <= 30) return 'Moderate';
        return 'High';
      };

      const isSymptom = /deficiency|severity|chlorosis|necrosis|pest|disease|injury|mortality/i.test(f.key) || 
                       /deficiency|severity|chlorosis|necrosis|pest|disease|injury|mortality/i.test(f.label);
      const isMeanNearZero = anova.grandMean < 2.0 || (isSymptom && anova.grandMean < 5.0) || (anova.cv > 50 && anova.grandMean < 10.0);
      const cvDisplay = isMeanNearZero 
        ? 'CV not meaningful due to low mean'
        : (anova.cv ? `${anova.cv.toFixed(2)}% (${getCvRating(anova.cv)})` : 'N/A');

      ws.getRow(r).values = [
        'LSD (p=0.05)',
        anova.lsd ? parseFloat(anova.lsd.toFixed(4)) : 'N/A',
        'LSD (p=0.01)',
        anova.lsd1 ? parseFloat(anova.lsd1.toFixed(4)) : 'N/A',
        'CV (%)',
        cvDisplay,
        'Trial SEm±',
        anova.sem ? parseFloat(anova.sem.toFixed(4)) : 'N/A'
      ];
      ws.getRow(r).font = { italic: true, bold: true };

      r += 4;
    });

    ws.column_dimensions = {
      'A': { width: 25 },
      'B': { width: 10 },
      'C': { width: 18 },
      'D': { width: 18 },
      'E': { width: 15 },
      'F': { width: 15 }
    };
  }

  // 8 & 9. Figures Sheet
  async createFiguresSheet() {
    const ws = this.workbook.addWorksheet('Figures');
    ws.views = [{ showGridLines: true }];

    ws.getCell('A1').value = 'TRIAL VISUALIZATIONS';
    ws.getCell('A1').font = { bold: true, size: 14 };

    // Dynamic Chart rendering with Canvas/Chart.js
    // Sort assessment dates strictly chronologically (pre-application baseline first, latest last)
    const dates = [...new Set(this.observations.map(o => o.date || this.trial.Date || 'N/A'))].sort((a, b) => {
      const ka = normalizeReportDateKey(a) || String(a);
      const kb = normalizeReportDateKey(b) || String(b);
      return ka.localeCompare(kb);
    });
    
    // We will render charts for active fields that have data
    let chartIndex = 0;
    
    for (const f of this.activeFields) {
      if (isOrdinalOrStageField(f)) continue;
      const hasData = this.observations.some(obs => {
        const val = parseFloat(obs[f.key]);
        return !isNaN(val) && val !== 0;
      });
      if (!hasData) continue;

      const datasets = this.treatmentNames.map((trtName, trtIdx) => {
        const trtNum = trtIdx + 1;
        const trtData = [];
        dates.forEach(d => {
          const tObs = this.observations.filter(o => (o.date || this.trial.Date || 'N/A') === d && this.matchesTreatment(o, trtNum, trtName));
          const validVals = tObs.map(o => extractNumericMetricValue(o, f.key)).filter(v => Number.isFinite(v));
          // Push null (gap) when parameter was NOT measured on this date — NEVER coerce missing to 0!
          const tAvg = validVals.length > 0 ? parseFloat((validVals.reduce((a, b) => a + b, 0) / validVals.length).toFixed(2)) : null;
          trtData.push(tAvg);
        });
        
        const colors = ['#95A5A6', '#10b981', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#f97316'];
        return {
          label: `${trtName} (Trt ${trtNum})`,
          data: trtData,
          backgroundColor: colors[trtIdx % colors.length],
          spanGaps: false
        };
      });

      // Render chart to Base64 using Chart.js on client side
      if (typeof document !== 'undefined') {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 500;
          canvas.height = 300;
          
          const ctx = canvas.getContext('2d');
          
          // Disable Chart.js animation for synchronous rendering
          const chart = new Chart(ctx, {
            type: 'bar',
            data: {
              labels: dates,
              datasets: datasets
            },
            options: {
              animation: false,
              responsive: false,
              plugins: {
                title: {
                  display: true,
                  text: f.label
                }
              }
            }
          });

          const base64Image = canvas.toDataURL('image/png');
          chart.destroy();
          
          // Add image to Workbook
          const imageId = this.workbook.addImage({
            base64: base64Image,
            extension: 'png'
          });

          // Embed descriptive title and chart image in worksheet
          const rowOffset = 3 + (chartIndex * 18);
          ws.getCell(`A${rowOffset}`).value = `Figure ${chartIndex + 1}: Mean ${f.label} by Treatment Across Assessment Dates`;
          ws.getCell(`A${rowOffset}`).font = { name: 'Calibri', bold: true, size: 11, color: { rgb: '2C3E50' } };
          ws.getCell(`A${rowOffset + 1}`).value = `Bar chart of ${f.label} averages across observation dates. (Missing dates remain unplotted gaps; zero coercion is strictly prohibited).`;
          ws.getCell(`A${rowOffset + 1}`).font = { name: 'Calibri', italic: true, size: 9, color: { rgb: '7F8C8D' } };

          ws.addImage(imageId, `A${rowOffset + 2}:H${rowOffset + 16}`);
          chartIndex++;
        } catch (e) {
          console.error('Failed to render chart image:', e);
        }
      }
    }
    if (chartIndex === 0) {
      this.workbook.removeWorksheet(ws.id);
    }
  }

  // 9. Post-Harvest Quality Charts Sheet (ONLY renders from genuine recorded harvest pickings — NEVER fabricated curves)
  async createChartsSheet() {
    if (!this.harvestPickings || this.harvestPickings.length === 0) {
      return;
    }

    // Group and sort post-harvest chart X-axis buckets chronologically by harvestDate
    // so treatments stay aligned by date even when a plot skips an early picking!
    const dateKeySet = new Set();
    const dateDisplayMap = new Map();
    this.harvestPickings.forEach((p) => {
      const rawDate = p.harvestDate || p.date || '';
      const normKey = normalizeReportDateKey(rawDate) || String(rawDate || `P${p.pickingNumber || 1}`);
      dateKeySet.add(normKey);
      if (!dateDisplayMap.has(normKey)) {
        dateDisplayMap.set(normKey, rawDate ? normalizeDateString(rawDate, rawDate) : normKey);
      }
    });
    const sortedDateKeys = Array.from(dateKeySet).sort((a, b) => a.localeCompare(b));
    if (sortedDateKeys.length === 0) return;
    const pickingLabels = sortedDateKeys.map((dk, i) => `${dateDisplayMap.get(dk) || dk} (P${i + 1})`);

    const ws = this.workbook.addWorksheet('Charts');
    ws.views = [{ showGridLines: true }];

    const isPooledChart = this.harvestPickings.some(p => p?.isPooled) || (() => {
      const pOpts = this.getPotStripeOptions();
      const mKey = this.harvestPickings.some(p => Number.isFinite(parseFloat(p.flowerWeight)))
        ? 'flowerWeight'
        : this.harvestPickings.some(p => Number.isFinite(parseFloat(p.fruitWeight)))
          ? 'fruitWeight'
          : 'actualMarketableWeight';
      const dMap = new Map();
      this.harvestPickings.forEach(p => {
        const dk = normalizeReportDateKey(p.harvestDate || p.date) || String(p.harvestDate || p.date || 'SINGLE');
        if (!dMap.has(dk)) dMap.set(dk, []);
        dMap.get(dk).push(p);
      });
      return dMap.size > 0 && Array.from(dMap.values()).every(rows => detectStripeUnitBulkMetric(rows, mKey, pOpts).isRowBulk);
    })();
    const hCtxChart = resolveHarvestWordingContext(this.harvestPickings, { activeFields: this.activeFields, isPooled: isPooledChart });
    const chartsSheetTitle = hCtxChart.chartsSheetTitle;
    const chartInnerTitle = hCtxChart.chartInnerTitle;

    ws.getCell('A1').value = chartsSheetTitle;
    ws.getCell('A1').font = { bold: true, size: 14, color: { rgb: 'FFFFFF' } };
    ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: this.config.color.hex.replace('#', '') } };
    ws.mergeCells('A1:J1');
    ws.getRow(1).height = 30;

    const colors = ['#95A5A6', '#10b981', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#f97316'];
    const datasetsYield = this.treatmentNames.map((trtName, trtIdx) => {
      const trtNum = trtIdx + 1;
      const data = sortedDateKeys.map((dk) => {
        const matching = this.harvestPickings.filter((p) => {
          const pk = normalizeReportDateKey(p.harvestDate || p.date) || String(p.harvestDate || p.date || `P${p.pickingNumber || 1}`);
          return pk === dk &&
            ((p.treatmentName && String(p.treatmentName).trim().toLowerCase() === String(trtName).trim().toLowerCase()) ||
             Number(p.treatmentNumber) === trtNum);
        });
        const vals = matching
          .map(p => parseFloat(p.actualMarketableWeight ?? p.marketableWeight))
          .filter(v => Number.isFinite(v));
        return vals.length > 0 ? parseFloat((vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(2)) : null;
      });
      return {
        label: `${trtName} (Trt ${trtNum})`,
        data,
        borderColor: colors[trtIdx % colors.length],
        backgroundColor: colors[trtIdx % colors.length],
        borderWidth: 2,
        spanGaps: false
      };
    });
    // Store labels/datasets for headless test verification
    this._lastPostHarvestChart = { title: chartsSheetTitle, labels: pickingLabels, datasets: datasetsYield };

    if (typeof document !== 'undefined') {
      try {
        const canvas1 = document.createElement('canvas');
        canvas1.width = 500;
        canvas1.height = 300;
        const ctx1 = canvas1.getContext('2d');
        const chart1 = new Chart(ctx1, {
          type: 'bar',
          data: { labels: pickingLabels, datasets: datasetsYield },
          options: {
            animation: false,
            responsive: false,
            plugins: {
              title: { display: true, text: chartInnerTitle }
            }
          }
        });
        const img1 = canvas1.toDataURL('image/png');
        chart1.destroy();
        const imgId1 = this.workbook.addImage({ base64: img1, extension: 'png' });
        ws.addImage(imgId1, 'A3:H17');
      } catch (e) {
        console.error('Failed to render post-harvest yield chart:', e);
      }
    }
  }

  // 10. Weather Sheet
  async createWeatherSheet() {
    const ws = this.workbook.addWorksheet('Weather');
    ws.views = [{ showGridLines: true }];

    ws.getRow(1).values = ['Date', 'Temp (°C)', 'Humidity (%)', 'Wind Speed (km/h)', 'Rainfall (mm)', 'Notes'];
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'E67E22' } };

    // Fill weather on application day
    ws.getRow(2).values = [
      this.trial.Date || 'N/A',
      this.trial.Temperature || 'N/A',
      this.trial.Humidity || 'N/A',
      this.trial.Windspeed || 'N/A',
      this.trial.Rain || 'N/A',
      'Application Day Weather'
    ];

    ws.column_dimensions = {
      'A': { width: 15 },
      'B': { width: 15 },
      'C': { width: 15 },
      'D': { width: 18 },
      'E': { width: 15 },
      'F': { width: 25 }
    };
  }

  async createPhotosSheet() {
    const ws = this.workbook.addWorksheet('Photos');
    ws.views = [{ showGridLines: true }];

    ws.mergeCells('A1:K1');
    const titleCell = ws.getCell('A1');
    titleCell.value = 'TRIAL PHOTO DOCUMENTATION GALLERY';
    titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { rgb: 'FFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: this.config.color.hex.replace('#', '') } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 30;

    if (!this.photos.length) {
      ws.getCell('A3').value = 'No photo records attached to this trial.';
      return;
    }

    // Assign uniform column widths
    ws.getColumn(1).width = 13;
    ws.getColumn(2).width = 13;
    ws.getColumn(3).width = 13;
    ws.getColumn(4).width = 3; // Gutter
    ws.getColumn(5).width = 13;
    ws.getColumn(6).width = 13;
    ws.getColumn(7).width = 13;
    ws.getColumn(8).width = 3; // Gutter
    ws.getColumn(9).width = 13;
    ws.getColumn(10).width = 13;
    ws.getColumn(11).width = 13;

    let colOffset = 0; // 0 = A-C, 1 = E-G, 2 = I-K
    let startRow = 3;

    for (let i = 0; i < this.photos.length; i++) {
      const p = this.photos[i];
      const src = p.fileData || p.url || p.src;
      if (!src) continue;
      
      let data = src;
      if (!src.startsWith('data:image/')) {
        data = await toBase64(src, 600);
      }
      
      if (data && data.startsWith('data:image/')) {
        try {
          const imageId = this.workbook.addImage({
            base64: data,
            extension: data.includes('png') ? 'png' : 'jpeg'
          });
          
          const colStartIdx = 1 + colOffset * 4; // Columns A(1), E(5), I(9)
          const colStart = getColumnLetter(colStartIdx);
          const colEnd = getColumnLetter(colStartIdx + 2);
          
          ws.addImage(imageId, `${colStart}${startRow}:${colEnd}${startRow + 7}`);
          
          ws.getCell(`${colStart}${startRow + 8}`).value = `Caption: ${p.label || 'Image'}`;
          ws.getCell(`${colStart}${startRow + 8}`).font = { italic: true, size: 9 };
          
          let photoTrtName = '';
          if (this.isProjectWide) {
            photoTrtName = p.treatment || (p.treatmentNumber ? this.treatmentNames[p.treatmentNumber - 1] : '');
          } else {
            photoTrtName = this.trial.FormulationName || '';
          }

          const traceParts = [];
          const repVal = p.rep || p.replication || p.block;
          if (repVal) {
            traceParts.push(`Rep ${repVal}`);
          } else if (this.trial.Replication && !isNaN(this.trial.Replication)) {
            const totalReps = parseInt(this.trial.Replication);
            if (totalReps === 1) traceParts.push(`Rep 1`);
          }
          
          const plotVal = p.plot || p.plotNumber || this.trial.PlotNumber;
          if (plotVal) traceParts.push(`Plot ${plotVal}`);
          
          const potVal = p.pot || p.potNumber || p.tag;
          if (potVal) traceParts.push(`Pot ${potVal}`);

          let metaInfo = traceParts.length > 0 ? traceParts.join(' • ') : 'Unspecified';
          if (photoTrtName) {
            metaInfo += ` (${photoTrtName})`;
          }
          ws.getCell(`${colStart}${startRow + 9}`).value = `Info: ${metaInfo}`;
          ws.getCell(`${colStart}${startRow + 9}`).font = { size: 9, bold: true, color: { rgb: '2980B9' } };
          
          ws.getCell(`${colStart}${startRow + 10}`).value = `Date: ${p.date || 'N/A'}`;
          ws.getCell(`${colStart}${startRow + 10}`).font = { size: 9, color: { rgb: '7F8C8D' } };
          
          colOffset++;
          if (colOffset >= 3) {
            colOffset = 0;
            startRow += 12;
          }
        } catch (e) {
          console.warn('Failed to embed photo in excel:', e);
        }
      }
    }
  }

  async createANOVASummarySheet() {
    const ws = this.workbook.addWorksheet('ANOVA Summary');
    ws.views = [{ showGridLines: true }];

    ws.mergeCells('A1:N1');
    const titleCell = ws.getCell('A1');
    titleCell.value = 'PROJECT ANOVA & POST-HOC SUMMARY';
    titleCell.font = { name: 'Calibri', size: 16, bold: true, color: { rgb: 'FFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: this.config.color.hex.replace('#', '') } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 40;

    ws.getCell('A3').value = 'Project / Study Design:';
    ws.getCell('A3').font = { bold: true };
    ws.getCell('B3').value = this.getDesignLabel('long');

    ws.getCell('D3').value = 'Statistical Independence Rule:';
    ws.getCell('D3').font = { bold: true };
    const rawLayoutLower = String(this.project?.PotLayout || '').toLowerCase();
    const isNonRandStripe = this.design === 'PotTrial' && rawLayoutLower === 'stripe';
    const isRcbdModel = this.design === 'RCBD' || (this.design === 'PotTrial' && rawLayoutLower === 'rcbd-pot');
    ws.mergeCells('E3:N3');
    ws.getCell('E3').value = isNonRandStripe
      ? 'One observation per unit on the latest valid assessment date per parameter. Repeated dates are NOT pooled as independent replicates. Non-randomized stripe layout: row/column-pooled metrics are summarized descriptively by physical stripe unit (inferential ANOVA omitted due to non-randomized layout).'
      : isRcbdModel
        ? 'One independent observation per experimental unit (Treatment × Block) on the latest valid assessment date per parameter. Repeated dates are NOT pooled as independent replicates.'
        : 'One independent observation per experimental unit on the latest valid assessment date per parameter. Repeated dates are NOT pooled as independent replicates.';
    ws.getCell('E3').font = { italic: true, color: { rgb: '34495E' } };

    ws.getRow(5).values = [
      'Parameter / Metric',
      'Analyzed Date (DAA)',
      'Model / Design',
      'DF (Trt, Blk, Err)',
      'Mean Square Error (MSE)',
      'F-Value',
      'P-Value',
      'Significance',
      'LSD (p=0.05)',
      'SEm±',
      'CV (%)',
      'Grand Mean',
      'LSD Groupings (Treatment: Group)',
      'Interpretation'
    ];
    ws.getRow(5).font = { bold: true };
    ws.getRow(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'ECF0F1' } };

    let r = 6;
    let hasEligibleAnova = false;
    let hasZeroVarAnalyzed = false;
    let hasRowUnitAnova = false;
    const summaryAnovaOpts = { trialStartDate: this.trial.Date, expectedTreatments: this.treatmentNames.length, ...this.getPotStripeOptions() };
    this.activeFields.forEach(f => {
      if (f.key === 'nue') return;
      const anova = calculateAnovaRCB(this.observations, f.key, this.category, this.design, summaryAnovaOpts);
      if (anova.error) {
        const isStripeDesc = anova.ineligibleReason === 'non_randomized_stripe';
        // NEVER emit fake 0.00 / F=0 / P=1.000 / LSD=0 / CV=0% / All Treatments: a for ineligible or constant parameters!
        ws.getRow(r).values = [
          f.label,
          anova.analyzedDate ? `${anova.analyzedDate}${anova.analyzedDaa !== null && anova.analyzedDaa !== undefined ? ` (DAA ${formatDaaLabel(anova.analyzedDaa)})` : ''}` : 'N/A',
          isStripeDesc ? 'DESCRIPTIVE ONLY' : 'NOT ANALYSED',
          '—', '—', '—', '—', '—', '—', '—',
          isStripeDesc && anova.cv !== null
            ? formatCvWithLowMeanSafeguard(anova.cv, anova.grandMean, f.key, f.label, { digits: 2 })
            : (isStripeDesc && anova.grandMean === 0 ? 'N/A – Zero mean' : '—'),
          isStripeDesc && anova.grandMean !== null ? parseFloat(Number(anova.grandMean).toFixed(2)) : '—',
          '—',
          isStripeDesc ? (anova.limitations || anova.error) : anova.error
        ];
        ws.getRow(r).font = { italic: true, color: { rgb: '7F8C8D' } };
        r++;
        return;
      }

      hasEligibleAnova = true;
      if (anova.isRowExperimentalUnit) hasRowUnitAnova = true;
      if (Number(anova.f_value) === 0 && Number(anova.p_value) >= 0.9999) hasZeroVarAnalyzed = true;

      const sig = anova.p_value < 0.01 ? '**' : anova.p_value < 0.05 ? '*' : 'ns';
      
      const groupings = Object.entries(anova.treatmentMeans)
        .map(([trtNum, stats]) => {
          const name = this.treatmentNames[parseInt(trtNum) - 1] || `Treatment ${trtNum}`;
          return `${name}: ${stats.group || 'a'}`;
        })
        .join(', ');

      const cvDisplay = formatCvWithLowMeanSafeguard(anova.cv, anova.grandMean, f.key, f.label, { digits: 2 });
      const isMeanNearZero = cvDisplay === 'CV not meaningful due to low mean' || cvDisplay === 'N/A – Zero mean';

      const safeFloatFixed = (val, digits = 4, fallback = 'N/A') => {
        if (val === undefined || val === null || isNaN(val)) return fallback;
        return parseFloat(Number(val).toFixed(digits));
      };

      const interpretationText = anova.p_value < 0.05
        ? 'Reject H₀: Statistically significant treatment effect detected (p < 0.05)'
        : 'Fail to reject H₀. Treatments belong to the same statistical grouping.';

      const dfDisplay = (anova.df_treatment !== undefined && anova.df_error !== undefined)
        ? (anova.modelType === 'CRD' ? `${anova.df_treatment}, —, ${anova.df_error}` : `${anova.df_treatment}, ${anova.df_block}, ${anova.df_error}`)
        : 'N/A';

      const dateDisplay = anova.analyzedDate
        ? `${anova.analyzedDate}${anova.analyzedDaa !== null && anova.analyzedDaa !== undefined ? ` (DAA ${anova.analyzedDaa})` : ''}`
        : 'Latest Valid';

      ws.getRow(r).values = [
        f.label,
        dateDisplay,
        anova.designNote || `${anova.modelType || (this.design === 'CRD' ? 'CRD' : 'RCBD')} (n=${anova.nIndependentUnits || 'N/A'})`,
        dfDisplay,
        safeFloatFixed(anova.ms_error),
        safeFloatFixed(anova.f_value),
        safeFloatFixed(anova.p_value),
        sig,
        safeFloatFixed(anova.lsd),
        safeFloatFixed(anova.sem),
        cvDisplay,
        safeFloatFixed(anova.grandMean),
        groupings,
        interpretationText
      ];
      r++;
    });

    ws.getColumn(1).width = 30;
    ws.getColumn(2).width = 24;
    ws.getColumn(3).width = 18;
    ws.getColumn(4).width = 18;
    ws.getColumn(5).width = 22;
    ws.getColumn(6).width = 12;
    ws.getColumn(7).width = 12;
    ws.getColumn(8).width = 12;
    ws.getColumn(9).width = 15;
    ws.getColumn(10).width = 12;
    ws.getColumn(11).width = 28;
    ws.getColumn(12).width = 15;
    ws.getColumn(13).width = 65;
    ws.getColumn(14).width = 45;

    r += 3;
    ws.mergeCells(`A${r}:M${r}`);
    ws.getCell(`A${r}`).value = 'TREATMENT MEANS & EFFICACY PERCENT OVERVIEW (RELATIVE TO CONTROL)';
    ws.getCell(`A${r}`).font = { bold: true, size: 12, color: { rgb: 'FFFFFF' } };
    ws.getCell(`A${r}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: this.config.color.hex.replace('#', '') } };
    ws.getRow(r).height = 25;
    r++;

    const headers = ['Parameter / Metric', 'Control Mean'];
    this.treatmentNames.slice(1).forEach(name => {
      headers.push(`${name} Mean`, `% Efficacy`);
    });
    ws.getRow(r).values = headers;
    ws.getRow(r).font = { bold: true };
    ws.getRow(r).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'ECF0F1' } };
    r++;

    this.activeFields.forEach(f => {
      if (f.key === 'nue') return;
      const anova = calculateAnovaRCB(this.observations, f.key, this.category, this.design, summaryAnovaOpts);
      if (anova.error) {
        ws.getRow(r).values = [f.label, anova.error];
        ws.getRow(r).font = { italic: true, color: { rgb: '7F8C8D' } };
        r++;
        return;
      }

      const controlMean = anova.treatmentMeans[1]?.mean ?? 0;
      const controlLetter = anova.treatmentMeans[1]?.group || 'a';
      const rowVals = [f.label, `${controlMean.toFixed(2)} ${controlLetter}`];

      this.treatmentNames.slice(1).forEach((name, idx) => {
        const trtNum = idx + 2;
        const trtMean = anova.treatmentMeans[trtNum]?.mean ?? 0;
        const trtLetter = anova.treatmentMeans[trtNum]?.group || 'a';
        
        let pctDisplay;
        if (controlMean <= 0) {
          pctDisplay = 'N/A – Control baseline is zero';
        } else {
          const pctEff = isReductionMetric(f.key, this.category)
            ? ((controlMean - trtMean) / controlMean) * 100
            : ((trtMean - controlMean) / controlMean) * 100;
          pctDisplay = `${pctEff > 0 ? '+' : ''}${pctEff.toFixed(2)}%`;
        }

        rowVals.push(`${trtMean.toFixed(2)} ${trtLetter}`, pctDisplay);
      });

      ws.getRow(r).values = rowVals;
      r++;
    });

    // Per-Assessment-Date Independent ANOVA Breakdown (when multiple dates were observed)
    const uniqueDateKeys = [...new Set(this.observations.map(o => normalizeReportDateKey(o.date)).filter(Boolean))].sort();
    if (uniqueDateKeys.length > 1) {
      r += 3;
      ws.mergeCells(`A${r}:K${r}`);
      ws.getCell(`A${r}`).value = 'PER-ASSESSMENT-DATE INDEPENDENT ANOVA BREAKDOWN & BASELINE COMPARABILITY ANALYSIS (NO PSEUDOREPLICATION)';
      ws.getCell(`A${r}`).font = { bold: true, size: 12, color: { rgb: 'FFFFFF' } };
      ws.getCell(`A${r}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: '2C3E50' } };
      ws.getRow(r).height = 25;
      r++;

      ws.getRow(r).values = [
        'Assessment Date', 'Parameter / Metric', 'n (Plots)', 'DF (Trt, Blk, Err)',
        'F-Value', 'P-Value', 'Sig', 'LSD (0.05)', 'CV (%)', 'Grand Mean', 'Treatment Groupings & Comparability Interpretation'
      ];
      ws.getRow(r).font = { bold: true };
      ws.getRow(r).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'ECF0F1' } };
      r++;

      uniqueDateKeys.forEach(dateKey => {
        this.activeFields.forEach(f => {
          if (f.key === 'nue') return;
          const dateAnova = calculateAnovaRCB(this.observations, f.key, this.category, this.design, {
            targetDateKey: dateKey,
            expectedTreatments: this.treatmentNames.length,
            ...this.getPotStripeOptions(),
          });
          if (dateAnova.error) return;
          const sig = dateAnova.p_value < 0.01 ? '**' : dateAnova.p_value < 0.05 ? '*' : 'ns';
          const dfStr = dateAnova.modelType === 'CRD'
            ? `${dateAnova.df_treatment}, —, ${dateAnova.df_error}`
            : `${dateAnova.df_treatment}, ${dateAnova.df_block}, ${dateAnova.df_error}`;
          const grpStr = Object.entries(dateAnova.treatmentMeans)
            .map(([tNum, st]) => `${this.treatmentNames[parseInt(tNum) - 1] || `Trt ${tNum}`}: ${st.mean.toFixed(2)} (${st.group || 'a'})`)
            .join('; ');

          const isBaseline = dateAnova.analyzedDaa !== null && Number(dateAnova.analyzedDaa) < 0;
          const dateCellVal = isBaseline
            ? `${dateAnova.analyzedDate || dateKey} (DAA ${formatDaaLabel(dateAnova.analyzedDaa)} — Baseline Comparability)`
            : (dateAnova.analyzedDate || dateKey);
          const interpStr = isBaseline
            ? `PRE-APPLICATION BASELINE UNIFORMITY (DAA ${formatDaaLabel(dateAnova.analyzedDaa)}): Evaluates baseline plot comparability prior to treatment application; NOT post-treatment fertilizer efficacy. Groupings: ${grpStr}`
            : grpStr;

          const dateCvDisplay = formatCvWithLowMeanSafeguard(dateAnova.cv, dateAnova.grandMean, f.key, f.label, { digits: 2 });

          ws.getRow(r).values = [
            dateCellVal,
            f.label,
            dateAnova.nIndependentUnits,
            dfStr,
            parseFloat(Number(dateAnova.f_value || 0).toFixed(4)),
            parseFloat(Number(dateAnova.p_value ?? 1).toFixed(4)),
            sig,
            parseFloat(Number(dateAnova.lsd || 0).toFixed(4)),
            dateCvDisplay,
            parseFloat(Number(dateAnova.grandMean || 0).toFixed(2)),
            interpStr
          ];

          if (isBaseline) {
            ws.getCell(r, 1).font = { name: 'Calibri', bold: true, color: { rgb: '1B4F72' } };
            ws.getCell(r, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { rgb: 'EBF5FB' } };
            ws.getCell(r, 11).font = { name: 'Calibri', italic: true, color: { rgb: '1B4F72' } };
          }

          r++;
        });
      });
    }

    const hasBaselineObs = this.observations.some(o => o.isPreApplicationBaseline || (o.daa !== undefined && o.daa !== null && o.daa !== '' && Number(o.daa) < 0));
    const hasNueField = this.activeFields.some(f =>
      f.key === 'nue' && this.observations.some(o => o.nue !== undefined && o.nue !== null && o.nue !== '')
    );

    const footnotes = [];
    if (hasBaselineObs) {
      footnotes.push({
        text: '* Note: Baseline pre-application assessments (DAA < 0) represent experimental unit comparability prior to treatment; baseline differences reflect initial field/pot variation and MUST NOT be interpreted as post-application efficacy.',
        font: { italic: true, size: 9, color: { rgb: '1B4F72' }, bold: true },
        gapBefore: 2,
      });
    }
    footnotes.push({
      text: (isNonRandStripe || hasRowUnitAnova)
        ? '* Note: Repeated observations from the same experimental units across multiple dates are NEVER pooled as independent replicates. Primary ANOVA evaluates 1 observation per experimental unit on the latest valid assessment date; row/column-pooled metrics use physical stripe units.'
        : isRcbdModel
          ? '* Note: Repeated observations from the same experimental plots across multiple dates are NEVER pooled as independent replicates. Primary ANOVA evaluates 1 observation per independent experimental unit (Treatment × Block) on the latest valid assessment date.'
          : '* Note: Repeated observations from the same experimental plots across multiple dates are NEVER pooled as independent replicates. Primary ANOVA evaluates 1 observation per independent experimental unit on the latest valid assessment date.',
      font: { italic: true, size: 9, color: { rgb: '2C3E50' }, bold: true },
      gapBefore: 2,
    });
    if (hasEligibleAnova) {
      footnotes.push({
        text: '* Note: Treatments sharing the same LSD letter are not significantly different at α = 0.05.',
        font: { italic: true, size: 9, color: { rgb: '7F8C8D' }, bold: true },
        gapBefore: 1,
      });
      footnotes.push({
        text: '* Note: Percentage efficacy values are descriptive only and should not be interpreted as statistically significant unless supported by the corresponding ANOVA results.',
        font: { italic: true, size: 9, color: { rgb: '7F8C8D' } },
        gapBefore: 1,
      });
    }
    if (hasZeroVarAnalyzed) {
      footnotes.push({
        text: '* Note: F-value of 0.00 and P-value of 1.00 indicate identical measurements across all treatments and replicates (zero variance within and between groups).',
        font: { italic: true, size: 9, color: { rgb: '7F8C8D' } },
        gapBefore: 1,
      });
    }
    if (hasNueField) {
      footnotes.push({
        text: '* Note: Nutrient Use Efficiency (NUE) values are derived/calculated from observed crop yield and nitrogen application rates, rather than directly measured physiological parameters.',
        font: { italic: true, size: 9, color: { rgb: '7F8C8D' } },
        gapBefore: 1,
      });
    }

    footnotes.forEach((fn) => {
      r += fn.gapBefore;
      ws.mergeCells(`A${r}:N${r}`);
      ws.getCell(`A${r}`).value = fn.text;
      ws.getCell(`A${r}`).font = fn.font;
      r++;
    });
  }
}
