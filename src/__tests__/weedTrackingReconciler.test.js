import { describe, it, expect } from 'vitest';
import {
  reconcileHerbicideWeedsWithHistory,
  reconcileNonHerbicideTargetsWithHistory,
} from '../utils/weedTrackingReconciler.js';

describe('reconcileHerbicideWeedsWithHistory', () => {
  const baselineObs = [
    {
      daa: 0,
      weedDetails: [
        { species: 'Bermuda Grass (Cynodon dactylon)', cover: 35, status: 'Unaffected', growthStage: 'Tillering' },
        { species: 'Parthenium Weed (Parthenium hysterophorus)', cover: 20, status: 'Unaffected', growthStage: 'Vegetative' },
      ],
    },
  ];

  it('canonicalizes species name variants from different camera angles to match baseline names', () => {
    const aiCurrent = [
      { species: 'Bermudagrass (Cynodon dactylon)', cover: 12, status: 'Moderate Injury', detectedCount: 1, incidence: 100 },
      { species: 'Parthenium hysterophorus', cover: 5, status: 'Severe Injury', detectedCount: 1, incidence: 100 },
    ];
    const result = reconcileHerbicideWeedsWithHistory(aiCurrent, baselineObs, 3);
    expect(result.map(w => w.species)).toEqual([
      'Bermuda Grass (Cynodon dactylon)',
      'Parthenium Weed (Parthenium hysterophorus)',
    ]);
  });

  it('carries forward earlier-identified species accidentally missed by AI in a later angle with 0% cover', () => {
    const aiCurrent = [
      { species: 'Bermuda Grass (Cynodon dactylon)', cover: 10, status: 'Suppressed', detectedCount: 1, incidence: 100 },
    ];
    const result = reconcileHerbicideWeedsWithHistory(aiCurrent, baselineObs, 7);
    expect(result).toHaveLength(2);
    const carried = result.find(w => w.species === 'Parthenium Weed (Parthenium hysterophorus)');
    expect(carried).toBeDefined();
    expect(carried.cover).toBe(0);
    expect(carried.status).toBe('Controlled');
    expect(carried.notes).toBe('');
    expect(carried.autoReconciled).toBe(true);
    expect(carried.detectedCount).toBe(0);
  });

  it('preserves weeds missed at DAA 0 and newly identified in a later photo without false invalidation', () => {
    const aiCurrent = [
      { species: 'Bermuda Grass (Cynodon dactylon)', cover: 15, status: 'Suppressed', detectedCount: 1, incidence: 100 },
      { species: 'Parthenium Weed (Parthenium hysterophorus)', cover: 4, status: 'Controlled', detectedCount: 1, incidence: 100 },
      { species: 'Purple Nutsedge (Cyperus rotundus)', cover: 9, status: 'Regrowth', detectedCount: 1, incidence: 100 },
    ];
    const result = reconcileHerbicideWeedsWithHistory(aiCurrent, baselineObs, 5);
    expect(result).toHaveLength(3);
    const sedge = result.find(w => w.species === 'Purple Nutsedge (Cyperus rotundus)');
    expect(sedge).toBeDefined();
    expect(sedge.cover).toBe(9);
    expect(sedge.newlyDetectedAtDaa).toBeUndefined();
  });
});

describe('reconcileNonHerbicideTargetsWithHistory', () => {
  it('tracks fungicide diseases across angles and marks resolved diseases Healthy', () => {
    const prior = [
      {
        daa: 0,
        weedDetails: [
          { species: 'Early Blight (Alternaria solani)', cover: 30, status: 'Symptomatic' },
          { species: 'Powdery Mildew (Erysiphe cichoracearum)', cover: 15, status: 'Symptomatic' },
        ],
      },
    ];
    const current = [
      { species: 'Alternaria solani', cover: 8, status: 'Symptomatic', detectedCount: 1, incidence: 100 },
    ];
    const res = reconcileNonHerbicideTargetsWithHistory(current, prior, 7, 'fungicide');
    expect(res).toHaveLength(2);
    expect(res[0].species).toBe('Early Blight (Alternaria solani)');
    expect(res[1]).toMatchObject({
      species: 'Powdery Mildew (Erysiphe cichoracearum)',
      cover: 0,
      status: 'Healthy',
      notes: '',
      autoReconciled: true,
    });
  });

  it('uses Sufficient for nutrition and Vigorous for biostimulant when prior targets resolve', () => {
    const nutrPrior = [{ daa: 0, weedDetails: [{ species: 'Nitrogen Deficiency', cover: 25, status: 'Deficient' }] }];
    const bioPrior = [{ daa: 0, weedDetails: [{ species: 'Canopy Expansion', cover: 10, status: 'Stressed' }] }];

    const nutrRes = reconcileNonHerbicideTargetsWithHistory([], nutrPrior, 7, 'nutrition');
    const bioRes = reconcileNonHerbicideTargetsWithHistory([], bioPrior, 7, 'biostimulant');

    expect(nutrRes[0]).toMatchObject({ species: 'Nitrogen Deficiency', cover: 0, status: 'Sufficient', notes: '' });
    expect(bioRes[0]).toMatchObject({ species: 'Canopy Expansion', cover: 0, status: 'Vigorous', notes: '' });
  });
});
