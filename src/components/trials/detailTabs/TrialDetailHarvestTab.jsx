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

export default function TrialDetailHarvestTab({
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
    </>
  );
}
