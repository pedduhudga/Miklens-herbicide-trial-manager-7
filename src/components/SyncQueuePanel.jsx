import { useState, useEffect, useMemo } from 'react';
import { Activity, AlertCircle, CheckCircle, Database, RefreshCw, Trash2, UploadCloud } from 'lucide-react';
import { safeJsonParse } from '../utils/helpers.js';
import { db } from '../services/dexieDB.js';
import { initOfflineDB, loadOfflinePhoto, upsertSyncQueueItemsOffline } from '../services/offlineStorage.js';
import { loadCaptureDraft, loadPendingBatchDraft, clearCaptureDraft, clearPendingBatchDraft } from '../utils/captureDraftStore.js';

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

async function scanIndexedDbVault(trials = [], syncQueue = []) {
  const result = {
    totalTrialPhotosRows: 0,
    totalSyncQueueRows: 0,
    captureDraftItems: [],
    batchDraftItems: [],
    orphanedPhotos: [],
    rawUnlinkedQueueItems: [],
  };
  if (typeof indexedDB === 'undefined') return result;
  try {
    await initOfflineDB();
    const [photoRows, queueRows, capDraft, batchDraft] = await Promise.all([
      db.trialPhotos.toArray(),
      db.syncQueue.toArray(),
      loadCaptureDraft(),
      loadPendingBatchDraft(),
    ]);
    result.totalSyncQueueRows = Array.isArray(queueRows) ? queueRows.length : 0;
    result.captureDraftItems = Array.isArray(capDraft) ? capDraft : [];
    result.batchDraftItems = Array.isArray(batchDraft) ? batchDraft : [];

    // Find any rows still in IndexedDB db.syncQueue missing from React state
    const memIds = new Set((syncQueue || []).map((q) => String(q?.id ?? q?.ID ?? '')));
    if (Array.isArray(queueRows)) {
      queueRows.forEach((row) => {
        const key = String(row?.id ?? row?.ID ?? '');
        if (key && !memIds.has(key) && row.status !== 'completed') {
          result.rawUnlinkedQueueItems.push(row);
        }
      });
    }

    // Collect every photo key currently referenced in trials or already queued
    const referencedKeys = new Set();
    (trials || []).forEach((t) => {
      ['PhotoURLs', 'WeedPhotosJSON'].forEach((field) => {
        const list = safeJsonParse(t?.[field], []);
        if (!Array.isArray(list)) return;
        list.forEach((p) => {
          if (!p || typeof p !== 'object') return;
          ['fileData', 'url', 'src'].forEach((k) => {
            const val = String(p[k] || '');
            if (val.startsWith('local-photo-id:')) {
              referencedKeys.add(val.substring('local-photo-id:'.length));
            }
          });
          if (p.tempId) referencedKeys.add(`${t.ID}_${p.tempId}`);
        });
      });
    });

    const trialIdsSorted = (trials || [])
      .map((t) => String(t?.ID || ''))
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);

    if (Array.isArray(photoRows)) {
      const imageRows = photoRows.filter(
        (r) => r && r.ID !== '__capture_session_draft__' && r.ID !== '__pending_batch_review_draft__' && typeof r.dataUrl === 'string' && r.dataUrl.startsWith('data:image')
      );
      result.totalTrialPhotosRows = imageRows.length;

      imageRows.forEach((row) => {
        const key = String(row.ID);
        if (referencedKeys.has(key)) return;
        const matchedTrialId = trialIdsSorted.find((tid) => key === tid || key.startsWith(`${tid}_`)) || null;
        const matchedTrial = matchedTrialId ? (trials || []).find((t) => String(t.ID) === matchedTrialId) : null;
        result.orphanedPhotos.push({
          id: key,
          dataUrl: row.dataUrl,
          timestamp: row.timestamp || null,
          trialId: matchedTrialId,
          trialName: matchedTrial?.FormulationName || (matchedTrialId ? `Trial #${matchedTrialId.slice(-5)}` : 'Unmatched trial'),
          plotLabel: matchedTrial?.PotLabel || matchedTrial?.PlotNumber || '',
        });
      });
      result.orphanedPhotos.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    }
  } catch (err) {
    console.warn('[SyncQueuePanel] Deep IndexedDB scan failed:', err);
  }
  return result;
}

