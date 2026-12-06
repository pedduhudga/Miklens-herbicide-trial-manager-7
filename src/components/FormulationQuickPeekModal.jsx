import React, { useMemo } from 'react';
import { X, FlaskConical, ExternalLink, Filter, Layers, DollarSign, Trophy, ArrowRight, Edit, AlertTriangle, ShieldAlert, Sparkles, Droplets, Info } from 'lucide-react';
import { safeJsonParse } from '../utils/helpers.js';
import { calculateFormulationCost, getFormulationCostDetails, findIngredientInLibrary, parseIngredientCost, convertQuantityToBase } from '../utils/costUtils.js';
import { getCategoryConfig } from '../utils/categoryConfig.js';
import { analyzeFormulationSynergy } from '../utils/hracSynergy.js';
import { getFormulationTrialStats } from '../utils/formulationTrialUtils.js';
import { useNavigate } from 'react-router-dom';

export default function FormulationQuickPeekModal({
  isOpen,
  onClose,
  formulation,
  allTrials = [],
  ingredientsList = [],
  activeCategory = 'herbicide',
  onApplyTrialFilter,
  onEdit,
  onDeleteDuplicate
}) {
  const navigate = useNavigate();
  const config = getCategoryConfig(activeCategory);

  const stats = useMemo(() => {
    if (!formulation) return { totalTrials: 0, winRate: 0, avgEff: null, cost: 0, unitLabel: '', ings: [] };

    const trialStats = getFormulationTrialStats(formulation, allTrials, [], activeCategory);
    const ings = safeJsonParse(formulation.IngredientsJSON, []);
    const costDetails = getFormulationCostDetails(ings, ingredientsList);
    const cost = costDetails.totalCost > 0 ? costDetails.totalCost : parseFloat(formulation.EstimatedCost || 0);
    let unitLabel = '';
    if (costDetails.totalVolumeL > 0) {
      unitLabel = costDetails.totalVolumeL === 1 ? '/ L' : `/ ${costDetails.totalVolumeL >= 1 ? costDetails.totalVolumeL.toFixed(1) + 'L' : (costDetails.totalVolumeL * 1000).toFixed(0) + 'ml'}`;
    } else if (costDetails.totalWeightKg > 0) {
      unitLabel = costDetails.totalWeightKg === 1 ? '/ kg' : `/ ${costDetails.totalWeightKg >= 1 ? costDetails.totalWeightKg.toFixed(1) + 'kg' : (costDetails.totalWeightKg * 1000).toFixed(0) + 'gm'}`;
    }

    return {
      totalTrials: trialStats.total,
      winRate: trialStats.winRate,
      avgEff: trialStats.avgEfficacy,
      cost,
      unitLabel,
      ings
    };
  }, [formulation, allTrials, ingredientsList, activeCategory]);

  const synergy = useMemo(() => {
    return analyzeFormulationSynergy(stats.ings, formulation?.Category || 'herbicide');
  }, [stats.ings, formulation?.Category]);

  if (!isOpen || !formulation) return null;

  const isAlreadyInFormulations = typeof window !== 'undefined' && window.location.hash.includes('/formulations');

  const handleGoToFormulations = () => {
    onClose();
    if (!isAlreadyInFormulations) {
      navigate(`/formulations?focus=${encodeURIComponent(formulation.ID || formulation.Code || formulation.Name)}`);
    }
  };

  const handleFilterTrials = () => {
    onClose();
    if (onApplyTrialFilter) {
      onApplyTrialFilter(formulation.Name || formulation.Code || formulation.ID);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-fade-in">
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md my-auto flex flex-col overflow-hidden">
        
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <FlaskConical className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 text-sm">{formulation.Name}</h3>
              <p className="text-[11px] font-mono text-slate-500">{formulation.Code || 'Formula'}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200 transition">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          
          {/* Quick KPIs */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-2 bg-slate-50 rounded-xl border border-slate-100">
              <div className="text-[10px] uppercase font-bold text-slate-400">Win Rate</div>
              <div className="text-sm font-extrabold text-slate-800">{stats.winRate}%</div>
            </div>
            <div className="p-2 bg-slate-50 rounded-xl border border-slate-100">
              <div className="text-[10px] uppercase font-bold text-slate-400">Mean Efficacy</div>
              <div className="text-sm font-extrabold text-slate-800">{stats.avgEff !== null ? stats.avgEff + '%' : '—'}</div>
            </div>
            <div className="p-2 bg-slate-50 rounded-xl border border-slate-100">
              <div className="text-[10px] uppercase font-bold text-slate-400">Recipe Cost</div>
              <div className="text-sm font-extrabold text-emerald-700">
                ₹{stats.cost.toFixed(2)}{' '}
                <span className="text-[10px] text-slate-400 font-normal">{stats.unitLabel}</span>
              </div>
            </div>
          </div>

          {/* Recipe Ingredients */}
          <div>
            <div className="font-bold text-slate-700 mb-2 flex items-center justify-between">
              <span>Recipe Active Ingredients</span>
              <span className="text-[10px] text-slate-400">{stats.ings.length} items</span>
            </div>
            <div className="bg-slate-50 rounded-xl border border-slate-100 divide-y divide-slate-100 overflow-hidden">
              {stats.ings.length > 0 ? (
                stats.ings.map((ing, i) => {
                  const act = (synergy.activeIngredients || []).find(a => a.name.toLowerCase() === (ing.name || '').toLowerCase());
                  const libItem = findIngredientInLibrary(ing.name, ingredientsList);
                  const libCost = libItem ? parseIngredientCost(libItem) : 0;
                  const libUnit = libItem ? (libItem.Unit || libItem.unit || 'L') : '';
                  const rawQty = parseFloat(ing.quantity ?? ing.qty ?? 0);
                  const hasValidQty = !isNaN(rawQty) && rawQty > 0;
                  const effectiveUnit = (ing.unit || libUnit || 'ml').trim();
                  const qtyInBase = hasValidQty && libItem ? convertQuantityToBase(rawQty, effectiveUnit, libUnit) : 0;
                  const lineCost = libCost * qtyInBase;

                  return (
                    <div key={i} className="px-3 py-2 flex justify-between items-center text-xs">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium text-slate-700">{ing.name}</span>
                          {act && act.hracGroup !== 'Unknown' && (
                            <span className="text-[10px] font-mono px-1.5 py-0.2 bg-purple-100 text-purple-700 font-bold rounded" title={act.targetSite}>
                              {act.committee || 'HRAC'} {act.hracGroup}
                            </span>
                          )}
                          {libCost > 0 && (
                            <span className="text-[10px] font-medium text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                              ₹{libCost.toFixed(2)}/{libUnit.toUpperCase()}
                            </span>
                          )}
                          {lineCost > 0 && (
                            <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded">
                              Line: ₹{lineCost.toFixed(2)}
                            </span>
                          )}
                        </div>
                        {act && act.chemicalFamily && (
                          <div className="text-[10px] text-slate-400">{act.chemicalFamily} • {act.systemicity}</div>
                        )}
                      </div>
                      <span className="font-mono font-bold text-slate-600 bg-white px-2 py-0.5 rounded border border-slate-200/60 shrink-0">
                        {ing.quantity ?? ing.qty} {ing.unit || 'ml'}
                      </span>
                    </div>
                  );
                })
              ) : (
                <div className="p-3 text-center text-slate-400">No ingredients specified</div>
              )}
            </div>
          </div>

          {/* Committee MOA & Synergy Engine Summary */}
          {synergy.uniqueGroups?.length > 0 && (
            <div className="p-3 bg-purple-50/50 border border-purple-100 rounded-xl space-y-1">
              <div className="flex items-center justify-between text-[11px] font-bold text-purple-900">
                <span className="flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                  {synergy.committee || 'MoA'} Resistance & Synergy Profile
                </span>
                <span className="text-[10px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded-full font-mono">
                  {synergy.uniqueGroups.length > 1 ? `${synergy.uniqueGroups.length}-Site Multi MOA` : 'Single Site'}
                </span>
              </div>
              <p className="text-[11px] text-purple-800 leading-snug">{synergy.moaSummary}</p>
            </div>
          )}

          {/* Antagonism Warning Banner */}
          {synergy.hasAntagonism && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1.5 animate-fade-in">
              <div className="flex items-center gap-1.5 text-rose-800 font-bold text-xs">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Agrochemical Antagonism Warning</span>
              </div>
              {synergy.antagonismWarnings.map((w, idx) => (
                <div key={idx} className="text-[11px] text-rose-700 leading-relaxed bg-white/70 p-2 rounded-lg border border-rose-100">
                  <span className="font-bold text-rose-900">{w.actives.join(' + ')}: </span>
                  {w.description}
                  <div className="mt-1 text-[10px] font-semibold text-emerald-800 bg-emerald-50/60 p-1.5 rounded border border-emerald-100">
                    💡 Tip: {w.recommendation}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Adjuvant Optimization */}
          {synergy.adjuvantRecommendations?.length > 0 && (
            <div className="p-3 bg-sky-50/60 border border-sky-100 rounded-xl space-y-1">
              <div className="flex items-center gap-1 text-[11px] font-bold text-sky-900">
                <Droplets className="w-3.5 h-3.5 text-sky-600" />
                <span>Adjuvant & Surfactant Optimizer</span>
              </div>
              <ul className="list-disc list-inside text-[11px] text-sky-800 space-y-1">
                {synergy.adjuvantRecommendations.map((rec, rIdx) => {
                  if (typeof rec === 'string') {
                    return <li key={rIdx}>{rec}</li>;
                  }
                  if (rec && typeof rec === 'object') {
                    const title = rec.title || rec.name || rec.type || 'Adjuvant Recommendation';
                    const text = rec.tip || rec.purpose || rec.benefit || rec.description || '';
                    return (
                      <li key={rIdx} className="leading-snug">
                        <strong className="font-semibold text-sky-950">{title}: </strong>
                        <span>{text}</span>
                      </li>
                    );
                  }
                  return null;
                })}
              </ul>
            </div>
          )}

          {Array.isArray(formulation._duplicates) && formulation._duplicates.length > 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-amber-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  Identical Recipe Found ({formulation._duplicates.length})
                </span>
                {onDeleteDuplicate && stats.totalTrials === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onDeleteDuplicate(formulation);
                    }}
                    className="px-2 py-0.5 rounded bg-rose-100 hover:bg-rose-200 text-rose-800 text-[10px] font-bold transition"
                  >
                    Remove This Unused Copy
                  </button>
                )}
              </div>
              <div className="space-y-1">
                {formulation._duplicates.map((dup, di) => (
                  <div key={di} className="text-[11px] bg-white/80 border border-amber-100 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 truncate">{dup.Name}</span>
                    {dup.Code && <span className="text-[10px] text-slate-500 font-mono shrink-0">{dup.Code}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {formulation.Notes && (
            <div className="p-3 bg-emerald-50/50 border border-emerald-100 rounded-xl text-slate-600 text-[11px] leading-relaxed">
              <span className="font-bold text-emerald-900">Notes: </span>
              {formulation.Notes}
            </div>
          )}

          {/* Direct CTA Buttons */}
          <div className="space-y-2 pt-2">
            {onEdit && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEdit(formulation);
                }}
                className="w-full py-2 px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl font-bold transition flex items-center justify-center gap-2 shadow-2xs"
              >
                <Edit className="w-3.5 h-3.5 text-emerald-700" />
                <span>Edit Full Recipe</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleFilterTrials}
              className="w-full py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold transition flex items-center justify-center gap-2"
            >
              <Filter className="w-3.5 h-3.5" />
              Filter Trials by this Formulation ({stats.totalTrials})
            </button>

            {!isAlreadyInFormulations && (
              <button
                type="button"
                onClick={handleGoToFormulations}
                className="w-full py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold transition flex items-center justify-center gap-2 shadow-xs"
              >
                <span>View in Formulations Hub</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

        </div>

      </div>
    </div>
  );
}
