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

  it('places the signed-in scientist newly saved formulations at the top ahead of older and other-user formulas', () => {
    const ing = JSON.stringify([{ name: 'Quizalofop', quantity: '10', unit: '%' }]);
    const formulations = [
      { ID: 'legacy-1', Name: 'E4', Category: 'herbicide', IngredientsJSON: ing, CreatedBy: 'other-uid', CreatedAt: '2026-12-28T10:00:00.000Z' },
      { ID: 'other-new', Name: 'Other Recent', Category: 'herbicide', IngredientsJSON: ing, CreatedBy: 'other-uid', CreatedAt: '2026-12-29T12:00:00.000Z' },
      { ID: 'own-old', Name: 'My Old Blend', Category: 'herbicide', IngredientsJSON: ing, CreatedBy: 'sci-uid-1', CreatedAt: '2026-12-20T09:00:00.000Z' },
      { ID: 'own-newest', Name: 'My Newly Saved Formula', Category: 'herbicide', IngredientsJSON: ing, CreatedBy: 'sci-uid-1', CreatedAt: '2026-12-29T12:45:00.000Z' },
      { ID: 'unclaimed-old', Name: 'Shared Legacy', Category: 'herbicide', IngredientsJSON: ing },
    ];

    const pool = getCategoryFormulationsForTrial(formulations, 'herbicide', false, {
      user: { uid: 'sci-uid-1', Role: 'User', Username: 'scientist@miklens.com' },
      auth: { uid: 'sci-uid-1' },
    });

    expect(pool.map(f => f.ID)).toEqual([
      'own-newest',
      'own-old',
      'other-new',
      'legacy-1',
      'unclaimed-old',
    ]);
  });

  it('keeps an admin own newly saved formulation above newer formulas created by other scientists', () => {
    const ing = JSON.stringify([{ name: 'NPK', quantity: '19', unit: '%' }]);
    const formulations = [
      { ID: 'sci-latest', Name: 'Colleague Formula', Category: 'nutrition', IngredientsJSON: ing, CreatedBy: 'colleague-uid', CreatedAt: '2026-12-29T13:00:00.000Z' },
      { ID: 'admin-saved', Name: 'Admin Newly Saved', Category: 'nutrition', IngredientsJSON: ing, CreatedBy: 'admin-uid', UpdatedAt: '2026-12-29T11:30:00.000Z', CreatedAt: '2026-12-10T08:00:00.000Z' },
      { ID: 'admin-older', Name: 'Admin Earlier Formula', Category: 'nutrition', IngredientsJSON: ing, CreatedBy: 'admin-uid', _createdAt: { seconds: 1798000000, nanoseconds: 0 } },
    ];

    const pool = getCategoryFormulationsForTrial(formulations, 'nutrition', false, {
      user: { uid: 'admin-uid', Role: 'Admin', Username: 'admin@miklens.com' },
      auth: { uid: 'admin-uid' },
    });

    expect(pool.map(f => f.ID)).toEqual(['admin-saved', 'admin-older', 'sci-latest']);
  });

  it('supports numeric epoch IDs, previousUids, and legacy Username CreatedBy matching', () => {
    const ing = JSON.stringify([{ name: 'BioExtract', quantity: '5', unit: '%' }]);
    const formulations = [
      { ID: '1798000000000', Name: 'Numeric ID Older', Category: 'biostimulant', IngredientsJSON: ing, CreatedBy: 'legacy-uid-9' },
      { ID: 'OPT_1798528788319', Name: 'Optimizer Draft Newest', Category: 'biostimulant', IngredientsJSON: ing, CreatedBy: 'Scientist@Miklens.com' },
      { ID: 'other-1', Name: 'Other Scientist', Category: 'biostimulant', IngredientsJSON: ing, CreatedBy: 'someone-else', CreatedAt: '2026-12-30T00:00:00.000Z' },
    ];

    const pool = getCategoryFormulationsForTrial(formulations, 'biostimulant', false, {
      user: {
        uid: 'new-firebase-uid',
        Role: 'User',
        Username: 'scientist@miklens.com',
        previousUids: ['legacy-uid-9'],
      },
      auth: { uid: 'new-firebase-uid' },
    });

    expect(pool.map(f => f.ID)).toEqual(['OPT_1798528788319', '1798000000000', 'other-1']);
  });
});
