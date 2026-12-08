/**
 * Centralized toast pub/sub service replacing scattered `window.dispatchEvent(new CustomEvent('app:toast', ...))` calls.
 */

const listeners = new Set();

function normalizePayload(detailOrMsg, type = 'info', extra = {}) {
  if (typeof detailOrMsg === 'string') {
    return {
      msg: detailOrMsg,
      type,
      ...extra,
    };
  }
  if (detailOrMsg && typeof detailOrMsg === 'object') {
    return {
      type: 'info',
      ...detailOrMsg,
      msg: detailOrMsg.msg ?? detailOrMsg.message ?? '',
    };
  }
  return { msg: '', type };
}

export const toastService = {
  show(detailOrMsg, type = 'info', extra = {}) {
    const payload = normalizePayload(detailOrMsg, type, extra);
    if (!payload.msg || payload.silent) return;
    listeners.forEach((listener) => {
      try {
        listener(payload);
      } catch (err) {
        console.error('[toastService] Listener error:', err);
      }
    });
  },
  success(msg, extra = {}) {
    this.show(msg, 'success', extra);
  },
  error(msg, extra = {}) {
    this.show(msg, 'error', extra);
  },
  info(msg, extra = {}) {
    this.show(msg, 'info', extra);
  },
  warning(msg, extra = {}) {
    this.show(msg, 'warning', extra);
  },
  subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export function useToast() {
  return toastService;
}

export default toastService;
