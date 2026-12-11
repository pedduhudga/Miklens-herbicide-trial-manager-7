/**
 * Firebase & Browser Storage Quota Manager
 *
 * Detects when Firestore daily quota / resource-exhausted limits or browser
 * storage quota limits are hit, and emits reactive state for QuotaExceededModal.
 */

let quotaState = {
  isExceeded: false,
  isOpen: false,
  error: null,
  timestamp: null,
};

const subscribers = new Set();

function notifySubscribers() {
  subscribers.forEach((cb) => {
    try { cb({ ...quotaState }); } catch { /* ignore */ }
  });

  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('miklens:quota-state-change', {
        detail: { ...quotaState }
      }));
    } catch { /* ignore */ }
  }
}

export function isQuotaError(err) {
  if (!err) return false;

  const checkSingle = (e) => {
    if (!e) return false;
    const code = String(e.code || '').toLowerCase();
    const message = String(e.message || '').toLowerCase();
    const name = String(e.name || '').toLowerCase();
    const status = e.status || e.statusCode;

    if (
      code.includes('resource-exhausted') ||
      code.includes('quota-exceeded') ||
      code.includes('too-many-requests') ||
      name === 'quotaexceedederror'
    ) {
      return true;
    }

    if (
      message.includes('quota exceeded') ||
      message.includes('resource_exhausted') ||
      message.includes('resource has been exhausted') ||
      message.includes('exceeded its quota') ||
      message.includes('daily request limit') ||
      message.includes('quota_exceeded')
    ) {
      return true;
    }

    if (status === 429) {
      return true;
    }

    return false;
  };

  if (checkSingle(err)) return true;
  if (err.cause && checkSingle(err.cause)) return true;
  if (err.error && checkSingle(err.error)) return true;
  if (err.reason && checkSingle(err.reason)) return true;

  return false;
}

export function triggerQuotaAlert(errorOrDetails) {
  const errMsg = errorOrDetails?.message ||
    (typeof errorOrDetails === 'string' ? errorOrDetails : 'Firebase or browser storage quota has been exceeded.');
  const errCode = errorOrDetails?.code || errorOrDetails?.name || 'resource-exhausted';

  console.warn('[QuotaManager] Quota exceeded alert triggered:', { code: errCode, message: errMsg });

  quotaState = {
    isExceeded: true,
    isOpen: true,
    error: {
      code: errCode,
      message: errMsg,
      original: errorOrDetails,
    },
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  };

  notifySubscribers();
}

export function dismissQuotaModal() {
  quotaState = { ...quotaState, isOpen: false };
  notifySubscribers();
}

export function reopenQuotaModal() {
  quotaState = { ...quotaState, isOpen: true };
  notifySubscribers();
}

export function resetQuotaStatus() {
  quotaState = {
    isExceeded: false,
    isOpen: false,
    error: null,
    timestamp: null,
  };
  notifySubscribers();
}

export function getQuotaState() {
  return { ...quotaState };
}

export function subscribeQuotaState(callback) {
  if (typeof callback === 'function') {
    subscribers.add(callback);
    callback({ ...quotaState });
  }
  return () => {
    subscribers.delete(callback);
  };
}

let listenersInitialized = false;

export function setupGlobalQuotaListeners() {
  if (listenersInitialized || typeof window === 'undefined') return;
  listenersInitialized = true;

  window.addEventListener('unhandledrejection', (event) => {
    if (isQuotaError(event.reason)) {
      console.error('[QuotaManager] Caught unhandled quota rejection:', event.reason);
      triggerQuotaAlert(event.reason);
    }
  });

  window.addEventListener('error', (event) => {
    if (isQuotaError(event.error)) {
      console.error('[QuotaManager] Caught global quota error:', event.error);
      triggerQuotaAlert(event.error);
    }
  });

  if (import.meta.env.DEV) {
    window.__testQuotaExceededPopup = (trigger = true) => {
      if (trigger) {
        triggerQuotaAlert({
          code: 'resource-exhausted',
          message: 'Quota exceeded: Project daily free read/write quota exhausted.',
        });
      } else {
        resetQuotaStatus();
      }
    };
  }
}
