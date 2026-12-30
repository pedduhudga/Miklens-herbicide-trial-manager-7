import { createPortal } from 'react-dom';
import { Pencil, X, Sparkles } from 'lucide-react';
import Modal from '../Modal.jsx';
import { useConfirm } from '../ConfirmDialogProvider.jsx';
import { useUnsavedPhotosGuard } from '../../hooks/useUnsavedPhotosGuard.js';
import { toastService } from '../../services/toastService.js';
import { getPhotoThumbnailSrc, resolvePhotoSrc, getDriveFileId } from '../../utils/photoUtils.js';
import { formatPhotoDate } from '../../utils/dateUtils.js';
import { safeJsonParse } from '../../utils/helpers.js';
import { validateEfficacyData } from '../../utils/analysisUtils.js';
import {
  SCIENTIFIC_FOCUS_TAGS,
  FOCUS_PREFIX_REGEX,
  getAutomaticPotPrefix,
} from '../../utils/trialHelpers.js';
const PREFIX_REGEX = FOCUS_PREFIX_REGEX;

export default function TrialInlinePhotoModals({
  selectedPhotoForDetails,
  setSelectedPhotoForDetails,
  catConfig,
  activeCategory,
  STATUS_CLS,
  quickEditObs,
  setQuickEditObs,
  activeTrial,
  handleSaveQuickEdit,
  baselineWarningOpen,
  setBaselineWarningOpen,
  setPendingObsSave,
  finalizePendingObsSave,
  photoEditModal,
  setPhotoEditModal,
  handleSavePhotoEdit,
  pendingPhotoAnalysis,
  setPendingPhotoAnalysis,
  projects,
  trials,
  saveAndAnalyzePhoto,
}) {
  const { confirm } = useConfirm();

  const handleDiscardPendingPhoto = async () => {
    const ok = await confirm('Close without saving this captured photo?', {
      title: 'Discard Photo',
      confirmLabel: 'Discard',
      cancelLabel: 'Keep Photo',
      variant: 'danger',
    });
    if (ok) setPendingPhotoAnalysis(null);
  };

  useUnsavedPhotosGuard(Boolean(pendingPhotoAnalysis), handleDiscardPendingPhoto);

  return (
    <>
      {/* ── PHOTO AI DATA DETAILS DIAGNOSTICS MODAL ── */}
      <Modal
        isOpen={!!selectedPhotoForDetails}
        onClose={() => setSelectedPhotoForDetails(null)}
        title="Photo AI Diagnostics"
        maxWidth="max-w-3xl"
      >
        {selectedPhotoForDetails && (
          <div className="space-y-6">
            <div className="flex flex-col md:flex-row gap-6">
              {/* Photo Image Card */}
              <div className="w-full md:w-1/3">
                <img
                  src={
                    getPhotoThumbnailSrc(selectedPhotoForDetails, 600) ||
                    resolvePhotoSrc(selectedPhotoForDetails, 600) ||
                    (selectedPhotoForDetails.fileData || selectedPhotoForDetails.url || '')
                  }
                  alt={selectedPhotoForDetails.label || 'AI Diagnostics'}
                  className="w-full aspect-square object-cover rounded-xl border border-slate-200 bg-slate-100 shadow-sm"
                  onError={e => {
                    const driveId = getDriveFileId(selectedPhotoForDetails);
                    if (driveId && !e.currentTarget.dataset.fallbackTried) {
                      e.currentTarget.dataset.fallbackTried = '1';
                      e.currentTarget.src = `https://drive.google.com/thumbnail?id=${driveId}&sz=w600`;
                    } else {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src = selectedPhotoForDetails.fileData || selectedPhotoForDetails.url;
                    }
                  }}
                />
                <div className="mt-3 space-y-1 text-xs text-slate-500">
                  <p><span className="font-semibold text-slate-600">Label:</span> {selectedPhotoForDetails.label || 'N/A'}</p>
                  <p><span className="font-semibold text-slate-600">Date Taken:</span> {formatPhotoDate(selectedPhotoForDetails.date)}</p>
                  {selectedPhotoForDetails.tag && (
                    <p><span className="font-semibold text-slate-600">View Tag:</span> <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-extrabold uppercase">{selectedPhotoForDetails.tag}</span></p>
                  )}
                </div>
              </div>

              {/* AI Analysis Details */}
              <div className="flex-grow space-y-4">
                {/* Confidence Badge */}
                <div className="flex items-center justify-between border-b pb-2">
                  <h3 className="text-base font-bold text-slate-800">AI Assessment</h3>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-500">Confidence:</span>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-extrabold shadow-sm ${
                      (selectedPhotoForDetails.aiData?.confidence || '').toUpperCase() === 'HIGH' ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' :
                      (selectedPhotoForDetails.aiData?.confidence || '').toUpperCase() === 'MEDIUM' ? 'bg-amber-100 text-amber-800 border border-amber-200' :
                      'bg-rose-100 text-rose-800 border border-rose-200'
                    }`}>
                      {selectedPhotoForDetails.aiData?.confidence || 'MEDIUM'}
                    </span>
                  </div>
                </div>

                {/* Overall Assessment */}
                {selectedPhotoForDetails.aiData?.overallAssessment && (
                  <div className="bg-purple-50/50 border border-purple-100 rounded-xl p-3.5 text-slate-700 text-sm italic">
                    {selectedPhotoForDetails.aiData.overallAssessment}
                  </div>
                )}

                {/* Estimated Metrics Checklist */}
                {selectedPhotoForDetails.aiData?.metrics && Object.keys(selectedPhotoForDetails.aiData.metrics).length > 0 && (
                  <div>
                    <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Estimated Field Parameters</h4>
                    <div className="grid grid-cols-2 gap-2">
                      {Object.entries(selectedPhotoForDetails.aiData.metrics).map(([key, value]) => {
                        const fieldDef = catConfig.observationFields?.find(f => f.key === key);
                        const label = fieldDef?.label || key;
                        const displayValue = value === null || value === undefined ? 'N/A' : value;
                        return (
                          <div key={key} className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-100">
                            <span className="text-xs text-slate-600 font-medium">{label}</span>
                            <span className="text-xs font-bold text-slate-800 bg-white px-2 py-0.5 rounded shadow-sm border">{displayValue}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Detected Targets Table */}
                {(() => {
                  const targets = selectedPhotoForDetails.aiData?.targets || selectedPhotoForDetails.aiData?.weeds || selectedPhotoForDetails.aiData?.weedDetails || [];
                  if (targets.length === 0) return null;
                  return (
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                        {activeCategory === 'herbicide' ? 'Detected Weed Species' : `Detected ${catConfig.targetLabel || 'Parameters'}`}
                      </h4>
                      <div className="border border-slate-100 rounded-xl overflow-hidden shadow-sm">
                        <table className="min-w-full divide-y divide-slate-100 text-xs">
                          <thead className="bg-slate-50">
                            <tr>
                              <th className="px-3 py-2 text-left font-semibold text-slate-500">Name / Parameter</th>
                              <th className="px-3 py-2 text-left font-semibold text-slate-500">Value / Pct</th>
                              <th className="px-3 py-2 text-left font-semibold text-slate-500">Status</th>
                              <th className="px-3 py-2 text-left font-semibold text-slate-500">Confidence</th>
                              <th className="px-3 py-2 text-left font-semibold text-slate-500">Observation Notes</th>
                            </tr>
                          </thead>
                          <tbody className="bg-white divide-y divide-slate-100">
                            {targets.map((t, tIdx) => {
                              const name = t.name || t.species || 'Unknown';
                              const value = t.value != null ? t.value : (t.cover != null ? t.cover : '-');
                              const rawStatus = t.status || 'Healthy';
                              const status = rawStatus === 'Unaffected' && activeCategory !== 'herbicide' ? 'Healthy' : rawStatus;
                              const confidenceVal = t.confidence !== undefined && t.confidence !== null ? `${t.confidence}%` : '—';
                              const notes = t.notes || '';
                              return (
                                <tr key={tIdx}>
                                  <td className="px-3 py-2 font-medium text-slate-800">{name}</td>
                                  <td className="px-3 py-2 text-slate-600 font-bold">{value}</td>
                                  <td className="px-3 py-2">
                                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${STATUS_CLS[status] || 'bg-slate-100 text-slate-600 border'}`}>
                                      {status}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-slate-600 font-semibold">{confidenceVal}</td>
                                  <td className="px-3 py-2 text-slate-500">{notes}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}

                {/* Additional Notes */}
                {selectedPhotoForDetails.aiData?.notes && (
                  <div className="text-xs text-slate-500 bg-slate-50 border border-slate-100 rounded-xl p-3">
                    <span className="font-bold text-slate-600 uppercase block mb-1">Observation Notes:</span>
                    {selectedPhotoForDetails.aiData.notes}
                  </div>
                )}
              </div>
            </div>

            <div className="pt-4 flex justify-end gap-3 border-t">
              <button
                type="button"
                onClick={() => setSelectedPhotoForDetails(null)}
                className="bg-slate-800 hover:bg-slate-900 text-white px-5 py-2 rounded-lg text-sm font-bold shadow-sm transition"
              >
                Close Diagnostics
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── QUICK ENTRY PARAMETER MODAL ── */}
      <Modal
        isOpen={quickEditObs !== null}
        onClose={() => setQuickEditObs(null)}
        title={`Enter ${quickEditObs?.label || 'Parameter'}`}
      >
        <form onSubmit={handleSaveQuickEdit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">
              Value for DAA {quickEditObs?.obsIdx !== undefined && activeTrial ? (validateEfficacyData(safeJsonParse(activeTrial.EfficacyDataJSON, []), activeCategory, true)[quickEditObs.obsIdx]?.daa ?? '0') : ''}
            </label>
            <input
              type="number"
              step="0.1"
              autoFocus
              required
              value={quickEditObs?.value ?? ''}
              onChange={e => setQuickEditObs({ ...quickEditObs, value: e.target.value })}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
          </div>
          <div className="pt-3 flex justify-end gap-3 border-t">
            <button type="button" onClick={() => setQuickEditObs(null)} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">Cancel</button>
            <button type="submit" className="btn-primary px-5 py-2 rounded-lg text-sm font-semibold">Save Parameter</button>
          </div>
        </form>
      </Modal>

      {/* ── BASELINE WARNING DIALOG — Task 57 ── */}
      {baselineWarningOpen && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => { setBaselineWarningOpen(false); setPendingObsSave(null); }} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
                <span className="text-amber-600 text-xl">⚠</span>
              </div>
              <div>
                <h3 className="font-bold text-slate-800 text-base">No Pre-Spray Baseline Recorded</h3>
                <p className="text-sm text-slate-600 mt-1">
                  No pre-spray baseline observation (DAA = 0) has been recorded for this trial.
                  Recording a baseline is <strong>strongly recommended</strong> for accurate efficacy calculation.
                </p>
                <p className="text-sm text-slate-500 mt-2">Proceed without baseline?</p>
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2 border-t">
              <button
                type="button"
                onClick={() => { setBaselineWarningOpen(false); setPendingObsSave(null); }}
                className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={finalizePendingObsSave}
                className="px-4 py-2 text-sm font-semibold bg-amber-500 text-white rounded-lg hover:bg-amber-600"
              >
                Proceed Without Baseline
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── PHOTO EDIT MODAL ── */}
      {photoEditModal && (typeof document !== 'undefined' ? createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-800 flex items-center gap-2"><Pencil className="w-4 h-4" /> Edit Photo</h3>
              <button onClick={() => setPhotoEditModal(null)} className="p-1.5 hover:bg-slate-100 rounded-lg"><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Label / Caption</label>
              <input type="text" value={photoEditModal.label} onChange={e => setPhotoEditModal(p => ({ ...p, label: e.target.value }))}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" placeholder="e.g. Pre-application, DAA 14" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Photo Date</label>
              <input type="datetime-local" value={photoEditModal.date} onChange={e => setPhotoEditModal(p => ({ ...p, date: e.target.value }))}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
            </div>
            <div className="flex justify-end gap-3 pt-2 border-t">
              <button onClick={() => setPhotoEditModal(null)} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">Cancel</button>
              <button onClick={handleSavePhotoEdit} className="btn-primary px-5 py-2 rounded-lg text-sm font-semibold">Save</button>
            </div>
          </div>
        </div>,
        document.body
      ) : null)}

      {/* ── PHOTO DATE PROMPT MODAL ── */}
      {pendingPhotoAnalysis && (() => {
        const targetTrialForPhoto = pendingPhotoAnalysis.targetTrial || activeTrial;
        const proj = projects.find(p => String(p.ID) === String(targetTrialForPhoto?.ProjectID));
        const isPotTrial = (targetTrialForPhoto?.TrialDesign === 'PotTrial' || targetTrialForPhoto?.TrialDesign === 'rcbd-pot' || !!targetTrialForPhoto?.PotLabel) || (proj?.Design === 'PotTrial' || proj?.Design === 'rcbd-pot');

        const potObsMode = proj?.PotObsMode || targetTrialForPhoto?.PotObsMode || 'row-wise';
        const autoPotPrefix = isPotTrial ? getAutomaticPotPrefix(targetTrialForPhoto, trials) : '';
        const defaultTag = isPotTrial
          ? (autoPotPrefix
              ? `${autoPotPrefix} - Whole Canopy (Standard)`
              : (potObsMode === 'pot-wise'
                  ? `Pot ${targetTrialForPhoto?.PotLabel || 'Single Pot'} - Whole Canopy (Standard)`
                  : 'Plant 1 (Pot A) - Whole Canopy (Standard)'))
          : 'Whole Canopy (Standard)';
        const currentTag = pendingPhotoAnalysis.tag || defaultTag;

        const modalContent = (
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3 sm:p-4"
            onClick={() => {
              toastService.show({
                msg: 'Tap "Analyse Photo" to save, or "×" to discard.',
                type: 'info',
                duration: 2000,
              });
            }}
          >
            <div
              className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-slate-800 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-violet-500" /> Photo details & setup
                </h3>
                <button onClick={handleDiscardPendingPhoto} className="p-1.5 hover:bg-slate-100 rounded-lg"><X className="w-4 h-4" /></button>
              </div>
              <p className="text-xs text-slate-500 font-semibold">&ldquo;For best results, upload photos from different representative plants within this observation unit.&rdquo;</p>

              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Photo Date</label>
                <input type="datetime-local"
                  value={pendingPhotoAnalysis.date}
                  onChange={e => setPendingPhotoAnalysis(p => ({ ...p, date: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
              </div>

              {isPotTrial && potObsMode !== 'pot-wise' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Target Pot</label>
                  <select
                    value={(() => {
                      const potMatch = currentTag.match(/Plant \d+ \(Pot [A-Z]\)/);
                      return potMatch ? potMatch[0] : 'General';
                    })()}
                    onChange={e => {
                      const selectedPot = e.target.value;
                      const potMatch = currentTag.match(/Plant \d+ \(Pot [A-Z]\)/);
                      const currentFocus = potMatch ? currentTag.replace(`${potMatch[0]} - `, '') : currentTag;
                      const newTag = selectedPot === 'General' ? currentFocus : `${selectedPot} - ${currentFocus}`;
                      setPendingPhotoAnalysis(p => ({ ...p, tag: newTag }));
                    }}
                    className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white text-slate-800 font-medium"
                  >
                    <option value="General">General / All Pots</option>
                    {(() => {
                      let potCount = null;
                      if (targetTrialForPhoto?.PotLabel) {
                        const m = targetTrialForPhoto.PotLabel.match(/(\d+)\s*Pots?/i);
                        if (m) potCount = parseInt(m[1], 10);
                      }
                      if (!potCount || isNaN(potCount)) {
                        if (potObsMode === 'column-wise' && proj) {
                          const blocksCount = parseInt(proj.PotBlocks) || 3;
                          potCount = Math.floor((parseInt(proj.PotRows) || 9) / blocksCount);
                        } else if (potObsMode === 'row-wise' && proj) {
                          potCount = parseInt(proj.PotCols) || 4;
                        }
                      }
                      if (!potCount || isNaN(potCount) || potCount < 1) {
                        potCount = 3;
                      }
                      const options = [];
                      for (let idx = 0; idx < potCount; idx++) {
                        const potLetter = String.fromCharCode(65 + idx);
                        const val = `Plant ${idx + 1} (Pot ${potLetter})`;
                        options.push(
                          <option key={val} value={val}>Plant {idx + 1} (Pot {potLetter})</option>
                        );
                      }
                      return options;
                    })()}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Photo Tag / Focus Type</label>
                <select
                  value={currentTag.replace(PREFIX_REGEX, '')}
                  onChange={e => {
                    const selectedFocus = e.target.value;
                    const prefixMatch = currentTag.match(PREFIX_REGEX);
                    const prefix = prefixMatch ? prefixMatch[0] : '';
                    setPendingPhotoAnalysis(p => ({ ...p, tag: `${prefix}${selectedFocus}` }));
                  }}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white text-slate-800 font-medium"
                >
                  {SCIENTIFIC_FOCUS_TAGS.map(f => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>
              </div>

              {(() => {
                const matchingFocus = SCIENTIFIC_FOCUS_TAGS.find(f => currentTag.includes(f.value));
                if (matchingFocus) {
                  return (
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-800 space-y-1">
                      <div className="font-bold text-blue-600 flex items-center gap-1">📸 Camera Capture Guide:</div>
                      <div>{matchingFocus.hint}</div>
                    </div>
                  );
                }
                return null;
              })()}

              {targetTrialForPhoto?.Date && pendingPhotoAnalysis.date ? (
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-800">
                  DAA: <strong>{Math.max(0, Math.round((new Date(pendingPhotoAnalysis.date) - new Date(targetTrialForPhoto.Date)) / 86400000))}</strong> days after application
                  {targetTrialForPhoto?.Lat && targetTrialForPhoto?.Lon && <span className="ml-2 text-emerald-600">• Weather will be auto-fetched</span>}
                </div>
              ) : null}

              <div className="flex justify-end gap-3 pt-2 border-t sticky bottom-0 bg-white pb-1">
                <button onClick={handleDiscardPendingPhoto} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">Cancel</button>
                <button
                  onClick={() => {
                    const { dataUrl, date, targetTrial, tag } = pendingPhotoAnalysis;
                    setPendingPhotoAnalysis(null);
                    saveAndAnalyzePhoto(dataUrl, date, targetTrial, tag || defaultTag);
                  }}
                  className="px-5 py-2 rounded-lg text-sm font-semibold bg-violet-600 text-white hover:bg-violet-700 flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5" /> Analyse Photo
                </button>
              </div>
            </div>
          </div>
        );
        return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
      })()}
    </>
  );
}
