// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  initGoogleDrive,
  signInGoogle,
  signOutGoogle,
  isSignedInGoogle,
  backupToGoogleDrive,
} from '../services/cloudBackup.js';

describe('cloudBackup.js — Google Identity Services (GIS) migration', () => {
  let tokenClientConfig;
  let requestAccessTokenMock;
  let revokeMock;
  let fetchMock;

  beforeEach(async () => {
    tokenClientConfig = null;
    requestAccessTokenMock = vi.fn();
    revokeMock = vi.fn((token, cb) => cb && cb());
    fetchMock = vi.fn();

    globalThis.fetch = fetchMock;
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((cfg) => {
            tokenClientConfig = cfg;
            return { requestAccessToken: requestAccessTokenMock };
          }),
          revoke: revokeMock,
        },
      },
    };

    await signOutGoogle();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.google;
  });

  it('initializes GIS token client and signs in cleanly', async () => {
    await initGoogleDrive('test-client-id-1');
    expect(window.google.accounts.oauth2.initTokenClient).toHaveBeenCalledWith(
      expect.objectContaining({
        client_id: 'test-client-id-1',
        scope: 'https://www.googleapis.com/auth/drive.file',
      })
    );

    requestAccessTokenMock.mockImplementationOnce(() => {
      tokenClientConfig.callback({ access_token: 'gis_tok_123', expires_in: 3600 });
    });

    const authRes = await signInGoogle();
    expect(authRes.accessToken).toBe('gis_tok_123');
    expect(isSignedInGoogle()).toBe(true);
  });

  it('rejects signInGoogle cleanly on error_callback (popup closed/blocked) and resp.error', async () => {
    await initGoogleDrive('test-client-id-2');

    requestAccessTokenMock.mockImplementationOnce(() => {
      tokenClientConfig.error_callback({ type: 'popup_closed', message: 'Popup closed by user' });
    });
    await expect(signInGoogle()).rejects.toThrow('Popup closed by user');
    expect(isSignedInGoogle()).toBe(false);

    requestAccessTokenMock.mockImplementationOnce(() => {
      tokenClientConfig.callback({ error: 'access_denied', error_description: 'User denied access' });
    });
    await expect(signInGoogle()).rejects.toThrow('User denied access');
    expect(isSignedInGoogle()).toBe(false);
  });

  it('treats expired GIS token as signed out in isSignedInGoogle()', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await initGoogleDrive('test-client-id-3');

    requestAccessTokenMock.mockImplementationOnce(() => {
      tokenClientConfig.callback({ access_token: 'gis_short_tok', expires_in: 120 });
    });
    await signInGoogle();
    expect(isSignedInGoogle()).toBe(true);

    // Advance past (120 - 60)s = 60_000ms buffer
    nowSpy.mockReturnValue(1_000_000 + 61_000);
    expect(isSignedInGoogle()).toBe(false);
  });

  it('revokes token on signOutGoogle and sends Bearer header in backupToGoogleDrive', async () => {
    await initGoogleDrive('test-client-id-4');
    requestAccessTokenMock.mockImplementationOnce(() => {
      tokenClientConfig.callback({ access_token: 'gis_upload_tok', expires_in: 3600 });
    });
    await signInGoogle();

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ id: 'drive_file_1', name: 'backup.json' }),
    });

    const uploaded = await backupToGoogleDrive({ trials: [] }, 'backup.json');
    expect(uploaded.id).toBe('drive_file_1');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
      expect.objectContaining({
        method: 'POST',
        headers: { Authorization: 'Bearer gis_upload_tok' },
      })
    );

    await signOutGoogle();
    expect(revokeMock).toHaveBeenCalledWith('gis_upload_tok', expect.any(Function));
    expect(isSignedInGoogle()).toBe(false);
  });
});
