// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { sendPwaNotification } from '../services/pwaNotificationService.js';
import { toastService } from '../services/toastService.js';

describe('pwaNotificationService — Capacitor & in-app toast fallback', () => {
  const originalNotification = globalThis.Notification;
  const originalCapacitor = window.Capacitor;

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (originalNotification === undefined) {
      delete globalThis.Notification;
      delete window.Notification;
    } else {
      globalThis.Notification = originalNotification;
      window.Notification = originalNotification;
    }
    if (originalCapacitor === undefined) {
      delete window.Capacitor;
    } else {
      window.Capacitor = originalCapacitor;
    }
  });

  it('uses Capacitor LocalNotifications.schedule when running in native Capacitor and respects cooldown', async () => {
    const scheduleMock = vi.fn().mockResolvedValue({});
    window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          checkPermissions: vi.fn().mockResolvedValue({ display: 'granted' }),
          schedule: scheduleMock,
        },
      },
    };

    const first = await sendPwaNotification({
      title: 'Smart Alert',
      body: '2 photos pending analysis',
      tag: 'cap-test-alert',
    });
    expect(first).toBe(true);
    expect(scheduleMock).toHaveBeenCalledTimes(1);
    expect(scheduleMock).toHaveBeenCalledWith(
      expect.objectContaining({
        notifications: [
          expect.objectContaining({
            title: 'Smart Alert',
            body: '2 photos pending analysis',
          }),
        ],
      })
    );

    // Cooldown suppresses immediate repeat
    const second = await sendPwaNotification({
      title: 'Smart Alert',
      body: '2 photos pending analysis',
      tag: 'cap-test-alert',
    });
    expect(second).toBe(false);
    expect(scheduleMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to toastService when Notification API is unavailable', async () => {
    delete globalThis.Notification;
    delete window.Notification;
    delete window.Capacitor;

    const showSpy = vi.spyOn(toastService, 'show');
    const sent = await sendPwaNotification({
      title: 'Offline Alert',
      body: 'Sync paused while offline',
      tag: 'toast-fallback-alert',
    });

    expect(sent).toBe(true);
    expect(showSpy).toHaveBeenCalledWith(
      'Offline Alert: Sync paused while offline',
      'warning',
      expect.objectContaining({ duration: 6000 })
    );
  });

  it('respects explicit browser Notification denial and does not trigger toast fallback', async () => {
    delete window.Capacitor;
    globalThis.Notification = function Notification() {};
    globalThis.Notification.permission = 'denied';
    window.Notification = globalThis.Notification;

    const showSpy = vi.spyOn(toastService, 'show');
    const sent = await sendPwaNotification({
      title: 'Blocked Alert',
      body: 'Should not show',
      tag: 'denied-browser-alert',
    });

    expect(sent).toBe(false);
    expect(showSpy).not.toHaveBeenCalled();
  });
});
