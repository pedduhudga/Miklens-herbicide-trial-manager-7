import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  validateAIAnalysisCategory,
  filterTrialsByCategory,
  filterProjectsByCategory,
} from '../utils/aiCategoryIsolation.js';

const ALL_CATEGORIES = ['herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant'];

const SAMPLE_TRIALS = [
  { ID: 'trial1', ProjectID: 'proj1', Category: 'herbicide', FormulationName: 'Herbicide A' },
  { ID: 'trial2', ProjectID: 'proj2', Category: 'fungicide', FormulationName: 'Fungicide B' },
  { ID: 'trial3', ProjectID: 'proj3', Category: 'pesticide', FormulationName: 'Pesticide C' },
  { ID: 'trial4', ProjectID: 'proj4', Category: 'nutrition', FormulationName: 'Fertilizer D' },
  { ID: 'trial5', ProjectID: 'proj5', Category: 'biostimulant', FormulationName: 'Biostim E' },
];

const SAMPLE_PROJECTS = [
  { ID: 'proj1', Name: 'Herbicide Project', Category: 'herbicide' },
  { ID: 'proj2', Name: 'Fungicide Project', Category: 'fungicide' },
  { ID: 'proj3', Name: 'Pesticide Project', Category: 'pesticide' },
  { ID: 'proj4', Name: 'Nutrition Project', Category: 'nutrition' },
  { ID: 'proj5', Name: 'Biostimulant Project', Category: 'biostimulant' },
];

describe('Category Isolation Enforcement (Live Behavior)', () => {
  it('accepts all valid categories and rejects invalid categories', () => {
    for (const cat of ALL_CATEGORIES) {
      expect(validateAIAnalysisCategory(cat, 'unit test')).toBe(cat);
    }
    expect(() => validateAIAnalysisCategory('unknown', 'unit test')).toThrow(/Invalid category/);
    expect(() => validateAIAnalysisCategory('', 'unit test')).toThrow(/Invalid category/);
  });

  it('strictly isolates trials by activeCategory across all 5 categories', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_CATEGORIES),
        (activeCategory) => {
          const filtered = filterTrialsByCategory(SAMPLE_TRIALS, activeCategory);
          expect(filtered.length).toBe(1);
          expect(filtered.every(t => (t.Category || 'herbicide') === activeCategory)).toBe(true);
        }
      )
    );
  });

  it('strictly isolates projects by activeCategory across all 5 categories', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_CATEGORIES),
        (activeCategory) => {
          const filtered = filterProjectsByCategory(SAMPLE_PROJECTS, activeCategory);
          expect(filtered.length).toBe(1);
          expect(filtered.every(p => (p.Category || 'herbicide') === activeCategory)).toBe(true);
        }
      )
    );
  });

  it('handles non-array inputs gracefully without cross-category leakage', () => {
    expect(filterTrialsByCategory(null, 'herbicide')).toEqual([]);
    expect(filterProjectsByCategory(undefined, 'fungicide')).toEqual([]);
  });
});
