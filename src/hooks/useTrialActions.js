import { useCallback } from 'react';
import { deleteTrial, updateTrial } from '../services/dataLayer.js';
import { toastService } from '../services/toastService.js';
import { getTrialCompletionDuration } from '../utils/trialLifecycle.js';
import { promptDialog } from '../components/ConfirmDialogProvider.jsx';
import { moveToTrash } from '../services/trashService.js';

/**
 * Shared two-step DELETE confirmation + Trash archiving helper for single & bulk trial deletes.
 */
export async function confirmTypedTrialDelete({ label, count = 1, confirm, prompt }) {
  const step1Msg = count > 1 ? `Delete ${count} trial(s)?` : 'Delete this trial?';
  const step1Title = count > 1 ? 'Delete Selected Trials' : 'Delete Trial';
  const step1Btn = count > 1 ? 'Delete Selected' : 'Delete';
  if (!(await confirm(step1Msg, { title: step1Title, confirmLabel: step1Btn, variant: 'danger' }))) return false;
  const askPrompt = prompt || promptDialog;
  const targetDesc = count > 1 ? `${count} selected trial(s)` : `"${label}"`;
  const typed = await askPrompt(`Type DELETE to permanently delete ${targetDesc}:`, '', {
    title: 'Final Delete Confirmation',
    placeholder: 'Type DELETE',
    confirmLabel: 'Confirm Delete',
    variant: 'danger',
    required: true,
    validate: (val) => (String(val).trim() === 'DELETE' ? true : 'Please type DELETE (in all caps) to confirm.'),
  });
  return String(typed || '').trim() === 'DELETE';
}

/**
 * Encapsulates bulk trial actions (bulk delete, bulk finalize) with viewer-role & per-trial guards.
 */
export function useTrialActions({
  isViewer,
  activeCategory = 'herbicide',
  canEditTrial = null,
  selectedForBulk,
  clearBulk,
  confirm,
  prompt,
  getAppState,
  updateState,
  stateTrials
}) {
  const handleBulkDelete = useCallback(async () => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot delete trials.', type: 'error' });
      return;
    }
    const allTrials = getAppState().trials || stateTrials || [];
    const selectedIds = Array.from(selectedForBulk).filter((id) => {
      const t = allTrials.find(item => item.ID === id);
      if (!t) return false;
      const tCat = String(t.Category || activeCategory).toLowerCase();
      if (tCat !== String(activeCategory).toLowerCase()) return false;
      return typeof canEditTrial === 'function' ? canEditTrial(t) : true;
    });
    if (selectedIds.length === 0) {
      toastService.show({ msg: 'No editable trials in this category selected.', type: 'warning' });
      return;
    }
    if (!(await confirmTypedTrialDelete({ count: selectedIds.length, confirm, prompt }))) return;
    const deletedRecords = allTrials.filter(t => selectedIds.includes(t.ID));
    for (const rec of deletedRecords) {
      await moveToTrash({
        entityType: 'trial',
        category: rec.Category || activeCategory,
        record: rec,
      }).catch(() => {});
    }
    updateState({ trials: allTrials.filter(t => !selectedIds.includes(t.ID)) });
    clearBulk();
    let failed = 0;
    for (const id of selectedIds) {
      try { await deleteTrial({ ID: id }, getAppState); } catch { failed++; }
    }
    if (failed > 0) {
      toastService.show({ msg: `Moved ${selectedIds.length - failed} trial(s) to Trash; ${failed} sync queued/failed.`, type: 'warning' });
    } else {
      toastService.show({ msg: `${selectedIds.length} trial(s) moved to Trash`, type: 'success' });
    }
  }, [isViewer, activeCategory, canEditTrial, selectedForBulk, confirm, prompt, getAppState, updateState, stateTrials, clearBulk]);

  const handleBulkFinalize = useCallback(async () => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot finalize trials.', type: 'error' });
      return;
    }
    const allTrials = getAppState().trials || stateTrials || [];
    const editableIds = Array.from(selectedForBulk).filter((id) => {
      const t = allTrials.find(item => item.ID === id);
      if (!t) return false;
      const tCat = String(t.Category || activeCategory).toLowerCase();
      if (tCat !== String(activeCategory).toLowerCase()) return false;
      return typeof canEditTrial === 'function' ? canEditTrial(t) : true;
    });
    if (editableIds.length === 0) {
      toastService.show({ msg: 'No editable trials in this category selected.', type: 'warning' });
      return;
    }
    if (!(await confirm(`Finalize ${editableIds.length} trial(s)?`, { title: 'Finalize Selected Trials', confirmLabel: 'Finalize' }))) return;
    const today = new Date().toISOString();
    const durationMap = new Map();
    const updated = allTrials.map(t => {
      if (!editableIds.includes(t.ID)) return t;
      const dur = getTrialCompletionDuration(t, activeCategory);
      durationMap.set(t.ID, dur);
      return {
        ...t,
        IsCompleted: true,
        ControlFinalized: true,
        IsLive: false,
        ManuallyReactivated: false,
        FinalizationDate: today,
        FinalControlDuration: dur,
      };
    });
    updateState({ trials: updated });
    clearBulk();
    let failed = 0;
    for (const id of editableIds) {
      try {
        await updateTrial({
          ID: id,
          IsCompleted: true,
          ControlFinalized: true,
          IsLive: false,
          ManuallyReactivated: false,
          FinalizationDate: today,
          FinalControlDuration: durationMap.get(id) || '0',
        }, getAppState);
      } catch { failed++; }
    }
    if (failed > 0) {
      toastService.show({ msg: `Finalized ${editableIds.length - failed} trial(s); ${failed} queued/failed.`, type: 'warning' });
    } else {
      toastService.show({ msg: `${editableIds.length} trial(s) finalized`, type: 'success' });
    }
  }, [isViewer, activeCategory, canEditTrial, selectedForBulk, confirm, getAppState, updateState, stateTrials, clearBulk]);

  return { handleBulkDelete, handleBulkFinalize };
}
