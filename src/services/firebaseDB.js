// src/services/firebaseDB.js
// All Firestore CRUD operations.  Mirrors the shape of src/services/db.js so
// the rest of the app can call these with minimal changes.

import {
  collection,
  doc,
  getDoc,
  getDocs,
  getDocsFromCache,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";
import { getFirebaseDB, getFirebaseAuth, COLLECTIONS, getCategoryCollection } from "./firebase.js";
import { logger } from '../utils/logger.js';
import safeStorage from '../utils/safeStorage.js';

// ─── helpers ────────────────────────────────────────────────────────────────

const STRIP_FIRESTORE_VALUE = Symbol('STRIP_FIRESTORE_VALUE');

function isFirestoreSentinelOrDate(value, insideArray = false) {
  if (value instanceof Date) return true;
  if (typeof value.toDate === 'function') return true;
  // FieldValue sentinels (e.g. serverTimestamp(), deleteField()) are valid at object fields but forbidden inside arrays
  if (!insideArray && typeof value._methodName === 'string') return true;
  return false;
}

function isPlainObjectOrSafeValue(value, insideArray = false) {
  if (value === null || typeof value !== 'object') return true;
  if (value.$$typeof !== undefined || typeof value.nodeType === 'number') return false;
  if (insideArray && typeof value._methodName === 'string') return false;
  if (isFirestoreSentinelOrDate(value, insideArray)) return true;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isInvalidFirestoreScalarOrClass(value, insideArray = false) {
  if (value === undefined) return true;
  const t = typeof value;
  if (t === 'function' || t === 'symbol' || t === 'bigint') return true;
  if (t === 'number' && !Number.isFinite(value)) return true;
  if (t === 'object' && value !== null && !Array.isArray(value) && !isPlainObjectOrSafeValue(value, insideArray)) {
    return true;
  }
  return false;
}

/**
 * Recursively validates a payload about to be written to Firestore and returns
 * the exact dot/index path of any invalid Firestore value or nested array.
 */
export function validateFirestorePayload(payload, path = '$', insideArray = false, seen = new WeakSet()) {
  const issues = [];
  if (payload === undefined) {
    issues.push(`${path} (undefined)`);
    return issues;
  }
  if (payload === null) return issues;
  const t = typeof payload;
  if (t === 'function' || t === 'symbol' || t === 'bigint') {
    issues.push(`${path} (${t})`);
    return issues;
  }
  if (t === 'number' && !Number.isFinite(payload)) {
    issues.push(`${path} (non-finite-number)`);
    return issues;
  }
  if (t !== 'object') return issues;

  if (Array.isArray(payload)) {
    if (insideArray) {
      issues.push(`${path} (nested-array)`);
      return issues;
    }
    if (seen.has(payload)) {
      issues.push(`${path} (circular-reference)`);
      return issues;
    }
    seen.add(payload);
    try {
      payload.forEach((el, idx) => {
        issues.push(...validateFirestorePayload(el, `${path}[${idx}]`, true, seen));
      });
    } finally {
      seen.delete(payload);
    }
    return issues;
  }

  if (payload.$$typeof !== undefined || typeof payload.nodeType === 'number') {
    issues.push(`${path} (react-or-dom-node)`);
    return issues;
  }
  if (insideArray && typeof payload._methodName === 'string') {
    issues.push(`${path} (sentinel-inside-array)`);
    return issues;
  }
  if (isFirestoreSentinelOrDate(payload, insideArray)) return issues;

  const proto = Object.getPrototypeOf(payload);
  if (proto !== Object.prototype && proto !== null) {
    issues.push(`${path} (class-instance)`);
    return issues;
  }
  if (seen.has(payload)) {
    issues.push(`${path} (circular-reference)`);
    return issues;
  }
  seen.add(payload);
  try {
    for (const [k, v] of Object.entries(payload)) {
      issues.push(...validateFirestorePayload(v, `${path}.${k}`, false, seen));
    }
  } finally {
    seen.delete(payload);
  }
  return issues;
}

function flattenNestedArrayElement(item, depth = 0, sanitizer = cleanForFirestore, seen = new WeakSet()) {
  if (isInvalidFirestoreScalarOrClass(item, true)) return STRIP_FIRESTORE_VALUE;
  if (item === null) return null;
  if (Array.isArray(item)) {
    if (seen.has(item)) return STRIP_FIRESTORE_VALUE;
    seen.add(item);
    try {
      // Firestore forbids nested arrays (array inside array at any depth): convert inner array into a plain indexed object
      const obj = {};
      item.forEach((cell, idx) => {
        const sanitizedCell = flattenNestedArrayElement(cell, depth + 1, sanitizer, seen);
        obj[`col_${idx}`] = sanitizedCell === STRIP_FIRESTORE_VALUE ? null : sanitizedCell;
      });
      return obj;
    } finally {
      seen.delete(item);
    }
  }
  return sanitizer(item, seen);
}

/**
 * Sanitizes an AI chat session payload before persisting to Firestore:
 * - Converts any nested arrays (array-inside-array at any depth) into indexed objects so Firestore never throws
 *   "Property array contains an invalid nested entity".
 * - Strips bulky `trialDetails` arrays and caps `formulations` artifacts at 25 rows.
 * - Strips `undefined`, `NaN`, `Infinity`, functions, symbols, bigints, and non-plain class instances.
 */
export function sanitizeAiChatSessionForFirestore(value, keyName = '', seen = new WeakSet()) {
  if (isInvalidFirestoreScalarOrClass(value)) return STRIP_FIRESTORE_VALUE;
  if (value === null) return null;
  if (typeof value !== 'object') return value;
  if (isFirestoreSentinelOrDate(value)) return value;
  if (seen.has(value)) return STRIP_FIRESTORE_VALUE;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const trimmed = (keyName === 'formulations' && value.length > 25) ? value.slice(0, 25) : value;
      const outArr = [];
      trimmed.forEach(item => {
        // Slim formulation portfolio rows to compact scalars only (drops deeply nested objects/arrays that exceed Firestore maxDepth / invalid-argument)
        if (keyName === 'formulations' && item && typeof item === 'object' && !Array.isArray(item)) {
          const compactRow = {};
          for (const [fk, fv] of Object.entries(item)) {
            if (fv === null || typeof fv === 'string' || typeof fv === 'boolean') {
              compactRow[fk] = typeof fv === 'string' && fv.length > 240 ? fv.slice(0, 240) : fv;
            } else if (typeof fv === 'number' && Number.isFinite(fv)) {
              compactRow[fk] = fv;
            }
          }
          outArr.push(compactRow);
          return;
        }
        const cleaned = flattenNestedArrayElement(item, 0, (v, s) => sanitizeAiChatSessionForFirestore(v, '', s), seen);
        if (cleaned !== STRIP_FIRESTORE_VALUE) {
          outArr.push(cleaned);
        }
      });
      return outArr;
    }

    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === 'trialDetails') continue;
      if (isInvalidFirestoreScalarOrClass(v)) continue;
      if (k !== 'logoBase64' && typeof v === 'string' && v.startsWith('data:image')) {
        out[k] = '[base64-removed]';
        continue;
      }
      const sanitizedVal = sanitizeAiChatSessionForFirestore(v, k, seen);
      if (sanitizedVal !== STRIP_FIRESTORE_VALUE) {
        out[k] = sanitizedVal;
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

function cleanForFirestore(obj, seen = new WeakSet()) {
  if (isInvalidFirestoreScalarOrClass(obj)) return undefined;
  if (obj === null) return null;
  if (typeof obj !== 'object') return obj;
  if (isFirestoreSentinelOrDate(obj)) return obj;
  if (seen.has(obj)) return undefined;
  seen.add(obj);
  try {
    if (Array.isArray(obj)) {
      // Strip invalid scalars/class instances and flatten nested arrays — Firestore rejects undefined and arrays-inside-arrays
      const outArr = [];
      obj.forEach(item => {
        const cleaned = flattenNestedArrayElement(item, 0, cleanForFirestore, seen);
        if (cleaned !== STRIP_FIRESTORE_VALUE && cleaned !== undefined) {
          outArr.push(cleaned);
        }
      });
      return outArr;
    }
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (isInvalidFirestoreScalarOrClass(v)) continue;
      // Strip raw base64 image data strings (these should be in Google Drive, not Firestore)
      // Exempt logoBase64 since the company logo needs to be stored in settings.
      if (k !== 'logoBase64' && typeof v === 'string' && v.startsWith('data:image')) {
        out[k] = '[base64-removed]';
        continue;
      }
      // For JSON string fields that may contain embedded fileData (PhotoURLs, WeedPhotosJSON, etc.)
      if (typeof v === 'string' && v.length > 50000) {
        try {
          const parsed = JSON.parse(v);
          if (Array.isArray(parsed)) {
            const stripped = parsed.map(item => {
              if (item && typeof item === 'object' && item.fileData) {
                const rest = { ...item };
                delete rest.fileData;
                return rest;
              }
              return item;
            });
            out[k] = JSON.stringify(stripped);
            continue;
          }
        } catch { /* not JSON, keep as-is */ }
      }
      const cleaned = cleanForFirestore(v, seen);
      if (cleaned !== undefined) {
        out[k] = cleaned;
      }
    }
    return out;
  } finally {
    seen.delete(obj);
  }
}

function snapToRecord(snap) {
  if (!snap.exists()) return null;
  const data = snap.data();
  return { ID: snap.id, ...data, _docId: snap.id };
}

function snapsToArray(snapshot) {
  return snapshot.docs.map((d) => ({ ID: d.id, ...d.data(), _docId: d.id }));
}

// ─── generic CRUD ───────────────────────────────────────────────────────────

// ─── Firestore Quota Saver: Session Cache + Incremental Delta Sync ───────────

const SHORT_COLLECTION_TTL_MS = 3 * 60 * 1000;
const REFERENCE_COLLECTION_TTL_MS = 15 * 60 * 1000;
const DELTA_FULL_RESYNC_MS = 6 * 60 * 60 * 1000;
const DELTA_OVERLAP_MS = 2 * 60 * 1000;
const WATERMARK_PREFIX = 'fb_delta_wm_v1_';

const _collectionReadCache = new Map();
const _inFlightCollectionReads = new Map();
const _deltaWatermarks = new Map();

function getCollectionTtlMs(collectionName) {
  const lower = String(collectionName || '').toLowerCase();
  if (lower.includes('ingredients') || lower === 'organisations' || lower === 'users') {
    return REFERENCE_COLLECTION_TTL_MS;
  }
  return SHORT_COLLECTION_TTL_MS;
}

function getDeltaWatermarkKey(db, collectionName) {
  const projectId = db?.app?.options?.projectId || 'default';
  return `${WATERMARK_PREFIX}${projectId}_${collectionName}`;
}

function readDeltaWatermark(wmKey) {
  const stored = Number(safeStorage.getItem(wmKey) || '0');
  if (Number.isFinite(stored) && stored > 0) return stored;
  return Number(_deltaWatermarks.get(wmKey) || 0);
}

function writeDeltaWatermark(wmKey, ts) {
  _deltaWatermarks.set(wmKey, ts);
  safeStorage.setItem(wmKey, String(ts));
}

export function invalidateCollectionCache(collectionName = null, { clearDeltaWatermark = false } = {}) {
  if (!collectionName) {
    _collectionReadCache.clear();
    if (clearDeltaWatermark) {
      _deltaWatermarks.clear();
      safeStorage.keys(WATERMARK_PREFIX).forEach((k) => safeStorage.removeItem(k));
    }
    return;
  }

  const prefix = `${collectionName}::`;
  for (const key of Array.from(_collectionReadCache.keys())) {
    if (key.startsWith(prefix)) _collectionReadCache.delete(key);
  }
  if (clearDeltaWatermark) {
    try {
      const db = getFirebaseDB();
      const wmKey = getDeltaWatermarkKey(db, collectionName);
      _deltaWatermarks.delete(wmKey);
      safeStorage.removeItem(wmKey);
    } catch {
      // Ignore if DB not initialized yet
    }
  }
}

export async function fbGetAll(collectionName, userId = null, sharedWithUid = null, options = {}) {
  const db = getFirebaseDB();
  const baseCol = collection(db, collectionName);
  const forceRefresh = Boolean(options?.forceRefresh);

  const rawAllowed = userId ? (Array.isArray(userId) ? userId : [userId]) : [];
  const allowedUids = Array.from(new Set(rawAllowed.filter(u => typeof u === 'string' && u.trim() !== ''))).sort();
  const scopeKey = userId ? `${allowedUids.join(',')}::${sharedWithUid || ''}` : '__all__';
  const cacheKey = `${collectionName}::${scopeKey}`;
  const ttlMs = getCollectionTtlMs(collectionName);

  if (!forceRefresh) {
    const cached = _collectionReadCache.get(cacheKey);
    if (cached && (Date.now() - cached.ts) < ttlMs) {
      logger.log(`[Firestore Quota Saver] Memory cache hit for ${collectionName} (0 reads)`);
      return cached.data;
    }
    if (_inFlightCollectionReads.has(cacheKey)) {
      return _inFlightCollectionReads.get(cacheKey);
    }
  }

  const fetchPromise = (async () => {
    if (!userId) {
      const wmKey = getDeltaWatermarkKey(db, collectionName);
      const lastSyncMs = readDeltaWatermark(wmKey);
      const canTryDelta =
        !forceRefresh &&
        Number.isFinite(lastSyncMs) &&
        lastSyncMs > 0 &&
        (Date.now() - lastSyncMs) < DELTA_FULL_RESYNC_MS &&
        typeof getDocsFromCache === 'function' &&
        typeof Timestamp?.fromMillis === 'function';

      if (canTryDelta) {
        try {
          const cachedSnap = await getDocsFromCache(baseCol);
          if (cachedSnap && Array.isArray(cachedSnap.docs) && cachedSnap.docs.length > 0) {
            const sinceMs = Math.max(0, lastSyncMs - DELTA_OVERLAP_MS);
            const qDelta = query(baseCol, where('_updatedAt', '>', Timestamp.fromMillis(sinceMs)));
            const deltaSnap = await getDocs(qDelta);
            const byId = new Map();
            snapsToArray(cachedSnap).forEach(docItem => byId.set(docItem.ID, docItem));
            const deltaItems = snapsToArray(deltaSnap);
            deltaItems.forEach(docItem => byId.set(docItem.ID, docItem));
            const mergedAll = Array.from(byId.values());
            writeDeltaWatermark(wmKey, Date.now());
            _collectionReadCache.set(cacheKey, { data: mergedAll, ts: Date.now() });
            logger.log(`[Firestore Delta Sync] ${collectionName}: 0 base reads (cache=${cachedSnap.docs.length}) + ${deltaItems.length} delta reads`);
            return mergedAll;
          }
        } catch (deltaErr) {
          logger.log(`[Firestore Delta Sync] Fallback to full read for ${collectionName}:`, deltaErr?.message || deltaErr);
        }
      }

      const snap = await getDocs(baseCol);
      const fullRows = snapsToArray(snap);
      if (typeof Timestamp?.fromMillis === 'function') {
        writeDeltaWatermark(wmKey, Date.now());
      }
      _collectionReadCache.set(cacheKey, { data: fullRows, ts: Date.now() });
      return fullRows;
    }

    // Chunk allowedUids into arrays of maximum 30 elements (Firestore limits 'in' queries to 30)
    const chunks = [];
    for (let i = 0; i < allowedUids.length; i += 30) {
      chunks.push(allowedUids.slice(i, i + 30));
    }

    const promises = chunks.map(async (chunk) => {
      const q = query(baseCol, where("CreatedBy", "in", chunk));
      const snap = await getDocs(q);
      return snapsToArray(snap);
    });

    if (sharedWithUid) {
      const qShared = query(baseCol, where("SharedWith", "array-contains", sharedWithUid));
      promises.push((async () => {
        const snap = await getDocs(qShared);
        return snapsToArray(snap);
      })());
    }

    const results = await Promise.all(promises);
    // Flatten and deduplicate by ID
    const merged = [];
    const seen = new Set();
    for (const arr of results) {
      for (const item of arr) {
        if (!seen.has(item.ID)) {
          seen.add(item.ID);
          merged.push(item);
        }
      }
    }
    _collectionReadCache.set(cacheKey, { data: merged, ts: Date.now() });
    return merged;
  })();

  if (!forceRefresh) {
    _inFlightCollectionReads.set(cacheKey, fetchPromise);
  }
  try {
    return await fetchPromise;
  } finally {
    _inFlightCollectionReads.delete(cacheKey);
  }
}

export async function fbGetById(collectionName, id) {
  const db = getFirebaseDB();
  const snap = await getDoc(doc(db, collectionName, id));
  return snapToRecord(snap);
}

export async function fbAdd(collectionName, data, userId) {
  const db = getFirebaseDB();
  const id = data.ID || data.id || crypto.randomUUID();
  const record = cleanForFirestore({
    ...data,
    ID: id,
    CreatedBy: data.CreatedBy || userId || "",
    UpdatedBy: userId || data.UpdatedBy || "",
    _createdAt: data._createdAt || serverTimestamp(),
    _updatedAt: serverTimestamp(),
  });
  await setDoc(doc(db, collectionName, id), record);
  invalidateCollectionCache(collectionName);
  return { success: true, ID: id, ...record };
}

export async function fbUpdate(collectionName, data) {
  const db = getFirebaseDB();
  const id = data._docId || data.ID || data.id;
  if (!id) throw new Error(`fbUpdate: ID required for ${collectionName}`);
  const record = cleanForFirestore({ ...data, _updatedAt: serverTimestamp() });
  delete record.ID;
  delete record.id;
  delete record._docId;
  // Use setDoc with merge: true to safely upsert (update if exists, create if not)
  // preventing FirebaseError: No document to update
  try {
    await setDoc(doc(db, collectionName, id), record, { merge: true });
    invalidateCollectionCache(collectionName);
    return { success: true, ID: id };
  } catch (err) {
    const code = String(err?.code || '').toLowerCase();
    const msg = String(err?.message || '');
    if (code === 'permission-denied' || /missing or insufficient permissions/i.test(msg)) {
      try {
        const auth = getFirebaseAuth();
        const fbUid = auth?.currentUser?.uid || 'none';
        let userDocSummary = 'unknown';
        try {
          const uSnap = fbUid !== 'none' ? await getDoc(doc(db, COLLECTIONS.users, fbUid)) : null;
          if (uSnap && uSnap.exists()) {
            const u = uSnap.data();
            const cat = String(record.Category || record.category || 'herbicide').toLowerCase();
            const readPerm = u?.categoryAccess?.[cat]?.read ?? u?.CategoryAccess?.[cat]?.read ?? 'unset';
            const writePerm = u?.categoryAccess?.[cat]?.write ?? u?.CategoryAccess?.[cat]?.write ?? 'unset';
            const flags = `read=${readPerm},disabled=${u.disabled === true},isActive=${u.isActive !== false},capWrite=${u?.CategoryAccess?.[cat]?.write ?? 'unset'}`;
            userDocSummary = `exists(role=${u.Role || u.role || 'user'},active=${u.IsActive !== false},write=${writePerm},${flags})`;
          } else {
            userDocSummary = 'MISSING';
          }
        } catch (uErr) {
          userDocSummary = `err(${uErr?.code || uErr?.message})`;
        }
        let targetDocSummary = 'unknown';
        try {
          const dSnap = await getDoc(doc(db, collectionName, id));
          if (dSnap.exists()) {
            const d = dSnap.data();
            const pid = d.ProjectID ?? d.ProjectId ?? '';
            const docCat = String(record.Category || d.Category || d.category || 'herbicide').toLowerCase();
            let projState = 'none';
            if (pid !== '' && pid !== null && pid !== undefined) {
              try {
                const pCol = getCategoryCollection(docCat, 'projects');
                const pSnap = await getDoc(doc(db, pCol, String(pid)));
                projState = `${pid}(${typeof pid},exists=${pSnap.exists()})`;
              } catch (pErr) {
                projState = `${pid}(err=${pErr?.code || pErr?.message})`;
              }
            }
            targetDocSummary = `exists(owner=${d.CreatedBy ?? 'unset'},cat=${d.Category ?? 'unset'},proj=${projState})`;
          } else {
            targetDocSummary = 'NEW_DOC';
          }
        } catch (dErr) {
          targetDocSummary = `readErr(${dErr?.code || dErr?.message})`;
        }
        const fbProjId = db.app?.options?.projectId || 'unknown';
        console.error(`[Firebase] Permission denied on ${fbProjId}/${collectionName}/${id}: fbUid=${fbUid}, userDoc=${userDocSummary}, target=${targetDocSummary}`);
        err.message = `${msg} [${fbProjId}/${collectionName}/${id} | uid=${fbUid} | user=${userDocSummary} | doc=${targetDocSummary}]`;
      } catch {
        // Keep original error message if diagnostics fail
      }
    }
    throw err;
  }
}

export async function fbDelete(collectionName, id) {
  const db = getFirebaseDB();
  if (!id) throw new Error(`fbDelete: ID required for ${collectionName}`);
  await deleteDoc(doc(db, collectionName, id));
  invalidateCollectionCache(collectionName, { clearDeltaWatermark: true });
  return { success: true, ID: id };
}

export async function fbBatchWrite(collectionName, records, userId) {
  const db = getFirebaseDB();
  const list = Array.isArray(records) ? records : [];
  const ids = [];
  const BATCH_LIMIT = 450;

  for (let i = 0; i < list.length; i += BATCH_LIMIT) {
    const chunk = list.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const data of chunk) {
      const id = data.ID || data.id || crypto.randomUUID();
      const record = cleanForFirestore({
        ...data,
        ID: id,
        CreatedBy: userId || data.CreatedBy || "",
        _createdAt: serverTimestamp(),
        _updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, collectionName, id), record);
      ids.push(id);
    }
    await batch.commit();
  }

  invalidateCollectionCache(collectionName, { clearDeltaWatermark: true });
  return { success: true, count: ids.length, ids };
}

