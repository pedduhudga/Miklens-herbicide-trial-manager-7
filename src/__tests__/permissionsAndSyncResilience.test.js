import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  getUserIdentifiers,
  isPermissionError,
  isRecordOwnedByUser,
  hasSharedEditAccess,
  canUserEditRecord,
  enqueuePendingTrialPatch,
  mergeTrialsWithPendingSync,
} from '../utils/permissions.js';
import * as dataLayer from '../services/dataLayer.js';

const { mockApiCall } = vi.hoisted(() => ({
  mockApiCall: vi.fn(),
}));

vi.mock('../services/db.js', () => ({
  apiCall: mockApiCall,
}));

const { mockFbCatUpdateTrial, mockFbCatAddTrial } = vi.hoisted(() => ({
  mockFbCatUpdateTrial: vi.fn().mockResolvedValue({ success: true, ID: 't1' }),
  mockFbCatAddTrial: vi.fn().mockResolvedValue({ success: true, ID: 't-new' }),
}));

vi.mock('../services/firebaseDB.js', () => ({
  fbCatUpdateTrial: mockFbCatUpdateTrial,
  fbCatAddTrial: mockFbCatAddTrial,
  fbGetAllData: vi.fn().mockResolvedValue({ trials: [], projects: [], formulations: [] }),
  fbCatGetTrials: vi.fn().mockResolvedValue([]),
  fbCatGetProjects: vi.fn().mockResolvedValue([]),
  fbCatGetFormulations: vi.fn().mockResolvedValue([]),
  fbCatGetIngredients: vi.fn().mockResolvedValue([]),
}));

vi.mock('../services/sheetMirror.js', () => ({
  mirrorWrite: vi.fn(),
}));

vi.mock('../services/firebaseAuth.js', () => ({
  fbGetAllUsers: vi.fn().mockResolvedValue([]),
  fbUpdateUserProfile: vi.fn().mockResolvedValue({ success: true }),
}));

