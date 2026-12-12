import React from 'react';
import { createPortal } from 'react-dom';
import { Copy, X } from 'lucide-react';
import { findDuplicateTrial } from '../../utils/formulationDuplicateUtils.js';

export default function TrialDuplicateModal({
  duplicateModal,
  onClose,
  duplicateFormulation,
  setDuplicateFormulation,
  duplicateDate,
  setDuplicateDate,
  duplicateDosage,
  setDuplicateDosage,
  eligibleFormulations,
  formulations,
  trials,
  activeCategory,
  catConfig,
  handleDuplicateConfirm,
}) {
  if (!duplicateModal || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg text-slate-800 flex items-center gap-2">
            <Copy className="w-5 h-5 text-emerald-500" /> Duplicate Trial
          </h3>
          <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-500">
          Copying from: <span className="font-semibold text-slate-700">{duplicateModal.FormulationName}</span>
        </p>
        <div>
          <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Select Formulation for New Trial *</label>
          <select
            value={duplicateFormulation}
            onChange={(e) => setDuplicateFormulation(e.target.value)}
            className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
          >
            <option value="">— Select approved formulation —</option>
            {eligibleFormulations.map((f) => (
              <option key={f.ID} value={f.Name}>{f.Name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Date</label>
          <input
            type="datetime-local"
            value={duplicateDate}
            onChange={(e) => setDuplicateDate(e.target.value)}
            className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Dosage</label>
          <input
            type="text"
            value={duplicateDosage}
            onChange={(e) => setDuplicateDosage(e.target.value)}
            placeholder={`Leave blank to copy (${duplicateModal.Dosage || 'N/A'})`}
            className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
          />
        </div>
        {(() => {
          const proposedDosage = duplicateDosage.trim() !== '' ? duplicateDosage.trim() : (duplicateModal.Dosage || '');
          const formMatch = eligibleFormulations.find((f) => f.Name === duplicateFormulation) || formulations.find((f) => f.Name === duplicateFormulation);
          if (!formMatch) return null;
          const dupTrial = findDuplicateTrial(
            {
              formulationName: formMatch.Name,
              formulationId: formMatch.ID,
              dosage: proposedDosage,
              targetWeed: duplicateModal.WeedTarget || duplicateModal.WeedSpecies || duplicateModal.DiseaseTarget || duplicateModal.PestTarget || duplicateModal.NutrientType || duplicateModal.BiostimulantType || duplicateModal.Target || '',
            },
            trials,
            duplicateModal.Category || activeCategory || 'herbicide',
            duplicateModal.ID
          );
          if (!dupTrial) return null;
          return (
            <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 text-xs flex items-start gap-2">
              <span className="text-base leading-none">⚠️</span>
              <div>
                <span className="font-bold block">Duplicate Treatment Detected!</span>
                Trial #{dupTrial.ID} already tests <strong>{formMatch.Name}</strong> @ {proposedDosage || 'N/A'}. Consider testing a different dosage or target to avoid redundant plots.
              </div>
            </div>
          );
        })()}

        <p className="text-xs text-slate-400 bg-slate-50 rounded-lg p-2 border">
          Location, {activeCategory === 'herbicide' ? 'weed species' : (catConfig.targetLabel || 'target details').toLowerCase()} and other settings will be copied. Photos, observations and results will be cleared.
        </p>
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border text-slate-600 hover:bg-slate-50">
            Cancel
          </button>
          <button
            onClick={handleDuplicateConfirm}
            disabled={!duplicateFormulation.trim()}
            className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            Duplicate
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
