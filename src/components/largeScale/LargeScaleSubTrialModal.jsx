import { useState, useMemo } from 'react';
import { useFormulations, useAppActions, useAuth as useAuthSlice } from '../../hooks/useAppState.jsx';
import { useAuth } from '../../hooks/useAuth.js';
import Modal from '../Modal.jsx';
import { EPPO_CODES, BBCH_STAGES } from '../../utils/eppoBBCHData.js';
import { getCategoryFormulationsForTrial } from '../../utils/formulationTrialUtils.js';
import { fetchWeather } from '../../services/weather.js';
import { toastService } from '../../services/toastService.js';

export default function LargeScaleSubTrialModal({
  isOpen,
  onClose,
  activeCategory,
  config,
  editingSubTrial,
  eppoSearchQuery,
  setEppoSearchQuery,
  showEppoDropdown,
  setShowEppoDropdown,
  gpsAccuracy,
  gpsFetching,
  handleGetGPS,
  handleSaveSubTrial,
  subTrialForm,
  setSubTrialForm,
  theme,
}) {
  const formulations = useFormulations();
  const authSlice = useAuthSlice();
  const { user } = useAuth();
  const { getAppState } = useAppActions();
  const [weatherLoading, setWeatherLoading] = useState(false);

  const sortedFormulations = useMemo(
    () => getCategoryFormulationsForTrial(formulations || [], activeCategory, Boolean(editingSubTrial), { user, auth: authSlice }),
    [formulations, activeCategory, editingSubTrial, user, authSlice]
  );

  const handleSyncWeather = async () => {
    const lat = parseFloat(subTrialForm.Lat);
    const lon = parseFloat(subTrialForm.Lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      toastService.show({ msg: 'Capture or enter GPS coordinates first to fetch weather.', type: 'warning' });
      return;
    }
    setWeatherLoading(true);
    try {
      const w = await fetchWeather(lat, lon, subTrialForm.Date || null, getAppState);
      if (w) {
        setSubTrialForm(p => ({
          ...p,
          Temperature: w.temp !== undefined ? String(w.temp) : p.Temperature,
          Humidity: w.humidity !== undefined ? String(w.humidity) : p.Humidity,
          Windspeed: (w.wind ?? w.windspeed) !== undefined ? String(w.wind ?? w.windspeed) : p.Windspeed,
          Rain: w.rain !== undefined ? String(w.rain) : p.Rain,
        }));
        toastService.show({ msg: 'Weather synced successfully!', type: 'success' });
      }
    } catch (err) {
      toastService.show({ msg: 'Failed to sync weather: ' + (err?.message || 'Error'), type: 'error' });
    } finally {
      setWeatherLoading(false);
    }
  };

  if (!isOpen) return null;
  const isSubTrialModalOpen = isOpen;
  const setIsSubTrialModalOpen = (v) => { if (!v) onClose(); };
  return (
      <Modal isOpen={isSubTrialModalOpen} onClose={() => setIsSubTrialModalOpen(false)} title={editingSubTrial ? "Edit Sub-Trial Spot" : "New Sub-Trial Spot"}>
        <form onSubmit={handleSaveSubTrial} className="space-y-4 font-sans text-xs max-h-[80vh] overflow-y-auto pr-1">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-slate-600 font-bold mb-1">Treatment Formulation</label>
              <select
                value={subTrialForm.FormulationName}
                onChange={e => {
                  const val = e.target.value;
                  const isCheck = val.toLowerCase().includes('check') || val.toLowerCase().includes('control');
                  setSubTrialForm(p => ({
                    ...p,
                    FormulationName: val,
                    IsControl: isCheck || p.IsControl
                  }));
                }}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none bg-white text-xs"
              >
                <option value="">-- Choose Formulation --</option>
                <option value="Untreated Check">Untreated Check (Control)</option>
                <option value="Commercial Standard Check">Commercial Standard Check</option>
                {sortedFormulations.map(f => <option key={f.ID} value={f.Name}>{f.Name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 font-bold mb-1">Dosage rate</label>
              <input
                type="text"
                placeholder="e.g. 1.5 L/ha"
                value={subTrialForm.Dosage}
                onChange={e => setSubTrialForm(p => ({ ...p, Dosage: e.target.value }))}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-600 font-bold mb-1">Plot Number</label>
              <input
                type="text"
                placeholder="e.g. 101"
                value={subTrialForm.PlotNumber}
                onChange={e => setSubTrialForm(p => ({ ...p, PlotNumber: e.target.value }))}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-600 font-bold mb-1">Timing</label>
              <select
                value={subTrialForm.ApplicationTiming}
                onChange={e => setSubTrialForm(p => ({ ...p, ApplicationTiming: e.target.value }))}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none bg-white text-xs"
              >
                <option value="">-- Choose Timing --</option>
                {activeCategory === 'herbicide' ? (
                  ['PRE', 'E-POST', 'POST', 'L-POST'].map(t => <option key={t} value={t}>{t}</option>)
                ) : (
                  config.applicationTimings.map(t => <option key={t.value} value={t.value}>{t.label}</option>)
                )}
              </select>
            </div>
          </div>

          {/* Coordinates Block */}
          <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
            <div className="flex justify-between items-center mb-2">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-slate-700 text-[10px] uppercase">GPS Coordinates</span>
                <span className="text-[9px] text-slate-400 font-normal">(Optional)</span>
              </div>
              <div className="flex items-center gap-1.5">
                {(subTrialForm.Lat || subTrialForm.Lon) && (
                  <button
                    type="button"
                    onClick={() => setSubTrialForm(p => ({ ...p, Lat: '', Lon: '' }))}
                    className="text-[9px] text-slate-400 hover:text-red-500 underline"
                  >
                    Clear GPS
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleGetGPS}
                  className={`text-[10px] ${theme.textDark} font-bold bg-white px-2 py-0.5 rounded border flex items-center gap-0.5 cursor-pointer`}
                >
                  {gpsFetching ? 'Fetching...' : 'Get GPS Point'}
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[9px] text-slate-500 font-bold flex justify-between">
                  <span>Latitude</span>
                  <span className="text-slate-400 font-normal">Optional</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. 20.5937 (optional)"
                  value={subTrialForm.Lat}
                  onChange={e => setSubTrialForm(p => ({ ...p, Lat: e.target.value }))}
                  className="w-full px-2 py-1.5 bg-white border rounded text-xs"
                />
              </div>
              <div>
                <label className="text-[9px] text-slate-500 font-bold flex justify-between">
                  <span>Longitude</span>
                  <span className="text-slate-400 font-normal">Optional</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. 78.9629 (optional)"
                  value={subTrialForm.Lon}
                  onChange={e => setSubTrialForm(p => ({ ...p, Lon: e.target.value }))}
                  className="w-full px-2 py-1.5 bg-white border rounded text-xs"
                />
              </div>
            </div>
            <p className="text-[9px] text-slate-400 mt-1.5 italic">
              GPS coordinates are optional. You can save this spot now and assign or update GPS points anytime.
            </p>
            {gpsAccuracy !== null && (
              <div className={`mt-2 text-[10px] ${theme.textDark} font-bold ${theme.bgLight} px-2 py-1 rounded border ${theme.border}/50 flex items-center justify-between`}>
                <span>Accuracy:</span>
                <span>±{gpsAccuracy.toFixed(1)} meters</span>
              </div>
            )}
          </div>

          {/* Weather Block */}
          <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
            <div className="flex justify-between items-center mb-2">
              <span className="font-bold text-slate-700 text-[10px] uppercase">Meteorological Parameters</span>
              <button
                type="button"
                onClick={handleSyncWeather}
                disabled={weatherLoading}
                className={`text-[10px] ${theme.textDark} font-bold bg-white px-2 py-0.5 rounded border disabled:opacity-50`}
              >
                {weatherLoading ? 'Syncing...' : 'Sync Weather API'}
              </button>
            </div>
            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="text-[9px] text-slate-500">Temp (°C)</label>
                <input
                  type="text"
                  value={subTrialForm.Temperature}
                  onChange={e => setSubTrialForm(p => ({ ...p, Temperature: e.target.value }))}
                  className="w-full px-2 py-1 bg-white border rounded"
                />
              </div>
              <div>
                <label className="text-[9px] text-slate-500">Humidity (%)</label>
                <input
                  type="text"
                  value={subTrialForm.Humidity}
                  onChange={e => setSubTrialForm(p => ({ ...p, Humidity: e.target.value }))}
                  className="w-full px-2 py-1 bg-white border rounded"
                />
              </div>
              <div>
                <label className="text-[9px] text-slate-500">Wind (km/h)</label>
                <input
                  type="text"
                  value={subTrialForm.Windspeed}
                  onChange={e => setSubTrialForm(p => ({ ...p, Windspeed: e.target.value }))}
                  className="w-full px-2 py-1 bg-white border rounded"
                />
              </div>
              <div>
                <label className="text-[9px] text-slate-500">Precip (mm)</label>
                <input
                  type="text"
                  value={subTrialForm.Rain}
                  onChange={e => setSubTrialForm(p => ({ ...p, Rain: e.target.value }))}
                  className="w-full px-2 py-1 bg-white border rounded"
                />
              </div>
            </div>
          </div>

          {/* Soil Parameters */}
          <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-2">
            <span className="font-bold text-slate-700 text-[10px] uppercase">Soil Characteristics</span>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[9px] text-slate-500">Soil pH</label>
                <input
                  type="text"
                  placeholder="e.g. 6.5"
                  value={subTrialForm.SoilPH}
                  onChange={e => setSubTrialForm(p => ({ ...p, SoilPH: e.target.value }))}
                  className="w-full px-2 py-1 bg-white border rounded"
                />
              </div>
              <div>
                <label className="text-[9px] text-slate-500">Clay (%)</label>
                <input
                  type="text"
                  placeholder="e.g. 35"
                  value={subTrialForm.SoilClay}
                  onChange={e => setSubTrialForm(p => ({ ...p, SoilClay: e.target.value }))}
                  className="w-full px-2 py-1 bg-white border rounded"
                />
              </div>
              <div>
                <label className="text-[9px] text-slate-500">Sand (%)</label>
                <input
                  type="text"
                  placeholder="e.g. 40"
                  value={subTrialForm.SoilSand}
                  onChange={e => setSubTrialForm(p => ({ ...p, SoilSand: e.target.value }))}
                  className="w-full px-2 py-1 bg-white border rounded"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[9px] text-slate-500">Organic Carbon (%)</label>
                <input
                  type="text"
                  placeholder="e.g. 1.2"
                  value={subTrialForm.SoilOC}
                  onChange={e => setSubTrialForm(p => ({ ...p, SoilOC: e.target.value }))}
                  className="w-full px-2 py-1 bg-white border rounded"
                />
              </div>
              <div>
                <label className="text-[9px] text-slate-500">Soil Texture</label>
                <input
                  type="text"
                  placeholder="e.g. Clay loam"
                  value={subTrialForm.SoilTexture}
                  onChange={e => setSubTrialForm(p => ({ ...p, SoilTexture: e.target.value }))}
                  className="w-full px-2 py-1 bg-white border rounded"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="relative">
              <label className="block text-slate-600 font-bold mb-1">Target {config.targetLabel} (EPPO)</label>
              <input
                type="text"
                placeholder={`Search EPPO code or type...`}
                value={subTrialForm.WeedSpecies || ''}
                onChange={e => {
                  setSubTrialForm(p => ({ ...p, WeedSpecies: e.target.value }));
                  setEppoSearchQuery(e.target.value);
                  setShowEppoDropdown('WeedSpecies');
                }}
                onFocus={() => {
                  setEppoSearchQuery(subTrialForm.WeedSpecies || '');
                  setShowEppoDropdown('WeedSpecies');
                }}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none text-xs"
              />
              {showEppoDropdown === 'WeedSpecies' && (
                <div className="absolute z-10 w-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                  {EPPO_CODES.filter(item => 
                    item.type === (activeCategory === 'herbicide' ? 'weed' : activeCategory === 'fungicide' ? 'disease' : 'pest') &&
                    (item.commonName.toLowerCase().includes(eppoSearchQuery.toLowerCase()) || 
                     item.scientificName.toLowerCase().includes(eppoSearchQuery.toLowerCase()) ||
                     item.code.toLowerCase().includes(eppoSearchQuery.toLowerCase()))
                  ).map(item => (
                    <div 
                      key={item.code} 
                      onClick={() => {
                        setSubTrialForm(prev => ({...prev, WeedSpecies: `${item.commonName} (${item.scientificName}) [${item.code}]`}));
                        setShowEppoDropdown(false);
                      }}
                      className="px-3 py-2 text-xs hover:bg-slate-100 cursor-pointer flex justify-between text-slate-700"
                    >
                      <span className="font-semibold">{item.commonName}</span>
                      <span className="text-slate-400 italic text-[10px]">{item.scientificName} ({item.code})</span>
                    </div>
                  ))}
                  <div 
                    onClick={() => setShowEppoDropdown(false)}
                    className="px-3 py-1.5 text-[10px] text-center text-slate-400 bg-slate-50 border-t cursor-pointer"
                  >
                    Close Options
                  </div>
                </div>
              )}
            </div>
            <div>
              <label className="block text-slate-600 font-bold mb-1">Growth Stage (BBCH)</label>
              <select
                value={subTrialForm.WeedGrowthStage || ''}
                onChange={e => setSubTrialForm(p => ({ ...p, WeedGrowthStage: e.target.value }))}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none bg-white text-xs"
              >
                <option value="">-- Choose Growth Stage --</option>
                {BBCH_STAGES.map(s => (
                  <option key={s.value} value={s.label}>{s.label}</option>
                ))}
              </select>
            </div>
            {activeCategory !== 'herbicide' && config.specificFields.map(field => {
              if (field.key === config.targetField) return null;
              return (
                <div key={field.key}>
                  <label className="block text-slate-600 font-bold mb-1">{field.label}</label>
                  {field.type === 'select' ? (
                    <select
                      value={subTrialForm[field.key] || ''}
                      onChange={e => setSubTrialForm(p => ({ ...p, [field.key]: e.target.value }))}
                      className="w-full px-3 py-2 border rounded-lg focus:outline-none bg-white text-xs"
                    >
                      <option value="">-- Choose {field.label} --</option>
                      {field.options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                    </select>
                  ) : (
                    <input
                      type={field.type}
                      placeholder={field.placeholder || ''}
                      value={subTrialForm[field.key] || ''}
                      onChange={e => setSubTrialForm(p => ({ ...p, [field.key]: e.target.value }))}
                      className="w-full px-3 py-2 border rounded-lg focus:outline-none"
                    />
                  )}
                </div>
              );
            })}
            <div>
              <label className="block text-slate-600 font-bold mb-1">Spot Location Description</label>
              <input
                type="text"
                placeholder="e.g. East Boundary Fence"
                value={subTrialForm.Location || ''}
                onChange={e => setSubTrialForm(p => ({ ...p, Location: e.target.value }))}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-600 font-bold mb-1">Investigator Name</label>
            <input
              type="text"
              value={subTrialForm.InvestigatorName}
              onChange={e => setSubTrialForm(p => ({ ...p, InvestigatorName: e.target.value }))}
              className="w-full px-3 py-2 border rounded-lg focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-slate-600 font-bold mb-1">Notes</label>
            <textarea
              placeholder="Spot configuration notes..."
              value={subTrialForm.Notes}
              onChange={e => setSubTrialForm(p => ({ ...p, Notes: e.target.value }))}
              className="w-full px-3 py-2 border rounded-lg focus:outline-none h-16 text-xs"
            />
          </div>

          <button
            type="submit"
            className={`w-full py-2.5 bg-emerald-700 text-white font-bold rounded-lg ${theme.hoverBg} transition`}
          >
            Save Spot Configuration
          </button>
        </form>
      </Modal>
  );
}
