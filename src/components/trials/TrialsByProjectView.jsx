import { Suspense, lazy } from 'react';
import {
  Search, Target, Layers, Zap, ChevronLeft, ChevronRight,
  User, MapPin, Calendar, Grid, Columns3, Table, Ruler,
  Activity, Leaf, FileSpreadsheet, FolderOpen, Plus, X,
} from 'lucide-react';
import TrialCard from '../TrialCard.jsx';
import safeStorage from '../../utils/safeStorage.js';
import { toastService } from '../../services/toastService.js';

const ProjectRapidEntryTable = lazy(() => import('./ProjectRapidEntryTable.jsx'));

const getPotColNum = (t) =>
  t.PotCol != null && t.PotCol !== ''
    ? Number(t.PotCol)
    : (parseInt(t.PotLabel?.match(/C(\d+)/i)?.[1], 10) || 1);

const getPotRowNum = (t) =>
  t.PotRow != null && t.PotRow !== ''
    ? Number(t.PotRow)
    : (parseInt(t.PotLabel?.match(/R(\d+)/i)?.[1], 10) || parseInt(t.Replication, 10) || 1);

function computePotLayout(trialsList, isPot, potSortOrder) {
  const sortedTrialsList = isPot
    ? [...trialsList].sort((a, b) => {
        const colA = getPotColNum(a);
        const colB = getPotColNum(b);
        const rowA = getPotRowNum(a);
        const rowB = getPotRowNum(b);
        if (potSortOrder === 'row') {
          return rowA !== rowB ? rowA - rowB : colA - colB;
        }
        return colA !== colB ? colA - colB : rowA - rowB;
      })
    : trialsList;

  const potColumnLanes = {};
  if (isPot) {
    trialsList.forEach((t) => {
      const c = getPotColNum(t);
      if (!potColumnLanes[c]) potColumnLanes[c] = [];
      potColumnLanes[c].push(t);
    });
    Object.keys(potColumnLanes).forEach((c) => {
      potColumnLanes[c].sort((a, b) => getPotRowNum(a) - getPotRowNum(b));
    });
  }

  return { sortedTrialsList, potColumnLanes };
}

