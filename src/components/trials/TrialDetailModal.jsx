import React from 'react';
import { createPortal } from 'react-dom';
import {
  Activity, Archive, BarChart3, BrainCircuit, Calendar, Camera, Clock, CloudRain,
  Crop, Download, Droplets, Edit, Eye, FileCode, FileDown, FileSpreadsheet, FileText,
  FlaskConical, FolderOpen, FolderPlus, Grid, Hash, Image as ImageIcon, Info, Leaf,
  Lock, MonitorPlay, Navigation, Pencil, Plus, QrCode, RefreshCw, ScanLine, Share2, Shield, ShieldCheck,
  SlidersHorizontal, Sparkles, Thermometer, Trash2, TrendingDown, Unlock, User, Wind, X, Zap,
} from 'lucide-react';
import ErrorBoundary from '../ErrorBoundary.jsx';
import SprayWeatherRiskBadge from '../SprayWeatherRiskBadge.jsx';
import { formatDate, formatDateTime, formatPhotoDate, toDateKey, toDatetimeLocal } from '../../utils/dateUtils.js';
import { safeJsonParse } from '../../utils/helpers.js';
import { validateEfficacyData } from '../../utils/analysisUtils.js';
import { resolvePhotoSrc, getPhotoThumbnailSrc, isPhotoBroken, getDriveFileId } from '../../utils/photoUtils.js';
import { getPrimaryObservationField, getObservationPrimaryValue, calculateEfficacy } from '../../utils/categoryConfig.js';
import { canonicalizeWeedSpecies, getWeedBiology, getWeedEPPOCode } from '../../utils/weedUtils.js';
import { getDetailedControlDaysInfo } from '../../utils/trialLifecycle.js';
import { CATEGORY_INPUT_PRESETS, getInputCategoryBadge } from '../../utils/agronomicInputs.js';
import { HARVEST_YIELD_UNITS, exportHarvestCSV } from '../../utils/harvestUtils.js';
import { updateTrial } from '../../services/dataLayer.js';
import { toastService } from '../../services/toastService.js';

