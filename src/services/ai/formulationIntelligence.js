// src/services/ai/formulationIntelligence.js
// 7-Stage Advanced Formulation Research Workflow
// Separates empirical field-validated history from theoretical/predicted candidate performance.

import { safeJsonParse, isControlPlotTrial } from '../../utils/helpers.js';
import { calculateFormulationCost } from '../../utils/costUtils.js';
import { analyzeFormulationSynergy } from '../../utils/hracSynergy.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import {
  scoreTrialConfounders,
  extractCategoryTrialMetrics,
  analyzeFormulationPortfolio
} from '../../utils/formulationIntelligence.js';

export {
  scoreTrialConfounders,
  extractCategoryTrialMetrics,
  analyzeFormulationPortfolio
};

/**
 * Executes the 7-stage formulation research intelligence workflow on live inventory & trials
 */
export function runFormulationIntelligenceWorkflow({
  trials = [],
  formulations = [],
  ingredients = [],
  activeCategory = 'herbicide',
  target = ''
}) {
  const cat = (activeCategory || 'herbicide').toLowerCase();
  const catTrials = trials.filter(t => (t.Category || 'herbicide').toLowerCase() === cat && !isControlPlotTrial(t));
  const catForms = formulations.filter(f => (f.Category || 'herbicide').toLowerCase() === cat);
  const catIngs = ingredients.filter(i => (i.Category || 'herbicide').toLowerCase() === cat || !i.Category);
  const effThreshold = (cat === 'nutrition' || cat === 'biostimulant') ? 15 : 70;

  // Stage 1: Ingredient Intelligence
  const ingredientPool = catIngs.map(i => ({
    name: i.Name || i.IngredientName || 'Ingredient',
    type: i.Type || 'Active',
    moa: i.HRAC || i.ModeOfAction || 'Unspecified',
    costPerUnit: i.CostPerUnit || null,
    unit: i.Unit || 'L'
  })).slice(0, 20);

  // Stage 2: Historical Winning Ingredients
  const winningIngredientCounts = new Map();
  catForms.forEach(f => {
    const fTrials = catTrials.filter(t => (t.FormulationName || '').toLowerCase() === (f.Name || '').toLowerCase());
    const effs = fTrials.map(t => getTrialCalculatedEfficacy(t, cat)).filter(v => v !== null);
    const meanEff = effs.length ? effs.reduce((a, b) => a + b, 0) / effs.length : null;
    if (meanEff !== null && meanEff >= effThreshold) {
      const ings = Array.isArray(f.Ingredients) && f.Ingredients.length ? f.Ingredients : safeJsonParse(f.IngredientsJSON, []);
      if (Array.isArray(ings)) {
        ings.forEach(ing => {
          const nm = (ing.name || ing.IngredientName || '').trim();
          if (nm) winningIngredientCounts.set(nm, (winningIngredientCounts.get(nm) || 0) + 1);
        });
      }
    }
  });

  // Stage 3: Compatibility & Antagonism Screen on existing multi-active formulas
  const compatibilityAlerts = [];
  catForms.slice(0, 15).forEach(f => {
    const ings = Array.isArray(f.Ingredients) && f.Ingredients.length ? f.Ingredients : safeJsonParse(f.IngredientsJSON, []);
    if (Array.isArray(ings) && ings.length >= 2) {
      const syn = analyzeFormulationSynergy(ings, cat);
      if (syn?.hasAntagonism && syn.antagonismAlerts?.length) {
        compatibilityAlerts.push({
          formulation: f.Name,
          alerts: syn.antagonismAlerts.map(a => a.title)
        });
      }
    }
  });

  // Stage 4-7 metadata for grounded LLM synthesis
  return {
    category: cat,
    target: target || 'Broad Spectrum',
    stage1_ingredientCount: catIngs.length,
    stage1_samplePool: ingredientPool.slice(0, 12),
    stage2_winningIngredients: Array.from(winningIngredientCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, winCount]) => ({ name, successfulFormulations: winCount })),
    stage3_compatibilityAlerts: compatibilityAlerts.slice(0, 5),
    stage5_existingFormulationCosts: catForms.slice(0, 10).map(f => ({
      name: f.Name,
      costPerL: calculateFormulationCost(f, catIngs) || null
    })),
    evidenceRule: 'Predicted efficacy for any novel candidate is THEORETICAL ONLY until validated by replicated field trials (RCBD >=3 reps).'
  };
}
