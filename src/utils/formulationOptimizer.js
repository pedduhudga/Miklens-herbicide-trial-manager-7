// src/utils/formulationOptimizer.js
// Phase 13: Cross-Trial Ingredient Attribution, "What-If" Outcome Predictor & Auto-Optimization Recommender
// Grounded deterministically in historical trials, formulations, ingredients, and HRAC/FRAC/IRAC synergy rules.

import { safeJsonParse } from './helpers.js';
import { analyzeFormulationSynergy, identifyMoA } from './hracSynergy.js';
import {
  getFormulationCostDetails,
  findIngredientInLibrary,
  parseIngredientCost,
  convertQuantityToBase
} from './costUtils.js';

function getCanonicalIngredientUnit(unitStr) {
  const u = String(unitStr || '').trim().toLowerCase();
  if (['ml', 'cc', 'l', 'lt', 'ltr', 'liter', 'liters', 'litre', 'litres'].includes(u)) return 'ml';
  if (['g', 'gm', 'gms', 'gram', 'grams', 'kg', 'kgs', 'kilogram', 'kilograms', 'mg', 'mgs', 'milligram', 'milligrams'].includes(u)) return 'g';
  return String(unitStr || 'ml').trim() || 'ml';
}

function normalizeIngredientQtyToUnit(qty, fromUnit, toUnit) {
  const num = Number(qty) || 0;
  const fromNorm = String(fromUnit || '').trim().toLowerCase();
  const toNorm = String(toUnit || '').trim().toLowerCase();
  if (!fromNorm || !toNorm || fromNorm === toNorm) return num;
  const toBaseArg = toNorm === 'g' ? 'gm' : toNorm;
  const fromBaseArg = fromNorm === 'g' ? 'gm' : fromNorm;
  return convertQuantityToBase(num, fromBaseArg, toBaseArg);
}
import {
  analyzeFormulationPortfolio,
  getDoseToBatchUnitFactor
} from './formulationIntelligence.js';
import {
  classifyIngredientRole as classifyCoarseRole,
  suggestReplacementIngredients
} from '../services/ai/formulaOptimizer.js';

