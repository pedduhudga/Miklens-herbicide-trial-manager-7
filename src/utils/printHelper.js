/**
 * Mobile-safe, popup-free HTML printing utility.
 * Uses a hidden <iframe> with `srcdoc` + `contentWindow.print()` instead of
 * `window.open()` + `document.write()`, avoiding popup blockers and WebView failures.
 */

function waitForIframeImages(doc, maxWaitMs = 2500) {
  if (!doc || !doc.images || doc.images.length === 0) {
    return Promise.resolve();
  }
  const pending = Array.from(doc.images).filter((img) => !img.complete);
  if (pending.length === 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const timer = setTimeout(finish, maxWaitMs);
    let remaining = pending.length;
    const onDone = () => {
      remaining -= 1;
      if (remaining <= 0) {
        clearTimeout(timer);
        finish();
      }
    };
    pending.forEach((img) => {
      img.addEventListener('load', onDone, { once: true });
      img.addEventListener('error', onDone, { once: true });
    });
  });
}

/**
 * Print an HTML document string using a hidden iframe (`srcdoc`).
 * Falls back to a Blob URL window/download if iframe printing is unavailable.
 *
 * @param {string} html
 * @param {Object} [options]
 * @param {number} [options.delayMs=200]
 * @param {boolean} [options.waitForImages=true]
 * @param {number} [options.imageWaitMs=2500]
 * @param {string} [options.downloadFallbackFilename]
 * @returns {Promise<boolean>}
 */
export async function printHtmlDocument(html, options = {}) {
  const {
    delayMs = 200,
    waitForImages = true,
    imageWaitMs = 2500,
    downloadFallbackFilename = '',
  } = options;

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  return new Promise((resolve) => {
    let cleanedUp = false;
    let iframe = null;

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (iframe && iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };

    try {
      iframe = document.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.tabIndex = -1;
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.opacity = '0';
      iframe.style.pointerEvents = 'none';

      let printed = false;
      const triggerPrint = async () => {
        if (printed) return;
        printed = true;
        try {
          const win = iframe.contentWindow;
          const doc = iframe.contentDocument || win?.document;
          if (waitForImages && doc) {
            await waitForIframeImages(doc, imageWaitMs);
          }
          if (delayMs > 0) {
            await new Promise((r) => setTimeout(r, delayMs));
          }
          if (win && typeof win.print === 'function') {
            win.addEventListener?.('afterprint', cleanup, { once: true });
            win.focus?.();
            win.print();
            setTimeout(cleanup, 60000);
            resolve(true);
            return;
          }
        } catch {
          // Fall through to Blob URL fallback below
        }

        cleanup();
        resolve(fallbackBlobPrint(html, downloadFallbackFilename));
      };

      iframe.onload = () => {
        triggerPrint();
      };

      iframe.srcdoc = String(html || '');
      document.body.appendChild(iframe);

      // Safety fallback in case onload does not fire in certain WebViews
      setTimeout(() => {
        if (!printed) {
          triggerPrint();
        }
      }, 1500);
    } catch {
      cleanup();
      resolve(fallbackBlobPrint(html, downloadFallbackFilename));
    }
  });
}

function fallbackBlobPrint(html, downloadFallbackFilename = '') {
  try {
    const blob = new Blob([String(html || '')], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const win = typeof window !== 'undefined' ? window.open(url, '_blank', 'noopener,noreferrer') : null;
    if (win) {
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return true;
    }
    if (downloadFallbackFilename && typeof document !== 'undefined') {
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadFallbackFilename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return true;
    }
    URL.revokeObjectURL(url);
  } catch {
    // ignore
  }
  return false;
}

export default printHtmlDocument;