export default function TrialDetailModal({
  detailTrial,
  detailIsCompleted,
  detailEfficacy,
  detailPhotos,
  detailTab,
  setDetailTab,
  activeTrial,
  setActiveTrial,
  activeCategory,
  catConfig,
  projects,
  trials,
  canDownload,
  isViewer,
  location,
  navigate,
  state,
  getAppState,
  updateState,
  confirm,
  exportMenuOpen,
  setExportMenuOpen,
  exportMenuRef,
  handleExportInstitutionalDossier,
  handleExportAdvancedExcel,
  handleExportPdf,
  handleExportPdfNoIng,
  handleExportPdfWeeds,
  handleExportPdfWeedsIng,
  handleExportSciPdf,
  handleExportSciPdfIng,
  handleExportDocIng,
  handleExportDocNoIng,
  handleExportFullIng,
  handleExportFullNoIng,
  handleExportPpt,
  exportTxtReport,
  exportHtmlSlide,
  exportCsv,
  exportAllCsv,
  exportJson,
  triggerExportWithCustomisation,
  shareTrial,
  handleOpenModal,
  handleFinalize,
  handleRestart,
  handleMoveToProject,
  handleDelete,
  ResultBadge,
  STATUS_CLS,
  obsData,
  daaCoverage,
  statsData,
  calcStats,
  interpretCV,
  isObservationOutlier,
  chartDataComputed,
  openObsModal,
  handleDeleteObs,
  handleOpenAppModal,
  handleDeleteApp,
  handleOpenPickingModal,
  handleDeletePicking,
  calculateHarvestTotals,
  harvestForm,
  setHarvestForm,
  harvestFileRef,
  handleScanHarvestPhotos,
  aiHarvestLoading,
  setAppForm,
  setEditingAppIdx,
  setIsAppModalOpen,
  setObsForm,
  setQuickEditObs,
  setShowRepCompareModal,
  handleAutoReconcileTimeline,
  handleSyncPhotosFromDrive,
  syncingPhotos,
  syncHealOnly,
  setSyncHealOnly,
  fileInputRef,
  weedIdInputRef,
  identifyWeedFromPhoto,
  weedIdLoading,
  weedIdResult,
  setCameraMode,
  setIsCameraOpen,
  setIsGridOpen,
  setAiBatchModalOpen,
  handleAnalyzeSinglePhoto,
  handleCropExistingPhoto,
  handleDeletePhoto,
  handlePhotoHeightChange,
  setPhotoEditModal,
  setSelectedPhotoForDetails,
  detectWeedCoverAI,
  detectingCover,
  coverDetectResult,
  aiLoading,
  aiGenRunning,
  aiSummary,
  editedAiSummary,
  setEditedAiSummary,
  isEditingAiSummary,
  setIsEditingAiSummary,
  generateAISummary,
  generateAiSummary,
  handleAiSingleGenerate,
  handleSaveEditedAiSummary,
  qrCanvasRef,
  qrGenerated,
  setQrGenerated,
  qrMode,
  setQrMode,
  generateQR,
  downloadQR,
  buildPrintableTrialUrl,
  syncTrialToQrScript,
  getClimateRisks,
}) {
  if (!detailTrial || typeof document === 'undefined') return null;

  return createPortal(
        <div className="fixed inset-0 z-[9998] flex">
          <div className="flex-1 bg-black/40" onClick={() => setActiveTrial(null)} />
          <div className="w-full max-w-2xl bg-white flex flex-col shadow-2xl overflow-hidden">
            {/* Header */}
            <div className={`p-5 flex items-start justify-between gap-3 ${detailIsCompleted ? 'bg-emerald-50' : 'bg-blue-50'}`}>
              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${detailIsCompleted ? 'bg-emerald-200 text-emerald-800' : 'bg-blue-200 text-blue-800'}`}>
                    {detailIsCompleted ? 'Finalized' : 'Active'}
                  </span>
                  {detailTrial.IsControl === true || detailTrial.IsControl === 'true' ?
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-purple-200 text-purple-800">Control</span> : null}
                  <ResultBadge result={detailTrial.Result} />
                </div>
                <h2 className="text-xl font-bold text-slate-800 truncate">{detailTrial.FormulationName}</h2>
                <p className="text-xs text-slate-500 mt-0.5">{formatDateTime(detailTrial.Date)} · {detailTrial.Location || projects.find(p => String(p.ID) === String(detailTrial.ProjectID))?.Location || 'No location'}</p>
              </div>
              <div className="flex gap-2 shrink-0" ref={exportMenuRef}>
                {canDownload && (
                  /* Export dropdown */
                  <div className="relative">
                    <button onClick={() => setExportMenuOpen(v => !v)} title="Export" className="p-2 rounded-lg hover:bg-white/60 text-slate-600 flex items-center gap-1">
                      <FileDown className="w-4 h-4" />
                    </button>
                    {exportMenuOpen && (
                      <div className="absolute right-0 top-10 z-50 bg-white rounded-xl shadow-2xl border border-slate-200 min-w-52 py-1">
                        <p className="px-3 py-1.5 text-xs font-bold text-slate-400 uppercase">Export This Trial</p>
                        <button
                          onClick={() => {
                            handleExportInstitutionalDossier(detailTrial, 'pdf');
                            setExportMenuOpen(false);
                          }}
                          className="w-full flex items-center justify-between px-3 py-2 text-sm text-emerald-800 bg-emerald-50/70 hover:bg-emerald-100 font-semibold transition"
                          title="15-Page Miklens Bio Institutional Regulatory Dossier (PDF)"
                        >
                          <span className="flex items-center gap-2.5">
                            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>Institutional Dossier (PDF)</span>
                          </span>
                          <span className="text-[10px] bg-emerald-200 text-emerald-800 px-1.5 py-0.5 rounded font-extrabold uppercase shrink-0">15p</span>
                        </button>
                        <button
                          onClick={() => {
                            handleExportInstitutionalDossier(detailTrial, 'docx');
                            setExportMenuOpen(false);
                          }}
                          className="w-full flex items-center justify-between px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 transition"
                          title="15-Page Miklens Bio Institutional Regulatory Dossier (Word DOCX)"
                        >
                          <span className="flex items-center gap-2.5">
                            <FileText className="w-4 h-4 text-teal-600 shrink-0" />
                            <span>Institutional Dossier (DOCX)</span>
                          </span>
                          <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-semibold uppercase shrink-0">DOCX</span>
                        </button>
                        <button onClick={() => { triggerExportWithCustomisation(() => handleExportPdf(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <FileDown className="w-4 h-4 text-red-500" /> Comprehensive PDF
                        </button>
                        <button onClick={() => { triggerExportWithCustomisation(() => handleExportSciPdf(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <ScanLine className="w-4 h-4 text-indigo-500" /> Scientific PDF
                        </button>
                        <button onClick={() => { handleExportPpt(detailTrial); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <MonitorPlay className="w-4 h-4 text-orange-500" /> PowerPoint (.pptx)
                        </button>
                        {activeCategory !== 'herbicide' && (
                          <button onClick={() => { triggerExportWithCustomisation(() => handleExportAdvancedExcel(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                            <FileSpreadsheet className="w-4 h-4 text-amber-500" /> Advanced Excel (11-Sheet)
                          </button>
                        )}
                        <button onClick={() => { triggerExportWithCustomisation(() => exportHtmlSlide(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <Archive className="w-4 h-4 text-blue-500" /> HTML Report (printable)
                        </button>
                        <button onClick={() => { triggerExportWithCustomisation(() => exportTxtReport(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <FileCode className="w-4 h-4 text-slate-500" /> Field Report (.txt)
                        </button>
                        <button onClick={() => { triggerExportWithCustomisation(() => exportCsv(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <FileSpreadsheet className="w-4 h-4 text-emerald-500" /> Observations CSV
                        </button>
                        <button onClick={() => { exportJson(detailTrial); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <FileDown className="w-4 h-4 text-violet-500" /> Raw JSON
                        </button>
                        <button onClick={() => { shareTrial(detailTrial); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <Share2 className="w-3.5 h-3.5 text-sky-500" /> Share / Copy
                        </button>
                        <hr className="my-1 border-slate-100" />
                        <p className="px-3 py-1.5 text-xs font-bold text-slate-400 uppercase">All Trials</p>
                        <button onClick={() => { triggerExportWithCustomisation(() => exportAllCsv()); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Export All Trials (CSV)
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {!isViewer && (
                  <>
                    <button onClick={() => handleMoveToProject(detailTrial)} title="Move to Project" className="p-2 rounded-lg hover:bg-white/60 text-slate-600"><FolderOpen className="w-4 h-4" /></button>
                    <button onClick={() => { setActiveTrial(null); handleOpenModal(detailTrial); }} title="Edit" className="p-2 rounded-lg hover:bg-white/60 text-slate-600"><Edit className="w-4 h-4" /></button>
                  </>
                )}
                {/* Back to AI Assistant Button */}
                <button
                  type="button"
                  onClick={() => {
                    const retId = location?.state?.returnSessionId || sessionStorage.getItem('last_ai_session_id');
                    if (retId) updateState({ currentAiChatSessionId: retId });
                    sessionStorage.setItem('return_to_ai_assistant', 'true');
                    navigate('/ai-assistant');
                  }}
                  title="Return directly to AI Assistant chat session"
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition shadow-xs cursor-pointer shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Back to AI</span>
                </button>
                <button onClick={() => setActiveTrial(null)} className="p-2 rounded-lg hover:bg-white/60 text-slate-600"><X className="w-5 h-5" /></button>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex border-b bg-white overflow-x-auto">
              {[['info','Info'],['applications','Applications'],['observations','Observations'],['harvest','Harvest & Yield'],['photos','Photos'],['weather','Weather'],['chart','Chart'],['statistics','Statistics'],['qr','QR Code'],['ai','AI Summary'],['export','Export']]
                .filter(([k]) => k !== 'export' || canDownload)
                .map(([k, label]) => {
                  const harvestPhotos = safeJsonParse(detailTrial.HarvestDataJSON, {}).photos || [];
                  return (
                    <button key={k} onClick={() => setDetailTab(k)}
                      className={`px-4 py-3 text-sm font-semibold border-b-2 transition
                        ${detailTab === k ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
                      {label}
                      {k === 'applications' && safeJsonParse(detailTrial.ApplicationLogJSON, []).length > 0 && <span className="ml-1 text-xs bg-amber-100 text-amber-700 px-1.5 rounded-full">{safeJsonParse(detailTrial.ApplicationLogJSON, []).length}</span>}
                      {k === 'observations' && detailEfficacy.length > 0 && <span className="ml-1 text-xs bg-emerald-100 text-emerald-700 px-1.5 rounded-full">{detailEfficacy.length}</span>}
                      {k === 'harvest' && harvestPhotos.length > 0 && <span className="ml-1 text-xs bg-amber-100 text-amber-700 px-1.5 rounded-full">{harvestPhotos.length}</span>}
                      {k === 'photos' && detailPhotos.length > 0 && <span className="ml-1 text-xs bg-blue-100 text-blue-700 px-1.5 rounded-full">{detailPhotos.length}</span>}
                    </button>
                  );
                })}
            </div>

            <div className="flex-1 overflow-y-auto p-5 pb-24">
              <ErrorBoundary inline={true}>
                {/* Applications Log Tab */}
                {detailTab === 'applications' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 p-3.5 rounded-xl border border-emerald-100 shadow-sm">
                    <div>
                      <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-emerald-600" /> Agronomic Inputs & Crop Management Log
                      </h4>
                      <p className="text-xs text-slate-500">Record fertilizers, protection sprays, fungicides, biostimulants & sequential crop inputs.</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!isViewer && (
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            const pIdx = e.target.value;
                            if (pIdx === '') return;
                            const catPresets = CATEGORY_INPUT_PRESETS[detailTrial?.Category || activeCategory] || CATEGORY_INPUT_PRESETS.nutrition;
                            const selected = catPresets[parseInt(pIdx, 10)];
                            if (selected) {
                              const currentApps = safeJsonParse(detailTrial.ApplicationLogJSON, []);
                              const nextLetter = String.fromCharCode(65 + currentApps.length);
                              setAppForm({
                                code: `App ${nextLetter}`,
                                inputType: selected.inputType || 'fertilizer',
                                productName: selected.productName || '',
                                activeIngredient: selected.activeIngredient || '',
                                date: toDatetimeLocal(new Date()),
                                dosage: selected.dosage || '',
                                dosageUnit: selected.dosageUnit || 'L/ha',
                                cropStage: selected.cropStage || '',
                                targetStage: '',
                                method: selected.method || 'Foliar Spray',
                                targetPurpose: selected.targetPurpose || '',
                                operator: '',
                                appliedScope: 'Plot-level',
                                temp: '',
                                humidity: '',
                                windspeed: '',
                                rain: 'No',
                                notes: selected.notes || '',
                                adjuvant: '',
                                tankMix: '',
                              });
                              setEditingAppIdx(null);
                              setIsAppModalOpen(true);
                            }
                            e.target.value = '';
                          }}
                          className="text-xs bg-white border border-emerald-200 text-emerald-800 font-semibold rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                        >
                          <option value="">⚡ Quick Input Presets...</option>
                          {(CATEGORY_INPUT_PRESETS[detailTrial?.Category || activeCategory] || CATEGORY_INPUT_PRESETS.nutrition).map((preset, pIdx) => (
                            <option key={pIdx} value={pIdx}>
                              {preset.label || `${preset.productName} (${preset.dosage} ${preset.dosageUnit})`}
                            </option>
                          ))}
                        </select>
                      )}
                      {!isViewer && (
                        <button 
                          onClick={() => handleOpenAppModal(null)}
                          className="flex items-center gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg font-bold transition shadow-sm"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add Application
                        </button>
                      )}
                    </div>
                  </div>

                  {(() => {
                    const apps = safeJsonParse(detailTrial.ApplicationLogJSON, []);
                    if (apps.length === 0) {
                      return (
                        <div className="text-center py-12 bg-white rounded-xl border border-dashed border-slate-200">
                          <Clock className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                          <p className="text-sm font-semibold text-slate-400">No agronomic inputs or applications recorded yet</p>
                          <p className="text-xs text-slate-400 mt-0.5">Log fertilizers, fungicides, pesticides, micronutrients, or trial treatments.</p>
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
                        {apps.map((app, idx) => {
                          const badge = getInputCategoryBadge(app.inputType || 'fertilizer');
                          return (
                            <div key={idx} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden hover:border-emerald-200 transition">
                              <div className="bg-slate-50 px-4 py-3 border-b flex flex-wrap justify-between items-center gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className={`font-bold text-xs px-2.5 py-0.5 rounded-md border ${badge.badgeClass}`}>
                                    {badge.label}
                                  </span>
                                  <span className="bg-slate-200 text-slate-800 font-bold text-xs px-2 py-0.5 rounded">
                                    {app.code || `App ${String.fromCharCode(65 + idx)}`}
                                  </span>
                                  <span className="font-bold text-slate-800 text-sm">
                                    {app.productName || 'Agronomic Input'}
                                  </span>
                                  {app.activeIngredient && (
                                    <span className="text-xs text-slate-500 font-medium">
                                      ({app.activeIngredient})
                                    </span>
                                  )}
                                  <span className="text-xs font-semibold text-slate-400 ml-1">
                                    · {app.date ? formatDateTime(app.date) : 'No date'}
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
                                {(app.dosage || app.dosageUnit) && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Dosage Rate</span>
                                    <span className="font-bold text-emerald-800">{app.dosage} {app.dosageUnit || ''}</span>
                                  </div>
                                )}
                                {app.method && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Method</span>
                                    <span className="font-semibold text-slate-700">{app.method}</span>
                                  </div>
                                )}
                                {app.appliedScope && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Applied Scope</span>
                                    <span className="font-semibold text-slate-700">{app.appliedScope}</span>
                                  </div>
                                )}
                                {app.targetPurpose && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Target Purpose / Pest</span>
                                    <span className="font-semibold text-indigo-700">{app.targetPurpose}</span>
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
                                {app.operator && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Operator / Tech</span>
                                    <span className="font-semibold text-slate-700">{app.operator}</span>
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
                                        <span className="block text-[10px] font-bold text-purple-400 uppercase">Tank Mix</span>
                                        <span className="font-semibold text-slate-700 text-xs">{app.tankMix}</span>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Info Tab */}
              {detailTab === 'info' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    {(() => {
                      const infoFields = [
                        ['Investigator', detailTrial.InvestigatorName, User],
                        ['Dosage', detailTrial.Dosage, FlaskConical],
                      ];
                      
                      if (activeCategory === 'herbicide') {
                        infoFields.push(['Weed Species', detailTrial.WeedSpecies, Activity]);
                      } else {
                        infoFields.push([catConfig.targetLabel, detailTrial[catConfig.targetField] || '—', Activity]);
                      }

                      if (detailTrial.TrialDesign === 'PotTrial') {
                        const proj = projects.find(p => String(p.ID) === String(detailTrial.ProjectID));
                        const potObsMode = proj?.PotObsMode || 'row-wise';
                        infoFields.push(
                          ['Project', proj?.Name || '—', FolderPlus],
                          [potObsMode === 'row-wise' ? 'Row Position' : 'Pot Position', detailTrial.PotLabel || detailTrial.PlotNumber || '—', Hash]
                        );
                      } else {
                        infoFields.push(
                          ['Project', projects.find(p => p.ID === detailTrial.ProjectID)?.Name || '—', FolderPlus],
                          ['Replication', detailTrial.Replication || '—', Hash],
                          ['Plot #', detailTrial.PlotNumber || '—', Hash]
                        );
                      }

                      if (activeCategory === 'herbicide') {
                        infoFields.push(
                          ['App Timing', detailTrial.ApplicationTiming || '—', Clock],
                          ['Growth Stage', detailTrial.WeedGrowthStage || '—', Leaf]
                        );
                      } else {
                        const timingOpt = catConfig.applicationTimings.find(t => t.value === detailTrial.ApplicationTiming);
                        infoFields.push(
                          ['App Timing', timingOpt ? timingOpt.label : (detailTrial.ApplicationTiming || '—'), Clock]
                        );
                        catConfig.specificFields.forEach(f => {
                          if (f.key !== catConfig.targetField && f.key !== 'YieldValue') {
                            let val = detailTrial[f.key];
                            if (!val || val === '—') {
                              const latestObs = detailEfficacy.slice().sort((a,b) => (parseFloat(b.daa) || 0) - (parseFloat(a.daa) || 0))[0];
                              if (latestObs) {
                                const obsKey = Object.keys(latestObs).find(k => k.toLowerCase() === f.key.toLowerCase());
                                if (obsKey && latestObs[obsKey] !== undefined && latestObs[obsKey] !== null && latestObs[obsKey] !== '') {
                                  val = latestObs[obsKey];
                                }
                              }
                            }
                            infoFields.push([f.label, val || '—', Leaf]);
                          }
                        });
                      }

                      if (activeCategory === 'herbicide') {
                        infoFields.push(
                          ['Control Days', (() => { if (detailTrial.FinalControlDuration) return `${detailTrial.FinalControlDuration}d (finalized)`; if (!detailTrial.Date) return '—'; const d = Math.max(0, Math.round((new Date() - new Date(detailTrial.Date)) / 86400000)); return `${d}d (running)`; })(), Clock]
                        );
                      } else if (activeCategory === 'fungicide') {
                        infoFields.push(
                          ['Protection Period', (() => { if (detailTrial.FinalControlDuration) return `${detailTrial.FinalControlDuration}d (finalized)`; if (!detailTrial.Date) return '—'; const d = Math.max(0, Math.round((new Date() - new Date(detailTrial.Date)) / 86400000)); return `${d}d (active)`; })(), Shield]
                        );
                      } else if (activeCategory === 'pesticide') {
                        infoFields.push(
                          ['Suppression Period', (() => { if (detailTrial.FinalControlDuration) return `${detailTrial.FinalControlDuration}d (finalized)`; if (!detailTrial.Date) return '—'; const d = Math.max(0, Math.round((new Date() - new Date(detailTrial.Date)) / 86400000)); return `${d}d (active)`; })(), Zap]
                        );
                      } else {
                        // Nutrition / Biostimulant - strictly monitoring duration & agronomic inputs
                        infoFields.push(
                          ['Monitoring Duration', (() => { if (!detailTrial.Date) return '—'; const d = Math.max(0, Math.round((new Date() - new Date(detailTrial.Date)) / 86400000)); return `${d}d monitored`; })(), Calendar]
                        );
                        if (Array.isArray(detailTrial.Applications) && detailTrial.Applications.length > 0) {
                          infoFields.push(
                            ['Agronomic Inputs', `${detailTrial.Applications.length} applied`, Leaf]
                          );
                        }
                      }

                      if (detailTrial.YieldValue) {
                        const yieldLabel = activeCategory === 'herbicide' ? 'Yield (t/ha)' : (catConfig.specificFields.find(f => f.key === 'YieldValue')?.label || 'Yield');
                        infoFields.push([yieldLabel, detailTrial.YieldValue, Leaf]);
                      }

                      return infoFields.map(([label, val, Icon]) => (
                        <div key={label} className="bg-slate-50 rounded-lg p-3">
                          <div className="flex items-center gap-1.5 mb-1"><Icon className="w-3.5 h-3.5 text-slate-400" /><span className="text-xs font-bold text-slate-500 uppercase">{label}</span></div>
                          <p className="text-sm font-semibold text-slate-800">{val || '—'}</p>
                        </div>
                      ));
                    })()}
                  </div>
                  {detailTrial.Notes && (
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs font-bold text-slate-500 uppercase mb-1">Notes</p>
                      <p className="text-sm text-slate-700 whitespace-pre-wrap">{detailTrial.Notes}</p>
                    </div>
                  )}
                  {detailTrial.Conclusion && (
                    <div className="bg-emerald-50 rounded-lg p-3">
                      <p className="text-xs font-bold text-emerald-600 uppercase mb-1">Conclusion</p>
                      <p className="text-sm text-slate-700 whitespace-pre-wrap">{detailTrial.Conclusion}</p>
                    </div>
                  )}
                  {/* Soil data */}
                  {(detailTrial.SoilPH || detailTrial.SoilClay || detailTrial.SoilTexture) && (
                    <div className="bg-amber-50 rounded-lg p-3">
                      <p className="text-xs font-bold text-amber-700 uppercase mb-2">Soil Data</p>
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        {[['pH', detailTrial.SoilPH], ['Clay %', detailTrial.SoilClay], ['Sand %', detailTrial.SoilSand], ['Org. C %', detailTrial.SoilOC], ['Texture', detailTrial.SoilTexture]].filter(([, v]) => v).map(([l, v]) => (
                          <div key={l}><span className="text-amber-600 font-semibold">{l}:</span> <span className="text-slate-700">{v}</span></div>
                        ))}
                      </div>
                    </div>
                  )}
                  {/* GPS */}
                  {(detailTrial.Lat || detailTrial.Lon) && (
                    <div className="text-xs text-slate-400 flex items-center gap-1">
                      <Navigation className="w-3 h-3" /> GPS: {detailTrial.Lat}, {detailTrial.Lon}
                    </div>
                  )}
                  {/* Lifecycle Finalization Banner */}
                  {(detailTrial.ControlFinalized === true || detailTrial.ControlFinalized === 'true') && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 flex items-center gap-2 text-xs">
                      <Lock className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="font-semibold text-emerald-800">
                        {activeCategory === 'herbicide' ? 'Control Finalized' : 
                         activeCategory === 'fungicide' ? 'Disease Protection Finalized' : 
                         activeCategory === 'pesticide' ? 'Pest Suppression Finalized' : 'Trial Evaluation Finalized'}
                      </span>
                      {detailTrial.FinalControlDuration && (
                        <span className="text-emerald-700">
                          · {detailTrial.FinalControlDuration} {activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? 'days monitored' : 'days duration'}
                        </span>
                      )}
                      {detailTrial.FinalizationDate && <span className="text-emerald-600">· {formatDateTime(detailTrial.FinalizationDate)}</span>}
                    </div>
                  )}
                  {!isViewer && (
                    <div className="flex gap-2 pt-2 flex-wrap">
                      {!detailIsCompleted ? (
                        <button onClick={handleFinalize} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
                          <Lock className="w-3.5 h-3.5" /> Finalize Trial
                        </button>
                      ) : (
                        <button onClick={handleRestart} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700">
                          <Unlock className="w-3.5 h-3.5" /> Reactivate
                        </button>
                      )}
                      <button onClick={() => { setActiveTrial(null); handleOpenModal(detailTrial, true); }} className="px-4 py-2 text-sm font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                        Duplicate
                      </button>
                      <button onClick={() => handleDelete(detailTrial.ID)} className="px-4 py-2 text-sm font-semibold bg-red-50 text-red-600 rounded-lg hover:bg-red-100">
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Observations Tab */}
              {detailTab === 'observations' && (
                (() => {
                  const { sorted, baseCover } = obsData;
                  const isHerbicide = activeCategory === 'herbicide';
                  const isNutritionOrBio = activeCategory === 'nutrition' || activeCategory === 'biostimulant';
                  const controlDaysDetails = getDetailedControlDaysInfo(detailTrial);
                  let timelineBadgeText = null;
                  let timelineBadgeStyle = 'bg-blue-100 text-blue-800 border border-blue-200';
                  let timelineBadgeTooltip = '';

                  if (isHerbicide) {
                    if (detailTrial.ControlFinalized === true || detailTrial.ControlFinalized === 'true') {
                      timelineBadgeText = `⏱ ${detailTrial.FinalControlDuration || controlDaysDetails.effectiveDays} days (finalized)`;
                      timelineBadgeStyle = 'bg-emerald-100 text-emerald-800 border border-emerald-300';
                    } else if (controlDaysDetails.status === 'breakdown_regrowth') {
                      timelineBadgeText = `⏱ ${controlDaysDetails.effectiveDays}d control (regrowth @ DAA ${controlDaysDetails.breakdownDaa})`;
                      timelineBadgeStyle = 'bg-amber-100 text-amber-800 border border-amber-300';
                    } else if (controlDaysDetails.effectiveDays > 0) {
                      timelineBadgeText = `⏱ ${controlDaysDetails.effectiveDays}d control (sustained ≥70%)`;
                      timelineBadgeStyle = 'bg-blue-100 text-blue-800 border border-blue-300';
                    } else if (controlDaysDetails.status === 'baseline_only') {
                      timelineBadgeText = '⏱ Baseline only (awaiting field evaluations)';
                      timelineBadgeStyle = 'bg-slate-100 text-slate-700 border border-slate-300';
                    } else if (detailTrial.Date) {
                      const d = Math.floor((new Date() - new Date(detailTrial.Date)) / 86400000);
                      timelineBadgeText = `⏱ ${Math.max(0, d)} days active (<70% initial)`;
                      timelineBadgeStyle = 'bg-slate-100 text-slate-700 border border-slate-300';
                    }
                    timelineBadgeTooltip = controlDaysDetails.reason || 'Scientific EPPO/EWRS Standard Effective Control Days';
                  } else if (isNutritionOrBio) {
                    const daysMonitored = detailTrial.Date ? Math.max(0, Math.floor((new Date() - new Date(detailTrial.Date)) / 86400000)) : 0;
                    const apps = Array.isArray(detailTrial.Applications) ? detailTrial.Applications.length : 0;
                    if (detailTrial.ControlFinalized === true || detailTrial.ControlFinalized === 'true') {
                      timelineBadgeText = `🌿 ${detailTrial.FinalControlDuration || daysMonitored}d evaluation (finalized)`;
                      timelineBadgeStyle = 'bg-emerald-100 text-emerald-800 border border-emerald-300';
                    } else {
                      timelineBadgeText = `🌿 ${daysMonitored}d monitoring · ${apps} inputs applied`;
                      timelineBadgeStyle = 'bg-teal-50 text-teal-800 border border-teal-200';
                    }
                    timelineBadgeTooltip = 'Crop nutrition & biostimulant growth monitoring timeline';
                  } else if (activeCategory === 'fungicide') {
                    const days = detailTrial.FinalControlDuration || controlDaysDetails.effectiveDays || (detailTrial.Date ? Math.max(0, Math.floor((new Date() - new Date(detailTrial.Date)) / 86400000)) : 0);
                    timelineBadgeText = `🛡️ ${days}d protection window`;
                    timelineBadgeStyle = 'bg-indigo-50 text-indigo-800 border border-indigo-200';
                    timelineBadgeTooltip = 'Fungicide disease protection period';
                  } else {
                    const days = detailTrial.FinalControlDuration || controlDaysDetails.effectiveDays || (detailTrial.Date ? Math.max(0, Math.floor((new Date() - new Date(detailTrial.Date)) / 86400000)) : 0);
                    timelineBadgeText = `⚡ ${days}d pest knockdown duration`;
                    timelineBadgeStyle = 'bg-amber-50 text-amber-800 border border-amber-200';
                    timelineBadgeTooltip = 'Pest control & knockdown suppression window';
                  }
                  return (
                  <div>
                    {/* Application Weather Quick Card */}
                    {(detailTrial.Temperature || detailTrial.Humidity || detailTrial.Windspeed || detailTrial.Rain) && (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 mb-4 flex items-center justify-between text-xs text-slate-600 gap-2">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                          <CloudRain className="w-4 h-4 text-blue-500 shrink-0" />
                          <span>App Weather Conditions:</span>
                        </div>
                        <div className="flex gap-3 flex-wrap">
                          {detailTrial.Temperature && <span>🌡 {detailTrial.Temperature}°C</span>}
                          {detailTrial.Humidity && <span>💧 {detailTrial.Humidity}% RH</span>}
                          {detailTrial.Windspeed && <span>💨 {detailTrial.Windspeed} km/h</span>}
                          {detailTrial.Rain && <span>🌧 {detailTrial.Rain} mm</span>}
                        </div>
                      </div>
                    )}
                    <div className="flex justify-between items-center mb-3">
                      <div>
                        <h3 className="font-semibold text-slate-700">Observation Timeline</h3>
                        {timelineBadgeText && (
                          <span 
                            className={`text-xs font-semibold px-2 py-0.5 rounded-full mt-1 inline-block ${timelineBadgeStyle}`}
                            title={timelineBadgeTooltip}
                          >
                            {timelineBadgeText}
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2 flex-wrap">
                        {sorted.length >= 2 && !isViewer && (
                          <button onClick={() => generateAISummary()} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-gradient-to-r from-violet-500 to-purple-500 text-white rounded-lg hover:from-violet-600 hover:to-purple-600 shadow-sm">
                            <Sparkles className="w-3.5 h-3.5" />Generate AI Summary
                          </button>
                        )}
                        {!isViewer && sorted.length > 0 && (
                          <button 
                            onClick={handleAutoReconcileTimeline} 
                            title={activeCategory === 'herbicide'
                              ? 'Automatically reconcile conflicting weed cover, repair false regrowth, and sync ratings with field evidence'
                              : 'Automatically reconcile conflicting observation metrics, repair anomalies, and sync ratings with field evidence'}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-teal-50 text-teal-700 border border-teal-200 rounded-lg hover:bg-teal-100 transition shadow-sm"
                          >
                            <Sparkles className="w-3.5 h-3.5 text-teal-600" />AI Reconcile
                          </button>
                        )}
                        {detailTrial?.ProjectID && (
                          <button onClick={() => setShowRepCompareModal(true)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-indigo-50 text-indigo-700 rounded-lg hover:bg-indigo-100">
                            <SlidersHorizontal className="w-3.5 h-3.5" /> Compare Replicates
                          </button>
                        )}
                        {!isViewer && (
                          <>
                            <button onClick={() => setIsGridOpen(true)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-50 text-blue-700 rounded-lg hover:bg-blue-100">
                              <Grid className="w-3.5 h-3.5" />Grid Tool
                            </button>
                            <button onClick={() => openObsModal(null)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
                              <Plus className="w-3.5 h-3.5" />Log Observation
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {sorted.length > 0 ? (
                      <div className="space-y-3">
                        {sorted.map((obs, idx) => {
                          const primaryObsField = getPrimaryObservationField(activeCategory);
                          const obsField = catConfig.observationFields?.find(f => f.key === primaryObsField);
                          const obsLabel = obsField ? obsField.label.replace(/\s*\(.*?\)/, '') : 'Value';
                          const hasPct = obsField?.label.includes('%');
                          const displayUnit = hasPct ? '%' : obsField?.label.includes('kg/plot') ? ' kg' : '';
                          const obsValue = Number(getObservationPrimaryValue(activeCategory, obs) ?? 0);
                          const isBaseline = obs.daa === sorted[0]?.daa;
                          const efficacyVal = !isBaseline && baseCover > 0 ? calculateEfficacy(activeCategory, obsValue, baseCover) : null;
                          const efficacyLabel = catConfig.primaryMetric.key;
                          const efficacyUnit = catConfig.primaryMetric.unit || '';
                          const efficacyRating = efficacyVal === null ? null : (() => {
                            if (activeCategory === 'nutrition' || activeCategory === 'biostimulant') {
                              if (efficacyVal >= 15) return 'Excellent';
                              if (efficacyVal >= 8) return 'Good';
                              if (efficacyVal >= 3) return 'Fair';
                              return 'Poor';
                            } else {
                              if (efficacyVal >= 85) return 'Excellent';
                              if (efficacyVal >= 70) return 'Good';
                              if (efficacyVal >= 50) return 'Fair';
                              return 'Poor';
                            }
                          })();
                          const ratingCls = efficacyRating === null ? '' : 
                            efficacyRating === 'Excellent' ? 'text-emerald-700 bg-emerald-50' : 
                            efficacyRating === 'Good' ? 'text-blue-700 bg-blue-50' : 
                            efficacyRating === 'Fair' ? 'text-amber-700 bg-amber-50' : 'text-red-700 bg-red-50';
                          const risks = getClimateRisks(obs.weatherTemp, obs.weatherWind, obs.weatherRain);
                          
                          if (obs.isInvalid) {
                            return (
                              <div key={idx} className="bg-amber-50/90 border border-amber-300 rounded-xl p-4 shadow-sm">
                                <div className="flex justify-between items-start mb-2">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="bg-amber-600 text-white font-bold px-2 py-1 rounded text-xs">DAA {obs.daa ?? 0}</span>
                                    <span className="text-xs text-slate-500">{obs.date ? formatPhotoDate(obs.date) : ''}</span>
                                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-200 text-amber-900 border border-amber-300 flex items-center gap-1">
                                      ⚠️ Non-Plot Image Asset
                                    </span>
                                    {obs.source === 'AI' && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-700 font-semibold">AI Precluded</span>}
                                  </div>
                                  {!isViewer && (
                                    <div className="flex gap-1 shrink-0">
                                      <button 
                                        onClick={() => handleDeleteObs(detailEfficacy.indexOf(obs) !== -1 ? detailEfficacy.indexOf(obs) : idx)} 
                                        className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-red-100 text-red-700 rounded-lg hover:bg-red-200 border border-red-300 transition"
                                        title="Remove invalid observation from trial"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" /> Remove Invalid Obs
                                      </button>
                                    </div>
                                  )}
                                </div>
                                <div className="bg-white/90 rounded-lg p-3 border border-amber-200 text-xs text-amber-950 space-y-1 mt-2">
                                  <p className="font-bold flex items-center gap-1.5 text-amber-900">
                                    <span>🚫 Canopy Efficacy Evaluation Precluded</span>
                                  </p>
                                  <p className="text-slate-700 leading-relaxed">
                                    {obs.notes || obs.aiEfficacyAssessment || obs.invalidReason || 'The submitted image depicts commercial product packaging or advertising rather than experimental crop plot canopies. Efficacy metrics are excluded to maintain scientific accuracy.'}
                                  </p>
                                </div>
                              </div>
                            );
                          }

                          return (
                            <div key={idx} className="bg-white border rounded-xl p-4 shadow-sm">
                              <div className="flex justify-between items-start mb-3">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="bg-slate-700 text-white font-bold px-2 py-1 rounded text-xs">DAA {obs.daa ?? 0}</span>
                                  {(() => {
                                    const appLog = safeJsonParse(detailTrial.ApplicationLogJSON, []);
                                    // Match observation date to closest application that occurred before or on the obs date
                                    const obsTime = obs.date ? new Date(obs.date).getTime() : 0;
                                    const pastApps = appLog
                                      .filter(a => a.date && new Date(a.date).getTime() <= obsTime)
                                      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
                                    const activeApp = pastApps[0];
                                    if (!activeApp) return null;
                                    return (
                                      <span className="bg-amber-100 text-amber-800 font-bold px-2 py-0.5 rounded text-xs" title={`Active Application: ${activeApp.code} on ${formatDate(activeApp.date)}`}>
                                        App: {activeApp.code}
                                      </span>
                                    );
                                  })()}
                                  {(obs.sampleCount !== undefined && obs.sampleCount !== null && obs.sampleCount < 3) && (
                                    <span className="bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold px-1.5 py-0.5 rounded-full flex items-center gap-1 cursor-help" title={`Low sample size! Only ${obs.sampleCount} samples recorded. Minimum 3 recommended.`}>
                                      ⚠️ Low Samples ({obs.sampleCount})
                                    </span>
                                  )}
                                  <span className="text-xs text-slate-500">{obs.date ? formatPhotoDate(obs.date) : ''}</span>
                                  {efficacyRating && <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${ratingCls}`}>{efficacyRating}</span>}
                                  {(() => {
                                    const outlier = isObservationOutlier(obs, obs.daa);
                                    if (!outlier) return null;
                                    return (
                                      <span 
                                        className="text-[10px] px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 font-bold flex items-center gap-1 cursor-help animate-pulse"
                                        title={`Statistically anomalous value! Deviates significantly from the treatment average. (Z-Score: ${outlier.zScore.toFixed(2)})`}
                                      >
                                        ⚠️ Outlier (Z: {outlier.zScore.toFixed(1)})
                                      </span>
                                    );
                                  })()}
                                  {obs.source === 'AI' && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-700 font-semibold">AI</span>}
                                  {obs.aiConfidence && <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${obs.aiConfidence === 'HIGH' ? 'bg-emerald-100 text-emerald-700' : obs.aiConfidence === 'MEDIUM' ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>{obs.aiConfidence}</span>}
                                  {obs.competitionLevel && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 font-semibold">{obs.competitionLevel}</span>}
                                </div>
                                {!isViewer && (
                                  <div className="flex gap-1 shrink-0">
                                    <button onClick={() => openObsModal(detailEfficacy.indexOf(obs) !== -1 ? detailEfficacy.indexOf(obs) : idx)} className="p-1.5 text-slate-400 hover:text-blue-600 rounded"><Edit className="w-3.5 h-3.5" /></button>
                                    <button onClick={() => handleDeleteObs(detailEfficacy.indexOf(obs) !== -1 ? detailEfficacy.indexOf(obs) : idx)} className="p-1.5 text-slate-400 hover:text-red-600 rounded"><Trash2 className="w-3.5 h-3.5" /></button>
                                  </div>
                                )}
                              </div>
                              <div className="grid grid-cols-3 gap-2 mb-2">
                                <div className="bg-slate-50 p-2 rounded-lg text-center">
                                  <p className="text-[10px] text-slate-500 font-semibold mb-0.5">{obsLabel}</p>
                                  <p className="text-base font-bold text-slate-800">{obsValue.toFixed(1)}{displayUnit}</p>
                                </div>
                                <div className={`p-2 rounded-lg text-center ${efficacyVal !== null ? ratingCls : 'bg-slate-50'}`}>
                                  <p className="text-[10px] font-semibold mb-0.5 opacity-70">{efficacyLabel} {efficacyUnit}</p>
                                  <p className="text-base font-bold">{efficacyVal !== null ? `${efficacyVal.toFixed(1)}${efficacyUnit}` : isBaseline ? 'Baseline' : '—'}</p>
                                </div>
                                <div className="bg-slate-50 p-2 rounded-lg text-center">
                                  <p className="text-[10px] text-slate-500 font-semibold mb-0.5">
                                    {activeCategory === 'herbicide' ? 'Species Count' : 
                                     activeCategory === 'fungicide' ? 'Diseases' : 
                                     activeCategory === 'pesticide' ? 'Pests' : 
                                     activeCategory === 'nutrition' ? 'Agronomic Indicators' : 
                                     activeCategory === 'biostimulant' ? 'Biostimulants' : catConfig.targetLabel}
                                  </p>
                                  <p className="text-base font-bold text-slate-700">{(obs.weedDetails || []).filter(w => w.species && w.species !== 'Total').length || '—'}</p>
                                </div>
                              </div>

                              {/* Dynamic Category Parameters & Data Source Panel */}
                              {(() => {
                                const fieldsToShow = (catConfig.observationFields || []).filter(f => f.key !== 'weedDetails');
                                if (fieldsToShow.length === 0) return null;
                                
                                // Calculate completeness
                                const completedCount = fieldsToShow.filter(f => obs[f.key] !== undefined && obs[f.key] !== null && obs[f.key] !== '').length;
                                
                                return (
                                  <div className="mt-2 border-t pt-2">
                                    <div className="flex items-center justify-between mb-1.5">
                                      <p className="text-[10px] font-bold text-slate-500 uppercase">
                                        Parameters & Completeness ({completedCount}/{fieldsToShow.length})
                                      </p>
                                      {obs.source === 'AI' && !obs.verified && (
                                        <span className="text-[9px] bg-purple-50 text-purple-600 border border-purple-200 px-1 py-0.2 rounded font-semibold animate-pulse">
                                          Unverified AI Data
                                        </span>
                                      )}
                                      {obs.source === 'AI' && obs.verified && (
                                        <span className="text-[9px] bg-emerald-50 text-emerald-600 border border-emerald-200 px-1 py-0.2 rounded font-semibold">
                                          Verified AI Data
                                        </span>
                                      )}
                                    </div>
                                    <div className="grid grid-cols-2 gap-1.5">
                                      {fieldsToShow.map(f => {
                                        const val = obs[f.key];
                                        const hasVal = val !== undefined && val !== null && val !== '';
                                        const isAI = obs.source === 'AI' && !obs[`_manual_${f.key}`];
                                        
                                        return (
                                          <div key={f.key} className="flex items-center justify-between text-xs bg-slate-50 border border-slate-100 rounded p-1.5">
                                            <span className="text-slate-500 truncate mr-1" title={f.label}>{f.label.replace(/\s*\(.*?\)/, '')}</span>
                                            {hasVal ? (
                                              <div className="flex items-center gap-1 shrink-0">
                                                <span className="font-bold text-slate-800">{val}</span>
                                                {isAI ? (
                                                  <span className="text-[9px] px-1 bg-purple-100 text-purple-700 rounded font-bold" title="Captured by AI">AI</span>
                                                ) : (
                                                  <span className="text-[9px] px-1 bg-blue-100 text-blue-700 rounded font-bold" title="Manually Entered">Manual</span>
                                                )}
                                              </div>
                                            ) : (
                                              <button 
                                                onClick={() => setQuickEditObs({
                                                  obsIdx: detailEfficacy.indexOf(obs) !== -1 ? detailEfficacy.indexOf(obs) : idx,
                                                  fieldKey: f.key,
                                                  label: f.label,
                                                  value: val ?? ''
                                                })} 
                                                className="text-[9px] px-1 py-0.5 border border-dashed border-slate-300 text-slate-500 rounded bg-white hover:bg-slate-100 hover:text-slate-700 font-medium shrink-0 flex items-center gap-0.5"
                                                title="Click to enter parameter manually"
                                              >
                                                <span>➕ Enter</span>
                                              </button>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                );
                              })()}

                              {(obs.weedDetails || []).length > 0 && (
                                <div className="mt-2 border-t pt-2">
                                  <p className="text-[10px] font-bold text-slate-500 uppercase mb-1.5">
                                    {activeCategory === 'herbicide' ? 'Species Breakdown' : 
                                     activeCategory === 'fungicide' ? 'Disease Breakdown' : 
                                     activeCategory === 'pesticide' ? 'Pest Breakdown' : 
                                     activeCategory === 'nutrition' ? 'Agronomic Indicator Breakdown' : 
                                     activeCategory === 'biostimulant' ? 'Biostimulant Parameter Breakdown' : `${catConfig.targetLabel} Breakdown`}
                                  </p>
                                  <div className="space-y-1.5">
                                     {obs.weedDetails.map((wd, wIdx) => {
                                       const isHerbicide = activeCategory === 'herbicide';
                                       const canonical = isHerbicide ? canonicalizeWeedSpecies(wd.species) : wd.species;
                                       const bio = isHerbicide ? getWeedBiology(canonical) : {};
                                       const eppo = isHerbicide ? (bio.eppoCode || getWeedEPPOCode(canonical)) : null;
                                       return (
                                         <div key={wIdx} className="flex items-center justify-between text-xs gap-2 flex-wrap bg-slate-50/60 rounded px-2 py-1 border border-slate-100">
                                           <div className="flex items-center gap-1.5 flex-1 min-w-[140px]">
                                             <span className="text-slate-700 font-semibold truncate">{canonical || 'Unknown'}</span>
                                             {isHerbicide && eppo && (
                                               <span className="text-[9px] font-mono font-bold bg-slate-100 text-slate-700 px-1 py-0.2 rounded border border-slate-200" title={`EPPO Code: ${eppo}`}>
                                                 {eppo}
                                               </span>
                                             )}
                                             {isHerbicide && bio.type && (
                                               <span className={`text-[9px] font-semibold px-1 py-0.2 rounded ${
                                                 bio.type === 'Sedge' ? 'bg-amber-100 text-amber-800' :
                                                 bio.type === 'Grass' ? 'bg-lime-100 text-lime-800' :
                                                 'bg-teal-100 text-teal-800'
                                               }`}>
                                                 {bio.type}
                                               </span>
                                             )}
                                             {isHerbicide && bio.regrowthRisk && (
                                               <span className="text-[9px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-1 py-0.2 rounded" title="Perennial or tuberous regrowth risk">
                                                 ⚠️ Perennial
                                               </span>
                                             )}
                                             {bio.type && (
                                               <span className={`text-[9px] font-semibold px-1 py-0.2 rounded ${
                                                 bio.type === 'Sedge' ? 'bg-amber-100 text-amber-800' :
                                                 bio.type === 'Grass' ? 'bg-lime-100 text-lime-800' :
                                                 'bg-teal-100 text-teal-800'
                                               }`}>
                                                 {bio.type}
                                               </span>
                                             )}
                                             {bio.regrowthRisk && (
                                               <span className="text-[9px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-1 py-0.2 rounded" title="Perennial or tuberous regrowth risk">
                                                 ⚠️ Perennial
                                               </span>
                                             )}
                                           </div>
                                           <div className="flex gap-1 shrink-0 items-center">
                                             {wd.growthStage && <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600">{wd.growthStage}</span>}
                                             {wd.status && (
                                               <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${STATUS_CLS[wd.status === 'Unaffected' && activeCategory !== 'herbicide' ? 'Healthy' : wd.status] || 'bg-slate-100 text-slate-600'}`}>
                                                 {wd.status === 'Unaffected' && activeCategory !== 'herbicide' ? 'Healthy' : wd.status}
                                               </span>
                                             )}
                                             <span className="font-bold text-slate-800 shrink-0 ml-1">{wd.cover}%{wd.confidence ? ` (${wd.confidence}% Conf)` : ''}</span>
                                           </div>
                                         </div>
                                       );
                                     })}
                                  </div>
                                </div>
                              )}
                              {/* Pot-wise Plant Heights Display */}
                              {obs.potHeights && obs.potHeights.some(h => h !== '' && h !== null && h !== undefined) && (
                                <div className="mt-2 border-t pt-2">
                                  <p className="text-[10px] font-bold text-lime-700 uppercase mb-1.5">🌱 Pot-wise Plant Heights</p>
                                  <div className="flex flex-wrap gap-2">
                                    {obs.potHeights.map((h, hIdx) => {
                                      if (h === '' || h === null || h === undefined) return null;
                                      const potLetter = String.fromCharCode(65 + hIdx);
                                      return (
                                        <span key={hIdx} className="text-xs bg-lime-50 border border-lime-200 rounded-lg px-2 py-1 font-semibold text-lime-800">
                                          Pot {potLetter}: {h} cm
                                        </span>
                                      );
                                    })}
                                    <span className="text-xs bg-lime-100 border border-lime-300 rounded-lg px-2 py-1 font-bold text-lime-900">
                                      Avg: {(obs.potHeights.filter(h => h !== '' && h !== null && h !== undefined).map(Number).filter(n => !isNaN(n)).reduce((s, v) => s + v, 0) / obs.potHeights.filter(h => h !== '' && h !== null && h !== undefined).map(Number).filter(n => !isNaN(n)).length).toFixed(1)} cm
                                    </span>
                                  </div>
                                </div>
                              )}
                              {/* Observation-level weather strip & microclimate tracking */}
                              {(obs.weatherTemp || obs.weatherWind || obs.weatherRain || obs.cumulativeRainSinceApp || obs.gddSinceApp || obs.soilMoisture) && (
                                <div className="mt-2 border-t pt-2 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                    <span className="font-bold text-slate-400 uppercase tracking-wider text-[9px] mr-0.5">Microclimate:</span>
                                    {obs.weatherTemp != null && obs.weatherTemp !== '' && (
                                      <span className="bg-amber-50 text-amber-800 px-1.5 py-0.5 rounded border border-amber-200 font-semibold" title="Ambient air temperature on evaluation day">
                                        🌡️ {obs.weatherTemp}°C
                                      </span>
                                    )}
                                    {obs.weatherHumidity != null && obs.weatherHumidity !== '' && (
                                      <span className="bg-blue-50 text-blue-800 px-1.5 py-0.5 rounded border border-blue-200 font-semibold" title="Relative humidity on evaluation day">
                                        💧 {obs.weatherHumidity}% RH
                                      </span>
                                    )}
                                    {obs.weatherWind != null && obs.weatherWind !== '' && (
                                      <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200 font-semibold" title="Wind speed">
                                        💨 {obs.weatherWind} km/h
                                      </span>
                                    )}
                                    {obs.weatherRain != null && obs.weatherRain !== '' && parseFloat(obs.weatherRain) > 0 && (
                                      <span className="bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded border border-indigo-200 font-semibold" title="Precipitation on observation day">
                                        🌧️ {obs.weatherRain} mm
                                      </span>
                                    )}
                                    {obs.cumulativeRainSinceApp != null && (
                                      <span className="bg-cyan-50 text-cyan-800 px-1.5 py-0.5 rounded border border-cyan-200 font-semibold" title="Total cumulative rainfall since Day 0 spray">
                                        🌧️ Cumul. Rain: {obs.cumulativeRainSinceApp} mm
                                      </span>
                                    )}
                                    {obs.gddSinceApp != null && (
                                      <span className="bg-emerald-50 text-emerald-800 px-1.5 py-0.5 rounded border border-emerald-200 font-semibold" title="Growing Degree Days accumulated since spray (Base 10°C)">
                                        📈 {obs.gddSinceApp} GDD
                                      </span>
                                    )}
                                    {obs.soilMoisture != null && (
                                      <span className="bg-stone-50 text-stone-700 px-1.5 py-0.5 rounded border border-stone-200 font-semibold" title="Soil volumetric moisture content">
                                        🌱 Soil Moisture: {obs.soilMoisture}%
                                      </span>
                                    )}
                                    {activeCategory === 'herbicide' && (obs.rainfastnessRisk === 'HIGH' || obs.rainfastnessRisk === 'MODERATE') && (
                                      <span className={`px-1.5 py-0.5 rounded border font-bold ${obs.rainfastnessRisk === 'HIGH' ? 'bg-rose-50 text-rose-800 border-rose-300' : 'bg-amber-50 text-amber-800 border-amber-300'}`} title={obs.washoffWarning || 'Post-spray rainfall occurred within rainfastness window'}>
                                        ⚠️ {obs.rainfastnessRisk} Washoff Risk{obs.rainInFirst24hMm != null ? ` (${obs.rainInFirst24hMm}mm/24h)` : ''}
                                      </span>
                                    )}
                                  </div>
                                  {activeCategory === 'herbicide' && obs.washoffWarning && (
                                    <div className={`text-[10px] rounded-md px-2 py-1 border leading-relaxed font-medium ${obs.rainfastnessRisk === 'HIGH' ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                                      {obs.washoffWarning}
                                    </div>
                                  )}
                                  {activeCategory === 'herbicide' && Array.isArray(obs.dailyRainTimeline) && obs.dailyRainTimeline.length > 0 && (() => {
                                    const rainyDays = obs.dailyRainTimeline.filter(d => d.rainMm >= 0.5);
                                    return (
                                      <div className="text-[10px] bg-sky-50/70 border border-sky-200/80 rounded-md px-2 py-1 flex flex-wrap items-center gap-1">
                                        <span className="font-bold text-sky-900 mr-0.5">Daily Rain Log ({obs.dailyRainTimeline.length}d):</span>
                                        {rainyDays.length === 0 ? (
                                          <span className="text-slate-600">0 mm across all days</span>
                                        ) : (
                                          rainyDays.map((d, di) => (
                                            <span key={di} className={`px-1.5 py-0.5 rounded font-semibold border ${d.rainMm >= 10 ? 'bg-blue-100 text-blue-900 border-blue-300' : 'bg-white text-sky-800 border-sky-200'}`} title={`${d.date}: ${d.rainMm}mm rain, Mean ${d.tMean ?? '—'}°C`}>
                                              DAA {d.daa}: {d.rainMm}mm
                                            </span>
                                          ))
                                        )}
                                      </div>
                                    );
                                  })()}
                                  {activeCategory === 'herbicide' && obs.regrowthPatternNote && (
                                    <div className={`text-[10px] rounded-md px-2 py-1 border leading-relaxed font-medium ${obs.regrowthDriver === 'RAIN_FLUSH' ? 'bg-indigo-50 text-indigo-800 border-indigo-200' : 'bg-amber-50/80 text-amber-900 border-amber-200'}`}>
                                      {obs.regrowthPatternNote}
                                    </div>
                                  )}
                                  {obs.agronomicWeatherImpact && (
                                    <div className="text-[10px] text-slate-600 bg-slate-50 rounded-md px-2 py-1 border border-slate-200/80 leading-relaxed">
                                      <span className="font-semibold text-slate-700">Agronomic Condition:</span> {obs.agronomicWeatherImpact}
                                    </div>
                                  )}
                                </div>
                              )}
                              {/* Climate risk flags */}
                              {risks.length > 0 && (
                                <div className="mt-2 space-y-1">
                                  {risks.map((risk, ri) => (
                                    <div key={ri} className={`text-[10px] px-2 py-1 rounded font-semibold flex items-center gap-1 ${
                                      risk.type === 'danger' ? 'bg-red-50 text-red-700' : risk.type === 'warning' ? 'bg-amber-50 text-amber-700' : 'bg-blue-50 text-blue-700'
                                    }`}>
                                      {risk.type === 'danger' ? '⚠' : risk.type === 'warning' ? '⚠' : 'ℹ'} {risk.msg}
                                    </div>
                                  ))}
                                </div>
                              )}
                              {obs.notes && (() => {
                                const parts = obs.notes.split(' | ').map(p => p.trim()).filter(Boolean);
                                if (parts.length === 1) {
                                  return <p className="mt-2 text-xs text-slate-500 italic">"{parts[0]}"</p>;
                                }
                                return (
                                  <ul className="mt-2 space-y-1 list-disc list-inside text-xs text-slate-500 pl-1">
                                    {parts.map((p, idx) => <li key={idx} className="italic">"{p}"</li>)}
                                  </ul>
                                );
                              })()}
                              {obs.validationNotes && (
                                <div className="mt-2 bg-amber-50 border border-amber-100 rounded-lg p-2 flex items-start gap-1.5 text-xs text-amber-800">
                                  <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                                  <div>
                                    <p className="text-[10px] font-bold text-amber-700 uppercase mb-0.5">Data Integrity & Reconciliation Log</p>
                                    <p>{obs.validationNotes}</p>
                                  </div>
                                </div>
                              )}
                              {obs.aiEfficacyAssessment && (
                                <div className="mt-2 bg-purple-50 border border-purple-100 rounded-lg p-2">
                                  <p className="text-[10px] font-bold text-purple-700 uppercase mb-0.5">AI Efficacy Assessment</p>
                                  {(() => {
                                    const parts = obs.aiEfficacyAssessment.split(' | ').map(p => p.trim()).filter(Boolean);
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
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-center py-12 text-slate-400 border-2 border-dashed rounded-xl">
                        <Activity className="w-10 h-10 mx-auto mb-3 opacity-30" />
                        <p>No observations yet</p>
                        <p className="text-xs mt-1">Track weed cover over time to evaluate efficacy</p>
                      </div>
                    )}
                  </div>
                  );
                })()
              )}

              {/* Photos Tab */}
              {detailTab === 'photos' && (
                <div className="space-y-4">
                  {daaCoverage.allDAAs.length > 0 && (
                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-200">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-bold text-slate-700">DAA Coverage Timeline</span>
                        <span className="text-[10px] text-slate-500">{daaCoverage.obsDAAs.length} obs · {daaCoverage.photoDAAs.length} photos</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {daaCoverage.allDAAs.map(daa => {
                          const hasObs = daaCoverage.obsDAAs.includes(daa);
                          const hasPhoto = daaCoverage.photoDAAs.includes(daa);
                          const isMissingMilestone = daaCoverage.missingMilestones?.includes(daa);
                          return (
                            <div key={daa} className={`px-2 py-1 rounded text-[10px] font-semibold ${
                              hasObs ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' :
                              isMissingMilestone ? 'bg-red-50 text-red-600 border border-red-200 animate-pulse' :
                              hasPhoto ? 'bg-amber-100 text-amber-700 border border-amber-200' :
                              'bg-slate-100 text-slate-500'
                            }`} title={hasObs ? 'Has observation' : isMissingMilestone ? 'Missed target milestone!' : 'Has photo, needs AI scan'}>
                              DAA {daa} {hasObs ? '✓' : isMissingMilestone ? '⚠' : hasPhoto ? '📷' : ''}
                            </div>
                          );
                        })}
                      </div>
                      {daaCoverage.hasGaps && (
                        <p className="text-[10px] text-red-600 mt-2 font-semibold">
                          ⚠️ Missed recommended DAA observation milestones: {daaCoverage.missingMilestones.join(', ')}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex justify-between items-center flex-wrap gap-2">
                    <h3 className="font-semibold text-slate-700">
                      Photos ({detailPhotos.length})
                      {detailPhotos.some(isPhotoBroken) && (
                        <span className="ml-2 text-xs font-normal text-amber-600">
                          ({detailPhotos.filter(isPhotoBroken).length} unavailable)
                        </span>
                      )}
                    </h3>
                    {!isViewer && (
                      <div className="flex gap-2 flex-wrap">
                        <button onClick={() => fileInputRef.current?.click()} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                          <ImageIcon className="w-3.5 h-3.5" />Upload
                        </button>
                        <button onClick={() => { setCameraMode('weed'); setIsCameraOpen(true); }} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-500 text-white rounded-lg hover:bg-amber-600">
                          <ScanLine className="w-3.5 h-3.5" />Weed Cam
                        </button>
                        <button onClick={() => { setCameraMode('general'); setIsCameraOpen(true); }} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700">
                          <Camera className="w-3.5 h-3.5" />Camera
                        </button>
                        <label className="flex items-center gap-1 text-xs text-slate-500 select-none cursor-pointer self-center" title="Heal existing only: Only restore broken/unavailable photos already in the list; do not import new/deleted photos.">
                          <input 
                            type="checkbox" 
                            checked={syncHealOnly} 
                            onChange={e => setSyncHealOnly(e.target.checked)} 
                            className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                          />
                          <span>Heal only</span>
                        </label>
                        <button 
                          onClick={() => handleSyncPhotosFromDrive()} 
                          disabled={syncingPhotos}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 shadow-md disabled:opacity-50 disabled:cursor-wait"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${syncingPhotos ? 'animate-spin' : ''}`} />
                          {syncingPhotos ? 'Syncing...' : 'Sync Drive'}
                        </button>
                        <button onClick={() => setAiBatchModalOpen(true)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-gradient-to-r from-purple-500 to-pink-500 text-white rounded-lg hover:from-purple-600 hover:to-pink-600 shadow-lg">
                          <Sparkles className="w-3.5 h-3.5" />AI Scan All
                        </button>
                      </div>
                    )}
                  </div>
                  {detailPhotos.length > 0 ? (
                    <div className="grid grid-cols-2 gap-3">
                      {detailPhotos.map((photo, idx) => {
                        const rawSrc = resolvePhotoSrc(photo);
                        const src = rawSrc ? (getPhotoThumbnailSrc(photo, 400) || rawSrc) : null;
                        if (!rawSrc) {
                          return (
                            <div key={idx} className="rounded-xl overflow-hidden bg-amber-50 border border-amber-200 flex flex-col">
                              <div className="relative aspect-square flex flex-col items-center justify-center p-4 text-center">
                                <ImageIcon className="w-10 h-10 text-amber-400 mb-2" />
                                <p className="text-xs font-semibold text-amber-800">Photo unavailable</p>
                                <p className="text-[10px] text-amber-600 mt-1">Link lost after sync — delete &amp; re-upload</p>
                                {photo.date && <p className="text-[10px] text-slate-500 mt-2">{formatPhotoDate(photo.date)}</p>}
                                {photo.label && <p className="text-[10px] text-slate-500">{photo.label}</p>}
                                {photo.tag && <p className="text-[10px] font-bold text-blue-600 uppercase mt-1">{photo.tag}</p>}
                                {!isViewer && (
                                  <button onClick={() => handleDeletePhoto(idx)} title="Remove broken entry"
                                    className="mt-3 flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-red-100 text-red-700 rounded-lg hover:bg-red-200">
                                    <Trash2 className="w-3 h-3" /> Remove
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        }
                        return (
                          <div key={idx} className="rounded-xl overflow-hidden bg-slate-100 border border-slate-200 flex flex-col">
                            <div className="relative">
                              <img
                                src={src}
                                alt={`Photo ${idx + 1}`}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                className="w-full aspect-square object-cover bg-slate-200"
                                onError={e => {
                                  const img = e.target;
                                  const driveId = getDriveFileId(photo);
                                  const stage = Number(img.dataset.errStage || 0);
                                  if (driveId && stage === 0) {
                                    img.dataset.errStage = '1';
                                    img.src = `https://drive.google.com/thumbnail?id=${driveId}&sz=w600`;
                                  } else if (driveId && stage === 1) {
                                    img.dataset.errStage = '2';
                                    img.src = `https://lh3.googleusercontent.com/d/${driveId}=w600`;
                                  } else if (stage < 3 && rawSrc && img.src !== rawSrc) {
                                    img.dataset.errStage = '3';
                                    img.src = rawSrc;
                                  } else {
                                    img.onerror = null;
                                  }
                                }}
                              />
                              {/* Status Indicators */}
                              <div className="absolute bottom-1 left-1 flex gap-1 flex-wrap">
                                {photo.isNonPlot ? (
                                  <span className="text-[9px] font-bold bg-amber-600/90 backdrop-blur text-white px-1.5 py-0.5 rounded shadow" title="Product/packaging image (excluded from crop metrics)">Product</span>
                                ) : photo.aiStatus === 'completed' ? (
                                  <span className="text-[9px] font-bold bg-green-500/90 backdrop-blur text-white px-1.5 py-0.5 rounded shadow">AI OK</span>
                                ) : null}
                                {photo.aiStatus === 'processing' && (
                                  aiGenRunning
                                    ? <span className="text-[9px] font-bold bg-blue-500/90 backdrop-blur text-white px-1.5 py-0.5 rounded shadow animate-pulse">Analyzing</span>
                                    : <span className="text-[9px] font-bold bg-amber-600/90 backdrop-blur text-white px-1.5 py-0.5 rounded shadow" title="Previous analysis was interrupted; click Sparkles to re-run">Interrupted</span>
                                )}
                                {photo.aiStatus === 'pending' && (
                                  <span className="text-[9px] font-bold bg-amber-500/90 backdrop-blur text-white px-1.5 py-0.5 rounded shadow">Pending</span>
                                )}
                                {photo.aiStatus === 'failed' && (
                                  <span className="text-[9px] font-bold bg-red-500/90 backdrop-blur text-white px-1.5 py-0.5 rounded shadow" title={photo.aiError || 'Failed'}>AI Failed</span>
                                )}
                              </div>
                              {!isViewer && (
                                <div className="absolute top-1 right-1 z-20 flex gap-1">
                                  <button
                                    onClick={() => handleAnalyzeSinglePhoto(src, photo.date)}
                                    disabled={!!aiGenRunning}
                                    title={photo.aiStatus === 'completed' ? 'Re-run AI Analysis' : aiGenRunning ? 'AI analysis running...' : 'AI Full Scan & Log'}
                                    className={`p-1.5 rounded-lg text-white shadow transition ${aiGenRunning === src ? 'bg-purple-400 cursor-wait' : 'bg-purple-600/90 hover:bg-purple-700'}`}>
                                    {aiGenRunning === src ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                                  </button>
                                  <button onClick={() => handleDeletePhoto(idx)} title="Delete"
                                    className="p-1.5 bg-red-500/90 backdrop-blur rounded-lg text-white shadow">
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                            <div className="px-2 pt-1.5 pb-1">
                              <div className="flex items-center justify-between gap-1 mb-0.5">
                                <p className="text-xs font-semibold text-slate-700 truncate">{photo.label || `Photo ${idx+1}`}</p>
                                {photo.tag && (
                                  <span className="text-[8px] font-extrabold bg-slate-200 text-slate-700 px-1 py-0.5 rounded uppercase shrink-0">
                                    {photo.tag}
                                  </span>
                                )}
                              </div>
                              {photo.date && <p className="text-[10px] text-slate-400">{formatPhotoDate(photo.date)}</p>}
                              {photo.weather && (
                                <p className="text-[9px] text-slate-500 font-medium flex items-center gap-1.5 flex-wrap mt-0.5">
                                  {photo.weather.temp != null && <span>🌡️ {photo.weather.temp}°C</span>}
                                  {photo.weather.humidity != null && <span>💧 {photo.weather.humidity}%</span>}
                                  {photo.weather.cumulativeRainSinceApp != null && <span className="text-cyan-700 font-semibold">🌧️ {photo.weather.cumulativeRainSinceApp}mm rain</span>}
                                  {activeCategory === 'herbicide' && (photo.weather.rainfastnessRisk === 'HIGH' || photo.weather.rainfastnessRisk === 'MODERATE') && (
                                    <span className={`font-bold px-1 rounded ${photo.weather.rainfastnessRisk === 'HIGH' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`} title={photo.weather.washoffWarning || 'Post-spray rainfastness risk'}>
                                      ⚠️ {photo.weather.rainfastnessRisk} Washoff
                                    </span>
                                  )}
                                </p>
                              )}
                              {activeCategory === 'herbicide' && (() => {
                                const detected = photo.aiData?.weedDetails || photo.aiData?.weeds || photo.bounds || [];
                                const names = Array.from(new Set(detected.map(w => w?.species || w?.name).filter(n => n && n.toLowerCase() !== 'total')));
                                if (names.length === 0) return null;
                                return (
                                  <div className="flex flex-wrap gap-1 mt-1">
                                    {names.map((sp, si) => (
                                      <span key={si} className="text-[9px] bg-emerald-50 text-emerald-800 border border-emerald-200 px-1 py-0.5 rounded font-medium">
                                        🌿 {sp}
                                      </span>
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                             <div className="px-2 pb-2 flex gap-1 flex-wrap">
                              {photo.aiData && (
                                <button onClick={() => setSelectedPhotoForDetails(photo)} title="View Detailed AI Diagnostics"
                                  className="flex items-center gap-1 px-2 py-1 text-[10px] font-bold bg-purple-50 text-purple-700 rounded-lg hover:bg-purple-100 border border-purple-200">
                                  <Sparkles className="w-3 h-3" />View AI
                                </button>
                              )}
                              {activeCategory === 'herbicide' && (
                                <>
                                  <button onClick={() => identifyWeedFromPhoto(src, false, idx)} title="AI Weed ID"
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-emerald-50 text-emerald-700 rounded-lg hover:bg-emerald-100">
                                    <Leaf className="w-3 h-3" />Weed ID
                                  </button>
                                  <button onClick={() => identifyWeedFromPhoto(src, true, idx)} title="AI Bounding Box Analysis"
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-cyan-50 text-cyan-700 rounded-lg hover:bg-cyan-100">
                                    <Eye className="w-3 h-3" />Bounds
                                  </button>
                                  <button onClick={() => detectWeedCoverAI(src)} title="Detect Weed Cover"
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-violet-50 text-violet-700 rounded-lg hover:bg-violet-100">
                                    <ScanLine className="w-3 h-3" />Cover
                                  </button>
                                </>
                              )}
                              {!isViewer && (
                                <>
                                  <button onClick={() => handleCropExistingPhoto(idx, rawSrc)} title="Crop photo"
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                                    <Crop className="w-3 h-3" />Crop
                                  </button>
                                  <button onClick={() => setPhotoEditModal({ idx, label: photo.label || '', date: toDatetimeLocal(photo.date || new Date()) })} title="Edit label/date"
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                                    <Pencil className="w-3 h-3" />Edit
                                  </button>
                                </>
                              )}
                              {canDownload && (
                              <button onClick={() => { const a = document.createElement('a'); a.href = rawSrc; a.download = photo.fileName || `photo-${idx+1}.jpg`; a.target = '_blank'; a.click(); }} title="Download"
                                className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                                <Download className="w-3 h-3" />
                              </button>
                              )}
                            </div>
                            {(() => {
                              const currentProj = activeTrial ? projects.find(p => String(p.ID) === String(activeTrial.ProjectID)) : null;
                              const isPotTrial = (activeTrial?.TrialDesign === 'PotTrial' || activeTrial?.TrialDesign === 'rcbd-pot' || !!activeTrial?.PotLabel) || (currentProj?.Design === 'PotTrial' || currentProj?.Design === 'rcbd-pot');
                              if (!isPotTrial || isViewer) return null;

                              let potIdx = -1;
                              const tag = (photo.tag || '').toUpperCase();
                              const label = (photo.label || '').toUpperCase();
                              
                              if (tag.includes('POT A') || tag.includes('PLANT 1') || label.includes('POT A') || label.includes('PLANT 1')) potIdx = 0;
                              else if (tag.includes('POT B') || tag.includes('PLANT 2') || label.includes('POT B') || label.includes('PLANT 2')) potIdx = 1;
                              else if (tag.includes('POT C') || tag.includes('PLANT 3') || label.includes('POT C') || label.includes('PLANT 3')) potIdx = 2;
                              else if (tag.includes('POT D') || tag.includes('PLANT 4') || label.includes('POT D') || label.includes('PLANT 4')) potIdx = 3;
                              else if (tag.includes('POT E') || tag.includes('PLANT 5') || label.includes('POT E') || label.includes('PLANT 5')) potIdx = 4;
                              else {
                                const matchPot = (photo.tag || '').match(/Pot\s+([A-Z])/i) || (photo.label || '').match(/Pot\s+([A-Z])/i);
                                if (matchPot) {
                                  potIdx = matchPot[1].toUpperCase().charCodeAt(0) - 65;
                                } else {
                                  const matchPlant = (photo.tag || '').match(/Plant\s+(\d+)/i) || (photo.label || '').match(/Plant\s+(\d+)/i);
                                  if (matchPlant) {
                                    potIdx = parseInt(matchPlant[1], 10) - 1;
                                  }
                                }
                              }

                              if (potIdx < 0) return null;
                              const potLetter = String.fromCharCode(65 + potIdx);
                              const photoDateStr = toDateKey(photo.date) || toDateKey(new Date());
                              const efficacyData = safeJsonParse(activeTrial?.EfficacyDataJSON, []);
                              const obs = efficacyData.find(o => o.date && toDateKey(o.date) === photoDateStr);
                              const currentHeight = obs?.potHeights?.[potIdx] ?? '';

                              return (
                                <div className="px-2 pb-2 pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2 bg-lime-50/60">
                                  <span className="text-[10px] font-bold text-lime-800 flex items-center gap-1 shrink-0">
                                    🌱 Pot {potLetter} Height:
                                  </span>
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min="0"
                                      max="500"
                                      step="0.1"
                                      placeholder="cm"
                                      value={currentHeight}
                                      onChange={e => handlePhotoHeightChange(photo, e.target.value)}
                                      className="w-16 px-1.5 py-0.5 text-xs border border-lime-300 rounded focus:outline-none focus:ring-1 focus:ring-lime-500 bg-white text-center font-bold text-lime-900"
                                    />
                                    <span className="text-[10px] font-semibold text-lime-700">cm</span>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-center py-12 text-slate-400 border-2 border-dashed rounded-xl">
                      <Camera className="w-10 h-10 mx-auto mb-3 opacity-30" />
                      <p>No photos yet</p>
                      <p className="text-xs mt-1">Capture or upload field photos</p>
                    </div>
                  )}

                  {/* Weed ID / Cover Detection Results (Herbicide Only) */}
                  {activeCategory === 'herbicide' && (weedIdLoading || weedIdResult || detectingCover || coverDetectResult) && (
                    <div className="border rounded-xl p-4 bg-slate-50 space-y-3">
                      {/* Weed ID */}
                      {(weedIdLoading || weedIdResult) && (
                        <div>
                          <p className="text-xs font-bold text-slate-600 uppercase mb-2 flex items-center gap-1"><Leaf className="w-3.5 h-3.5 text-emerald-600" />{activeCategory === 'herbicide' ? 'AI Weed Identification' : `AI ${catConfig.targetLabel} Identification`}</p>
                          {weedIdLoading ? (
                            <div className="flex items-center gap-2 text-xs text-slate-500"><RefreshCw className="w-3.5 h-3.5 animate-spin" />Identifying {activeCategory === 'herbicide' ? 'weeds' : catConfig.targetLabel.toLowerCase()}...</div>
                          ) : weedIdResult && (
                            <div className="space-y-1.5">
                              {weedIdResult.map((w, i) => (
                                <div key={i} className="bg-white border rounded-lg p-2 flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-xs font-bold text-slate-800 truncate">{w.name}</p>
                                    {w.commonName && <p className="text-[10px] text-slate-500 italic">{w.commonName}</p>}
                                    {w.growthStage && <p className="text-[10px] text-slate-400">{w.growthStage}</p>}
                                  </div>
                                  <div className="text-right shrink-0">
                                    <p className="text-xs font-bold text-emerald-700">{w.cover}% cover</p>
                                    <p className="text-[10px] text-slate-400">{Math.round((w.confidence||0)*100)}% conf.</p>
                                  </div>
                                </div>
                              ))}
                              <button onClick={() => {
                                if (!weedIdResult) return;
                                const species = weedIdResult.map(w => w.name).join(', ');
                                toastService.show({ msg: 'Species copied to clipboard', type: 'success' });
                                navigator.clipboard?.writeText(species);
                              }} className="text-xs text-emerald-700 underline">Copy to clipboard</button>
                            </div>
                          )}
                        </div>
                      )}
                      {/* Cover Detection */}
                      {(detectingCover || coverDetectResult) && (
                        <div>
                          <p className="text-xs font-bold text-slate-600 uppercase mb-2 flex items-center gap-1"><ScanLine className="w-3.5 h-3.5 text-violet-600" />{activeCategory === 'herbicide' ? 'Weed Cover Detection' : `${catConfig.primaryMetric.label} Detection`}</p>
                          {detectingCover ? (
                            <div className="flex items-center gap-2 text-xs text-slate-500"><RefreshCw className="w-3.5 h-3.5 animate-spin" />Analyzing image...</div>
                          ) : coverDetectResult && (
                            <div className="grid grid-cols-3 gap-2">
                              <div className="bg-white border rounded-lg p-2 text-center">
                                <p className="text-[10px] text-slate-500 font-semibold">Total {activeCategory === 'herbicide' ? 'Cover' : catConfig.primaryMetric.key}</p>
                                <p className="text-base font-bold text-slate-800">{coverDetectResult.cover}%</p>
                              </div>
                              <div className="bg-emerald-50 border rounded-lg p-2 text-center">
                                <p className="text-[10px] text-emerald-600 font-semibold">Green</p>
                                <p className="text-base font-bold text-emerald-700">{coverDetectResult.greenPct}%</p>
                              </div>
                              <div className="bg-amber-50 border rounded-lg p-2 text-center">
                                <p className="text-[10px] text-amber-600 font-semibold">Brown</p>
                                <p className="text-base font-bold text-amber-700">{coverDetectResult.brownPct}%</p>
                              </div>
                              <div className="col-span-3 flex items-center justify-between gap-2">
                                <span className="text-[10px] text-slate-400">Source: {coverDetectResult.source} | Confidence: {coverDetectResult.confidence}%</span>
                                <button onClick={() => setObsForm(prev => ({ ...prev, weedCover: coverDetectResult.cover }))} className="text-xs px-2 py-1 bg-violet-100 text-violet-700 rounded font-semibold hover:bg-violet-200">Use value</button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Quick weed ID input (Herbicide Only) */}
                  {activeCategory === 'herbicide' && (
                  <div className="border-2 border-dashed border-slate-200 rounded-xl p-3">
                    <p className="text-xs font-semibold text-slate-500 mb-2 flex items-center gap-1"><Leaf className="w-3.5 h-3.5" />Identify Weed from New Photo</p>
                    <input ref={weedIdInputRef} type="file" accept="image/*" className="hidden" onChange={e => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const reader = new FileReader();
                      reader.onload = ev => identifyWeedFromPhoto(ev.target.result);
                      reader.readAsDataURL(f);
                      e.target.value = '';
                    }} />
                    <button onClick={() => weedIdInputRef.current?.click()} className="flex items-center gap-2 px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
                      <Leaf className="w-3.5 h-3.5" /> Upload & Identify Weeds
                    </button>
                  </div>
                  )}
                </div>
              )}

              {/* Chart Tab */}
              {detailTab === 'chart' && (chartDataComputed ? (
                <div>
                  <h3 className="font-semibold text-slate-700 mb-3">{activeCategory === 'herbicide' ? 'Weed Cover & WCE% Timeline' : `${catConfig.primaryMetric.label} & Efficacy Timeline`}</h3>
                  <div className="bg-white border rounded-xl p-3 overflow-x-auto">
                    <div className="flex gap-4 text-xs mb-2">
                      <span className="flex items-center gap-1"><span className="inline-block w-3 h-1 bg-emerald-500 rounded" />{activeCategory === 'herbicide' ? 'Weed Cover %' : `${catConfig.primaryMetric.label} (${catConfig.primaryMetric.unit || '%'})`}</span>
                      {chartDataComputed.wcePts && <span className="flex items-center gap-1"><span className="inline-block w-3 h-1 bg-indigo-400 rounded" style={{borderTop:'2px dashed #818cf8'}} />{activeCategory === 'herbicide' ? 'WCE %' : `${catConfig.primaryMetric.key} %`}</span>}
                    </div>
                    <svg width={chartDataComputed.W} height={chartDataComputed.H} className="w-full" viewBox={`0 0 ${chartDataComputed.W} ${chartDataComputed.H}`}>
                      {[0,25,50,75,100].filter(v => v <= chartDataComputed.maxCover + 5).map(v => (
                        <g key={v}>
                          <line x1={chartDataComputed.PX} y1={chartDataComputed.cy(v)} x2={chartDataComputed.W-16} y2={chartDataComputed.cy(v)} stroke="#e2e8f0" strokeWidth="1" />
                          <text x={chartDataComputed.PX-4} y={chartDataComputed.cy(v)+4} fontSize="9" fill="#94a3b8" textAnchor="end">{v}%</text>
                        </g>
                      ))}
                      <polyline points={chartDataComputed.pts} fill="none" stroke="#10b981" strokeWidth="2.5" strokeLinejoin="round" />
                      {chartDataComputed.wcePts && <polyline points={chartDataComputed.wcePts} fill="none" stroke="#818cf8" strokeWidth="2" strokeDasharray="5,3" strokeLinejoin="round" />}
                      {chartDataComputed.chartData.map((o, i) => {
                        const yVal = Number(getObservationPrimaryValue(activeCategory, o) ?? 0);
                        return (
                        <g key={i}>
                          <circle cx={chartDataComputed.cx(o.daa)} cy={chartDataComputed.cy(yVal)} r="4" fill="#10b981" stroke="white" strokeWidth="1.5" />
                          <text x={chartDataComputed.cx(o.daa)} y={chartDataComputed.H - 8} fontSize="9" fill="#64748b" textAnchor="middle">{o.daa}</text>
                        </g>
                        );
                      })}
                      <line x1={chartDataComputed.PX} y1={chartDataComputed.PY} x2={chartDataComputed.PX} y2={chartDataComputed.H-chartDataComputed.PB} stroke="#cbd5e1" strokeWidth="1.5" />
                      <line x1={chartDataComputed.PX} y1={chartDataComputed.H-chartDataComputed.PB} x2={chartDataComputed.W-16} y2={chartDataComputed.H-chartDataComputed.PB} stroke="#cbd5e1" strokeWidth="1.5" />
                      <text x={chartDataComputed.W/2} y={chartDataComputed.H} fontSize="9" fill="#94a3b8" textAnchor="middle">Days After Application</text>
                    </svg>
                  </div>
                  <div className="mt-3 grid grid-cols-4 gap-2">
                    {(() => {
                      const firstVal = chartDataComputed.chartData[0] ? getObservationPrimaryValue(activeCategory, chartDataComputed.chartData[0]) : null;
                      const lastObs = chartDataComputed.chartData[chartDataComputed.chartData.length - 1];
                      const lastVal = lastObs ? getObservationPrimaryValue(activeCategory, lastObs) : null;
                      const chartUnit = catConfig.primaryMetric.unit || '%';
                      return [
                        [activeCategory === 'herbicide' ? 'First Cover' : `Initial ${catConfig.primaryMetric.key}`, firstVal != null ? `${firstVal}${chartUnit}` : '—', 'bg-blue-50 text-blue-700'],
                        [activeCategory === 'herbicide' ? 'Last Cover' : `Final ${catConfig.primaryMetric.key}`, lastVal != null ? `${lastVal}${chartUnit}` : '—', 'bg-emerald-50 text-emerald-700'],
                        [`Final ${activeCategory === 'herbicide' ? 'WCE' : catConfig.primaryMetric.key}`, chartDataComputed.lastWce !== null ? `${chartDataComputed.lastWce}%` : '—', 'bg-indigo-50 text-indigo-700'],
                        ['Observations', chartDataComputed.chartData.length, 'bg-slate-50 text-slate-700']
                      ];
                    })().map(([l,v,cls]) => (
                      <div key={l} className={`rounded-lg p-2 text-center ${cls}`}><p className="text-xs font-bold opacity-70">{l}</p><p className="text-lg font-bold">{v}</p></div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="text-center py-12 text-slate-400">
                  <TrendingDown className="w-10 h-10 mx-auto mb-3 opacity-30" />
                  <p>No observation data to chart</p>
                </div>
              ))}

              {/* Statistics Tab */}
              {detailTab === 'statistics' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-slate-700">Trial Statistics</h3>
                    <button onClick={calcStats} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
                      <RefreshCw className="w-3.5 h-3.5" /> Calculate Statistics
                    </button>
                  </div>
                  {!statsData.hasStats ? (
                    <div className="text-center py-12 text-slate-400 border-2 border-dashed rounded-xl">
                      <BarChart3 className="w-10 h-10 mx-auto mb-3 opacity-30" />
                      <p>No statistical data yet</p>
                      <p className="text-xs mt-1">Click Calculate Statistics to compute {catConfig.primaryMetric.key} and ANOVA from observations</p>
                    </div>
                  ) : (
                    <div className="space-y-5">
                      {statsData.stats?.wce && statsData.stats.wce.length > 0 && (
                        <div>
                          <h4 className="text-sm font-bold text-slate-700 mb-2">{catConfig.primaryMetric.label} — Per Observation</h4>
                          <div className="overflow-x-auto rounded-xl border">
                            <table className="min-w-full text-xs divide-y divide-slate-200">
                              <thead className="bg-slate-50"><tr>{['DAA', catConfig.targetLabel || 'Target', 'Value', `${catConfig.primaryMetric.key} (${catConfig.primaryMetric.unit || '%'})`, 'Rating'].map(h => <th key={h} className="px-3 py-2 text-left font-semibold text-slate-500 uppercase text-[10px]">{h}</th>)}</tr></thead>
                              <tbody className="divide-y divide-slate-100 bg-white">
                                {statsData.stats.wce.map((w, i) => {
                                  const ratingStyle = 
                                    w.controlRating === 'Baseline' ? 'text-slate-400' :
                                    w.controlRating === 'Excellent' || w.controlRating === 'Good' ? 'text-emerald-600 font-bold' :
                                    w.controlRating === 'Fair' ? 'text-amber-600 font-bold' : 'text-rose-600 font-bold';
                                  
                                  return (
                                    <tr key={i} className={w.controlRating === 'Baseline' ? 'bg-slate-50' : ''}>
                                      <td className="px-3 py-2 font-bold text-slate-600">{w.daa ?? 0}</td>
                                      <td className="px-3 py-2 font-medium text-slate-700 truncate max-w-[100px]">{w.species}</td>
                                      <td className="px-3 py-2 text-slate-500">{w.finalCover}%</td>
                                      <td className={`px-3 py-2 ${ratingStyle}`}>
                                        {w.wce !== null ? `${w.wce.toFixed(1)}%` : '—'}
                                      </td>
                                      <td className="px-3 py-2">
                                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                          w.controlRating === 'Baseline' ? 'bg-slate-200 text-slate-600' : 
                                          w.controlRating === 'Excellent' ? 'bg-emerald-100 text-emerald-800' : 
                                          w.controlRating === 'Good' ? 'bg-blue-100 text-blue-800' : 
                                          w.controlRating === 'Fair' ? 'bg-amber-100 text-amber-800' : 
                                          'bg-rose-100 text-rose-800'
                                        }`}>
                                          {w.controlRating}
                                        </span>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                      {statsData.stats?.anovaResults?.isDescriptiveOnly ? (
                        <div>
                          <h4 className="text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">Descriptive Statistics <span className="text-[10px] font-normal text-slate-400">Computed: {formatDateTime(statsData.stats.calculatedAt)}</span></h4>
                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                            <div className="bg-slate-50 rounded-lg p-3 text-xs border border-slate-100">
                              <span className="font-semibold text-slate-500 block mb-0.5">Observations (N)</span>
                              <span className="text-sm font-bold text-slate-700">{statsData.stats.anovaResults.n}</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-3 text-xs border border-slate-100">
                              <span className="font-semibold text-slate-500 block mb-0.5">Mean Efficacy</span>
                              <span className="text-sm font-bold text-slate-700">{statsData.stats.anovaResults.mean}%</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-3 text-xs border border-slate-100">
                              <span className="font-semibold text-slate-500 block mb-0.5">Std Deviation (SD)</span>
                              <span className="text-sm font-bold text-slate-700">{statsData.stats.anovaResults.stdDev}</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-3 text-xs border border-slate-100">
                              <span className="font-semibold text-slate-500 block mb-0.5">Coeff of Var (CV)</span>
                              <span className="text-sm font-bold text-slate-700">{statsData.stats.anovaResults.cv}%</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-3 text-xs border border-slate-100">
                              <span className="font-semibold text-slate-500 block mb-0.5">Range (Min - Max)</span>
                              <span className="text-sm font-bold text-slate-700">{statsData.stats.anovaResults.min}% - {statsData.stats.anovaResults.max}%</span>
                            </div>
                          </div>
                          <div className="mt-3 p-3 bg-blue-50 text-blue-800 rounded-xl text-xs border border-blue-100">
                            {statsData.stats.anovaResults.designWarning ? (
                              <span>⚠️ {statsData.stats.anovaResults.message}</span>
                            ) : (
                              <span>ℹ️ This is a single-replicate trial. Descriptive statistics summarize trends over time (DAA timepoints). Replicated ANOVA/Tukey significance testing is only scientifically valid when grouping multiple trials at the Project level.</span>
                            )}
                          </div>
                        </div>
                      ) : statsData.stats?.anovaResults?.anovaTable && (
                        <div>
                          <h4 className="text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">ANOVA Results <span className="text-[10px] font-normal text-slate-400">Computed: {formatDateTime(statsData.stats.calculatedAt)}</span></h4>
                          <div className="overflow-x-auto rounded-xl border">
                            <table className="min-w-full text-xs divide-y divide-slate-200">
                              <thead className="bg-slate-50"><tr>{['Source','DF','SS','MS','F','P > F','Sig'].map(h => <th key={h} className="px-3 py-2 text-left font-semibold text-slate-500 uppercase text-[10px]">{h}</th>)}</tr></thead>
                              <tbody className="divide-y divide-slate-100 bg-white">
                                {[statsData.stats.anovaResults.anovaTable.treatment, statsData.stats.anovaResults.anovaTable.block, statsData.stats.anovaResults.anovaTable.error, statsData.stats.anovaResults.anovaTable.total].filter(Boolean).map((row, i) => (
                                  <tr key={i}>
                                    <td className="px-3 py-2 font-medium text-slate-700">{row.source}</td>
                                    <td className="px-3 py-2 text-slate-500">{row.df}</td>
                                    <td className="px-3 py-2 text-slate-500">{Number.isFinite(row.ss) ? row.ss.toFixed(2) : ''}</td>
                                    <td className="px-3 py-2 text-slate-500">{Number.isFinite(row.ms) ? row.ms.toFixed(2) : ''}</td>
                                    <td className="px-3 py-2 text-slate-500">{Number.isFinite(row.f) ? row.f.toFixed(2) : '—'}</td>
                                    <td className="px-3 py-2 text-slate-500">{Number.isFinite(row.p) ? row.p.toFixed(4) : '—'}</td>
                                    <td className="px-3 py-2 font-bold text-slate-700">{row.sig || '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="bg-slate-50 rounded-lg p-2 text-xs">
                              <span className="font-semibold text-slate-500 block">CV:</span>
                              <span className="font-bold text-slate-700">{Number.isFinite(statsData.stats.anovaResults.diagnostics?.cv) ? statsData.stats.anovaResults.diagnostics.cv.toFixed(2) : '—'}%</span>
                              {Number.isFinite(statsData.stats.anovaResults.diagnostics?.cv) && <span className={`ml-1 text-[10px] font-semibold ${ statsData.stats.anovaResults.diagnostics.cv <= 10 ? 'text-emerald-600' : statsData.stats.anovaResults.diagnostics.cv <= 20 ? 'text-blue-600' : statsData.stats.anovaResults.diagnostics.cv <= 30 ? 'text-amber-600' : 'text-red-600' }`}>({interpretCV(statsData.stats.anovaResults.diagnostics.cv)})</span>}
                            </div>
                            <div className="bg-slate-50 rounded-lg p-2 text-xs">
                              <span className="font-semibold text-slate-500 block">R²:</span>
                              <span className="font-bold text-slate-700">{Number.isFinite(statsData.stats.anovaResults.diagnostics?.r_squared) ? statsData.stats.anovaResults.diagnostics.r_squared.toFixed(4) : '—'}</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-2 text-xs">
                              <span className="font-semibold text-slate-500 block">Trial SEM:</span>
                              <span className="font-bold text-slate-700">{Number.isFinite(statsData.stats.anovaResults.diagnostics?.sem) ? statsData.stats.anovaResults.diagnostics.sem.toFixed(4) : '—'}</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-2 text-xs">
                              <span className="font-semibold text-slate-500 block">LSD (p=0.05):</span>
                              <span className="font-bold text-slate-700">{Number.isFinite(statsData.stats.anovaResults.diagnostics?.lsd) ? statsData.stats.anovaResults.diagnostics.lsd.toFixed(4) : '—'}</span>
                            </div>
                          </div>
                        </div>
                      )}
                      {statsData.stats?.lsdResults?.groupings && (
                        <div>
                          <h4 className="text-sm font-bold text-slate-700 mb-2">Fisher's LSD Groupings</h4>
                          <p className="text-xs text-slate-400 mb-2">Alpha = {statsData.stats.lsdResults.alpha}, LSD = {Number.isFinite(statsData.stats.lsdResults.lsd) ? statsData.stats.lsdResults.lsd.toFixed(2) : '—'}</p>
                          <div className="overflow-x-auto rounded-xl border">
                            <table className="min-w-full text-xs divide-y divide-slate-200">
                              <thead className="bg-slate-50"><tr>{['Treatment','Mean WCE','Group'].map(h => <th key={h} className="px-3 py-2 text-left font-semibold text-slate-500 uppercase text-[10px]">{h}</th>)}</tr></thead>
                              <tbody className="divide-y divide-slate-100 bg-white">
                                {statsData.stats.lsdResults.groupings.map((g, i) => (
                                  <tr key={i}>
                                    <td className="px-3 py-2 font-medium text-slate-700">{g.name}</td>
                                    <td className="px-3 py-2 text-slate-500">{Number.isFinite(g.mean) ? g.mean.toFixed(2) : '—'}%</td>
                                    <td className="px-3 py-2 font-bold text-blue-700">{g.grouping || '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* QR Code Tab */}
              {detailTab === 'qr' && (() => {
                const liveUrl = buildPrintableTrialUrl(detailTrial);
                const fmtDate = (d) => formatDate(d);
                return (
                <div className="flex flex-col items-center gap-4 w-full">
                  {/* Mode picker */}
                  <div className="flex w-full rounded-xl overflow-hidden border border-slate-200">
                    {['offline','online'].map(m => (
                      <button key={m}
                        onClick={() => { setQrMode(m); setQrGenerated(false); }}
                        className={`flex-1 py-2 text-sm font-semibold capitalize transition-colors ${
                          qrMode === m ? 'bg-emerald-600 text-white' : 'bg-white text-slate-500 hover:bg-slate-50'
                        }`}>
                        {m === 'offline' ? '📦 Offline QR' : '🌐 Online / Live QR'}
                      </button>
                    ))}
                  </div>

                  {/* Canvas */}
                  <div className="bg-white border-2 border-slate-200 rounded-2xl p-4 shadow-sm">
                    <canvas ref={qrCanvasRef} className="block" />
                    {!qrGenerated && (
                      <div className="w-[220px] h-[220px] flex items-center justify-center text-slate-300 text-xs">
                        Click Generate to create QR
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex gap-3">
                    <button onClick={() => generateQR(detailTrial, qrMode)}
                      className="flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white rounded-lg text-sm font-semibold hover:bg-emerald-700">
                      <QrCode className="w-4 h-4" /> Generate QR
                    </button>
                    {qrGenerated && canDownload && (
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
                      <p><span className="font-semibold text-slate-500">Trial ID:</span> <span className="font-mono">{detailTrial?.ID}</span></p>
                      <p><span className="font-semibold text-slate-500">Product:</span> {detailTrial?.FormulationName}</p>
                      <p><span className="font-semibold text-slate-500">Date:</span> {fmtDate(detailTrial?.Date)}</p>
                      <p><span className="font-semibold text-slate-500">Dosage:</span> {detailTrial?.Dosage || '—'}</p>
                      <p><span className="font-semibold text-slate-500">Location:</span> {detailTrial?.Location || '—'}</p>
                      <p><span className="font-semibold text-slate-500">{catConfig.targetLabel}:</span> {detailTrial?.[catConfig.targetField] || detailTrial?.WeedSpecies || '—'}</p>
                      <p><span className="font-semibold text-slate-500">Replication:</span> {detailTrial?.Replication || '—'}</p>
                      <p className="mt-2 text-slate-400">Works without internet. Scan with Plot Scanner to open this trial.</p>
                    </div>
                  ) : (() => {
                    const LIVE_FIELDS = [
                      { key: 'showFormulationName', label: 'Product Name' },
                      { key: 'showInvestigator', label: 'Investigator' },
                      { key: 'showDate', label: 'Application Date' },
                      { key: 'showDosage', label: 'Dosage' },
                      { key: 'showLocation', label: 'Location' },
                      { key: 'showWeedSpecies', label: `Target ${activeCategory === 'herbicide' ? 'Weeds' : catConfig.targetLabel}s` },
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
                    const globalOnlineRaw = state?.settings?.qrOnlineFields;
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
                    const rawLiveSettings = safeJsonParse(detailTrial?.LiveQRSettings, {});
                    const liveSettings = {
                      ...globalOnlineDefaults,
                      ...rawLiveSettings,
                      ...(Object.prototype.hasOwnProperty.call(rawLiveSettings, 'showInvestigatorName')
                        ? { showInvestigator: rawLiveSettings.showInvestigatorName }
                        : {}),
                    };

                    const handleToggleLiveField = async (fieldKey) => {
                      const updated = { ...liveSettings, [fieldKey]: !liveSettings[fieldKey] };
                      const updatedTrial = { ...detailTrial, LiveQRSettings: JSON.stringify(updated) };
                      // Optimistic UI update
                      updateState({ trials: ((getAppState ? getAppState().trials : null) || state?.trials || []).map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
                      setActiveTrial(updatedTrial);
                      try {
                        await updateTrial({ ID: updatedTrial.ID, LiveQRSettings: updatedTrial.LiveQRSettings }, getAppState);
                        await syncTrialToQrScript({ ID: updatedTrial.ID, LiveQRSettings: updatedTrial.LiveQRSettings });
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
                                    liveSettings[key] ? 'bg-emerald-500' : 'bg-slate-300'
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

              {/* AI Summary Tab */}
              {detailTab === 'ai' && (() => {
                const savedAi = safeJsonParse(detailTrial?.AISummariesJSON, {});
                const currentObsCount = validateEfficacyData(safeJsonParse(detailTrial?.EfficacyDataJSON, []), detailTrial?.Category || activeCategory).length;
                const isStale = savedAi.narrative && savedAi.narrativeObsCount != null && currentObsCount > savedAi.narrativeObsCount;
                return (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold text-slate-700 flex items-center gap-2"><BrainCircuit className="w-4 h-4 text-violet-500" /> AI Trial Narrative</h3>
                      <div className="flex items-center gap-2">
                        {aiSummary && !isEditingAiSummary && (
                          <button
                            onClick={() => {
                              setEditedAiSummary(aiSummary);
                              setIsEditingAiSummary(true);
                            }}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 bg-white rounded-lg hover:bg-slate-50 transition"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit
                          </button>
                        )}
                        <button onClick={generateAiSummary} disabled={aiLoading}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-violet-600 text-white rounded-lg hover:bg-violet-700 disabled:opacity-50">
                          {aiLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                          {aiLoading ? 'Generating...' : (savedAi.narrative ? 'Regenerate' : 'Generate Summary')}
                        </button>
                      </div>
                    </div>
                    {isStale && (
                      <div className="flex items-start gap-2 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2 text-xs text-amber-800">
                        <span className="mt-0.5">⚠</span>
                        <span><strong>{currentObsCount - (savedAi.narrativeObsCount ?? 0)} new observation{currentObsCount - (savedAi.narrativeObsCount ?? 0) !== 1 ? 's' : ''} added</strong> since this narrative was generated. Click <strong>Regenerate</strong> to update before exporting.</span>
                      </div>
                    )}
                    {savedAi.anomalies && savedAi.anomalies.trim() !== '' && savedAi.anomalies.toLowerCase().trim() !== 'none' && (
                      <div className="flex items-start gap-2 bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-800">
                        <span className="mt-0.5">⚠</span>
                        <div>
                          <strong className="block mb-1">Detected Observation Anomalies (Excluded from Official Report):</strong>
                          <span className="whitespace-pre-wrap">{savedAi.anomalies}</span>
                        </div>
                      </div>
                    )}
                    {isEditingAiSummary ? (
                      <div className="space-y-3">
                        <textarea
                          value={editedAiSummary}
                          onChange={(e) => setEditedAiSummary(e.target.value)}
                          rows={15}
                          className="w-full p-4 border border-violet-200 rounded-xl text-sm text-slate-700 leading-relaxed font-mono focus:ring-2 focus:ring-violet-400 focus:border-transparent outline-none resize-y"
                          placeholder="Type or edit the AI trial narrative..."
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => setIsEditingAiSummary(false)}
                            className="px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 bg-white rounded-lg hover:bg-slate-50 transition"
                          >
                            Cancel
                          </button>
                          <button
                            onClick={handleSaveEditedAiSummary}
                            className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition"
                          >
                            Save Changes
                          </button>
                        </div>
                      </div>
                    ) : aiSummary ? (
                      <div className="bg-violet-50 border border-violet-200 rounded-xl p-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                        {aiSummary}
                        {savedAi.narrativeGeneratedAt && (
                          <p className="mt-3 pt-2 border-t border-violet-200 text-[11px] text-violet-400">
                            Generated {new Date(savedAi.narrativeGeneratedAt).toLocaleString()} · based on {savedAi.narrativeObsCount} observation{savedAi.narrativeObsCount !== 1 ? 's' : ''}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="text-center py-10 text-slate-400 border-2 border-dashed rounded-xl">
                        <BrainCircuit className="w-10 h-10 mx-auto mb-3 opacity-30" />
                        <p>No AI summary yet</p>
                        <p className="text-xs mt-1">Click Generate Summary to create an AI narrative for this trial</p>
                        {!state?.settings?.apiKeys?.[0] && (
                          <p className="text-xs mt-2 text-amber-500 font-medium">⚠ Add a Gemini API key in Settings first</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Export Tab */}
              {detailTab === 'export' && (
                <div className="space-y-3">
                  <h3 className="font-semibold text-slate-700 flex items-center gap-2"><FileDown className="w-4 h-4 text-slate-500" /> Export Options</h3>

                  {/* Miklens Bio Institutional Dossier (15-Page Regulatory Protocol) */}
                  <div className="bg-gradient-to-br from-emerald-950 via-slate-900 to-teal-950 rounded-2xl border border-emerald-500/40 p-4 shadow-sm text-white">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-400 shrink-0">
                          <ShieldCheck className="w-4 h-4" />
                        </div>
                        <div>
                          <span className="text-[9px] font-extrabold uppercase tracking-wider text-emerald-400 bg-emerald-950 px-1.5 py-0.5 rounded border border-emerald-500/30">
                            Miklens Bio Regulatory R&amp;D Standard
                          </span>
                          <h4 className="text-sm font-bold text-white mt-0.5">
                            Institutional Bio-Efficacy &amp; Phytotoxicity Dossier
                          </h4>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono font-bold text-emerald-400 bg-emerald-900/60 px-2 py-0.5 rounded border border-emerald-500/30 shrink-0">
                        15-Page Protocol
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 mb-3 leading-relaxed">
                      Complete corporate regulatory evaluation: Botanical weed flora, 5-quadrat sampling counts (Q1 to Q5), mortality % at 7 DAT, density progression, destructive dry biomass (g/m²), 0–10 crop phytotoxicity scale, and two-tier institutional sign-offs.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => handleExportInstitutionalDossier(detailTrial, 'pdf')}
                        className="py-2 px-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 transition shadow-sm active:scale-95"
                      >
                        <Download className="w-3.5 h-3.5" /> PDF Dossier (15p)
                      </button>
                      <button
                        onClick={() => handleExportInstitutionalDossier(detailTrial, 'docx')}
                        className="py-2 px-3 bg-white/10 hover:bg-white/20 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 transition border border-white/20 active:scale-95"
                      >
                        <FileText className="w-3.5 h-3.5" /> Word (DOCX)
                      </button>
                    </div>
                  </div>

                  {/* ── PDF REPORTS ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">PDF Reports</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportPdf(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-red-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">PDF (Ingredients)</p><p className="text-[10px] text-slate-500">With formulation ingredients</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportPdfNoIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-red-500 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">PDF (No Ing.)</p><p className="text-[10px] text-slate-500">Without ingredients list</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportPdfWeedsIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-rose-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">{activeCategory === 'herbicide' ? 'PDF (Weeds + Ing.)' : `PDF (${catConfig.targetLabel}s + Ing.)`}</p><p className="text-[10px] text-slate-500">{activeCategory === 'herbicide' ? 'Weed ID + ingredients' : `${catConfig.targetLabel} ID + ingredients`}</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportPdfWeeds(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-rose-500 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">{activeCategory === 'herbicide' ? 'PDF (Weeds)' : `PDF (${catConfig.targetLabel}s)`}</p><p className="text-[10px] text-slate-500">{activeCategory === 'herbicide' ? 'Weed ID section only' : `${catConfig.targetLabel} ID section only`}</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportFullNoIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-red-700 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Full Report (No Ing.)</p><p className="text-[10px] text-slate-500">Full + timeline, no ingredients</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportFullIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-red-800 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Full Report (w/ Ing.)</p><p className="text-[10px] text-slate-500">Full + timeline + ingredients</p></div>
                    </button>
                  </div>

                  {/* ── SCIENTIFIC PDF ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Scientific PDF</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportSciPdf(detailTrial))} className="flex items-center gap-2 p-2.5 bg-indigo-50 hover:bg-indigo-100 rounded-xl border border-indigo-200 text-left transition">
                      <ScanLine className="w-4 h-4 text-indigo-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Scientific Report (No Ing.)</p><p className="text-[10px] text-slate-500">AI narrative, ANOVA, WCE</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportSciPdfIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-indigo-50 hover:bg-indigo-100 rounded-xl border border-indigo-200 text-left transition">
                      <ScanLine className="w-4 h-4 text-indigo-700 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Scientific Report (w/ Ing.)</p><p className="text-[10px] text-slate-500">AI + ANOVA + ingredients</p></div>
                    </button>
                  </div>

                  {/* ── WORD DOC ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Word Document (.docx)</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportDocNoIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-sky-50 hover:bg-sky-100 rounded-xl border border-sky-200 text-left transition">
                      <FileText className="w-4 h-4 text-sky-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">DOC (No Ing.)</p><p className="text-[10px] text-slate-500">Word doc, no ingredients</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportDocIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-sky-50 hover:bg-sky-100 rounded-xl border border-sky-200 text-left transition">
                      <FileText className="w-4 h-4 text-sky-700 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">DOC (w/ Ing.)</p><p className="text-[10px] text-slate-500">Word doc with ingredients</p></div>
                    </button>
                  </div>

                  {/* ── ADVANCED REPORT ── */}
                  {activeCategory !== 'herbicide' && (
                    <div className="mb-3">
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1 mb-2">Advanced Reports</p>
                      <button onClick={() => triggerExportWithCustomisation(() => handleExportAdvancedExcel(detailTrial))} className="w-full flex items-center gap-2 p-2.5 bg-amber-50 hover:bg-amber-100 rounded-xl border border-amber-200 text-left transition">
                        <FileSpreadsheet className="w-4 h-4 text-amber-600 shrink-0" />
                        <div><p className="text-xs font-semibold text-slate-800 font-bold">Export Advanced Excel (11-Sheet)</p><p className="text-[10px] text-slate-500">TOK2322C standard workbook with formulas, ANOVA, charts, weather, photos</p></div>
                      </button>
                    </div>
                  )}

                  {/* ── PRESENTATION ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Presentation</p>
                  <button onClick={() => triggerExportWithCustomisation(() => handleExportPpt(detailTrial))} className="w-full flex items-center gap-2 p-2.5 bg-orange-50 hover:bg-orange-100 rounded-xl border border-orange-200 text-left transition">
                    <MonitorPlay className="w-4 h-4 text-orange-600 shrink-0" />
                    <div><p className="text-xs font-semibold text-slate-800">Export PPT (.pptx)</p><p className="text-[10px] text-slate-500">Slide deck: title, details, WCE table, timeline, photos, conclusion</p></div>
                  </button>

                  {/* ── FIELD REPORTS ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Field Reports</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => exportHtmlSlide(detailTrial)} className="flex items-center gap-2 p-2.5 bg-blue-50 hover:bg-blue-100 rounded-xl border border-blue-200 text-left transition">
                      <Archive className="w-4 h-4 text-blue-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">HTML Report</p><p className="text-[10px] text-slate-500">Printable standalone page</p></div>
                    </button>
                    <button onClick={() => exportTxtReport(detailTrial)} className="flex items-center gap-2 p-2.5 bg-slate-50 hover:bg-slate-100 rounded-xl border text-left transition">
                      <FileCode className="w-4 h-4 text-slate-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Field Report (.txt)</p><p className="text-[10px] text-slate-500">Plain text, all details</p></div>
                    </button>
                  </div>

                  {/* ── DATA EXPORTS ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Data Exports</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => exportCsv(detailTrial)} className="flex items-center gap-2 p-2.5 bg-emerald-50 hover:bg-emerald-100 rounded-xl border border-emerald-200 text-left transition">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Observations CSV</p><p className="text-[10px] text-slate-500">All observations + species</p></div>
                    </button>
                    <button onClick={() => exportJson(detailTrial)} className="flex items-center gap-2 p-2.5 bg-violet-50 hover:bg-violet-100 rounded-xl border border-violet-200 text-left transition">
                      <FileDown className="w-4 h-4 text-violet-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Raw JSON</p><p className="text-[10px] text-slate-500">Full trial record</p></div>
                    </button>
                  </div>

                  {/* ── SHARE ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Share</p>
                  <button onClick={() => shareTrial(detailTrial)} className="w-full flex items-center gap-2 p-2.5 bg-sky-50 hover:bg-sky-100 rounded-xl border border-sky-200 text-left transition">
                    <Share2 className="w-4 h-4 text-sky-600 shrink-0" />
                    <div><p className="text-xs font-semibold text-slate-800">Share / Copy Summary</p><p className="text-[10px] text-slate-500">Copy to clipboard or share via device</p></div>
                  </button>

                  {/* ── AI ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">AI Analysis</p>
                  <button onClick={() => handleAiSingleGenerate(detailTrial)} disabled={aiGenRunning} className="w-full flex items-center gap-2 p-2.5 bg-violet-50 hover:bg-violet-100 rounded-xl border border-violet-200 text-left transition disabled:opacity-50">
                    <div className="shrink-0">{aiGenRunning ? <RefreshCw className="w-4 h-4 text-violet-600 animate-spin" /> : <BrainCircuit className="w-4 h-4 text-violet-600" />}</div>
                    <div><p className="text-xs font-semibold text-slate-800">{aiGenRunning ? 'Generating...' : 'Generate AI Efficacy Report'}</p><p className="text-[10px] text-slate-500">Saves to AI Summary tab</p></div>
                  </button>

                  {/* ── BULK ── */}
                  <hr className="border-slate-200 my-1" />
                  <button onClick={exportAllCsv} className="w-full flex items-center gap-2 p-2.5 bg-white hover:bg-slate-50 rounded-xl border text-left transition">
                    <FileSpreadsheet className="w-4 h-4 text-slate-500 shrink-0" />
                    <div><p className="text-xs font-semibold text-slate-800">Export ALL Trials (CSV)</p><p className="text-[10px] text-slate-500">{trials.length} trials — full summary</p></div>
                  </button>
                </div>
              )}

              {/* Harvest & Yield Tab */}
              {detailTab === 'harvest' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap justify-between items-center bg-slate-50 p-4 rounded-xl border border-slate-100 gap-3">
                    <div>
                      <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                        <Leaf className="w-4 h-4 text-emerald-600" /> Multi-Harvest & Sequential Yield Log
                      </h4>
                      <p className="text-xs text-slate-500">Record sequential harvest pickings, fruit counts, marketable/cull weights, moisture %, Brix & photos.</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {(harvestForm.pickings || []).length > 0 && (
                        <button
                          type="button"
                          onClick={() => exportHarvestCSV(harvestForm.pickings, detailTrial?.TrialID || detailTrial?.TrialName || 'trial')}
                          className="flex items-center gap-1.5 text-xs bg-white hover:bg-slate-100 text-slate-700 px-3 py-1.5 rounded-lg font-bold transition border border-slate-200 shadow-sm"
                        >
                          <Download className="w-3.5 h-3.5 text-slate-500" /> Export CSV
                        </button>
                      )}
                      {!isViewer && (
                        <button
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
                    const avgFruitWeight = harvestForm.actualFruitCount > 0 ? (totalWeight / harvestForm.actualFruitCount).toFixed(1) : '—';
                    const marketableRatio = totalWeight > 0 ? ((parseFloat(harvestForm.actualMarketableWeight || 0) / totalWeight) * 100).toFixed(1) : '—';
                    const pickingsCount = (harvestForm.pickings || []).length;
                    const unit = harvestForm.yieldUnit || 'g/plant';
                    const plotArea = parseFloat(harvestForm.plotAreaM2 || detailTrial?.PlotSize || 0);
                    let extrapolatedYield = null;
                    if (plotArea > 0 && totalWeight > 0) {
                      if (unit === 'kg/plot') {
                        extrapolatedYield = ((totalWeight / plotArea) * 10).toFixed(2) + ' t/ha';
                      } else if (unit === 'g/plant') {
                        // Assume ~40,000 plants/ha standard estimate
                        extrapolatedYield = ((totalWeight * 40000) / 1000000).toFixed(2) + ' t/ha (est.)';
                      }
                    }

                    return (
                      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 bg-emerald-50/50 p-4 rounded-xl border border-emerald-100">
                        <div className="text-center">
                          <p className="text-[10px] font-bold text-slate-500 uppercase">Pickings Recorded</p>
                          <p className="text-lg font-black text-emerald-800">{pickingsCount > 0 ? `${pickingsCount} ${pickingsCount === 1 ? 'Picking' : 'Pickings'}` : '—'}</p>
                        </div>
                        <div className="text-center md:border-l border-slate-200">
                          <p className="text-[10px] font-bold text-slate-500 uppercase">Cumul. Marketable</p>
                          <p className="text-lg font-black text-emerald-700">{harvestForm.actualMarketableWeight ? `${harvestForm.actualMarketableWeight} ${unit}` : '—'}</p>
                        </div>
                        <div className="text-center md:border-l border-slate-200">
                          <p className="text-[10px] font-bold text-slate-500 uppercase">Total Yield</p>
                          <p className="text-lg font-black text-slate-900">{totalWeight ? `${totalWeight} ${unit}` : '—'}</p>
                        </div>
                        <div className="text-center md:border-l border-slate-200">
                          <p className="text-[10px] font-bold text-slate-500 uppercase">Marketable %</p>
                          <p className="text-lg font-black text-emerald-700">{marketableRatio !== '—' ? `${marketableRatio}%` : '—'}</p>
                        </div>
                        <div className="text-center md:border-l border-slate-200 col-span-2 md:col-span-1">
                          <p className="text-[10px] font-bold text-slate-500 uppercase">Extrapolated Yield</p>
                          <p className="text-lg font-black text-indigo-700">{extrapolatedYield || (unit.includes('/ha') ? `${totalWeight} ${unit}` : '—')}</p>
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
                          const pUnit = p.yieldUnit || harvestForm.yieldUnit || 'g/plant';
                          const pTotal = (parseFloat(p.actualMarketableWeight || 0) + parseFloat(p.actualUnmarketableWeight || 0));
                          const pRatio = pTotal > 0 ? ((parseFloat(p.actualMarketableWeight || 0) / pTotal) * 100).toFixed(1) : null;
                          return (
                            <div key={p.id || pIdx} className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm hover:border-emerald-200 transition">
                              <div className="flex flex-wrap justify-between items-start gap-2 mb-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="bg-emerald-100 text-emerald-800 text-xs font-black px-2.5 py-0.5 rounded-md">
                                    Picking #{p.pickingNumber || (pIdx + 1)}
                                  </span>
                                  <span className="text-xs font-semibold text-slate-500">
                                    {p.harvestDate ? formatDateTime(p.harvestDate) : 'No date'}
                                  </span>
                                  {p.cropStage && (
                                    <span className="text-[11px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded font-medium">
                                      Stage: {p.cropStage}
                                    </span>
                                  )}
                                  {p.moisturePct !== undefined && p.moisturePct !== '' && p.moisturePct !== null && (
                                    <span className="text-[11px] bg-sky-50 text-sky-700 border border-sky-200 px-2 py-0.5 rounded font-semibold">
                                      💧 Moisture: {p.moisturePct}%
                                    </span>
                                  )}
                                  {p.brixScore !== undefined && p.brixScore !== '' && p.brixScore !== null && (
                                    <span className="text-[11px] bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded font-semibold">
                                      🍯 Brix: {p.brixScore}°Bx
                                    </span>
                                  )}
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
                                  <span className="font-bold text-emerald-700">{p.actualMarketableWeight ? `${p.actualMarketableWeight} ${pUnit}` : '—'}</span>
                                </div>
                                <div>
                                  <span className="text-slate-400 block text-[10px] font-semibold uppercase">Unmarketable</span>
                                  <span className="font-bold text-rose-600">{p.actualUnmarketableWeight ? `${p.actualUnmarketableWeight} ${pUnit}` : '—'}</span>
                                  {p.cullReason && (
                                    <span className="block text-[10px] text-rose-700 italic font-medium mt-0.5 truncate">
                                      Reason: {p.cullReason}
                                    </span>
                                  )}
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
                                <p className="text-xs text-slate-600 mt-2 italic bg-white px-2 py-1 rounded border border-slate-100">“{p.notes}”</p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Cumulative Details */}
                  <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-4">
                    <div className="flex justify-between items-center">
                      <h5 className="text-xs font-bold uppercase tracking-wider text-slate-700">Cumulative / Overall Plot Yields</h5>
                      <span className="text-[10px] text-slate-400 font-medium">Aggregated totals</span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Standard Yield Unit</label>
                        <select
                          value={harvestForm.yieldUnit || 'g/plant'}
                          onChange={e => setHarvestForm(prev => ({ ...prev, yieldUnit: e.target.value }))}
                          disabled={isViewer}
                          className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                        >
                          {HARVEST_YIELD_UNITS.map(u => (
                            <option key={u.value} value={u.value}>{u.label}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Plot Area (m²)</label>
                        <input
                          type="number"
                          step="any"
                          placeholder="e.g. 15.0"
                          value={harvestForm.plotAreaM2 || ''}
                          onChange={e => setHarvestForm(prev => ({ ...prev, plotAreaM2: e.target.value }))}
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
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Marketable Yield ({harvestForm.yieldUnit || 'g/plant'})</label>
                        <input
                          type="number"
                          step="any"
                          placeholder="Pristine fruits > 20g"
                          value={harvestForm.actualMarketableWeight || ''}
                          onChange={e => setHarvestForm(prev => ({ ...prev, actualMarketableWeight: e.target.value }))}
                          disabled={isViewer}
                          className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Unmarketable Yield ({harvestForm.yieldUnit || 'g/plant'})</label>
                        <input
                          type="number"
                          step="any"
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
                          const thumbnailSrc = getPhotoThumbnailSrc(photo, 300) || rawSrc;
                          return (
                            <div key={pIdx} className="relative group rounded-xl overflow-hidden border bg-slate-50 aspect-video flex items-center justify-center">
                              <img src={thumbnailSrc} alt={`Harvest photo ${pIdx + 1}`} className="object-cover w-full h-full" />
                              {!isViewer && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (!confirm || await confirm('Remove this harvest photo?', { title: 'Remove Harvest Photo', confirmLabel: 'Remove', variant: 'danger' })) {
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
                        const totals = calculateHarvestTotals(harvestForm.pickings || []);
                        const updatedForm = {
                          ...harvestForm,
                          ...totals
                        };
                        const updated = {
                          ...detailTrial,
                          HarvestDataJSON: JSON.stringify(updatedForm)
                        };
                        updateState({ trials: ((getAppState ? getAppState().trials : null) || state?.trials || []).map(t => t.ID === updated.ID ? updated : t) });
                        setActiveTrial(updated);
                        try {
                          await updateTrial({ ID: updated.ID, HarvestDataJSON: updated.HarvestDataJSON }, getAppState);
                          toastService.show({ msg: 'Harvest & Yield data saved successfully!', type: 'success' });
                        } catch (e) {
                          toastService.show({ msg: 'Failed to save harvest data', type: 'error' });
                        }
                      }}
                      className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition"
                    >
                      Save Harvest & Yield Data
                    </button>
                  )}
                </div>
              )}

              {/* Weather Tab */}
              {detailTab === 'weather' && (() => {
                const risks = getClimateRisks(detailTrial.Temperature, detailTrial.Windspeed, detailTrial.Rain);
                const hasWeather = detailTrial.Temperature || detailTrial.Humidity || detailTrial.Windspeed || detailTrial.Rain;
                return (
                  <div className="space-y-4">
                    <h3 className="font-semibold text-slate-700">Weather at Application</h3>
                    {hasWeather ? (
                      <div className="grid grid-cols-2 gap-4">
                        {[
                          ['Temperature', detailTrial.Temperature, '°C', Thermometer, 'text-orange-500'],
                          ['Humidity', detailTrial.Humidity, '%', Droplets, 'text-blue-500'],
                          ['Wind Speed', detailTrial.Windspeed, 'km/h', Wind, 'text-sky-500'],
                          ['Rainfall', detailTrial.Rain, 'mm', CloudRain, 'text-indigo-500'],
                        ].map(([label, val, unit, Icon, iconCls]) => (
                          <div key={label} className="bg-slate-50 rounded-xl p-4 flex items-center gap-3">
                            <div className={`p-2.5 bg-white rounded-lg shadow-sm ${iconCls}`}><Icon className="w-5 h-5" /></div>
                            <div>
                              <p className="text-xs text-slate-500 font-semibold">{label}</p>
                              <p className="text-xl font-bold text-slate-800">{val ? `${val}${unit}` : '—'}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-center py-8 text-slate-400">
                        <CloudRain className="w-10 h-10 mx-auto mb-3 opacity-30" />
                        <p className="text-sm">No weather data recorded</p>
                        <p className="text-xs mt-1">Edit the trial to add weather conditions</p>
                      </div>
                    )}

                    {/* Spray Weather Risk & Rainfastness Watchdog */}
                    <SprayWeatherRiskBadge
                      weather={{
                        temp: detailTrial.Temperature,
                        humidity: detailTrial.Humidity,
                        wind: detailTrial.Windspeed,
                        rain: detailTrial.Rain
                      }}
                      formulation={detailTrial.FormulationName || detailTrial.FormulationID}
                      activeCategory={detailTrial.Category || state?.activeCategory}
                    />

                    {/* Climate Risk Audit */}
                    <div className="border rounded-xl p-4 bg-slate-50">
                      <p className="text-xs font-bold text-slate-700 uppercase mb-3 flex items-center gap-1.5">
                        <Activity className="w-3.5 h-3.5 text-amber-500" /> Climate Risk Audit
                      </p>
                      {risks.length === 0 ? (
                        <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 rounded-lg p-2">
                          <span className="text-lg">&#10003;</span> No climate risk factors detected for this application.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {risks.map((risk, ri) => (
                            <div key={ri} className={`text-xs px-3 py-2 rounded-lg font-medium ${
                              risk.type === 'danger' ? 'bg-red-50 text-red-700 border border-red-200' :
                              risk.type === 'warning' ? 'bg-amber-50 text-amber-700 border border-amber-200' :
                              'bg-blue-50 text-blue-700 border border-blue-200'
                            }`}>
                              {risk.type === 'danger' ? '⚠️' : risk.type === 'warning' ? '⚠️' : 'ℹ️'} {risk.msg}
                            </div>
                          ))}
                        </div>
                      )}
                      {!hasWeather && (
                        <p className="text-[10px] text-slate-400 mt-2">Add application weather data to enable risk analysis.</p>
                      )}
                    </div>
                  </div>
                );
              })()}
              </ErrorBoundary>
            </div>
          </div>
        </div>,
        document.body
  );
}
