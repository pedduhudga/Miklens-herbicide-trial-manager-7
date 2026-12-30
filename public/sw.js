// Service Worker for Miklens Trial Manager PWA
// Version: 3.1.0 - Advanced PWA Engine with Navigation Preload, Immutable Chunk Cache & Instant Offline SPA

const CACHE_NAME = 'trial-manager-v3.1.0';
const STATIC_CACHE = 'static-v3.1.0';
const DYNAMIC_CACHE = 'dynamic-v3.1.0';
const IMAGE_CACHE = 'images-v3.1.0';

// IndexedDB setup via local self-contained Dexie for full offline support (no external CDN dependency)
try {
  importScripts('./vendor/dexie.min.js');
} catch (e) {
  console.warn('[SW] Could not load local Dexie (./vendor/dexie.min.js):', e);
}

const db = new self.Dexie('MiklensTrialManagerDexieDB');
db.version(1).stores({
  trials: 'ID, ProjectID, Date, LastModified',
  projects: 'ID',
  formulations: 'ID',
  ingredients: 'ID',
  organisations: 'ID',
  blocks: 'ID',
  syncQueue: 'id, entityType, entityId, timestamp, status',
  trialPhotos: 'ID',
  conflicts: 'id, entityType, entityId, resolved',
  settings: 'ID'
});
db.version(2).stores({
  sheetMirrorQueue: 'id, action, timestamp'
});
db.version(3).stores({
  geoCache: 'key, type, lat, lon, date, timestamp'
});
db.version(4).stores({
  trash: 'id, entityType, category, deletedAt'
});
db.version(5).stores({
  aiChatSessions: 'id, category, updatedAt, timestamp'
});
db.version(6).stores({
  trials: 'ID, ProjectID, Date, LastModified, Category',
  projects: 'ID, Category',
  formulations: 'ID, Category',
  ingredients: 'ID, Category',
  blocks: 'ID, Category'
});

// Assets injected during build for full offline support and instant loading
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './favicon.svg',
  './vendor/dexie.min.js',
  './icons/icon-192x192.png',
  './icons/icon-512x512.png'
];

// Install event - precache all application bundles with error resilience
self.addEventListener('install', (event) => {
  console.log('[SW] Installing advanced service worker v3.1.0');
  event.waitUntil(
    caches.open(STATIC_CACHE).then(async (cache) => {
      console.log(`[SW] Precaching ${STATIC_ASSETS.length} application assets for instant offline speed`);
      const BATCH_SIZE = 20;
      for (let i = 0; i < STATIC_ASSETS.length; i += BATCH_SIZE) {
        const batch = STATIC_ASSETS.slice(i, i + BATCH_SIZE);
        await Promise.allSettled(
          batch.map(async (url) => {
            try {
              await cache.add(new Request(url, { cache: 'reload' }));
            } catch (err) {
              // Non-fatal: individual asset miss does not fail overall SW install
              console.warn('[SW] Non-fatal precache item skipped:', url, err.message);
            }
          })
        );
      }
    })
  );
  // Activate immediately without waiting for old tabs to close
  self.skipWaiting();
  console.log('[SW] Service worker installed and activated');
});

// Activate event - cleanup old caches & enable Navigation Preload
self.addEventListener('activate', (event) => {
  console.log('[SW] Activating service worker v3.1.0');
  event.waitUntil(
    (async () => {
      // Enable Navigation Preload if supported for zero-latency page loads
      if (self.registration.navigationPreload) {
        try {
          await self.registration.navigationPreload.enable();
          console.log('[SW] Navigation Preload enabled');
        } catch (e) {
          console.warn('[SW] Navigation Preload not supported/enabled:', e);
        }
      }

      // Purge all outdated cache versions
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames.map((cacheName) => {
          if (
            cacheName !== STATIC_CACHE && 
            cacheName !== DYNAMIC_CACHE && 
            cacheName !== IMAGE_CACHE
          ) {
            console.log('[SW] Purging old cache:', cacheName);
            return caches.delete(cacheName);
          }
        })
      );

      // Take control of all open clients immediately
      console.log('[SW] Claiming all clients');
      await self.clients.claim();
    })()
  );
});

