import { describe, it, expect } from 'vitest';
import {
  AdvancedReportGenerator,
  buildDynamicPromptRules,
  calculateAnovaRCB,
  selectIndependentAssessmentSlice,
  detectRowLevelBulkMetric,
  detectStripeUnitBulkMetric,
  calculateSplitPlotInTimeANOVA,
  computeDataCompleteness,
  resolveCategoryReportContext,
  normalizeCropName,
  harmonizeCropNameInText,
  resolveObservationModes,
  detectAnomalousObservations,
  validateMeasurementScale,
  isOrdinalOrStageField,
  isValidNarrativeConclusion,
  compileAgronomicInterpretation,
  sanitizeExcelNarrativeText,
  runReportQualityControlAudit,
  formatCvWithLowMeanSafeguard
} from '../services/advancedReportGenerator.js';
import { SOFTWARE_BUILD_ID } from '../utils/version.js';
import {
  AnalysisEngine,
  resolveProjectAnalysisContext,
  extractLatestValidTrialMetric
} from '../utils/analysisUtils.js';
import { performANOVA, getStudentTCritical } from '../utils/statsUtils.js';
import { planInPlacePotLayoutUpdate } from '../utils/potLayoutUtils.js';
import { buildReportData } from '../services/reportDataBuilder.js';
import { generateProjectExcel } from '../services/excelReportRenderer.js';
import { aggregateProjectHarvest } from '../utils/harvestUtils.js';
import { formatDate, formatDateTime, parseCustomDate, calculateDAA, formatDaaLabel } from '../utils/dateUtils.js';

/**
 * Realistic 4-treatment × 5-block RCBD Chilli Pot Trial fixture (PROJ-1794568324462):
 *  - 20 independent pots (4 treatments × 5 replications), 1 PotTrial Block record
 *  - GPS coordinates on Project.Location ('12.9716, 77.5946')
 *  - Trial Start Date: 2026-11-13
 *  - 3 assessment dates (60 plot-date rows):
 *      1) 12-Nov-2026 (Pre-Application Baseline -> DAA -1): vigor, leafColor, canopy, height
 *      2) 17-Nov-2026 (DAA 4): vigor, leafColor, canopy, height, deficiencySeverity (Control=0),
 *         tillerCount (sparse: only 6 plots across 2 treatments -> ineligible!),
 *         allZeroMetric (constant 0 across all 20 pots -> constant/zero variance!),
 *         flowerStage (mostly 0/1 across 18 plots + extreme outlier Plot 204 = 61!)
 *      3) 18-Nov-2026 (DAA 5): plantHeight ONLY (missing vigor, leafColor, canopy, etc.)
 *  - Yield NOT harvested (empty on all 20 pots)
 */
function buildComprehensiveChilliFixture() {
  const project = {
    ID: 'PROJ-1794568324462',
    Name: 'NEW NPK TRIALS NOV-26- Chilli-Open Field',
    Category: 'nutrition',
    Crop: 'Chilli',
    Location: '12.9716, 77.5946',
    Investigator: 'Dr. Agronomist',
    Design: 'PotTrial',
    PotRows: 5,
    PotCols: 4,
    PotLayout: 'rcbd-pot',
    Metric: 'Yield Improvement',
    StartDate: '2026-11-13'
  };

  const blocks = [{ ID: 'BLK-1', ProjectID: project.ID, Name: 'Pot Grid Block 1' }];

  const treatments = [
    { name: 'Untreated Control', num: 1, vigor: [7, 8, 8, 9, 8], canopy: [45, 50, 52, 55, 53], height: [28, 29, 30, 31, 30], defSev: [0, 0, 0, 0, 0] },
    { name: 'NPK POWDER NEW (with U)', num: 2, vigor: [8, 9, 9, 8, 9], canopy: [70, 78, 80, 82, 90], height: [31, 32, 33, 32, 34], defSev: [2, 0, 3, 1, 2] },
    { name: 'NPK POWDER NEW (without U)', num: 3, vigor: [8, 7, 8, 8, 8], canopy: [55, 60, 62, 58, 65], height: [29, 30, 31, 30, 31], defSev: [1, 2, 0, 1, 1] },
    { name: 'N 16', num: 4, vigor: [8, 8, 9, 9, 8], canopy: [60, 65, 68, 66, 71], height: [30, 31, 32, 31, 32], defSev: [1, 0, 2, 1, 0] }
  ];

  const trials = [];
  const flatObservations = [];

  for (let rep = 1; rep <= 5; rep++) {
    treatments.forEach((trt, idx) => {
      const plotNum = `${rep}0${idx + 1}`;
      const effectivePlot = (rep === 2 && trt.num === 2) ? '204' : (rep === 1 && trt.num === 4) ? '103' : plotNum;
      const rIdx = rep - 1;

      const nov17Obs = {
        date: '17-Nov-2026',
        daa: 4,
        visualVigor: trt.vigor[rIdx],
        leafColor: trt.num === 1 ? 3.8 : 4.0,
        canopyCoverage: trt.canopy[rIdx],
        plantHeight: (rep === 1 && trt.num === 4) ? 0 : trt.height[rIdx], // genuine 0 cm anomaly on Plot 104 / Rep1 N16
        deficiencySeverity: trt.defSev[rIdx],
        chlorosisIncidence: 0, // constant 0 across all 20 pots
        leafGlossScore: 7,
        // SPAD: single record only (n=1 -> CV must be "N/A – Insufficient observations", NEVER 0% Excellent!)
        ...(rep === 1 && trt.num === 4 ? { chlorophyllIndex: 0 } : {}),
        // Tiller count: sparse (only 3 plots in Trt 1 and 3 in Trt 2 -> missing Trt 3 & Trt 4!)
        ...(trt.num <= 2 && rep <= 3 ? { tillerCount: 0 } : {}),
        // Flower stage: 18 valid plots (missing rep 5 on Trt 1 and Trt 4) with mixed BBCH code 61 on Plot 204!
        ...((rep === 5 && (trt.num === 1 || trt.num === 4))
          ? {}
          : { flowerStage: effectivePlot === '204' ? 61 : (rep % 2 === 0 ? 1 : 0) })
      };

      const obsList = [
        {
          // Pre-application baseline: 1 day BEFORE 13-Nov-2026 start date (stored with legacy clamped daa: 0)
          date: '12-Nov-2026',
          daa: 0,
          visualVigor: +(trt.vigor[rIdx] - 0.5).toFixed(1),
          leafColor: 3.5,
          canopyCoverage: trt.canopy[rIdx] - 10,
          plantHeight: trt.height[rIdx] - 2,
          // Sparse baseline Tiller Count (n=2) & Leaf Gloss (n=1) to verify incomplete longitudinal coverage guard
          ...(rep === 1 && trt.num <= 2 ? { tillerCount: 0 } : {}),
          ...(rep === 1 && trt.num === 2 ? { leafGlossScore: 7, flowerStage: 1 } : {})
        },
        nov17Obs,
        {
          // Plant-height-ONLY walk on 18-Nov-2026 (NO vigor, leafColor, canopy, etc.)
          date: '18-Nov-2026',
          daa: 5,
          plantHeight: +(trt.height[rIdx] + 1.5).toFixed(1)
        }
      ];

      trials.push({
        ID: `TRIAL-${rep}-${trt.num}`,
        ProjectID: project.ID,
        BlockID: 'BLK-1',
        Category: 'nutrition',
        FormulationName: trt.name,
        Replication: String(rep),
        PlotNumber: effectivePlot,
        IsControl: trt.num === 1,
        Date: '2026-11-13',
        Yield: '',
        YieldValue: '',
        EfficacyDataJSON: JSON.stringify(obsList),
        PhotoURLs: '[]'
      });

      obsList.forEach(o => {
        flatObservations.push({
          ...o,
          treatment: trt.name,
          treatmentNumber: trt.num,
          rep,
          replication: rep,
          plot: effectivePlot
        });
      });
    });
  }

  return { project, blocks, trials, flatObservations };
}

function getWorksheetRows(ws) {
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    rows.push(row.values.slice(1));
  });
  return rows;
}

