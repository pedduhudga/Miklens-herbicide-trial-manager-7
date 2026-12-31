import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  dedupeProjectTreatments,
  buildInitialRowOrder,
  getPotRowAssignmentsMap,
  trialHasRecordedData,
  planInPlacePotLayoutUpdate,
  planInPlaceLayoutUpdate,
  computeBulkDividedUnitWeights,
  computeBulkDividedUnitProvenance,
  getLayoutRandomizationMeta,
  getDynamicTreatmentColor,
  resolvePotGridMeta,
} from '../utils/potLayoutUtils.js';
import {
  mergePlotObservationForDate,
  syncYieldObsToHarvestData,
  buildMassObservationPayload,
} from '../utils/massObservationUtils.js';
import { mergeHarvestPickingsWithEfficacy, aggregateProjectHarvest } from '../utils/harvestUtils.js';
import { detectStripeUnitBulkMetric } from '../services/reports/reportStatsHelpers.js';
import { AnalysisEngine, resolveProjectAnalysisContext } from '../utils/analysisUtils.js';

describe('Dynamic Pot Layout, Grid Metadata, Color Palette, Yield Status & Firebase Guard', () => {
  it('dedupeProjectTreatments preserves distinct controls and different dosages without silent suppression', () => {
    const trials = [
      { ID: '1', FormulationID: '', FormulationName: 'Untreated Control', Dosage: '0 g/L', IsControl: true, IsStandardCheck: false },
      { ID: '2', FormulationID: '', FormulationName: 'Control', Dosage: '5 g/L', IsControl: true, IsStandardCheck: false },
      { ID: '3', FormulationID: 'F1', FormulationName: 'NPK Powder Alpha', Dosage: '2 g/L', IsControl: false, IsStandardCheck: false },
      { ID: '4', FormulationID: 'F1', FormulationName: 'NPK Powder Alpha', Dosage: '4 g/L', IsControl: false, IsStandardCheck: false },
      { ID: '5', FormulationID: 'F1', FormulationName: 'NPK Powder Alpha', Dosage: '2 g/L', IsControl: false, IsStandardCheck: false }, // exact dup
    ];
    const deduped = dedupeProjectTreatments(trials);
    expect(deduped).toHaveLength(4);
    expect(deduped.map((t) => `${t.name}|${t.dosage}|${t.role}`)).toEqual([
      'Untreated Control|0 g/L|control',
      'Control|5 g/L|control',
      'NPK Powder Alpha|2 g/L|experimental',
      'NPK Powder Alpha|4 g/L|experimental',
    ]);
    // All IDs must be strictly unique
    expect(new Set(deduped.map((t) => t.id)).size).toBe(4);
  });

  it('buildInitialRowOrder & getPotRowAssignmentsMap honor customRowOrder (including same control on Row 1 and Row 8) with no hardcoded Row 1/N borders', () => {
    const treatments = [
      { id: 't_ctrl', name: 'Untreated Control', formulationId: '', dosage: '', role: 'control' },
      { id: 't_a', name: 'Formula A', formulationId: 'FA', dosage: '1 g/L', role: 'experimental' },
      { id: 't_b', name: 'Formula B', formulationId: 'FB', dosage: '2 g/L', role: 'experimental' },
    ];

    // Fresh layout distributes evenly without forcing control onto Row 1 and Row 8
    const freshOrder = buildInitialRowOrder({
      potRowsCount: 6,
      treatmentsList: treatments,
      savedRowAssignments: null,
      existingTrials: [],
    });
    expect(freshOrder).toEqual(['t_ctrl', 't_a', 't_b', 't_ctrl', 't_a', 't_b']);

    // Custom saved row order allows placing the same Untreated Control on Row 1 and Row 8
    const customSaved = ['t_ctrl', 't_a', 't_a', 't_b', 't_b', 't_a', 't_b', 't_ctrl'];
    const restored = buildInitialRowOrder({
      potRowsCount: 8,
      treatmentsList: treatments,
      savedRowAssignments: JSON.stringify(customSaved),
      existingTrials: [],
    });
    expect(restored).toEqual(customSaved);

    const rowMap = getPotRowAssignmentsMap(8, treatments, restored, []);
    expect(rowMap[1]).toBe('t_ctrl');
    expect(rowMap[8]).toBe('t_ctrl');
    expect(rowMap[4]).toBe('t_b');
  });

  it('planInPlacePotLayoutUpdate preserves observations, harvest data, and photos when grid dimensions match', () => {
    const existing = [
      {
        ID: 'old-1',
        PotRow: 1,
        PotCol: 1,
        PlotNumber: 101,
        FormulationID: '',
        FormulationName: 'Control',
        Dosage: '5 g/L',
        IsControl: false,
        IsStandardCheck: false,
        Replication: '1',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-12-04', flowerWeight: 22.5 }]),
        HarvestDataJSON: JSON.stringify({ pickings: [{ harvestDate: '2026-12-04', flowerWeight: 22.5 }] }),
        PhotoURLs: JSON.stringify(['https://example.com/p1.jpg']),
        WeedPhotosJSON: JSON.stringify([]),
      },
      {
        ID: 'old-2',
        PotRow: 1,
        PotCol: 2,
        PlotNumber: 102,
        FormulationID: 'F1',
        FormulationName: 'Old Name',
        Dosage: '1 g/L',
        IsControl: false,
        IsStandardCheck: false,
        Replication: '2',
        EfficacyDataJSON: '[]',
        HarvestDataJSON: '{}',
        PhotoURLs: '[]',
        WeedPhotosJSON: '[]',
      },
    ];
    expect(trialHasRecordedData(existing[0])).toBe(true);
    expect(trialHasRecordedData(existing[1])).toBe(false);

    const generated = [
      {
        ID: 'new-1',
        PotRow: 1,
        PotCol: 1,
        PlotNumber: 101,
        FormulationID: '',
        FormulationName: 'Untreated Control',
        Dosage: '0 g/L',
        IsControl: true,
        IsStandardCheck: false,
        Replication: '1',
        RandomizationOrder: 1,
        PotLabel: 'R1C1',
        TrialDesign: 'PotTrial',
      },
      {
        ID: 'new-2',
        PotRow: 1,
        PotCol: 2,
        PlotNumber: 102,
        FormulationID: 'F2',
        FormulationName: 'New Name',
        Dosage: '2 g/L',
        IsControl: false,
        IsStandardCheck: true,
        Replication: '2',
        RandomizationOrder: 2,
        PotLabel: 'R1C2',
        TrialDesign: 'PotTrial',
      },
    ];

    const merged = planInPlacePotLayoutUpdate(existing, generated);
    expect(merged).toHaveLength(2);
    expect(merged[0].ID).toBe('old-1');
    expect(merged[0].FormulationName).toBe('Untreated Control');
    expect(merged[0].IsControl).toBe(true);
    expect(merged[0].Dosage).toBe('0 g/L');
    expect(JSON.parse(merged[0].EfficacyDataJSON)).toEqual([
      { date: '2026-12-04', flowerWeight: 22.5, treatment: 'Untreated Control' },
    ]);
    expect(JSON.parse(merged[0].HarvestDataJSON)).toEqual({
      pickings: [{ harvestDate: '2026-12-04', flowerWeight: 22.5, treatmentName: 'Untreated Control' }],
    });
    expect(merged[0].PhotoURLs).toBe(existing[0].PhotoURLs);

    // Mismatched dimensions must return null
    expect(planInPlacePotLayoutUpdate(existing, [generated[0]])).toBeNull();
  });

  it('getDynamicTreatmentColor removes powder/liquid/synthetic collisions while keeping slate for controls', () => {
    const trts = [
      'Untreated Control',
      'NPK Powder Old',
      'NPK Powder New',
      'Bio Liquid A',
      'Bio Liquid B',
      'Synthetic Blend 1',
      'Synthetic Blend 2',
    ];
    expect(getDynamicTreatmentColor('Untreated Control', trts)).toContain('bg-slate-100');
    const nonCtrlColors = trts.slice(1).map((name) => getDynamicTreatmentColor(name, trts));
    // All 6 non-control treatments MUST have distinct colors despite sharing 'Powder', 'Liquid', 'Synthetic'
    expect(new Set(nonCtrlColors).size).toBe(6);
  });

  it('resolvePotGridMeta computes blocksCount, unit counts, and Rep labels dynamically', () => {
    const trials = [
      { ID: '1', PotRow: 8, PotCol: 1, Replication: '1' },
      { ID: '2', PotRow: 8, PotCol: 2, Replication: '2' },
      { ID: '3', PotRow: 8, PotCol: 3, Replication: '3' },
      { ID: '4', PotRow: 8, PotCol: 4, Replication: '4' },
    ];
    const meta = resolvePotGridMeta({
      activeProject: { PotBlocks: 0 },
      projectTrials: trials,
      projectBlocks: [{ ID: 'b1' }], // single placeholder block
      potRows: 8,
      potCols: 4,
      potObsMode: 'column-wise',
      potStripeDirection: 'Horizontal Rows',
    });
    expect(meta.blocksCount).toBe(4);
    expect(meta.obsModeLabel).toBe('Treatment Column-Wise (4 Units)');
    expect(meta.obsModeLabel).not.toContain('12 Units');
    expect(meta.obsModeLabel).not.toContain('36 Units');
    // Rep label MUST show trial.Replication ('2'), NOT trial.PotRow (8)!
    expect(meta.getRepLabel(trials[1], 8, 2)).toBe('2');
  });

  it('resolveProjectAnalysisContext detects yield from flowerWeight/fruitWeight and bridged harvest pickings', () => {
    const project = { ID: 'P1', Category: 'nutrition', Design: 'PotTrial' };
    const noYieldTrials = [
      { ID: 'T1', ProjectID: 'P1', FormulationName: 'UTC', EfficacyDataJSON: JSON.stringify([{ date: '2026-11-18', daa: 5, plantHeight: 40 }]) },
    ];
    expect(resolveProjectAnalysisContext(project, noYieldTrials, [], 'nutrition').hasYield).toBe(false);

    const flowerYieldTrials = [
      { ID: 'T1', ProjectID: 'P1', FormulationName: 'UTC', EfficacyDataJSON: JSON.stringify([{ date: '2026-12-04', daa: 21, flowerWeight: 18.5 }]), HarvestDataJSON: '{}' },
    ];
    expect(resolveProjectAnalysisContext(project, flowerYieldTrials, [], 'nutrition').hasYield).toBe(true);

    const fruitYieldTrials = [
      { ID: 'T1', ProjectID: 'P1', FormulationName: 'UTC', EfficacyDataJSON: JSON.stringify([{ date: '2026-12-18', daa: 35, totalFruitWeight: 120 }]), HarvestDataJSON: '{}' },
    ];
    expect(resolveProjectAnalysisContext(project, fruitYieldTrials, [], 'nutrition').hasYield).toBe(true);
  });

  it('AnalysisEngine.fetchBackendData skips legacy Apps Script call when firebaseEnabled is true', async () => {
    const state = {
      projects: [{ ID: 'P1', Category: 'nutrition' }],
      trials: [{ ID: 'T1', ProjectID: 'P1', FormulationName: 'UTC' }],
      blocks: [],
      settings: { firebaseEnabled: true, scriptUrl: 'https://script.google.com/macros/s/fake/exec' },
    };
    const engine = new AnalysisEngine('P1', state, () => state);
    const res = await engine.fetchBackendData();
    expect(res).toBeNull();
  });

  it('TrialBulkEditModal includes FormulationName and IsControl (clearing FormulationID on control)', () => {
    const modalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/trials/TrialBulkEditModal.jsx'),
      'utf8'
    );
    expect(modalSrc).toContain('bulkEditForm.FormulationName');
    expect(modalSrc).toContain('bulkEditForm.IsControl');
    expect(modalSrc).toContain("updates.FormulationID = ''");
  });

  it('computeBulkDividedUnitWeights divides row/column totals accurately by exact plant count', () => {
    const trials = [
      { ID: 'r1c1', PotRow: 1, PotCol: 1 },
      { ID: 'r1c2', PotRow: 1, PotCol: 2 },
      { ID: 'r1c3', PotRow: 1, PotCol: 3 },
      { ID: 'r1c4', PotRow: 1, PotCol: 4 },
      { ID: 'r2c1', PotRow: 2, PotCol: 1 },
      { ID: 'r2c2', PotRow: 2, PotCol: 2 },
      { ID: 'r2c3', PotRow: 2, PotCol: 3 },
    ];
    const byRow = computeBulkDividedUnitWeights(trials, {
      groupAxis: 'PotRow',
      totalsByGroup: { 1: '177', 2: '150' },
    });
    expect(Number(byRow.r1c1)).toBeCloseTo(44.25, 4);
    expect(Number(byRow.r1c4)).toBeCloseTo(44.25, 4);
    expect(Number(byRow.r2c1)).toBeCloseTo(50, 4);
    expect(Number(byRow.r2c3)).toBeCloseTo(50, 4);

    // Works identically for Vertical Columns (PotCol)
    const byCol = computeBulkDividedUnitWeights(trials, {
      groupAxis: 'PotCol',
      totalsByGroup: { 1: '90' }, // 2 pots in Col 1
    });
    expect(Number(byCol.r1c1)).toBeCloseTo(45, 4);
    expect(Number(byCol.r2c1)).toBeCloseTo(45, 4);
    expect(byCol.r1c2).toBeUndefined();
  });

  it('planInPlaceLayoutUpdate supports non-Pot field designs (RCBD/CRD/Split-Plot/Strip-Plot/Lattice) matched by (Replication, PlotNumber)', () => {
    const existingField = [
      {
        ID: 'f-1',
        Replication: '1',
        PlotNumber: '1',
        FormulationID: 'OLD',
        FormulationName: 'Old Check',
        Dosage: '1 L/ha',
        IsControl: false,
        IsStandardCheck: false,
        TrialDesign: 'RCBD',
        EfficacyDataJSON: JSON.stringify([{ date: '2026-11-10', treatment: 'Old Check', weedCover: 30 }]),
        HarvestDataJSON: JSON.stringify({ pickings: [{ harvestDate: '2026-12-01', treatmentName: 'Old Check', actualMarketableWeight: 12 }] }),
        PhotoURLs: JSON.stringify(['https://example.com/field1.jpg']),
        WeedPhotosJSON: '[]',
      },
      {
        ID: 'f-2',
        Replication: '1',
        PlotNumber: '2',
        FormulationID: 'F2',
        FormulationName: 'Herb B',
        Dosage: '2 L/ha',
        IsControl: false,
        IsStandardCheck: false,
        TrialDesign: 'RCBD',
        EfficacyDataJSON: '[]',
        HarvestDataJSON: '{}',
        PhotoURLs: '[]',
        WeedPhotosJSON: '[]',
      },
    ];
    const generatedField = [
      {
        ID: 'nf-1',
        Replication: '1',
        PlotNumber: '1',
        FormulationID: '',
        FormulationName: 'Untreated Control',
        Dosage: '0',
        IsControl: true,
        IsStandardCheck: false,
        RandomizationOrder: 1,
        TrialDesign: 'RCBD',
      },
      {
        ID: 'nf-2',
        Replication: '1',
        PlotNumber: '2',
        FormulationID: 'F2',
        FormulationName: 'Herb B Revised',
        Dosage: '2.5 L/ha',
        IsControl: false,
        IsStandardCheck: true,
        RandomizationOrder: 2,
        TrialDesign: 'RCBD',
      },
    ];
    const updated = planInPlaceLayoutUpdate(existingField, generatedField);
    expect(updated).toHaveLength(2);
    expect(updated[0].ID).toBe('f-1');
    expect(updated[0].FormulationName).toBe('Untreated Control');
    expect(JSON.parse(updated[0].EfficacyDataJSON)[0].treatment).toBe('Untreated Control');
    expect(JSON.parse(updated[0].EfficacyDataJSON)[0].weedCover).toBe(30);
    expect(JSON.parse(updated[0].HarvestDataJSON).pickings[0].treatmentName).toBe('Untreated Control');
    expect(updated[0].PhotoURLs).toBe(existingField[0].PhotoURLs);
  });

  it('Sprint C: writes dynamic additive provenance for unequal plant counts per row and preserves legacy unflagged fallback', () => {
    // Unequal row sizes: Row 1 = 4 plants (177 g -> 44.25), Row 2 = 3 plants (150 g -> 50), Row 3 = 5 plants (200 g -> 40)
    const trials = [
      { ID: 'r1c1', PotRow: 1, PotCol: 1, Replication: '1', FormulationName: 'Untreated Control', IsControl: true, PlotNumber: '101' },
      { ID: 'r1c2', PotRow: 1, PotCol: 2, Replication: '2', FormulationName: 'Untreated Control', IsControl: true, PlotNumber: '102' },
      { ID: 'r1c3', PotRow: 1, PotCol: 3, Replication: '3', FormulationName: 'Untreated Control', IsControl: true, PlotNumber: '103' },
      { ID: 'r1c4', PotRow: 1, PotCol: 4, Replication: '4', FormulationName: 'Untreated Control', IsControl: true, PlotNumber: '104' },
      { ID: 'r2c1', PotRow: 2, PotCol: 1, Replication: '1', FormulationName: 'Trt A', IsControl: false, PlotNumber: '201' },
      { ID: 'r2c2', PotRow: 2, PotCol: 2, Replication: '2', FormulationName: 'Trt A', IsControl: false, PlotNumber: '202' },
      { ID: 'r2c3', PotRow: 2, PotCol: 3, Replication: '3', FormulationName: 'Trt A', IsControl: false, PlotNumber: '203' },
      { ID: 'r3c1', PotRow: 3, PotCol: 1, Replication: '1', FormulationName: 'Trt B', IsControl: false, PlotNumber: '301' },
      { ID: 'r3c2', PotRow: 3, PotCol: 2, Replication: '2', FormulationName: 'Trt B', IsControl: false, PlotNumber: '302' },
      { ID: 'r3c3', PotRow: 3, PotCol: 3, Replication: '3', FormulationName: 'Trt B', IsControl: false, PlotNumber: '303' },
      { ID: 'r3c4', PotRow: 3, PotCol: 4, Replication: '4', FormulationName: 'Trt B', IsControl: false, PlotNumber: '304' },
      { ID: 'r3c5', PotRow: 3, PotCol: 5, Replication: '5', FormulationName: 'Trt B', IsControl: false, PlotNumber: '305' },
    ];

    const prov = computeBulkDividedUnitProvenance(trials, {
      groupAxis: 'PotRow',
      totalsByGroup: { 1: '177', 2: '150', 3: '200' },
    });

    expect(prov.r1c1).toEqual({ perPlant: '44.25', harvestUnit: 'row', isPooled: true, pooledTotal: 177, plantsInUnit: 4 });
    expect(prov.r2c1).toEqual({ perPlant: '50', harvestUnit: 'row', isPooled: true, pooledTotal: 150, plantsInUnit: 3 });
    expect(prov.r3c5).toEqual({ perPlant: '40', harvestUnit: 'row', isPooled: true, pooledTotal: 200, plantsInUnit: 5 });

    // Round-trip through mergePlotObservationForDate, syncYieldObsToHarvestData, buildMassObservationPayload, and mergeHarvestPickingsWithEfficacy
    const eff = mergePlotObservationForDate({
      trial: trials[0],
      efficacyData: [],
      date: '2026-12-04',
      daa: 21,
      flowerWeight: 44.25,
      harvestUnit: prov.r1c1.harvestUnit,
      isPooled: prov.r1c1.isPooled,
      pooledTotal: prov.r1c1.pooledTotal,
      plantsInUnit: prov.r1c1.plantsInUnit,
      pooledTotalsByField: { flowerWeight: 177 },
      primaryField: 'visualVigor',
      trialCat: 'nutrition',
    });
    expect(eff[0].isPooled).toBe(true);
    expect(eff[0].harvestUnit).toBe('row');
    expect(eff[0].pooledTotal).toBe(177);
    expect(eff[0].plantsInUnit).toBe(4);
    expect(eff[0].pooledTotalsByField).toEqual({ flowerWeight: 177 });

    const harvestObj = syncYieldObsToHarvestData('{}', {
      date: '2026-12-04',
      daa: 21,
      flowerWeight: 44.25,
      harvestUnit: 'row',
      isPooled: true,
      pooledTotal: 177,
      plantsInUnit: 4,
      pooledTotalsByField: { flowerWeight: 177 },
    });
    expect(harvestObj.pickings[0].isPooled).toBe(true);
    expect(harvestObj.pickings[0].harvestUnit).toBe('row');
    expect(harvestObj.pickings[0].pooledTotal).toBe(177);
    expect(harvestObj.pickings[0].plantsInUnit).toBe(4);

    const bridged = mergeHarvestPickingsWithEfficacy({ ID: 'r1c1', EfficacyDataJSON: JSON.stringify(eff) }, []);
    expect(bridged[0].isPooled).toBe(true);
    expect(bridged[0].harvestUnit).toBe('row');
    expect(bridged[0].pooledTotal).toBe(177);
    expect(bridged[0].plantsInUnit).toBe(4);

    // Non-pooled observation remains completely clean (no spurious provenance keys)
    const cleanEff = mergePlotObservationForDate({
      trial: trials[0],
      efficacyData: [],
      date: '2026-12-10',
      daa: 27,
      flowerWeight: 22.5,
      primaryField: 'visualVigor',
      trialCat: 'nutrition',
    });
    expect(cleanEff[0].isPooled).toBeUndefined();
    expect(cleanEff[0].harvestUnit).toBeUndefined();

    // buildMassObservationPayload forwards provenance metadata when pooled
    const massPayload = buildMassObservationPayload({
      project: { ID: 'P-C', Category: 'nutrition' },
      trialsList: trials,
      date: '2026-12-04',
      daa: 21,
      plotEntries: { r1c1: { flowerWeight: '44.25', harvestUnit: 'row', isPooled: true, pooledTotal: 177, plantsInUnit: 4 } },
      primaryField: 'visualVigor',
      mode: 'yield',
      activeCategory: 'nutrition',
    });
    expect(massPayload.Entries.r1c1.isPooled).toBe(true);
    expect(massPayload.Entries.r1c1.plantsInUnit).toBe(4);

    // detectStripeUnitBulkMetric reads explicit provenance first AND still handles legacy unflagged records
    const flaggedObs = trials.map((t) => ({
      potRow: t.PotRow,
      potCol: t.PotCol,
      flowerWeight: Number(prov[t.ID].perPlant),
      isPooled: true,
      harvestUnit: 'row',
      pooledTotal: prov[t.ID].pooledTotal,
      plantsInUnit: prov[t.ID].plantsInUnit,
    }));
    const detFlagged = detectStripeUnitBulkMetric(flaggedObs, 'flowerWeight', {});
    expect(detFlagged.isUnitBulk).toBe(true);
    expect(detFlagged.provenanceDetected).toBe(true);
    expect(detFlagged.unitCount).toBe(3);

    const legacyObs = [
      { potRow: 1, potCol: 1, flowerWeight: 44.25 },
      { potRow: 1, potCol: 2, flowerWeight: 44.25 },
      { potRow: 2, potCol: 1, flowerWeight: 50 },
      { potRow: 2, potCol: 2, flowerWeight: 50 },
    ];
    const detLegacy = detectStripeUnitBulkMetric(legacyObs, 'flowerWeight', { potLayout: 'stripe', potStripeDirection: 'Horizontal Rows' });
    expect(detLegacy.isUnitBulk).toBe(true);
    expect(detLegacy.provenanceDetected).toBeUndefined();
    expect(detLegacy.unitCount).toBe(2);

    // Decouple physical position from statistical Block/Replication WITHOUT mutating saved Replication values
    const stripeProj = { ID: 'P-STRIPE', Design: 'PotTrial', PotLayout: 'stripe', PotStripeDirection: 'Horizontal Rows' };
    const rcbdPotProj = { ID: 'P-RCBD', Design: 'PotTrial', PotLayout: 'rcbd-pot' };
    expect(getLayoutRandomizationMeta(stripeProj, trials).isNonRandomizedStripe).toBe(true);
    expect(getLayoutRandomizationMeta(stripeProj, trials).allowBlockFactor).toBe(false);
    expect(getLayoutRandomizationMeta(rcbdPotProj, trials).isRandomizedBlockDesign).toBe(true);
    expect(getLayoutRandomizationMeta(rcbdPotProj, trials).allowBlockFactor).toBe(true);

    const agg = aggregateProjectHarvest(
      trials.slice(0, 4).map(t => ({ ...t, EfficacyDataJSON: JSON.stringify(eff), HarvestDataJSON: '{}' })),
      stripeProj
    );
    expect(agg.isNonRandomizedStripe).toBe(true);
    expect(agg.blocksAreRandomized).toBe(false);
    expect(agg.plotsWithHarvest).toBe(4); // includes bridged EfficacyDataJSON pickings!
    expect(trials[0].Replication).toBe('1'); // historical Replication value untouched
    expect(trials[3].Replication).toBe('4');
  });
});
