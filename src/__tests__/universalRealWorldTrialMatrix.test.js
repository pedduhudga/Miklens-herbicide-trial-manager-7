import { describe, it, expect } from 'vitest';
import {
  AdvancedReportGenerator,
  buildDynamicPromptRules,
} from '../services/advancedReportGenerator.js';
import {
  computeDataCompleteness,
  resolveObservationModes,
  resolveCategoryReportContext,
  normalizeCropName,
  harmonizeCropNameInText,
  runReportQualityControlAudit,
} from '../services/reports/reportStatsHelpers.js';
import {
  AnalysisEngine,
  resolveProjectAnalysisContext,
} from '../utils/analysisUtils.js';
import { buildReportData } from '../services/reportDataBuilder.js';

function getRows(ws) {
  const out = [];
  if (!ws) return out;
  ws.eachRow({ includeEmpty: false }, (row) => {
    out.push((row.values || []).slice(1));
  });
  return out;
}

describe('Universal Real-World Trial Matrix (All Designs × Categories × Harvest Modes)', () => {
  it('1. Field RCBD Herbicide (vegetative-only, no harvest): runs inferential ANOVA, uses WCE%, reports Not recorded harvest mode', async () => {
    const project = {
      ID: 'M-HERB-RCBD',
      Name: 'Maize Herbicide Efficacy RCBD',
      Category: 'herbicide',
      Crop: '  Sweet   Corn ',
      Design: 'RCBD',
      StartDate: '2026-06-01',
    };
    const trts = [
      { name: 'Untreated Control', ctrl: true, cover: [82, 85, 80, 84], phyto: [0, 0, 0, 0] },
      { name: 'Herbi-A 1L/ha', ctrl: false, cover: [18, 22, 16, 20], phyto: [1, 0, 1, 0] },
      { name: 'Herbi-B 1.5L/ha', ctrl: false, cover: [8, 10, 7, 9], phyto: [2, 2, 1, 2] },
    ];
    const trials = [];
    trts.forEach((t, ti) => {
      for (let rep = 1; rep <= 4; rep++) {
        trials.push({
          ID: `MH-${ti}-${rep}`,
          ProjectID: project.ID,
          Category: 'herbicide',
          TrialDesign: 'RCBD',
          FormulationName: t.name,
          IsControl: t.ctrl,
          Replication: String(rep),
          BlockID: `B${rep}`,
          PlotNumber: String(rep * 10 + ti + 1),
          Crop: project.Crop,
          Date: '2026-06-01',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-06-15', daa: 14, weedCover: t.cover[rep - 1], phytotoxicity: t.phyto[rep - 1] },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });

    const ctx = resolveProjectAnalysisContext(project, trials, [{ ID: 'B1' }, { ID: 'B2' }, { ID: 'B3' }, { ID: 'B4' }], 'herbicide');
    expect(ctx.hasYield).toBe(false);
    expect(ctx.analyzedMetricKey).toBe('weedCover');

    const engine = new AnalysisEngine(project.ID, { projects: [project], trials, blocks: [] });
    const res = await engine.analyze(ctx.analyzedMetricKey, null, null, { postHoc: 'lsd', persist: false });
    expect(res.descriptiveOnly).not.toBe(true);
    expect(Number.isFinite(res.anova?.pVal)).toBe(true);
    expect(res.anova.pVal).toBeLessThan(0.05);
    expect(res.grouping.length).toBe(3);

    const rData = await buildReportData(project.ID, trials, { project });
    expect(rData.meta.crop).toBe('Sweet Corn');
    expect(rData.meta.harvestMeasurementMode).toBe('Not recorded');
    expect(rData.dataCompleteness.measurementLevel.hasPooledFields).toBe(false);

    const gen = new AdvancedReportGenerator(trials, 'herbicide', project);
    await gen.createTrialInfoSheet();
    await gen.createAssessmentSummarySheet();
    const infoRows = getRows(gen.workbook.getWorksheet('Trial Information'));
    expect(infoRows.find(r => r[0] === 'Crop')?.[1]).toBe('Sweet Corn');
    expect(infoRows.find(r => r[0] === 'Harvest Measurement Mode')?.[1]).toBe('Not recorded');

    const rules = buildDynamicPromptRules({
      category: 'herbicide',
      activeFields: gen.activeFields,
      design: 'RCBD',
      designLabel: 'RCBD',
      cropName: 'Sweet Corn',
      anovaResults: res.anova,
    });
    expect(rules).toContain('This is a "Herbicide" trial.');
    expect(rules).toContain('weed cover/control (WCE%)');
    expect(rules).toContain('No harvest or yield observations were recorded.');
  });

  it('2. Field RCBD Fungicide (multi-date disease severity + AUDPC + single graded yield): no weed leakage, exact unmarketable=0', async () => {
    const project = {
      ID: 'M-FUNG-RCBD',
      Name: 'Tomato Late Blight Fungicide Trial',
      Category: 'fungicide',
      Crop: 'Tomato',
      Design: 'RCBD',
      StartDate: '2026-07-01',
    };
    const trts = [
      { name: 'Untreated Control', ctrl: true, d1: [25, 28, 24], d2: [62, 65, 60], y: [12, 11, 13] },
      { name: 'Fungi-X SC', ctrl: false, d1: [10, 12, 9], d2: [18, 20, 17], y: [22, 23, 21] },
      { name: 'Fungi-Y WG', ctrl: false, d1: [6, 8, 5], d2: [10, 12, 9], y: [26, 27, 25] },
    ];
    const trials = [];
    trts.forEach((t, ti) => {
      for (let rep = 1; rep <= 3; rep++) {
        trials.push({
          ID: `MF-${ti}-${rep}`,
          ProjectID: project.ID,
          Category: 'fungicide',
          TrialDesign: 'RCBD',
          FormulationName: t.name,
          IsControl: t.ctrl,
          Replication: String(rep),
          BlockID: `B${rep}`,
          PlotNumber: String(rep * 100 + ti + 1),
          Crop: 'Tomato',
          Date: '2026-07-01',
          YieldValue: String(t.y[rep - 1]),
          YieldUnit: 'kg/plot',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-07-15', daa: 14, diseaseSeverity: t.d1[rep - 1] },
            { date: '2026-07-29', daa: 28, diseaseSeverity: t.d2[rep - 1] },
          ]),
          HarvestDataJSON: JSON.stringify({
            harvestDate: '2026-08-15',
            actualMarketableWeight: t.y[rep - 1],
            actualUnmarketableWeight: 0,
            yieldUnit: 'kg/plot',
          }),
        });
      }
    });

    const catCtx = resolveCategoryReportContext('fungicide');
    expect(catCtx.efficacyLabel).toBe('DCE%');

    const gen = new AdvancedReportGenerator(trials, 'fungicide', project);
    await gen.createPostHarvestSheet();
    await gen.createAssessmentSummarySheet();
    const phText = getRows(gen.workbook.getWorksheet('Post-Harvest')).flat().map(String).join(' | ');
    expect(phText).not.toContain('Not Recorded');
    expect(phText).not.toContain('weed');

    const rules = buildDynamicPromptRules({
      category: 'fungicide',
      activeFields: gen.activeFields,
      design: 'RCBD',
      designLabel: 'RCBD',
      cropName: 'Tomato',
      observations: gen.observations,
      harvestPickings: gen.harvestPickings,
    });
    expect(rules).toContain('This is a "Fungicide" trial.');
    expect(rules).toContain('DCE%');
    expect(rules).not.toContain('weed cover/control (WCE%)');
  });

  it('3. CRD Insecticide (alias -> pesticide): resolves PRE%, runs CRD ANOVA, no weed/disease leakage', async () => {
    const project = {
      ID: 'M-INS-CRD',
      Name: 'Chilli Thrips Trial',
      Category: 'insecticide',
      Crop: 'Chilli',
      Design: 'CRD',
      StartDate: '2026-08-01',
    };
    const trts = [
      { name: 'Untreated Control', ctrl: true, pest: [34, 38, 36, 35] },
      { name: 'Insect-A', ctrl: false, pest: [6, 8, 7, 5] },
      { name: 'Insect-B', ctrl: false, pest: [12, 10, 14, 11] },
    ];
    const trials = [];
    trts.forEach((t, ti) => {
      for (let rep = 1; rep <= 4; rep++) {
        trials.push({
          ID: `MI-${ti}-${rep}`,
          ProjectID: project.ID,
          Category: 'insecticide',
          TrialDesign: 'CRD',
          FormulationName: t.name,
          IsControl: t.ctrl,
          Replication: String(rep),
          PlotNumber: String(ti * 10 + rep),
          Crop: 'Chilli',
          Date: '2026-08-01',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-08-10', daa: 9, pestCount: t.pest[rep - 1] },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });

    const catCtx = resolveCategoryReportContext('insecticide');
    expect(catCtx.canonicalCategory).toBe('pesticide');
    expect(catCtx.efficacyLabel).toBe('PRE%');

    const ctx = resolveProjectAnalysisContext(project, trials, [], 'insecticide');
    expect(ctx.analyzedMetricKey).toBe('pestCount');

    const engine = new AnalysisEngine(project.ID, { projects: [project], trials, blocks: [] });
    const res = await engine.analyze(ctx.analyzedMetricKey, null, null, { postHoc: 'lsd', persist: false });
    expect(Number.isFinite(res.anova?.pVal)).toBe(true);
    expect(res.anova.pVal).toBeLessThan(0.05);
  });

  it('4. PotTrial rcbd-pot Biostimulant (individual-pot fruitWeight harvest, ungraded): runs ANOVA on fruitWeight, uses g/pot & Individual pot mode', async () => {
    const project = {
      ID: 'M-BIO-RCBD-POT',
      Name: 'Strawberry Biostimulant Pot Trial',
      Category: 'biostimulant',
      Crop: 'Strawberry',
      Design: 'PotTrial',
      PotLayout: 'rcbd-pot',
      PotObsMode: 'plant-wise',
      PotRows: 3,
      PotCols: 3,
      StartDate: '2026-09-01',
    };
    const trts = [
      { name: 'Untreated Control', ctrl: true, fw: [110, 118, 115], vigor: [6.5, 7.0, 6.8] },
      { name: 'Bio-Stim 1', ctrl: false, fw: [145, 152, 148], vigor: [8.0, 8.2, 8.1] },
      { name: 'Bio-Stim 2', ctrl: false, fw: [160, 168, 164], vigor: [8.6, 8.9, 8.7] },
    ];
    const trials = [];
    trts.forEach((t, ti) => {
      for (let b = 1; b <= 3; b++) {
        trials.push({
          ID: `MB-${ti}-${b}`,
          ProjectID: project.ID,
          Category: 'biostimulant',
          TrialDesign: 'PotTrial',
          FormulationName: t.name,
          IsControl: t.ctrl,
          PotRow: b,
          PotCol: ti + 1,
          Replication: String(b),
          BlockID: `B${b}`,
          PlotNumber: String(b * 100 + ti + 1),
          Crop: 'Strawberry',
          Date: '2026-09-01',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-09-20', daa: 19, visualVigor: t.vigor[b - 1], fruitWeight: t.fw[b - 1] },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    });

    const ctx = resolveProjectAnalysisContext(project, trials, [], 'biostimulant');
    expect(ctx.hasYield).toBe(true);
    expect(ctx.analyzedMetricKey).toBe('fruitWeight');

    const engine = new AnalysisEngine(project.ID, { projects: [project], trials, blocks: [] });
    const res = await engine.analyze(ctx.analyzedMetricKey, null, null, { postHoc: 'lsd', persist: false });
    expect(res.descriptiveOnly).not.toBe(true);
    expect(Number.isFinite(res.anova?.pVal)).toBe(true);
    expect(res.anova.pVal).toBeLessThan(0.05);

    const rData = await buildReportData(project.ID, trials, { project });
    expect(rData.meta.vegetativeAssessmentMode).toBe('Plant-wise (Individual Pot)');
    expect(rData.meta.harvestMeasurementMode).toBe('Individual pot / plant');
    expect(rData.dataCompleteness.measurementLevel.hasPooledFields).toBe(false);
    expect(rData.dataCompleteness.measurementLevel.completenessPct).toBe(100);
  });

  it('5. PotTrial Vertical Column Stripe (pooled column harvest, unbalanced plants/col): descriptive-only, Pooled physical column, Post-Harvest Chartwork formula', async () => {
    const project = {
      ID: 'M-VCOL-STRIPE',
      Name: 'Vertical Stripe Column-Pooled Trial',
      Category: 'nutrition',
      Crop: 'Gerbera',
      Design: 'PotTrial',
      PotLayout: 'stripe',
      PotStripeDirection: 'Vertical Columns',
      PotRows: 4,
      PotCols: 3,
      StartDate: '2026-10-01',
    };
    const trials = [];
    const addCol = (col, nPots, trt, ctrl, flPerPlant) => {
      for (let row = 1; row <= nPots; row++) {
        trials.push({
          ID: `VC-${col}-${row}`,
          ProjectID: project.ID,
          Category: 'nutrition',
          TrialDesign: 'PotTrial',
          FormulationName: trt,
          IsControl: ctrl,
          PotRow: row,
          PotCol: col,
          Replication: String(row),
          PlotNumber: String(row * 100 + col),
          Crop: 'Gerbera',
          Date: '2026-10-01',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-10-15', daa: 14, plantHeight: 28 + row + col },
            {
              date: '2026-11-05',
              daa: 35,
              flowerWeight: flPerPlant,
              isPooled: true,
              harvestUnit: 'col',
              pooledTotal: flPerPlant * nPots,
              plantsInUnit: nPots,
            },
          ]),
          HarvestDataJSON: '{}',
        });
      }
    };
    addCol(1, 4, 'Untreated Control', true, 50);
    addCol(2, 2, 'Untreated Control', true, 20);
    addCol(3, 3, 'NPK Plus', false, 42);

    const ctx = resolveProjectAnalysisContext(project, trials, [], 'nutrition');
    expect(ctx.analyzedMetricKey).toBe('flowerWeight');

    const engine = new AnalysisEngine(project.ID, { projects: [project], trials, blocks: [] });
    const res = await engine.analyze(ctx.analyzedMetricKey, null, null, { postHoc: 'lsd', persist: false });
    expect(res.descriptiveOnly).toBe(true);
    expect(res.anova.pVal).toBeNull();
    expect(res.grouping).toEqual([]);

    const gen = new AdvancedReportGenerator(trials, 'nutrition', project);
    await gen.createTrialInfoSheet();
    await gen.createChartworkSheet();
    const infoRows = getRows(gen.workbook.getWorksheet('Trial Information'));
    expect(infoRows.find(r => r[0] === 'Harvest Measurement Mode')?.[1]).toBe('Pooled physical column');

    const cwWs = gen.workbook.getWorksheet('Chartwork');
    let flRowNum = -1;
    cwWs.eachRow((row, rn) => {
      if (String(row.getCell(1).value || '').includes('Flower Weight (g)')) flRowNum = rn;
    });
    expect(flRowNum).toBeGreaterThan(0);
    expect(String(cwWs.getCell(flRowNum, 1).value)).toContain('Pooled Column Harvests');
    const ctrlCell = cwWs.getCell(flRowNum + 1, 3).value;
    expect(ctrlCell.result).toBe(35); // (50 + 20) / 2, NOT pot-weighted 40!
    expect(String(ctrlCell.formula)).toContain("'Post-Harvest'!I:I");

    const qc = runReportQualityControlAudit(gen.observations, gen.activeFields, gen.treatmentNames, 'PotTrial', null, null, gen.getPotStripeOptions());
    expect(qc.rules.find(r => r.ruleNumber === 6).finding).toContain('3/3, 100.0%');

    const modes = resolveObservationModes(gen.observations, gen.activeFields, gen.getPotStripeOptions(), 'Plant-wise (Individual Pot)', 'PotTrial');
    expect(modes.harvestMode).toBe('Pooled physical column');

    const comp = computeDataCompleteness(gen.observations, gen.activeFields, gen.getPotStripeOptions());
    expect(comp.individualMatrix.validCells).toBe(9);
    expect(comp.pooledMatrix.validCells).toBe(3);
    expect(comp.pooledMatrix.totalExpectedCells).toBe(3);
    expect(normalizeCropName('  Gerbera  ')).toBe('Gerbera');
    expect(harmonizeCropNameInText('Trial on gerbera', 'Gerbera')).toBe('Trial on Gerbera');
  });
});
