import React, { useEffect, useState, useCallback, lazy, Suspense } from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import {
  AppStateProvider,
  useAuth as useAuthSlice,
  useSettings,
  useActiveCategory,
  useHasLoadedInitialData,
  useTrials,
  useFormulations,
  useProjects,
  useAppActions,
} from './hooks/useAppState.jsx';
import Sidebar from './components/Sidebar.jsx';
import BottomNav from './components/BottomNav.jsx';
import Toast from './components/Toast.jsx';
import LoadingOverlay from './components/LoadingOverlay.jsx';
import ConflictResolverModal from './components/ConflictResolverModal.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { ConfirmDialogProvider } from './components/ConfirmDialogProvider.jsx';
import PermissionGuard from './components/PermissionGuard.jsx';
import PWAStatus from './components/PWAStatus.jsx';
import TwoFactorGate from './components/TwoFactorGate.jsx';
import PullToRefresh from './components/PullToRefresh.jsx';
import MobileQuickDock from './components/MobileQuickDock.jsx';
import QuotaExceededModal from './components/QuotaExceededModal.jsx';
import { useAuth } from './hooks/useAuth.js';
import { useSync } from './hooks/useSync.js';
import { getAllData } from './services/dataLayer.js';
import { loadingService } from './services/loadingService.js';
import { getCategoryConfig } from './utils/categoryConfig.js';
import { isFirebaseReady, getFirebaseAuth } from './services/firebase.js';
import { fbGetUserProfile } from './services/firebaseAuth.js';
import { toastService } from './services/toastService.js';
import { mergeTrialsWithPendingSync } from './utils/permissions.js';
import safeStorage from './utils/safeStorage.js';
import { logger } from './utils/logger.js';

function safeLazy(importFn) {
  return lazy(() => {
    return importFn().catch(async (error) => {
      console.error('[safeLazy] Failed to load chunk:', error);
      const errorMsg = error?.message || '';
      const isChunkError = 
        error.name === 'ChunkLoadError' || 
        /failed to fetch dynamically imported module/i.test(errorMsg) ||
        /loading chunk/i.test(errorMsg);
        
      if (isChunkError) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          console.warn('[safeLazy] Offline while loading chunk; skipping cache purge/reload.');
          throw new Error('This view is not cached for offline use yet. Connect to the internet and try again.', { cause: error });
        }
        const reloadKey = 'chunk_reload_attempts';
        const attempts = parseInt(sessionStorage.getItem(reloadKey) || '0', 10);
        if (attempts < 2) {
          sessionStorage.setItem(reloadKey, String(attempts + 1));
          // Clear stale caches before reloading
          try {
            if ('caches' in window) {
              const keys = await caches.keys();
              await Promise.all(keys.map(k => caches.delete(k)));
            }
          } catch (e) {
            console.warn('[safeLazy] Failed clearing cache:', e);
          }
          window.location.reload();
          return new Promise(() => {});
        } else {
          sessionStorage.removeItem(reloadKey);
        }
      }
      throw error;
    });
  });
}

