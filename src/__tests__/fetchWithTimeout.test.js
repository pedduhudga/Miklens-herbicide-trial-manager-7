import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchWithTimeout } from '../utils/fetchWithTimeout.js';

describe('fetchWithTimeout', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('aborts the request when timeoutMs elapses', async () => {
    let capturedSignal;
    globalThis.fetch = vi.fn((_url, opts) => {
      capturedSignal = opts.signal;
      return new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => {
          reject(opts.signal.reason || new Error('Aborted'));
        });
      });
    });

    const promise = fetchWithTimeout('https://example.com/slow', {}, 2500);
    const expectation = expect(promise).rejects.toThrow();

    await vi.advanceTimersByTimeAsync(2500);
    await expectation;
    expect(capturedSignal.aborted).toBe(true);
  });

  it('clears the timeout timer when fetch resolves quickly', async () => {
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200 }));

    const res = await fetchWithTimeout('https://example.com/fast', {}, 10000);
    expect(res.ok).toBe(true);
    expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);
  });

  it('propagates caller signal abort to the internal fetch signal', async () => {
    const callerController = new AbortController();
    let capturedSignal;

    globalThis.fetch = vi.fn((_url, opts) => {
      capturedSignal = opts.signal;
      return new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => {
          reject(opts.signal.reason || new Error('Caller aborted'));
        });
      });
    });

    const promise = fetchWithTimeout('https://example.com/stream', { signal: callerController.signal }, 10000);
    const expectation = expect(promise).rejects.toThrow();

    callerController.abort(new Error('Cancelled by user'));
    await expectation;
    expect(capturedSignal.aborted).toBe(true);
  });
});
