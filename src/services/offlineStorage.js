// src/services/offlineStorage.js
// Dexie IndexedDB storage wrapper for offline data caching.

import { db } from './dexieDB.js';
import { 
  checkIndexedDBRisk,
  cleanupOldPhotos as quotaCleanupOldPhotos,
  cleanupCompletedSyncItems as quotaCleanupCompletedSyncItems,
  getStorageStats
} from './storageQuotaManager.js';
import { logger } from '../utils/logger.js';
import safeStorage from '../utils/safeStorage.js';

const STORES = ['trials', 'projects', 'formulations', 'ingredients', 'blocks', 'syncQueue', 'trialPhotos'];
const CATEGORY_SCOPED_STORES = new Set(['trials', 'projects', 'formulations', 'ingredients', 'blocks']);

export async function initOfflineDB() {
  if (!db.isOpen()) {
    await db.open();
  }
  return db;
}

export async function saveOfflinePhoto(id, base64Data) {
  try {
    await initOfflineDB();
    await db.trialPhotos.put({ ID: String(id), dataUrl: base64Data, timestamp: Date.now() });
    return true;
  } catch (err) {
    console.error(`Failed to save offline photo ${id}:`, err);
    return false;
  }
}

export async function loadOfflinePhoto(id) {
  try {
    await initOfflineDB();
    const result = await db.trialPhotos.get(String(id));
    return result?.dataUrl || null;
  } catch (err) {
    console.error(`Failed to load offline photo ${id}:`, err);
    return null;
  }
}

export async function saveOfflineData(storeName, data) {
  if (!STORES.includes(storeName)) return;
  try {
    await initOfflineDB();
    const table = db[storeName];
    if (!table) return;

    const activeCategory = safeStorage.getItem('activeCategory', 'herbicide');
    const isCategoryScoped = CATEGORY_SCOPED_STORES.has(storeName);

    const items = Array.isArray(data) ? data : (data ? [data] : []);
    const normalizedItems = [];
    const targetCategories = new Set();

    items.forEach(item => {
      if (item && (item.ID !== undefined || item.id !== undefined)) {
        // Enforce ID as keyPath
        const key = item.ID !== undefined ? item.ID : item.id;
        const itemCategory = item.Category || activeCategory;
        if (isCategoryScoped) {
          targetCategories.add(itemCategory);
          normalizedItems.push({ ...item, ID: String(key), Category: itemCategory });
        } else {
          normalizedItems.push({ ...item, ID: String(key) });
        }
      }
    });

    if (isCategoryScoped) {
      if (targetCategories.size === 0) {
        targetCategories.add(activeCategory);
      }
      const nextKeySet = new Set(normalizedItems.map(item => item.ID));
      const catList = Array.from(targetCategories);
      await db.transaction('rw', table, async () => {
        // Use indexed Category lookup when available instead of scanning the entire table
        let existingKeys;
        try {
          existingKeys = await table.where('Category').anyOf(catList).primaryKeys();
        } catch {
          const existing = await table.toArray();
          existingKeys = existing
            .filter(row => targetCategories.has(row.Category || 'herbicide'))
            .map(row => row.ID ?? row.id)
            .filter(k => k !== undefined);
        }
        const keysToDelete = existingKeys.filter(k => !nextKeySet.has(String(k)));
        if (keysToDelete.length > 0) {
          await table.bulkDelete(keysToDelete);
        }
        if (normalizedItems.length > 0) {
          await table.bulkPut(normalizedItems);
        }
      });
    } else {
      await db.transaction('rw', table, async () => {
        await table.clear();
        if (normalizedItems.length > 0) {
          await table.bulkPut(normalizedItems);
        }
      });
    }
    return true;
  } catch (err) {
    console.error(`Failed to save offline data for store ${storeName}:`, err);
    return false;
  }
}

