import { describe, it, expect, vi, afterEach } from 'vitest';
import { toastService, useToast } from '../services/toastService.js';
import {
  registerAppStateBridge,
  getBridgedAppState,
  updateBridgedAppState,
} from '../services/appStateBridge.js';

describe('Phase 4: toastService', () => {
  const unsubs = [];

  afterEach(() => {
    while (unsubs.length > 0) {
      unsubs.pop()();
    }
  });

  it('delivers show, success, error, info, and warning payloads with trialId and actionLabel', () => {
    const received = [];
    unsubs.push(toastService.subscribe((payload) => received.push(payload)));

    toastService.show({ msg: 'Trial updated', type: 'success', trialId: 'T-1', actionLabel: 'View' });
    toastService.success('Saved');
    toastService.error('Failed');
    toastService.info('Heads up');
    toastService.warning('Caution');

    expect(received).toEqual([
      { msg: 'Trial updated', type: 'success', trialId: 'T-1', actionLabel: 'View' },
      { msg: 'Saved', type: 'success' },
      { msg: 'Failed', type: 'error' },
      { msg: 'Heads up', type: 'info' },
      { msg: 'Caution', type: 'warning' },
    ]);
  });

  it('ignores empty or silent payloads and stops notifying after unsubscribe', () => {
    const spy = vi.fn();
    const unsub = toastService.subscribe(spy);
    unsubs.push(unsub);

    toastService.show({ msg: '', type: 'info' });
    toastService.show({ msg: 'Quiet', silent: true });
    expect(spy).not.toHaveBeenCalled();

    unsub();
    toastService.info('After unsub');
    expect(spy).not.toHaveBeenCalled();
  });

  it('exposes toastService via useToast()', () => {
    expect(useToast()).toBe(toastService);
  });
});

describe('Phase 4: appStateBridge', () => {
  it('registers, reads, updates, and cleans up bridged state without window globals', () => {
    let internalState = { activeCategory: 'herbicide', trials: [{ ID: '1' }] };
    const getAppState = () => internalState;
    const updateState = vi.fn((patch) => {
      internalState = { ...internalState, ...patch };
    });

    const unregister = registerAppStateBridge({ getAppState, updateState });
    expect(getBridgedAppState()).toBe(internalState);

    expect(updateBridgedAppState({ activeCategory: 'fungicide' })).toBe(true);
    expect(updateState).toHaveBeenCalledWith({ activeCategory: 'fungicide' });
    expect(getBridgedAppState().activeCategory).toBe('fungicide');

    unregister();
    expect(getBridgedAppState()).toBeNull();
    expect(updateBridgedAppState({ activeCategory: 'pesticide' })).toBe(false);
  });
});
