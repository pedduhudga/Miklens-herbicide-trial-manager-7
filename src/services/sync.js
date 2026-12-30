import { apiCall } from './db.js';
import * as dataLayer from './dataLayer.js';
import { updateTrial } from './dataLayer.js';
import { safeJsonParse } from '../utils/helpers.js';
import { buildAiObservationPayload } from '../utils/categoryObservationUtils.js';
import { getPrimaryObservationField, computeTrialResultRating } from '../utils/categoryConfig.js';
import { analyzeWeedCover } from '../utils/imageAnalysis.js';
import { saveSyncQueueOffline } from './offlineStorage.js';
import { autoMergeConflict } from './syncManager.js';
import { logger } from '../utils/logger.js';
import { confirmDialog } from '../components/ConfirmDialogProvider.jsx';
import { updateBridgedAppState } from './appStateBridge.js';
import { buildReactivationPatch, isTrialInactiveOrFinalized } from '../utils/trialLifecycle.js';
import { calculateDAA, toDateKey } from '../utils/dateUtils.js';
import { recordSynced } from './syncTracker.js';
import { isPermissionError } from '../utils/permissions.js';

function safeRefreshRelevantUI(trialId, type) {
    if (typeof window !== 'undefined' && typeof window.refreshRelevantUI === 'function') {
        window.refreshRelevantUI(trialId, type);
    } else {
        logger.log('[Sync] refreshRelevantUI is not defined, state update will trigger re-render automatically.');
    }
}

let _isSyncProcessing = false;
let _lastSyncAttempt = 0;
let _lastRetryToastAt = 0;
let _retryTimerId = null;
const SYNC_MIN_INTERVAL = 500;
const SYNC_STUCK_TIMEOUT = 90000;

function getSyncItemLabel(item) {
    if (!item) return 'Unknown item';
    if (item.action) return `Action: ${item.action}`;
    return item.photo?.fileName || item.photo?.label || item.photo?.date || item.id || 'Photo upload';
}

function isDrivePermissionError(msg) {
    const m = String(msg || '').toLowerCase();
    return m.includes('driveapp') ||
        m.includes('drive access denied') ||
        m.includes('access denied') ||
        m.includes('triggerdrivepermissions') ||
        m.includes('execute as: me');
}

function dataURLtoBlob(dataurl) {
    const arr = String(dataurl || '').split(',');
    const mimeMatch = arr[0]?.match(/:(.*?);/);
    const mime = (mimeMatch && mimeMatch[1]) ? mimeMatch[1] : 'image/jpeg';
    const bstr = atob(arr[1] || '');
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
        u8arr[n] = bstr.charCodeAt(n);
    }
    return new Blob([u8arr], { type: mime });
}

async function uploadPhotoChunked(item, folderPath, getAppState) {
    const fileData = item.photo.fileData;
    const mimeType = item.photo.mimeType;
    const fileName = item.photo.fileName;
    
    let blob = fileData;
    if (typeof fileData === 'string' && fileData.startsWith('data:')) {
        blob = dataURLtoBlob(fileData);
    }
    
    const chunkSize = 1024 * 1024; // 1MB chunk size
    const totalChunks = Math.ceil(blob.size / chunkSize);
    const uploadSessionId = item.id || `session_${Date.now()}`;
    
    let startChunk = item.lastUploadedChunk !== undefined ? item.lastUploadedChunk + 1 : 0;
    
    logger.log(`[HighTechSync] Chunked upload: Total chunks = ${totalChunks}, resuming from chunk ${startChunk + 1}`);
    
    let result = null;
    for (let i = startChunk; i < totalChunks; i++) {
        const start = i * chunkSize;
        const end = Math.min(start + chunkSize, blob.size);
        const chunkSlice = blob.slice(start, end);
        
        const chunkBase64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(chunkSlice);
        });
        
        logger.log(`[HighTechSync] Uploading chunk ${i + 1}/${totalChunks}...`);
        
        const uploadPromise = apiCall('uploadPhotoChunk', {
            chunkIndex: i,
            totalChunks: totalChunks,
            uploadSessionId: uploadSessionId,
            fileData: chunkBase64,
            fileName: fileName,
            mimeType: mimeType,
            folderPath: folderPath
        }, false, getAppState);
        
        result = await Promise.race([
            uploadPromise,
            new Promise((_, reject) =>
                setTimeout(() => reject(new Error(`Chunk upload timeout at chunk ${i + 1} (>75s)`)), 75000)
            )
        ]);
        
        if (result && result._errType) {
            throw new Error(`Server Error on chunk ${i + 1}: ${result.message}`);
        }
        
        // Save state progress
        item.lastUploadedChunk = i;
        if (getAppState) {
            const currentQueue = getAppState().syncQueue;
            const updatedQueue = currentQueue.map(q => q.id === item.id ? { ...q, lastUploadedChunk: i } : q);
            updateBridgedAppState({ syncQueue: updatedQueue });
            await saveSyncQueueOffline(updatedQueue);
        }
    }
    
    return result;
}

