# Project Memory — Miklens Herbicide / Agronomic Trial Manager 7

**Last Updated:** 2026-12-31  
**Branch:** `main` (`origin/main`)  
**Verification Baseline (Post-Sprint H):** `npm run lint:ci` (`0` errors across `416` files), `npm test` (`99/99` test files, `694/694` tests passing), `npm run build` (clean, `176` SW assets injected).

---

## Non-Negotiable Architecture & Statistical Rules

1. **Zero Hardcoding:** Every report title, section header, table column, unit, footnote, chart title, QC rule message, AI prompt rule, and fallback narrative/conclusion must derive dynamically from actual trial configuration and recorded data. Never hardcode crop names, treatment names, dates, plot/row counts, plants-per-unit, or `(kg)`/`g/plant`/`g/pot`.
2. **Non-Randomized Stripe Layouts (`PotLayout === 'stripe'`):** Suppress inferential ANOVA, F-values, p-values, and LSD grouping letters by default across all metrics (vegetative and harvest). Output descriptive statistics only (`n`, mean, median, SD, SE, min, max, CV) with explicit non-randomized limitations. Never emit `p >= 0.05`, `failing to reject H0`, `(CRD)`, or `RCB Grid` on non-randomized stripe layouts.
3. **Pooled Harvest Provenance & Backward Compatibility:**
   - Do **not** make breaking changes to `EfficacyDataJSON`.
   - Use additive optional provenance fields on pooled saves: `isPooled: true`, `harvestUnit` (`'row' | 'col' | 'plot'`), `pooledTotal`, `plantsInUnit`, `pooledTotalsByField`.
   - Keep `detectStripeUnitBulkMetric()` as the per-date fallback heuristic for legacy unflagged records (always evaluate **per date**, never across multiple picking dates combined).
   - Keep provenance metadata keys (`ispooled`, `harvestunit`, `pooledtotal`, `plantsinunit`, `pooledtotalsbyfield`) excluded from dynamic agronomic parameter discovery in all report engines.
4. **Unit & Marketability Integrity:**
   - Pooled row/col/plot harvests divided by `plantsInUnit` / `plantsHarvested` **always** use `${weightUnit}/plant` (e.g., `g/plant`) across `Narrative`, `Study Conclusions`, `Post-Harvest`, and `Charts`. Reserve `${weightUnit}/pot` strictly for individually measured (non-pooled) pot harvests. Keep `Total Pooled Harvest (g)` distinct from per-plant derived means.
   - Preserve `null` when unmarketable weight is not recorded — display `'Not Recorded'` and `'Not Assessed'` (never default to `0` or `'100.0%'`). Only display `0` and `'100.0%'` when unmarketable weight was explicitly recorded as `0`.
5. **Completeness & Reconciliation:**
   - `Assessment Summary` Section 1 `Valid Recorded Observations` must equal the exact sum of Section 2 `Valid Records` (pooled metrics counted once per physical unit × date, excluding repeated derived pot cells).
   - Keep `Assessment Data Summary` pooled columns at their exact index (`8 + fIdx`) with an explicit `(Derived from Pooled Row/Col — Not Independent Pot Obs)` header so `Chartwork` `AVERAGEIFS` formulas stay intact.
   - Keep QC `Rule 6` synced with `computeDataCompleteness(observations, activeFields, layoutOptions)`.
6. **Student's t & Low-Mean CV Safeguards:**
   - Use exact Student's t critical values (`getStudentTCritical(0.05, n - 1)`) for 95% CIs across all report/worker modules; truncate negative lower CIs at `0` for non-negative metrics with footnote.
   - Apply shared `formatCvWithLowMeanSafeguard()` across `Assessment Summary`, `Post-Harvest` 2b, `AOV Means Table`, and `ANOVA Summary`.
   - Enforce Protected Fisher's LSD (`'a'` for all treatments when `p >= 0.05`, `MSE <= 1e-9`, or `LSD <= 0`).
   - Guard zero-error variance (`MSE <= 1e-9` with `SSTrt > 1e-9` → `ineligible: true`, `zero_error_variance`).

---

## Summary of All Work Completed — 2026-12-31

### Performance, AI Budget & UI Fixes
- **`d33bad8`** — Added fast-fail AI narrative budget so 11-sheet Excel exports never hang when Gemini keys hit 429/503/abort.
- **`e01acc5`** — Fixed `TrialCard` `categoryId` TDZ crash on `#/trials` (`Cannot access 'Z' before initialization`).
- **`929c9ee`** — Skipped legacy Google Apps Script fetch/persist when Firebase is enabled (eliminated 3.5s backend timeout warnings).

