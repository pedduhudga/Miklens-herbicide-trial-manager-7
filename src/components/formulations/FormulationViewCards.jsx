import { useState, useMemo, useRef, useEffect } from 'react';
import { getCategoryConfig } from '../../utils/categoryConfig.js';
import { getEfficacyRatingBadge, isFormulationEligibleForTrial } from '../../utils/formulationTrialUtils.js';
import { analyzeFormulationSynergy } from '../../utils/hracSynergy.js';
import {
  Share2, Edit, Trash2, Copy, Sparkles, Layers, Scale, FileDown,
  Rocket, MoreVertical, ChevronDown, AlertCircle, Beaker, Eye,
} from 'lucide-react';
export function FormulationCard({
  form,
  isOwn,
  isSharedEdit,
  isAdmin,
  isViewer,
  CURRENCY_SYMBOL,
  isSelectedForCompare,
  isHighlighted = false,
  onQuickPeek,
  onToggleCompare,
  onViewLinkedTrials,
  onLaunchTrial,
  onAiOptimize,
  onExportDossier,
  onEdit,
  onDuplicate,
  onShare,
  onDelete,
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!isMenuOpen) return;
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isMenuOpen]);

  const stats = form._stats;
  const ings = form._parsedIngs || [];
  const visibleIngs = isExpanded ? ings : ings.slice(0, 3);
  const ratingBadge = getEfficacyRatingBadge(stats?.avgEfficacy, null, form?.Category || 'herbicide');
  const synergy = useMemo(() => {
    return analyzeFormulationSynergy(ings, form?.Category || 'herbicide');
  }, [ings, form?.Category]);

  const isPosCat = (form?.Category || 'herbicide') === 'nutrition' || (form?.Category || 'herbicide') === 'biostimulant';
  const hasHighEfficacy = stats?.avgEfficacy !== null && stats?.avgEfficacy >= (isPosCat ? 20 : 90);
  const hasGoodEfficacy = stats?.avgEfficacy !== null && stats?.avgEfficacy >= (isPosCat ? 10 : 75) && stats?.avgEfficacy < (isPosCat ? 20 : 90);
  const isDuplicate = form._duplicates && form._duplicates.length > 0;
  const isEligible = isFormulationEligibleForTrial(form);

  // Top accent bar color gradient
  const topAccentClass = hasHighEfficacy
    ? 'from-emerald-500 via-teal-500 to-emerald-400'
    : hasGoodEfficacy
    ? 'from-blue-500 via-indigo-500 to-cyan-400'
    : isDuplicate
    ? 'from-amber-400 via-orange-500 to-amber-500'
    : 'from-slate-200 to-slate-300';

  return (
    <div
      id={`form-card-${form.ID}`}
      className={`bg-white rounded-2xl border transition-all duration-300 flex flex-col justify-between relative overflow-hidden group hover:shadow-xl ${
        isHighlighted
          ? 'ring-4 ring-purple-500/80 border-purple-500 shadow-2xl bg-purple-50/20'
          : isSelectedForCompare
          ? 'border-indigo-500 ring-2 ring-indigo-500/20 shadow-lg bg-indigo-50/15'
          : 'border-slate-200/90 hover:border-emerald-400/80 shadow-xs'
      }`}
    >
      {/* Top Accent Gradient Line */}
      <div className={`h-1 w-full bg-gradient-to-r ${topAccentClass}`} />

      <div className="p-5 flex-1 flex flex-col justify-between">
        <div>
          {/* Header Row: Title, Code, Compare Pill & Actions Dropdown */}
          <div className="flex justify-between items-start gap-2 mb-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <h3
                  onClick={() => onQuickPeek && onQuickPeek(form)}
                  className="font-bold text-base text-slate-900 group-hover:text-emerald-700 transition cursor-pointer truncate max-w-full"
                  title="Click to view detailed recipe dossier & trial analytics"
                >
                  {form.Name}
                </h3>
                {form.Code && (
                  <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded-md border border-slate-200/70 shrink-0">
                    {form.Code}
                  </span>
                )}
              </div>

              {/* Tag Row: Clean, prioritized non-wrapping chips */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {/* Rating Badge */}
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold border inline-flex items-center gap-1 shrink-0 ${ratingBadge.colorClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${ratingBadge.dotColor}`} />
                  {ratingBadge.label}
                </span>

                {/* Control Days / Duration Badge */}
                {stats?.avgCtrlDays !== null && stats?.avgCtrlDays > 0 && (
                  <span
                    className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-amber-50 text-amber-800 border border-amber-200/90 inline-flex items-center gap-0.5 shrink-0"
                    title={
                      (form.Category || 'herbicide') === 'nutrition' || (form.Category || 'herbicide') === 'biostimulant'
                        ? `Average monitoring duration: ${stats.avgCtrlDays} days`
                        : (form.Category || 'herbicide') === 'fungicide'
                        ? `Average disease protection window: ${stats.avgCtrlDays} days`
                        : (form.Category || 'herbicide') === 'pesticide'
                        ? `Average pest knockdown suppression: ${stats.avgCtrlDays} days`
                        : `Average sustained control duration: ${stats.avgCtrlDays} days`
                    }
                  >
                    {(form.Category || 'herbicide') === 'nutrition' || (form.Category || 'herbicide') === 'biostimulant'
                      ? `📅 ${stats.avgCtrlDays}d Monitored`
                      : (form.Category || 'herbicide') === 'fungicide'
                      ? `🛡️ ${stats.avgCtrlDays}d Protection`
                      : (form.Category || 'herbicide') === 'pesticide'
                      ? `⚡ ${stats.avgCtrlDays}d Suppression`
                      : `⏳ ${stats.avgCtrlDays}d Control`}
                  </span>
                )}

                {/* MoA Badge */}
                {(synergy.uniqueGroups?.length > 0 || synergy.uniqueHracGroups?.length > 0) && (
                  <span
                    className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-purple-50 text-purple-700 border border-purple-200/90 inline-flex items-center gap-1 shrink-0 cursor-pointer hover:bg-purple-100 transition"
                    onClick={(e) => { e.stopPropagation(); onQuickPeek && onQuickPeek(form); }}
                    title={synergy.moaSummary}
                  >
                    <Sparkles className="w-2.5 h-2.5 text-purple-600" />
                    {synergy.badgeLabel || ((synergy.uniqueGroups || synergy.uniqueHracGroups).length > 1
                      ? `Multi-MoA`
                      : `${synergy.committee || 'HRAC'} ${(synergy.uniqueGroups || synergy.uniqueHracGroups)[0]}`)}
                  </span>
                )}

                {/* Organic Badge */}
                {synergy.isOrganicBio && (
                  <span
                    className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 inline-flex items-center gap-0.5 shrink-0"
                    title={`Bio-Rational input: ${synergy.organicStandard || 'OMRI / NPOP Eligible'}`}
                  >
                    🍃 {synergy.allOrganic ? '100% Organic' : 'Bio-Rational'}
                  </span>
                )}

                {/* Target Spectrum */}
                {stats?.targetCount > 1 && (
                  <span
                    className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-teal-50 text-teal-800 border border-teal-200/90 inline-flex items-center gap-0.5 shrink-0"
                    title={`Demonstrated control across ${stats.targetCount} targets`}
                  >
                    {(form.Category || 'herbicide') === 'herbicide' ? `🌿 ${stats.targetCount} Weeds` :
                     (form.Category || 'herbicide') === 'fungicide' ? `🛡️ ${stats.targetCount} Diseases` :
                     (form.Category || 'herbicide') === 'pesticide' ? `🐛 ${stats.targetCount} Pests` :
                     `🌱 ${stats.targetCount} Targets`}
                  </span>
                )}

                {/* Antagonism Risk */}
                {synergy.hasAntagonism && (
                  <span
                    className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-rose-50 text-rose-700 border border-rose-300 inline-flex items-center gap-0.5 shrink-0 animate-pulse"
                    title="Antagonism Risk detected"
                  >
                    ⚠️ Antagonism
                  </span>
                )}
              </div>
            </div>

            {/* Top Right Actions */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onToggleCompare(form.ID)}
                className={`p-1.5 px-2 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${
                  isSelectedForCompare
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-500 hover:text-indigo-600 hover:bg-indigo-50/70 border border-slate-200/70'
                }`}
                title={isSelectedForCompare ? 'Deselect from comparison' : 'Add to side-by-side comparison'}
              >
                <Scale className="w-3.5 h-3.5" />
                <span className="hidden sm:inline text-[11px]">{isSelectedForCompare ? 'Selected' : 'Compare'}</span>
              </button>

              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setIsMenuOpen(!isMenuOpen)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 border border-transparent hover:border-slate-200 transition"
                  title="More actions"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>

                {isMenuOpen && (
                  <div className="absolute right-0 top-8 z-50 bg-white rounded-xl shadow-xl border border-slate-200 py-1 min-w-[200px] text-xs animate-in fade-in zoom-in-95">
                    <button
                      onClick={() => {
                        setIsMenuOpen(false);
                        onAiOptimize(form);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-violet-700 hover:bg-violet-50 font-semibold text-left"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-violet-500" /> AI Recipe Optimization
                    </button>

                    <button
                      onClick={() => {
                        setIsMenuOpen(false);
                        onExportDossier(form);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-slate-700 hover:bg-slate-50 text-left"
                    >
                      <FileDown className="w-3.5 h-3.5 text-slate-500" /> Export Agronomic Dossier
                    </button>

                    {!isViewer && (
                      <>
                        <hr className="my-1 border-slate-100" />

                        {isOwn && (
                          <button
                            onClick={() => {
                              setIsMenuOpen(false);
                              onDuplicate(form);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 text-slate-700 hover:bg-slate-50 text-left"
                          >
                            <Copy className="w-3.5 h-3.5 text-slate-500" /> Duplicate Recipe
                          </button>
                        )}

                        {(isOwn || isSharedEdit) && (
                          <button
                            onClick={() => {
                              setIsMenuOpen(false);
                              onEdit(form);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 text-emerald-700 hover:bg-emerald-50 text-left"
                          >
                            <Edit className="w-3.5 h-3.5 text-emerald-600" /> Edit Formula
                          </button>
                        )}

                        {isAdmin && (
                          <button
                            onClick={(e) => {
                              setIsMenuOpen(false);
                              onShare(e, form);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 text-indigo-700 hover:bg-indigo-50 text-left"
                          >
                            <Share2 className="w-3.5 h-3.5 text-indigo-500" /> Share Permissions
                          </button>
                        )}

                        {isOwn && (
                          <button
                            onClick={() => {
                              setIsMenuOpen(false);
                              onDelete(form.ID);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 text-rose-600 hover:bg-rose-50 text-left"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-500" /> Delete Formula
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Duplicate Recipe Alert Banner (if duplicate detected) */}
          {isDuplicate && (
            <div
              onClick={() => onQuickPeek && onQuickPeek(form)}
              className="mt-2 mb-2.5 p-2 bg-amber-50/90 border border-amber-200/90 rounded-xl text-amber-900 text-xs flex items-center justify-between gap-1.5 cursor-pointer hover:bg-amber-100/90 transition shadow-2xs"
              title="Click to view duplicate formulation recipe comparison"
            >
              <div className="flex items-center gap-1.5 truncate">
                <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span className="font-semibold truncate">Duplicate Recipe of "{form._duplicates[0].Name}"</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[10px] font-bold text-amber-700 underline">Inspect</span>
                {isOwn && !isViewer && (stats?.total || 0) === 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete && onDelete(form.ID);
                    }}
                    className="px-1.5 py-0.5 rounded bg-rose-100 hover:bg-rose-200 text-rose-800 text-[10px] font-bold transition"
                    title="Delete unused duplicate recipe"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Ingredients Recipe Section: Clean laboratory list without bulky input boxes */}
          <div className="mt-3 bg-slate-50/70 rounded-xl p-3 border border-slate-100">
            <div className="flex justify-between items-center mb-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <Beaker className="w-3 h-3 text-slate-400" />
                Recipe Components ({ings.length})
              </span>
              {ings.length > 3 && (
                <button
                  type="button"
                  onClick={() => setIsExpanded(!isExpanded)}
                  className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 flex items-center gap-0.5 transition"
                >
                  {isExpanded ? 'Show less' : `+${ings.length - 3} more`}
                  <ChevronDown className={`w-3 h-3 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              {visibleIngs.length > 0 ? (
                visibleIngs.map((ing, i) => (
                  <div
                    key={i}
                    className="flex justify-between items-center text-xs py-1 px-2 rounded-lg bg-white/90 border border-slate-100 hover:border-slate-200 transition"
                  >
                    <span className="font-medium text-slate-700 truncate pr-2 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500/70 shrink-0" />
                      {ing.name || 'Unnamed Ingredient'}
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-slate-700 shrink-0 bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200/60">
                      {ing.quantity} {ing.unit}
                    </span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-slate-400 italic py-1">No active ingredients recorded</p>
              )}
            </div>

            {/* Dynamic category-specific fields */}
            {(() => {
              const catConfig = getCategoryConfig(form.Category || 'herbicide');
              const fields = catConfig.formulationFields?.map(f => {
                const val = form[f.key];
                if (!val) return null;
                return (
                  <div className="flex justify-between text-xs py-1 border-b border-dashed border-slate-100" key={f.key}>
                    <span className="text-slate-400">{f.label}:</span>
                    <span className="font-semibold text-slate-700">{val}</span>
                  </div>
                );
              }).filter(Boolean);
              if (!fields || fields.length === 0) return null;
              return <div className="space-y-0.5 mt-2 border-t border-slate-100 pt-2">{fields}</div>;
            })()}

            {form.Notes && (
              <p className="mt-2 text-[11px] text-slate-500 italic line-clamp-2 border-t border-slate-200/50 pt-1.5">
                "{form.Notes}"
              </p>
            )}
          </div>
        </div>

        {/* Card Bottom: Streamlined 4-Stat KPI Bar + Two Balanced Action Buttons */}
        <div className="mt-4 pt-3.5 border-t border-slate-100">
          {/* Streamlined KPI Grid */}
          <div className="grid grid-cols-4 divide-x divide-slate-100 bg-slate-50/70 rounded-xl p-2.5 mb-3 border border-slate-100/90 text-center">
            <div className="px-1">
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">
                {(form.Category || 'herbicide') === 'nutrition' || (form.Category || 'herbicide') === 'biostimulant'
                  ? 'Mean Vigor'
                  : (form.Category || 'herbicide') === 'fungicide'
                  ? 'DCE Control'
                  : (form.Category || 'herbicide') === 'pesticide'
                  ? 'Mortality'
                  : 'Kill Rate'}
              </span>
              <span className={`text-xs font-black block mt-0.5 ${stats?.avgEfficacy >= 90 ? 'text-emerald-700' : stats?.avgEfficacy >= 75 ? 'text-teal-700' : 'text-slate-800'}`}>
                {stats?.avgEfficacy !== null ? `${(form.Category || 'herbicide') === 'nutrition' || (form.Category || 'herbicide') === 'biostimulant' ? '+' : ''}${stats.avgEfficacy}%` : '–'}
              </span>
            </div>
            <div className="px-1">
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">
                {(form.Category || 'herbicide') === 'nutrition' || (form.Category || 'herbicide') === 'biostimulant'
                  ? 'Monitoring'
                  : (form.Category || 'herbicide') === 'fungicide'
                  ? 'Protection'
                  : (form.Category || 'herbicide') === 'pesticide'
                  ? 'Suppression'
                  : 'Residual'}
              </span>
              <span className="text-xs font-black text-amber-700 block mt-0.5">
                {stats?.avgCtrlDays !== null ? `${stats.avgCtrlDays}d` : '–'}
              </span>
            </div>
            <div className="px-1">
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Est. Cost</span>
              <span className="text-xs font-black text-slate-800 block mt-0.5 truncate" title={`${CURRENCY_SYMBOL}${form._costVal.toFixed(2)} ${form._unitLabel || '/ L'}`}>
                {CURRENCY_SYMBOL}{form._costVal.toFixed(1)}
              </span>
            </div>
            <div className="px-1">
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Trials</span>
              <span className="text-xs font-black text-indigo-700 block mt-0.5">
                {stats?.total || 0}
              </span>
            </div>
          </div>

          {/* Action Buttons: Linked Trials and Launch Trial */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onViewLinkedTrials(form)}
              className="py-2 px-3 rounded-xl font-bold text-xs bg-slate-50 hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 border border-slate-200/90 hover:border-emerald-300 transition flex items-center justify-center gap-1.5 active:scale-95 shadow-2xs"
            >
              <Layers className="w-3.5 h-3.5 text-emerald-600" />
              Linked Trials ({stats?.total || 0})
            </button>

            <button
              type="button"
              onClick={() => onLaunchTrial(form)}
              className={`py-2 px-3 rounded-xl font-bold text-xs transition flex items-center justify-center gap-1.5 active:scale-95 shadow-xs ${
                isEligible
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white shadow-emerald-600/20'
                  : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
              }`}
              title={isEligible ? 'Launch new trial with this formulation' : 'Add at least 1 ingredient to enable trials'}
            >
              <Rocket className="w-3.5 h-3.5" />
              Launch Trial
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// High-Density Compact Card View
export function FormulationCompactCard({
  form,
  isOwn,
  CURRENCY_SYMBOL,
  isSelectedForCompare,
  isHighlighted = false,
  onQuickPeek,
  onToggleCompare,
  onViewLinkedTrials,
  onLaunchTrial,
  onAiOptimize,
  onEdit,
  onDelete,
  isViewer,
  isSharedEdit
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const stats = form._stats;
  const ings = form._parsedIngs || [];
  const ratingBadge = getEfficacyRatingBadge(stats?.avgEfficacy, null, form?.Category || 'herbicide');
  const isEligible = isFormulationEligibleForTrial(form);
  const isDuplicate = form._duplicates && form._duplicates.length > 0;

  useEffect(() => {
    if (!isMenuOpen) return;
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isMenuOpen]);

  return (
    <div
      id={`form-card-${form.ID}`}
      className={`bg-white rounded-2xl border p-4 transition-all duration-200 flex flex-col justify-between hover:shadow-lg ${
        isHighlighted
          ? 'ring-4 ring-purple-500/80 border-purple-500 bg-purple-50/20'
          : isSelectedForCompare
          ? 'border-indigo-500 ring-2 ring-indigo-500/20 bg-indigo-50/15'
          : 'border-slate-200/90 hover:border-emerald-400/80 shadow-2xs'
      }`}
    >
      <div>
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h4
                onClick={() => onQuickPeek && onQuickPeek(form)}
                className="font-bold text-sm text-slate-900 hover:text-emerald-700 cursor-pointer transition truncate max-w-full"
              >
                {form.Name}
              </h4>
              {form.Code && (
                <span className="font-mono text-[9px] font-bold px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded">
                  {form.Code}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 mt-1 flex-wrap">
              <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold border inline-flex items-center gap-1 ${ratingBadge.colorClass}`}>
                <span className={`w-1 h-1 rounded-full ${ratingBadge.dotColor}`} />
                {ratingBadge.label}
              </span>
              {stats?.avgCtrlDays !== null && stats?.avgCtrlDays > 0 && (
                <span className="text-[9px] px-1.5 py-0.5 rounded-full font-bold bg-amber-50 text-amber-800 border border-amber-200">
                  ⏳ {stats.avgCtrlDays}d
                </span>
              )}
              {isDuplicate && (
                <span className="text-[9px] px-1.5 py-0.5 rounded-full font-bold bg-amber-100 text-amber-900 border border-amber-300">
                  ⚠️ Duplicate
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onToggleCompare(form.ID)}
              className={`p-1.5 rounded-lg text-xs transition ${
                isSelectedForCompare ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-indigo-600 hover:bg-indigo-50'
              }`}
              title="Compare"
            >
              <Scale className="w-3.5 h-3.5" />
            </button>
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setIsMenuOpen(!isMenuOpen)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>
              {isMenuOpen && (
                <div className="absolute right-0 top-7 z-50 bg-white rounded-xl shadow-xl border border-slate-200 py-1 min-w-[180px] text-xs">
                  <button onClick={() => { setIsMenuOpen(false); onQuickPeek(form); }} className="w-full text-left px-3 py-1.5 hover:bg-slate-50 flex items-center gap-1.5">
                    <Eye className="w-3 h-3 text-slate-400" /> Quick Dossier
                  </button>
                  <button onClick={() => { setIsMenuOpen(false); onAiOptimize(form); }} className="w-full text-left px-3 py-1.5 hover:bg-slate-50 text-violet-700 font-semibold flex items-center gap-1.5">
                    <Sparkles className="w-3 h-3 text-violet-500" /> AI Optimize
                  </button>
                  {!isViewer && (
                    <>
                      {(isOwn || isSharedEdit) && (
                        <button onClick={() => { setIsMenuOpen(false); onEdit(form); }} className="w-full text-left px-3 py-1.5 hover:bg-slate-50 text-emerald-700 flex items-center gap-1.5">
                          <Edit className="w-3 h-3 text-emerald-600" /> Edit Formula
                        </button>
                      )}
                      {isOwn && (
                        <button onClick={() => { setIsMenuOpen(false); onDelete(form.ID); }} className="w-full text-left px-3 py-1.5 hover:bg-rose-50 text-rose-600 flex items-center gap-1.5">
                          <Trash2 className="w-3 h-3 text-rose-500" /> Delete
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 truncate mb-3" title={ings.map(i => `${i.name} (${i.quantity} ${i.unit})`).join(', ')}>
          <span className="font-semibold text-slate-600">Recipe: </span>
          {ings.length > 0 ? ings.map(i => i.name).join(', ') : 'No ingredients'}
        </p>
      </div>

      <div className="pt-2 border-t border-slate-100">
        <div className="flex items-center justify-between text-xs mb-2">
          <span className="text-[10px] text-slate-400 font-semibold">Cost: <strong className="text-slate-800">{CURRENCY_SYMBOL}{form._costVal.toFixed(1)}</strong></span>
          <span className="text-[10px] text-slate-400 font-semibold">Trials: <strong className="text-indigo-700">{stats?.total || 0}</strong></span>
          <span className="text-[10px] text-slate-400 font-semibold">
            {(form.Category || 'herbicide') === 'nutrition' || (form.Category || 'herbicide') === 'biostimulant' ? 'Vigor:' : (form.Category || 'herbicide') === 'fungicide' ? 'DCE:' : (form.Category || 'herbicide') === 'pesticide' ? 'Mort:' : 'Kill:'}{' '}
            <strong className="text-emerald-700">{stats?.avgEfficacy != null ? `${(form.Category || 'herbicide') === 'nutrition' || (form.Category || 'herbicide') === 'biostimulant' ? '+' : ''}${stats.avgEfficacy}%` : '–'}</strong>
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onViewLinkedTrials(form)}
            className="py-1.5 px-2 rounded-lg text-xs font-semibold bg-slate-50 hover:bg-emerald-50 text-slate-700 border border-slate-200 transition text-center"
          >
            Linked ({stats?.total || 0})
          </button>
          <button
            type="button"
            onClick={() => onLaunchTrial(form)}
            disabled={!isEligible}
            className={`py-1.5 px-2 rounded-lg text-xs font-bold transition text-center ${
              isEligible ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : 'bg-slate-100 text-slate-400 cursor-not-allowed'
            }`}
          >
            Launch
          </button>
        </div>
      </div>
    </div>
  );
}

// Scientific Data Table View
export function FormulationTableView({
  formulations,
  selectedForCompare,
  onToggleCompare,
  onQuickPeek,
  onViewLinkedTrials,
  onLaunchTrial,
  CURRENCY_SYMBOL,
  isOwnData
}) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="bg-slate-50/90 border-b border-slate-200/80 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <th className="py-3 px-3 w-10 text-center">Compare</th>
              <th className="py-3 px-4">Formulation & Code</th>
              <th className="py-3 px-3">MoA / Classification</th>
              <th className="py-3 px-4">Recipe Summary</th>
              <th className="py-3 px-3 text-center">
                {(() => {
                  const cat = formulations[0]?.Category || 'herbicide';
                  return cat === 'nutrition' || cat === 'biostimulant' ? 'Avg Vigor' : cat === 'fungicide' ? 'Control %' : cat === 'pesticide' ? 'Mortality' : 'Kill Rate';
                })()}
              </th>
              <th className="py-3 px-3 text-center">
                {(() => {
                  const cat = formulations[0]?.Category || 'herbicide';
                  return cat === 'nutrition' || cat === 'biostimulant' ? 'Monitored' : cat === 'fungicide' ? 'Protection' : cat === 'pesticide' ? 'Suppression' : 'Residual';
                })()}
              </th>
              <th className="py-3 px-3 text-right">Est. Cost</th>
              <th className="py-3 px-3 text-center">Field Plots</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {formulations.map(form => {
              const stats = form._stats;
              const ings = form._parsedIngs || [];
              const ratingBadge = getEfficacyRatingBadge(stats?.avgEfficacy, null, form?.Category || 'herbicide');
              const synergy = form._synergy;
              const isSelected = selectedForCompare.has(form.ID);
              const isEligible = isFormulationEligibleForTrial(form);
              isOwnData(form);
              const isDuplicate = form._duplicates && form._duplicates.length > 0;

              return (
                <tr key={form.ID} className={`hover:bg-slate-50/80 transition ${isSelected ? 'bg-indigo-50/20' : ''}`}>
                  <td className="py-3 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => onToggleCompare(form.ID)}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2">
                      <span
                        onClick={() => onQuickPeek && onQuickPeek(form)}
                        className="font-bold text-slate-900 hover:text-emerald-700 cursor-pointer text-xs"
                      >
                        {form.Name}
                      </span>
                      {form.Code && (
                        <span className="font-mono text-[10px] font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200/60">
                          {form.Code}
                        </span>
                      )}
                      {isDuplicate && (
                        <span className="text-[10px] text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 font-bold" title={`Duplicate of ${form._duplicates[0].Name}`}>
                          ⚠️ Duplicate
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-3">
                    {synergy?.committee ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-[11px] text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full border border-purple-200/80">
                        <Sparkles className="w-2.5 h-2.5 text-purple-500" />
                        {synergy.committee} {(synergy.uniqueGroups || synergy.uniqueHracGroups || []).join('+') || 'Unclassified'}
                      </span>
                    ) : (
                      <span className="text-slate-400 text-[11px]">—</span>
                    )}
                  </td>
                  <td className="py-3 px-4 max-w-xs">
                    <div className="truncate text-[11px] text-slate-600 font-medium" title={ings.map(i => `${i.name} (${i.quantity} ${i.unit})`).join(', ')}>
                      {ings.length > 0 ? (
                        ings.map(i => `${i.name} (${i.quantity}${i.unit})`).join(', ')
                      ) : (
                        <span className="text-slate-400 italic">No ingredients</span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-center">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${ratingBadge.colorClass}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${ratingBadge.dotColor}`} />
                      {stats?.avgEfficacy !== null ? `${((form.Category || 'herbicide') === 'nutrition' || (form.Category || 'herbicide') === 'biostimulant') && stats.avgEfficacy > 0 ? '+' : ''}${stats.avgEfficacy}%` : 'Untested'}
                    </span>
                  </td>
                  <td className="py-3 px-3 text-center">
                    {stats?.avgCtrlDays !== null && stats?.avgCtrlDays > 0 ? (
                      <span className="font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200/80 text-[11px]">
                        ⏳ {stats.avgCtrlDays}d
                      </span>
                    ) : (
                      <span className="text-slate-400 text-[11px]">—</span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right">
                    <span className="font-mono font-bold text-slate-800 text-xs">
                      {CURRENCY_SYMBOL}{form._costVal.toFixed(2)}
                    </span>
                    <span className="text-[10px] text-slate-400 block">{form._unitLabel || '/ L'}</span>
                  </td>
                  <td className="py-3 px-3 text-center">
                    <button
                      type="button"
                      onClick={() => onViewLinkedTrials(form)}
                      className="font-bold text-emerald-700 hover:text-emerald-800 hover:underline text-xs"
                    >
                      {stats?.total || 0} Plots
                    </button>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => onQuickPeek && onQuickPeek(form)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                        title="Quick View Dossier"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onLaunchTrial(form)}
                        disabled={!isEligible}
                        className={`p-1.5 px-2.5 rounded-lg text-xs font-bold transition flex items-center gap-1 ${
                          isEligible
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                            : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                        }`}
                        title={isEligible ? "Launch Trial" : "Complete recipe first"}
                      >
                        <Rocket className="w-3 h-3" />
                        <span>Launch</span>
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