// Fetch event - intelligent multi-tier caching strategies
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== 'GET') {
    return;
  }

  // Skip non-http(s)
  if (!url.protocol.startsWith('http')) {
    return;
  }

  // Strictly Network-Only for deployment version check, service worker & PWA manifest
  if (url.pathname.endsWith('/version.json') || url.pathname.endsWith('/sw.js') || url.pathname.endsWith('/manifest.json')) {
    return;
  }

  // CRITICAL: Bypass Service Worker for ALL Firebase / Google Auth / API / Drive / Map Tile traffic
  // Only allow static fonts (fonts.googleapis.com / fonts.gstatic.com) to use Service Worker caching.
  const isGoogleFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (
    !isGoogleFont && (
      url.hostname.includes('drive.google.com') ||
      url.hostname.includes('tile.openstreetmap.org') ||
      url.hostname.includes('googleapis.com') ||
      url.hostname.includes('firebaseio.com') ||
      url.hostname.includes('firebaseapp.com') ||
      url.hostname === 'apis.google.com' ||
      url.hostname === 'accounts.google.com' ||
      url.hostname.includes('script.google.com') ||
      url.hostname.includes('script.googleusercontent.com')
    )
  ) {
    return; // Native browser fetch!
  }

  // 1. Navigation requests (HTML / SPA route changes) - Zero latency via Navigation Preload or Network First with instant SPA fallback
  if (isNavigationRequest(request, url)) {
    event.respondWith(handleNavigationRequest(event, request));
    return;
  }

  // 2. Content-hashed static assets (/assets/*-[hash].js|css) - Pure Cache First (Super Speed, 0ms)
  if (isImmutableHashedAsset(url)) {
    event.respondWith(cacheFirstImmutable(request, STATIC_CACHE));
    return;
  }

  // 3. Other static assets (icons, fonts, static scripts) - Cache First with background revalidation
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // 4. Images - Cache First
  if (isImage(url)) {
    event.respondWith(cacheFirst(request, IMAGE_CACHE));
    return;
  }

  // 5. API requests - Network First
  if (isApiRequest(url)) {
    event.respondWith(networkFirst(request, DYNAMIC_CACHE));
    return;
  }

  // 6. Other requests - Stale While Revalidate
  event.respondWith(staleWhileRevalidate(request, DYNAMIC_CACHE));
});

// Helper: Check if request is navigation / HTML
function isNavigationRequest(request, url) {
  return request.mode === 'navigate' ||
         url.pathname === '/' ||
         url.pathname.endsWith('/index.html') ||
         request.headers.get('accept')?.includes('text/html');
}

// Helper: Check if asset is an immutable hashed Vite bundle
function isImmutableHashedAsset(url) {
  return url.pathname.includes('/assets/') && /\-[A-Za-z0-9_\-]{6,}\.(js|css|woff2|png|svg)$/.test(url.pathname);
}

// Handler for Navigation requests: Network-First so new deployments appear in real time,
// falling back to cached App Shell (./index.html) immediately when offline.
async function handleNavigationRequest(event, request) {
  try {
    // Always bypass browser HTTP cache with a strict 4s mobile timeout so stalled sockets fall back to cached shell fast
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timerId = controller ? setTimeout(() => controller.abort(), 4000) : null;
    let networkResponse;
    try {
      networkResponse = await fetch(request, {
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      });
    } finally {
      if (timerId) clearTimeout(timerId);
    }
    if (networkResponse && networkResponse.ok) {
      const dynamicCache = await caches.open(DYNAMIC_CACHE);
      dynamicCache.put(request, networkResponse.clone()).catch(() => {});
      const staticCache = await caches.open(STATIC_CACHE);
      staticCache.put('./index.html', networkResponse.clone()).catch(() => {});
      staticCache.put('./', networkResponse.clone()).catch(() => {});
      return networkResponse;
    }
  } catch (err) {
    // Offline or transient network error — fall back to cached shell below
  }

  const cachedIndex =
    await caches.match(request, { ignoreSearch: true }) ||
    await caches.match('./index.html', { ignoreSearch: true }) ||
    await caches.match('/index.html', { ignoreSearch: true }) ||
    await caches.match('./', { ignoreSearch: true }) ||
    await caches.match('/', { ignoreSearch: true });
  if (cachedIndex) {
    return cachedIndex;
  }

  return new Response(
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline - Miklens Trial Manager</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}main{max-width:420px;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;box-shadow:0 4px 20px rgba(15,23,42,.06)}h1{font-size:1.25rem;margin:0 0 8px}p{font-size:.95rem;color:#475569;margin:0 0 20px}button{background:#10b981;color:#fff;border:0;border-radius:10px;padding:10px 20px;font-weight:600;cursor:pointer}</style></head><body><main><h1>You are offline</h1><p>Miklens Trial Manager is offline and this page has not been cached yet. Reconnect to load it.</p><button onclick="window.location.reload()">Retry</button></main></body></html>',
    {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    }
  );
}

