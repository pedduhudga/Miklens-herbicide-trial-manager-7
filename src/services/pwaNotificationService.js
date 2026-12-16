/**
 * PWA Notification Service
 * Sends local/Service-Worker notifications for critical Smart Alerts (e.g. interrupted photo analysis).
 */

import safeStorage from '../utils/safeStorage.js';
import { toastService } from './toastService.js';

const NOTIF_COOLDOWN_PREFIX = 'miklens_notif_sent_';
const DEFAULT_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes

export function isNotificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission() {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

export async function requestNotificationPermission() {
  if (!isNotificationSupported()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

function wasRecentlyNotified(tag, cooldownMs) {
  if (!tag) return false;
  const raw = safeStorage.getItem(`${NOTIF_COOLDOWN_PREFIX}${tag}`);
  if (!raw) return false;
  const last = Number(raw);
  return !Number.isNaN(last) && (Date.now() - last) < cooldownMs;
}

function markNotified(tag) {
  if (!tag) return;
  safeStorage.setItem(`${NOTIF_COOLDOWN_PREFIX}${tag}`, String(Date.now()));
}

/**
 * Show a PWA notification via the active Service Worker (preferred for installed PWAs)
 * with graceful fallback to the standard Notification API.
 */
export async function sendPwaNotification({
  title,
  body,
  tag = 'miklens-smart-alert',
  url = './index.html#/alerts',
  data = {},
  cooldownMs = DEFAULT_COOLDOWN_MS,
  force = false
}) {
  if (!force && wasRecentlyNotified(tag, cooldownMs)) {
    return false;
  }

  const isNativeCapacitor = typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.());
  const supported = isNotificationSupported();

  // Native Capacitor WebView or environments without Web Notification API:
  // prefer Capacitor LocalNotifications plugin, otherwise fall back to in-app toast.
  if (isNativeCapacitor || !supported) {
    const localNotifs = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.LocalNotifications : null;
    if (localNotifs && typeof localNotifs.schedule === 'function') {
      try {
        if (typeof localNotifs.checkPermissions === 'function') {
          const perm = await localNotifs.checkPermissions();
          if (perm?.display !== 'granted' && typeof localNotifs.requestPermissions === 'function') {
            await localNotifs.requestPermissions();
          }
        }
        await localNotifs.schedule({
          notifications: [
            {
              id: Math.max(1, Math.floor(Date.now() % 2147483647)),
              title,
              body: body || '',
              extra: { tag, url, ...data },
            },
          ],
        });
        markNotified(tag);
        return true;
      } catch {
        // Fall through to in-app toast fallback
      }
    }

    const toastMsg = body ? `${title}: ${body}` : String(title || 'Notification');
    toastService.show(toastMsg, 'warning', { duration: 6000 });
    markNotified(tag);
    return true;
  }

  // Respect explicit browser permission state when Web Notifications are supported
  if (Notification.permission !== 'granted') {
    return false;
  }

  const options = {
    body,
    icon: './icons/icon-192x192.png',
    badge: './icons/icon-72x72.png',
    tag,
    renotify: false,
    data: {
      url,
      timestamp: Date.now(),
      ...data
    }
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise(resolve => setTimeout(() => resolve(null), 1500))
      ]);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        markNotified(tag);
        return true;
      }
    }

    const notif = new Notification(title, options);
    notif.onclick = () => {
      try {
        window.focus();
        if (url && url.includes('#')) {
          window.location.hash = url.slice(url.indexOf('#'));
        }
      } catch {
        // ignore focus/hash errors
      }
      notif.close();
    };
    markNotified(tag);
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove expired or malformed notification cooldown keys from localStorage.
 * @param {number} maxAgeMs - Maximum age in milliseconds before a cooldown key expires (default 24h).
 * @returns {number} Number of pruned keys.
 */
export function pruneExpiredNotificationCooldowns(maxAgeMs = 24 * 60 * 60 * 1000) {
  const now = Date.now();
  const notifKeys = safeStorage.keys(NOTIF_COOLDOWN_PREFIX);
  let pruned = 0;
  for (const k of notifKeys) {
    const ts = Number(safeStorage.getItem(k));
    if (!Number.isFinite(ts) || ts <= 0 || (now - ts) >= maxAgeMs) {
      safeStorage.removeItem(k);
      pruned++;
    }
  }
  return pruned;
}

