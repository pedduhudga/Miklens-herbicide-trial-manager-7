import React from 'react';
import { createPortal } from 'react-dom';
import { Edit, X } from 'lucide-react';
import { toDatetimeLocal } from '../../utils/dateUtils.js';
import { toastService } from '../../services/toastService.js';

export default function TrialBulkEditModal({
  isOpen,
  onClose,
  selectedForBulk,
  bulkEditForm,
  setBulkEditForm,
  isViewer,
  state,
  getAppState,
  updateState,
  updateTrial,
  clearBulk,
}) {
  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg text-slate-800 flex items-center gap-2">
            <Edit className="w-5 h-5 text-amber-500" />
            Bulk Edit <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full text-sm">{selectedForBulk.size} trials</span>
          </h3>
          <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-500 bg-slate-50 rounded-lg p-2 border">
          Leave any field blank to keep existing values unchanged.
        </p>
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Treatment / Formulation Name</label>
            <input
              type="text"
              value={bulkEditForm.FormulationName || ''}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, FormulationName: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="Leave blank to keep existing"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Control Role</label>
            <select
              value={bulkEditForm.IsControl ?? ''}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, IsControl: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              <option value="">-- No Change --</option>
              <option value="true">Untreated Control</option>
              <option value="false">Experimental Treatment</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Investigator Name</label>
            <input
              type="text"
              value={bulkEditForm.InvestigatorName}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, InvestigatorName: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="Leave blank to keep existing"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Location</label>
            <input
              type="text"
              value={bulkEditForm.Location}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, Location: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="Leave blank to keep existing"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Date</label>
            <input
              type="datetime-local"
              value={toDatetimeLocal(bulkEditForm.Date)}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, Date: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Dosage</label>
            <input
              type="text"
              value={bulkEditForm.Dosage}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, Dosage: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="Leave blank to keep existing"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Result</label>
            <select
              value={bulkEditForm.Result}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, Result: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              <option value="">-- No Change --</option>
              {['Excellent', 'Good', 'Fair', 'Poor', 'Control'].map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Replication / Block</label>
            <input
              type="text"
              value={bulkEditForm.Replication}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, Replication: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="Leave blank to keep existing"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Trial Design</label>
            <select
              value={bulkEditForm.TrialDesign}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, TrialDesign: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              <option value="">-- No Change --</option>
              {['RCBD', 'Split-Plot', 'Factorial', 'Lattice', 'PotTrial', 'Strip-Plot'].map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Main Factor / Factor A</label>
            <input
              type="text"
              value={bulkEditForm.MainFactor}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, MainFactor: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="Leave blank to keep existing"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Sub Factor / Factor B</label>
            <input
              type="text"
              value={bulkEditForm.SubFactor}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, SubFactor: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="Leave blank to keep existing"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Append to Notes</label>
            <textarea
              rows={2}
              value={bulkEditForm.Notes}
              onChange={(e) => setBulkEditForm((p) => ({ ...p, Notes: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="Text will be appended to existing notes"
            />
          </div>
        </div>
        <div className="flex justify-end gap-3 pt-2 border-t">
          <button onClick={onClose} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">
            Cancel
          </button>
          <button
            onClick={async () => {
              if (isViewer) {
                toastService.show({ msg: 'Viewer role cannot modify or bulk edit trials.', type: 'error' });
                return;
              }
              const updates = {};
              if (bulkEditForm.FormulationName?.trim()) updates.FormulationName = bulkEditForm.FormulationName.trim();
              if (bulkEditForm.IsControl === 'true') {
                updates.IsControl = true;
                updates.FormulationID = '';
              } else if (bulkEditForm.IsControl === 'false') {
                updates.IsControl = false;
              }
              if (bulkEditForm.InvestigatorName.trim()) updates.InvestigatorName = bulkEditForm.InvestigatorName.trim();
              if (bulkEditForm.Location.trim()) updates.Location = bulkEditForm.Location.trim();
              if (bulkEditForm.Result) updates.Result = bulkEditForm.Result;
              if (bulkEditForm.Date) updates.Date = bulkEditForm.Date;
              if (bulkEditForm.Dosage.trim()) updates.Dosage = bulkEditForm.Dosage.trim();
              if (bulkEditForm.Replication.trim()) updates.Replication = bulkEditForm.Replication.trim();
              if (bulkEditForm.TrialDesign) updates.TrialDesign = bulkEditForm.TrialDesign;
              if (bulkEditForm.MainFactor.trim()) updates.MainFactor = bulkEditForm.MainFactor.trim();
              if (bulkEditForm.SubFactor.trim()) updates.SubFactor = bulkEditForm.SubFactor.trim();
              const ids = Array.from(selectedForBulk);
              const existingTrials = getAppState().trials || state.trials || [];
              const candidates = existingTrials.map((t) => {
                if (!ids.includes(t.ID)) return t;
                const n = { ...t, ...updates };
                if (bulkEditForm.Notes.trim()) n.Notes = n.Notes ? `${n.Notes}\n${bulkEditForm.Notes.trim()}` : bulkEditForm.Notes.trim();
                return n;
              });
              const failedIds = new Set();
              let successCount = 0;
              for (const t of candidates.filter((item) => ids.includes(item.ID))) {
                try {
                  await updateTrial(t, getAppState);
                  successCount += 1;
                } catch {
                  failedIds.add(t.ID);
                }
              }
              const finalTrials = existingTrials.map((t) => {
                if (!ids.includes(t.ID) || failedIds.has(t.ID)) return t;
                return candidates.find((c) => c.ID === t.ID) || t;
              });
              updateState({ trials: finalTrials });
              if (failedIds.size > 0) {
                toastService.show({
                  msg: `${successCount} trial${successCount === 1 ? '' : 's'} updated; ${failedIds.size} failed to save`,
                  type: successCount > 0 ? 'warning' : 'error',
                });
                return;
              }
              setBulkEditForm({ FormulationName: '', IsControl: '', InvestigatorName: '', Location: '', Result: '', Notes: '', Date: '', Dosage: '', Replication: '', TrialDesign: '', MainFactor: '', SubFactor: '' });
              onClose();
              clearBulk();
              toastService.show({ msg: `${successCount} trials updated`, type: 'success' });
            }}
            className="btn-primary px-5 py-2 rounded-lg text-sm font-semibold"
          >
            Apply to {selectedForBulk.size} Trials
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