export default function SyncQueuePanel({ state, dispatch, confirm, toast }) {
  const [savedDraftCounts, setSavedDraftCounts] = useState({ capture: 0, batch: 0 });
  const [isScanningLocalPhotos, setIsScanningLocalPhotos] = useState(false);
  const [vaultReport, setVaultReport] = useState(null);

  useEffect(() => {
    let active = true;
    scanIndexedDbVault(state.trials || [], state.syncQueue || [])
      .then((report) => {
        if (!active) return;
        setVaultReport(report);
        setSavedDraftCounts({
          capture: report.captureDraftItems.length,
          batch: report.batchDraftItems.length,
        });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [state.trials, state.syncQueue]);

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
      const report = await scanIndexedDbVault(state.trials || [], syncQueue);
      setVaultReport(report);

      // Also pull in any orphaned db.syncQueue rows not yet in React memory
      const hydratedQueueRows = [];
      for (const row of report.rawUnlinkedQueueItems) {
        const copy = { ...row };
        if (copy.photo && copy.photo.fileData instanceof Blob) {
          copy.photo = {
            ...copy.photo,
            fileData: await new Promise((res, rej) => {
              const reader = new FileReader();
              reader.onloadend = () => res(reader.result);
              reader.onerror = rej;
              reader.readAsDataURL(copy.photo.fileData);
            }),
          };
        }
        hydratedQueueRows.push(copy);
      }

      const combined = [...recoveredItems, ...hydratedQueueRows];
      if (combined.length > 0) {
        await upsertSyncQueueItemsOffline(combined);
        dispatch({ type: 'ADD_SYNC_ITEMS', payload: combined });
        toast(`Recovered & queued ${combined.length} local photo/sync item(s)!`, 'success');
        if (navigator.onLine && typeof window !== 'undefined' && typeof window.processSyncQueue === 'function') {
          setTimeout(() => window.processSyncQueue(), 300);
        }
        return;
      }

      if (report.orphanedPhotos.length > 0 || report.batchDraftItems.length > 0 || report.captureDraftItems.length > 0) {
        toast(`Found ${report.orphanedPhotos.length} archived local photo(s) & ${report.batchDraftItems.length + report.captureDraftItems.length} draft(s) in IndexedDB below!`, 'info');
      } else {
        toast('No unqueued or archived photos exist on this device/browser. Check your phone (if captured there) or Google Drive folder.', 'info');
      }
    } catch (err) {
      toast(`Recovery scan failed: ${err?.message || 'Unknown error'}`, 'error');
    } finally {
      setIsScanningLocalPhotos(false);
    }
  };

  const handleQueueOrphanedPhotos = async () => {
    const orphans = (vaultReport?.orphanedPhotos || []).filter((o) => o.trialId && o.dataUrl);
    if (orphans.length === 0) {
      toast('No orphaned photos matched to an existing trial ID.', 'info');
      return;
    }
    const items = orphans.map((o, idx) => {
      const generated = makeRecoveryId(o.trialId);
      const dateStr = o.timestamp ? new Date(o.timestamp).toISOString().split('T')[0] : new Date().toISOString().split('T')[0];
      return {
        id: `sync_orphan_${o.id}`,
        type: 'general_upload',
        status: 'pending',
        trialId: o.trialId,
        timestamp: o.timestamp || generated.ts + idx,
        photo: {
          tempId: `orphan_${o.id}`,
          fileData: o.dataUrl,
          mimeType: 'image/jpeg',
          fileName: `recovered_${o.id}.jpg`,
          date: dateStr,
          label: 'Field Observation',
          tag: o.plotLabel ? `Plot ${o.plotLabel} - Recovered` : 'Recovered from Device Vault',
        },
        attempts: 0,
      };
    });
    await upsertSyncQueueItemsOffline(items);
    dispatch({ type: 'ADD_SYNC_ITEMS', payload: items });
    toast(`Queued ${items.length} archived photo(s) from device vault for upload!`, 'success');
    if (navigator.onLine && typeof window !== 'undefined' && typeof window.processSyncQueue === 'function') {
      setTimeout(() => window.processSyncQueue(), 300);
    }
  };

  const handleQueueDraftsDirectly = async () => {
    const draftItems = vaultReport?.batchDraftItems?.length
      ? vaultReport.batchDraftItems
      : (vaultReport?.captureDraftItems || []);
    const matched = draftItems.filter((d) => d?.dataUrl && (d.trialId || d.targetTrial?.ID));
    if (matched.length === 0) {
      toast('No draft photos with a trial ID found.', 'info');
      return;
    }
    const items = matched.map((d, idx) => {
      const tid = d.trialId || d.targetTrial?.ID;
      const generated = makeRecoveryId(tid);
      const dateStr = d.date ? String(d.date).slice(0, 10) : new Date().toISOString().split('T')[0];
      return {
        id: `sync_${generated.tempId}_${idx}`,
        type: 'general_upload',
        status: 'pending',
        trialId: tid,
        timestamp: generated.ts + idx,
        photo: {
          tempId: `${generated.tempId}_${idx}`,
          fileData: d.dataUrl,
          mimeType: 'image/jpeg',
          fileName: `draft_${tid}_${generated.tempId}_${idx}.jpg`,
          date: dateStr,
          label: 'Field Observation',
          tag: d.tag || (d.potLabel ? `Plot ${d.potLabel} - Whole Canopy` : 'Whole Canopy (Standard)'),
        },
        attempts: 0,
      };
    });
    await upsertSyncQueueItemsOffline(items);
    dispatch({ type: 'ADD_SYNC_ITEMS', payload: items });
    await Promise.all([clearPendingBatchDraft(), clearCaptureDraft()]);
    setSavedDraftCounts({ capture: 0, batch: 0 });
    setVaultReport((prev) => prev ? { ...prev, captureDraftItems: [], batchDraftItems: [] } : prev);
    toast(`Queued ${items.length} draft photo(s) for upload!`, 'success');
    if (navigator.onLine && typeof window !== 'undefined' && typeof window.processSyncQueue === 'function') {
      setTimeout(() => window.processSyncQueue(), 300);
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
  const hasUnuploadedLocal = hasUnsavedDrafts || unuploadedTrialPhotosCount > 0 || (vaultReport?.orphanedPhotos?.length || 0) > 0;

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

      {vaultReport && (
        <div className="mb-3 flex flex-wrap items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600">
          <Database className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span className="font-semibold text-slate-700">This device&apos;s IndexedDB:</span>
          <span>{vaultReport.totalTrialPhotosRows} photo(s)</span>
          <span>•</span>
          <span>{vaultReport.totalSyncQueueRows} queued row(s)</span>
          <span>•</span>
          <span>{savedDraftCounts.batch + savedDraftCounts.capture} draft(s)</span>
          <span>•</span>
          <span>{vaultReport.orphanedPhotos.length} unlinked vault photo(s)</span>
        </div>
      )}

      {hasUnsavedDrafts && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 p-3 bg-violet-50 border border-violet-200 rounded-xl text-xs text-violet-900">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-violet-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                Unsaved multi-shot draft on device: {savedDraftCounts.batch || savedDraftCounts.capture} photo{(savedDraftCounts.batch || savedDraftCounts.capture) === 1 ? '' : 's'}
              </p>
              <p className="text-[11px] text-violet-700 mt-0.5">
                Open Trials to review them, or tap &ldquo;Queue Drafts Now&rdquo; to upload directly.
              </p>
            </div>
          </div>
          <button
            onClick={handleQueueDraftsDirectly}
            className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white transition flex items-center gap-1 shrink-0"
          >
            <UploadCloud className="w-3.5 h-3.5" /> Queue Drafts Now
          </button>
        </div>
      )}

      {vaultReport && vaultReport.orphanedPhotos.length > 0 && (
        <div className="mb-3 p-3 bg-sky-50 border border-sky-200 rounded-xl text-xs text-sky-900 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  Found {vaultReport.orphanedPhotos.length} archived photo{vaultReport.orphanedPhotos.length === 1 ? '' : 's'} in this device&apos;s IndexedDB vault
                </p>
                <p className="text-[11px] text-sky-700 mt-0.5">
                  These photos are still saved on this device even though they aren&apos;t currently linked on trial cards.
                </p>
              </div>
            </div>
            <button
              onClick={handleQueueOrphanedPhotos}
              className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white transition flex items-center gap-1 shrink-0"
            >
              <UploadCloud className="w-3.5 h-3.5" /> Restore Matched ({vaultReport.orphanedPhotos.filter((o) => o.trialId).length})
            </button>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
            {vaultReport.orphanedPhotos.slice(0, 12).map((o) => (
              <div key={o.id} className="bg-white rounded-lg border border-sky-200 overflow-hidden">
                <img src={o.dataUrl} alt={o.trialName} className="w-full h-14 object-cover" />
                <div className="px-1 py-0.5 text-[9px] text-slate-600 truncate" title={`${o.trialName} (${o.id})`}>
                  {o.plotLabel ? `P${o.plotLabel} ` : ''}{o.trialName}
                </div>
              </div>
            ))}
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
