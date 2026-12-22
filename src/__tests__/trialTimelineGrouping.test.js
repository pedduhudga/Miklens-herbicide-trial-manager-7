import { describe, it, expect } from 'vitest';
import { buildGroupedTimelineTrials } from '../utils/trialTimelineGrouping.js';

describe('buildGroupedTimelineTrials', () => {
  it('returns empty array on rcbd tab or empty trials list', () => {
    expect(buildGroupedTimelineTrials([{ ID: '1' }], { activeTab: 'rcbd', sortBy: 'date-desc' })).toEqual([]);
    expect(buildGroupedTimelineTrials([], { activeTab: 'all', sortBy: 'date-desc' })).toEqual([]);
  });

  it('preserves exact sort order in a single group for search, overdue, obs, name, and shared', () => {
    const trials = [{ ID: 'A', Date: '2026-10-01' }, { ID: 'B', Date: '2026-12-01' }];
    const searchRes = buildGroupedTimelineTrials(trials, { activeTab: 'all', sortBy: 'date-desc', deferredSearch: 'bermuda' });
    expect(searchRes).toHaveLength(1);
    expect(searchRes[0].isSearchGroup).toBe(true);
    expect(searchRes[0].trials.map(t => t.ID)).toEqual(['A', 'B']);

    for (const mode of ['overdue', 'obs', 'name', 'shared']) {
      const grouped = buildGroupedTimelineTrials(trials, { activeTab: 'all', sortBy: mode });
      expect(grouped).toHaveLength(1);
      expect(grouped[0].isSearchGroup).toBe(true);
    }
  });

  it('groups trials into control-days tiers accurately', () => {
    const trials = [
      { ID: 'T35', FinalControlDuration: 35, Date: '2026-07-01', EfficacyDataJSON: '[]' },
      { ID: 'T12', FinalControlDuration: 12, Date: '2026-07-02', EfficacyDataJSON: '[]' },
    ];
    const groups = buildGroupedTimelineTrials(trials, { activeTab: 'all', sortBy: 'control-days', activeCategory: 'herbicide' });
    expect(groups).toHaveLength(2);
    expect(groups[0].key).toContain('30+');
    expect(groups[1].key).toContain('10–19');
  });

  it('groups by date for date-desc mode', () => {
    const trials = [
      { ID: 'T1', Date: '2026-10-16' },
      { ID: 'T2', Date: '2026-10-16' },
      { ID: 'T3', Date: '2026-10-19' },
    ];
    const groups = buildGroupedTimelineTrials(trials, { activeTab: 'all', sortBy: 'date-desc' });
    expect(groups).toHaveLength(2);
    expect(groups[0].trials).toHaveLength(2);
    expect(groups[1].trials).toHaveLength(1);
  });
});
