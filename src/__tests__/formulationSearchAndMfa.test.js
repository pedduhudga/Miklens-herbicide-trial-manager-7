// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../services/firebase.js', () => ({
  isFirebaseReady: () => false,
  getFirebaseDB: () => null,
  getFirebaseAuth: () => ({ currentUser: null }),
}));

describe('Mobile 2FA Trust Cache & Formulation Search', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.resetModules();
  });

  it('persists trusted device locally in trustDeviceInMfa before remote save resolves', async () => {
    const { trustDeviceInMfa, getMfaTrustCache, isDeviceTrusted } = await import('../services/mfaService.js');
    const device = { deviceId: 'dev_mobile_5g', label: 'Android 5G', browser: 'Chrome', os: 'Android' };

    // Expect fsSaveMfaConfig to reject because Firebase is not ready in unit test,
    // yet local cache should already be populated beforehand.
    await expect(
      trustDeviceInMfa({ trustedDevices: [] }, device, 15, 'user_123')
    ).rejects.toThrow();

    const cached = getMfaTrustCache('user_123');
    expect(cached).not.toBeNull();
    expect(isDeviceTrusted(cached, 'dev_mobile_5g')).toBe(true);
  });
});
