import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  hexToRgb,
  sanitizePdfText,
  ensureSpace,
  fitImageAspectRatio,
  drawPageNumberFooter,
} from '../services/pdfPrimitives.js';

const rootDir = path.resolve(__dirname, '../..');

describe('Phase 7: Shared PDF Primitives', () => {
  it('hexToRgb converts 3-digit, 6-digit, and invalid hex strings', () => {
    expect(hexToRgb('#fff')).toEqual([255, 255, 255]);
    expect(hexToRgb('0a1b2c')).toEqual([10, 27, 44]);
    expect(hexToRgb('#10b981')).toEqual([16, 185, 129]);
    expect(hexToRgb('invalid', [1, 2, 3])).toEqual([1, 2, 3]);
    expect(hexToRgb(null, [4, 5, 6])).toEqual([4, 5, 6]);
  });

  it('sanitizePdfText normalizes typographic punctuation, strips control chars, and truncates', () => {
    expect(sanitizePdfText(null)).toBe('');
    expect(sanitizePdfText('Herbicide \u2014 \u201CTrial A\u201D\u2026\u0007')).toBe('Herbicide - "Trial A"...');
    expect(sanitizePdfText('A very long study title here', 12)).toBe('A very lo...');
  });

  it('ensureSpace adds a page when remaining height is insufficient', () => {
    const addPage = vi.fn();
    const mockDoc = {
      internal: { pageSize: { getHeight: () => 297 } },
      addPage,
    };

    expect(ensureSpace(mockDoc, 100, 30, 20, 20)).toBe(100);
    expect(addPage).not.toHaveBeenCalled();

    expect(ensureSpace(mockDoc, 260, 30, 18, 20)).toBe(18);
    expect(addPage).toHaveBeenCalledTimes(1);
  });

  it('fitImageAspectRatio scales proportionally within max bounds', () => {
    expect(fitImageAspectRatio(800, 400, 100, 100)).toEqual({ width: 100, height: 50 });
    expect(fitImageAspectRatio(400, 800, 100, 100)).toEqual({ width: 50, height: 100 });
    expect(fitImageAspectRatio(0, 100, 80, 60)).toEqual({ width: 80, height: 60 });
  });

  it('drawPageNumberFooter stamps Page i of N across requested pages', () => {
    const setPage = vi.fn();
    const setFontSize = vi.fn();
    const setTextColor = vi.fn();
    const text = vi.fn();
    const mockDoc = {
      internal: {
        pageSize: { getWidth: () => 210, getHeight: () => 297 },
        getNumberOfPages: () => 3,
      },
      setPage,
      setFontSize,
      setTextColor,
      text,
    };

    drawPageNumberFooter(mockDoc, { label: 'Miklens Bio', align: 'right', startPage: 2 });

    expect(setPage).toHaveBeenCalledTimes(2);
    expect(setPage).toHaveBeenNthCalledWith(1, 2);
    expect(setPage).toHaveBeenNthCalledWith(2, 3);
    expect(text).toHaveBeenCalledWith('Miklens Bio | Page 2 of 3', 196, 291, { align: 'right' });
    expect(text).toHaveBeenCalledWith('Miklens Bio | Page 3 of 3', 196, 291, { align: 'right' });
    expect(setTextColor).toHaveBeenLastCalledWith(0, 0, 0);
  });

  it('is wired into pdfReportRenderer.js, trialReports.js, and strict CI lint', () => {
    const pdfRenderer = fs.readFileSync(path.join(rootDir, 'src/services/pdfReportRenderer.js'), 'utf8');
    const trialReports = fs.readFileSync(path.join(rootDir, 'src/services/trialReports.js'), 'utf8');
    const ciLint = fs.readFileSync(path.join(rootDir, 'scripts/check-ci-lint.cjs'), 'utf8');

    expect(pdfRenderer).toContain("from './pdfPrimitives.js'");
    expect(trialReports).toContain("from './pdfPrimitives.js'");
    expect(ciLint).toContain("'src/services/pdfPrimitives.js'");
  });
});

describe('Phase 7: Apps Script Legacy Plaintext Password Guard', () => {
  it('disables legacy Sheet password login and strips plaintext Password writes when Firebase Auth is active', () => {
    const gasSource = fs.readFileSync(path.join(rootDir, 'Google sheet webapp script.txt'), 'utf8');

    expect(gasSource).toContain('function isFirebaseAuthActive_(ss)');
    expect(gasSource).toContain('Legacy Sheet password login is disabled while Firebase Authentication is enabled.');
    expect(gasSource).toContain('if (sheetName === sheetsConfig.users && payload && isFirebaseAuthActive_(ss))');
  });
});
