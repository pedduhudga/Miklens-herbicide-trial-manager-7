import React from 'react';
import { Loader2, MapPin } from 'lucide-react';
import Modal from '../Modal.jsx';
import { toDatetimeLocal } from '../../utils/dateUtils.js';

export default function ProjectFormModal({
  isOpen,
  onClose,
  activeCategory,
  config,
  editingProject,
  formData,
  setFormData,
  handleAutofetchLocationAndWeather,
  handleSave,
  isFetchingGeo,
  INPUT,
  theme,
}) {
  if (!isOpen) return null;
  const isModalOpen = isOpen;
  const setIsModalOpen = (v) => { if (!v) onClose(); };
  return (
      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title={editingProject ? "Edit Trial Project" : "New Trial Project"}>
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">Project Name *</label>
            <input required value={formData.Name} onChange={e => setFormData(v => ({ ...v, Name: e.target.value }))} className={INPUT} placeholder="e.g., Inhouse Pot Screening - Formulation Efficacy" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="block text-sm font-semibold text-slate-700">Location / Bench</label>
                <button
                  type="button"
                  onClick={handleAutofetchLocationAndWeather}
                  disabled={isFetchingGeo}
                  className={`text-xs ${theme.text} hover:${theme.textDark} font-medium flex items-center gap-1 disabled:opacity-50`}
                >
                  {isFetchingGeo ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" /> Fetching...
                    </>
                  ) : (
                    <>
                      <MapPin className="w-3 h-3" /> Auto-fetch
                    </>
                  )}
                </button>
              </div>
              <input value={formData.Location} onChange={e => setFormData(v => ({ ...v, Location: e.target.value }))} className={INPUT} placeholder="e.g. Greenhouse Bay 2, Bench 4 or North Field" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Crop</label>
              <input value={formData.Crop} onChange={e => setFormData(v => ({ ...v, Crop: e.target.value }))} className={INPUT} placeholder="e.g., Corn" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Investigator</label>
              <input value={formData.Investigator} onChange={e => setFormData(v => ({ ...v, Investigator: e.target.value }))} className={INPUT} placeholder="Lead researcher name" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Start Date</label>
              <input type="datetime-local" value={toDatetimeLocal(formData.StartDate)} onChange={e => setFormData(v => ({ ...v, StartDate: e.target.value }))} className={INPUT} />
            </div>
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">Target {config.targetLabel}</label>
            <input value={formData.TargetWeed} onChange={e => setFormData(v => ({ ...v, TargetWeed: e.target.value }))} className={INPUT} placeholder={`e.g. Target ${config.targetLabel}`} />
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">Primary Metric</label>
            <select value={formData.Metric} onChange={e => setFormData(v => ({ ...v, Metric: e.target.value }))} className={INPUT}>
              {activeCategory === 'herbicide' && (
                <>
                  <option value="Weed Control Efficiency">Weed Control Efficiency (%)</option>
                  <option value="Crop Injury">Crop Injury / Phytotoxicity (%)</option>
                  <option value="Yield (g/pot)">Yield (g/pot - Pot Trial)</option>
                  <option value="Yield (g/plant)">Yield (g/plant - Plant Harvest)</option>
                  <option value="Yield">Yield (kg/ha - Field)</option>
                  <option value="Biomass Reduction">Biomass Reduction (%)</option>
                </>
              )}
              {activeCategory === 'fungicide' && (
                <>
                  <option value="Disease Control Efficiency">Disease Control Efficiency (%)</option>
                  <option value="Crop Injury">Crop Injury / Phytotoxicity (%)</option>
                  <option value="Yield (g/pot)">Yield (g/pot - Pot Trial)</option>
                  <option value="Yield (g/plant)">Yield (g/plant - Plant Harvest)</option>
                  <option value="Yield">Yield (kg/ha - Field)</option>
                  <option value="Green Leaf Area">Green Leaf Area (%)</option>
                </>
              )}
              {activeCategory === 'pesticide' && (
                <>
                  <option value="Pest Reduction Efficiency">Pest Reduction Efficiency (%)</option>
                  <option value="Crop Injury">Crop Injury / Phytotoxicity (%)</option>
                  <option value="Yield (g/pot)">Yield (g/pot - Pot Trial)</option>
                  <option value="Yield (g/plant)">Yield (g/plant - Plant Harvest)</option>
                  <option value="Yield">Yield (kg/ha - Field)</option>
                  <option value="Damage Rating">Damage Rating (0-9)</option>
                </>
              )}
              {activeCategory === 'nutrition' && (
                <>
                  <option value="Yield Improvement">Yield Improvement (%)</option>
                  <option value="Yield (g/pot)">Yield (g/pot - Pot Trial)</option>
                  <option value="Yield (g/plant)">Yield (g/plant - Plant Harvest)</option>
                  <option value="Chlorophyll Index">Chlorophyll Index (SPAD)</option>
                  <option value="Biomass Weight">Biomass Weight (g/m² or g/pot)</option>
                  <option value="Plant Height">Plant Height (cm)</option>
                </>
              )}
              {activeCategory === 'biostimulant' && (
                <>
                  <option value="Growth Enhancement Index">Growth Enhancement Index</option>
                  <option value="Yield (g/pot)">Yield (g/pot - Pot Trial)</option>
                  <option value="Yield (g/plant)">Yield (g/plant - Plant Harvest)</option>
                  <option value="Root Biomass">Root Biomass (g)</option>
                  <option value="Shoot Biomass">Shoot Biomass (g)</option>
                  <option value="Chlorophyll Index">Chlorophyll Index (SPAD)</option>
                </>
              )}
            </select>
          </div>
          <div className="pt-4 flex justify-end gap-3 border-t">
            <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg text-sm font-medium">Cancel</button>
            <button type="submit" style={{ backgroundColor: config.color.hex }} className="text-white px-5 py-2 rounded-lg text-sm font-bold hover:opacity-90">
              {editingProject ? "Save Changes" : "Create Project"}
            </button>
          </div>
        </form>
      </Modal>
  );
}
