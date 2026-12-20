// src/components/ai/ChatMessageMetaBar.jsx
// Memoized telemetry & source-toggle pill bar for AI Assistant messages.

import { memo } from 'react';
import { ChevronDown, Clock, ShieldCheck, Sparkles, Zap } from 'lucide-react';

const ChatMessageMetaBar = memo(function ChatMessageMetaBar({
  meta,
  isSourcesExpanded,
  onToggleSources,
}) {
  if (!meta) return null;

  return (
    <div className="mt-3 pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2 text-[10px] text-slate-400 font-mono not-prose">
      {meta.duration && (
        <span className="inline-flex items-center gap-1 bg-slate-50 px-2.5 py-0.5 rounded-full border border-slate-200/70">
          <Clock className="w-3 h-3 text-slate-400" /> {meta.duration}
        </span>
      )}
      {meta.provenance && (
        <span className="inline-flex items-center gap-1 bg-teal-50/90 text-teal-800 border border-teal-200/80 px-2.5 py-0.5 rounded-full font-semibold">
          Source: {meta.provenance}
        </span>
      )}
      {meta.routeLabel && (
        <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold border ${
          meta.route === 'function_call'
            ? 'bg-sky-50/90 text-sky-800 border-sky-200/80'
            : meta.route === 'fast_local'
            ? 'bg-emerald-50/90 text-emerald-800 border-emerald-200/80'
            : 'bg-slate-50 text-slate-700 border-slate-200/80'
        }`}>
          Route: {meta.routeLabel}
        </span>
      )}
      {meta.rag?.resolvedEntities?.formulation && (
        <span className="inline-flex items-center gap-1 bg-indigo-50/90 text-indigo-700 border border-indigo-200/80 px-2.5 py-0.5 rounded-full font-semibold">
          Locked: {meta.rag.resolvedEntities.formulation}
        </span>
      )}
      {meta.rag?.graphStats && meta.rag.graphStats.edgesTraversed > 0 && (
        <span
          className="inline-flex items-center gap-1 bg-purple-50/90 text-purple-700 border border-purple-200/80 px-2.5 py-0.5 rounded-full font-semibold"
          title="Client-side Knowledge Graph multi-hop traversal (0 API tokens)"
        >
          GraphRAG: {meta.rag.graphStats.edgesTraversed} hops
        </span>
      )}
      {meta.rag?.tokenMetrics && (
        <span
          className="inline-flex items-center gap-1 bg-slate-50 text-slate-600 border border-slate-200/80 px-2.5 py-0.5 rounded-full"
          title="Estimated context tokens after pruning unused chunks"
        >
          ~{meta.rag.tokenMetrics.tokenEstimate} tok{meta.rag.tokenMetrics.tokensSaved > 0 && meta.rag.tokenMetrics.savingsPct > 5 ? ` (-${meta.rag.tokenMetrics.savingsPct}% vs unpruned)` : ''}
        </span>
      )}
      {meta.rag && (
        <>
          <button
            type="button"
            onClick={onToggleSources}
            className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 hover:bg-emerald-100/80 border border-emerald-200/70 px-2.5 py-0.5 rounded-full font-semibold cursor-pointer transition active:scale-95"
            title="Click to inspect verified ground-truth sources retrieved for this answer"
          >
            <Sparkles className="w-2.5 h-2.5 text-emerald-500" />
            <span>Keyword + Concept Retrieval ({meta.rag.chunkCount} docs • {meta.rag.retrievalDuration}ms)</span>
            <ChevronDown className={`w-3 h-3 text-emerald-600 transition-transform ${isSourcesExpanded ? 'rotate-180' : ''}`} />
          </button>
          {meta.rag.faithfulness && (
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold text-[10px] border ${
                meta.rag.faithfulness.isFaithful
                  ? 'text-emerald-700 bg-emerald-50 border-emerald-200/80'
                  : 'text-amber-700 bg-amber-50 border-amber-200/80'
              }`}
              title={`Numeric claim check: ${meta.rag.faithfulness.verifiedClaimsCount}/${meta.rag.faithfulness.totalClaims || 0} numeric claims matched database records (${meta.rag.faithfulness.faithfulnessScore}%).`}
            >
              <ShieldCheck className="w-3 h-3 text-emerald-600" />
              <span>{meta.rag.faithfulness.auditBadge}</span>
            </span>
          )}
        </>
      )}
      {meta.compressionRatio > 0 && (
        <span className="inline-flex items-center gap-1 text-blue-700 bg-blue-50 border border-blue-200/60 px-2.5 py-0.5 rounded-full font-semibold">
          <Zap className="w-2.5 h-2.5 text-blue-500" /> Context -{meta.compressionRatio}%
        </span>
      )}
    </div>
  );
});

export default ChatMessageMetaBar;
