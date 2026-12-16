/**
 * trialAutoFinalize.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Execution Engine for Trial Auto-Finalization and Notification Dispatch.
 *
 * NOTE: Auto-finalization based on photo inactivity (2-day reminders, 3-day
 * auto-finalize, 7-day stale cleanup) is STRICTLY EXCLUSIVE to herbicide trials.
 * All other categories (nutrition, fungicide, pesticide, biostimulant) have
 * distinct crop growth and evaluation timelines and must NEVER be auto-finalized.
 */

import { partitionTrialsByLifecycle, getTrialLastActivityDate, calculateEffectiveControlDays } from '../utils/trialLifecycle.js';
import { fbCatUpdateTrial } from './firebaseDB.js';
import { logger } from '../utils/logger.js';
import { getBridgedAppState, updateBridgedAppState } from './appStateBridge.js';
import safeStorage from '../utils/safeStorage.js';
import { toastService } from './toastService.js';
import { sendPwaNotification } from './pwaNotificationService.js';

/**
 * Executes auto-finalization on a list of trials and dispatches notifications.
 * Strictly guards against non-herbicide trials.
 */
export async function executeAutoFinalization(trialItems, getAppState, reason = 'No photo activity for 3+ days') {
  if (!Array.isArray(trialItems) || trialItems.length === 0) return 0;

  const state = getAppState ? getAppState() : (getBridgedAppState() || {});
  const activeCategory = (state.activeCategory || 'herbicide').toLowerCase();

  let count = 0;

  const finalizedUpdates = [];

  for (const item of trialItems) {
    const trial = item.trial || item;
    const itemCat = (trial.Category || activeCategory || 'herbicide').toLowerCase();

    // Auto-finalization rules strictly apply ONLY to herbicide trials
    if (itemCat !== 'herbicide') {
      console.warn(`[AutoFinalize] Skipping non-herbicide trial ${trial.ID} (${itemCat}): photo auto-finalization is exclusive to herbicide.`);
      continue;
    }

    // Do not auto-finalize trials that a scientist explicitly reactivated
    if (trial.ManuallyReactivated === true || trial.ManuallyReactivated === 'true') {
      continue;
    }

    const lastDateObj = item.lastActivityDate || getTrialLastActivityDate(trial);
    const finDateStr = lastDateObj.toISOString().split('T')[0];

    // Compute scientific effective control duration (WCE >= 70% duration threshold)
    const effectiveControlDays = calculateEffectiveControlDays(trial);

    const updatePayload = {
      ID: trial.ID,
      id: trial.ID,
      Category: trial.Category || activeCategory,
      IsCompleted: true,
      ControlFinalized: true,
      FinalizationDate: finDateStr,
      FinalControlDuration: String(effectiveControlDays),
      AutoFinalized: true,
      AutoFinalizedReason: reason,
      AutoFinalizedAt: new Date().toISOString(),
      IsLive: false // Auto-finalized trials are marked IsLive: false (inactive)
    };

    try {
      await fbCatUpdateTrial(trial.Category || activeCategory, updatePayload);
      Object.assign(trial, updatePayload);
      finalizedUpdates.push(updatePayload);
      count++;

      // Trigger custom toast with direct navigation link
      if (typeof window !== 'undefined') {
        const trialName = trial.FormulationName || 'Trial';
        toastService.show({
            msg: `Trial "${trialName}" auto-finalized to ${finDateStr} (${reason})`,
            type: 'warning',
            trialId: trial.ID,
            actionLabel: 'View Trial',
          });
      }
    } catch (err) {
      console.error(`[AutoFinalize] Failed to auto-finalize trial ${trial.ID}:`, err);
    }
  }

  if (finalizedUpdates.length > 0 && state.trials) {
    const updateMap = new Map(finalizedUpdates.map(p => [String(p.ID), p]));
    const nextTrials = state.trials.map(t => updateMap.has(String(t.ID)) ? { ...t, ...updateMap.get(String(t.ID)) } : t);
    state.trials = nextTrials;
    updateBridgedAppState({ trials: nextTrials });
  }

  return count;
}

/**
 * Runs daily auto-finalize check for scientists/admins.
 * Enforces herbicide exclusivity and auto-heals any mistakenly auto-finalized non-herbicide trials.
 */