describe('Final Report Integrity Audit — All 10 Regression Scenarios & Excel vs PDF Cross-Verification', () => {
  it('Scenario 1 & 10: Latest assessment has only plant height -> NO zero coercion in Chartwork or DAA Trends', async () => {
    const { project, trials } = buildComprehensiveChilliFixture();
    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    await gen.processObservationsWithAI();
    gen.validationWarnings = gen.validateData();
    await gen.createAssessmentSummarySheet();
    await gen.createChartworkSheet();

    // Verify Chartwork: 18-Nov-2026 column MUST be null (blank), NEVER 0 for visualVigor / leafColor / canopyCoverage
    const chartwork = gen.workbook.getWorksheet('Chartwork');
    const headerRow = chartwork.getRow(3).values.slice(1);
    const nov18ColIdx = headerRow.findIndex(v => String(v).includes('18-Nov-2026')) + 1;
    expect(nov18ColIdx).toBeGreaterThan(1);

    let inVigorSection = false;
    let checkedVigorNov18 = 0;
    chartwork.eachRow((row, rowNum) => {
      if (rowNum <= 3) return;
      const label = String(row.getCell(1).value || '');
      if (label.includes('Visual Vigor')) {
        inVigorSection = true;
        return;
      }
      if (inVigorSection && !label.startsWith('  ')) {
        inVigorSection = false;
        return;
      }
      if (inVigorSection) {
        const val = row.getCell(nov18ColIdx).value;
        // Must be null (blank), NEVER 0 or { result: 0 }
        expect(val).toBeNull();
        checkedVigorNov18++;
      }
    });
    expect(checkedVigorNov18).toBeGreaterThanOrEqual(4);

    // Verify Assessment Summary Section 4 (DAA Trends): Visual Vigor MUST compare 12-Nov -> 17-Nov (NOT 0 / false decline!)
    const summaryWs = gen.workbook.getWorksheet('Assessment Summary');
    const summaryRows = getWorksheetRows(summaryWs);
    const trendHeaderIdx = summaryRows.findIndex(r => String(r[0] || '').includes('4. DAA-WISE DEVELOPMENTAL TRENDS'));
    expect(trendHeaderIdx).toBeGreaterThan(-1);
    const trendRows = summaryRows.slice(trendHeaderIdx + 2);
    const vigorTrend = trendRows.find(r => String(r[0] || '').includes('Visual Vigor'));
    expect(vigorTrend).toBeDefined();
    expect(String(vigorTrend[3])).toContain('17-Nov-2026');
    expect(vigorTrend[4]).toBeGreaterThan(7.5); // NOT 0!
    expect(String(vigorTrend[6])).not.toContain('Decreased');
  });

  it('Scenario 2: Unrecorded yield produces NO fake 0.00 means or yield ANOVA', async () => {
    const { project, blocks, trials } = buildComprehensiveChilliFixture();
    const appState = { projects: [project], blocks, trials };
    const engine = new AnalysisEngine(project.ID, appState, () => appState);

    trials.forEach(t => {
      expect(engine.getObservationValue(t, 'yield')).toBeNull();
      expect(extractLatestValidTrialMetric(t, 'yield', 'nutrition')).toBeNull();
    });

    const yieldRes = await engine.analyze('yield', null, null, { postHoc: 'lsd', persist: false });
    expect(yieldRes.grouping).toHaveLength(0);
    expect(Object.keys(yieldRes.means)).toHaveLength(0);
  });

  it('Scenario 3: Incomplete replication (Tiller Count) -> NOT ANALYSED – Insufficient valid observations (no fake F/p/LSD/rankings)', async () => {
    const { project, trials, flatObservations } = buildComprehensiveChilliFixture();

    const tillerAnova = calculateAnovaRCB(flatObservations, 'tillerCount', 'nutrition', 'PotTrial', {
      trialStartDate: project.StartDate,
      expectedTreatments: 4
    });
    expect(tillerAnova.ineligible).toBe(true);
    expect(tillerAnova.error).toBe('NOT ANALYSED – Insufficient valid observations');
    expect(tillerAnova.f_value).toBeUndefined();
    expect(tillerAnova.lsd).toBeUndefined();

    // Direct performANOVA must also reject incomplete treatments
    const directTiller = performANOVA(trials, { metric: 'tillerCount', design: 'RCBD', trialStartDate: project.StartDate });
    expect(directTiller.ineligible).toBe(true);
    expect(directTiller.error).toBe('NOT ANALYSED – Insufficient valid observations');

    // Verify Excel ANOVA Summary & Assessment Summary rankings do NOT fabricate F=0, P=1.000, LSD=0, or rankings
    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    await gen.processObservationsWithAI();
    await gen.createAssessmentSummarySheet();
    await gen.createANOVASummarySheet();

    const anovaRows = getWorksheetRows(gen.workbook.getWorksheet('ANOVA Summary'));
    const tillerRow = anovaRows.find(r => String(r[0] || '').toLowerCase().includes('tiller'));
    expect(tillerRow).toBeDefined();
    expect(tillerRow[2]).toBe('NOT ANALYSED');
    expect(tillerRow[5]).toBe('—'); // F-Value NOT 0.00
    expect(tillerRow[6]).toBe('—'); // P-Value NOT 1.000
    expect(tillerRow[13]).toBe('NOT ANALYSED – Insufficient valid observations');
  });

  it('Scenario 4: Parameter containing only zeros -> NOT ANALYSED (zero variance), NO fake F=0 / P=1.000 / All Treatments: a', async () => {
    const { project, trials, flatObservations } = buildComprehensiveChilliFixture();

    const zeroAnova = calculateAnovaRCB(flatObservations, 'chlorosisIncidence', 'nutrition', 'PotTrial', {
      trialStartDate: project.StartDate,
      expectedTreatments: 4
    });
    expect(zeroAnova.ineligible).toBe(true);
    expect(zeroAnova.ineligibleReason).toBe('constant');
    expect(zeroAnova.error).toMatch(/NOT ANALYSED/i);

    const directZero = performANOVA(trials, { metric: 'chlorosisIncidence', design: 'RCBD', trialStartDate: project.StartDate });
    expect(directZero.ineligible).toBe(true);
    expect(directZero.ineligibleReason).toBe('constant');
  });

  it('Scenario 5: Mixed Flower Stage coding (0/1 + BBCH 61) blocks parametric ANOVA & +2420%, emits stage frequency distributions, and flags continuous anomalies without altering raw values', async () => {
    const { project, trials, flatObservations } = buildComprehensiveChilliFixture();

    // 1. Scale validator detects mixed 0/1 + BBCH 61 on Plot 204 without deleting/modifying 61
    expect(isOrdinalOrStageField({ key: 'flowerStage', label: 'Flower Stage' })).toBe(true);
    const scaleRep = validateMeasurementScale(flatObservations, { key: 'flowerStage', label: 'Flower Stage' });
    expect(scaleRep.hasMixedCoding).toBe(true);
    expect(scaleRep.detectedScale).toBe('mixed-ordinal-and-bbch');
    expect(scaleRep.warningMessage).toContain('Plot 204');
    expect(scaleRep.warningMessage).toContain('61');
    expect(scaleRep.warningMessage).toContain('NOT altered or deleted');

    // 2. Parametric ANOVA & +2420% ratio improvement MUST be blocked for Flower Stage
    const flowerAnova = calculateAnovaRCB(flatObservations, 'flowerStage', 'nutrition', 'PotTrial', {
      trialStartDate: project.StartDate,
      expectedTreatments: 4,
      fieldLabel: 'Flower Stage'
    });
    expect(flowerAnova.ineligible).toBe(true);
    expect(flowerAnova.ineligibleReason).toBe('mixed-scale');
    expect(flowerAnova.error).toContain('Mixed/inconsistent coding scale');

    // 3. Continuous anomaly detector flags genuine Plant Height = 0 cm without deleting it
    const anomalies = detectAnomalousObservations(flatObservations, [{ key: 'plantHeight', label: 'Plant Height (cm)' }]);
    expect(anomalies.some(a => a.value === 0 && a.fieldKey === 'plantHeight')).toBe(true);

    // 4. Verify Excel workbook sheets: no +2420%, stage frequency distribution present, CV handling fixed,
    //    incomplete longitudinal trends flagged, no duplicate 17-Nov rows, and no bogus Post-Harvest sheet!
    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    await gen.processObservationsWithAI();
    gen.validationWarnings = gen.validateData();
    await gen.createTrialInfoSheet();
    await gen.createAssessmentSummarySheet();
    await gen.createChartworkSheet();
    await gen.createAOVMeansTable();
    await gen.createANOVASummarySheet();

    // Scale verification warning present; pre-app baseline grouped into 1 concise warning (not 40 duplicates!)
    expect(gen.validationWarnings.some(w => w.includes('Measurement Scale Verification Required') && w.includes('Plot 204'))).toBe(true);
    const baselineWarnings = gen.validationWarnings.filter(w => w.includes('Pre-Application Baseline Date'));
    expect(baselineWarnings).toHaveLength(1);

    // Assessment Summary checks:
    const summaryRows = getWorksheetRows(gen.workbook.getWorksheet('Assessment Summary'));
    // (a) NO "+2420%" anywhere in Assessment Summary
    const allSummaryText = summaryRows.flat().map(v => String(v ?? '')).join(' | ');
    expect(allSummaryText).not.toContain('2420');
    // (b) Section 3c stage frequency distribution exists for Flower Stage
    expect(allSummaryText).toContain('3c. ORDINAL / PHENOLOGICAL STAGE FREQUENCY DISTRIBUTIONS');
    expect(allSummaryText).toContain('Stage 61');
    // (c) CV handling: SPAD (n=1) -> "N/A – Insufficient observations"; Tiller Count (all 0s) -> "N/A – Constant observations" (NEVER 0% Excellent!)
    const spadDescRow = summaryRows.find(r => String(r[0] || '').includes('SPAD'));
    expect(spadDescRow).toBeDefined();
    expect(spadDescRow[6]).toBe('N/A – Insufficient observations');
    expect(spadDescRow[11]).toBe('N/A – Insufficient observations');
    // Prevent invalid descriptive treatment rankings on SPAD (n=1) & Tiller Count (constant 0s)
    expect(spadDescRow[12]).toBe('NOT RANKED – Insufficient valid observations');
    expect(spadDescRow[13]).toBe('—');
    expect(spadDescRow[14]).toBe('NOT RANKED – Insufficient valid observations');
    expect(spadDescRow[15]).toBe('—');

    const tillerDescRow = summaryRows.find(r => String(r[0] || '').includes('Tiller Count'));
    expect(tillerDescRow).toBeDefined();
    expect(tillerDescRow[6]).toBe('N/A – Constant observations');
    expect(tillerDescRow[11]).toBe('N/A – Constant observations');
    expect(tillerDescRow[12]).toBe('NOT RANKED – Constant observations');
    expect(tillerDescRow[13]).toBe('—');
    expect(tillerDescRow[14]).toBe('NOT RANKED – Constant observations');
    expect(tillerDescRow[15]).toBe('—');

    // (c2) Flagged unverified observation (Plant Height Plot 104 = 0 cm): Raw row + Validated benchmark row + Footnote
    expect(summaryRows.some(r => String(r[0] || '').includes('Plant Height') && String(r[0] || '').includes('Raw Recorded — includes unverified readings'))).toBe(true);
    expect(summaryRows.some(r => String(r[0] || '').includes('Plant Height') && String(r[0] || '').includes('Validated Benchmark'))).toBe(true);
    expect(summaryRows.some(r => String(r[0] || '').includes('* Data Quality Note: Plant Height') && String(r[0] || '').includes('unverified observation'))).toBe(true);

    // (d) Incomplete longitudinal trends: Tiller Count (n=2 vs n=6) & Leaf Gloss (n=1 vs n=20) NOT classified as Stable!
    const trendStart = summaryRows.findIndex(r => String(r[0] || '').includes('4. DAA-WISE DEVELOPMENTAL TRENDS'));
    const trendRows = summaryRows.slice(trendStart + 2);
    const tillerTrend = trendRows.find(r => String(r[0] || '').includes('Tiller Count'));
    expect(tillerTrend).toBeDefined();
    expect(String(tillerTrend[6])).toContain('Insufficient paired observations');
    expect(String(tillerTrend[6])).not.toBe('Stable');

    const glossTrend = trendRows.find(r => String(r[0] || '').includes('Leaf Gloss'));
    expect(glossTrend).toBeDefined();
    expect(String(glossTrend[6])).toContain('Insufficient paired observations');

    // Chartwork: NO 2420 improvement for Flower Stage!
    const chartworkRows = getWorksheetRows(gen.workbook.getWorksheet('Chartwork'));
    const chartworkText = chartworkRows.flat().map(v => typeof v === 'object' && v ? String(v.result ?? '') : String(v ?? '')).join(' | ');
    expect(chartworkText).not.toContain('2420');

    // ANOVA Summary: Per-Assessment-Date breakdown NEVER duplicates 17-Nov-2026 Visual Vigor twice!
    const anovaRows = getWorksheetRows(gen.workbook.getWorksheet('ANOVA Summary'));
    const breakdownIdx = anovaRows.findIndex(r => String(r[0] || '').includes('PER-ASSESSMENT-DATE INDEPENDENT ANOVA BREAKDOWN'));
    expect(breakdownIdx).toBeGreaterThan(-1);
    const breakdownRows = anovaRows.slice(breakdownIdx + 2);
    const nov17VigorRows = breakdownRows.filter(r => r[0] === '17-Nov-2026' && String(r[1] || '').includes('Visual Vigor'));
    expect(nov17VigorRows).toHaveLength(1);

    // Baseline ANOVA breakdown (12-Nov-2026, DAA -1) is explicitly labelled PRE-APPLICATION BASELINE COMPARABILITY
    const baselineRow = breakdownRows.find(r => String(r[0] || '').includes('12-Nov-2026'));
    expect(baselineRow).toBeDefined();
    expect(baselineRow[0]).toContain('DAA -1 (Pre-App Baseline) — Baseline Comparability');
    expect(String(baselineRow[10])).toContain('PRE-APPLICATION BASELINE UNIFORMITY');

    // Post-Harvest regex check: leafGlossScore MUST NOT match post-harvest loss!
    const postHarvestRe = /harvest|yield|storage|firmness|\bloss\b|weightLoss|postHarvest/i;
    expect(postHarvestRe.test('leafGlossScore')).toBe(false);
    expect(postHarvestRe.test('weightLoss')).toBe(true);
    expect(postHarvestRe.test('yield')).toBe(true);

    // Flower Stage agronomic interpretation: Stage 0 is most frequent; mixed coding stated neutrally
    const flowerInterp = compileAgronomicInterpretation(
      flatObservations,
      [{ key: 'flowerStage', label: 'Flower Stage' }],
      ['Untreated Control', 'NPK POWDER NEW (with U)', 'NPK POWDER NEW (without U)', 'N 16'],
      'nutrition',
      'PotTrial',
      project.StartDate
    );
    expect(flowerInterp).toContain('Stage 0 is the most frequent value');
    expect(flowerInterp).toContain('mixed coding scale');
    expect(flowerInterp).not.toContain("dominant stage '1'");

    // AI Narrative completion validator: rejects truncated text e.g. "Based on the statistical"
    expect(isValidNarrativeConclusion('Based on the statistical')).toBe(false);
    expect(isValidNarrativeConclusion('In conclusion, the')).toBe(false);
    expect(isValidNarrativeConclusion('Based on the statistical analysis, all treatment groups demonstrated equivalent vegetative vigor without significant phytotoxicity.')).toBe(true);
  });

  it('Scenario 6: Zero control baseline displays "N/A – Control baseline is zero" instead of fake percentages', async () => {
    const { project, trials } = buildComprehensiveChilliFixture();
    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    await gen.processObservationsWithAI();
    await gen.createAssessmentSummarySheet();
    await gen.createAOVMeansTable();
    await gen.createANOVASummarySheet();

    // Deficiency severity has Control mean = 0, treated > 0
    const defAnova = calculateAnovaRCB(gen.observations, 'deficiencySeverity', 'nutrition', 'PotTrial', {
      trialStartDate: project.StartDate,
      expectedTreatments: 4
    });
    expect(defAnova.control_mean).toBe(0);
    expect(defAnova.controlBaselineZero).toBe(true);
    expect(defAnova.efficacy_percent).toBeNull();

    const summaryRows = getWorksheetRows(gen.workbook.getWorksheet('Assessment Summary'));
    const defRankingRows = summaryRows.filter(r =>
      String(r[0] || '').includes('Deficiency Severity') &&
      String(r[6] || '').includes('N/A – Control baseline is zero')
    );
    expect(defRankingRows.length).toBeGreaterThanOrEqual(1);
  });

  it('Scenario 7: Pre-application baseline (12-Nov vs 13-Nov start) gets signed DAA = -1 and stays separate from post-app ANOVA without mutating dates', () => {
    expect(calculateDAA('2026-11-12', '2026-11-13')).toBe(-1);
    expect(calculateDAA('2026-11-17', '2026-11-13')).toBe(4);
    expect(calculateDAA('2026-11-18', '2026-11-13')).toBe(5);
    expect(formatDaaLabel(-1)).toBe('-1 (Pre-App Baseline)');

    const { project, trials } = buildComprehensiveChilliFixture();
    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    const baselineRows = gen.observations.filter(o => o.date === '12-Nov-2026');
    expect(baselineRows).toHaveLength(20);
    baselineRows.forEach(o => {
      expect(o.daa).toBe(-1);
      expect(o.date).toBe('12-Nov-2026'); // original date preserved!
    });

    // Post-application ANOVA on visualVigor excludes 12-Nov baseline and selects 17-Nov (DAA 4)
    const slice = selectIndependentAssessmentSlice(gen.observations, 'visualVigor', {
      trialStartDate: project.StartDate
    });
    expect(slice.analyzedDate).toBe('2026-11-17');
    expect(slice.analyzedDaa).toBe(4);
    expect(slice.isPreApplicationBaseline).toBe(false);
    expect(slice.baselineDatesExcluded).toBe(1);
  });

  it('Scenario 8 & 9: Independent cross-verification — Excel Workbook and Regulatory PDF / AnalysisEngine agree 100% on metadata, units, means & RCBD ANOVA', async () => {
    const { project, blocks, trials } = buildComprehensiveChilliFixture();
    const appState = { projects: [project], blocks, trials };

    // 1. Regulatory PDF / Dashboard pipeline
    const ctx = resolveProjectAnalysisContext(project, trials, blocks, 'nutrition');
    const engine = new AnalysisEngine(project.ID, appState, () => appState);
    const pdfAnalysis = await engine.analyze(ctx.analyzedMetricKey, null, null, { postHoc: 'lsd', persist: false });

    // 2. Advanced Excel workbook pipeline
    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    await gen.processObservationsWithAI();
    gen.validationWarnings = gen.validateData();
    await gen.createTrialInfoSheet();
    await gen.createAssessmentSummarySheet();
    await gen.createAOVMeansTable();
    await gen.createANOVASummarySheet();

    const excelVigorAnova = calculateAnovaRCB(gen.observations, 'visualVigor', 'nutrition', 'PotTrial', {
      trialStartDate: project.StartDate,
      expectedTreatments: 4
    });

    // Metadata exact agreement (Design, Location, Blocks, Treatments, Independent Units, Plot-Date Records)
    const trialInfoRows = getWorksheetRows(gen.workbook.getWorksheet('Trial Information'));
    const metaMap = Object.fromEntries(trialInfoRows.filter(r => r.length >= 2).map(r => [String(r[0]), r[1]]));

    expect(ctx.designLabel).toBe('RCBD Pot Trial');
    expect(metaMap['Design Type']).toBe('RCBD Pot Trial');
    expect(ctx.location).toBe('12.9716, 77.5946');
    expect(metaMap['Location']).toBe('12.9716, 77.5946');
    expect(ctx.effectiveBlocks).toBe(5);
    expect(metaMap['Replications / Blocks']).toBe(5);
    expect(ctx.treatmentCount).toBe(4);
    expect(metaMap['Treatments']).toBe(4);
    expect(ctx.independentUnits).toBe(20);
    expect(metaMap['Independent Units Used per ANOVA']).toBe(20);
    expect(ctx.plotDateRecords).toBe(60);
    expect(metaMap['Total Plot-Date Records']).toBe(60);
    // Must NEVER label 60 plot-date records as "Independent Statistical Observations"
    expect(metaMap['Independent Statistical Observations']).toBeUndefined();
    // Build/Commit identifier and dynamic worksheets documented
    expect(metaMap['Software Version']).toBe(SOFTWARE_BUILD_ID);
    expect(metaMap['Software Version']).toMatch(/build/);
    expect(metaMap['Worksheets Included']).toContain('Worksheets dynamically tailored');

    // Numerical exact agreement between Excel and PDF on Visual Vigor RCBD ANOVA
    expect(pdfAnalysis.anova.dfTreat).toBe(excelVigorAnova.df_treatment);
    expect(pdfAnalysis.anova.dfBlock).toBe(excelVigorAnova.df_block);
    expect(pdfAnalysis.anova.dfError).toBe(excelVigorAnova.df_error);
    expect(pdfAnalysis.anova.dfTotal).toBe(excelVigorAnova.df_total);
    expect(pdfAnalysis.anova.dfTreat).toBe(3);
    expect(pdfAnalysis.anova.dfBlock).toBe(4);
    expect(pdfAnalysis.anova.dfError).toBe(12);
    expect(pdfAnalysis.anova.dfTotal).toBe(19);

    expect(pdfAnalysis.anova.fVal).toBeCloseTo(excelVigorAnova.f_value, 4);
    expect(pdfAnalysis.anova.pVal).toBeCloseTo(excelVigorAnova.p_value, 4);
    expect(pdfAnalysis.anova.cv).toBeCloseTo(excelVigorAnova.cv, 2);
    expect(pdfAnalysis.postHoc.value).toBeCloseTo(excelVigorAnova.lsd, 3);

    // Treatment means match verbatim
    expect(pdfAnalysis.means['Untreated Control']).toBeCloseTo(excelVigorAnova.treatmentMeans[1].mean, 4);
    expect(pdfAnalysis.means['NPK POWDER NEW (with U)']).toBeCloseTo(excelVigorAnova.treatmentMeans[2].mean, 4);
    expect(pdfAnalysis.means['NPK POWDER NEW (without U)']).toBeCloseTo(excelVigorAnova.treatmentMeans[3].mean, 4);
    expect(pdfAnalysis.means['N 16']).toBeCloseTo(excelVigorAnova.treatmentMeans[4].mean, 4);

    // Non-significant Visual Vigor ranking must NEVER say "Best Performer"
    const summaryRows = getWorksheetRows(gen.workbook.getWorksheet('Assessment Summary'));
    const vigorRankRow = summaryRows.find(r =>
      String(r[0] || '').includes('Visual Vigor') &&
      Number(r[5]) === 1
    );
    expect(vigorRankRow).toBeDefined();
    expect(String(vigorRankRow[7])).not.toContain('Best Performer');
    expect(String(vigorRankRow[7])).toContain('No statistically significant difference');
  });

  it('Date safety & true cell-level completeness guarantees remain intact', () => {
    expect(new Date('not-a-date').toLocaleDateString()).toBe('N/A');
    expect(new Date('18/11/2026').toLocaleDateString()).toBe('N/A');
    expect(formatDate('18/11/2026')).toBe('18-11-2026');
    expect(formatDateTime('18/11/2026, 10:49')).not.toContain('NaN');
    expect(parseCustomDate('bad-date')).toBeNull();

    const { flatObservations } = buildComprehensiveChilliFixture();
    const comp = computeDataCompleteness(flatObservations, [
      { key: 'visualVigor', label: 'Visual Vigor' },
      { key: 'canopyCoverage', label: 'Canopy Coverage' },
      { key: 'plantHeight', label: 'Plant Height' }
    ]);
    expect(comp.totalExpectedCells).toBe(180);
    expect(comp.validCells).toBe(140);
    expect(comp.missingCells).toBe(40);
    expect(comp.completenessPct).toBeCloseTo(77.8, 1);
    expect(comp.trueZeroCells).toBe(1); // Plot 103 = 0 cm plant height
    expect(comp.measuredNonZeroCells).toBe(139);
  });

  it('Scenario 11: Scientific audit verification — p-value typo sanitization, no "equivalent performance" bias, Chartwork mixed stage suppression, and granular data completeness', async () => {
    // 1. P-value typo sanitization
    expect(sanitizeExcelNarrativeText('Leaf Color Score p = 6181')).toBe('Leaf Color Score p = 0.6181');
    expect(sanitizeExcelNarrativeText('Deficiency severity (p = 4262)')).toBe('Deficiency severity (p = 0.4262)');
    expect(sanitizeExcelNarrativeText('Plant Height p = .6375')).toBe('Plant Height p = 0.6375');
    expect(sanitizeExcelNarrativeText('Significant treatment effect with p < 001')).toBe('Significant treatment effect with p < 0.001');

    // 2. Regulatory standard wording on equivalence
    const biasText = 'Statistical analysis showed no significant difference (p > 0.05), suggesting equivalent performance or higher replication variability under field conditions.';
    const sanitized = sanitizeExcelNarrativeText(biasText);
    expect(sanitized).not.toContain('equivalent performance');
    expect(sanitized).not.toContain('suggesting equivalence');
    expect(sanitized).toContain('indicating that no statistically significant treatment differences were detected');

    // 3. Generate complete workbook for inspection
    const { project, trials, flatObservations } = buildComprehensiveChilliFixture();
    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    await gen.processObservationsWithAI();
    gen.validationWarnings = gen.validateData();
    await gen.createNarrativeSheet();
    await gen.createTrialInfoSheet();
    await gen.createAssessmentSummarySheet();
    await gen.createChartworkSheet();

    // 4. Chartwork: Flower stage must NEVER show ratio mean 12.60
    const chartworkWs = gen.workbook.getWorksheet('Chartwork');
    expect(chartworkWs).toBeDefined();
    const chartRows = getWorksheetRows(chartworkWs);
    const flowerTrtRows = chartRows.filter(r =>
      String(r[0] || '').includes('NPK POWDER NEW (with U) (Trt 2)')
    );
    expect(flowerTrtRows.length).toBeGreaterThan(0);
    chartRows.forEach(r => {
      // Check that no cell in Chartwork has the value 12.6 or 12.60 for flower stage
      r.forEach(cellVal => {
        if (typeof cellVal === 'number') {
          expect(cellVal).not.toBeCloseTo(12.6, 2);
        }
      });
    });

    // 5. Assessment Summary: Granular data completeness breakdown
    const summaryWs = gen.workbook.getWorksheet('Assessment Summary');
    const summaryRows = getWorksheetRows(summaryWs);
    const totalMatrixRow = summaryRows.find(r => String(r[0] || '').includes('Total Matrix Cells Evaluated'));
    const validObsRow = summaryRows.find(r => String(r[0] || '').includes('Valid Recorded Observations'));
    const genuineZeroRow = summaryRows.find(r => String(r[0] || '').includes('Genuine Zero Measurements'));
    const unmeasuredRow = summaryRows.find(r => String(r[0] || '').includes('Unmeasured / Missing Cells'));
    const definitionRow = summaryRows.find(r => String(r[0] || '').includes('Data Completeness Definition'));

    expect(totalMatrixRow).toBeDefined();
    expect(validObsRow).toBeDefined();
    expect(genuineZeroRow).toBeDefined();
    expect(unmeasuredRow).toBeDefined();
    expect(definitionRow).toBeDefined();

    // 6. Narrative: Observation timeline & zero "equivalent performance"
    const narrativeWs = gen.workbook.getWorksheet('Narrative');
    const narrativeRows = getWorksheetRows(narrativeWs);
    const timelineRow = narrativeRows.find(r => String(r[0] || '').includes('Observation Timeline'));
    expect(timelineRow).toBeDefined();
    expect(String(timelineRow[1])).toContain('DAA -1');
    expect(String(timelineRow[1])).toContain('DAA 5');

    const keyFindingsCell = narrativeWs.getCell('A6').value;
    expect(typeof keyFindingsCell === 'string' ? keyFindingsCell : '').not.toContain('equivalent performance');

    // 7. Anomaly detection audit trail
    const anomalies = detectAnomalousObservations(flatObservations, [{ key: 'plantHeight', label: 'Plant Height (cm)' }]);
    const plot103Anomaly = anomalies.find(a => a.fieldKey === 'plantHeight' && String(a.plot) === '103');
    expect(plot103Anomaly).toBeDefined();
    expect(plot103Anomaly.message).toContain('Anomalous Value Flag (Audit Trail Preserved)');
    expect(plot103Anomaly.message).toContain('Value is preserved in the raw dataset without alteration');
  });

  it('Scenario 12: Automated Quality Control Suite (8/8 Rules) & Low-Mean CV qualification', async () => {
    const { project, trials, flatObservations } = buildComprehensiveChilliFixture();
    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    await gen.processObservationsWithAI();
    gen.validationWarnings = gen.validateData();
    await gen.createNarrativeSheet();
    await gen.createTrialInfoSheet();
    await gen.createAssessmentSummarySheet();
    await gen.createChartworkSheet();
    await gen.createAOVMeansTable();
    await gen.createANOVASummarySheet();

    // 1. Programmatic Quality Control Audit Suite (8/8 Rules)
    const qcAudit = runReportQualityControlAudit(
      gen.observations,
      gen.activeFields,
      gen.treatmentNames,
      gen.design,
      gen.primaryAnovaResults,
      gen.trial
    );
    expect(qcAudit.allPassed).toBe(true);
    expect(qcAudit.score).toBe('8/8');
    expect(qcAudit.rules).toHaveLength(8);

    // 2. Trial Information sheet renders the 8-rule QC Audit Table
    const infoWs = gen.workbook.getWorksheet('Trial Information');
    const infoRows = getWorksheetRows(infoWs);
    const qcHeaderRow = infoRows.find(r => String(r[0] || '').includes('AUTOMATED REPORT QUALITY CONTROL & REGULATORY AUDIT'));
    expect(qcHeaderRow).toBeDefined();
    expect(String(qcHeaderRow[0])).toContain('8/8 PASSED');

    const rule1Row = infoRows.find(r => String(r[0] || '').includes('Rule 1: P-Value Concordance'));
    const rule8Row = infoRows.find(r => String(r[0] || '').includes('Rule 8: Low-Mean CV Safeguard'));
    expect(rule1Row).toBeDefined();
    expect(rule8Row).toBeDefined();
    expect(String(rule1Row[1])).toContain('PASS');
    expect(String(rule8Row[1])).toContain('PASS');

    // 3. Low-Mean CV qualification in per-assessment-date ANOVA breakdown
    const anovaWs = gen.workbook.getWorksheet('ANOVA Summary');
    const anovaRows = getWorksheetRows(anovaWs);
    const chlorosisDateRows = anovaRows.filter(r =>
      String(r[1] || '').includes('Chlorosis')
    );
    chlorosisDateRows.forEach(r => {
      const cvCell = String(r[8] || '');
      expect(cvCell).not.toContain('210.82%');
      if (Number(r[9] || 0) < 5.0) {
        expect(cvCell).toContain('CV not meaningful due to low mean');
      }
    });

    // 4. Assessment Summary sheet now dynamically discovers Chlorosis Incidence and qualifies constant-zero / near-zero mean CVs (never raw 210.82% or 0% Excellent)
    const summaryWs = gen.workbook.getWorksheet('Assessment Summary');
    const summaryRows = getWorksheetRows(summaryWs);
    const chlorosisSummaryRow = summaryRows.find(r =>
      String(r[0] || '').includes('Chlorosis Incidence')
    );
    expect(chlorosisSummaryRow).toBeDefined();
    expect(String(chlorosisSummaryRow[6])).not.toContain('210.82%');
    expect(String(chlorosisSummaryRow[6])).toMatch(/N\/A – Constant observations|CV not meaningful due to low mean/);
    expect(String(chlorosisSummaryRow[11])).toMatch(/N\/A – Constant observations|Low incidence \/ near-zero mean/);
  });

  it('bridges Flower & Fruit Yield from EfficacyDataJSON into Post-Harvest sheet (in grams), runs Cumulative Yield ANOVA, sorts Chartwork chronologically, and falls back to latest complete post-app date', async () => {
    const startDate = '2026-11-13';
    const project = {
      ID: 'PROJ-YIELD-1',
      Name: 'Marigold Yield Trial',
      Category: 'nutrition',
      Design: 'PotTrial',
      StartDate: startDate,
      PotRows: 4,
      PotCols: 2,
      PotBlocks: 2,
    };
    const treatments = ['Untreated Control', 'NPK Gold'];
    const trials = [];
    for (let rep = 1; rep <= 2; rep++) {
      for (let tIdx = 0; tIdx < treatments.length; tIdx++) {
        const isCtrl = tIdx === 0;
        const baseWt = isCtrl ? 20 + rep * 2 : 35 + rep * 3;
        trials.push({
          ID: `TR-${tIdx + 1}-${rep}`,
          ProjectID: project.ID,
          Category: 'nutrition',
          TrialDesign: 'PotTrial',
          FormulationName: treatments[tIdx],
          IsControl: isCtrl,
          Replication: rep,
          Block: rep,
          PlotNumber: `${tIdx + 1}0${rep}`,
          Date: startDate,
          EfficacyDataJSON: JSON.stringify([
            // Out-of-order dates: incomplete 01-Dec (only 2 of 4 plots!) appears before 12-Nov baseline
            ...(rep === 1 ? [{ date: '2026-12-01', daa: 18, visualVigor: isCtrl ? 7 : 8 }] : []),
            { date: '2026-11-12', daa: -1, visualVigor: 8, plantHeight: 50 },
            // Complete post-application assessment on 18-Nov (all 4 units)
            { date: '2026-11-18', daa: 5, visualVigor: isCtrl ? 8 : 9, plantHeight: isCtrl ? 60 : 68 },
            // Flower yield saved ONLY in EfficacyDataJSON (no HarvestDataJSON!)
            { date: '2026-12-04', daa: 21, flowerCount: isCtrl ? 4 : 8, flowerWeight: baseWt },
            { date: '2026-12-18', daa: 35, flowerCount: isCtrl ? 5 : 9, flowerWeight: baseWt + 5 },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    }

    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    await gen.createChartworkSheet();
    await gen.createPostHarvestSheet();
    await gen.createAOVMeansTable();

    // 1. Synthesized pickings loaded in grams (never mislabeled kg)
    expect(gen.harvestPickings.length).toBe(8);
    expect(gen.harvestPickings[0].yieldUnit).toBe('g/pot');

    const phRows = getWorksheetRows(gen.workbook.getWorksheet('Post-Harvest'));
    const phText = phRows.flat().map(v => String(v ?? '')).join(' | ');
    expect(phText).toContain('Flower Weight (g)');
    expect(phText).toContain('Marketable Yield (g)');
    expect(phText).not.toContain('Marketable Yield (kg)');
    expect(phText).toContain('CUMULATIVE YIELD ANOVA (g');
    expect(phText).toContain('Mass Obs');
    expect(phText).toContain('Cumulative Yield Treatment Means & LSD Groupings');

    // Verify Cumulative Yield ANOVA row uses actual snake_case keys (non-zero numeric DF, SS, MS, F-Value, LSD)
    const anovaSecIdx = phRows.findIndex(r => String(r[0] || '').includes('2b. CUMULATIVE YIELD ANOVA'));
    expect(anovaSecIdx).toBeGreaterThan(-1);
    const trtAnovaRow = phRows[anovaSecIdx + 2];
    expect(trtAnovaRow[0]).toBe('Treatment');
    expect(Number(trtAnovaRow[1])).toBeGreaterThan(0); // DF
    expect(Number(trtAnovaRow[2])).toBeGreaterThan(0); // SS
    expect(Number(trtAnovaRow[3])).toBeGreaterThan(0); // MS
    expect(Number(trtAnovaRow[4])).toBeGreaterThan(0); // F-Value
    expect(Number.isFinite(Number(trtAnovaRow[6]))).toBe(true); // numeric LSD (0.05)
    expect(Number(trtAnovaRow[6])).toBeGreaterThan(0);
    expect(phRows.some(r => r[0] === 'Replications (Block)')).toBe(true);
    expect(phRows.some(r => r[0] === 'Error')).toBe(true);
    expect(phRows.some(r => r[0] === 'Total')).toBe(true);

    // 2. Chartwork columns sorted strictly chronologically and baseline suppresses % improvement
    const cwWs = gen.workbook.getWorksheet('Chartwork');
    const cwHeaders = cwWs.getRow(3).values.slice(1);
    expect(cwHeaders[1]).toBe('12-Nov-2026');
    expect(cwHeaders[2]).toBe('18-Nov-2026');
    expect(cwHeaders[3]).toBe('01-Dec-2026');
    const cwRows = getWorksheetRows(cwWs);
    const impRow = cwRows.find(r => String(r[0] || '').includes('Improvement of NPK Gold'));
    expect(impRow).toBeDefined();
    expect(impRow[1]).toBe('N/A – Pre-App Baseline');

    // 3. Incomplete 01-Dec date (2/4 units) falls back to complete 18-Nov date (4/4 units)
    const vigorSlice = selectIndependentAssessmentSlice(gen.observations, 'visualVigor', {
      trialStartDate: startDate,
      expectedTreatments: 2,
    });
    expect(vigorSlice.analyzedDate).toBe('2026-11-18');
    expect(vigorSlice.sliceData.length).toBe(4);

    // 4. Rule 5 reports dynamic flagged plots rather than hardcoded "Plot 103 = 0 cm"
    const qcAudit = runReportQualityControlAudit(
      gen.observations,
      gen.activeFields,
      gen.treatmentNames,
      gen.design,
      null,
      gen.trial
    );
    const rule5 = qcAudit.rules.find(r => r.ruleNumber === 5);
    expect(rule5.finding).not.toContain('Plot 103 = 0 cm');
  });

  it('computes Post-Harvest % Yield Gain vs Control per plot so unbalanced pot counts show +0.0% instead of +100.0%', async () => {
    const project = {
      ID: 'PROJ-UNBAL-1',
      Name: 'Unbalanced Pot Yield',
      Category: 'nutrition',
      Design: 'PotTrial',
      StartDate: '2026-11-13',
      PotBlocks: 2,
    };
    const trials = [
      // Control: 1 plot per block (2 plots total), each 50g cumulative flower weight
      {
        ID: 'C-1', ProjectID: project.ID, Category: 'nutrition', TrialDesign: 'PotTrial',
        FormulationName: 'Untreated Control', IsControl: true, Replication: 1, Block: 1, PlotNumber: '101', Date: '2026-11-13',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-12-04', daa: 21, flowerWeight: 20 }, { date: '2026-12-18', daa: 35, flowerWeight: 30 }]),
        HarvestDataJSON: '{}',
      },
      {
        ID: 'C-2', ProjectID: project.ID, Category: 'nutrition', TrialDesign: 'PotTrial',
        FormulationName: 'Untreated Control', IsControl: true, Replication: 2, Block: 2, PlotNumber: '102', Date: '2026-11-13',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-12-04', daa: 21, flowerWeight: 20 }, { date: '2026-12-18', daa: 35, flowerWeight: 30 }]),
        HarvestDataJSON: '{}',
      },
      // Treated: 2 plots per block (4 plots total), identical 50g per plot cumulative flower weight
      {
        ID: 'T-1A', ProjectID: project.ID, Category: 'nutrition', TrialDesign: 'PotTrial',
        FormulationName: 'NPK Balanced', IsControl: false, Replication: 1, Block: 1, PlotNumber: '201', Date: '2026-11-13',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-12-04', daa: 21, flowerWeight: 20 }, { date: '2026-12-18', daa: 35, flowerWeight: 30 }]),
        HarvestDataJSON: '{}',
      },
      {
        ID: 'T-1B', ProjectID: project.ID, Category: 'nutrition', TrialDesign: 'PotTrial',
        FormulationName: 'NPK Balanced', IsControl: false, Replication: 1, Block: 1, PlotNumber: '202', Date: '2026-11-13',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-12-04', daa: 21, flowerWeight: 20 }, { date: '2026-12-18', daa: 35, flowerWeight: 30 }]),
        HarvestDataJSON: '{}',
      },
      {
        ID: 'T-2A', ProjectID: project.ID, Category: 'nutrition', TrialDesign: 'PotTrial',
        FormulationName: 'NPK Balanced', IsControl: false, Replication: 2, Block: 2, PlotNumber: '203', Date: '2026-11-13',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-12-04', daa: 21, flowerWeight: 20 }, { date: '2026-12-18', daa: 35, flowerWeight: 30 }]),
        HarvestDataJSON: '{}',
      },
      {
        ID: 'T-2B', ProjectID: project.ID, Category: 'nutrition', TrialDesign: 'PotTrial',
        FormulationName: 'NPK Balanced', IsControl: false, Replication: 2, Block: 2, PlotNumber: '204', Date: '2026-11-13',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-12-04', daa: 21, flowerWeight: 20 }, { date: '2026-12-18', daa: 35, flowerWeight: 30 }]),
        HarvestDataJSON: '{}',
      },
    ];

    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    await gen.createPostHarvestSheet();
    const phRows = getWorksheetRows(gen.workbook.getWorksheet('Post-Harvest'));
    const sec2Idx = phRows.findIndex(r => String(r[0] || '').includes('2. CUMULATIVE HARVEST YIELD SUMMARY'));
    expect(sec2Idx).toBeGreaterThan(-1);
    const treatedRow = phRows.slice(sec2Idx + 2).find(r => r[0] === 'NPK Balanced');
    expect(treatedRow).toBeDefined();
    expect(treatedRow[1]).toBe(4); // 4 distinct plots
    expect(treatedRow[5]).toBe(50); // Mean Cumulative Yield / Plot = 50g
    expect(treatedRow[8]).toBe(200); // Raw summed marketable = 200g
    expect(treatedRow[12]).toBe('+0.0%'); // NOT +100.0%!
  });

  it('reports flower/fruit yield in compileAgronomicInterpretation, uses exact Student t 95% CIs, flags zero on positive 0-10 health scale, writes 1 row per real pot with 1–2 pot methodology, and aligns Charts X-axis by harvestDate', async () => {
    // 1. compileAgronomicInterpretation reports recorded flower/fruit yield (never claims "No harvest or yield observations were recorded")
    const interpPickings = [
      { treatmentName: 'Untreated Control', treatmentNumber: 1, rep: 1, plotNumber: '101', harvestDate: '2026-12-04', actualMarketableWeight: 20, flowerWeight: 20, yieldUnit: 'g/pot' },
      { treatmentName: 'Untreated Control', treatmentNumber: 1, rep: 2, plotNumber: '102', harvestDate: '2026-12-04', actualMarketableWeight: 22, flowerWeight: 22, yieldUnit: 'g/pot' },
      { treatmentName: 'NPK Gold', treatmentNumber: 2, rep: 1, plotNumber: '201', harvestDate: '2026-12-04', actualMarketableWeight: 40, flowerWeight: 40, yieldUnit: 'g/pot' },
      { treatmentName: 'NPK Gold', treatmentNumber: 2, rep: 2, plotNumber: '202', harvestDate: '2026-12-04', actualMarketableWeight: 44, flowerWeight: 44, yieldUnit: 'g/pot' },
    ];
    const interpText = compileAgronomicInterpretation(
      [{ date: '2026-12-04', daa: 21, treatment: 'Untreated Control', treatmentNumber: 1, rep: 1, flowerWeight: 20 }],
      [],
      ['Untreated Control', 'NPK Gold'],
      'nutrition',
      'PotTrial',
      '2026-11-13',
      interpPickings
    );
    expect(interpText).toContain('Flower Yield Summary');
    expect(interpText).not.toContain('Cumulative Harvest');
    expect(interpText).toContain('g/pot');
    expect(interpText).not.toContain('No harvest or yield observations were recorded');

    // 2. calculateAnovaRCB uses exact Student's t critical value (n - 1 df) rather than 1.96
    const ciRows = [
      { treatmentNumber: 1, rep: 1, date: '2026-11-18', daa: 5, plantHeight: 10 },
      { treatmentNumber: 1, rep: 2, date: '2026-11-18', daa: 5, plantHeight: 14 },
      { treatmentNumber: 1, rep: 3, date: '2026-11-18', daa: 5, plantHeight: 12 },
      { treatmentNumber: 2, rep: 1, date: '2026-11-18', daa: 5, plantHeight: 20 },
      { treatmentNumber: 2, rep: 2, date: '2026-11-18', daa: 5, plantHeight: 26 },
      { treatmentNumber: 2, rep: 3, date: '2026-11-18', daa: 5, plantHeight: 23 },
    ];
    const ciRes = calculateAnovaRCB(ciRows, 'plantHeight', 'nutrition', 'RCBD', {
      trialStartDate: '2026-11-13',
      expectedTreatments: 2,
    });
    const tm1 = ciRes.treatmentMeans[1];
    const expectedT = getStudentTCritical(0.05, tm1.n - 1);
    expect(expectedT).toBeGreaterThan(1.96); // df=2 -> t ≈ 4.303
    expect(tm1.ci_upper - tm1.mean).toBeCloseTo(expectedT * tm1.se, 4);
    expect(tm1.mean - tm1.ci_lower).toBeCloseTo(expectedT * tm1.se, 4);

    // 3. detectAnomalousObservations flags leafGlossScore = 0 when dataset median >= 5
    const glossObs = [
      { plot: '101', treatment: 'Control', date: '2026-11-18', leafGlossScore: 7 },
      { plot: '102', treatment: 'Control', date: '2026-11-18', leafGlossScore: 7 },
      { plot: '201', treatment: 'NPK', date: '2026-11-18', leafGlossScore: 8 },
      { plot: '202', treatment: 'NPK', date: '2026-11-18', leafGlossScore: 7 },
      { plot: '204', treatment: 'NPK', date: '2026-11-18', leafGlossScore: 0 },
    ];
    const glossAnomalies = detectAnomalousObservations(glossObs, [{ key: 'leafGlossScore', label: 'Leaf Gloss / Luster (0-10)', min: 0, max: 10 }]);
    expect(glossAnomalies.some(a => a.fieldKey === 'leafGlossScore' && a.value === 0 && String(a.plot) === '204')).toBe(true);

    // 4. 32-pot unbalanced PotTrial: 1 row per real pot observation (no duplicate Pot A / Pot B) & "1–2 pots" wording
    const project = {
      ID: 'PROJ-32-UNBAL',
      Name: 'Unbalanced 32 Pot Trial',
      Category: 'nutrition',
      Design: 'PotTrial',
      StartDate: '2026-11-13',
      PotRows: 8,
      PotCols: 4,
      PotBlocks: 4,
    };
    const trials32 = [];
    // 2 control treatments × 4 blocks × 1 pot = 8 pots
    ['Untreated Control', 'Control'].forEach((tName, cIdx) => {
      for (let b = 1; b <= 4; b++) {
        trials32.push({
          ID: `C-${cIdx}-${b}`,
          ProjectID: project.ID,
          Category: 'nutrition',
          TrialDesign: 'PotTrial',
          FormulationName: tName,
          IsControl: true,
          Replication: b,
          Block: b,
          PlotNumber: `${cIdx + 1}0${b}`,
          PotLabel: `R${b}C${cIdx + 1}`,
          Date: '2026-11-13',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-11-18', daa: 5, plantHeight: 60 + b },
            // Control skipped 04-Dec, picked on 18-Dec (picking #1 on 18-Dec!)
            { date: '2026-12-18', daa: 35, flowerWeight: 25 },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });
    // 3 treated arms × 4 blocks × 2 pots = 24 pots -> 8 + 24 = 32 pots total!
    ['Trt A', 'Trt B', 'Trt C'].forEach((tName, tIdx) => {
      for (let b = 1; b <= 4; b++) {
        for (let p = 1; p <= 2; p++) {
          trials32.push({
            ID: `T-${tIdx}-${b}-${p}`,
            ProjectID: project.ID,
            Category: 'nutrition',
            TrialDesign: 'PotTrial',
            FormulationName: tName,
            IsControl: false,
            Replication: b,
            Block: b,
            PlotNumber: `${tIdx + 3}0${b}${p}`,
            PotLabel: `R${b}P${tIdx + 3}-${p}`,
            Date: '2026-11-13',
            EfficacyDataJSON: JSON.stringify([
              { date: '2026-11-18', daa: 5, plantHeight: 65 + tIdx + b },
              { date: '2026-12-04', daa: 21, flowerWeight: 18 },
              { date: '2026-12-18', daa: 35, flowerWeight: 32 },
            ]),
            HarvestDataJSON: '{}',
          });
        }
      }
    });
    expect(trials32).toHaveLength(32);

    const gen32 = new AdvancedReportGenerator(trials32, 'nutrition', project);
    await gen32.createTrialInfoSheet();
    await gen32.createAssessmentDataSheet();
    await gen32.createChartsSheet();

    const dataWsRows = getWorksheetRows(gen32.workbook.getWorksheet('Assessment Data Summary'));
    // Header + exact count of real observations (no duplicated Pot A / Pot B rows!)
    expect(dataWsRows.length - 1).toBe(gen32.observations.length);
    expect(dataWsRows.slice(1).some(r => r[6] === 'Pot A' || r[6] === 'Pot B')).toBe(false);

    const infoRows32 = getWorksheetRows(gen32.workbook.getWorksheet('Trial Information'));
    const infoText32 = infoRows32.flat().map(v => String(v ?? '')).join(' | ');
    expect(infoText32).toContain('1–2');
    expect(infoText32).toContain('unbalanced subsampling');

    // 5. Charts X-axis is aligned chronologically by harvestDate (04-Dec P1, 18-Dec P2)
    expect(gen32._lastPostHarvestChart).toBeDefined();
    expect(gen32._lastPostHarvestChart.labels).toEqual(['04-Dec-2026 (P1)', '18-Dec-2026 (P2)']);
    // Untreated Control skipped 04-Dec -> index 0 MUST be null, index 1 MUST be 25
    const ctrlDs = gen32._lastPostHarvestChart.datasets.find(ds => ds.label.includes('Untreated Control'));
    expect(ctrlDs.data[0]).toBeNull();
    expect(ctrlDs.data[1]).toBe(25);
  });

  it('guards bulk-divided zero-error variance ANOVA, enforces Protected LSD, sorts Narrative/Post-Harvest dates, and avoids self-comparing Untreated Control in fallback conclusions', async () => {
    // (a) Bulk-divided decimal replicate flower weights (identical across Rep 1–4 within each treatment, different across treatments)
    const bulkRows = [];
    const trtVals = [12.33, 17.67, 24.11, 31.45, 27.89];
    trtVals.forEach((wt, tIdx) => {
      for (let rep = 1; rep <= 4; rep++) {
        bulkRows.push({
          treatmentNumber: tIdx + 1,
          treatment: tIdx === 0 ? 'Untreated Control' : `NPK-${tIdx}`,
          rep,
          date: '2026-12-31',
          daa: 48,
          flowerWeight: wt,
        });
      }
    });
    const zeroErrAnova = calculateAnovaRCB(bulkRows, 'flowerWeight', 'nutrition', 'RCBD', {
      trialStartDate: '2026-11-13',
      expectedTreatments: 5,
    });
    expect(zeroErrAnova.ineligible).toBe(true);
    expect(zeroErrAnova.ineligibleReason).toBe('zero_error_variance');
    expect(zeroErrAnova.error).toContain('Zero within-treatment block error variance');
    expect(zeroErrAnova.p_value).toBeNull();
    // LSD groups MUST all stay 'a' (never a, b, c, d, e)
    Object.values(zeroErrAnova.treatmentMeans).forEach(tm => {
      expect(tm.group).toBe('a');
    });

    // (b) Protected LSD when overall ANOVA is NOT significant (p >= 0.05) — all treatments stay group 'a'
    const nonSigRows = [
      { treatmentNumber: 1, rep: 1, date: '2026-12-18', daa: 35, flowerWeight: 10 },
      { treatmentNumber: 1, rep: 2, date: '2026-12-18', daa: 35, flowerWeight: 30 },
      { treatmentNumber: 1, rep: 3, date: '2026-12-18', daa: 35, flowerWeight: 14 },
      { treatmentNumber: 2, rep: 1, date: '2026-12-18', daa: 35, flowerWeight: 30 },
      { treatmentNumber: 2, rep: 2, date: '2026-12-18', daa: 35, flowerWeight: 12 },
      { treatmentNumber: 2, rep: 3, date: '2026-12-18', daa: 35, flowerWeight: 18 },
      { treatmentNumber: 3, rep: 1, date: '2026-12-18', daa: 35, flowerWeight: 12 },
      { treatmentNumber: 3, rep: 2, date: '2026-12-18', daa: 35, flowerWeight: 10 },
      { treatmentNumber: 3, rep: 3, date: '2026-12-18', daa: 35, flowerWeight: 26 },
    ];
    const nonSigAnova = calculateAnovaRCB(nonSigRows, 'flowerWeight', 'nutrition', 'RCBD', {
      trialStartDate: '2026-11-13',
      expectedTreatments: 3,
    });
    expect(nonSigAnova.error).toBeUndefined();
    expect(nonSigAnova.p_value).toBeGreaterThanOrEqual(0.05);
    Object.values(nonSigAnova.treatmentMeans).forEach(tm => {
      expect(tm.group).toBe('a');
    });

    // (c) compileAgronomicInterpretation distinguishes zero_error_variance from identical-across-all-treatments
    const interp = compileAgronomicInterpretation(
      bulkRows,
      [{ key: 'flowerWeight', label: 'Flower Weight (g)' }],
      ['Untreated Control', 'NPK-1', 'NPK-2', 'NPK-3', 'NPK-4'],
      'nutrition',
      'RCBD',
      '2026-11-13'
    );
    expect(interp).toContain('zero variance');
    expect(interp).not.toContain('Measurements were identical across all treatments and replicates');

    // (d) Project-wide report with Untreated Control first and unsorted bulk-divided picking dates
    const project = {
      ID: 'PROJ-BULK-1',
      Name: 'Bulk Divided Flower Weight Trial',
      Category: 'nutrition',
      Design: 'PotTrial',
      StartDate: '2026-11-13',
      PotBlocks: 4,
    };
    const trials = [];
    trtVals.forEach((wt, tIdx) => {
      const tName = tIdx === 0 ? 'Untreated Control' : `NPK-${tIdx}`;
      for (let rep = 1; rep <= 4; rep++) {
        trials.push({
          ID: `B-${tIdx}-${rep}`,
          ProjectID: project.ID,
          Category: 'nutrition',
          TrialDesign: 'PotTrial',
          FormulationName: tName,
          IsControl: tIdx === 0,
          Replication: rep,
          Block: rep,
          PlotNumber: `${tIdx + 1}0${rep}`,
          Date: '2026-11-13',
          // Intentionally unsorted dates: 31-Dec, 04-Dec, 18-Dec
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-12-31', daa: 48, flowerWeight: wt },
            { date: '2026-12-04', daa: 21, flowerWeight: wt },
            { date: '2026-12-18', daa: 35, flowerWeight: wt },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });

    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    expect(gen.activeFields.some(f => ['pooledTotal', 'plantsInUnit', 'isPooled', 'harvestUnit'].includes(f.key))).toBe(false);
    await gen.createNarrativeSheet();
    await gen.createPostHarvestSheet();

    const narrWs = gen.workbook.getWorksheet('Narrative');
    const narrRows = getWorksheetRows(narrWs);
    const sigRow = narrRows.find(r => r[0] === 'Statistical Significance Detected');
    expect(sigRow).toBeDefined();
    expect(String(sigRow[1])).toContain('No');

    // Fallback Study Conclusions must NEVER compare "Untreated Control" against "the untreated control"
    const conclusionVal = String(narrWs.getCell('A17').value || '');
    expect(conclusionVal).not.toMatch(/Treatment\s+"Untreated Control".*untreated control/i);

    // Observation Timeline dates sorted chronologically (04-Dec -> 18-Dec -> 31-Dec)
    const timelineRow = narrRows.find(r => r[0] === 'Observation Timeline');
    expect(timelineRow).toBeDefined();
    const timelineStr = String(timelineRow[1]);
    expect(timelineStr.indexOf('04-Dec')).toBeLessThan(timelineStr.indexOf('18-Dec'));
    expect(timelineStr.indexOf('18-Dec')).toBeLessThan(timelineStr.indexOf('31-Dec'));

    // Post-Harvest Section 3 date headers sorted chronologically
    const phRows = getWorksheetRows(gen.workbook.getWorksheet('Post-Harvest'));
    const flHdrIdx = phRows.findIndex(r => String(r[0] || '').includes('Flower Weight (g) - Treatment Averages'));
    expect(flHdrIdx).toBeGreaterThan(-1);
    const flDateCols = phRows[flHdrIdx + 1].slice(1).map(String);
    expect(flDateCols[0]).toContain('04-Dec');
    expect(flDateCols[1]).toContain('18-Dec');
    expect(flDateCols[2]).toContain('31-Dec');
  });

  it('Marigold 8-row × 3-picking Horizontal Stripe bulk harvest: row-unit 1-way CRD ANOVA, Split-Plot-in-Time exact match, stale name sync, non-randomized stripe label, and intact plant-level metrics', async () => {
    const project = {
      ID: 'PROJ-MARIGOLD-8R',
      Name: 'Marigold Horizontal Stripe Trial',
      Category: 'nutrition',
      Design: 'PotTrial',
      PotLayout: 'stripe',
      PotStripeDirection: 'Horizontal Rows',
      PotRows: 8,
      PotCols: 4,
      PotBlocks: 4,
      StartDate: '2026-11-13',
    };

    const rowDefs = [
      { row: 1, trt: 'Untreated Control', isCtrl: true, staleObsTrt: 'Untreated Control', picks: [44.25, 24.25, 29.50] },
      { row: 2, trt: 'NPK POWDER NEW ( with U)', isCtrl: false, staleObsTrt: 'NPK POWDER NEW ( with U)', picks: [23.00, 23.50, 35.00] },
      { row: 3, trt: 'NPK POWDER NEW ( with U)', isCtrl: false, staleObsTrt: 'NPK POWDER NEW ( with U)', picks: [32.75, 13.50, 40.50] },
      { row: 4, trt: 'NPK POWDER OLD', isCtrl: false, staleObsTrt: 'NPK POWDER OLD', picks: [31.50, 11.00, 35.75] },
      { row: 5, trt: 'NPK POWDER OLD', isCtrl: false, staleObsTrt: 'NPK POWDER OLD', picks: [42.00, 8.00, 45.25] },
      { row: 6, trt: 'NPK POWDER NEW ( without U)', isCtrl: false, staleObsTrt: 'NPK POWDER NEW ( without U)', picks: [28.75, 12.50, 23.00] },
      { row: 7, trt: 'NPK POWDER NEW ( without U)', isCtrl: false, staleObsTrt: 'NPK POWDER NEW ( without U)', picks: [40.25, 14.50, 55.75] },
      // Row 8 deliberately carries stale obs.treatment = 'Control' while live FormulationName is 'Untreated Control'
      { row: 8, trt: 'Untreated Control', isCtrl: true, staleObsTrt: 'Control', picks: [18.50, 10.00, 40.50] },
    ];

    const trials = [];
    rowDefs.forEach(({ row, trt, isCtrl, staleObsTrt, picks }) => {
      for (let col = 1; col <= 4; col++) {
        trials.push({
          ID: `M-R${row}C${col}`,
          ProjectID: project.ID,
          Category: 'nutrition',
          TrialDesign: 'PotTrial',
          FormulationName: trt,
          IsControl: isCtrl,
          PotRow: row,
          PotCol: col,
          Replication: String(col),
          Block: col,
          PlotNumber: String(row * 100 + col),
          PotLabel: `R${row}C${col}`,
          Date: '2026-11-13',
          EfficacyDataJSON: JSON.stringify([
            // Plant-level vegetative metric VARIES within row with realistic non-additive variation (must NOT be collapsed as bulk!)
            { date: '2026-11-18', daa: 5, treatment: staleObsTrt, plantHeight: 50 + row + col * 2.5 + ((row * col) % 3) * 1.2 },
            // Bulk-divided flower weight IDENTICAL across all 4 plants in each row
            { date: '2026-12-04', daa: 21, treatment: staleObsTrt, flowerWeight: picks[0] },
            { date: '2026-12-18', daa: 35, treatment: staleObsTrt, flowerWeight: picks[1] },
            { date: '2026-12-31', daa: 48, treatment: staleObsTrt, flowerWeight: picks[2] },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });

    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    const stripeOpts = gen.getPotStripeOptions();

    // 1. Live treatment names win over stale obs.treatment ('Control')
    expect(gen.observations.some(o => o.treatment === 'Control')).toBe(false);
    expect(gen.treatmentNames).not.toContain('Control');
    expect(gen.observations.filter(o => o.potRow === 8).every(o => o.treatment === 'Untreated Control')).toBe(true);

    // 2. Plant-level vegetative metric is NOT detected as row-bulk
    expect(detectRowLevelBulkMetric(gen.observations, 'plantHeight', stripeOpts).isRowBulk).toBe(false);
    // Bulk-divided flower weight IS detected as row-bulk (8 rows × 4 plants/row)
    const flBulk = detectRowLevelBulkMetric(
      gen.observations.filter(o => o.date === '31-Dec-2026'),
      'flowerWeight',
      stripeOpts
    );
    expect(flBulk.isRowBulk).toBe(true);
    expect(flBulk.rowCount).toBe(8);
    expect(flBulk.avgSubsamplesPerRow).toBe(4);

    // 3. Build Narrative, Trial Information, Assessment Data Summary, Post-Harvest, AOV Means Table, ANOVA Summary
    await gen.createNarrativeSheet();
    await gen.createTrialInfoSheet();
    await gen.createAssessmentDataSheet();
    await gen.createPostHarvestSheet();
    await gen.createAOVMeansTable();
    await gen.createANOVASummarySheet();

    // Verify exact cumulative means, collapsed Section 1 (1 row per physical Row × Date), and deduplicated Section 2 sums
    const phRows = getWorksheetRows(gen.workbook.getWorksheet('Post-Harvest'));
    const sec1Idx = phRows.findIndex(r => String(r[0] || '').includes('1. SEQUENTIAL HARVEST PICKINGS LOG'));
    expect(String(phRows[sec1Idx][0])).toContain('Collapsed to 1 Row per Physical Row × Date');
    const sec2Idx = phRows.findIndex(r => String(r[0] || '').includes('2. CUMULATIVE HARVEST YIELD SUMMARY'));
    // 8 rows × 3 dates = 24 unit-date rows (NOT 96 duplicated plot rows)
    const sec1DataRows = phRows.slice(sec1Idx + 2, sec2Idx).filter(r => String(r[0] || '').startsWith('Picking '));
    expect(sec1DataRows.length).toBe(24);
    expect(Number(sec1DataRows[0][4])).toBe(4); // dynamic Plants Harvested
    expect(Number(sec1DataRows[0][5])).toBeCloseTo(177.0, 2); // Row 1 pooled total (44.25 × 4)
    expect(Number(sec1DataRows[0][6])).toBeCloseTo(44.25, 2); // Derived mean / plant

    const sec2Header = phRows[sec2Idx + 1].map(String);
    expect(sec2Header.some(h => h.includes('Sum of Unit Derived Means'))).toBe(false);
    expect(sec2Header[8]).toContain('Total Pooled Harvest — All Plants');
    const sec2Rows = phRows.slice(sec2Idx + 2, sec2Idx + 6);
    const unitsByTrt = Object.fromEntries(sec2Rows.map(r => [r[0], Number(r[1])]));
    const meanByTrt = Object.fromEntries(sec2Rows.map(r => [r[0], Number(r[5])]));
    const pooledAllPlantsByTrt = Object.fromEntries(sec2Rows.map(r => [r[0], Number(r[8])]));
    expect(unitsByTrt['Untreated Control']).toBe(2); // 2 physical rows, NOT 8 duplicated plots
    expect(meanByTrt['Untreated Control']).toBeCloseTo(83.50, 3);
    expect(meanByTrt['NPK POWDER NEW ( with U)']).toBeCloseTo(84.125, 3);
    expect(meanByTrt['NPK POWDER OLD']).toBeCloseTo(86.75, 3);
    expect(meanByTrt['NPK POWDER NEW ( without U)']).toBeCloseTo(87.375, 3);
    expect(pooledAllPlantsByTrt['Untreated Control']).toBeCloseTo(668.00, 2); // actual physical scale total across 8 plants

    // Default on non-randomized stripe suppresses inferential ANOVA, F, p, LSD, and Split-Plot-in-Time
    const sec2bIdx = phRows.findIndex(r => String(r[0] || '').includes('2b. CUMULATIVE YIELD DESCRIPTIVE SUMMARY'));
    expect(sec2bIdx).toBeGreaterThan(-1);
    expect(String(phRows[sec2bIdx][0])).toContain('Descriptive Only — Non-Randomized Row Stripe');
    expect(phRows.findIndex(r => String(r[0] || '').includes('2c. SPLIT-PLOT-IN-TIME'))).toBe(-1);

    // Non-randomized stripe suppresses inferential ANOVA for BOTH vegetative (plantHeight) and bulk harvest (flowerWeight)
    const defaultFl = calculateAnovaRCB(gen.observations, 'flowerWeight', 'nutrition', 'PotTrial', {
      ...stripeOpts, expectedTreatments: 4, fieldLabel: 'Flower Weight (g)'
    });
    expect(defaultFl.ineligible).toBe(true);
    expect(defaultFl.ineligibleReason).toBe('non_randomized_stripe');
    expect(defaultFl.eligibilityReason).toBe('non_randomized_stripe');
    expect(defaultFl.f_value).toBeNull();
    expect(defaultFl.p_value).toBeNull();
    expect(defaultFl.lsd).toBeNull();
    expect(defaultFl.limitations).toMatch(/non-randomized/i);
    expect(defaultFl.treatmentMeans[1].median).toBeDefined();
    expect(defaultFl.treatmentMeans[1].min).toBeDefined();
    expect(defaultFl.treatmentMeans[1].max).toBeDefined();
    expect(defaultFl.treatmentMeans[1].group).toBe('');

    const defaultHt = calculateAnovaRCB(gen.observations, 'plantHeight', 'nutrition', 'PotTrial', {
      ...stripeOpts, expectedTreatments: 4, fieldLabel: 'Plant Height (cm)'
    });
    expect(defaultHt.ineligibleReason).toBe('non_randomized_stripe');
    expect(defaultHt.f_value).toBeNull();
    expect(defaultHt.p_value).toBeNull();
    expect(defaultHt.lsd).toBeNull();

    // AnalysisEngine (analysisUtils.js) aligns: suppresses RCBD/CRD ANOVA on non-randomized stripe
    const appState = { projects: [project], blocks: [{ ID: 'BLK-1', ProjectID: project.ID }], trials };
    const stripeEngine = new AnalysisEngine(project.ID, appState, () => appState);
    const engineRes = await stripeEngine.analyze('plantHeight', null, null, { persist: false });
    expect(engineRes.ineligibleReason).toBe('non_randomized_stripe');
    expect(engineRes.anova.fVal).toBeNull();
    expect(engineRes.anova.pVal).toBeNull();
    expect(engineRes.postHoc.letters).toEqual({});
    expect(Object.keys(engineRes.means).length).toBeGreaterThanOrEqual(4);

    // Explicit opt-in exploratory CRD still reproduces exact 1-way CRD math & truncates negative lower CI at 0
    const cumRowsOptIn = [];
    const byPlot = new Map();
    gen.harvestPickings.forEach(p => {
      const k = `${p.treatmentNumber}_${p.plotNumber}_${p.rep}`;
      if (!byPlot.has(k)) {
        byPlot.set(k, { treatment: p.treatmentName, treatmentNumber: p.treatmentNumber, rep: p.rep, plot: p.plotNumber, potRow: p.potRow, potCol: p.potCol, date: 'CUMULATIVE', daa: 999, cumulativeYield: 0 });
      }
      byPlot.get(k).cumulativeYield += Number(p.flowerWeight || 0);
    });
    byPlot.forEach(v => cumRowsOptIn.push(v));
    const optInCrd = calculateAnovaRCB(cumRowsOptIn, 'cumulativeYield', 'nutrition', 'PotTrial', {
      ...stripeOpts, expectedTreatments: 4, fieldLabel: 'Cumulative Yield (g)', allowExploratoryStripeCrd: true
    });
    expect(optInCrd.df_treatment).toBe(3);
    expect(optInCrd.df_error).toBe(4);
    expect(optInCrd.f_value).toBeCloseTo(0.0177, 3);
    expect(optInCrd.p_value).toBeCloseTo(0.9963, 3);
    expect(optInCrd.lsd).toBeCloseTo(56.36, 1);
    expect(optInCrd.cv).toBeCloseTo(23.76, 1);
    expect(optInCrd.treatmentMeans[1].ci_lower).toBe(0);
    expect(optInCrd.treatmentMeans[1].ci_truncated_zero).toBe(true);

    // Split-Plot-in-Time math helper still verifies exact conservation independently
    const spRecords = gen.harvestPickings.map(p => ({
      unitKey: p.potRow, dateKey: p.harvestDate, treatmentNumber: p.treatmentNumber, pickYield: Number(p.flowerWeight || 0)
    }));
    const spAnova = calculateSplitPlotInTimeANOVA(spRecords, 'pickYield');
    expect(spAnova.conservationVerified).toBe(true);
    expect(spAnova.treatment.f).toBeCloseTo(0.0177, 3);
    expect(spAnova.treatment.p).toBeCloseTo(0.9963, 3);
    expect(spAnova.date.df).toBe(2);
    expect(spAnova.date.f).toBeCloseTo(12.6133, 3);
    expect(spAnova.date.p).toBeCloseTo(0.0034, 3);
    expect(spAnova.treatmentByDate.df).toBe(6);
    expect(spAnova.treatmentByDate.f).toBeCloseTo(0.3722, 3);
    expect(spAnova.treatmentByDate.p).toBeCloseTo(0.8775, 3);
    expect(spAnova.df_total).toBe(23);

    // 5. Zero stale "Control" strings in Assessment Data Summary (only "Untreated Control")
    const dataRows = getWorksheetRows(gen.workbook.getWorksheet('Assessment Data Summary')).slice(1);
    expect(dataRows.some(r => String(r[5]) === 'Control')).toBe(false);
    expect(dataRows.length).toBe(gen.observations.length); // All raw plant records preserved!

    // 6. Accurate non-randomized stripe design label (NEVER "RCBD Pot Trial") & DESCRIPTIVE ONLY in ANOVA Summary
    const narrText = getWorksheetRows(gen.workbook.getWorksheet('Narrative')).flat().map(String).join(' | ');
    const infoText = getWorksheetRows(gen.workbook.getWorksheet('Trial Information')).flat().map(String).join(' | ');
    const anovaText = getWorksheetRows(gen.workbook.getWorksheet('ANOVA Summary')).flat().map(String).join(' | ');
    expect(narrText).toContain('Pot Trial (Horizontal Stripe Layout — Non-Randomized)');
    expect(narrText).not.toContain('RCBD Pot Trial');
    expect(infoText).toContain('Pot Trial (Horizontal Stripe Layout — Non-Randomized)');
    expect(infoText).not.toContain('RCBD Pot Trial');
    expect(anovaText).toContain('DESCRIPTIVE ONLY');
    expect(anovaText).not.toContain('LSD=0.7548');

    // 7. compileAgronomicInterpretation reports descriptive stats & non-randomized limitation (no F/p/LSD, no zero_error_variance contradiction)
    const interp = compileAgronomicInterpretation(
      gen.observations,
      gen.activeFields,
      gen.treatmentNames,
      'nutrition',
      'PotTrial',
      project.StartDate,
      gen.harvestPickings,
      stripeOpts
    );
    expect(interp).toContain('DESCRIPTIVE ONLY');
    expect(interp).toMatch(/non-randomized/i);
    expect(interp).not.toContain('zero variance');

    // 8. QC Audit Rule 3 dynamically FLAGS non-randomized stripe layout (NEVER hardcoded PASS — 16)
    const qcAudit = runReportQualityControlAudit(gen.observations, gen.activeFields, gen.treatmentNames, gen.design, null, gen.trial, stripeOpts);
    const rule3 = qcAudit.rules.find(r => r.ruleNumber === 3);
    expect(rule3.passed).toBe(false);
    expect(rule3.finding).toContain('FLAG — Non-randomized horizontal stripe layout');
    expect(rule3.finding).toContain('8 physical rows');

    // 9. planInPlacePotLayoutUpdate syncs stale obs.treatment & picking.treatmentName
    const oldRow8 = [{
      ID: 'old-r8c1', PotRow: 8, PotCol: 1, PlotNumber: '801',
      FormulationID: '', FormulationName: 'Control', Dosage: '0', IsControl: true, IsStandardCheck: false, Replication: '1',
      EfficacyDataJSON: JSON.stringify([{ date: '2026-12-04', treatment: 'Control', flowerWeight: 18.5 }]),
      HarvestDataJSON: JSON.stringify({ pickings: [{ harvestDate: '2026-12-04', treatmentName: 'Control', flowerWeight: 18.5 }] }),
      PhotoURLs: '[]', WeedPhotosJSON: '[]',
    }];
    const newRow8 = [{
      ID: 'new-r8c1', PotRow: 8, PotCol: 1, PlotNumber: '801',
      FormulationID: '', FormulationName: 'Untreated Control', Dosage: '0', IsControl: true, IsStandardCheck: false, Replication: '1',
      RandomizationOrder: 1, PotLabel: 'R8C1', TrialDesign: 'PotTrial',
    }];
    const synced = planInPlacePotLayoutUpdate(oldRow8, newRow8);
    expect(JSON.parse(synced[0].EfficacyDataJSON)[0].treatment).toBe('Untreated Control');
    expect(JSON.parse(synced[0].EfficacyDataJSON)[0].flowerWeight).toBe(18.5);
    expect(JSON.parse(synced[0].HarvestDataJSON).pickings[0].treatmentName).toBe('Untreated Control');

    // 10. Backward compatibility: genuine rcbd-pot keeps "RCBD Pot Trial" label
    const rcbdGen = new AdvancedReportGenerator(trials.slice(0, 4), 'nutrition', { ...project, PotLayout: 'rcbd-pot' });
    expect(rcbdGen.getDesignLabel('short')).toBe('RCBD Pot Trial');
  });

  it('supports Vertical Stripe column-bulk harvests, rcbd-pot, balanced-pot, RCBD, and CRD end-to-end', async () => {
    // 1. Vertical Stripe column-bulk (4 treatments × 2 columns × 4 plants × 3 pickings)
    const vProject = {
      ID: 'PROJ-VSTRIPE',
      Name: 'Vertical Stripe Bulk Test',
      Category: 'nutrition',
      Design: 'PotTrial',
      PotLayout: 'stripe',
      PotStripeDirection: 'Vertical Columns',
      PotRows: 4,
      PotCols: 8,
      StartDate: '2026-11-13',
    };
    const colDefs = [
      { col: 1, trt: 'Untreated Control', isCtrl: true, picks: [44.25, 24.25, 29.50] },
      { col: 2, trt: 'Trt A', isCtrl: false, picks: [23.00, 23.50, 35.00] },
      { col: 3, trt: 'Trt A', isCtrl: false, picks: [32.75, 13.50, 40.50] },
      { col: 4, trt: 'Trt B', isCtrl: false, picks: [31.50, 11.00, 35.75] },
      { col: 5, trt: 'Trt B', isCtrl: false, picks: [42.00, 8.00, 45.25] },
      { col: 6, trt: 'Trt C', isCtrl: false, picks: [28.75, 12.50, 23.00] },
      { col: 7, trt: 'Trt C', isCtrl: false, picks: [40.25, 14.50, 55.75] },
      { col: 8, trt: 'Untreated Control', isCtrl: true, picks: [18.50, 10.00, 40.50] },
    ];
    const vTrials = [];
    colDefs.forEach(({ col, trt, isCtrl, picks }) => {
      for (let row = 1; row <= 4; row++) {
        vTrials.push({
          ID: `V-R${row}C${col}`,
          ProjectID: vProject.ID,
          Category: 'nutrition',
          TrialDesign: 'PotTrial',
          FormulationName: trt,
          IsControl: isCtrl,
          PotRow: row,
          PotCol: col,
          Replication: String(row),
          PlotNumber: String(row * 100 + col),
          PotLabel: `R${row}C${col}`,
          Date: '2026-11-13',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-12-04', daa: 21, flowerWeight: picks[0] },
            { date: '2026-12-18', daa: 35, flowerWeight: picks[1] },
            { date: '2026-12-31', daa: 48, flowerWeight: picks[2] },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });
    const vGen = new AdvancedReportGenerator(vTrials, 'nutrition', vProject);
    const vOpts = vGen.getPotStripeOptions();
    const vBulk = detectStripeUnitBulkMetric(vGen.observations.filter(o => o.date === '31-Dec-2026'), 'flowerWeight', vOpts);
    expect(vBulk.isUnitBulk).toBe(true);
    expect(vBulk.axisKey).toBe('potCol');
    expect(vBulk.unitLabel).toBe('Column');

    await vGen.createPostHarvestSheet();
    const vPhRows = getWorksheetRows(vGen.workbook.getWorksheet('Post-Harvest'));
    const v1 = vPhRows.findIndex(r => String(r[0] || '').includes('1. SEQUENTIAL HARVEST PICKINGS LOG'));
    expect(String(vPhRows[v1][0])).toContain('Collapsed to 1 Row per Physical Column × Date');
    const v2b = vPhRows.findIndex(r => String(r[0] || '').includes('2b. CUMULATIVE YIELD DESCRIPTIVE SUMMARY'));
    expect(v2b).toBeGreaterThan(-1);
    expect(String(vPhRows[v2b][0])).toContain('Descriptive Only — Non-Randomized Column Stripe');
    expect(vPhRows.findIndex(r => String(r[0] || '').includes('2c. SPLIT-PLOT-IN-TIME'))).toBe(-1);

    // 2. balanced-pot, rcbd-pot, RCBD, CRD design labels & ANOVA execution
    const fieldTrials = [];
    ['Untreated Control', 'Treatment A', 'Treatment B'].forEach((tName, tIdx) => {
      for (let rep = 1; rep <= 3; rep++) {
        fieldTrials.push({
          ID: `FT-${tIdx}-${rep}`,
          ProjectID: 'P-SWEEP',
          Category: 'nutrition',
          FormulationName: tName,
          IsControl: tIdx === 0,
          Replication: String(rep),
          PlotNumber: String(rep * 10 + tIdx + 1),
          Date: '2026-11-01',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-11-15', daa: 14, plantHeight: 40 + tIdx * 8 + rep * 2 + ((tIdx * rep) % 2) },
          ]),
        });
      }
    });

    const balGen = new AdvancedReportGenerator(fieldTrials, 'nutrition', { ID: 'P-SWEEP', Category: 'nutrition', Design: 'PotTrial', PotLayout: 'balanced-pot' });
    expect(balGen.getDesignLabel('short')).toBe('Pot Trial (Balanced Pot Randomization)');

    const rcbdPotGen = new AdvancedReportGenerator(fieldTrials, 'nutrition', { ID: 'P-SWEEP', Category: 'nutrition', Design: 'PotTrial', PotLayout: 'rcbd-pot' });
    expect(rcbdPotGen.getDesignLabel('short')).toBe('RCBD Pot Trial');

    const rcbdGen = new AdvancedReportGenerator(fieldTrials, 'nutrition', { ID: 'P-SWEEP', Category: 'nutrition', Design: 'RCBD' });
    expect(rcbdGen.getDesignLabel('short')).toBe('Randomized Complete Block Design (RCBD)');
    const rcbdRes = calculateAnovaRCB(rcbdGen.observations, 'plantHeight', 'nutrition', 'RCBD', { expectedTreatments: 3 });
    expect(rcbdRes.modelType).toBe('RCBD');
    expect(rcbdRes.df_block).toBe(2);

    const crdGen = new AdvancedReportGenerator(fieldTrials, 'nutrition', { ID: 'P-SWEEP', Category: 'nutrition', Design: 'CRD' });
    expect(crdGen.getDesignLabel('short')).toBe('Completely Randomized Design (CRD)');
    const crdRes = calculateAnovaRCB(crdGen.observations, 'plantHeight', 'nutrition', 'CRD', { expectedTreatments: 3 });
    expect(crdRes.modelType).toBe('CRD');
    expect(crdRes.df_error).toBe(6);
  });

  it('Sprint D: cross-renderer parity across AnalysisEngine, reportDataBuilder, excelReportRenderer, and advancedReportGenerator (stripe, rcbd-pot, RCBD, unequal pooled rows, legacy)', async () => {
    // 1. Non-randomized Horizontal Stripe with unequal row sizes (Row 1 = 4, Row 2 = 3, Row 3 = 2, Row 4 = 3 plants)
    const stripeProj = {
      ID: 'P-SPRINT-D-STRIPE',
      Name: 'Sprint D Stripe Parity Trial',
      Category: 'nutrition',
      Crop: 'Marigold',
      Design: 'PotTrial',
      PotLayout: 'stripe',
      PotStripeDirection: 'Horizontal Rows',
      PotRows: 4,
      PotCols: 4,
      StartDate: '2026-11-01',
    };
    const rowSpecs = [
      { row: 1, trt: 'Untreated Control', isCtrl: true, plants: 4, total: 177, vig: [7, 8, 7, 8] }, // 44.25/plant
      { row: 2, trt: 'Untreated Control', isCtrl: true, plants: 3, total: 90, vig: [6, 7, 7] },     // 30.00/plant
      { row: 3, trt: 'NPK Test', isCtrl: false, plants: 2, total: 100, vig: [8, 9] },               // 50.00/plant
      { row: 4, trt: 'NPK Test', isCtrl: false, plants: 3, total: 120, vig: [9, 8, 9] },            // 40.00/plant
    ];
    const stripeTrials = [];
    rowSpecs.forEach(({ row, trt, isCtrl, plants, total, vig }) => {
      const perPlant = parseFloat((total / plants).toFixed(4));
      for (let c = 1; c <= plants; c++) {
        stripeTrials.push({
          ID: `SD-R${row}C${c}`,
          ProjectID: stripeProj.ID,
          BlockID: 'BLK-SD',
          Category: 'nutrition',
          TrialDesign: 'PotTrial',
          FormulationName: trt,
          IsControl: isCtrl,
          PotRow: row,
          PotCol: c,
          Replication: String(c),
          PlotNumber: String(row * 100 + c),
          PotLabel: `R${row}C${c}`,
          Date: '2026-11-01',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-11-15', daa: 14, visualVigor: vig[c - 1], flowerWeight: perPlant, isPooled: true, harvestUnit: 'row', pooledTotal: total, plantsInUnit: plants },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });

    const stripeState = { projects: [stripeProj], blocks: [{ ID: 'BLK-SD', ProjectID: stripeProj.ID }], trials: stripeTrials, activeCategory: 'nutrition' };
    const reportDataStripe = await buildReportData(stripeProj.ID, stripeTrials, { project: stripeProj, category: 'nutrition', includePhotos: false, includeWeather: false }, stripeState);
    expect(reportDataStripe.meta.isNonRandomizedStripe).toBe(true);
    expect(reportDataStripe.meta.analysisModel).toBe('Descriptive Only (Non-Randomized Stripe)');
    expect(reportDataStripe.harvestPooledMeta.isPooledHarvest).toBe(true);

    // excelReportRenderer Sheet 6 renders Descriptive Summary (no F/p/Blocks) and Sheet 2 collapses pooled pickings to 4 rows
    const wbStripe = await generateProjectExcel(reportDataStripe, { returnWorkbook: true });
    const s6Text = getWorksheetRows(wbStripe.getWorksheet('ANOVA Table')).flat().map(String).join(' | ');
    expect(s6Text).toContain('Descriptive Summary (Non-Randomized Stripe Layout)');
    expect(s6Text).not.toContain('(CRD model)');
    expect(s6Text).not.toContain('Blocks');
    expect(s6Text).toMatch(/non-randomized/i);

    const s2Text = getWorksheetRows(wbStripe.getWorksheet('Trial Info')).flat().map(String).join(' | ');
    expect(s2Text).toContain('Collapsed to 1 Row per Physical Row × Date');

    // harvestUtils aggregateProjectHarvest collapses duplicate pots per physical row (2 rows per trt, NOT 7/5 plants)
    const aggStripe = aggregateProjectHarvest(stripeTrials, stripeProj);
    const ctlAgg = aggStripe.cumulativeTable.find(r => r.treatmentName === 'Untreated Control');
    const npkAgg = aggStripe.cumulativeTable.find(r => r.treatmentName === 'NPK Test');
    expect(ctlAgg.replicationsCount).toBe(2);
    expect(npkAgg.replicationsCount).toBe(2);
    expect(ctlAgg.meanMarketable).toBeCloseTo(37.13, 2); // (44.25 + 30.0) / 2 = 37.125 rounded to 2 dp
    expect(npkAgg.meanMarketable).toBeCloseTo((50.0 + 40.0) / 2, 2);

    // advancedReportGenerator: Treatments & Map has NO "RCB Grid", Narrative A6 never says evaluating "Untreated Control", Post-Harvest collapses to 4 unequal rows
    const advStripe = new AdvancedReportGenerator(stripeTrials, 'nutrition', stripeProj);
    await advStripe.createNarrativeSheet();
    await advStripe.createTreatmentListSheet();
    await advStripe.createPostHarvestSheet();
    const narrText = getWorksheetRows(advStripe.workbook.getWorksheet('Narrative')).flat().map(String).join(' | ');
    expect(narrText).not.toContain('evaluating "Untreated Control"');
    const mapText = getWorksheetRows(advStripe.workbook.getWorksheet('Treatments & Map')).flat().map(String).join(' | ');
    expect(mapText).not.toContain('RCB Grid');
    expect(mapText).toContain('Horizontal Stripes — Non-Randomized');
    expect(mapText).toContain('Row 1 [Untreated Control]');

    const phRows = getWorksheetRows(advStripe.workbook.getWorksheet('Post-Harvest'));
    const s1Idx = phRows.findIndex(r => String(r[0] || '').includes('1. SEQUENTIAL HARVEST PICKINGS LOG'));
    const s2Idx = phRows.findIndex(r => String(r[0] || '').includes('2. CUMULATIVE HARVEST YIELD SUMMARY'));
    const s1Data = phRows.slice(s1Idx + 2, s2Idx).filter(r => String(r[0] || '').startsWith('Picking '));
    expect(s1Data).toHaveLength(4);
    expect(s1Data.map(r => Number(r[4]))).toEqual([4, 3, 2, 3]); // dynamic unequal Plants Harvested!
    expect(s1Data.map(r => Number(r[5]))).toEqual([177, 90, 100, 120]); // exact Pooled Unit Totals
    const ctlSec2 = phRows.slice(s2Idx + 2, s2Idx + 4).find(r => r[0] === 'Untreated Control');
    expect(Number(ctlSec2[1])).toBe(2); // 2 physical rows
    expect(Number(ctlSec2[8])).toBeCloseTo(267, 2); // 177 + 90 actual physical biomass (Option A: Sum of Unit Derived Means removed)

    // 2. Field RCBD parity: reportDataBuilder & excelReportRenderer Sheet 6 never print "(CRD model)" above a 4-row RCBD table
    const rcbdProj = { ID: 'P-SPRINT-D-RCBD', Name: 'Field RCBD Trial', Category: 'nutrition', Crop: 'Rice', Design: 'RCBD', StartDate: '2026-11-01' };
    const rcbdTrials = [];
    ['Untreated Control', 'Trt 1', 'Trt 2'].forEach((tName, tIdx) => {
      for (let rep = 1; rep <= 3; rep++) {
        rcbdTrials.push({
          ID: `RCBD-${tIdx}-${rep}`,
          ProjectID: rcbdProj.ID,
          BlockID: `B-${rep}`,
          Category: 'nutrition',
          TrialDesign: 'RCBD',
          FormulationName: tName,
          IsControl: tIdx === 0,
          Replication: String(rep),
          PlotNumber: String(rep * 100 + tIdx + 1),
          Date: '2026-11-01',
          EfficacyDataJSON: JSON.stringify([{ date: '2026-11-15', daa: 14, visualVigor: 5 + tIdx * 1.5 + rep * 0.4 + ((tIdx * rep) % 2) * 0.2 }]),
        });
      }
    });
    const rcbdState = { projects: [rcbdProj], blocks: [{ ID: 'B-1', ProjectID: rcbdProj.ID }, { ID: 'B-2', ProjectID: rcbdProj.ID }, { ID: 'B-3', ProjectID: rcbdProj.ID }], trials: rcbdTrials, activeCategory: 'nutrition' };
    const reportDataRcbd = await buildReportData(rcbdProj.ID, rcbdTrials, { project: rcbdProj, category: 'nutrition', includePhotos: false, includeWeather: false }, rcbdState);
    expect(reportDataRcbd.meta.analysisModel).toBe('RCBD');
    expect(reportDataRcbd.primaryParameter.anova.source).toEqual(['Treatments', 'Blocks', 'Error', 'Total']);
    const wbRcbd = await generateProjectExcel(reportDataRcbd, { returnWorkbook: true });
    const rcbdS6 = getWorksheetRows(wbRcbd.getWorksheet('ANOVA Table'));
    expect(String(rcbdS6[0][0])).not.toContain('(CRD model)');
    expect(rcbdS6.some(r => r[0] === 'Blocks')).toBe(true);

    // 3. Legacy PotTrial with missing PotLayout exports cleanly without crashing or false stripe blocking
    const legacyProj = { ID: 'P-LEGACY', Name: 'Legacy Pot Project', Category: 'nutrition', Design: 'PotTrial', StartDate: '2026-11-01' };
    const legacyTrials = rcbdTrials.map(t => ({ ...t, ProjectID: legacyProj.ID, TrialDesign: 'PotTrial' }));
    const legacyState = { projects: [legacyProj], blocks: rcbdState.blocks, trials: legacyTrials, activeCategory: 'nutrition' };
    const legacyData = await buildReportData(legacyProj.ID, legacyTrials, { project: legacyProj, category: 'nutrition', includePhotos: false, includeWeather: false }, legacyState);
    expect(legacyData.meta.isNonRandomizedStripe).toBe(false);
    const wbLegacy = await generateProjectExcel(legacyData, { returnWorkbook: true });
    const legacyS6Title = String(getWorksheetRows(wbLegacy.getWorksheet('ANOVA Table'))[0][0]);
    const legacyHasBlocks = legacyData.primaryParameter.anova?.source?.includes('Blocks');
    if (legacyHasBlocks) expect(legacyS6Title).not.toContain('(CRD model)');
  });

  it('Sprint E: reconciles stripe metadata across all sheets, removes unsupported p>=0.05 claims, fixes g/plant units, applies shared Low-Mean CV safeguard everywhere, removes (CRD), and confirms dynamic Chartwork AVERAGEIFS', async () => {
    const project = {
      ID: 'P-SPRINT-E',
      Name: 'Marigold Sprint E Trial',
      Category: 'nutrition',
      Crop: 'Mari Gold',
      Design: 'PotTrial',
      PotLayout: 'stripe',
      PotStripeDirection: 'Horizontal Rows',
      PotObsMode: 'plant-wise',
      PotRows: 8,
      PotCols: 4,
      StartDate: '2026-11-13',
    };
    const rowDefs = [
      { row: 1, trt: 'Untreated Control', isCtrl: true, flWt: 44.25 },
      { row: 2, trt: 'NPK A', isCtrl: false, flWt: 23.0 },
      { row: 3, trt: 'NPK A', isCtrl: false, flWt: 32.75 },
      { row: 4, trt: 'NPK B', isCtrl: false, flWt: 31.5 },
      { row: 5, trt: 'NPK B', isCtrl: false, flWt: 42.0 },
      { row: 6, trt: 'NPK C', isCtrl: false, flWt: 28.75 },
      { row: 7, trt: 'NPK C', isCtrl: false, flWt: 40.25 },
      { row: 8, trt: 'Untreated Control', isCtrl: true, flWt: 18.5 },
    ];
    const trials = [];
    rowDefs.forEach(({ row, trt, isCtrl, flWt }) => {
      for (let col = 1; col <= 4; col++) {
        const isSpikeChlorosis = row === 1 && col === 4;
        const isLowDef = row === 2 && col === 1;
        trials.push({
          ID: `SE-R${row}C${col}`,
          ProjectID: project.ID,
          Category: 'nutrition',
          TrialDesign: 'PotTrial',
          FormulationName: trt,
          IsControl: isCtrl,
          PotRow: row,
          PotCol: col,
          Replication: String(col),
          PlotNumber: String(row * 100 + col),
          PotLabel: `R${row}C${col}`,
          Date: '2026-11-13',
          EfficacyDataJSON: JSON.stringify([
            {
              date: '2026-11-18',
              daa: 5,
              visualVigor: 8,
              deficiencySeverity: isLowDef ? 4 : 0, // mean 0.125 across 32 obs -> raw CV ~565.69%
              chlorosisIncidence: isSpikeChlorosis ? 15 : 0, // mean 0.47 across 32 obs -> raw CV ~565.69%
            },
            {
              date: '2026-11-12',
              daa: -1,
              chlorosisIncidence: (row === 1 && col === 4) ? 30 : (row === 2 && col === 1 ? 10 : 0), // 30 spike triggers Validated Benchmark row with low mean!
            },
            {
              date: '2026-12-04',
              daa: 21,
              flowerWeight: flWt,
              isPooled: true,
              harvestUnit: 'row',
              pooledTotal: flWt * 4,
              plantsInUnit: 4,
            },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });

    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    gen.detectedAnomalies = detectAnomalousObservations(gen.observations, gen.activeFields);
    await gen.createNarrativeSheet();
    await gen.createTrialInfoSheet();
    await gen.createTreatmentListSheet();
    await gen.createAssessmentSummarySheet();
    await gen.createAssessmentDataSheet();
    await gen.createChartworkSheet();
    await gen.createPostHarvestSheet();
    await gen.createAOVMeansTable();
    await gen.createANOVASummarySheet();

    // 1. Reconciled non-randomized metadata across all 4 sheets (no conflicting 4 / 16 / 2)
    const toMap = (name) => Object.fromEntries(
      getWorksheetRows(gen.workbook.getWorksheet(name))
        .filter(r => r.length >= 2 && r[0] !== undefined)
        .map(r => [String(r[0]), String(r[1] ?? '')])
    );
    const infoMap = toMap('Trial Information');
    const narrMap = toMap('Narrative');
    const mapSheetMap = toMap('Treatments & Map');
    const sumMap = toMap('Assessment Summary');

    [infoMap, narrMap, mapSheetMap, sumMap].forEach((m) => {
      expect(m['Randomized Blocks']).toBe('N/A (Non-Randomized)');
      expect(m['Pots per Row']).toBe('4');
      expect(m['Total Pots / Measurement Units']).toBe('32');
    });
    expect(infoMap['Physical Rows / Stripes']).toBe('8 (2 per treatment)');
    expect(infoMap['Harvest Units']).toBe('8 physical rows');
    expect(infoMap['Independent Units Used per ANOVA']).toBe('N/A (Non-Randomized)');
    expect(infoMap['Replications / Blocks']).toBeUndefined();
    expect(infoMap['Experimental Units']).toBeUndefined();
    expect(infoMap['Pots per Experimental Unit']).toBeUndefined();
    expect(mapSheetMap['Physical Rows (Stripes)']).toBe('8 (2 per treatment)');

    // 2. Zero unsupported p >= 0.05 / p > 0.05 / failing to reject H0 claims on non-randomized stripe
    const narrFullText = getWorksheetRows(gen.workbook.getWorksheet('Narrative')).flat().map(String).join(' | ');
    expect(narrFullText).not.toMatch(/p\s*>=?\s*0\.05|p\s*>\s*0\.05|no statistically significant/i);
    expect(narrMap['Statistically Significant Parameters']).toBe('Not Tested (Non-Randomized)');
    expect(narrMap['Statistical Significance Detected']).toBe('Not Tested (Non-Randomized — Descriptive Only)');
    expect(infoMap['Rule 7: Regulatory Equivalence Safeguard']).toContain('Inferential testing was not performed');
    expect(infoMap['Rule 7: Regulatory Equivalence Safeguard']).not.toContain('failing to reject');

    // 3. Narrative interpretation uses g/plant + Total Pooled Harvest (NOT g/plot) and Post-Harvest drops Sum of Unit Derived Means
    const interp = compileAgronomicInterpretation(
      gen.observations, gen.activeFields, gen.treatmentNames, 'nutrition', 'PotTrial', project.StartDate, gen.harvestPickings, gen.getPotStripeOptions()
    );
    expect(interp).toContain('g/plant');
    expect(interp).not.toContain('g/plot');
    expect(interp).toContain('Total Pooled Harvest:');
    const phText = getWorksheetRows(gen.workbook.getWorksheet('Post-Harvest')).flat().map(String).join(' | ');
    expect(phText).not.toContain('Sum of Unit Derived Means');
    expect(phText).toContain('Total Pooled Harvest — All Plants');

    // 4. Shared Low-Mean CV safeguard suppresses 565.69%, 307.2%, and 282.84% across ALL worksheets while preserving SD/SE/Min/Max
    expect(formatCvWithLowMeanSafeguard(565.69, 0.13, 'deficiencySeverity', 'Deficiency Severity')).toBe('CV not meaningful due to low mean');
    expect(formatCvWithLowMeanSafeguard(282.84, 0.5, 'deficiencySeverity', 'Deficiency Severity')).toBe('CV not meaningful due to low mean');
    expect(formatCvWithLowMeanSafeguard(307.2, 1.25, 'chlorosisIncidence', 'Chlorosis Incidence (%)')).toBe('CV not meaningful due to low mean');
    expect(formatCvWithLowMeanSafeguard(12.39, 69.34, 'plantHeight', 'Plant Height (cm)')).toBe('12.39%');

    const aovText = getWorksheetRows(gen.workbook.getWorksheet('AOV Means Table')).flat().map(String).join(' | ');
    const anovaSheetRows = getWorksheetRows(gen.workbook.getWorksheet('ANOVA Summary'));
    const anovaText = anovaSheetRows.flat().map(String).join(' | ');
    const summaryText = getWorksheetRows(gen.workbook.getWorksheet('Assessment Summary')).flat().map(String).join(' | ');
    expect(aovText).not.toContain('282.84%');
    expect(aovText).toContain('CV not meaningful due to low mean');
    expect(anovaText).not.toContain('565.69%');
    expect(anovaText).toContain('CV not meaningful due to low mean');
    expect(summaryText).not.toMatch(/307\.\d%|565\.\d%/);

    // 5. Remove (CRD) wording from ANOVA Summary E3 on non-randomized stripe
    const e3Text = String(gen.workbook.getWorksheet('ANOVA Summary').getCell('E3').value || '');
    expect(e3Text).not.toMatch(/\(CRD\)|\bCRD\b/);
    expect(e3Text).toMatch(/descriptive/i);

    // 6. Chartwork AVERAGEIFS formulas are 100% dynamically generated from live treatment names and dates
    const cwWs = gen.workbook.getWorksheet('Chartwork');
    const formulas = [];
    cwWs.eachRow((row) => {
      row.eachCell((cell) => {
        if (cell.value && typeof cell.value === 'object' && cell.value.formula) {
          formulas.push(cell.value.formula);
        }
      });
    });
    expect(formulas.some(f => f.includes('AVERAGEIFS') && f.includes("'Post-Harvest'!I:I") && f.includes('"NPK A"') && f.includes('"2026-12-04"'))).toBe(true);
    expect(formulas.some(f => f.includes('AVERAGEIFS') && f.includes('"Untreated Control"') && f.includes('"18-Nov-2026"'))).toBe(true);
  });

  it('Sprint F: collapses pooled harvest in Assessment Summary (n=24 / n=8 per date), labels Assessment Data Summary column while preserving Chartwork, fixes unrecorded unmarketable weight & dynamic Charts title, and clarifies Narrative cumulative vs final-picking pooled yield', async () => {
    const project = {
      ID: 'P-SPRINT-F',
      Name: 'Marigold Sprint F Trial',
      Category: 'nutrition',
      Crop: 'Mari Gold',
      Design: 'PotTrial',
      PotLayout: 'stripe',
      PotStripeDirection: 'Horizontal Rows',
      PotObsMode: 'plant-wise',
      PotRows: 8,
      PotCols: 4,
      StartDate: '2026-11-13',
    };
    const rowDefs = [
      { row: 1, trt: 'Untreated Control', isCtrl: true, picks: [44.25, 24.25, 29.50] },
      { row: 2, trt: 'NPK POWDER NEW ( with U)', isCtrl: false, picks: [23.00, 23.50, 35.00] },
      { row: 3, trt: 'NPK POWDER NEW ( with U)', isCtrl: false, picks: [32.75, 13.50, 40.50] },
      { row: 4, trt: 'NPK POWDER OLD', isCtrl: false, picks: [31.50, 11.00, 35.75] },
      { row: 5, trt: 'NPK POWDER OLD', isCtrl: false, picks: [42.00, 8.00, 45.25] },
      { row: 6, trt: 'NPK POWDER NEW ( without U)', isCtrl: false, picks: [28.75, 12.50, 23.00] },
      { row: 7, trt: 'NPK POWDER NEW ( without U)', isCtrl: false, picks: [40.25, 14.50, 55.75] },
      { row: 8, trt: 'Untreated Control', isCtrl: true, picks: [18.50, 10.00, 40.50] },
    ];
    const trials = [];
    rowDefs.forEach(({ row, trt, isCtrl, picks }) => {
      for (let col = 1; col <= 4; col++) {
        trials.push({
          ID: `SF-R${row}C${col}`,
          ProjectID: project.ID,
          Category: 'nutrition',
          TrialDesign: 'PotTrial',
          FormulationName: trt,
          IsControl: isCtrl,
          PotRow: row,
          PotCol: col,
          Replication: String(col),
          PlotNumber: String(row * 100 + col),
          PotLabel: `R${row}C${col}`,
          Date: '2026-11-13',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-12-04', daa: 21, flowerWeight: picks[0], isPooled: true, harvestUnit: 'row', pooledTotal: picks[0] * 4, plantsInUnit: 4 },
            { date: '2026-12-18', daa: 35, flowerWeight: picks[1], isPooled: true, harvestUnit: 'row', pooledTotal: picks[1] * 4, plantsInUnit: 4 },
            { date: '2026-12-31', daa: 48, flowerWeight: picks[2], isPooled: true, harvestUnit: 'row', pooledTotal: picks[2] * 4, plantsInUnit: 4 },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });

    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    expect(gen.activeFields.some(f => ['pooledTotal', 'plantsInUnit', 'isPooled', 'harvestUnit'].includes(f.key))).toBe(false);
    await gen.createNarrativeSheet();
    await gen.createAssessmentDataSheet();
    await gen.createAssessmentSummarySheet();
    await gen.createChartworkSheet();
    await gen.createPostHarvestSheet();
    await gen.createAOVMeansTable();
    await gen.createChartsSheet();

    // 1. Assessment Data Summary keeps pooled column with explicit header & Chartwork AVERAGEIFS remain intact
    const adsHeader = getWorksheetRows(gen.workbook.getWorksheet('Assessment Data Summary'))[0].map(String);
    expect(adsHeader.some(h => h.includes('Flower Weight (g)') && h.includes('Derived from Pooled Row — Not Independent Pot Obs'))).toBe(true);
    const cwFormulas = [];
    gen.workbook.getWorksheet('Chartwork').eachRow(r => r.eachCell(c => {
      if (c.value && typeof c.value === 'object' && c.value.formula) cwFormulas.push(c.value.formula);
    }));
    expect(cwFormulas.some(f => f.includes('AVERAGEIFS') && f.includes("'Post-Harvest'!I:I") && f.includes('"2026-12-04"'))).toBe(true);

    // 2. Assessment Summary Section 2 reports Valid Records = 24 (not 96) and Section 4 reports n = 8 (not n = 32)
    const sumRows = getWorksheetRows(gen.workbook.getWorksheet('Assessment Summary'));
    const sec2Row = sumRows.find(r => String(r[0] || '').includes('Flower Weight (g)') && String(r[0] || '').includes('Physical Row-Date Units'));
    expect(sec2Row).toBeTruthy();
    expect(Number(sec2Row[8])).toBe(24);
    expect(Number(sec2Row[9])).toBe(0);
    expect(String(sec2Row[10])).toBe('100.0%');

    const sec4Idx = sumRows.findIndex(r => String(r[0] || '').includes('4. DAA-WISE DEVELOPMENTAL TRENDS'));
    const sec4Row = sumRows.slice(sec4Idx + 2).find(r => String(r[0] || '') === 'Flower Weight (g)');
    expect(sec4Row).toBeTruthy();
    expect(String(sec4Row[1])).toContain('n=8');
    expect(String(sec4Row[3])).toContain('n=8');
    expect(String(sec4Row[1])).not.toContain('n=32');
    expect(String(sec4Row[3])).not.toContain('n=32');

    // Preserve Post-Harvest 24 collapsed physical row-date records
    const phRows = getWorksheetRows(gen.workbook.getWorksheet('Post-Harvest'));
    const phS1Idx = phRows.findIndex(r => String(r[0] || '').includes('1. SEQUENTIAL HARVEST PICKINGS LOG'));
    const phS2Idx = phRows.findIndex(r => String(r[0] || '').includes('2. CUMULATIVE HARVEST YIELD SUMMARY'));
    const phS1Data = phRows.slice(phS1Idx + 2, phS2Idx).filter(r => String(r[0] || '').startsWith('Picking '));
    expect(phS1Data).toHaveLength(24);

    // 3. Unrecorded unmarketable weight -> 'Not Recorded' & 'Not Assessed' (never '100%'/'100.0%')
    expect(phS1Data.every(r => r[11] === 'Not Recorded')).toBe(true);
    const phS2Data = phRows.slice(phS2Idx + 2, phS2Idx + 6);
    expect(phS2Data.every(r => r[9] === 'Not Recorded' && r[10] === 'Not Assessed')).toBe(true);
    expect(phS2Data.some(r => String(r[10]).includes('100'))).toBe(false);

    // Dynamic Charts sheet title when unmarketable grading was NOT recorded
    expect(String(gen.workbook.getWorksheet('Charts').getCell('A1').value)).toBe('POOLED FLOWER YIELD BY PICKING');

    // When unmarketable IS explicitly recorded as 0 -> numeric 0 & '100.0%', and marketable Charts title
    const gradedTrials = trials.map(t => ({
      ...t,
      EfficacyDataJSON: JSON.stringify(JSON.parse(t.EfficacyDataJSON).map(o => ({ ...o, unmarketableWeight: 0 }))),
    }));
    const gradedGen = new AdvancedReportGenerator(gradedTrials, 'nutrition', project);
    await gradedGen.createPostHarvestSheet();
    await gradedGen.createChartsSheet();
    const gPhRows = getWorksheetRows(gradedGen.workbook.getWorksheet('Post-Harvest'));
    const gS1Idx = gPhRows.findIndex(r => String(r[0] || '').includes('1. SEQUENTIAL HARVEST PICKINGS LOG'));
    const gS2Idx = gPhRows.findIndex(r => String(r[0] || '').includes('2. CUMULATIVE HARVEST YIELD SUMMARY'));
    const gS1Data = gPhRows.slice(gS1Idx + 2, gS2Idx).filter(r => String(r[0] || '').startsWith('Picking '));
    expect(gS1Data.every(r => r[11] === 0)).toBe(true);
    const gS2Data = gPhRows.slice(gS2Idx + 2, gS2Idx + 6);
    expect(gS2Data.every(r => r[9] === 0 && r[10] === '100.0%')).toBe(true);
    expect(String(gradedGen.workbook.getWorksheet('Charts').getCell('A1').value)).toBe('POST-HARVEST MARKETABLE YIELD BY PICKING');

    // 4. Narrative & compileAgronomicInterpretation never say "subsampled individual flower weights" and distinguish cumulative vs final-picking derived yield
    const interp = compileAgronomicInterpretation(
      gen.observations, gen.activeFields, gen.treatmentNames, 'nutrition', 'PotTrial', project.StartDate, gen.harvestPickings, gen.getPotStripeOptions()
    );
    expect(interp).not.toMatch(/subsampled individual/i);
    expect(interp).toContain('cumulative yield summed across all pickings');
    expect(interp).toContain('Final-picking mean yield per plant derived from row-wise pooled harvest measurements');
    expect(interp).toContain('83.50');
    expect(interp).toContain('35.00');
    expect(interp).toContain('40.50');

    const narrText = getWorksheetRows(gen.workbook.getWorksheet('Narrative')).flat().map(String).join(' | ');
    expect(narrText).not.toMatch(/subsampled individual/i);
    expect(narrText).toContain('Cumulative yield summed across all 3 picking date(s) ranged from 83.50 to 87.38 g/plant');
    expect(narrText).toContain('final-picking mean yield per plant derived from row-wise pooled harvest measurements');
  });

  it('Sprint G: adapts titles, units, charts, QC rules, AI prompts, and narratives dynamically across (a) non-randomized pooled multi-picking stripe, (b) randomized field RCBD herbicide, and (c) single-picking graded fruit/area-unit trials', async () => {
    // ── Design label coverage across all designs (zero RCBD fallback leaks) ──
    const dummyTrial = [{ ID: 'D1', ProjectID: 'PD', Category: 'nutrition', FormulationName: 'T1', Replication: '1', PlotNumber: '101', Date: '2026-10-01', EfficacyDataJSON: '[]' }];
    expect(new AdvancedReportGenerator(dummyTrial, 'nutrition', { Design: 'Split-Plot' }).getDesignLabel('long')).toBe('Split-Plot Design');
    expect(new AdvancedReportGenerator(dummyTrial, 'nutrition', { Design: 'Strip-Plot' }).getDesignLabel('long')).toBe('Strip-Plot Design');
    expect(new AdvancedReportGenerator(dummyTrial, 'nutrition', { Design: 'Lattice' }).getDesignLabel('long')).toBe('Lattice Design');
    expect(new AdvancedReportGenerator(dummyTrial, 'nutrition', { Design: 'Demonstration' }).getDesignLabel('long')).toBe('Demonstration Trial (Non-Randomized)');
    expect(new AdvancedReportGenerator(dummyTrial, 'nutrition', { Design: 'Custom' }).getDesignLabel('long')).toBe('Custom Trial Design');
    expect(new AdvancedReportGenerator(dummyTrial, 'nutrition', { Design: 'Factorial' }).getDesignLabel('long')).toBe('Factorial Design');

    // ── Scenario (a): Non-randomized horizontal stripe pot trial (pooled multi-picking, ungraded flower) ──
    const projA = { ID: 'SG-A', Name: 'Stripe Flower Trial', Category: 'biostimulant', Crop: 'Ornamental', Design: 'PotTrial', PotLayout: 'stripe', PotStripeDirection: 'Horizontal Rows', PotRows: 4, PotCols: 3, StartDate: '2026-11-01' };
    const trialsA = [];
    [{ row: 1, trt: 'Untreated Control', ctrl: true, p: [20, 30] }, { row: 2, trt: 'Untreated Control', ctrl: true, p: [24, 34] }, { row: 3, trt: 'BioX', ctrl: false, p: [28, 38] }, { row: 4, trt: 'BioX', ctrl: false, p: [32, 42] }].forEach(({ row, trt, ctrl, p }) => {
      for (let col = 1; col <= 3; col++) {
        trialsA.push({
          ID: `SGA-${row}-${col}`, ProjectID: projA.ID, Category: 'biostimulant', TrialDesign: 'PotTrial',
          FormulationName: trt, IsControl: ctrl, PotRow: row, PotCol: col, Replication: String(col), PlotNumber: String(row * 100 + col), Date: '2026-11-01',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-12-01', daa: 30, flowerWeight: p[0], isPooled: true, harvestUnit: 'row', pooledTotal: p[0] * 3, plantsInUnit: 3 },
            { date: '2026-12-15', daa: 44, flowerWeight: p[1], isPooled: true, harvestUnit: 'row', pooledTotal: p[1] * 3, plantsInUnit: 3 },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });
    const genA = new AdvancedReportGenerator(trialsA, 'biostimulant', projA);
    await genA.createNarrativeSheet();
    await genA.createPostHarvestSheet();
    await genA.createChartsSheet();
    const rulesA = buildDynamicPromptRules({
      category: 'biostimulant', activeFields: genA.activeFields, design: 'PotTrial', designLabel: genA.getDesignLabel('long'),
      potLayout: 'stripe', anovaResults: null, harvestPickings: genA.harvestPickings, observations: genA.observations, treatmentNames: genA.treatmentNames,
    });
    expect(rulesA).toContain('NEVER claim statistical significance');
    expect(rulesA).toContain('cumulative flower yield');
    expect(rulesA).not.toMatch(/SPAD|weed control|phytotoxicity|deficiency|NUE|flower stage|blossom-end-rot/i);
    expect(String(genA.workbook.getWorksheet('Charts').getCell('A1').value)).toBe('POOLED FLOWER YIELD BY PICKING');
    const narrA = getWorksheetRows(genA.workbook.getWorksheet('Narrative')).flat().map(String).join(' | ');
    expect(narrA).toContain('g/plant');
    expect(narrA).not.toMatch(/p\s*>=\s*0\.05|no statistically significant/i);

    // ── Scenario (b): Randomized field RCBD herbicide trial (plot-level, inferential ANOVA eligible, no harvest) ──
    const projB = { ID: 'SG-B', Name: 'Field Herbicide RCBD', Category: 'herbicide', Crop: 'Wheat', Design: 'RCBD', StartDate: '2026-10-01' };
    const trialsB = [];
    ['Untreated Control', 'HerbX 1.0 L/ha', 'HerbY 1.2 L/ha'].forEach((tName, tIdx) => {
      for (let rep = 1; rep <= 3; rep++) {
        trialsB.push({
          ID: `SGB-${tIdx}-${rep}`, ProjectID: projB.ID, Category: 'herbicide', TrialDesign: 'RCBD',
          FormulationName: tName, IsControl: tIdx === 0, Replication: String(rep), PlotNumber: String(rep * 10 + tIdx + 1), Date: '2026-10-01',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-10-15', daa: 14, weedCover: tIdx === 0 ? 75 + rep : 12 + tIdx * 4 + (rep % 2), phytotoxicityPct: tIdx === 2 ? 5 + rep : 0 },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });
    const genB = new AdvancedReportGenerator(trialsB, 'herbicide', projB);
    const anovaB = calculateAnovaRCB(genB.observations, 'weedCover', 'herbicide', 'RCBD', { expectedTreatments: 3 });
    expect(anovaB.error).toBeUndefined();
    expect(anovaB.p_value).toBeLessThan(0.05);
    const rulesB = buildDynamicPromptRules({
      category: 'herbicide', activeFields: genB.activeFields, design: 'RCBD', designLabel: genB.getDesignLabel('long'),
      potLayout: '', anovaResults: anovaB, harvestPickings: [], observations: genB.observations, treatmentNames: genB.treatmentNames,
    });
    expect(rulesB).toContain('weed control/suppression');
    expect(rulesB).toContain('phytotoxicity');
    expect(rulesB).toContain('No harvest or yield observations were recorded');
    expect(rulesB).not.toMatch(/SPAD|deficiency|leaf gloss|flower stage|fruit health|NUE|cumulative/i);
    const interpB = compileAgronomicInterpretation(genB.observations, genB.activeFields, genB.treatmentNames, 'herbicide', 'RCBD', projB.StartDate, []);
    expect(interpB).toContain('Independent RCBD Analysis');
    expect(interpB).toContain('No harvest or yield observations were recorded');
    const qcB = runReportQualityControlAudit(genB.observations, genB.activeFields, genB.treatmentNames, 'RCBD', anovaB);
    expect(qcB.rules.find(r => r.ruleNumber === 7).finding).toContain('p >= 0.05');

    // ── Scenario (c): Single-picking graded fruit trial with area-based unit (kg/ha) ──
    const projC = { ID: 'SG-C', Name: 'Single Pick Graded Fruit', Category: 'nutrition', Crop: 'Chilli', Design: 'RCBD', YieldUnit: 'kg/ha', StartDate: '2026-09-01' };
    const trialsC = [];
    ['Untreated Control', 'FoliarPlus'].forEach((tName, tIdx) => {
      for (let rep = 1; rep <= 3; rep++) {
        const mkt = 4200 + tIdx * 900 + rep * 100;
        const unmkt = 300 + rep * 20;
        trialsC.push({
          ID: `SGC-${tIdx}-${rep}`, ProjectID: projC.ID, Category: 'nutrition', TrialDesign: 'RCBD', BlockID: `BC-${rep}`,
          FormulationName: tName, IsControl: tIdx === 0, Replication: String(rep), PlotNumber: String(rep * 10 + tIdx + 1), Date: '2026-09-01', YieldUnit: 'kg/ha',
          EfficacyDataJSON: JSON.stringify([{ date: '2026-10-20', daa: 49, fruitWeight: mkt, unmarketableWeight: unmkt }]),
          HarvestDataJSON: JSON.stringify({
            yieldUnit: 'kg/ha',
            pickings: [{ pickingNumber: 1, harvestDate: '2026-10-20', treatmentName: tName, treatmentNumber: tIdx + 1, plotNumber: String(rep * 10 + tIdx + 1), rep, actualMarketableWeight: mkt, actualUnmarketableWeight: unmkt, fruitWeight: mkt, yieldUnit: 'kg/ha' }],
          }),
        });
      }
    });
    const genC = new AdvancedReportGenerator(trialsC, 'nutrition', projC);
    await genC.createPostHarvestSheet();
    await genC.createChartsSheet();
    expect(String(genC.workbook.getWorksheet('Charts').getCell('A1').value)).toBe('POST-HARVEST MARKETABLE YIELD');
    const phCSubtitle = String(genC.workbook.getWorksheet('Post-Harvest').getCell('A3').value);
    expect(phCSubtitle).toContain('Single-picking fruit yield summary');
    expect(phCSubtitle).toContain('explicit marketable vs unmarketable grading');
    const interpC = compileAgronomicInterpretation(genC.observations, genC.activeFields, genC.treatmentNames, 'nutrition', 'RCBD', projC.StartDate, genC.harvestPickings);
    expect(interpC).toContain('Fruit Yield Summary');
    expect(interpC).toContain('kg/ha');
    expect(interpC).not.toContain('Cumulative');
    expect(interpC).not.toContain('final-picking');

    // Cross-renderer parity: excelReportRenderer uses exact (kg/ha), single-picking header, and graded Marketable %
    const stateC = { projects: [projC], blocks: [{ ID: 'BC-1', ProjectID: projC.ID }, { ID: 'BC-2', ProjectID: projC.ID }, { ID: 'BC-3', ProjectID: projC.ID }], trials: trialsC, activeCategory: 'nutrition' };
    const rdC = await buildReportData(projC.ID, trialsC, { project: projC, category: 'nutrition', includePhotos: false, includeWeather: false }, stateC);
    const wbC = await generateProjectExcel(rdC, { returnWorkbook: true });
    const ySheetText = getWorksheetRows(wbC.getWorksheet('Yield')).flat().map(String).join(' | ');
    expect(ySheetText).toContain('1. Harvest Log (Single Picking)');
    expect(ySheetText).toContain('Marketable Yield (kg/ha)');
    expect(ySheetText).not.toContain('Marketable Yield (kg)');
    expect(ySheetText).toContain('Mean Yield / ha (kg/ha)');
    expect(ySheetText).not.toContain('Cumulative Treatment Harvest Yield Summary');
  });

  it('Sprint H: aligns pooled per-plant unit (g/plant vs g/pot) across Narrative/prompt/Post-Harvest and reconciles Assessment Summary Section 1 completeness with Section 2 sum (zero duplicated pooled cells)', async () => {
    // 1. Non-pooled individual pot harvest MUST keep g/pot; pooled row/col/plot harvest MUST use g/plant even when raw yieldUnit is 'g/pot'
    const indivPotPicks = [
      { treatmentName: 'Control', treatmentNumber: 1, rep: 1, plotNumber: '101', harvestDate: '2026-12-04', actualMarketableWeight: 20, flowerWeight: 20, yieldUnit: 'g/pot' },
      { treatmentName: 'Control', treatmentNumber: 1, rep: 2, plotNumber: '102', harvestDate: '2026-12-04', actualMarketableWeight: 24, flowerWeight: 24, yieldUnit: 'g/pot' },
      { treatmentName: 'Trt A', treatmentNumber: 2, rep: 1, plotNumber: '201', harvestDate: '2026-12-04', actualMarketableWeight: 30, flowerWeight: 30, yieldUnit: 'g/pot' },
      { treatmentName: 'Trt A', treatmentNumber: 2, rep: 2, plotNumber: '202', harvestDate: '2026-12-04', actualMarketableWeight: 36, flowerWeight: 36, yieldUnit: 'g/pot' },
    ];
    const indivInterp = compileAgronomicInterpretation(
      indivPotPicks.map(p => ({ date: p.harvestDate, daa: 21, treatment: p.treatmentName, treatmentNumber: p.treatmentNumber, rep: p.rep, plot: p.plotNumber, flowerWeight: p.flowerWeight })),
      [],
      ['Control', 'Trt A'],
      'nutrition',
      'PotTrial',
      '2026-11-13',
      indivPotPicks
    );
    expect(indivInterp).toContain('g/pot');
    expect(indivInterp).not.toContain('g/plant');

    const pooledPotPicks = [
      { treatmentName: 'Control', treatmentNumber: 1, rep: 1, potRow: 1, potCol: 1, plotNumber: '101', harvestDate: '2026-12-04', actualMarketableWeight: 25, flowerWeight: 25, yieldUnit: 'g/pot', isPooled: true, harvestUnit: 'row', plantsInUnit: 2 },
      { treatmentName: 'Control', treatmentNumber: 1, rep: 2, potRow: 1, potCol: 2, plotNumber: '102', harvestDate: '2026-12-04', actualMarketableWeight: 25, flowerWeight: 25, yieldUnit: 'g/pot', isPooled: true, harvestUnit: 'row', plantsInUnit: 2 },
      { treatmentName: 'Trt A', treatmentNumber: 2, rep: 1, potRow: 2, potCol: 1, plotNumber: '201', harvestDate: '2026-12-04', actualMarketableWeight: 40, flowerWeight: 40, yieldUnit: 'g/pot', isPooled: true, harvestUnit: 'row', plantsInUnit: 2 },
      { treatmentName: 'Trt A', treatmentNumber: 2, rep: 2, potRow: 2, potCol: 2, plotNumber: '202', harvestDate: '2026-12-04', actualMarketableWeight: 40, flowerWeight: 40, yieldUnit: 'g/pot', isPooled: true, harvestUnit: 'row', plantsInUnit: 2 },
    ];
    const pooledRules = buildDynamicPromptRules({
      category: 'nutrition', activeFields: [{ key: 'flowerWeight', label: 'Flower Weight (g)' }],
      design: 'PotTrial', designLabel: 'Pot Trial (Horizontal Stripe Layout — Non-Randomized)',
      potLayout: 'stripe', potStripeDirection: 'Horizontal Rows',
      harvestPickings: pooledPotPicks, observations: [], treatmentNames: ['Control', 'Trt A'],
    });
    expect(pooledRules).toContain('g/plant');
    expect(pooledRules).not.toContain('g/pot');

    // 2. Legacy unflagged pooled stripe harvest also resolves to g/plant (via potLayout fallback) & Section 1 matches Section 2 sum exactly
    const projH = { ID: 'SG-H', Name: 'Sprint H Completeness', Category: 'nutrition', Crop: 'Flower Crop', Design: 'PotTrial', PotLayout: 'stripe', PotStripeDirection: 'Horizontal Rows', PotRows: 4, PotCols: 4, StartDate: '2026-11-01' };
    const trialsH = [];
    [{ row: 1, trt: 'Untreated Control', ctrl: true, fl: [40, 20] }, { row: 2, trt: 'Untreated Control', ctrl: true, fl: [30, 15] }, { row: 3, trt: 'NPK Test', ctrl: false, fl: [50, 25] }, { row: 4, trt: 'NPK Test', ctrl: false, fl: [45, 30] }].forEach(({ row, trt, ctrl, fl }) => {
      for (let col = 1; col <= 4; col++) {
        trialsH.push({
          ID: `SH-${row}-${col}`, ProjectID: projH.ID, Category: 'nutrition', TrialDesign: 'PotTrial',
          FormulationName: trt, IsControl: ctrl, PotRow: row, PotCol: col, Replication: String(col), PlotNumber: String(row * 100 + col), Date: '2026-11-01',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-11-10', daa: 9, plantHeight: 30 + row + col, visualVigor: 7 },
            { date: '2026-12-01', daa: 30, flowerWeight: fl[0] },
            { date: '2026-12-15', daa: 44, flowerWeight: fl[1] },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });
    const genH = new AdvancedReportGenerator(trialsH, 'nutrition', projH);
    await genH.createNarrativeSheet();
    await genH.createAssessmentSummarySheet();
    const sumRowsH = getWorksheetRows(genH.workbook.getWorksheet('Assessment Summary'));
    const sec1ValidRow = sumRowsH.find(r => String(r[0] || '') === 'Valid Recorded Observations');
    const sec1TotalRow = sumRowsH.find(r => String(r[0] || '') === 'Total Matrix Cells Evaluated');
    const sec1PooledRow = sumRowsH.find(r => String(r[0] || '').includes('Pooled Harvest Observations'));
    const sec1ExcludedRow = sumRowsH.find(r => String(r[0] || '') === 'Derived Pot-Linked Harvest Cells Excluded');
    const sec1VegModeRow = sumRowsH.find(r => String(r[0] || '') === 'Vegetative Assessment Mode');
    const sec1HarvModeRow = sumRowsH.find(r => String(r[0] || '') === 'Harvest Measurement Mode');
    const sec1ValidNum = parseInt(String(sec1ValidRow[1]).split('/')[0].trim(), 10);
    // Separate denominators:
    // - Individual-pot vegetative matrix: 16 plantHeight + 16 visualVigor = 32 / 32 (100.0%)
    // - Pooled physical row harvest matrix: 4 rows × 2 picking dates = 8 / 8 (100.0%)
    // - Derived pot-linked harvest cells excluded from individual matrix: 32 total (8 unique + 24 repeated)
    const sec2Start = sumRowsH.findIndex(r => String(r[0] || '').includes('2. OVERALL OBSERVATION STATISTICS'));
    const sec2End = sumRowsH.findIndex(r => String(r[0] || '').includes('3.'));
    const sec2DataRows = sumRowsH
      .slice(sec2Start + 2, sec2End)
      .filter(r => r[0] && !String(r[0]).startsWith('↳') && !String(r[0]).startsWith('*'));
    const sec2NonPooledValid = sec2DataRows
      .filter(r => !String(r[0]).includes('Pooled Harvest'))
      .reduce((s, r) => s + (Number(r[8]) || 0), 0);
    const sec2PooledRow = sec2DataRows.find(r => String(r[0]).includes('Pooled Harvest'));
    expect(sec2NonPooledValid).toBe(32);
    expect(sec1ValidNum).toBe(sec2NonPooledValid);
    expect(String(sec1TotalRow[1])).toContain('32 (16 individual-pot assessment rows × 2 vegetative/individual parameters; excludes all 32 derived pot-linked harvest cells)');
    expect(String(sec1PooledRow[1])).toContain('8 / 8 (100.0% completeness; 4 physical rows × 2 picking dates)');
    expect(String(sec1ExcludedRow[1])).toContain('32 total (8 unique physical row-date observations reported separately + 24 repeated derived pot cells)');
    expect(Number(sec2PooledRow[8])).toBe(8);
    expect(Number(sec2PooledRow[9])).toBe(0);
    expect(String(sec2PooledRow[10])).toBe('100.0%');
    expect(String(sec1VegModeRow[1])).toContain('Plant-wise');
    expect(String(sec1HarvModeRow[1])).toBe('Pooled physical row');

    // Trial Information sheet also separates Vegetative Assessment Mode and Harvest Measurement Mode
    await genH.createTrialInfoSheet();
    const infoRowsH = getWorksheetRows(genH.workbook.getWorksheet('Trial Information'));
    expect(String(infoRowsH.find(r => String(r[0] || '') === 'Vegetative Assessment Mode')?.[1] || '')).toContain('Plant-wise');
    expect(String(infoRowsH.find(r => String(r[0] || '') === 'Harvest Measurement Mode')?.[1] || '')).toBe('Pooled physical row');

    const qcH = runReportQualityControlAudit(genH.observations, genH.activeFields, genH.treatmentNames, 'PotTrial', null, null, genH.getPotStripeOptions());
    const qc6 = qcH.rules.find(r => r.ruleNumber === 6).finding;
    expect(qc6).toContain('excludes all 32 derived pot-linked harvest cells');
    expect(qc6).toContain('8/8, 100.0%');
    expect(qc6).toContain('24 repeated pot cells');

    const narrH = getWorksheetRows(genH.workbook.getWorksheet('Narrative')).flat().map(String).join(' | ');
    expect(narrH).toContain('g/plant');
    expect(narrH).not.toContain('g/pot');
  });

  it('Sprint I: Non-pooled individual-plant harvest trial keeps harvest inside individual matrix & crop-name harmonization is dynamic', () => {
    // 1. Individual-plant (non-pooled) harvest trial
    const indObs = [
      { date: '2026-11-10', daa: 10, plot: 101, potRow: 1, potCol: 1, plantHeight: 40, flowerWeight: 18.5 },
      { date: '2026-11-10', daa: 10, plot: 102, potRow: 1, potCol: 2, plantHeight: 42, flowerWeight: 24.0 },
      { date: '2026-11-10', daa: 10, plot: 201, potRow: 2, potCol: 1, plantHeight: 38, flowerWeight: 15.2 },
      { date: '2026-11-10', daa: 10, plot: 202, potRow: 2, potCol: 2, plantHeight: 45, flowerWeight: 29.1 },
    ];
    const indFields = [
      { key: 'plantHeight', label: 'Plant Height (cm)' },
      { key: 'flowerWeight', label: 'Flower Weight (g)' },
    ];
    const indComp = computeDataCompleteness(indObs, indFields, { potLayout: 'rcbd-pot' });
    expect(indComp.hasPooledFields).toBe(false);
    expect(indComp.totalExpectedCells).toBe(8);
    expect(indComp.validCells).toBe(8);
    expect(indComp.rawDerivedPooledCellsExcluded).toBe(0);
    expect(indComp.completenessPct).toBe(100);

    const indModes = resolveObservationModes(indObs, indFields, { potLayout: 'rcbd-pot' }, 'Plant-wise (Individual Pot)', 'PotTrial');
    expect(indModes.vegetativeMode).toBe('Plant-wise (Individual Pot)');
    expect(indModes.harvestMode).toBe('Individual pot / plant');
    expect(indModes.isPooledHarvest).toBe(false);

    // 2. Dynamic crop-name normalization & AI-text harmonization (zero hardcoded crop map)
    expect(normalizeCropName('  Mari   Gold  ')).toBe('Mari Gold');
    expect(harmonizeCropNameInText('Trial on Marigold showed healthy vigor.', 'Mari Gold')).toBe('Trial on Mari Gold showed healthy vigor.');
    expect(harmonizeCropNameInText('Trial on Mari Gold showed healthy vigor.', 'Marigold')).toBe('Trial on Marigold showed healthy vigor.');
    expect(harmonizeCropNameInText('Trial on Sugar  Cane performed well.', 'Sugarcane')).toBe('Trial on Sugarcane performed well.');

    const cropRules = buildDynamicPromptRules({
      category: 'nutrition',
      activeFields: indFields,
      design: 'PotTrial',
      designLabel: 'Pot Trial (RCBD)',
      cropName: 'Mari Gold',
    });
    expect(cropRules).toContain('Use the EXACT crop name "Mari Gold" verbatim');

    // 3. All categories resolve accurate, non-leaking category-aware context & prompt rules
    expect(resolveCategoryReportContext('herbicide').efficacyLabel).toBe('WCE%');
    expect(resolveCategoryReportContext('fungicide').efficacyLabel).toBe('DCE%');
    expect(resolveCategoryReportContext('pesticide').efficacyLabel).toBe('PRE%');
    expect(resolveCategoryReportContext('insecticide').canonicalCategory).toBe('pesticide');
    expect(resolveCategoryReportContext('insecticide').efficacyLabel).toBe('PRE%');
    expect(resolveCategoryReportContext('nutrition').efficacyLabel).toBe('Vigor Improvement%');
    expect(resolveCategoryReportContext('biostimulant').efficacyLabel).toBe('Vigor Improvement%');

    const fungRules = buildDynamicPromptRules({
      category: 'fungicide',
      activeFields: [{ key: 'diseaseSeverity', label: 'Disease Severity (%)' }],
      design: 'RCBD',
      designLabel: 'RCBD',
    });
    expect(fungRules).toContain('This is a "Fungicide" trial.');
    expect(fungRules).toContain('disease severity/incidence and disease control (DCE%)');
    expect(fungRules).not.toContain('weed cover/control (WCE%)');

    const insectRules = buildDynamicPromptRules({
      category: 'insecticide',
      activeFields: [{ key: 'pestCount', label: 'Pest Count' }],
      design: 'RCBD',
      designLabel: 'RCBD',
    });
    expect(insectRules).toContain('This is a "Pesticide" trial.');
    expect(insectRules).toContain('pest population/incidence and pest reduction (PRE%)');
    expect(insectRules).not.toContain('weed cover/control (WCE%)');
  });

  it('Chartwork points pooled harvest formulas directly to Post-Harvest and weights unbalanced physical rows equally', async () => {
    // Unbalanced stripe: Row 1 has 4 plants (40 g/plant), Row 2 has 2 plants (10 g/plant).
    // Equal physical-row mean MUST be (40 + 10) / 2 = 25.00 g/plant (NOT pot-weighted 30.00 g/plant).
    const projU = {
      ID: 'UNBAL-ROW-1', Name: 'Unbalanced Row Harvest', Category: 'nutrition',
      Crop: 'Marigold', Design: 'PotTrial', PotLayout: 'stripe',
      PotStripeDirection: 'Horizontal Rows', PotRows: 3, PotCols: 4, StartDate: '2026-11-01',
    };
    const trialsU = [];
    const addRow = (row, nPots, trt, ctrl, flPerPlant) => {
      for (let col = 1; col <= nPots; col++) {
        trialsU.push({
          ID: `UR-${row}-${col}`, ProjectID: projU.ID, Category: 'nutrition', TrialDesign: 'PotTrial',
          FormulationName: trt, IsControl: ctrl, PotRow: row, PotCol: col,
          Replication: String(col), PlotNumber: String(row * 100 + col), Date: '2026-11-01',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-11-10', daa: 9, plantHeight: 35 + col },
            { date: '2026-12-04', daa: 33, flowerWeight: flPerPlant, isPooled: true, harvestUnit: 'row', pooledTotal: flPerPlant * nPots, plantsInUnit: nPots },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    };
    addRow(1, 4, 'Untreated Control', true, 40);
    addRow(2, 2, 'Untreated Control', true, 10);
    addRow(3, 3, 'NPK Test', false, 30);

    const genU = new AdvancedReportGenerator(trialsU, 'nutrition', projU);
    await genU.createChartworkSheet();
    const cwWs = genU.workbook.getWorksheet('Chartwork');
    let flHeaderRowNum = -1;
    cwWs.eachRow((row, rn) => {
      if (String(row.getCell(1).value || '').includes('Flower Weight (g)')) flHeaderRowNum = rn;
    });
    expect(flHeaderRowNum).toBeGreaterThan(0);
    expect(String(cwWs.getCell(flHeaderRowNum, 1).value)).toContain('Derived Mean / Plant from Pooled Row Harvests');

    // Control row on 2026-12-04 (2nd date col -> Excel col C)
    const ctrlCell = cwWs.getCell(flHeaderRowNum + 1, 3).value;
    expect(ctrlCell).toBeTruthy();
    expect(ctrlCell.result).toBe(25); // (40 + 10) / 2, NOT pot-weighted 30!
    expect(String(ctrlCell.formula)).toContain("'Post-Harvest'!I:I");
    expect(String(ctrlCell.formula)).toContain("'Post-Harvest'!D:D");
    expect(String(ctrlCell.formula)).toContain("'Post-Harvest'!B:B");
    expect(String(ctrlCell.formula)).not.toContain('Assessment Data Summary');
  });
});
