import { describe, it, expect } from 'vitest';
import { reassembleChunkedFields } from '../services/db.js';
import { fitDoseResponse, fitLinearDoseResponse } from '../utils/doseResponseUtils.js';
import {
  performBonferroniTest,
  performRepeatedMeasuresANOVA,
  performMixedModel,
  getStudentTCritical
} from '../utils/statsUtils.js';
import { parseVoiceObservation } from '../utils/voiceParser.js';
import { identifyMoA } from '../utils/agrochemicalMoaDatabase.js';
import { parseCustomDate } from '../utils/dateUtils.js';
import { checkObservationDue } from '../services/alertsService.js';
import { calculateHarvestTotals, aggregateProjectHarvest } from '../utils/harvestUtils.js';

describe('Detailed Audit Bug Fixes Regression Suite', () => {
  it('reassembleChunkedFields preserves part 1 when sheetMirror stores part 1 in base key and part 2+ in __p2', () => {
    const raw = {
      ID: 'T-1',
      EfficacyDataJSON: '[{"daa":7,',
      EfficacyDataJSON__p2: '"weedCover":25}]',
      PhotoURLs__p1: '["a",',
      PhotoURLs__p2: '"b"]'
    };

    const out = reassembleChunkedFields(raw);
    expect(out.EfficacyDataJSON).toBe('[{"daa":7,"weedCover":25}]');
    expect(out.EfficacyDataJSON__p2).toBeUndefined();
    expect(out.PhotoURLs).toBe('["a","b"]');
    expect(out.PhotoURLs__p1).toBeUndefined();
    expect(out.PhotoURLs__p2).toBeUndefined();
  });

  it('doseResponseUtils returns ordered ED10 < ED50 < ED90 for decreasing curves and avoids NaN on n=2 linear fit', () => {
    const curveData = [
      { dose: 0, response: 100 },
      { dose: 50, response: 85 },
      { dose: 100, response: 50 },
      { dose: 200, response: 15 },
      { dose: 400, response: 2 }
    ];
    const fit = fitDoseResponse(curveData);
    expect(fit.success).toBe(true);
    expect(fit.ed10).toBeLessThan(fit.ed50);
    expect(fit.ed90).toBeGreaterThan(fit.ed50);
    expect(fit.doseRatio).toBeGreaterThan(1);

    const linear2Pt = fitLinearDoseResponse([
      { dose: 10, response: 20 },
      { dose: 20, response: 40 }
    ]);
    expect(linear2Pt.success).toBe(true);
    expect(Number.isFinite(linear2Pt.parameters.slope)).toBe(true);
    expect(Number.isFinite(linear2Pt.statistics.rmse)).toBe(true);
    expect(Number.isFinite(linear2Pt.statistics.seSlope)).toBe(true);
    expect(Number.isFinite(linear2Pt.statistics.seIntercept)).toBe(true);
  });

  it('performBonferroniTest passes adjusted two-tailed alpha directly to getStudentTCritical', () => {
    const trials = [
      { ID: '1', FormulationName: 'T1', Replication: 'R1', BlockID: 'B1', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 10 }]) },
      { ID: '2', FormulationName: 'T1', Replication: 'R2', BlockID: 'B2', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 12 }]) },
      { ID: '3', FormulationName: 'T1', Replication: 'R3', BlockID: 'B3', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 11 }]) },
      { ID: '4', FormulationName: 'T2', Replication: 'R1', BlockID: 'B1', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 20 }]) },
      { ID: '5', FormulationName: 'T2', Replication: 'R2', BlockID: 'B2', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 22 }]) },
      { ID: '6', FormulationName: 'T2', Replication: 'R3', BlockID: 'B3', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 21 }]) }
    ];
    const res = performBonferroniTest(trials, { metric: 'controlPct', daa: 14, alpha: 0.05 });
    expect(res.error).toBeUndefined();
    const expectedT = getStudentTCritical(0.05, 2);
    expect(res.tCritical).toBeCloseTo(expectedT, 3);
  });

  it('performRepeatedMeasuresANOVA computes exact zero interaction SS for additive treatment+time data', () => {
    const trials = [
      {
        ID: 'A1', FormulationName: 'A',
        EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 10 }, { daa: 14, controlPct: 20 }, { daa: 21, controlPct: 30 }])
      },
      {
        ID: 'A2', FormulationName: 'A',
        EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 12 }, { daa: 14, controlPct: 22 }, { daa: 21, controlPct: 32 }])
      },
      {
        ID: 'B1', FormulationName: 'B',
        EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 40 }, { daa: 14, controlPct: 50 }, { daa: 21, controlPct: 60 }])
      },
      {
        ID: 'B2', FormulationName: 'B',
        EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 42 }, { daa: 14, controlPct: 52 }, { daa: 21, controlPct: 62 }])
      }
    ];
    const rm = performRepeatedMeasuresANOVA(trials, { metric: 'controlPct' });
    expect(rm.error).toBeUndefined();
    expect(rm.anovaTable.ss[2]).toBeCloseTo(0, 6);
    expect(Number.isFinite(rm.anovaTable.f[0])).toBe(true);
    expect(Number.isFinite(rm.anovaTable.p[0])).toBe(true);
  });

  it('performMixedModel attributes each value to its own treatment even with duplicate numeric values', () => {
    const trials = [
      { ID: '1', FormulationName: 'T1', BlockID: 'B1', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 50 }]) },
      { ID: '2', FormulationName: 'T1', BlockID: 'B2', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 52 }]) },
      { ID: '3', FormulationName: 'T2', BlockID: 'B1', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 50 }]) },
      { ID: '4', FormulationName: 'T2', BlockID: 'B2', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 90 }]) }
    ];
    const mm = performMixedModel(trials, { metric: 'controlPct', daa: 14 });
    expect(mm.error).toBeUndefined();
    expect(Number.isFinite(mm.fixedEffects.f)).toBe(true);
    expect(Number.isFinite(mm.modelFit.adjustedR2)).toBe(true);
    expect(Number.isFinite(mm.modelFit.aic)).toBe(true);
  });

  it('parseVoiceObservation handles formulations and targets containing regex metacharacters', () => {
    const parsed = parseVoiceObservation(
      'Plot 2, Mix (2,4-D + Dicamba) [v2], Amaranthus (spp.), 80% control',
      {
        knownFormulations: ['Mix (2,4-D + Dicamba) [v2]'],
        knownTargets: ['Amaranthus (spp.)']
      }
    );
    expect(parsed.plot).toBe('2');
    expect(parsed.formulation).toBe('Mix (2,4-D + Dicamba) [v2]');
    expect(parsed.target).toBe('Amaranthus (spp.)');
    expect(parsed.efficacy).toBe(80);
  });

  it('identifyMoA does not false-match short numeric/formulation suffixes like 41% SL', () => {
    expect(identifyMoA('41% SL', 'herbicide')).toBeNull();
    const valid = identifyMoA('Glyphosate 41% SL', 'herbicide');
    expect(valid).not.toBeNull();
    expect(valid.group).toContain('HRAC 9');
  });

  it('parseCustomDate avoids substring false-positives inside words', () => {
    expect(parseCustomDate('summary 15')).toBeNull();
    const parsed = parseCustomDate('15 May 2025');
    expect(parsed).toBeInstanceOf(Date);
    expect(parsed.getFullYear()).toBe(2025);
    expect(parsed.getMonth()).toBe(4);
  });

  it('checkObservationDue computes positive daysSinceApplication from past trial dates', () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const alert = checkObservationDue({ Date: tenDaysAgo, EfficacyDataJSON: '[]' });
    expect(alert.due).toBe(true);
    expect(alert.daysSinceApplication).toBeGreaterThanOrEqual(9);
  });

  it('harvestUtils handles kg avgUnitWeight conversion and duplicate rep labels safely', () => {
    const totals = calculateHarvestTotals([
      { actualMarketableWeight: 2, actualUnmarketableWeight: 0.5, actualFruitCount: 10, yieldUnit: 'kg/plot' }
    ]);
    // 2.5 kg / 10 fruits = 250.0 g/fruit
    expect(totals.averageFruitWeightG).toBe('250.0 g');

    const report = aggregateProjectHarvest([
      {
        ID: 'T1',
        FormulationName: 'F1',
        Replication: 'R1',
        HarvestDataJSON: JSON.stringify({ pickings: [{ pickingNumber: 1, actualMarketableWeight: 500, yieldUnit: 'g/pot' }] })
      },
      {
        ID: 'T2',
        FormulationName: 'F1',
        Replication: 'R1',
        HarvestDataJSON: JSON.stringify({ pickings: [{ pickingNumber: 1, actualMarketableWeight: 600, yieldUnit: 'g/pot' }] })
      }
    ]);
    const repKeys = Object.keys(report.cumulativeTable[0].reps);
    expect(repKeys).toHaveLength(2);
    expect(repKeys).toContain('R1');
    expect(repKeys).toContain('R1#2');
  });
});
