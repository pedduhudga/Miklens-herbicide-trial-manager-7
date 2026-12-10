import { useEffect, useState } from 'react';

const subscribers = new Set();
let sharedIntervalId = null;
let sharedTick = 0;
let activeIntervalMs = 60000;

function notifySubscribers() {
  sharedTick += 1;
  subscribers.forEach((cb) => {
    try {
      cb(sharedTick);
    } catch {
      // ignore subscriber errors
    }
  });
}

function ensureTimer(intervalMs) {
  if (sharedIntervalId !== null) return;
  activeIntervalMs = intervalMs;
  sharedIntervalId = setInterval(notifySubscribers, activeIntervalMs);
}

function stopTimerIfIdle() {
  if (subscribers.size === 0 && sharedIntervalId !== null) {
    clearInterval(sharedIntervalId);
    sharedIntervalId = null;
  }
}

export function getSharedTickSubscriberCount() {
  return subscribers.size;
}

export function isSharedTickTimerActive() {
  return sharedIntervalId !== null;
}

/**
 * Shared lightweight clock hook backed by a single module-level interval.
 * Starts when the first active subscriber mounts and stops automatically at 0 subscribers.
 */
export function useSharedMinuteTick(enabled = true, intervalMs = 60000) {
  const [tick, setTick] = useState(sharedTick);

  useEffect(() => {
    if (!enabled) return undefined;
    const listener = (nextTick) => setTick(nextTick);
    subscribers.add(listener);
    ensureTimer(intervalMs);

    return () => {
      subscribers.delete(listener);
      stopTimerIfIdle();
    };
  }, [enabled, intervalMs]);

  return tick;
}

export default useSharedMinuteTick;