export async function loadOfflineData(storeName, categoryOverride = null) {
  if (!STORES.includes(storeName)) return [];
  try {
    await initOfflineDB();
    const table = db[storeName];
    if (!table) return [];
    
    const results = await table.toArray();
    
    // Filter all category-scoped stores by requested or activeCategory to prevent cross-contamination
    if (CATEGORY_SCOPED_STORES.has(storeName)) {
      const targetCategory = String(categoryOverride || safeStorage.getItem('activeCategory', 'herbicide') || 'herbicide').trim().toLowerCase();
      return results.filter(item => String(item.Category || 'herbicide').trim().toLowerCase() === targetCategory);
    }
    
    return results;
  } catch (err) {
    console.error(`Failed to load offline data for store ${storeName}:`, err);
    return [];
  }
}

export async function clearOfflineCache() {
  try {
    await initOfflineDB();
    const tables = [db.trials, db.projects, db.formulations, db.ingredients, db.blocks, db.syncQueue, db.trialPhotos];
    await Promise.all(tables.map(table => table.clear()));
    return true;
  } catch (err) {
    console.error('Failed to clear offline cache:', err);
    return false;
  }
}

function dataURLtoBlob(dataurl) {
  const arr = String(dataurl || '').split(',');
  const mimeMatch = arr[0]?.match(/:(.*?);/);
  const mime = (mimeMatch && mimeMatch[1]) ? mimeMatch[1] : 'image/jpeg';
  const bstr = atob(arr[1] || '');
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while(n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new Blob([u8arr], { type: mime });
}

/**
 * Strips transient foreground upload placeholders (`online_*`), completed items,
 * and cancelled entries before persisting the offline sync queue to disk.
 */
export function sanitizePersistentSyncQueue(queue) {
  if (!Array.isArray(queue)) return [];
  const seenIds = new Set();
  const cleaned = [];
  for (const item of queue) {
    if (!item || typeof item !== 'object') continue;
    const idStr = String(item.id ?? item.ID ?? '').trim();
    if (item.isTransientUpload || idStr.startsWith('online_')) continue;
    if (item.status === 'completed' || item.cancelRequested || item.status === 'cancelled') continue;
    if (idStr && seenIds.has(idStr)) continue;
    if (idStr) seenIds.add(idStr);
    cleaned.push(item);
  }
  return cleaned;
}

/**
 * Normalizes a sync queue loaded from IndexedDB or localStorage on startup:
 * removes stale transient/completed items and resets interrupted 'uploading' items to 'pending'.
 */
export function rehydratePersistentSyncQueue(queue) {
  return sanitizePersistentSyncQueue(queue).map(item => {
    const next = { ...item };
    if (next.status === 'uploading' || !next.status) {
      next.status = 'pending';
    }
    if (next.photo && typeof next.action === 'string' && next.action.startsWith('Upload Photo')) {
      delete next.action;
    }
    return next;
  });
}

/**
 * Strips large binary/base64 photo payloads before writing a lightweight metadata
 * mirror to localStorage (preventing 5MB quota overflow while IndexedDB holds full Blobs).
 */
export function stripQueueForLocalStorage(queue) {
  return sanitizePersistentSyncQueue(queue).map(item => {
    const copy = { ...item };
    if (copy.photo && typeof copy.photo === 'object') {
      const photoCopy = { ...copy.photo };
      if (photoCopy.fileData) {
        photoCopy.hasIndexedDBFile = true;
        delete photoCopy.fileData;
      }
      copy.photo = photoCopy;
    }
    return copy;
  });
}

export async function saveSyncQueueOffline(queue) {
  try {
    await initOfflineDB();
    const list = sanitizePersistentSyncQueue(queue);
    const normalizedQueue = list.map((item, idx) => {
      const id = String(item?.id ?? item?.ID ?? `sync_${Date.now()}_${idx}`);
      const itemCopy = { ...item, id, ID: id };
      if (itemCopy.photo && typeof itemCopy.photo === 'object') {
        itemCopy.photo = { ...itemCopy.photo };
        if (typeof itemCopy.photo.fileData === 'string' && itemCopy.photo.fileData.startsWith('data:')) {
          itemCopy.photo.fileData = dataURLtoBlob(itemCopy.photo.fileData);
        }
      }
      return itemCopy;
    });

    await db.transaction('rw', db.syncQueue, async () => {
      // Preserve any existing items that were stripped in a lightweight localStorage copy
      // if they match an incoming metadata-only item
      const existingRows = await db.syncQueue.toArray();
      const existingById = new Map(existingRows.map(r => [String(r.id ?? r.ID), r]));
      const mergedQueue = normalizedQueue.map(nextItem => {
        if (nextItem.photo && !nextItem.photo.fileData && nextItem.photo.hasIndexedDBFile) {
          const prev = existingById.get(nextItem.id);
          if (prev?.photo?.fileData) {
            return {
              ...nextItem,
              photo: { ...nextItem.photo, fileData: prev.photo.fileData },
            };
          }
        }
        return nextItem;
      });
      await db.syncQueue.clear();
      if (mergedQueue.length > 0) {
        await db.syncQueue.bulkPut(mergedQueue);
      }
    });
    return true;
  } catch (err) {
    console.error('Failed to save sync queue offline:', err);
    return false;
  }
}

/**
 * Atomically upserts one or more sync items into IndexedDB WITHOUT clearing
 * existing queued items (safe against concurrent saves and stale React state).
 */
export async function upsertSyncQueueItemsOffline(items) {
  try {
    await initOfflineDB();
    const list = sanitizePersistentSyncQueue(Array.isArray(items) ? items : [items]);
    if (list.length === 0) return true;
    const normalized = list.map((item, idx) => {
      const id = String(item?.id ?? item?.ID ?? `sync_${Date.now()}_${idx}`);
      const copy = { ...item, id, ID: id };
      if (copy.photo && typeof copy.photo === 'object') {
        copy.photo = { ...copy.photo };
        if (typeof copy.photo.fileData === 'string' && copy.photo.fileData.startsWith('data:')) {
          copy.photo.fileData = dataURLtoBlob(copy.photo.fileData);
        }
      }
      return copy;
    });
    await db.syncQueue.bulkPut(normalized);
    return true;
  } catch (err) {
    console.error('Failed to upsert sync queue items offline:', err);
    return false;
  }
}

export async function loadSyncQueueOffline() {
  try {
    await initOfflineDB();
    const results = await db.syncQueue.toArray();
    const queue = await Promise.all(results.map(async item => {
      try {
        if (item.photo && item.photo.fileData instanceof Blob) {
          const base64 = await new Promise((res, rej) => {
            const reader = new FileReader();
            reader.onloadend = () => res(reader.result);
            reader.onerror = rej;
            reader.readAsDataURL(item.photo.fileData);
          });
          item.photo.fileData = base64;
        }
      } catch (readErr) {
        console.warn('[OfflineStorage] Failed to decode queued photo blob:', item?.id, readErr);
      }
      return item;
    }));
    return queue;
  } catch (err) {
    console.error('Failed to load sync queue offline:', err);
    return [];
  }
}

/**
 * Cleanup old photos from IndexedDB
 * @param {number} olderThanDays - Remove photos older than N days (default 90)
 * @returns {Promise<number>} Number of photos removed
 */
export async function cleanupOldPhotos(olderThanDays = 90) {
  return quotaCleanupOldPhotos(olderThanDays);
}

/**
 * Cleanup completed sync items older than N days
 * @param {number} olderThanDays - Remove items older than N days (default 30)
 * @returns {Promise<number>} Number of items removed
 */
export async function cleanupCompletedSyncItems(olderThanDays = 30) {
  return quotaCleanupCompletedSyncItems(olderThanDays);
}

/**
 * Run automatic cleanup when storage is at risk
 * @returns {Promise<boolean>} True if cleanup was performed
 */
export async function runAutomaticCleanup() {
  try {
    const isAtRisk = await checkIndexedDBRisk();
    
    if (isAtRisk) {
      logger.log('[OfflineStorage] Storage at risk, running cleanup...');
      
      // Clean up old photos (90+ days)
      const photosRemoved = await cleanupOldPhotos(90);
      
      // Clean up old sync items (30+ days)
      const syncRemoved = await cleanupCompletedSyncItems(30);
      
      logger.log(`[OfflineStorage] Cleanup complete: ${photosRemoved} photos, ${syncRemoved} sync items removed`);
      
      return true;
    }
    
    return false;
  } catch (err) {
    console.error('[OfflineStorage] Automatic cleanup failed:', err);
    return false;
  }
}

/**
 * Get storage statistics
 * @returns {Promise<Object>} Storage stats
 */
export async function getOfflineStorageStats() {
  return getStorageStats();
}

/**
 * 8.5 Auto-Backup on Exit: takes an emergency snapshot of in-memory data
 * and pending changes to IndexedDB and metadata cache upon tab close/unload/minimize.
 */
export async function createExitSnapshot(appState) {
  try {
    if (!appState) return false;
    await initOfflineDB();
    const snapshotMeta = {
      timestamp: Date.now(),
      trialsCount: appState.trials?.length || 0,
      syncQueueCount: appState.syncQueue?.length || 0,
      activeCategory: safeStorage.getItem('activeCategory', 'herbicide'),
      hasPendingSync: (appState.syncQueue?.length || 0) > 0
    };

    // Save key collections to IndexedDB tables
    const collections = ['trials', 'projects', 'formulations', 'blocks'];
    for (const coll of collections) {
      if (Array.isArray(appState[coll]) && appState[coll].length > 0) {
        const table = db[coll];
        if (table) {
          const items = appState[coll].map(item => {
            const id = item.ID !== undefined ? item.ID : (item.id !== undefined ? item.id : String(Math.random()));
            return { ...item, ID: String(id) };
          });
          await table.bulkPut(items);
        }
      }
    }

    if (Array.isArray(appState.syncQueue) && appState.syncQueue.length > 0) {
      await saveSyncQueueOffline(appState.syncQueue);
    }

    // Persist quick metadata safely
    safeStorage.setJson('miklens_last_exit_snapshot', snapshotMeta);
    return true;
  } catch (err) {
    console.warn('[OfflineStorage] Auto-backup exit snapshot failed:', err);
    return false;
  }
}

export function getLastExitSnapshotMeta() {
  return safeStorage.getJson('miklens_last_exit_snapshot', null);
}

// ── Consolidated Dexie store, sync-queue & conflict helpers (from offlineDB.js) ──

function parseStoreKey(val) {
  if (val === undefined || val === null) return '';
  const num = Number(val);
  return isNaN(num) ? String(val) : num;
}

export async function getAllFromStore(storeName) {
  await initOfflineDB();
  const table = db[storeName];
  if (!table) throw new Error(`Table ${storeName} does not exist on Dexie db.`);
  return await table.toArray();
}

export async function getFromStore(storeName, id) {
  await initOfflineDB();
  const table = db[storeName];
  if (!table) throw new Error(`Table ${storeName} does not exist on Dexie db.`);
  return await table.get(String(id));
}

export async function saveToStore(storeName, item) {
  await initOfflineDB();
  const table = db[storeName];
  if (!table) throw new Error(`Table ${storeName} does not exist on Dexie db.`);

  const keyPath = table.schema.primKey.name;
  const normalizedKey = keyPath === 'ID'
    ? (item.ID !== undefined ? String(item.ID) : undefined)
    : (item.id !== undefined ? String(item.id) : undefined);

  const itemWithTimestamp = {
    ...item,
    [keyPath]: normalizedKey || item[keyPath],
    LastModified: new Date().toISOString()
  };

  await table.put(itemWithTimestamp);
  return itemWithTimestamp;
}

export async function deleteFromStore(storeName, id) {
  await initOfflineDB();
  const table = db[storeName];
  if (!table) throw new Error(`Table ${storeName} does not exist on Dexie db.`);
  await table.delete(String(id));
}

export async function queueForSync(entityType, entityId, operation, data = null) {
  await initOfflineDB();

  const syncId = `sync_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const syncItem = {
    id: syncId,
    entityType,
    entityId: String(entityId),
    operation,
    data,
    timestamp: Date.now(),
    status: 'pending',
    retryCount: 0
  };

  const id = await db.syncQueue.add(syncItem);

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'SyncManager' in window) {
    try {
      const reg = await navigator.serviceWorker.ready;
      await reg.sync.register('background-sync-trials');
      logger.log('[BackgroundSync] Registered background-sync-trials tag');
    } catch (err) {
      console.warn('[BackgroundSync] SW registration failed, falling back to app sync loop:', err);
    }
  }

  return id;
}

export async function getPendingSyncItems() {
  await initOfflineDB();
  return await db.syncQueue.where('status').equals('pending').toArray();
}

export async function updateSyncStatus(id, status, error = null) {
  await initOfflineDB();

  await db.transaction('readwrite', db.syncQueue, async () => {
    const item = (await db.syncQueue.get(String(id))) || (await db.syncQueue.get(parseStoreKey(id)));
    if (item) {
      item.status = status;
      item.lastAttempt = new Date().toISOString();
      if (error) item.lastError = error;
      if (status === 'failed') item.retryCount = (item.retryCount || 0) + 1;

      await db.syncQueue.put(item);
    }
  });
}

export async function removeFromSyncQueue(id) {
  await initOfflineDB();
  await db.syncQueue.delete(String(id));
  const parsed = parseStoreKey(id);
  if (parsed !== String(id)) {
    await db.syncQueue.delete(parsed);
  }
}

export async function createConflict(entityType, entityId, localData, serverData) {
  await initOfflineDB();

  const conflict = {
    id: `conflict_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    entityType,
    entityId: String(entityId),
    localData,
    serverData,
    detectedAt: new Date().toISOString(),
    resolved: 0,
    resolution: null
  };

  return await db.conflicts.add(conflict);
}

