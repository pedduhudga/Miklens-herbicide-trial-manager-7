import React from 'react';
import {
  Activity, Archive, BarChart3, BrainCircuit, Calendar, Camera, Clock, CloudRain,
  Crop, Download, Droplets, Edit, Eye, FileCode, FileDown, FileSpreadsheet, FileText,
  FlaskConical, FolderOpen, FolderPlus, Grid, Hash, Image as ImageIcon, Info, Leaf,
  Lock, MonitorPlay, Navigation, Pencil, Plus, QrCode, RefreshCw, ScanLine, Share2, Shield, ShieldCheck,
  SlidersHorizontal, Sparkles, Thermometer, Trash2, TrendingDown, Unlock, User, Wind, X, Zap,
} from 'lucide-react';
import ErrorBoundary from '../../ErrorBoundary.jsx';
import SprayWeatherRiskBadge from '../../SprayWeatherRiskBadge.jsx';
import { formatDate, formatDateTime, formatPhotoDate, toDateKey, toDatetimeLocal } from '../../../utils/dateUtils.js';
import { safeJsonParse } from '../../../utils/helpers.js';
import { validateEfficacyData } from '../../../utils/analysisUtils.js';
import { resolvePhotoSrc, getPhotoThumbnailSrc, isPhotoBroken, getDriveFileId, isPhotoMarkedBroken, markPhotoUrlBroken } from '../../../utils/photoUtils.js';
import { getPrimaryObservationField, getObservationPrimaryValue, calculateEfficacy } from '../../../utils/categoryConfig.js';
import { canonicalizeWeedSpecies, getWeedBiology, getWeedEPPOCode } from '../../../utils/weedUtils.js';
import { getDetailedControlDaysInfo } from '../../../utils/trialLifecycle.js';
import { CATEGORY_INPUT_PRESETS, getInputCategoryBadge } from '../../../utils/agronomicInputs.js';
import { HARVEST_YIELD_UNITS, exportHarvestCSV } from '../../../utils/harvestUtils.js';
import { updateTrial } from '../../../services/dataLayer.js';
import { toastService } from '../../../services/toastService.js';

export default function TrialDetailApplicationsTab({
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
  return (
    <>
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
    </>
  );
}
