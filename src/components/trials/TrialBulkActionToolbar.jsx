import {
  BarChart3,
  CheckCircle,
  Edit,
  FileSpreadsheet,
  Leaf,
  Printer,
  Trash2,
  X,
} from 'lucide-react';

export default function TrialBulkActionToolbar({
  selectedForBulk,
  trials,
  activeCategory,
  isViewer,
  canDownload,
  navigateToCompare,
  onOpenBatchInput,
  onOpenBulkEdit,
  onBulkFinalize,
  onOpenBulkQr,
  onExportCsv,
  onBulkDelete,
  onClearBulk,
}) {
  if (!selectedForBulk || selectedForBulk.size === 0) return null;

  const crossCategoryCount = Array.from(selectedForBulk).filter((id) => {
    const trial = trials.find((t) => t.ID === id);
    return trial && (trial.Category || 'herbicide') !== activeCategory;
  }).length;
  const validCount = selectedForBulk.size - crossCategoryCount;

  return (
    <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,8px))] md:bottom-6 left-1/2 -translate-x-1/2 w-max max-w-[calc(100vw-16px)] md:max-w-6xl bg-slate-900/95 backdrop-blur-md text-white px-3 sm:px-4 py-2 sm:py-2.5 rounded-2xl shadow-2xl border border-slate-700/90 z-[55] animate-slide-up select-none">
      {/* Single scrollable row: count badge + all action buttons */}
      <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar scroll-smooth touch-pan-x overscroll-x-contain py-0.5 px-0.5">
        <span className="font-bold text-xs flex items-center shrink-0 gap-1.5 whitespace-nowrap">
          <span className="bg-emerald-700 border border-emerald-500/50 text-white px-2 py-0.5 rounded-full text-xs font-extrabold shrink-0">
            {selectedForBulk.size}
          </span>
          <span className="shrink-0">Selected</span>
          {crossCategoryCount > 0 && (
            <span className="bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1.5 py-0.5 rounded-full text-[10px] shrink-0">
              {crossCategoryCount} diff cat
            </span>
          )}
        </span>

        <div className="w-px h-5 bg-slate-700 shrink-0 mx-0.5" />

        <button
          type="button"
          onClick={navigateToCompare}
          disabled={validCount < 2}
          className={`px-2.5 sm:px-3 py-1.5 rounded-xl font-bold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation ${
            validCount < 2
              ? 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed'
              : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs'
          }`}
          title={validCount < 2 ? `Need at least 2 ${activeCategory} trials to compare` : ''}
        >
          <BarChart3 className="w-3.5 h-3.5 shrink-0" />
          <span>Compare {validCount > 0 ? `(${validCount})` : ''}</span>
        </button>

        {!isViewer && (
          <button
            type="button"
            onClick={onOpenBatchInput}
            className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 shadow-xs"
            title="Apply the same fertilizer, spray, or agronomic input to all selected plots/plants"
          >
            <Leaf className="w-3.5 h-3.5 text-emerald-200 shrink-0" />
            <span>Batch Input ({selectedForBulk.size})</span>
          </button>
        )}

        {!isViewer && (
          <button
            type="button"
            onClick={onOpenBulkEdit}
            className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation"
          >
            <Edit className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>Bulk Edit</span>
          </button>
        )}

        {!isViewer && (
          <button
            type="button"
            onClick={onBulkFinalize}
            className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation"
          >
            <CheckCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Finalize</span>
          </button>
        )}

        {!isViewer && (
          <button
            type="button"
            onClick={onOpenBulkQr}
            className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation"
          >
            <Printer className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span>Print Cards</span>
          </button>
        )}

        {canDownload && (
          <button
            type="button"
            onClick={onExportCsv}
            className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-teal-400 shrink-0" />
            <span>Export CSV</span>
          </button>
        )}

        {!isViewer && (
          <button
            type="button"
            onClick={onBulkDelete}
            className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-rose-950/80 hover:bg-rose-900 text-rose-300 border border-rose-800/80 font-semibold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span>Delete</span>
          </button>
        )}

        <button
          type="button"
          onClick={onClearBulk}
          className="flex text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition shrink-0 ml-1 active:scale-95"
          title="Clear selection"
        >
          <X className="w-4 h-4 shrink-0" />
        </button>
      </div>
    </div>
  );
}