// Lazy-loaded page components for code splitting - enables route-based code splitting
// Each page is loaded on-demand when the user navigates to that route
const Dashboard = safeLazy(() => import('./pages/Dashboard.jsx'));
const PlotScanner = safeLazy(() => import('./pages/PlotScanner.jsx'));
const DataManagement = safeLazy(() => import('./pages/DataManagement.jsx'));
const Settings = safeLazy(() => import('./pages/Settings.jsx'));
const Security = safeLazy(() => import('./pages/Security.jsx'));
const UserManagement = safeLazy(() => import('./pages/UserManagement.jsx'));
const AIAssistant = safeLazy(() => import('./pages/AIAssistant.jsx'));
const SmartSearch = safeLazy(() => import('./pages/SmartSearch.jsx'));
const Analytics = safeLazy(() => import('./pages/Analytics.jsx'));
const Reports = safeLazy(() => import('./pages/Reports.jsx'));
const Statistics = safeLazy(() => import('./pages/Statistics.jsx'));
const Alerts = safeLazy(() => import('./pages/Alerts.jsx'));
const DoseResponse = safeLazy(() => import('./pages/DoseResponse.jsx'));
const ResistanceTracker = safeLazy(() => import('./pages/ResistanceTracker.jsx'));
const FieldMap = safeLazy(() => import('./pages/FieldMap.jsx'));
const Trials = safeLazy(() => import('./pages/Trials.jsx'));
const Projects = safeLazy(() => import('./pages/Projects.jsx'));
const LargeScaleTrials = safeLazy(() => import('./pages/LargeScaleTrials.jsx'));
const Ingredients = safeLazy(() => import('./pages/Ingredients.jsx'));
const Organisations = safeLazy(() => import('./pages/Organisations.jsx'));
const Formulations = safeLazy(() => import('./pages/Formulations.jsx'));
const FormulationOptimizer = safeLazy(() => import('./pages/FormulationOptimizer.jsx'));
const Trash = safeLazy(() => import('./pages/Trash.jsx'));
const CompareTrials = safeLazy(() => import('./pages/CompareTrials.jsx'));
const CategorySelector = safeLazy(() => import('./pages/CategorySelector.jsx'));
const QuickJumpModal = safeLazy(() => import('./components/QuickJumpModal.jsx'));
const Setup = safeLazy(() => import('./pages/Setup.jsx'));
const Login = safeLazy(() => import('./pages/Login.jsx'));
const MigrationTool = safeLazy(() => import('./pages/MigrationTool.jsx'));
const LiveTrialPage = safeLazy(() => import('./pages/LiveTrialPage.jsx'));

// Import skeleton loaders for better UX
import { 
  DashboardSkeleton, 
  TrialsSkeleton, 
  AnalyticsSkeleton, 
  ReportsSkeleton, 
  AIAssistantSkeleton 
} from './components/SkeletonLoaders.jsx';

// Loading fallback component for Suspense - shown while lazy-loaded chunks are fetched
function PageLoader() {
  return (
    <div className="flex items-center justify-center h-full min-h-[400px]">
      <div className="flex flex-col items-center gap-3">
        <div className="w-10 h-10 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
        <span className="text-slate-500 text-sm">Loading...</span>
      </div>
    </div>
  );
}

// Specific skeleton fallbacks for major pages
function DashboardLoader() {
  return <DashboardSkeleton />;
}

function TrialsLoader() {
  return <TrialsSkeleton />;
}

function AnalyticsLoader() {
  return <AnalyticsSkeleton />;
}

function ReportsLoader() {
  return <ReportsSkeleton />;
}

function AILoader() {
  return <AIAssistantSkeleton />;
}

function QuickJumpContainer() {
  const trials = useTrials();
  const formulations = useFormulations();
  const projects = useProjects();
  const activeCategory = useActiveCategory() || 'herbicide';
  return (
    <Suspense fallback={null}>
      <QuickJumpModal
        trials={trials}
        formulations={formulations}
        projects={projects}
        activeCategory={activeCategory}
      />
    </Suspense>
  );
}

