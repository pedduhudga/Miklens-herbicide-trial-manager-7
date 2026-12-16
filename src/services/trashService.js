import { db } from './dexieDB.js';
import safeStorage from '../utils/safeStorage.js';
import { addTrial, addFormulation, addProject, addBlock, addBatchTrials } from './dataLayer.js';
import { logger } from '../utils/logger.js';

const FALLBACK_KEY = 'miklens_trash_bin_v1';
const RETENTION_MS = 60 * 24 * 60 * 60 * 1000; // 60 days

const listeners = new Set();

async function notifyListeners() {
  try {
    const count = await getTrashCount();
    listeners.forEach((cb) => {
      try { cb(count); } catch { /* ignore listener errors */ }
    });
  } catch {
    // ignore
  }
}

export function subscribeTrashCount(cb) {
  if (typeof cb !== 'function') return () => {};
  listeners.add(cb);
  getTrashCount()
    .then((c) => {
      try { cb(c); } catch (err) { logger.warn('[trashService] Trash count subscriber error:', err?.message || err); }
    })
    .catch((err) => logger.warn('[trashService] Failed to read trash count:', err?.message || err));
  return () => listeners.delete(cb);
}

function buildMeta(entityType, record, associatedBlocks = [], associatedTrials = []) {
  if (!record) return { title: 'Deleted Item', subtitle: '' };
  if (entityType === 'trial') {
    const title = record.FormulationName || record.TrialName || `Trial #${record.ID}`;
    const parts = [
      record.Dosage,
      record.WeedSpecies || record.DiseaseTarget || record.PestTarget || record.NutrientType || record.BiostimulantType,
      record.Location,
      record.Date,
    ].filter(Boolean);
    return { title, subtitle: parts.join(' • ') };
  }
  if (entityType === 'formulation') {
    const title = record.Name || `Formulation #${record.ID}`;
    const parts = [record.Code ? `Code: ${record.Code}` : null, record.Notes].filter(Boolean);
    return { title, subtitle: parts.join(' • ') };
  }
  if (entityType === 'project') {
    const title = record.Name || `Project #${record.ID}`;
    const parts = [
      record.Design,
      `${associatedBlocks.length} block(s)`,
      `${associatedTrials.length} trial(s)`,
      record.Location,
    ].filter(Boolean);
    return { title, subtitle: parts.join(' • ') };
  }
  return { title: record.Name || record.ID || 'Deleted Item', subtitle: '' };
}

