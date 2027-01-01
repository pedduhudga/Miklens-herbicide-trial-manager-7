import { useEffect } from 'react';
import {
  ArrowLeft, Download, FileText, LayoutGrid, Loader2, Sparkles,
  ClipboardList, Thermometer, Droplets, CloudRain, BarChart2, Save,
  Plus, Leaf, Table, Layers, Edit, Trash2,
} from 'lucide-react';
import TopBar from '../TopBar.jsx';
import { safeJsonParse } from '../../utils/helpers.js';
import { formatDate, formatDateTime } from '../../utils/dateUtils.js';
import { aggregateProjectHarvest, exportHarvestCSV } from '../../utils/harvestUtils.js';
import {
  CATEGORY_INPUT_PRESETS,
  parseAgronomicInputLog,
  getInputCategoryBadge,
} from '../../utils/agronomicInputs.js';

export default function ProjectSecondaryTabsView({
  viewMode,
  setViewMode,
  onMenuClick,
  activeProject,
  projectTrials,
  projectAnalysisContext,
  theme,
  projectConfig,
  projectCategory,
  wceChartRef,
  perfChartRef,
  speciesChartRef,
  radarChartRef,
  yieldChartRef,
  onReportMounted,
  analysisResults,
  postHocMethod,
  handlePostHocChange,
  narrative,
  setNarrative,
  handleSaveNarrative,
  isSavingNarrative,
  handleGenerateNarrative,
  isGeneratingNarrative,
  isLocked,
  isEffectiveLocked,
  triggerExportWithCustomisation,
  handleDownloadMasterPDF,
  handleDownloadMasterDocx,
  handleDownloadMasterPpt,
  handleOpenProjAppModal,
  applyPresetToProjAppForm,
  handleDeleteProjApp,
  handleOpenBatchHarvest,
  treatments,
  projectBlocks,
  renderModals,
}) {
  useEffect(() => {
    if (viewMode === 'report') {
      onReportMounted?.();
    }
  }, [viewMode]); // eslint-disable-line react-hooks/exhaustive-deps

  if (viewMode === 'report') {
    const temps = projectTrials.map(t => parseFloat(t.Temperature)).filter(n => isFinite(n));
    const hums = projectTrials.map(t => parseFloat(t.Humidity)).filter(n => isFinite(n));
    const rains = projectTrials.map(t => parseFloat(t.Rain)).filter(n => isFinite(n));
    const avg = arr => arr.length ? (arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1) : 'N/A';
    const sum = arr => arr.length ? arr.reduce((a, b) => a + b, 0).toFixed(1) : 'N/A';

    return (
      <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50">
        <TopBar title={`Scientific Report - ${activeProject.Name}`} onMenuClick={onMenuClick} />
        <div className="flex-1 overflow-y-auto">
          {/* Header */}
          <div className="bg-white border-b px-6 py-4">
            <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <button onClick={() => setViewMode('dashboard')} className="p-2 rounded-full hover:bg-slate-100 transition">
                  <ArrowLeft className="h-6 w-6 text-slate-600" />
                </button>
                <div>
                  <h1 className="text-2xl font-bold text-slate-800">Scientific Trial Report</h1>
                  <p className="text-xs text-slate-500">{activeProject.Name} (ID: {activeProject.ID}) — Analyzed Parameter: {projectAnalysisContext?.analyzedMetricLabel || activeProject.Metric}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  onClick={() => triggerExportWithCustomisation(handleDownloadMasterPDF)}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 shadow-md transition text-sm font-bold"
                >
                  <Download className="h-4 w-4" />
                  Download PDF
                </button>
                <button
                  onClick={() => triggerExportWithCustomisation(handleDownloadMasterDocx)}
                  className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 shadow-md transition text-sm font-bold"
                >
                  <FileText className="h-4 w-4" />
                  Download Word (DOCX)
                </button>
                <button
                  onClick={() => triggerExportWithCustomisation(handleDownloadMasterPpt)}
                  className="bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 shadow-md transition text-sm font-bold"
                >
                  <LayoutGrid className="h-4 w-4" />
                  Download PowerPoint (PPTX)
                </button>
                <button
                  onClick={handleGenerateNarrative}
                  disabled={isGeneratingNarrative}
                  className="bg-indigo-600 text-white px-4 py-2 rounded-lg flex items-center gap-2 shadow-md hover:bg-indigo-700 transition text-sm font-bold disabled:opacity-50"
                >
                  {isGeneratingNarrative ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  Generate AI Narrative
                </button>
              </div>
            </div>
          </div>

          <div className="max-w-7xl mx-auto p-6 space-y-6">
            {/* 1. Protocol & Conditions Summary */}
            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
              <h3 className="font-bold text-slate-800 border-b pb-2 mb-4 flex items-center gap-2 text-sm">
                <ClipboardList className={`h-4 w-4 ${theme.text}`} />
                Trial Conditions & Protocol
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs text-slate-600">
                <div>
                  <h4 className="font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Site Information</h4>
                  <p><span className="text-slate-400">Location:</span> <span className="font-semibold text-slate-700">{activeProject.Location || '—'}</span></p>
                  <p><span className="text-slate-400">Investigator:</span> <span className="font-semibold text-slate-700">{activeProject.Investigator || '—'}</span></p>
                  <p><span className="text-slate-400">Design:</span> <span className="font-semibold text-slate-700">{activeProject.Design || 'RCBD'} ({projectTrials.length} plots)</span></p>
                </div>
                <div>
                  <h4 className="font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Application Details</h4>
                  <p><span className="text-slate-400">Crop:</span> <span className="font-semibold text-slate-700">{activeProject.Crop || '—'}</span></p>
                  <p><span className="text-slate-400">Spray Volume:</span> <span className="font-semibold text-slate-700">{activeProject.SprayVolume ? `${activeProject.SprayVolume} L/ha` : '—'}</span></p>
                  <p><span className="text-slate-400">Start Date:</span> <span className="font-semibold text-slate-700">{activeProject.StartDate ? formatDate(activeProject.StartDate) : '—'}</span></p>
                </div>
                <div>
                  <h4 className="font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Avg. Weather Conditions</h4>
                  {temps.length > 0 ? (
                    <div className="flex gap-3 mt-1">
                      <div className="text-center bg-orange-50 p-2 rounded-lg border border-orange-100 flex-1">
                        <Thermometer className="h-4 w-4 mx-auto text-orange-500 mb-1" />
                        <span className="font-bold text-orange-700 text-xs">{avg(temps)}°C</span>
                      </div>
                      <div className="text-center bg-blue-50 p-2 rounded-lg border border-blue-100 flex-1">
                        <Droplets className="h-4 w-4 mx-auto text-blue-500 mb-1" />
                        <span className="font-bold text-blue-700 text-xs">{avg(hums)}%</span>
                      </div>
                      <div className="text-center bg-slate-50 p-2 rounded-lg border border-slate-200 flex-1">
                        <CloudRain className="h-4 w-4 mx-auto text-slate-500 mb-1" />
                        <span className="font-bold text-slate-700 text-xs">{sum(rains)}mm</span>
                      </div>
                    </div>
                  ) : <p className="text-slate-400 italic">No weather data recorded.</p>}
                </div>
              </div>
            </div>

            {/* 2. Visual Analysis Charts */}
            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
              <h3 className="font-bold text-slate-800 border-b pb-2 mb-6 flex items-center gap-2 text-sm">
                <BarChart2 className={`h-4 w-4 ${theme.text}`} />
                Visual Analysis
              </h3>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
                <div>
                  <h4 className="text-xs font-semibold text-slate-500 mb-3 text-center">
                    {projectConfig.primaryMetric.label || projectConfig.primaryMetric.key} Over Time (per Treatment)
                  </h4>
                  <div className="h-[260px] relative">
                    <canvas ref={wceChartRef}></canvas>
                  </div>
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-slate-500 mb-3 text-center">
                    Final Treatment Means ({projectAnalysisContext?.analyzedMetricLabel || projectConfig.primaryMetric.label || ''})
                  </h4>
                  <div className="h-[260px] relative">
                    <canvas ref={perfChartRef}></canvas>
                  </div>
                </div>
              </div>

              {/* Stacked Species & Radar Charts (only relevant for target/species trials) */}
              {projectCategory === 'herbicide' && (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-8 mt-8 border-t pt-8">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-500 mb-3 text-center">Mean Target Cover by {projectConfig.targetLabel} (Final)</h4>
                    <div className="h-[260px] relative">
                      <canvas ref={speciesChartRef}></canvas>
                    </div>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold text-slate-500 mb-3 text-center">{projectConfig.primaryMetric.label || projectConfig.primaryMetric.key} Spectrum (Radar)</h4>
                    <div className="h-[260px] relative">
                      <canvas ref={radarChartRef}></canvas>
                    </div>
                  </div>
                </div>
              )}

              {/* Yield Chart Container */}
              <div id="project-yield-container" className="mt-8 border-t pt-8 hidden">
                <h4 className="text-xs font-semibold text-slate-500 mb-3 text-center">Crop Yield Analysis</h4>
                <div className="h-[260px] relative max-w-xl mx-auto">
                  <canvas ref={yieldChartRef}></canvas>
                </div>
              </div>
            </div>

            {/* 3. Detailed Efficacy & Statistical Separation */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Left Column: Tables */}
              <div className="lg:col-span-2 space-y-6">
                {/* Means Table */}
                <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
                    <div>
                      <h3 className="font-bold text-slate-800 text-sm">Treatment Means & Significance</h3>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {postHocMethod === 'tukey'
                          ? "Tukey HSD controls family-wise error (more conservative)."
                          : "Fisher's LSD is more powerful but less conservative."}
                      </p>
                    </div>
                    <div className="shrink-0">
                      <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">Post-hoc test</label>
                      <select value={postHocMethod} onChange={e => handlePostHocChange(e.target.value)} className={`text-xs border rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 ${theme.ring}`}>
                        <option value="lsd">Fisher's LSD</option>
                        <option value="tukey">Tukey HSD</option>
                      </select>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-slate-500 font-bold uppercase">
                        <tr>
                          <th className="p-3">Treatment</th>
                          <th className="p-3 text-center">Mean</th>
                          <th className="p-3 text-center">Group ({postHocMethod === 'tukey' ? 'Tukey' : 'LSD'})</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {analysisResults && (analysisResults.grouping || []).map((g, i) => (
                          <tr key={i} className="hover:bg-slate-50">
                            <td className="p-3 font-medium text-slate-700">{g.name}</td>
                            <td className="p-3 text-center">{Number.isFinite(g.mean) ? g.mean.toFixed(2) : '—'}</td>
                            <td className={`p-3 text-center font-bold ${theme.textDark}`}>{g.grouping || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-4 text-[10px] text-slate-400">
                    {analysisResults?.anova?.isNonRandomizedStripe || analysisResults?.nonRandomized
                      ? 'Descriptive summary only — inferential ANOVA and post-hoc letters are suppressed for non-randomized stripe layouts.'
                      : `Means sharing the same letter are not significantly different (${postHocMethod === 'tukey' ? 'Tukey HSD' : "Fisher's LSD"}, α=0.05).`}
                    {Number.isFinite(analysisResults?.postHoc?.value) && <span className="ml-2 font-semibold">{postHocMethod === 'tukey' ? 'HSD' : 'LSD'} (0.05) = {analysisResults.postHoc.value.toFixed(2)}</span>}
                  </p>
                </div>

                {/* ANOVA Table */}
                <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                  <h3 className="font-bold text-slate-800 mb-4 text-sm">
                    {analysisResults?.anova?.isNonRandomizedStripe || analysisResults?.nonRandomized
                      ? 'Statistical Summary (Descriptive Only — Non-Randomized Stripe)'
                      : 'ANOVA Results'}
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-slate-500 font-bold uppercase">
                        <tr>
                          <th className="p-3">Source</th>
                          <th className="p-3 text-right">DF</th>
                          <th className="p-3 text-right">SS</th>
                          <th className="p-3 text-right">MS</th>
                          <th className="p-3 text-right">F</th>
                          <th className="p-3 text-right">P</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {analysisResults?.anova && (
                          <>
                            <tr>
                              <td className="p-3 font-medium">Treatment</td>
                              <td className="p-3 text-right">{analysisResults.anova.dfTreat ?? '—'}</td>
                              <td className="p-3 text-right">{Number.isFinite(analysisResults.anova.ssTreat) ? analysisResults.anova.ssTreat.toFixed(2) : '—'}</td>
                              <td className="p-3 text-right">{Number.isFinite(analysisResults.anova.msTreat) ? analysisResults.anova.msTreat.toFixed(2) : '—'}</td>
                              <td className="p-3 text-right font-bold">{Number.isFinite(analysisResults.anova.fVal) ? analysisResults.anova.fVal.toFixed(2) : '—'}</td>
                              <td className={`p-3 text-right ${(analysisResults.anova.pVal ?? 1) < 0.05 ? `${theme.text} font-bold` : ''}`}>
                                {Number.isFinite(analysisResults.anova.pVal) ? analysisResults.anova.pVal.toFixed(4) : '—'}
                              </td>
                            </tr>
                            {Number.isFinite(analysisResults.anova.ssBlock) && (
                              <tr>
                                <td className="p-3 font-medium">Block</td>
                                <td className="p-3 text-right">{analysisResults.anova.dfBlock ?? '—'}</td>
                                <td className="p-3 text-right">{Number.isFinite(analysisResults.anova.ssBlock) ? analysisResults.anova.ssBlock.toFixed(2) : '—'}</td>
                                <td className="p-3 text-right">{Number.isFinite(analysisResults.anova.msBlock) ? analysisResults.anova.msBlock.toFixed(2) : '—'}</td>
                                <td className="p-3 text-right"></td>
                                <td className="p-3 text-right"></td>
                              </tr>
                            )}
                            <tr>
                              <td className="p-3 font-medium">Error</td>
                              <td className="p-3 text-right">{analysisResults.anova.dfError ?? '—'}</td>
                              <td className="p-3 text-right">{Number.isFinite(analysisResults.anova.ssError) ? analysisResults.anova.ssError.toFixed(2) : '—'}</td>
                              <td className="p-3 text-right">{Number.isFinite(analysisResults.anova.msError) ? analysisResults.anova.msError.toFixed(2) : '—'}</td>
                              <td className="p-3 text-right"></td>
                              <td className="p-3 text-right"></td>
                            </tr>
                            {Number.isFinite(analysisResults.anova.ssTotal) && (
                              <tr className="bg-slate-50 font-semibold">
                                <td className="p-3">Total</td>
                                <td className="p-3 text-right">{analysisResults.anova.dfTotal ?? '—'}</td>
                                <td className="p-3 text-right">{Number.isFinite(analysisResults.anova.ssTotal) ? analysisResults.anova.ssTotal.toFixed(2) : '—'}</td>
                                <td className="p-3 text-right"></td>
                                <td className="p-3 text-right"></td>
                                <td className="p-3 text-right"></td>
                              </tr>
                            )}
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Right Column: Narrative & Stats Summary */}
              <div className="space-y-6">
                {/* AI narrative */}
                <div className="bg-gradient-to-br from-indigo-50 to-purple-50 p-6 rounded-xl border border-indigo-100">
                  <h3 className="font-bold text-indigo-900 mb-1 flex items-center gap-2 text-sm">
                    <FileText className="h-4 w-4" /> Agronomist Narrative
                  </h3>
                  <p className="text-[10px] text-indigo-700 mb-3">AI-generated summary of findings.</p>
                  <textarea
                    value={narrative}
                    onChange={e => setNarrative(e.target.value)}
                    rows={12}
                    className="w-full p-3 rounded-lg border-0 shadow-inner bg-white/80 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-300 resize-y"
                    placeholder="Type narrative or generate using AI..."
                  />
                  <button
                    onClick={handleSaveNarrative}
                    disabled={isSavingNarrative}
                    className={`mt-3 w-full ${theme.bg} text-white py-2 rounded-lg font-bold transition text-xs flex items-center justify-center gap-2`}
                  >
                    {isSavingNarrative ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    Save Narrative
                  </button>
                </div>

                {/* Trial Statistics Summary Panel */}
                <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                  <h3 className="font-bold text-slate-800 mb-4 text-xs uppercase tracking-wider">Trial Statistics</h3>
                  <div className="space-y-3 text-xs">
                    <div className="flex justify-between items-center pb-2 border-b border-slate-100">
                      <span className="text-slate-500">CV (%)</span>
                      <span className="font-bold text-slate-800">
                        {Number.isFinite(analysisResults?.anova?.cv) ? `${analysisResults.anova.cv.toFixed(2)}%` : '—'}
                      </span>
                    </div>
                    <div className="flex justify-between items-center pb-2 border-b border-slate-100">
                      <span className="text-slate-500">{postHocMethod === 'tukey' ? 'HSD (0.05)' : 'LSD (0.05)'}</span>
                      <span className="font-bold text-slate-800">
                        {Number.isFinite(analysisResults?.postHoc?.value) ? analysisResults.postHoc.value.toFixed(2) : '—'}
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-500">Design</span>
                      <span className="font-bold text-slate-800">
                        {analysisResults?.balance?.isBalanced ? 'Balanced RCBD' : 'Unbalanced RCBD (robust)'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        {renderModals()}
      </div>
    );
  }

  if (viewMode === 'agronomic-inputs') {
    const agronomicInputs = parseAgronomicInputLog(activeProject.ApplicationLogJSON || activeProject.AgronomicInputsJSON);
    const fertCount = agronomicInputs.filter(a => ['fertilizer', 'micronutrient', 'soil_amendment'].includes(a.inputType)).length;
    const protCount = agronomicInputs.filter(a => ['fungicide', 'pesticide', 'herbicide'].includes(a.inputType)).length;
    const bioCount = agronomicInputs.filter(a => ['biostimulant', 'growth_regulator'].includes(a.inputType)).length;
    const presets = CATEGORY_INPUT_PRESETS[projectCategory] || CATEGORY_INPUT_PRESETS['nutrition'] || [];

    return (
      <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50">
        <TopBar title={`Agronomic Operations — ${activeProject.Name}`} onMenuClick={onMenuClick} />
        <div className="flex-1 overflow-y-auto">
          {/* Header */}
          <div className="bg-white border-b px-4 py-4">
            <div className="max-w-7xl mx-auto">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <button onClick={() => setViewMode('dashboard')} className="p-2 rounded-lg border hover:bg-slate-50 transition shrink-0">
                    <ArrowLeft className="w-4 h-4 text-slate-600" />
                  </button>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl font-bold text-slate-800">{activeProject.Name}</h2>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-bold uppercase ${isLocked ? 'bg-slate-800 text-white' : 'bg-emerald-100 text-emerald-800'}`}>
                        Agronomic Program
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">Category: {projectCategory.toUpperCase()} · {agronomicInputs.length} operations logged · {projectTrials.length} plots covered</p>
                  </div>
                </div>
                <button
                  onClick={() => handleOpenProjAppModal()}
                  disabled={isEffectiveLocked}
                  className={`flex items-center gap-2 ${theme.bg} text-white px-4 py-2 rounded-lg text-sm font-bold shadow-sm transition disabled:opacity-50`}
                >
                  <Plus className="w-4 h-4" />
                  Log Agronomic Input
                </button>
              </div>

              {/* Navigation Tabs */}
              <div className="flex items-center gap-2 mt-4 border-t border-slate-100 pt-3 overflow-x-auto">
                <button
                  onClick={() => setViewMode('dashboard')}
                  className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 transition shrink-0"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Overview & Layout
                </button>
                <button
                  onClick={() => setViewMode('agronomic-inputs')}
                  className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition shrink-0 ${theme.bg} text-white shadow-sm`}
                >
                  <Leaf className="w-3.5 h-3.5" />
                  Agronomic Inputs & Operations
                  {agronomicInputs.length > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-white/25 text-white">{agronomicInputs.length}</span>
                  )}
                </button>
                <button
                  onClick={() => setViewMode('harvest-yield')}
                  className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 transition shrink-0"
                >
                  <Table className="w-3.5 h-3.5" />
                  Multi-Harvest & Yield Matrix
                  {(() => {
                    const agg = aggregateProjectHarvest(projectTrials);
                    return agg.totalPickingsCount > 0 ? (
                      <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-slate-200 text-slate-700">{agg.totalPickingsCount}</span>
                    ) : null;
                  })()}
                </button>
                <button
                  onClick={() => setViewMode('split-viewer')}
                  className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 transition shrink-0"
                >
                  <Layers className="w-3.5 h-3.5" />
                  Plot Viewer
                </button>
                <button
                  onClick={() => setViewMode('report')}
                  className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 transition shrink-0"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Scientific Report
                </button>
              </div>
            </div>
          </div>

          <div className="max-w-7xl mx-auto p-4 space-y-5">
            {/* Stat Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100">
                <div className="text-xs text-slate-500 font-medium">Total Operations</div>
                <div className="text-2xl font-bold text-slate-800 mt-1">{agronomicInputs.length}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">Recorded events</div>
              </div>
              <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100">
                <div className="text-xs text-slate-500 font-medium">Fertilizer & Nutrition</div>
                <div className="text-2xl font-bold text-emerald-600 mt-1">{fertCount}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">Basal & fertigation</div>
              </div>
              <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100">
                <div className="text-xs text-slate-500 font-medium">Pesticide / Fungicide</div>
                <div className="text-2xl font-bold text-rose-600 mt-1">{protCount}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">Crop protection</div>
              </div>
              <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100">
                <div className="text-xs text-slate-500 font-medium">Biostimulants & Others</div>
                <div className="text-2xl font-bold text-purple-600 mt-1">{bioCount}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">Growth boosters</div>
              </div>
            </div>

            {/* Quick Presets Bar */}
            <div className="bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200/70 rounded-xl p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-600" />
                  <span className="text-xs font-bold text-emerald-900 uppercase tracking-wide">
                    Quick Field Presets ({projectCategory.toUpperCase()})
                  </span>
                </div>
                <span className="text-[11px] text-emerald-700">Click any standard treatment below to prefill input log</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {presets.map((preset, pIdx) => (
                  <button
                    key={pIdx}
                    onClick={() => {
                      handleOpenProjAppModal();
                      setTimeout(() => applyPresetToProjAppForm(preset), 50);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-emerald-200 hover:border-emerald-500 hover:bg-emerald-600 hover:text-white rounded-lg text-xs font-medium text-emerald-900 shadow-xs transition"
                  >
                    <Plus className="w-3 h-3 shrink-0" />
                    <span>{preset.productName}</span>
                    <span className="opacity-75 text-[10px]">({preset.dosage} {preset.dosageUnit})</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Agronomic Inputs Table / List */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-100 overflow-hidden">
              <div className="p-4 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Leaf className="w-4 h-4 text-emerald-600" />
                  <h3 className="font-bold text-slate-800 text-sm">Agronomic Inputs & Crop Management Log</h3>
                </div>
                <span className="text-xs text-slate-400">{agronomicInputs.length} entries</span>
              </div>

              {agronomicInputs.length === 0 ? (
                <div className="text-center py-12 px-4">
                  <div className="w-12 h-12 rounded-full bg-emerald-50 flex items-center justify-center mx-auto mb-3">
                    <Leaf className="w-6 h-6 text-emerald-600" />
                  </div>
                  <h4 className="text-sm font-bold text-slate-700">No Agronomic Inputs Logged Yet</h4>
                  <p className="text-xs text-slate-400 max-w-md mx-auto mt-1 mb-4">
                    Scientific trial dossiers require complete records of all field applications (fertilizers, fungicides, insecticides, biostimulants, soil amendments) with dosages, dates, and application methods.
                  </p>
                  <button
                    onClick={() => handleOpenProjAppModal()}
                    className={`inline-flex items-center gap-2 ${theme.bg} text-white px-4 py-2 rounded-lg text-xs font-bold shadow-sm transition`}
                  >
                    <Plus className="w-4 h-4" />
                    Log First Agronomic Input
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                      <tr>
                        <th className="py-3 px-4">Date & Code</th>
                        <th className="py-3 px-4">Category</th>
                        <th className="py-3 px-4">Product & Active Ingredient</th>
                        <th className="py-3 px-4">Dosage</th>
                        <th className="py-3 px-4">Method & Scope</th>
                        <th className="py-3 px-4">Stage & Purpose</th>
                        <th className="py-3 px-4">Operator</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {agronomicInputs.map((item, idx) => {
                        const badge = getInputCategoryBadge(item.inputType);
                        return (
                          <tr key={idx} className="hover:bg-slate-50 transition">
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="font-bold text-slate-800">{formatDateTime(item.date)}</div>
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5">{item.code || `INP-${idx + 1}`}</div>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.badge || ''}`}>
                                {badge.label}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-bold text-slate-800">{item.productName || '—'}</div>
                              {item.activeIngredient && (
                                <div className="text-[11px] text-slate-500">{item.activeIngredient}</div>
                              )}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap font-bold text-emerald-700">
                              {item.dosage ? `${item.dosage} ${item.dosageUnit || ''}` : '—'}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="font-medium text-slate-700">{item.method || 'Foliar Spray'}</div>
                              <div className="text-[10px] text-slate-400">{item.appliedScope || 'Blanket'}</div>
                            </td>
                            <td className="py-3 px-4">
                              <div className="text-slate-700 font-medium">{item.cropStage || '—'}</div>
                              {item.targetPurpose && (
                                <div className="text-[10px] text-slate-500 italic">{item.targetPurpose}</div>
                              )}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap text-slate-600">
                              {item.operator || '—'}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  onClick={() => handleOpenProjAppModal(item, idx)}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition"
                                  title="Edit"
                                >
                                  <Edit className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handleDeleteProjApp(idx)}
                                  className="p-1.5 rounded-lg text-red-500 hover:text-red-700 hover:bg-red-50 transition"
                                  title="Delete"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
          {renderModals()}
        </div>
      </div>
    );
  }

  if (viewMode === 'harvest-yield') {
    const aggHarvest = aggregateProjectHarvest(projectTrials);
    const uniquePickings = [...new Set(projectTrials.flatMap(t => {
      const hData = safeJsonParse(t.HarvestDataJSON, {});
      return (hData.pickings || []).map(p => parseInt(p.pickingNumber) || 1);
    }))].sort((a, b) => a - b);

    const trtMatrix = treatments.map(trtName => {
      const trialsForTrt = projectTrials.filter(t => t.FormulationName === trtName);
      const yields = trialsForTrt.map(t => parseFloat(t.Yield || t.YieldValue) || 0).filter(v => v > 0);
      const mean = yields.length > 0 ? yields.reduce((a, b) => a + b, 0) / yields.length : 0;
      const variance = yields.length > 1 ? yields.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / (yields.length - 1) : 0;
      const sd = Math.sqrt(variance);
      const cv = mean > 0 ? (sd / mean) * 100 : 0;

      return {
        name: trtName,
        trials: trialsForTrt,
        yields,
        mean,
        sd,
        cv,
      };
    });

    return (
      <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50">
        <TopBar title={`Harvest & Yield Matrix — ${activeProject.Name}`} onMenuClick={onMenuClick} />
        <div className="flex-1 overflow-y-auto">
          {/* Header */}
          <div className="bg-white border-b px-4 py-4">
            <div className="max-w-7xl mx-auto">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <button onClick={() => setViewMode('dashboard')} className="p-2 rounded-lg border hover:bg-slate-50 transition shrink-0">
                    <ArrowLeft className="w-4 h-4 text-slate-600" />
                  </button>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl font-bold text-slate-800">{activeProject.Name}</h2>
                      <span className="px-2 py-0.5 rounded-full text-xs font-bold uppercase bg-amber-100 text-amber-800">
                        Multi-Picking Yield
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {aggHarvest.totalPickingsCount} pickings logged across {projectTrials.length} plots · Unit: {projectTrials[0]?.YieldUnit || 'kg/plot'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => exportHarvestCSV(aggHarvest, activeProject.Name)}
                    className="flex items-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 px-3.5 py-2 rounded-lg text-xs font-bold transition shadow-xs"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Harvest CSV
                  </button>
                  <button
                    onClick={() => handleOpenBatchHarvest()}
                    disabled={isEffectiveLocked}
                    className={`flex items-center gap-2 ${theme.bg} text-white px-4 py-2 rounded-lg text-sm font-bold shadow-sm transition disabled:opacity-50`}
                  >
                    <Plus className="w-4 h-4" />
                    Batch Harvest Entry
                  </button>
                </div>
              </div>

              {/* Navigation Tabs */}
              <div className="flex items-center gap-2 mt-4 border-t border-slate-100 pt-3 overflow-x-auto">
                <button
                  onClick={() => setViewMode('dashboard')}
                  className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 transition shrink-0"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Overview & Layout
                </button>
                <button
                  onClick={() => setViewMode('agronomic-inputs')}
                  className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 transition shrink-0"
                >
                  <Leaf className="w-3.5 h-3.5" />
                  Agronomic Inputs & Maintenance
                  {(() => {
                    const cnt = parseAgronomicInputLog(activeProject.ApplicationLogJSON || activeProject.AgronomicInputsJSON).length;
                    return cnt > 0 ? (
                      <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-slate-200 text-slate-700">{cnt}</span>
                    ) : null;
                  })()}
                </button>
                <button
                  onClick={() => setViewMode('harvest-yield')}
                  className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition shrink-0 ${theme.bg} text-white shadow-sm`}
                >
                  <Table className="w-3.5 h-3.5" />
                  Multi-Harvest & Yield Matrix
                  {aggHarvest.totalPickingsCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-white/25 text-white">{aggHarvest.totalPickingsCount}</span>
                  )}
                </button>
                <button
                  onClick={() => setViewMode('split-viewer')}
                  className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 transition shrink-0"
                >
                  <Layers className="w-3.5 h-3.5" />
                  Plot Viewer
                </button>
                <button
                  onClick={() => setViewMode('report')}
                  className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 transition shrink-0"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Scientific Report
                </button>
              </div>
            </div>
          </div>

          <div className="max-w-7xl mx-auto p-4 space-y-5">
            {/* Yield KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
              <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100">
                <div className="text-xs text-slate-500 font-medium">Total Pickings</div>
                <div className="text-2xl font-bold text-slate-800 mt-1">{aggHarvest.totalPickingsCount}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">{uniquePickings.length} distinct picking sessions</div>
              </div>
              <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100">
                <div className="text-xs text-slate-500 font-medium">Mean Marketable Yield</div>
                <div className="text-2xl font-bold text-emerald-600 mt-1">
                  {aggHarvest.avgMarketablePerPlot.toLocaleString(undefined, { maximumFractionDigits: 1 })}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">{projectTrials[0]?.YieldUnit || 'kg/plot'} per plot</div>
              </div>
              <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100">
                <div className="text-xs text-slate-500 font-medium">Marketable Rate</div>
                <div className="text-2xl font-bold text-teal-600 mt-1">{aggHarvest.marketablePct.toFixed(1)}%</div>
                <div className="text-[11px] text-slate-400 mt-0.5">of total harvested biomass</div>
              </div>
              <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100">
                <div className="text-xs text-slate-500 font-medium">Extrapolated Yield</div>
                <div className="text-2xl font-bold text-blue-600 mt-1">
                  {aggHarvest.extrapolatedMeanYieldTHa > 0 ? `${aggHarvest.extrapolatedMeanYieldTHa.toFixed(2)} t/ha` : '—'}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">Based on plot area</div>
              </div>
              <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100">
                <div className="text-xs text-slate-500 font-medium">Quality Metrics</div>
                <div className="text-lg font-bold text-purple-600 mt-1">
                  {aggHarvest.avgBrix > 0 ? `${aggHarvest.avgBrix.toFixed(1)}°Bx` : '—'}
                  {aggHarvest.avgMoisture > 0 && ` · ${aggHarvest.avgMoisture.toFixed(1)}% H₂O`}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">Brix & moisture averages</div>
              </div>
            </div>

            {/* Treatment x Replication Yield Matrix */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                    <Table className="w-4 h-4 text-emerald-600" />
                    Treatment × Replication Harvest Matrix
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Cumulative marketable yield recorded across all pickings per replicate plot ({projectTrials[0]?.YieldUnit || 'kg/plot'}).
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">Treatment</th>
                      {projectBlocks.map((b, bIdx) => (
                        <th key={b.ID || bIdx} className="py-2.5 px-3 text-center">
                          {b.Name || `Rep ${bIdx + 1}`}
                        </th>
                      ))}
                      <th className="py-2.5 px-3 text-right">Mean</th>
                      <th className="py-2.5 px-3 text-right">±SD</th>
                      <th className="py-2.5 px-3 text-right">CV%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {trtMatrix.map((tRow, rIdx) => {
                      const isCtrl = projectTrials.some(t => t.FormulationName === tRow.name && (t.IsControl === true || t.IsControl === 'true'));
                      return (
                        <tr key={rIdx} className={isCtrl ? 'bg-amber-50/30 hover:bg-amber-50/60' : 'hover:bg-slate-50'}>
                          <td className="py-3 px-3 font-semibold text-slate-800 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span>{tRow.name}</span>
                              {isCtrl && <span className="text-[9px] px-1.5 py-0.2 bg-amber-200 text-amber-800 rounded font-bold">UTC</span>}
                            </div>
                          </td>
                          {projectBlocks.map((b, bIdx) => {
                            const plot = projectTrials.find(t => t.FormulationName === tRow.name && String(t.BlockID) === String(b.ID));
                            const plotYield = plot ? parseFloat(plot.Yield || plot.YieldValue) : null;
                            const hData = plot ? safeJsonParse(plot.HarvestDataJSON, {}) : {};
                            const pCount = Array.isArray(hData.pickings) ? hData.pickings.length : 0;

                            return (
                              <td key={b.ID || bIdx} className="py-3 px-3 text-center">
                                {plotYield !== null && !isNaN(plotYield) ? (
                                  <div>
                                    <span className="font-bold text-slate-800">{plotYield.toFixed(2)}</span>
                                    {pCount > 0 && (
                                      <div className="text-[10px] text-slate-400 mt-0.5">{pCount} pickings</div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-300 italic">—</span>
                                )}
                              </td>
                            );
                          })}
                          <td className="py-3 px-3 text-right font-black text-emerald-700">
                            {tRow.mean > 0 ? tRow.mean.toFixed(2) : '—'}
                          </td>
                          <td className="py-3 px-3 text-right text-slate-500">
                            {tRow.sd > 0 ? tRow.sd.toFixed(2) : '—'}
                          </td>
                          <td className="py-3 px-3 text-right font-semibold">
                            {tRow.cv > 0 ? (
                              <span className={`px-1.5 py-0.5 rounded text-[11px] ${tRow.cv < 15 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                                {tRow.cv.toFixed(1)}%
                              </span>
                            ) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Sequential Pickings Breakdown */}
            {uniquePickings.length > 0 && (
              <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-5">
                <h3 className="font-bold text-slate-800 text-sm mb-3">Sequential Pickings Summary</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {uniquePickings.map(pickNum => {
                    const pickingsForNum = projectTrials.flatMap(t => {
                      const hData = safeJsonParse(t.HarvestDataJSON, {});
                      const picks = Array.isArray(hData.pickings) ? hData.pickings : [];
                      return picks.filter(p => parseInt(p.pickingNumber) === pickNum);
                    });

                    const totalMarketable = pickingsForNum.reduce((acc, p) => acc + (parseFloat(p.actualMarketableWeight) || 0), 0);
                    const totalCulls = pickingsForNum.reduce((acc, p) => acc + (parseFloat(p.actualUnmarketableWeight) || 0), 0);
                    const totalFruits = pickingsForNum.reduce((acc, p) => acc + (parseInt(p.actualFruitCount) || 0), 0);
                    const pickDate = pickingsForNum[0]?.harvestDate || '—';

                    return (
                      <div key={pickNum} className="border border-slate-200 rounded-lg p-3 bg-slate-50/50">
                        <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                          <span className="font-bold text-slate-800 text-xs">Picking #{pickNum}</span>
                          <span className="text-[11px] text-slate-500">{pickDate}</span>
                        </div>
                        <div className="mt-2 space-y-1 text-xs">
                          <div className="flex justify-between text-slate-600">
                            <span>Marketable Harvest:</span>
                            <span className="font-bold text-emerald-700">{totalMarketable.toFixed(1)} {projectTrials[0]?.YieldUnit || ''}</span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span>Culls / Unmarketable:</span>
                            <span className="text-slate-500">{totalCulls.toFixed(1)} {projectTrials[0]?.YieldUnit || ''}</span>
                          </div>
                          {totalFruits > 0 && (
                            <div className="flex justify-between text-slate-600">
                              <span>Total Fruit Count:</span>
                              <span className="font-medium text-slate-700">{totalFruits.toLocaleString()}</span>
                            </div>
                          )}
                          <div className="flex justify-between text-slate-600">
                            <span>Plots Harvested:</span>
                            <span className="font-medium text-slate-700">{pickingsForNum.length} plots</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          {renderModals()}
        </div>
      </div>
    );
  }
  return null;
}
