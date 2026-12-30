import { useState, useEffect, useMemo } from 'react';
import { Activity, AlertCircle, CheckCircle, RefreshCw, Trash2 } from 'lucide-react';
import { safeJsonParse } from '../utils/helpers.js';
import { loadOfflinePhoto, upsertSyncQueueItemsOffline } from '../services/offlineStorage.js';
import { loadCaptureDraft, loadPendingBatchDraft } from '../utils/captureDraftStore.js';

function isCloudPhoto(p) {
  const urlStr = String(p?.url || '');
  return Boolean(
    p?.driveId ||
    p?.fileId ||
    urlStr.includes('drive.google.com') ||
    urlStr.includes('googleusercontent.com') ||
    (urlStr.startsWith('http') && !urlStr.includes('localhost'))
  );
}

function buildQueuedKeySet(queue = []) {
  const keys = new Set();
  queue.forEach((q) => {
    if (q?.photo?.tempId) keys.add(q.photo.tempId);
    if (q?.photo?.fileName) keys.add(q.photo.fileName);
    if (q?.id) keys.add(q.id);
  });
  return keys;
}

function makeRecoveryId(trialId) {
  const ts = Date.now();
  const suffix = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return { ts, tempId: `recover_${trialId}_${ts}_${suffix}` };
}

function countUnuploadedTrialPhotos(trials = [], syncQueue = []) {
  let count = 0;
  const queuedKeys = buildQueuedKeySet(syncQueue);
  trials.forEach((trial) => {
    ['PhotoURLs', 'WeedPhotosJSON'].forEach((field) => {
      const list = safeJsonParse(trial?.[field], []);
      if (!Array.isArray(list)) return;
      list.forEach((p) => {
        if (!p || typeof p !== 'object' || p.deleted) return;
        if (isCloudPhoto(p)) return;
        const urlStr = String(p.url || '');
        const hasLocal = Boolean(
          (typeof p.fileData === 'string' && (p.fileData.startsWith('data:image') || p.fileData.startsWith('local-photo-id:'))) ||
          urlStr.startsWith('data:image') ||
          urlStr.startsWith('local-photo-id:')
        );
        if (!hasLocal) return;
        if (p.tempId && queuedKeys.has(p.tempId)) return;
        if (p.fileName && queuedKeys.has(p.fileName)) return;
        count += 1;
      });
    });
  });
  return count;
}

async function scanAndBuildRecoveryItems(trials = [], syncQueue = []) {
  const queuedKeys = buildQueuedKeySet(syncQueue);
  const recoveredItems = [];
  for (const trial of trials) {
    for (const field of ['PhotoURLs', 'WeedPhotosJSON']) {
      const list = safeJsonParse(trial?.[field], []);
      if (!Array.isArray(list)) continue;
      for (const p of list) {
        if (!p || typeof p !== 'object' || p.deleted) continue;
        if (isCloudPhoto(p)) continue;
        const urlStr = String(p.url || '');
        let dataUrl = (typeof p.fileData === 'string' && p.fileData.startsWith('data:image'))
          ? p.fileData
          : (urlStr.startsWith('data:image') ? urlStr : null);
        if (!dataUrl) {
          const rawRef = String(p.fileData || p.url || p.src || '');
          if (rawRef.startsWith('local-photo-id:')) {
            dataUrl = await loadOfflinePhoto(rawRef.substring('local-photo-id:'.length));
          }
        }
        if (!dataUrl || !dataUrl.startsWith('data:image')) continue;
        const generated = makeRecoveryId(trial.ID);
        const tempId = p.tempId || generated.tempId;
        const fileName = p.fileName || `recovered_${trial.ID}_${tempId}.jpg`;
        if (queuedKeys.has(tempId) || queuedKeys.has(fileName) || queuedKeys.has(`sync_${tempId}`)) continue;
        queuedKeys.add(tempId);
        queuedKeys.add(fileName);
        recoveredItems.push({
          id: `sync_${tempId}`,
          type: field === 'WeedPhotosJSON' ? 'weed_upload' : 'general_upload',
          status: 'pending',
          trialId: trial.ID,
          timestamp: generated.ts,
          photo: {
            tempId,
            fileData: dataUrl,
            mimeType: 'image/jpeg',
            fileName,
            date: p.date || trial.Date || new Date().toISOString().split('T')[0],
            label: p.label || 'Field Observation',
            tag: p.tag || null,
            treatment: p.treatment ?? null,
            daa: p.daa ?? null,
            plotNumber: p.plotNumber ?? null,
          },
          attempts: 0,
        });
      }
    }
  }
  return recoveredItems;
}

