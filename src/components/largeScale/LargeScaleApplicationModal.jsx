import React from 'react';
import { Loader2, MapPin, Sparkles } from 'lucide-react';
import Modal from '../Modal.jsx';
import SprayWeatherRiskBadge from '../SprayWeatherRiskBadge.jsx';
import { INPUT_CATEGORIES, DOSAGE_UNITS, APPLICATION_METHODS, CATEGORY_INPUT_PRESETS } from '../../utils/agronomicInputs.js';

export default function LargeScaleApplicationModal({
  isOpen,
  onClose,
  activeCategory,
  activeSubTrial,
  appForm,
  setAppForm,
  editingAppIdx,
  handleFetchAppWeather,
  handleSaveApp,
  isFetchingAppWeather,
}) {
  if (!isOpen) return null;
  const isAppModalOpen = isOpen;
  const setIsAppModalOpen = (v) => { if (!v) onClose(); };
  return (
      <Modal
        isOpen={isAppModalOpen}
        onClose={() => setIsAppModalOpen(false)}
        title={editingAppIdx !== null ? 'Edit Application Entry' : 'Log Treatment Application'}
      >
        <form onSubmit={handleSaveApp} className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
          {/* Quick Presets */}
          {editingAppIdx === null && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div className="text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                Quick Field Presets ({activeCategory.toUpperCase()})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(CATEGORY_INPUT_PRESETS[activeCategory] || CATEGORY_INPUT_PRESETS['nutrition']).map((preset, pIdx) => (
                  <button
                    key={pIdx}
                    type="button"
                    onClick={() => {
                      setAppForm(prev => ({
                        ...prev,
                        inputType: preset.inputType || prev.inputType,
                        productName: preset.productName || prev.productName,
                        activeIngredient: preset.activeIngredient || prev.activeIngredient,
                        dosage: preset.dosage || prev.dosage,
                        dosageUnit: preset.dosageUnit || prev.dosageUnit,
                        method: preset.method || prev.method,
                        targetPurpose: preset.targetPurpose || prev.targetPurpose,
                        cropStage: preset.cropStage || prev.cropStage,
                        notes: preset.notes ? (prev.notes ? `${prev.notes} | ${preset.notes}` : preset.notes) : prev.notes
                      }));
                    }}
                    className="text-[11px] px-2 py-1 rounded-md bg-white border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50 text-slate-700 font-medium transition"
                  >
                    {preset.productName} ({preset.dosage} {preset.dosageUnit})
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Input Category *</label>
              <select
                value={appForm.inputType || 'fertilizer'}
                onChange={e => setAppForm({ ...appForm, inputType: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              >
                {INPUT_CATEGORIES.map(cat => (
                  <option key={cat.value} value={cat.value}>{cat.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Application Code/Name *</label>
              <input
                type="text"
                required
                value={appForm.code}
                onChange={e => setAppForm({ ...appForm, code: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                placeholder="e.g. App A"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Product / Chemical Name *</label>
              <input
                type="text"
                required
                value={appForm.productName || ''}
                onChange={e => setAppForm({ ...appForm, productName: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                placeholder="e.g. NPK 10-26-26 or Azoxystrobin"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Active Ingredient / Composition</label>
              <input
                type="text"
                value={appForm.activeIngredient || ''}
                onChange={e => setAppForm({ ...appForm, activeIngredient: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                placeholder="e.g. 10% N, 26% P2O5, 26% K2O"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Date & Time *</label>
              <input
                type="datetime-local"
                required
                value={appForm.date}
                onChange={e => setAppForm({ ...appForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Dosage / Rate *</label>
              <input
                type="text"
                required
                value={appForm.dosage}
                onChange={e => setAppForm({ ...appForm, dosage: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                placeholder="e.g. 100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Dosage Unit *</label>
              <select
                value={appForm.dosageUnit || 'L/ha'}
                onChange={e => setAppForm({ ...appForm, dosageUnit: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              >
                {DOSAGE_UNITS.map(u => (
                  <option key={u.value} value={u.value}>{u.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Application Method</label>
              <select
                value={appForm.method}
                onChange={e => setAppForm({ ...appForm, method: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              >
                {APPLICATION_METHODS.map(m => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Target Purpose / Disease</label>
              <input
                type="text"
                value={appForm.targetPurpose || ''}
                onChange={e => setAppForm({ ...appForm, targetPurpose: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                placeholder="e.g. Downy mildew prophylactic, Basal nutrition"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Crop Growth Stage (BBCH)</label>
              <input
                type="text"
                value={appForm.cropStage}
                onChange={e => setAppForm({ ...appForm, cropStage: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                placeholder="e.g. BBCH 12"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Target / Pest Growth Stage</label>
              <input
                type="text"
                value={appForm.targetStage}
                onChange={e => setAppForm({ ...appForm, targetStage: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                placeholder="e.g. 10 cm height / 2nd instar"
              />
            </div>
          </div>

          {/* Tank Mix & Adjuvant */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Adjuvant</label>
              <input
                type="text"
                value={appForm.adjuvant}
                onChange={e => setAppForm({ ...appForm, adjuvant: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                placeholder="e.g. Silwet 0.05%, Hasten 0.5 L/ha"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Tank Mix Partners</label>
              <input
                type="text"
                value={appForm.tankMix}
                onChange={e => setAppForm({ ...appForm, tankMix: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                placeholder="e.g. Partner chemicals..."
              />
            </div>
          </div>

          {/* Weather Details Box */}
          <div className="border rounded-xl p-3 bg-slate-50 space-y-3">
            <div className="flex justify-between items-center border-b pb-2">
              <span className="text-xs font-bold text-slate-700 uppercase">Weather Conditions at Application</span>
              <button
                type="button"
                onClick={handleFetchAppWeather}
                disabled={isFetchingAppWeather}
                className="text-xs text-emerald-600 hover:text-emerald-700 font-bold flex items-center gap-1 disabled:opacity-50"
              >
                {isFetchingAppWeather ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" /> Fetching...
                  </>
                ) : (
                  <>
                    <MapPin className="w-3 h-3" /> Auto-fetch weather
                  </>
                )}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-slate-500 font-semibold mb-1">Temp (°C)</label>
                <input
                  type="number"
                  step="0.1"
                  value={appForm.temp}
                  onChange={e => setAppForm({ ...appForm, temp: e.target.value })}
                  className="w-full px-2 py-1.5 border rounded-lg bg-white"
                  placeholder="25"
                />
              </div>
              <div>
                <label className="block text-slate-500 font-semibold mb-1">Humidity (%)</label>
                <input
                  type="number"
                  value={appForm.humidity}
                  onChange={e => setAppForm({ ...appForm, humidity: e.target.value })}
                  className="w-full px-2 py-1.5 border rounded-lg bg-white"
                  placeholder="60"
                />
              </div>
              <div>
                <label className="block text-slate-500 font-semibold mb-1">Wind (km/h)</label>
                <input
                  type="number"
                  step="0.1"
                  value={appForm.windspeed}
                  onChange={e => setAppForm({ ...appForm, windspeed: e.target.value })}
                  className="w-full px-2 py-1.5 border rounded-lg bg-white"
                  placeholder="10"
                />
              </div>
              <div>
                <label className="block text-slate-500 font-semibold mb-1">Rain within 2h?</label>
                <select
                  value={appForm.rain}
                  onChange={e => setAppForm({ ...appForm, rain: e.target.value })}
                  className="w-full px-2 py-1.5 border rounded-lg bg-white"
                >
                  <option value="No">No</option>
                  <option value="Yes">Yes</option>
                </select>
              </div>
            </div>
            <div className="mt-3">
              <SprayWeatherRiskBadge
                weather={{
                  temp: appForm.temp,
                  humidity: appForm.humidity,
                  wind: appForm.windspeed,
                  rain: appForm.rain
                }}
                formulation={activeSubTrial?.FormulationName || activeSubTrial?.FormulationID}
                activeCategory={activeSubTrial?.Category || state?.activeCategory}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Application Notes / Details</label>
            <textarea
              rows="3"
              value={appForm.notes}
              onChange={e => setAppForm({ ...appForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
              placeholder="Record any specific details such as nozzle type, pressure, spray volume, soil moisture, etc."
            />
          </div>

          <div className="pt-4 flex justify-end gap-3 border-t">
            <button
              type="button"
              onClick={() => setIsAppModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2 rounded-lg text-sm font-bold shadow-sm transition"
            >
              Save Application
            </button>
          </div>
        </form>
      </Modal>
  );
}
