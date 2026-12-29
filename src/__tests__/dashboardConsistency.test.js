import { describe, it, expect } from 'vitest';
import { isTrialFinalized } from '../utils/trialLifecycle.js';
import { filterRecordsByOwner } from '../hooks/useTrialsFilter.js';

describe('Dashboard and Trials active/finalized parity', () => {
  const sampleTrials = [
    { ID: '1', Category: 'herbicide', CreatedBy: 'u1', IsCompleted: false, ControlFinalized: false },
    { ID: '2', Category: 'herbicide', CreatedBy: 'u1', IsCompleted: false, ControlFinalized: true },
    { ID: '3', Category: 'herbicide', CreatedBy: 'u1', IsCompleted: true, ControlFinalized: false },
    { ID: '4', Category: 'herbicide', CreatedBy: 'u1', IsCompleted: 'true', ControlFinalized: false },
    { ID: '5', Category: 'herbicide', CreatedBy: 'u1', ControlFinalized: 'true' },
    { ID: '6', Category: 'herbicide', CreatedBy: 'u2', IsCompleted: false, ControlFinalized: false },
  ];

  it('treats ControlFinalized and IsCompleted consistently as finalized so active + finalized === total', () => {
    const user = { uid: 'u1', Role: 'Admin', Username: 'pavan@miklens.com' };
    const registeredUsers = [{ id: 'u1', Username: 'pavan@miklens.com' }];
    const scoped = filterRecordsByOwner(sampleTrials, {
      filterOwner: 'pavan@miklens.com',
      user,
      registeredUsers,
    });

    const active = scoped.filter(t => !isTrialFinalized(t));
    const finalized = scoped.filter(t => isTrialFinalized(t));

    expect(scoped).toHaveLength(5);
    expect(active.map(t => t.ID)).toEqual(['1']);
    expect(finalized.map(t => t.ID)).toEqual(['2', '3', '4', '5']);
    expect(active.length + finalized.length).toBe(scoped.length);
  });
});
