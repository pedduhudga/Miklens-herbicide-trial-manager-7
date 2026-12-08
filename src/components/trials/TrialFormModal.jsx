import React from 'react';
import {
  X, ChevronDown, Info, Calculator, CloudRain, RefreshCw, Navigation, Lock,
} from 'lucide-react';
import Modal from '../Modal.jsx';
import SprayCalculatorModal from '../SprayCalculatorModal.jsx';
import TrialDesignGuideModal from '../TrialDesignGuideModal.jsx';
import { BBCH_STAGES } from '../../utils/eppoBBCHData.js';
import { filterFormulationsForDropdown, getFormulationIngredientsCount } from '../../utils/formulationTrialUtils.js';

export default function TrialFormModal({
  isOpen,
  onClose,
  isDesignGuideOpen,
  setIsDesignGuideOpen,
  isSprayCalcOpen,
  setIsSprayCalcOpen,
  editingTrial,
  formData,
  setFormData,
  handleSave,
  formDropdownRef,
  isFormDropdownOpen,
  setIsFormDropdownOpen,
  formulations,
  eligibleFormulations,
  catConfig,
  projects,
  activeCategory,
  fetchGpsWeather,
  gpsFetching,
  state,
}) {
  if (!isOpen && !isDesignGuideOpen && !isSprayCalcOpen) return null;

  return (
    <>
      <TrialDesignGuideModal isOpen={isDesignGuideOpen} onClose={() => setIsDesignGuideOpen(false)} />
      {isOpen && (
        <Modal
          isOpen={isOpen}
          onClose={() => {
            setIsFormDropdownOpen(false);
            onClose();
          }}
          title={editingTrial ? 'Edit Trial' : 'New Trial'}
        >
          <form onSubmit={handleSave} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Trial Name / Title (Optional)</label>
                <input
                  type="text"
                  value={formData.TrialName || ''}
                  onChange={(e) => setFormData({ ...formData, TrialName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  placeholder="e.g. Kharif Paddy Plot 101 (default: Formulation Name)"
                />
              </div>
              <div ref={formDropdownRef} className="relative">
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Linked Formulation / Product *</label>
                {(() => {
                  const pool = editingTrial ? formulations : eligibleFormulations;
                  const filteredPool = filterFormulationsForDropdown(pool, formData.FormulationName || '', formData.FormulationID || '');
                  const exactMatch = pool.find(
                    (f) =>
                      (formData.FormulationID && f.ID === formData.FormulationID) ||
                      String(f.Name || '').trim().toLowerCase() === String(formData.FormulationName || '').trim().toLowerCase()
                  );
                  return (
                    <>
                      <div className="relative flex items-center">
                        <input
                          type="text"
                          required
                          autoComplete="off"
                          role="combobox"
                          aria-expanded={isFormDropdownOpen}
                          aria-controls="trial-formulation-listbox"
                          value={formData.FormulationName || ''}
                          onFocus={() => setIsFormDropdownOpen(true)}
                          onClick={() => setIsFormDropdownOpen(true)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setIsFormDropdownOpen(false);
                          }}
                          onChange={(e) => {
                            const val = e.target.value;
                            const match = pool.find((f) => String(f.Name || '').trim().toLowerCase() === val.trim().toLowerCase());
                            setFormData((prev) => ({
                              ...prev,
                              FormulationName: val,
                              FormulationID: match ? match.ID : '',
                            }));
                            setIsFormDropdownOpen(true);
                          }}
                          className={`w-full pl-3 pr-16 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                            !editingTrial && formData.FormulationName && !exactMatch
                              ? 'border-amber-400 focus:ring-amber-400'
                              : 'focus:ring-emerald-400'
                          }`}
                          placeholder={`Select from ${pool.length} formulations or type to search...`}
                        />
                        <div className="absolute right-1.5 flex items-center gap-0.5">
                          {formData.FormulationName && (
                            <button
                              type="button"
                              aria-label="Clear formulation"
                              onClick={() => {
                                setFormData((prev) => ({ ...prev, FormulationName: '', FormulationID: '' }));
                                setIsFormDropdownOpen(true);
                              }}
                              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-md"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label="Toggle formulation dropdown"
                            onClick={() => setIsFormDropdownOpen((prev) => !prev)}
                            className="p-1.5 text-slate-500 hover:text-slate-700 rounded-md"
                          >
                            <ChevronDown className={`w-4 h-4 transition-transform ${isFormDropdownOpen ? 'rotate-180' : ''}`} />
                          </button>
                        </div>
                      </div>

                      {isFormDropdownOpen && (
                        <ul
                          id="trial-formulation-listbox"
                          role="listbox"
                          className="absolute z-50 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-60 overflow-y-auto overscroll-contain divide-y divide-slate-100"
                        >
                          {filteredPool.length > 0 ? (
                            filteredPool.map((f) => {
                              const isSelected =
                                (formData.FormulationID && f.ID === formData.FormulationID) ||
                                String(f.Name || '').trim().toLowerCase() === String(formData.FormulationName || '').trim().toLowerCase();
                              const ingCount = getFormulationIngredientsCount(f);
                              return (
                                <li
                                  key={f.ID || f.Name}
                                  role="option"
                                  aria-selected={isSelected}
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    setFormData((prev) => ({
                                      ...prev,
                                      FormulationName: f.Name || '',
                                      FormulationID: f.ID || '',
                                    }));
                                    setIsFormDropdownOpen(false);
                                  }}
                                  onClick={() => {
                                    setFormData((prev) => ({
                                      ...prev,
                                      FormulationName: f.Name || '',
                                      FormulationID: f.ID || '',
                                    }));
                                    setIsFormDropdownOpen(false);
                                  }}
                                  className={`min-h-[44px] px-3 py-2.5 cursor-pointer flex items-center justify-between gap-2 text-sm transition-colors ${
                                    isSelected ? 'bg-emerald-50 text-emerald-900 font-semibold' : 'hover:bg-slate-50 text-slate-700'
                                  }`}
                                >
                                  <span className="truncate">{f.Name}</span>
                                  <span className="flex items-center gap-1.5 shrink-0 text-[11px] text-slate-400">
                                    {f.Code && <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">{f.Code}</span>}
                                    <span>{ingCount} ing.</span>
                                  </span>
                                </li>
                              );
                            })
                          ) : (
                            <li className="px-3 py-3 text-xs text-slate-500 text-center">
                              No matching formulation found in {catConfig.label}. Save a formulation in the Formulations tab first.
                            </li>
                          )}
                        </ul>
                      )}

                      {!editingTrial &&
                        (formData.FormulationName && exactMatch ? (
                          <p className="text-[11px] text-emerald-600 font-semibold mt-1 flex items-center gap-1">
                            ✓ Approved formulation linked
                          </p>
                        ) : formData.FormulationName ? (
                          <p className="text-[11px] text-amber-600 font-medium mt-1">
                            Please select an approved formulation from the list.
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-400 mt-1">
                            Tap or type to select from {pool.length} saved formulation{pool.length === 1 ? '' : 's'}.
                          </p>
                        ))}
                    </>
                  );
                })()}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Project (Layout Group)</label>
                <select
                  value={formData.ProjectID}
                  onChange={(e) => {
                    const projId = e.target.value;
                    const selectedProj = projects.find((p) => p.ID === projId);
                    setFormData((prev) => ({
                      ...prev,
                      ProjectID: projId,
                      TrialDesign: projId ? selectedProj?.Design || 'RCBD' : 'Standard',
                    }));
                  }}
                  className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                >
                  <option value="">— Standard Trial —</option>
                  {projects.map((p) => (
                    <option key={p.ID} value={p.ID}>
                      {p.Name}
                    </option>
                  ))}
                </select>
              </div>
              {activeCategory !== 'herbicide' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Crop</label>
                  <input
                    type="text"
                    value={formData.Crop || ''}
                    onChange={(e) => setFormData({ ...formData, Crop: e.target.value })}
                    className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    placeholder="e.g. Rice, Wheat, Maize"
                  />
                </div>
              )}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-500 uppercase">Trial Design Type</label>
                  <button
                    type="button"
                    onClick={() => setIsDesignGuideOpen(true)}
                    className="text-slate-400 hover:text-emerald-600 transition-colors flex items-center gap-1 text-[10px] font-bold"
                    title="View Design Guide"
                  >
                    <Info className="w-3.5 h-3.5" /> Guide
                  </button>
                </div>
                <select
                  value={formData.TrialDesign || (formData.ProjectID ? 'RCBD' : 'Standard')}
                  onChange={(e) => setFormData({ ...formData, TrialDesign: e.target.value })}
                  className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                >
                  <option value="Standard">🌾 Individual Field / Standard Trial (No Formal Design)</option>
                  <option value="PotTrial">🌿 Pot Trial / Greenhouse Grid (Rows × Pots/Benches)</option>
                  <option value="RCBD">🪴 RCBD (Randomized Block - Bench / Field)</option>
                  <option value="CRD">🧪 CRD — Completely Randomized (Growth Chamber / Pots / Lab)</option>
                  <option value="Split-Plot">Split-Plot Design</option>
                  <option value="Lattice">Alpha-Lattice Design</option>
                  <option value="Factorial">Factorial Design</option>
                </select>
              </div>
              {(formData.TrialDesign === 'Split-Plot' || formData.TrialDesign === 'Factorial') && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Main Factor / Factor A</label>
                    <input
                      type="text"
                      value={formData.MainFactor || ''}
                      onChange={(e) => setFormData({ ...formData, MainFactor: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      placeholder="e.g. Irrigation"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Sub Factor / Factor B</label>
                    <input
                      type="text"
                      value={formData.SubFactor || ''}
                      onChange={(e) => setFormData({ ...formData, SubFactor: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      placeholder="e.g. Nitrogen Rate"
                    />
                  </div>
                </>
              )}
              {formData.TrialDesign === 'Lattice' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Sub-Block ID</label>
                  <input
                    type="text"
                    value={formData.SubBlockID || ''}
                    onChange={(e) => setFormData({ ...formData, SubBlockID: e.target.value })}
                    className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    placeholder="e.g. Block A1"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Investigator *</label>
                <input
                  type="text"
                  required
                  value={formData.InvestigatorName}
                  onChange={(e) => setFormData({ ...formData, InvestigatorName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Application Date *</label>
                <input
                  type="datetime-local"
                  required
                  value={formData.Date}
                  onChange={(e) => setFormData({ ...formData, Date: e.target.value })}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                />
              </div>
              {activeCategory === 'herbicide' ? (
                <>
                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="block text-xs font-semibold text-slate-500 uppercase">Dosage / Treatment</label>
                      <button
                        type="button"
                        onClick={() => setIsSprayCalcOpen(true)}
                        className="text-[10px] font-bold text-emerald-600 hover:text-emerald-700 flex items-center gap-1"
                      >
                        <Calculator size={10} /> Spray Mix Calc
                      </button>
                    </div>
                    <input
                      type="text"
                      value={formData.Dosage}
                      onChange={(e) => setFormData({ ...formData, Dosage: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      placeholder="e.g. 1500 ml/ha"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Result</label>
                    <select
                      value={formData.Result}
                      onChange={(e) => setFormData({ ...formData, Result: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    >
                      <option value="">— Select Result —</option>
                      {['Excellent', 'Good', 'Fair', 'Poor', 'Control'].map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Application Timing</label>
                    <select
                      value={formData.ApplicationTiming}
                      onChange={(e) => setFormData({ ...formData, ApplicationTiming: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    >
                      <option value="">— Select Timing —</option>
                      {['PRE', 'E-POST', 'POST', 'L-POST'].map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Weed Growth Stage (BBCH)</label>
                    <select
                      value={formData.WeedGrowthStage}
                      onChange={(e) => setFormData({ ...formData, WeedGrowthStage: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    >
                      <option value="">— Select Growth Stage —</option>
                      {BBCH_STAGES.map((s) => (
                        <option key={s.value} value={s.label}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Site Type</label>
                    <select
                      value={formData.SiteType || ''}
                      onChange={(e) => setFormData({ ...formData, SiteType: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    >
                      <option value="">— Select Site Type —</option>
                      <optgroup label="🏠 Inhouse & Controlled Environment (Primary Focus)">
                        <option value="Greenhouse / Polyhouse">Greenhouse / Polyhouse</option>
                        <option value="Pot trial (Indoor / Bench)">Pot trial (Indoor / Bench)</option>
                        <option value="Growth Chamber / Phytotron">Growth Chamber / Phytotron</option>
                        <option value="Shade Net / Nursery">Shade Net / Nursery</option>
                        <option value="Laboratory Bioassay">Laboratory Bioassay</option>
                      </optgroup>
                      <optgroup label="🌾 Commercial Field Trials (Secondary Option)">
                        <option value="Open field (Micro-plot)">Open field (Micro-plot)</option>
                        <option value="Open field">Open field</option>
                        <option value="Fallow land">Fallow land</option>
                        <option value="Non-Crop">Non-Crop</option>
                      </optgroup>
                    </select>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="block text-xs font-semibold text-slate-500 uppercase">Dosage / Treatment</label>
                      <button
                        type="button"
                        onClick={() => setIsSprayCalcOpen(true)}
                        className="text-[10px] font-bold text-indigo-600 hover:text-indigo-700 flex items-center gap-1"
                      >
                        <Calculator size={10} /> Spray Mix Calc
                      </button>
                    </div>
                    <input
                      type="text"
                      value={formData.Dosage}
                      onChange={(e) => setFormData({ ...formData, Dosage: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]"
                      placeholder="e.g. 2.5 mL/L, 1.0 g/pot, or 1500 mL/ha"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Result</label>
                    <select
                      value={formData.Result}
                      onChange={(e) => setFormData({ ...formData, Result: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]"
                    >
                      <option value="">— Select Result —</option>
                      {catConfig.resultRatings.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                      <option value="Control">Control</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Application Timing</label>
                    <select
                      value={formData.ApplicationTiming}
                      onChange={(e) => setFormData({ ...formData, ApplicationTiming: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]"
                    >
                      <option value="">— Select Timing —</option>
                      {catConfig.applicationTimings.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Site Type</label>
                    <select
                      value={formData.SiteType || ''}
                      onChange={(e) => setFormData({ ...formData, SiteType: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]"
                    >
                      <option value="">— Select Site Type —</option>
                      <optgroup label="🏠 Inhouse & Controlled Environment (Primary Focus)">
                        <option value="Greenhouse / Polyhouse">Greenhouse / Polyhouse</option>
                        <option value="Pot trial (Indoor / Bench)">Pot trial (Indoor / Bench)</option>
                        <option value="Growth Chamber / Phytotron">Growth Chamber / Phytotron</option>
                        <option value="Shade Net / Nursery">Shade Net / Nursery</option>
                        <option value="Laboratory Bioassay">Laboratory Bioassay</option>
                      </optgroup>
                      <optgroup label="🌾 Commercial Field Trials (Secondary Option)">
                        <option value="Open field (Micro-plot)">Open field (Micro-plot)</option>
                        <option value="Open field">Open field</option>
                        <option value="Fallow land">Fallow land</option>
                        <option value="Non-Crop">Non-Crop</option>
                      </optgroup>
                    </select>
                  </div>
                  {catConfig.specificFields.map((field) => {
                    if (field.key === 'WeedSpecies' || field.key === 'TargetFungus' || field.key === 'YieldValue' || field.key === 'CropYield') {
                      return null;
                    }
                    if (field.key === 'CropStageAtApplication' || field.key === 'WeedGrowthStage') {
                      return (
                        <div key={field.key}>
                          <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">{field.label} (BBCH)</label>
                          <select
                            value={formData[field.key] || ''}
                            onChange={(e) => setFormData({ ...formData, [field.key]: e.target.value })}
                            className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]"
                          >
                            <option value="">— Select Growth Stage —</option>
                            {BBCH_STAGES.map((s) => (
                              <option key={s.value} value={s.label}>
                                {s.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    }
                    return (
                      <div key={field.key} className="relative">
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">{field.label}</label>
                        {field.type === 'select' ? (
                          <select
                            value={formData[field.key] || ''}
                            onChange={(e) => setFormData({ ...formData, [field.key]: e.target.value })}
                            className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]"
                          >
                            <option value="">— Select {field.label} —</option>
                            {field.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type={field.type}
                            step={field.type === 'number' ? 'any' : undefined}
                            value={formData[field.key] || ''}
                            onChange={(e) => setFormData({ ...formData, [field.key]: e.target.value })}
                            className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]"
                            placeholder={field.placeholder || ''}
                          />
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </div>

            {/* Weather */}
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase mb-2 flex items-center gap-1">
                <CloudRain className="w-3.5 h-3.5" />
                Weather at Application
              </p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Temp (°C)</label>
                  <input
                    type="number"
                    value={formData.Temperature}
                    onChange={(e) => setFormData({ ...formData, Temperature: e.target.value })}
                    className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Humidity (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={formData.Humidity}
                    onChange={(e) => setFormData({ ...formData, Humidity: e.target.value })}
                    className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Wind (km/h)</label>
                  <input
                    type="number"
                    value={formData.Windspeed}
                    onChange={(e) => setFormData({ ...formData, Windspeed: e.target.value })}
                    className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Rain (mm)</label>
                  <input
                    type="number"
                    value={formData.Rain}
                    onChange={(e) => setFormData({ ...formData, Rain: e.target.value })}
                    className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  />
                </div>
              </div>
            </div>

            {/* Location + GPS */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Location</label>
                <input
                  type="text"
                  value={formData.Location}
                  onChange={(e) => setFormData({ ...formData, Location: e.target.value })}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  placeholder="Field name or coordinates"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={fetchGpsWeather}
                  disabled={gpsFetching}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 text-sm font-semibold bg-blue-50 text-blue-700 rounded-lg hover:bg-blue-100 disabled:opacity-50 border border-blue-200"
                >
                  {gpsFetching ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Navigation className="w-4 h-4" />}
                  {gpsFetching ? 'Fetching...' : 'Sync GPS + Weather'}
                </button>
              </div>
            </div>
            {(formData.Lat || formData.Lon) && <p className="text-xs text-slate-400">GPS: {formData.Lat}, {formData.Lon}</p>}

            {/* RCBD fields */}
            {formData.ProjectID && (
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Block</label>
                  <select
                    value={formData.BlockID}
                    onChange={(e) => setFormData({ ...formData, BlockID: e.target.value })}
                    className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  >
                    <option value="">No Block</option>
                    {(state.blocks || [])
                      .filter((b) => b.ProjectID === formData.ProjectID)
                      .map((b) => (
                        <option key={b.ID} value={b.ID}>
                          {b.Name}
                        </option>
                      ))}
                  </select>
                </div>
                {formData.TrialDesign === 'PotTrial' ? (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Row #</label>
                      <input
                        type="number"
                        value={formData.PotRow || ''}
                        onChange={(e) => setFormData({ ...formData, PotRow: parseInt(e.target.value) || null })}
                        className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Col #</label>
                      <input
                        type="number"
                        value={formData.PotCol || ''}
                        onChange={(e) => setFormData({ ...formData, PotCol: parseInt(e.target.value) || null })}
                        className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      />
                    </div>
                    <div className="col-span-3">
                      <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Pot Label</label>
                      <input
                        type="text"
                        value={formData.PotLabel || ''}
                        onChange={(e) => setFormData({ ...formData, PotLabel: e.target.value })}
                        className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                        placeholder="e.g. Row 1, Col 2"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Replication #</label>
                      <input
                        type="number"
                        value={formData.Replication}
                        onChange={(e) => setFormData({ ...formData, Replication: e.target.value })}
                        className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Plot #</label>
                      {(() => {
                        const pn = parseInt(formData.PlotNumber);
                        const projectTrialsForDup = formData.ProjectID
                          ? (state.trials || []).filter((t) => t.ProjectID === formData.ProjectID && (!editingTrial || t.ID !== editingTrial.ID))
                          : [];
                        const isDuplicate = formData.PlotNumber !== '' && !isNaN(pn) && projectTrialsForDup.some((t) => parseInt(t.PlotNumber) === pn);
                        return (
                          <>
                            <input
                              type="number"
                              min="1"
                              value={formData.PlotNumber}
                              onChange={(e) => setFormData({ ...formData, PlotNumber: e.target.value })}
                              className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                                isDuplicate ? 'border-amber-400 focus:ring-amber-400' : 'focus:ring-emerald-400'
                              }`}
                            />
                            {isDuplicate && <p className="text-xs text-amber-600 mt-0.5">Plot # already used in this project</p>}
                          </>
                        );
                      })()}
                    </div>
                  </>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Notes</label>
              <textarea
                rows="2"
                value={formData.Notes}
                onChange={(e) => setFormData({ ...formData, Notes: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Conclusion</label>
              <textarea
                rows="2"
                value={formData.Conclusion}
                onChange={(e) => setFormData({ ...formData, Conclusion: e.target.value })}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </div>

            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.IsControl}
                  onChange={(e) => setFormData({ ...formData, IsControl: e.target.checked })}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span className="font-medium text-slate-700">Control Plot</span>
              </label>
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.IsStandardCheck}
                  onChange={(e) => setFormData({ ...formData, IsStandardCheck: e.target.checked })}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span className="font-medium text-slate-700">Standard Check</span>
              </label>
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.IsCompleted}
                  onChange={(e) => setFormData({ ...formData, IsCompleted: e.target.checked })}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span className="font-medium text-slate-700">Mark as Completed</span>
              </label>
            </div>

            {/* Control Finalization */}
            <div className="border rounded-xl p-3 bg-orange-50 border-orange-200">
              <label className="flex items-center gap-2 text-sm cursor-pointer mb-2">
                <input
                  type="checkbox"
                  checked={formData.ControlFinalized}
                  onChange={(e) => setFormData({ ...formData, ControlFinalized: e.target.checked })}
                  className="w-4 h-4 accent-orange-600"
                />
                <Lock className="w-3.5 h-3.5 text-orange-600" />
                <span className="font-semibold text-orange-700">Control Finalized</span>
              </label>
              {formData.ControlFinalized && (
                <div className="grid grid-cols-2 gap-3 mt-2">
                  <div>
                    <label className="block text-xs text-orange-700 font-semibold mb-1">Finalization Date</label>
                    <input
                      type="datetime-local"
                      value={formData.FinalizationDate}
                      onChange={(e) => setFormData({ ...formData, FinalizationDate: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-orange-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-400"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-orange-700 font-semibold mb-1">Final Control Duration (days)</label>
                    <input
                      type="number"
                      min="0"
                      value={formData.FinalControlDuration}
                      onChange={(e) => setFormData({ ...formData, FinalControlDuration: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-orange-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-400"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="pt-3 flex justify-end gap-3 border-t">
              <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">
                Cancel
              </button>
              <button type="submit" className="btn-primary px-5 py-2 rounded-lg text-sm font-semibold">
                {editingTrial ? 'Update Trial' : 'Save Trial'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      <SprayCalculatorModal
        isOpen={isSprayCalcOpen}
        onClose={() => setIsSprayCalcOpen(false)}
        onApply={(recipe) => setFormData((prev) => ({ ...prev, Dosage: recipe }))}
        initialFormulationName={formData.FormulationName}
      />
    </>
  );
}