function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const toggleSidebar = useCallback(() => setSidebarOpen(prev => !prev), []);
  const authSlice = useAuthSlice();
  const settingsSlice = useSettings();
  const rawActiveCategory = useActiveCategory();
  const hasLoadedInitialData = useHasLoadedInitialData();
  const { dispatch, updateState, getAppState } = useAppActions();
  const { isAuthenticated, isViewer, isAdmin, user, logout } = useAuth();
  const [mfaVerifiedIdentity, setMfaVerifiedIdentity] = useState(null);
  const currentAuthIdentity = authSlice?.uid || authSlice?.username || authSlice?.user?.ID || null;
  const mfaVerified = isAuthenticated && !!currentAuthIdentity && mfaVerifiedIdentity === currentAuthIdentity;
  const handleMfaVerified = React.useCallback(() => setMfaVerifiedIdentity(currentAuthIdentity), [currentAuthIdentity]);
  const loadSeqRef = React.useRef(0);

  // Configurable inactivity auto-logout & cache purge (default: 15 minutes)
  useEffect(() => {
    if (!isAuthenticated) return;
    const VALID_MINUTES = [15, 30, 60, 120, 240];
    const readIdleMinutes = () => {
      const saved = parseInt(safeStorage.getItem('security_idle_timeout_minutes') || '15', 10);
      return VALID_MINUTES.includes(saved) ? saved : 15;
    };
    let idleMinutes = readIdleMinutes();
    let timerId = null;
    const resetTimer = () => {
      if (timerId) clearTimeout(timerId);
      timerId = setTimeout(() => {
        const label = idleMinutes >= 60 ? `${idleMinutes / 60} hour${idleMinutes > 60 ? 's' : ''}` : `${idleMinutes} minutes`;
        toastService.show({ msg: `Session locked after ${label} of inactivity.`, type: 'warn' });
        logout();
      }, idleMinutes * 60 * 1000);
    };
    const handleTimeoutChange = () => {
      idleMinutes = readIdleMinutes();
      resetTimer();
    };
    const events = ['mousedown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    window.addEventListener('security:idle-timeout-changed', handleTimeoutChange);
    resetTimer();
    return () => {
      if (timerId) clearTimeout(timerId);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
      window.removeEventListener('security:idle-timeout-changed', handleTimeoutChange);
    };
  }, [isAuthenticated, logout]);

  // Android hardware back button & modal dismiss support
  useEffect(() => {
    let unlisten = null;
    const setupBackButton = async () => {
      try {
        const CapApp = window.Capacitor?.Plugins?.App;
        if (CapApp && window.Capacitor?.isNativePlatform?.()) {
          const listener = await CapApp.addListener('backButton', ({ canGoBack }) => {
            if (sidebarOpen) {
              setSidebarOpen(false);
              return;
            }
            if (getAppState()?.activeConflict) {
              updateState({ activeConflict: null });
              return;
            }
            if (canGoBack) {
              window.history.back();
            } else {
              CapApp.exitApp();
            }
          });
          unlisten = () => listener.remove();
        }
      } catch (err) {
        // Fallback for non-Capacitor environments
      }
    };
    setupBackButton();
    return () => {
      if (unlisten) unlisten();
    };
  }, [sidebarOpen, getAppState, updateState]);


  // 8.5 Auto-Backup on Exit: Save IndexedDB snapshot & sync queue when user exits or hides app
  // (throttled & skipped during camera capture so snapping photos doesn't thrash IndexedDB)
  const lastExitSnapshotRef = React.useRef(0);
  useEffect(() => {
    const handleExitBackup = () => {
      try {
        if (typeof document !== 'undefined' && document.body?.classList?.contains('camera-active')) return;
        const now = Date.now();
        if (now - lastExitSnapshotRef.current < 30000) return;
        lastExitSnapshotRef.current = now;
        const cur = getAppState();
        if (cur) {
          import('./services/offlineStorage.js').then(({ createExitSnapshot }) => {
            createExitSnapshot(cur);
          }).catch((err) => logger.warn('[App] Exit snapshot failed:', err?.message || err));
        }
      } catch (e) {
        // Safe exit
      }
    };

    window.addEventListener('beforeunload', handleExitBackup);
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        handleExitBackup();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('beforeunload', handleExitBackup);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [getAppState]);


  const handleResolveConflict = useCallback((resolvedItem) => {
    const curState = getAppState() || {};
    updateState({
      trials: (curState.trials || []).map(t => String(t.ID) === String(resolvedItem.ID) ? resolvedItem : t)
    });
    const syncItem = curState.activeConflict?.syncItem;
    if (syncItem) {
      const updatedQueue = (curState.syncQueue || []).map(item => {
        if (item.id === syncItem.id) {
          return {
            ...item,
            status: 'pending',
            attempts: 0,
            payload: {
              ...item.payload,
              EfficacyDataJSON: resolvedItem.EfficacyDataJSON,
              IsLive: resolvedItem.IsLive
            }
          };
        }
        return item;
      });
      updateState({ syncQueue: updatedQueue });
      safeStorage.setJson('syncQueue', updatedQueue);
    }
    updateState({ activeConflict: null });
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('app:sync-status-update'));
    }, 100);
  }, [getAppState, updateState]);

  // Mount the sync loop hook
  useSync();

  const firebaseEnabled = !!settingsSlice?.firebaseEnabled;
  const isConfigured = firebaseEnabled
    ? (!!settingsSlice?.firebaseConfig?.apiKey && !!settingsSlice?.firebaseConfig?.projectId)
    : (!!settingsSlice?.scriptUrl && !!settingsSlice?.sheetId && !!settingsSlice?.folderId);
  const hasLoadedData = hasLoadedInitialData;
  const hasCredentials = firebaseEnabled
    ? !!authSlice?.uid
    : !!(authSlice?.username || authSlice?.token || authSlice?.user?.ID);

  useEffect(() => {
    if (!isAuthenticated) {
      if (hasLoadedData) {
        updateState({ hasLoadedInitialData: false });
      }
      return;
    }

    if (!isConfigured || hasLoadedData || !hasCredentials) return;
    if (firebaseEnabled && !mfaVerified) return;

    let cancelled = false;
    const myLoadId = ++loadSeqRef.current;
    const loadAppData = async () => {
      if (firebaseEnabled && isFirebaseReady()) {
        const fbAuth = getFirebaseAuth();
        if (typeof fbAuth.authStateReady === 'function') {
          await Promise.race([
            fbAuth.authStateReady().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 4000)),
          ]);
        }
        if (cancelled) return;
        const curAuth = getAppState()?.auth;
        if (!fbAuth.currentUser) {
          // If authStateReady timed out on a wedged IDB while we already hold a fresh token/uid, proceed safely
          if (!curAuth?.token || !curAuth?.uid) {
            logout();
            return;
          }
        } else if (curAuth?.uid && fbAuth.currentUser.uid !== curAuth.uid) {
          console.warn('[Auth] Firebase Auth UID mismatch with cached session; signing out for security.');
          logout();
          return;
        }
        const activeUid = fbAuth.currentUser?.uid || curAuth?.uid;
        const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (!isOfflineNow && activeUid) {
          try {
            const liveProfile = await fbGetUserProfile(activeUid, curAuth?.token || null);
          if (cancelled) return;
          if (liveProfile) {
            if (liveProfile.IsActive === false || liveProfile.isActive === false || liveProfile.disabled === true) {
              logout();
              return;
            }
            const liveRole = String(liveProfile.Role || liveProfile.role || 'user').toLowerCase();
            const curUser = curAuth?.user || {};
            const simpleEqual = (a, b) => {
              if (a === b) return true;
              if (a == null && b == null) return true;
              if (a == null || b == null || typeof a !== typeof b || typeof a !== 'object') return false;
              if (Array.isArray(a)) {
                if (!Array.isArray(b) || a.length !== b.length) return false;
                for (let i = 0; i < a.length; i++) if (!simpleEqual(a[i], b[i])) return false;
                return true;
              }
              if (Array.isArray(b)) return false;
              const ka = Object.keys(a);
              const kb = Object.keys(b);
              if (ka.length !== kb.length) return false;
              for (let i = 0; i < ka.length; i++) {
                const k = ka[i];
                if (!Object.prototype.hasOwnProperty.call(b, k) || !simpleEqual(a[k], b[k])) return false;
              }
              return true;
            };
            const profileChanged =
              curUser.role !== liveRole ||
              !simpleEqual(curUser.categoryAccess, liveProfile.categoryAccess) ||
              !simpleEqual(curUser.previousUids, liveProfile.previousUids) ||
              !simpleEqual(curUser.viewableUsers, liveProfile.viewableUsers) ||
              !simpleEqual(curUser.tabPermissions, liveProfile.tabPermissions);
            if (profileChanged) {
              dispatch({
                type: 'SET_AUTH',
                payload: {
                  user: { ...liveProfile, uid: activeUid, role: liveRole },
                  uid: activeUid,
                }
              });
            }
          }
          } catch (profileRefreshErr) {
            console.warn('[Auth] Non-fatal live profile refresh skipped:', profileRefreshErr?.message || profileRefreshErr);
          }
        }
      }
      if (cancelled) return;
      loadingService.show();

      // Initialize AI Service asynchronously in background without delaying data loading
      import('./services/ai.js').then(({ initAI }) => {
        initAI(getAppState);
      }).catch(err => {
        console.warn('[AI] Deferred AI service initialization failed:', err);
      });

      // Prefetch common operational tabs during idle moments for zero-latency switching
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        window.requestIdleCallback(() => {
          import('./pages/Trials.jsx');
          import('./pages/Dashboard.jsx');
          import('./pages/Projects.jsx');
        }, { timeout: 3500 });
      }

      try {
        const currentCategory = getAppState()?.activeCategory || rawActiveCategory || 'herbicide';
        const result = await getAllData({ category: currentCategory }, getAppState);

        if (cancelled) return;

        if (result && result._errType) {
          toastService.show({ msg: `Failed to load data: ${result.message || result._errType}`, type: 'error' });
          updateState({ hasLoadedInitialData: true });
          return;
        }

        const curLoadState = getAppState();
        const initialMergedTrials = mergeTrialsWithPendingSync(
          result?.trials,
          curLoadState?.trials || [],
          curLoadState?.syncQueue || []
        );
        updateState({
          trials: initialMergedTrials,
          projects: Array.isArray(result?.projects) ? result.projects : [],
          formulations: Array.isArray(result?.formulations) ? result.formulations : [],
          ingredients: Array.isArray(result?.ingredients) ? result.ingredients : [],
          organisations: Array.isArray(result?.organisations) ? result.organisations : [],
          blocks: Array.isArray(result?.blocks) ? result.blocks : [],
          hasLoadedInitialData: true
        });

        // Arm background & native reminder notifications (works online and offline)
        if (Array.isArray(result?.trials)) {
          import('./services/pwaNotificationService.js').then(({ syncAllReminderNotifications }) => {
            syncAllReminderNotifications({ trials: result.trials });
          }).catch(() => {});
        }

        // Skip online-only background jobs while offline
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          // Trigger Daily Trial Lifecycle Auto-Finalize & Photo Reminder Check
          import('./services/trialAutoFinalize.js').then(({ runDailyLifecycleCheck }) => {
            runDailyLifecycleCheck(result.trials, user, getAppState);
          }).catch(err => console.error('[AutoFinalize] Failed to run lifecycle check:', err));

          // Trigger 5-day Automatic Complete App Backup to Google Drive
          import('./services/cloudBackup.js').then(({ runAutoDriveBackupIfDue }) => {
            runAutoDriveBackupIfDue(getAppState);
          }).catch(err => console.warn('[AutoDriveBackup] Startup check failed:', err));
        }

        if (result?._offlineFallback) {
          toastService.show({ msg: 'Offline mode: showing saved local data', type: 'info' });
        }
      } catch (error) {
        if (!cancelled) {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            toastService.show({ msg: 'Offline mode: showing saved local data', type: 'info' });
          } else {
            const source = firebaseEnabled ? 'Firebase' : 'Google Sheet';
            toastService.show({ msg: `Failed to load ${source} data: ${error?.message || 'Unknown error'}`, type: 'error' });
          }
          updateState({ hasLoadedInitialData: true });
        }
      } finally {
        if (myLoadId === loadSeqRef.current) {
          loadingService.hide();
        }
      }
    };

    loadAppData();

    return () => {
      cancelled = true;
      if (myLoadId === loadSeqRef.current) {
        loadingService.hide();
      }
    };
  }, [isAuthenticated, isConfigured, hasLoadedData, hasCredentials, firebaseEnabled, mfaVerified, logout, dispatch, updateState, getAppState]);

  // ── Reload data when category changes ────────────────────────────────────
  const activeCategory = rawActiveCategory || 'herbicide';
  const prevCategoryRef = React.useRef(activeCategory);

  useEffect(() => {
    if (!isAuthenticated || !isConfigured || !hasCredentials) return;
    if (prevCategoryRef.current === activeCategory) return;
    prevCategoryRef.current = activeCategory;

    let cancelled = false;
    const reloadForCategory = async () => {
      loadingService.show();
      try {
        const result = await getAllData({ category: activeCategory }, getAppState);
        if (cancelled) return;
        if (result && result._errType) return;
        const currentAppState = getAppState();
        const mergedTrials = mergeTrialsWithPendingSync(
          result?.trials,
          currentAppState?.trials || [],
          currentAppState?.syncQueue || []
        );
        updateState({
          trials: mergedTrials,
          projects: Array.isArray(result?.projects) ? result.projects : [],
          formulations: Array.isArray(result?.formulations) ? result.formulations : [],
          ingredients: Array.isArray(result?.ingredients) ? result.ingredients : [],
          organisations: Array.isArray(result?.organisations) ? result.organisations : [],
          blocks: Array.isArray(result?.blocks) ? result.blocks : [],
        });

        // Arm background & native reminder notifications for loaded category
        if (Array.isArray(result?.trials)) {
          import('./services/pwaNotificationService.js').then(({ syncAllReminderNotifications }) => {
            syncAllReminderNotifications({ trials: result.trials });
          }).catch(() => {});
        }

        // Trigger lifecycle check / self-correction for loaded category (online only)
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          import('./services/trialAutoFinalize.js').then(({ runDailyLifecycleCheck }) => {
            runDailyLifecycleCheck(result.trials, user, getAppState);
          }).catch(err => console.error('[AutoFinalize] Failed to run lifecycle check on category change:', err));
        }
      } catch (error) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          toastService.show({ msg: 'Offline mode: showing saved local data', type: 'info' });
        } else {
          console.error('Category reload failed:', error);
          toastService.show({ msg: `Failed to load ${activeCategory} data: ${error?.message || 'Unknown error'}`, type: 'error' });
        }
      } finally {
        if (!cancelled) {
          loadingService.hide();
        }
      }
    };
    reloadForCategory();
    return () => { cancelled = true; };
  }, [activeCategory, isAuthenticated, isConfigured, hasCredentials, updateState, getAppState]);

  // ── Periodic 5-day Auto-Backup Check (every 6h while app stays open) ─────
  useEffect(() => {
    if (!isAuthenticated || !isConfigured) return;
    const intervalId = setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      import('./services/cloudBackup.js').then(({ runAutoDriveBackupIfDue }) => {
        runAutoDriveBackupIfDue(getAppState);
      }).catch((err) => logger.warn('[App] Periodic auto-backup check failed:', err?.message || err));
    }, 6 * 60 * 60 * 1000);
    return () => clearInterval(intervalId);
  }, [isAuthenticated, isConfigured, getAppState]);

  // ── Category-specific Dynamic Theme Synchronization ─────────────────────
  useEffect(() => {
    const config = getCategoryConfig(activeCategory);
    if (config && config.color) {
      const root = document.documentElement;
      root.style.setProperty('--primary-color', config.color.hex);
      root.style.setProperty('--primary-light', config.color.hexLight);
      
      const hovers = {
        herbicide: '#047857',
        fungicide: '#4338ca',
        pesticide: '#b91c1c',
        nutrition: '#b45309',
        biostimulant: '#0f766e'
      };
      root.style.setProperty('--primary-hover-color', hovers[activeCategory] || config.color.hex);

      // Category-specific radial gradient values for body background
      const gradients = {
        herbicide: [
          'hsla(160, 100%, 96%, 1)',
          'hsla(190, 100%, 96%, 1)',
          'hsla(160, 100%, 96%, 1)',
          'hsla(210, 100%, 96%, 1)'
        ],
        fungicide: [
          'hsla(240, 100%, 96%, 1)',
          'hsla(280, 100%, 96%, 1)',
          'hsla(240, 100%, 96%, 1)',
          'hsla(220, 100%, 96%, 1)'
        ],
        pesticide: [
          'hsla(0, 100%, 96%, 1)',
          'hsla(25, 100%, 96%, 1)',
          'hsla(0, 100%, 96%, 1)',
          'hsla(15, 100%, 96%, 1)'
        ],
        nutrition: [
          'hsla(35, 100%, 96%, 1)',
          'hsla(48, 100%, 96%, 1)',
          'hsla(35, 100%, 96%, 1)',
          'hsla(20, 100%, 96%, 1)'
        ],
        biostimulant: [
          'hsla(170, 100%, 96%, 1)',
          'hsla(195, 100%, 96%, 1)',
          'hsla(170, 100%, 96%, 1)',
          'hsla(185, 100%, 96%, 1)'
        ]
      };
      const gradColors = gradients[activeCategory] || gradients.herbicide;
      root.style.setProperty('--bg-gradient-1', gradColors[0]);
      root.style.setProperty('--bg-gradient-2', gradColors[1]);
      root.style.setProperty('--bg-gradient-3', gradColors[2]);
      root.style.setProperty('--bg-gradient-4', gradColors[3]);
    }
  }, [activeCategory]);

  const handleRefreshData = React.useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      toastService.show({ msg: 'Offline mode: showing saved local data', type: 'info' });
      return;
    }
    try {
      const result = await getAllData({ forceRefresh: true }, getAppState);
      if (result && !result._errType) {
        const currentAppState = getAppState();
        const mergedTrials = mergeTrialsWithPendingSync(
          result?.trials,
          currentAppState?.trials || [],
          currentAppState?.syncQueue || []
        );
        updateState({
          trials: mergedTrials,
          projects: Array.isArray(result?.projects) ? result.projects : [],
          formulations: Array.isArray(result?.formulations) ? result.formulations : [],
          ingredients: Array.isArray(result?.ingredients) ? result.ingredients : [],
          organisations: Array.isArray(result?.organisations) ? result.organisations : [],
          blocks: Array.isArray(result?.blocks) ? result.blocks : [],
        });
        toastService.show({ msg: 'Data synced with server', type: 'success' });
      }
    } catch (err) {
      toastService.show({ msg: 'Sync failed: ' + (err?.message || 'Offline'), type: 'error' });
    }
  }, [getAppState, updateState]);

  if (!isConfigured) {
    return (
      <Suspense fallback={<PageLoader />}>
        <Setup />
      </Suspense>
    );
  }

  if (!isAuthenticated) {
    return (
      <Suspense fallback={<PageLoader />}>
        <Login />
      </Suspense>
    );
  }

  if (firebaseEnabled && !mfaVerified) {
    return (
      <TwoFactorGate
        authUser={authSlice}
        settings={settingsSlice}
        onVerified={handleMfaVerified}
        onSignOut={logout}
      />
    );
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-slate-100 font-sans">
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {/* Main content area - mobile optimized */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden bg-transparent">
        <PullToRefresh onRefresh={handleRefreshData}>
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <Routes>
          <Route path="/categories" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="All Categories" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <CategorySelector />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Dashboard" onMenuClick={toggleSidebar}>
                <Suspense fallback={<DashboardLoader />}>
                  <Dashboard onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/large-scale-trials" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Large Field Trials" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <LargeScaleTrials onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/projects" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Projects (Grouped)" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <Projects onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/scanner" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Plot Scanner" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <PlotScanner onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/formulations" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Formulations" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <Formulations onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/trials" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Trials" onMenuClick={toggleSidebar}>
                <Suspense fallback={<TrialsLoader />}>
                  <Trials onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/reports" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Reports & Cards" onMenuClick={toggleSidebar}>
                <Suspense fallback={<ReportsLoader />}>
                  <Reports onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/organisations" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Organisations" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <Organisations onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/ingredients" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Ingredient Costs" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <Ingredients onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/ai-assistant" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="AI Assistant" onMenuClick={toggleSidebar}>
                <Suspense fallback={<AILoader />}>
                  <AIAssistant onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/analytics" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Analytics" onMenuClick={toggleSidebar}>
                <Suspense fallback={<AnalyticsLoader />}>
                  <Analytics onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/statistics" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Statistics" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <Statistics onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/alerts" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Smart Alerts" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <Alerts onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/dose-response" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Dose-Response (ED50)" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <DoseResponse onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/optimizer" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Formulation Lab" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <FormulationOptimizer onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/resistance" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Resistance Tracker" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <ResistanceTracker onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/map" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Field Map" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <FieldMap onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/search" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Smart Search" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <SmartSearch onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/data" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Data Management" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <DataManagement onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/trash" element={
            <ErrorBoundary inline>
              <Suspense fallback={<PageLoader />}>
                <Trash onMenuClick={toggleSidebar} />
              </Suspense>
            </ErrorBoundary>
          } />
          <Route path="/settings" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Settings" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <Settings onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/security" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Account Security" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <Security onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/users" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="User Management" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <UserManagement onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/compare" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Compare Trials" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <CompareTrials onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="/migration" element={
            <ErrorBoundary inline>
              <PermissionGuard tabName="Firebase Migration" onMenuClick={toggleSidebar}>
                <Suspense fallback={<PageLoader />}>
                  <MigrationTool onMenuClick={toggleSidebar} />
                </Suspense>
              </PermissionGuard>
            </ErrorBoundary>
          } />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
        </PullToRefresh>

    </main>

      <MobileQuickDock onRefreshData={handleRefreshData} />
      <BottomNav onMoreClick={toggleSidebar} />
      <Toast />
      <LoadingOverlay />
      <PWAStatus />
      <QuotaExceededModal />
      <QuickJumpContainer />

      {getAppState()?.activeConflict && (
        <ConflictResolverModal
          isOpen={!!getAppState()?.activeConflict}
          onClose={() => updateState({ activeConflict: null })}
          conflict={getAppState()?.activeConflict}
          onResolve={handleResolveConflict}
        />
      )}
    </div>
  );
}