export async function processSyncQueue(getAppState, updateAppState, showToast, renderSyncStatus) {
                const state = getAppState();
                if (_isSyncProcessing || state.syncQueue.length === 0) return;

                const getEffectiveFolderId = () => {
                    if (state.auth) {
                        if (state.auth.user && state.auth.user.personalDriveFolderId) {
                            return state.auth.user.personalDriveFolderId;
                        }
                        if (state.auth.personalDriveFolderId) {
                            return state.auth.personalDriveFolderId;
                        }
                    }
                    return state.settings?.folderId;
                };

                const removeSyncPlaceholderFromTrial = (item) => {
                    if (!item || !item.trialId || !item.photo?.tempId) return;

                    const trial = state.trials.find(t => t.ID === item.trialId);
                    if (!trial) return;

                    const isWeed = item.type === 'weed_upload';
                    const field = isWeed ? 'WeedPhotosJSON' : 'PhotoURLs';
                    const photos = safeJsonParse(trial[field], []);
                    const nextPhotos = photos.filter(photo => {
                        if (photo?.tempId !== item.photo.tempId) return true;
                        return !!photo.url;
                    });

                    if (nextPhotos.length !== photos.length) {
                        trial[field] = JSON.stringify(nextPhotos);
                        updateAppState({ trials: [...state.trials] });
                        safeRefreshRelevantUI(item.trialId, item.type);
                    }
                };

                const now = Date.now();
                if (now - _lastSyncAttempt < SYNC_MIN_INTERVAL) {
                    logger.log('[HighTechSync] Rate-limiting: Skipping rapid re-trigger');
                    return;
                }

                _isSyncProcessing = true;
                _lastSyncAttempt = now;

                const queueStartTime = Date.now();
                let itemsToProcess;
                try {
                logger.log(`%c[HighTechSync] [INFO] Starting Sync Process | Queue: ${getAppState().syncQueue.length} items`, "color: #0d9488; font-weight: bold; font-size: 1.1em;");
                renderSyncStatus();

                itemsToProcess = getAppState().syncQueue.filter(item =>
                    item &&
                    !item.isTransientUpload &&
                    !String(item.id || '').startsWith('online_') &&
                    (
                        item.status === 'pending' ||
                        item.status === 'uploading' ||
                        !item.status ||
                        (item.status === 'failed' && !item.noRetry)
                    )
                );

                let isFirstItem = true;

                for (const item of itemsToProcess) {
                    if (item.cancelRequested || item.status === 'cancelled') {
                        logger.log(`[HighTechSync] ? Skipping cancelled item: ${getSyncItemLabel(item)}`);
                        removeSyncPlaceholderFromTrial(item);
                        updateAppState({ syncQueue: getAppState().syncQueue.filter(i => i.id !== item.id) });
                        renderSyncStatus();
                        continue;
                    }

                    if (!navigator.onLine) {
                        console.warn("[HighTechSync] [WARN] Offline detected. Pausing sync.");
                        break;
                    }

                    // SAFETY: Check if we've been stuck without progress for too long
                    if (Date.now() - _lastSyncAttempt > SYNC_STUCK_TIMEOUT) {
                        console.warn('[HighTechSync] [WARN] Processing timeout detected. Breaking to prevent hang.');
                        break;
                    }

                    // Refresh activity timestamp on active progress
                    _lastSyncAttempt = Date.now();

                    const itemStartTime = Date.now();
                    const itemLabel = item.action ? `Action: ${item.action}` : (item.photo?.fileName || item.id);

                    if (!isFirstItem || (item.attempts || 0) > 0) {
                        const waitTime = Math.min(10000, (isFirstItem ? 0 : 500) + ((item.attempts || 0) * 2000));
                        if (waitTime > 0 && item.action) { // Actions have priority, but we still backoff on repeats
                            logger.log(`[HighTechSync] Waiting ${waitTime}ms (backoff)...`);
                            await new Promise(resolve => setTimeout(resolve, waitTime));
                        }
                    }
                    isFirstItem = false;

                    // --- NEW: DATA ACTION SYNC PATH ---
                    if (item.action) {
                        try {
                            item.status = 'uploading';
                            updateAppState({ syncQueue: getAppState().syncQueue });
                            renderSyncStatus();

                            let itemCat = item.payload?.Category || item.payload?.category || item.category;
                            if (!itemCat && item.payload?.ID) {
                                const allTrials = getAppState()?.trials || [];
                                const found = allTrials.find(t => t.ID === item.payload.ID || t.id === item.payload.ID);
                                if (found?.Category || found?.category) {
                                    itemCat = found.Category || found.category;
                                }
                            }
                            if (!itemCat) {
                                itemCat = getAppState()?.activeCategory || 'herbicide';
                            }
                            if (item.payload && typeof item.payload === 'object' && !item.payload.Category) {
                                item.payload.Category = itemCat;
                            }

                            const syncItemAppState = () => ({
                                ...getAppState(),
                                activeCategory: itemCat
                            });

                            if (item.action === 'updateTrialRecord' && item.payload.ID) {
                                logger.log('[HighTechSync] Checking conflict for trial:', item.payload.ID);
                                const curSettings = getAppState()?.settings || {};
                                let cloudRecord = null;
                                
                                if (curSettings.firebaseEnabled) {
                                    try {
                                        const { getCategoryCollection } = await import('./firebase.js');
                                        const { fbGetById } = await import('./firebaseDB.js');
                                        const colName = getCategoryCollection(itemCat, 'trials');
                                        cloudRecord = await fbGetById(colName, item.payload.ID);
                                    } catch (fbErr) {
                                        console.warn('[HighTechSync] Firestore conflict lookup failed:', fbErr.message);
                                    }
                                } else if (curSettings.scriptUrl) {
                                    try {
                                        const cloudTrials = await apiCall('getTrials', { ID: item.payload.ID }, false, syncItemAppState);
                                        cloudRecord = Array.isArray(cloudTrials) ? cloudTrials.find(t => String(t.ID) === String(item.payload.ID)) : null;
                                    } catch (gasErr) {
                                        console.warn('[HighTechSync] GAS conflict lookup failed:', gasErr.message);
                                    }
                                }
                                
                                if (cloudRecord) {
                                    const localObs = safeJsonParse(item.payload.EfficacyDataJSON, []);
                                    const cloudObs = safeJsonParse(cloudRecord.EfficacyDataJSON, []);
                                    if (cloudObs.length > 0 && localObs.length > 0 && cloudObs.length !== localObs.length) {
                                        logger.log('[HighTechSync] Observation discrepancy detected on trial:', item.payload.ID, '- Auto-merging timelines without data loss');
                                        try {
                                            item.payload = autoMergeConflict(item.payload, cloudRecord);
                                        } catch (mergeErr) {
                                            console.warn('[HighTechSync] Auto-merge failed, proceeding with local record:', mergeErr);
                                        }
                                    }
                                }
                            }

                            logger.log(`[HighTechSync] [INFO] Syncing Action: ${item.action}`);
                            const curSettings = getAppState()?.settings || {};
                            let result = null;

                            if (curSettings.firebaseEnabled) {
                                switch (item.action) {
                                    case 'addTrial':
                                    case 'createTrialRecord':
                                        result = await dataLayer.addTrial(item.payload, syncItemAppState);
                                        break;
                                    case 'updateTrial':
                                    case 'updateTrialRecord':
                                    case 'updateTrialStatus':
                                    case 'finalizeTrial':
                                        result = await dataLayer.updateTrial(item.payload, syncItemAppState);
                                        break;
                                    case 'deleteTrial':
                                    case 'deleteTrialRecord':
                                        result = await dataLayer.deleteTrial(item.payload, syncItemAppState);
                                        break;
                                    case 'addFormulation':
                                        result = await dataLayer.addFormulation(item.payload, syncItemAppState);
                                        break;
                                    case 'updateFormulation':
                                        result = await dataLayer.updateFormulation(item.payload, syncItemAppState);
                                        break;
                                    case 'deleteFormulation':
                                        result = await dataLayer.deleteFormulation(item.payload, syncItemAppState);
                                        break;
                                    case 'addProject':
                                        result = await dataLayer.addProject(item.payload, syncItemAppState);
                                        break;
                                    case 'updateProject':
                                        result = await dataLayer.updateProject(item.payload, syncItemAppState);
                                        break;
                                    case 'deleteProject':
                                        result = await dataLayer.deleteProject(item.payload, syncItemAppState);
                                        break;
                                    case 'addIngredient':
                                        result = await dataLayer.addIngredient(item.payload, syncItemAppState);
                                        break;
                                    case 'deleteIngredient':
                                        result = await dataLayer.deleteIngredient(item.payload, syncItemAppState);
                                        break;
                                    case 'addBlock':
                                        result = await dataLayer.addBlock(item.payload, syncItemAppState);
                                        break;
                                    case 'deleteBlock':
                                        result = await dataLayer.deleteBlock(item.payload, syncItemAppState);
                                        break;
                                    default:
                                        result = await apiCall(item.action, item.payload, false, syncItemAppState);
                                        break;
                                }
                            } else {
                                result = await apiCall(item.action, item.payload, false, syncItemAppState);
                            }

                            if (item.cancelRequested) {
                                logger.log(`[HighTechSync] ? Cancelled after request: ${item.action}`);
                                updateAppState({ syncQueue: getAppState().syncQueue.filter(i => i.id !== item.id) });
                                continue;
                            }

                            if (result && result._errType) throw new Error(result.message);

                            logger.log(`%c? Action Synced: ${item.action}`, "color: #16a34a;");
                            item.status = 'completed';
                            recordSynced(1);
                            updateAppState({ syncQueue: getAppState().syncQueue.filter(i => i.id !== item.id) });
                            continue;
                        } catch (e) {
                            console.error(`[HighTechSync] ? Action Fail: ${item.action}`, e);
                            const errMsg = String(e.message || '');
                            const hasPhotoLinkPatch = Boolean(
                                item.payload && (item.payload.PhotoURLs || item.payload.WeedPhotosJSON)
                            );
                            const isNonRetryable =
                                isPermissionError(e) ||
                                errMsg.includes('Record not found') ||
                                errMsg.includes('not found to delete') ||
                                errMsg.includes('already exists') ||
                                errMsg.includes('No document to update') ||
                                (!hasPhotoLinkPatch && item.attempts && item.attempts >= 4) ||
                                (item.action === 'deleteTrialRecord' && errMsg.includes('not found'));

                            if (isNonRetryable) {
                                console.warn(`[HighTechSync] Non-retryable error for ${item.action}. Removing from queue. Error: ${errMsg}`);
                                const nextQueue = getAppState().syncQueue.filter(i => i.id !== item.id);
                                updateAppState({ syncQueue: nextQueue });
                                saveSyncQueueOffline(nextQueue).catch(err => console.error('Failed to save sync queue offline:', err));
                                continue;
                            }

                            item.status = 'failed';
                            item.attempts = (item.attempts || 0) + 1;
                            item.lastError = errMsg;
                            updateAppState({ syncQueue: [...getAppState().syncQueue] });
                            saveSyncQueueOffline(getAppState().syncQueue).catch(err => console.error('Failed to save sync queue offline:', err));
                            continue;
                        }
                    }

                    // --- PHOTO UPLOAD SYNC PATH ---
                    // CRITICAL FIX: Dedup check - MUST work even if URL is empty (first upload attempt) or synced on another device
                    const trial = (getAppState()?.trials || state.trials || []).find(t => String(t.ID) === String(item.trialId));
                    if (trial && item.photo?.tempId) {
                        const isWeed = item.type === 'weed_upload';
                        let photos = isWeed ? safeJsonParse(trial.WeedPhotosJSON, []) : safeJsonParse(trial.PhotoURLs, []);

                        // STRICT DEDUP CHECK:
                        // Never block/drop a real captured photo (one that carries fileData) merely because
                        // another cloud photo on the same trial shares the same date and generic label
                        // (e.g. 'Field Observation'). Multi-shot captures always share date & label!
                        const hasRealBinary = Boolean(
                            item.photo.fileData &&
                            ((item.photo.fileData instanceof Blob && item.photo.fileData.size > 0) ||
                                (typeof item.photo.fileData === 'string' && item.photo.fileData.length > 50))
                        );
                        const isCloudPhoto = (p) => Boolean(
                            p && (p.driveId || p.fileId || (typeof p.url === 'string' && /^https?:\/\//i.test(p.url)))
                        );
                        const existingPhoto = photos.find(p => {
                            if (!isCloudPhoto(p)) return false;
                            if (item.photo.tempId && p.tempId === item.photo.tempId) return true;
                            if (item.photo.fileName && p.fileName && p.fileName === item.photo.fileName) return true;
                            // Legacy metadata-only fallback ONLY when the queue item has no image payload
                            if (
                                !hasRealBinary &&
                                !p.tempId &&
                                !p.fileData &&
                                (!item.photo.date || !p.date || String(p.date).slice(0, 10) === String(item.photo.date).slice(0, 10)) &&
                                (!item.photo.label || !p.label || p.label === item.photo.label)
                            ) {
                                return true;
                            }
                            return false;
                        });
                        if (existingPhoto) {
                            logger.log(`[HighTechSync] ? DUPLICATE BLOCKED: Photo already uploaded: ${item.photo.tempId || item.photo.fileName}`);
                            item.status = 'completed';
                            updateAppState({ syncQueue: getAppState().syncQueue.filter(i => i.id !== item.id) });
                            continue;
                        }

                        // Check if another sync item for the same photo is already uploading
                        const otherUploadingItem = getAppState().syncQueue.find(s =>
                            s.photo?.tempId === item.photo.tempId &&
                            s.id !== item.id &&
                            s.status === 'uploading'
                        );
                        if (otherUploadingItem) {
                            logger.log(`[HighTechSync] ? Item skipped - same photo already uploading by ${otherUploadingItem.id}`);
                            item.status = 'pending';
                            updateAppState({ syncQueue: getAppState().syncQueue });
                            // Skip this iteration, try again after other completes
                            continue;
                        }
                    }

                    item.status = 'uploading';
                    updateAppState({ syncQueue: getAppState().syncQueue });
                    renderSyncStatus();

                    try {
                        const rawFileData = item.photo?.fileData;
                        const payloadBytes = rawFileData instanceof Blob ? rawFileData.size : (typeof rawFileData === 'string' ? rawFileData.length : 0);
                        const payloadSize = Math.round(payloadBytes / 1024);
                        console.group(`[Syncing Item] ${itemLabel} (${payloadSize} KB)`);
                        logger.log(`Start Time: ${new Date(itemStartTime).toLocaleTimeString()}`);

                        const isWeed = item.type === 'weed_upload';

                        // 1. ATOMIC UPLOAD
                        if (!getEffectiveFolderId()) throw new Error("Folder ID missing.");

                        const uploadStart = Date.now();
                        logger.log(`[Step 1/3] Uploading to Google Drive...`);

                        // Determine hierarchical folder path
                        let folderPath = null;
                        if (trial) {
                            const project = state.projects.find(p => p.ID === trial.ProjectID);
                            const projectName = project ? project.Name : 'Ungrouped Projects';
                            const dosageSuffix = trial.Dosage ? ` (${trial.Dosage})` : '';
                            const idSuffix = trial.ID ? ` - ${String(trial.ID).slice(-5)}` : '';
                            const trialNameWithDate = `${trial.FormulationName || 'Unknown Formulation'}${dosageSuffix} (${trial.Date ? new Date(trial.Date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]})${idSuffix}`.trim();
                            
                            const rawCategory = trial.Category || project?.Category || state?.activeCategory || 'herbicide';
                            const categoryLower = String(rawCategory).trim().toLowerCase();
                            const categoryName = categoryLower === 'herbicide' ? 'Herbicide' :
                                                 categoryLower === 'fungicide' ? 'Fungicide' :
                                                 categoryLower === 'pesticide' ? 'Pesticide' :
                                                 categoryLower === 'nutrition' ? 'Nutrition' :
                                                 categoryLower === 'biostimulant' ? 'Biostimulant' :
                                                 categoryLower.charAt(0).toUpperCase() + categoryLower.slice(1);

                            const userName = String(
                              state?.auth?.user?.Name || 
                              state?.auth?.user?.Username || 
                              state?.auth?.Name || 
                              state?.auth?.Username || 
                              trial.InvestigatorName || 
                              project?.Investigator || 
                              'Default User'
                            ).trim() || 'Default User';

                            folderPath = [categoryName, userName, projectName, trialNameWithDate];
                        }

                        // ADD TIMEOUT SAFETY: Prevent hanging on Google Drive API (timeout after 45s)
                        let result = null;
                        try {
                            const fileData = item.photo.fileData;
                            const isLargeFile = (typeof fileData === 'string' && fileData.length * 0.75 > 2 * 1024 * 1024) || (fileData instanceof Blob && fileData.size > 2 * 1024 * 1024);
                            
                            if (isLargeFile) {
                                result = await uploadPhotoChunked(item, folderPath, getAppState);
                            } else {
                                const uploadPromise = apiCall('uploadPhoto', {
                                    trialId: item.trialId,
                                    fileData: item.photo.fileData,
                                    mimeType: item.photo.mimeType,
                                    fileName: item.photo.fileName,
                                    isWeed: isWeed,
                                    label: item.photo.label,
                                    date: item.photo.date,
                                    folderPath: folderPath
                                }, false, getAppState);

                                // Resilient timeout: 75 seconds for large 3-5MB research-grade photos
                                result = await Promise.race([
                                    uploadPromise,
                                    new Promise((_, reject) =>
                                        setTimeout(() => reject(new Error('Upload timeout after 75s - connection too slow. Will retry.')), 75000)
                                    )
                                ]);
                            }
                        } catch (timeoutErr) {
                            if (String(timeoutErr.message).includes('timeout')) {
                                console.error('[HighTechSync] [ERROR] Upload timeout detected:', timeoutErr.message);
                                item.status = 'pending';
                                item.attempts = (item.attempts || 0) + 1;
                                item.lastError = timeoutErr.message;
                                updateAppState({ syncQueue: getAppState().syncQueue });
                                continue;
                            }
                            throw timeoutErr;
                        }

                        if (item.cancelRequested) {
                            console.warn(`[HighTechSync] ? Upload finished but item was cancelled: ${itemLabel}`);
                            removeSyncPlaceholderFromTrial(item);
                            const nextQueue = getAppState().syncQueue.filter(i => i.id !== item.id);
                            updateAppState({ syncQueue: nextQueue });
                            renderSyncStatus();
                            continue;
                        }

                        if (result && result._errType) throw new Error(`Server Error: ${result.message}`);
                        if (!result?.url && !result?.id) throw new Error('Empty response from script.');

                        const uploadTime = ((Date.now() - uploadStart) / 1000).toFixed(2);
                        logger.log(`%c? Drive Upload Complete (${uploadTime}s)`, "color: #16a34a;");

                        const publicUrl = result.url || result.fileUrl;
                        logger.log(`Cloud URL: ${publicUrl}`);

                        // 2. INTERNAL STATE & BACKGROUND AI
                        const currentTrials = (getAppState && getAppState().trials) ? getAppState().trials : (state.trials || []);
                        const freshTrial = currentTrials.find(t => t.ID === item.trialId) || trial;

                        if (freshTrial) {
                            let photos = isWeed ? safeJsonParse(freshTrial.WeedPhotosJSON, []) : safeJsonParse(freshTrial.PhotoURLs, []);
                            // Match strictly by tempId, exact fileName, or exact fileData — NEVER by date+label
                            // (multiple photos captured on the same day share date & label).
                            const idx = photos.findIndex(p =>
                                (item.photo?.tempId && p.tempId === item.photo.tempId) ||
                                (item.photo?.fileName && p.fileName && p.fileName === item.photo.fileName) ||
                                (p.fileData && item.photo?.fileData && typeof p.fileData === 'string' && typeof item.photo.fileData === 'string' && p.fileData === item.photo.fileData)
                            );

                            const extraMeta = {};
                            ['fileName', 'tag', 'treatment', 'daa', 'plotNumber', 'observationId', 'direction'].forEach(k => {
                                if (item.photo?.[k] !== undefined && item.photo[k] !== null) {
                                    extraMeta[k] = item.photo[k];
                                }
                            });

                            if (idx > -1) {
                                photos[idx] = {
                                    ...photos[idx],
                                    ...extraMeta,
                                    url: publicUrl,
                                    ...(result?.id ? { driveId: result.id } : {}),
                                    label: (!photos[idx].label || photos[idx].label === 'Processing...')
                                        ? (item.photo?.label || `Photo: ${item.photo?.date || new Date().toLocaleDateString()}`)
                                        : photos[idx].label,
                                };
                                delete photos[idx].fileData;
                            } else {
                                photos.push({
                                    url: publicUrl,
                                    driveId: result?.id,
                                    date: item.photo?.date,
                                    label: item.photo?.label || '',
                                    tempId: item.photo?.tempId,
                                    ...extraMeta,
                                });
                            }

                            const syncReactivationPatch = isTrialInactiveOrFinalized(freshTrial)
                                ? buildReactivationPatch({ manual: false })
                                : {};
                            const updatedTrial = {
                                ...freshTrial,
                                ...syncReactivationPatch,
                                [isWeed ? 'WeedPhotosJSON' : 'PhotoURLs']: JSON.stringify(photos)
                            };
                            updateAppState({ trials: currentTrials.map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });

                            // 3. PERSIST PHOTO LINK TO SHEET & FIREBASE
                            const handshakeStart = Date.now();
                            logger.log(`[Step 2/3] Updating Spreadsheet...`);

                            await updateTrial({
                                ID: updatedTrial.ID,
                                [isWeed ? 'WeedPhotosJSON' : 'PhotoURLs']: updatedTrial[isWeed ? 'WeedPhotosJSON' : 'PhotoURLs'],
                                ...syncReactivationPatch
                            }, getAppState);

                            const handshakeTime = ((Date.now() - handshakeStart) / 1000).toFixed(2);
                            logger.log(`%c? Spreadsheet Handshake Complete (${handshakeTime}s)`, "color: #16a34a;");

                            safeRefreshRelevantUI(item.trialId, item.type);

                            // 4. FIRE-AND-FORGET AI
                            logger.log(`[Step 3/3] Launching Background AI Analysis (Non-blocking)...`);
                            (async () => {
                                const aiStart = Date.now();
                                try {
                                    if (isWeed) {
                                        let ids = [];
                                        if (typeof window.identifyWeedsFromPhoto === 'function') {
                                            ids = await window.identifyWeedsFromPhoto(item.photo.fileData, item.photo.mimeType);
                                        } else {
                                            const { identifyWeedFromPhoto } = await import('./ai.js');
                                            const res = await identifyWeedFromPhoto(item.photo.fileData);
                                            ids = Array.isArray(res) ? res : (res?.weeds || res?.identifications || []);
                                        }
                                        if (ids?.length > 0) {
                                            const t = (getAppState()?.trials || []).find(x => x.ID === item.trialId);
                                            if (t) {
                                                let wPhotos = safeJsonParse(t.WeedPhotosJSON);
                                                const pIdx = wPhotos.findIndex(p => p.tempId === item.photo.tempId);
                                                if (pIdx > -1) {
                                                    wPhotos[pIdx].identifications = ids;
                                                    if (!wPhotos[pIdx].label || wPhotos[pIdx].label.includes('Synced')) wPhotos[pIdx].label = ids.map(i => i.name).join(', ');
                                                    t.WeedPhotosJSON = JSON.stringify(wPhotos);
                                                    await updateTrial({ ID: t.ID, WeedPhotosJSON: t.WeedPhotosJSON }, getAppState);
                                                    safeRefreshRelevantUI(item.trialId, 'weed_upload');
                                                    logger.log(`[AI Background] Weed ID finished in ${((Date.now() - aiStart) / 1000).toFixed(2)}s`);
                                                }
                                            }
                                        }
                                    } else {
                                        const trialCategory = (trial?.Category || 'herbicide').toLowerCase();

                                        // 1. Proactive Weed ID (Only for herbicide category, if missing species or first photo)
                                        if (trialCategory === 'herbicide') {
                                            const { shouldAutoIdentifyGeneralPhotoWeeds, analyzeGeneralPhotoWeeds } = await import('./ai.js');
                                            const shouldRunFirstPhotoCheck = shouldAutoIdentifyGeneralPhotoWeeds(trial, {
                                                tempId: item.photo.tempId,
                                                url: publicUrl
                                            });

                                            if (shouldRunFirstPhotoCheck) {
                                                logger.log('[AI Background] Triggering proactive Weed ID for general photo...');
                                                const ids = await analyzeGeneralPhotoWeeds(item.trialId, {
                                                    tempId: item.photo.tempId,
                                                    url: publicUrl
                                                }, {
                                                    showToast: false,
                                                    sourceFileData: item.photo.fileData,
                                                    sourceMimeType: item.photo.mimeType
                                                });
                                                if (ids && ids.length > 0) {
                                                    const common = ids.flatMap(i => i.commonNames || []).join(', ');
                                                    if (common) showToast(`Identified potential weeds: ${common}`, 'info');
                                                }
                                            }
                                        }

                                        // 2. Weed Cover Analysis (Exclusively for herbicide category)
                                        if (trialCategory === 'herbicide') {
                                            logger.log('%c[AI Background] [INFO] Running weed cover detection...', 'color: #10b981; font-weight: bold;');
                                            let coverResult = null;
                                            try {
                                                const greenOnly = true;
                                                coverResult = await analyzeWeedCover(item.photo.fileData, greenOnly);
                                                logger.log(`%c[Weed Cover] [INFO] ${coverResult.cover}% coverage detected (${coverResult.mode})`,
                                                    "color: #10b981; font-weight: bold; font-size: 1.2em;");
                                                logger.log('[Weed Cover] Breakdown:', coverResult.breakdown);
                                                logger.log('[Weed Cover] Details:', coverResult.details);

                                                // SAVE WEED COVER IMMEDIATELY (including 0% when weeds are 100% burned/desiccated)
                                                const liveTrialsForWc = getAppState()?.trials || state.trials || [];
                                                const curTrial = liveTrialsForWc.find(x => x.ID === item.trialId);
                                                if (curTrial && coverResult && typeof coverResult.cover === 'number') {
                                                    let eData = safeJsonParse(curTrial.EfficacyDataJSON);
                                                    const daa = calculateDAA(item.photo.date, curTrial.Date);
                                                    const photoDateStr = toDateKey(item.photo.date);

                                                    // Check if observation for this date already exists
                                                    const existingIdx = eData.findIndex(obs => toDateKey(obs.date) === photoDateStr);
                                                    if (existingIdx >= 0) {
                                                        // Update existing observation
                                                        eData[existingIdx].weedCover = coverResult.cover;
                                                        eData[existingIdx].vari = coverResult.vari;
                                                        eData[existingIdx].weedCoverMode = 'auto';
                                                        eData[existingIdx].photoUrl = publicUrl;
                                                        logger.log(`[Weed Cover] Updated existing obs with ${coverResult.cover}%`);
                                                    } else {
                                                        // Create new observation with weed cover
                                                        eData.push({
                                                            date: photoDateStr,
                                                            daa: daa,
                                                            notes: 'Weed cover detected from photo',
                                                            photoUrl: publicUrl,
                                                            weedCover: coverResult.cover,
                                                            weedCoverMode: 'auto',
                                                            weedDetails: []
                                                        });
                                                        logger.log(`[Weed Cover] Created new obs with ${coverResult.cover}%`);
                                                    }

                                                    const updatedWcTrial = { ...curTrial, EfficacyDataJSON: JSON.stringify(eData) };
                                                    updateAppState({ trials: (getAppState()?.trials || []).map(x => x.ID === updatedWcTrial.ID ? updatedWcTrial : x) });
                                                    await updateTrial({ ID: updatedWcTrial.ID, EfficacyDataJSON: updatedWcTrial.EfficacyDataJSON }, getAppState);
                                                    safeRefreshRelevantUI(item.trialId, 'general_upload');
                                                    logger.log(`? WEED COVER SAVED: ${coverResult.cover}%`);
                                                }
                                            } catch (wcErr) {
                                                console.error('[Weed Cover] Analysis failed:', wcErr);
                                            }
                                        }

                                        // 3. Full Efficacy Analysis (If enabled)
                                        const liveSettings = getAppState()?.settings || state.settings || {};
                                        logger.log('[AI Background] autoAnalyzePhotos setting:', liveSettings.autoAnalyzePhotos);
                                        if (liveSettings.autoAnalyzePhotos) {
                                            logger.log('[AI Background] Running full photo analysis for category-aware AI...');
                                            const liveTrialsForAi = getAppState()?.trials || state.trials || [];
                                            const t = liveTrialsForAi.find(x => x.ID === item.trialId);
                                            if (!t) return;
                                            let eData = safeJsonParse(t.EfficacyDataJSON);
                                            const daa = calculateDAA(item.photo.date, t.Date);
                                            const workingTrial = { ...t, EfficacyDataJSON: JSON.stringify(eData || []) };
                                            const category = t.Category || 'herbicide';
                                            const { analyzePhotoForEfficacy } = await import('./ai.js');
                                            const eff = await analyzePhotoForEfficacy(item.photo.fileData, item.photo.mimeType, { trial: workingTrial, daa: daa, category });
                                            if (eff) {
                                                const photoDate = new Date(item.photo.date);
                                                const photoDateStr = toDateKey(item.photo.date);
                                                // Build normalized observation using central helper
                                                const extra = {
                                                    date: photoDateStr,
                                                    daa: daa,
                                                    notes: `AI analysis from photo taken on ${photoDate.toLocaleDateString()}`,
                                                    photoUrl: publicUrl
                                                };
                                                const newObs = buildAiObservationPayload(category, eff, extra);

                                                const existingIdx = eData.findIndex(obs => Number(obs.daa) === Number(daa));
                                                let targetObsIdx;
                                                if (existingIdx >= 0) {
                                                    targetObsIdx = existingIdx;
                                                    const existing = eData[existingIdx];
                                                    if ((existing.weedCoverMode === 'auto' && existing.source !== 'AI') || (publicUrl && existing.photoUrl === publicUrl)) {
                                                        eData[existingIdx] = newObs;
                                                    } else {
                                                        const count = Number(existing.sampleCount || 1);
                                                        const primaryField = getPrimaryObservationField(category);
                                                        const existingPrimaryValue = parseFloat(existing[primaryField] ?? 0) || 0;
                                                        const newPrimaryValue = parseFloat(newObs[primaryField] ?? 0) || 0;
                                                        const mergedPrimaryValue = parseFloat(((existingPrimaryValue * count) + newPrimaryValue) / (count + 1));
                                                        
                                                        const mergedObs = {
                                                            ...existing,
                                                            sampleCount: count + 1,
                                                            [primaryField]: Number(mergedPrimaryValue.toFixed(2)),
                                                        };
                                                        if (primaryField === 'weedCover') {
                                                            mergedObs.weedCover = Number(mergedPrimaryValue.toFixed(2));
                                                        }
                                                        if (newObs.notes || existing.notes) {
                                                            mergedObs.notes = [existing.notes, newObs.notes].filter(Boolean).join(' | ');
                                                        }
                                                        eData[existingIdx] = mergedObs;
                                                    }
                                                } else {
                                                    eData.push(newObs);
                                                    targetObsIdx = eData.length - 1;
                                                }

                                                const latestTrialsSnapshot = getAppState()?.trials || liveTrialsForAi;
                                                const nextEfficacyJson = JSON.stringify(eData);
                                                const nextResult = computeTrialResultRating(eData, t.IsControl === true || t.IsControl === 'true', category, t, latestTrialsSnapshot);
                                                const updatedAiTrial = { ...t, EfficacyDataJSON: nextEfficacyJson, Result: nextResult, AISummariesJSON: '{}' };
                                                updateAppState({ trials: latestTrialsSnapshot.map(x => x.ID === updatedAiTrial.ID ? updatedAiTrial : x) });
                                                await updateTrial({ ID: t.ID, EfficacyDataJSON: nextEfficacyJson, Result: nextResult, AISummariesJSON: '{}' }, getAppState);
                                                safeRefreshRelevantUI(item.trialId, 'general_upload');
                                                logger.log(`[AI Background] Full photo analysis finished in ${((Date.now() - aiStart) / 1000).toFixed(2)}s`);

                                                // For herbicide, keep old grid prompt behaviour when weed cover detected
                                                const primaryField = getPrimaryObservationField(category);
                                                const primaryVal = newObs[primaryField];
                                                if (category === 'herbicide' && primaryVal && primaryVal > 0 && publicUrl) {
                                                    setTimeout(async () => {
                                                        if (typeof window !== 'undefined' && typeof window.showGridWeedCoverModal === 'function' && await confirmDialog(`Weed cover detected: ${primaryVal}%\n\nRefine with grid analysis? (Recommended for separating crop from weeds)`, { title: 'Refine Weed Cover', confirmLabel: 'Refine' })) {
                                                            window.showGridWeedCoverModal(publicUrl, primaryVal, (gridData) => {
                                                                if (typeof window.updateObservationWeedCover === 'function') {
                                                                    window.updateObservationWeedCover(t.ID, targetObsIdx, gridData);
                                                                }
                                                            });
                                                        }
                                                    }, 1000);
                                                }
                                            }
                                        }
                                    }
                                } catch (aiErr) { console.warn(`[AI Background] Failed:`, aiErr.message); }
                            })();
                        }

                        item.status = 'completed';
                        recordSynced(1);
                        updateAppState({ syncQueue: getAppState().syncQueue.filter(i => i.id !== item.id) });

                        const totalItemTime = ((Date.now() - itemStartTime) / 1000).toFixed(2);
                        logger.log(`%cTotal Item Process Time: ${totalItemTime}s`, "font-weight: bold; color: #0d9488;");
                        console.groupEnd();
                    } catch (error) {
                        const errMsg = String(error?.message || 'Unknown error');
                        console.error(`%c[Sync Error] ${itemLabel} Failed: ${errMsg}`, "color: #dc2626; font-weight: bold;");
                        item.attempts = (item.attempts || 0) + 1;
                        const drivePermDenied = isDrivePermissionError(errMsg);
                        item.noRetry = drivePermDenied;

                        // ZERO PHOTO LOSS MANDATE: Photos are NEVER marked permanently failed on network,
                        // timeout, 503, or rate-limit issues. They stay 'pending' to retry automatically
                        // until Google Drive confirms successful storage.
                        const isPhotoItem = item.type === 'general_upload' || item.type === 'weed_upload' || !!item.photo;
                        if (isPhotoItem) {
                            item.status = drivePermDenied ? 'failed' : 'pending';
                        } else {
                            item.status = errMsg.includes('Timeout') || errMsg.includes('fetch') ? 'pending' : 'failed';
                        }
                        item.lastError = errMsg;

                        if (drivePermDenied) {
                            const now = Date.now();
                            if (!window._drivePermissionToastAt || now - window._drivePermissionToastAt > 60000) {
                                showToast('Drive permission denied by server. In Apps Script deploy Web App as "Execute as: Me", run triggerDrivePermissions() once, then redeploy.', 'error');
                                window._drivePermissionToastAt = now;
                            }
                        }
                        console.groupEnd();
                    }
                    const nextQueue = [...(getAppState().syncQueue || [])];
                    updateAppState({ syncQueue: nextQueue });
                    saveSyncQueueOffline(nextQueue).catch(err => console.error('[HighTechSync] Failed to persist queue offline:', err));
                    renderSyncStatus();
                }
                } finally {
                    _isSyncProcessing = false;
                }

                const totalQueueTime = ((Date.now() - queueStartTime) / 1000).toFixed(2);
                logger.log(`[HighTechSync] ? Queue Finished | Total Time: ${totalQueueTime}s | Pending: ${getAppState().syncQueue.filter(s => s.status === 'pending').length}`);

                // Feedback for user
                const safeProcessed = Array.isArray(itemsToProcess) ? itemsToProcess : [];
                const successCount = safeProcessed.filter(i => i.status === 'completed').length;
                const failedCount = safeProcessed.filter(i => i.status === 'failed' && !i.noRetry).length;
                const blockedCount = getAppState().syncQueue.filter(i => i.status === 'failed' && i.noRetry).length;
                const pendingCount = getAppState().syncQueue.filter(i => i.status === 'pending' || (i.status === 'failed' && !i.noRetry)).length;

                if (successCount > 0) {
                    showToast(`✓ Sync complete! ${successCount} item(s) uploaded. ${pendingCount} pending.`, 'success');
                } else if (failedCount > 0) {
                    if (Date.now() - _lastRetryToastAt > 60000) {
                        _lastRetryToastAt = Date.now();
                        showToast(`Sync paused on ${failedCount} item(s). Retrying automatically...`, 'warning');
                    }
                    if (_retryTimerId) clearTimeout(_retryTimerId);
                    _retryTimerId = setTimeout(() => {
                        _retryTimerId = null;
                        if (navigator.onLine && !_isSyncProcessing) processSyncQueue(getAppState, updateAppState, showToast, renderSyncStatus);
                    }, 15000);
                } else if (blockedCount > 0) {
                    showToast(`Sync paused: ${blockedCount} item(s) need Drive permission fix in Apps Script settings.`, 'warning');
                } else if (pendingCount > 0) {
                    logger.log(`[HighTechSync] [INFO] ${pendingCount} items pending. Scheduling next sync pass in 6s...`);
                    if (_retryTimerId) clearTimeout(_retryTimerId);
                    _retryTimerId = setTimeout(() => {
                        _retryTimerId = null;
                        if (navigator.onLine && !_isSyncProcessing) processSyncQueue(getAppState, updateAppState, showToast, renderSyncStatus);
                    }, 6000);
                }

                renderSyncStatus();
            }