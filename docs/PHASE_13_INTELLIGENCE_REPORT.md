# Phase 13: Cross-Trial Scientific Formulation Intelligence & Cost-Dosage Optimizer

## Overview

Phase 13 introduces an end-to-end, deterministic scientific portfolio intelligence, confounder weighting, ingredient attribution, and in-silico cost-dosage optimization workflow across all five supported agronomic categories (`herbicide`, `fungicide`, `pesticide`, `nutrition`, and `biostimulant`). All metrics and predictions are grounded strictly in logged historical `trials`, `formulations`, and `ingredients` records with explicit sample sizes (`n`) and confidence levels (`High`, `Medium`, `Low`).

`firestore.rules` and `Google sheet webapp script.txt` were not modified during Phase 13.

---

## Files Created & Modified

### Created Files
- `src/utils/formulationIntelligence.js` — Multi-category trial confounder scorer (`scoreTrialConfounders`), category-native metric extractor (`extractCategoryTrialMetrics`), and portfolio analyzer (`analyzeFormulationPortfolio`).
- `src/utils/formulationOptimizer.js` — Cross-trial ingredient attribution & over-dosing detector (`analyzeIngredientEffects`), in-silico "What-If" predictor (`predictFormulationOutcome`), and optimization proposal generator (`generateOptimizationProposals`), reusing `classifyIngredientRole` and `suggestReplacementIngredients` from `src/services/ai/formulaOptimizer.js`.
- `src/pages/FormulationOptimizer.jsx` — Responsive Formulation Intelligence & Cost-Dosage Optimizer workspace (`Formulation Lab`) supporting all 5 categories via slice hooks (`useTrials`, `useFormulations`, `useIngredients`, `useActiveCategory`, `useAppActions`, `useAuth`).
- `src/__tests__/formulationIntelligence.test.js` — Unit tests covering all 5 categories, weather/stage/control confounder weighting, dosage-gap detection (`25 ml/L` target vs `35 ml/L` ED90), and `costAtEd90`.
- `src/__tests__/formulationOptimizer.test.js` — Unit tests covering functional role classification, ingredient lift/ED90 shifts, diminishing-returns detection, what-if outcome prediction, optimization proposals, empty-state fallbacks, and AI tool/action-handler routing.
- `PHASE_13_INTELLIGENCE_REPORT.md` — Phase 13 engineering and verification report.

### Modified Files
- `src/services/ai/formulationIntelligence.js` — Consolidated and re-exported `scoreTrialConfounders`, `extractCategoryTrialMetrics`, and `analyzeFormulationPortfolio` alongside existing `runFormulationIntelligenceWorkflow`.
- `src/App.jsx` — Added lazy-loaded route `/optimizer` wrapped in `<ErrorBoundary>` and `<PermissionGuard tabName="Formulation Lab">`.
- `src/components/Sidebar.jsx` — Added `Formulation Lab` (`/optimizer`) sidebar navigation entry.
- `src/components/MobileQuickDock.jsx` — Added `Formulation Lab` quick-dock shortcut (`/optimizer`).
- `src/utils/routePrefetch.js` — Added lazy route prefetch entry for `/optimizer`.
- `src/services/aiTools.js` — Added `toolAnalyzeFormulationPortfolio` (`analyze_formulation_portfolio`), `toolOptimizeFormulationForTarget` (`optimize_formulation_for_target`), and intent dispatch in `detectAndExecuteAgronomicTool`.
- `src/services/aiActionHandlers.js` — Added `analyzeFormulationPortfolioAction` and `optimizeFormulationForTargetAction`.
- `scripts/check-ci-lint.cjs` — Added `src/utils/formulationIntelligence.js`, `src/utils/formulationOptimizer.js`, and `src/pages/FormulationOptimizer.jsx` to `STRICT_ZERO_ERROR_FILES`.

---

## Grounded Scientific Formulas & Engine Design

### 1. Confounder Scoring (`scoreTrialConfounders`)
- Evaluates weather signals (`WeatherJSON`, `ApplicationDataJSON`, top-level fields, observation weather), application stage (`BBCH` / `GrowthStage`), and project untreated-control availability (`isControlPlotTrial`).
- Penalizes environmental & design confounders cleanly (`qualityWeight` bounded to `[0.2, 1.0]`):
  - Rain risk: `-0.30`
  - High wind (`> 15 km/h`): `-0.20`
  - Extreme temperature (`> 35 °C`): `-0.20`
  - Low relative humidity (`< 35%`): `-0.15`
  - Late growth stage (`BBCH >= 30` or reproductive/mature keywords in protection categories): `-0.15`
  - Missing untreated control comparison: `-0.20`

