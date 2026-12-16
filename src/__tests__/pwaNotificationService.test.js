// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  sendPwaNotification,
  registerBackgroundReminderSync,
  scheduleNativeReminderNotifications,
} from '../services/pwaNotificationService.js';
import fs from 'node:fs';
import path from 'node:path';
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

  it('registers check-reminders periodicSync when Notification permission is granted', async () => {
    delete window.Capacitor;
    globalThis.Notification = function Notification() {};
    globalThis.Notification.permission = 'granted';
    window.Notification = globalThis.Notification;

    const registerMock = vi.fn().mockResolvedValue(undefined);
    const ok = await registerBackgroundReminderSync({
      periodicSync: { register: registerMock },
    });

    expect(ok).toBe(true);
    expect(registerMock).toHaveBeenCalledWith('check-reminders', {
      minInterval: 60 * 60 * 1000,
    });
  });

  it('schedules future native LocalNotifications for upcoming DAA & photo reminders', async () => {
    const cancelMock = vi.fn().mockResolvedValue(undefined);
    const scheduleMock = vi.fn().mockResolvedValue(undefined);
    window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          checkPermissions: vi.fn().mockResolvedValue({ display: 'granted' }),
          cancel: cancelMock,
          schedule: scheduleMock,
        },
      },
    };

    const yesterday = new Date(Date.now() - 86400000).toISOString();
    const count = await scheduleNativeReminderNotifications([
      {
        ID: 'trial-1',
        FormulationName: 'Test Herbicide',
        Category: 'herbicide',
        Date: yesterday,
        EfficacyDataJSON: '[]',
        WeedPhotosJSON: '[]',
      },
    ]);

    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(scheduleMock).toHaveBeenCalledTimes(1);
    expect(count).toBeGreaterThanOrEqual(2);
    const scheduled = scheduleMock.mock.calls[0][0].notifications;
    expect(scheduled[0].schedule.at).toBeInstanceOf(Date);
    expect(scheduled[0].schedule.allowWhileIdle).toBe(true);
  });

  it('wires background check-reminders periodicsync handler in public/sw.js', () => {
    const sw = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
    expect(sw).toContain("event.tag === 'check-reminders'");
    expect(sw).toContain('checkAndNotifyRemindersInBackground');
  });
});
