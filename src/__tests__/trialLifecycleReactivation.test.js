import { describe, it, expect } from 'vitest';
import {
  buildReactivationPatch,
  isTrialInactiveOrFinalized,
  getTrialLifecycleStatus,
  partitionTrialsByLifecycle,
} from '../utils/trialLifecycle.js';

describe('Trial reactivation & photo-upload auto-activation', () => {
  it('detects finalized, completed, and inactive trials', () => {
    expect(isTrialInactiveOrFinalized({ IsCompleted: true })).toBe(true);
    expect(isTrialInactiveOrFinalized({ ControlFinalized: true })).toBe(true);
    expect(isTrialInactiveOrFinalized({ AutoFinalized: true })).toBe(true);
    expect(isTrialInactiveOrFinalized({ IsLive: false })).toBe(true);
    expect(isTrialInactiveOrFinalized({ IsLive: 'false' })).toBe(true);
    expect(isTrialInactiveOrFinalized({ Status: 'Completed' })).toBe(true);
    expect(isTrialInactiveOrFinalized({ IsLive: true, IsCompleted: false, Status: 'Ongoing' })).toBe(false);
  });

  it('builds complete reactivation patches for manual and photo-triggered activation', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    const manualPatch = buildReactivationPatch({ manual: true, now });
    expect(manualPatch).toEqual({
      IsLive: true,
      IsCompleted: false,
      ControlFinalized: false,
      AutoFinalized: false,
      AutoFinalizedReason: '',
      AutoFinalizedAt: '',
      FinalizationDate: '',
      FinalControlDuration: '',
      Status: 'Ongoing',
      ReactivatedAt: '2026-12-09T12:00:00.000Z',
      ManuallyReactivated: true,
    });

    const photoPatch = buildReactivationPatch({ manual: false, now });
    expect(photoPatch.ManuallyReactivated).toBeUndefined();
    expect(photoPatch.IsLive).toBe(true);
    expect(photoPatch.IsCompleted).toBe(false);
    expect(photoPatch.Status).toBe('Ongoing');
    expect(photoPatch.ReactivatedAt).toBe('2026-12-09T12:00:00.000Z');
  });

  it('prevents auto-finalization after manual reactivation even with old trial/photo dates', () => {
    const oldDate = new Date(Date.now() - 5 * 86400000).toISOString();
    const trial = {
      ID: 'T-100',
      Category: 'herbicide',
      Date: oldDate,
      IsCompleted: true,
      ControlFinalized: true,
      AutoFinalized: true,
      Status: 'Completed',
      IsLive: false,
      ...buildReactivationPatch({ manual: true }),
    };

    expect(isTrialInactiveOrFinalized(trial)).toBe(false);
    expect(getTrialLifecycleStatus(trial).status).toBe('healthy');
    const { healthy, autoFinalize, bulkStale } = partitionTrialsByLifecycle([trial]);
    expect(healthy).toHaveLength(1);
    expect(autoFinalize).toHaveLength(0);
    expect(bulkStale).toHaveLength(0);
  });

  it('prevents immediate re-finalization after photo-triggered reactivation', () => {
    const oldDate = new Date(Date.now() - 5 * 86400000).toISOString();
    const trial = {
      ID: 'T-101',
      Category: 'herbicide',
      Date: oldDate,
      IsCompleted: true,
      ControlFinalized: true,
      AutoFinalized: true,
      IsLive: false,
      ...buildReactivationPatch({ manual: false }),
    };

    expect(isTrialInactiveOrFinalized(trial)).toBe(false);
    expect(getTrialLifecycleStatus(trial).status).toBe('healthy');
    const { healthy, autoFinalize, bulkStale } = partitionTrialsByLifecycle([trial]);
    expect(healthy).toHaveLength(1);
    expect(autoFinalize).toHaveLength(0);
    expect(bulkStale).toHaveLength(0);
  });

  it('never finalizes on Saturday, Sunday, or Monday morning and finalizes Monday afternoon after 2 PM', () => {
    // Last photo taken Wednesday Dec 2, 2026 at 10:00 AM
    const trial = {
      ID: 'T-WKND',
      Category: 'herbicide',
      Date: '2026-12-02T10:00:00',
      IsCompleted: false,
      Status: 'Ongoing',
    };

    const saturday = new Date(2026, 11, 5, 11, 0, 0); // Sat Dec 5, 2026
    const satStatus = getTrialLifecycleStatus(trial, saturday);
    expect(satStatus.status).toBe('reminder');
    expect(satStatus.isWeekendGrace).toBe(true);

    const sunday = new Date(2026, 11, 6, 15, 0, 0); // Sun Dec 6, 2026
    const sunStatus = getTrialLifecycleStatus(trial, sunday);
    expect(sunStatus.status).toBe('reminder');
    expect(sunStatus.isWeekendGrace).toBe(true);

    const mondayMorning = new Date(2026, 11, 7, 10, 0, 0); // Mon Dec 7, 10:00 AM
    const monAmStatus = getTrialLifecycleStatus(trial, mondayMorning);
    expect(monAmStatus.status).toBe('reminder');
    expect(monAmStatus.isMondayMorningGrace).toBe(true);
    expect(monAmStatus.mondayFinalizeAtMinute).toBeGreaterThanOrEqual(14 * 60);
    expect(monAmStatus.mondayFinalizeAtMinute).toBeLessThan(15 * 60);

    const mondayAfternoon = new Date(2026, 11, 7, 15, 15, 0); // Mon Dec 7, 3:15 PM
    const monPmStatus = getTrialLifecycleStatus(trial, mondayAfternoon);
    expect(monPmStatus.status).toBe('auto_finalize_due');
  });
});
