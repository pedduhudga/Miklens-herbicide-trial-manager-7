// src/services/db.js
import { saveSyncQueueOffline, loadSyncQueueOffline, upsertSyncQueueItemsOffline, stripQueueForLocalStorage } from './offlineStorage.js';
import { updateBridgedAppState } from './appStateBridge.js';
import safeStorage from '../utils/safeStorage.js';
import { fetchWithTimeout } from '../utils/fetchWithTimeout.js';

const OFFLINE_ACTIONS = [
    'addTrial', 'createTrialRecord', 'updateTrialRecord', 'updateTrialStatus',
    'addFormulation', 'updateFormulation', 'addIngredient', 'updateIngredient',
    'finalizeTrial', 'addBatchTrials',
    'updateProject', 'addBlock', 'addOrganisation', 'updateOrganisation',
    'deleteTrialRecord', 'deleteFormulation', 'deleteProject', 'deleteBlock',
    'deleteOrganisation', 'deleteIngredient'
];

export async function apiCall(action, payload = {}, showOverlay = true, getAppState, skipQueueOnFailure = false) {
    const state = getAppState ? getAppState() : null;

    if (!state || !state.settings || !state.settings.scriptUrl) {
        console.warn('API call attempted without proper state/settings configured:', action);
        return { _errType: 'config', message: 'Application settings not configured.' };
    }

    const queueItem = async (errType, msg) => {
        if (!skipQueueOnFailure && OFFLINE_ACTIONS.includes(action)) {
            const queuedAction = {
                id: `sync_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
                action: action,
                payload: payload,
                timestamp: new Date().toISOString(),
                status: 'pending',
                attempts: 0
            };
            try {
                // ALWAYS read from live in-memory state / IndexedDB — NEVER rely on localStorage alone,
                // because localStorage hits 5MB quota with photos and would return [] and clear IndexedDB!
                const memoryQueue = Array.isArray(getAppState?.()?.syncQueue) ? getAppState().syncQueue : [];
                let idbQueue = [];
                try {
                    idbQueue = await loadSyncQueueOffline();
                } catch {
                    idbQueue = [];
                }
                const byId = new Map();
                [...(Array.isArray(idbQueue) ? idbQueue : []), ...memoryQueue].forEach(it => {
                    if (!it || typeof it !== 'object') return;
                    const key = String(it.id ?? it.ID ?? '');
                    if (key) byId.set(key, it);
                });
                const queue = Array.from(byId.values());
                const payloadsEqual = (a, b) => {
                    if (a === b) return true;
                    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
                    const keysA = Object.keys(a);
                    const keysB = Object.keys(b);
                    if (keysA.length !== keysB.length) return false;
                    for (let i = 0; i < keysA.length; i++) {
                        const k = keysA[i];
                        if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
                        const va = a[k];
                        const vb = b[k];
                        if (va === vb) continue;
                        if (typeof va === 'object' || typeof vb === 'object') {
                            if (JSON.stringify(va) !== JSON.stringify(vb)) return false;
                        } else {
                            return false;
                        }
                    }
                    return true;
                };
                const isDup = queue.some(item => item.action === action && payloadsEqual(item.payload, payload));
                if (!isDup) {
                    queue.push(queuedAction);

                    // ATOMICALLY upsert into IndexedDB (never wipes other queued photos!)
                    try {
                        await upsertSyncQueueItemsOffline(queuedAction);
                        if ('serviceWorker' in navigator && 'SyncManager' in window) {
                            navigator.serviceWorker.ready.then(reg => {
                                return reg.sync.register('background-sync-trials');
                            }).catch(err => console.warn('[BackgroundSync] Registration failed:', err));
                        }
                    } catch (idbErr) {
                        console.error('[OfflineQueue] IndexedDB write failed:', idbErr);
                    }

                    // Store only lightweight metadata in localStorage (no base64 blobs)
                    if (!safeStorage.setJson('syncQueue', stripQueueForLocalStorage(queue))) {
                        console.warn('[OfflineQueue] safeStorage metadata write skipped; item is preserved in IndexedDB.');
                    }

                    // Update React state
                    updateBridgedAppState({ syncQueue: queue });
                }
            } catch (e) {
                console.error('[OfflineQueue] Failed to append to syncQueue:', e);
            }

            return { success: true, offline: true, _queuedAction: queuedAction, ...payload };
        }
        return { _errType: errType, message: msg };
    };

    const isOnline = getAppState ? getAppState().isOnline !== false : true;
    if (!isOnline) {
        return queueItem('network', 'Offline');
    }

    const getEffectiveFolderId = () => {
        if (state.auth) {
            if (state.auth.user && state.auth.user.personalDriveFolderId) {
                return state.auth.user.personalDriveFolderId;
            }
            if (state.auth.personalDriveFolderId) {
                return state.auth.personalDriveFolderId;
            }
        }
        return state.settings.folderId;
    };

    const getAuthPayload = () => {
        if (!state.auth) return undefined;
        const authObject = state.auth.user ? { ...state.auth.user, token: state.auth.token } : { ...state.auth };
        const resolvedUid = authObject.uid || state.auth.uid || authObject.ID || authObject.id;
        if (resolvedUid && !authObject.ID) authObject.ID = resolvedUid;
        if (resolvedUid && !authObject.uid) authObject.uid = resolvedUid;
        const rawRole = String(authObject.Role || authObject.role || '').toLowerCase();
        if (rawRole === 'admin') authObject.Role = 'Admin';
        else if (rawRole === 'developer') authObject.Role = 'Developer';
        else if (rawRole === 'viewer') authObject.Role = 'Viewer';
        else if (!authObject.Role && rawRole) authObject.Role = 'User';
        if (authObject.token && authObject.Token === undefined) {
            authObject.Token = authObject.token;
        }
        if (authObject.Token && authObject.token === undefined) {
            authObject.token = authObject.Token;
        }
        if (state.auth.username) authObject.username = state.auth.username;
        if (state.auth.password) authObject.password = state.auth.password;
        return authObject;
    };

    const unwrapResponse = (payload) => {
        if (Array.isArray(payload)) return payload;
        if (!payload || typeof payload !== 'object') return payload;
        if (payload.data !== undefined && payload.data !== payload) return unwrapResponse(payload.data);
        if (payload.response !== undefined && payload.response !== payload) return unwrapResponse(payload.response);
        if (payload.payload !== undefined && payload.payload !== payload) return unwrapResponse(payload.payload);
        return payload;
    };

    const buildQueueError = (errType, msg) => ({ _errType: errType, message: msg });

    const processRawResult = (rawResult) => {
        const errorMsg = rawResult?.message || (rawResult?.data && rawResult.data.message) || (rawResult?.response && rawResult.response.message);
        const isError = rawResult?.status === 'error'
            || (rawResult?.data && rawResult.data.status === 'error')
            || (rawResult?.response && rawResult.response.status === 'error')
            || rawResult?.success === false
            || (rawResult?.data && rawResult.data.success === false)
            || (rawResult?.response && rawResult.response.success === false);

        if (isError) return buildQueueError('server', errorMsg || 'Unknown server error');
        return unwrapResponse(rawResult);
    };

    const appState = getAppState ? getAppState() : null;
    const platformAdapter = appState?.platformAdapter;

    if (window.google && window.google.script && typeof window.google.script.run === 'object') {
        return new Promise((resolve) => {
            if (showOverlay) platformAdapter?.showLoading?.(true);
            try {
                const authPayload = getAuthPayload();
                const fullPayload = {
                    ...payload,
                    spreadsheetId: state.settings.sheetId,
                    folderId: getEffectiveFolderId(),
                    auth: authPayload
                };
                window.google.script.run
                    .withSuccessHandler((response) => resolve(processRawResult(response)))
                    .withFailureHandler((error) => resolve(buildQueueError('server', error?.message || String(error))))
                    .handleRequest({ action, payload: fullPayload, auth: authPayload });
            } catch (err) {
                resolve(buildQueueError('client', err?.message || String(err)));
            } finally {
                if (showOverlay) platformAdapter?.showLoading?.(false);
            }
        });
    }

    if (showOverlay) platformAdapter?.showLoading?.(true);

    try {
        const { _timeoutMs, ...sanitizedPayload } = payload || {};
        const requestTimeoutMs = Number(_timeoutMs) > 0
            ? Number(_timeoutMs)
            : (action === 'uploadPhoto' ? 120000 : 25000);
        const fullPayload = {
            ...sanitizedPayload,
            spreadsheetId: state.settings.sheetId,
            folderId: getEffectiveFolderId(),
        };
        const appSecretToken = sanitizedPayload.handshakeTokenOverride || (state.settings && state.settings.appSecretToken) || '';
        const res = await fetchWithTimeout(String(state.settings.scriptUrl).replace(/\s/g, ''), {
            method: 'POST',
            body: JSON.stringify({ action, payload: fullPayload, auth: getAuthPayload(), appSecretToken }),
        }, requestTimeoutMs);

        if (!res.ok) {
            if (OFFLINE_ACTIONS.includes(action)) {
                return queueItem('network', `HTTP ${res.status}: ${res.statusText}`);
            }
            return buildQueueError('network', `HTTP ${res.status}: ${res.statusText}`);
        }

        const text = await res.text();
        let rawResult;
        try { rawResult = JSON.parse(text); } catch (e) { return buildQueueError('parse', 'Invalid JSON from server'); }

        return processRawResult(rawResult);
    } catch (error) {
        if (OFFLINE_ACTIONS.includes(action)) {
            return queueItem('fetch', error.message);
        }
        return buildQueueError('fetch', error.message);
    } finally {
        const liveState = typeof getAppState === 'function' ? getAppState() : null;
        if (showOverlay && liveState?.platformAdapter?.showLoading) {
            liveState.platformAdapter.showLoading(false);
        }
    }
}

function findFirstArray(value) {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== 'object') return null;

    for (const nested of Object.values(value)) {
        const array = findFirstArray(nested);
        if (array) return array;
    }
    return null;
}

function findObjectValues(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const values = Object.values(value);
    if (!values.length) return null;
    const allObjects = values.every(v => v && typeof v === 'object' && !Array.isArray(v));
    if (allObjects) return values;
    const nested = values.map(findObjectValues).find(Boolean);
    return nested || null;
}

/**
 * Reassemble chunked JSON fields that were split across multiple columns
 * due to Google Sheets' 50,000 character cell limit.
 * Fields with suffixes like FieldName__p1, FieldName__p2 are reassembled.
 */
export function reassembleChunkedFields(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
    
    const result = { ...obj };
    const fieldPartsMap = {};
    
    // Find all chunked fields and group them
    for (const key of Object.keys(result)) {
        const match = key.match(/^(.+?)__p(\d+)$/);
        if (match) {
            const fieldName = match[1];
            const partNum = parseInt(match[2], 10);
            if (!fieldPartsMap[fieldName]) {
                fieldPartsMap[fieldName] = [];
            }
            fieldPartsMap[fieldName][partNum - 1] = result[key];
        }
    }
    
    // Reassemble each chunked field
    for (const [fieldName, parts] of Object.entries(fieldPartsMap)) {
        // sheetMirror stores part 1 in result[fieldName] (without __p1) and parts 2+ in __p2, __p3...
        if (parts[0] === undefined && result[fieldName] !== undefined) {
            parts[0] = result[fieldName];
        }
        // Remove all chunk keys from result
        for (let i = 1; i <= parts.length + 1; i++) {
            delete result[`${fieldName}__p${i}`];
        }
        delete result[`${fieldName}__parts`];
        
        // Join all parts and store as original field name
        const assembled = parts.filter(p => p !== undefined && p !== null && p !== '').join('');
        if (assembled) {
            result[fieldName] = assembled;
        }
    }
    
    return result;
}

function normalizeArrayResponse(response, key) {
    let arr = null;
    
    if (Array.isArray(response)) arr = response;
    else if (!response || typeof response !== 'object') arr = null;
    else if (Array.isArray(response[key])) arr = response[key];
    else if (Array.isArray(response.data)) arr = response.data;
    else if (response.data && Array.isArray(response.data[key])) arr = response.data[key];
    else if (response.data && response.data.response) {
        const nested = normalizeArrayResponse(response.data.response, key);
        if (Array.isArray(nested)) arr = nested;
    }
    else if (response.data && response.data.payload) {
        const nested = normalizeArrayResponse(response.data.payload, key);
        if (Array.isArray(nested)) arr = nested;
    }
    else if (Array.isArray(response.result)) arr = response.result;
    else if (response.result && Array.isArray(response.result[key])) arr = response.result[key];
    else if (response.result && response.result.response) {
        const nested = normalizeArrayResponse(response.result.response, key);
        if (Array.isArray(nested)) arr = nested;
    }
    else if (response.result && response.result.payload) {
        const nested = normalizeArrayResponse(response.result.payload, key);
        if (Array.isArray(nested)) arr = nested;
    }
    else if (response.payload && Array.isArray(response.payload)) arr = response.payload;
    else if (response.payload && Array.isArray(response.payload[key])) arr = response.payload[key];
    else if (response.payload && response.payload.response) {
        const nested = normalizeArrayResponse(response.payload.response, key);
        if (Array.isArray(nested)) arr = nested;
    }
    else if (response.payload && response.payload.data) {
        const nested = normalizeArrayResponse(response.payload.data, key);
        if (Array.isArray(nested)) arr = nested;
    }
    else if (response.response && Array.isArray(response.response[key])) arr = response.response[key];
    else if (response.response) {
        const nested = normalizeArrayResponse(response.response, key);
        if (Array.isArray(nested)) arr = nested;
    }
    else {
        const keys = Object.keys(response);
        if (keys.length === 1 && Array.isArray(response[keys[0]])) arr = response[keys[0]];
        else {
            const foundArray = findFirstArray(response);
            if (Array.isArray(foundArray)) arr = foundArray;
            else {
                const foundObjectValues = findObjectValues(response[key]) || findObjectValues(response.data) || findObjectValues(response.result) || findObjectValues(response.payload) || findObjectValues(response);
                if (Array.isArray(foundObjectValues)) arr = foundObjectValues;
            }
        }
    }

    if (!arr) {
        if (response && (response._errType || response.message || response.error)) {
            console.warn('Received non-array API response for list fetch:', { key, response });
        } else {
            console.warn('Unable to normalize API response to array:', { key, response });
        }
        return [];
    }

    // Reassemble chunked JSON fields in each record
    return arr.map(item => {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
            return reassembleChunkedFields(item);
        }
        return item;
    });
}

export const getAllData = (payload, getAppState, showOverlay = true) =>
    apiCall('getAllData', payload, showOverlay, getAppState).then(res => {
        if (!res || typeof res !== 'object') return res;
        const out = { ...res };
        for (const [k, v] of Object.entries(out)) {
            if (Array.isArray(v)) {
                out[k] = v.map(item => (item && typeof item === 'object' && !Array.isArray(item) ? reassembleChunkedFields(item) : item));
            }
        }
        return out;
    });
export const getTrials = (payload, getAppState, showOverlay = true) => apiCall('getTrials', payload, showOverlay, getAppState).then(res => normalizeArrayResponse(res, 'trials'));
export const addTrial = (payload, getAppState, showOverlay = true) => apiCall('addTrial', payload, showOverlay, getAppState);
export const updateTrial = (payload, getAppState, showOverlay = true) => apiCall('updateTrialRecord', payload, showOverlay, getAppState);
export const deleteTrial = (payload, getAppState, showOverlay = true) => apiCall('deleteTrialRecord', payload, showOverlay, getAppState);
export const getProjects = (payload, getAppState, showOverlay = true) => apiCall('getProjects', payload, showOverlay, getAppState).then(res => normalizeArrayResponse(res, 'projects'));
export const addProject = (payload, getAppState, showOverlay = true) => apiCall('addProject', payload, showOverlay, getAppState);
export const updateProject = (payload, getAppState, showOverlay = true) => apiCall('updateProject', payload, showOverlay, getAppState);
export const addBlock = (payload, getAppState, showOverlay = true) => apiCall('addBlock', payload, showOverlay, getAppState);
export const addFormulation = (payload, getAppState, showOverlay = true) => apiCall('addFormulation', payload, showOverlay, getAppState);
export const addIngredient = (payload, getAppState, showOverlay = true) => apiCall('addIngredient', payload, showOverlay, getAppState);
export const finalizeTrial = (payload, getAppState, showOverlay = true) => apiCall('finalizeTrial', payload, showOverlay, getAppState);
export const addBatchTrials = (payload, getAppState, showOverlay = true) => apiCall('addBatchTrials', payload, showOverlay, getAppState);
export const updateTrialStatus = (payload, getAppState, showOverlay = true) => apiCall('updateTrialStatus', payload, showOverlay, getAppState);
export const upsertEmbedding = (payload, getAppState, showOverlay = true) => apiCall('upsertEmbedding', payload, showOverlay, getAppState);
export const loadSmartIndex = (payload, getAppState, showOverlay = true) => apiCall('loadSmartIndex', payload, showOverlay, getAppState);
export const clearSmartEmbeddings = (payload, getAppState, showOverlay = true) => apiCall('clearSmartEmbeddings', payload, showOverlay, getAppState);

export const getFormulations = (payload, getAppState, showOverlay = true) => apiCall('getFormulations', payload, showOverlay, getAppState).then(res => normalizeArrayResponse(res, 'formulations'));
export const deleteFormulation = (payload, getAppState, showOverlay = true) => apiCall('deleteFormulation', payload, showOverlay, getAppState);
export const getIngredients = (payload, getAppState, showOverlay = true) => apiCall('getIngredients', payload, showOverlay, getAppState).then(res => normalizeArrayResponse(res, 'ingredients'));
export const deleteIngredient = (payload, getAppState, showOverlay = true) => apiCall('deleteIngredient', payload, showOverlay, getAppState);
export const getOrganisations = (payload, getAppState, showOverlay = true) => apiCall('getOrganisations', payload, showOverlay, getAppState).then(res => normalizeArrayResponse(res, 'organisations'));
export const addOrganisation = (payload, getAppState, showOverlay = true) => apiCall('addOrganisation', payload, showOverlay, getAppState);
export const updateOrganisation = (payload, getAppState, showOverlay = true) => apiCall('updateOrganisation', payload, showOverlay, getAppState);
export const deleteOrganisation = (payload, getAppState, showOverlay = true) => apiCall('deleteOrganisation', payload, showOverlay, getAppState);
export const deleteProject = (payload, getAppState, showOverlay = true) => apiCall('deleteProject', payload, showOverlay, getAppState);

export const loginUser = (payload, getAppState, showOverlay = true) => apiCall('login', payload, showOverlay, getAppState);
export const getUsers = (payload, getAppState, showOverlay = true) => apiCall('getUsersList', payload, showOverlay, getAppState);
export const updateUser = (payload, getAppState, showOverlay = true) => apiCall('adminUpdateUserConfig', payload, showOverlay, getAppState);