// Platform adapter for Web (React DOM)
function WebPlatformAdapter({ children }) {
  const { updateState } = useAppActions();

  React.useEffect(() => {
    window.__appMounted = true;
    // Clear chunk reload attempts counter upon successful load of the main wrapper
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem('chunk_reload_attempts');
      sessionStorage.removeItem('loader_auto_recovered');
    }

    // Setup the platform adapter methods in global state for hooks/services to use
    // NOTE: online/offline listeners are handled exclusively by useSync to avoid duplicate toasts
    updateState({
      isOnline: navigator.onLine,
      platformAdapter: {
        showToast: (msg, type) => toastService.show({ msg, type }),
        showLoading: (show) => loadingService.set(show),
        renderSyncStatus: () => window.dispatchEvent(new CustomEvent('app:sync-status-update'))
      }
    });
  }, [updateState]);

  return children;
}

function App() {
  return (
    <ErrorBoundary>
      <AppStateProvider>
        <ConfirmDialogProvider>
          <HashRouter>
            <Suspense fallback={<PageLoader />}>
              <Routes>
                {/* Public live QR page — no auth required */}
                <Route path="/live/:id" element={<LiveTrialPage />} />
                {/* All authenticated app routes */}
                <Route path="/*" element={<WebPlatformAdapter><AppLayout /></WebPlatformAdapter>} />
              </Routes>
            </Suspense>
          </HashRouter>
        </ConfirmDialogProvider>
      </AppStateProvider>
    </ErrorBoundary>
  );
}

export default App;