export default function TrialsByProjectView({
  projectDesignCounts,
  projectDesignTab,
  setProjectDesignTab,
  projectSearchQuery,
  setProjectSearchQuery,
  projectDesignFilter,
  setProjectDesignFilter,
  projectInvestigatorFilter,
  setProjectInvestigatorFilter,
  projectFilterOptions,
  projectDisplayMode,
  setProjectDisplayMode,
  matchedProjectIds,
  currentFocusedIndex,
  handlePrevProject,
  handleNextProject,
  projectMap,
  groupedRcbdTrials,
  focusedProjectId,
  setFocusedProjectId,
  accordionSoloMode,
  setAccordionSoloMode,
  collapsedSections,
  setCollapsedSections,
  toggleSection,
  projectPlotsViewMode,
  setProjectPlotsViewMode,
  projectPlotsSortMode,
  projects,
  activeCategory,
  triggerExportWithCustomisation,
  navigate,
  isViewer,
  isAllSelected,
  selectAllTrials,
  deselectAllTrials,
  setBatchObsModalProject,
  setDataHealthModalData,
  setBatchAppModalData,
  handleSaveInlineObservation,
  handleQuickRate,
  handleQuickPhoto,
  handleViewDetails,
  handleOpenModal,
  selectedForBulk,
  toggleBulk,
  highlightTrialId,
  isTrialPendingSync,
  openCardMenu,
  handleToggleMenu,
  handleDuplicate,
  handleMoveToProject,
  handleExportPdf,
  handleExportSciPdf,
  handleExportInstitutionalDossier,
  handleExportPpt,
  exportHtmlSlide,
  exportTxtReport,
  exportCsv,
  exportJson,
  shareTrial,
  handleOpenShareModal,
  handleAiSingleGenerate,
  handleDelete,
  handleActivateToggle,
  handleQuickGalleryUpload,
  handleQuickObservation,
  handleMarkComplete,
  handleEditControlDays,
  handleRecordWeather,
  handleQuickPeekFormulation,
  handleOpenPhotoComparison,
}) {
  const handleExportProjectExcel = (trialsList) => {
    triggerExportWithCustomisation(async () => {
      toastService.show({ msg: 'Generating Project-wide Advanced Excel Report...', type: 'info' });
      try {
        const { AdvancedReportGenerator } = await import('../../services/advancedReportGenerator.js');
        const representative = trialsList[0] || {};
        const trialProj = (projects || []).find((p) => String(p.ID) === String(representative.ProjectID));
        const generator = new AdvancedReportGenerator(trialsList, activeCategory, trialProj);
        await generator.generateCompleteReport();
        toastService.show({ msg: 'Project report generated successfully!', type: 'success' });
      } catch (err) {
        console.error(err);
        toastService.show({ msg: `Failed to generate project report: ${err.message}`, type: 'error' });
      }
    });
  };

  const renderTrialCard = (t, proj, includeHighlight = true) => (
    <TrialCard
      key={t.ID}
      trial={t}
      project={proj}
      isSelected={selectedForBulk.has(t.ID)}
      {...(includeHighlight ? { isHighlighted: highlightTrialId === t.ID } : {})}
      isPendingSync={isTrialPendingSync(t)}
      isMenuOpen={openCardMenu === t.ID}
      onToggleBulk={toggleBulk}
      onToggleMenu={handleToggleMenu}
      onViewDetails={handleViewDetails}
      onEdit={handleOpenModal}
      onDuplicate={handleDuplicate}
      onMoveToProject={handleMoveToProject}
      onExportPdf={handleExportPdf}
      onExportSciPdf={handleExportSciPdf}
      onExportInstitutionalDossier={handleExportInstitutionalDossier}
      onExportPpt={handleExportPpt}
      onExportHtml={exportHtmlSlide}
      onExportTxt={exportTxtReport}
      onExportCsv={exportCsv}
      onExportJson={exportJson}
      onShare={shareTrial}
      onAppSharing={handleOpenShareModal}
      onAiGenerate={handleAiSingleGenerate}
      onDelete={handleDelete}
      onActivateToggle={handleActivateToggle}
      onQuickRate={handleQuickRate}
      onQuickPhoto={handleQuickPhoto}
      onQuickGalleryUpload={handleQuickGalleryUpload}
      onQuickObservation={handleQuickObservation}
      onMarkComplete={handleMarkComplete}
      onEditControlDays={handleEditControlDays}
      onRecordWeather={handleRecordWeather}
      onQuickPeekFormulation={handleQuickPeekFormulation}
      onComparePhotos={handleOpenPhotoComparison}
    />
  );

  const renderPlotsContent = (pid, proj, trialsList, viewFormat, isPot) => {
    const potSortOrder = projectPlotsSortMode[pid] || 'column';
    const { sortedTrialsList, potColumnLanes } = computePotLayout(trialsList, isPot, potSortOrder);

    if (viewFormat === 'table') {
      return (
        <Suspense fallback={null}>
          <ProjectRapidEntryTable
            trials={trialsList}
            project={proj}
            activeCategory={activeCategory}
            onInlineObservation={handleSaveInlineObservation}
            onQuickRate={handleQuickRate}
            onQuickPhoto={handleQuickPhoto}
            onViewDetails={handleViewDetails}
            onEditPlot={handleOpenModal}
            onOpenBatchModal={() => setBatchObsModalProject({ project: proj, trials: trialsList })}
            onOpenBatchAppModal={() => setBatchAppModalData({ trials: trialsList, project: proj })}
            selectedForBulk={selectedForBulk}
            onToggleBulk={toggleBulk}
          />
        </Suspense>
      );
    }

    if (viewFormat === 'columns' && isPot) {
      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500 font-semibold">
            <div className="flex items-center gap-2">
              <span className="text-emerald-700 dark:text-emerald-400 font-bold">🪴 Greenhouse Column Lanes</span>
              <span>({Object.keys(potColumnLanes).length} Columns · {trialsList.length} Total Pots)</span>
            </div>
            <span className="text-[11px] text-slate-400">Pots arranged sequentially down each physical column</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
            {Object.entries(potColumnLanes)
              .sort(([a], [b]) => Number(a) - Number(b))
              .map(([cNum, cTrials]) => {
                const repTrial = cTrials[0] || {};
                const isCtrl = repTrial.IsControl === true || repTrial.IsControl === 'true';
                const trtName = repTrial.FormulationName || (isCtrl ? 'Untreated Control' : `Treatment C${cNum}`);
                return (
                  <div
                    key={cNum}
                    className="bg-slate-50/90 dark:bg-slate-800/40 rounded-2xl p-3 border-2 border-slate-200/90 dark:border-slate-700/80 space-y-3 shadow-xs"
                  >
                    <div className="p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-700 shadow-xs space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span className="w-6 h-6 rounded-lg bg-emerald-600 text-white font-black text-xs flex items-center justify-center shadow-xs">
                            C{cNum}
                          </span>
                          <span className="font-black text-sm text-slate-900 dark:text-white">
                            Column {cNum}
                          </span>
                        </div>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                          {cTrials.length} Pots
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span
                          className={`text-xs font-bold px-2.5 py-1 rounded-lg truncate max-w-[170px] ${
                            isCtrl
                              ? 'bg-rose-100 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300'
                              : 'bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300'
                          }`}
                          title={trtName}
                        >
                          {trtName}
                        </span>
                        <button
                          type="button"
                          onClick={() => setBatchObsModalProject({ project: proj, trials: cTrials })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/50 dark:text-amber-300 rounded-lg transition shadow-xs shrink-0"
                          title={`Record observation notes/ratings for all pots in Column ${cNum}`}
                        >
                          <Zap className="w-3 h-3 fill-amber-600 text-amber-600" />
                          <span>Log Col</span>
                        </button>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {cTrials.map((t) => renderTrialCard(t, proj, true))}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-3">
        {!isViewer && trialsList.length > 0 && (
          <div className="flex items-center justify-between px-1">
            <button
              type="button"
              onClick={() => (isAllSelected(trialsList) ? deselectAllTrials(trialsList) : selectAllTrials(trialsList))}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-emerald-600 transition"
            >
              <input
                type="checkbox"
                readOnly
                checked={isAllSelected(trialsList)}
                className="w-3.5 h-3.5 rounded text-emerald-600 accent-emerald-600 cursor-pointer"
              />
              {isAllSelected(trialsList) ? `Deselect All (${trialsList.length})` : `Select All (${trialsList.length})`}
            </button>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {sortedTrialsList.map((t) => renderTrialCard(t, proj, true))}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* ── 1. DESIGN QUICK FILTER TABS ── */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none border-b border-slate-200 dark:border-slate-800">
        {[
          { id: 'all', label: 'All Designs', count: projectDesignCounts.total, icon: '🌐' },
          { id: 'pot', label: 'Pot Trials', count: projectDesignCounts.pot, icon: '🪴' },
          { id: 'rcbd', label: 'RCBD Field', count: projectDesignCounts.rcbd, icon: '📐' },
          { id: 'crd', label: 'CRD Designs', count: projectDesignCounts.crd, icon: '🔬' },
          { id: 'split', label: 'Split-Plot', count: projectDesignCounts.split, icon: '⚡' },
          { id: 'other', label: 'Other', count: projectDesignCounts.other, icon: '📦' },
        ].map((tab) => {
          const isActive = projectDesignTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setProjectDesignTab(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-2 text-xs font-bold rounded-t-xl transition-all border-b-2 whitespace-nowrap ${
                isActive
                  ? 'border-emerald-500 text-emerald-700 dark:text-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span className="text-sm">{tab.icon}</span>
              <span>{tab.label}</span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                  isActive
                    ? 'bg-emerald-200/80 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200'
                    : 'bg-slate-200/80 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* ── 2. PROJECT SEARCH, FILTERS & VIEW MODE CONTROLS ── */}
      <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-4 shadow-sm space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Left: Search & Filter inputs */}
          <div className="flex-1 flex flex-col sm:flex-row items-center gap-2.5">
            <div className="flex-1 w-full relative">
              <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search projects by name, investigator, location..."
                value={projectSearchQuery}
                onChange={(e) => setProjectSearchQuery(e.target.value)}
                className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white dark:bg-slate-800 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              />
              {projectSearchQuery && (
                <button
                  onClick={() => setProjectSearchQuery('')}
                  className="absolute right-2.5 top-2 text-xs font-semibold text-slate-400 hover:text-slate-600"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="w-full sm:w-44">
              <select
                value={projectDesignFilter}
                onChange={(e) => setProjectDesignFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs sm:text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white dark:bg-slate-800 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <option value="">All Designs</option>
                {projectFilterOptions.designs.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>

            <div className="w-full sm:w-44">
              <select
                value={projectInvestigatorFilter}
                onChange={(e) => setProjectInvestigatorFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs sm:text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white dark:bg-slate-800 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <option value="">All Investigators</option>
                {projectFilterOptions.investigators.map((i) => (
                  <option key={i} value={i}>{i}</option>
                ))}
              </select>
            </div>

            {(projectSearchQuery || projectDesignFilter || projectInvestigatorFilter || (projectDesignTab && projectDesignTab !== 'all')) && (
              <button
                onClick={() => {
                  setProjectSearchQuery('');
                  setProjectDesignFilter('');
                  setProjectInvestigatorFilter('');
                  setProjectDesignTab('all');
                }}
                className="px-3 py-2 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-lg transition whitespace-nowrap self-stretch sm:self-auto"
              >
                Reset Filters
              </button>
            )}
          </div>

          {/* Right: Display Mode Switcher (Focus Mode vs Stacked Accordion) */}
          <div className="flex items-center gap-1.5 p-1 bg-slate-200/70 dark:bg-slate-700/60 rounded-xl self-start sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => {
                setProjectDisplayMode('focus');
                safeStorage.setItem('trials_project_display_mode', 'focus');
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm ${
                projectDisplayMode === 'focus'
                  ? 'bg-emerald-600 text-white shadow-emerald-600/30'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Focus on 1 project at a time with instant switcher and rapid data recording (No projects pushed below!)"
            >
              <Target className="w-3.5 h-3.5" />
              <span>Single Project Focus</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setProjectDisplayMode('stacked');
                safeStorage.setItem('trials_project_display_mode', 'stacked');
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm ${
                projectDisplayMode === 'stacked'
                  ? 'bg-emerald-600 text-white shadow-emerald-600/30'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="View multiple projects vertically stacked in expandable accordions"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Stacked Accordion</span>
            </button>
          </div>
        </div>

        {/* Quick Carousel / Switcher Bar */}
        {matchedProjectIds.length > 0 && (
          <div className="border-t border-slate-200/60 dark:border-slate-700 pt-3">
            <div className="flex items-center justify-between mb-2">
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                <span>{projectDisplayMode === 'focus' ? 'Active Project Carousel' : 'Quick Jump Navigator'} ({matchedProjectIds.length} Available)</span>
              </p>
              {projectDisplayMode === 'focus' && (
                <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500">
                  <span>Navigate with</span>
                  <kbd className="px-1.5 py-0.5 text-[10px] bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded font-mono font-bold shadow-xs">[</kbd>
                  <span>and</span>
                  <kbd className="px-1.5 py-0.5 text-[10px] bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded font-mono font-bold shadow-xs">]</kbd>
                  <span>keys</span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              {projectDisplayMode === 'focus' && (
                <button
                  type="button"
                  disabled={currentFocusedIndex <= 0}
                  onClick={handlePrevProject}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition shrink-0"
                  title="Previous Project (Shortcut: [ )"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}

              <div className="flex-1 flex gap-2 overflow-x-auto pb-1.5 scrollbar-thin">
                {matchedProjectIds.map((pid) => {
                  const proj = projectMap[pid];
                  if (!proj) return null;
                  const trialsList = groupedRcbdTrials.groups[pid] || [];
                  const isCurrent = pid === focusedProjectId;
                  const isPot = String(proj.Design || '').toLowerCase().includes('pot') || String(proj.Name || '').toLowerCase().includes('pot');

                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => {
                        setFocusedProjectId(pid);
                        if (projectDisplayMode === 'stacked') {
                          setCollapsedSections((prev) => {
                            if (accordionSoloMode) {
                              const next = {};
                              Object.keys(groupedRcbdTrials.groups).forEach((id) => {
                                if (id !== pid) next[id] = true;
                              });
                              return next;
                            }
                            const next = { ...prev };
                            delete next[pid];
                            return next;
                          });
                          setTimeout(() => {
                            const el = document.getElementById(`proj-card-${pid}`);
                            if (el) {
                              el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                              el.classList.add('ring-2', 'ring-emerald-500', 'scale-[1.005]');
                              setTimeout(() => {
                                el.classList.remove('ring-2', 'ring-emerald-500', 'scale-[1.005]');
                              }, 1500);
                            }
                          }, 100);
                        }
                      }}
                      className={`flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-xl border transition-all whitespace-nowrap shadow-sm shrink-0 ${
                        isCurrent && projectDisplayMode === 'focus'
                          ? 'bg-emerald-600 text-white border-emerald-600 ring-2 ring-emerald-300 dark:ring-emerald-800 shadow-emerald-500/20'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <span className="text-sm">{isPot ? '🪴' : '📐'}</span>
                      <span className="max-w-[180px] truncate">{proj.Name || 'Unnamed'}</span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                          isCurrent && projectDisplayMode === 'focus'
                            ? 'bg-emerald-800/80 text-white'
                            : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {trialsList.length}
                      </span>
                    </button>
                  );
                })}
              </div>

              {projectDisplayMode === 'focus' && (
                <button
                  type="button"
                  disabled={currentFocusedIndex < 0 || currentFocusedIndex >= matchedProjectIds.length - 1}
                  onClick={handleNextProject}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition shrink-0"
                  title="Next Project (Shortcut: ] )"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── 3. MAIN WORKSPACE: SINGLE PROJECT FOCUS MODE ── */}
      {projectDisplayMode === 'focus' ? (
        matchedProjectIds.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center shadow-sm">
            <div className="w-16 h-16 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 mx-auto flex items-center justify-center mb-4">
              <Target className="w-8 h-8" />
            </div>
            <h3 className="text-base font-bold text-slate-800 dark:text-white">No Trials Match Your Filters</h3>
            <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
              No projects match the currently selected design category or search term. Switch to &ldquo;All Designs&rdquo; or reset your filters.
            </p>
            <button
              onClick={() => {
                setProjectDesignTab('all');
                setProjectSearchQuery('');
                setProjectDesignFilter('');
                setProjectInvestigatorFilter('');
              }}
              className="mt-4 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition shadow-sm"
            >
              Show All Projects
            </button>
          </div>
        ) : (
          (() => {
            const activeProjId = focusedProjectId || matchedProjectIds[0];
            const proj = projectMap[activeProjId];
            const trialsList = groupedRcbdTrials.groups[activeProjId] || [];
            const viewFormat = projectPlotsViewMode[activeProjId] || 'cards';
            const isPot = String(proj?.Design || '').toLowerCase().includes('pot') || String(proj?.Name || '').toLowerCase().includes('pot');

            return (
              <div className="space-y-4">
                <div className="bg-white dark:bg-slate-900 border-2 border-emerald-500/50 dark:border-emerald-500/30 rounded-2xl shadow-md overflow-hidden transition-all">
                  <div className="p-4 sm:p-5 bg-gradient-to-r from-emerald-50/80 via-teal-50/50 to-slate-50/60 dark:from-emerald-950/20 dark:via-slate-900 dark:to-slate-900/50 border-b border-emerald-100 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-lg">{isPot ? '🪴' : '📐'}</span>
                        <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                          {proj?.Name || 'Unnamed Project'}
                        </h2>
                        <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                          {proj?.Design || 'RCBD'}
                        </span>
                        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {trialsList.length} {trialsList.length === 1 ? 'plot / pot' : 'plots / pots'}
                        </span>
                        <span className="text-[11px] font-semibold text-slate-400">
                          (Trial {currentFocusedIndex + 1} of {matchedProjectIds.length})
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                        {proj?.Investigator && (
                          <span className="flex items-center gap-1 font-medium">
                            <User className="w-3.5 h-3.5 text-slate-400" /> {proj.Investigator}
                          </span>
                        )}
                        {proj?.Location && (
                          <span className="flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-slate-400" /> {proj.Location}
                          </span>
                        )}
                        {proj?.StartDate && (
                          <span className="flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5 text-slate-400" /> {proj.StartDate}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center p-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xs">
                        <button
                          type="button"
                          onClick={() => setProjectPlotsViewMode((prev) => ({ ...prev, [activeProjId]: 'cards' }))}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                            viewFormat === 'cards' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                          }`}
                          title="Visual photo cards layout"
                        >
                          <Grid className="w-3.5 h-3.5" />
                          <span>Cards</span>
                        </button>
                        {isPot && (
                          <button
                            type="button"
                            onClick={() => setProjectPlotsViewMode((prev) => ({ ...prev, [activeProjId]: 'columns' }))}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                              viewFormat === 'columns' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                            }`}
                            title="Greenhouse Column lanes layout for fast sequential plant entry"
                          >
                            <Columns3 className="w-3.5 h-3.5" />
                            <span>By Column</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setProjectPlotsViewMode((prev) => ({ ...prev, [activeProjId]: 'table' }))}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                            viewFormat === 'table' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                          }`}
                          title="Fast data recording spreadsheet matrix"
                        >
                          <Table className="w-3.5 h-3.5" />
                          <span>Rapid Table</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => setBatchObsModalProject({ project: proj, trials: trialsList })}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 rounded-xl transition shadow-xs"
                        title="Mass record plant heights, notes and metrics across all plots/pots in this trial simultaneously"
                      >
                        <Ruler className="w-3.5 h-3.5" />
                        <span>Mass Obs &amp; Height</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDataHealthModalData({ project: proj, trials: trialsList })}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 dark:bg-slate-800 dark:text-slate-200 rounded-xl transition shadow-xs"
                        title="Scan data quality and correct anomalies or missing observations"
                      >
                        <Activity className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Data Doctor</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setBatchAppModalData({ trials: trialsList, project: proj })}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-emerald-800 bg-emerald-100/90 hover:bg-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/60 rounded-xl transition shadow-xs"
                        title="Apply fertilizer, protection spray, or input across all plots in this trial"
                      >
                        <Leaf className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Batch Input</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleExportProjectExcel(trialsList)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl transition shadow-xs"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Export Excel (11-Sheet)</span>
                        <span className="sm:hidden">Excel</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => navigate(`/projects?focus=${activeProjId}`)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-100/70 hover:bg-emerald-100 dark:text-emerald-300 dark:bg-emerald-950/40 rounded-xl transition"
                      >
                        <span>View Project</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>

                      {!isViewer && trialsList.length > 0 && (
                        <button
                          type="button"
                          onClick={() => (isAllSelected(trialsList) ? deselectAllTrials(trialsList) : selectAllTrials(trialsList))}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border transition ${
                            isAllSelected(trialsList)
                              ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600 hover:border-emerald-500 hover:text-emerald-700'
                          }`}
                          title={isAllSelected(trialsList) ? 'Deselect all cards in this project' : 'Select all cards in this project for bulk action'}
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                          {isAllSelected(trialsList) ? `Deselect All (${trialsList.length})` : `Select All (${trialsList.length})`}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="p-4 sm:p-5">
                    {renderPlotsContent(activeProjId, proj, trialsList, viewFormat, isPot)}
                  </div>

                  <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs">
                    <button
                      type="button"
                      disabled={currentFocusedIndex <= 0}
                      onClick={handlePrevProject}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span className="hidden sm:inline">Previous Trial</span>
                      <span className="font-mono text-[10px] text-slate-400">([)</span>
                    </button>

                    <div className="text-slate-500 dark:text-slate-400 text-center text-[11px]">
                      Trial <span className="font-bold text-slate-700 dark:text-slate-200">{currentFocusedIndex + 1}</span> of{' '}
                      <span className="font-bold text-slate-700 dark:text-slate-200">{matchedProjectIds.length}</span> •{' '}
                      <span className="font-medium text-emerald-600 dark:text-emerald-400">{proj?.Name}</span>
                    </div>

                    <button
                      type="button"
                      disabled={currentFocusedIndex < 0 || currentFocusedIndex >= matchedProjectIds.length - 1}
                      onClick={handleNextProject}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
                    >
                      <span className="hidden sm:inline">Next Trial</span>
                      <span className="font-mono text-[10px] text-slate-400">(])</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {groupedRcbdTrials.orphaned.length > 0 && (() => {
                  const isCollapsed = collapsedSections['orphaned-rcbd'] !== false;
                  return (
                    <div className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/50 rounded-xl shadow-sm overflow-hidden mt-6">
                      <div
                        onClick={() => toggleSection('orphaned-rcbd')}
                        className="p-3.5 bg-amber-50/70 dark:bg-amber-950/20 flex items-center justify-between cursor-pointer hover:bg-amber-100/60 dark:hover:bg-amber-900/30 transition select-none"
                      >
                        <div className="flex items-center gap-2.5">
                          <FolderOpen className="w-4 h-4 text-amber-600" />
                          <div>
                            <h4 className="text-xs font-bold text-slate-800 dark:text-white">Independent / Orphaned Plots ({groupedRcbdTrials.orphaned.length})</h4>
                            <p className="text-[11px] text-slate-500">Plots with missing or unlinked project IDs</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-amber-700 dark:text-amber-400">{isCollapsed ? 'Click to show' : 'Click to hide'}</span>
                          <button type="button" className="p-1 text-slate-500">
                            {isCollapsed ? <Plus className="w-4 h-4" /> : <X className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      {!isCollapsed && (
                        <div className="p-4 border-t border-amber-100 dark:border-amber-950/40">
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                            {groupedRcbdTrials.orphaned.map((t) => renderTrialCard(t, null, false))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            );
          })()
        )
      ) : (
        /* ── 4. STACKED ACCORDION VIEW WITH SOLO EXPAND ── */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 p-3 rounded-xl shadow-xs">
            <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-300 select-none">
              <input
                type="checkbox"
                checked={accordionSoloMode}
                onChange={(e) => setAccordionSoloMode(e.target.checked)}
                className="w-4 h-4 text-emerald-600 rounded focus:ring-emerald-500 cursor-pointer"
              />
              <span>Solo Expand (Auto-collapses other projects when opening one)</span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              {!isViewer && (() => {
                const allVisible = Object.values(groupedRcbdTrials.groups).flat().concat(groupedRcbdTrials.orphaned);
                const allSel = isAllSelected(allVisible);
                return allVisible.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => (allSel ? deselectAllTrials(allVisible) : selectAllTrials(allVisible))}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border transition ${
                      allSel
                        ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                        : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600 hover:border-emerald-500 hover:text-emerald-700'
                    }`}
                    title={allSel ? 'Deselect all visible trials' : 'Select all visible trials across all projects'}
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    {allSel ? `Deselect All (${allVisible.length})` : `Select All (${allVisible.length})`}
                  </button>
                ) : null;
              })()}
              <button
                type="button"
                onClick={() => setCollapsedSections({})}
                className="text-xs text-emerald-600 hover:text-emerald-700 font-semibold px-2.5 py-1 rounded-lg hover:bg-emerald-50 transition-colors"
              >
                Expand All
              </button>
              <button
                type="button"
                onClick={() => {
                  const allIds = {};
                  Object.keys(groupedRcbdTrials.groups).forEach((id) => {
                    allIds[id] = true;
                  });
                  if (groupedRcbdTrials.orphaned.length > 0) allIds['orphaned-rcbd'] = true;
                  setCollapsedSections(allIds);
                }}
                className="text-xs text-slate-600 hover:text-slate-700 font-semibold px-2.5 py-1 rounded-lg hover:bg-slate-100 transition-colors"
              >
                Collapse All
              </button>
            </div>
          </div>

          {Object.entries(groupedRcbdTrials.groups).map(([pid, trialsList]) => {
            const proj = projectMap[pid];
            const isCollapsed = !!collapsedSections[pid];
            const viewFormat = projectPlotsViewMode[pid] || 'cards';
            const isPot = String(proj?.Design || '').toLowerCase().includes('pot') || String(proj?.Name || '').toLowerCase().includes('pot');

            return (
              <div key={pid} id={`proj-card-${pid}`} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden transition-all duration-300">
                <div
                  onClick={() => toggleSection(pid)}
                  className="p-4 bg-slate-50 dark:bg-slate-800/50 flex flex-col md:flex-row md:items-center justify-between gap-3 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                >
                  <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-lg ${isCollapsed ? 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'}`}>
                      <FolderOpen className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-bold text-slate-800 dark:text-white flex items-center gap-2">
                        <span>{isPot ? '🪴' : '📐'}</span>
                        <span>{proj?.Name || 'Unknown Project'}</span>
                        <span className="text-xs font-normal text-slate-400">({proj?.Design || 'RCBD'})</span>
                      </h3>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5 text-xs text-slate-500">
                        {proj?.Investigator && (
                          <span className="flex items-center gap-1">
                            <User className="w-3.5 h-3.5" /> {proj.Investigator}
                          </span>
                        )}
                        {proj?.Location && (
                          <span className="flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5" /> {proj.Location}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => {
                        setFocusedProjectId(pid);
                        setProjectDisplayMode('focus');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-emerald-700 bg-emerald-100/70 hover:bg-emerald-100 dark:text-emerald-300 dark:bg-emerald-950/40 rounded-lg transition"
                      title="Isolate this trial in single-project focus mode"
                    >
                      <Target className="w-3 h-3" />
                      <span>Focus</span>
                    </button>

                    {!isCollapsed && (
                      <div className="flex items-center p-0.5 bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-lg shadow-xs">
                        <button
                          type="button"
                          onClick={() => setProjectPlotsViewMode((prev) => ({ ...prev, [pid]: 'cards' }))}
                          className={`p-1 rounded text-xs ${viewFormat === 'cards' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
                          title="Cards"
                        >
                          <Grid className="w-3.5 h-3.5" />
                        </button>
                        {isPot && (
                          <button
                            type="button"
                            onClick={() => setProjectPlotsViewMode((prev) => ({ ...prev, [pid]: 'columns' }))}
                            className={`p-1 rounded text-xs ${viewFormat === 'columns' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
                            title="By Column"
                          >
                            <Columns3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setProjectPlotsViewMode((prev) => ({ ...prev, [pid]: 'table' }))}
                          className={`p-1 rounded text-xs ${viewFormat === 'table' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
                          title="Rapid Table"
                        >
                          <Table className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setBatchObsModalProject({ project: proj, trials: trialsList })}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 rounded-lg transition shadow-xs"
                      title="Mass record plant heights, notes and metrics across all plots/pots simultaneously"
                    >
                      <Ruler className="w-3 h-3" />
                      <span className="hidden sm:inline">Mass Obs &amp; Height</span>
                      <span className="sm:hidden">Height</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDataHealthModalData({ project: proj, trials: trialsList })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 dark:bg-slate-800 dark:text-slate-200 rounded-xl transition shadow-xs"
                      title="Scan data quality and correct anomalies or missing observations"
                    >
                      <Activity className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Data Doctor</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setBatchAppModalData({ trials: trialsList, project: proj })}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-emerald-800 bg-emerald-100/90 hover:bg-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/60 rounded-lg transition shadow-xs"
                      title="Apply fertilizer or spray across all plots in this trial"
                    >
                      <Leaf className="w-3 h-3 text-emerald-600" />
                      <span className="hidden sm:inline">Batch Input</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleExportProjectExcel(trialsList)}
                      className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition shadow-xs"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                    </button>

                    <button
                      type="button"
                      onClick={() => navigate(`/projects?focus=${pid}`)}
                      className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:text-emerald-400 dark:bg-emerald-950/20 rounded-lg transition"
                    >
                      View <ChevronRight className="w-3 h-3" />
                    </button>

                    <span className="bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 text-xs font-bold px-2 py-0.5 rounded-full">
                      {trialsList.length}
                    </span>

                    {!isViewer && !isCollapsed && trialsList.length > 0 && (
                      <button
                        type="button"
                        onClick={() => (isAllSelected(trialsList) ? deselectAllTrials(trialsList) : selectAllTrials(trialsList))}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-lg border transition ${
                          isAllSelected(trialsList)
                            ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-emerald-500 hover:text-emerald-700'
                        }`}
                        title={isAllSelected(trialsList) ? 'Deselect all in this project' : 'Select all in this project'}
                      >
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                        {isAllSelected(trialsList) ? 'Deselect All' : 'Select All'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleSection(pid)}
                      className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition"
                    >
                      {isCollapsed ? <Plus className="w-4 h-4 text-slate-500" /> : <X className="w-4 h-4 text-slate-500" />}
                    </button>
                  </div>
                </div>

                {!isCollapsed && (
                  <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/20 dark:bg-slate-900/20">
                    {renderPlotsContent(pid, proj, trialsList, viewFormat, isPot)}
                  </div>
                )}
              </div>
            );
          })}

          {groupedRcbdTrials.orphaned.length > 0 && (() => {
            const isCollapsed = !!collapsedSections['orphaned-rcbd'];
            return (
              <div className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/50 rounded-xl shadow-sm overflow-hidden transition-all duration-200">
                <div
                  onClick={() => toggleSection('orphaned-rcbd')}
                  className="p-4 bg-slate-50 dark:bg-slate-800/50 flex items-center justify-between cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                >
                  <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-lg ${isCollapsed ? 'bg-slate-200 text-slate-600' : 'bg-amber-100 text-amber-700'}`}>
                      <FolderOpen className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-bold text-slate-800 dark:text-white">Independent / Orphaned Plots</h3>
                      <p className="text-xs text-slate-500">Plots with invalid or missing project IDs</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
                    <span className="bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400 text-xs font-bold px-2.5 py-1 rounded-full">
                      {groupedRcbdTrials.orphaned.length} {groupedRcbdTrials.orphaned.length === 1 ? 'plot' : 'plots'}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleSection('orphaned-rcbd')}
                      className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
                    >
                      {isCollapsed ? <Plus className="w-4 h-4 text-slate-500" /> : <X className="w-4 h-4 text-slate-500" />}
                    </button>
                  </div>
                </div>
                {!isCollapsed && (
                  <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/20 dark:bg-slate-900/20">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                      {groupedRcbdTrials.orphaned.map((t) => renderTrialCard(t, null, false))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