export async function getUnresolvedConflicts() {
  await initOfflineDB();
  return await db.conflicts.where('resolved').equals(0).toArray();
}

export async function resolveConflict(id, resolution, mergedData = null) {
  await initOfflineDB();

  await db.transaction('readwrite', db.conflicts, async () => {
    const conflict = await db.conflicts.get(parseStoreKey(id));
    if (conflict) {
      conflict.resolved = 1;
      conflict.resolution = resolution;
      conflict.resolvedAt = new Date().toISOString();
      conflict.mergedData = mergedData;
      await db.conflicts.put(conflict);
    }
  });
}

export async function bulkSaveToStore(storeName, items) {
  await initOfflineDB();
  const table = db[storeName];
  if (!table) throw new Error(`Table ${storeName} does not exist on Dexie db.`);

  const keyPath = table.schema.primKey.name;

  const normalizedItems = items.map(item => {
    const normalizedKey = keyPath === 'ID'
      ? (item.ID !== undefined ? String(item.ID) : undefined)
      : (item.id !== undefined ? String(item.id) : undefined);

    return {
      ...item,
      [keyPath]: normalizedKey || item[keyPath],
      LastModified: new Date().toISOString()
    };
  });

  await table.bulkPut(normalizedItems);
  return { success: items.length, errors: [] };
}

export async function clearAllStores() {
  await initOfflineDB();
  const tables = [db.trials, db.projects, db.formulations, db.ingredients, db.organisations, db.blocks, db.syncQueue, db.conflicts, db.trialPhotos];
  await Promise.all(tables.map(table => table.clear()));
}

export async function getDBStats() {
  await initOfflineDB();

  return {
    TRIALS: await db.trials.count(),
    PROJECTS: await db.projects.count(),
    FORMULATIONS: await db.formulations.count(),
    INGREDIENTS: await db.ingredients.count(),
    SYNC_QUEUE: await db.syncQueue.count(),
    CONFLICTS: await db.conflicts.count(),
    PHOTOS: await db.trialPhotos.count()
  };
}

// Run automatic cleanup on module load (delayed)
if (typeof window !== 'undefined') {
  setTimeout(() => {
    runAutomaticCleanup().catch(console.error);
  }, 30000); // Run after 30 seconds
}