import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'

// Import audit utilities to initialize window functions for services
import './utils/auditUtils.js'
// Import performance utilities
import './utils/perfUtils.js'
import { setupGlobalQuotaListeners } from './utils/quotaManager.js'
import { logger } from './utils/logger.js';
import safeStorage from './utils/safeStorage.js';
import { fetchWithTimeout } from './utils/fetchWithTimeout.js';

setupGlobalQuotaListeners();

// Auto-recover from stale hashed chunk 404s after a new Vercel deployment
window.addEventListener('vite:preloadError', (event) => {
  try {
    const key = 'miklens_preload_reload';
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, '1');
      event.preventDefault();
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

// ─── Real-Time PWA & Webapp Auto-Update Engine ───────────────────────────────
const CURRENT_BUILD_ID = typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev';
const AUTO_RELOAD_BUILD_KEY = 'miklens_pwa_reloaded_build';
let activeSwReg = null;
const APP_BOOT_TIME = Date.now();

async function applyDeploymentUpdate(registration = activeSwReg, targetBuildId = '', { forceOnResume = false } = {}) {
  // Never interrupt the user if camera is open or if they have been actively using the app (>8s)
  // so unsaved form inputs or field observations are never wiped by an unexpected reload.
  const isCameraOpen = typeof document !== 'undefined' && document.body.classList.contains('camera-active');
  const isActivelyUsing = Date.now() - APP_BOOT_TIME > 8000;

  if (isCameraOpen || isActivelyUsing || !forceOnResume) {
    window.dispatchEvent(new CustomEvent('sw-update-available', { detail: registration }));
    return;
  }

  // Guard: never reload more than once for the same buildId in this tab session
  try {
    const key = targetBuildId || String(Date.now());
    if (targetBuildId && sessionStorage.getItem(AUTO_RELOAD_BUILD_KEY) === key) {
      window.dispatchEvent(new CustomEvent('sw-update-available', { detail: registration }));
      return;
    }
    sessionStorage.setItem(AUTO_RELOAD_BUILD_KEY, key);
  } catch { /* ignore */ }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    window.dispatchEvent(new CustomEvent('sw-update-available', { detail: registration }));
    return;
  }

  // Do NOT delete CacheStorage here: the new Service Worker's activate handler
  // already purges outdated cache versions while preserving its newly precached STATIC_CACHE.
  window.location.reload();
}

function waitForSwActivation(swReg, timeoutMs = 3500) {
  if (!swReg) return Promise.resolve();
  const worker = swReg.waiting || swReg.installing;
  if (!worker) return Promise.resolve();

  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    if (worker.state === 'installed' || worker.state === 'activating') {
      worker.postMessage({ type: 'SKIP_WAITING' });
    }
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed') {
        worker.postMessage({ type: 'SKIP_WAITING' });
      } else if (worker.state === 'activated') {
        done();
      }
    });
  });
}

function getVersionJsonUrl() {
  const baseUrl = import.meta.env.BASE_URL || './';
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    return `${window.location.origin}/version.json?t=${Date.now()}`;
  }
  return `${baseUrl.replace(/\/$/, '')}/version.json?t=${Date.now()}`;
}

let _lastDeploymentCheckAt = 0;

async function checkForNewDeployment(swReg, { forceOnResume = false, manual = false } = {}) {
  if (!navigator.onLine || CURRENT_BUILD_ID === 'dev') return { updated: false };
  const now = Date.now();
  if (!manual && now - _lastDeploymentCheckAt < 10000) {
    return { updated: false };
  }
  _lastDeploymentCheckAt = now;
  try {
    if (swReg) {
      await swReg.update().catch((err) => logger.warn('[PWA] Service worker update check failed:', err?.message || err));
    }
    const res = await fetchWithTimeout(getVersionJsonUrl(), {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    }, 6000);
    if (!res.ok) return { updated: false };
    const data = await res.json();
    if (data?.buildId && data.buildId !== CURRENT_BUILD_ID) {
      await waitForSwActivation(swReg);
      await applyDeploymentUpdate(swReg, data.buildId, { forceOnResume });
      return { updated: true, buildId: data.buildId };
    }
    return { updated: false, buildId: CURRENT_BUILD_ID };
  } catch {
    // Ignore transient network errors while offline/reconnecting
    return { updated: false };
  }
}

async function syncBackgroundUpdateRegistration(swReg) {
  if (!swReg || !('periodicSync' in swReg)) return;
  const enabled = safeStorage.getItem('miklens_bg_auto_update') !== 'false';

  try {
    if (enabled) {
      let granted = true;
      if (navigator.permissions?.query) {
        try {
          const status = await navigator.permissions.query({ name: 'periodic-background-sync' });
          granted = status.state === 'granted';
        } catch { /* some browsers don't expose permission name */ }
      }
      if (granted) {
        await swReg.periodicSync.register('app-update-check', {
          minInterval: 15 * 60 * 1000,
        });
      }
    } else {
      await swReg.periodicSync.unregister('app-update-check');
    }
  } catch {
    // Periodic Background Sync not permitted or not installed as PWA yet
  }
}

