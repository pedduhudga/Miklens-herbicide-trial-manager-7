import safeStorage from '../../utils/safeStorage.js';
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
  const renderUtilityActions = (containerClass = '') => {
    if (isViewer) return null;
    return (
      <div className={`items-center gap-1 sm:gap-1.5 shrink-0 ${containerClass}`}>
        {/* Folder icon: ARM CSV Import */}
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

        {/* Sync photos from Google Drive */}
        <button
          type="button"
          onClick={() => handleSyncAllPhotosFromDrive()}
          disabled={syncingAllPhotos}
          title="Sync broken/unavailable photos from Google Drive"
          className={`p-1.5 sm:p-2 rounded-lg border transition shrink-0 active:scale-95 ${syncingAllPhotos ? 'bg-slate-100 border-slate-300 text-slate-400 cursor-not-allowed' : 'border-slate-200 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300'}`}
        >
          <RefreshCw className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${syncingAllPhotos ? 'animate-spin' : ''}`} />
        </button>

        {/* Pre-cache photos for offline field use */}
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

        {/* Heal only checkbox */}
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

        {/* Export all to CSV */}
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

  const sortOptions = [
    {
      value: 'date-desc',
      label: 'Newest First',
      shortLabel: 'Newest First',
    },
    {
      value: 'best',
      label: activeCategory === 'nutrition' || activeCategory === 'biostimulant'
        ? '🏆 Best (Top Vigor & Monitoring)'
        : activeCategory === 'fungicide'
        ? '🏆 Best (High Control & Protection)'
        : activeCategory === 'pesticide'
        ? '🏆 Best (High Mortality & Suppression)'
        : '🏆 Best Overall (Kill + Residual)',
      shortLabel: '🏆 Best Overall',
    },
    {
      value: 'kill-rate',
      label: activeCategory === 'nutrition' || activeCategory === 'biostimulant'
        ? '⚡ Highest Vigor / Response'
        : activeCategory === 'fungicide'
        ? '⚡ Highest Disease Control'
        : activeCategory === 'pesticide'
        ? '⚡ Highest Mortality Rate'
        : '⚡ Highest Kill Rate',
      shortLabel: activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? '⚡ Top Vigor' : '⚡ Top Kill Rate',
    },
    {
      value: 'control-days',
      label: activeCategory === 'nutrition' || activeCategory === 'biostimulant'
        ? '⏳ Longest Monitored Period'
        : activeCategory === 'fungicide'
        ? '⏳ Longest Protection Period'
        : '⏳ Longest Control Days',
      shortLabel: '⏳ Longest Control',
    },
    {
      value: 'overdue',
      label: '⚠️ Most Overdue Obs',
      shortLabel: '⚠️ Most Overdue',
    },
    {
      value: 'date-asc',
      label: 'Oldest First',
      shortLabel: 'Oldest First',
    },
    {
      value: 'name',
      label: 'By Formulation (A–Z)',
      shortLabel: 'By Formulation',
    },
    {
      value: 'obs',
      label: 'Most Observations',
      shortLabel: 'Most Obs',
    },
    {
      value: 'shared',
      label: 'Shared Status',
      shortLabel: 'Shared Status',
    },
  ];

  const handleFocusChip = (chipKey) => {
    if (!setPerformanceFilter) return;
    if (chipKey === 'best') {
      setPerformanceFilter('all');
      if (setSortBy) setSortBy('best');
      return;
    }
    if (chipKey === 'all') {
      setPerformanceFilter('all');
      if (setSortBy) setSortBy('date-desc');
      return;
    }
    setPerformanceFilter(chipKey);
    if (setSortBy) {
      if (chipKey === 'high-kill') setSortBy('kill-rate');
      else if (chipKey === 'long-control') setSortBy('control-days');
      else if (chipKey === 'needs-obs') setSortBy('overdue');
      else if (chipKey === 'regrowth') setSortBy('control-days');
      else if (chipKey === 'has-photos' && sortBy === 'overdue') setSortBy('date-desc');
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
      'high-kill': activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? 'High Vigor (≥15%)' : 'High Kill (≥70%)',
      'long-control': activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? 'Extended Monitoring (≥15d)' : 'Long Residual (≥15d)',
      'needs-obs': 'Needs Obs (>7d)',
      'regrowth': 'Regrowth',
      'has-photos': 'With Photos',
    };
    activeChips.push({
      id: 'perf',
      label: `Focus: ${perfLabels[performanceFilter] || performanceFilter}`,
      onClear: () => setPerformanceFilter && setPerformanceFilter('all'),
    });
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

  return (
    <div className="sticky top-0 z-20 bg-white/98 backdrop-blur border-b border-slate-200/90 shadow-2xs px-3 sm:px-4 py-2.5 sm:py-3 space-y-2 sm:space-y-2.5 w-full max-w-full overflow-hidden">
      {/* ── ROW 1: Search, Filter Toggle, Voice Scout & New Trial ── */}
      <div className="flex items-center gap-1.5 sm:gap-2 w-full min-w-0">
        {/* Search input */}
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search trials..."
            className="w-full pl-9 pr-7 sm:pr-8 py-1.5 sm:py-2 text-xs sm:text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-400/50 focus:border-emerald-400 bg-slate-50/70 focus:bg-white transition"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Owner dropdown (visible in Row 1 on large screens) */}
        <div className="hidden lg:block w-40 xl:w-44 shrink-0">
          <select
            value={filterOwner}
            onChange={e => setFilterOwner(e.target.value)}
            aria-label="Filter by Scientist"
            className="w-full px-2.5 py-2 text-xs xl:text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white font-medium text-slate-700 cursor-pointer shadow-xs truncate"
          >
            <option value="all">All Trials</option>
            <option value="mine">My Trials Only</option>
            <option value="others">Shared / Employee Trials</option>
            {ownerOptions.length > 0 && (
              <optgroup label="Filter by Scientist">
                {ownerOptions.map(owner => (
                  <option key={owner} value={owner}>
                    {owner}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        {/* Always-visible Sort dropdown (desktop lg+) */}
        <div className="hidden lg:flex items-center relative w-44 xl:w-52 shrink-0">
          <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
          <select
            value={sortBy}
            onChange={e => setSortBy(e.target.value)}
            aria-label="Sort trials"
            title="Sort trials by performance, duration, date, or formulation"
            className={`w-full pl-8 pr-2.5 py-2 text-xs xl:text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 cursor-pointer shadow-xs truncate font-medium transition ${
              sortBy !== 'date-desc'
                ? 'border-emerald-300 bg-emerald-50/70 text-[#154734]'
                : 'border-slate-200 bg-white text-slate-700'
            }`}
          >
            {sortOptions.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>

        {/* View Mode Toggle: Grid, Timeline, Kanban (visible in Row 1 on lg+ screens) */}
        <div className="hidden lg:flex items-center border border-slate-200 rounded-lg p-0.5 bg-slate-50 gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (setViewMode) setViewMode('grid');
              if (setIsTimelineView) setIsTimelineView(false);
              safeStorage.setItem('trialViewMode', 'grid'); safeStorage.setItem('isTimelineView', 'false');
            }}
            title="Grid View"
            className={`p-1.5 rounded-md transition ${viewMode === 'grid' ? 'bg-white shadow-xs text-emerald-700 font-bold' : 'text-slate-500 hover:text-slate-800'}`}
          >
            <Grid className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (setViewMode) setViewMode('timeline');
              if (setIsTimelineView) setIsTimelineView(true);
              safeStorage.setItem('trialViewMode', 'timeline'); safeStorage.setItem('isTimelineView', 'true');
            }}
            title="Timeline View"
            className={`p-1.5 rounded-md transition ${viewMode === 'timeline' ? 'bg-white shadow-xs text-emerald-700 font-bold' : 'text-slate-500 hover:text-slate-800'}`}
          >
            <Calendar className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (setViewMode) setViewMode('kanban');
              if (setIsTimelineView) setIsTimelineView(false);
              safeStorage.setItem('trialViewMode', 'kanban');
            }}
            title="Kanban Board View"
            className={`p-1.5 rounded-md transition ${viewMode === 'kanban' ? 'bg-white shadow-xs text-emerald-700 font-bold' : 'text-slate-500 hover:text-slate-800'}`}
          >
            <Columns3 className="w-4 h-4" />
          </button>
        </div>

        {/* Toggle filters drawer */}
        <button
          type="button"
          onClick={() => setShowFilters(v => !v)}
          className={`relative p-1.5 sm:p-2 rounded-lg border transition shrink-0 ${showFilters || drawerFilterCount > 0 ? 'bg-emerald-50 border-emerald-300 text-emerald-700' : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`}
          title="Toggle Filter Options"
        >
          <SlidersHorizontal className="w-4 h-4" />
          {drawerFilterCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#154734] text-white text-[10px] font-bold flex items-center justify-center leading-none shadow-xs">
              {drawerFilterCount}
            </span>
          )}
        </button>

        {/* Voice Scout (Mike Icon) */}
        {onOpenVoiceScout && (
          <button
            type="button"
            onClick={onOpenVoiceScout}
            title={activeCategory === 'nutrition' || activeCategory === 'biostimulant'
              ? "AI Voice Field Scout: Dictate notes, DAA, crop vigor & inputs hands-free"
              : "AI Voice Field Scout: Dictate notes, DAA, weed/pest control efficacy hands-free"}
            className="p-1.5 sm:px-3 sm:py-2 rounded-lg bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-700 flex items-center gap-1.5 text-xs sm:text-sm font-semibold transition shadow-2xs shrink-0 group active:scale-95"
          >
            <Mic className="w-4 h-4 text-purple-600 group-hover:scale-110 transition-transform animate-pulse" />
            <span className="hidden sm:inline">Voice Scout</span>
          </button>
        )}

        {/* New Trial button */}
        {!isViewer && (
          <button
            type="button"
            onClick={() => handleOpenModal()}
            className="btn-primary text-white px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-lg flex items-center gap-1 sm:gap-1.5 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 shadow-sm active:scale-95"
            title="Create New Trial"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">New Trial</span>
            <span className="sm:hidden">New</span>
          </button>
        )}
      </div>

      {/* ── ROW 2: Mobile / Tablet Owner dropdown, View Switcher, and Tablet Utility Actions ── */}
      <div className="flex lg:hidden items-center justify-between gap-1.5 sm:gap-2 w-full min-w-0">
        {/* Owner dropdown (on mobile and screens < lg) */}
        <div className="flex-1 min-w-[100px] max-w-[170px]">
          <select
            value={filterOwner}
            onChange={e => setFilterOwner(e.target.value)}
            aria-label="Filter by Scientist"
            className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white font-medium text-slate-700 cursor-pointer shadow-xs truncate"
          >
            <option value="all">All Trials</option>
            <option value="mine">My Trials</option>
            <option value="others">Shared / Others</option>
            {ownerOptions.length > 0 && (
              <optgroup label="Filter by Scientist">
                {ownerOptions.map(owner => (
                  <option key={owner} value={owner}>
                    {owner}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        {/* Always-visible Sort dropdown (mobile / tablet < lg) */}
        <div className="flex-1 min-w-[115px] max-w-[185px] relative flex items-center">
          <ArrowUpDown className="w-3 h-3 text-slate-400 absolute left-2 pointer-events-none" />
          <select
            value={sortBy}
            onChange={e => setSortBy(e.target.value)}
            aria-label="Sort trials"
            className={`w-full pl-6 pr-2 py-1.5 text-xs border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 font-medium cursor-pointer shadow-xs truncate ${
              sortBy !== 'date-desc'
                ? 'border-emerald-300 bg-emerald-50/70 text-[#154734]'
                : 'border-slate-200 bg-white text-slate-700'
            }`}
          >
            {sortOptions.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.shortLabel}</option>
            ))}
          </select>
        </div>

        {/* View Mode Switcher for screens < lg */}
        <div className="flex items-center border border-slate-200 rounded-lg p-0.5 bg-slate-50 gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (setViewMode) setViewMode('grid');
              if (setIsTimelineView) setIsTimelineView(false);
              safeStorage.setItem('trialViewMode', 'grid'); safeStorage.setItem('isTimelineView', 'false');
            }}
            title="Grid View"
            className={`p-1 sm:p-1.5 rounded-md transition ${viewMode === 'grid' ? 'bg-white shadow-xs text-emerald-700 font-bold' : 'text-slate-500 hover:text-slate-800'}`}
          >
            <Grid className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (setViewMode) setViewMode('timeline');
              if (setIsTimelineView) setIsTimelineView(true);
              safeStorage.setItem('trialViewMode', 'timeline'); safeStorage.setItem('isTimelineView', 'true');
            }}
            title="Timeline View"
            className={`p-1 sm:p-1.5 rounded-md transition ${viewMode === 'timeline' ? 'bg-white shadow-xs text-emerald-700 font-bold' : 'text-slate-500 hover:text-slate-800'}`}
          >
            <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (setViewMode) setViewMode('kanban');
              if (setIsTimelineView) setIsTimelineView(false);
              safeStorage.setItem('trialViewMode', 'kanban');
            }}
            title="Kanban Board View"
            className={`p-1 sm:p-1.5 rounded-md transition ${viewMode === 'kanban' ? 'bg-white shadow-xs text-emerald-700 font-bold' : 'text-slate-500 hover:text-slate-800'}`}
          >
            <Columns3 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>
        </div>

        {/* Tablet Utility action buttons */}
        {renderUtilityActions('hidden sm:flex lg:hidden ml-auto')}
      </div>

      {/* Filter Drawer */}
      {showFilters && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 pt-1 pb-1 border-t border-slate-100 animate-slide-down">
          <select
            value={filterFormulation}
            onChange={e => setFilterFormulation(e.target.value)}
            className="text-xs sm:text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
          >
            <option value="">All Formulations</option>
            {formulations.map(f => (
              <option key={f.ID} value={f.Name}>{f.Name}</option>
            ))}
          </select>

          <select
            value={filterProject}
            onChange={e => setFilterProject(e.target.value)}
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
            className="text-xs sm:text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
          >
            <option value="">All Results</option>
            {['Excellent', 'Good', 'Fair', 'Poor', 'Control'].map(r => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>

          {setFilterSpecies && (
            <select
              value={filterSpecies}
              onChange={e => setFilterSpecies(e.target.value)}
              className="text-xs sm:text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
            >
              <option value="">
                {activeCategory === 'fungicide'
                  ? 'All Diseases'
                  : activeCategory === 'pesticide'
                  ? 'All Pests'
                  : activeCategory === 'nutrition' || activeCategory === 'biostimulant'
                  ? 'All Targets'
                  : 'All Weed Species'}
              </option>
              {speciesOptions.map(sp => (
                <option key={sp} value={sp}>{sp}</option>
              ))}
            </select>
          )}

          {setFilterDesign && (
            <select
              value={filterDesign}
              onChange={e => setFilterDesign(e.target.value)}
              className="text-xs sm:text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
            >
              <option value="">All Trial Designs</option>
              {designOptions.map(d => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          )}

          <select
            value={sortBy}
            onChange={e => setSortBy(e.target.value)}
            className="text-xs sm:text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[#154734]/30 font-medium"
          >
            {sortOptions.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>

          <div className="col-span-2 flex gap-1.5 items-center">
            <span className="text-[11px] font-semibold text-slate-500 shrink-0">From</span>
            <input
              type="date"
              value={filterDateStart}
              onChange={e => setFilterDateStart(e.target.value)}
              className="flex-1 text-xs border border-slate-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
            />
            <span className="text-[11px] font-semibold text-slate-500 shrink-0">To</span>
            <input
              type="date"
              value={filterDateEnd}
              onChange={e => setFilterDateEnd(e.target.value)}
              className="flex-1 text-xs border border-slate-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-[#154734]/30"
            />
          </div>

          {/* Mobile utility buttons in drawer */}
          <div className="col-span-2 sm:hidden flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleARMImportClick}
                className="px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 text-slate-700 bg-slate-50 flex items-center gap-1"
              >
                <FolderPlus className="w-3 h-3 text-slate-500" /> ARM CSV
              </button>
              <button
                type="button"
                onClick={() => handleSyncAllPhotosFromDrive()}
                disabled={syncingAllPhotos}
                className="px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 text-slate-700 bg-slate-50 flex items-center gap-1"
              >
                <RefreshCw className={`w-3 h-3 text-slate-500 ${syncingAllPhotos ? 'animate-spin' : ''}`} /> Sync Drive
              </button>
              <button
                type="button"
                onClick={exportAllCsv}
                className="px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 text-slate-700 bg-slate-50 flex items-center gap-1"
              >
                <FileDown className="w-3 h-3 text-slate-500" /> Export
              </button>
            </div>
            <button
              type="button"
              onClick={onResetFilters}
              className="text-[11px] text-red-600 font-semibold bg-red-50 rounded-lg px-2.5 py-1 hover:bg-red-100 transition"
            >
              Reset
            </button>
          </div>

          <button
            type="button"
            onClick={onResetFilters}
            className="hidden sm:block text-xs text-red-600 font-semibold bg-red-50 rounded-lg px-3 py-1.5 hover:bg-red-100 transition"
          >
            Reset Filters
          </button>
        </div>
      )}

      {/* Tabs & Desktop Utility Actions */}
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

        {/* Desktop Utility Actions integrated alongside tabs */}
        {renderUtilityActions('hidden lg:flex shrink-0 ml-auto')}
      </div>

      {/* Quick Agronomic Performance Filter Chips */}
      {setPerformanceFilter && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-smooth py-0.5 -mx-1 px-1 text-xs touch-pan-x">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider shrink-0 mr-1 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-[#154734]" /> Focus:
          </span>
          <button
            type="button"
            onClick={() => handleFocusChip('all')}
            className={`px-2.5 py-1 rounded-lg font-semibold transition shrink-0 flex items-center gap-1.5 text-xs active:scale-95 touch-manipulation ${
              performanceFilter === 'all' && sortBy !== 'best'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span>All</span>
          </button>
          <button
            type="button"
            onClick={() => handleFocusChip('best')}
            title="Rank all trials by combined efficacy & residual control days"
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
            title="Filter high efficacy and sort highest first"
            className={`px-2.5 py-1 rounded-lg font-semibold transition shrink-0 flex items-center gap-1.5 text-xs active:scale-95 touch-manipulation ${
              performanceFilter === 'high-kill'
                ? 'bg-[#154734] text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-emerald-50 hover:text-[#154734]'
            }`}
          >
            <span>
              {activeCategory === 'nutrition' || activeCategory === 'biostimulant'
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
            title="Filter ≥15 days residual control and sort longest first"
            className={`px-2.5 py-1 rounded-lg font-semibold transition shrink-0 flex items-center gap-1.5 text-xs active:scale-95 touch-manipulation ${
              performanceFilter === 'long-control'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-amber-50 hover:text-amber-700'
            }`}
          >
            <span>
              {activeCategory === 'nutrition' || activeCategory === 'biostimulant'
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
            title="Show active trials needing observation, most overdue first"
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
              title="Show trials with detected regrowth, longest control held first"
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

      {/* Active Filter / Sort Summary Strip */}
      {activeChips.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
          {activeChips.map(chip => (
            <button
              key={chip.id}
              type="button"
              onClick={chip.onClear}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-[#154734] border border-emerald-200 hover:bg-emerald-100 transition"
              title="Click to remove filter"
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
