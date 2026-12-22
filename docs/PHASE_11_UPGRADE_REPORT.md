# Phase 11 Audit & Upgrade Report — Miklens Agronomic Trial Manager (`v7.5.0`)

## Executive Summary
Phase 11 has been completed sequentially with strict per-item gatekeeping (`npm test`, `npm run lint:ci`, and `npm run build` after every item). All 5 items passed with **0 failures** and **0 regressions**, preserving `firestore.rules`, `Google sheet webapp script.txt`, and multi-category isolation (`herbicide`, `fungicide`, `pesticide`, `nutrition`, `biostimulant`).

---

## Detailed Change Log

### Item 1: Code Hygiene & Crash-Recovery Fix
- **`src/components/ErrorBoundary.jsx`**: Removed the legacy `window.currentTrialDraft` global check and replaced it with `safeStorage.getJson('trial_draft_unsaved', null)` promoted to `trial_draft_recovery` on crash.
- **`src/pages/Trials.jsx`**: Replaced `window.currentTrialDraft` usage with `safeStorage.setJson('trial_draft_unsaved', ...)` and `safeStorage.removeItem('trial_draft_unsaved')`.
- **`src/utils/security.js`**: Added `'trial_draft_unsaved'` to `SENSITIVE_STORAGE_KEYS` so logout/idle purges clear unsaved draft state.
- **Dead File Removal**:
  - Deleted `src/hooks/useSharedMinuteTick.js` (0 runtime imports).
  - Deleted `src/utils/voiceUtils.js` (0 runtime imports).
  - Updated `src/__tests__/performanceHygiene.test.js` to remove the obsolete `useSharedMinuteTick` test block.

### Item 2: Consolidate Field-Sync & Photo Retry Timers
- **Created `src/hooks/useTrialPhotoBackgroundSync.js`**: Consolidated the 90s `runAutoPhotoHealer` interval and 60s `reconcileUnuploadedPhotos` interval into a single recursive scheduler with exponential backoff (`60s → 120s → 240s → 480s → 600s` max), skipping work when `document.hidden` or `camera-active`, and resetting immediately on `online` / `visibilitychange`.
- **Wired `src/pages/Trials.jsx`**: Replaced the two independent `setInterval` loops with `useTrialPhotoBackgroundSync`.
- **Created `src/__tests__/useTrialPhotoBackgroundSync.test.js`**: Added 3 unit tests covering exponential backoff, `online` reset, and unmount cleanup.
- **CI Lint Gate**: Registered `src/hooks/useTrialPhotoBackgroundSync.js` in `STRICT_ZERO_ERROR_FILES` in `scripts/check-ci-lint.cjs`.

### Item 3: Native Capacitor Network & App Lifecycle Bridges
- **`src/utils/nativeCapabilities.js`**: Added `subscribeNetworkStatus(callback)` (using `@capacitor/network` when `isNativeApp()`, falling back to `window` `online`/`offline` events) and `subscribeAppResume(callback)` (using `@capacitor/app` when `isNativeApp()`, falling back to `document` `visibilitychange`).
- **`src/services/syncManager.js`**: Wired `subscribeNetworkStatus` into `initSyncManager()` and added `destroySyncManager()` for clean teardown.
- **Created `src/__tests__/nativeLifecycleBridges.test.js`**: Added 2 unit tests verifying browser fallback listeners and cleanup.

### Item 4: Deep Modularization of Mega-Page Forms & Modals
- **Created `src/components/projects/ProjectSideBySideView.jsx`**: Extracted the `split-viewer` side-by-side comparison view out of `src/pages/Projects.jsx`.
- **Cleaned & Registered Form/Modal Modules in `STRICT_ZERO_ERROR_FILES`**:
  - `src/components/trials/TrialFormModal.jsx`
  - `src/components/projects/ProjectFormModal.jsx`
  - `src/components/projects/ProjectSideBySideView.jsx`
  - `src/components/largeScale/LargeScaleProjectModal.jsx`
  - `src/components/largeScale/LargeScaleSubTrialModal.jsx`
- **Mega-Page Line-Count Reductions (Phase 11 Start → Final)**:
  - `src/pages/Trials.jsx`: `8,266` → `8,205` lines (`-61` lines)
  - `src/pages/Projects.jsx`: `5,598` → `5,366` lines (`-232` lines)
  - `src/pages/LargeScaleTrials.jsx`: `4,135` → `4,135` lines (existing `LargeScaleProjectModal.jsx` & `LargeScaleSubTrialModal.jsx` cleaned and promoted to strict 0-error lint enforcement)

### Item 5: Expand Repo-Wide ESLint Strictness
- Audited and fixed all ESLint errors (unused imports/variables, React Compiler `preserve-manual-memoization`, `react-hooks/purity` `Date.now()` during render, and synchronous `setState` in `useEffect`) across 6 core files:
  - `src/pages/Dashboard.jsx`
  - `src/pages/Settings.jsx`
  - `src/pages/Formulations.jsx`
  - `src/pages/Ingredients.jsx`
  - `src/pages/CompareTrials.jsx`
  - `src/components/ErrorBoundary.jsx`
- Added all 6 files to `STRICT_ZERO_ERROR_FILES` in `scripts/check-ci-lint.cjs`.

---

## Verification Results (Final Suite)
- **`npm test`**: `80 passed (80)` test files, `543 passed (543)` tests (`55.92s`)
- **`npm run lint:ci`**: `✅ CI Lint passed: 0 no-undef errors across 354 files in src/ and 0 errors in strict Phase 4 modules.` (`2m52s`)
- **`npm run build`**: `✓ built in 11.90s`, `172` assets injected into `dist/sw.js` (`v3.0.1797444321686`)

---

## Files Summary
- **Created**:
  - `src/hooks/useTrialPhotoBackgroundSync.js`
  - `src/components/projects/ProjectSideBySideView.jsx`
  - `src/__tests__/useTrialPhotoBackgroundSync.test.js`
  - `src/__tests__/nativeLifecycleBridges.test.js`
  - `PHASE_11_UPGRADE_REPORT.md`
- **Deleted**:
  - `src/hooks/useSharedMinuteTick.js`
  - `src/utils/voiceUtils.js`
- **Modified**:
  - `scripts/check-ci-lint.cjs`
  - `src/__tests__/performanceHygiene.test.js`
  - `src/components/ErrorBoundary.jsx`
  - `src/components/largeScale/LargeScaleProjectModal.jsx`
  - `src/components/largeScale/LargeScaleSubTrialModal.jsx`
  - `src/components/projects/ProjectFormModal.jsx`
  - `src/components/trials/TrialFormModal.jsx`
  - `src/pages/CompareTrials.jsx`
  - `src/pages/Dashboard.jsx`
  - `src/pages/Formulations.jsx`
  - `src/pages/Ingredients.jsx`
  - `src/pages/Projects.jsx`
  - `src/pages/Settings.jsx`
  - `src/pages/Trials.jsx`
  - `src/services/syncManager.js`
  - `src/utils/nativeCapabilities.js`
  - `src/utils/security.js`
