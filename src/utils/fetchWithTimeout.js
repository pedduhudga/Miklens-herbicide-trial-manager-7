/**
 * Fetch wrapper with an AbortController timeout.
 * Chains cleanly if the caller already supplies `options.signal` and always clears its timer.
 *
 * @param {RequestInfo|URL} url
 * @param {RequestInit} [options]
 * @param {number} [timeoutMs=10000]
 * @returns {Promise<Response>}
 */
export async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const externalSignal = options?.signal;
  let onExternalAbort = null;

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      onExternalAbort = () => controller.abort(externalSignal.reason);
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timerId = setTimeout(() => {
    const err = typeof DOMException !== 'undefined'
      ? new DOMException(`Request timed out after ${timeoutMs}ms`, 'TimeoutError')
      : new Error(`Request timed out after ${timeoutMs}ms`);
    controller.abort(err);
  }, timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timerId);
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export default fetchWithTimeout;
