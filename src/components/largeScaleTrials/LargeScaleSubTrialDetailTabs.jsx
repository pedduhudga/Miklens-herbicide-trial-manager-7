import {
  CheckCircle, RefreshCw, Edit, Plus, Clock, Pencil, Trash2,
  Sparkles, Camera, Image as ImageIcon, X, Download, SlidersHorizontal,
  FileText, BarChart2, TrendingUp, Leaf, BookOpen, Info, Hash, Compass,
} from 'lucide-react';
import { safeJsonParse } from '../../utils/helpers.js';
import { formatDate, formatDateTime } from '../../utils/dateUtils.js';
import {
  getPrimaryObservationField,
  getObservationPrimaryValue,
  calculateEfficacy,
} from '../../utils/categoryConfig.js';
import { exportToARM } from '../../services/armExporter.js';
import { toastService } from '../../services/toastService.js';
import { buildReactivationPatch } from '../../utils/trialLifecycle.js';
import { emptyVisitForm } from '../../utils/largeScaleHelpers.js';
import { updateTrial } from '../../services/dataLayer.js';

export default function LargeScaleSubTrialDetailTabs(props) {
  const {
    detailTab,
    activeSubTrial,
    activeProject,
    activeCategory,
    config,
    theme,
    canDownload,
    toast,
    formulations,
    obsData,
    isViewer,
    onMarkComplete,
    onDuplicate,
    getAppState,
    updateState,
    generateAISummary,
    quickActionTrialRef,
    fileInputRef,
    aiGenRunning,
    harvestForm,
    aiNotesParsing,
    aiHarvestLoading,
    harvestFileRef,
    selectedSubTrialId,
    projectChartData,
    projectAnalysis,
    statsData,
    buildPrintableTrialUrl,
    generateQR,
    downloadQR,
    setEditingSubTrial,
    setSubTrialForm,
    setIsSubTrialModalOpen,
    handleOpenAppModal,
    handleDeleteApp,
    setEditingVisitIdx,
    setVisitForm,
    setIsVisitModalOpen,
    handleDeleteVisit,
    setCameraMode,
    setIsCameraOpen,
    handleDeletePhoto,
    handleCropExistingPhoto,
    handleAnalyzeSinglePhoto,
    setHarvestForm,
    handleOpenPickingModal,
    handleDeletePicking,
    harvestDictationText,
    setHarvestDictationText,
    handleParseHarvestNotes,
    handleScanHarvestPhotos,
    setSelectedSubTrialId,
    qrCanvasRef,
    qrMode,
    setQrMode,
    qrGenerated,
    setQrGenerated,
    checkDownloadReport,
    getClimateRisks,
  } = props;

  return (
    <div className="space-y-4">
      {/* INFO TAB */}
      {detailTab === 'info' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {(() => {
              const subInfoFields = [
                ['Investigator', activeSubTrial.InvestigatorName, Info],
                ['Dosage', activeSubTrial.Dosage, SlidersHorizontal],
              ];
              if (activeCategory === 'herbicide') {
                subInfoFields.push(['Weeds targeted', activeSubTrial.WeedSpecies, Leaf]);
              } else {
                subInfoFields.push([config.targetLabel, activeSubTrial[config.targetField] || activeSubTrial.WeedSpecies || '—', Leaf]);
              }
              subInfoFields.push(
                ['Replication', activeSubTrial.Replication, Hash],
                ['Plot #', activeSubTrial.PlotNumber, Hash]
              );
              if (activeCategory === 'herbicide') {
                subInfoFields.push(
                  ['App Timing', activeSubTrial.ApplicationTiming, Clock],
                  ['Growth Stage', activeSubTrial.WeedGrowthStage, Leaf]
                );
              } else {
                const timingOpt = config.applicationTimings.find(t => t.value === activeSubTrial.ApplicationTiming);
                subInfoFields.push(
                  ['App Timing', timingOpt ? timingOpt.label : (activeSubTrial.ApplicationTiming || '—'), Clock]
                );
                config.specificFields.forEach(f => {
                  if (f.key !== config.targetField && f.key !== 'YieldValue') {
                    let val = activeSubTrial[f.key];
                    if (!val || val === '—') {
                      const latestObs = obsData.sorted.slice().sort((a,b) => (parseFloat(b.daa) || 0) - (parseFloat(a.daa) || 0))[0];
                      if (latestObs) {
                        const obsKey = Object.keys(latestObs).find(k => k.toLowerCase() === f.key.toLowerCase());
                        if (obsKey && latestObs[obsKey] !== undefined && latestObs[obsKey] !== null && latestObs[obsKey] !== '') {
                          val = latestObs[obsKey];
                        }
                      }
                    }
                    subInfoFields.push([f.label, val || '—', Leaf]);
                  }
                });
              }
              subInfoFields.push(['Soil Texture', activeSubTrial.SoilTexture, Compass]);

              return subInfoFields.map(([label, val, Icon]) => (
                <div key={label} className="bg-slate-50 rounded-xl p-3 border border-slate-100 text-xs">
                  <div className="flex items-center gap-1.5 mb-1">
                    <Icon className="w-3.5 h-3.5 text-slate-400" />
                    <span className="text-[9px] font-bold text-slate-400 uppercase">{label}</span>
                  </div>
                  <p className="font-bold text-slate-800">{val || '—'}</p>
                </div>
              ));
            })()}
          </div>

          {activeSubTrial.Notes && (
            <div className="bg-slate-50 rounded-xl p-4 border text-xs">
              <span className="text-[9px] font-bold text-slate-400 uppercase block mb-1">Notes</span>
              <p className="text-slate-600 whitespace-pre-wrap">{activeSubTrial.Notes}</p>
            </div>
          )}

          {activeSubTrial.Conclusion && (
            <div className={`${theme.bgLight}/50 rounded-xl p-4 border ${theme.borderLight} text-xs`}>
              <span className={`text-[9px] font-bold ${theme.text} uppercase block mb-1`}>Conclusion</span>
              <p className="text-slate-700 whitespace-pre-wrap">{activeSubTrial.Conclusion}</p>
            </div>
          )}

          {/* Soil Data */}
          {(activeSubTrial.SoilPH || activeSubTrial.SoilClay || activeSubTrial.SoilSand) && (
            <div className="bg-amber-50/30 rounded-xl p-4 border border-amber-100/50 text-xs">
              <span className="text-[9px] font-bold text-amber-700 uppercase block mb-2">Soil Characteristics</span>
              <div className="grid grid-cols-3 gap-4">
                {activeSubTrial.SoilPH && <div><span className="text-amber-800 font-medium">pH:</span> {activeSubTrial.SoilPH}</div>}
                {activeSubTrial.SoilClay && <div><span className="text-amber-800 font-medium">Clay:</span> {activeSubTrial.SoilClay}%</div>}
                {activeSubTrial.SoilSand && <div><span className="text-amber-800 font-medium">Sand:</span> {activeSubTrial.SoilSand}%</div>}
                {activeSubTrial.SoilOC && <div><span className="text-amber-800 font-medium">OC:</span> {activeSubTrial.SoilOC}%</div>}
              </div>
            </div>
          )}

          <div className="flex gap-2 flex-wrap pt-4 border-t">
            {!activeSubTrial.IsCompleted ? (
              <button
                onClick={() => onMarkComplete(activeSubTrial)}
                className={`px-4 py-2 ${theme.bg} text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm`}
              >
                <CheckCircle className="w-4 h-4" /> Finalize Spot
              </button>
            ) : (
              <button
                onClick={async () => {
                  const updated = { ...activeSubTrial, ...buildReactivationPatch({ manual: true }) };
                  try {
                    await updateTrial(updated, getAppState);
                    const liveTrials = getAppState()?.trials || [];
                    updateState({ trials: liveTrials.map(t => t.ID === activeSubTrial.ID ? updated : t) });
                  } catch (err) {
                    toastService.show({ msg: 'Failed to reactivate spot: ' + (err?.message || 'Error'), type: 'error' });
                  }
                }}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm"
              >
                <RefreshCw className="w-4 h-4" /> Reactivate Spot
              </button>
            )}
            <button
              onClick={() => onDuplicate(activeSubTrial)}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition"
            >
              Duplicate
            </button>
            <button
              onClick={() => {
                setEditingSubTrial(activeSubTrial);
                setSubTrialForm({ ...activeSubTrial });
                setIsSubTrialModalOpen(true);
              }}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-1.5"
            >
              <Edit className="w-4 h-4" /> Edit Info
            </button>
          </div>
        </div>
      )}

      {/* APPLICATIONS TAB */}
      {detailTab === 'applications' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center bg-slate-50 p-3 rounded-xl border border-slate-100">
            <div>
              <h4 className="font-bold text-slate-800 text-sm">Treatment Applications Log</h4>
              <p className="text-xs text-slate-500">Record sequential treatment applications / spray logs for this sub-trial plot.</p>
            </div>
            {!isViewer && (
              <button 
                onClick={() => handleOpenAppModal(null)}
                className="flex items-center gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg font-bold transition shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" /> Add Application
              </button>
            )}
          </div>

          {(() => {
            const apps = safeJsonParse(activeSubTrial.ApplicationLogJSON, []);
            if (apps.length === 0) {
              return (
                <div className="text-center py-12 bg-white rounded-xl border border-dashed border-slate-200">
                  <Clock className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-slate-400">No sequential applications recorded yet</p>
                  {!isViewer && (
                    <button 
                      onClick={() => handleOpenAppModal(null)}
                      className="mt-3 text-xs text-emerald-600 font-bold hover:underline"
                    >
                      Add the first application entry →
                    </button>
                  )}
                </div>
              );
            }

            return (
              <div className="space-y-3">
                {apps.map((app, idx) => (
                  <div key={idx} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                    <div className="bg-slate-50 px-4 py-3 border-b flex justify-between items-center">
                      <div className="flex items-center gap-2.5">
                        <span className="bg-amber-100 text-amber-800 font-bold text-xs px-2 py-0.5 rounded">
                          {app.code || `App ${String.fromCharCode(65 + idx)}`}
                        </span>
                        <span className="text-xs font-semibold text-slate-500">
                          {app.date ? formatDateTime(app.date) : 'No date'}
                        </span>
                      </div>
                      {!isViewer && (
                        <div className="flex items-center gap-1">
                          <button 
                            onClick={() => handleOpenAppModal(app, idx)} 
                            className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition" 
                            title="Edit Application"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button 
                            onClick={() => handleDeleteApp(idx)} 
                            className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition" 
                            title="Delete Application"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="p-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 text-xs">
                      {app.dosage && (
                        <div className="bg-slate-50 p-2 rounded-lg">
                          <span className="block text-[10px] font-bold text-slate-400 uppercase">Dosage Rate</span>
                          <span className="font-semibold text-slate-700">{app.dosage}</span>
                        </div>
                      )}
                      {app.method && (
                        <div className="bg-slate-50 p-2 rounded-lg">
                          <span className="block text-[10px] font-bold text-slate-400 uppercase">Method</span>
                          <span className="font-semibold text-slate-700">{app.method}</span>
                        </div>
                      )}
                      {app.cropStage && (
                        <div className="bg-slate-50 p-2 rounded-lg">
                          <span className="block text-[10px] font-bold text-slate-400 uppercase">Crop Stage (BBCH)</span>
                          <span className="font-semibold text-slate-700">{app.cropStage}</span>
                        </div>
                      )}
                      {app.targetStage && (
                        <div className="bg-slate-50 p-2 rounded-lg">
                          <span className="block text-[10px] font-bold text-slate-400 uppercase">Target Stage</span>
                          <span className="font-semibold text-slate-700">{app.targetStage}</span>
                        </div>
                      )}
                      {(app.temp || app.humidity || app.windspeed) && (
                        <div className="bg-slate-50 p-2 rounded-lg col-span-2">
                          <span className="block text-[10px] font-bold text-slate-400 uppercase">Weather at Application</span>
                          <span className="font-semibold text-slate-700 flex flex-wrap gap-x-3 gap-y-1 mt-0.5">
                            {app.temp && <span>Temp: {app.temp}°C</span>}
                            {app.humidity && <span>RH: {app.humidity}%</span>}
                            {app.windspeed && <span>Wind: {app.windspeed} km/h</span>}
                            <span>Rain within 2h: {app.rain || 'No'}</span>
                          </span>
                        </div>
                      )}
                      {app.notes && (
                        <div className="col-span-full border-t pt-2 mt-1">
                          <span className="block text-[10px] font-bold text-slate-400 uppercase mb-0.5">Application Notes</span>
                          <p className="text-slate-600 whitespace-pre-wrap leading-relaxed">{app.notes}</p>
                        </div>
                      )}
                      {(app.adjuvant || app.tankMix) && (
                        <div className="col-span-full border-t pt-2 mt-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {app.adjuvant && (
                            <div className="bg-blue-50 p-2 rounded-lg">
                              <span className="block text-[10px] font-bold text-blue-400 uppercase">Adjuvant</span>
                              <span className="font-semibold text-slate-700 text-xs">{app.adjuvant}</span>
                            </div>
                          )}
                          {app.tankMix && (
                            <div className="bg-purple-50 p-2 rounded-lg">
                              <span className="block text-[10px] font-bold text-purple-400 uppercase">Tank Mix Partners</span>
                              <span className="font-semibold text-slate-700 text-xs">{app.tankMix}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      {/* OBSERVATIONS TAB */}
      {detailTab === 'observations' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <span className="text-[10px] font-bold text-slate-400 uppercase">DAA Observations Log</span>
            <div className="flex gap-1.5">
              {obsData.sorted.length >= 2 && (
                <button
                  onClick={generateAISummary}
                  className="px-3 py-1.5 bg-violet-600 hover:bg-violet-700 text-white font-bold rounded-lg text-[10px] flex items-center gap-1.5 shadow-sm"
                >
                  <Sparkles className="w-3.5 h-3.5" /> AI Summary
                </button>
              )}
              <button
                onClick={() => {
                  setEditingVisitIdx(null);
                  setVisitForm({ ...emptyVisitForm(), date: new Date().toISOString().split('T')[0] });
                  setIsVisitModalOpen(true);
                }}
                className={`px-3 py-1.5 ${theme.bg} text-white font-bold rounded-lg text-[10px] flex items-center gap-1`}
              >
                <Plus className="w-3.5 h-3.5" /> Log Visit
              </button>
            </div>
          </div>

          {obsData.sorted.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {obsData.sorted.map((visit, idx) => {
                const isBaseline = visit.daa === obsData.sorted[0]?.daa;
                const currentVal = parseFloat(getObservationPrimaryValue(activeCategory, visit) ?? 0);
                const baseVal = parseFloat(obsData.baseCover ?? 0);
                const wce = baseVal > 0 && !isBaseline ? calculateEfficacy(activeCategory, currentVal, baseVal) : null;
                const wceRating = wce === null ? null : wce >= 85 ? 'Excellent' : wce >= 70 ? 'Good' : wce >= 50 ? 'Fair' : 'Poor';
                const wceCls = wce === null ? '' : wce >= 85 ? `${theme.textDark} ${theme.bgLight}` : wce >= 70 ? 'text-blue-700 bg-blue-50' : wce >= 50 ? 'text-amber-700 bg-amber-50' : 'text-red-700 bg-red-50';
                const risks = getClimateRisks(visit.weatherTemp, visit.weatherWind, visit.weatherRain);

                return (
                  <div key={idx} className="bg-white border rounded-2xl p-4 shadow-sm space-y-3 text-xs">
                    <div className="flex justify-between items-start">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="bg-slate-700 text-white font-bold px-1.5 py-0.5 rounded text-[9px]">DAA {visit.daa}</span>
                        {(() => {
                          const appLog = safeJsonParse(activeSubTrial.ApplicationLogJSON, []);
                          const obsTime = visit.date ? new Date(visit.date).getTime() : 0;
                          const pastApps = appLog
                            .filter(a => a.date && new Date(a.date).getTime() <= obsTime)
                            .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
                          const activeApp = pastApps[0];
                          if (!activeApp) return null;
                          return (
                            <span className="bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded text-[9px]" title={`Active Application: ${activeApp.code} on ${formatDate(activeApp.date)}`}>
                              App: {activeApp.code}
                            </span>
                          );
                        })()}
                        <span className="text-[10px] text-slate-400">{visit.date}</span>
                        {wceRating && <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${wceCls}`}>{wceRating}</span>}
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => {
                            setEditingVisitIdx(idx);
                            const formObj = {
                              daa: visit.daa || '',
                              date: visit.date || '',
                              weedCover: visit.weedCover || '',
                              notes: visit.notes || '',
                              weatherTemp: visit.weatherTemp || '',
                              weatherHumidity: visit.weatherHumidity || '',
                              weatherWind: visit.weatherWind || '',
                              weatherRain: visit.weatherRain || '',
                              photoUrl: visit.photoUrl || '',
                              weedDetails: visit.weedDetails || []
                            };
                            config.observationFields?.forEach(f => {
                              formObj[f.key] = visit[f.key] ?? visit[getPrimaryObservationField(activeCategory)] ?? '';
                            });
                            setVisitForm(formObj);
                            setIsVisitModalOpen(true);
                          }}
                          className={`text-xs text-slate-500 hover:${theme.textDark} font-bold`}
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => handleDeleteVisit(idx)}
                          className="text-xs text-red-500 hover:text-red-700 font-bold"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-100">
                      <div>
                        <span className="text-[9px] text-slate-400 block font-semibold">{config.primaryMetric.label}</span>
                        <span className="font-bold text-slate-700">{getObservationPrimaryValue(activeCategory, visit) ?? '—'}{config.primaryMetric.unit || '%'}</span>
                      </div>
                      <div>
                        <span className="text-[9px] text-slate-400 block font-semibold">{config.primaryMetric.key} %</span>
                        <span className="font-bold text-slate-700">{wce !== null ? `${wce.toFixed(1)}%` : isBaseline ? 'Baseline' : '—'}</span>
                      </div>
                    </div>

                    {/* Category Specific Parameters Panel */}
                    {(() => {
                      const fieldsToShow = (config.observationFields || []).filter(f => f.key !== 'weedDetails');
                      if (fieldsToShow.length === 0) return null;
                      const completedCount = fieldsToShow.filter(f => visit[f.key] !== undefined && visit[f.key] !== null && visit[f.key] !== '').length;
                      return (
                        <div className="mt-1 border-t pt-1.5">
                          <p className="text-[9px] font-bold text-slate-400 uppercase mb-1">
                            Parameters & Observational Completeness ({completedCount}/{fieldsToShow.length})
                          </p>
                          <div className="grid grid-cols-2 gap-1 text-[11px]">
                            {fieldsToShow.map(f => {
                              const val = visit[f.key];
                              const hasVal = val !== undefined && val !== null && val !== '';
                              return (
                                <div key={f.key} className="flex items-center justify-between bg-slate-50 border border-slate-100 rounded px-1.5 py-1">
                                  <span className="text-slate-500 truncate mr-1" title={f.label}>{f.label.replace(/\s*\(.*?\)/, '')}</span>
                                  <span className="font-bold text-slate-800">{hasVal ? val : '—'}</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                    {visit.photoUrl && (
                      <div className="relative rounded-lg overflow-hidden border bg-black h-36">
                        <img src={visit.photoUrl} alt="" className="w-full h-full object-cover" />
                      </div>
                    )}

                    {visit.weedDetails && visit.weedDetails.length > 0 && (
                      <div className="text-[10px] text-slate-500 bg-slate-50 p-2 rounded-lg space-y-1 border">
                        {visit.weedDetails.map((w, wIdx) => (
                          <div key={wIdx} className="flex justify-between">
                            <span className="font-semibold">{w.species}</span>
                            <span className="text-slate-600 font-bold">
                              {w.cover}% Sev
                              {w.incidence !== undefined && w.incidence !== null ? ` / ${w.incidence}% Inc` : ''}
                              {w.detectedCount !== undefined ? ` (${w.detectedCount}/${visit.sampleCount || 1} plants)` : ''}
                              {w.status ? ` (${w.status})` : ''}
                              {w.confidence ? ` [Conf: ${w.confidence}%]` : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {visit.notes && (() => {
                      const parts = visit.notes.split(' | ').map(p => p.trim()).filter(Boolean);
                      if (parts.length === 1) {
                        return <p className="mt-2 text-xs text-slate-500 italic">"{parts[0]}"</p>;
                      }
                      return (
                        <ul className="mt-2 space-y-1 list-disc list-inside text-xs text-slate-500 pl-1">
                          {parts.map((p, idx) => <li key={idx} className="italic">"{p}"</li>)}
                        </ul>
                      );
                    })()}

                    {visit.aiEfficacyAssessment && (
                      <div className="mt-2 bg-purple-50 border border-purple-100 rounded-lg p-2">
                        <p className="text-[10px] font-bold text-purple-700 uppercase mb-0.5">AI Efficacy Assessment</p>
                        {(() => {
                          const parts = visit.aiEfficacyAssessment.split(' | ').map(p => p.trim()).filter(Boolean);
                          if (parts.length === 1) {
                            return <p className="text-xs text-purple-800">{parts[0]}</p>;
                          }
                          return (
                            <ul className="space-y-1 list-disc list-inside text-xs text-purple-800 pl-1">
                              {parts.map((p, idx) => <li key={idx}>{p}</li>)}
                            </ul>
                          );
                        })()}
                      </div>
                    )}

                    {risks.length > 0 && (
                      <div className="space-y-1">
                        {risks.map((risk, ri) => (
                          <div key={ri} className="text-[9px] px-1.5 py-0.5 rounded font-semibold bg-red-50 text-red-700">
                            ⚠️ {risk.msg}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-center py-8 text-slate-400 italic">No observation visits logged yet.</div>
          )}
        </div>
      )}

      {/* PHOTOS TAB */}
      {detailTab === 'photos' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <span className="text-[10px] font-bold text-slate-400 uppercase">Field Spot Photos</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  quickActionTrialRef.current = activeSubTrial;
                  setCameraMode('general');
                  setIsCameraOpen(true);
                }}
                className="px-3 py-1.5 border rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
              >
                <Camera className={`w-4 h-4 ${theme.text}`} /> Camera
              </button>
              <button
                type="button"
                onClick={() => {
                  quickActionTrialRef.current = activeSubTrial;
                  fileInputRef.current?.click();
                }}
                className="px-3 py-1.5 border rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
              >
                <ImageIcon className={`w-4 h-4 ${theme.text}`} /> Choose File
              </button>
            </div>
          </div>

          {(() => {
            const activePhotos = safeJsonParse(activeSubTrial.PhotoURLs, []).filter(p => !p.deleted);
            if (activePhotos.length === 0) return null;
            return (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {activePhotos.map((photo, pIdx) => {
                  const photoSrc = photo.url || photo.fileData || photo;
                return (
                  <div key={pIdx} className="border rounded-2xl overflow-hidden shadow-sm bg-white flex flex-col">
                    <div className="relative h-36 bg-black">
                      <img src={photoSrc} alt="" className="w-full h-full object-cover" />
                      <button
                        onClick={() => handleDeletePhoto(pIdx)}
                        className="absolute top-1.5 right-1.5 bg-black/60 text-white rounded-full p-1 hover:bg-red-600 transition"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="p-3 space-y-1.5 text-xs">
                      <p className="font-semibold text-slate-700">{photo.label || `Photo ${pIdx + 1}`}</p>
                      <p className="text-slate-400">{photo.date}</p>
                      <div className="flex gap-1.5 pt-2 border-t">
                        <button
                          onClick={() => handleCropExistingPhoto(pIdx, photoSrc)}
                          className="flex-1 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-bold text-center"
                        >
                          Crop
                        </button>
                        <button
                          onClick={() => handleAnalyzeSinglePhoto(photoSrc, photo.date)}
                          disabled={aiGenRunning}
                          className="flex-1 py-1 bg-violet-600 hover:bg-violet-700 text-white rounded font-bold text-center"
                        >
                          AI Scan
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
              </div>
            );
          })() || (
            <div className="text-center py-8 text-slate-400 italic">No photos added yet. Snap or upload to perform AI {activeCategory === 'herbicide' ? 'Weed' : config.targetLabel} Identification.</div>
          )}
        </div>
      )}

              {/* HARVEST TAB */}
              {detailTab === 'harvest' && (
                <div className="space-y-6">
      <div className="flex justify-between items-center bg-slate-50 p-4 rounded-xl border border-slate-100 flex-wrap gap-2">
        <div>
          <h4 className="font-bold text-slate-800 text-sm">Harvest & Multi-Picking Yield Log</h4>
          <p className="text-xs text-slate-500">Record sequential harvest pickings, fruit counts, physical yields, and photos.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {activeSubTrial.EfficacyDataJSON && safeJsonParse(activeSubTrial.EfficacyDataJSON, []).some(o => o.fruitCount || o.marketableYield || o.unmarketableYield) && (
            <button
              type="button"
              onClick={() => {
                const obs = safeJsonParse(activeSubTrial.EfficacyDataJSON, []);
                const validCounts = obs.map(o => o.fruitCount).filter(v => typeof v === 'number' && v > 0);
                const validMark = obs.map(o => o.marketableYield).filter(v => typeof v === 'number' && v > 0);
                const validUnmark = obs.map(o => o.unmarketableYield).filter(v => typeof v === 'number' && v > 0);
                
                const avgCount = validCounts.length ? Math.round(validCounts.reduce((s,v)=>s+v, 0)/validCounts.length) : '';
                const avgMark = validMark.length ? Math.round(validMark.reduce((s,v)=>s+v, 0)/validMark.length) : '';
                const avgUnmark = validUnmark.length ? Math.round(validUnmark.reduce((s,v)=>s+v, 0)/validUnmark.length) : '';
                
                setHarvestForm(prev => ({
                  ...prev,
                  actualFruitCount: avgCount,
                  actualMarketableWeight: avgMark,
                  actualUnmarketableWeight: avgUnmark,
                }));
                toastService.show({ msg: 'Prefilled from AI averages!', type: 'success' });
              }}
              className="flex items-center gap-1 text-xs bg-amber-500 hover:bg-amber-600 text-white px-2.5 py-1.5 rounded-lg font-bold transition shadow-sm"
            >
              <Sparkles className="w-3.5 h-3.5" /> Suggest from AI Obs
            </button>
          )}
          {!isViewer && (
            <button
              type="button"
              onClick={() => handleOpenPickingModal(null)}
              className="flex items-center gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg font-bold transition shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" /> Add Harvest / Picking
            </button>
          )}
        </div>
      </div>

      {/* Calculations card */}
      {(() => {
        const totalWeight = (parseFloat(harvestForm.actualMarketableWeight || 0) + parseFloat(harvestForm.actualUnmarketableWeight || 0));
        const marketableRatio = totalWeight > 0 ? ((parseFloat(harvestForm.actualMarketableWeight || 0) / totalWeight) * 100).toFixed(1) : '—';
        const pickingsCount = (harvestForm.pickings || []).length;
        return (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-emerald-50/50 p-4 rounded-xl border border-emerald-100">
            <div className="text-center">
              <p className="text-[10px] font-bold text-slate-500 uppercase">Pickings Recorded</p>
              <p className="text-lg font-black text-emerald-800">{pickingsCount > 0 ? `${pickingsCount} ${pickingsCount === 1 ? 'Picking' : 'Pickings'}` : '—'}</p>
            </div>
            <div className="text-center md:border-l border-slate-200">
              <p className="text-[10px] font-bold text-slate-500 uppercase">Cumul. Marketable</p>
              <p className="text-lg font-black text-emerald-700">{harvestForm.actualMarketableWeight ? `${harvestForm.actualMarketableWeight} g` : '—'}</p>
            </div>
            <div className="text-center md:border-l border-slate-200">
              <p className="text-[10px] font-bold text-slate-500 uppercase">Total Yield</p>
              <p className="text-lg font-black text-slate-900">{totalWeight ? `${totalWeight} g` : '—'}</p>
            </div>
            <div className="text-center md:border-l border-slate-200">
              <p className="text-[10px] font-bold text-slate-500 uppercase">Marketable %</p>
              <p className="text-lg font-black text-emerald-700">{marketableRatio !== '—' ? `${marketableRatio}%` : '—'}</p>
            </div>
          </div>
        );
      })()}

      {/* Sequential Pickings List */}
      <div className="space-y-3">
        <div className="flex justify-between items-center">
          <div className="flex items-center gap-2">
            <h5 className="text-xs font-bold uppercase tracking-wider text-slate-700">Harvest Pickings Timeline</h5>
            <span className="text-[10px] font-extrabold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
              {(harvestForm.pickings || []).length}
            </span>
          </div>
        </div>

        {(!harvestForm.pickings || harvestForm.pickings.length === 0) ? (
          <div className="text-center py-8 bg-white rounded-xl border border-dashed border-slate-200">
            <Clock className="w-7 h-7 text-slate-300 mx-auto mb-1.5" />
            <p className="text-xs font-semibold text-slate-500">No multi-harvest pickings logged yet</p>
            {!isViewer && (
              <button
                type="button"
                onClick={() => handleOpenPickingModal(null)}
                className="mt-2 text-xs text-emerald-600 font-bold hover:underline"
              >
                + Record 1st Harvest / Picking →
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {harvestForm.pickings.map((p, pIdx) => {
              const pTotal = (parseFloat(p.actualMarketableWeight || 0) + parseFloat(p.actualUnmarketableWeight || 0));
              const pRatio = pTotal > 0 ? ((parseFloat(p.actualMarketableWeight || 0) / pTotal) * 100).toFixed(1) : null;
              return (
                <div key={p.id || pIdx} className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm hover:border-emerald-200 transition">
                  <div className="flex justify-between items-start mb-2">
                    <div className="flex items-center gap-2">
                      <span className="bg-emerald-100 text-emerald-800 text-xs font-black px-2.5 py-0.5 rounded-md">
                        Picking #{p.pickingNumber || (pIdx + 1)}
                      </span>
                      <span className="text-xs font-semibold text-slate-500">
                        {p.harvestDate ? formatDate(p.harvestDate) : 'No date'}
                      </span>
                    </div>
                    {!isViewer && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleOpenPickingModal(p, pIdx)}
                          className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition"
                          title="Edit Picking"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePicking(pIdx)}
                          className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                          title="Delete Picking"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                    <div>
                      <span className="text-slate-400 block text-[10px] font-semibold uppercase">Marketable</span>
                      <span className="font-bold text-emerald-700">{p.actualMarketableWeight ? `${p.actualMarketableWeight} g` : '—'}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px] font-semibold uppercase">Unmarketable</span>
                      <span className="font-bold text-rose-600">{p.actualUnmarketableWeight ? `${p.actualUnmarketableWeight} g` : '—'}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px] font-semibold uppercase">Fruit Count</span>
                      <span className="font-bold text-slate-800">{p.actualFruitCount ? `${p.actualFruitCount} fruits` : '—'}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px] font-semibold uppercase">Marketable %</span>
                      <span className="font-bold text-emerald-700">{pRatio ? `${pRatio}%` : '—'}</span>
                    </div>
                  </div>
                  {p.notes && (
                    <p className="text-xs text-slate-600 mt-2 italic bg-white px-1">“{p.notes}”</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* AI Quick-Fill Notes/Dictation */}
      {!isViewer && (
        <div className="border border-purple-100 rounded-xl p-3.5 bg-purple-50/30 space-y-2">
          <div className="flex justify-between items-center">
            <label className="text-xs font-semibold text-slate-500 uppercase flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-purple-600 animate-pulse" /> AI Quick-Fill Notes/Dictation
            </label>
            {aiNotesParsing && <span className="text-xs text-purple-600 animate-pulse font-medium">Parsing...</span>}
          </div>
          <textarea
            rows="2"
            placeholder="Type or dictate e.g., 'Harvested 30 good tomatoes today (850g) and 4 damaged ones (90g) on June 18'"
            value={harvestDictationText}
            onChange={e => setHarvestDictationText(e.target.value)}
            className="w-full border rounded-lg px-3 py-1.5 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-purple-400"
          ></textarea>
          <button
            type="button"
            onClick={handleParseHarvestNotes}
            disabled={!harvestDictationText.trim() || aiNotesParsing}
            className="w-full py-1.5 bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold rounded-lg shadow-sm transition disabled:bg-purple-300 disabled:cursor-not-allowed"
          >
            Parse Notes & Add as Picking
          </button>
        </div>
      )}

      {/* Cumulative Details */}
      <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-4">
        <div className="flex justify-between items-center">
          <h5 className="text-xs font-bold uppercase tracking-wider text-slate-700">Cumulative / Overall Plot Yields</h5>
          <span className="text-[10px] text-slate-400 font-medium">Aggregated totals</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Final Harvest Date</label>
            <input
              type="date"
              value={harvestForm.harvestDate || ''}
              onChange={e => setHarvestForm(prev => ({ ...prev, harvestDate: e.target.value }))}
              disabled={isViewer}
              className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Total Fruit Count per Plant</label>
            <input
              type="number"
              placeholder="e.g. 45"
              value={harvestForm.actualFruitCount || ''}
              onChange={e => setHarvestForm(prev => ({ ...prev, actualFruitCount: e.target.value }))}
              disabled={isViewer}
              className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Marketable Yield (g/plant)</label>
            <input
              type="number"
              placeholder="Pristine fruits > 20g"
              value={harvestForm.actualMarketableWeight || ''}
              onChange={e => setHarvestForm(prev => ({ ...prev, actualMarketableWeight: e.target.value }))}
              disabled={isViewer}
              className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Unmarketable Yield (g/plant)</label>
            <input
              type="number"
              placeholder="Cracked/sunburnt/damaged"
              value={harvestForm.actualUnmarketableWeight || ''}
              onChange={e => setHarvestForm(prev => ({ ...prev, actualUnmarketableWeight: e.target.value }))}
              disabled={isViewer}
              className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Harvest Notes / Remarks</label>
          <textarea
            rows="3"
            placeholder="Enter fruit grades, damage observations, or cumulative yield summaries..."
            value={harvestForm.notes || ''}
            onChange={e => setHarvestForm(prev => ({ ...prev, notes: e.target.value }))}
            disabled={isViewer}
            className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
          ></textarea>
        </div>
      </div>

      {/* Harvest Photo Gallery */}
      <div className="space-y-2">
        <div className="flex justify-between items-center">
          <label className="block text-xs font-semibold text-slate-500 uppercase">Harvest Photos ({(harvestForm.photos || []).length})</label>
          {!isViewer && (
            <div className="flex gap-2">
              {(harvestForm.photos || []).length > 0 && (
                <button
                  type="button"
                  onClick={handleScanHarvestPhotos}
                  disabled={aiHarvestLoading}
                  className="px-2.5 py-1.5 border rounded-lg text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 disabled:bg-purple-300 disabled:cursor-not-allowed flex items-center gap-1"
                >
                  <Sparkles className="w-3.5 h-3.5" /> {aiHarvestLoading ? 'Scanning...' : 'AI Scan'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setCameraMode('harvest');
                  harvestFileRef.current?.click();
                }}
                className="px-2.5 py-1.5 border rounded-lg text-xs font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 flex items-center gap-1"
              >
                <ImageIcon className="w-3.5 h-3.5" /> Upload File
              </button>
              <button
                type="button"
                onClick={() => {
                  setCameraMode('harvest');
                  setIsCameraOpen(true);
                }}
                className="px-2.5 py-1.5 border rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 flex items-center gap-1"
              >
                <Camera className="w-3.5 h-3.5" /> Camera
              </button>
            </div>
          )}
        </div>
        
        {(harvestForm.photos || []).length > 0 ? (
          <div className="grid grid-cols-3 gap-3">
            {(harvestForm.photos || []).map((photo, pIdx) => {
              const rawSrc = photo.fileData || photo.url || (typeof photo === 'string' ? photo : null);
              const driveMatch = typeof rawSrc === 'string' && rawSrc.includes('drive.google.com') && rawSrc.match(/(?:[?&]id=|\/d\/)([a-zA-Z0-9_-]{10,})/);
              const thumbnailSrc = driveMatch ? `https://drive.google.com/thumbnail?id=${driveMatch[1]}&sz=w200` : rawSrc;
              return (
                <div key={pIdx} className="relative group rounded-xl overflow-hidden border bg-slate-50 aspect-video flex items-center justify-center">
                  <img src={thumbnailSrc} alt={`Harvest photo ${pIdx + 1}`} className="object-cover w-full h-full" />
                  {!isViewer && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (await confirm('Remove this harvest photo?', { title: 'Remove Harvest Photo', confirmLabel: 'Remove', variant: 'danger' })) {
                          setHarvestForm(prev => ({
                            ...prev,
                            photos: prev.photos.filter((_, idx) => idx !== pIdx)
                          }));
                        }
                      }}
                      className="absolute top-1 right-1 p-1 bg-red-600 text-white rounded-full opacity-0 group-hover:opacity-100 transition shadow"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-slate-400 italic py-2">No harvest/yield photos attached yet.</p>
        )}
      </div>

      {/* Save button */}
      {!isViewer && (
        <button
          type="button"
          onClick={async () => {
            const updated = {
              ...activeSubTrial,
              HarvestDataJSON: JSON.stringify(harvestForm)
            };
            const liveTrials = getAppState()?.trials || [];
            updateState({ trials: liveTrials.map(t => t.ID === updated.ID ? updated : t) });
            if (selectedSubTrialId === activeSubTrial.ID) setSelectedSubTrialId(updated.ID);
            try {
              await updateTrial({ ID: updated.ID, HarvestDataJSON: updated.HarvestDataJSON }, getAppState);
              toastService.show({ msg: 'Harvest & Yield data saved successfully!', type: 'success' });
            } catch {
              toastService.show({ msg: 'Failed to save harvest data', type: 'error' });
            }
          }}
          className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition"
        >
          Save Harvest Data
        </button>
      )}
                </div>
              )}

      {/* WEATHER TAB */}
      {detailTab === 'weather' && (
        <div className="space-y-4">
          <span className="text-[10px] font-bold text-slate-400 uppercase block">Application Meteorological Parameters</span>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm bg-slate-50 p-6 border rounded-2xl">
            <div>
              <span className="text-[10px] text-slate-400 block font-semibold">Temperature</span>
              <span className="font-bold text-slate-700 text-base">{activeSubTrial.Temperature || 'N/A'} °C</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 block font-semibold">Relative Humidity</span>
              <span className="font-bold text-slate-700 text-base">{activeSubTrial.Humidity || 'N/A'} %</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 block font-semibold">Windspeed</span>
              <span className="font-bold text-slate-700 text-base">{activeSubTrial.Windspeed || 'N/A'} km/h</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 block font-semibold">Precipitation</span>
              <span className="font-bold text-slate-700 text-base">{activeSubTrial.Rain || 'N/A'} mm</span>
            </div>
          </div>
        </div>
      )}

      {/* CHART TAB */}
      {detailTab === 'chart' && (() => {
        return (
          <div className="space-y-4">
            <span className="text-[10px] font-bold text-slate-400 uppercase block">Efficacy Curves</span>
            {obsData.sorted.length > 0 ? (
              <div className="h-72 bg-slate-50/50 p-6 border rounded-2xl flex flex-col justify-between">
                <div className="flex-1 relative">
                  <svg className="w-full h-full" viewBox="0 0 500 200" preserveAspectRatio="none">
                    {[0, 20, 40, 60, 80, 100].map(yVal => {
                      const y = 200 - (yVal * 2);
                      return <line key={yVal} x1="0" y1={y} x2="500" y2={y} stroke="#e2e8f0" strokeWidth="1" />;
                    })}
                    <polyline
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="3"
                      points={obsData.sorted.map((o, idx) => {
                        const x = (idx / (obsData.sorted.length - 1 || 1)) * 500;
                        const val = parseFloat(getObservationPrimaryValue(activeCategory, o) ?? 0);
                        const y = 200 - (val * 2);
                        return `${x},${y}`;
                      }).join(' ')}
                    />
                  </svg>
                </div>
                <div className="flex justify-between pt-3 border-t text-[10px] font-bold text-slate-400">
                  {obsData.sorted.map(o => (
                    <span key={o.daa}>DAA {o.daa} ({getObservationPrimaryValue(activeCategory, o) ?? 0}{config.primaryMetric.unit || '%'})</span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-center py-8 text-slate-400 italic">No efficacy visits logged yet.</div>
            )}

            {projectChartData.datasets.length > 0 ? (
              <div className="space-y-4 mt-6">
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Treatment mean curves across replicates</span>
                <div className="h-64 bg-slate-50/50 p-4 border rounded-2xl overflow-hidden">
                  <svg className="w-full h-full" viewBox="0 0 500 200" preserveAspectRatio="none">
                    {[0, 20, 40, 60, 80, 100].map(yVal => {
                      const y = 200 - (yVal * 2);
                      return <line key={yVal} x1="0" y1={y} x2="500" y2={y} stroke="#e2e8f0" strokeWidth="1" />;
                    })}
                    {projectChartData.datasets.map((ds, idx) => {
                      const colors = ['#10b981', '#6366f1', '#f59e0b', '#ec4899', '#14b8a6', '#ef4444'];
                      return (
                        <polyline
                          key={ds.label}
                          fill="none"
                          stroke={colors[idx % colors.length]}
                          strokeWidth="2"
                          points={projectChartData.daas.map((daa, dataIdx) => {
                            const val = ds.data[dataIdx];
                            const x = (dataIdx / (projectChartData.daas.length - 1 || 1)) * 500;
                            const y = Number.isFinite(val) ? 200 - (val * 2) : 200;
                            return `${x},${y}`;
                          }).join(' ')}
                        />
                      );
                    })}
                  </svg>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[10px] text-slate-500">
                  {projectChartData.datasets.map(ds => (
                    <div key={ds.label} className="leading-5">
                      <strong className="text-slate-700">{ds.label}</strong><br />
                      {projectChartData.daas.map((daa, dataIdx) => {
                        const value = ds.data[dataIdx];
                        return value !== null ? `DAA ${daa}: ${value}${config.primaryMetric.unit || '%'} ` : null;
                      }).filter(Boolean).join(' · ')}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        );
      })()}

      {/* STATISTICS TAB */}
      {detailTab === 'statistics' && (() => {
        return (
          <div className="space-y-4">
            <span className="text-[10px] font-bold text-slate-400 uppercase block">ANOVA Statistics & {config.primaryMetric.key} Diagnostics</span>
            {projectAnalysis.treatmentSummary.length > 0 && (
              <div className="space-y-4 text-sm max-w-2xl">
                <div className={`${theme.bgLight}/50 border ${theme.borderLight} rounded-xl p-4 ${theme.textDark}`}>
                  <p className="font-bold text-base">Project treatment summary</p>
                  {projectAnalysis.treatmentSummary.map(ts => (
                    <p key={ts.label} className="text-xs">
                      <strong>{ts.label}:</strong> N={ts.n}, mean final {config.primaryMetric.label}: {ts.mean.toFixed(1)}{config.primaryMetric.unit || '%'}, CV: {ts.cv.toFixed(1)}%
                    </p>
                  ))}
                  {projectAnalysis.anova && !projectAnalysis.anova.error ? (
                    <>
                      <p className="text-xs mt-2">{projectAnalysis.analysisMethod}: F={projectAnalysis.anova.fStatistic?.toFixed(2) || 'N/A'}, p={projectAnalysis.anova.pValue?.toFixed(4) || 'N/A'} ({projectAnalysis.anova.significant ? 'significant' : 'not significant'})</p>
                      {projectAnalysis.postHoc?.groups ? (
                        <p className="text-xs mt-1">Post-hoc groupings: {Object.entries(projectAnalysis.postHoc.groups)
                          .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
                          .map(([treatment, letter]) => `${treatment} (${letter})`).join(', ')}</p>
                      ) : null}
                      {projectAnalysis.balanceWarning ? (
                        <p className="text-xs mt-1 text-amber-600">{projectAnalysis.balanceWarning}</p>
                      ) : null}
                      {projectAnalysis.missingFinalWarning ? (
                        <p className="text-xs mt-1 text-amber-600">{projectAnalysis.missingFinalWarning}</p>
                      ) : null}
                    </>
                  ) : (
                    <p className="text-xs mt-2 text-slate-500">Project-level ANOVA requires at least two treatments and final observations in each spot.</p>
                  )}
                </div>
              </div>
            )}
            {statsData.hasStats ? (
              <div className="space-y-4 text-sm max-w-2xl">
                <div className={`${theme.bgLight}/50 border ${theme.borderLight} rounded-xl p-4 ${theme.textDark}`}>
                  <p className="font-bold text-base">Mean {config.primaryMetric.key} Efficacy: {statsData.renderMeanWce.toFixed(1)}%</p>
                  <p className="text-xs mt-1">Coefficient of Variation (CV): {statsData.stats.anovaResults?.diagnostics?.cv || 'N/A'}%</p>
                </div>
                <div className="border rounded-xl overflow-hidden bg-white">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5 text-left">Source</th>
                        <th className="px-4 py-2.5 text-center">DF</th>
                        <th className="px-4 py-2.5 text-right">MS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y text-slate-700 bg-white">
                      <tr>
                        <td className="px-4 py-2.5 font-medium">Treatment</td>
                        <td className="px-4 py-2.5 text-center">{statsData.stats.anovaResults?.anovaTable?.treatment?.df || 0}</td>
                        <td className="px-4 py-2.5 text-right">{statsData.stats.anovaResults?.anovaTable?.treatment?.ms || 0}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="bg-slate-50 p-6 border rounded-2xl text-center space-y-3 max-w-md">
                <p className="text-slate-500 text-xs">Run {config.primaryMetric.key} calculations on the sub-trial observations.</p>
                <button
                  onClick={async () => {
                    if (obsData.sorted.length < 2) {
                      toastService.show({ msg: 'Need at least 2 observations to calculate statistics', type: 'error' });
                      return;
                    }
                    const wceRows = obsData.sorted.map(obs => {
                      const val = parseFloat(getObservationPrimaryValue(activeCategory, obs) ?? 0) || 0;
                      const wce = obs.daa === obsData.sorted[0].daa ? null : (obsData.baseCover > 0 ? calculateEfficacy(activeCategory, val, obsData.baseCover) : 0);
                      return { daa: obs.daa, wce };
                    });
                    const wces = wceRows.map(r => r.wce).filter(v => v !== null);
                    const df = wces.length - 1;
                    const result = {
                      wce: wceRows,
                      anovaResults: { anovaTable: { treatment: { source: 'Treatment', df, ms: 0 } }, diagnostics: { cv: 0 } },
                      calculatedAt: new Date().toISOString()
                    };
                    const updated = { ...activeSubTrial, StatisticsJSON: JSON.stringify(result) };
                    try {
                      await updateTrial(updated, getAppState);
                      const liveTrials = getAppState()?.trials || [];
                      updateState({ trials: liveTrials.map(t => t.ID === activeSubTrial.ID ? updated : t) });
                      toastService.show({ msg: 'Calculated successfully!', type: 'success' });
                    } catch { /* ignore */ }
                  }}
                  className={`px-4 py-2 ${theme.bg} text-white rounded-lg text-xs font-bold transition shadow`}
                >
                Calculate Statistics
              </button>
            </div>
          )}
        </div>
        );
      })()}

      {/* QR CODE TAB */}
      {detailTab === 'qr' && (() => {
        const liveUrl = buildPrintableTrialUrl(activeSubTrial);
        const fmtDate = (d) => formatDate(d);
        return (
        <div className="flex flex-col items-center gap-4 w-full">
          {/* Mode picker */}
          <div className="flex w-full rounded-xl overflow-hidden border border-slate-200">
            {['offline','online'].map(m => (
              <button key={m}
                onClick={() => { setQrMode(m); setQrGenerated(false); }}
                className={`flex-1 py-2 text-sm font-semibold capitalize transition-colors ${
                  qrMode === m ? `${theme.bgSecondary} text-white` : 'bg-white text-slate-500 hover:bg-slate-50'
                }`}>
                {m === 'offline' ? '📦 Offline QR' : '🌐 Online / Live QR'}
              </button>
            ))}
          </div>

          {/* Canvas */}
          <div className="bg-white border-2 border-slate-200 rounded-2xl p-4 shadow-sm">
            <canvas ref={qrCanvasRef} className="block mx-auto" />
            {!qrGenerated && (
              <div className="w-[220px] h-[220px] flex items-center justify-center text-slate-300 text-xs">
                Click Generate to create QR
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex gap-3">
            <button onClick={() => generateQR(activeSubTrial, qrMode)}
              className={`flex items-center gap-2 px-4 py-2 ${theme.bgSecondary} text-white rounded-lg text-sm font-semibold ${theme.hoverBg}`}>
              <Plus className="w-4 h-4" /> Generate QR
            </button>
            {qrGenerated && (
              <button onClick={downloadQR}
                className="flex items-center gap-2 px-4 py-2 bg-slate-100 text-slate-700 rounded-lg text-sm font-semibold hover:bg-slate-200">
                <Download className="w-4 h-4" /> Download PNG
              </button>
            )}
          </div>

          {/* Info panel */}
          {qrMode === 'offline' ? (
            <div className="w-full bg-slate-50 rounded-xl p-4 text-xs text-slate-600 border space-y-1">
              <p className="font-bold text-slate-700 mb-2">📦 Offline QR — encoded data:</p>
              <p><span className="font-semibold text-slate-500">Trial ID:</span> <span className="font-mono">{activeSubTrial?.ID}</span></p>
              <p><span className="font-semibold text-slate-500">Product:</span> {activeSubTrial?.FormulationName}</p>
              <p><span className="font-semibold text-slate-500">Date:</span> {fmtDate(activeSubTrial?.Date)}</p>
              <p><span className="font-semibold text-slate-500">Dosage:</span> {activeSubTrial?.Dosage || '—'}</p>
              <p><span className="font-semibold text-slate-500">Location:</span> {activeSubTrial?.Location || '—'}</p>
              <p><span className="font-semibold text-slate-500">Weeds:</span> {activeSubTrial?.WeedSpecies || '—'}</p>
              <p><span className="font-semibold text-slate-500">Replication:</span> {activeSubTrial?.Replication || '—'}</p>
              <p className="mt-2 text-slate-400">Works without internet. Scan with Plot Scanner to open this trial.</p>
            </div>
          ) : (() => {
            const LIVE_FIELDS = [
              { key: 'showFormulationName', label: 'Product Name' },
              { key: 'showInvestigator', label: 'Investigator' },
              { key: 'showDate', label: 'Application Date' },
              { key: 'showDosage', label: 'Dosage' },
              { key: 'showLocation', label: 'Location' },
              { key: 'showWeedSpecies', label: `Target ${config.targetLabel}s` },
              { key: 'showResult', label: 'Result' },
              { key: 'showWeather', label: 'Weather' },
              { key: 'showIngredients', label: 'Ingredients' },
              { key: 'showConclusion', label: 'Conclusion & Notes' },
              { key: 'showPhotos', label: 'Field Photos' },
              { key: 'showObservations', label: 'Observations / Efficacy' },
              { key: 'showAISummary', label: 'AI Narrative' },
              { key: 'showReplication', label: 'Replication' },
            ];
            const defaultOn = {
              showFormulationName: true,
              showInvestigator: true,
              showDate: true,
              showDosage: true,
              showLocation: true,
              showWeedSpecies: true,
              showResult: true,
              showWeather: true,
              showIngredients: false,
              showConclusion: true,
              showPhotos: true,
              showObservations: false,
              showAISummary: false,
              showReplication: false,
            };
            const globalOnlineRaw = getAppState()?.settings?.qrOnlineFields;
            const globalOnlineDefaults = Array.isArray(globalOnlineRaw)
              ? {
                  ...defaultOn,
                  showFormulationName: globalOnlineRaw.includes('FormulationName'),
                  showInvestigator: globalOnlineRaw.includes('InvestigatorName'),
                  showDate: globalOnlineRaw.includes('Date'),
                  showDosage: globalOnlineRaw.includes('Dosage'),
                  showLocation: globalOnlineRaw.includes('Location'),
                  showWeedSpecies: globalOnlineRaw.includes('WeedSpecies'),
                  showResult: globalOnlineRaw.includes('Result'),
                  showWeather: globalOnlineRaw.includes('Weather'),
                  showConclusion: globalOnlineRaw.includes('Conclusion'),
                  showPhotos: globalOnlineRaw.includes('Photos'),
                }
              : (globalOnlineRaw && typeof globalOnlineRaw === 'object'
                ? { ...defaultOn, ...globalOnlineRaw }
                : defaultOn);
            const rawLiveSettings = safeJsonParse(activeSubTrial?.LiveQRSettings, {});
            const liveSettings = {
              ...globalOnlineDefaults,
              ...rawLiveSettings,
              ...(Object.prototype.hasOwnProperty.call(rawLiveSettings, 'showInvestigatorName')
                ? { showInvestigator: rawLiveSettings.showInvestigatorName }
                : {}),
            };

            const handleToggleLiveField = async (fieldKey) => {
              const updated = { ...liveSettings, [fieldKey]: !liveSettings[fieldKey] };
              const updatedTrial = { ...activeSubTrial, LiveQRSettings: JSON.stringify(updated) };
              const liveTrials = getAppState()?.trials || [];
              updateState({ trials: liveTrials.map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
              if (selectedSubTrialId === activeSubTrial.ID) setSelectedSubTrialId(updatedTrial.ID);
              try {
                await updateTrial({ ID: updatedTrial.ID, LiveQRSettings: updatedTrial.LiveQRSettings }, getAppState);
              } catch (e) {
                toastService.show({ msg: 'Could not save: ' + e.message, type: 'error' });
              }
            };

            return (
              <div className="w-full space-y-3">
                <div className="bg-blue-50 rounded-xl p-4 text-xs text-blue-800 border border-blue-200 space-y-2">
                  <p className="font-bold text-blue-700 mb-1">🌐 Online / Live QR — links to:</p>
                  <p className="font-mono break-all text-blue-600 bg-blue-100 rounded p-2">{liveUrl}</p>
                  <p>Anyone with this QR can view live trial data directly from Firebase — no login required.</p>
                </div>
                <div className="w-full bg-white rounded-xl border border-slate-200 p-4">
                  <p className="text-xs font-bold text-slate-700 mb-3 flex items-center gap-1.5">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                    Control what visitors see — changes save instantly to Firebase
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {LIVE_FIELDS.map(({ key, label }) => (
                      <label key={key} className="flex items-center gap-2 cursor-pointer select-none">
                        <div
                          onClick={() => handleToggleLiveField(key)}
                          className={`relative w-8 h-4 rounded-full transition-colors shrink-0 ${
                            liveSettings[key] ? theme.bgSecondary : 'bg-slate-300'
                          }`}
                        >
                          <span className={`absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white shadow transition-transform ${
                            liveSettings[key] ? 'translate-x-4' : 'translate-x-0'
                          }`} />
                        </div>
                        <span className={`text-xs ${liveSettings[key] ? 'text-slate-700 font-semibold' : 'text-slate-400 line-through'}`}>
                          {label}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      );
                })()}

      {/* EXPORT TAB */}
      {detailTab === 'export' && (
        <div className="space-y-4">
          <span className="text-[10px] font-bold text-slate-400 uppercase block">Export Sub-Trial Data</span>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <button
              onClick={() => checkDownloadReport('generateComprehensivePdf', activeSubTrial, { formulations })}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-2"
            >
              <FileText className={`w-4 h-4 ${theme.text}`} /> PDF Report
            </button>
            <button
              onClick={() => checkDownloadReport('generateScientificReport', activeSubTrial, { formulations })}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-2"
            >
              <FileText className="w-4 h-4 text-sky-600" /> Scientific PDF
            </button>
            <button
              onClick={() => checkDownloadReport('generatePpt', activeSubTrial)}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-2"
            >
              <BarChart2 className="w-4 h-4 text-amber-600" /> PowerPoint
            </button>
            <button
              onClick={() => checkDownloadReport('exportToCSV', activeSubTrial)}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-2"
            >
              <TrendingUp className="w-4 h-4 text-purple-600" /> CSV Dataset
            </button>
            <button
              onClick={() => {
                if (!canDownload) {
                  toast('Download permission is disabled for your account.', 'error');
                  return;
                }
                toastService.show({ msg: 'Generating ARM exchange file...', type: 'info' });
                try {
                  const blob = exportToARM(activeSubTrial, activeCategory, activeProject);
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `ARM_Export_${activeSubTrial.FormulationName || 'SubTrial'}_${activeCategory}.csv`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);
                  toastService.show({ msg: 'ARM file exported successfully!', type: 'success' });
                } catch (err) {
                  console.error(err);
                  toastService.show({ msg: 'Failed to generate ARM file.', type: 'error' });
                }
              }}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-2"
              title="Export sub-trial data to ARM CSV format"
            >
              <TrendingUp className="w-4 h-4 text-emerald-600" /> ARM CSV Exchange
            </button>
            <button
              onClick={() => checkDownloadReport('exportHtmlReport', activeSubTrial)}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-2"
            >
              <Leaf className="w-4 h-4 text-teal-600" /> HTML view
            </button>
            <button
              onClick={() => checkDownloadReport('exportTrialDocx', activeSubTrial, { formulations })}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-2"
            >
              <BookOpen className="w-4 h-4 text-indigo-600" /> Word Document
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
