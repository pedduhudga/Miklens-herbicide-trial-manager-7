import { useCallback } from 'react';
import { deleteTrial, updateTrial } from '../services/dataLayer.js';
import { toastService } from '../services/toastService.js';

/**
 * Encapsulates bulk trial actions (bulk delete, bulk finalize) with viewer-role guards.
 */
export function useTrialActions({ isViewer, selectedForBulk, clearBulk, confirm, getAppState, updateState, stateTrials }) {
  const handleBulkDelete = useCallback(async () => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot delete trials.', type: 'error' });
      return;
    }
    if (!(await confirm(`Delete ${selectedForBulk.size} trial(s)?`, { title: 'Delete Selected Trials', confirmLabel: 'Delete Selected', variant: 'danger' }))) return;
    const ids = Array.from(selectedForBulk);
    updateState({ trials: (getAppState().trials || stateTrials || []).filter(t => !ids.includes(t.ID)) });
    clearBulk();
    for (const id of ids) {
      try { await deleteTrial({ ID: id }, getAppState); } catch { /* handled by queue */ }
    }
    toastService.show({ msg: `${ids.length} trial(s) deleted`, type: 'success' });
  }, [isViewer, selectedForBulk, confirm, getAppState, updateState, stateTrials, clearBulk]);

  const handleBulkFinalize = useCallback(async () => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot finalize trials.', type: 'error' });
      return;
    }
    if (!(await confirm(`Finalize ${selectedForBulk.size} trial(s)?`, { title: 'Finalize Selected Trials', confirmLabel: 'Finalize' }))) return;
    const ids = Array.from(selectedForBulk);
    const today = new Date().toISOString();
    const updated = (getAppState().trials || stateTrials || []).map(t =>
      ids.includes(t.ID) ? { ...t, IsCompleted: true, IsLive: false, ManuallyReactivated: false, FinalizationDate: today } : t
    );
    updateState({ trials: updated });
    clearBulk();
    for (const id of ids) {
      try {
        await updateTrial({ ID: id, IsCompleted: true, IsLive: false, ManuallyReactivated: false, FinalizationDate: today }, getAppState);
      } catch { /* handled by queue */ }
    }
    toastService.show({ msg: `${ids.length} trial(s) finalized`, type: 'success' });
  }, [isViewer, selectedForBulk, confirm, getAppState, updateState, stateTrials, clearBulk]);

  return { handleBulkDelete, handleBulkFinalize };
}
