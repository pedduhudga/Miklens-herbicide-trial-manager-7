import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { isReductionMetric } from '../services/reports/reportMathHelpers.js';
import { AdvancedReportGenerator } from '../services/advancedReportGenerator.js';
import { buildReportData, getParametersWithData } from '../services/reportDataBuilder.js';
import { buildInstitutionalReportData } from '../services/institutionalReportBridge.js';

describe('Part A — Category-Specific Fixes (Pesticide, Fungicide, Nutrition, Herbicide)', () => {
  it('accepts both canonical pesticide and legacy insecticide across AI, MoA, PhotoAnalyzer, and feasibility modules', () => {
    const files = [
      'src/components/PhotoAnalyzerView.jsx',
      'src/services/aiTools.js',
      'src/services/multiProviderAI.js',
      'src/utils/agrochemicalMoaDatabase.js',
      'src/utils/feasibilityEngine.js',
    ];
    files.forEach((rel) => {
      const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(src).toMatch(/pesticide/);
      expect(src).toMatch(/insecticide/);
    });
  });

  it('enforces isReductionMetric exceptions across reduction and increase categories', () => {
    // Higher-is-better even in reduction categories
    expect(isReductionMetric('beneficialCount', 'pesticide')).toBe(false);
    expect(isReductionMetric('greenLeafArea', 'fungicide')).toBe(false);
    expect(isReductionMetric('plantHealthScore', 'fungicide')).toBe(false);

    // Lower-is-better even in increase categories / across all categories
    expect(isReductionMetric('wiltingIndex', 'biostimulant')).toBe(true);
    expect(isReductionMetric('phytotoxicity', 'nutrition')).toBe(true);
    expect(isReductionMetric('phytotoxicityPct', 'biostimulant')).toBe(true);
    expect(isReductionMetric('phytotoxicityPct', 'herbicide')).toBe(true);
  });

  it('uses canonical AUDPC key and composite plot grouping for fungicide trials', async () => {
    const trials = [
      {
        ID: 'F-C1', ProjectID: 'FP1', Category: 'fungicide', TrialDesign: 'RCBD',
        FormulationName: 'Untreated Control', IsControl: true, Replication: 1, PlotNumber: '1', Date: '2026-11-01',
        EfficacyDataJSON: JSON.stringify([
          { date: '2026-11-08', daa: 7, diseaseSeverity: 20 },
          { date: '2026-11-15', daa: 14, diseaseSeverity: 40 },
        ]),
      },
      {
        // Same PlotNumber '1' in a DIFFERENT treatment — must NOT collide!
        ID: 'F-T1', ProjectID: 'FP1', Category: 'fungicide', TrialDesign: 'RCBD',
        FormulationName: 'Fungicide X', IsControl: false, Replication: 1, PlotNumber: '1', Date: '2026-11-01',
        EfficacyDataJSON: JSON.stringify([
          { date: '2026-11-08', daa: 7, diseaseSeverity: 10 },
          { date: '2026-11-15', daa: 14, diseaseSeverity: 10 },
        ]),
      },
    ];
    const gen = new AdvancedReportGenerator(trials, 'fungicide', { ID: 'FP1', Name: 'Fungicide Test', Category: 'fungicide' });
    await gen.processObservationsWithAI();

    const ctrlObs = gen.observations.filter((o) => o.treatment === 'Untreated Control');
    const trtObs = gen.observations.filter((o) => o.treatment === 'Fungicide X');
    // Trapezoidal AUDPC: ctrl = (20+40)/2 * 7 = 210; trt = (10+10)/2 * 7 = 70
    expect(ctrlObs[0].AUDPC).toBeCloseTo(210, 4);
    expect(trtObs[0].AUDPC).toBeCloseTo(70, 4);
    expect(ctrlObs[0].audpc).toBeUndefined();
    expect(gen.activeFields.some((f) => f.key === 'audpc')).toBe(false);
  });

  it('computes NUE per non-control treatment using each treatment dosage rate', async () => {
    const trials = [
      {
        ID: 'N-C', ProjectID: 'NP1', Category: 'nutrition', TrialDesign: 'RCBD',
        FormulationName: 'Untreated Control', IsControl: true, Dosage: '0', Replication: 1, PlotNumber: '1', Date: '2026-11-01',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-12-01', daa: 30, yield: 100 }]),
      },
      {
        ID: 'N-T1', ProjectID: 'NP1', Category: 'nutrition', TrialDesign: 'RCBD',
        FormulationName: 'NPK Low', IsControl: false, Dosage: '2', Replication: 1, PlotNumber: '2', Date: '2026-11-01',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-12-01', daa: 30, yield: 120 }]),
      },
      {
        ID: 'N-T2', ProjectID: 'NP1', Category: 'nutrition', TrialDesign: 'RCBD',
        FormulationName: 'NPK High', IsControl: false, Dosage: '5', Replication: 1, PlotNumber: '3', Date: '2026-11-01',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-12-01', daa: 30, yield: 200 }]),
      },
    ];
    const gen = new AdvancedReportGenerator(trials, 'nutrition', { ID: 'NP1', Name: 'NUE Test', Category: 'nutrition' });
    await gen.processObservationsWithAI();

    const ctrl = gen.observations.find((o) => o.treatment === 'Untreated Control');
    const low = gen.observations.find((o) => o.treatment === 'NPK Low');
    const high = gen.observations.find((o) => o.treatment === 'NPK High');
    expect(ctrl.nue).toBeUndefined();
    // Default plot area = 0.002 ha -> (120-100)/0.002/2 = 5000; (200-100)/0.002/5 = 10000
    expect(low.nue).toBeCloseTo(5000, 2);
    expect(high.nue).toBeCloseTo(10000, 2);
  });

  it('omits irrelevant leafGlossScore, fruitHealthScore, and flowerStage from herbicide reports when unrecorded', () => {
    const trials = [
      {
        ID: 'H-1', ProjectID: 'HP1', Category: 'herbicide', TrialDesign: 'RCBD',
        FormulationName: 'Herbicide A', Replication: 1, PlotNumber: '1', Date: '2026-11-01',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-11-08', daa: 7, weedCover: 35 }]),
      },
    ];
    const gen = new AdvancedReportGenerator(trials, 'herbicide', { ID: 'HP1', Name: 'Herb Test', Category: 'herbicide' });
    const allKeys = [...gen.activeFields, ...gen.skippedFields].map((f) => f.key);
    expect(allKeys).not.toContain('leafGlossScore');
    expect(allKeys).not.toContain('fruitHealthScore');
    expect(allKeys).not.toContain('flowerStage');
  });
});

