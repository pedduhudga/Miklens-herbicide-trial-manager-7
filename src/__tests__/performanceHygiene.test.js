// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  useSharedMinuteTick,
  getSharedTickSubscriberCount,
  isSharedTickTimerActive,
} from '../hooks/useSharedMinuteTick.js';
import safeStorage from '../utils/safeStorage.js';
import { loadingService } from '../services/loadingService.js';
import { pruneExpiredNotificationCooldowns } from '../services/pwaNotificationService.js';

describe('performanceHygiene', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('useSharedMinuteTick', () => {
    it('shares a single interval across multiple subscribers and stops when 0 remain', () => {
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
      const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

      function Ticker({ enabled = true }) {
        const tick = useSharedMinuteTick(enabled, 3200);
        return React.createElement('span', { 'data-testid': 'tick' }, String(tick));
      }

      const d1 = document.createElement('div');
      const d2 = document.createElement('div');
      const r1 = createRoot(d1);
      const r2 = createRoot(d2);

      act(() => {
        r1.render(React.createElement(Ticker));
        r2.render(React.createElement(Ticker));
      });

      expect(getSharedTickSubscriberCount()).toBe(2);
      expect(isSharedTickTimerActive()).toBe(true);
      expect(setIntervalSpy).toHaveBeenCalledTimes(1);

      act(() => {
        vi.advanceTimersByTime(3200);
      });

      expect(d1.textContent).toBe('1');
      expect(d2.textContent).toBe('1');

      act(() => {
        r1.unmount();
      });
      expect(getSharedTickSubscriberCount()).toBe(1);
      expect(isSharedTickTimerActive()).toBe(true);

      act(() => {
        r2.unmount();
      });
      expect(getSharedTickSubscriberCount()).toBe(0);
      expect(isSharedTickTimerActive()).toBe(false);
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('safeStorage', () => {
    it('reads, writes, parses JSON, and removes keys safely', () => {
      expect(safeStorage.setItem('k1', 'v1')).toBe(true);
      expect(safeStorage.getItem('k1')).toBe('v1');
      expect(safeStorage.setJson('k2', { ok: true, count: 3 })).toBe(true);
      expect(safeStorage.getJson('k2')).toEqual({ ok: true, count: 3 });
      expect(safeStorage.removeItem('k1')).toBe(true);
      expect(safeStorage.getItem('k1', 'fallback')).toBe('fallback');
    });

    it('returns fallbacks without throwing when localStorage throws', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });

      expect(safeStorage.setItem('x', 'y')).toBe(false);
      expect(safeStorage.getItem('x', 'def')).toBe('def');
      expect(safeStorage.getJson('x', { a: 1 })).toEqual({ a: 1 });
      expect(safeStorage.removeItem('x')).toBe(false);
    });
  });

  describe('loadingService', () => {
    it('notifies subscribers on show/hide/set and cleans up on unsubscribe', () => {
      const listener = vi.fn();
      const unsubscribe = loadingService.subscribe(listener);

      loadingService.show();
      expect(loadingService.isVisible()).toBe(true);
      expect(listener).toHaveBeenLastCalledWith(true);

      loadingService.hide();
      expect(loadingService.isVisible()).toBe(false);
      expect(listener).toHaveBeenLastCalledWith(false);

      unsubscribe();
      loadingService.set(true);
      expect(listener).toHaveBeenCalledTimes(2);
      loadingService.hide();
    });
  });

  describe('pwaNotificationService cooldown pruning', () => {
    it('prunes expired miklens_notif_sent_* keys and preserves active & unrelated keys', () => {
      const now = Date.now();
      localStorage.setItem('miklens_notif_sent_old1', String(now - 25 * 60 * 60 * 1000));
      localStorage.setItem('miklens_notif_sent_bad', 'not-a-number');
      localStorage.setItem('miklens_notif_sent_fresh', String(now - 60 * 1000));
      localStorage.setItem('unrelated_key', 'keep-me');

      const pruned = pruneExpiredNotificationCooldowns(24 * 60 * 60 * 1000);
      expect(pruned).toBe(2);
      expect(localStorage.getItem('miklens_notif_sent_old1')).toBeNull();
      expect(localStorage.getItem('miklens_notif_sent_bad')).toBeNull();
      expect(localStorage.getItem('miklens_notif_sent_fresh')).not.toBeNull();
      expect(localStorage.getItem('unrelated_key')).toBe('keep-me');
    });
  });
});
