import React from 'react';
import {
  BrainCircuit,
  Camera,
  CloudRain,
  Leaf,
  Plus,
  RefreshCw,
  ScanLine,
  Trash2,
} from 'lucide-react';
import Modal from '../Modal.jsx';
import SprayWeatherRiskBadge from '../SprayWeatherRiskBadge.jsx';
import { toDateKey, toDatetimeLocal, calculateDAA, formatPhotoDate } from '../../utils/dateUtils.js';
import { safeJsonParse } from '../../utils/helpers.js';
import { getPrimaryObservationField } from '../../utils/categoryConfig.js';
import { EPPO_CODES, BBCH_STAGES } from '../../utils/eppoBBCHData.js';
import { canonicalizeWeedSpecies, getWeedBiology } from '../../utils/weedUtils.js';
import { uploadPhoto, updateTrial } from '../../services/dataLayer.js';
import { analyzePhoto } from '../../services/multiProviderAI.js';
import { toastService } from '../../services/toastService.js';
import safeStorage from '../../utils/safeStorage.js';

export default function TrialObservationModal({
  isOpen,
  onClose,
  editingObsIdx,
  handleSaveObs,
  obsForm,
  setObsForm,
  activeTrial,
  setActiveTrial,
  activeCategory,
  catConfig,
  state,
  getAppState,
  updateState,
  projects,
  aiGenRunning,
  setAiGenRunning,
  obsPhotoRef,
  detectWeedCoverAI,
  detectingCover,
  coverDetectResult,
  obsDragOver,
  setObsDragOver,
  bulkObsPhotoInputRef,
  handleBulkObsPhotoUpload,
  fetchObsWeather,
}) {
  if (!isOpen) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={editingObsIdx !== null ? 'Edit Observation' : 'Log Observation'}>
      <form onSubmit={handleSaveObs} className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
        {/* DAA + Date */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Days After App (DAA)</label>
            <input
              type="number"
              required
              min="0"
              value={obsForm.daa}
              onChange={(e) => {
                const val = e.target.value;
                let newDate = obsForm.date;
                if (val !== '' && activeTrial?.Date) {
                  const parsed = toDateKey(activeTrial.Date);
                  if (parsed) {
                    const [y, m, d] = parsed.split('-').map(Number);
                    const baseDate = new Date(Date.UTC(y, m - 1, d));
                    baseDate.setUTCDate(baseDate.getUTCDate() + parseInt(val, 10));
                    const ry = baseDate.getUTCFullYear();
                    const rm = String(baseDate.getUTCMonth() + 1).padStart(2, '0');
                    const rd = String(baseDate.getUTCDate()).padStart(2, '0');
                    newDate = `${ry}-${rm}-${rd}`;
                  }
                }
                const updated = { ...obsForm, daa: val, date: newDate };
                setObsForm(updated);
                if (activeTrial) {
                  safeStorage.setJson(`obs_draft_${activeTrial.ID}`, updated);
                }
              }}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Date</label>
            <input
              type="datetime-local"
              required
              value={toDatetimeLocal(obsForm.date)}
              onChange={(e) => {
                const val = e.target.value;
                const computedDaa = activeTrial?.Date ? calculateDAA(val, activeTrial.Date) : obsForm.daa;
                const updated = { ...obsForm, date: val, daa: computedDaa };
                setObsForm(updated);
                if (activeTrial) {
                  safeStorage.setJson(`obs_draft_${activeTrial.ID}`, updated);
                }
              }}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
          </div>
        </div>

        {/* Sample Count Field */}
        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Sample Count (Minimum 3 recommended)</label>
          <input
            type="number"
            min="1"
            value={obsForm.sampleCount ?? ''}
            onChange={(e) => {
              const val = e.target.value === '' ? '' : parseInt(e.target.value, 10);
              const updated = { ...obsForm, sampleCount: val };
              setObsForm(updated);
              if (activeTrial) {
                safeStorage.setJson(`obs_draft_${activeTrial.ID}`, updated);
              }
            }}
            placeholder="e.g. 5"
            className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
          />
        </div>

        {/* AI Auto-fill from Photo for Non-Herbicide Categories */}
        {activeCategory !== 'herbicide' && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col items-center justify-center gap-2">
            <span className="text-xs font-semibold text-slate-700 flex items-center gap-1">✨ AI Observation Automation</span>
            <input
              type="file"
              accept="image/*"
              id="ai-autofill-upload"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const reader = new FileReader();
                reader.onload = async (ev) => {
                  const dataUrl = ev.target.result;
                  setAiGenRunning(dataUrl || true);
                  try {
                    toastService.show({ msg: 'Uploading photo & running AI...', type: 'info' });

                    const trialDate = activeTrial?.Date ? new Date(activeTrial.Date) : new Date();
                    const pDate = obsForm.date ? new Date(obsForm.date) : new Date();
                    const daa = Math.max(0, Math.round((pDate.getTime() - trialDate.getTime()) / (1000 * 60 * 60 * 24)));
                    const photoDate = formatPhotoDate(pDate.toISOString());

                    const fileName = `photo_${activeTrial.ID}_${Date.now()}.jpg`;
                    const project = activeTrial.ProjectID ? (state.projects || []).find((p) => p.ID === activeTrial.ProjectID) : null;
                    const projectName = project ? project.Name : 'Ungrouped Projects';
                    const dosageSuffix = activeTrial.Dosage ? ` (${activeTrial.Dosage})` : '';
                    const idSuffix = activeTrial.ID ? ` - ${String(activeTrial.ID).slice(-5)}` : '';
                    const trialNameWithDate = `${activeTrial.FormulationName || 'Unknown Formulation'}${dosageSuffix} (${activeTrial.Date ? activeTrial.Date.split('T')[0] : photoDate})${idSuffix}`.trim();

                    const rawCategory = activeTrial.Category || project?.Category || state?.activeCategory || 'herbicide';
                    const categoryLower = String(rawCategory).trim().toLowerCase();
                    const categoryName =
                      categoryLower === 'herbicide'
                        ? 'Herbicide'
                        : categoryLower === 'fungicide'
                        ? 'Fungicide'
                        : categoryLower === 'pesticide'
                        ? 'Pesticide'
                        : categoryLower === 'nutrition'
                        ? 'Nutrition'
                        : categoryLower === 'biostimulant'
                        ? 'Biostimulant'
                        : categoryLower.charAt(0).toUpperCase() + categoryLower.slice(1);

                    const userName =
                      String(
                        state?.auth?.user?.Name ||
                          state?.auth?.user?.Username ||
                          state?.auth?.Name ||
                          state?.auth?.Username ||
                          activeTrial.InvestigatorName ||
                          'Default User'
                      ).trim() || 'Default User';

                    const folderPath = [categoryName, userName, projectName, trialNameWithDate];

                    let driveUrl = null;
                    if (navigator.onLine && getAppState().isOnline !== false) {
                      const uploadResult = await uploadPhoto(
                        {
                          trialId: activeTrial.ID,
                          fileData: dataUrl,
                          mimeType: 'image/jpeg',
                          fileName,
                          isWeed: false,
                          label: 'Field Observation',
                          date: photoDate,
                          folderPath,
                        },
                        getAppState
                      );
                      driveUrl = uploadResult?.url || uploadResult?.fileUrl || null;
                    }

                    const currentPhotos = safeJsonParse(activeTrial.PhotoURLs, []);
                    const finalEntry = driveUrl
                      ? { url: driveUrl, date: photoDate, label: 'Field Observation', tag: 'Whole Canopy', identifications: [] }
                      : { fileData: dataUrl, date: photoDate, label: 'Field Observation', tag: 'Whole Canopy', identifications: [] };
                    currentPhotos.push(finalEntry);

                    const updatedTrial = { ...activeTrial, PhotoURLs: JSON.stringify(currentPhotos) };
                    updateState({ trials: getAppState().trials.map((t) => (t.ID === updatedTrial.ID ? updatedTrial : t)) });
                    if (activeTrial?.ID === updatedTrial.ID) setActiveTrial(updatedTrial);
                    await updateTrial({ ID: updatedTrial.ID, PhotoURLs: updatedTrial.PhotoURLs }, getAppState);

                    const result = await analyzePhoto(dataUrl, {
                      category: activeTrial?.Category || activeCategory,
                      treatment: activeTrial?.FormulationName,
                      trialDesign: activeTrial?.TrialDesign || (activeTrial?.PotLabel ? 'PotTrial' : 'FieldTrial'),
                      crop: activeTrial?.Crop || activeTrial?.CropName || '',
                      daa: obsForm.daa || daa,
                      rep: activeTrial?.Replication || 1,
                    });

                    if (result.success && result.data) {
                      const aiData = result.data;
                      const updatedObs = { ...obsForm, photoUrl: driveUrl || dataUrl };

                      if (aiData.metrics && typeof aiData.metrics === 'object') {
                        Object.entries(aiData.metrics).forEach(([k, v]) => {
                          const num = parseFloat(v);
                          if (!isNaN(num)) {
                            updatedObs[k] = num;
                          }
                        });
                      }

                      if (updatedObs.rootBiomass && updatedObs.shootBiomass) {
                        const rb = parseFloat(updatedObs.rootBiomass);
                        const sb = parseFloat(updatedObs.shootBiomass);
                        if (sb > 0) updatedObs.rootToShootRatio = parseFloat((rb / sb).toFixed(3));
                      }

                      const aiNotes = [];
                      if (aiData.overallAssessment) aiNotes.push(aiData.overallAssessment);
                      if (aiData.notes) aiNotes.push(aiData.notes);
                      updatedObs.notes = aiNotes.join(' | ') || updatedObs.notes;
        const trimmedAiNote = String(updatedObs.notes || '').trim();
        const looksTruncated = trimmedAiNote.length > 20 && /\b(of|the|and|or|in|to|for|with|by|at|on|from|as|that|which|into|about)$/i.test(trimmedAiNote);
        const noteSentences = trimmedAiNote
          .split(/(?<=[.!?])\s+|\s*\|\s*/)
          .map(s => s.trim().toLowerCase())
          .filter(s => s.length > 35);
        const hasDuplicateParagraph = noteSentences.length !== new Set(noteSentences).size;
        if (looksTruncated) {
          toastService.show({
            msg: 'AI note may be cut off at the end — please review and finish the last sentence before saving.',
            type: 'warning',
          });
        } else if (hasDuplicateParagraph) {
          toastService.show({
            msg: 'AI note appears to contain a repeated paragraph — please review before saving.',
            type: 'warning',
          });
        }

                      if (aiData.targets && Array.isArray(aiData.targets)) {
                        updatedObs.weedDetails = aiData.targets.map((t) => ({
                          species: t.name || t.species || 'Unknown',
                          cover: typeof t.value === 'number' ? t.value : parseFloat(t.value || t.cover || 0),
                          status: t.status || '',
                          notes: t.notes || '',
                        }));
                      }

                      setObsForm(updatedObs);
                      toastService.show({ msg: 'Photo saved & AI analysis populated!', type: 'success' });
                    } else {
                      toastService.show({ msg: 'AI failed to analyze photo: ' + (result.error || 'unknown error'), type: 'error' });
                    }
                  } catch (err) {
                    toastService.show({ msg: 'AI analysis failed: ' + err.message, type: 'error' });
                  } finally {
                    setAiGenRunning(false);
                  }
                };
                reader.readAsDataURL(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => document.getElementById('ai-autofill-upload')?.click()}
              disabled={aiGenRunning}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-gradient-to-r from-violet-600 to-indigo-600 text-white rounded-lg hover:from-violet-700 hover:to-indigo-700 font-semibold shadow-sm disabled:opacity-50"
            >
              {aiGenRunning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <BrainCircuit className="w-3.5 h-3.5" />}
              {aiGenRunning ? 'Analyzing Photo...' : 'Scan Photo to Auto-Fill All Fields'}
            </button>
            <p className="text-[10px] text-slate-500 text-center px-4">
              Upload a plot photo to let AI automatically measure disease severity, pest counts, chlorophyll index, leaf counts, or vigor ratings, and break down species.
            </p>
          </div>
        )}

        {/* Dynamic Observation Fields */}
        <div className="grid grid-cols-1 gap-4">
          {catConfig.observationFields?.map((field) => {
            if (
              field.key === 'weedDetails' ||
              field.key === 'phytotoxicityPct' ||
              field.key === 'weatherTempAtObs' ||
              field.key === 'weatherHumidityAtObs' ||
              field.key === 'weatherWindAtObs'
            ) {
              return null;
            }
            const isPrimary = field.key === getPrimaryObservationField(activeCategory);
            return (
              <div key={field.key} className="border-b border-slate-100 pb-3 last:border-0 last:pb-0">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-500 uppercase flex items-center gap-1">
                    {field.label}
                    {isPrimary && (
                      <span className="bg-emerald-100 text-emerald-800 text-[9px] font-bold px-1.5 py-0.5 rounded-full uppercase tracking-wider">
                        Primary Metric
                      </span>
                    )}
                  </label>
                  {isPrimary && activeCategory === 'herbicide' && (
                    <div className="flex items-center gap-2">
                      <input
                        ref={obsPhotoRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          const reader = new FileReader();
                          reader.onload = async (ev) => {
                            const result = await detectWeedCoverAI(ev.target.result);
                            if (result?.cover !== undefined) {
                              const updated = { ...obsForm, [field.key]: result.cover };
                              setObsForm(updated);
                              if (activeTrial) {
                                safeStorage.setJson(`obs_draft_${activeTrial.ID}`, updated);
                              }
                            }
                          };
                          reader.readAsDataURL(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => obsPhotoRef.current?.click()}
                        disabled={detectingCover}
                        className="flex items-center gap-1 text-xs px-2 py-1 bg-violet-100 text-violet-700 rounded-lg hover:bg-violet-200 font-semibold disabled:opacity-50"
                      >
                        {detectingCover ? <RefreshCw className="w-3 h-3 animate-spin" /> : <ScanLine className="w-3 h-3" />}
                        Detect from Photo
                      </button>
                    </div>
                  )}
                </div>
                {field.type === 'select' ? (
                  <select
                    value={obsForm[field.key] ?? (field.options?.[0] || '')}
                    onChange={(e) => {
                      const val = e.target.value;
                      setObsForm((prev) => {
                        const next = { ...prev, [field.key]: val };
                        if (activeTrial) {
                          safeStorage.setJson(`obs_draft_${activeTrial.ID}`, next);
                        }
                        return next;
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                  >
                    {field.options?.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : field.type === 'text' ? (
                  <input
                    type="text"
                    value={obsForm[field.key] ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setObsForm((prev) => {
                        const next = { ...prev, [field.key]: val };
                        if (activeTrial) {
                          safeStorage.setJson(`obs_draft_${activeTrial.ID}`, next);
                        }
                        return next;
                      });
                    }}
                    placeholder={field.placeholder || `Enter ${field.label}`}
                    className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  />
                ) : (
                  <input
                    type="number"
                    min={field.min !== undefined ? field.min : undefined}
                    max={field.max !== undefined ? field.max : undefined}
                    step="0.1"
                    value={obsForm[field.key] ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setObsForm((prev) => {
                        const next = { ...prev, [field.key]: val };
                        if (field.key === 'rootBiomass' || field.key === 'shootBiomass') {
                          const rb = parseFloat(next.rootBiomass);
                          const sb = parseFloat(next.shootBiomass);
                          if (!isNaN(rb) && !isNaN(sb) && sb > 0) {
                            next.rootToShootRatio = parseFloat((rb / sb).toFixed(3));
                          }
                        }
                        if (activeTrial) {
                          safeStorage.setJson(`obs_draft_${activeTrial.ID}`, next);
                        }
                        return next;
                      });
                    }}
                    className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                      isPrimary ? 'border-emerald-300 ring-2 ring-emerald-50 focus:ring-emerald-400 font-bold text-slate-800' : 'focus:ring-emerald-400'
                    }`}
                  />
                )}
                {isPrimary && coverDetectResult && (
                  <div className="mt-1.5 flex items-center gap-3 text-xs bg-violet-50 border border-violet-200 rounded-lg px-3 py-1.5">
                    <span className="text-violet-700 font-semibold">Detected: {coverDetectResult.cover}%</span>
                    <span className="text-slate-500">
                      🟢 {coverDetectResult.greenPct}% green · 🟡 {coverDetectResult.brownPct}% brown
                    </span>
                    <span className="text-slate-400">via {coverDetectResult.source}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Pot Trial Observation Fields */}
        {(() => {
          const currentProj = activeTrial ? projects.find((p) => String(p.ID) === String(activeTrial.ProjectID)) : null;
          const isPotTrial =
            activeTrial?.TrialDesign === 'PotTrial' ||
            activeTrial?.TrialDesign === 'rcbd-pot' ||
            Boolean(activeTrial?.PotLabel) ||
            currentProj?.Design === 'PotTrial' ||
            currentProj?.Design === 'rcbd-pot';
          const potObsMode = currentProj?.PotObsMode || activeTrial?.PotObsMode || 'plant-wise';
          if (!isPotTrial) return null;

          if (potObsMode === 'pot-wise' || potObsMode === 'plant-wise') {
            const potFields = currentProj?.PotFields || ['Plant Height', 'Branches', 'Flowers', 'Fruit Count', 'Yield'];
            const col = activeTrial?.PotCol || activeTrial?.PotLabel?.match(/C(\d+)/i)?.[1] || '1';
            const row = activeTrial?.PotRow || activeTrial?.PotLabel?.match(/R(\d+)/i)?.[1] || activeTrial?.Replication || '1';
            const potName = activeTrial?.PotLabel || `Col ${col} · Row ${row}`;

            return (
              <div className="bg-emerald-50/80 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-emerald-800 dark:text-emerald-300 uppercase flex items-center gap-1.5">
                    🪴 Pot Plant Metrics ({potName})
                  </label>
                  <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60 px-2.5 py-0.5 rounded-full">
                    Col {col} · Row {row} (Rep {row})
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {potFields.map((field, fIdx) => {
                    const fieldKey = typeof field === 'object' ? field.key || field.label : String(field);
                    const fieldLabel = typeof field === 'object' ? field.label : String(field);
                    return (
                      <div key={fIdx}>
                        <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block mb-1">{fieldLabel}</label>
                        <input
                          type="number"
                          step="0.1"
                          value={obsForm[fieldKey] ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setObsForm((prev) => {
                              const next = { ...prev, [fieldKey]: val };
                              if (activeTrial) {
                                safeStorage.setJson(`obs_draft_${activeTrial.ID}`, next);
                              }
                              return next;
                            });
                          }}
                          placeholder="e.g. 15.5"
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          }

          let potCount = null;
          if (activeTrial?.PotLabel) {
            const m = activeTrial.PotLabel.match(/(\d+)\s*Pots?/i);
            if (m) potCount = parseInt(m[1], 10);
          }
          if (!potCount || isNaN(potCount)) {
            if (potObsMode === 'column-wise' && currentProj) {
              const blocksCount = parseInt(currentProj.PotBlocks) || 3;
              potCount = Math.floor((parseInt(currentProj.PotRows) || 9) / blocksCount);
            } else if (potObsMode === 'row-wise' && currentProj) {
              potCount = parseInt(currentProj.PotCols) || 4;
            }
          }
          if (!potCount || isNaN(potCount) || potCount < 1) potCount = 3;

          const currentHeights = obsForm.potHeights || Array(potCount).fill('');
          const heights = [...currentHeights];
          while (heights.length < potCount) heights.push('');

          const filledHeights = heights.filter((h) => h !== '' && h !== null && h !== undefined).map(Number).filter((n) => !isNaN(n));
          const avgHeight = filledHeights.length > 0 ? (filledHeights.reduce((s, v) => s + v, 0) / filledHeights.length).toFixed(1) : null;

          return (
            <div className="bg-lime-50/70 border border-lime-200 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-lime-800 uppercase flex items-center gap-1.5">
                  🌱 Pot-wise Plant Heights (cm)
                </label>
                {avgHeight && <span className="text-xs font-bold text-lime-700 bg-lime-100 px-2 py-0.5 rounded-full">Avg: {avgHeight} cm</span>}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: potCount }, (_, idx) => {
                  const potLetter = String.fromCharCode(65 + idx);
                  return (
                    <div key={idx}>
                      <label className="text-[10px] font-semibold text-lime-700 block mb-0.5">Pot {potLetter}</label>
                      <input
                        type="number"
                        min="0"
                        max="500"
                        step="0.1"
                        placeholder="cm"
                        value={heights[idx] || ''}
                        onChange={(e) => {
                          const newHeights = [...heights];
                          newHeights[idx] = e.target.value;
                          const filled = newHeights.filter((h) => h !== '' && h !== null && h !== undefined).map(Number).filter((n) => !isNaN(n));
                          const newAvg = filled.length > 0 ? parseFloat((filled.reduce((s, v) => s + v, 0) / filled.length).toFixed(1)) : '';
                          setObsForm((prev) => ({
                            ...prev,
                            potHeights: newHeights,
                            plantHeight: newAvg,
                          }));
                        }}
                        className="w-full px-2 py-1.5 text-xs border border-lime-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-lime-500 bg-white"
                      />
                    </div>
                  );
                })}
              </div>
              <p className="text-[10px] text-lime-600 italic">
                Enter height for each pot. The average is auto-calculated and logged to the observation.
              </p>
            </div>
          );
        })()}

        {/* Per-species weed details */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-slate-500 uppercase flex items-center gap-1">
              <Leaf className="w-3.5 h-3.5" />
              {activeCategory === 'herbicide' ? 'Weed Species Breakdown' : `${catConfig.targetLabel} Breakdown`}
            </label>
            <button
              type="button"
              onClick={() => setObsForm((prev) => ({ ...prev, weedDetails: [...prev.weedDetails, { species: '', cover: '', status: '', notes: '' }] }))}
              className="text-xs px-2 py-1 bg-emerald-50 text-emerald-700 rounded font-semibold hover:bg-emerald-100 flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> Add {activeCategory === 'herbicide' ? 'Species' : catConfig.targetLabel}
            </button>
          </div>
          {obsForm.weedDetails.length === 0 ? (
            <p className="text-xs text-slate-400 italic">
              No {activeCategory === 'herbicide' ? 'species' : catConfig.targetLabel.toLowerCase()} added — total{' '}
              {activeCategory === 'herbicide' ? 'cover' : catConfig.primaryMetric.label.toLowerCase()} only will be saved.
            </p>
          ) : (
            <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
              {activeCategory === 'herbicide' && (
                <datalist id="eppo-weed-datalist">
                  {EPPO_CODES.filter((item) => item.type === 'weed').map((item) => (
                    <option key={item.code} value={`${item.commonName} (${item.scientificName})`}>
                      {item.code} — {item.scientificName}
                    </option>
                  ))}
                </datalist>
              )}
              {obsForm.weedDetails.map((wd, wi) => {
                const bio = activeCategory === 'herbicide' && wd.species ? getWeedBiology(canonicalizeWeedSpecies(wd.species)) : null;
                return (
                  <div key={wi} className="bg-slate-50 rounded-lg p-2 space-y-1">
                    <div className="grid grid-cols-12 gap-1.5 items-center">
                      <input
                        list={activeCategory === 'herbicide' ? 'eppo-weed-datalist' : undefined}
                        value={wd.species}
                        onChange={(e) => {
                          const d = [...obsForm.weedDetails];
                          d[wi] = { ...d[wi], species: e.target.value };
                          setObsForm((p) => ({ ...p, weedDetails: d }));
                        }}
                        onBlur={(e) => {
                          if (activeCategory === 'herbicide' && e.target.value) {
                            const canon = canonicalizeWeedSpecies(e.target.value);
                            if (canon !== e.target.value) {
                              const d = [...obsForm.weedDetails];
                              d[wi] = { ...d[wi], species: canon };
                              setObsForm((p) => ({ ...p, weedDetails: d }));
                            }
                          }
                        }}
                        placeholder={activeCategory === 'herbicide' ? 'Species (e.g. Cyperus rotundus, Motha)' : `${catConfig.targetLabel} name`}
                        className="col-span-5 px-2 py-1.5 text-xs border rounded focus:outline-none focus:ring-1 focus:ring-emerald-400"
                      />
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={wd.cover}
                        onChange={(e) => {
                          const d = [...obsForm.weedDetails];
                          d[wi] = { ...d[wi], cover: e.target.value };
                          setObsForm((p) => ({ ...p, weedDetails: d }));
                        }}
                        placeholder="%"
                        className="col-span-2 px-2 py-1.5 text-xs border rounded focus:outline-none focus:ring-1 focus:ring-emerald-400"
                      />
                      <select
                        value={wd.status}
                        onChange={(e) => {
                          const d = [...obsForm.weedDetails];
                          d[wi] = { ...d[wi], status: e.target.value };
                          setObsForm((p) => ({ ...p, weedDetails: d }));
                        }}
                        className="col-span-3 px-1 py-1.5 text-xs border rounded bg-white focus:outline-none focus:ring-1 focus:ring-emerald-400"
                      >
                        <option value="">Status</option>
                        {(activeCategory === 'herbicide'
                          ? ['Controlled', 'Burndown', 'Re-emerged', 'Resistant', 'Unaffected', 'Emerged', 'Not detected', 'Suppressed', 'Top-kill', 'Regrowth', 'Eliminated']
                          : ['Healthy', 'Symptomatic', 'Deficient', 'Stressed', 'Vigorous', 'Recovered', 'Not detected']
                        ).map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          const d = [...obsForm.weedDetails];
                          d.splice(wi, 1);
                          setObsForm((p) => ({ ...p, weedDetails: d }));
                        }}
                        className="col-span-2 flex justify-center text-slate-400 hover:text-red-500 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {bio && bio.type && activeCategory === 'herbicide' && (
                      <div className="flex items-center gap-1.5 text-[10px] pl-1 text-slate-500">
                        {bio.eppoCode && <span className="font-mono font-bold bg-slate-200 text-slate-700 px-1 rounded">EPPO: {bio.eppoCode}</span>}
                        <span
                          className={`px-1 rounded font-semibold ${
                            bio.type === 'Sedge' ? 'bg-amber-100 text-amber-800' : bio.type === 'Grass' ? 'bg-lime-100 text-lime-800' : 'bg-teal-100 text-teal-800'
                          }`}
                        >
                          {bio.type} ({bio.lifecycle})
                        </span>
                        {bio.regrowthRisk && <span className="text-rose-600 font-semibold">⚠️ Regrowth risk</span>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Bulk Photo Upload per Observation */}
        <div className="border border-slate-200 rounded-xl p-3 bg-white space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Camera className="w-4 h-4 text-emerald-600" />
              <span className="text-xs font-bold text-slate-700 uppercase">Observation Photos</span>
              {(obsForm.photos || []).length > 0 && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                  {obsForm.photos.length} photo{obsForm.photos.length !== 1 ? 's' : ''}
                </span>
              )}
            </div>
            <span className="text-[10px] text-slate-400">DAA {obsForm.daa !== '' && obsForm.daa !== null ? obsForm.daa : '?'}</span>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setObsDragOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setObsDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setObsDragOver(false);
              if (e.dataTransfer.files) handleBulkObsPhotoUpload(e.dataTransfer.files);
            }}
            onClick={() => bulkObsPhotoInputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-all ${
              obsDragOver ? 'border-emerald-500 bg-emerald-50/70 scale-[0.99]' : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100/70 hover:border-slate-300'
            }`}
          >
            <input
              ref={bulkObsPhotoInputRef}
              type="file"
              multiple
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) handleBulkObsPhotoUpload(e.target.files);
                e.target.value = '';
              }}
            />
            <div className="flex flex-col items-center justify-center gap-1.5 pointer-events-none">
              <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                <Camera className="w-4 h-4" />
              </div>
              <p className="text-xs font-semibold text-slate-700">
                Drag & drop multiple photos or <span className="text-emerald-600 underline">browse</span>
              </p>
              <p className="text-[10px] text-slate-400">Attach multiple field, canopy, or close-up photos to DAA {obsForm.daa || '?'}</p>
            </div>
          </div>

          {Array.isArray(obsForm.photos) && obsForm.photos.length > 0 && (
            <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 pt-1">
              {obsForm.photos.map((p, pIdx) => {
                const pSrc = typeof p === 'string' ? p : p.url || p.fileData;
                return (
                  <div key={p.id || pIdx} className="relative group rounded-lg overflow-hidden border border-slate-200 aspect-square bg-slate-100">
                    <img src={pSrc} alt={`Obs photo ${pIdx + 1}`} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setObsForm((prev) => ({
                            ...prev,
                            photos: prev.photos.filter((_, i) => i !== pIdx),
                          }));
                        }}
                        className="w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center hover:bg-red-700 shadow"
                        title="Remove photo"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="absolute bottom-1 left-1 text-[8px] bg-black/60 text-white px-1 rounded font-bold pointer-events-none">
                      #{pIdx + 1}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Weather conditions at observation */}
        <div className="border rounded-xl p-3 bg-slate-50 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-slate-600 uppercase flex items-center gap-1">
              <CloudRain className="w-3.5 h-3.5 text-blue-500" />
              Weather at Observation
            </p>
            {activeTrial?.Lat && activeTrial?.Lon && (
              <button
                type="button"
                onClick={() => fetchObsWeather(obsForm.date)}
                className="text-xs px-2 py-1 bg-blue-100 text-blue-700 rounded font-semibold hover:bg-blue-200 flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" /> Auto-fetch
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Temp (°C)</label>
              <input
                type="number"
                step="0.1"
                value={obsForm.weatherTemp}
                onChange={(e) => setObsForm((p) => ({ ...p, weatherTemp: e.target.value }))}
                placeholder="e.g. 24"
                className="w-full px-2 py-1.5 text-xs border rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Humidity (%)</label>
              <input
                type="number"
                min="0"
                max="100"
                value={obsForm.weatherHumidity}
                onChange={(e) => setObsForm((p) => ({ ...p, weatherHumidity: e.target.value }))}
                placeholder="e.g. 65"
                className="w-full px-2 py-1.5 text-xs border rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Wind (km/h)</label>
              <input
                type="number"
                min="0"
                step="0.1"
                value={obsForm.weatherWind}
                onChange={(e) => setObsForm((p) => ({ ...p, weatherWind: e.target.value }))}
                placeholder="e.g. 8"
                className="w-full px-2 py-1.5 text-xs border rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Rain (mm)</label>
              <input
                type="number"
                min="0"
                step="0.1"
                value={obsForm.weatherRain}
                onChange={(e) => setObsForm((p) => ({ ...p, weatherRain: e.target.value }))}
                placeholder="e.g. 0"
                className="w-full px-2 py-1.5 text-xs border rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400"
              />
            </div>
          </div>
          <div className="mt-2">
            <SprayWeatherRiskBadge
              weather={{
                temp: obsForm.weatherTemp,
                humidity: obsForm.weatherHumidity,
                wind: obsForm.weatherWind,
                rain: obsForm.weatherRain,
              }}
              formulation={activeTrial?.FormulationName || activeTrial?.FormulationID}
              activeCategory={activeTrial?.Category || state?.activeCategory}
              compact={true}
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Growth Stage (BBCH)</label>
          <select
            value={obsForm.bbchStage || ''}
            onChange={(e) => setObsForm({ ...obsForm, bbchStage: e.target.value })}
            className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400 mb-3"
          >
            <option value="">— Select Growth Stage —</option>
            {BBCH_STAGES.map((s) => (
              <option key={s.value} value={s.label}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        {/* Phytotoxicity fields */}
        <div className="border border-amber-200 rounded-xl p-3 bg-amber-50 space-y-3">
          <p className="text-xs font-bold text-amber-700 uppercase flex items-center gap-1">
            <Leaf className="w-3.5 h-3.5" /> Crop Injury / Phytotoxicity (optional)
          </p>
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Crop Injury / Phytotoxicity (%)</label>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={obsForm.phytotoxicityPct !== '' && obsForm.phytotoxicityPct != null ? obsForm.phytotoxicityPct : 0}
                onChange={(e) => setObsForm((p) => ({ ...p, phytotoxicityPct: e.target.value }))}
                className="flex-1 accent-amber-500"
              />
              <input
                type="number"
                min="0"
                max="100"
                step="1"
                value={obsForm.phytotoxicityPct || ''}
                onChange={(e) => setObsForm((p) => ({ ...p, phytotoxicityPct: e.target.value }))}
                className="w-16 px-2 py-1 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 text-center"
                placeholder="0"
              />
              <span className="text-xs text-amber-700 font-semibold">%</span>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Phytotoxicity Notes</label>
            <textarea
              rows="2"
              value={obsForm.phytotoxicityNotes || ''}
              onChange={(e) => setObsForm((p) => ({ ...p, phytotoxicityNotes: e.target.value }))}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="Describe symptoms, affected area, etc."
            />
          </div>
        </div>

        {/* Institutional / Regulatory R&D Sampling (Herbicide only) */}
        {activeCategory === 'herbicide' && (
        <details className="border border-emerald-200 rounded-xl bg-emerald-50/50 p-3 group">
          <summary className="text-xs font-bold text-emerald-800 uppercase flex items-center justify-between cursor-pointer select-none">
            <span className="flex items-center gap-1.5">
              <span>📋</span> Institutional Regulatory Data (5 Quadrats, Biomass, 0–10 Scale)
            </span>
            <span className="text-[10px] text-emerald-600 font-normal">Optional</span>
          </summary>
          <div className="mt-3 space-y-3 pt-2 border-t border-emerald-100">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Direct Weed Mortality (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={obsForm.weedMortalityPct || ''}
                  onChange={(e) => setObsForm((p) => ({ ...p, weedMortalityPct: e.target.value }))}
                  placeholder="e.g. 90.0"
                  className="w-full px-2.5 py-1.5 text-xs border rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">0–10 Crop Phytotoxicity Score</label>
                <input
                  type="number"
                  min="0"
                  max="10"
                  step="0.1"
                  value={obsForm.phytotoxicityScore10 || ''}
                  onChange={(e) => setObsForm((p) => ({ ...p, phytotoxicityScore10: e.target.value }))}
                  placeholder="e.g. 4.0"
                  className="w-full px-2.5 py-1.5 text-xs border rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Weed Fresh Biomass (g/m²)</label>
                <input
                  type="number"
                  step="0.1"
                  value={obsForm.freshBiomassGrams || ''}
                  onChange={(e) => setObsForm((p) => ({ ...p, freshBiomassGrams: e.target.value }))}
                  placeholder="e.g. 332.45"
                  className="w-full px-2.5 py-1.5 text-xs border rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Weed Dry Biomass (g/m²)</label>
                <input
                  type="number"
                  step="0.1"
                  value={obsForm.dryBiomassGrams || ''}
                  onChange={(e) => setObsForm((p) => ({ ...p, dryBiomassGrams: e.target.value }))}
                  placeholder="e.g. 78.62"
                  className="w-full px-2.5 py-1.5 text-xs border rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
            </div>

            <p className="text-[10px] text-emerald-700 italic">
              * Note: If left blank, these values will be automatically modeled and derived from your standard % Weed Cover and % Phytotoxicity for the 15-page Miklens Bio Dossier.
            </p>
          </div>
        </details>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Notes</label>
          <textarea
            rows="2"
            value={obsForm.notes}
            onChange={(e) => setObsForm({ ...obsForm, notes: e.target.value })}
            className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
          />
        </div>
        <div className="pt-3 flex justify-end gap-3 border-t">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">
            Cancel
          </button>
          <button type="submit" className="btn-primary px-5 py-2 rounded-lg text-sm font-semibold">
            Save Observation
          </button>
        </div>
      </form>
    </Modal>
  );
}
