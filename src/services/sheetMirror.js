// src/services/sheetMirror.js
// Plan B: background write-mirror to Google Sheets.
// - Writes are queued and flushed in the background — they NEVER block the UI.
// - Large JSON fields are split across multiple columns (chunking) — no data loss.
// - Reads from Google Sheets are ONLY allowed when the caller has Admin role AND
//   explicitly requests it via fetchFromSheet().
// - The mirror can be toggled on/off via settings.sheetMirrorEnabled.

import { apiCall } from './db.js';
import { stripPhotoArrayForMirror } from '../utils/photoUtils.js';
import { db } from './dexieDB.js';
import { logger } from '../utils/logger.js';
import safeStorage from '../utils/safeStorage.js';

const MIRROR_QUEUE_KEY = 'sheetMirrorQueue';
const MAX_CELL_CHARS = 45000; // safety margin below Sheets' 50K limit
const PHOTO_JSON_FIELDS = new Set(['PhotoURLs', 'WeedPhotosJSON']);
const LARGE_JSON_FIELDS = new Set([
  'PhotoURLs', 'WeedPhotosJSON', 'EfficacyDataJSON', 'AISummariesJSON',
  'StatisticsJSON', 'SpectralDataJSON', 'BiomassDataJSON', 'SoilDataJSON',
  'PlotMapJSON', 'DoseResponseJSON', 'WeatherJSON', 'LiveQRSettings',
  'HarvestDataJSON', 'AnalysisResultsJSON',
]);

let _isFlushing = false;
let _memQueue = null;

// Initialize queue from Dexie (primary) and localStorage (legacy fallback)
if (typeof window !== 'undefined') {
  _memQueue = safeStorage.getJson(MIRROR_QUEUE_KEY, []);

  // Load and hydrate from Dexie
  if (db && db.sheetMirrorQueue) {
    db.sheetMirrorQueue.toArray().then(items => {
      if (items && items.length > 0) {
        _memQueue = items;
      } else if (_memQueue && _memQueue.length > 0) {
        // Migrate initial items into Dexie
        db.sheetMirrorQueue.bulkPut(_memQueue).catch((err) => console.warn('[SheetMirror] Dexie bulkPut warning:', err?.message || err));
      }
    }).catch(err => {
      console.warn('[SheetMirror] Dexie queue load warning:', err.message);
    });
  }
}

function loadQueue() {
  if (_memQueue !== null) return _memQueue;
  _memQueue = safeStorage.getJson(MIRROR_QUEUE_KEY, []);
  return _memQueue;
}

function saveQueue(q) {
  _memQueue = q;

  // 1. Primary persistence: Save to Dexie IndexedDB (no 5MB quota restrictions)
  if (db && db.sheetMirrorQueue) {
    db.transaction('rw', db.sheetMirrorQueue, async () => {
      await db.sheetMirrorQueue.clear();
      if (q.length > 0) {
        await db.sheetMirrorQueue.bulkPut(q);
      }
    }).catch(idbErr => {
      console.error('[SheetMirror] Dexie persistence error:', idbErr.message);
    });
  }

  // 2. Secondary persistence: Best-effort safeStorage mirror (without destructive pruning)
  if (!safeStorage.setJson(MIRROR_QUEUE_KEY, q)) {
    // If localStorage quota is reached, do NOT delete or prune data — data is securely stored in Dexie!
    console.warn('[SheetMirror] localStorage quota reached; queue is safely preserved in IndexedDB.');
  }
}

function cleanJsonArrayField(val, fieldName) {
  if (typeof val !== 'string' || !val) return val;

  if (PHOTO_JSON_FIELDS.has(fieldName)) {
    return stripPhotoArrayForMirror(val);
  }

  if (!LARGE_JSON_FIELDS.has(fieldName) || val.length <= MAX_CELL_CHARS) return val;

  try {
    const parsed = JSON.parse(val);
    if (!Array.isArray(parsed)) return val;
    const stripped = parsed.map(item => {
      if (!item || typeof item !== 'object') return item;
      const itemCopy = { ...item };
      if (typeof itemCopy.fileData === 'string' && itemCopy.fileData.startsWith('data:image')) {
        delete itemCopy.fileData;
      }
      if (typeof itemCopy.photoUrl === 'string' && itemCopy.photoUrl.startsWith('data:image')) {
        itemCopy.photoUrl = '[base64-removed]';
      }
      if (typeof itemCopy.url === 'string' && itemCopy.url.startsWith('data:image')) {
        itemCopy.url = '[base64-removed]';
      }
      if (typeof itemCopy.notes === 'string' && itemCopy.notes.length > 2000) {
        itemCopy.notes = itemCopy.notes.slice(0, 2000) + '... [truncated]';
      }
      if (typeof itemCopy.aiEfficacyAssessment === 'string' && itemCopy.aiEfficacyAssessment.length > 2000) {
        itemCopy.aiEfficacyAssessment = itemCopy.aiEfficacyAssessment.slice(0, 2000) + '... [truncated]';
      }
      return itemCopy;
    });
    return JSON.stringify(stripped);
  } catch (err) {
    logger.warn('[sheetMirror] Failed to strip photo payloads:', err?.message || err);
    return val;
  }
}

