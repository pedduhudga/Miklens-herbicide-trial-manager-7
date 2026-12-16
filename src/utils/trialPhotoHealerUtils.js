import { safeJsonParse } from './helpers.js';
import { validateEfficacyData } from './analysisUtils.js';
import { resolvePhotoSrc, getDriveFileId, isPhotoMarkedBroken } from './photoUtils.js';
import { calculateDAA, toDateKey } from './dateUtils.js';

/**
 * Scan trials for captured photos that are pending AI observation logging,
 * previously failed, interrupted mid-processing, or unprocessed legacy photos.
 */
export function findPhotosNeedingObservation({
  trials = [],
  projects = [],
  activeCategory = 'herbicide',
  includeRecentFailed = false,
  includeAllProcessing = false,
  trialIdFilter = null,
} = {}) {
  const candidates = [];
  const seen = new Set();

  for (const trial of trials) {
    if (trialIdFilter && trial.ID !== trialIdFilter) continue;
    const trialCat = trial.Category || activeCategory;
    const p1 = safeJsonParse(trial.PhotoURLs, []);
    const p2 = safeJsonParse(trial.WeedPhotosJSON, []);
    const allPhotos = [
      ...(Array.isArray(p1) ? p1 : []),
      ...(Array.isArray(p2) ? p2 : []),
    ];

    const efficacyData = validateEfficacyData(safeJsonParse(trial.EfficacyDataJSON, []), trialCat, true);
    const linkedProj = trial.ProjectID ? projects?.find((pr) => pr.ID === trial.ProjectID) : null;
    const effectiveTrialDate =
      trial.Date || trial.StartDate || trial.CreatedAt || linkedProj?.StartDate || linkedProj?.Date || null;

    for (const p of allPhotos) {
      const pObj = typeof p === 'string' ? { url: p } : p;
      const src = resolvePhotoSrc(pObj);
      if (!src) continue;

      const uniqueKey = `${trial.ID}_${src}`;
      if (seen.has(uniqueKey)) continue;

      const pDriveId = pObj.driveId || pObj.fileId || getDriveFileId(pObj.url || pObj.src || src);
      const pDateKey = pObj.date ? toDateKey(pObj.date) : null;
      const pDaa =
        pObj.daa !== undefined && pObj.daa !== null && String(pObj.daa).trim() !== '' && !isNaN(Number(pObj.daa))
          ? Number(pObj.daa)
          : pObj.date && effectiveTrialDate
            ? calculateDAA(pObj.date, effectiveTrialDate)
            : null;

      const hasMatchingObs = efficacyData.some((obs) => {
        if (obs.isInvalid) return false;
        const obsUrls = String(obs.photoUrl || '');
        if (src && (obsUrls.includes(src) || src.includes(obsUrls))) return true;
        if (pDriveId && obsUrls.includes(pDriveId)) return true;
        const obsDateKey = obs.date ? toDateKey(obs.date) : null;
        if (pDateKey && obsDateKey && pDateKey === obsDateKey) return true;
        if (pDaa !== null && Number(obs.daa) === Number(pDaa)) return true;
        return false;
      });

      const isCompleted = pObj.aiStatus === 'completed';
      if (isCompleted || pObj.isNonPlot || isPhotoMarkedBroken(pObj)) {
        continue;
      }

      const isFailed = pObj.aiStatus === 'failed';
      if (isFailed && !includeRecentFailed && pObj.aiFailedAt && Date.now() - pObj.aiFailedAt < 600000) {
        continue;
      }

      const isInterrupted =
        pObj.aiStatus === 'processing' &&
        (includeAllProcessing || !pObj.aiProcessingAt || Date.now() - pObj.aiProcessingAt > 120000);
      const isPending = pObj.aiStatus === 'pending';
      const isOldUnprocessedPhoto = !pObj.aiStatus && !hasMatchingObs;

      if (isPending || isOldUnprocessedPhoto || isFailed || isInterrupted) {
        seen.add(uniqueKey);
        candidates.push({
          trial,
          photo: pObj,
          hasMatchingObs,
          reason: isInterrupted ? 'interrupted' : isFailed ? 'failed' : isPending ? 'pending' : 'unprocessed',
        });
      }
    }
  }

  candidates.sort((a, b) => {
    const dateA = new Date(a.photo?.date || a.trial?.Date || 0).getTime();
    const dateB = new Date(b.photo?.date || b.trial?.Date || 0).getTime();
    return dateB - dateA;
  });

  return candidates;
}
