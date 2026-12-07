import { describe, it, expect } from 'vitest';
import {
  isFormulationEligibleForTrial,
  getCategoryFormulationsForTrial,
  filterFormulationsForDropdown,
} from '../utils/formulationTrialUtils.js';

describe('formulationTrialUtils - New Trial Formulation Dropdown', () => {
  it('marks any saved formulation with 1 or more valid ingredients as eligible for trials', () => {
    const oneIng = { ID: 'f1', Name: 'Single Active', IngredientsJSON: JSON.stringify([{ name: 'Quizalofop', quantity: '5', unit: '%' }]) };
    const twoIng = { ID: 'f2', Name: 'Two-Way Mix', IngredientsJSON: JSON.stringify([{ name: 'A', quantity: '10' }, { name: 'B', quantity: '20' }]) };
    const threeIng = { ID: 'f3', Name: 'Three-Way Mix', IngredientsJSON: JSON.stringify([{ name: 'A' }, { name: 'B' }, { name: 'C' }]) };
    const emptyIng = { ID: 'f4', Name: 'Empty Draft', IngredientsJSON: '[]' };

    expect(isFormulationEligibleForTrial(oneIng)).toBe(true);
    expect(isFormulationEligibleForTrial(twoIng)).toBe(true);
    expect(isFormulationEligibleForTrial(threeIng)).toBe(true);
    expect(isFormulationEligibleForTrial(emptyIng)).toBe(false);
    expect(isFormulationEligibleForTrial(null)).toBe(false);
  });

  it('filters category formulations case-insensitively and preserves newly saved order', () => {
    const formulations = [
      { ID: 'new-1', Name: 'Fresh Nutrition', Category: 'Nutrition', IngredientsJSON: JSON.stringify([{ name: 'NPK 19-19-19' }]) },
      { ID: 'herb-1', Name: 'Herb Mix', Category: 'Herbicide', IngredientsJSON: JSON.stringify([{ name: 'Glyphosate' }]) },
      { ID: 'herb-legacy', Name: 'Legacy Herb', IngredientsJSON: JSON.stringify([{ name: '2,4-D' }]) },
      { ID: 'empty-herb', Name: 'No Ingredients', Category: 'herbicide', IngredientsJSON: '[]' },
    ];

    const nutritionPool = getCategoryFormulationsForTrial(formulations, 'nutrition');
    expect(nutritionPool.map(f => f.ID)).toEqual(['new-1']);

    const herbicidePool = getCategoryFormulationsForTrial(formulations, 'herbicide');
    expect(herbicidePool.map(f => f.ID)).toEqual(['herb-1', 'herb-legacy']);
  });

  it('shows full pool when query is empty or matches selected formulation, and filters by name or code', () => {
    const pool = [
      { ID: '1', Name: 'Goweed Ultra', Code: 'GW-01' },
      { ID: '2', Name: 'NPK Booster', Code: 'NPK-9' },
      { ID: '3', Name: 'BioRoot Plus', Code: 'BRP-2' },
    ];

    expect(filterFormulationsForDropdown(pool, '', '')).toHaveLength(3);
    expect(filterFormulationsForDropdown(pool, 'Goweed Ultra', '1')).toHaveLength(3);
    expect(filterFormulationsForDropdown(pool, 'npk-9', '')).toEqual([pool[1]]);
    expect(filterFormulationsForDropdown(pool, 'bioroot', '')).toEqual([pool[2]]);
  });
});