const REMINDER_MILESTONES = [3, 7, 14, 21, 28, 30, 45, 60];
const NATIVE_REMINDER_ID_BASE = 900000;
const NATIVE_REMINDER_MAX_SLOTS = 40;

/**
 * Register Periodic Background Sync ('check-reminders') so installed PWAs
 * can wake up the Service Worker and show due reminder notifications even when closed.
 */
export async function registerBackgroundReminderSync(swReg = null) {
  try {
    if (!swReg && (typeof navigator === 'undefined' || !('serviceWorker' in navigator))) return false;
    if (isNotificationSupported() && Notification.permission !== 'granted') return false;

    const reg = swReg || await Promise.race([
      navigator.serviceWorker.ready,
      new Promise(resolve => setTimeout(() => resolve(null), 1500))
    ]);
    if (!reg || !('periodicSync' in reg)) return false;

    let granted = true;
    if (navigator.permissions?.query) {
      try {
        const status = await navigator.permissions.query({ name: 'periodic-background-sync' });
        granted = status.state === 'granted';
      } catch { /* some browsers don't expose permission name */ }
    }
    if (!granted) return false;

    await reg.periodicSync.register('check-reminders', {
      minInterval: 60 * 60 * 1000, // 1 hour
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Pre-schedule future OS-level LocalNotifications on native Capacitor Android/iOS
 * so observation & photo reminders fire at 08:30 AM local time even when the app is closed.
 */
export async function scheduleNativeReminderNotifications(trials = []) {
  try {
    const isNativeCapacitor = typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.());
    const localNotifs = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.LocalNotifications : null;
    if (!isNativeCapacitor || !localNotifs || typeof localNotifs.schedule !== 'function') {
      return 0;
    }

    if (typeof localNotifs.checkPermissions === 'function') {
      const perm = await localNotifs.checkPermissions();
      if (perm?.display !== 'granted' && typeof localNotifs.requestPermissions === 'function') {
        const req = await localNotifs.requestPermissions();
        if (req?.display !== 'granted') return 0;
      }
    }

    // Clear previously scheduled reminder slots
    if (typeof localNotifs.cancel === 'function') {
      const ids = [];
      for (let i = 1; i <= NATIVE_REMINDER_MAX_SLOTS; i++) {
        ids.push({ id: NATIVE_REMINDER_ID_BASE + i });
      }
      await localNotifs.cancel({ notifications: ids }).catch(() => {});
    }

    if (!Array.isArray(trials) || trials.length === 0) return 0;

    const now = Date.now();
    const horizonMs = now + 7 * 86400000;
    const upcomingByDateKey = new Map();

    const addBucket = (atMs, kind, label) => {
      if (atMs <= now + 60000 || atMs > horizonMs) return;
      const d = new Date(atMs);
      d.setHours(8, 30, 0, 0);
      if (d.getTime() <= now + 60000) {
        d.setDate(d.getDate() + 1);
      }
      const key = `${kind}::${d.toISOString().split('T')[0]}`;
      if (!upcomingByDateKey.has(key)) {
        upcomingByDateKey.set(key, { at: d, kind, labels: [] });
      }
      upcomingByDateKey.get(key).labels.push(label);
    };

    for (const t of trials) {
      if (!t || t._deleted || t.Deleted) continue;
      const isCompleted = t.IsCompleted === true || t.IsCompleted === 'true' || t.ControlFinalized === true || t.AutoFinalized === true;
      if (isCompleted) continue;

      const name = t.FormulationName || 'Trial';
      const cat = String(t.Category || 'herbicide').toLowerCase();

      if (t.Date) {
        const startMs = new Date(t.Date).getTime();
        if (Number.isFinite(startMs) && startMs > 0) {
          let eff = [];
          try { eff = JSON.parse(t.EfficacyDataJSON || '[]'); } catch { eff = []; }
          const maxRecordedDaa = (Array.isArray(eff) ? eff : []).reduce((mx, o) => {
            const d = Number(o?.daa ?? o?.daysAfterApplication ?? -1);
            return Number.isFinite(d) && d > mx ? d : mx;
          }, -1);

          for (const m of REMINDER_MILESTONES) {
            if (maxRecordedDaa < m - 1) {
              const dueMs = startMs + m * 86400000;
              addBucket(dueMs, 'obs', `${name} (DAA ${m})`);
            }
          }
        }
      }

      if (cat === 'herbicide') {
        let photos = [];
        try { photos = JSON.parse(t.WeedPhotosJSON || t.PhotoURLs || '[]'); } catch { photos = []; }
        const photoDates = (Array.isArray(photos) ? photos : [])
          .map((p) => (p?.date ? new Date(p.date).getTime() : 0))
          .filter((ms) => Number.isFinite(ms) && ms > 0);
        const lastPhotoMs = photoDates.length > 0 ? Math.max(...photoDates) : (t.Date ? new Date(t.Date).getTime() : 0);
        if (lastPhotoMs > 0) {
          addBucket(lastPhotoMs + 2 * 86400000, 'photo', name);
        }
      }
    }

    const notifications = [];
    let slot = 1;
    for (const bucket of upcomingByDateKey.values()) {
      if (slot > NATIVE_REMINDER_MAX_SLOTS) break;
      const count = bucket.labels.length;
      const isObs = bucket.kind === 'obs';
      notifications.push({
        id: NATIVE_REMINDER_ID_BASE + slot,
        title: isObs ? 'Observation Reminder Due' : 'Photo Observation Reminder',
        body: count === 1
          ? (isObs ? `${bucket.labels[0]} observation is due today.` : `Capture a photo for "${bucket.labels[0]}" today to prevent auto-finalization.`)
          : (isObs ? `${count} trials have scheduled DAA observations due today.` : `${count} trials need a photo today to prevent auto-finalization.`),
        schedule: { at: bucket.at, allowWhileIdle: true },
        extra: { url: './index.html#/alerts' },
      });
      slot++;
    }

    if (notifications.length > 0) {
      await localNotifs.schedule({ notifications });
    }
    return notifications.length;
  } catch {
    return 0;
  }
}

/**
 * Arm background reminders (PWA Periodic Sync + native OS alarms) and dispatch
 * any immediately due observation/photo reminders without requiring SmartAlerts to be opened.
 */
export async function syncAllReminderNotifications({ trials = [] } = {}) {
  await registerBackgroundReminderSync();
  await scheduleNativeReminderNotifications(trials);

  if (isNotificationSupported() && Notification.permission !== 'granted') {
    return false;
  }
  if (!Array.isArray(trials) || trials.length === 0) return false;

  const now = Date.now();
  const todayKey = new Date(now).toISOString().split('T')[0];
  const dueObs = [];

  for (const t of trials) {
    if (!t || t._deleted || t.Deleted) continue;
    const isCompleted = t.IsCompleted === true || t.IsCompleted === 'true' || t.ControlFinalized === true || t.AutoFinalized === true;
    if (isCompleted || !t.Date) continue;

    const startMs = new Date(t.Date).getTime();
    if (!Number.isFinite(startMs) || startMs <= 0) continue;

    const currentDaa = Math.floor((now - startMs) / 86400000);
    let eff;
    try { eff = JSON.parse(t.EfficacyDataJSON || '[]'); } catch { eff = []; }
    const maxRecordedDaa = (Array.isArray(eff) ? eff : []).reduce((mx, o) => {
      const d = Number(o?.daa ?? o?.daysAfterApplication ?? -1);
      return Number.isFinite(d) && d > mx ? d : mx;
    }, -1);

    const dueMilestone = REMINDER_MILESTONES.find((m) => currentDaa >= m && maxRecordedDaa < m - 1);
    if (dueMilestone !== undefined) {
      dueObs.push({ trial: t, daa: dueMilestone });
    }
  }

  if (dueObs.length > 0) {
    await sendPwaNotification({
      title: 'Observation Reminder Due',
      body: dueObs.length === 1
        ? `${dueObs[0].trial.FormulationName || 'Trial'} has a DAA ${dueObs[0].daa} observation due.`
        : `${dueObs.length} trials have scheduled DAA observations due today.`,
      tag: `obs-due-smart-${todayKey}`,
      url: './index.html#/alerts',
      cooldownMs: 12 * 60 * 60 * 1000,
    });
  }

  return true;
}
