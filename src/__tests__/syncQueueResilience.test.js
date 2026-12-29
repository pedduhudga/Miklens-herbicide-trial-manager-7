import { describe, it, expect, vi } from 'vitest';
import { sanitizePersistentSyncQueue, rehydratePersistentSyncQueue } from '../services/offlineStorage.js';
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

      const updateAppState = vi.fn((patch) => Object.assign(state, patch));
      await processSyncQueue(() => state, updateAppState, vi.fn(), vi.fn());

      // The already-synced item should be removed, leaving only transient in-memory upload marker if any
      const remainingPersistent = sanitizePersistentSyncQueue(state.syncQueue);
      expect(remainingPersistent).toHaveLength(0);
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: originalOnline });
    }
  });
});
