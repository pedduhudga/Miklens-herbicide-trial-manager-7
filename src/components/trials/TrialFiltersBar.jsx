import safeStorage from '../../utils/safeStorage.js';
import { formatInvestigatorName } from '../../utils/helpers.js';
import {
  Search, X, SlidersHorizontal, Grid, Calendar, FileDown,
  RefreshCw, FolderPlus, Plus, Columns3, Mic, Sparkles, Download, ArrowUpDown
} from 'lucide-react';

export default function TrialFiltersBar({
  search,
  setSearch,
  onOpenVoiceScout,
  filterOwner,
  setFilterOwner,
  ownerOptions = [],
  showFilters,
  setShowFilters,
  isTimelineView,
  setIsTimelineView,
  viewMode = isTimelineView ? 'timeline' : 'grid',
  setViewMode,
  isViewer,
  exportAllCsv,
  handleSyncAllPhotosFromDrive,
  syncingAllPhotos,
  syncHealOnly,
  setSyncHealOnly,
  handlePrecacheOfflinePhotos,
  precachingOfflinePhotos,
  armFileInputRef,
  handleARMImportChange,
  handleARMImportClick,
  handleOpenModal,
  filterFormulation,
  setFilterFormulation,
  formulations = [],
  filterProject,
  setFilterProject,
  projects = [],
  filterResult,
  setFilterResult,
  filterSpecies = '',
  setFilterSpecies,
  speciesOptions = [],
  filterDesign = '',
  setFilterDesign,
  designOptions = [],
  sortBy,
  setSortBy,
  filterDateStart,
  setFilterDateStart,
  filterDateEnd,
  setFilterDateEnd,
  onResetFilters,
  activeTab,
  setActiveTab,
  tabCounts = {},
  performanceFilter = 'all',
  setPerformanceFilter,
  performanceCounts = {},
  activeCategory = 'herbicide'
}) {
  const isGrowth = activeCategory === 'nutrition' || activeCategory === 'biostimulant';

  const sortOptions = [
    { value: 'date-desc', label: 'Newest First', shortLabel: 'Newest' },
    {
      value: 'best',
      label: isGrowth
        ? '🏆 Best Overall (Vigor + Days)'
        : activeCategory === 'fungicide'
        ? '🏆 Best Overall (Control + Days)'
        : activeCategory === 'pesticide'
        ? '🏆 Best Overall (Mortality + Days)'
        : '🏆 Best Overall (Kill + Residual)',
      shortLabel: '🏆 Best Overall',
    },
    {
      value: 'kill-rate',
      label: isGrowth
        ? '⚡ Highest Vigor / Response'
        : activeCategory === 'fungicide'
        ? '⚡ Highest Disease Control'
        : activeCategory === 'pesticide'
        ? '⚡ Highest Mortality Rate'
        : '⚡ Highest Kill Rate',
      shortLabel: isGrowth ? '⚡ Top Vigor' : '⚡ Top Kill',
    },
    {
      value: 'control-days',
      label: isGrowth
        ? '⏳ Longest Monitored Period'
        : activeCategory === 'fungicide'
        ? '⏳ Longest Protection Period'
        : '⏳ Longest Control Days',
      shortLabel: '⏳ Longest',
    },
    { value: 'overdue', label: '⚠️ Most Overdue Obs', shortLabel: '⚠️ Overdue' },
    { value: 'date-asc', label: 'Oldest First', shortLabel: 'Oldest' },
    { value: 'name', label: 'Formulation (A–Z)', shortLabel: 'A–Z' },
    { value: 'obs', label: 'Most Observations', shortLabel: 'Most Obs' },
    { value: 'shared', label: 'Shared Status', shortLabel: 'Shared' },
  ];

  // Auto-sort map when activating a Quick Filter chip
  const FOCUS_AUTO_SORT = {
    'high-kill': 'kill-rate',
    'long-control': 'control-days',
    'needs-obs': 'overdue',
    'regrowth': 'control-days',
  };

  // Toggleable Quick Filter chip handler (clicking an active chip turns it off cleanly)
  const handleFocusChip = (chipKey) => {
    if (!setPerformanceFilter) return;
    if (chipKey === 'all') {
      setPerformanceFilter('all');
      if (setSortBy) setSortBy('date-desc');
      return;
    }
    if (chipKey === 'best') {
      const nextSort = sortBy === 'best' ? 'date-desc' : 'best';
      setPerformanceFilter('all');
      if (setSortBy) setSortBy(nextSort);
      return;
    }
    if (performanceFilter === chipKey) {
      // Turn off active chip and revert only if sort was auto-set by this chip
      setPerformanceFilter('all');
      if (setSortBy && FOCUS_AUTO_SORT[chipKey] && sortBy === FOCUS_AUTO_SORT[chipKey]) {
        setSortBy('date-desc');
      }
      return;
    }
    setPerformanceFilter(chipKey);
    if (setSortBy && FOCUS_AUTO_SORT[chipKey]) {
      setSortBy(FOCUS_AUTO_SORT[chipKey]);
    }
  };

  const drawerFilterCount = [
    filterFormulation,
    filterProject,
    filterResult,
    filterSpecies,
    filterDesign,
    filterDateStart,
    filterDateEnd,
  ].filter(Boolean).length;

  const activeChips = [];
  if (sortBy && sortBy !== 'date-desc') {
    const found = sortOptions.find(o => o.value === sortBy);
    activeChips.push({
      id: 'sort',
      label: `Sort: ${found?.shortLabel || sortBy}`,
      onClear: () => setSortBy && setSortBy('date-desc'),
    });
  }
  if (performanceFilter && performanceFilter !== 'all') {
    const perfLabels = {
      'high-kill': isGrowth ? 'High Vigor (≥15%)' : 'High Kill (≥70%)',
      'long-control': isGrowth ? 'Extended Monitoring (≥15d)' : 'Long Residual (≥15d)',
      'needs-obs': 'Needs Obs (>7d)',
      'regrowth': 'Regrowth',
      'has-photos': 'With Photos',
    };
    activeChips.push({
      id: 'perf',
      label: perfLabels[performanceFilter] || performanceFilter,
      onClear: () => {
        setPerformanceFilter && setPerformanceFilter('all');
        if (setSortBy && FOCUS_AUTO_SORT[performanceFilter] && sortBy === FOCUS_AUTO_SORT[performanceFilter]) {
          setSortBy('date-desc');
        }
      },
    });
  }
  if (filterOwner && filterOwner !== 'all') {
    const ownerLabel = filterOwner === 'mine' ? 'My Trials' : filterOwner === 'others' ? 'Shared / Others' : formatInvestigatorName(filterOwner);
    activeChips.push({ id: 'owner', label: `Scientist: ${ownerLabel}`, onClear: () => setFilterOwner && setFilterOwner('all') });
  }
  if (filterFormulation) activeChips.push({ id: 'form', label: `Formulation: ${filterFormulation}`, onClear: () => setFilterFormulation && setFilterFormulation('') });
  if (filterProject) {
    const pName = projects.find(p => String(p.ID) === String(filterProject))?.Name || filterProject;
    activeChips.push({ id: 'proj', label: `Project: ${pName}`, onClear: () => setFilterProject && setFilterProject('') });
  }
  if (filterResult) activeChips.push({ id: 'res', label: `Result: ${filterResult}`, onClear: () => setFilterResult && setFilterResult('') });
  if (filterSpecies) activeChips.push({ id: 'sp', label: `Target: ${filterSpecies}`, onClear: () => setFilterSpecies && setFilterSpecies('') });
  if (filterDesign) activeChips.push({ id: 'des', label: `Design: ${filterDesign}`, onClear: () => setFilterDesign && setFilterDesign('') });
  if (filterDateStart || filterDateEnd) {
    activeChips.push({
      id: 'date',
      label: `Date: ${filterDateStart || '…'} to ${filterDateEnd || '…'}`,
      onClear: () => {
        if (setFilterDateStart) setFilterDateStart('');
        if (setFilterDateEnd) setFilterDateEnd('');
      },
    });
  }

  const renderUtilityActions = (containerClass = '') => {
    if (isViewer) return null;
    return (
      <div className={`items-center gap-1 sm:gap-1.5 shrink-0 ${containerClass}`}>
        <input
          type="file"
          ref={armFileInputRef}
          onChange={handleARMImportChange}
          accept=".csv"
          className="hidden"
        />
        <button
          type="button"
          onClick={handleARMImportClick}
          title="Import trials from ARM CSV"
          className="p-1.5 sm:p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300 transition shrink-0 active:scale-95"
        >
          <FolderPlus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        </button>

        <button
          type="button"
          onClick={() => handleSyncAllPhotosFromDrive()}
          disabled={syncingAllPhotos}
          title="Sync broken/unavailable photos from Google Drive"
          className={`p-1.5 sm:p-2 rounded-lg border transition shrink-0 active:scale-95 ${syncingAllPhotos ? 'bg-slate-100 border-slate-300 text-slate-400 cursor-not-allowed' : 'border-slate-200 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300'}`}
        >
          <RefreshCw className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${syncingAllPhotos ? 'animate-spin' : ''}`} />
        </button>

        {handlePrecacheOfflinePhotos && (
          <button
            type="button"
            onClick={handlePrecacheOfflinePhotos}
            disabled={precachingOfflinePhotos}
            title="Download & cache all trial photos locally for offline viewing in the field"
            className={`p-1.5 sm:p-2 rounded-lg border transition shrink-0 active:scale-95 ${precachingOfflinePhotos ? 'bg-indigo-50 border-indigo-300 text-indigo-600 cursor-wait' : 'border-slate-200 text-slate-600 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-300'}`}
          >
            <Download className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${precachingOfflinePhotos ? 'animate-bounce text-indigo-600' : ''}`} />
          </button>
        )}

        <div
          className="hidden md:flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 text-slate-500 bg-white shrink-0"
          title="Heal existing only: Only restore broken/unavailable photos already in the list"
        >
          <input
            type="checkbox"
            id="syncHealOnly"
            checked={syncHealOnly}
            onChange={e => setSyncHealOnly(e.target.checked)}
            className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
          />
          <label htmlFor="syncHealOnly" className="text-xs select-none cursor-pointer">Heal only</label>
        </div>

        <button
          type="button"
          onClick={exportAllCsv}
          title="Export all trials to CSV"
          className="p-1.5 sm:p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300 transition shrink-0 active:scale-95"
        >
          <FileDown className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        </button>
      </div>
    );
  };

  const renderOwnerSelect = (className) => (
    <select
      value={filterOwner}
      onChange={e => setFilterOwner(e.target.value)}
      aria-label="Filter by Scientist"
      className={className}
    >
      <option value="all">All Scientists</option>
      <option value="mine">My Trials Only</option>
      <option value="others">Shared / Others</option>
      {ownerOptions.length > 0 && (
        <optgroup label="Scientist">
          {ownerOptions.map(owner => (
            <option key={owner} value={owner}>
              {formatInvestigatorName(owner)}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );

  const renderSortSelect = (className, useShort = false) => (
    <select
      value={sortBy}
      onChange={e => setSortBy(e.target.value)}
      aria-label="Sort trials"
      title="Sort trials"
      className={className}
    >
      {sortOptions.map(opt => (
        <option key={opt.value} value={opt.value}>
          {useShort ? opt.shortLabel : opt.label}
        </option>
      ))}
    </select>
  );

  const renderViewToggle = (compact = false) => {
    const iconCls = compact ? 'w-3.5 h-3.5 sm:w-4 sm:h-4' : 'w-4 h-4';
    const padCls = compact ? 'p-1 sm:p-1.5' : 'p-1.5';
    return (
      <div className="flex items-center border border-slate-200 rounded-lg p-0.5 bg-slate-50 gap-0.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            if (setViewMode) setViewMode('grid');
            if (setIsTimelineView) setIsTimelineView(false);
            safeStorage.setItem('trialViewMode', 'grid'); safeStorage.setItem('isTimelineView', 'false');
          }}
          title="Grid View"
          className={`${padCls} rounded-md transition ${viewMode === 'grid' ? 'bg-white shadow-xs text-emerald-700 font-bold' : 'text-slate-500 hover:text-slate-800'}`}
        >
          <Grid className={iconCls} />
        </button>
        <button
          type="button"
          onClick={() => {
            if (setViewMode) setViewMode('timeline');
            if (setIsTimelineView) setIsTimelineView(true);
            safeStorage.setItem('trialViewMode', 'timeline'); safeStorage.setItem('isTimelineView', 'true');
          }}
          title="Timeline / Tiered View"
          className={`${padCls} rounded-md transition ${viewMode === 'timeline' ? 'bg-white shadow-xs text-emerald-700 font-bold' : 'text-slate-500 hover:text-slate-800'}`}
        >
          <Calendar className={iconCls} />
        </button>
        <button
          type="button"
          onClick={() => {
            if (setViewMode) setViewMode('kanban');
            if (setIsTimelineView) setIsTimelineView(false);
            safeStorage.setItem('trialViewMode', 'kanban');
          }}
          title="Kanban Board View"
          className={`${padCls} rounded-md transition ${viewMode === 'kanban' ? 'bg-white shadow-xs text-emerald-700 font-bold' : 'text-slate-500 hover:text-slate-800'}`}
        >
          <Columns3 className={iconCls} />
        </button>
      </div>
    );
  };

  return (
    <div className="sticky top-0 z-20 bg-white/98 backdrop-blur border-b border-slate-200/90 shadow-2xs px-3 sm:px-4 py-2.5 space-y-2 w-full max-w-full overflow-hidden">
      {/* ── ROW 1: Search, Scientist, Sort (single source of truth), View, Filters, Voice Scout, New Trial ── */}
      <div className="flex items-center gap-1.5 sm:gap-2 w-full min-w-0">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            id="trials-search-input"
            name="trialsSearch"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search trial, formulation, weed, plot..."
            aria-label="Search trials"
            className="w-full pl-9 pr-8 py-1.5 sm:py-2 text-xs sm:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-400/50 focus:border-emerald-400 bg-slate-50/70 focus:bg-white transition"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Desktop Scientist & Sort */}
        <div className="hidden lg:block w-36 xl:w-40 shrink-0">
          {renderOwnerSelect(
            `w-full px-2.5 py-2 text-xs xl:text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 font-medium cursor-pointer shadow-xs truncate transition ${
              filterOwner !== 'all' ? 'border-emerald-300 bg-emerald-50/70 text-[#154734]' : 'border-slate-200 bg-white text-slate-700'
            }`
          )}
        </div>

        <div className="hidden lg:flex items-center relative w-44 xl:w-52 shrink-0">
          <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
          {renderSortSelect(
            `w-full pl-8 pr-2.5 py-2 text-xs xl:text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 font-medium cursor-pointer shadow-xs truncate transition ${
              sortBy !== 'date-desc' ? 'border-emerald-300 bg-emerald-50/70 text-[#154734]' : 'border-slate-200 bg-white text-slate-700'
            }`
          )}
        </div>

        <div className="hidden lg:flex">{renderViewToggle(false)}</div>

        <button
          type="button"
          onClick={() => setShowFilters(v => !v)}
          className={`relative px-2 py-1.5 sm:px-2.5 sm:py-2 rounded-lg border flex items-center gap-1.5 text-xs font-semibold transition shrink-0 ${
            showFilters || drawerFilterCount > 0
              ? 'bg-emerald-50 border-emerald-300 text-[#154734]'
              : 'border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
          title="More Filters (Formulation, Species, Project, Result, Design, Date)"
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span className="hidden xl:inline">Filters</span>
          {drawerFilterCount > 0 && (
            <span className="min-w-[16px] h-4 px-1 rounded-full bg-[#154734] text-white text-[10px] font-bold flex items-center justify-center leading-none">
              {drawerFilterCount}
            </span>
          )}
        </button>

        {onOpenVoiceScout && (
          <button
            type="button"
            onClick={onOpenVoiceScout}
            title={isGrowth
              ? "AI Voice Field Scout: Dictate notes, DAA, crop vigor & inputs hands-free"
              : "AI Voice Field Scout: Dictate notes, DAA, weed/pest control efficacy hands-free"}
            className="p-1.5 sm:px-3 sm:py-2 rounded-lg bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-700 flex items-center gap-1.5 text-xs sm:text-sm font-semibold transition shadow-2xs shrink-0 group active:scale-95"
          >
            <Mic className="w-4 h-4 text-purple-600 group-hover:scale-110 transition-transform animate-pulse" />
            <span className="hidden sm:inline">Voice</span>
          </button>
        )}

        {!isViewer && (
          <button
            type="button"
            onClick={() => handleOpenModal()}
            className="btn-primary text-white px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-lg flex items-center gap-1 sm:gap-1.5 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 shadow-sm active:scale-95"
            title="Create New Trial"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">New Trial</span>
            <span className="sm:hidden">New</span>
          </button>
        )}
      </div>

      {/* ── ROW 2 (Mobile / Tablet < lg): Scientist, Sort & View Mode ── */}
      <div className="flex lg:hidden items-center gap-1.5 sm:gap-2 w-full min-w-0">
        <div className="flex-1 min-w-[100px] max-w-[165px]">
          {renderOwnerSelect(
            `w-full px-2 py-1.5 text-xs border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 font-medium cursor-pointer shadow-xs truncate ${
              filterOwner !== 'all' ? 'border-emerald-300 bg-emerald-50/70 text-[#154734]' : 'border-slate-200 bg-white text-slate-700'
            }`
          )}
        </div>
        <div className="flex-1 min-w-[110px] max-w-[175px] relative flex items-center">
          <ArrowUpDown className="w-3 h-3 text-slate-400 absolute left-2 pointer-events-none" />
          {renderSortSelect(
            `w-full pl-6 pr-2 py-1.5 text-xs border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 font-medium cursor-pointer shadow-xs truncate ${
              sortBy !== 'date-desc' ? 'border-emerald-300 bg-emerald-50/70 text-[#154734]' : 'border-slate-200 bg-white text-slate-700'
            }`,
            true
          )}
        </div>
        {renderViewToggle(true)}
        {renderUtilityActions('hidden sm:flex lg:hidden ml-auto')}
      </div>

      {/* ── EXPANDABLE FILTER DRAWER (Zero duplicate Sort or Control controls) ── */}
      {showFilters && (
        <div className="bg-slate-50/80 border border-slate-200/80 rounded-xl p-2.5 sm:p-3 space-y-2.5 animate-slide-down">
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2">
            <select
              value={filterFormulation}
              onChange={e => setFilterFormulation(e.target.value)}
              aria-label="Filter by Formulation"
              className="text-xs sm:text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
            >
              <option value="">All Formulations</option>
              {formulations.map(f => (
                <option key={f.ID || f.Name} value={f.Name}>{f.Name}</option>
              ))}
            </select>

            {setFilterSpecies && (
              <select
                value={filterSpecies}
                onChange={e => setFilterSpecies(e.target.value)}
                aria-label="Filter by Target Species"
                className="text-xs sm:text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
              >
                <option value="">
                  {activeCategory === 'fungicide'
                    ? 'All Diseases'
                    : activeCategory === 'pesticide'
                    ? 'All Pests'
                    : isGrowth
                    ? 'All Targets'
                    : 'All Weed Species'}
                </option>
                {speciesOptions.map(sp => (
                  <option key={sp} value={sp}>{sp}</option>
                ))}
              </select>
            )}

            <select
              value={filterProject}
              onChange={e => setFilterProject(e.target.value)}
              aria-label="Filter by Project"
              className="text-xs sm:text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
            >
              <option value="">All Projects</option>
              {projects.map(p => (
                <option key={p.ID} value={p.ID}>{p.Name}</option>
              ))}
            </select>

            <select
              value={filterResult}
              onChange={e => setFilterResult(e.target.value)}
              aria-label="Filter by Result Rating"
              className="text-xs sm:text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
            >
              <option value="">All Ratings</option>
              {['Excellent', 'Good', 'Fair', 'Poor'].map(r => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>

            {setFilterDesign && (
              <select
                value={filterDesign}
                onChange={e => setFilterDesign(e.target.value)}
                aria-label="Filter by Trial Design"
                className="text-xs sm:text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
              >
                <option value="">All Designs</option>
                {designOptions.map(d => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
            <div className="flex items-center gap-1.5 flex-1 min-w-[240px] max-w-md">
              <span className="text-[11px] font-semibold text-slate-500 shrink-0">From</span>
              <input
                type="date"
                value={filterDateStart}
                onChange={e => setFilterDateStart(e.target.value)}
                aria-label="Start date"
                className="flex-1 text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
              />
              <span className="text-[11px] font-semibold text-slate-500 shrink-0">To</span>
              <input
                type="date"
                value={filterDateEnd}
                onChange={e => setFilterDateEnd(e.target.value)}
                aria-label="End date"
                className="flex-1 text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
              />
            </div>

            <div className="flex items-center gap-1.5 ml-auto">
              <div className="flex sm:hidden items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleARMImportClick}
                  className="px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 text-slate-700 bg-white flex items-center gap-1"
                >
                  <FolderPlus className="w-3 h-3 text-slate-500" /> CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleSyncAllPhotosFromDrive()}
                  disabled={syncingAllPhotos}
                  className="px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 text-slate-700 bg-white flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 text-slate-500 ${syncingAllPhotos ? 'animate-spin' : ''}`} /> Sync
                </button>
                <button
                  type="button"
                  onClick={exportAllCsv}
                  className="px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 text-slate-700 bg-white flex items-center gap-1"
                >
                  <FileDown className="w-3 h-3 text-slate-500" /> Export
                </button>
              </div>
              <button
                type="button"
                onClick={onResetFilters}
                className="text-xs text-red-600 font-semibold bg-red-50 border border-red-200/70 rounded-lg px-3 py-1.5 hover:bg-red-100 transition whitespace-nowrap"
              >
                Reset All Filters
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── SCOPE TABS & DESKTOP UTILITIES ── */}
      <div className="flex items-center justify-between gap-2 w-full min-w-0">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-smooth py-0.5 -mx-1 px-1 touch-pan-x flex-1 min-w-0">
          <div className="flex gap-1.5 items-center shrink-0">
            {[
              ['all', 'All Plots'],
              ['active', 'Active / Live'],
              ['standard', 'Standard'],
              ['rcbd', 'Project-Grouped'],
              ['control', 'Control'],
              ['finalized', 'Finalized']
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setActiveTab(k)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all duration-150 flex items-center gap-1.5 active:scale-95 touch-manipulation ${
                  activeTab === k
                    ? 'bg-gradient-to-r from-[#154734] to-[#059669] text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <span>{label}</span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold leading-none ${
                  activeTab === k ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-600'
                }`}>
                  {tabCounts[k] || 0}
                </span>
              </button>
            ))}
          </div>
        </div>

        {renderUtilityActions('hidden lg:flex shrink-0 ml-auto')}
      </div>

      {/* ── QUICK FOCUS CHIPS (Toggleable, smart auto-sort, zero overlap with Tabs) ── */}
      {setPerformanceFilter && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-smooth py-0.5 -mx-1 px-1 text-xs touch-pan-x">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider shrink-0 mr-0.5 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-[#154734]" /> Quick:
          </span>
          <button
            type="button"
            onClick={() => handleFocusChip('best')}
            title="Rank all trials by combined efficacy & residual control days (click again to reset)"
            className={`px-2.5 py-1 rounded-lg font-semibold transition shrink-0 flex items-center gap-1.5 text-xs active:scale-95 touch-manipulation ${
              performanceFilter === 'all' && sortBy === 'best'
                ? 'bg-gradient-to-r from-amber-500 to-emerald-600 text-white shadow-xs'
                : 'bg-white border border-amber-200 text-amber-800 hover:bg-amber-50'
            }`}
          >
            <span>🏆 Best Overall</span>
          </button>
          <button
            type="button"
            onClick={() => handleFocusChip('high-kill')}
            title="Toggle high efficacy filter (auto-sorts highest first)"
            className={`px-2.5 py-1 rounded-lg font-semibold transition shrink-0 flex items-center gap-1.5 text-xs active:scale-95 touch-manipulation ${
              performanceFilter === 'high-kill'
                ? 'bg-[#154734] text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-emerald-50 hover:text-[#154734]'
            }`}
          >
            <span>
              {isGrowth
                ? '🌿 High Vigor (≥15%)'
                : activeCategory === 'fungicide'
                ? '🛡️ High Control (≥70%)'
                : activeCategory === 'pesticide'
                ? '⚡ High Mortality (≥70%)'
                : '⚡ High Kill (≥70%)'}
            </span>
            {performanceCounts?.highKill !== undefined && (
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold leading-none ${
                performanceFilter === 'high-kill' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-[#154734]'
              }`}>
                {performanceCounts.highKill}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleFocusChip('long-control')}
            title="Toggle ≥15 days residual control filter (auto-sorts longest first)"
            className={`px-2.5 py-1 rounded-lg font-semibold transition shrink-0 flex items-center gap-1.5 text-xs active:scale-95 touch-manipulation ${
              performanceFilter === 'long-control'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-amber-50 hover:text-amber-700'
            }`}
          >
            <span>
              {isGrowth
                ? '⏳ Extended Monitoring (≥15d)'
                : activeCategory === 'fungicide'
                ? '🛡️ Extended Protection (≥15d)'
                : activeCategory === 'pesticide'
                ? '⏳ Extended Knockdown (≥15d)'
                : '⏳ Long Residual (≥15d)'}
            </span>
            {performanceCounts?.longControl !== undefined && (
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold leading-none ${
                performanceFilter === 'long-control' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-700'
              }`}>
                {performanceCounts.longControl}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleFocusChip('needs-obs')}
            title="Toggle active trials needing observation (auto-sorts most overdue first)"
            className={`px-2.5 py-1 rounded-lg font-semibold transition shrink-0 flex items-center gap-1.5 text-xs active:scale-95 touch-manipulation ${
              performanceFilter === 'needs-obs'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-rose-50 hover:text-rose-700'
            }`}
          >
            <span>⚠️ Needs Obs (&gt;7d)</span>
            {performanceCounts?.needsObs !== undefined && (
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold leading-none ${
                performanceFilter === 'needs-obs' ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-700'
              }`}>
                {performanceCounts.needsObs}
              </span>
            )}
          </button>
          {activeCategory === 'herbicide' && (
            <button
              type="button"
              onClick={() => handleFocusChip('regrowth')}
              title="Toggle trials with detected regrowth (auto-sorts longest held first)"
              className={`px-2.5 py-1 rounded-lg font-semibold transition shrink-0 flex items-center gap-1.5 text-xs active:scale-95 touch-manipulation ${
                performanceFilter === 'regrowth'
                  ? 'bg-orange-600 text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-orange-50 hover:text-orange-700'
              }`}
            >
              <span>🌱 Regrowth</span>
              {performanceCounts?.regrowth !== undefined && (
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold leading-none ${
                  performanceFilter === 'regrowth' ? 'bg-white/20 text-white' : 'bg-orange-100 text-orange-700'
                }`}>
                  {performanceCounts.regrowth}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => handleFocusChip('has-photos')}
            title="Toggle trials with photos"
            className={`px-2.5 py-1 rounded-lg font-semibold transition shrink-0 flex items-center gap-1.5 text-xs active:scale-95 touch-manipulation ${
              performanceFilter === 'has-photos'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-blue-50 hover:text-blue-700'
            }`}
          >
            <span>📸 With Photos</span>
            {performanceCounts?.hasPhotos !== undefined && (
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold leading-none ${
                performanceFilter === 'has-photos' ? 'bg-white/20 text-white' : 'bg-blue-100 text-blue-700'
              }`}>
                {performanceCounts.hasPhotos}
              </span>
            )}
          </button>
        </div>
      )}

      {/* ── ACTIVE FILTERS & SORT SUMMARY STRIP ── */}
      {activeChips.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
          {activeChips.map(chip => (
            <button
              key={chip.id}
              type="button"
              onClick={chip.onClear}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-[#154734] border border-emerald-200 hover:bg-emerald-100 transition"
              title="Click to remove"
            >
              <span>{chip.label}</span>
              <X className="w-3 h-3" />
            </button>
          ))}
          <button
            type="button"
            onClick={onResetFilters}
            className="text-[11px] font-semibold text-red-600 hover:text-red-700 hover:underline px-1.5"
          >
            Clear all
          </button>
        </div>
      )}
    </div>
  );
}