// Strategy: Cache First for immutable content-hashed Vite chunks (/assets/index-*.js)
async function cacheFirstImmutable(request, cacheName = STATIC_CACHE) {
  const cachedResponse = await caches.match(request, { ignoreSearch: true });
  if (cachedResponse) {
    return cachedResponse; // 0ms Instant Response!
  }

  try {
    const networkResponse = await fetch(request);
    if (networkResponse && (networkResponse.ok || networkResponse.type === 'opaque')) {
      const cache = await caches.open(cacheName);
      cache.put(request, networkResponse.clone()).catch(() => {});
    }
    return networkResponse;
  } catch (error) {
    console.warn('[SW] Immutable fetch failed:', request.url);
    throw error;
  }
}

// Helper: Check if request is for static asset (including fonts and CDNs)
function isStaticAsset(url) {
  const staticExtensions = ['.js', '.css', '.woff', '.woff2', '.ttf', '.eot', '.svg'];
  return staticExtensions.some(ext => url.pathname.endsWith(ext)) ||
         url.hostname.includes('fonts.googleapis.com') ||
         url.hostname.includes('fonts.gstatic.com') ||
         url.hostname.includes('cdnjs.cloudflare.com') ||
         url.hostname.includes('cdn.jsdelivr.net') ||
         url.hostname.includes('unpkg.com') ||
         url.pathname.includes('/static/') ||
         url.pathname.includes('/icons/');
}

// Helper: Check if request is for image
function isImage(url) {
  const imageExtensions = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico'];
  return imageExtensions.some(ext => url.pathname.toLowerCase().endsWith(ext)) ||
         url.href.includes('data:image') ||
         url.href.includes('blob:') ||
         url.pathname.includes('/thumbnail') ||
         url.search.includes('sz=w') ||
         url.hostname.includes('googleusercontent.com') ||
         url.hostname.includes('images.weserv.nl');
}

// Helper: Check if request is API call
function isApiRequest(url) {
  return url.href.includes('googleapis.com') ||
         url.href.includes('firebaseio.com') ||
         url.href.includes('script.google.com') ||
         url.href.includes('/api/');
}

// Strategy: Cache First - Check cache, fallback to network
async function cacheFirst(request, cacheName = STATIC_CACHE) {
  const cachedResponse = await caches.match(request, { ignoreSearch: true });
  if (cachedResponse) {
    // Update cache in background
    fetchAndCache(request, cacheName);
    return cachedResponse;
  }
  
  try {
    const networkResponse = await fetch(request);
    if (networkResponse && (networkResponse.ok || networkResponse.type === 'opaque')) {
      const cache = await caches.open(cacheName);
      cache.put(request, networkResponse.clone()).catch(() => {});
    }
    return networkResponse;
  } catch (error) {
    console.warn('[SW] Cache First failed for:', request.url);
    try {
      const requestUrl = new URL(request.url, self.location.origin);
      if (isImage(requestUrl)) {
        // Check if photo exists in dedicated field trial photos cache
        const photoCache = await caches.open('trial-photos-v3.1.0');
        const fallbackPhoto = await photoCache.match(request);
        if (fallbackPhoto) return fallbackPhoto;
      }
    } catch {}
    return Response.error();
  }
}

// Strategy: Network First - Try network, fallback to cache
async function networkFirst(request, cacheName = DYNAMIC_CACHE) {
  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch (error) {
    console.log('[SW] Network failed, trying cache for:', request.url);
    const cachedResponse = await caches.match(request);
    if (cachedResponse) {
      return cachedResponse;
    }
    throw error;
  }
}