// ─── Trials ─────────────────────────────────────────────────────────────────

export async function fbGetTrials(userId) {
  return fbGetAll(COLLECTIONS.trials, userId);
}

export async function fbAddTrial(data, userId) {
  return fbAdd(COLLECTIONS.trials, data, userId);
}

export async function fbUpdateTrial(data) {
  return fbUpdate(COLLECTIONS.trials, data);
}

export async function fbDeleteTrial(id) {
  return fbDelete(COLLECTIONS.trials, id);
}

// ─── Formulations ────────────────────────────────────────────────────────────

export async function fbGetFormulations(userId) {
  return fbGetAll(COLLECTIONS.formulations, userId);
}

export async function fbAddFormulation(data, userId) {
  return fbAdd(COLLECTIONS.formulations, data, userId);
}

export async function fbUpdateFormulation(data) {
  return fbUpdate(COLLECTIONS.formulations, data);
}

export async function fbDeleteFormulation(id) {
  return fbDelete(COLLECTIONS.formulations, id);
}

// ─── Ingredients ─────────────────────────────────────────────────────────────

export async function fbGetIngredients(userId) {
  return fbGetAll(COLLECTIONS.ingredients, userId);
}

export async function fbAddIngredient(data, userId) {
  return fbAdd(COLLECTIONS.ingredients, data, userId);
}

