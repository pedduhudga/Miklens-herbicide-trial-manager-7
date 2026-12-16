import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { normalizeReportDateKey, isOrdinalOrStageField } from '../utils/reportDateUtils.js';

const ROOT = path.resolve(process.cwd());

describe('Phase 5: Chunk Isolation, LargeScaleTrials & AIAssistant Modularization', () => {
  it('breaks static import of advancedReportGenerator.js in dataQualityDoctor.js', () => {
    const dqSrc = fs.readFileSync(path.join(ROOT, 'src/utils/dataQualityDoctor.js'), 'utf8');
    expect(dqSrc).toContain("from './reportDateUtils.js'");
    expect(dqSrc).not.toContain('advancedReportGenerator');

    expect(normalizeReportDateKey('2026-11-19T10:00:00Z')).toBe('2026-11-19');
    expect(normalizeReportDateKey('19/11/2026')).toBe('2026-11-19');
    expect(isOrdinalOrStageField({ key: 'bbchStage' })).toBe(true);
    expect(isOrdinalOrStageField({ key: 'controlPct', type: 'number' })).toBe(false);
  });

  it('migrates LargeScaleTrials.jsx off useAppState() and dynamically imports extracted services', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/pages/LargeScaleTrials.jsx'), 'utf8');
    expect(src).not.toContain('useAppState()');
    expect(src).toContain('useTrials');
    expect(src).toContain("import('../services/largeScaleReportService.js')");
    expect(src).toContain("import('../services/trialArmImportService.js')");
    expect(src.split(/\r?\n/).length).toBeLessThan(5771);
  });

  it('migrates AIAssistant.jsx off useAppState() and dynamically imports export & action handlers', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/pages/AIAssistant.jsx'), 'utf8');
    expect(src).not.toContain('useAppState()');
    expect(src).toContain('useAIChat');
    expect(src).toContain("import('../services/aiChatExportService.js')");
    expect(src).toContain("import('../services/aiActionHandlers.js')");
    expect(src.split(/\r?\n/).length).toBeLessThan(4549);
  });

  it('escapes HTML in aiChatExportService.js print header while sanitizing markdown body', async () => {
    const captured = [];
    const mockIframe = {
      style: {},
      setAttribute: vi.fn(),
      set srcdoc(val) { captured.push(val); },
      get srcdoc() { return captured[captured.length - 1] || ''; },
    };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => mockIframe),
      body: {
        appendChild: vi.fn(() => {
          mockIframe.contentWindow = { print: vi.fn(), focus: vi.fn() };
          mockIframe.onload?.();
        }),
        removeChild: vi.fn(),
      },
    });

    const { exportAiMessagePdf } = await import('../services/aiChatExportService.js');
    await exportAiMessagePdf('**Result:** 88%', '<script>alert(1)</script>', 'Herbicide<img src=x>');

    const html = captured[0];
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('Herbicide&lt;img src=x&gt;');
    expect(html).toContain('<strong>Result:</strong>');
    vi.unstubAllGlobals();
  });

  it('registers all Phase 5 modules in scripts/check-ci-lint.cjs', () => {
    const lintScript = fs.readFileSync(path.join(ROOT, 'scripts/check-ci-lint.cjs'), 'utf8');
    for (const file of [
      'src/utils/reportDateUtils.js',
      'src/services/largeScaleReportService.js',
      'src/services/aiChatExportService.js',
      'src/services/aiActionHandlers.js',
    ]) {
      expect(lintScript).toContain(file);
    }
  });
});
