// src/components/ai/ChatStreamingStatus.jsx
// Memoized live streaming bubble and thinking-phase indicator for AI Assistant.

import { memo } from 'react';
import { Sparkles } from 'lucide-react';
import { sanitizeAiContent } from '../../utils/sanitize.js';

const ChatStreamingStatus = memo(function ChatStreamingStatus({
  isLoading,
  streamingMessage,
  elapsedSeconds,
  thinkingPhase,
  thinkingPhases = [],
  instantLocalMode,
  accentHex = '#059669',
  accentLightHex = '#ECFDF5',
}) {
  if (!isLoading) return null;

  if (streamingMessage) {
    return (
      <div className="flex justify-start mb-6 max-w-4xl mx-auto w-full">
        <div className="w-full rounded-2xl rounded-tl-xs p-4 sm:p-5 bg-white border border-[#059669]/40 shadow-sm text-[#0F172A] text-sm">
          <div className="flex items-center gap-2 pb-2 mb-3 border-b border-slate-100">
            <div
              className="w-6 h-6 rounded-lg flex items-center justify-center font-bold text-xs animate-pulse"
              style={{ backgroundColor: accentLightHex, color: accentHex }}
            >
              <Sparkles className="w-3.5 h-3.5" />
            </div>
            <span className="font-bold text-xs text-slate-800">
              Miklens Agronomic AI
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-mono font-bold animate-pulse">
              Streaming Live ({elapsedSeconds}s)
            </span>
          </div>
          <div
            className="text-sm leading-relaxed max-w-full overflow-hidden"
            dangerouslySetInnerHTML={{
              __html: sanitizeAiContent(streamingMessage, {
                linkClass: 'font-semibold underline',
                linkStyle: `color: ${accentHex}`,
              }),
            }}
          />
          <span className="inline-block w-2 h-4 bg-emerald-500 animate-pulse ml-1 align-middle rounded-xs" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start items-start gap-3 my-4 max-w-4xl mx-auto w-full">
      <div className="w-8 h-8 rounded-xl bg-[#059669]/10 text-[#059669] flex items-center justify-center shrink-0">
        <Sparkles className="w-4 h-4 animate-spin" style={{ animationDuration: '3s' }} />
      </div>
      <div className="bg-white border border-[#E2E8F0] rounded-2xl rounded-tl-xs px-4 py-3 shadow-sm max-w-md">
        <div className="flex items-center gap-2 mb-1.5">
          <span className="text-base">{thinkingPhases[thinkingPhase]?.icon || '🔍'}</span>
          <span className="text-xs font-bold text-slate-800 animate-pulse">
            {thinkingPhases[thinkingPhase]?.label || 'Analyzing...'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 text-[10px] text-slate-400 font-mono">
          <span className="flex items-center gap-1 text-emerald-600 font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
            {instantLocalMode ? 'Instant Local RAG (0 API)' : 'Gemini + Keyword/Concept RAG'}
          </span>
          <span>{elapsedSeconds}s elapsed</span>
        </div>
      </div>
    </div>
  );
});

export default ChatStreamingStatus;
