import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  getBackupProjects,
  getCategoryBrandColor,
  sanitizeReportFilename,
  parseNonDeletedJson,
} from '../services/reportDataBuilder.js';

describe('Phase 5: reportDataBuilder shared helpers', () => {
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
  });

  afterEach(() => {
    globalThis.localStorage = originalLocalStorage;
  });

  it('returns the expected RGB brand color for each category', () => {
    expect(getCategoryBrandColor('herbicide')).toEqual([13, 148, 136]);
    expect(getCategoryBrandColor('fungicide')).toEqual([79, 70, 229]);
    expect(getCategoryBrandColor('pesticide')).toEqual([220, 38, 38]);
    expect(getCategoryBrandColor('nutrition')).toEqual([217, 119, 6]);
    expect(getCategoryBrandColor('biostimulant')).toEqual([217, 119, 6]);
    expect(getCategoryBrandColor('')).toEqual([13, 148, 136]);
  });

  it('sanitizes report filenames safely', () => {
    expect(sanitizeReportFilename('Trial / #12 (Kharif)!')).toBe('Trial____12__Kharif__');
    expect(sanitizeReportFilename('')).toBe('report');
    expect(sanitizeReportFilename('Valid_Name-01')).toBe('Valid_Name-01');
  });

  it('parses JSON and filters out soft-deleted array items', () => {
    const raw = JSON.stringify([
      { id: 1, name: 'Keep' },
      { id: 2, name: 'Drop', deleted: true },
      { id: 3, name: 'AlsoKeep', deleted: false },
    ]);
    expect(parseNonDeletedJson(raw)).toEqual([
      { id: 1, name: 'Keep' },
      { id: 3, name: 'AlsoKeep', deleted: false },
    ]);
    expect(parseNonDeletedJson([{ a: 1 }, { a: 2, deleted: true }])).toEqual([{ a: 1 }]);
    expect(parseNonDeletedJson('not-json', { ok: false })).toEqual({ ok: false });
  });

  it('reads backup projects from localStorage safely', () => {
    expect(getBackupProjects()).toEqual([]);
    localStorage.setItem('backupState', JSON.stringify({ projects: [{ ID: 'P1', Name: 'Demo' }] }));
    expect(getBackupProjects()).toEqual([{ ID: 'P1', Name: 'Demo' }]);
    localStorage.setItem('backupState', '{invalid');
    expect(getBackupProjects()).toEqual([]);
  });
});
