import { describe, it, expect } from 'vitest';
import { filterHighConfidenceWeeds, reconcileHerbicidePhotoResult } from '../services/multiProviderAI.js';

describe('filterHighConfidenceWeeds', () => {
  it('keeps HIGH, MEDIUM, numeric >= 0.7, and unannotated entries while dropping LOW / < 0.7', () => {
    const input = [
      { species: 'Bermuda Grass (Cynodon dactylon)', cover: 30, confidence: 'HIGH' },
      { species: 'Parthenium Weed (Parthenium hysterophorus)', cover: 12, confidence: 'MEDIUM' },
      { species: 'Purple Nutsedge (Cyperus rotundus)', cover: 8, confidence: 0.88 },
      { species: 'Pigweed (Amaranthus viridis)', cover: 6, confidence: 0.7 },
      { species: 'Wrong Guess (Foo bar)', cover: 4, confidence: 'LOW' },
      { species: 'Blurry Guess (Baz qux)', cover: 3, confidence: 0.55 },
      { species: 'Low Pct Guess', cover: 2, confidence: '60%' },
      { species: 'Legacy Unannotated Weed', cover: 10 },
    ];

    const kept = filterHighConfidenceWeeds(input);
    expect(kept.map(w => w.species)).toEqual([
      'Bermuda Grass (Cynodon dactylon)',
      'Parthenium Weed (Parthenium hysterophorus)',
      'Purple Nutsedge (Cyperus rotundus)',
      'Pigweed (Amaranthus viridis)',
      'Legacy Unannotated Weed',
    ]);
  });

  it('drops trivial <5% Unknown placeholders when named confident species are present', () => {
    const input = [
      { species: 'Bermuda Grass (Cynodon dactylon)', cover: 40, confidence: 'HIGH' },
      { species: 'Unknown Broadleaf (Unknown spp.)', cover: 2, confidence: 'MEDIUM' },
      { species: 'Unknown Grass Species (Poaceae spp.)', cover: 12, confidence: 'MEDIUM' },
    ];

    const kept = filterHighConfidenceWeeds(input);
    expect(kept.map(w => w.species)).toEqual([
      'Bermuda Grass (Cynodon dactylon)',
      'Unknown Grass Species (Poaceae spp.)',
    ]);
  });

  it('filters low-confidence weeds inside reconcileHerbicidePhotoResult', () => {
    const parsed = {
      isValidPlotPhoto: true,
      totalWeedCover: 35,
      weeds: [
        { species: 'Bermuda Grass (Cynodon dactylon)', cover: 30, status: 'Healthy', confidence: 'HIGH' },
        { species: 'Bad Guess (Fake spp.)', cover: 5, status: 'Healthy', confidence: 'LOW' },
      ],
    };

    const reconciled = reconcileHerbicidePhotoResult(parsed, null);
    expect(reconciled.weeds.map(w => w.species)).toEqual(['Bermuda Grass (Cynodon dactylon)']);
  });
});
