import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  runAutoDriveBackupIfDue,
  AUTO_BACKUP_FOLDER_NAME,
  AUTO_BACKUP_INTERVAL_MS,
  AUTO_BACKUP_STORAGE_KEYS,
  getAutoBackupStatus
} from '../services/cloudBackup.js';
import * as dbModule from '../services/db.js';

describe('Automatic 5-Day Google Drive Backup', () => {
  const store = new Map();

  beforeEach(() => {
    store.clear();
    vi.restoreAllMocks();
    if (typeof global.window === 'undefined') {
      global.window = { dispatchEvent: () => {} };
    }
    global.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear()
    };
  });

  const mockGetAppState = () => ({
    settings: {
      scriptUrl: 'https://script.google.com/macros/s/TEST_DEPLOY_ID/exec',
      sheetId: 'sheet-123',
      folderId: 'folder-abc'
    },
    trials: [{ ID: 'T1', FormulationName: 'Herbicide A' }],
    projects: [{ ID: 'P1', Name: 'Project Alpha' }],
    formulations: [{ ID: 'F1', Name: 'Herbicide A' }],
    ingredients: [{ ID: 'I1', Name: 'Active 1' }],
    blocks: [],
    organisations: [{ ID: 'O1', Name: 'Miklens' }],
    sprayLogs: []
  });

  it('triggers automatic complete app backup to Miklens_App_Backups when due and skips within 5 days', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({
        id: 'drive-file-1',
        url: 'https://drive.google.com/file/d/drive-file-1/view',
        name: 'miklens-auto-backup-full-2026-12-06_17-25.json',
        folderName: AUTO_BACKUP_FOLDER_NAME
      })
    });

    const first = await runAutoDriveBackupIfDue(mockGetAppState);
    expect(first.triggered).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [calledUrl, fetchOpts] = fetchSpy.mock.calls[0];
    expect(calledUrl).toContain('script.google.com');
    const body = JSON.parse(fetchOpts.body);
    expect(body.action).toBe('uploadPhoto');
    const payload = body.payload;
    expect(payload.mimeType).toBe('application/json');
    expect(payload.folderPath).toEqual([AUTO_BACKUP_FOLDER_NAME]);
    expect(payload.fileName).toMatch(/^miklens-auto-backup-full-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.json$/);

    // Decode Base64 payload to verify complete app data
    const decoded = JSON.parse(Buffer.from(payload.fileData, 'base64').toString('utf8'));
    expect(decoded.trials).toHaveLength(1);
    expect(decoded.projects).toHaveLength(1);
    expect(decoded.formulations).toHaveLength(1);
    expect(decoded.organisations).toHaveLength(1);
    expect(decoded.settings.scriptUrl).toContain('script.google.com');

    // Immediately calling again within 5 days should skip
    const second = await runAutoDriveBackupIfDue(mockGetAppState);
    expect(second.triggered).toBe(false);
    expect(second.reason).toBe('not_due');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Simulate 5+ days elapsed
    const sixDaysAgo = Date.now() - (AUTO_BACKUP_INTERVAL_MS + 60_000);
    localStorage.setItem(AUTO_BACKUP_STORAGE_KEYS.lastTs, String(sixDaysAgo));

    const third = await runAutoDriveBackupIfDue(mockGetAppState);
    expect(third.triggered).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(getAutoBackupStatus().history.length).toBe(2);

    // Simulate a fresh device/PWA (empty localStorage) where cloud settings already has recent timestamp
    store.clear();
    const freshDeviceState = () => ({
      ...mockGetAppState(),
      settings: {
        ...mockGetAppState().settings,
        lastAutoDriveBackupTs: Date.now() - 60_000
      }
    });
    const fourth = await runAutoDriveBackupIfDue(freshDeviceState);
    expect(fourth.triggered).toBe(false);
    expect(fourth.reason).toBe('not_due');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
