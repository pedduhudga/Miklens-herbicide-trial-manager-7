import { useState, useMemo, useRef, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useFormulations, useTrials, useProjects, useIngredients, useActiveCategory, useAppActions } from '../hooks/useAppState.jsx';
import { useConfirm } from '../components/ConfirmDialogProvider.jsx';
import { useAuth } from '../hooks/useAuth.js';
import TopBar from '../components/TopBar.jsx';
import Modal from '../components/Modal.jsx';
import { addFormulation, deleteFormulation, updateFormulation, validateCategoryDataOperation, addIngredient } from '../services/dataLayer.js';
import { safeJsonParse, safeDecodeURIComponent } from '../utils/helpers.js';
import { getCategoryConfig } from '../utils/categoryConfig.js';
import { logger } from '../utils/logger.js';
import { calculateFormulationCost, getFormulationCostDetails, findIngredientInLibrary, parseIngredientCost, convertQuantityToBase } from '../utils/costUtils.js';
import { 
  Plus, X, Share2, Edit, Trash2, Copy, Sparkles, Layers, 
  ArrowUpDown, Scale, FileDown, Rocket, Wand2, MoreVertical, 
  ChevronDown, Check, AlertCircle, LayoutGrid, List, Table,
  Search, FlaskConical,
  Beaker, Eye
} from 'lucide-react';
import AppSharingModal from '../components/AppSharingModal.jsx';
import LinkedTrialsModal from '../components/LinkedTrialsModal.jsx';
import FormulationComparisonModal from '../components/FormulationComparisonModal.jsx';
import AiFormulaGeneratorModal from '../components/AiFormulaGeneratorModal.jsx';
import FormulationQuickPeekModal from '../components/FormulationQuickPeekModal.jsx';
import { exportFormulationDossier } from '../services/formulationDossier.js';
import { moveToTrash } from '../services/trashService.js';
import { 
  getFormulationTrialStats, 
  getEfficacyRatingBadge,
  isFormulationEligibleForTrial 
} from '../utils/formulationTrialUtils.js';
import { analyzeFormulationSynergy } from '../utils/hracSynergy.js';
import { findDuplicateFormulation, detectAllDuplicateFormulations } from '../utils/formulationDuplicateUtils.js';
import { toastService } from '../services/toastService.js';
import { VirtualizedList } from '../components/VirtualizedList.jsx';

const normalizeSearchText = (val) =>
  String(val ?? '')
    .toLowerCase()
    .replace(/[\s\-_/]+/g, ' ')
    .trim();

const compactSearchText = (val) => normalizeSearchText(val).replace(/\s+/g, '');

function getFormulationSearchScore(f, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return 1;
  const normQ = normalizeSearchText(q);
  const compactQ = compactSearchText(q);

  const name = String(f?.Name || f?.FormulationName || '').trim().toLowerCase();
  const code = String(f?.Code || '').trim().toLowerCase();
  const notes = String(f?.Notes || '').trim().toLowerCase();
  const idStr = String(f?.ID || '').trim().toLowerCase();
  const ingNames = Array.isArray(f?._parsedIngs)
    ? f._parsedIngs.map((i) => String(i?.name || '').trim().toLowerCase()).filter(Boolean)
    : [];

  if (name === q || code === q) return 100;
  if (name.startsWith(q) || code.startsWith(q)) return 80;
  if (name.includes(q) || code.includes(q)) return 60;

  const normName = normalizeSearchText(name);
  const normCode = normalizeSearchText(code);
  const compactName = compactSearchText(name);
  const compactCode = compactSearchText(code);
  if (
    (normQ && (normName.includes(normQ) || normCode.includes(normQ))) ||
    (compactQ && (compactName.includes(compactQ) || compactCode.includes(compactQ)))
  ) {
    return 40;
  }

  if (ingNames.some((n) => n.includes(q) || (normQ && normalizeSearchText(n).includes(normQ)))) return 25;
  if (notes.includes(q) || idStr.includes(q)) return 20;

  const tokens = normQ.split(' ').filter(Boolean);
  if (tokens.length > 1) {
    const combined = normalizeSearchText([name, code, notes, idStr, ...ingNames].join(' '));
    if (tokens.every((tok) => combined.includes(tok))) return 10;
  }

  return 0;
}