if (typeof window !== 'undefined') {
  window.checkNowForAppUpdate = async () => {
    return await checkForNewDeployment(activeSwReg, { forceOnResume: true, manual: true });
  };
  window.addEventListener('miklens:bg-auto-update-changed', () => {
    syncBackgroundUpdateRegistration(activeSwReg);
    if (safeStorage.getItem('miklens_bg_auto_update') !== 'false') {
      checkForNewDeployment(activeSwReg, { forceOnResume: true });
    }
  });
}

if (typeof window !== 'undefined' && import.meta.env.PROD) {
  if ('serviceWorker' in navigator) {
    const hadControllerAtBoot = Boolean(navigator.serviceWorker.controller);
    let refreshing = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // Ignore the initial clients.claim() when no previous SW controller existed
      if (!hadControllerAtBoot || refreshing) return;
      refreshing = true;
      applyDeploymentUpdate(activeSwReg, `sw-${Date.now()}`, { forceOnResume: true });
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register((import.meta.env.BASE_URL || './') + 'sw.js', { updateViaCache: 'none' })
        .then((registration) => {
          activeSwReg = registration;

          if (registration.waiting) {
            registration.waiting.postMessage({ type: 'SKIP_WAITING' });
          }

          registration.addEventListener('updatefound', () => {
            const newWorker = registration.installing;
            if (newWorker) {
              newWorker.addEventListener('statechange', () => {
                if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                  newWorker.postMessage({ type: 'SKIP_WAITING' });
                }
              });
            }
          });

          checkForNewDeployment(registration);
          syncBackgroundUpdateRegistration(registration);
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            import('./services/pwaNotificationService.js')
              .then(({ registerBackgroundReminderSync }) => registerBackgroundReminderSync(registration))
              .catch(() => {});
          }
        })
        .catch((err) => logger.log('SW registration note:', err));
    });
  } else {
    window.addEventListener('load', () => checkForNewDeployment(null));
  }

  // Re-check immediately when returning to the PWA/tab, focusing, or reconnecting
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkForNewDeployment(activeSwReg, { forceOnResume: true });
    }
  });
  window.addEventListener('focus', () => checkForNewDeployment(activeSwReg, { forceOnResume: true }));
  window.addEventListener('online', () => checkForNewDeployment(activeSwReg, { forceOnResume: true }));
  // Idle update poll slowed from 45s -> 5m to cut mobile radio wakeups & battery heat
  // (returning to app / focus / online still checks immediately)
  setInterval(() => {
    if (document.visibilityState === 'visible' && !document.body?.classList?.contains('camera-active')) {
      checkForNewDeployment(activeSwReg);
    }
  }, 5 * 60 * 1000);
}

// Auto-heal stale PWA chunk mismatches
function triggerSafeAutoReload() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    console.warn('[PWA] Skipping auto-reload while offline.');
    return;
  }
  try {
    const key = 'miklens_chunk_heal_reloaded';
    if (sessionStorage.getItem(key) === CURRENT_BUILD_ID) return;
    sessionStorage.setItem(key, CURRENT_BUILD_ID);
  } catch { /* ignore */ }
  window.location.reload();
}

if (typeof window !== 'undefined') {
  const handleStaleCache = async (errStr) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      console.warn('[PWA] Skipping cache purge/reload while offline.');
      return;
    }
    if (errStr.includes('Failed to fetch dynamically imported module') || errStr.includes('Loading chunk')) {
      console.warn('Detected stale cached bundle. Purging PWA caches and refreshing...');
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
        }
      } catch (e) {
        console.warn('Cache purge error:', e);
      }
      triggerSafeAutoReload();
    }
  };

  window.addEventListener('unhandledrejection', (e) => {
    handleStaleCache(String(e?.reason?.message || e?.reason || ''));
  });
  window.addEventListener('error', (e) => {
    handleStaleCache(String(e?.message || e?.error?.message || ''));
  });
}

const rootContainer = document.getElementById('root');
const root = ReactDOM.createRoot(rootContainer);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Flag that React application mounted successfully
window.__appMounted = true;
const initialLoader = document.querySelector('.initial-loader');
if (initialLoader) {
  initialLoader.style.transition = 'opacity 0.25s ease-out';
  initialLoader.style.opacity = '0';
  setTimeout(() => initialLoader.remove(), 250);
}
