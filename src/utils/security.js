/**
 * Core Security Utilities for Miklens Agronomic Trial Manager
 * Handles cache purging, prototype-pollution-safe JSON sanitization,
 * URL validation, spreadsheet formula injection prevention, and XSS escaping.
 */

import safeStorage from './safeStorage.js';

const SENSITIVE_STORAGE_KEYS = [
  'appAuth',
  'syncQueue',
  'trial_draft_recovery',
  'trial_draft_unsaved',
  'activeCategory',
];

const SENSITIVE_SETTING_SECRET_KEYS = [
  'apiKeys',
  'groqApiKeys',
  'geminiApiKey',
  'groqApiKey',
  'mistralApiKey',
  'openWeatherMapKey',
  'openWeatherApiKey',
  'agAnalyticsKey',
  'appSecretToken',
];

const AUTH_DEVICE_PRESERVED_KEYS = new Set([
  'miklens_trial_device_id',
  'miklens_bg_auto_update',
  'pwa_install_dismissed_until',
]);

/**
 * Purges all sensitive trial data and credentials from browser caches
 * (localStorage, sessionStorage, IndexedDB, and CacheStorage) on logout or idle timeout.
 * Never deletes active Firebase Auth/Firestore IndexedDB databases or SW static precache
 * while SDK connections are open (which triggers `onblocked` IDB deadlocks on Mobile PWAs).
 */
export async function purgeAllSensitiveBrowserCaches({ preserveSessionAuth = false } = {}) {
  try {
    for (const key of SENSITIVE_STORAGE_KEYS) {
      if (!preserveSessionAuth || key !== 'appAuth') {
        safeStorage.removeItem(key);
        try { sessionStorage.removeItem(key); } catch { /* ignore */ }
      }
    }

    // Strip sensitive API tokens/keys from appSettings while preserving firebaseConfig/firebaseEnabled
    // so the user stays connected cleanly for re-login without losing server config.
    if (!preserveSessionAuth) {
      const savedSettings = safeStorage.getJson('appSettings', null);
      if (savedSettings && typeof savedSettings === 'object') {
        const cleanedSettings = { ...savedSettings };
        for (const secretKey of SENSITIVE_SETTING_SECRET_KEYS) {
          if (secretKey in cleanedSettings) {
            cleanedSettings[secretKey] = Array.isArray(cleanedSettings[secretKey]) ? [] : '';
          }
        }
        safeStorage.setJson('appSettings', cleanedSettings);
      }
    }

    // Remove transient Firebase / user keys left in localStorage (preserve device identity & SW prefs)
    const lsKeys = safeStorage.keys().filter(
      (k) =>
        (k.startsWith('firebase:') || k.startsWith('miklens_')) &&
        !AUTH_DEVICE_PRESERVED_KEYS.has(k)
    );
    lsKeys.forEach((k) => safeStorage.removeItem(k));

    // Purge only dynamic/photo CacheStorage caches; keep static-* / trial-manager-* app shell caches intact
    if (typeof caches !== 'undefined' && caches.keys) {
      try {
        const names = await caches.keys();
        const dataCaches = names.filter(
          (name) => !name.startsWith('static-') && !name.startsWith('trial-manager-')
        );
        await Promise.all(dataCaches.map((name) => caches.delete(name)));
      } catch { /* ignore */ }
    }

    // Clear app offline IndexedDB stores safely without deleting live Firebase SDK IDBs (`firebaseLocalStorageDb`, `firestore/...`)
    if (typeof indexedDB !== 'undefined') {
      try {
        const { db } = await import('../services/dexieDB.js');
        if (db && Array.isArray(db.tables)) {
          await Promise.all(
            db.tables
              .filter((t) => t && t.name !== 'settings')
              .map((t) => t.clear().catch(() => {}))
          );
        }
      } catch { /* ignore */ }

      const deleteLegacyDb = (name) => new Promise((resolve) => {
        try {
          const req = indexedDB.deleteDatabase(name);
          req.onsuccess = () => resolve();
          req.onerror = () => resolve();
          req.onblocked = () => resolve();
        } catch {
          resolve();
        }
      });
      await Promise.all(['HerbicideTrialOfflineDB'].map(deleteLegacyDb));
    }
  } catch { /* ignore */ }
}

/**
 * Recursively clones JSON data while stripping prototype-pollution keys
 * (__proto__, constructor, prototype) and bounding nesting depth.
 */
export function sanitizeJsonObject(value, depth = 0) {
  if (depth > 16) return null;
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === 'string' || t === 'number' || t === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonObject(item, depth + 1));
  }
  if (t === 'object') {
    const out = {};
    for (const key of Object.keys(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      out[key] = sanitizeJsonObject(value[key], depth + 1);
    }
    return out;
  }
  return null;
}

/**
 * Validates that a Google Apps Script Web App URL uses HTTPS and an official Google Apps Script host.
 */
export function isValidAppsScriptUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'script.google.com' || host === 'script.googleusercontent.com';
  } catch {
    return false;
  }
}

/**
 * Validates Firebase Web configuration object fields.
 */
export function isValidFirebaseConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  const apiKeyOk = typeof cfg.apiKey === 'string' && /^[A-Za-z0-9_-]{20,80}$/.test(cfg.apiKey.trim());
  const projectIdOk = typeof cfg.projectId === 'string' && /^[a-z0-9-]{4,64}$/.test(cfg.projectId.trim());
  const appIdOk = !cfg.appId || (typeof cfg.appId === 'string' && /^[0-9]+:[0-9]+:web:[a-f0-9]+$/i.test(cfg.appId.trim()));
  const authDomainOk = !cfg.authDomain || (typeof cfg.authDomain === 'string' && /^[a-z0-9.-]+$/i.test(cfg.authDomain.trim()));
  return apiKeyOk && projectIdOk && appIdOk && authDomainOk;
}

/**
 * Prevents CSV / Excel Formula Injection (DDE / formula execution when opened in spreadsheets).
 * Numeric values are preserved; strings starting with =, +, -, @, tab, or CR are prefixed with `'`.
 */
export function sanitizeSpreadsheetCell(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * Escapes HTML special characters to prevent XSS in string templates.
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Safely opens an external HTTPS URL in a new tab with noopener,noreferrer.
 */
export function safeOpenExternalUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return;
    window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
  } catch {
    // Ignore malformed URLs
  }
}
