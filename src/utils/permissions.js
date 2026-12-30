/**
 * Shared ownership, sharing permission, and resilient sync-preservation helpers.
 * Keeps UI components, dataLayer, and offline refresh logic consistent with Firestore rules.
 */
import { logger } from './logger.js';

function parseJsonArraySafe(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Extracts all identifiers belonging to the currently signed-in user:
 * active Firebase UID, legacy Username/email, and previousUids.
 */
export function getUserIdentifiers(user, authState = null) {
  const uid = authState?.uid || user?.uid || user?.ID || user?.id || null;
  const role = String(user?.Role || user?.role || '').toLowerCase();
  const username = user?.Username || user?.username || user?.email || authState?.username || null;
  const previousUids = user?.previousUids || user?.PreviousUids || [];

  const identifiers = [];
  const pushUnique = (val) => {
    if (val && typeof val === 'string' && !identifiers.includes(val)) {
      identifiers.push(val);
    }
  };

  pushUnique(uid);
  if (username) {
    pushUnique(username);
    pushUnique(username.toLowerCase().trim());
  }
  if (Array.isArray(previousUids)) {
    previousUids.forEach(pushUnique);
  }

  return { uid, role, identifiers };
}

/**
 * Checks whether an error object represents a Firestore or DataLayer permission denial.
 */
export function isPermissionError(err) {
  if (!err) return false;
  const code = String(err.code || '').toLowerCase();
  const msg = String(err.message || err || '').toLowerCase();
  return (
    code === 'permission-denied' ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('permission denied') ||
    msg.includes('permission-denied')
  );
}

/**
 * Returns true if the user owns the record (including unclaimed legacy records without CreatedBy,
 * previousUids, or Username-stamped CreatedBy), or is an admin.
 */
export function isRecordOwnedByUser(record, user, authState = null) {
  if (!user) return false;
  const { role, identifiers } = getUserIdentifiers(user, authState);
  if (role === 'admin') return true;
  if (!record) return true;
  if (!record.CreatedBy) return true;
  return identifiers.includes(record.CreatedBy);
}

/**
 * Returns true if any of the user's identifiers appear in SharedWithEdit on either
 * the record itself or its parent project.
 */
export function hasSharedEditAccess(record, user, { authState = null, project = null } = {}) {
  if (!user) return false;
  const { identifiers } = getUserIdentifiers(user, authState);
  if (identifiers.length === 0) return false;

  const matchesList = (list) =>
    Array.isArray(list) && identifiers.some((id) => list.includes(id));

  if (record && matchesList(record.SharedWithEdit)) return true;
  if (project && matchesList(project.SharedWithEdit)) return true;
  return false;
}

/**
 * Unified editability check matching Firestore security rules:
 * Viewers can never edit; admins, owners, and SharedWithEdit collaborators can edit.
 */
export function canUserEditRecord(record, user, { authState = null, project = null } = {}) {
  if (!user) return false;
  const { role } = getUserIdentifiers(user, authState);
  if (role === 'viewer') return false;
  if (role === 'admin') return true;
  if (isRecordOwnedByUser(record, user, authState)) return true;
  return hasSharedEditAccess(record, user, { authState, project });
}

/**
 * Merges a failed/offline updateTrial patch into syncQueue and persists offline
 * so user photos, observations, or status edits are not lost on refresh.
 */
export function enqueuePendingTrialPatch(
  patch,
  { getAppState, updateState, saveSyncQueueOffline, errorMessage = '' } = {}
) {
  if (!patch?.ID || !getAppState || !updateState) return null;
  const state = getAppState() || {};
  const existingQueue = Array.isArray(state.syncQueue) ? state.syncQueue : [];

  // Coalesce into an existing queued updateTrialRecord for the same trial if possible
  const existingIdx = existingQueue.findIndex(
    (item) =>
      (item.action === 'updateTrialRecord' || item.action === 'updateTrial') &&
      String(item.payload?.ID || item.trialId) === String(patch.ID)
  );

  let nextQueue;
  const nowIso = new Date().toISOString();
  if (existingIdx >= 0) {
    const prev = existingQueue[existingIdx];
    const updatedItem = {
      ...prev,
      status: 'pending',
      lastError: errorMessage || prev.lastError || '',
      updatedAt: nowIso,
      payload: {
        ...(prev.payload || {}),
        ...patch,
      },
    };
    nextQueue = existingQueue.map((item, idx) => (idx === existingIdx ? updatedItem : item));
  } else {
    const newItem = {
      id: `sync_patch_${patch.ID}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      action: 'updateTrialRecord',
      trialId: patch.ID,
      status: 'pending',
      attempts: 0,
      lastError: errorMessage || '',
      createdAt: nowIso,
      payload: { ...patch },
    };
    nextQueue = [...existingQueue, newItem];
  }

  updateState({ syncQueue: nextQueue });
  if (typeof saveSyncQueueOffline === 'function') {
    Promise.resolve(saveSyncQueueOffline(nextQueue)).catch((err) => logger.warn('[Permissions] Failed to persist offline sync queue:', err?.message || err));
  }
  return nextQueue;
}

/**
 * Merges freshly loaded cloud trials with any local trials that still have pending
 * uploads or unsynced updates in syncQueue so pull-to-refresh never erases local work.
 */
export function mergeTrialsWithPendingSync(remoteTrials, localTrials = [], syncQueue = []) {
  const remoteList = Array.isArray(remoteTrials) ? remoteTrials : [];
  if (!Array.isArray(localTrials) || localTrials.length === 0) return remoteList;

  const pendingTrialIds = new Set();
  if (Array.isArray(syncQueue)) {
    syncQueue.forEach((item) => {
      if (!item || item.status === 'completed') return;
      const tid = item.trialId || item.payload?.ID || item.payload?.id;
      if (tid) pendingTrialIds.add(String(tid));
    });
  }

  const localById = new Map();
  localTrials.forEach((t) => {
    if (t?.ID) localById.set(String(t.ID), t);
  });

  const seenRemoteIds = new Set();
  const merged = remoteList.map((remoteTrial) => {
    const tid = String(remoteTrial?.ID || '');
    seenRemoteIds.add(tid);
    const localTrial = localById.get(tid);
    if (!localTrial) return remoteTrial;

    const hasPendingSyncFlag = pendingTrialIds.has(tid);
    const isUnsyncedPhoto = (p) => {
      if (!p || typeof p !== 'object') return false;
      const rawFile = String(p.fileData || '');
      const rawUrl = String(p.url || p.src || '');
      return Boolean(
        p.tempId ||
        p.syncError ||
        rawFile.startsWith('data:') ||
        rawFile.startsWith('local-photo-id:') ||
        rawUrl.startsWith('data:') ||
        rawUrl.startsWith('local-photo-id:')
      );
    };

    const mergePhotoLists = (remoteRaw, localRaw) => {
      const remoteList = parseJsonArraySafe(remoteRaw);
      const localList = parseJsonArraySafe(localRaw);
      const mergedList = [...remoteList];
      localList.forEach((lp) => {
        if (!lp) return;
        const lpDrive = lp.driveId || lp.fileId;
        const lpUrl = lp.url || lp.src;
        const existsInRemote = mergedList.some(
          (rp) =>
            (lp.tempId && rp.tempId === lp.tempId) ||
            (lp.fileName && rp.fileName && rp.fileName === lp.fileName) ||
            (lpDrive && (rp.driveId === lpDrive || rp.fileId === lpDrive)) ||
            (lpUrl && (rp.url === lpUrl || rp.src === lpUrl))
        );
        if (!existsInRemote) {
          mergedList.push(lp);
        }
      });
      return JSON.stringify(mergedList);
    };

    const localPhotos = parseJsonArraySafe(localTrial.PhotoURLs);
    const localWeedPhotos = parseJsonArraySafe(localTrial.WeedPhotosJSON);
    const hasUnsyncedLocalPhoto = localPhotos.some(isUnsyncedPhoto) || localWeedPhotos.some(isUnsyncedPhoto);

    if (!hasPendingSyncFlag && !hasUnsyncedLocalPhoto) {
      return remoteTrial;
    }

    // Preserve any local queued observations not yet in remote
    const localObs = parseJsonArraySafe(localTrial.EfficacyDataJSON);
    const remoteObs = parseJsonArraySafe(remoteTrial.EfficacyDataJSON);
    const mergedObs = [...remoteObs];
    localObs.forEach((lo) => {
      if (!lo) return;
      const existsInRemote = mergedObs.some(
        (ro) =>
          (lo.id && ro.id === lo.id) ||
          (lo.date && ro.date === lo.date && String(lo.daa) === String(ro.daa))
      );
      if (!existsInRemote) {
        mergedObs.push(lo);
      }
    });

    return {
      ...remoteTrial,
      ...(hasPendingSyncFlag ? localTrial : {}),
      PhotoURLs: mergePhotoLists(remoteTrial.PhotoURLs, localTrial.PhotoURLs),
      ...(localWeedPhotos.length > 0 || remoteTrial.WeedPhotosJSON
        ? { WeedPhotosJSON: mergePhotoLists(remoteTrial.WeedPhotosJSON, localTrial.WeedPhotosJSON) }
        : {}),
      EfficacyDataJSON: JSON.stringify(mergedObs),
    };
  });

  // Keep any locally created trials that have pending sync and haven't reached Firestore yet
  localTrials.forEach((lt) => {
    if (lt?.ID && !seenRemoteIds.has(String(lt.ID)) && pendingTrialIds.has(String(lt.ID))) {
      merged.push(lt);
    }
  });

  return merged;
}