### Flower & Fruit Yield End-to-End Wiring & Stats Integrity
- **`614d9b6`** — Wired `flowerCount`, `flowerWeight`, `fruitCount`, `fruitWeight` (`totalFruitWeight`) across `categoryConfig.js`, `categoryObservationUtils.js`, `massObservationUtils.js` (`syncYieldObsToHarvestData`), `Projects.jsx`, `Trials.jsx`, `harvestUtils.js`, `reportDataBuilder.js`, `TrialCard.jsx`, `TrialDetailHarvestTab.jsx`, and `advancedReportGenerator.js` (gram units, Cumulative Yield ANOVA, date-sorted `Chartwork`, complete-date ANOVA fallback, dynamic QC Rule 5).
- **`78b116c`** — Fixed `calculateAnovaRCB()` snake_case property mapping in Cumulative Yield ANOVA (with Block/Error/Means sub-tables), plot-normalized `% Yield Gain vs Control` for unbalanced plot counts, gram chart units in `createChartsSheet()`, `ProjectBatchObservationModal.jsx` yield chips/cells, and `reportDataBuilder.js` `getTrialYieldValue()`.
- **`2de6c02`** — Made `compileAgronomicInterpretation()` yield-aware; stopped fabricating duplicate `Pot A`/`Pot B` rows; switched 95% CIs to exact Student's t; guarded single-plot (`n=1`) AI summary dates and fixed CV threshold prompt rule; flagged suspicious zeros on positive `0–10` health scales; aligned `Charts` X-axis chronologically by `harvestDate`; excluded baselines from Section 2 rankings.
- **`aa3ae85`** — Excluded flagged anomalies from `Assessment Summary` Section 2 rankings and relaxed `eachSubTrialIsOnePot`.
- **`eddc883`** — Added zero-error variance guard (`MSE <= 1e-9`), Protected Fisher's LSD, honest `zero_error_variance` interpretation, neutral project-wide fallback conclusions (never comparing `"Untreated Control"` to `"the untreated control"`), and chronological date sorting in `Narrative` and `Post-Harvest` Section 3.

### Dynamic Layouts, Category Wiring & Universal Sparse Reports
- **`e8da70c`** — Removed control suppression in `ProjectRandomizeModal.jsx`; added dynamic `customRowOrder` (`PotRowAssignments`) for Horizontal Rows; added safe **In-Place Layout Metadata Update** (preserves observations/photos/harvests); added bulk rename/control-role fields in `TrialBulkEditModal.jsx`; fixed dynamic `hasYield` detection, `ProjectGreenhousePotGrid.jsx` `Rep`/block/unit labels, and `getTreatmentColor()` collisions.
- **`8f65197`** — Fixed `'pesticide'` vs `'insecticide'` matching, canonical `'AUDPC'` key with composite plot grouping, `isReductionMetric()` exceptions (`beneficialCount`, `greenLeafArea`, `plantHealthScore`, `wiltingIndex`, `phytotoxicity`), per-treatment `NUE`, universal sparse-trial wiring across `reportDataBuilder.js`, `institutionalReportBridge.js`, `trialReports.js`, and `advancedReportGenerator.js`, and deferred `updateProject()` in `applyRandomization()`.
- **`e1c0d6d`** — Replaced remaining `1.96 * se` CIs with exact Student's t across `statsWorker.js`, `trialReports.js`, `trialOfficeExports.js`, `trialTextExports.js`, and `compareReports.js`; fixed `'AUDPC'` case parity; surfaced `meanYieldPerPlot`, `soilProfile`, and `harvestPerPlotSummary` in secondary renderers.
- **`fb59d50`** — Implemented row-level experimental unit detection for bulk stripe harvests, Split-Plot-in-Time repeated-harvest validation, live treatment name sync on in-place updates and export, and accurate stripe design metadata.
- **`72e8b1f`** — Generalized bulk-harvest detection to both Horizontal Rows and Vertical Columns; added native Row/Column Total auto-divide entry toggle in `ProjectBatchObservationModal.jsx`; extended safe in-place metadata updates to non-pot field designs (`RCBD`, `CRD`, `Split-Plot`, `Strip-Plot`, `Lattice`).
- **`ed36a7d`** — Tightened dynamic observation-key discovery (normalized aliases, strict numeric parsing rejecting ISO timestamps, excluded timestamp/weather metadata keys).

