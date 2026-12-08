import React from 'react';
import Modal from '../Modal.jsx';
import { HARVEST_YIELD_UNITS, CULL_REASONS } from '../../utils/harvestUtils.js';

export default function LargeScaleHarvestModal({
  isOpen,
  onClose,
  editingPickingIdx,
  handleSavePicking,
  harvestForm,
  pickingForm,
  setPickingForm,
}) {
  if (!isOpen) return null;
  const isPickingModalOpen = isOpen;
  const setIsPickingModalOpen = (v) => { if (!v) onClose(); };
  return (
      <Modal
        isOpen={isPickingModalOpen}
        onClose={() => setIsPickingModalOpen(false)}
        title={editingPickingIdx !== null ? `Edit Harvest Picking #${pickingForm.pickingNumber || (editingPickingIdx + 1)}` : `Record Harvest Picking #${pickingForm.pickingNumber || ((harvestForm.pickings || []).length + 1)}`}
      >
        <form onSubmit={handleSavePicking} className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Picking Number *</label>
              <input
                type="number"
                min="1"
                required
                value={pickingForm.pickingNumber}
                onChange={e => setPickingForm({ ...pickingForm, pickingNumber: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                placeholder="1"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Harvest Date *</label>
              <input
                type="date"
                required
                value={pickingForm.harvestDate}
                onChange={e => setPickingForm({ ...pickingForm, harvestDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Yield Unit</label>
              <select
                value={pickingForm.yieldUnit || 'g/plant'}
                onChange={e => setPickingForm({ ...pickingForm, yieldUnit: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              >
                {HARVEST_YIELD_UNITS.map(u => (
                  <option key={u.value} value={u.value}>{u.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Marketable Yield *</label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="e.g. 850"
                value={pickingForm.actualMarketableWeight}
                onChange={e => setPickingForm({ ...pickingForm, actualMarketableWeight: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white font-semibold"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Unmarketable / Culls</label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="e.g. 90"
                value={pickingForm.actualUnmarketableWeight}
                onChange={e => setPickingForm({ ...pickingForm, actualUnmarketableWeight: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Cull Reason</label>
              <select
                value={pickingForm.cullReason || 'None / Normal'}
                onChange={e => setPickingForm({ ...pickingForm, cullReason: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              >
                {CULL_REASONS.map(r => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Fruit / Pod Count</label>
              <input
                type="number"
                min="0"
                placeholder="e.g. 35"
                value={pickingForm.actualFruitCount}
                onChange={e => setPickingForm({ ...pickingForm, actualFruitCount: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Moisture %</label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                placeholder="e.g. 14.5"
                value={pickingForm.moisturePct || ''}
                onChange={e => setPickingForm({ ...pickingForm, moisturePct: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Brix Score (°Bx)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                placeholder="e.g. 12.0"
                value={pickingForm.brixScore || ''}
                onChange={e => setPickingForm({ ...pickingForm, brixScore: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Harvest Notes / Remarks</label>
            <textarea
              rows="3"
              value={pickingForm.notes}
              onChange={e => setPickingForm({ ...pickingForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              placeholder="Fruit sizing, quality grading, color, blemish notes for this picking..."
            />
          </div>

          <div className="pt-4 flex justify-end gap-3 border-t">
            <button
              type="button"
              onClick={() => setIsPickingModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2 rounded-lg text-sm font-bold shadow-sm transition"
            >
              Save Harvest Picking
            </button>
          </div>
        </form>
      </Modal>
  );
}
