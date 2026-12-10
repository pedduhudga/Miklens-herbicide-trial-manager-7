/**
 * Centralized loading overlay pub/sub service replacing scattered `window.dispatchEvent(new CustomEvent('app:loading', ...))` calls.
 */

const listeners = new Set();
let currentVisible = false;

function notify(visible) {
  currentVisible = Boolean(visible);
  listeners.forEach((listener) => {
    try {
      listener(currentVisible);
    } catch (err) {
      console.error('[loadingService] Listener error:', err);
    }
  });
}

export const loadingService = {
  show() {
    notify(true);
  },
  hide() {
    notify(false);
  },
  set(visible) {
    notify(Boolean(visible));
  },
  isVisible() {
    return currentVisible;
  },
  subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export default loadingService;
