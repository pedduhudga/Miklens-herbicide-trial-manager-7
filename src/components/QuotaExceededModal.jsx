import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  ShieldAlert,
  X,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Ban,
  Clock,
  Sparkles,
} from 'lucide-react';
import {
  getQuotaState,
  subscribeQuotaState,
  dismissQuotaModal,
  reopenQuotaModal,
  resetQuotaStatus,
} from '../utils/quotaManager.js';
import { getDoc, doc } from 'firebase/firestore';
import { getFirebaseDB, isFirebaseReady } from '../services/firebase.js';
import { toastService } from '../services/toastService.js';

export function QuotaExceededModal() {
  const [state, setState] = useState(getQuotaState);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  useEffect(() => {
    const unsub = subscribeQuotaState((newState) => {
      setState(newState);
      if (newState.isExceeded) {
        setBannerDismissed(false);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && state.isOpen) {
        dismissQuotaModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [state.isOpen]);

  const notify = (msg, type = 'info') => {
    toastService.show({ msg, type });
  };

  const handleTestConnection = async () => {
    setIsRetrying(true);
    try {
      if (isFirebaseReady()) {
        const db = getFirebaseDB();
        await getDoc(doc(db, 'settings', 'globalQR'));
      }
      notify('Connection restored! Database is accepting requests again.', 'success');
      resetQuotaStatus();
    } catch (err) {
      console.warn('[QuotaManager] Test connection check failed:', err);
      notify('Database quota is still exhausted. Please wait for reset or free up storage.', 'error');
    } finally {
      setIsRetrying(false);
    }
  };

  if (!state.isExceeded) {
    return null;
  }

  return (
    <>
      {/* 1. Centered Modal Popup */}
      {state.isOpen && (
        <div
          className="fixed inset-0 z-[999999] flex items-center justify-center p-4 sm:p-6 bg-slate-950/80 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quota-modal-title"
        >
          <div className="absolute inset-0" onClick={dismissQuotaModal} title="Click to dismiss" />

          <div className="relative w-full max-w-xl overflow-hidden rounded-3xl bg-white border-2 border-red-500/80 shadow-[0_25px_60px_-15px_rgba(239,68,68,0.45)] p-6 sm:p-8 text-slate-800 z-10 max-h-[92vh] flex flex-col">
            <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-96 h-36 bg-red-500/25 blur-3xl pointer-events-none rounded-full" />

            <button
              type="button"
              onClick={dismissQuotaModal}
              className="absolute top-4 right-4 p-2 text-slate-400 hover:text-slate-700 rounded-full hover:bg-slate-100 transition-colors"
              title="Close / Dismiss popup"
              aria-label="Close"
            >
              <X size={20} />
            </button>

            <div className="overflow-y-auto pr-1 space-y-4">
              <div className="flex flex-col items-center text-center pt-2">
                <div className="relative flex items-center justify-center mb-3">
                  <div className="absolute w-20 h-20 bg-red-500/20 rounded-full animate-ping duration-1000 opacity-60" />
                  <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-red-600 to-rose-500 flex items-center justify-center text-white shadow-lg shadow-red-500/30">
                    <ShieldAlert size={36} className="animate-pulse" />
                  </div>
                </div>

                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold tracking-wider uppercase bg-red-100 text-red-700 border border-red-200 shadow-sm mb-2">
                  <span className="w-2 h-2 rounded-full bg-red-600 animate-ping" />
                  Quota Limit Reached • Writes Paused
                </div>

                <h2 id="quota-modal-title" className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                  Storage / Database Quota Exceeded
                </h2>

                <p className="text-xs sm:text-sm text-slate-500 mt-1">
                  Triggered at {state.timestamp || 'recently'}
                </p>
              </div>

              <div className="rounded-2xl bg-gradient-to-r from-red-600 to-rose-700 p-4 text-white shadow-md">
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-white/20 rounded-xl mt-0.5 shrink-0">
                    <Ban size={22} className="text-white" />
                  </div>
                  <div className="text-xs sm:text-sm">
                    <h3 className="font-bold text-base tracking-wide text-white">
                      AVOID NEW DATA WRITES NOW
                    </h3>
                    <p className="mt-1 text-red-50 leading-relaxed">
                      Your Firebase daily quota or local browser storage is full. New
                      <strong className="underline decoration-white/40 ml-1">trial observations, photo uploads, or formulation edits</strong> may fail to save until space or quota is restored.
                    </p>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs sm:text-sm">
                <div className="flex items-start gap-2.5">
                  <Clock size={18} className="text-amber-500 shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-slate-900">Automatic Reset:</strong>
                    <span className="text-slate-600 ml-1">
                      Firebase resets free-tier daily quotas at midnight Pacific Time (PT).
                    </span>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Sparkles size={18} className="text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-slate-900">Recommended Actions:</strong>
                    <span className="text-slate-600 ml-1">
                      Upgrade Firebase to Blaze (pay-as-you-go) or clear cached offline photos in Settings → Database Diagnostics if local storage is full.
                    </span>
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowTechnicalDetails((prev) => !prev)}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 transition-colors"
                >
                  <span className="flex items-center gap-1.5 font-semibold">
                    <span>Technical Error Information</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-600">
                      {state.error?.code || 'resource-exhausted'}
                    </span>
                  </span>
                  {showTechnicalDetails ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>

                {showTechnicalDetails && (
                  <div className="p-3 bg-slate-900 text-slate-200 text-xs font-mono space-y-1.5 break-all max-h-36 overflow-y-auto">
                    <p><span className="text-amber-400 font-semibold">Error Code:</span> {state.error?.code || 'resource-exhausted'}</p>
                    <p><span className="text-amber-400 font-semibold">Message:</span> {state.error?.message || 'Quota exceeded.'}</p>
                    <p className="text-[11px] text-slate-400">Time: {state.timestamp}</p>
                  </div>
                )}
              </div>
            </div>

            <div className="pt-4 mt-2 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={isRetrying}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-xs sm:text-sm text-slate-700 shadow-sm transition-all disabled:opacity-50"
              >
                <RefreshCw size={15} className={isRetrying ? 'animate-spin text-emerald-500' : ''} />
                {isRetrying ? 'Checking…' : 'Test Connection'}
              </button>

              <button
                type="button"
                onClick={dismissQuotaModal}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 font-bold text-xs sm:text-sm text-white shadow-lg transition-all active:scale-[0.98]"
              >
                Dismiss / Close Alert
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Persistent Sticky Top Danger Banner */}
      {!state.isOpen && !bannerDismissed && (
        <div
          className="fixed top-0 left-0 right-0 z-[8000] w-full bg-gradient-to-r from-red-600 via-rose-600 to-red-700 text-white px-3 sm:px-4 py-2.5 shadow-lg border-b border-red-700 select-none"
          role="alert"
        >
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 text-xs sm:text-sm">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle size={18} className="text-amber-200 shrink-0 animate-bounce" />
              <div className="truncate">
                <strong className="font-extrabold uppercase tracking-wide mr-1">Quota Limit Exceeded:</strong>
                <span className="opacity-95 hidden sm:inline">Database writes are halted. Avoid entering new trial data until resolved.</span>
                <span className="opacity-95 sm:hidden">Avoid new writes now.</span>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={reopenQuotaModal}
                className="px-2.5 py-1 bg-white text-red-700 font-bold text-xs rounded-lg shadow-sm hover:bg-red-50 active:scale-95 transition-all"
              >
                View Details
              </button>
              <button
                type="button"
                onClick={() => setBannerDismissed(true)}
                className="p-1 hover:bg-white/20 rounded-md text-white/80 hover:text-white transition-colors"
                title="Dismiss Banner"
                aria-label="Dismiss banner"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default QuotaExceededModal;