export async function fbUpdateIngredient(data) {
  return fbUpdate(COLLECTIONS.ingredients, data);
}

export async function fbDeleteIngredient(id) {
  return fbDelete(COLLECTIONS.ingredients, id);
}

// ─── Projects ────────────────────────────────────────────────────────────────

export async function fbGetProjects(userId) {
  return fbGetAll(COLLECTIONS.projects, userId);
}

export async function fbAddProject(data, userId) {
  return fbAdd(COLLECTIONS.projects, data, userId);
}

export async function fbUpdateProject(data) {
  return fbUpdate(COLLECTIONS.projects, data);
}

export async function fbDeleteProject(id) {
  return fbDelete(COLLECTIONS.projects, id);
}

// ─── Blocks ──────────────────────────────────────────────────────────────────

export async function fbGetBlocks(userId) {
  return fbGetAll(COLLECTIONS.blocks, userId);
}

export async function fbAddBlock(data, userId) {
  return fbAdd(COLLECTIONS.blocks, data, userId);
}

// ─── Organisations ───────────────────────────────────────────────────────────

export async function fbGetOrganisations(userId, options = {}) {
  return fbGetAll(COLLECTIONS.organisations, userId, null, options);
}

export async function fbAddOrganisation(data, userId) {
  return fbAdd(COLLECTIONS.organisations, data, userId);
}

