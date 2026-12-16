// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { subscribeNetworkStatus, subscribeAppResume } from '../utils/nativeCapabilities.js';

describe('Capacitor Network & App Lifecycle Bridges (Item 3)', () => {
  afterEach(() => {
    delete window.Capacitor;
    vi.restoreAllMocks();
  });

  it('subscribeNetworkStatus falls back to browser online/offline events on web/PWA and cleans up', () => {
    const events = [];
    const unsub = subscribeNetworkStatus((status) => events.push(status));

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    window.dispatchEvent(new Event('offline'));
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    window.dispatchEvent(new Event('online'));

    expect(events.length).toBe(2);
    expect(events[0].connected).toBe(false);
    expect(events[1].connected).toBe(true);

    unsub();
    window.dispatchEvent(new Event('offline'));
    expect(events.length).toBe(2);
  });

  it('subscribeAppResume fires on document visibilitychange -> visible and cleans up', () => {
    const onResume = vi.fn();
    const unsub = subscribeAppResume(onResume);

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onResume).not.toHaveBeenCalled();

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onResume).toHaveBeenCalledTimes(1);

    unsub();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onResume).toHaveBeenCalledTimes(1);
  });
});
