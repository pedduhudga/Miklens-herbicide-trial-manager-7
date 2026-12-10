/**
 * Safe localStorage wrapper for Safari private mode, Android WebView, and quota-restricted environments.
 */

export function getItem(key, fallback = null) {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const val = localStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch {
    return fallback;
  }
}

export function setItem(key, value) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(key, String(value));
    return true;
  } catch {
    return false;
  }
}

export function removeItem(key) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function getJson(key, fallback = null) {
  try {
    const raw = getItem(key, null);
    if (raw === null || raw === '') return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function setJson(key, value) {
  try {
    return setItem(key, JSON.stringify(value));
  } catch {
    return false;
  }
}

export function keys(prefix = '') {
  try {
    if (typeof localStorage === 'undefined') return [];
    const result = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (!prefix || k.startsWith(prefix))) result.push(k);
    }
    return result;
  } catch {
    return [];
  }
}

export default {
  getItem,
  setItem,
  removeItem,
  getJson,
  setJson,
  keys,
};
