import React, { useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Clock, Crop, Plus, RefreshCw, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { toastService } from '../../services/toastService.js';
import { useUnsavedPhotosGuard } from '../../hooks/useUnsavedPhotosGuard.js';
import { clearPendingBatchDraft } from '../../utils/captureDraftStore.js';

export default function TrialBatchPhotoReviewModal({
  pendingBatchPhotos,
  setPendingBatchPhotos,
  activeTrial,
  setActiveTrial,
  projects,
  state,
  saveAndAnalyzePhoto,
  enqueueBatchPhotosForSync,
  runAutoPhotoHealer,
  confirm,
  setRetakingBatchIndex,
  quickActionTrialRef,
  setIsCameraOpen,
  openCropperFor,
  getAutomaticPotPrefix,
  SCIENTIFIC_FOCUS_TAGS,
  FOCUS_PREFIX_REGEX,
}) {
  const isConfirmingRef = useRef(false);
  const [isSavingBatch, setIsSavingBatch] = useState(false);
  const photoCount = pendingBatchPhotos?.length || 0;

  const confirmDiscardAll = useCallback(async () => {
    if (!photoCount || isConfirmingRef.current) return;
    isConfirmingRef.current = true;
    try {
      const ok = await confirm(
        `Discard all ${photoCount} captured photo${photoCount === 1 ? '' : 's'} in this batch?`,
        { title: 'Discard Batch Photos', confirmLabel: 'Discard All', cancelLabel: 'Keep Reviewing', variant: 'danger' }
      );
      if (!ok) return;
      await clearPendingBatchDraft();
      setPendingBatchPhotos(null);
    } finally {
      isConfirmingRef.current = false;
    }
  }, [photoCount, confirm, setPendingBatchPhotos]);

  useUnsavedPhotosGuard(photoCount > 0, confirmDiscardAll);

  if (!pendingBatchPhotos || pendingBatchPhotos.length === 0) return null;

  const firstTrial = pendingBatchPhotos[0]?.targetTrial || activeTrial;
  const candidateTrials = firstTrial?.ProjectID
    ? (state.trials || []).filter((t) => String(t.ProjectID) === String(firstTrial.ProjectID))
    : state.trials || [];

  const sortedCandidates = [...candidateTrials].sort((a, b) => {
    const colA = a.PotCol != null ? parseInt(a.PotCol, 10) : 999;
    const colB = b.PotCol != null ? parseInt(b.PotCol, 10) : 999;
    if (colA !== colB) return colA - colB;
    const rowA = a.PotRow != null ? parseInt(a.PotRow, 10) : parseInt(a.PlotNumber, 10) || 0;
    const rowB = b.PotRow != null ? parseInt(b.PotRow, 10) : parseInt(b.PlotNumber, 10) || 0;
    return rowA - rowB;
  });

  const updateBatchItem = (index, updates) => {
    setPendingBatchPhotos((prev) => {
      if (!prev) return prev;
      const next = [...prev];
      next[index] = { ...next[index], ...updates };
      return next;
    });
  };

  const applyDateToAll = (newDate) => {
    if (!newDate) return;
    setPendingBatchPhotos((prev) => (prev ? prev.map((p) => ({ ...p, date: newDate })) : null));
    toastService.show({ msg: `Applied date to all ${pendingBatchPhotos.length} photos`, type: 'info' },);
  };

  const applyFocusTagToAll = (newFocus) => {
    if (!newFocus) return;
    setPendingBatchPhotos((prev) =>
      prev
        ? prev.map((p) => {
            const prefixMatch = (p.tag || '').match(FOCUS_PREFIX_REGEX);
            const prefix = prefixMatch ? prefixMatch[0] : '';
            return { ...p, tag: `${prefix}${newFocus}` };
          })
        : null
    );
    toastService.show({ msg: `Applied tag "${newFocus}" to all photos`, type: 'info' },);
  };

  const handleSaveAll = async () => {
    if (isSavingBatch) return;
    const batch = [...pendingBatchPhotos];
    if (batch.length === 0) return;

    // DURABLE ZERO-LOSS PATH: Atomically persist EVERY photo into IndexedDB syncQueue
    // and attach local previews to every trial BEFORE clearing the draft or closing the modal.
    if (typeof enqueueBatchPhotosForSync === 'function') {
      setIsSavingBatch(true);
      try {
        const result = await enqueueBatchPhotosForSync(batch);
        if (result?.savedCount > 0) {
          await clearPendingBatchDraft();
          setPendingBatchPhotos(null);
          if (navigator.onLine) {
            toastService.show({
              msg: `Saved ${result.savedCount} photo${result.savedCount > 1 ? 's' : ''} safely on device — uploading in background!`,
              type: 'success',
            });
          } else {
            toastService.show({
              msg: `Offline: ${result.savedCount} photo${result.savedCount > 1 ? 's' : ''} safely saved on device. Will upload automatically when online.`,
              type: 'info',
            });
          }
          if (typeof runAutoPhotoHealer === 'function') {
            setTimeout(() => runAutoPhotoHealer(false), 3000);
          }
        } else {
          toastService.show({
            msg: 'Could not save photos to device storage. Please check free storage space and try again.',
            type: 'error',
          });
        }
      } catch (err) {
        console.error('[handleSaveAll] Atomic batch save failed:', err);
        toastService.show({
          msg: `Batch kept open — save failed: ${err?.message || 'Storage error'}. Tap Save again.`,
          type: 'error',
        });
      } finally {
        setIsSavingBatch(false);
      }
      return;
    }

    // Legacy fallback: only clear draft after every item finishes saving
    setIsSavingBatch(true);
    try {
      for (let idx = 0; idx < batch.length; idx++) {
        const item = batch[idx];
        await saveAndAnalyzePhoto(item.dataUrl, item.date, item.targetTrial, item.tag);
      }
      await clearPendingBatchDraft();
      setPendingBatchPhotos(null);
      toastService.show({
        msg: `All ${batch.length} photo${batch.length > 1 ? 's' : ''} saved & queued!`,
        type: 'success',
      });
      if (typeof runAutoPhotoHealer === 'function') {
        setTimeout(() => runAutoPhotoHealer(false), 1500);
      }
    } catch (e) {
      console.warn('[handleSaveAll] Fallback batch save failed:', e);
      toastService.show({
        msg: 'Some photos could not be saved. Batch kept open for safety.',
        type: 'warning',
      });
    } finally {
      setIsSavingBatch(false);
    }
  };

  const batchModalContent = (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-2 sm:p-4 animate-fade-in"
      onClick={() => {
        toastService.show({
          msg: `Protected: ${pendingBatchPhotos.length} photo(s) kept safe. Tap "Save & Analyse All" to save, or "×" to discard.`,
          type: 'info',
          duration: 2400,
        });
      }}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92dvh] sm:max-h-[94dvh] flex flex-col overflow-hidden border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-violet-600 text-white flex items-center justify-center shadow-xs">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-extrabold text-base sm:text-lg text-slate-900 tracking-tight">Batch Photo Review & Setup</h3>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-violet-100 text-violet-800 border border-violet-200">
                  {pendingBatchPhotos.length} {pendingBatchPhotos.length === 1 ? 'Photo' : 'Photos'}
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <ShieldCheck className="w-3 h-3" /> Auto-saved
                </span>
              </div>
              <p className="text-xs text-slate-500 font-medium hidden sm:block">
                Crop photos, adjust date/time, reassign plots, or retake/discard photos before saving.
              </p>
            </div>
          </div>
          <button
            onClick={confirmDiscardAll}
            className="p-1.5 hover:bg-slate-200/70 rounded-lg text-slate-500 hover:text-slate-800 transition"
            title="Discard Batch & Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Quick Batch Toolbar: Apply Date or Tag to All */}
        <div className="px-5 py-2.5 bg-violet-50/60 border-b border-violet-100/80 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-violet-900 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-violet-600" /> Apply to All:
            </span>
            <div className="flex items-center gap-1">
              <input
                type="datetime-local"
                id="bulk-batch-date"
                defaultValue={pendingBatchPhotos[0]?.date}
                className="px-2 py-1 text-xs border border-violet-200 rounded-md bg-white text-slate-800 focus:outline-none focus:ring-1 focus:ring-violet-500"
              />
              <button
                type="button"
                onClick={() => {
                  const input = document.getElementById('bulk-batch-date');
                  if (input && input.value) applyDateToAll(input.value);
                }}
                className="px-2 py-1 rounded-md bg-violet-600 hover:bg-violet-700 text-white font-semibold transition active:scale-95"
              >
                Set Date
              </button>
            </div>

            <div className="flex items-center gap-1 ml-1 sm:ml-3">
              <select
                id="bulk-batch-tag"
                className="px-2 py-1 text-xs border border-violet-200 rounded-md bg-white text-slate-800 focus:outline-none focus:ring-1 focus:ring-violet-500 font-medium"
              >
                {SCIENTIFIC_FOCUS_TAGS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  const sel = document.getElementById('bulk-batch-tag');
                  if (sel && sel.value) applyFocusTagToAll(sel.value);
                }}
                className="px-2 py-1 rounded-md bg-violet-600 hover:bg-violet-700 text-white font-semibold transition active:scale-95"
              >
                Set Tag
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Photo Cards List */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-3.5 bg-slate-50/50">
          {pendingBatchPhotos.map((item, idx) => {
            const targetTrial = item.targetTrial;
            const itemProj = (projects || []).find((p) => String(p.ID) === String(targetTrial?.ProjectID));
            const isPotTrial =
              targetTrial?.TrialDesign === 'PotTrial' ||
              targetTrial?.TrialDesign === 'rcbd-pot' ||
              Boolean(targetTrial?.PotLabel) ||
              itemProj?.Design === 'PotTrial' ||
              itemProj?.Design === 'rcbd-pot';
            const potObsMode = itemProj?.PotObsMode || targetTrial?.PotObsMode || 'row-wise';
            const currentTag = item.tag || 'Whole Canopy (Standard)';
            const currentFocus = currentTag.replace(FOCUS_PREFIX_REGEX, '');

            let daaDays = 0;
            if (targetTrial?.Date && item.date) {
              const diff = new Date(item.date) - new Date(targetTrial.Date);
              if (!isNaN(diff)) daaDays = Math.max(0, Math.round(diff / 86400000));
            }

            return (
              <div key={item.id || idx} className="bg-white border border-slate-200 hover:border-violet-300 rounded-xl p-3.5 shadow-xs transition">
                <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100 gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-5 h-5 rounded-full bg-slate-800 text-white text-[11px] font-black flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <span className="font-extrabold text-xs sm:text-sm text-slate-800 truncate">
                      {targetTrial?.PotLabel ? `🪴 Pot ${targetTrial.PotLabel}` : `Plot ${targetTrial?.PlotNumber || idx + 1}`}
                      <span className="font-normal text-slate-600 ml-1.5">• {targetTrial?.FormulationName || 'Untreated Control'}</span>
                      {targetTrial?.Block && (
                        <span className="text-[11px] font-semibold text-slate-400 ml-1">
                          (Block {targetTrial.Block}
                          {targetTrial?.Replication ? ` · Rep ${targetTrial.Replication}` : ''})
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setRetakingBatchIndex(idx);
                        quickActionTrialRef.current = targetTrial;
                        setActiveTrial(targetTrial);
                        setIsCameraOpen(true);
                      }}
                      className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 border border-sky-200 flex items-center gap-1 transition active:scale-95"
                      title="Re-open camera to retake photo for this pot"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retake</span>
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        if (isConfirmingRef.current) return;
                        isConfirmingRef.current = true;
                        try {
                          const ok = await confirm(
                            `Remove photo #${idx + 1} (${targetTrial?.PotLabel ? `Pot ${targetTrial.PotLabel}` : `Plot ${targetTrial?.PlotNumber || idx + 1}`}) from this batch?`,
                            { title: 'Remove Photo', confirmLabel: 'Remove', cancelLabel: 'Keep Photo', variant: 'danger' }
                          );
                          if (!ok) return;
                          setPendingBatchPhotos((prev) => {
                            const next = prev.filter((_, i) => i !== idx);
                            if (next.length === 0) clearPendingBatchDraft();
                            return next.length > 0 ? next : null;
                          });
                        } finally {
                          isConfirmingRef.current = false;
                        }
                      }}
                      className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 flex items-center gap-1 transition active:scale-95"
                      title="Discard this photo from batch"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Discard</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-3.5">
                  <div className="flex sm:flex-col items-center gap-2 shrink-0">
                    <div className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-lg border border-slate-200 overflow-hidden bg-slate-900 shadow-inner group">
                      <img src={item.dataUrl} alt={`Capture ${idx + 1}`} decoding="async" loading="lazy" className="w-full h-full object-cover" />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        openCropperFor(item.dataUrl, (croppedUrl) => {
                          updateBatchItem(idx, { dataUrl: croppedUrl });
                        });
                      }}
                      className="px-3 py-1.5 sm:w-full rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95"
                      title="Crop & zoom photo"
                    >
                      <Crop className="w-3.5 h-3.5 text-violet-600" />
                      <span>Crop</span>
                    </button>
                  </div>

                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Target Plot / Pot</label>
                      <select
                        value={targetTrial?.ID || ''}
                        onChange={(e) => {
                          const newId = e.target.value;
                          const selectedTrial = candidateTrials.find((t) => String(t.ID) === String(newId));
                          if (selectedTrial) {
                            const autoPrefix = isPotTrial ? getAutomaticPotPrefix(selectedTrial, state.trials) : '';
                            const updatedTag = autoPrefix ? `${autoPrefix} - ${currentFocus}` : currentFocus;
                            updateBatchItem(idx, {
                              targetTrial: selectedTrial,
                              potLabel: selectedTrial.PotLabel || selectedTrial.PlotNumber,
                              tag: updatedTag,
                            });
                          }
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-400"
                      >
                        {sortedCandidates.map((cTrial) => {
                          const pLabel = cTrial.PotLabel ? `Pot ${cTrial.PotLabel}` : `Plot ${cTrial.PlotNumber || cTrial.ID}`;
                          const repStr = cTrial.Block ? ` · Block ${cTrial.Block}` : '';
                          const formStr = cTrial.FormulationName || 'Untreated Control';
                          return (
                            <option key={cTrial.ID} value={cTrial.ID}>
                              {pLabel} - {formStr}
                              {repStr}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">Photo Date & Time</label>
                        {targetTrial?.Date && (
                          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                            DAA: {daaDays}d
                          </span>
                        )}
                      </div>
                      <input
                        type="datetime-local"
                        value={item.date}
                        onChange={(e) => updateBatchItem(idx, { date: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-400"
                      />
                    </div>

                    {isPotTrial && potObsMode !== 'pot-wise' ? (
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Target Plant / Pot Letter</label>
                        <select
                          value={(() => {
                            const potMatch = currentTag.match(/Plant \d+ \(Pot [A-Z]\)/);
                            return potMatch ? potMatch[0] : 'General';
                          })()}
                          onChange={(e) => {
                            const selectedPlant = e.target.value;
                            const newTag = selectedPlant === 'General' ? currentFocus : `${selectedPlant} - ${currentFocus}`;
                            updateBatchItem(idx, { tag: newTag });
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-400 font-medium"
                        >
                          <option value="General">General / All Pots</option>
                          {(() => {
                            let potCount = null;
                            if (targetTrial?.PotLabel) {
                              const m = targetTrial.PotLabel.match(/(\d+)\s*Pots?/i);
                              if (m) potCount = parseInt(m[1], 10);
                            }
                            if (!potCount) {
                              const pItem = (projects || []).find((p) => String(p.ID) === String(targetTrial?.ProjectID));
                              if (pItem) {
                                const projPotRows = parseInt(pItem.PotRows || pItem.potRows || 0, 10);
                                const projPotCols = parseInt(pItem.PotCols || pItem.potCols || 0, 10);
                                if (projPotRows > 0) potCount = projPotRows;
                                else if (projPotCols > 0) potCount = projPotCols;
                              }
                            }
                            if (!potCount) {
                              const siblings = candidateTrials.filter((t) => String(t.ProjectID) === String(targetTrial?.ProjectID));
                              if (siblings.length > 0) potCount = siblings.length;
                            }
                            if (!potCount || potCount < 1) potCount = 3;
                            potCount = Math.min(potCount, 26);

                            const opts = [];
                            for (let pIdx = 0; pIdx < potCount; pIdx++) {
                              const potLetter = String.fromCharCode(65 + pIdx);
                              const val = `Plant ${pIdx + 1} (Pot ${potLetter})`;
                              opts.push(
                                <option key={val} value={val}>
                                  {val}
                                </option>
                              );
                            }
                            return opts;
                          })()}
                        </select>
                      </div>
                    ) : null}

                    <div className={isPotTrial && potObsMode !== 'pot-wise' ? '' : 'sm:col-span-1'}>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Scientific Focus Tag</label>
                      <select
                        value={currentFocus}
                        onChange={(e) => {
                          const selectedFocus = e.target.value;
                          const prefixMatch = currentTag.match(FOCUS_PREFIX_REGEX);
                          const prefix = prefixMatch ? prefixMatch[0] : '';
                          updateBatchItem(idx, { tag: `${prefix}${selectedFocus}` });
                        }}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-400 font-medium"
                      >
                        {SCIENTIFIC_FOCUS_TAGS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Modal Footer */}
        <div className="px-4 py-3 sm:px-5 sm:py-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 sticky bottom-0 z-10 shadow-[0_-2px_12px_rgba(0,0,0,0.07)] shrink-0">
          <button
            type="button"
            disabled={isSavingBatch}
            onClick={handleSaveAll}
            className={`order-1 sm:order-2 w-full sm:w-auto justify-center px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-white shadow-md flex items-center gap-2 transition ${
              isSavingBatch
                ? 'bg-slate-400 cursor-wait'
                : 'bg-gradient-to-r from-violet-600 to-emerald-600 hover:from-violet-700 hover:to-emerald-700 active:scale-95'
            }`}
          >
            {isSavingBatch ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>
              {isSavingBatch
                ? `Saving ${pendingBatchPhotos.length} to Device…`
                : `Save & Analyse All (${pendingBatchPhotos.length} ${pendingBatchPhotos.length === 1 ? 'Photo' : 'Photos'})`}
            </span>
          </button>

          <div className="order-2 sm:order-1 flex items-center justify-between sm:justify-start gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={confirmDiscardAll}
              className="px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 rounded-lg border border-transparent hover:border-red-200 transition"
            >
              Discard All
            </button>

            <button
              type="button"
              onClick={() => {
                setIsCameraOpen(true);
              }}
              className="px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 rounded-lg border border-slate-300 flex items-center gap-1.5 transition active:scale-95"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add More Pots</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(batchModalContent, document.body) : batchModalContent;
}
