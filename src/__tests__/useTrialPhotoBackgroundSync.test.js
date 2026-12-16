// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  useTrialPhotoBackgroundSync,
  computeNextBackoffMs,
  BASE_PHOTO_SYNC_INTERVAL_MS,
  MAX_PHOTO_SYNC_BACKOFF_MS,
} from '../hooks/useTrialPhotoBackgroundSync.js';

describe('useTrialPhotoBackgroundSync (Item 2)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.body.classList.remove('camera-active');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('computes exponential backoff capped at 10 minutes', () => {
    expect(computeNextBackoffMs(0)).toBe(BASE_PHOTO_SYNC_INTERVAL_MS);
    expect(computeNextBackoffMs(1)).toBe(120000);
    expect(computeNextBackoffMs(2)).toBe(240000);
    expect(computeNextBackoffMs(3)).toBe(480000);
    expect(computeNextBackoffMs(4)).toBe(MAX_PHOTO_SYNC_BACKOFF_MS);
    expect(computeNextBackoffMs(10)).toBe(MAX_PHOTO_SYNC_BACKOFF_MS);
  });

  it('backs off exponentially when offline and resets immediately on online event', async () => {
    const reconcile = vi.fn();
    const healer = vi.fn(async () => ({ completed: 1, failed: 0 }));
    const findCandidates = vi.fn(() => [{ trial: { ID: 't1' }, photo: {} }]);

    function Harness() {
      const runAutoPhotoHealerRef = React.useRef(healer);
      const isAutoHealingRef = React.useRef(false);
      const autoHealRetryCountRef = React.useRef(0);
      const autoHealRetryTimerRef = React.useRef(null);
      useTrialPhotoBackgroundSync({
        findPhotosNeedingObservation: findCandidates,
        runAutoPhotoHealerRef,
        reconcileUnuploadedPhotos: reconcile,
        isAutoHealingRef,
        autoHealRetryCountRef,
        autoHealRetryTimerRef,
      });
      return null;
    }

    const container = document.createElement('div');
    const root = createRoot(container);

    // Go offline before mount
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    act(() => {
      root.render(React.createElement(Harness));
    });

    // Initial 2000ms timer skipped because offline
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(reconcile).toHaveBeenCalledTimes(0);

    // First 60s cycle fails offline -> backoff 120s
    await act(async () => {
      vi.advanceTimersByTime(60000);
    });
    expect(reconcile).toHaveBeenCalledTimes(0);

    // Restore online -> triggers immediate reset + sync after 1000ms
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      vi.advanceTimersByTime(1100);
    });

    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(healer).toHaveBeenCalledTimes(1);

    act(() => {
      root.unmount();
    });
  });

  it('skips cycles when camera-active and cleans up listeners/timers on unmount', async () => {
    const reconcile = vi.fn();
    const healer = vi.fn(async () => ({ completed: 0, failed: 0 }));
    const removeWindowSpy = vi.spyOn(window, 'removeEventListener');
    const removeDocSpy = vi.spyOn(document, 'removeEventListener');

    function Harness() {
      const runAutoPhotoHealerRef = React.useRef(healer);
      const isAutoHealingRef = React.useRef(false);
      const autoHealRetryCountRef = React.useRef(0);
      const autoHealRetryTimerRef = React.useRef(null);
      useTrialPhotoBackgroundSync({
        findPhotosNeedingObservation: () => [],
        runAutoPhotoHealerRef,
        reconcileUnuploadedPhotos: reconcile,
        isAutoHealingRef,
        autoHealRetryCountRef,
        autoHealRetryTimerRef,
      });
      return null;
    }

    document.body.classList.add('camera-active');
    const container = document.createElement('div');
    const root = createRoot(container);

    act(() => {
      root.render(React.createElement(Harness));
    });

    await act(async () => {
      vi.advanceTimersByTime(65000);
    });
    expect(reconcile).not.toHaveBeenCalled();

    act(() => {
      root.unmount();
    });

    expect(removeWindowSpy).toHaveBeenCalledWith('online', expect.any(Function));
    expect(removeDocSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function));

    // Dispatching online after unmount must not invoke reconcile
    document.body.classList.remove('camera-active');
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      vi.advanceTimersByTime(5000);
    });
    expect(reconcile).not.toHaveBeenCalled();
  });
});