async function readFallbackItems() {
  const raw = safeStorage.getJson(FALLBACK_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

async function writeFallbackItems(items) {
  safeStorage.setJson(FALLBACK_KEY, items);
}

/**
 * Archives a deleted trial, formulation, or project (with its blocks & trials) into Trash.
 */
export async function moveToTrash({
  entityType,
  category = 'herbicide',
  record,
  associatedBlocks = [],
  associatedTrials = [],
  deletedBy = '',
}) {
  if (!record || !entityType) return null;
  const recordId = String(record.ID || record.id || Date.now());
  const { title, subtitle } = buildMeta(entityType, record, associatedBlocks, associatedTrials);
  const entry = {
    id: `${entityType}_${recordId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    entityType,
    recordId,
    category: String(record.Category || category || 'herbicide').toLowerCase(),
    title,
    subtitle,
    deletedAt: new Date().toISOString(),
    deletedBy: deletedBy || record.CreatedBy || '',
    record,
    associatedBlocks: Array.isArray(associatedBlocks) ? associatedBlocks : [],
    associatedTrials: Array.isArray(associatedTrials) ? associatedTrials : [],
  };

  try {
    await db.trash.put(entry);
  } catch (err) {
    logger.warn('[TrashService] Dexie write failed, using fallback storage:', err?.message || err);
    const cur = await readFallbackItems();
    await writeFallbackItems([entry, ...cur]);
  }
  await notifyListeners();
  return entry;
}

/**
 * Returns all Trash entries sorted newest-first, pruning entries older than 30 days.
 */
export async function getTrashItems() {
  const cutoff = Date.now() - RETENTION_MS;
  let items = [];
  try {
    items = await db.trash.toArray();
    const expiredIds = items.filter(i => new Date(i.deletedAt).getTime() < cutoff).map(i => i.id);
    if (expiredIds.length > 0) {
      await db.trash.bulkDelete(expiredIds);
      items = items.filter(i => !expiredIds.includes(i.id));
    }
  } catch {
    items = (await readFallbackItems()).filter(i => new Date(i.deletedAt).getTime() >= cutoff);
  }
  return items.sort((a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime());
}

export async function getTrashCount() {
  try {
    return await db.trash.count();
  } catch {
    const items = await readFallbackItems();
    return items.length;
  }
}

export async function removeTrashItem(trashId) {
  try {
    await db.trash.delete(trashId);
  } catch {
    const items = await readFallbackItems();
    await writeFallbackItems(items.filter(i => i.id !== trashId));
  }
  await notifyListeners();
}

export async function clearTrash(filter = null) {
  try {
    if (!filter) {
      await db.trash.clear();
    } else {
      const items = await db.trash.toArray();
      const idsToDelete = items
        .filter(i => (!filter.entityType || i.entityType === filter.entityType) && (!filter.category || i.category === filter.category))
        .map(i => i.id);
      if (idsToDelete.length > 0) await db.trash.bulkDelete(idsToDelete);
    }
  } catch {
    if (!filter) {
      await writeFallbackItems([]);
    } else {
      const items = await readFallbackItems();
      await writeFallbackItems(
        items.filter(i => !((!filter.entityType || i.entityType === filter.entityType) && (!filter.category || i.category === filter.category)))
      );
    }
  }
  await notifyListeners();
}

/**
 * Restores a Trash item back into live app state and persists it via dataLayer.
 */
export async function restoreFromTrash(trashItem, { getAppState, updateState }) {
  if (!trashItem || !trashItem.record) throw new Error('Invalid trash item');
  const category = trashItem.category || trashItem.record.Category || 'herbicide';
  const scopedGetAppState = () => ({ ...(getAppState ? getAppState() : {}), activeCategory: category });
  const currentState = (getAppState ? getAppState() : {}) || {};

  if (trashItem.entityType === 'trial') {
    const restored = { ...trashItem.record, Category: category };
    const exists = (currentState.trials || []).some(t => String(t.ID) === String(restored.ID));
    const nextTrials = exists ? currentState.trials : [restored, ...(currentState.trials || [])];
    updateState({ trials: nextTrials });
    await addTrial(restored, scopedGetAppState);
  } else if (trashItem.entityType === 'formulation') {
    const restored = { ...trashItem.record, Category: category };
    const exists = (currentState.formulations || []).some(f => String(f.ID) === String(restored.ID));
    const nextForms = exists ? currentState.formulations : [restored, ...(currentState.formulations || [])];
    updateState({ formulations: nextForms });
    await addFormulation(restored, scopedGetAppState);
  } else if (trashItem.entityType === 'project') {
    const restoredProj = { ...trashItem.record, Category: category };
    const restoredBlocks = (trashItem.associatedBlocks || []).map(b => ({ ...b, Category: b.Category || category }));
    const restoredTrials = (trashItem.associatedTrials || []).map(t => ({ ...t, Category: t.Category || category }));

    const projExists = (currentState.projects || []).some(p => String(p.ID) === String(restoredProj.ID));
    const blockIdSet = new Set((currentState.blocks || []).map(b => String(b.ID)));
    const trialIdSet = new Set((currentState.trials || []).map(t => String(t.ID)));

    updateState({
      projects: projExists ? currentState.projects : [restoredProj, ...(currentState.projects || [])],
      blocks: [...restoredBlocks.filter(b => !blockIdSet.has(String(b.ID))), ...(currentState.blocks || [])],
      trials: [...restoredTrials.filter(t => !trialIdSet.has(String(t.ID))), ...(currentState.trials || [])],
    });

    await addProject(restoredProj, scopedGetAppState);
    for (const blk of restoredBlocks) {
      await addBlock(blk, scopedGetAppState, false).catch((err) => logger.warn('[TrashService] Block restore error:', err?.message || err));
    }
    if (restoredTrials.length > 0) {
      await addBatchTrials({ trials: restoredTrials, Category: category }, scopedGetAppState, false)
        .catch(async () => {
          for (const tr of restoredTrials) {
            await addTrial(tr, scopedGetAppState, false).catch(() => {});
          }
        });
    }
  } else {
    throw new Error(`Unsupported trash entityType: ${trashItem.entityType}`);
  }

  await removeTrashItem(trashItem.id);
}