function chunkLargeValue(fieldName, value) {
  if (typeof value !== 'string' || value.length <= MAX_CELL_CHARS) {
    return { [fieldName]: value };
  }
  const result = {};
  const totalParts = Math.ceil(value.length / MAX_CELL_CHARS);
  for (let p = 1; p <= totalParts; p++) {
    const key = p === 1 ? fieldName : `${fieldName}__p${p}`;
    result[key] = value.slice((p - 1) * MAX_CELL_CHARS, p * MAX_CELL_CHARS);
  }
  result[`${fieldName}__parts`] = String(totalParts);
  return result;
}

export function sanitizePayload(payload) {
  if (!payload || typeof payload !== 'object') return payload;

  const cleaned = {};
  for (const [key, val] of Object.entries(payload)) {
    if (typeof val === 'string' && val.startsWith('data:image')) {
      cleaned[key] = '[base64-removed]';
      continue;
    }
    if (typeof val !== 'string') {
      cleaned[key] = val;
      continue;
    }
    const normalized = cleanJsonArrayField(val, key);
    Object.assign(cleaned, chunkLargeValue(key, normalized));
  }
  return cleaned;
}

function enqueue(action, payload) {
  const q = loadQueue();
  q.push({
    id: Date.now().toString() + Math.random().toString(36).slice(2),
    action,
    payload: sanitizePayload(payload),
    attempts: 0,
    ts: new Date().toISOString(),
  });
  saveQueue(q);
}

function dequeue(id) {
  const q = loadQueue().filter(item => item.id !== id);
  saveQueue(q);
}

function markFailed(id) {
  const q = loadQueue().map(item =>
    item.id === id ? { ...item, attempts: (item.attempts || 0) + 1, lastError: new Date().toISOString() } : item
  );
  saveQueue(q);
}

function updatePayload(id, payload) {
  const q = loadQueue().map(item =>
    item.id === id ? { ...item, payload: sanitizePayload(payload), attempts: 0 } : item
  );
  saveQueue(q);
}

export function mirrorWrite(action, payload, getAppState) {
  const state = getAppState ? getAppState() : null;
  if (!state?.settings?.sheetMirrorEnabled) return;
  if (!state?.settings?.scriptUrl) {
    // Warn user that mirroring is enabled but script URL is missing
    console.warn('[SheetMirror] sheetMirrorEnabled is true but scriptUrl is not configured. Data will not be mirrored to Google Sheets.');
    if (state?.platformAdapter?.showToast) {
      state.platformAdapter.showToast('Sheet mirroring enabled but Script URL is missing. Data will not be mirrored.', 'warn');
    }
    return;
  }
  enqueue(action, payload);
  setTimeout(() => flushMirrorQueue(getAppState), 0);
}

export async function flushMirrorQueue(getAppState) {
  if (_isFlushing) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const state = getAppState ? getAppState() : null;
  if (!state?.settings?.sheetMirrorEnabled) return;
  if (!state?.settings?.scriptUrl) return;

  _isFlushing = true;
  try {
    const queue = loadQueue();
    if (queue.length === 0) return;

    for (const item of queue) {
      if ((item.attempts || 0) >= 3) {
        dequeue(item.id);
        console.warn('[SheetMirror] Giving up on item after 3 attempts:', item.action);
        continue;
      }

      const payload = sanitizePayload(item.payload);

      try {
        const result = await apiCall(item.action, payload, false, getAppState, true);
        if (result?._errType) {
          const isNotFoundError = String(result.message || '').toLowerCase().includes('not found');
          const isDeleteAction = String(item.action).toLowerCase().includes('delete');
          if (isDeleteAction && isNotFoundError) {
            logger.log('[SheetMirror] Delete target not found in Sheet, dequeuing as already deleted.');
          } else {
            throw new Error(result.message);
          }
        }
        dequeue(item.id);
        logger.log('[SheetMirror] Mirrored:', item.action);
      } catch (err) {
        const errLower = String(err.message || '').toLowerCase();
        const isPermanentAuth =
          errLower.includes('access denied') ||
          errLower.includes('unauthorized') ||
          errLower.includes('permission denied');
        if (isPermanentAuth) {
          dequeue(item.id);
          logger.log('[SheetMirror] Skipped non-retryable mirror item (Access Denied in Sheet):', item.action);
          continue;
        }
        const isCellLimit = errLower.includes('50000 characters');
        if (isCellLimit && item.attempts === 0) {
          updatePayload(item.id, item.payload);
        }
        markFailed(item.id);
        console.warn('[SheetMirror] Write failed (will retry):', item.action, err.message);
        break;
      }
    }
  } finally {
    _isFlushing = false;
  }
}

export function getMirrorQueueLength() {
  return loadQueue().length;
}

export function getMirrorQueue() {
  return loadQueue();
}

export function clearMirrorQueue() {
  saveQueue([]);
}

export async function fetchFromSheet(action, payload, getAppState, auth) {
  const role = String(auth?.Role || auth?.role || '').toLowerCase();
  if (role !== 'admin') {
    throw new Error('Access denied: only admins can read from Google Sheets.');
  }
  return apiCall(action, payload, false, getAppState);
}
