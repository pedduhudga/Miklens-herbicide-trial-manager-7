import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'

// Import audit utilities to initialize window functions for services
import './utils/auditUtils.js'
// Import performance utilities
import './utils/perfUtils.js'
import { setupGlobalQuotaListeners } from './utils/quotaManager.js'

setupGlobalQuotaListeners();

// ─── Real-Time PWA & Webapp Auto-Update Engine ───────────────────────────────
const CURRENT_BUILD_ID = typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev';
const AUTO_RELOAD_GUARD_KEY = 'miklens_pwa_last_reload';
let activeSwReg = null;

async function triggerSafeAutoReload(registration = activeSwReg) {
  try {
    const last = Number(sessionStorage.getItem(AUTO_RELOAD_GUARD_KEY) || 0);
    if (Date.now() - last < 15000) {
      // Prevent any reload loop; fall back to manual Update banner in PWAStatus
      window.dispatchEvent(new CustomEvent('sw-update-available', { detail: registration }));
      return;
    }
    sessionStorage.setItem(AUTO_RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // sessionStorage unavailable; proceed with reload
  }
  // Purge cached index.html / old asset caches so reload ALWAYS loads the new deployment
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch { /* ignore */ }
  window.location.reload();
}

async function checkForNewDeployment(swReg) {
  if (!navigator.onLine) return;
  try {
    if (swReg) {
      await swReg.update().catch(() => {});
    }
    const baseUrl = import.meta.env.BASE_URL || './';
    const versionUrl = `${baseUrl.replace(/\/$/, '')}/version.json?t=${Date.now()}`;
    const res = await fetch(versionUrl, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.buildId && data.buildId !== CURRENT_BUILD_ID && CURRENT_BUILD_ID !== 'dev') {
      if (swReg?.waiting) {
        swReg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
      triggerSafeAutoReload(swReg);
    }
  } catch {
    // Ignore transient network errors while offline/reconnecting
  }
}

if (typeof window !== 'undefined' && import.meta.env.PROD) {
  if ('serviceWorker' in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      triggerSafeAutoReload();
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register((import.meta.env.BASE_URL || './') + 'sw.js', { updateViaCache: 'none' })
        .then((registration) => {
          activeSwReg = registration;

          if (registration.waiting) {
            registration.waiting.postMessage({ type: 'SKIP_WAITING' });
            triggerSafeAutoReload(registration);
          }

          registration.addEventListener('updatefound', () => {
            const newWorker = registration.installing;
            if (newWorker) {
              newWorker.addEventListener('statechange', () => {
                if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                  newWorker.postMessage({ type: 'SKIP_WAITING' });
                  triggerSafeAutoReload(registration);
                }
              });
            }
          });

          checkForNewDeployment(registration);
        })
        .catch((err) => console.log('SW registration note:', err));
    });
  } else {
    window.addEventListener('load', () => checkForNewDeployment(null));
  }

  // Re-check whenever user brings the installed PWA / tab back to foreground or regains network
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkForNewDeployment(activeSwReg);
    }
  });
  window.addEventListener('online', () => checkForNewDeployment(activeSwReg));
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      checkForNewDeployment(activeSwReg);
    }
  }, 60 * 1000);
}

// Auto-heal stale PWA chunk mismatches
if (typeof window !== 'undefined') {
  const handleStaleCache = async (errStr) => {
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