### 2. Category-Native Metric Extraction (`extractCategoryTrialMetrics`)
- **Herbicide**: `peakEfficacy`, `finalEfficacy`, `burndownSpeed` (early post-baseline `<= 7 DAA`), `regrowthSuppression = 100 - max(0, peakEfficacy - finalEfficacy)`, and normalized `numericDosage`.
- **Fungicide**: `diseaseSeverityReduction %`, trapezoidal `audpc` across `DAA` disease-severity readings (`sum(((y_i + y_{i+1}) / 2) * (daa_{i+1} - daa_i))`), and `protectivePersistenceDays`.
- **Pesticide**: `knockdownPct` (early `<= 3 DAA` or earliest `<= 7 DAA`), `peakMortalityPct`, and `residualControlDays`.
- **Nutrition & Biostimulant**: `% gain over untreated check` (`((treated - control) / control) * 100`) averaged across recorded traits (`spad`, `plantHeight`, `vigor`, `biomass`, `yield`, `brix`) or baseline progression fallback.

### 3. Portfolio Analysis (`analyzeFormulationPortfolio`)
- Quality-weighted formulation performance: `weightedEfficacy = sum(primaryScore * qualityWeight) / sum(qualityWeight)`.
- Dose-response curve fitting via `fitDoseResponse`, `fitLinearDoseResponse`, and `extractDoseResponseData` (`src/utils/doseResponseUtils.js`):
  - Uses 4PL (`fitDoseResponse`) when `>= 4` distinct doses yield a valid fit (`r2 >= 0.65`) and falls back to monotone log-linear interpolation (`solveAtTarget` / `fitLinearDoseResponse`) for 2–3 dose screening datasets.
- Cost & dosage gap calculations via `getFormulationCostDetails` (`src/utils/costUtils.js`):
  - `costAtTargetDose = costPerLiter * targetDosage * batchUnitFactor`
  - `costAtEd90 = costPerLiter * ed90 * batchUnitFactor`
  - `dosageGapRatio = ed90 / targetDosage`
- Four-quadrant classification: `star`, `dosage_gap`, `cost_heavy`, `underperforming`.

### 4. Cross-Trial Ingredient Attribution & What-If Optimization (`formulationOptimizer.js`)
- Functional roles: `'active'`, `'surfactant/adjuvant'`, `'solvent'`, `'stabilizer'`, `'nutrient/bio-active'`.
- Computes per-ingredient `efficacyLiftAtTarget` (quality-weighted mean difference with vs without ingredient near `targetDosage`), `ed90Shift` (`avgEd90With - avgEd90Without`), `costContributionPerL`, `costEfficiencyScore`, and `diminishingReturns` (`highestQty >= 1.4 * lowestQty` with `<= 2%` efficacy gain).
- What-If Predictor combines weighted Jaccard ingredient overlap and concentration proximity (`0.65 * jaccard + 0.35 * concProximity`, weighted by `similarity^3 * sqrt(n)`) with damped lift deltas, synergy/antagonism screening (`analyzeFormulationSynergy`), and confidence bounds (`High` / `Medium` / `Low` + `n` trials).
- Proposal Generator produces up to 3 grounded options:
  1. **Dosage-Down Proposal**: Adds non-antagonistic high-lift / ED90-lowering booster ingredients.
  2. **Cost-Down Proposal**: Trims over-dosed concentrations toward empirical plateau (`optimalDoseCeiling`) or swaps expensive co-formulants using `suggestReplacementIngredients`.
  3. **Validation Trial Design**: Ready-to-run 4-arm RCBD screening protocol (`Current @ Target`, `Current @ High`, `Optimized @ Target`, `Standard Check`).

---

## Verification Results (Post-Final Edit)

- **`npm.cmd test`**: Passed — `85` test files passed (`85/85`), `567` tests passed (`567/567`), `0` failures, `0` skipped.
  - `src/__tests__/formulationIntelligence.test.js`: `4/4` passed.
  - `src/__tests__/formulationOptimizer.test.js`: `6/6` passed.
- **`npm.cmd run lint:ci`**: Passed — `0 no-undef errors across 363 files in src/` and `0 errors in strict Phase 4 modules` (including `formulationIntelligence.js`, `formulationOptimizer.js`, `FormulationOptimizer.jsx`, and `aiActionHandlers.js`).
- **`npm.cmd run build`**: Succeeded — `2791 modules transformed`, built cleanly in `5.45s`, `174` assets injected into `dist/sw.js`.
