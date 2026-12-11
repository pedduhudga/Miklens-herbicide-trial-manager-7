import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(process.cwd());

describe('Phase 4: CI Lint Gate & Safe Modularization of Projects.jsx and Trials.jsx', () => {
  it('configures lint:ci script and updates GitHub Actions CI workflow', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.scripts['lint:ci']).toBe('node scripts/check-ci-lint.cjs');
    expect(fs.existsSync(path.join(ROOT, 'scripts/check-ci-lint.cjs'))).toBe(true);

    const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
    expect(ci).toContain('npm run lint:ci');
    expect(ci).not.toContain('npx eslint src/ --quiet');
  });

  it('reduces line counts of Projects.jsx and Trials.jsx via dynamic module extraction', () => {
    const projectsContent = fs.readFileSync(path.join(ROOT, 'src/pages/Projects.jsx'), 'utf8');
    const trialsContent = fs.readFileSync(path.join(ROOT, 'src/pages/Trials.jsx'), 'utf8');

    const projectsLines = projectsContent.split(/\r?\n/).length;
    const trialsLines = trialsContent.split(/\r?\n/).length;

    expect(projectsLines).toBeLessThan(7200);
    expect(trialsLines).toBeLessThan(10200);

    expect(projectsContent).toContain("import('../services/projectGreenhousePdf.js')");
    expect(projectsContent).toContain("import('../services/projectReportActions.js')");
    expect(projectsContent).toContain("ProjectGreenhousePotGrid");

    expect(trialsContent).toContain("import('../services/trialQrPrintService.js')");
    expect(trialsContent).toContain("import('../services/trialArmImportService.js')");
  });

  it('exports expected functions from extracted Project modules and preserves escapeHtml', async () => {
    const ghPdf = await import('../services/projectGreenhousePdf.js');
    expect(typeof ghPdf.generateGreenhousePotPDF).toBe('function');

    const reportActions = await import('../services/projectReportActions.js');
    expect(typeof reportActions.exportAdvancedProjectExcel).toBe('function');
    expect(typeof reportActions.exportRegulatoryDocx).toBe('function');
    expect(typeof reportActions.downloadMasterProjectPdf).toBe('function');
    expect(typeof reportActions.downloadMasterProjectDocx).toBe('function');
    expect(typeof reportActions.downloadMasterProjectPpt).toBe('function');
    expect(typeof reportActions.printRegulatoryProjectReport).toBe('function');

    const reportActionsSrc = fs.readFileSync(path.join(ROOT, 'src/services/projectReportActions.js'), 'utf8');
    expect(reportActionsSrc).toContain('escapeHtml(activeProject.Name)');
    expect(reportActionsSrc).toContain('escapeHtml(narrative)');

    const potGridMod = await import('../components/projects/ProjectGreenhousePotGrid.jsx');
    expect(potGridMod.default).toBeDefined();
    expect(potGridMod.default.$$typeof).toBe(Symbol.for('react.memo'));
  });

  it('exports expected functions from extracted Trial modules and maps ARM CSV rows cleanly', async () => {
    const qrPrint = await import('../services/trialQrPrintService.js');
    expect(typeof qrPrint.printBulkQrCards).toBe('function');
    expect(typeof qrPrint.printBulkQrCardsLegacy).toBe('function');
    expect(typeof qrPrint.buildTrialCardsMarkup).toBe('function');

    const qrSrc = fs.readFileSync(path.join(ROOT, 'src/services/trialQrPrintService.js'), 'utf8');
    expect(qrSrc).toContain('escapeHtml(trial.FormulationName');

    vi.doMock('../services/armExporter.js', () => ({
      importARMCSV: vi.fn(() => [
        { ID: 'arm-1', FormulationName: 'ARM Plot 1' },
        { ID: 'arm-2', FormulationName: 'ARM Plot 2', Category: 'fungicide' },
      ]),
    }));

    const { parseAndMapArmTrials } = await import('../services/trialArmImportService.js');
    const mapped = parseAndMapArmTrials('Plot,Treatment\n1,Test', 'herbicide');
    expect(mapped).toHaveLength(2);
    expect(mapped[0].Category).toBe('herbicide');
    expect(mapped[1].Category).toBe('fungicide');
  });
});
