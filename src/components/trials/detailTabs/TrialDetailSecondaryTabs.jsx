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

export default function TrialDetailSecondaryTabs({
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
    </>
  );
}
