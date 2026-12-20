// src/components/ai/ChatComposer.jsx
// Memoized Chat Input Composer isolated from streaming message list re-renders.

import { memo } from 'react';
import { ChevronDown, Mic, MicOff, Paperclip, SendHorizontal, Square, Wrench } from 'lucide-react';

const RESPONSE_MODES = [
  { id: 'deep', label: 'Deep' },
  { id: 'concise', label: 'Concise' },
  { id: 'strict_db', label: 'Strict DB' },
];

const ChatComposer = memo(function ChatComposer({
  input,
  inputRef,
  fileInputRef,
  categoryName,
  isLoading,
  isListening,
  isToolsDrawerOpen,
  responseMode,
  generationStage,
  elapsedSeconds,
  onSubmit,
  onTextareaInput,
  onAttachImage,
  onToggleTools,
  onVoiceInput,
  onChangeResponseMode,
  onStopGenerating,
}) {
  return (
    <form
      onSubmit={onSubmit}
      className="bg-white border border-slate-200/90 rounded-2xl shadow-sm hover:shadow-md p-2.5 sm:p-3 focus-within:ring-2 focus-within:ring-[#059669]/20 focus-within:border-[#059669] transition-all"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onAttachImage}
      />

      {/* Multiline auto-expanding textarea */}
      <textarea
        ref={inputRef}
        rows={1}
        value={input}
        onChange={onTextareaInput}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            onSubmit(e);
          }
        }}
        placeholder={`Ask about ${categoryName.toLowerCase()} trials... (type / for commands, @ to pin a formula)`}
        disabled={isLoading}
        className="w-full px-2.5 py-1.5 bg-transparent text-sm text-[#0F172A] placeholder-[#64748B] outline-none resize-none max-h-36 custom-scrollbar leading-relaxed disabled:opacity-60"
      />

      {/* Input Controls Bar (wraps cleanly at narrow widths so Strict DB never overlaps Send) */}
      <div className="flex flex-wrap items-center justify-between pt-1.5 border-t border-[#E2E8F0]/80 mt-1 gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={onToggleTools}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
              isToolsDrawerOpen
                ? 'bg-[#059669]/10 text-[#059669]'
                : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]'
            }`}
            title="Open specialized agronomic tools"
          >
            <Wrench className="w-3.5 h-3.5 text-[#059669]" />
            <span>Tools</span>
            <ChevronDown className={`w-3 h-3 transition-transform ${isToolsDrawerOpen ? 'rotate-180' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoading}
            title="Attach leaf/plot image for vegetation analysis"
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition cursor-pointer disabled:opacity-40 shrink-0"
          >
            <Paperclip className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onVoiceInput}
            disabled={isLoading}
            title={isListening ? 'Stop listening' : 'Voice input'}
            className={`p-1.5 rounded-lg transition cursor-pointer disabled:opacity-40 shrink-0 ${
              isListening
                ? 'bg-red-50 text-red-600'
                : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]'
            }`}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <div className="hidden sm:flex items-center bg-slate-100 p-0.5 rounded-full border border-slate-200/90 ml-1 shrink-0" title="Choose AI reasoning depth & database strictness">
            {RESPONSE_MODES.map(m => (
              <button
                key={m.id}
                type="button"
                onClick={() => onChangeResponseMode(m.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  responseMode === m.id
                    ? 'bg-white text-[#059669] shadow-xs ring-1 ring-emerald-200/70'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isLoading && generationStage ? (
            <span className="hidden xl:inline whitespace-nowrap text-[11px] text-emerald-700 font-medium animate-pulse">
              {generationStage} ({elapsedSeconds}s)
            </span>
          ) : (
            <span className="hidden 2xl:inline whitespace-nowrap text-[11px] text-[#64748B]">
              Enter to send • Shift+Enter for new line
            </span>
          )}
          {isLoading ? (
            <button
              type="button"
              onClick={onStopGenerating}
              className="shrink-0 whitespace-nowrap px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold shadow-sm flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
              title="Stop generating response"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="shrink-0 whitespace-nowrap px-4 py-1.5 rounded-xl bg-gradient-to-r from-[#059669] to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white text-xs font-semibold shadow-sm hover:shadow flex items-center gap-1.5 transition-all active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <span>Send</span>
              <SendHorizontal className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </form>
  );
});

export default ChatComposer;
