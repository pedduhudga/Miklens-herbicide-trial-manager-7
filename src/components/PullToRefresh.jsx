import React from 'react';
import { ArrowDown, RefreshCw } from 'lucide-react';
import { usePullToRefresh } from '../hooks/usePullToRefresh.js';

/**
 * Zero-Rerender PullToRefresh Container Component.
 * Wraps page content without triggering React re-renders during touch/scroll gestures.
 */
export function PullToRefresh({
  onRefresh,
  children,
  className = '',
  disabled = false,
}) {
  const {
    isRefreshing,
    canRelease,
    indicatorRef,
    arrowRef,
    contentRef,
    touchHandlers,
  } = usePullToRefresh(disabled ? null : onRefresh);

  return (
    <div
      className={`relative flex-1 flex flex-col min-w-0 overflow-hidden ${className}`}
      {...(!disabled ? touchHandlers : {})}
    >
      {/* Pull Indicator Pill (GPU transform updated via ref — zero page re-renders) */}
      <div
        ref={indicatorRef}
        className="fixed left-1/2 z-50 pointer-events-none"
        style={{
          top: '12px',
          transform: 'translate3d(-50%, -80px, 0)',
          opacity: 0,
        }}
      >
        <div className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-slate-900/95 text-white shadow-xl border border-slate-700/80 text-xs font-semibold">
          {isRefreshing ? (
            <>
              <RefreshCw size={15} className="animate-spin text-emerald-400" />
              <span className="text-slate-100">Syncing latest data...</span>
            </>
          ) : (
            <>
              <div ref={arrowRef} className="text-emerald-400">
                <ArrowDown size={15} />
              </div>
              <span className="text-slate-200">
                {canRelease ? 'Release to refresh' : 'Pull down to refresh'}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div
        ref={contentRef}
        className="flex-1 flex flex-col min-w-0 overflow-hidden"
      >
        {children}
      </div>
    </div>
  );
}

export default PullToRefresh;