// Strategy: Stale While Revalidate - Return cached, update in background
async function staleWhileRevalidate(request, cacheName = DYNAMIC_CACHE) {
  const cachedResponse = await caches.match(request);
  
  const fetchPromise = fetch(request).then((networkResponse) => {
    if (networkResponse && networkResponse.ok) {
      // Clone BEFORE caching so the original body stream is not consumed
      const responseToCache = networkResponse.clone();
      caches.open(cacheName).then(cache => {
        cache.put(request, responseToCache);
      }).catch(() => {});
    }
    return networkResponse;
  }).catch((err) => {
    if (cachedResponse) return cachedResponse;
    // Return valid response object instead of null to prevent ServiceWorker FetchEvent unhandled rejection
    return new Response('Network error', { 
      status: 503, 
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/plain' }
    });
  });
  
  // Return cached immediately, update if network succeeds
  return cachedResponse || fetchPromise;
}

// Helper: Fetch and cache a request
async function fetchAndCache(request, cacheName) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    console.warn('[SW] Fetch failed:', error);
  }
}

// Background Sync for offline data
self.addEventListener('sync', (event) => {
  console.log('[SW] Background sync:', event.tag);
  if (event.tag.startsWith('background-sync')) {
    event.waitUntil(syncTrialData());
  }
});

// Push notifications
self.addEventListener('push', (event) => {
  if (!event.data) return;
  
  const data = event.data.json();
  const options = {
    body: data.body || 'New update available',
    icon: './icons/icon-192x192.png',
    badge: './icons/icon-72x72.png',
    vibrate: [100, 50, 100],
    data: {
      url: data.url || '/',
      dateOfArrival: Date.now(),
    },
    actions: [
      { action: 'open', title: 'Open App' },
      { action: 'dismiss', title: 'Dismiss' }
    ],
    tag: data.tag || 'default',
    renotify: true,
  };
  
  event.waitUntil(
    self.registration.showNotification(data.title || 'Trial Manager', options)
  );
});

// Notification click handling
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || './index.html#/alerts';

  if (event.action === 'open' || !event.action) {
    event.waitUntil(
      (async () => {
        const allClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of allClients) {
          if ('focus' in client) {
            await client.focus();
            if ('navigate' in client && targetUrl) {
              try {
                await client.navigate(targetUrl);
              } catch {}
            }
            return;
          }
        }
        return clients.openWindow(targetUrl);
      })()
    );
  }
});

// Message handling from main app
self.addEventListener('message', (event) => {
  const { type, data } = event.data || {};
  
  if (type === 'SKIP_WAITING') {
    console.log('[SW] Skipping waiting via client message');
    self.skipWaiting();
  } else if (type === 'CACHE_URL') {
    // Allow app to request caching of specific URLs
    caches.open(DYNAMIC_CACHE).then(cache => {
      cache.add(data.url);
    });
  } else if (type === 'CLEAR_CACHE') {
    // Clear all caches (e.g., on logout or data reset)
    caches.keys().then(names => Promise.all(names.map(c => caches.delete(c))));
  } else if (type === 'GET_VERSION') {
    // Return current SW version
    event.ports[0]?.postMessage({ version: CACHE_NAME });
  } else if (type === 'CHECK_REMINDERS') {
    event.waitUntil?.(checkAndNotifyRemindersInBackground());
  }
});

// Periodic background sync (if supported)
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'sync-data') {
    event.waitUntil(syncTrialData());
  } else if (event.tag === 'app-update-check') {
    event.waitUntil(checkAndApplySwUpdateInBackground());
  } else if (event.tag === 'check-reminders') {
    event.waitUntil(checkAndNotifyRemindersInBackground());
  }
});

