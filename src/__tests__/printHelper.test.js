// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { printHtmlDocument } from '../utils/printHelper.js';

describe('printHelper (Item 5: Mobile-Safe Printing)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('prints via a hidden iframe srcdoc without calling window.open or document.write', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const mockPrint = vi.fn();
    const mockFocus = vi.fn();

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      const el = origCreateElement(tag);
      if (tag === 'iframe') {
        Object.defineProperty(el, 'contentWindow', {
          configurable: true,
          value: { print: mockPrint, focus: mockFocus },
        });
        // Simulate browser firing onload right after appendChild
        setTimeout(() => el.onload?.(), 10);
      }
      return el;
    });

    const ok = await printHtmlDocument('<html><body><h1>Trial Print</h1></body></html>', {
      delayMs: 0,
      waitForImages: false,
    });

    expect(ok).toBe(true);
    expect(openSpy).not.toHaveBeenCalled();
    expect(mockFocus).toHaveBeenCalledTimes(1);
    expect(mockPrint).toHaveBeenCalledTimes(1);
  });

  it('has zero document.write() calls remaining in src/', () => {
    const targets = [
      'src/pages/DoseResponse.jsx',
      'src/services/aiChatExportService.js',
      'src/services/formulationDossier.js',
      'src/services/projectReportActions.js',
      'src/services/trialQrPrintService.js',
    ];
    for (const rel of targets) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
      expect(content, `${rel} should not call document.write`).not.toMatch(/document\.write\s*\(/);
    }
  });
});