describe('Non-admin permissions, project sharing inheritance & sync resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const nonAdminUser = {
    uid: 'uid-scientist-1',
    ID: 'uid-scientist-1',
    Username: 'field.scientist@miklens.com',
    Role: 'User',
    previousUids: ['old-uid-99'],
  };

  const viewerUser = {
    uid: 'uid-viewer-1',
    Role: 'Viewer',
  };

  describe('Ownership & SharedWithEdit helpers', () => {
    it('recognizes active UID, Username, previousUids, and unclaimed legacy records', () => {
      expect(getUserIdentifiers(nonAdminUser).identifiers).toContain('uid-scientist-1');
      expect(getUserIdentifiers(nonAdminUser).identifiers).toContain('old-uid-99');

      expect(isRecordOwnedByUser({ ID: 't1', CreatedBy: 'uid-scientist-1' }, nonAdminUser)).toBe(true);
      expect(isRecordOwnedByUser({ ID: 't2', CreatedBy: 'old-uid-99' }, nonAdminUser)).toBe(true);
      expect(isRecordOwnedByUser({ ID: 't3', CreatedBy: 'field.scientist@miklens.com' }, nonAdminUser)).toBe(true);
      expect(isRecordOwnedByUser({ ID: 't4', CreatedBy: '' }, nonAdminUser)).toBe(true);
      expect(isRecordOwnedByUser({ ID: 't5', CreatedBy: 'someone-else' }, nonAdminUser)).toBe(false);
    });

    it('grants edit rights via record SharedWithEdit or parent project SharedWithEdit, but blocks View-only and Viewers', () => {
      const otherTrial = { ID: 't1', CreatedBy: 'admin-uid', ProjectID: 'p1', SharedWith: ['uid-scientist-1'] };
      const sharedProjWithEdit = { ID: 'p1', CreatedBy: 'admin-uid', SharedWith: ['uid-scientist-1'], SharedWithEdit: ['uid-scientist-1'] };
      const sharedProjViewOnly = { ID: 'p1', CreatedBy: 'admin-uid', SharedWith: ['uid-scientist-1'], SharedWithEdit: [] };

      expect(hasSharedEditAccess(otherTrial, nonAdminUser, { project: sharedProjWithEdit })).toBe(true);
      expect(canUserEditRecord(otherTrial, nonAdminUser, { project: sharedProjWithEdit })).toBe(true);

      expect(hasSharedEditAccess(otherTrial, nonAdminUser, { project: sharedProjViewOnly })).toBe(false);
      expect(canUserEditRecord(otherTrial, nonAdminUser, { project: sharedProjViewOnly })).toBe(false);

      // Viewers can never edit even if listed
      expect(canUserEditRecord({ ...otherTrial, SharedWithEdit: ['uid-viewer-1'] }, viewerUser)).toBe(false);
    });

    it('detects Firestore & DataLayer permission errors reliably', () => {
      expect(isPermissionError({ code: 'permission-denied', message: 'Missing or insufficient permissions.' })).toBe(true);
      expect(isPermissionError(new Error('Permission Denied: You cannot modify another user\'s trial.'))).toBe(true);
      expect(isPermissionError(new Error('Network request timed out'))).toBe(false);
    });
  });

  describe('DataLayer updateTrial ownership reclamation & project sharing', () => {
    it('stamps Category, forwards _docId, and reclaims CreatedBy when non-admin updates an unclaimed or previousUid trial', async () => {
      const getAppState = () => ({
        activeCategory: 'herbicide',
        settings: { firebaseEnabled: true, sheetMirrorEnabled: false },
        auth: { uid: 'uid-scientist-1', user: nonAdminUser },
        trials: [{ ID: 't-legacy', _docId: 'fs-doc-999', CreatedBy: 'old-uid-99', Category: 'herbicide' }],
        projects: [],
      });

      await dataLayer.updateTrial({ ID: 't-legacy', IsLive: false }, getAppState);

      expect(mockFbCatUpdateTrial).toHaveBeenCalledTimes(1);
      const [, payload] = mockFbCatUpdateTrial.mock.calls[0];
      expect(payload._docId).toBe('fs-doc-999');
      expect(payload.Category).toBe('herbicide');
      expect(payload.CreatedBy).toBe('uid-scientist-1');
      expect(payload.UpdatedBy).toBe('uid-scientist-1');
      expect(payload.IsLive).toBe(false);
    });

    it('allows updateTrial when non-admin has SharedWithEdit on the parent project', async () => {
      const getAppState = () => ({
        activeCategory: 'nutrition',
        settings: { firebaseEnabled: true, sheetMirrorEnabled: false },
        auth: { uid: 'uid-scientist-1', user: nonAdminUser },
        trials: [{ ID: 't-shared', CreatedBy: 'admin-uid', ProjectID: 'p-shared', Category: 'nutrition' }],
        projects: [{ ID: 'p-shared', CreatedBy: 'admin-uid', SharedWith: ['uid-scientist-1'], SharedWithEdit: ['uid-scientist-1'] }],
      });

      await expect(
        dataLayer.updateTrial({ ID: 't-shared', EfficacyDataJSON: '[]' }, getAppState)
      ).resolves.toBeDefined();
      expect(mockFbCatUpdateTrial).toHaveBeenCalledWith(
        'nutrition',
        expect.objectContaining({ ID: 't-shared', Category: 'nutrition', UpdatedBy: 'uid-scientist-1' })
      );
    });

    it('rejects updateTrial when non-admin only has view access on trial and project', async () => {
      const getAppState = () => ({
        activeCategory: 'herbicide',
        settings: { firebaseEnabled: true, sheetMirrorEnabled: false },
        auth: { uid: 'uid-scientist-1', user: nonAdminUser },
        trials: [{ ID: 't-view', CreatedBy: 'admin-uid', ProjectID: 'p-view', Category: 'herbicide', SharedWith: ['uid-scientist-1'] }],
        projects: [{ ID: 'p-view', CreatedBy: 'admin-uid', SharedWith: ['uid-scientist-1'], SharedWithEdit: [] }],
      });

      await expect(
        dataLayer.updateTrial({ ID: 't-view', IsLive: false }, getAppState)
      ).rejects.toThrow('Permission Denied');
    });

    it('inherits parent project SharedWith and SharedWithEdit when addTrial creates a trial inside a shared project', async () => {
      const getAppState = () => ({
        activeCategory: 'herbicide',
        settings: { firebaseEnabled: true, sheetMirrorEnabled: false },
        auth: { uid: 'uid-scientist-1', user: nonAdminUser },
        trials: [],
        projects: [{
          ID: 'p-collab',
          CreatedBy: 'admin-uid',
          SharedWith: ['uid-scientist-1', 'uid-colleague-2'],
          SharedWithEdit: ['uid-scientist-1'],
        }],
      });

      await dataLayer.addTrial({ ID: 't-new', ProjectID: 'p-collab', FormulationName: 'Plot A' }, getAppState);

      const [, writtenData] = mockFbCatAddTrial.mock.calls[0];
      expect(writtenData.SharedWith).toEqual(expect.arrayContaining(['uid-scientist-1', 'uid-colleague-2', 'admin-uid']));
      expect(writtenData.SharedWithEdit).toEqual(expect.arrayContaining(['uid-scientist-1', 'admin-uid']));
    });
  });

  describe('Offline queue preservation & refresh merge', () => {
    it('queues and coalesces failed updateTrial patches and preserves unsynced photos/observations across cloud refresh', () => {
      let state = {
        trials: [{
          ID: 't-1',
          IsLive: true,
          PhotoURLs: JSON.stringify([{ url: 'https://drive/p1.jpg', date: '2026-12-09' }]),
          EfficacyDataJSON: JSON.stringify([{ date: '2026-12-09', daa: 1, weedControl: 75 }]),
        }],
        syncQueue: [],
      };
      const getAppState = () => state;
      const updateState = (patch) => { state = { ...state, ...patch }; };
      const saveOffline = vi.fn().mockResolvedValue(undefined);

      enqueuePendingTrialPatch(
        { ID: 't-1', PhotoURLs: JSON.stringify([{ url: 'https://drive/p1.jpg' }, { url: 'https://drive/p2-new.jpg', date: '2026-12-10' }]) },
        { getAppState, updateState, saveSyncQueueOffline: saveOffline }
      );
      enqueuePendingTrialPatch(
        { ID: 't-1', EfficacyDataJSON: JSON.stringify([{ date: '2026-12-09', daa: 1, weedControl: 75 }, { date: '2026-12-10', daa: 2, weedControl: 85 }]) },
        { getAppState, updateState, saveSyncQueueOffline: saveOffline }
      );

      expect(state.syncQueue).toHaveLength(1);
      expect(saveOffline).toHaveBeenCalledTimes(2);

      // Update local state with new photo + observation
      state.trials[0].PhotoURLs = state.syncQueue[0].payload.PhotoURLs;
      state.trials[0].EfficacyDataJSON = state.syncQueue[0].payload.EfficacyDataJSON;

      // Simulate pull-to-refresh receiving stale Firestore snapshot missing both p2-new.jpg and day-2 obs
      const staleRemoteTrials = [{
        ID: 't-1',
        IsLive: true,
        PhotoURLs: JSON.stringify([{ url: 'https://drive/p1.jpg', date: '2026-12-09' }]),
        EfficacyDataJSON: JSON.stringify([{ date: '2026-12-09', daa: 1, weedControl: 75 }]),
      }];

      const merged = mergeTrialsWithPendingSync(staleRemoteTrials, state.trials, state.syncQueue);
      const mergedPhotos = JSON.parse(merged[0].PhotoURLs);
      const mergedObs = JSON.parse(merged[0].EfficacyDataJSON);

      expect(mergedPhotos.map(p => p.url)).toContain('https://drive/p2-new.jpg');
      expect(mergedObs.map(o => o.daa)).toContain(2);
    });

    it('dequeues non-retryable Access Denied errors in SheetMirror without blocking subsequent items', async () => {
      const sheetMirror = await vi.importActual('../services/sheetMirror.js');
      vi.stubGlobal('navigator', { onLine: true });
      try {
        sheetMirror.clearMirrorQueue();
        const getAppState = () => ({
          settings: { sheetMirrorEnabled: true, scriptUrl: 'https://script.google.com/macros/s/test/exec' },
        });

        mockApiCall
          .mockResolvedValueOnce({ _errType: 'server', message: 'Access Denied.' })
          .mockResolvedValueOnce({ success: true });

        sheetMirror.mirrorWrite('updateTrialRecord', { ID: 't-denied' }, getAppState);
        sheetMirror.mirrorWrite('updateTrialRecord', { ID: 't-ok' }, getAppState);
        await sheetMirror.flushMirrorQueue(getAppState);

        expect(mockApiCall).toHaveBeenCalledTimes(2);
        expect(sheetMirror.getMirrorQueueLength()).toBe(0);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});
