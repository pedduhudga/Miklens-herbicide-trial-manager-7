import { FileText, Trash2, X } from 'lucide-react';
import Modal from '../Modal.jsx';
import { isFormulationEligibleForTrial } from '../../utils/formulationTrialUtils.js';

export default function LargeScalePhotoAndBulkBar({
  pendingPhotoAnalysis,
  setPendingPhotoAnalysis,
  saveAndAnalyzePhoto,
  duplicateModal,
  setDuplicateModal,
  duplicateFormulation,
  setDuplicateFormulation,
  duplicateDate,
  setDuplicateDate,
  duplicateDosage,
  setDuplicateDosage,
  handleDuplicateConfirm,
  formulations,
  selectedForBulk,
  onClearBulk,
  subTrials,
  activeProject,
  checkDownloadReport,
  handleBulkDeleteSubTrials,
  theme,
}) {
  return (
    <>
      {/* Pending Photo Date Modal */}
      {pendingPhotoAnalysis && (
        <Modal
          isOpen={!!pendingPhotoAnalysis}
          onClose={() => setPendingPhotoAnalysis(null)}
          title="Photo Capture Date"
        >
          <div className="space-y-4 font-sans text-xs">
            <div>
              <label className="block text-slate-600 font-bold mb-1">Observation Date & Time</label>
              <input
                type="datetime-local"
                value={pendingPhotoAnalysis.date}
                onChange={(e) => setPendingPhotoAnalysis((prev) => ({ ...prev, date: e.target.value }))}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none"
              />
            </div>
            <button
              onClick={() =>
                saveAndAnalyzePhoto(
                  pendingPhotoAnalysis.dataUrl,
                  pendingPhotoAnalysis.date,
                  pendingPhotoAnalysis.targetTrial
                )
              }
              className={`w-full py-2 ${theme.bg} text-white font-bold rounded-lg transition`}
            >
              Analyze Photo & Save Visit
            </button>
          </div>
        </Modal>
      )}

      {/* Duplicate Formulation Modal */}
      {duplicateModal && (
        <Modal
          isOpen={!!duplicateModal}
          onClose={() => setDuplicateModal(null)}
          title="Duplicate Sub-Trial Spot"
        >
          <div className="space-y-4 font-sans text-xs">
            <div>
              <label className="block text-slate-600 font-bold mb-1">Select Formulation for New Trial Spot *</label>
              <select
                value={duplicateFormulation}
                onChange={(e) => setDuplicateFormulation(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg bg-white"
              >
                <option value="">-- Choose Approved Formulation --</option>
                {(formulations || [])
                  .filter(isFormulationEligibleForTrial)
                  .map((f) => (
                    <option key={f.ID} value={f.Name}>
                      {f.Name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 font-bold mb-1">Date</label>
              <input
                type="datetime-local"
                value={duplicateDate}
                onChange={(e) => setDuplicateDate(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg"
              />
            </div>
            <div>
              <label className="block text-slate-600 font-bold mb-1">Dosage</label>
              <input
                type="text"
                value={duplicateDosage}
                onChange={(e) => setDuplicateDosage(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDuplicateModal(null)} className="px-4 py-2 border rounded-lg">
                Cancel
              </button>
              <button type="button" onClick={handleDuplicateConfirm} className="px-4 py-2 bg-emerald-700 text-white rounded-lg">
                Duplicate
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Floating Selection Bar for spots (Elevated above mobile BottomNav) */}
      {selectedForBulk.size > 0 && (
        <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,8px))] md:bottom-6 left-1/2 -translate-x-1/2 w-[calc(100vw-24px)] sm:w-auto max-w-lg bg-slate-900/95 backdrop-blur-md text-white px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl shadow-2xl border border-slate-700/80 flex items-center justify-between gap-3 z-[55] animate-slide-up select-none">
          <span className="font-bold text-xs sm:text-sm flex items-center">
            <span className={`${theme.bgSecondary} px-2 py-0.5 rounded-full mr-1.5 text-xs font-bold`}>
              {selectedForBulk.size}
            </span>
            Selected
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                const sel = subTrials.filter((t) => selectedForBulk.has(t.ID));
                checkDownloadReport('exportMasterCSV', activeProject, sel);
              }}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-xs flex items-center gap-1.5 transition active:scale-95 touch-manipulation"
            >
              <FileText className="w-3.5 h-3.5" /> Export CSV
            </button>
            <button
              onClick={handleBulkDeleteSubTrials}
              className="px-3 py-1.5 rounded-xl bg-rose-950/80 hover:bg-rose-900 text-rose-300 border border-rose-800/80 font-semibold text-xs flex items-center gap-1.5 transition active:scale-95 touch-manipulation"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-400" /> Delete
            </button>
            <button
              onClick={onClearBulk}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition ml-0.5"
              title="Clear selection"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