function FormulationCard({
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
function FormulationCompactCard({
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
function FormulationTableView({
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

export default function Formulations({ onMenuClick }) {
  const navigate = useNavigate();
  const rawFormulations = useFormulations();
  const rawTrials = useTrials();
  const rawProjects = useProjects();
  const rawIngredients = useIngredients();
  const rawActiveCategory = useActiveCategory() || 'herbicide';
  const activeCategory = rawActiveCategory;
  const { updateState, getAppState } = useAppActions();
  const state = useMemo(
    () => ({
      formulations: rawFormulations,
      trials: rawTrials,
      projects: rawProjects,
      ingredients: rawIngredients,
      activeCategory: rawActiveCategory,
    }),
    [rawFormulations, rawTrials, rawProjects, rawIngredients, rawActiveCategory]
  );
  const { confirm } = useConfirm();
  const { isViewer, user, isAdmin } = useAuth();
  const isOwnData = (record) => {
    if (isAdmin) return true;
    if (!record) return true;
    const ownUid = user?.uid || user?.ID || user?.id;
    return !record.CreatedBy || record.CreatedBy === ownUid;
  };
  const hasSharedEdit = (record) => {
    const ownUid = user?.uid || user?.ID || user?.id;
    return Array.isArray(record?.SharedWithEdit) && record.SharedWithEdit.includes(ownUid);
  };
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [sharingFormulation, setSharingFormulation] = useState(null);
  const [viewingLinkedTrialsForm, setViewingLinkedTrialsForm] = useState(null);
  const [sortBy, setSortBy] = useState('newest'); // 'newest' | 'best' | 'control-days' | 'efficacy' | 'spectrum' | 'trials' | 'cost'
  const [performanceFilter, setPerformanceFilter] = useState('all'); // 'all' | 'high-kill' | 'long-control' | 'broad-spectrum'
  const [selectedForCompare, setSelectedForCompare] = useState(new Set());
  const [isCompareModalOpen, setIsCompareModalOpen] = useState(false);
  const [isGeneratorModalOpen, setIsGeneratorModalOpen] = useState(false);
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'compact' | 'table'
  const [displayLimit, setDisplayLimit] = useState(36);

  const toggleCompareSelection = (formId) => {
    setSelectedForCompare(prev => {
      const next = new Set(prev);
      if (next.has(formId)) {
        next.delete(formId);
      } else {
        if (next.size >= 4) {
          toastService.show({ msg: 'Maximum 4 formulations can be compared simultaneously.', type: 'error' });
          return prev;
        }
        next.add(formId);
      }
      return next;
    });
  };

  const handleLaunchTrial = (form) => {
    if (!isFormulationEligibleForTrial(form)) {
      toastService.show({ msg: 'This formulation cannot be linked to a trial yet. Please complete the formulation recipe first.', type: 'warning' });
      return;
    }
    navigate('/trials', {
      state: {
        newTrialWithFormulation: {
          id: form.ID,
          name: form.Name,
          code: form.Code,
          category: form.Category || state.activeCategory || 'herbicide'
        }
      }
    });
  };

  const handleExportDossier = (form) => {
    exportFormulationDossier(form, state.trials, state.ingredients, state.activeCategory || 'herbicide', state.projects);
  };

  const handleOpenShareModal = (e, formulation) => {
    e.stopPropagation();
    setSharingFormulation(formulation);
    setIsShareModalOpen(true);
  };

  const handleSaveSharing = async (sharedWith, sharedWithEdit) => {
    if (!sharingFormulation) return;
    setIsShareModalOpen(false);

    const updatedForm = {
      ...sharingFormulation,
      SharedWith: sharedWith,
      SharedWithEdit: sharedWithEdit
    };
    const newForms = state.formulations.map(f => f.ID === sharingFormulation.ID ? updatedForm : f);
    updateState({ formulations: newForms });

    try {
      await updateFormulation(updatedForm, getAppState);
      toastService.show({ msg: 'Sharing permissions updated successfully', type: 'success' });
    } catch {
      toastService.show({ msg: 'Failed to update sharing permissions', type: 'error' });
      updateState({ formulations: state.formulations });
    }
  };
  const [editingForm, setEditingForm] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [highlightFormId, setHighlightFormId] = useState(null);
  const [quickPeekForm, setQuickPeekForm] = useState(null);

  const location = useLocation();
  const isFromAi = location.state?.from === 'ai-assistant' ||
    new URLSearchParams(location.search).get('from') === 'ai-assistant' ||
    (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('return_to_ai_assistant') === 'true');

  // ── ROUTING & FOCUS EFFECT ──────────────────────────────────────────
  useEffect(() => {
    let focusId = location.state?.focusFormula;
    if (!focusId) {
      const searchParams = new URLSearchParams(location.search);
      focusId = searchParams.get('focus');
    }
    if (!focusId) {
      const hash = location.hash || window.location.hash || '';
      if (hash.includes('focus=')) {
        focusId = hash.match(/focus=([^&#\s]+)/i)?.[1];
      }
    }
    if (focusId && state.formulations?.length) {
      const cleanFocus = safeDecodeURIComponent(focusId).trim().toLowerCase();
      const formToFocus = (state.formulations || []).find(f => {
        const fid = String(f.ID || '').trim().toLowerCase();
        const fcode = String(f.Code || '').trim().toLowerCase();
        const fname = String(f.Name || '').trim().toLowerCase();
        return fid === cleanFocus || fcode === cleanFocus || fname === cleanFocus ||
               (cleanFocus.length > 2 && fname.includes(cleanFocus)) ||
               (fname.length > 2 && cleanFocus.includes(fname));
      });

      if (formToFocus) {
        queueMicrotask(() => {
          setSearchTerm('');
          setPerformanceFilter('all');
          setHighlightFormId(formToFocus.ID);
          setQuickPeekForm(formToFocus);
        });

        let attempts = 0;
        const scrollInterval = setInterval(() => {
          attempts++;
          const el = document.getElementById(`form-card-${formToFocus.ID}`);
          if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            clearInterval(scrollInterval);
          } else if (attempts >= 10) {
            clearInterval(scrollInterval);
          }
        }, 150);

        const timeout = setTimeout(() => {
          setHighlightFormId(null);
        }, 4500);

        return () => {
          clearInterval(scrollInterval);
          clearTimeout(timeout);
        };
      }
    }
  }, [location.search, location.hash, location.state, state.formulations]);

  // Direct Event Listener for instant cross-tab navigation
  useEffect(() => {
    const handleNavigate = (e) => {
      const fId = e.detail?.formulaId;
      if (!fId || !state.formulations?.length) return;
      const cleanFocus = safeDecodeURIComponent(fId).trim().toLowerCase();
      const formToFocus = state.formulations.find(f => {
        const fid = String(f.ID || '').trim().toLowerCase();
        const fcode = String(f.Code || '').trim().toLowerCase();
        const fname = String(f.Name || '').trim().toLowerCase();
        return fid === cleanFocus || fcode === cleanFocus || fname === cleanFocus ||
               (cleanFocus.length > 2 && fname.includes(cleanFocus)) ||
               (fname.length > 2 && cleanFocus.includes(fname));
      });
      if (formToFocus) {
        queueMicrotask(() => {
          setSearchTerm('');
          setPerformanceFilter('all');
          setHighlightFormId(formToFocus.ID);
          setQuickPeekForm(formToFocus);
        });
        setTimeout(() => {
          const el = document.getElementById(`form-card-${formToFocus.ID}`);
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 200);
      }
    };
    window.addEventListener('app:navigate_to_formulation', handleNavigate);
    return () => window.removeEventListener('app:navigate_to_formulation', handleNavigate);
  }, [state.formulations]);

  // Form State
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [notes, setNotes] = useState('');
  const [ingredients, setIngredients] = useState([{ name: '', quantity: '', unit: 'ml' }]);
  const [dynamicFields, setDynamicFields] = useState({});

  // Quick Add Ingredient Modal State (directly accessible from Formulation modal)
  const [isQuickAddIngOpen, setIsQuickAddIngOpen] = useState(false);
  const [quickIngName, setQuickIngName] = useState('');
  const [quickIngCost, setQuickIngCost] = useState('');
  const [quickIngUnit, setQuickIngUnit] = useState('L');
  const [quickIngTargetIndex, setQuickIngTargetIndex] = useState(null);
  const [isSavingQuickIng, setIsSavingQuickIng] = useState(false);

  const CURRENCY_SYMBOL = '₹';

  const handleOpenQuickAddIngredient = (initialName = '', rowIndex = null) => {
    setQuickIngName(initialName ? String(initialName).trim() : '');
    setQuickIngCost('');
    setQuickIngUnit('L');
    setQuickIngTargetIndex(rowIndex);
    setIsQuickAddIngOpen(true);
  };

  const handleSaveQuickIngredient = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const trimmedName = quickIngName.trim();
    if (!trimmedName) {
      toastService.show({ msg: 'Ingredient name is required.', type: 'error' });
      return;
    }
    const parsedCost = parseFloat(quickIngCost);
    if (isNaN(parsedCost) || parsedCost < 0) {
      toastService.show({ msg: 'Please enter a valid price (e.g. 500).', type: 'error' });
      return;
    }

    setIsSavingQuickIng(true);
    const activeCategory = state.activeCategory || 'herbicide';
    const newIngredientPayload = {
      ID: Date.now().toString(),
      Name: trimmedName,
      Cost: parsedCost,
      Unit: quickIngUnit || 'L',
      Category: activeCategory,
      CreatedAt: new Date().toISOString()
    };

    // 1. Optimistically update state.ingredients in-memory
    const updatedIngredientsList = [...(state.ingredients || []), newIngredientPayload];
    updateState({ ingredients: updatedIngredientsList });

    // 2. Link directly to the active formulation recipe rows
    const baseUnitLower = (quickIngUnit || 'L').toLowerCase();
    const defaultRecipeUnit = ['kg', 'gm', 'g', 'gram', 'grams', 'mg'].includes(baseUnitLower) ? 'gm' : 'ml';

    if (quickIngTargetIndex !== null && quickIngTargetIndex >= 0 && quickIngTargetIndex < ingredients.length) {
      const updatedRows = [...ingredients];
      updatedRows[quickIngTargetIndex] = {
        ...updatedRows[quickIngTargetIndex],
        name: trimmedName,
        unit: updatedRows[quickIngTargetIndex].unit || defaultRecipeUnit
      };
      setIngredients(updatedRows);
    } else {
      const updatedRows = [...ingredients];
      const lastRow = updatedRows[updatedRows.length - 1];
      if (lastRow && !lastRow.name) {
        lastRow.name = trimmedName;
        lastRow.unit = defaultRecipeUnit;
      } else {
        updatedRows.push({ name: trimmedName, quantity: '', unit: defaultRecipeUnit });
      }
      setIngredients(updatedRows);
    }

    setIsQuickAddIngOpen(false);
    setIsSavingQuickIng(false);

    // 3. Persist to data layer / cloud database
    try {
      await addIngredient(newIngredientPayload, getAppState);
      toastService.show({ msg: `Added "${trimmedName}" (${CURRENCY_SYMBOL}${parsedCost.toFixed(2)} / ${quickIngUnit}) to Ingredients Library!`, type: 'success' });
    } catch (err) {
      console.error('Failed to save ingredient to library:', err);
      toastService.show({ msg: 'Ingredient linked to recipe, but failed to save permanently to library.', type: 'warning' });
    }
  };

  const handleOpenModal = (form = null, duplicate = false) => {
    const activeCategory = state.activeCategory || 'herbicide';
    const activeConfig = getCategoryConfig(activeCategory);
    const initialDyn = {};
    activeConfig.formulationFields?.forEach(f => {
      initialDyn[f.key] = form ? (form[f.key] || '') : '';
    });
    setDynamicFields(initialDyn);

    if (form) {
      setEditingForm(duplicate ? null : form);
      setName(duplicate ? `${form.Name} (Copy)` : form.Name);
      setCode(duplicate ? (form.Code ? `${form.Code}-v2` : '') : (form.Code || ''));
      setNotes(form.Notes || '');
      const parsedIngs = safeJsonParse(form.IngredientsJSON, [{ name: '', quantity: '', unit: 'ml' }]);
      setIngredients(parsedIngs.length > 0 ? parsedIngs : [{ name: '', quantity: '', unit: 'ml' }]);
    } else {
      setEditingForm(null);
      setName('');
      setCode('');
      setNotes('');
      setIngredients([{ name: '', quantity: '', unit: 'ml' }]);
    }
    setIsModalOpen(true);
  };

  // Live duplicate detection inside formulation modal
  const duplicateFormMatch = useMemo(() => {
    if (!isModalOpen) return null;
    const clean = (ingredients || []).filter(i => i && i.name && i.name.trim() !== '' && i.quantity !== '' && !isNaN(parseFloat(i.quantity)));
    if (clean.length === 0) return null;
    return findDuplicateFormulation(
      clean,
      state.formulations || [],
      state.activeCategory || 'herbicide',
      editingForm ? editingForm.ID : null
    );
  }, [isModalOpen, ingredients, state.formulations, state.activeCategory, editingForm]);

  const handleAddIngredientRow = () => {
    setIngredients([...ingredients, { name: '', quantity: '', unit: 'ml' }]);
  };

  const handleRemoveIngredientRow = async (index) => {
    if (ingredients.length > 1) {
      const ing = ingredients[index];
      const name = ing && ing.name ? `"${ing.name}"` : 'this ingredient';
      if (!(await confirm(`Remove ${name} from formulation?`, { title: 'Remove Ingredient', confirmLabel: 'Remove', variant: 'danger' }))) return;
      setIngredients(ingredients.filter((_, i) => i !== index));
    }
  };

  const handleIngredientChange = (index, field, value) => {
    const newIngs = [...ingredients];
    newIngs[index][field] = value;

    const categoryIngredients = (state.ingredients || []).filter(i => (i.Category || 'herbicide') === activeCategory);

    // Auto-fill unit if ingredient is selected or matched in library
    if (field === 'name') {
      const selectedLibIng = findIngredientInLibrary(value, categoryIngredients);
      if (selectedLibIng) {
        const baseUnit = String(selectedLibIng.Unit || selectedLibIng.unit || '').toLowerCase().trim();
        if (baseUnit === 'l' || baseUnit === 'litre' || baseUnit === 'litres' || baseUnit === 'liter' || baseUnit === 'liters' || baseUnit === 'ml' || baseUnit === 'millilitre' || baseUnit === 'millilitres') {
          newIngs[index].unit = newIngs[index].unit || 'ml';
        } else if (baseUnit === 'kg' || baseUnit === 'kilogram' || baseUnit === 'kilograms' || baseUnit === 'g' || baseUnit === 'gm' || baseUnit === 'gram' || baseUnit === 'grams') {
          newIngs[index].unit = newIngs[index].unit || 'gm';
        } else {
          newIngs[index].unit = newIngs[index].unit || selectedLibIng.Unit || selectedLibIng.unit || 'ml';
        }
      } else if (!newIngs[index].unit) {
        newIngs[index].unit = 'ml';
      }
    }
    setIngredients(newIngs);
  };

  // Estimate cost based on ingredient library
  const calculateEstimatedCost = () => {
    const categoryIngredients = (state.ingredients || []).filter(i => (i.Category || 'herbicide') === activeCategory);
    return calculateFormulationCost(ingredients, categoryIngredients);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot modify or save formulations.', type: 'error' });
      return;
    }
    const cleanIngs = ingredients.filter(i => i.name.trim() !== '');
    if (cleanIngs.length === 0) {
      toastService.show({ msg: 'At least one ingredient is required', type: 'error' });
      return;
    }

    // Flag duplicate recipe to prevent redundant field trials
    if (duplicateFormMatch) {
      const proceed = await confirm(
        `⚠️ DUPLICATE FORMULA DETECTED!\n\nThis recipe has the EXACT same ingredients and quantities as existing formula "${duplicateFormMatch.Name}" (${duplicateFormMatch.Code || 'No Code'}).\n\nSaving exact duplicates leads to redundant, wasted field trials.\n\nDo you want to proceed anyway with duplicate recipe?`,
        { title: 'Duplicate Formula Detected', confirmLabel: 'Proceed Anyway' }
      );
      if (!proceed) return;
    }

    // Use a numeric timestamp string so sort always works correctly
    const nowISO = new Date().toISOString();

    const activeCategory = state.activeCategory || 'herbicide';
    const payload = {
      ...(editingForm || {}),
      ID: editingForm ? editingForm.ID : Date.now().toString(),
      Category: activeCategory,
      Name: name,
      Code: code.trim(),
      Notes: notes,
      IngredientsJSON: JSON.stringify(cleanIngs),
      EstimatedCost: calculateEstimatedCost(),
      // Keep original CreatedAt when editing; set fresh ISO string for new/duplicate
      CreatedAt: editingForm ? editingForm.CreatedAt : nowISO,
      ...dynamicFields,
    };

    // Category validation before saving
    try {
      const operation = editingForm ? 'updateFormulation' : 'addFormulation';
      await validateCategoryDataOperation(operation, payload, getAppState);
    } catch (validationError) {
      if (validationError.validationError) {
        const { showCategoryValidationToast } = await import('../components/CategoryValidationAlert.jsx');
        showCategoryValidationToast(validationError);
        return; // Stop the save operation
      }
      console.warn('Validation check failed:', validationError);
    }

    const prevForms = state.formulations || [];
    let newForms = [...prevForms];
    if (editingForm) {
      // Replace in-place, then re-sort will handle position
      newForms = newForms.map(f => f.ID === payload.ID ? payload : f);
    } else {
      // ✅ Prepend so the new item is immediately at the top
      newForms = [payload, ...newForms];
    }
    updateState({ formulations: newForms });
    setIsModalOpen(false);

    try {
      if (editingForm) {
        await updateFormulation(payload, getAppState);
        toastService.show({ msg: 'Formulation updated successfully', type: 'success' });
      } else {
        await addFormulation(payload, getAppState);
        toastService.show({ msg: 'Formulation saved', type: 'success' });
      }
    } catch (err) {
      // Roll back optimistic state on failure
      updateState({ formulations: prevForms });
      if (err.validationError) {
        const { showCategoryValidationToast } = await import('../components/CategoryValidationAlert.jsx');
        showCategoryValidationToast(err);
      } else {
        toastService.show({ msg: 'Failed to save formulation', type: 'error' });
      }
    }
  };

  const handleDelete = async (id) => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot delete formulations.', type: 'error' });
      return;
    }
    if (!(await confirm('Delete this formulation?', { title: 'Delete Formulation', confirmLabel: 'Delete', variant: 'danger' }))) return;

    const targetForm = (state.formulations || []).find(f => f.ID === id);
    if (targetForm) {
      await moveToTrash({
        entityType: 'formulation',
        category: targetForm.Category || activeCategory,
        record: targetForm,
        deletedBy: user?.Username || user?.email || '',
      }).catch(() => {});
    }
    const newForms = state.formulations.filter(f => f.ID !== id);
    updateState({ formulations: newForms });

    try {
      await deleteFormulation({ ID: id }, getAppState);
      toastService.show({ msg: 'Formulation moved to Trash', type: 'success' });
    } catch {
      toastService.show({ msg: 'Failed to delete formulation', type: 'error' });
    }
  };

  // Helper to get a comparable timestamp from various date formats
  const getTimestamp = (dateValue) => {
    if (!dateValue) return 0;
    // Firestore Timestamp object { seconds, nanoseconds }
    if (typeof dateValue === 'object' && dateValue.seconds) {
      return dateValue.seconds * 1000;
    }
    // ISO string or numeric string (Date.now().toString())
    const parsed = new Date(dateValue).getTime();
    return isNaN(parsed) ? 0 : parsed;
  };

  // Pre-calculate trial performance metrics and duplicate recipes for each formulation
  const formulationsWithStats = useMemo(() => {
    const activeCatLower = String(activeCategory || 'herbicide').toLowerCase();
    const rawForms = (rawFormulations || []).filter(
      f => String(f.Category || 'herbicide').toLowerCase() === activeCatLower
    );

    const categoryIngredients = (rawIngredients || []).filter(i => (i.Category || 'herbicide') === activeCategory);
    const duplicateLookup = detectAllDuplicateFormulations(rawForms, activeCategory);

    return rawForms.map(form => {
      const stats = getFormulationTrialStats(form, rawTrials, rawProjects, activeCategory);
      const parsedIngs = safeJsonParse(form.IngredientsJSON, []);
      const synergy = analyzeFormulationSynergy(parsedIngs, form.Category || activeCategory);
      const costDetails = getFormulationCostDetails(parsedIngs, categoryIngredients);
      const costVal = costDetails.totalCost > 0 ? costDetails.totalCost : parseFloat(form.EstimatedCost || 0);
      let unitLabel = '';
      if (costDetails.totalVolumeL > 0) {
        unitLabel = costDetails.totalVolumeL === 1 ? '/ L' : `/ ${costDetails.totalVolumeL >= 1 ? costDetails.totalVolumeL.toFixed(1) + 'L' : (costDetails.totalVolumeL * 1000).toFixed(0) + 'ml'}`;
      } else if (costDetails.totalWeightKg > 0) {
        unitLabel = costDetails.totalWeightKg === 1 ? '/ kg' : `/ ${costDetails.totalWeightKg >= 1 ? costDetails.totalWeightKg.toFixed(1) + 'kg' : (costDetails.totalWeightKg * 1000).toFixed(0) + 'gm'}`;
      }
      const formDuplicates = duplicateLookup.get(String(form.ID || form.id)) || [];

      return {
        ...form,
        _stats: stats,
        _synergy: synergy,
        _trialsCount: stats.total,
        _stdCount: stats.microplotCount,
        _largeCount: stats.fieldCount,
        _avgScore: stats.avgEfficacy,
        _costVal: costVal,
        _unitLabel: unitLabel,
        _costDetails: costDetails,
        _parsedIngs: parsedIngs,
        _duplicates: formDuplicates
      };
    });
  }, [rawFormulations, rawTrials, rawProjects, rawIngredients, activeCategory]);

  const handleCleanupUnusedDuplicates = async () => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot delete formulations.', type: 'error' });
      return;
    }

    // Group duplicate clusters and keep the best/most-tested/oldest primary copy in each cluster
    const keptIds = new Set();
    const toDelete = [];

    const sortedCandidates = [...formulationsWithStats].sort((a, b) => {
      const tDiff = (b._trialsCount || 0) - (a._trialsCount || 0);
      if (tDiff !== 0) return tDiff;
      const aCopy = /\(copy\)/i.test(a.Name || '') ? 1 : 0;
      const bCopy = /\(copy\)/i.test(b.Name || '') ? 1 : 0;
      if (aCopy !== bCopy) return aCopy - bCopy;
      return String(a.ID).localeCompare(String(b.ID));
    });

    sortedCandidates.forEach(form => {
      if (!form._duplicates || form._duplicates.length === 0) return;
      const anyPeerKept = form._duplicates.some(d => keptIds.has(String(d.ID || d.id)));
      if (!anyPeerKept) {
        keptIds.add(String(form.ID));
      } else if ((form._trialsCount || 0) === 0 && isOwnData(form)) {
        toDelete.push(form);
      }
    });

    if (toDelete.length === 0) {
      toastService.show({ msg: 'No unused duplicate formulations owned by you can be safely removed.', type: 'info' });
      return;
    }

    if (!(await confirm(`Remove ${toDelete.length} unused duplicate formulation(s)? Original formulas and any formula with linked trials will be preserved.`, { title: 'Remove Unused Duplicates', confirmLabel: 'Remove Duplicates', variant: 'danger' }))) {
      return;
    }

    const deleteIdSet = new Set(toDelete.map(f => String(f.ID)));
    updateState({ formulations: (state.formulations || []).filter(f => !deleteIdSet.has(String(f.ID))) });
    setPerformanceFilter('all');
    toastService.show({ msg: `Cleaning up ${toDelete.length} unused duplicate(s)...`, type: 'success' });

    for (const form of toDelete) {
      await moveToTrash({
        entityType: 'formulation',
        category: form.Category || activeCategory,
        record: form,
        deletedBy: user?.Username || user?.email || '',
      }).catch(() => {});
      await deleteFormulation({ ID: form.ID }, getAppState).catch((err) => logger.warn('[Formulations] Failed to delete duplicate:', form.ID, err?.message || err));
    }
  };

  const sortedFormulations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const isPos = activeCategory === 'nutrition' || activeCategory === 'biostimulant';
    const highEffThreshold = isPos ? 15 : 90;
    const scoreMap = q ? new Map() : null;
    let list = formulationsWithStats.filter(f => {
      if (!q) return true;
      const score = getFormulationSearchScore(f, q);
      if (score > 0) {
        scoreMap.set(f, score);
        return true;
      }
      return false;
    });

    // Performance quick filters
    if (performanceFilter === 'high-kill') {
      list = list.filter(f => (f._stats?.avgEfficacy ?? 0) >= highEffThreshold);
    } else if (performanceFilter === 'long-control') {
      list = list.filter(f => (f._stats?.avgCtrlDays ?? 0) >= 10);
    } else if (performanceFilter === 'broad-spectrum') {
      list = list.filter(f => (f._stats?.targetCount ?? 0) >= 2);
    } else if (performanceFilter === 'duplicates') {
      list = list.filter(f => f._duplicates && f._duplicates.length > 0);
    } else if (performanceFilter === 'organic') {
      list = list.filter(f => f._synergy?.isOrganicBio);
    } else if (performanceFilter === 'untested') {
      list = list.filter(f => (f._trialsCount || 0) === 0);
    }

    list.sort((a, b) => {
      if (scoreMap) {
        const relDiff = (scoreMap.get(b) || 0) - (scoreMap.get(a) || 0);
        if (relDiff !== 0) return relDiff;
      }
      if (sortBy === 'best') {
        const scoreA = a._stats?.agronomicScore ?? -1;
        const scoreB = b._stats?.agronomicScore ?? -1;
        if (scoreB !== scoreA) return scoreB - scoreA;
        const ctrlA = a._stats?.avgCtrlDays ?? -1;
        const ctrlB = b._stats?.avgCtrlDays ?? -1;
        if (ctrlB !== ctrlA) return ctrlB - ctrlA;
        return (b._stats?.avgEfficacy ?? -1) - (a._stats?.avgEfficacy ?? -1);
      }
      if (sortBy === 'control-days') {
        const ctrlA = a._stats?.avgCtrlDays ?? -1;
        const ctrlB = b._stats?.avgCtrlDays ?? -1;
        if (ctrlB !== ctrlA) return ctrlB - ctrlA;
        return (b._stats?.avgEfficacy ?? -1) - (a._stats?.avgEfficacy ?? -1);
      }
      if (sortBy === 'efficacy' || sortBy === 'kill-rate') {
        const scoreA = a._stats?.avgEfficacy ?? -1;
        const scoreB = b._stats?.avgEfficacy ?? -1;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return (b._stats?.avgCtrlDays ?? -1) - (a._stats?.avgCtrlDays ?? -1);
      }
      if (sortBy === 'spectrum') {
        const specA = a._stats?.targetCount ?? 0;
        const specB = b._stats?.targetCount ?? 0;
        if (specB !== specA) return specB - specA;
        return (b._stats?.agronomicScore ?? -1) - (a._stats?.agronomicScore ?? -1);
      }
      if (sortBy === 'trials') {
        return (b._trialsCount || 0) - (a._trialsCount || 0);
      }
      if (sortBy === 'cost') {
        return (a._costVal || 0) - (b._costVal || 0);
      }
      // 'newest' default (falls back to numeric timestamp ID when CreatedAt is absent from Sheets)
      const getFormTs = (f) => {
        const ts = getTimestamp(f.CreatedAt || f._createdAt);
        if (ts > 0) return ts;
        const idStr = String(f.ID || '');
        if (/^\d{10,15}$/.test(idStr)) return Number(idStr);
        const m = idStr.match(/(\d{10,13})/);
        return m ? Number(m[1]) : 0;
      };
      return getFormTs(b) - getFormTs(a);
    });

    return list;
  }, [formulationsWithStats, searchTerm, sortBy, performanceFilter, activeCategory]);

  // Single-pass filter counts & KPI metrics
  const filterCounts = useMemo(() => {
    const isPos = activeCategory === 'nutrition' || activeCategory === 'biostimulant';
    const highEffThreshold = isPos ? 15 : 90;
    let highKill = 0, longControl = 0, broadSpectrum = 0, organic = 0, duplicates = 0, tested = 0, untested = 0;
    formulationsWithStats.forEach(f => {
      if ((f._trialsCount || 0) > 0) tested++;
      else untested++;
      if ((f._stats?.avgEfficacy ?? 0) >= highEffThreshold) highKill++;
      if ((f._stats?.avgCtrlDays ?? 0) >= 10) longControl++;
      if ((f._stats?.targetCount ?? 0) >= 2) broadSpectrum++;
      if (f._synergy?.isOrganicBio) organic++;
      if (f._duplicates?.length > 0) duplicates++;
    });
    return { highKill, longControl, broadSpectrum, organic, duplicates, tested, untested };
  }, [formulationsWithStats, activeCategory]);

  useEffect(() => {
    queueMicrotask(() => setDisplayLimit(36));
  }, [searchTerm, sortBy, performanceFilter, activeCategory, viewMode]);

  // Reset category-scoped selections, filters, and open modals when switching categories
  const prevCatRef = useRef(activeCategory);
  useEffect(() => {
    if (prevCatRef.current === activeCategory) return;
    prevCatRef.current = activeCategory;
    setSelectedForCompare(new Set());
    setPerformanceFilter('all');
    setSearchTerm('');
    setHighlightFormId(null);
    setIsModalOpen(false);
    setEditingForm(null);
    setQuickPeekForm(null);
    setViewingLinkedTrialsForm(null);
    setIsCompareModalOpen(false);
    setIsGeneratorModalOpen(false);
  }, [activeCategory]);

  const visibleFormulations = useMemo(() => {
    return sortedFormulations.slice(0, displayLimit);
  }, [sortedFormulations, displayLimit]);

  const formulationsToCompare = useMemo(() => {
    return (state.formulations || []).filter(f => (f.Category || 'herbicide') === activeCategory && selectedForCompare.has(f.ID));
  }, [state.formulations, selectedForCompare, activeCategory]);

  const handleAskAIForFormulation = (form) => {
    const prompt = `Please evaluate the agronomic performance and recipe of formula "${form.Name}" in the ${activeCategory} category. How does it compare against other formulas in our trials, what is its optimal dosage, and how can we upgrade its ingredients for superior efficacy?`;
    navigate('/ai-assistant', { state: { prefilledPrompt: prompt } });
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden">
      <TopBar title="Formulations" onMenuClick={onMenuClick} />

      {/* Return to AI Assistant Sticky Top Banner */}
      {isFromAi && (
        <div className="bg-gradient-to-r from-purple-900 via-slate-900 to-indigo-950 text-white px-4 py-2.5 flex items-center justify-between shadow-md border-b border-purple-500/30 z-30 shrink-0 animate-fade-in">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-purple-500/20 border border-purple-400/40 flex items-center justify-center text-purple-400 shrink-0">
              <Sparkles className="w-3.5 h-3.5" />
            </div>
            <div className="truncate">
              <span className="text-xs font-bold text-purple-300">Viewing from AI Assistant: </span>
              <span className="text-xs text-white font-bold truncate">
                {quickPeekForm ? `${quickPeekForm.Name} (${quickPeekForm.Code || quickPeekForm.ID})` : 'Formulation Dossier'}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const retId = location.state?.returnSessionId || sessionStorage.getItem('last_ai_session_id');
                if (retId) updateState({ currentAiChatSessionId: retId });
                sessionStorage.setItem('return_to_ai_assistant', 'true');
                navigate('/ai-assistant');
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-xl text-xs font-black transition shadow-sm active:scale-95 cursor-pointer"
            >
              <span>⬅ Return to AI Chat</span>
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
        {/* Compact Mobile Formulations Header */}
        <div className="sm:hidden -mx-4 -mt-4 mb-3 px-3.5 pt-3 pb-2 flex items-center justify-between border-b border-slate-200/80 bg-white/80 backdrop-blur-xs">
          <div>
            <div className="flex items-center gap-1.5">
              <h1 className="text-base font-bold text-slate-800 tracking-tight">
                Formulations
              </h1>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                {formulationsWithStats.length}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-0.5">
              <span className="text-[#154734] font-semibold">
                {formulationsWithStats.filter(f => (f._stats?.avgEfficacy || 0) >= (activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? 15 : 90)).length}{' '}
                {activeCategory === 'nutrition' || activeCategory === 'biostimulant'
                  ? 'Top Vigor'
                  : activeCategory === 'fungicide'
                  ? 'High Control'
                  : activeCategory === 'pesticide'
                  ? 'High Mort.'
                  : 'High Kill'}
              </span>
              <span>•</span>
              <span>
                {formulationsWithStats.filter(f => (f._stats?.avgCtrlDays || 0) >= 10).length}{' '}
                {activeCategory === 'nutrition' || activeCategory === 'biostimulant'
                  ? 'Sustained'
                  : activeCategory === 'fungicide'
                  ? 'Protective'
                  : activeCategory === 'pesticide'
                  ? 'Persistent'
                  : 'Residual'}
              </span>
            </div>
          </div>
          {!isViewer && (
            <button
              onClick={() => handleOpenModal()}
              className="px-3 py-1.5 bg-[#154734] hover:bg-[#0e3525] text-white rounded-xl text-xs font-semibold shadow-xs flex items-center gap-1 active:scale-95 transition touch-manipulation"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New</span>
            </button>
          )}
        </div>

        {/* Desktop / Tablet Formulation Hub Hero Header */}
        <div className="hidden sm:block relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-[#0e3525] p-6 text-white shadow-md border border-slate-700/60">
          <div className="absolute -right-12 -top-12 w-64 h-64 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute right-1/4 -bottom-12 w-48 h-48 bg-teal-500/10 rounded-full blur-2xl pointer-events-none" />

          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wide uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                  <FlaskConical className="w-3 h-3" /> Formulation & Recipe Engine
                </span>
                <span className="text-xs text-slate-400 capitalize">• {activeCategory} R&D</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white flex items-center gap-2.5">
                Active Formulations
                <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-white/10 text-slate-200">
                  {formulationsWithStats.length} Total
                </span>
              </h1>
              <p className="text-slate-300 text-xs sm:text-sm mt-1 max-w-2xl leading-relaxed">
                Precision active ingredient blends, HRAC/FRAC/IRAC mode-of-action tracking, and live field trial efficacy analysis.
              </p>
            </div>

            {/* Quick KPI stats strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
              <div className="bg-white/5 backdrop-blur-xs rounded-xl p-3 border border-white/10 flex flex-col">
                <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wider">Catalog</span>
                <span className="text-lg font-bold text-white mt-0.5">{formulationsWithStats.length}</span>
                <span className="text-[10px] text-slate-400">{filterCounts.tested} field-tested</span>
              </div>
              <div className="bg-emerald-500/10 backdrop-blur-xs rounded-xl p-3 border border-emerald-500/20 flex flex-col">
                <span className="text-[10px] font-medium text-emerald-300 uppercase tracking-wider flex items-center gap-1">
                  {activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? '🌿 Top Vigor' : activeCategory === 'fungicide' ? '🛡️ High DCE' : activeCategory === 'pesticide' ? '⚡ High Mort.' : '⚡ High Kill'}
                </span>
                <span className="text-lg font-bold text-emerald-400 mt-0.5">
                  {filterCounts.highKill}
                </span>
                <span className="text-[10px] text-emerald-300/70">
                  {activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? '≥15% boost' : '≥90% efficacy'}
                </span>
              </div>
              <div className="bg-amber-500/10 backdrop-blur-xs rounded-xl p-3 border border-amber-500/20 flex flex-col">
                <span className="text-[10px] font-medium text-amber-300 uppercase tracking-wider flex items-center gap-1">
                  {activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? '📅 Monitored' : activeCategory === 'fungicide' ? '🛡️ Protection' : activeCategory === 'pesticide' ? '⏳ Suppression' : '⏳ Residual'}
                </span>
                <span className="text-lg font-bold text-amber-400 mt-0.5">
                  {filterCounts.longControl}
                </span>
                <span className="text-[10px] text-amber-300/70">
                  {activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? '≥10d tracked' : '≥10d control'}
                </span>
              </div>
              <div className="bg-teal-500/10 backdrop-blur-xs rounded-xl p-3 border border-teal-500/20 flex flex-col">
                <span className="text-[10px] font-medium text-teal-300 uppercase tracking-wider flex items-center gap-1">
                  🍃 Bio / Org
                </span>
                <span className="text-lg font-bold text-teal-400 mt-0.5">
                  {filterCounts.organic}
                </span>
                <span className="text-[10px] text-teal-300/70">Bio-friendly</span>
              </div>
            </div>
          </div>
        </div>

        {/* Search, Sort, View Modes and Action Controls */}
        <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3 bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs">
          {/* Search bar */}
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search by formulation name, code, or ingredient..."
              className="w-full pl-9 pr-8 py-2 text-xs border border-slate-200 rounded-xl bg-slate-50/50 hover:bg-white focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 outline-none transition"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap justify-between lg:justify-end">
            {/* Sort Dropdown */}
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-700">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={sortBy}
                onChange={e => setSortBy(e.target.value)}
                className="bg-transparent font-semibold outline-none cursor-pointer text-slate-800 text-xs"
              >
                <option value="best">
                  {activeCategory === 'nutrition' || activeCategory === 'biostimulant' 
                    ? 'Sort: Best (Top Vigor & Yield) 🏆' 
                    : activeCategory === 'fungicide' 
                    ? 'Sort: Best (Long Protection & High DCE) 🏆' 
                    : activeCategory === 'pesticide' 
                    ? 'Sort: Best (Long Suppression & High Kill) 🏆' 
                    : 'Sort: Best (Long Control & High Kill) 🏆'}
                </option>
                <option value="control-days">
                  {activeCategory === 'nutrition' || activeCategory === 'biostimulant' 
                    ? 'Sort: Longest Monitoring Duration ⏳' 
                    : activeCategory === 'fungicide' 
                    ? 'Sort: Longest Protection Window ⏳' 
                    : activeCategory === 'pesticide' 
                    ? 'Sort: Longest Suppression Window ⏳' 
                    : 'Sort: Longest Control Days ⏳'}
                </option>
                <option value="efficacy">
                  {activeCategory === 'nutrition' || activeCategory === 'biostimulant' 
                    ? 'Sort: Highest Vigor Boost ⚡' 
                    : activeCategory === 'fungicide' 
                    ? 'Sort: Highest Disease Control ⚡' 
                    : activeCategory === 'pesticide' 
                    ? 'Sort: Highest Mortality ⚡' 
                    : 'Sort: Highest Kill Rate ⚡'}
                </option>
                <option value="spectrum">Sort: Broadest Spectrum 🎯</option>
                <option value="trials">Sort: Most Field Tested 🔬</option>
                <option value="cost">Sort: Lowest Cost 💰</option>
                <option value="newest">Sort: Newest First 📅</option>
              </select>
            </div>

            {/* View Switcher: Grid / Compact / Table */}
            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 shadow-2xs">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`p-1.5 rounded-lg transition text-xs flex items-center gap-1 ${
                  viewMode === 'grid'
                    ? 'bg-white text-emerald-700 shadow-xs font-bold'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
                title="Rich Cards Grid"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span className="hidden sm:inline text-[11px]">Cards</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('compact')}
                className={`p-1.5 rounded-lg transition text-xs flex items-center gap-1 ${
                  viewMode === 'compact'
                    ? 'bg-white text-emerald-700 shadow-xs font-bold'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
                title="Compact Density"
              >
                <List className="w-3.5 h-3.5" />
                <span className="hidden sm:inline text-[11px]">Compact</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`p-1.5 rounded-lg transition text-xs flex items-center gap-1 ${
                  viewMode === 'table'
                    ? 'bg-white text-emerald-700 shadow-xs font-bold'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
                title="Scientific Table View"
              >
                <Table className="w-3.5 h-3.5" />
                <span className="hidden sm:inline text-[11px]">Table</span>
              </button>
            </div>

            {/* Compare Button */}
            {selectedForCompare.size > 0 && (
              <button
                onClick={() => setIsCompareModalOpen(true)}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs flex items-center gap-1.5 text-xs font-bold transition active:scale-95"
              >
                <Scale className="w-3.5 h-3.5" /> Compare ({selectedForCompare.size})
              </button>
            )}

            {/* AI Generator CTA */}
            {!isViewer && (
              <button
                onClick={() => setIsGeneratorModalOpen(true)}
                className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white shadow-xs flex items-center gap-1.5 text-xs font-bold transition active:scale-95"
              >
                <Wand2 className="w-3.5 h-3.5" /> AI Recipe
              </button>
            )}

            {/* New Formula CTA */}
            {!isViewer && (
              <button
                onClick={() => handleOpenModal()}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs flex items-center gap-1.5 text-xs font-bold transition active:scale-95"
              >
                <Plus className="w-3.5 h-3.5" /> New Formula
              </button>
            )}
          </div>
        </div>

        {/* Quick Agronomic Performance Filter Chips */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs">
          <button
            type="button"
            onClick={() => setPerformanceFilter('all')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition shrink-0 flex items-center gap-1.5 shadow-2xs ${
              performanceFilter === 'all'
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span>All Formulas</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              performanceFilter === 'all' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
            }`}>
              {formulationsWithStats.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPerformanceFilter('high-kill')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition shrink-0 flex items-center gap-1.5 shadow-2xs ${
              performanceFilter === 'high-kill'
                ? 'bg-emerald-600 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700'
            }`}
          >
            <span>
              {activeCategory === 'nutrition' || activeCategory === 'biostimulant'
                ? '🌿 Top Vigor (15%+)'
                : activeCategory === 'fungicide'
                ? '🛡️ High Control (90%+)'
                : activeCategory === 'pesticide'
                ? '⚡ High Mortality (90%+)'
                : '⚡ High Kill Rate (90%+)'}
            </span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              performanceFilter === 'high-kill' ? 'bg-white/20 text-white' : 'bg-emerald-50 text-emerald-700'
            }`}>
              {filterCounts.highKill}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPerformanceFilter('long-control')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition shrink-0 flex items-center gap-1.5 shadow-2xs ${
              performanceFilter === 'long-control'
                ? 'bg-amber-600 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-amber-50 hover:text-amber-700'
            }`}
          >
            <span>
              {activeCategory === 'nutrition' || activeCategory === 'biostimulant'
                ? '📅 Monitored (10d+)'
                : activeCategory === 'fungicide'
                ? '🛡️ Long Protection (10d+)'
                : activeCategory === 'pesticide'
                ? '⏳ Long Suppression (10d+)'
                : '⏳ Long Residual (10d+)'}
            </span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              performanceFilter === 'long-control' ? 'bg-white/20 text-white' : 'bg-amber-50 text-amber-700'
            }`}>
              {filterCounts.longControl}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPerformanceFilter('broad-spectrum')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition shrink-0 flex items-center gap-1.5 shadow-2xs ${
              performanceFilter === 'broad-spectrum'
                ? 'bg-teal-600 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-teal-50 hover:text-teal-700'
            }`}
          >
            <span>
              {activeCategory === 'herbicide' ? '🌿 Broad Spectrum (2+ Weeds)' :
               activeCategory === 'fungicide' ? '🛡️ Broad Spectrum (2+ Diseases)' :
               activeCategory === 'pesticide' ? '🐛 Broad Spectrum (2+ Pests)' :
               '🌱 Broad Spectrum (2+ Targets)'}
            </span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              performanceFilter === 'broad-spectrum' ? 'bg-white/20 text-white' : 'bg-teal-50 text-teal-700'
            }`}>
              {filterCounts.broadSpectrum}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPerformanceFilter('organic')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition shrink-0 flex items-center gap-1.5 shadow-2xs ${
              performanceFilter === 'organic'
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50'
            }`}
          >
            <span>🍃 Organic / Bio</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              performanceFilter === 'organic' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'
            }`}>
              {filterCounts.organic}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPerformanceFilter('untested')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition shrink-0 flex items-center gap-1.5 shadow-2xs ${
              performanceFilter === 'untested'
                ? 'bg-slate-700 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span>🧪 Untested</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
              performanceFilter === 'untested' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
            }`}>
              {filterCounts.untested}
            </span>
          </button>
          {filterCounts.duplicates > 0 && (
            <>
              <button
                type="button"
                onClick={() => setPerformanceFilter('duplicates')}
                className={`px-3 py-1.5 rounded-xl font-semibold transition shrink-0 flex items-center gap-1.5 shadow-2xs ${
                  performanceFilter === 'duplicates'
                    ? 'bg-amber-600 text-white'
                    : 'bg-white border border-amber-300 text-amber-800 hover:bg-amber-50'
                }`}
              >
                <span>⚠️ Duplicate Recipes</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                  performanceFilter === 'duplicates' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
                }`}>
                  {filterCounts.duplicates}
                </span>
              </button>
              {!isViewer && performanceFilter === 'duplicates' && (
                <button
                  type="button"
                  onClick={handleCleanupUnusedDuplicates}
                  className="px-3 py-1.5 rounded-xl font-bold transition shrink-0 flex items-center gap-1.5 bg-rose-600 hover:bg-rose-700 text-white shadow-xs"
                  title="Remove unused duplicate copies while keeping original and trial-linked formulas"
                >
                  <span>🧹 Clean Up Unused Duplicates</span>
                </button>
              )}
            </>
          )}
        </div>

        {/* Content Views: Grid, Compact, or Scientific Table */}
        {sortedFormulations.length === 0 ? (
          <div className="py-16 text-center bg-white rounded-2xl border border-dashed border-slate-200 shadow-2xs">
            <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto mb-3 text-slate-400">
              <FlaskConical className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-bold text-slate-800">No Formulations Found</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              No recipes match your current search and filter criteria. Try clearing filters or create a new formulation.
            </p>
            {!isViewer && (
              <button
                type="button"
                onClick={() => handleOpenModal()}
                className="mt-4 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" /> Create New Formulation
              </button>
            )}
          </div>
        ) : viewMode === 'table' ? (
          <FormulationTableView
            formulations={sortedFormulations}
            selectedForCompare={selectedForCompare}
            onToggleCompare={toggleCompareSelection}
            onQuickPeek={setQuickPeekForm}
            onViewLinkedTrials={setViewingLinkedTrialsForm}
            onLaunchTrial={handleLaunchTrial}
            onAiOptimize={handleAskAIForFormulation}
            onExportDossier={handleExportDossier}
            onEdit={handleOpenModal}
            onDuplicate={(f) => handleOpenModal(f, true)}
            onShare={handleOpenShareModal}
            onDelete={handleDelete}
            CURRENCY_SYMBOL={CURRENCY_SYMBOL}
            isViewer={isViewer}
            isAdmin={isAdmin}
            isOwnData={isOwnData}
          />
        ) : viewMode === 'compact' ? (
          <div className="space-y-4">
          {visibleFormulations.length > 40 ? (
            <VirtualizedList
              items={visibleFormulations}
              itemHeight={220}
              overscan={4}
              style={{ height: '72vh' }}
              className="pr-1"
              renderItem={(form) => {
                const ownUid = user?.uid || user?.ID || user?.id;
                const isOwn = isOwnData(form);
                const isShared = !!(form.CreatedBy && form.CreatedBy !== ownUid);
                const isSharedEdit = Array.isArray(form.SharedWithEdit) && form.SharedWithEdit.includes(ownUid);
                const isSelectedForCompare = selectedForCompare.has(form.ID);
                return (
                  <div className="pb-4">
                    <FormulationCompactCard
                      key={form.ID}
                      form={form}
                      isOwn={isOwn}
                      isShared={isShared}
                      isSharedEdit={isSharedEdit}
                      isAdmin={isAdmin}
                      isViewer={isViewer}
                      CURRENCY_SYMBOL={CURRENCY_SYMBOL}
                      isSelectedForCompare={isSelectedForCompare}
                      isHighlighted={highlightFormId === form.ID}
                      onQuickPeek={() => setQuickPeekForm(form)}
                      onToggleCompare={toggleCompareSelection}
                      onViewLinkedTrials={() => setViewingLinkedTrialsForm(form)}
                      onLaunchTrial={() => handleLaunchTrial(form)}
                      onAiOptimize={() => handleAskAIForFormulation(form)}
                      onExportDossier={() => handleExportDossier(form)}
                      onEdit={() => handleOpenModal(form)}
                      onDuplicate={() => handleOpenModal(form, true)}
                      onShare={(e) => handleOpenShareModal(e, form)}
                      onDelete={() => handleDelete(form.ID)}
                    />
                  </div>
                );
              }}
            />
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {visibleFormulations.map(form => {
              const ownUid = user?.uid || user?.ID || user?.id;
              const isOwn = isOwnData(form);
              const isShared = !!(form.CreatedBy && form.CreatedBy !== ownUid);
              const isSharedEdit = Array.isArray(form.SharedWithEdit) && form.SharedWithEdit.includes(ownUid);
              const isSelectedForCompare = selectedForCompare.has(form.ID);

              return (
                <FormulationCompactCard
                  key={form.ID}
                  form={form}
                  isOwn={isOwn}
                  isShared={isShared}
                  isSharedEdit={isSharedEdit}
                  isAdmin={isAdmin}
                  isViewer={isViewer}
                  CURRENCY_SYMBOL={CURRENCY_SYMBOL}
                  isSelectedForCompare={isSelectedForCompare}
                  isHighlighted={highlightFormId === form.ID}
                  onQuickPeek={() => setQuickPeekForm(form)}
                  onToggleCompare={toggleCompareSelection}
                  onViewLinkedTrials={() => setViewingLinkedTrialsForm(form)}
                  onLaunchTrial={() => handleLaunchTrial(form)}
                  onAiOptimize={() => handleAskAIForFormulation(form)}
                  onExportDossier={() => handleExportDossier(form)}
                  onEdit={() => handleOpenModal(form)}
                  onDuplicate={() => handleOpenModal(form, true)}
                  onShare={(e) => handleOpenShareModal(e, form)}
                  onDelete={() => handleDelete(form.ID)}
                />
              );
            })}
          </div>
          )}
          {sortedFormulations.length > displayLimit && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setDisplayLimit(prev => prev + 36)}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-sm transition"
              >
                Show More Formulations ({sortedFormulations.length - displayLimit} remaining)
              </button>
            </div>
          )}
          </div>
        ) : (
          <div className="space-y-4">
          {visibleFormulations.length > 40 ? (
            <VirtualizedList
              items={visibleFormulations}
              itemHeight={340}
              overscan={4}
              style={{ height: '72vh' }}
              className="pr-1"
              renderItem={(form) => {
                const ownUid = user?.uid || user?.ID || user?.id;
                const isOwn = isOwnData(form);
                const isShared = !!(form.CreatedBy && form.CreatedBy !== ownUid);
                const isSharedEdit = Array.isArray(form.SharedWithEdit) && form.SharedWithEdit.includes(ownUid);
                const isSelectedForCompare = selectedForCompare.has(form.ID);
                return (
                  <div className="pb-5">
                    <FormulationCard
                      key={form.ID}
                      form={form}
                      isOwn={isOwn}
                      isShared={isShared}
                      isSharedEdit={isSharedEdit}
                      isAdmin={isAdmin}
                      isViewer={isViewer}
                      CURRENCY_SYMBOL={CURRENCY_SYMBOL}
                      isSelectedForCompare={isSelectedForCompare}
                      isHighlighted={highlightFormId === form.ID}
                      onQuickPeek={() => setQuickPeekForm(form)}
                      onToggleCompare={toggleCompareSelection}
                      onViewLinkedTrials={() => setViewingLinkedTrialsForm(form)}
                      onLaunchTrial={() => handleLaunchTrial(form)}
                      onAiOptimize={() => handleAskAIForFormulation(form)}
                      onExportDossier={() => handleExportDossier(form)}
                      onEdit={() => handleOpenModal(form)}
                      onDuplicate={() => handleOpenModal(form, true)}
                      onShare={(e) => handleOpenShareModal(e, form)}
                      onDelete={() => handleDelete(form.ID)}
                    />
                  </div>
                );
              }}
            />
          ) : (
          <div className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 transition-all duration-200 ${selectedForCompare.size >= 1 ? 'pb-32 sm:pb-20' : 'pb-20 sm:pb-10'}`}>
            {visibleFormulations.map(form => {
              const ownUid = user?.uid || user?.ID || user?.id;
              const isOwn = isOwnData(form);
              const isShared = !!(form.CreatedBy && form.CreatedBy !== ownUid);
              const isSharedEdit = Array.isArray(form.SharedWithEdit) && form.SharedWithEdit.includes(ownUid);
              const isSelectedForCompare = selectedForCompare.has(form.ID);

              return (
                <FormulationCard
                  key={form.ID}
                  form={form}
                  isOwn={isOwn}
                  isShared={isShared}
                  isSharedEdit={isSharedEdit}
                  isAdmin={isAdmin}
                  isViewer={isViewer}
                  CURRENCY_SYMBOL={CURRENCY_SYMBOL}
                  isSelectedForCompare={isSelectedForCompare}
                  isHighlighted={highlightFormId === form.ID}
                  onQuickPeek={() => setQuickPeekForm(form)}
                  onToggleCompare={toggleCompareSelection}
                  onViewLinkedTrials={() => setViewingLinkedTrialsForm(form)}
                  onLaunchTrial={() => handleLaunchTrial(form)}
                  onAiOptimize={() => handleAskAIForFormulation(form)}
                  onExportDossier={() => handleExportDossier(form)}
                  onEdit={() => handleOpenModal(form)}
                  onDuplicate={() => handleOpenModal(form, true)}
                  onShare={(e) => handleOpenShareModal(e, form)}
                  onDelete={() => handleDelete(form.ID)}
                />
              );
            })}
          </div>
          )}
          {sortedFormulations.length > displayLimit && (
            <div className="flex justify-center pb-12">
              <button
                type="button"
                onClick={() => setDisplayLimit(prev => prev + 36)}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-sm transition"
              >
                Show More Formulations ({sortedFormulations.length - displayLimit} remaining)
              </button>
            </div>
          )}
          </div>
        )}


        {/* Floating Bottom Comparison Dock (Elevated above mobile BottomNav) */}
        {selectedForCompare.size >= 1 && (
          <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,8px))] md:bottom-5 left-1/2 -translate-x-1/2 z-[55] w-[calc(100vw-24px)] sm:w-auto max-w-lg bg-slate-900/95 backdrop-blur-md text-white px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl shadow-2xl border border-slate-700 flex items-center justify-between gap-3 animate-slide-up select-none">
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-xs font-bold tracking-wide truncate">
                {selectedForCompare.size} of 4 Selected
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsCompareModalOpen(true)}
                className="px-3.5 py-1.5 bg-[#154734] hover:bg-[#0e3525] border border-emerald-400/40 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 active:scale-95 touch-manipulation"
              >
                <Scale className="w-3.5 h-3.5" /> 
                <span>Compare</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedForCompare(new Set())}
                className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition active:scale-95 touch-manipulation"
                title="Clear selection"
              >
                Clear
              </button>
            </div>
          </div>
        )}
      </div>

      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingForm ? 'Edit Formulation' : 'New Formulation'}
        headerActions={
          <button
            type="submit"
            form="formulation-modal-form"
            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow-xs transition"
            title="Save Formulation"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
        }
        footer={
          <div className="flex items-center justify-between w-full gap-3">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="px-4 py-2 text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl font-semibold text-sm transition shadow-2xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="formulation-modal-form"
              className="btn-primary px-5 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 shadow-md hover:shadow-lg transition active:scale-95"
            >
              <Check className="w-4 h-4" />
              <span>{editingForm ? 'Save Changes' : 'Create Formulation'}</span>
            </button>
          </div>
        }
      >
        <form id="formulation-modal-form" onSubmit={handleSave} className="space-y-6">
          {/* Live Duplicate Warning Banner */}
          {duplicateFormMatch && (
            <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 flex items-start gap-2.5 animate-in fade-in">
              <span className="text-lg shrink-0">⚠️</span>
              <div className="text-xs space-y-1">
                <p className="font-extrabold text-amber-950">
                  DUPLICATE FORMULA DETECTED!
                </p>
                <p className="text-slate-700">
                  This recipe has the exact same ingredients and quantities as existing formula{' '}
                  <strong className="text-slate-900">"{duplicateFormMatch.Name}"</strong>{' '}
                  ({duplicateFormMatch.Code || 'No Code'}).
                </p>
                <p className="text-[11px] text-amber-800 font-semibold">
                  💡 Hint: To avoid redundant, wasteful trials, adjust quantities/actives or launch a new trial under the existing formulation instead.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-sm font-semibold text-slate-700 mb-1">Formulation Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none"
                placeholder="e.g., Trial Mix A"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Code <span className="text-xs font-normal text-slate-400">(optional)</span></label>
              <input
                type="text"
                value={code}
                onChange={e => setCode(e.target.value)}
                className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none font-mono text-sm"
                placeholder="e.g., F-01"
              />
            </div>
          </div>

          {(() => {
            const catConfig = getCategoryConfig(activeCategory);
            return catConfig.formulationFields?.map(field => (
              <div key={field.key}>
                <label className="block text-sm font-semibold text-slate-700 mb-1">{field.label}</label>
                {field.type === 'select' ? (
                  <select
                    value={dynamicFields[field.key] || ''}
                    onChange={e => setDynamicFields(p => ({ ...p, [field.key]: e.target.value }))}
                    className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none bg-white text-sm"
                  >
                    <option value="">-- Choose {field.label} --</option>
                    {field.options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                  </select>
                ) : (
                  <input
                    type={field.type}
                    value={dynamicFields[field.key] || ''}
                    onChange={e => setDynamicFields(p => ({ ...p, [field.key]: e.target.value }))}
                    className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none text-sm"
                    placeholder={field.placeholder || ''}
                  />
                )}
              </div>
            ));
          })()}

          <div>
            <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2 mb-2.5">
              <div>
                <label className="block text-sm font-bold text-slate-800">Recipe Ingredients</label>
                <span className="text-xs text-slate-500">Specify active components, quantities, and units</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenQuickAddIngredient('', null)}
                  className="text-xs font-bold text-purple-700 hover:text-purple-800 bg-purple-50 hover:bg-purple-100 border border-purple-200/80 px-2.5 py-1.5 rounded-lg flex items-center gap-1 transition"
                  title="Add a new ingredient and its unit price directly into the ingredients library"
                >
                  <Plus className="w-3.5 h-3.5" />
                  + New Ingredient
                </button>
                <button
                  type="button"
                  onClick={handleAddIngredientRow}
                  className="text-xs font-bold text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/80 px-2.5 py-1.5 rounded-lg flex items-center gap-1 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Row
                </button>
              </div>
            </div>

            <div className="space-y-3 p-0.5 pr-1">
              {ingredients.map((ing, index) => {
                const cleanName = (ing.name || '').trim();
                const categoryIngredients = (state.ingredients || []).filter(i => (i.Category || 'herbicide') === activeCategory);
                const matchedLib = cleanName ? findIngredientInLibrary(cleanName, categoryIngredients) : null;
                const libCost = matchedLib ? parseIngredientCost(matchedLib) : 0;
                const libUnit = matchedLib ? (matchedLib.Unit || matchedLib.unit || 'L') : '';
                const rawQty = parseFloat(ing.quantity);
                const hasValidQty = !isNaN(rawQty) && rawQty > 0;
                const effectiveUnit = (ing.unit || libUnit || 'ml').trim();
                const qtyInBase = hasValidQty && matchedLib ? convertQuantityToBase(rawQty, effectiveUnit, libUnit) : 0;
                const lineCost = libCost * qtyInBase;

                return (
                  <div key={index} className="bg-slate-50/90 hover:bg-slate-50 p-3 rounded-xl border border-slate-200/90 shadow-2xs space-y-2.5 transition-all">
                    {/* Row 1: Item Identifier + Full-Width Ingredient Name Input + Remove Button */}
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold flex items-center justify-center shrink-0">
                        {index + 1}
                      </span>
                      <div className="flex-1 min-w-0">
                        <input
                          type="text"
                          list="ingredient-lib-list"
                          required
                          value={ing.name}
                          onChange={e => handleIngredientChange(index, 'name', e.target.value)}
                          className="w-full px-3 py-2 text-sm font-semibold border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none bg-white text-slate-800 placeholder-slate-400 transition"
                          placeholder={
                            activeCategory === 'fungicide' ? 'Ingredient name (e.g. Azoxystrobin, Copper)' :
                            activeCategory === 'pesticide' ? 'Ingredient name (e.g. Neem oil, Spinosad)' :
                            activeCategory === 'nutrition' ? 'Ingredient name (e.g. NPK, Chelated Zinc)' :
                            activeCategory === 'biostimulant' ? 'Ingredient name (e.g. Seaweed extract, Humic acid)' :
                            'Ingredient name (e.g. Glyphosate, Pelargonic acid)'
                          }
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveIngredientRow(index)}
                        disabled={ingredients.length === 1}
                        className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg disabled:opacity-20 shrink-0 transition"
                        title="Remove ingredient"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Row 2: Quantity & Unit in a clean responsive grid */}
                    <div className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-5 sm:col-span-4">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">Quantity</span>
                        <input
                          type="number"
                          step="any"
                          required
                          value={ing.quantity}
                          onChange={e => handleIngredientChange(index, 'quantity', e.target.value)}
                          className="w-full px-3 py-1.5 text-sm font-mono border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 outline-none bg-white font-semibold text-slate-800"
                          placeholder="0.00"
                        />
                      </div>
                      <div className="col-span-4 sm:col-span-3">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">Unit</span>
                        <input
                          type="text"
                          list="unit-options-list"
                          required
                          value={ing.unit}
                          onChange={e => handleIngredientChange(index, 'unit', e.target.value)}
                          className="w-full px-3 py-1.5 text-sm font-mono border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 outline-none bg-white font-semibold text-slate-800"
                          placeholder="ml / L"
                        />
                      </div>
                      <div className="col-span-3 sm:col-span-5 self-end pb-0.5">
                        <div className="flex items-center gap-1 flex-wrap">
                          {['ml', 'L', 'gm', 'kg'].map(u => (
                            <button
                              key={u}
                              type="button"
                              onClick={() => handleIngredientChange(index, 'unit', u)}
                              className={`px-1.5 py-1 text-[10px] font-bold rounded border transition leading-none ${
                                (ing.unit || '').toLowerCase() === u.toLowerCase()
                                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {u}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Row 3: Price and Library Status Strip */}
                    <div className="pt-1.5 border-t border-slate-200/60 flex items-center justify-between text-xs px-0.5">
                      {cleanName ? (
                        matchedLib ? (
                          libCost > 0 ? (
                            <div className="flex items-center gap-2 flex-wrap w-full justify-between">
                              <span className="text-emerald-700 font-medium inline-flex items-center gap-1.5 text-xs">
                                <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse" />
                                <span>Library: <strong>{CURRENCY_SYMBOL}{libCost.toFixed(2)} / {libUnit.toUpperCase()}</strong></span>
                                {matchedLib.Name && matchedLib.Name.toLowerCase() !== cleanName.toLowerCase() && (
                                  <span className="text-slate-400 text-[10px]">({matchedLib.Name})</span>
                                )}
                              </span>
                              {hasValidQty && (
                                <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full text-xs font-bold border border-emerald-200">
                                  Line Cost: {CURRENCY_SYMBOL}{lineCost.toFixed(2)}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="flex items-center justify-between w-full gap-2 flex-wrap">
                              <span className="text-amber-700 font-medium text-xs flex items-center gap-1">
                                <span>⚠️</span> Price missing in library
                              </span>
                              <button
                                type="button"
                                onClick={() => handleOpenQuickAddIngredient(cleanName, index)}
                                className="text-xs text-purple-700 hover:text-purple-800 font-bold bg-purple-50 hover:bg-purple-100 border border-purple-200 px-2 py-1 rounded-lg transition"
                              >
                                + Set Price ({CURRENCY_SYMBOL})
                              </button>
                            </div>
                          )
                        ) : (
                          <div className="flex items-center justify-between w-full gap-2 flex-wrap">
                            <span className="text-amber-700 font-medium text-xs">
                              Not in ingredients library
                            </span>
                            <button
                              type="button"
                              onClick={() => handleOpenQuickAddIngredient(cleanName, index)}
                              className="font-bold text-purple-700 hover:text-purple-800 bg-purple-50 hover:bg-purple-100 border border-purple-200 px-2.5 py-1 rounded-lg text-xs transition inline-flex items-center gap-1"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Save to Library & Set Price
                            </button>
                          </div>
                        )
                      ) : (
                        <span className="text-slate-400 italic text-[11px]">Type or choose ingredient name from library dropdown</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <datalist id="ingredient-lib-list">
              {(state.ingredients || []).filter(i => (i.Category || 'herbicide') === activeCategory).map(i => <option key={i.ID} value={i.Name} />)}
            </datalist>
            <datalist id="unit-options-list">
              <option value="ml" />
              <option value="L" />
              <option value="gm" />
              <option value="kg" />
              <option value="mg" />
            </datalist>
          </div>

          {/* Real-time Estimated Cost Breakdown Strip */}
          {(() => {
            const categoryIngredients = (state.ingredients || []).filter(
              (ing) => (ing.Category || 'herbicide').toLowerCase() === (activeCategory || 'herbicide').toLowerCase()
            );
            const costDetails = getFormulationCostDetails(ingredients, categoryIngredients);
            const hasUnpriced = costDetails.unpricedIngredients.length > 0;
            return (
              <div className="space-y-1.5">
                <div className="bg-emerald-50 p-3.5 rounded-xl border border-emerald-200/80 flex justify-between items-center">
                  <div>
                    <span className="text-sm font-bold text-emerald-900 block">Est. Recipe Cost:</span>
                    <span className="text-[11px] text-emerald-700">
                      {costDetails.totalVolumeL > 0 ? (
                        <>Total recipe batch: {costDetails.totalVolumeL >= 1 ? `${costDetails.totalVolumeL.toFixed(3)} L` : `${(costDetails.totalVolumeL * 1000).toFixed(1)} ml`}{costDetails.totalVolumeL !== 1 ? ` • (Rate: ${CURRENCY_SYMBOL}${costDetails.costPerUnit.toFixed(2)} / L)` : ''}</>
                      ) : costDetails.totalWeightKg > 0 ? (
                        <>Total recipe batch: {costDetails.totalWeightKg >= 1 ? `${costDetails.totalWeightKg.toFixed(3)} kg` : `${(costDetails.totalWeightKg * 1000).toFixed(1)} gm`}{costDetails.totalWeightKg !== 1 ? ` • (Rate: ${CURRENCY_SYMBOL}${costDetails.costPerUnit.toFixed(2)} / kg)` : ''}</>
                      ) : (
                        <>Total recipe cost</>
                      )}
                      {' • '}{costDetails.pricedCount} of {costDetails.totalCount} ingredients priced
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-extrabold text-emerald-700 text-2xl">
                      {CURRENCY_SYMBOL}{costDetails.totalCost.toFixed(2)}
                    </span>
                  </div>
                </div>

                {hasUnpriced && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200/80 rounded-xl text-xs text-amber-900 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="flex-1">
                      <span className="font-bold">Unpriced ingredients: </span>
                      <span className="text-amber-800">
                        {costDetails.unpricedIngredients.map((u, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              const rowIndex = ingredients.findIndex(i => (i.name || '').trim().toLowerCase() === u.name.toLowerCase());
                              handleOpenQuickAddIngredient(u.name, rowIndex >= 0 ? rowIndex : null);
                            }}
                            className="inline-flex items-center underline font-semibold text-amber-900 hover:text-amber-700 mr-2"
                            title="Click to add price to library"
                          >
                            {u.name} (+ add price)
                          </button>
                        ))}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">Notes (Optional)</label>
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none"
              placeholder="Preparation instructions, mixing order..."
              rows={3}
            />
          </div>
        </form>
      </Modal>

      {/* Quick Add Ingredient to Library Modal */}
      <Modal
        isOpen={isQuickAddIngOpen}
        onClose={() => setIsQuickAddIngOpen(false)}
        title="Add New Ingredient to Library"
        footer={
          <div className="flex items-center justify-between w-full gap-2">
            <button
              type="button"
              onClick={() => setIsQuickAddIngOpen(false)}
              className="px-4 py-2 text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl text-sm font-medium transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="quick-add-ingredient-form"
              disabled={isSavingQuickIng}
              className="px-5 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-sm font-bold shadow-xs transition active:scale-95 disabled:opacity-50 flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              {isSavingQuickIng ? 'Saving to Library...' : 'Save & Link to Recipe'}
            </button>
          </div>
        }
      >
        <form id="quick-add-ingredient-form" onSubmit={handleSaveQuickIngredient} className="space-y-4">
          <div className="p-3 bg-purple-50/70 border border-purple-200/80 rounded-xl text-xs text-purple-900 leading-relaxed">
            ✨ <strong>Quick Ingredient Creator:</strong> This ingredient and its unit price will be permanently saved to your <strong>{activeCategory}</strong> library and will automatically calculate recipe costs for all formulations.
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              Ingredient Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={quickIngName}
              onChange={e => setQuickIngName(e.target.value)}
              className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-purple-500 outline-none text-sm bg-white"
              placeholder="e.g. Acetic acid, Capric Acid, Citronella oil"
              autoFocus
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                Unit Price ({CURRENCY_SYMBOL}) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                step="any"
                min="0"
                required
                value={quickIngCost}
                onChange={e => setQuickIngCost(e.target.value)}
                className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-purple-500 outline-none text-sm bg-white font-mono"
                placeholder="e.g. 825.00"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                Base Unit <span className="text-red-500">*</span>
              </label>
              <select
                value={quickIngUnit}
                onChange={e => setQuickIngUnit(e.target.value)}
                className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-purple-500 outline-none bg-white text-sm"
              >
                <option value="L">L (Per Litre)</option>
                <option value="kg">kg (Per Kilogram)</option>
                <option value="ml">ml (Per Millilitre)</option>
                <option value="gm">gm (Per Gram)</option>
              </select>
            </div>
          </div>
        </form>
      </Modal>

      {/* AI Recipe Generator Modal */}

      <AppSharingModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        initialSharedWith={sharingFormulation?.SharedWith || []}
        initialSharedWithEdit={sharingFormulation?.SharedWithEdit || []}
        onSave={handleSaveSharing}
      />

      {viewingLinkedTrialsForm && (
        <LinkedTrialsModal
          isOpen={!!viewingLinkedTrialsForm}
          onClose={() => setViewingLinkedTrialsForm(null)}
          formulation={viewingLinkedTrialsForm}
          allTrials={state.trials}
          allProjects={state.projects}
          allIngredients={state.ingredients}
          activeCategory={activeCategory}
        />
      )}

      {/* Head-to-Head Formulation Benchmark Comparison Modal */}
      <FormulationComparisonModal
        isOpen={isCompareModalOpen}
        onClose={() => setIsCompareModalOpen(false)}
        formulations={formulationsToCompare}
        allTrials={state.trials}
        allProjects={state.projects}
        ingredientsList={state.ingredients}
        activeCategory={activeCategory}
        onLaunchTrial={handleLaunchTrial}
      />

      {/* In-Tab AI Recipe Generator Wizard Modal */}
      <AiFormulaGeneratorModal
        isOpen={isGeneratorModalOpen}
        onClose={() => setIsGeneratorModalOpen(false)}
        activeCategory={activeCategory}
        libraryIngredients={state.ingredients}
        allTrials={state.trials}
      />

      {/* Exact Formula Quick-Peek Modal */}
      <FormulationQuickPeekModal
        isOpen={!!quickPeekForm}
        onClose={() => setQuickPeekForm(null)}
        formulation={quickPeekForm}
        allTrials={state.trials}
        ingredientsList={state.ingredients}
        activeCategory={activeCategory}
        onApplyTrialFilter={(name) => navigate('/trials', { state: { searchFilter: name } })}
        onEdit={quickPeekForm && !isViewer && (isOwnData(quickPeekForm) || hasSharedEdit(quickPeekForm)) ? (f) => {
          setQuickPeekForm(null);
          handleOpenModal(f);
        } : undefined}
        onDeleteDuplicate={(f) => handleDelete(f.ID)}
      />
    </div>
  );
}