export default function SyncQueuePanel({ state, dispatch, confirm, toast }) {
  const [savedDraftCounts, setSavedDraftCounts] = useState({ capture: 0, batch: 0 });
  const [isScanningLocalPhotos, setIsScanningLocalPhotos] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([loadCaptureDraft(), loadPendingBatchDraft()])
      .then(([cap, batch]) => {
        if (!active) return;
        setSavedDraftCounts({
          capture: Array.isArray(cap) ? cap.length : 0,
          batch: Array.isArray(batch) ? batch.length : 0,
        });
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const syncQueue = state.syncQueue || [];
  const unuploadedTrialPhotosCount = useMemo(
    () => countUnuploadedTrialPhotos(state.trials || [], syncQueue),
    [state.trials, syncQueue]
  );

  const handleRecoverLocalPhotos = async () => {
    if (isScanningLocalPhotos) return;
    setIsScanningLocalPhotos(true);
    try {
      const recoveredItems = await scanAndBuildRecoveryItems(state.trials || [], syncQueue);
      if (recoveredItems.length === 0) {
        toast('No unqueued local photos found on device.', 'info');
        return;
      }
      await upsertSyncQueueItemsOffline(recoveredItems);
      dispatch({ type: 'ADD_SYNC_ITEMS', payload: recoveredItems });
      toast(`Recovered & queued ${recoveredItems.length} local photo(s) for upload!`, 'success');
      if (navigator.onLine && typeof window !== 'undefined' && typeof window.processSyncQueue === 'function') {
        setTimeout(() => window.processSyncQueue(), 300);
      }
    } catch (err) {
      toast(`Recovery scan failed: ${err?.message || 'Unknown error'}`, 'error');
    } finally {
      setIsScanningLocalPhotos(false);
    }
  };

  const handleRetrySyncNow = () => {
    if (syncQueue.some((i) => i?.noRetry || i?.status === 'failed')) {
      const resetQueue = syncQueue.map((item) =>
        item && (item.noRetry || item.status === 'failed')
          ? { ...item, noRetry: false, status: 'pending' }
          : item
      );
      dispatch({ type: 'SET_SYNC_QUEUE', payload: resetQueue });
    }
    if (!navigator.onLine) {
      toast('You are currently offline. Photos stay safely stored and will sync once online.', 'info');
      return;
    }
    if (typeof window !== 'undefined' && typeof window.processSyncQueue === 'function') {
      toast('Starting background sync now...', 'info');
      window.processSyncQueue();
    } else {
      toast('Sync runner unavailable — try refreshing the app.', 'warning');
    }
  };

  const hasUnsavedDrafts = savedDraftCounts.capture > 0 || savedDraftCounts.batch > 0;
  const hasUnuploadedLocal = hasUnsavedDrafts || unuploadedTrialPhotosCount > 0;

  return (
    <div className="bg-white p-5 rounded-xl shadow-sm border border-slate-100">
      <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
        <h3 className="font-bold text-slate-800 flex items-center gap-2">
          <Activity className="w-4 h-4 text-slate-500" /> Synchronisation Queue
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleRecoverLocalPhotos}
            disabled={isScanningLocalPhotos}
            className="text-xs text-violet-700 hover:text-violet-800 font-semibold px-2.5 py-1 bg-violet-50 hover:bg-violet-100 rounded-lg transition"
          >
            {isScanningLocalPhotos ? 'Scanning…' : 'Recover Local Photos'}
          </button>
          {syncQueue.length > 0 && (
            <>
              <button
                onClick={handleRetrySyncNow}
                className="text-xs text-emerald-700 hover:text-emerald-800 font-semibold px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" /> Sync / Retry Now
              </button>
              <button
                onClick={async () => {
                  if (await confirm('Are you sure you want to clear the entire sync queue? Pending uploads/changes will be deleted.', { title: 'Clear Sync Queue', confirmLabel: 'Clear Queue', variant: 'danger' })) {
                    dispatch({ type: 'SET_SYNC_QUEUE', payload: [] });
                  }
                }}
                className="text-xs text-red-600 hover:text-red-700 font-semibold px-2 py-1 bg-red-50 hover:bg-red-100 rounded-lg transition"
              >
                Clear Queue
              </button>
            </>
          )}
        </div>
      </div>

      {hasUnsavedDrafts && (
        <div className="mb-3 flex items-start gap-2.5 p-3 bg-violet-50 border border-violet-200 rounded-xl text-xs text-violet-900">
          <AlertCircle className="w-4 h-4 text-violet-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">
              Unsaved multi-shot draft on device: {savedDraftCounts.batch || savedDraftCounts.capture} photo{(savedDraftCounts.batch || savedDraftCounts.capture) === 1 ? '' : 's'}
            </p>
            <p className="text-[11px] text-violet-700 mt-0.5">
              Open the Trials page to restore and tap &ldquo;Save &amp; Analyse All&rdquo; so they enter the upload queue.
            </p>
          </div>
        </div>
      )}

      {unuploadedTrialPhotosCount > 0 && (
        <div className="mb-3 flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">
              {unuploadedTrialPhotosCount} photo{unuploadedTrialPhotosCount === 1 ? '' : 's'} saved on device but not yet uploaded to Google Drive
            </p>
            <p className="text-[11px] text-amber-700 mt-0.5">
              Tap &ldquo;Recover Local Photos&rdquo; to queue them for automatic upload.
            </p>
          </div>
        </div>
      )}

      {syncQueue.length > 0 ? (
        <div className="space-y-2">
          <p className="text-sm text-amber-600 font-semibold mb-3">
            {syncQueue.length} item{syncQueue.length !== 1 ? 's' : ''} in sync queue
          </p>
          {syncQueue.slice(0, 25).map((item, i) => {
            let actionText = item.action || item.type || 'Sync action';
            let detailsText = '';

            const trialId = item.trialId || item.payload?.ID || item.payload?.id;
            const relatedTrial = trialId ? state.trials?.find((t) => String(t.ID) === String(trialId)) : null;
            const trialName = relatedTrial ? (relatedTrial.FormulationName || `Trial #${String(trialId).slice(-5)}`) : '';

            if (item.action === 'updateTrialRecord' && item.payload) {
              const updatedFields = Object.keys(item.payload).filter((k) => k !== 'ID' && k !== 'id');
              actionText = `Update Trial: ${trialName || 'Record'}`;
              detailsText = `Modifying fields: ${updatedFields.join(', ')}`;
            } else if (item.type === 'weed_upload' || item.type === 'general_upload' || item.photo) {
              const label = item.photo?.tag || item.photo?.label || (item.type === 'weed_upload' ? 'Weed Photo' : 'Observation Photo');
              actionText = `Upload Photo: ${label}`;
              detailsText = `Trial: ${trialName || 'Unknown'} (${item.photo?.fileName || 'image.jpg'})`;
            } else if (item.action) {
              actionText = `${item.action.replace(/Record$/, '')} Record`;
              if (trialName) detailsText = `Trial: ${trialName}`;
            }

            const isBlocked = Boolean(item.noRetry);
            const isFailed = item.status === 'failed';
            const isUploading = item.status === 'uploading';
            const badgeText = isBlocked
              ? 'Needs Fix'
              : isUploading
                ? 'Uploading'
                : isFailed
                  ? `Retry (${item.attempts || 0})`
                  : 'Pending';
            const badgeClass = isBlocked
              ? 'text-red-700 bg-red-100'
              : isUploading
                ? 'text-blue-700 bg-blue-100'
                : isFailed
                  ? 'text-orange-700 bg-orange-100'
                  : 'text-amber-700 bg-amber-100';
            const rowClass = isBlocked
              ? 'bg-red-50 border-red-200'
              : isUploading
                ? 'bg-blue-50 border-blue-100'
                : 'bg-amber-50 border-amber-100';

            return (
              <div key={item.id || i} className={`flex items-start gap-3 px-3 py-2.5 border rounded-lg ${rowClass}`}>
                <AlertCircle className={`w-4 h-4 shrink-0 mt-0.5 ${isBlocked ? 'text-red-500' : isUploading ? 'text-blue-500' : 'text-amber-500'}`} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-slate-700 truncate">{actionText}</p>
                  {detailsText && <p className="text-[10px] text-slate-500 truncate mt-0.5">{detailsText}</p>}
                  {item.lastError && (
                    <p className="text-[10px] text-red-600 font-medium mt-0.5 break-words">{item.lastError}</p>
                  )}
                  <p className="text-[9px] text-slate-400 mt-1">
                    {item.timestamp ? new Date(item.timestamp).toLocaleString() : '—'}
                    {item.attempts > 0 ? ` • Attempt ${item.attempts}` : ''}
                  </p>
                </div>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${badgeClass}`}>{badgeText}</span>
                <button
                  onClick={() => {
                    const nextQueue = syncQueue.filter((_, idx) => idx !== i);
                    dispatch({ type: 'SET_SYNC_QUEUE', payload: nextQueue });
                  }}
                  className="p-1 hover:bg-amber-200 rounded text-amber-700 shrink-0 transition"
                  title="Remove item from queue"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}

          {syncQueue.length > 25 && (
            <p className="text-xs text-slate-400 text-center">+{syncQueue.length - 25} more items…</p>
          )}
        </div>
      ) : hasUnuploadedLocal ? (
        <div className="flex items-center gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
          <p className="text-sm text-amber-800 font-medium">
            Sync queue is empty, but there are still unsaved/unuploaded local photos on this device — see notices above.
          </p>
        </div>
      ) : (
        <div className="flex items-center gap-3 p-4 bg-emerald-50 rounded-xl">
          <CheckCircle className="w-5 h-5 text-emerald-500 shrink-0" />
          <p className="text-sm text-emerald-700 font-medium">Queue is empty — all data is synced.</p>
        </div>
      )}
    </div>
  );
}