function parseRecipeIngredients(formulationOrIngs) {
  const raw = Array.isArray(formulationOrIngs)
    ? formulationOrIngs
    : Array.isArray(formulationOrIngs?.Ingredients) && formulationOrIngs.Ingredients.length > 0
      ? formulationOrIngs.Ingredients
      : safeJsonParse(formulationOrIngs?.IngredientsJSON, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(i => i && (i.name || i.Name || i.IngredientName))
    .map(i => ({
      name: String(i.name || i.Name || i.IngredientName || '').trim(),
      quantity: Math.max(0, Number(i.quantity ?? i.qty) || 0),
      unit: String(i.unit || 'ml').trim() || 'ml'
    }))
    .filter(i => i.name);
}

/**
 * Classifies an ingredient into a detailed functional formulation role:
 * 'active' | 'surfactant/adjuvant' | 'solvent' | 'stabilizer' | 'nutrient/bio-active'
 */
export function classifyFunctionalRole(ing, category = 'herbicide', libItem = null) {
  const merged = {
    ...(libItem || {}),
    ...(typeof ing === 'string' ? { Name: ing } : (ing || {}))
  };
  const text = `${merged.Name || merged.name || merged.IngredientName || ''} ${merged.Type || ''} ${merged.Notes || ''} ${merged.Role || ''}`.toLowerCase();

  if (/\b(stabilizer|buffer|antifoam|defoamer|preservative|chelator|edta|thickener|xanthan|polymer|binder)\b/i.test(text)) {
    return 'stabilizer';
  }
  if (/\b(surfactant|adjuvant|penetrant|sticker|spreader|silicone|organosilicone|mso|methylated|tween|sls|emulsifier|wetting)\b/i.test(text)) {
    return 'surfactant/adjuvant';
  }
  if (/\b(solvent|water|carrier|xylene|dmf|dmso|alcohol|glycol|kerosene|aromatic|diluent)\b/i.test(text)) {
    return 'solvent';
  }

  const coarse = classifyCoarseRole(merged);
  const cat = String(category || 'herbicide').toLowerCase();
  if (cat === 'nutrition' || cat === 'biostimulant' || coarse === 'organic') {
    return 'nutrient/bio-active';
  }
  if (coarse === 'adjuvant') {
    return 'surfactant/adjuvant';
  }
  return 'active';
}

function getIngredientKey(name, libraryIngredients = []) {
  const lib = findIngredientInLibrary(name, libraryIngredients);
  const canonical = String(lib?.Name || lib?.name || name || '').trim();
  return {
    key: canonical.toLowerCase().replace(/\s+/g, ' '),
    displayName: canonical,
    libItem: lib
  };
}

function avgWeighted(items, valKey = 'val', weightKey = 'w') {
  let wSum = 0;
  let vSum = 0;
  items.forEach(item => {
    const v = item[valKey];
    const w = item[weightKey] ?? 1;
    if (v !== null && v !== undefined && Number.isFinite(v) && w > 0) {
      wSum += w;
      vSum += v * w;
    }
  });
  return wSum > 0 ? vSum / wSum : null;
}

/**
 * Analyzes cross-trial ingredient attribution: computes average efficacy at/near targetDosage,
 * average ED90 shift (with vs without), sample size n, cost efficiency, and diminishing returns.
 */
export function analyzeIngredientEffects({
  portfolio = null,
  trials = [],
  formulations = [],
  ingredients = [],
  category = 'herbicide',
  targetDosage = 25,
  targetUnit = 'ml/L'
} = {}) {
  const cat = String(category || 'herbicide').toLowerCase();
  const port = portfolio || analyzeFormulationPortfolio({
    trials,
    formulations,
    ingredients,
    category: cat,
    targetDosage,
    targetUnit
  });
  const catIngs = (ingredients || []).filter(i => !i.Category || String(i.Category).toLowerCase() === cat);
  const parsedTargetDose = Number(targetDosage) > 0 ? Number(targetDosage) : 25;

  // Map every formulation row in portfolio with normalized ingredient map
  const formulaRecords = port.formulations.map(f => {
    const ings = parseRecipeIngredients(f.ingredients);
    const ingMap = new Map();
    ings.forEach(ing => {
      const { key, displayName, libItem } = getIngredientKey(ing.name, catIngs);
      if (!key) return;
      const canonicalUnit = getCanonicalIngredientUnit(ing.unit || libItem?.Unit || 'ml');
      const canonicalQuantity = normalizeIngredientQtyToUnit(ing.quantity, ing.unit, canonicalUnit);
      ingMap.set(key, {
        key,
        displayName,
        libItem,
        quantity: canonicalQuantity,
        rawQuantity: ing.quantity,
        unit: canonicalUnit,
        rawUnit: ing.unit,
        role: classifyFunctionalRole(ing, cat, libItem)
      });
    });
    return { row: f, ingMap };
  });

  // Collect all distinct ingredients present in recipes
  const allIngredientKeys = new Map();
  formulaRecords.forEach(({ ingMap }) => {
    ingMap.forEach((info, key) => {
      if (!allIngredientKeys.has(key)) {
        allIngredientKeys.set(key, info);
      }
    });
  });

  const ingredientStats = [];

  allIngredientKeys.forEach((meta, ingKey) => {
    const withEntries = formulaRecords.filter(r => r.ingMap.has(ingKey));
    const withoutEntries = formulaRecords.filter(r => !r.ingMap.has(ingKey) && r.row.n > 0);

    // Weighted efficacy at/near target dosage (fallback to formula weightedEfficacy when near-target not recorded)
    const collectTargetEff = (entries) => {
      const pts = [];
      entries.forEach(({ row }) => {
        if (row.n <= 0) return;
        const nearPts = (row.trialDetails || []).filter(
          td => td.numericDosage !== null &&
            Math.abs(td.numericDosage - parsedTargetDose) / parsedTargetDose <= 0.25 &&
            td.primaryScore !== null
        );
        if (nearPts.length > 0) {
          nearPts.forEach(p => pts.push({ val: p.primaryScore, w: p.qualityWeight }));
        } else if (row.weightedEfficacy !== null) {
          pts.push({ val: row.weightedEfficacy, w: Math.max(0.5, row.n * (row.avgQualityWeight || 1)) });
        }
      });
      return pts;
    };

    const withTargetPts = collectTargetEff(withEntries);
    const withoutTargetPts = collectTargetEff(withoutEntries);
    const withTargetTrialsCount = withEntries.reduce((s, e) => s + (e.row.trialDetails || []).filter(
      td => td.numericDosage !== null && Math.abs(td.numericDosage - parsedTargetDose) / parsedTargetDose <= 0.25
    ).length, 0);

    const avgEffWith = avgWeighted(withTargetPts);
    const avgEffWithout = avgWeighted(withoutTargetPts);
    const efficacyLiftAtTarget = (avgEffWith !== null && avgEffWithout !== null)
      ? Number((avgEffWith - avgEffWithout).toFixed(1))
      : null;

    // ED90 comparison (with vs without)
    const ed90WithList = withEntries.map(e => e.row.ed90).filter(v => v !== null && Number.isFinite(v));
    const ed90WithoutList = withoutEntries.map(e => e.row.ed90).filter(v => v !== null && Number.isFinite(v));
    const avgEd90With = ed90WithList.length > 0
      ? Number((ed90WithList.reduce((a, b) => a + b, 0) / ed90WithList.length).toFixed(2))
      : null;
    const avgEd90Without = ed90WithoutList.length > 0
      ? Number((ed90WithoutList.reduce((a, b) => a + b, 0) / ed90WithoutList.length).toFixed(2))
      : null;
    const ed90Shift = (avgEd90With !== null && avgEd90Without !== null)
      ? Number((avgEd90With - avgEd90Without).toFixed(2))
      : null;

    // Sample size n (total historical trials using this ingredient)
    const sampleSize = withEntries.reduce((s, e) => s + e.row.n, 0);
    const quantities = withEntries
      .map(e => e.ingMap.get(ingKey)?.quantity || 0)
      .filter(q => q > 0);
    const avgQuantity = quantities.length > 0
      ? Number((quantities.reduce((a, b) => a + b, 0) / quantities.length).toFixed(1))
      : 0;

    // Cost contribution estimate across formulations containing this ingredient (using canonical unit ml/g)
    const libCost = meta.libItem ? parseIngredientCost(meta.libItem) : 0;
    const canonicalUnit = withEntries[0]?.ingMap.get(ingKey)?.unit || getCanonicalIngredientUnit(meta.libItem?.Unit || 'ml');
    const unit = canonicalUnit;
    const costDetails = avgQuantity > 0
      ? getFormulationCostDetails([{ name: meta.displayName, quantity: avgQuantity, unit }], catIngs)
      : { totalCost: 0 };
    const costContributionPerL = costDetails.totalCost || 0;

    // Diminishing returns detection across recipes varying in this ingredient's concentration (normalized to canonicalUnit)
    const concPerfPairs = withEntries
      .filter(e => (e.ingMap.get(ingKey)?.quantity || 0) > 0 && e.row.weightedEfficacy !== null && e.row.n > 0)
      .map(e => {
        const entry = e.ingMap.get(ingKey);
        const normQty = normalizeIngredientQtyToUnit(entry.quantity, entry.unit, canonicalUnit);
        return {
          qty: Number(normQty.toFixed(2)),
          eff: e.row.efficacyAtTargetDose ?? e.row.weightedEfficacy,
          formulationName: e.row.formulationName
        };
      })
      .sort((a, b) => a.qty - b.qty);

    let diminishingReturns = false;
    let diminishingReturnsNote = null;
    let optimalDoseCeiling = null;
    if (concPerfPairs.length >= 2) {
      const lowest = concPerfPairs[0];
      const highest = concPerfPairs[concPerfPairs.length - 1];
      if (highest.qty >= lowest.qty * 1.4 && (highest.eff - lowest.eff) <= 2) {
        diminishingReturns = true;
        optimalDoseCeiling = lowest.qty;
        diminishingReturnsNote = `Over-dosing signal: ${highest.qty}${unit} (${highest.eff}%) adds <=2% vs ${lowest.qty}${unit} (${lowest.eff}%).`;
      }
    }

    const effScore = avgEffWith ?? 0;
    const costDenom = Math.max(1, costContributionPerL || (libCost > 0 ? libCost * 0.1 : 10));
    const costEfficiencyScore = Number(Math.min(100, (effScore / costDenom) * 10).toFixed(1));

    const confidence = sampleSize >= 5 ? 'High' : sampleSize >= 2 ? 'Medium' : 'Low';

    ingredientStats.push({
      ingredientKey: ingKey,
      name: meta.displayName,
      role: meta.role,
      sampleSize,
      n: sampleSize,
      targetTrialCount: withTargetTrialsCount,
      formulationCount: withEntries.length,
      confidence,
      avgEfficacyAtTarget: avgEffWith !== null ? Number(avgEffWith.toFixed(1)) : null,
      withoutAvgEfficacyAtTarget: avgEffWithout !== null ? Number(avgEffWithout.toFixed(1)) : null,
      efficacyLiftAtTarget,
      avgEd90With,
      avgEd90Without,
      ed90Shift,
      avgQuantity,
      unit,
      canonicalUnit,
      unitCost: libCost,
      costContributionPerL,
      costEfficiencyScore,
      diminishingReturns,
      optimalDoseCeiling,
      diminishingReturnsNote
    });
  });

  ingredientStats.sort((a, b) => {
    const scoreA = (a.efficacyLiftAtTarget ?? (a.avgEfficacyAtTarget ?? 0) * 0.2) - (a.ed90Shift ?? 0);
    const scoreB = (b.efficacyLiftAtTarget ?? (b.avgEfficacyAtTarget ?? 0) * 0.2) - (b.ed90Shift ?? 0);
    return scoreB - scoreA || b.n - a.n;
  });

  // Aggregate by functional role
  const roleMap = new Map();
  ingredientStats.forEach(item => {
    if (!roleMap.has(item.role)) roleMap.set(item.role, []);
    roleMap.get(item.role).push(item);
  });

  const roleSummary = Array.from(roleMap.entries()).map(([role, items]) => {
    const effs = items.map(i => i.avgEfficacyAtTarget).filter(v => v !== null);
    const lifts = items.map(i => i.efficacyLiftAtTarget).filter(v => v !== null);
    const totalN = items.reduce((s, i) => s + i.n, 0);
    return {
      role,
      ingredientCount: items.length,
      sampleSize: totalN,
      avgEfficacyAtTarget: effs.length ? Number((effs.reduce((a, b) => a + b, 0) / effs.length).toFixed(1)) : null,
      avgEfficacyLift: lifts.length ? Number((lifts.reduce((a, b) => a + b, 0) / lifts.length).toFixed(1)) : null
    };
  });

  return {
    category: cat,
    targetDosage: parsedTargetDose,
    targetUnit,
    ingredients: ingredientStats,
    roleSummary
  };
}

/**
 * Predicts expected performance, ED90, cost, synergy alerts, and confidence
 * for an in-silico draft ingredient recipe based on historical trial analogs & lift deltas.
 */
export function predictFormulationOutcome({
  draftIngredients = [],
  formulations = [],
  trials = [],
  ingredients = [],
  category = 'herbicide',
  targetDosage = 25,
  targetUnit = 'ml/L',
  portfolio = null,
  ingredientEffects = null
} = {}) {
  const cat = String(category || 'herbicide').toLowerCase();
  const isGrowthCat = cat === 'nutrition' || cat === 'biostimulant';
  const parsedTargetDose = Number(targetDosage) > 0 ? Number(targetDosage) : 25;
  const unitFactor = getDoseToBatchUnitFactor(targetUnit);
  const catIngs = (ingredients || []).filter(i => !i.Category || String(i.Category).toLowerCase() === cat);

  const cleanDraft = parseRecipeIngredients(draftIngredients);
  const costDetails = getFormulationCostDetails(cleanDraft, catIngs);
  const costPerLiter = costDetails.costPerUnit || 0;
  const costAtTargetDose = costPerLiter > 0
    ? Number((costPerLiter * parsedTargetDose * unitFactor).toFixed(2))
    : 0;

  if (cleanDraft.length === 0) {
    return {
      category: cat,
      targetDosage: parsedTargetDose,
      targetUnit,
      predictedEfficacyAtTarget: { estimate: null, min: null, max: null },
      predictedEd90: null,
      costPerLiter: 0,
      costAtTargetDose: 0,
      confidence: 'Low',
      sampleSize: 0,
      n: 0,
      synergyAndAntagonismAlerts: [],
      supportingAnalogTrials: [],
      moaGroups: []
    };
  }

  const port = portfolio || analyzeFormulationPortfolio({
    trials,
    formulations,
    ingredients,
    category: cat,
    targetDosage: parsedTargetDose,
    targetUnit
  });
  const effEffects = ingredientEffects || analyzeIngredientEffects({
    portfolio: port,
    trials,
    formulations,
    ingredients,
    category: cat,
    targetDosage: parsedTargetDose,
    targetUnit
  });

  const effMap = new Map(effEffects.ingredients.map(i => [i.ingredientKey, i]));

  // Build normalized draft ingredient map (canonicalized to ml / g for cross-unit similarity)
  const draftMap = new Map();
  cleanDraft.forEach(ing => {
    const { key, displayName } = getIngredientKey(ing.name, catIngs);
    if (!key) return;
    const cUnit = getCanonicalIngredientUnit(ing.unit);
    const cQty = normalizeIngredientQtyToUnit(ing.quantity, ing.unit, cUnit);
    draftMap.set(key, { ...ing, quantity: cQty, unit: cUnit, key, displayName });
  });

  // 1. Score analog formulations via Jaccard + concentration proximity
  const analogs = [];
  port.formulations.forEach(f => {
    if (f.pendingEvaluation || f.n <= 0 || f.weightedEfficacy === null) return;
    const fIngs = parseRecipeIngredients(f.ingredients);
    if (fIngs.length === 0) return;

    const fMap = new Map();
    fIngs.forEach(ing => {
      const { key, displayName } = getIngredientKey(ing.name, catIngs);
      if (!key) return;
      const cUnit = getCanonicalIngredientUnit(ing.unit);
      const cQty = normalizeIngredientQtyToUnit(ing.quantity, ing.unit, cUnit);
      fMap.set(key, { ...ing, quantity: cQty, unit: cUnit, key, displayName });
    });

    const sharedKeys = [];
    draftMap.forEach((_, k) => {
      if (fMap.has(k)) sharedKeys.push(k);
    });
    if (sharedKeys.length === 0) return;

    const unionSize = new Set([...draftMap.keys(), ...fMap.keys()]).size;
    const jaccard = sharedKeys.length / unionSize;

    const concScores = sharedKeys.map(k => {
      const qA = draftMap.get(k).quantity;
      const qB = fMap.get(k).quantity;
      if (qA <= 0 && qB <= 0) return 1;
      const maxQ = Math.max(qA, qB);
      return maxQ > 0 ? Math.max(0, 1 - Math.abs(qA - qB) / maxQ) : 0;
    });
    const concProximity = concScores.reduce((a, b) => a + b, 0) / concScores.length;
    const similarity = Number((0.65 * jaccard + 0.35 * concProximity).toFixed(3));

    analogs.push({
      formulationId: f.formulationId,
      formulationName: f.formulationName,
      similarity,
      similarityPct: Math.round(similarity * 100),
      sampleSize: f.n,
      n: f.n,
      weightedEfficacy: f.weightedEfficacy,
      efficacyAtTargetDose: f.efficacyAtTargetDose,
      ed90: f.ed90,
      costPerLiter: f.costPerLiter,
      sharedIngredients: sharedKeys.map(k => draftMap.get(k).displayName),
      sharedKeySet: new Set(sharedKeys),
      missingFromAnalogKeys: [...draftMap.keys()].filter(k => !fMap.has(k)),
      proofTrialIds: (f.trialDetails || [])
        .filter(d => !d.isBaselineOnly && d.primaryScore !== null)
        .slice(0, 3)
        .map(d => d.trialId)
        .filter(Boolean),
      pendingEvaluation: Boolean(f.pendingEvaluation)
    });
  });

  analogs.sort((a, b) => b.similarity - a.similarity || b.n - a.n);
  const topAnalogs = analogs.slice(0, 5);

  // 2. Synergy & Antagonism evaluation
  const syn = analyzeFormulationSynergy(cleanDraft, cat);
  const synergyAndAntagonismAlerts = [];
  if (syn?.antagonismAlerts?.length) {
    syn.antagonismAlerts.forEach(a => {
      synergyAndAntagonismAlerts.push({
        type: 'antagonism',
        title: a.title || 'Tank-Mix Antagonism Risk',
        detail: a.detail || a.recommendation || ''
      });
    });
  }
  if (syn?.synergies?.length) {
    syn.synergies.forEach(s => {
      synergyAndAntagonismAlerts.push({
        type: 'synergy',
        title: s.title || s.name || 'Complementary Synergy',
        detail: s.detail || s.mechanism || ''
      });
    });
  }

  const moaGroups = Array.from(new Set(
    cleanDraft
      .map(i => identifyMoA(i.name, cat))
      .filter(m => m && m.code && m.code !== 'UNKNOWN')
      .map(m => `${m.code} (${m.name || m.group || m.code})`)
  ));

  // 3. Deterministic efficacy & ED90 estimation
  let pointEff = null;
  let predEd90 = null;

  if (topAnalogs.length > 0) {
    let wSum = 0;
    let eSum = 0;
    let edW = 0;
    let edSum = 0;

    topAnalogs.forEach(a => {
      const w = Math.pow(a.similarity, 3) * Math.sqrt(a.n);
      const refEff = a.efficacyAtTargetDose ?? a.weightedEfficacy;
      wSum += w;
      eSum += refEff * w;
      if (a.ed90 !== null && Number.isFinite(a.ed90)) {
        edW += w;
        edSum += a.ed90 * w;
      }
    });

    const baseEff = wSum > 0 ? eSum / wSum : null;
    const baseEd90 = edW > 0 ? edSum / edW : null;

    // Apply damped lift from novel added ingredients present in draft but absent in top analog
    const bestAnalog = topAnalogs[0];
    let liftDelta = 0;
    let ed90Delta = 0;
    bestAnalog.missingFromAnalogKeys.forEach(k => {
      const attr = effMap.get(k);
      if (attr && attr.efficacyLiftAtTarget !== null && Number.isFinite(attr.efficacyLiftAtTarget)) {
        liftDelta += Math.max(-8, Math.min(12, attr.efficacyLiftAtTarget * 0.45));
      }
      if (attr && attr.ed90Shift !== null && Number.isFinite(attr.ed90Shift)) {
        ed90Delta += Math.max(-12, Math.min(8, attr.ed90Shift * 0.55));
      }
    });

    // Multi-MoA / antagonism adjustment
    const moaDelta = (!isGrowthCat && moaGroups.length >= 2 && !syn?.hasAntagonism) ? 2.5 : 0;
    const antagDelta = syn?.hasAntagonism ? -8 : 0;

    if (baseEff !== null) {
      const maxCap = isGrowthCat ? 200 : 98;
      pointEff = Number(Math.max(0, Math.min(maxCap, baseEff + liftDelta + moaDelta + antagDelta)).toFixed(1));
    }
    if (baseEd90 !== null) {
      predEd90 = Number(Math.max(1, baseEd90 + ed90Delta - (moaDelta * 0.3) + (syn?.hasAntagonism ? 4 : 0)).toFixed(2));
    }
  } else {
    // Fallback to ingredient attribution stats if no direct formulation overlap has trials
    const matchedStats = [...draftMap.keys()]
      .map(k => effMap.get(k))
      .filter(s => s && s.n > 0 && s.avgEfficacyAtTarget !== null);
    if (matchedStats.length > 0) {
      const avgEff = matchedStats.reduce((s, x) => s + x.avgEfficacyAtTarget, 0) / matchedStats.length;
      const maxCap = isGrowthCat ? 200 : 98;
      pointEff = Number(Math.max(0, Math.min(maxCap, avgEff + (syn?.hasAntagonism ? -8 : 0))).toFixed(1));
      const edList = matchedStats.map(s => s.avgEd90With).filter(v => v !== null);
      if (edList.length > 0) {
        predEd90 = Number((edList.reduce((a, b) => a + b, 0) / edList.length).toFixed(2));
      }
    }
  }

  const matchingTrialCount = topAnalogs.reduce((s, a) => s + a.n, 0) ||
    [...draftMap.keys()].reduce((s, k) => s + (effMap.get(k)?.n || 0), 0);
  const topSim = topAnalogs[0]?.similarity || 0;

  const confidence = (matchingTrialCount >= 5 && topSim >= 0.45)
    ? 'High'
    : (matchingTrialCount >= 2 && topSim >= 0.2)
    ? 'Medium'
    : 'Low';

  const margin = confidence === 'High' ? 3.5 : confidence === 'Medium' ? 6.5 : 11;
  const maxCap = isGrowthCat ? 200 : 99;
  const predictedEfficacyAtTarget = pointEff !== null
    ? {
        estimate: pointEff,
        min: Number(Math.max(0, pointEff - margin).toFixed(1)),
        max: Number(Math.min(maxCap, pointEff + margin).toFixed(1))
      }
    : { estimate: null, min: null, max: null };

  const supportingAnalogTrials = topAnalogs.map(a => ({
    formulationId: a.formulationId,
    formulationName: a.formulationName,
    similarity: a.similarity,
    similarityPct: a.similarityPct,
    sampleSize: a.sampleSize,
    n: a.n,
    weightedEfficacy: a.weightedEfficacy,
    primaryScore: a.weightedEfficacy,
    efficacyAtTargetDose: a.efficacyAtTargetDose,
    ed90: a.ed90,
    costPerLiter: a.costPerLiter,
    sharedIngredients: a.sharedIngredients,
    proofTrialIds: a.proofTrialIds,
    isBaselineOnly: Boolean(a.pendingEvaluation || a.weightedEfficacy === null),
    pendingEvaluation: Boolean(a.pendingEvaluation || a.weightedEfficacy === null)
  }));

  return {
    category: cat,
    targetDosage: parsedTargetDose,
    targetUnit,
    predictedEfficacyAtTarget,
    predictedEd90: predEd90,
    costPerLiter,
    costAtTargetDose,
    confidence,
    sampleSize: matchingTrialCount,
    n: matchingTrialCount,
    synergyAndAntagonismAlerts,
    moaGroups,
    supportingAnalogTrials
  };
}

/**
 * Generates up to 3 grounded optimization proposals for any selected formulation:
 * 1. Dosage-Down Proposal (lowering ED90 toward targetDosage)
 * 2. Cost-Down Proposal (trimming diminishing-returns concentrations or swapping costly co-formulants)
 * 3. Validation Trial Design (ready-to-run 4-arm RCBD screening protocol)
 */
export function generateOptimizationProposals({
  formulation,
  portfolio = null,
  ingredientEffects = null,
  trials = [],
  formulations = [],
  ingredients = [],
  category = 'herbicide',
  targetDosage = 25,
  targetUnit = 'ml/L'
} = {}) {
  const cat = String(category || 'herbicide').toLowerCase();
  const parsedTargetDose = Number(targetDosage) > 0 ? Number(targetDosage) : 25;
  const catIngs = (ingredients || []).filter(i => !i.Category || String(i.Category).toLowerCase() === cat);

  const port = portfolio || analyzeFormulationPortfolio({
    trials,
    formulations,
    ingredients,
    category: cat,
    targetDosage: parsedTargetDose,
    targetUnit
  });
  const effEffects = ingredientEffects || analyzeIngredientEffects({
    portfolio: port,
    trials,
    formulations,
    ingredients,
    category: cat,
    targetDosage: parsedTargetDose,
    targetUnit
  });

  // Resolve formulation object
  const targetRow = typeof formulation === 'string'
    ? port.formulations.find(f => f.formulationName.toLowerCase() === formulation.toLowerCase() || String(f.formulationId) === formulation)
    : port.formulations.find(f =>
        (formulation?.ID && String(f.formulationId) === String(formulation.ID)) ||
        (formulation?.Name && f.formulationName.toLowerCase() === formulation.Name.toLowerCase())
      );

  const baseName = targetRow?.formulationName || formulation?.Name || formulation?.formulationName || 'Selected Formulation';
  const baseIngs = parseRecipeIngredients(targetRow?.ingredients || formulation);
  const currentCostPerL = targetRow?.costPerLiter ?? getFormulationCostDetails(baseIngs, catIngs).costPerUnit ?? 0;
  const currentKeySet = new Set(baseIngs.map(i => getIngredientKey(i.name, catIngs).key));

  const proposals = [];

  // 1. Dosage-Down Proposal: add high-lift / ED90-lowering booster or adjust adjuvant without antagonism
  if (baseIngs.length > 0) {
    const boosterCandidate = effEffects.ingredients
      .filter(attr =>
        !currentKeySet.has(attr.ingredientKey) &&
        ((attr.ed90Shift !== null && attr.ed90Shift < 0) || (attr.efficacyLiftAtTarget !== null && attr.efficacyLiftAtTarget > 0))
      )
      .sort((a, b) => ((b.efficacyLiftAtTarget || 0) - (b.ed90Shift || 0)) - ((a.efficacyLiftAtTarget || 0) - (a.ed90Shift || 0)))
      .find(attr => {
        const syn = analyzeFormulationSynergy([...baseIngs, { name: attr.name }], cat);
        return !syn?.hasAntagonism;
      });

    if (boosterCandidate) {
      const addQty = boosterCandidate.avgQuantity > 0 ? Math.min(50, Math.round(boosterCandidate.avgQuantity)) : 20;
      const proposedIngredients = [
        ...baseIngs.map(i => ({ ...i })),
        { name: boosterCandidate.name, quantity: addQty, unit: boosterCandidate.unit || 'ml' }
      ];
      const prediction = predictFormulationOutcome({
        draftIngredients: proposedIngredients,
        formulations,
        trials,
        ingredients,
        category: cat,
        targetDosage: parsedTargetDose,
        targetUnit,
        portfolio: port,
        ingredientEffects: effEffects
      });
      const costDeltaPerL = Number((prediction.costPerLiter - currentCostPerL).toFixed(2));
      proposals.push({
        id: 'dosage_down',
        type: 'dosage_down',
        title: `Dosage-Down Boost with ${boosterCandidate.name}`,
        rationale: `Historical trials (n=${boosterCandidate.n}) show ${boosterCandidate.name} shifts efficacy by ${boosterCandidate.efficacyLiftAtTarget !== null ? `+${boosterCandidate.efficacyLiftAtTarget}%` : 'positive lift'} at ${parsedTargetDose} ${targetUnit}${boosterCandidate.ed90Shift !== null ? ` and reduces ED90 by ${Math.abs(boosterCandidate.ed90Shift)} ${targetUnit}` : ''}.`,
        proposedIngredients,
        predictedEfficacyAtTarget: prediction.predictedEfficacyAtTarget,
        predictedEd90: prediction.predictedEd90,
        costPerLiter: prediction.costPerLiter,
        costDeltaPerL,
        confidence: prediction.confidence,
        sampleSize: prediction.sampleSize,
        supportingAnalogTrials: prediction.supportingAnalogTrials
      });
    } else {
      // Fallback: boost or add non-antagonistic adjuvant/surfactant from library if no historical lift candidate found
      const libAdj = catIngs.find(i => {
        const k = getIngredientKey(i.Name || i.name, catIngs).key;
        if (!k || currentKeySet.has(k)) return false;
        return classifyFunctionalRole(i, cat, i) === 'surfactant/adjuvant' &&
          !analyzeFormulationSynergy([...baseIngs, { name: i.Name || i.name }], cat)?.hasAntagonism;
      });
      if (libAdj) {
        const adjName = libAdj.Name || libAdj.name;
        const proposedIngredients = [
          ...baseIngs.map(i => ({ ...i })),
          { name: adjName, quantity: 25, unit: 'ml' }
        ];
        const prediction = predictFormulationOutcome({
          draftIngredients: proposedIngredients,
          formulations,
          trials,
          ingredients,
          category: cat,
          targetDosage: parsedTargetDose,
          targetUnit,
          portfolio: port,
          ingredientEffects: effEffects
        });
        proposals.push({
          id: 'dosage_down',
          type: 'dosage_down',
          title: `Add Penetration Adjuvant (${adjName})`,
          rationale: `Insufficient multi-ingredient lift history for automated delta; adding non-antagonistic ${adjName} from inventory targets foliar uptake to narrow dosage gap.`,
          proposedIngredients,
          predictedEfficacyAtTarget: prediction.predictedEfficacyAtTarget,
          predictedEd90: prediction.predictedEd90,
          costPerLiter: prediction.costPerLiter,
          costDeltaPerL: Number((prediction.costPerLiter - currentCostPerL).toFixed(2)),
          confidence: prediction.confidence,
          sampleSize: prediction.sampleSize,
          supportingAnalogTrials: prediction.supportingAnalogTrials
        });
      }
    }

    // 2. Cost-Down Proposal: trim diminishing-returns ingredient or swap expensive co-formulant
    const attrByKey = new Map(effEffects.ingredients.map(i => [i.ingredientKey, i]));
    let costProposedIngs = null;
    let costRationale = '';

    // 2a. Check if any ingredient in recipe is above its diminishing-returns ceiling (trim back toward optimalDoseCeiling)
    const overDosedIdx = baseIngs.findIndex(ing => {
      const k = getIngredientKey(ing.name, catIngs).key;
      const attr = attrByKey.get(k);
      if (!attr?.diminishingReturns || !(attr.optimalDoseCeiling > 0)) return false;
      const attrUnit = attr.canonicalUnit || attr.unit || ing.unit;
      const ingQtyNormalized = normalizeIngredientQtyToUnit(ing.quantity, ing.unit, attrUnit);
      return ingQtyNormalized >= attr.optimalDoseCeiling * 1.25;
    });

    if (overDosedIdx >= 0) {
      const targetIng = baseIngs[overDosedIdx];
      const attr = attrByKey.get(getIngredientKey(targetIng.name, catIngs).key);
      const attrUnit = attr.canonicalUnit || attr.unit || targetIng.unit;
      const ceilingInTargetUnit = Number(
        normalizeIngredientQtyToUnit(attr.optimalDoseCeiling, attrUnit, targetIng.unit).toFixed(1)
      );
      const hasSensiblePlateau = Number.isFinite(ceilingInTargetUnit) &&
        ceilingInTargetUnit >= targetIng.quantity * 0.5 &&
        ceilingInTargetUnit < targetIng.quantity;
      const trimmedQty = hasSensiblePlateau
        ? Math.max(ceilingInTargetUnit, Math.round(targetIng.quantity * 0.75 * 10) / 10)
        : Math.round(targetIng.quantity * 0.75 * 10) / 10;
      const savedQty = Math.max(0, targetIng.quantity - trimmedQty);
      const carrierIdx = baseIngs.findIndex((item, idx) =>
        idx !== overDosedIdx && classifyFunctionalRole(item, cat, findIngredientInLibrary(item.name, catIngs)) === 'solvent'
      );
      costProposedIngs = baseIngs.map((item, idx) => {
        if (idx === overDosedIdx) return { ...item, quantity: trimmedQty };
        if (idx === carrierIdx && savedQty > 0) {
          const savedInCarrierUnit = normalizeIngredientQtyToUnit(savedQty, targetIng.unit, item.unit || targetIng.unit);
          return { ...item, quantity: Number((item.quantity + savedInCarrierUnit).toFixed(1)) };
        }
        return { ...item };
      });
      costRationale = hasSensiblePlateau
        ? `Trim over-dosed ${targetIng.name} from ${targetIng.quantity}${targetIng.unit} to ${trimmedQty}${targetIng.unit} toward empirical plateau (${ceilingInTargetUnit}${targetIng.unit}) showing <=2% marginal gain.`
        : `Trim over-dosed ${targetIng.name} from ${targetIng.quantity}${targetIng.unit} to ${trimmedQty}${targetIng.unit} to eliminate diminishing-returns loading (<=2% marginal gain across higher doses).`;
    }

    // 2b. Compare against cheaper same-role library replacement (or pick swap if it saves more / if no trim candidate)
    let bestCostPerL = currentCostPerL || Infinity;
    let bestSwap = null;

    baseIngs.forEach((ing, idx) => {
      const libMatch = findIngredientInLibrary(ing.name, catIngs);
      const role = classifyFunctionalRole(ing, cat, libMatch);
      const alts = suggestReplacementIngredients({
        currentIngredients: baseIngs,
        replaceIndex: idx,
        libraryIngredients: catIngs,
        activeCategory: cat
      }).filter(a => !a.hasAntagonism && a.cost > 0);

      alts.forEach(alt => {
        const altRole = classifyFunctionalRole({ Name: alt.name }, cat, findIngredientInLibrary(alt.name, catIngs));
        if (role !== 'active' && altRole !== role) return;
        const candidateIngs = baseIngs.map((item, j) => (j === idx ? { ...item, name: alt.name } : { ...item }));
        const candCost = getFormulationCostDetails(candidateIngs, catIngs).costPerUnit || 0;
        if (candCost > 0 && candCost < bestCostPerL) {
          bestCostPerL = candCost;
          bestSwap = {
            candidateIngs,
            replaced: ing.name,
            replacement: alt.name,
            savingsPerL: Number((currentCostPerL - candCost).toFixed(2))
          };
        }
      });
    });

    if (bestSwap && (!costProposedIngs || (getFormulationCostDetails(costProposedIngs, catIngs).costPerUnit || 0) >= currentCostPerL)) {
      costProposedIngs = bestSwap.candidateIngs;
      costRationale = `Replace ${bestSwap.replaced} with lower-cost compatible ${bestSwap.replacement}, saving ~₹${Number(bestSwap.savingsPerL).toFixed(2)}/L without introducing tank-mix antagonism.`;
    }

    if (costProposedIngs) {
      const prediction = predictFormulationOutcome({
        draftIngredients: costProposedIngs,
        formulations,
        trials,
        ingredients,
        category: cat,
        targetDosage: parsedTargetDose,
        targetUnit,
        portfolio: port,
        ingredientEffects: effEffects
      });
      const costDeltaPerL = Number((prediction.costPerLiter - currentCostPerL).toFixed(2));
      if (costDeltaPerL < 0 || currentCostPerL === 0) {
        proposals.push({
          id: 'cost_down',
          type: 'cost_down',
          title: `Cost-Down Reformulation (₹${Math.abs(costDeltaPerL).toFixed(2)}/L gross reduction)`,
          rationale: costRationale,
          proposedIngredients: costProposedIngs,
          predictedEfficacyAtTarget: prediction.predictedEfficacyAtTarget,
          predictedEd90: prediction.predictedEd90,
          costPerLiter: prediction.costPerLiter,
          costDeltaPerL,
          confidence: prediction.confidence,
          sampleSize: prediction.sampleSize,
          supportingAnalogTrials: prediction.supportingAnalogTrials
        });
      }
    }
  }

  // 3. Validation Trial Design: ready-to-run 4-arm RCBD screening protocol
  const highRate = targetRow?.ed90 && targetRow.ed90 > parsedTargetDose
    ? Number(targetRow.ed90.toFixed(1))
    : Number((parsedTargetDose * 1.4).toFixed(1));
  const optimizedTitle = proposals[0]?.title ? `${baseName} (Optimized)` : `${baseName} Candidate B`;
  const scheduleByCategory = {
    herbicide: '0, 7, 14, 21, 28 DAA (WCE % + Phytotoxicity)',
    fungicide: '0, 7, 14, 21 DAA (Disease Severity % + AUDPC)',
    pesticide: '0, 1, 3, 7, 14 DAA (Knockdown % + Residual Mortality)',
    nutrition: '0, 14, 28 DAA + Harvest (SPAD, Height, Yield vs Check)',
    biostimulant: '0, 14, 28 DAA + Harvest (Vigor, Biomass, Brix vs Check)'
  };

  proposals.push({
    id: 'validation_protocol',
    type: 'validation_protocol',
    title: '4-Arm Validation Trial Protocol (RCBD)',
    rationale: `Head-to-head field/pot validation required before commercial batch adoption (RCBD, 4 replications).`,
    design: 'RCBD',
    replications: 4,
    observationSchedule: scheduleByCategory[cat] || scheduleByCategory.herbicide,
    arms: [
      { arm: 1, label: 'Current @ Target', treatment: baseName, dosage: `${parsedTargetDose} ${targetUnit}` },
      { arm: 2, label: 'Current @ High', treatment: baseName, dosage: `${highRate} ${targetUnit}` },
      { arm: 3, label: 'Optimized @ Target', treatment: optimizedTitle, dosage: `${parsedTargetDose} ${targetUnit}` },
      { arm: 4, label: 'Standard Check', treatment: 'Standard Check / Untreated Control', dosage: 'Benchmark' }
    ]
  });

  return {
    formulationName: baseName,
    category: cat,
    targetDosage: parsedTargetDose,
    targetUnit,
    currentCostPerL,
    currentEd90: targetRow?.ed90 ?? null,
    currentEfficacyAtTarget: targetRow?.efficacyAtTargetDose ?? targetRow?.weightedEfficacy ?? null,
    proposals: proposals.slice(0, 3)
  };
}
