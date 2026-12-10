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

export default function TrialDetailObservationsTab({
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
    </>
  );
}