export async function fbUpdateOrganisation(id, data) {
  return fbUpdate(COLLECTIONS.organisations, id, data);
}

export async function fbDeleteOrganisation(id) {
  return fbDelete(COLLECTIONS.organisations, id);
}

// ─── Settings ────────────────────────────────────────────────────────────────

export async function fbGetUserSettings(userId) {
  if (!userId) return null;
  const db = getFirebaseDB();
  const userSnap = await getDoc(doc(db, COLLECTIONS.settings, userId));
  const userData = userSnap.exists() ? userSnap.data() : {};

  // Fetch admin keys configuration if available
  try {
    const adminSnap = await getDoc(doc(db, COLLECTIONS.settings, "adminKeys"));
    if (adminSnap.exists()) {
      const adminData = adminSnap.data();
      // If user doesn't have custom keys set, fall back to admin keys
      const mergedKeys = (userData.apiKeys && userData.apiKeys.length > 0) ? userData.apiKeys : (adminData.apiKeys || []);
      const mergedGroqKeys = (userData.groqApiKeys && userData.groqApiKeys.length > 0) ? userData.groqApiKeys : (adminData.groqApiKeys || []);
      return {
        ...adminData,
        ...userData,
        apiKeys: mergedKeys,
        groqApiKeys: mergedGroqKeys,
        geminiApiKey: userData.geminiApiKey || adminData.geminiApiKey || '',
        groqApiKey: userData.groqApiKey || adminData.groqApiKey || '',
        mistralApiKey: userData.mistralApiKey || adminData.mistralApiKey || '',
        openWeatherApiKey: userData.openWeatherApiKey || adminData.openWeatherApiKey || '',
        folderId: userData.folderId || adminData.folderId || '',
        sheetId: userData.sheetId || adminData.sheetId || '',
        scriptUrl: userData.scriptUrl || adminData.scriptUrl || '',
        appSecretToken: userData.appSecretToken || adminData.appSecretToken || ''
      };
    }
  } catch (err) {
    console.warn("Failed to retrieve admin keys fallback settings:", err);
  }

  return userSnap.exists() ? userData : null;
}

