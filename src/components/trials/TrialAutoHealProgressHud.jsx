import { Pause, Play, Sparkles, X } from 'lucide-react';

export default function TrialAutoHealProgressHud({
  autoHealProgress,
  isAutoHealingPaused,
  onTogglePause,
  onStop,
}) {
  if (!autoHealProgress) return null;

  return (
    <div className="fixed bottom-6 right-6 z-50 bg-slate-900/95 backdrop-blur-md text-white px-4 py-3 rounded-2xl shadow-2xl border border-violet-500/40 flex items-center gap-3 animate-fade-in text-xs pointer-events-auto">
      <Sparkles className={`w-5 h-5 text-violet-400 shrink-0 ${isAutoHealingPaused ? '' : 'animate-spin'}`} />
      <div>
        <div className="flex items-center gap-2">
          <span className="font-extrabold text-slate-100">
            {isAutoHealingPaused ? 'Auto-Analysis Paused' : 'Auto-Analyzing Photos'}
          </span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-500/20 text-violet-300 border border-violet-500/30">
            {autoHealProgress.current} / {autoHealProgress.total}
          </span>
        </div>
        <p className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[200px]">
          {autoHealProgress.trialName ? `Analyzing ${autoHealProgress.trialName}...` : 'Auto-logging observations...'}
        </p>
      </div>
      <div className="flex items-center gap-1.5 ml-2">
        <button
          type="button"
          onClick={onTogglePause}
          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition"
          title={isAutoHealingPaused ? 'Resume auto-analysis' : 'Pause auto-analysis'}
        >
          {isAutoHealingPaused ? <Play className="w-3.5 h-3.5 text-emerald-400" /> : <Pause className="w-3.5 h-3.5 text-amber-400" />}
        </button>
        <button
          type="button"
          onClick={onStop}
          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-red-400 transition"
          title="Stop auto-analysis"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
