import { useState } from 'react';
import {
  ChevronDown, Copy, Check,
  FlaskConical, Sparkles, ShieldCheck,
  ArrowRight, Eye, Layers, Info, Target, PlusCircle,
} from 'lucide-react';

export function GroundTruthSourcesView({ sources = [], faithfulness = null, onAskPrompt, navigate, onOpenTrialQuickPeek }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState(null);
  const [showClaims, setShowClaims] = useState(false);

  const handleCopyCitation = (src) => {
    const citation = `[Ground-Truth Source: ${src.title}] ${src.preview}`;
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(citation).then(() => {
        setCopiedId(src.id);
        setTimeout(() => setCopiedId(null), 2000);
      });
    }
  };

  const filteredSources = sources.filter(s => {
    if (filter === 'trials' && !['trial_summary', 'trial_observations'].includes(s.chunkType)) return false;
    if (filter === 'formulas' && !['formulation_recipe', 'formulation_synergy', 'formulation_aggregate'].includes(s.chunkType)) return false;
    if (filter === 'matrices' && !['weed_efficacy_matrix', 'benchmark_leaderboard', 'crop_safety_matrix', 'weather_resilience_matrix'].includes(s.chunkType)) return false;
    if (filter === 'ingredients' && !['ingredient_profile', 'ingredient_inventory'].includes(s.chunkType)) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (s.title || '').toLowerCase().includes(q) || (s.preview || '').toLowerCase().includes(q);
    }
    return true;
  });

  const getBadgeInfo = (chunkType) => {
    switch (chunkType) {
      case 'weed_efficacy_matrix': return { label: '📊 Target Matrix', color: 'bg-emerald-900/60 text-emerald-300 border-emerald-500/30' };
      case 'formulation_aggregate': return { label: '📈 Meta-Analysis', color: 'bg-indigo-900/60 text-indigo-300 border-indigo-500/30' };
      case 'crop_safety_matrix': return { label: '🌾 Crop Safety', color: 'bg-amber-900/60 text-amber-300 border-amber-500/30' };
      case 'weather_resilience_matrix': return { label: '🌦️ Microclimate', color: 'bg-sky-900/60 text-sky-300 border-sky-500/30' };
      case 'trial_summary': return { label: '🔬 Plot Trial', color: 'bg-emerald-900/60 text-emerald-300 border-emerald-500/30' };
      case 'trial_observations': return { label: '📅 Timeline', color: 'bg-blue-900/60 text-blue-300 border-blue-500/30' };
      case 'formulation_recipe': return { label: '🧪 Recipe', color: 'bg-purple-900/60 text-purple-300 border-purple-500/30' };
      case 'formulation_synergy': return { label: '⚡ Synergy', color: 'bg-yellow-900/60 text-yellow-300 border-yellow-500/30' };
      case 'ingredient_profile': return { label: '🌿 Ingredient', color: 'bg-teal-900/60 text-teal-300 border-teal-500/30' };
      case 'benchmark_leaderboard': return { label: '🏆 Leaderboard', color: 'bg-amber-900/60 text-amber-300 border-amber-500/30' };
      default: return { label: '📄 Ground Truth', color: 'bg-slate-800 text-slate-300 border-slate-700' };
    }
  };

  return (
    <div className="mt-3 p-3.5 sm:p-4 rounded-2xl bg-slate-950 text-slate-200 border border-emerald-500/30 shadow-xl text-xs not-prose space-y-3">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div>
            <span className="font-extrabold text-white text-xs tracking-wide">
              Verified Ground-Truth Sources
            </span>
            <span className="ml-2 text-[10px] text-emerald-400 font-mono bg-emerald-950/80 px-2 py-0.5 rounded-full border border-emerald-500/30">
              {sources.length} Records Retrieved
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {faithfulness && (
            <button
              type="button"
              onClick={() => setShowClaims(prev => !prev)}
              className="text-[10px] font-bold text-emerald-300 font-mono bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-500/40 px-2.5 py-1 rounded-lg flex items-center gap-1.5 transition cursor-pointer"
              title="Click to view verified factual claims directly audited against database records"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Numeric claim check: {faithfulness.verifiedClaimsCount || 0}/{faithfulness.totalClaims || 0}</span>
              <ChevronDown className={`w-3 h-3 transition-transform ${showClaims ? 'rotate-180' : ''}`} />
            </button>
          )}
          <span className="text-[10px] text-slate-400 font-mono hidden sm:inline">Local IndexedDB Cache</span>
        </div>
      </div>

      {/* Self-RAG Verified Claims Inspector (Collapsible) */}
      {showClaims && faithfulness?.claims && (
        <div className="p-3 bg-slate-900/90 rounded-xl border border-emerald-500/30 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-bold text-emerald-400">
            <span>Audited Claims & Provenance Grounding:</span>
            <span>{faithfulness.verifiedClaimsCount || 0} / {faithfulness.totalClaims || faithfulness.claims.length} Claims Verified</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {faithfulness.claims.map((claim, cIdx) => (
              <span
                key={cIdx}
                className={`text-[10px] px-2 py-0.5 rounded-md font-mono flex items-center gap-1 border ${
                  claim.verified 
                    ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/30' 
                    : 'bg-amber-950/80 text-amber-300 border-amber-500/30'
                }`}
                title={claim.groundTruthSource ? `Verified in: ${claim.groundTruthSource}` : 'Unverified claim'}
              >
                {claim.verified ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <Info className="w-2.5 h-2.5 text-amber-400" />}
                <span>{claim.label || claim.rawText}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Filter Tabs & Quick Search */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {[
            { id: 'all', label: `All (${sources.length})` },
            { id: 'trials', label: '🔬 Trials' },
            { id: 'formulas', label: '🧪 Formulas & Recipes' },
            { id: 'matrices', label: '📊 Matrices & Benchmarks' },
            { id: 'ingredients', label: '🌿 Ingredients' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`text-[10px] px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                filter === tab.id
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold'
                  : 'text-slate-400 hover:text-white hover:bg-slate-900 border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[140px] flex-1 sm:flex-initial">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search retrieved sources..."
            className="w-full text-[11px] bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1 text-slate-200 placeholder-slate-500 outline-none focus:border-emerald-500/50"
          />
        </div>
      </div>

      {/* Sources List */}
      <div className="space-y-2 max-h-72 overflow-y-auto pr-1 custom-scrollbar">
        {filteredSources.map((src, sIdx) => {
          const badge = getBadgeInfo(src.chunkType);

          return (
            <div 
              key={sIdx} 
              className="p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-emerald-500/40 transition group space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-bold text-white text-[11px] truncate">
                    {src.title}
                  </span>
                </div>
                <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${badge.color}`}>
                  {badge.label}
                </span>
              </div>

              <p className="text-[11px] text-slate-300 leading-relaxed font-sans line-clamp-3">
                {src.preview}
              </p>

              {/* Action Toolbar */}
              <div className="flex items-center justify-between pt-1 border-t border-slate-800/80 text-[10px]">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onAskPrompt && onAskPrompt(`Explain scientific details for: ${src.title}`)}
                    className="flex items-center gap-1 text-emerald-400 hover:text-emerald-300 bg-emerald-950/60 hover:bg-emerald-900/60 border border-emerald-500/30 px-2 py-0.5 rounded-md font-semibold cursor-pointer transition active:scale-95"
                    title="Ask AI to analyze this source"
                  >
                    <ArrowRight className="w-2.5 h-2.5" />
                    <span>Inquire About This</span>
                  </button>

                  {src.entityType === 'trial' && src.entityId && (
                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenTrialQuickPeek) {
                          onOpenTrialQuickPeek(src.entityId);
                        } else if (navigate) {
                          navigate(`/trials?focus=${src.entityId}`);
                        }
                      }}
                      className="text-emerald-400 hover:text-emerald-300 hover:bg-slate-800 px-2 py-0.5 rounded-md transition cursor-pointer font-semibold flex items-center gap-1"
                      title="Inspect trial quick preview with photos"
                    >
                      <span>Quick Peek</span>
                      <Eye className="w-2.5 h-2.5" />
                    </button>
                  )}

                  {src.entityType === 'formulation' && (
                    <button
                      type="button"
                      onClick={() => navigate && navigate(`/formulations?focus=${encodeURIComponent(src.entityId || src.title)}`)}
                      className="text-slate-400 hover:text-white hover:bg-slate-800 px-2 py-0.5 rounded-md transition cursor-pointer"
                      title="Inspect formulation dossier"
                    >
                      View Formula ↗
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleCopyCitation(src)}
                  className="flex items-center gap-1 text-slate-400 hover:text-slate-200 transition cursor-pointer"
                  title="Copy citation to clipboard"
                >
                  {copiedId === src.id ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      <span className="text-emerald-400 font-bold">Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Cite</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}

        {filteredSources.length === 0 && (
          <div className="text-center py-6 text-slate-500 text-xs">
            No ground-truth sources match "{search}"
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Interactive Candidate Formula Card with 1-click Save to Formulations
 */
export function CandidateFormulaCard({ formula, onSave, isSaved, isViewer, onRefinePrompt }) {
  return (
    <div className="my-4 p-4 sm:p-5 bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950 text-white border border-emerald-500/30 rounded-2xl shadow-lg not-prose relative overflow-hidden">
      {/* Subtle background glow */}
      <div className="absolute -top-12 -right-12 w-36 h-36 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none" />

      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-3 relative z-10">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 rounded-full flex items-center gap-1">
              <FlaskConical className="w-3 h-3 text-emerald-400" /> Novel Candidate Formula
            </span>
            {formula.PredictedEfficacy && (
              <span className="text-[10px] font-bold px-2 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-full flex items-center gap-1">
                ⭐ Predicted Efficacy: {formula.PredictedEfficacy}
              </span>
            )}
          </div>
          <h4 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
            {formula.Name}
            {formula.Code && (
              <span className="font-mono text-xs font-semibold px-2 py-0.5 bg-slate-800/80 text-emerald-300 border border-slate-700 rounded-md">
                {formula.Code}
              </span>
            )}
          </h4>
          {formula.TargetSpecs && (
            <p className="text-xs text-slate-300 mt-1 flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span><strong className="text-white">Target Spectrum:</strong> {formula.TargetSpecs}</span>
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => onSave(formula)}
          disabled={isSaved || isViewer}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-md shrink-0 cursor-pointer ${
            isSaved
              ? 'bg-emerald-600 text-white cursor-default'
              : isViewer
              ? 'bg-slate-700 text-slate-400 cursor-not-allowed'
              : 'bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-extrabold active:scale-95'
          }`}
        >
          {isSaved ? (
            <>
              <Check className="w-4 h-4 text-white" /> Saved to Formulations
            </>
          ) : (
            <>
              <PlusCircle className="w-4 h-4" /> Save to Formulations
            </>
          )}
        </button>
      </div>

      {/* Ingredients Recipe Table */}
      {Array.isArray(formula.Ingredients) && formula.Ingredients.length > 0 && (
        <div className="bg-slate-900/80 rounded-xl border border-slate-700/80 overflow-hidden mb-3 relative z-10">
          <div className="px-3 py-1.5 bg-slate-800/80 text-[11px] font-bold text-emerald-300 flex justify-between items-center border-b border-slate-700/50">
            <span className="flex items-center gap-1">
              <Layers className="w-3 h-3 text-emerald-400" /> Proposed Recipe Ingredients
            </span>
            <span className="text-[10px] text-slate-400">{formula.Ingredients.length} Active Components</span>
          </div>
          <div className="divide-y divide-slate-800 text-xs">
            {formula.Ingredients.map((ing, i) => (
              <div key={i} className="px-3 py-2 flex justify-between items-center hover:bg-slate-800/40 transition">
                <span className="font-medium text-slate-200">{ing.name || ing.Name}</span>
                <span className="font-mono font-semibold text-emerald-300 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-500/30">
                  {ing.quantity ?? ing.qty ?? 0} {ing.unit || 'ml'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {formula.Rationale && (
        <div className="text-xs text-slate-300 bg-slate-900/60 p-3 rounded-xl border border-slate-700/60 leading-relaxed mb-3 relative z-10">
          <span className="font-bold text-emerald-400">Scientific Rationale: </span>
          {formula.Rationale}
        </div>
      )}

      {/* 1-Click Multi-Turn Refinement Action Pills */}
      {onRefinePrompt && (
        <div className="pt-2.5 border-t border-slate-700/60 flex flex-wrap items-center gap-1.5 relative z-10">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-emerald-400" /> Refine Recipe:
          </span>
          <button
            type="button"
            onClick={() => onRefinePrompt(`For candidate formula "${formula.Name}", please formulate a lower-cost commercial version reducing ₹/L cost while retaining high efficacy. Provide exact recipe in \`\`\`formula ... \`\`\`.`)}
            className="text-[11px] px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold rounded-lg border border-slate-700 transition cursor-pointer active:scale-95"
          >
            💸 Lower Cost
          </button>
          <button
            type="button"
            onClick={() => onRefinePrompt(`For candidate formula "${formula.Name}", please propose an organic / bio-rational equivalent using natural botanical or biological extracts. Provide exact recipe in \`\`\`formula ... \`\`\`.`)}
            className="text-[11px] px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold rounded-lg border border-slate-700 transition cursor-pointer active:scale-95"
          >
            🌿 Bio / Organic
          </button>
          <button
            type="button"
            onClick={() => onRefinePrompt(`For candidate formula "${formula.Name}", optimize the ingredients to maximize fast initial knockdown within 24-48 hours. Provide exact recipe in \`\`\`formula ... \`\`\`.`)}
            className="text-[11px] px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold rounded-lg border border-slate-700 transition cursor-pointer active:scale-95"
          >
            ⚡ Boost Knockdown
          </button>
          <button
            type="button"
            onClick={() => onRefinePrompt(`For candidate formula "${formula.Name}", adjust the recipe to improve crop safety, reduce phytotoxicity risk, and broaden target selectivity. Provide exact recipe in \`\`\`formula ... \`\`\`.`)}
            className="text-[11px] px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold rounded-lg border border-slate-700 transition cursor-pointer active:scale-95"
          >
            🛡️ Crop Safety
          </button>
        </div>
      )}
    </div>
  );
}

