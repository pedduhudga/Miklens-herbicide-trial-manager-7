import React from 'react';
import { Camera, Plus, Sparkles, X } from 'lucide-react';
import Modal from '../Modal.jsx';

export default function LargeScaleVisitModal({
  isOpen,
  onClose,
  activeCategory,
  config,
  editingVisitIdx,
  fetchVisitWeather,
  handleAnalyzePhoto,
  handleImageUpload,
  handleSaveVisit,
  loading,
  setIsCameraOpen,
  visitForm,
  setVisitForm,
  theme,
}) {
  if (!isOpen) return null;
  const isVisitModalOpen = isOpen;
  const setIsVisitModalOpen = (v) => { if (!v) onClose(); };
  return (
      <Modal isOpen={isVisitModalOpen} onClose={() => setIsVisitModalOpen(false)} title={editingVisitIdx !== null ? "Edit DAA Observation log" : "Log DAA Observation log"}>
        <form onSubmit={handleSaveVisit} className="space-y-4 font-sans text-xs max-h-[80vh] overflow-y-auto pr-1">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-slate-600 font-bold mb-1">Days After Treatment (DAA)</label>
              <input
                type="number"
                required
                placeholder="e.g. 14"
                value={visitForm.daa}
                onChange={e => setVisitForm(p => ({ ...p, daa: e.target.value }))}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-600 font-bold mb-1">Assessment Date</label>
              <input
                type="date"
                required
                value={visitForm.date}
                onChange={e => setVisitForm(p => ({ ...p, date: e.target.value }))}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none"
              />
            </div>
          </div>

          {/* Dynamic Observation Fields */}
          <div className="grid grid-cols-2 gap-4">
            {config.observationFields?.map(field => {
              if (field.key === 'weedDetails') return null;
              return (
                <div key={field.key}>
                  <label className="block text-slate-600 font-bold mb-1">{field.label}</label>
                  <input
                    type="number"
                    min={field.min !== undefined ? field.min : undefined}
                    max={field.max !== undefined ? field.max : undefined}
                    step="0.1"
                    placeholder="e.g. 10"
                    value={visitForm[field.key] ?? ''}
                    onChange={e => setVisitForm(p => ({ ...p, [field.key]: e.target.value }))}
                    className="w-full px-3 py-2 border rounded-lg focus:outline-none"
                  />
                </div>
              );
            })}
            <div>
              <label className="block text-slate-600 font-bold mb-1">Visit Weather Parameters</label>
              <button
                type="button"
                onClick={fetchVisitWeather}
                className="w-full py-2 bg-slate-100 hover:bg-slate-200 border rounded-lg font-bold"
              >
                Sync Weather API
              </button>
            </div>
          </div>

          {/* Visit Weather Preview/Input */}
          <div className="grid grid-cols-4 gap-2 bg-slate-50 p-2.5 rounded-xl border">
            <div>
              <label className="text-[9px] text-slate-500">Temp (°C)</label>
              <input
                type="text"
                value={visitForm.weatherTemp}
                onChange={e => setVisitForm(p => ({ ...p, weatherTemp: e.target.value }))}
                className="w-full px-2 py-1 bg-white border rounded"
              />
            </div>
            <div>
              <label className="text-[9px] text-slate-500">Hum (%)</label>
              <input
                type="text"
                value={visitForm.weatherHumidity}
                onChange={e => setVisitForm(p => ({ ...p, weatherHumidity: e.target.value }))}
                className="w-full px-2 py-1 bg-white border rounded"
              />
            </div>
            <div>
              <label className="text-[9px] text-slate-500">Wind (km/h)</label>
              <input
                type="text"
                value={visitForm.weatherWind}
                onChange={e => setVisitForm(p => ({ ...p, weatherWind: e.target.value }))}
                className="w-full px-2 py-1 bg-white border rounded"
              />
            </div>
            <div>
              <label className="text-[9px] text-slate-500">Rain (mm)</label>
              <input
                type="text"
                value={visitForm.weatherRain}
                onChange={e => setVisitForm(p => ({ ...p, weatherRain: e.target.value }))}
                className="w-full px-2 py-1 bg-white border rounded"
              />
            </div>
          </div>

          {/* Photo Capture Section */}
          <div className="space-y-2">
            <span className="font-bold text-slate-700 text-[10px] uppercase block">Field Spot Photo</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsCameraOpen(true)}
                className="flex-1 py-2.5 border rounded-xl flex items-center justify-center gap-1.5 hover:bg-slate-50 text-xs font-bold text-slate-700"
              >
                <Camera className={`w-4 h-4 ${theme.text}`} /> Snap from Camera
              </button>

              <label className="flex-1 py-2.5 border rounded-xl flex items-center justify-center gap-1.5 hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer text-center">
                <Plus className={`w-4 h-4 ${theme.text}`} /> Choose File
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="hidden"
                />
              </label>
            </div>

            {visitForm.photoUrl && (
              <div className="relative rounded-xl overflow-hidden max-h-48 border bg-black">
                <img src={visitForm.photoUrl} alt="Field Observation" className="w-full h-full object-cover" />
                <button
                  type="button"
                  onClick={() => setVisitForm(prev => ({ ...prev, photoUrl: '' }))}
                  className="absolute top-2 right-2 bg-black/60 text-white rounded-full p-1"
                >
                  <X className="w-4.5 h-4.5" />
                </button>
                <button
                  type="button"
                  onClick={handleAnalyzePhoto}
                  disabled={loading}
                  className="absolute bottom-2 left-2 right-2 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 shadow-md"
                >
                  <Sparkles className="w-4 h-4" /> {loading ? 'Analyzing...' : (activeCategory === 'herbicide' ? 'Run AI Weed Identification' : `Run AI ${config.targetLabel} Identification`)}
                </button>
              </div>
            )}
          </div>

          {/* Weed Details list */}
          <div>
            <div className="flex justify-between items-center mb-1.5">
              <label className="text-slate-600 font-bold">{activeCategory === 'herbicide' ? 'Weed Observations list' : `${config.targetLabel} Observations list`}</label>
              <button
                type="button"
                onClick={() => {
                  setVisitForm(prev => ({
                    ...prev,
                    weedDetails: [...(prev.weedDetails || []), { species: '', cover: '', status: 'Active' }]
                  }));
                }}
                className={`text-[10px] ${theme.textDark} font-bold flex items-center gap-0.5`}
              >
                <Plus className="w-3.5 h-3.5" /> Add {activeCategory === 'herbicide' ? 'Weed' : config.targetLabel}
              </button>
            </div>

            <div className="space-y-2">
              {(visitForm.weedDetails || []).map((weed, idx) => (
                <div key={idx} className="flex gap-2 items-center bg-slate-50 p-2 rounded-lg border">
                  <input
                    type="text"
                    placeholder={activeCategory === 'herbicide' ? 'Weed species (Scientific/Common)' : `${config.targetLabel} (Scientific/Common)`}
                    value={weed.species}
                    onChange={e => {
                      const updated = [...visitForm.weedDetails];
                      updated[idx].species = e.target.value;
                      setVisitForm(prev => ({ ...prev, weedDetails: updated }));
                    }}
                    className="flex-1 px-2.5 py-1.5 bg-white border rounded text-xs"
                  />
                  <input
                    type="number"
                    placeholder={config.primaryMetric.unit ? `Value (${config.primaryMetric.unit})` : 'Value'}
                    value={weed.cover}
                    onChange={e => {
                      const updated = [...visitForm.weedDetails];
                      updated[idx].cover = Number(e.target.value);
                      setVisitForm(prev => ({ ...prev, weedDetails: updated }));
                    }}
                    className="w-16 px-2.5 py-1.5 bg-white border rounded text-xs"
                  />
                  <select
                    value={weed.status}
                    onChange={e => {
                      const updated = [...visitForm.weedDetails];
                      updated[idx].status = e.target.value;
                      setVisitForm(prev => ({ ...prev, weedDetails: updated }));
                    }}
                    className="w-24 px-1 py-1.5 bg-white border rounded text-[11px]"
                  >
                    <option value="Active">Active</option>
                    <option value="Slight Injury">Slight Injury</option>
                    <option value="Moderate Injury">Mod Injury</option>
                    <option value="Severe Injury">Sev Injury</option>
                    <option value="Dead/Desiccated">Dead</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const updated = visitForm.weedDetails.filter((_, i) => i !== idx);
                      setVisitForm(prev => ({ ...prev, weedDetails: updated }));
                    }}
                    className="text-red-500 hover:text-red-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-slate-600 font-bold mb-1">Notes</label>
            <textarea
              placeholder="Visit logs notes..."
              value={visitForm.notes}
              onChange={e => setVisitForm(p => ({ ...p, notes: e.target.value }))}
              className="w-full px-3 py-2 border rounded-lg focus:outline-none h-16 text-xs"
            />
          </div>

          <button
            type="submit"
            className={`w-full py-2.5 bg-emerald-700 text-white font-bold rounded-lg ${theme.hoverBg} transition`}
          >
            Save DAA Visit Log
          </button>
        </form>
      </Modal>
  );
}