export async function runDailyLifecycleCheck(trials, user, getAppState) {
  if (!Array.isArray(trials) || trials.length === 0) return;

  const state = getAppState ? getAppState() : (getBridgedAppState() || {});
  const activeCategory = (state.activeCategory || 'herbicide').toLowerCase();

  // 1. SELF-CORRECTION & RESTORATION:
  // Non-herbicide categories (nutrition, fungicide, pesticide, biostimulant) must NEVER be auto-finalized
  // by herbicide photo-inactivity logic. Only restore trials that are ACTUALLY marked finalized or completed.
  const nonHerbicideTrialsToRestore = [];
  for (const trial of trials) {
    const trialCat = (trial.Category || activeCategory).toLowerCase();
    if (trialCat !== 'herbicide') {
      const isCompleted = trial.IsCompleted === true || trial.IsCompleted === 'true';
      const isCtrlFin = trial.ControlFinalized === true || trial.ControlFinalized === 'true';
      const isAutoFin = trial.AutoFinalized === true || trial.AutoFinalized === 'true';
      const hasAutoReason = typeof trial.AutoFinalizedReason === 'string' && trial.AutoFinalizedReason.trim().length > 0;

      // Only restore if the trial is non-herbicide and is actually in a finalized/auto-finalized state
      if ((isCompleted || isCtrlFin || isAutoFin) && (isAutoFin || hasAutoReason)) {
        nonHerbicideTrialsToRestore.push(trial);
      }
    }
  }

  if (nonHerbicideTrialsToRestore.length > 0) {
    logger.log(`[AutoFinalize] Restoring ${nonHerbicideTrialsToRestore.length} mistakenly auto-finalized ${activeCategory} trial(s) to live active status...`);

    const restorePayloads = nonHerbicideTrialsToRestore.map(trial => ({
      ID: trial.ID,
      id: trial.ID,
      Category: trial.Category || activeCategory,
      IsCompleted: false,
      ControlFinalized: false,
      FinalizationDate: '',
      FinalControlDuration: '',
      AutoFinalized: false,
      AutoFinalizedReason: '',
      AutoFinalizedAt: '',
      IsLive: true
    }));

    // Update in-memory trial objects immediately so UI updates in real-time
    restorePayloads.forEach((payload, idx) => {
      Object.assign(nonHerbicideTrialsToRestore[idx], payload);
    });

    if (state.trials) {
      const payloadMap = new Map(restorePayloads.map(p => [String(p.ID), p]));
      const nextTrials = state.trials.map(t => payloadMap.has(String(t.ID)) ? { ...t, ...payloadMap.get(String(t.ID)) } : t);
      state.trials = nextTrials;
      updateBridgedAppState({ trials: nextTrials });
    }

    // Persist all restorations to backend in parallel
    try {
      await Promise.all(
        restorePayloads.map(payload => fbCatUpdateTrial(payload.Category, payload).catch(err => {
          console.warn(`[AutoFinalize] Failed to persist restoration for trial ${payload.ID}:`, err);
        }))
      );
    } catch (batchErr) {
      console.error('[AutoFinalize] Batch restoration error:', batchErr);
    }

    // Single unified toast notification instead of spamming 40+ toasts
    if (typeof window !== 'undefined') {
      toastService.show({
          msg: `Restored ${nonHerbicideTrialsToRestore.length} ${activeCategory} trial(s) to active status`,
          type: 'info'
        });
    }
  }

  // 2. Photo-inactivity auto-finalization is STRICTLY EXCLUSIVE to herbicide trials
  const herbicideTrials = trials.filter(t => (t.Category || activeCategory).toLowerCase() === 'herbicide');
  if (herbicideTrials.length === 0) {
    return; // No herbicide trials to process
  }

  const userEmail = user?.email || user?.AuthorEmail || null;
  const role = String(user?.Role || user?.role || '').toLowerCase();
  const isAdmin = role === 'admin' || role === 'developer';

  const { reminders, autoFinalize, bulkStale } = partitionTrialsByLifecycle(herbicideTrials, userEmail, isAdmin);

  // 3. Dispatch Reminders for herbicide trials missing photos (2-day, weekend grace, or Monday morning grace)
  const unnotifiedReminders = [];
  let earliestMondayFinalizeMs = null;
  const nowDate = new Date();
  const currentMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();

  reminders.forEach(({ trial, isWeekendGrace, isMondayMorningGrace, mondayFinalizeAtMinute }) => {
    if (isMondayMorningGrace && typeof mondayFinalizeAtMinute === 'number' && mondayFinalizeAtMinute > currentMinutes) {
      const delayMs = (mondayFinalizeAtMinute - currentMinutes) * 60 * 1000;
      if (earliestMondayFinalizeMs === null || delayMs < earliestMondayFinalizeMs) {
        earliestMondayFinalizeMs = delayMs;
      }
    }
    if (typeof window !== 'undefined') {
      const remKey = `reminder_shown_${trial.ID}_${new Date().toISOString().split('T')[0]}`;
      if (!safeStorage.getItem(remKey)) {
        safeStorage.setItem(remKey, 'true');
        unnotifiedReminders.push({ trial, isWeekendGrace, isMondayMorningGrace });
        const reminderMsg = isMondayMorningGrace
          ? `⚠️ Monday morning reminder: "${trial.FormulationName || 'Trial'}" has no recent photo. Add a photo before 2:00 PM today or it will auto-finalize this afternoon.`
          : isWeekendGrace
            ? `⚠️ Weekend photo reminder: "${trial.FormulationName || 'Trial'}" needs a photo. Weekend grace is active — add a photo before Monday 2:00 PM.`
            : `⚠️ Photo reminder: "${trial.FormulationName || 'Trial'}" has no photo for 2 days! Add a photo today or it will auto-finalize tomorrow.`;
        toastService.show({
          msg: reminderMsg,
          type: 'info',
          trialId: trial.ID,
          actionLabel: 'View Trial'
        });
      }
    }
  });
  if (unnotifiedReminders.length > 0) {
    const first = unnotifiedReminders[0];
    const hasMondayGrace = unnotifiedReminders.some(r => r.isMondayMorningGrace);
    const hasWeekendGrace = unnotifiedReminders.some(r => r.isWeekendGrace);
    sendPwaNotification({
      title: 'Photo Observation Reminder',
      body: unnotifiedReminders.length === 1
        ? (hasMondayGrace
          ? `"${first.trial.FormulationName || 'Trial'}" needs a photo before 2:00 PM today or it will auto-finalize this afternoon.`
          : hasWeekendGrace
            ? `"${first.trial.FormulationName || 'Trial'}" needs a photo (weekend grace active until Monday 2:00 PM).`
            : `"${first.trial.FormulationName || 'Trial'}" has no photo for 2 days. Capture a photo today to prevent auto-finalization.`)
        : (hasMondayGrace
          ? `${unnotifiedReminders.length} trials need photos before 2:00 PM today or they will auto-finalize this afternoon.`
          : `${unnotifiedReminders.length} trials need photos today to prevent auto-finalization.`),
      tag: `photo-reminder-${new Date().toISOString().split('T')[0]}`,
      url: './index.html#/alerts',
      cooldownMs: 12 * 60 * 60 * 1000
    });
  }

  // Schedule Monday afternoon check at the random post-2:00 PM time if app stays open
  if (typeof window !== 'undefined' && earliestMondayFinalizeMs !== null) {
    if (window.__mondayAutoFinalizeTimer) {
      clearTimeout(window.__mondayAutoFinalizeTimer);
    }
    window.__mondayAutoFinalizeTimer = setTimeout(() => {
      const latestState = getAppState ? getAppState() : (getBridgedAppState() || {});
      if (Array.isArray(latestState.trials)) {
        runDailyLifecycleCheck(latestState.trials, user, getAppState);
      }
    }, earliestMondayFinalizeMs + 5000);
  }

  // 4. Execute Auto-Finalize for 3-day stale and 7-day bulk stale herbicide trials
  const trialsToFinalize = [...autoFinalize, ...bulkStale];
  if (trialsToFinalize.length > 0) {
    logger.log(`[AutoFinalize] Auto-finalizing ${trialsToFinalize.length} inactive herbicide trials...`);
    const finalizedCount = await executeAutoFinalization(trialsToFinalize, getAppState, 'No photo captured for 3+ days');
    if (finalizedCount > 0) {
      const firstName = trialsToFinalize[0]?.trial?.FormulationName || trialsToFinalize[0]?.FormulationName || 'Trial';
      sendPwaNotification({
        title: 'Trial Auto-Finalized',
        body: finalizedCount === 1
          ? `"${firstName}" was automatically finalized due to 3+ days without photo activity.`
          : `${finalizedCount} herbicide trials were automatically finalized due to 3+ days without photo activity.`,
        tag: `auto-finalized-${new Date().toISOString().split('T')[0]}`,
        url: './index.html#/alerts',
        cooldownMs: 12 * 60 * 60 * 1000
      });
    }
  }

  // 5. Herbicide Self-Correction: Reactivate any herbicide trial that was auto-finalized by mistake but actually has recent activity (< 3 days)
  const now = Date.now();
  for (const trial of herbicideTrials) {
    const isCompleted = trial.IsCompleted === true || trial.IsCompleted === 'true';
    if (isCompleted && trial.AutoFinalized) {
      const lastActivity = getTrialLastActivityDate(trial);
      const daysSinceLastActivity = Math.floor((now - lastActivity.getTime()) / (1000 * 60 * 60 * 24));
      
      // If last activity is less than 3 days ago, this trial is active! Un-finalize it automatically.
      if (daysSinceLastActivity < 3) {
        logger.log(`[AutoFinalize] Self-correcting herbicide trial ${trial.ID} (${trial.FormulationName}): found recent activity (${daysSinceLastActivity} days ago). Reactivating trial...`);
        const reactivatePayload = {
          ID: trial.ID,
          id: trial.ID,
          Category: 'herbicide',
          IsCompleted: false,
          ControlFinalized: false,
          FinalizationDate: '',
          FinalControlDuration: '',
          AutoFinalized: false,
          AutoFinalizedReason: '',
          AutoFinalizedAt: '',
          IsLive: true
        };

        try {
          await fbCatUpdateTrial('herbicide', reactivatePayload);
          Object.assign(trial, reactivatePayload);
          if (state.trials) {
            state.trials = state.trials.map(t => String(t.ID) === String(trial.ID) ? {
              ...t,
              ...reactivatePayload
            } : t);
            updateBridgedAppState({ trials: state.trials });
          }
        } catch (err) {
          console.error(`[AutoFinalize] Failed to self-correct herbicide trial ${trial.ID}:`, err);
        }
      }
    }
  }
}
