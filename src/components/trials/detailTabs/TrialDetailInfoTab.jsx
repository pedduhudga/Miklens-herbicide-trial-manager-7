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

export default function TrialDetailInfoTab({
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
    </>
  );
}
