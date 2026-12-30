import { describe, it, expect, vi } from 'vitest';
import { sanitizePersistentSyncQueue, rehydratePersistentSyncQueue, stripQueueForLocalStorage } from '../services/offlineStorage.js';
import { mergeTrialsWithPendingSync } from '../utils/permissions.js';
import * as dbModule from '../services/db.js';
import * as dataLayerModule from '../services/dataLayer.js';
import { processSyncQueue } from '../services/sync.js';

describe('Sync queue persistence and stale Pending Sync prevention', () => {
  it('strips transient online_* placeholders, completed items, cancelled items, and duplicates', () => {
    const queue = [
      { id: 'online_123', isTransientUpload: true, action: 'Upload Photo for F-27', status: 'uploading', trialId: 'F-27' },
      { id: 'online_456', status: 'uploading', trialId: 'F-26' },
      { id: 'sync_1', status: 'completed', trialId: 'F-25' },
      { id: 'sync_2', cancelRequested: true, status: 'pending', trialId: 'F-24' },
      { id: 'sync_3', status: 'pending', trialId: 'F-27', photo: { tempId: 't1', fileName: 'a.jpg' } },
      { id: 'sync_3', status: 'pending', trialId: 'F-27', photo: { tempId: 't1', fileName: 'a.jpg' } },
    ];

    const sanitized = sanitizePersistentSyncQueue(queue);
    expect(sanitized).toHaveLength(1);
    expect(sanitized[0].id).toBe('sync_3');
  });

  it('resets interrupted uploading items back to pending and strips stray Upload Photo RPC action on rehydration', () => {
    const loaded = [
      { id: 'sync_99', status: 'uploading', action: 'Upload Photo for F-27', trialId: 'F-27', photo: { tempId: 't99' } },
      { id: 'sync_100', trialId: 'F-28', action: 'updateTrialRecord', payload: { ID: 'F-28' } },
    ];

    const rehydrated = rehydratePersistentSyncQueue(loaded);
    expect(rehydrated).toHaveLength(2);
    expect(rehydrated[0].status).toBe('pending');
    expect(rehydrated[0].action).toBeUndefined();
    expect(rehydrated[1].status).toBe('pending');
    expect(rehydrated[1].action).toBe('updateTrialRecord');
  });

  it('clears already-synced photo items from syncQueue without leaving F-27 Pending Sync stuck', async () => {
    const originalOnline = navigator.onLine;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });

    try {
      const state = {
        settings: { firebaseEnabled: true, folderId: 'folder-1' },
        projects: [],
        trials: [
          {
            ID: 'F-27',
            FormulationName: 'F-27',
            PhotoURLs: JSON.stringify([
              { url: 'https://drive.google.com/uc?id=abc123', driveId: 'abc123', date: '2026-12-29', label: 'Baseline' }
            ]),
          },
        ],
        syncQueue: [
          {
            id: 'online_tmp1',
            isTransientUpload: true,
            status: 'uploading',
            action: 'Upload Photo for F-27',
            trialId: 'F-27',
          },
          {
            id: 'sync_tmp1',
            type: 'general_upload',
            status: 'pending',
            trialId: 'F-27',
            photo: {
              tempId: 'tmp1',
              date: '2026-12-29',
              label: 'Baseline',
              fileName: 'f27.jpg',
            },
          },
        ],
      };

      // Advance past SYNC_MIN_INTERVAL (500ms) after the previous test
      await new Promise((r) => setTimeout(r, 550));
      const updateAppState = vi.fn((patch) => Object.assign(state, patch));
      await processSyncQueue(() => state, updateAppState, vi.fn(), vi.fn());

      // The already-synced metadata-only item should be removed, leaving only transient in-memory upload marker if any
      const remainingPersistent = sanitizePersistentSyncQueue(state.syncQueue);
      expect(remainingPersistent).toHaveLength(0);
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: originalOnline });
    }
  });

  it('never drops multi-shot same-day same-label photos carrying real fileData and preserves both links', async () => {
    const originalOnline = navigator.onLine;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });

    let uploadCounter = 0;
    const apiSpy = vi.spyOn(dbModule, 'apiCall').mockImplementation(async (action, payload) => {
      if (action === 'uploadPhoto') {
        uploadCounter += 1;
        return {
          id: `drive_id_${uploadCounter}`,
          url: `https://drive.google.com/uc?id=drive_id_${uploadCounter}`,
        };
      }
      return { success: true };
    });
    const updateTrialSpy = vi.spyOn(dataLayerModule, 'updateTrial').mockResolvedValue({ success: true });

    try {
      const fakeDataUrl1 = 'data:image/jpeg;base64,' + 'A'.repeat(200);
      const fakeDataUrl2 = 'data:image/jpeg;base64,' + 'B'.repeat(200);
      const state = {
        settings: { firebaseEnabled: true, folderId: 'folder-1', autoAnalyzePhotos: false },
        projects: [],
        trials: [
          {
            ID: 'T-MULTI-1',
            FormulationName: 'Multi Test',
            Date: '2026-12-29',
            // Existing uploaded photo on the SAME day with SAME generic label 'Field Observation'
            PhotoURLs: JSON.stringify([
              {
                url: 'https://drive.google.com/uc?id=existing_0',
                driveId: 'existing_0',
                date: '2026-12-29',
                label: 'Field Observation',
                fileName: 'photo_existing_0.jpg',
              },
            ]),
          },
        ],
        syncQueue: [
          {
            id: 'sync_local_1',
            type: 'general_upload',
            status: 'pending',
            trialId: 'T-MULTI-1',
            photo: {
              tempId: 'local_1',
              fileName: 'photo_T-MULTI-1_shot1.jpg',
              fileData: fakeDataUrl1,
              mimeType: 'image/jpeg',
              date: '2026-12-29',
              label: 'Field Observation',
              tag: 'R1C1 - Whole Canopy',
            },
          },
          {
            id: 'sync_local_2',
            type: 'general_upload',
            status: 'pending',
            trialId: 'T-MULTI-1',
            photo: {
              tempId: 'local_2',
              fileName: 'photo_T-MULTI-1_shot2.jpg',
              fileData: fakeDataUrl2,
              mimeType: 'image/jpeg',
              date: '2026-12-29',
              label: 'Field Observation',
              tag: 'R1C2 - Whole Canopy',
            },
          },
        ],
      };

      // Advance past SYNC_MIN_INTERVAL (500ms) after the previous test
      await new Promise((r) => setTimeout(r, 550));
      const updateAppState = vi.fn((patch) => Object.assign(state, patch));
      await processSyncQueue(() => state, updateAppState, vi.fn(), vi.fn());

      expect(uploadCounter).toBe(2);
      const savedPhotos = JSON.parse(state.trials[0].PhotoURLs);
      expect(savedPhotos).toHaveLength(3);
      expect(savedPhotos.map((p) => p.driveId)).toEqual(['existing_0', 'drive_id_1', 'drive_id_2']);
      expect(savedPhotos[1].tag).toBe('R1C1 - Whole Canopy');
      expect(savedPhotos[2].tag).toBe('R1C2 - Whole Canopy');
      expect(state.syncQueue).toHaveLength(0);
    } finally {
      apiSpy.mockRestore();
      updateTrialSpy.mockRestore();
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: originalOnline });
    }
  });

  it('strips base64 fileData when mirroring syncQueue to localStorage', () => {
    const queue = [
      {
        id: 'sync_big_1',
        type: 'general_upload',
        status: 'pending',
        photo: {
          tempId: 'tmp_big',
          fileName: 'big.jpg',
          fileData: 'data:image/jpeg;base64,' + 'Z'.repeat(500),
        },
      },
      {
        id: 'online_skip',
        isTransientUpload: true,
        status: 'uploading',
      },
    ];
    const stripped = stripQueueForLocalStorage(queue);
    expect(stripped).toHaveLength(1);
    expect(stripped[0].photo.fileData).toBeUndefined();
    expect(stripped[0].photo.hasIndexedDBFile).toBe(true);
  });

  it('preserves unsynced local-photo-id and fileData photos across cloud trial refreshes', () => {
    const remoteTrials = [
      {
        ID: 'T-1',
        PhotoURLs: JSON.stringify([{ driveId: 'cloud_1', url: 'https://drive.google.com/uc?id=cloud_1' }]),
        WeedPhotosJSON: JSON.stringify([]),
      },
    ];
    const localTrials = [
      {
        ID: 'T-1',
        PhotoURLs: JSON.stringify([
          { driveId: 'cloud_1', url: 'https://drive.google.com/uc?id=cloud_1' },
          { tempId: 'local_p1', fileName: 'p1.jpg', fileData: 'local-photo-id:T-1_local_p1' },
        ]),
        WeedPhotosJSON: JSON.stringify([
          { tempId: 'local_w1', fileName: 'w1.jpg', fileData: 'data:image/jpeg;base64,ABC' },
        ]),
      },
    ];
    const merged = mergeTrialsWithPendingSync(remoteTrials, localTrials, []);
    expect(JSON.parse(merged[0].PhotoURLs)).toHaveLength(2);
    expect(JSON.parse(merged[0].WeedPhotosJSON)).toHaveLength(1);
  });
});