### Reporting Accuracy & Zero-Hardcoding Sprints (A–H)
- **`df088f4` (Sprints A–D):**
  - *Sprint A:* Honest non-randomized stripe metadata, layout map heading/grouping (no `RCB Grid` on stripe), `Narrative` A6 fallback fix, dynamic `ANOVA Summary` footnotes, aligned `Projects.jsx` defaults.
  - *Sprint B:* Suppressed inferential ANOVA/F/p/LSD on non-randomized stripe layouts across `reportStatsHelpers.js`, `AnalysisEngine`, and Excel exports; collapsed `Post-Harvest` Section 1 to 1 row per physical unit × date (dynamic `Plants Harvested`, `Pooled Unit Total`, `Derived Mean / Plant`); deduplicated Section 2; dynamic QC Rule 3; non-negative lower 95% CI truncation; excluded trailing `n=1` flagged anomalies from `Final Mean`.
  - *Sprint C:* Additive pooled provenance fields (`harvestUnit`, `isPooled`, `pooledTotal`, `plantsInUnit`, `pooledTotalsByField`) and single-source-of-truth `getLayoutRandomizationMeta()`.
  - *Sprint D:* Cross-renderer parity across `AnalysisEngine`, `reportDataBuilder.js`, `excelReportRenderer.js`, `harvestUtils.js`, and `advancedReportGenerator.js` (fixed Sheet 6 `(CRD model)` mismatch and Sheet 14 `c.fill?.fgColor`).
- **`49ed9c8` (Sprint E):** Reconciled non-randomized experimental-unit/block metadata across `Narrative`, `Trial Information`, `Treatments & Map`, and `Assessment Summary`; eliminated unsupported `p >= 0.05` / `failing to reject H0` claims when inferential testing is skipped; fixed `g/plant` units and removed `Sum of Unit Derived Means` column from `Post-Harvest` Section 2; unified `formatCvWithLowMeanSafeguard()` everywhere; removed `(CRD)` from `ANOVA Summary` `E3`; verified dynamic `Chartwork` `AVERAGEIFS`.
- **`174d746` (Sprints F & G):**
  - *Sprint F:* Collapsed pooled harvest in `Assessment Summary` Section 2 (`Valid Records = 24`) and Section 4 (`n=8` per picking date); kept `Assessment Data Summary` pooled column in place for `Chartwork` with explicit derived/non-independent header; preserved `null` unrecorded unmarketable weights (`'Not Recorded'` / `'Not Assessed'`) and dynamic `Charts` titles; removed `"subsampled individual"` phrasing; excluded Sprint C provenance keys from dynamic parameter discovery.
  - *Sprint G:* Added exported `resolveHarvestWordingContext()` and `buildDynamicPromptRules()` for 100% dynamic harvest labels (`Flower`, `Fruit`, `Flower & Fruit`, `Biomass`, `Grain`, `Yield`), units (`kg/ha`, `t/ha`, `g/m²`, `g/pot`, `g/plant`, `kg/plot`), single vs. multi-picking headers, graded vs. ungraded status, chart titles, and category/field-gated AI prompts; completed design labels (`RCBD`, `CRD`, `Split-Plot`, `Strip-Plot`, `Lattice`, `Factorial`, `Demonstration`, `LargeScale`, `Custom`, `PotTrial`); removed hardcoded `(kg)` and `0/100%` unmarketable defaulting in `excelReportRenderer.js` and `reportDataBuilder.js`.
- **Sprint H (this commit):**
  - Fixed per-date `detectStripeUnitBulkMetric()` fallback in `resolveHarvestWordingContext()`, `compileAgronomicInterpretation()`, and `KEY FINDINGS SUMMARY` fallback (legacy unflagged multi-picking pooled stripe trials now consistently report `g/plant`).
  - Threaded `potStripeDirection` into `buildDynamicPromptRules()`, `generateNarrativeWithAI()`, and `generateConclusionsWithAI()`, enforcing `g/plant` for pooled harvests (keeping `Total Pooled Harvest (g)` separate) and `g/pot` strictly for individually measured non-pooled pot harvests.
  - Updated `computeDataCompleteness(observations, activeFields, layoutOptions)` and QC `Rule 6` to exclude repeated derived pooled-harvest pot cells so `Assessment Summary` Section 1 `Valid Recorded Observations` equals the exact sum of Section 2 `Valid Records` (`duplicatedDerivedCellsExcluded` explicitly displayed).
  - Added Sprint H regression tests (`99/99` test files, `694/694` tests passing; `lint:ci` `0` errors; clean production build).
