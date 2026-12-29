import { describe, it, expect } from 'vitest';
import { filterRecordsByOwner, buildOwnerFilterOptions } from '../hooks/useTrialsFilter.js';

describe('scientist owner filtering across formulations, trials, and dashboard', () => {
  const adminUser = {
    uid: 'admin-uid',
    Role: 'Admin',
    Username: 'pavan@miklens.com',
  };

  const registeredUsers = [
    { id: 'admin-uid', Username: 'pavan@miklens.com', Name: 'Pavan' },
    { id: 'sci-1', Username: 'anita@miklens.com', Name: 'Anita', previousUids: ['anita-old-uid'] },
    { id: 'sci-2', Username: 'ravi@miklens.com', Name: 'Ravi' },
  ];

  const sampleFormulations = [
    { ID: 'f1', Name: 'Pavan Blend', CreatedBy: 'admin-uid' },
    { ID: 'f2', Name: 'Anita Current', CreatedBy: 'sci-1' },
    { ID: 'f3', Name: 'Anita Legacy', CreatedBy: 'anita-old-uid' },
    { ID: 'f4', Name: 'Ravi Mix', CreatedBy: 'ravi@miklens.com' },
    { ID: 'f5', Name: 'Unclaimed Legacy' },
  ];

  it('builds deduplicated sorted scientist emails from registered users and records', () => {
    const options = buildOwnerFilterOptions(
      [...sampleFormulations, { ID: 't1', AuthorEmail: 'guest.scientist@miklens.com' }],
      registeredUsers
    );

    expect(options).toEqual([
      'anita@miklens.com',
      'guest.scientist@miklens.com',
      'pavan@miklens.com',
      'ravi@miklens.com',
    ]);
  });

  it('filters formulations for a specific scientist including previousUids and email CreatedBy', () => {
    const anitaForms = filterRecordsByOwner(sampleFormulations, {
      filterOwner: 'anita@miklens.com',
      user: adminUser,
      registeredUsers,
    });
    expect(anitaForms.map(f => f.ID)).toEqual(['f2', 'f3']);

    const raviForms = filterRecordsByOwner(sampleFormulations, {
      filterOwner: 'ravi@miklens.com',
      user: adminUser,
      registeredUsers,
    });
    expect(raviForms.map(f => f.ID)).toEqual(['f4']);
  });

  it('supports all, mine, and others modes cleanly', () => {
    expect(
      filterRecordsByOwner(sampleFormulations, { filterOwner: 'all', user: adminUser, registeredUsers }).map(f => f.ID)
    ).toEqual(['f1', 'f2', 'f3', 'f4', 'f5']);

    expect(
      filterRecordsByOwner(sampleFormulations, { filterOwner: 'mine', user: adminUser, registeredUsers }).map(f => f.ID)
    ).toEqual(['f1', 'f5']);

    expect(
      filterRecordsByOwner(sampleFormulations, { filterOwner: 'others', user: adminUser, registeredUsers }).map(f => f.ID)
    ).toEqual(['f2', 'f3', 'f4']);
  });
});