describe('Part B — Universal Sparse Trial Report Wiring', () => {
  const sparseProject = {
    ID: 'PROJ-SPARSE-1',
    Name: 'Sparse Pot Trial',
    Category: 'nutrition',
    Design: 'PotTrial',
    StartDate: '2026-11-01',
    PotFields: ['Root Collar Dia'],
    SoilDataJSON: JSON.stringify({ ph: 6.4, texture: 'Sandy Loam', oc: 0.8 }),
    ApplicationLogJSON: JSON.stringify([
      { date: '2026-11-01', productName: 'Basal FYM', dosage: '5', dosageUnit: 't/ha', method: 'Soil incorporation' },
    ]),
  };
  const sparseTrials = [
    {
      ID: 'S-1', ProjectID: sparseProject.ID, Category: 'nutrition', TrialDesign: 'PotTrial',
      FormulationName: 'Untreated Control', IsControl: true, Replication: 1, PlotNumber: '101', Date: '2026-11-01',
      EfficacyDataJSON: JSON.stringify([
        { date: '2026-12-04', daa: 33, rootCollarDia: 14.2, flowerWeight: 25.5, customStemIndex: 3.7 },
      ]),
      HarvestDataJSON: '{}',
      ApplicationLogJSON: JSON.stringify([
        { date: '2026-11-05', productName: 'Water Only', dosage: '1', dosageUnit: 'L/plot' },
      ]),
    },
    {
      ID: 'S-2', ProjectID: sparseProject.ID, Category: 'nutrition', TrialDesign: 'PotTrial',
      FormulationName: 'Bio NPK', IsControl: false, Replication: 1, PlotNumber: '201', Date: '2026-11-01',
      EfficacyDataJSON: JSON.stringify([
        { date: '2026-12-04', daa: 33, rootCollarDia: 17.8, flowerWeight: 42.0, customStemIndex: 5.1 },
      ]),
      HarvestDataJSON: '{}',
    },
  ];

  it('reportDataBuilder discovers custom PotFields + ad-hoc numeric keys, bridges Mass-Obs pickings, and exposes soilProfile', async () => {
    const params = getParametersWithData(sparseTrials, 'nutrition', sparseProject);
    expect(params).toContain('rootCollarDia');
    expect(params).toContain('flowerWeight');
    expect(params).toContain('customStemIndex');

    const reportData = await buildReportData(
      sparseProject.ID,
      sparseTrials,
      { category: 'nutrition', project: sparseProject },
      {
        projects: [sparseProject],
        trials: sparseTrials,
        blocks: [],
        activeCategory: 'nutrition',
      }
    );
    expect(reportData.soilProfile).toEqual({ ph: 6.4, texture: 'Sandy Loam', oc: 0.8 });
    expect(reportData.harvestPickings.length).toBe(2);
    expect(reportData.harvestPickings[0].yieldUnit).toBe('g/pot');
    expect(reportData.harvestSummary['Bio NPK'].pickingsCount).toBe(1);
    expect(reportData.harvestSummary['Bio NPK'].meanYieldPerPlot).toBeCloseTo(42.0, 2);
    expect(reportData.harvestSummary['Bio NPK'].yieldUnit).toBe('g/pot');
  });

  it('institutionalReportBridge bridges Mass-Obs pickings, per-plot means, and dynamic parameters', () => {
    const inst = buildInstitutionalReportData(
      sparseProject,
      { projects: [sparseProject], trials: sparseTrials, activeCategory: 'nutrition' }
    );
    expect(inst.harvestPickings.length).toBe(2);
    expect(inst.harvestPickings[0].yieldUnit).toBe('g/pot');
    expect(inst.harvestPerPlotSummary['Bio NPK'].meanYieldPerPlot).toBeCloseTo(42.0, 2);
    expect(inst.discoveredParameters).toContain('rootCollarDia');
    expect(inst.discoveredParameters).toContain('customStemIndex');
    expect(inst.applicationTimeline.some((a) => a.productName === 'Basal FYM')).toBe(true);
  });

  it('AdvancedReportGenerator merges project-level ApplicationLogJSON (deduplicated) and discovers ad-hoc numeric keys', () => {
    const gen = new AdvancedReportGenerator(sparseTrials, 'nutrition', sparseProject);
    expect(gen.applicationLog.some((a) => a.productName === 'Basal FYM')).toBe(true);
    expect(gen.applicationLog.some((a) => a.productName === 'Water Only')).toBe(true);
    expect(gen.activeFields.some((f) => f.key === 'customStemIndex')).toBe(true);
    expect(gen.harvestPickings.length).toBe(2);
  });

  it('trialReports.js uses mergeHarvestPickingsWithEfficacy across all 3 harvest sections and Projects.jsx defers updateProject until after confirm', () => {
    const trSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/trialReports.js'), 'utf8');
    const mergeCalls = trSrc.match(/mergeHarvestPickingsWithEfficacy\(/g) || [];
    expect(mergeCalls.length).toBeGreaterThanOrEqual(3);

    const projSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/Projects.jsx'), 'utf8');
    expect(projSrc).toContain('let pendingProjectUpdate = null;');
    const confirmIdx = projSrc.indexOf('const useInPlace = await confirm(');
    const applyUpdateIdx = projSrc.indexOf('await updateProject(pendingProjectUpdate, getAppState);');
    expect(confirmIdx).toBeGreaterThan(-1);
    expect(applyUpdateIdx).toBeGreaterThan(confirmIdx);
  });

  it('rejects ISO timestamps, weather/soil metadata keys, and space/underscore key aliases during dynamic discovery', () => {
    const noisyProject = { ID: 'PROJ-NOISY', Name: 'Noisy Pot Trial', Category: 'nutrition', Design: 'PotTrial' };
    const noisyTrials = [
      {
        ID: 'NT-1',
        ProjectID: noisyProject.ID,
        Category: 'nutrition',
        FormulationName: 'NPK Test',
        Replication: 1,
        PlotNumber: '1',
        Date: '2026-12-01',
        EfficacyDataJSON: JSON.stringify([
          {
            date: '2026-12-31',
            daa: 30,
            plantHeight: 65,
            plant_height: 65,
            'Plant Height': 65,
            updatedAt: '2026-12-31T09:15:00.000Z',
            recordedAt: '2026-12-31T09:10:00.000Z',
            createdAt: '2026-12-01T08:00:00.000Z',
            customTag: '2026-12-31T10:00:00Z',
            weatherTemp: 28.5,
            weatherHumidity: 62,
            weatherWind: 5.2,
            weatherRain: 0,
            soilTemp: 24.1,
            soilMoisture: 31,
            cumulativeRainSinceApp: 14.5,
            gddSinceApp: 420,
            weatherTempAtObs: 29,
            weatherHumidityAtObs: 58,
            weatherWindAtObs: 4.5,
            realCustomMetric: 12.4,
          },
        ]),
      },
    ];

    const blocked = [
      'plant_height', 'Plant Height', 'updatedAt', 'recordedAt', 'createdAt', 'customTag',
      'weatherTemp', 'weatherHumidity', 'weatherWind', 'weatherRain',
      'soilTemp', 'soilMoisture', 'cumulativeRainSinceApp', 'gddSinceApp',
      'weatherTempAtObs', 'weatherHumidityAtObs', 'weatherWindAtObs',
    ];

    // 1. reportDataBuilder
    const rdbParams = getParametersWithData(noisyTrials, 'nutrition', noisyProject);
    expect(rdbParams).toContain('plantHeight');
    expect(rdbParams).toContain('realCustomMetric');
    blocked.forEach(k => expect(rdbParams).not.toContain(k));

    // 2. institutionalReportBridge
    const inst = buildInstitutionalReportData(noisyProject, {
      projects: [noisyProject],
      trials: noisyTrials,
      activeCategory: 'nutrition',
    });
    expect(inst.discoveredParameters).toContain('plantHeight');
    expect(inst.discoveredParameters).toContain('realCustomMetric');
    blocked.forEach(k => expect(inst.discoveredParameters).not.toContain(k));

    // 3. AdvancedReportGenerator
    const gen = new AdvancedReportGenerator(noisyTrials, 'nutrition', noisyProject);
    const argKeys = gen.activeFields.map(f => f.key);
    expect(argKeys).toContain('plantHeight');
    expect(argKeys).toContain('realCustomMetric');
    blocked.forEach(k => expect(argKeys).not.toContain(k));
  });
});
