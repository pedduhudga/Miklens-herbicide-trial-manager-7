// src/components/trials/TrialAiBatchHud.jsx
// Memoized AI batch photo analysis modal & live progress HUD extracted from Trials.jsx.

import { memo } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles } from 'lucide-react';

const TrialAiBatchHud = memo(function TrialAiBatchHud({
  isOpen,
  onClose,
  onStart,
  isRunning,
  onCancel,
  progress = { current: 0, total: 0, message: '' },
  activeCategory = 'herbicide',
  aiFeatures = [],
}) {
  if (typeof document === 'undefined') return null;

  const pct = progress.total > 0 ? (progress.current / progress.total) * 100 : 0;

  return (
    <>
      {isOpen && createPortal(
        <div className="fixed inset-0 bg-black/50 z-[9999] flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-gradient-to-r from-purple-500 to-pink-500 flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-white" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800">AI Photo Analysis</h3>
                <p className="text-xs text-slate-500">Automatically scan all trial photos</p>
              </div>
            </div>

            <div className="bg-slate-50 rounded-xl p-4 mb-4">
              <p className="text-sm text-slate-700 mb-2">This will analyze all photos using AI vision models:</p>
              <ul className="text-xs text-slate-600 space-y-1 list-disc list-inside">
                {activeCategory === 'herbicide' ? (
                  <>
                    <li>Identify weed species and cover %</li>
                    <li>Track burndown vs unaffected weeds</li>
                  </>
                ) : (
                  aiFeatures.map((feature, idx) => (
                    <li key={idx}>{feature}</li>
                  ))
                )}
                <li>Auto-create observation entries</li>
                <li>Calculates DAA from photo timestamps</li>
              </ul>
            </div>

            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4">
              <p className="text-xs text-amber-800">
                <strong>Note:</strong> Requires API keys (Gemini, Groq, etc.) configured in Settings. Analysis runs with 4-second delays between photos to respect rate limits.
              </p>
            </div>

            <div className="flex justify-end gap-3">
              <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer">
                Cancel
              </button>
              <button type="button" onClick={onStart} className="px-4 py-2 text-sm font-semibold bg-gradient-to-r from-purple-500 to-pink-500 text-white rounded-lg hover:from-purple-600 hover:to-pink-600 shadow-lg flex items-center gap-2 cursor-pointer">
                <Sparkles className="w-4 h-4" /> Start AI Analysis
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {isRunning && createPortal(
        <div className="fixed top-4 right-4 bg-white shadow-2xl rounded-xl p-4 z-[10050] min-w-[270px] max-w-[90vw] border border-purple-200">
          <div className="flex items-center gap-2 mb-3">
            <div className="w-3 h-3 bg-purple-500 rounded-full animate-pulse" />
            <span className="font-bold text-slate-800 text-sm">AI Analysis</span>
            <button
              type="button"
              onClick={onCancel}
              className="ml-auto text-slate-400 hover:text-slate-600 text-lg leading-none cursor-pointer"
              title="Stop AI Scan All"
            >
              &times;
            </button>
          </div>
          <div className="text-xs text-slate-600 mb-2">{progress.message}</div>
          <div className="w-full bg-slate-200 rounded-full h-2 mb-1">
            <div
              className="bg-gradient-to-r from-purple-500 to-pink-500 h-2 rounded-full transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="text-[10px] text-slate-400 text-right">{progress.current} / {progress.total}</div>
        </div>,
        document.body
      )}
    </>
  );
});

export default TrialAiBatchHud;
