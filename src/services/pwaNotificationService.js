/**
 * PWA Notification Service
 * Sends local/Service-Worker notifications for critical Smart Alerts (e.g. interrupted photo analysis).
 */

import safeStorage from '../utils/safeStorage.js';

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
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }

  if (!force && wasRecentlyNotified(tag, cooldownMs)) {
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