async function checkAndNotifyRemindersInBackground() {
  try {
    if (self.Notification?.permission !== 'granted') return;

    await db.open();
    const trials = await db.trials.toArray();
    if (!Array.isArray(trials) || trials.length === 0) return;

    const now = Date.now();
    const todayKey = new Date(now).toISOString().split('T')[0];
    const cooldownRec = (await db.settings.get('sw_notif_cooldowns').catch(() => null)) || { ID: 'sw_notif_cooldowns', map: {} };
    const cooldownMap = { ...(cooldownRec.map || {}) };
    const COOLDOWN_MS = 12 * 60 * 60 * 1000;

    const canSend = (tag) => {
      const last = Number(cooldownMap[tag] || 0);
      return !last || (now - last) >= COOLDOWN_MS;
    };

    const milestones = [3, 7, 14, 21, 28, 30, 45, 60];
    const photoReminderTrials = [];
    const obsDueTrials = [];
    let pendingPhotoCount = 0;

    for (const t of trials) {
      if (!t || t._deleted || t.Deleted) continue;
      const isCompleted = t.IsCompleted === true || t.IsCompleted === 'true' || t.ControlFinalized === true || t.AutoFinalized === true;
      if (isCompleted) continue;

      const cat = String(t.Category || 'herbicide').toLowerCase();
      let eff = [];
      try { eff = JSON.parse(t.EfficacyDataJSON || '[]'); } catch { eff = []; }
      let photos = [];
      try { photos = JSON.parse(t.WeedPhotosJSON || t.PhotoURLs || '[]'); } catch { photos = []; }

      // Count pending/interrupted AI photos
      if (Array.isArray(photos)) {
        for (const p of photos) {
          if (p && (p.aiStatus === 'pending' || p.aiStatus === 'interrupted' || p.aiStatus === 'failed')) {
            pendingPhotoCount++;
          }
        }
      }

      // Check 2-day herbicide photo reminder
      if (cat === 'herbicide') {
        const photoDates = (Array.isArray(photos) ? photos : [])
          .map((p) => (p?.date ? new Date(p.date).getTime() : 0))
          .filter((ms) => Number.isFinite(ms) && ms > 0);
        const lastPhotoMs = photoDates.length > 0 ? Math.max(...photoDates) : (t.Date ? new Date(t.Date).getTime() : 0);
        if (lastPhotoMs > 0) {
          const daysSincePhoto = Math.floor((now - lastPhotoMs) / 86400000);
          if (daysSincePhoto >= 2) {
            photoReminderTrials.push(t);
          }
        }
      }

      // Check DAA observation due milestones
      if (t.Date) {
        const startMs = new Date(t.Date).getTime();
        if (Number.isFinite(startMs) && startMs > 0) {
          const currentDaa = Math.floor((now - startMs) / 86400000);
          const maxRecordedDaa = (Array.isArray(eff) ? eff : []).reduce((mx, o) => {
            const d = Number(o?.daa ?? o?.daysAfterApplication ?? -1);
            return Number.isFinite(d) && d > mx ? d : mx;
          }, -1);
          const dueMilestone = milestones.find((m) => currentDaa >= m && maxRecordedDaa < m - 1);
          if (dueMilestone !== undefined) {
            obsDueTrials.push({ trial: t, daa: dueMilestone });
          }
        }
      }
    }

    let updatedCooldowns = false;

    if (obsDueTrials.length > 0) {
      const tag = `obs-due-bg-${todayKey}`;
      if (canSend(tag)) {
        const body = obsDueTrials.length === 1
          ? `${obsDueTrials[0].trial.FormulationName || 'Trial'} has a DAA ${obsDueTrials[0].daa} observation due.`
          : `${obsDueTrials.length} trials have scheduled DAA observations due today.`;
        await self.registration.showNotification('Observation Reminder Due', {
          body,
          icon: './icons/icon-192x192.png',
          badge: './icons/icon-72x72.png',
          tag,
          data: { url: './index.html#/alerts', timestamp: now }
        });
        cooldownMap[tag] = now;
        updatedCooldowns = true;
      }
    }

    if (photoReminderTrials.length > 0) {
      const tag = `photo-reminder-bg-${todayKey}`;
      if (canSend(tag)) {
        const body = photoReminderTrials.length === 1
          ? `Trial "${photoReminderTrials[0].FormulationName || 'Trial'}" needs a photo today to prevent auto-finalization.`
          : `${photoReminderTrials.length} trials need a photo today to prevent auto-finalization.`;
        await self.registration.showNotification('Photo Observation Reminder', {
          body,
          icon: './icons/icon-192x192.png',
          badge: './icons/icon-72x72.png',
          tag,
          data: { url: './index.html#/alerts', timestamp: now }
        });
        cooldownMap[tag] = now;
        updatedCooldowns = true;
      }
    }

    if (pendingPhotoCount > 0) {
      const tag = `photo-pending-bg-${todayKey}`;
      if (canSend(tag)) {
        await self.registration.showNotification('Pending Photo Analysis', {
          body: `${pendingPhotoCount} photo(s) are waiting for AI observation capture.`,
          icon: './icons/icon-192x192.png',
          badge: './icons/icon-72x72.png',
          tag,
          data: { url: './index.html#/alerts', timestamp: now }
        });
        cooldownMap[tag] = now;
        updatedCooldowns = true;
      }
    }

    if (updatedCooldowns) {
      await db.settings.put({ ID: 'sw_notif_cooldowns', map: cooldownMap }).catch(() => {});
    }
  } catch (err) {
    console.warn('[SW] Background reminder check failed:', err);
  }
}

