import { describe, it, expect } from 'vitest';
import { classifyPixel } from '../utils/imageAnalysis.js';
import { reconcileHerbicidePhotoResult } from '../services/multiProviderAI.js';
import { computeTrialResultRating } from '../utils/categoryConfig.js';

describe('Pixel Weed Cover Classifier (classifyPixel)', () => {
  it('classifies vibrant green weed foliage as green', () => {
    expect(classifyPixel(45, 145, 35)).toBe('green');
    expect(classifyPixel(60, 170, 50)).toBe('green');
  });

  it('classifies burned/tan/straw/necrotic/bleached weeds as dead', () => {
    // Tan/straw dry grass
    expect(classifyPixel(165, 140, 95)).toBe('dead');
    // Dark russet/burned brown weed
    expect(classifyPixel(115, 72, 45)).toBe('dead');
    // Reddish-brown necrosis
    expect(classifyPixel(140, 75, 55)).toBe('dead');
    // Bleached white (HPPD/ALS burndown)
    expect(classifyPixel(220, 218, 210)).toBe('dead');
  });

  it('classifies very dark shadow as soil', () => {
    expect(classifyPixel(15, 15, 12)).toBe('soil');
  });
});

describe('Herbicide AI Photo Cross-Validation (reconcileHerbicidePhotoResult)', () => {
  it('zeroes out cover for Dead/Desiccated and Top-kill weeds even if AI reported dead biomass area', () => {
    const aiResult = {
      isValidPlotPhoto: true,
      weeds: [
        { species: 'Bermuda Grass (Cynodon dactylon)', cover: 75, status: 'Dead/Desiccated', notes: 'Completely brown' },
        { species: 'Parthenium (Parthenium hysterophorus)', cover: 15, status: 'Top-kill', notes: 'Dried stems' },
      ],
      totalWeedCover: 80,
      infestationLevel: 'Severe',
      efficacyAssessment: 'Weeds are completely burned.',
    };

    const reconciled = reconcileHerbicidePhotoResult(aiResult, null);
    expect(reconciled.weeds[0].cover).toBe(0);
    expect(reconciled.weeds[1].cover).toBe(0);
    expect(reconciled.totalWeedCover).toBe(0);
    expect(reconciled.infestationLevel).toBe('None');
  });

  it('caps Controlled weed cover at <= 5%', () => {
    const aiResult = {
      isValidPlotPhoto: true,
      weeds: [
        { species: 'Barnyard Grass (Echinochloa crus-galli)', cover: 40, status: 'Controlled', notes: 'Mostly brown' },
      ],
      totalWeedCover: 40,
      infestationLevel: 'High',
    };

    const reconciled = reconcileHerbicidePhotoResult(aiResult, null);
    expect(reconciled.weeds[0].cover).toBeLessThanOrEqual(5);
  });

  it('anchors AI over-estimate to pixel sensor data and fixes false Regrowth on burned plots', () => {
    const aiResult = {
      isValidPlotPhoto: true,
      weeds: [
        { species: 'Bermuda Grass (Cynodon dactylon)', cover: 65, status: 'Regrowth', notes: 'Tan thatch' },
      ],
      totalWeedCover: 65,
      infestationLevel: 'High',
    };
    const pixelData = {
      cover: 3,
      deadCover: 72,
      greenRatio: 0.03,
      deadRatio: 0.72,
      vari: '-0.1200',
      vegetationIndex: 20,
      confidence: 95,
      pixelVerdict: 'Pixel analysis: 3% active green tissue detected.',
    };

    const reconciled = reconcileHerbicidePhotoResult(aiResult, pixelData);
    expect(reconciled.totalWeedCover).toBe(3);
    expect(reconciled.weeds[0].cover).toBeLessThanOrEqual(5);
    expect(reconciled.weeds[0].status).toBe('Controlled');
    expect(reconciled.infestationLevel).toBe('Low');
    expect(reconciled.weedCoverEstimate?.source).toBe('pixel-sensor');
  });

  it('corrects textual contradiction when notes state 100% burned/no living green weeds', () => {
    const aiResult = {
      isValidPlotPhoto: true,
      weeds: [
        { species: 'Unknown Broadleaf (Unknown spp.)', cover: 55, status: 'Burndown', notes: 'No living green tissue' },
      ],
      totalWeedCover: 55,
      efficacyAssessment: 'At DAA 14, weeds are completely burned with no living green weeds remaining.',
    };

    const reconciled = reconcileHerbicidePhotoResult(aiResult, null);
    expect(reconciled.totalWeedCover).toBe(0);
    expect(reconciled.infestationLevel).toBe('None');
  });

  it('leaves non-plot invalid photos untouched', () => {
    const invalid = { isValidPlotPhoto: false, totalWeedCover: null, weeds: [] };
    expect(reconcileHerbicidePhotoResult(invalid, { greenRatio: 0.5, deadRatio: 0.1 })).toEqual(invalid);
  });
});

describe('Unified Trial Result Rating (computeTrialResultRating)', () => {
  it('rates a lone post-spray herbicide observation with burned weeds (2% cover) as Excellent, not Poor', () => {
    const eff = [{ daa: 7, weedCover: 2 }];
    expect(computeTrialResultRating(eff, false, 'herbicide', { ID: 'T1' }, [])).toBe('Excellent');
  });

  it('rates post-spray herbicide observations without DAA 0 against 100% scale rather than comparing against first post-spray obs', () => {
    const eff = [
      { daa: 3, weedCover: 10 },
      { daa: 7, weedCover: 2 },
    ];
    expect(computeTrialResultRating(eff, false, 'herbicide', { ID: 'T2' }, [])).toBe('Excellent');
  });

  it('uses DAA 0 pre-spray baseline when available', () => {
    const eff = [
      { daa: 0, weedCover: 80 },
      { daa: 14, weedCover: 4 },
    ];
    expect(computeTrialResultRating(eff, false, 'herbicide', { ID: 'T3' }, [])).toBe('Excellent');
  });

  it('matches Project Control trial by Replication for PotTrial / RCBD', () => {
    const trial = { ID: 'T4', ProjectID: 'P1', TrialDesign: 'PotTrial', Replication: 2 };
    const ctrl1 = {
      ID: 'C1', ProjectID: 'P1', IsControl: true, Replication: 1,
      EfficacyDataJSON: JSON.stringify([{ daa: 7, weedCover: 20 }]),
    };
    const ctrl2 = {
      ID: 'C2', ProjectID: 'P1', IsControl: true, Replication: 2,
      EfficacyDataJSON: JSON.stringify([{ daa: 7, weedCover: 90 }]),
    };
    const eff = [{ daa: 7, weedCover: 5 }];
    expect(computeTrialResultRating(eff, false, 'herbicide', trial, [trial, ctrl1, ctrl2])).toBe('Excellent');
  });

  it('returns Control for control plots and Unrated when only DAA 0 exists', () => {
    expect(computeTrialResultRating([{ daa: 7, weedCover: 90 }], true, 'herbicide')).toBe('Control');
    expect(computeTrialResultRating([{ daa: 0, weedCover: 80 }], false, 'herbicide')).toBe('Unrated');
  });
});
