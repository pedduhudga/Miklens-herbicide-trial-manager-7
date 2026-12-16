import React from 'react';
import { AlertTriangle, RefreshCw, Home, WifiOff } from 'lucide-react';
import { logger } from '../utils/logger.js';
import safeStorage from '../utils/safeStorage.js';

function isChunkLoadError(error) {
  if (!error) return false;
  const errorMsg = error.message || '';
  return (
    error.name === 'ChunkLoadError' ||
    /failed to fetch dynamically imported module/i.test(errorMsg) ||
    /loading chunk/i.test(errorMsg) ||
    /not cached for offline use/i.test(errorMsg)
  );
}

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ErrorBoundary] Caught error:', error, errorInfo);

    const isChunkError = isChunkLoadError(error);

    if (isChunkError && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      console.warn('[ErrorBoundary] Detected chunk load error, attempting automatic reload...');
      const reloadKey = 'chunk_reload_attempts';
      const attempts = parseInt(sessionStorage.getItem(reloadKey) || '0', 10);
      if (attempts < 2) {
        sessionStorage.setItem(reloadKey, String(attempts + 1));
        window.location.reload();
        return;
      }
    }

    const unsavedDraft = safeStorage.getJson('trial_draft_unsaved', null);
    if (unsavedDraft && unsavedDraft.formData) {
      safeStorage.setJson('trial_draft_recovery', unsavedDraft);
      safeStorage.removeItem('trial_draft_unsaved');
      logger.log('[ErrorBoundary] Promoted unsaved trial draft to trial_draft_recovery.');
    }
  }

  handleReload = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    this.setState({ hasError: false, error: null });
    window.location.hash = '#/';
  };

  render() {
    if (this.state.hasError) {
      const isOfflineChunkError =
        isChunkLoadError(this.state.error) &&
        typeof navigator !== 'undefined' &&
        navigator.onLine === false;

      if (isOfflineChunkError) {
        return (
          <div className={this.props.inline ? 'p-6 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50 rounded-2xl text-center space-y-3 max-w-md mx-auto my-6' : 'min-h-screen bg-slate-900 flex items-center justify-center p-4'}>
            <div className={this.props.inline ? 'space-y-3' : 'max-w-md w-full bg-slate-800 border border-amber-500/30 rounded-2xl p-8 text-center space-y-4'}>
              <div className="w-12 h-12 bg-amber-500/15 rounded-full flex items-center justify-center mx-auto">
                <WifiOff className="w-6 h-6 text-amber-500" />
              </div>
              <h2 className={this.props.inline ? 'text-base font-bold text-slate-800 dark:text-slate-100' : 'text-lg font-bold text-white'}>
                This feature needs an internet connection once
              </h2>
              <p className={this.props.inline ? 'text-xs text-slate-600 dark:text-slate-300' : 'text-slate-300 text-sm'}>
                You are currently offline. Core trial logging, photos, projects, and cached data still work offline.
              </p>
              <div className="flex gap-2.5 justify-center pt-1">
                <button
                  onClick={this.handleGoHome}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-xs font-semibold transition-colors"
                >
                  <Home className="w-3.5 h-3.5" />
                  Back to Dashboard
                </button>
                <button
                  onClick={() => this.setState({ hasError: false, error: null })}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry
                </button>
              </div>
            </div>
          </div>
        );
      }

      if (this.props.inline) {
        return (
          <div className="p-6 m-4 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 rounded-2xl text-center space-y-3 max-w-md mx-auto">
            <AlertTriangle className="w-7 h-7 text-red-500 mx-auto" />
            <h4 className="text-sm font-bold text-red-800 dark:text-red-300">Section Error</h4>
            <p className="text-xs text-red-600 dark:text-red-400 font-mono break-all">{this.state.error?.message || 'Failed to render section'}</p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                onClick={this.handleGoHome}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold rounded-lg transition"
              >
                <Home className="w-3.5 h-3.5" />
                Dashboard
              </button>
              <button
                onClick={() => this.setState({ hasError: false, error: null })}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-red-100 dark:bg-red-900/50 text-red-800 dark:text-red-200 text-xs font-bold rounded-lg hover:bg-red-200 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            </div>
          </div>
        );
      }
      return (
        <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-slate-800 border border-red-500/30 rounded-2xl p-8 text-center">
            <div className="w-16 h-16 bg-red-500/10 rounded-full flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="w-8 h-8 text-red-400" />
            </div>
            <h1 className="text-xl font-bold text-white mb-2">Something went wrong</h1>
            <p className="text-slate-400 text-sm mb-6">
              The app encountered an unexpected error. Please try reloading.
            </p>
            {this.state.error && (
              <div className="bg-slate-900/50 rounded-lg p-3 mb-6 text-left">
                <p className="text-xs text-red-300 font-mono break-all">
                  {this.state.error.message || 'Unknown error'}
                </p>
              </div>
            )}
            <div className="flex gap-3 justify-center">
              <button
                onClick={this.handleGoHome}
                className="flex items-center gap-2 px-4 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-sm font-medium transition-colors"
              >
                <Home className="w-4 h-4" />
                Go Home
              </button>
              <button
                onClick={this.handleReload}
                className="flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-900 rounded-lg text-sm font-medium transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                Reload App
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}