async function checkAndApplySwUpdateInBackground() {
  try {
    console.log('[SW] Background periodic update check running...');
    await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' }).catch(() => {});
    if (self.registration && typeof self.registration.update === 'function') {
      await self.registration.update();
    }
    const indexRes = await fetch('./index.html', { cache: 'no-store' }).catch(() => null);
    if (indexRes && indexRes.ok) {
      const staticCache = await caches.open(STATIC_CACHE);
      await staticCache.put('./index.html', indexRes.clone()).catch(() => {});
    }
  } catch (err) {
    console.warn('[SW] Background update check failed:', err);
  }
}

async function syncTrialData() {
  try {
    console.log('[SW] Syncing trial data via Background Sync API...');
    const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    
    // Notify foreground client to trigger its sync logic
    for (const client of clientsList) {
      client.postMessage({ type: 'TRIGGER_SYNC' });
    }
    
    // Process background sync directly if needed
    await db.open();
    const appSettingsRecord = await db.settings.get('appSettings');
    if (!appSettingsRecord || !appSettingsRecord.settings?.scriptUrl) {
      console.log('[SW] No settings found. Postponing background sync.');
      return;
    }

    const { settings, auth } = appSettingsRecord;
    const pendingItems = await db.syncQueue.toArray();
    const filterPending = pendingItems.filter(item => item && item.action && (item.status === 'pending' || item.status === 'failed'));

    if (filterPending.length === 0) {
      console.log('[SW] No pending action items in syncQueue.');
      return;
    }

    console.log(`[SW] Found ${filterPending.length} pending items to sync directly.`);

    for (const item of filterPending) {
      await db.syncQueue.update(item.id, { status: 'uploading', lastAttempt: new Date().toISOString() });
      clientsList.forEach(c => c.postMessage({ type: 'SYNC_PROGRESS', id: item.id, status: 'uploading' }));

      const effectiveFolderId = (auth && (auth.user?.personalDriveFolderId || auth.personalDriveFolderId)) || settings.folderId;
      let authObject = undefined;
      if (auth) {
        authObject = auth.user ? { ...auth.user, token: auth.token } : { ...auth };
        const resolvedUid = authObject.uid || auth.uid || authObject.ID || authObject.id;
        if (resolvedUid && !authObject.ID) authObject.ID = resolvedUid;
        if (authObject.token && authObject.Token === undefined) authObject.Token = authObject.token;
        if (authObject.Token && authObject.token === undefined) authObject.token = authObject.Token;
      }

      const fullPayload = {
        ...(item.payload || {}),
        spreadsheetId: settings.sheetId,
        folderId: effectiveFolderId,
      };

      const body = JSON.stringify({
        action: item.action,
        payload: fullPayload,
        auth: authObject,
        appSecretToken: settings.appSecretToken
      });

      try {
        const response = await fetch(settings.scriptUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body
        });

        if (!response.ok) {
          throw new Error(`HTTP error ${response.status}`);
        }

        const resJson = await response.json();
        const isError = resJson?.status === 'error' || resJson?.success === false || resJson?.data?.status === 'error';

        if (isError) {
          const errorMsg = resJson?.message || 'Server error';
          throw new Error(errorMsg);
        }

        await db.syncQueue.delete(item.id);
        clientsList.forEach(c => c.postMessage({ type: 'SYNC_SUCCESS', id: item.id }));
        console.log(`[SW] Successfully synced item: ${item.action}`);
      } catch (err) {
        console.error('[SW] Sync item failed:', item.id, err);
        const nextAttempts = (item.attempts || 0) + 1;
        const status = nextAttempts >= 5 ? 'failed' : 'pending';
        await db.syncQueue.update(item.id, {
          status,
          attempts: nextAttempts,
          lastError: err.message || String(err)
        });
        clientsList.forEach(c => c.postMessage({ type: 'SYNC_FAILED', id: item.id, error: err.message }));
      }
    }
  } catch (error) {
    console.error('[SW] Sync failed:', error);
  }
}

console.log('[SW] Service Worker loaded');