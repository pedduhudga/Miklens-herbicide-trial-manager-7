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

export default function TrialDetailPhotosTab({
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
                                  if (driveId && stage === 0 && !isPhotoMarkedBroken(driveId)) {
                                    img.dataset.errStage = '1';
                                    img.src = `https://drive.google.com/thumbnail?id=${driveId}&sz=w600`;
                                  } else if (stage < 2 && rawSrc && img.src !== rawSrc && !isPhotoMarkedBroken(rawSrc)) {
                                    img.dataset.errStage = '2';
                                    img.src = rawSrc;
                                  } else {
                                    img.onerror = null;
                                    markPhotoUrlBroken(driveId || rawSrc, 'Photo unreachable on Google Drive (HTTP 400/404)');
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
    </>
  );
}