export async function fbSaveUserSettings(userId, settings, isAdmin = false) {
  const db = getFirebaseDB();
  await setDoc(
    doc(db, COLLECTIONS.settings, userId),
    {
      ...cleanForFirestore(settings),
      _updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  // If saved by an admin, mirror the admin's API keys to a global 'adminKeys' document
  if (isAdmin) {
    const apiKeys = Array.isArray(settings.apiKeys) ? settings.apiKeys : [];
    const groqApiKeys = Array.isArray(settings.groqApiKeys) ? settings.groqApiKeys : [];
    await setDoc(
      doc(db, COLLECTIONS.settings, "adminKeys"),
      {
        apiKeys,
        groqApiKeys,
        geminiApiKey: settings.geminiApiKey || '',
        groqApiKey: settings.groqApiKey || '',
        mistralApiKey: settings.mistralApiKey || '',
        openWeatherApiKey: settings.openWeatherApiKey || '',
        folderId: settings.folderId || '',
        sheetId: settings.sheetId || '',
        scriptUrl: settings.scriptUrl || '',
        appSecretToken: settings.appSecretToken || '',
        _updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  }

  return { success: true };
}

// ─── Global QR settings (publicly readable — controls LiveTrialPage) ─────────
// Stored at settings/globalQR so any device scanning a QR code can read it
// without authentication. Firestore rules must allow:
//   match /settings/globalQR { allow read: if true; }

export async function fbSaveGlobalQRSettings(qrOnlineFields) {
  const db = getFirebaseDB();
  await setDoc(
    doc(db, COLLECTIONS.settings, "globalQR"),
    { qrOnlineFields, _updatedAt: serverTimestamp() },
    { merge: true },
  );
  return { success: true };
}

export async function fbGetGlobalQRSettings() {
  try {
    const db = getFirebaseDB();
    const snap = await getDoc(doc(db, COLLECTIONS.settings, "globalQR"));
    return snap.exists() ? snap.data() : null;
  } catch {
    return null;
  }
}

// ─── Analysis Log ────────────────────────────────────────────────────────────

export async function fbGetAnalysisLogs(userId) {
  return fbGetAll(COLLECTIONS.analysisLog, userId);
}

export async function fbAddAnalysisLog(data, userId) {
  return fbAdd(COLLECTIONS.analysisLog, data, userId);
}

// ─── Spray Logs ──────────────────────────────────────────────────────────────

export async function fbGetSprayLogs(userId, projectId = null, trialId = null, sharedWithUid = null) {
  const db = getFirebaseDB();
  const baseCol = collection(db, COLLECTIONS.sprayLogs);
  let conditions = [];
  if (projectId) conditions.push(where("ProjectID", "==", projectId));
  if (trialId) conditions.push(where("TrialID", "==", trialId));

  if (!userId) {
    const q = conditions.length ? query(baseCol, ...conditions) : baseCol;
    const snap = await getDocs(q);
    return snapsToArray(snap);
  }

  const rawAllowed = Array.isArray(userId) ? userId : [userId];
  const allowedUids = Array.from(new Set(rawAllowed.filter(u => typeof u === 'string' && u.trim() !== '')));
  const chunks = [];
  for (let i = 0; i < allowedUids.length; i += 30) {
    chunks.push(allowedUids.slice(i, i + 30));
  }

  const promises = chunks.map(async (chunk) => {
    const q = query(baseCol, ...conditions, where("CreatedBy", "in", chunk));
    const snap = await getDocs(q);
    return snapsToArray(snap);
  });

  if (sharedWithUid) {
    const qShared = query(baseCol, ...conditions, where("SharedWith", "array-contains", sharedWithUid));
    promises.push((async () => {
      const snap = await getDocs(qShared);
      return snapsToArray(snap);
    })());
  }

  const results = await Promise.all(promises);
  const merged = [];
  const seen = new Set();
  for (const arr of results) {
    for (const item of arr) {
      if (!seen.has(item.ID)) {
        seen.add(item.ID);
        merged.push(item);
      }
    }
  }
  return merged;
}

export async function fbAddSprayLog(data, userId) {
  return fbAdd(COLLECTIONS.sprayLogs, data, userId);
}

// ─── Mass Observations (Date-keyed batch height & metric logs) ────────────────

export async function fbGetMassObservations(projectId, category = null) {
  const db = getFirebaseDB();
  const baseCol = collection(db, COLLECTIONS.massObservations);
  const conditions = [];
  if (projectId) conditions.push(where("ProjectID", "==", String(projectId)));
  if (category) conditions.push(where("Category", "==", category));

  // Query by ProjectID (+ Category) first; avoids composite index errors while keeping reads tight
  const q = conditions.length ? query(baseCol, ...conditions) : baseCol;
  const snap = await getDocs(q);
  const items = snapsToArray(snap);
  // Sort newest date first
  return items.sort((a, b) => String(b.Date || '').localeCompare(String(a.Date || '')));
}

export async function fbSaveMassObservation(data, userId = null) {
  const db = getFirebaseDB();
  const safeCat = data.Category || 'herbicide';
  const safeProj = String(data.ProjectID || 'project').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeDate = String(data.Date || new Date().toISOString().split('T')[0]).replace(/[^0-9-]/g, '');
  const docId = data.ID || `${safeCat}_${safeProj}_${safeDate}`;
  const docRef = doc(db, COLLECTIONS.massObservations, docId);

  const payload = cleanForFirestore({
    ...data,
    ID: docId,
    ProjectID: String(data.ProjectID || ''),
    Category: safeCat,
    Date: safeDate,
    ...(userId ? { CreatedBy: data.CreatedBy || userId, UpdatedBy: userId } : {}),
    UpdatedAt: new Date().toISOString(),
  });

  await setDoc(docRef, {
    ...payload,
    _updatedAt: serverTimestamp(),
  }, { merge: true });

  return payload;
}

export async function fbDeleteMassObservation(docId) {
  const db = getFirebaseDB();
  await deleteDoc(doc(db, COLLECTIONS.massObservations, String(docId)));
  return { success: true };
}

// ─── Batch import (migration) ─────────────────────────────────────────────────

/**
 * Imports an entire dataset exported from Google Sheets into Firestore.
 * dataMap shape: { trials: [...], formulations: [...], ... }
 */
export async function fbImportAll(dataMap, userId) {
  const results = {};
  const collectionMap = {
    trials: COLLECTIONS.trials,
    formulations: COLLECTIONS.formulations,
    ingredients: COLLECTIONS.ingredients,
    organisations: COLLECTIONS.organisations,
    projects: COLLECTIONS.projects,
    blocks: COLLECTIONS.blocks,
  };

  for (const [key, col] of Object.entries(collectionMap)) {
    const items = dataMap[key];
    if (!Array.isArray(items) || items.length === 0) {
      results[key] = { count: 0 };
      continue;
    }

    // Firestore batch limit = 500 ops
    const chunks = [];
    for (let i = 0; i < items.length; i += 400) {
      chunks.push(items.slice(i, i + 400));
    }

    let total = 0;
    for (const chunk of chunks) {
      const r = await fbBatchWrite(col, chunk, userId);
      total += r.count;
    }
    results[key] = { count: total };
  }
  return { success: true, results };
}

// ─── Category-aware data loading ─────────────────────────────────────────────

export async function fbGetAllData(allowedUids, category = 'herbicide', sharedWithUid = null, loadAllIngredients = true, options = {}) {
  const trialsCol = getCategoryCollection(category, 'trials');
  const formulationsCol = getCategoryCollection(category, 'formulations');
  const ingredientsCol = getCategoryCollection(category, 'ingredients');
  const projectsCol = getCategoryCollection(category, 'projects');
  const blocksCol = getCategoryCollection(category, 'blocks');

  const wrapPromise = async (name, promise) => {
    try {
      return await promise;
    } catch (e) {
      console.error(`[Firestore Load Error] Failed for ${name}:`, e);
      throw new Error(`"${name}" (${e.message})`, { cause: e });
    }
  };

  const wrapSettled = async (name, promise) => {
    try {
      return await promise;
    } catch (e) {
      console.warn(`[Firestore Load Warning] Secondary collection "${name}" failed:`, e?.message || e);
      return [];
    }
  };

  const stampCategory = (arr) =>
    Array.isArray(arr)
      ? arr.map(item => (item && typeof item === 'object' ? { ...item, Category: item.Category ? String(item.Category).trim().toLowerCase() : category } : item))
      : [];

  const [trials, formulations, ingredients, organisations, projects, blocks] =
    await Promise.all([
      wrapPromise(trialsCol, fbGetAll(trialsCol, allowedUids, sharedWithUid, options)),
      wrapPromise(formulationsCol, fbGetAll(formulationsCol, allowedUids, sharedWithUid, options)),
      wrapSettled(ingredientsCol, fbGetAll(ingredientsCol, loadAllIngredients ? null : allowedUids, loadAllIngredients ? null : sharedWithUid, options)),
      wrapSettled('organisations', fbGetOrganisations(allowedUids, options)),
      wrapPromise(projectsCol, fbGetAll(projectsCol, allowedUids, sharedWithUid, options)),
      wrapSettled(blocksCol, fbGetAll(blocksCol, allowedUids, sharedWithUid, options))
    ]);
  return {
    trials: stampCategory(trials),
    formulations: stampCategory(formulations),
    ingredients: stampCategory(ingredients),
    organisations,
    projects: stampCategory(projects),
    blocks: stampCategory(blocks),
  };
}

// ─── Category-aware CRUD helpers ─────────────────────────────────────────────

export async function fbCatGetTrials(category, userId, sharedWithUid = null) {
  return fbGetAll(getCategoryCollection(category, 'trials'), userId, sharedWithUid);
}
export async function fbCatAddTrial(category, data, userId) {
  return fbAdd(getCategoryCollection(category, 'trials'), data, userId);
}
export async function fbCatUpdateTrial(category, data) {
  return fbUpdate(getCategoryCollection(category, 'trials'), data);
}
export async function fbCatDeleteTrial(category, id) {
  return fbDelete(getCategoryCollection(category, 'trials'), id);
}

export async function fbCatGetFormulations(category, userId, sharedWithUid = null) {
  return fbGetAll(getCategoryCollection(category, 'formulations'), userId, sharedWithUid);
}
export async function fbCatAddFormulation(category, data, userId) {
  return fbAdd(getCategoryCollection(category, 'formulations'), data, userId);
}
export async function fbCatUpdateFormulation(category, data) {
  return fbUpdate(getCategoryCollection(category, 'formulations'), data);
}
export async function fbCatDeleteFormulation(category, id) {
  return fbDelete(getCategoryCollection(category, 'formulations'), id);
}

export async function fbCatGetIngredients(category, userId, sharedWithUid = null) {
  return fbGetAll(getCategoryCollection(category, 'ingredients'), userId, sharedWithUid);
}
export async function fbCatAddIngredient(category, data, userId) {
  return fbAdd(getCategoryCollection(category, 'ingredients'), data, userId);
}
export async function fbCatUpdateIngredient(category, data) {
  return fbUpdate(getCategoryCollection(category, 'ingredients'), data);
}
export async function fbCatDeleteIngredient(category, id) {
  return fbDelete(getCategoryCollection(category, 'ingredients'), id);
}

export async function fbCatGetProjects(category, userId, sharedWithUid = null) {
  return fbGetAll(getCategoryCollection(category, 'projects'), userId, sharedWithUid);
}
export async function fbCatAddProject(category, data, userId) {
  return fbAdd(getCategoryCollection(category, 'projects'), data, userId);
}
export async function fbCatUpdateProject(category, data) {
  return fbUpdate(getCategoryCollection(category, 'projects'), data);
}
export async function fbCatDeleteProject(category, id) {
  return fbDelete(getCategoryCollection(category, 'projects'), id);
}

export async function fbCatGetBlocks(category, userId) {
  return fbGetAll(getCategoryCollection(category, 'blocks'), userId);
}
export async function fbCatAddBlock(category, data, userId) {
  return fbAdd(getCategoryCollection(category, 'blocks'), data, userId);
}
export async function fbCatUpdateBlock(category, data) {
  return fbUpdate(getCategoryCollection(category, 'blocks'), data);
}
export async function fbCatDeleteBlock(category, id) {
  return fbDelete(getCategoryCollection(category, 'blocks'), id);
}

export async function fbCatBatchWrite(category, collectionType, records, userId) {
  return fbBatchWrite(getCategoryCollection(category, collectionType), records, userId);
}

// Category-aware import
export async function fbCatImportAll(category, dataMap, userId) {
  const results = {};
  const collectionTypes = ['trials', 'formulations', 'ingredients', 'projects', 'blocks'];

  for (const key of collectionTypes) {
    const items = dataMap[key];
    if (!Array.isArray(items) || items.length === 0) {
      results[key] = { count: 0 };
      continue;
    }
    const colName = getCategoryCollection(category, key);
    const chunks = [];
    for (let i = 0; i < items.length; i += 400) {
      chunks.push(items.slice(i, i + 400));
    }
    let total = 0;
    for (const chunk of chunks) {
      const r = await fbBatchWrite(colName, chunk, userId);
      total += r.count;
    }
    results[key] = { count: total };
  }
  // Also import organisations (shared)
  if (Array.isArray(dataMap.organisations) && dataMap.organisations.length > 0) {
    const r = await fbBatchWrite(COLLECTIONS.organisations, dataMap.organisations, userId);
    results.organisations = { count: r.count };
  }
  return { success: true, results };
}

// ─── AI Chat Sessions ────────────────────────────────────────────────────────
export async function fbGetAiChatSessions(userId) {
  return fbGetAll(COLLECTIONS.aiChatSessions, userId);
}

const MAX_FIRESTORE_DEPTH = 12;

function stripNestedArraysStrictly(value, depth = 0) {
  if (depth > MAX_FIRESTORE_DEPTH) return null;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const out = [];
    for (const el of value) {
      if (el === undefined || typeof el === 'function' || typeof el === 'symbol') continue;
      if (typeof el === 'number' && !Number.isFinite(el)) continue;
      if (Array.isArray(el)) {
        const obj = {};
        el.forEach((cell, idx) => {
          obj[`col_${idx}`] = stripNestedArraysStrictly(cell === undefined ? null : cell, depth + 1);
        });
        out.push(obj);
      } else if (el !== null && typeof el === 'object') {
        const proto = Object.getPrototypeOf(el);
        if (proto !== Object.prototype && proto !== null && !(el instanceof Date)) continue;
        out.push(stripNestedArraysStrictly(el, depth + 1));
      } else {
        out.push(el);
      }
    }
    return out;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null && !(value instanceof Date)) return {};
  const objOut = {};
  for (const [k, v] of Object.entries(value)) {
    if (!k || /^__.*__$/.test(k)) continue;
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    objOut[k] = stripNestedArraysStrictly(v, depth + 1);
  }
  return objOut;
}

export async function fbSaveAiChatSession(data, userId) {
  const db = getFirebaseDB();
  const id = String(data?.id || data?.ID || Date.now());
  const sanitized = sanitizeAiChatSessionForFirestore({
    ...(data && typeof data === 'object' ? data : {}),
    ID: id,
    id: id,
    CreatedBy: userId || "",
  });
  const baseObj = (sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized)) ? sanitized : {};

  // Strict JSON round-trip check before attaching root-level serverTimestamp(),
  // followed by explicit array/depth validation guaranteeing zero nested arrays / non-plain entities.
  let roundTripped = baseObj;
  try {
    roundTripped = JSON.parse(JSON.stringify(baseObj));
  } catch (rtErr) {
    logger.warn('[FirestoreSave] JSON round-trip fallback triggered:', rtErr?.message || rtErr);
  }
  let strictPlainObj = stripNestedArraysStrictly(roundTripped);

  // Guard against Firestore's 1 MiB document size limit (keep full rich artifacts in Dexie/IndexedDB)
  try {
    if (JSON.stringify(strictPlainObj).length > 750000 && Array.isArray(strictPlainObj.messages)) {
      strictPlainObj = {
        ...strictPlainObj,
        messages: strictPlainObj.messages.map(m => (
          m && typeof m === 'object' && m.artifact
            ? {
                ...m,
                artifact: {
                  artifactType: m.artifact.artifactType || 'summary',
                  title: m.artifact.title || '',
                  category: m.artifact.category || strictPlainObj.category || 'herbicide',
                  summary: m.artifact.summary || '',
                  _slimmedForCloud: true,
                },
              }
            : m
        )),
      };
    }
  } catch (sizeErr) {
    logger.warn('[FirestoreSave] Size-guard check skipped:', sizeErr?.message || sizeErr);
  }

  const record = {
    ...(strictPlainObj && typeof strictPlainObj === 'object' && !Array.isArray(strictPlainObj) ? strictPlainObj : {}),
    _updatedAt: serverTimestamp(),
  };
  const issues = validateFirestorePayload(record);
  if (issues.length > 0) {
    logger.warn('[FirestoreSave] Invalid payload path:', issues);
  }
  try {
    await setDoc(doc(db, COLLECTIONS.aiChatSessions, id), record, { merge: true });
    invalidateCollectionCache(COLLECTIONS.aiChatSessions);
  } catch (setErr) {
    // Final ultra-safe cloud write fallback: strip heavy artifacts so conversation text still syncs cleanly
    if (setErr?.code === 'invalid-argument' && Array.isArray(record.messages)) {
      const textOnlyRecord = {
        ...record,
        messages: record.messages.map(m => (
          m && typeof m === 'object'
            ? { role: m.role || 'assistant', content: String(m.content || '').slice(0, 30000) }
            : m
        )),
        _updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, COLLECTIONS.aiChatSessions, id), textOnlyRecord, { merge: true });
      return textOnlyRecord;
    }
    throw setErr;
  }
  return record;
}

export async function fbDeleteAiChatSession(id) {
  return fbDelete(COLLECTIONS.aiChatSessions, id);
}

// ─── Account Data Recovery & Re-Linking ──────────────────────────────────────
/**
 * Scans all root and category-specific collections for records matching
 * a given user email/username or any associated old UIDs, and re-binds CreatedBy to targetUid.
 */
export async function fbReclaimOrphanedUserData(emailOrUsername, targetUid, previousUids = []) {
  if (!targetUid) throw new Error('targetUid is required for data reclamation');
  if (!emailOrUsername) return { success: true, count: 0, collectionsUpdated: {}, discoveredUids: [] };

  const db = getFirebaseDB();
  const searchTerms = new Set([emailOrUsername.toLowerCase().trim()]);
  const discoveredOldUids = new Set();

  if (Array.isArray(previousUids)) {
    previousUids.forEach(u => {
      if (u && typeof u === 'string' && u !== targetUid) {
        searchTerms.add(u);
        discoveredOldUids.add(u);
      }
    });
  }

  // 1. Automatically query the `users` collection to discover any other accounts sharing this email & name variations
  const nameVariations = new Set();
  try {
    const usersCol = collection(db, COLLECTIONS.users);
    const emailLower = emailOrUsername.toLowerCase().trim();
    const emailPrefix = emailLower.split('@')[0];
    if (emailPrefix) nameVariations.add(emailPrefix);
    
    // Fetch all users to safely match case-insensitively across Username / email / Name fields
    const usersSnap = await getDocs(usersCol);
    usersSnap.docs.forEach(d => {
      const uData = d.data();
      const uEmail = (uData.Username || uData.username || uData.email || '').toLowerCase().trim();
      if (uEmail === emailLower || d.id === targetUid) {
        if (d.id !== targetUid) {
          discoveredOldUids.add(d.id);
          searchTerms.add(d.id);
        }
        if (uData.Name) {
          nameVariations.add(uData.Name.trim());
          nameVariations.add(uData.Name.toLowerCase().trim());
        }
        if (uData.displayName) {
          nameVariations.add(uData.displayName.trim());
          nameVariations.add(uData.displayName.toLowerCase().trim());
        }
        if (Array.isArray(uData.previousUids)) {
          uData.previousUids.forEach(prev => {
            if (prev && prev !== targetUid) {
              discoveredOldUids.add(prev);
              searchTerms.add(prev);
            }
          });
        }
      }
    });
  } catch (uErr) {
    logger.log('[DataRecovery] Skipped listing users collection (non-admin):', uErr?.code || uErr?.message);
  }

  // Gather all unique collection names across all categories & root
  const categories = ['herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant'];
  const types = ['trials', 'projects', 'formulations', 'ingredients', 'blocks'];
  const collectionsToScan = new Set(['organisations', 'sprayLogs', 'massObservations', 'aiChatSessions', ...types]);

  categories.forEach(cat => {
    types.forEach(t => collectionsToScan.add(getCategoryCollection(cat, t)));
  });

  let totalUpdated = 0;
  const collectionsUpdated = {};

  for (const colName of collectionsToScan) {
    try {
      const colRef = collection(db, colName);
      const docsToUpdate = new Map();

      // Search CreatedBy, InvestigatorName, and AuthorEmail against all terms and name variations
      const allQueryTerms = new Set([...searchTerms, ...nameVariations]);

      for (const term of allQueryTerms) {
        if (!term) continue;
        
        // 1. Search CreatedBy
        const qCreated = query(colRef, where("CreatedBy", "==", term));
        const snapCreated = await getDocs(qCreated);
        snapCreated.docs.forEach(d => {
          if (d.id && d.data().CreatedBy !== targetUid) {
            docsToUpdate.set(d.id, d.ref);
          }
        });

        // 2. Search InvestigatorName (for trials/projects)
        if (colName.includes('trials') || colName.includes('projects')) {
          const qInv = query(colRef, where("InvestigatorName", "==", term));
          const snapInv = await getDocs(qInv);
          snapInv.docs.forEach(d => {
            if (d.id && d.data().CreatedBy !== targetUid) {
              docsToUpdate.set(d.id, d.ref);
            }
          });
        }

        // 3. Search AuthorEmail (for shared/legacy records)
        const qAuth = query(colRef, where("AuthorEmail", "==", term));
        const snapAuth = await getDocs(qAuth);
        snapAuth.docs.forEach(d => {
          if (d.id && d.data().CreatedBy !== targetUid) {
            docsToUpdate.set(d.id, d.ref);
          }
        });
      }

      if (docsToUpdate.size > 0) {
        let batch = writeBatch(db);
        let batchCount = 0;
        for (const docRef of docsToUpdate.values()) {
          batch.update(docRef, {
            CreatedBy: targetUid,
            _updatedAt: serverTimestamp()
          });
          batchCount++;
          if (batchCount >= 450) { // Keep batch under Firestore 500 limit
            await batch.commit();
            batch = writeBatch(db);
            batchCount = 0;
          }
        }
        if (batchCount > 0) {
          await batch.commit();
        }
        collectionsUpdated[colName] = docsToUpdate.size;
        totalUpdated += docsToUpdate.size;
      }
    } catch (err) {
      if (err?.code === 'permission-denied' || /missing or insufficient permissions/i.test(String(err?.message || ''))) {
        logger.log(`[DataRecovery] Skipped inaccessible collection ${colName}`);
      } else {
        console.warn(`[DataRecovery] Error scanning collection ${colName}:`, err);
      }
    }
  }

  // 2. Persist discovered old UIDs into target user profile's previousUids array
  if (discoveredOldUids.size > 0) {
    try {
      const targetUserRef = doc(db, COLLECTIONS.users, targetUid);
      const targetSnap = await getDoc(targetUserRef);
      if (targetSnap.exists()) {
        const existingPrev = targetSnap.data().previousUids || [];
        const mergedPrev = [...new Set([...existingPrev, ...discoveredOldUids])].filter(id => id && id !== targetUid);
        await updateDoc(targetUserRef, {
          previousUids: mergedPrev,
          _updatedAt: serverTimestamp()
        });
      }
    } catch (pErr) {
      console.warn('[DataRecovery] Failed to update target user previousUids:', pErr);
    }
  }

  const oldUidList = [...discoveredOldUids];
  logger.log(`[DataRecovery] Successfully reclaimed ${totalUpdated} records for ${emailOrUsername} -> ${targetUid}. Discovered Old UIDs:`, oldUidList);
  return { success: true, count: totalUpdated, collectionsUpdated, discoveredUids: oldUidList };
}


