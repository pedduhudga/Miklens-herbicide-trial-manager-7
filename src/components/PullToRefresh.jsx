import React from 'react';
import { ArrowDown, RefreshCw } from 'lucide-react';
import { usePullToRefresh } from '../hooks/usePullToRefresh.js';

/**
 * PullToRefresh Container Component
 * Wraps page content with a touch-enabled pull-to-refresh spring indicator.
 */
export function PullToRefresh({
  onRefresh,
  children,
  className = '',
  disabled = false,
}) {
  const {
    pullDistance,
    isPulling,
    isRefreshing,
    canRelease,
    pullProgress,
    touchHandlers,
  } = usePullToRefresh(disabled ? null : onRefresh);

  return (
    <div
      className={`relative flex-1 flex flex-col min-w-0 overflow-hidden ${className}`}
      {...(!disabled ? touchHandlers : {})}
    >
      {/* Pull Indicator Pill */}
      <div
        className="fixed left-1/2 -translate-x-1/2 z-50 pointer-events-none transition-transform duration-200"
        style={{
          top: '12px',
          transform: `translate(-50%, ${pullDistance > 0 || isRefreshing ? Math.min(pullDistance, 75) : -80}px)`,
          opacity: pullDistance > 10 || isRefreshing ? 1 : 0,
          transition: isPulling ? 'none' : 'transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.2s',
        }}
      >
        <div className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-slate-900/90 text-white shadow-xl backdrop-blur-md border border-slate-700/80 text-xs font-semibold">
          {isRefreshing ? (
            <>
              <RefreshCw size={15} className="animate-spin text-emerald-400" />
              <span className="text-slate-100">Syncing latest data...</span>
            </>
          ) : (
            <>
              <div
                className="transition-transform duration-150 text-emerald-400"
                style={{
                  transform: `rotate(${canRelease ? 180 : pullProgress * 140}deg)`,
                }}
              >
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
        className="flex-1 flex flex-col min-w-0 overflow-hidden"
        style={{
          transform: isPulling || isRefreshing ? `translateY(${Math.min(pullDistance * 0.45, 40)}px)` : 'none',
          transition: isPulling ? 'none' : 'transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)',
        }}
      >
        {children}
      </div>
    </div>
  );
}

export default PullToRefresh;
