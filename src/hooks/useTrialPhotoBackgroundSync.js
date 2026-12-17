import { useEffect, useRef } from 'react';

export const BASE_PHOTO_SYNC_INTERVAL_MS = 60000;
export const MAX_PHOTO_SYNC_BACKOFF_MS = 600000; // 10 minutes

export function computeNextBackoffMs(
  consecutiveFailures,
  baseMs = BASE_PHOTO_SYNC_INTERVAL_MS,
  maxMs = MAX_PHOTO_SYNC_BACKOFF_MS
) {
  const failures = Math.max(0, Number(consecutiveFailures) || 0);
  if (failures === 0) return baseMs;
  return Math.min(maxMs, baseMs * Math.pow(2, failures));
}

/**
 * Consolidates background Drive photo reconciliation and AI observation healing
 * into a single backoff-aware scheduler that pauses when hidden or camera-active
 * and resets immediately on network restore or tab visibility.
 */
export function useTrialPhotoBackgroundSync({
  findPhotosNeedingObservation,
  runAutoPhotoHealerRef,
  reconcileUnuploadedPhotos,
  isAutoHealingRef,
  autoHealRetryCountRef,
  autoHealRetryTimerRef,
  baseIntervalMs = BASE_PHOTO_SYNC_INTERVAL_MS,
  maxBackoffMs = MAX_PHOTO_SYNC_BACKOFF_MS,
}) {
  const findRef = useRef(findPhotosNeedingObservation);
  const reconcileRef = useRef(reconcileUnuploadedPhotos);

  useEffect(() => {
    findRef.current = findPhotosNeedingObservation;
    reconcileRef.current = reconcileUnuploadedPhotos;
  }, [findPhotosNeedingObservation, reconcileUnuploadedPhotos]);

  useEffect(() => {
    let isUnmounted = false;
    let consecutiveFailures = 0;
    let schedulerTimer = null;
    let immediateTimer = null;

    const isPausedByContext = () =>
      typeof document !== 'undefined' &&
      (document.hidden || document.body?.classList?.contains('camera-active'));

    const isOnline = () =>
      typeof navigator === 'undefined' || navigator.onLine !== false;

    const clearPendingTimers = () => {
      if (schedulerTimer) {
        clearTimeout(schedulerTimer);
        schedulerTimer = null;
      }
      if (immediateTimer) {
        clearTimeout(immediateTimer);
        immediateTimer = null;
      }
    };

    const scheduleNext = (delayMs) => {
      if (isUnmounted) return;
      if (schedulerTimer) clearTimeout(schedulerTimer);
      schedulerTimer = setTimeout(() => {
        runCycle();
      }, delayMs);
    };

    const runCycle = async () => {
      if (isUnmounted) return;

      if (isPausedByContext()) {
        scheduleNext(computeNextBackoffMs(consecutiveFailures, baseIntervalMs, maxBackoffMs));
        return;
      }

      if (!isOnline()) {
        consecutiveFailures += 1;
        scheduleNext(computeNextBackoffMs(consecutiveFailures, baseIntervalMs, maxBackoffMs));
        return;
      }

      let hadFailure = false;

      try {
        await reconcileRef.current?.();
      } catch {
        hadFailure = true;
      }

      if (!isAutoHealingRef?.current && findRef.current && runAutoPhotoHealerRef?.current) {
        try {
          const candidates = findRef.current({
            includeRecentFailed: true,
            includeAllProcessing: true,
          });
          if (Array.isArray(candidates) && candidates.length > 0) {
            const res = await runAutoPhotoHealerRef.current(false, {
              includeAllProcessing: true,
              includeRecentFailed: true,
            });
            if (res && res.failed > 0 && res.completed === 0) {
              hadFailure = true;
            }
          }
        } catch {
          hadFailure = true;
        }
      }

      consecutiveFailures = hadFailure ? consecutiveFailures + 1 : 0;
      scheduleNext(computeNextBackoffMs(consecutiveFailures, baseIntervalMs, maxBackoffMs));
    };

    // Initial reconciliation after mount settles
    immediateTimer = setTimeout(() => {
      if (!isUnmounted && !isPausedByContext() && isOnline()) {
        try {
          reconcileRef.current?.();
        } catch {
          // handled by next scheduled cycle
        }
      }
    }, 2000);

    // Start consolidated scheduler
    scheduleNext(baseIntervalMs);

    const resetAndTrigger = (delayMs) => {
      if (isUnmounted) return;
      consecutiveFailures = 0;
      if (autoHealRetryCountRef) {
        autoHealRetryCountRef.current = 0;
      }
      clearPendingTimers();
      immediateTimer = setTimeout(() => {
        runCycle();
      }, delayMs);
    };

    const handleOnline = () => {
      resetAndTrigger(1000);
    };

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible' && isOnline()) {
        resetAndTrigger(300);
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    const retryTimerRefObj = autoHealRetryTimerRef;
    return () => {
      isUnmounted = true;
      clearPendingTimers();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      if (retryTimerRefObj?.current) {
        clearTimeout(retryTimerRefObj.current);
        retryTimerRefObj.current = null;
      }
    };
  }, [
    runAutoPhotoHealerRef,
    isAutoHealingRef,
    autoHealRetryCountRef,
    autoHealRetryTimerRef,
    baseIntervalMs,
    maxBackoffMs,
  ]);
}

export default useTrialPhotoBackgroundSync;
