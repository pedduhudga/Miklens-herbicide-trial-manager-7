import React from 'react';
import { Loader2, MapPin, Save } from 'lucide-react';
import Modal from '../Modal.jsx';
import { getCategoryConfig } from '../../utils/categoryConfig.js';

export default function ProjectProtocolModal({
  isOpen,
  onClose,
  activeCategory,
  activeProject,
  config,
  handleAutofetchLocationAndWeatherForProtocol,
  isFetchingGeoProtocol,
  protocolForm,
  setProtocolForm,
  saveProtocolSettings,
  INPUT,
  theme,
}) {
  if (!isOpen) return null;
  const isProtocolModalOpen = isOpen;
  const setIsProtocolModalOpen = (v) => { if (!v) onClose(); };
  return (
      <Modal isOpen={isProtocolModalOpen} onClose={() => setIsProtocolModalOpen(false)} title="Protocol Settings">
        <form onSubmit={(e) => { e.preventDefault(); saveProtocolSettings(); }} className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Project Name *</label>
              <input required value={protocolForm.Name} onChange={e => setProtocolForm(v => ({ ...v, Name: e.target.value }))} className={INPUT} placeholder="e.g., Study Name" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Investigator</label>
              <input value={protocolForm.Investigator} onChange={e => setProtocolForm(v => ({ ...v, Investigator: e.target.value }))} className={INPUT} placeholder="Lead researcher" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="block text-sm font-semibold text-slate-700">Location</label>
                <button
                  type="button"
                  onClick={handleAutofetchLocationAndWeatherForProtocol}
                  disabled={isFetchingGeoProtocol}
                  className={`text-xs ${theme.text} hover:${theme.textDark} font-medium flex items-center gap-1 disabled:opacity-50`}
                >
                  {isFetchingGeoProtocol ? (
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
              <input value={protocolForm.Location} onChange={e => setProtocolForm(v => ({ ...v, Location: e.target.value }))} className={INPUT} placeholder="e.g., North Field" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Target {getCategoryConfig(activeProject?.Category || activeCategory).targetLabel}</label>
              <input value={protocolForm.TargetWeed} onChange={e => setProtocolForm(v => ({ ...v, TargetWeed: e.target.value }))} className={INPUT} placeholder={`e.g., Target ${getCategoryConfig(activeProject?.Category || activeCategory).targetLabel}`} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Crop</label>
              <input value={protocolForm.Crop} onChange={e => setProtocolForm(v => ({ ...v, Crop: e.target.value }))} className={INPUT} placeholder="e.g., Rice (Oryza sativa)" />
            </div>
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">Primary Metric</label>
            <select value={protocolForm.Metric} onChange={e => setProtocolForm(v => ({ ...v, Metric: e.target.value }))} className={INPUT}>
              {(activeProject?.Category || activeCategory) === 'herbicide' && (
                <>
                  <option value="Weed Control Efficiency">Weed Control Efficiency (%)</option>
                  <option value="Crop Injury">Crop Injury / Phytotoxicity (%)</option>
                  <option value="Yield">Yield (kg/ha)</option>
                  <option value="Biomass Reduction">Biomass Reduction (%)</option>
                </>
              )}
              {(activeProject?.Category || activeCategory) === 'fungicide' && (
                <>
                  <option value="Disease Control Efficiency">Disease Control Efficiency (%)</option>
                  <option value="Crop Injury">Crop Injury / Phytotoxicity (%)</option>
                  <option value="Yield">Yield (kg/ha)</option>
                  <option value="Green Leaf Area">Green Leaf Area (%)</option>
                </>
              )}
              {(activeProject?.Category || activeCategory) === 'pesticide' && (
                <>
                  <option value="Pest Reduction Efficiency">Pest Reduction Efficiency (%)</option>
                  <option value="Crop Injury">Crop Injury / Phytotoxicity (%)</option>
                  <option value="Yield">Yield (kg/ha)</option>
                  <option value="Damage Rating">Damage Rating (0-9)</option>
                </>
              )}
              {(activeProject?.Category || activeCategory) === 'nutrition' && (
                <>
                  <option value="Yield Improvement">Yield Improvement (%)</option>
                  <option value="Chlorophyll Index">Chlorophyll Index (SPAD)</option>
                  <option value="Biomass Weight">Biomass Weight (g/m²)</option>
                  <option value="Plant Height">Plant Height (cm)</option>
                </>
              )}
              {(activeProject?.Category || activeCategory) === 'biostimulant' && (
                <>
                  <option value="Growth Enhancement Index">Growth Enhancement Index</option>
                  <option value="Root Biomass">Root Biomass (g)</option>
                  <option value="Shoot Biomass">Shoot Biomass (g)</option>
                  <option value="Chlorophyll Index">Chlorophyll Index (SPAD)</option>
                </>
              )}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Application Timing</label>
              <select value={protocolForm.ApplicationTiming} onChange={e => setProtocolForm(v => ({ ...v, ApplicationTiming: e.target.value }))} className={INPUT}>
                <option value="">Select timing...</option>
                {config.applicationTimings?.map(t => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Spray Volume (L/ha)</label>
              <input type="number" min="0" step="10" value={protocolForm.SprayVolume} onChange={e => setProtocolForm(v => ({ ...v, SprayVolume: e.target.value }))} className={INPUT} placeholder="e.g., 200" />
            </div>
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">Protocol Notes</label>
            <textarea rows={4} value={protocolForm.Notes} onChange={e => setProtocolForm(v => ({ ...v, Notes: e.target.value }))} className={`${INPUT} resize-y`} placeholder="Additional protocol details, application methods, timing constraints..." />
          </div>
          <div className="pt-4 flex justify-end gap-3 border-t">
            <button type="button" onClick={() => setIsProtocolModalOpen(false)} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg text-sm font-medium">Cancel</button>
            <button type="submit" className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded-lg text-sm font-bold flex items-center gap-2">
              <Save className="w-4 h-4" /> Save Protocol Settings
            </button>
          </div>
        </form>
      </Modal>
  );
}
