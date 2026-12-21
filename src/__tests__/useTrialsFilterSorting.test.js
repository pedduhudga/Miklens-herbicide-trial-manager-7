import { describe, it, expect, vi } from 'vitest';

// Mock React hooks to execute immediately
vi.mock('react', () => ({
  useMemo: (fn) => fn(),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
}));

import { useTrialsFilter } from '../hooks/useTrialsFilter.js';

describe('useTrialsFilter - Control Days and Best Performance Sorting', () => {
  const sampleTrials = [
    // Trial A: 1 day control (failed after DAA 1, but has observations logged)
    {
      ID: 'TR-1DAY',
      Date: '27-11-2025',
      FinalControlDuration: 1,
      Result: 'Poor',
      Category: 'herbicide',
      EfficacyDataJSON: JSON.stringify([
        { daa: 1, controlPct: 80 },
        { daa: 2, controlPct: 30 }, // regrowth breakdown (< 70%)
        { daa: 3, controlPct: 20 },
        { daa: 4, controlPct: 15 },
        { daa: 5, controlPct: 10 }
      ])
    },
    // Trial B: 38 days sustained control
    {
      ID: 'TR-38DAYS',
      Date: '02-07-2026',
      FinalControlDuration: 38,
      Result: 'Excellent',
      Category: 'herbicide',
      EfficacyDataJSON: JSON.stringify([
        { daa: 7, controlPct: 100 },
        { daa: 14, controlPct: 100 },
        { daa: 28, controlPct: 95 },
        { daa: 38, controlPct: 85 }
      ])
    },
    // Trial C: 27 days sustained control
    {
      ID: 'TR-27DAYS',
      Date: '03-07-2026',
      FinalControlDuration: 27,
      Result: 'Excellent',
      Category: 'herbicide',
      EfficacyDataJSON: JSON.stringify([
        { daa: 7, controlPct: 98 },
        { daa: 14, controlPct: 92 },
        { daa: 27, controlPct: 80 }
      ])
    }
  ];

  it('sorts trials with longest control days at the top and 1-day control at the bottom', () => {
    const sorted = useTrialsFilter(sampleTrials, {
      activeTab: 'all',
      sortBy: 'control-days',
      activeCategory: 'herbicide'
    });

    const sortedIds = sorted.map(t => t.ID);
    expect(sortedIds[0]).toBe('TR-38DAYS');
    expect(sortedIds[1]).toBe('TR-27DAYS');
    expect(sortedIds[2]).toBe('TR-1DAY');
  });

  it('sorts best performing trials (high kill + long control) at the top', () => {
    const sorted = useTrialsFilter(sampleTrials, {
      activeTab: 'all',
      sortBy: 'best',
      activeCategory: 'herbicide'
    });

    const sortedIds = sorted.map(t => t.ID);
    expect(sortedIds[0]).toBe('TR-38DAYS');
    expect(sortedIds[1]).toBe('TR-27DAYS');
    expect(sortedIds[2]).toBe('TR-1DAY');
  });

  it('filters by target weed species and trial design accurately', () => {
    const richTrials = [
      { ID: 'T1', WeedSpecies: 'Cynodon dactylon, Amaranthus viridis', TrialDesign: 'RCBD', Category: 'herbicide' },
      { ID: 'T2', WeedSpecies: 'Cyperus rotundus', TrialDesign: 'PotTrial', Category: 'herbicide' },
      { ID: 'T3', WeedSpecies: 'Cynodon dactylon', TrialDesign: 'Standard', Category: 'herbicide' },
    ];

    const bySpecies = useTrialsFilter(richTrials, {
      activeTab: 'all',
      filterSpecies: 'cynodon dactylon',
      sortBy: 'date-desc',
      activeCategory: 'herbicide',
    });
    expect(bySpecies.map(t => t.ID)).toEqual(['T1', 'T3']);

    const byDesign = useTrialsFilter(richTrials, {
      activeTab: 'all',
      filterDesign: 'PotTrial',
      sortBy: 'date-desc',
      activeCategory: 'herbicide',
    });
    expect(byDesign.map(t => t.ID)).toEqual(['T2']);
  });

  it('sorts most overdue observations first (no obs, then oldest obs date)', () => {
    const obsTrials = [
      { ID: 'RECENT', Date: '2026-10-01', EfficacyDataJSON: JSON.stringify([{ date: '2026-12-10' }]) },
      { ID: 'NO-OBS', Date: '2026-10-05', EfficacyDataJSON: JSON.stringify([]) },
      { ID: 'OLDEST', Date: '2026-09-01', EfficacyDataJSON: JSON.stringify([{ date: '2026-10-15' }]) },
    ];

    const sorted = useTrialsFilter(obsTrials, {
      activeTab: 'all',
      sortBy: 'overdue',
      activeCategory: 'herbicide',
    });
    expect(sorted.map(t => t.ID)).toEqual(['NO-OBS', 'OLDEST', 'RECENT']);
  });

  it('filters date ranges accurately across DD-MM-YYYY and YYYY-MM-DD formats', () => {
    const datedTrials = [
      { ID: 'NOV', Date: '27-11-2025', Category: 'herbicide' },
      { ID: 'OCT', Date: '2026-10-16', Category: 'herbicide' },
      { ID: 'DEC', Date: '19-12-2026', Category: 'herbicide' },
    ];

    const filtered = useTrialsFilter(datedTrials, {
      activeTab: 'all',
      filterDateStart: '2026-10-01',
      filterDateEnd: '2026-12-31',
      sortBy: 'date-desc',
      activeCategory: 'herbicide',
    });
    expect(filtered.map(t => t.ID)).toEqual(['DEC', 'OCT']);
  });

  it('sorts safely by observation count even when EfficacyDataJSON is invalid or empty', () => {
    const mixed = [
      { ID: 'BAD', Date: '2026-10-01', EfficacyDataJSON: '{not-json' },
      { ID: 'THREE', Date: '2026-10-02', EfficacyDataJSON: JSON.stringify([{ daa: 0 }, { daa: 3 }, { daa: 7 }]) },
      { ID: 'ONE', Date: '2026-10-03', EfficacyDataJSON: JSON.stringify([{ daa: 0 }]) },
    ];

    const sorted = useTrialsFilter(mixed, {
      activeTab: 'all',
      sortBy: 'obs',
      activeCategory: 'herbicide',
    });
    expect(sorted.map(t => t.ID)).toEqual(['THREE', 'ONE', 'BAD']);
  });
});
