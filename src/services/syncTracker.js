import safeStorage from '../utils/safeStorage.js';

const PENDING_KEY = 'miklens_pending_offline_writes';
const SYNCED_KEY = 'miklens_session_synced_count';
const EVENT_NAME = 'app:sync-counts-changed';

let pendingWrites = Number(safeStorage.getItem(PENDING_KEY, '0')) || 0;
let syncedCount = Number(safeStorage.getItem(SYNCED_KEY, '0')) || 0;
let isFlushingFirestore = false;

function emit() {
  safeStorage.setItem(PENDING_KEY, String(pendingWrites));
  safeStorage.setItem(SYNCED_KEY, String(syncedCount));
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent(EVENT_NAME, { detail: { pendingWrites, syncedCount } })
    );
  }
}

export function getSyncCounts() {
  return { pendingWrites, syncedCount };
}

export function recordOfflineWrite(count = 1) {
  const n = Math.max(1, Number(count) || 1);
  pendingWrites += n;
  emit();
}

export function markOfflineWritesSynced(count = null) {
  if (count === null || count === undefined) {
    if (pendingWrites > 0) {
      syncedCount += pendingWrites;
      pendingWrites = 0;
      emit();
    }
    return;
  }
  const n = Math.max(0, Number(count) || 0);
  if (n === 0) return;
  const moved = Math.min(n, pendingWrites);
  pendingWrites -= moved;
  syncedCount += n;
  emit();
}

export function recordSynced(count = 1) {
  const n = Math.max(1, Number(count) || 1);
  syncedCount += n;
  emit();
}

export function subscribeSyncCounts(listener) {
  if (typeof window === 'undefined' || typeof listener !== 'function') {
    return () => {};
  }
  const handler = (e) => listener(e?.detail || getSyncCounts());
  window.addEventListener(EVENT_NAME, handler);
  return () => window.removeEventListener(EVENT_NAME, handler);
}

export async function flushFirestorePendingWrites(getFirebaseDB, isFirebaseReady) {
  if (isFlushingFirestore) return;
  if (pendingWrites <= 0) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (typeof isFirebaseReady === 'function' && !isFirebaseReady()) return;

  isFlushingFirestore = true;
  try {
    const db = typeof getFirebaseDB === 'function' ? getFirebaseDB() : null;
    if (!db) return;
    const { waitForPendingWrites } = await import('firebase/firestore');
    await waitForPendingWrites(db);
    markOfflineWritesSynced();
  } catch {
    // Non-fatal: will retry on next online event or sync cycle
  } finally {
    isFlushingFirestore = false;
  }
}
