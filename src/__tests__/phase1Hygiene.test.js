import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { logger } from '../utils/logger.js';
import { getTrialCompletionDuration, calculateEffectiveControlDays } from '../utils/trialLifecycle.js';

describe('Phase 1: logger utility', () => {
  const originalDev = import.meta.env.DEV;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    import.meta.env.DEV = originalDev;
    vi.restoreAllMocks();
  });

  it('logs debug output when import.meta.env.DEV is true', () => {
    import.meta.env.DEV = true;
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});

    logger.log('hello');
    logger.debug('dbg');
    logger.info('inf');

    expect(logSpy).toHaveBeenCalledWith('hello');
    expect(debugSpy).toHaveBeenCalledWith('dbg');
    expect(infoSpy).toHaveBeenCalledWith('inf');
  });

  it('suppresses log/debug/info when import.meta.env.DEV is false, while keeping warn/error', () => {
    import.meta.env.DEV = false;
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    logger.log('hidden');
    logger.debug('hidden-debug');
    logger.info('hidden-info');
    logger.warn('visible-warn');
    logger.error('visible-error');

    expect(logSpy).not.toHaveBeenCalled();
    expect(debugSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith('visible-warn');
    expect(errorSpy).toHaveBeenCalledWith('visible-error');
  });
});

describe('Phase 1: getTrialCompletionDuration', () => {
  it('preserves an existing FinalControlDuration if already set', () => {
    const trial = {
      Category: 'herbicide',
      Date: '2026-01-01',
      FinalControlDuration: '42',
    };
    expect(getTrialCompletionDuration(trial)).toBe('42');
  });

  it('uses calculateEffectiveControlDays for herbicide trials', () => {
    const trial = {
      Category: 'herbicide',
      Date: '2026-01-01',
      EfficacyDataJSON: JSON.stringify([
        { daa: 7, efficacy: 92 },
        { daa: 14, efficacy: 85 },
        { daa: 21, efficacy: 65 },
      ]),
    };
    const expected = String(calculateEffectiveControlDays(trial));
    expect(getTrialCompletionDuration(trial, 'herbicide', new Date('2026-03-01'))).toBe(expected);
  });

  it('keeps elapsed monitoring days for non-herbicide categories', () => {
    const now = new Date('2026-01-31T00:00:00Z');
    for (const cat of ['nutrition', 'biostimulant', 'fungicide', 'pesticide']) {
      const trial = {
        Category: cat,
        Date: '2026-01-01T00:00:00Z',
        EfficacyDataJSON: '[]',
      };
      expect(getTrialCompletionDuration(trial, cat, now)).toBe('30');
    }
  });
});
