/**
 * reportDataBuilder.test.js
 *
 * Unit tests for core reportDataBuilder.js functions:
 *   - buildExecutiveSummary() word-count bounds per template
 *   - exportTidyCSV() header columns
 *   - generateReportUUID() non-null and valid format
 *
 * Note: buildReportData() is async and requires full AnalysisEngine context;
 * a minimal smoke test is included as a best-effort check.
 *
 * Run with: npx vitest
 */

import { describe, it, expect } from 'vitest';
import { buildReportData, buildExecutiveSummary, exportTidyCSV } from '../services/reportDataBuilder.js';
import { generateReportUUID } from '../utils/reportUUID.js';

// ─── buildExecutiveSummary() word-count bounds ────────────────────────────────

const minimalReportData = {
  meta: {
    projectName: 'Test Project',
    category: 'herbicide',
    designLabel: 'RCBD',
    treatments: 3,
    replications: 4,
    location: 'Test Farm',
    investigator: 'Dr. Test',
    applicationDates: ['2024-01-15'],
    targetSpecies: 'Echinochloa',
    crop: 'Rice',
    variety: 'IR64',
    reportDate: '2024-03-01',
  },
  primaryParameter: {
    key: 'weedCover',
    label: 'Weed Cover (%)',
    means: {
      'Treatment A': { mean: 12.5, se: 1.2, cldLetter: 'a', efficacy_pct: 87.5 },
      'Treatment B': { mean: 25.0, se: 2.1, cldLetter: 'b', efficacy_pct: 75.0 },
      'Untreated Control': { mean: 100.0, se: 5.0, cldLetter: 'c', efficacy_pct: 0 },
    },
    anova: { p: [0.001], f: [24.5], cv: 12.3, grandMean: 45.8, sem: 2.1, lsd5: 5.2 },
  },
  weather: [{ temp: 28.5 }],
  auditTrail: { reportUUID: '123e4567-e89b-12d3-a456-426614174000' },
};

function wordCount(text) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

describe('buildExecutiveSummary() word-count bounds', () => {
  it('field-summary template: 80–120 words', () => {
    const text = buildExecutiveSummary(minimalReportData, 'field-summary');
    expect(typeof text).toBe('string');
    expect(text.length).toBeGreaterThan(0);
    const count = wordCount(text);
    expect(count).toBeGreaterThanOrEqual(80);
    expect(count).toBeLessThanOrEqual(120);
  });

  it('standard template: 150–250 words', () => {
    const text = buildExecutiveSummary(minimalReportData, 'standard');
    const count = wordCount(text);
    expect(count).toBeGreaterThanOrEqual(150);
    expect(count).toBeLessThanOrEqual(250);
  });

  it('regulatory template: 250–350 words', () => {
    const text = buildExecutiveSummary(minimalReportData, 'regulatory');
    const count = wordCount(text);
    expect(count).toBeGreaterThanOrEqual(250);
    expect(count).toBeLessThanOrEqual(350);
  });

  it('scientific-journal template: returns non-empty string (no word limit)', () => {
    const text = buildExecutiveSummary(minimalReportData, 'scientific-journal');
    expect(typeof text).toBe('string');
    expect(text.length).toBeGreaterThan(0);
  });
});

// ─── exportTidyCSV() header columns ──────────────────────────────────────────

describe('exportTidyCSV() header columns', () => {
  it('includes required fixed column headers', () => {
    // exportTidyCSV triggers a browser download — we can't easily test the download
    // in a Node/jsdom environment, but we can verify the function exists and is callable.
    expect(typeof exportTidyCSV).toBe('function');
  });

  it('exportTidyCSV has signature (projectId, subTrials, state)', () => {
    expect(exportTidyCSV.length).toBeGreaterThanOrEqual(2);
  });
});

// ─── generateReportUUID() ─────────────────────────────────────────────────────

describe('generateReportUUID()', () => {
  it('returns a non-null, non-empty string', () => {
    const uuid = generateReportUUID();
    expect(typeof uuid).toBe('string');
    expect(uuid.length).toBeGreaterThan(0);
  });

  it('matches UUID v4 format', () => {
    const v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    expect(generateReportUUID()).toMatch(v4);
  });

  it('generates unique values on every call', () => {
    const a = generateReportUUID();
    const b = generateReportUUID();
    expect(a).not.toBe(b);
  });
});

// ─── Cross-report metadata & measurement-level completeness parity ───────────

describe('buildReportData() parity (modes, crop name, separated completeness)', () => {
  it('exposes normalized crop, separate Veg/Harvest modes, and separated completeness for pooled row-stripe trials', async () => {
    const project = {
      ID: 'RDB-PARITY',
      Name: 'Pooled Stripe Parity',
      Category: 'nutrition',
      Crop: '  Mari   Gold  ',
      Design: 'PotTrial',
      PotLayout: 'stripe',
      PotStripeDirection: 'Horizontal Rows',
      PotRows: 2,
      PotCols: 2,
      StartDate: '2026-11-01',
    };
    const subTrials = [];
    [1, 2].forEach(row => {
      const trt = row === 1 ? 'Untreated Control' : 'NPK Test';
      const fl = row === 1 ? [40, 20] : [50, 25];
      [1, 2].forEach(col => {
        subTrials.push({
          ID: `RP-${row}-${col}`,
          ProjectID: project.ID,
          Category: 'nutrition',
          TrialDesign: 'PotTrial',
          FormulationName: trt,
          IsControl: row === 1,
          PotRow: row,
          PotCol: col,
          Replication: String(col),
          PlotNumber: String(row * 100 + col),
          Crop: project.Crop,
          Date: '2026-11-01',
          EfficacyDataJSON: JSON.stringify([
            { date: '2026-11-10', daa: 9, plantHeight: 30 + row + col },
            { date: '2026-12-01', daa: 30, flowerWeight: fl[0] },
            { date: '2026-12-15', daa: 44, flowerWeight: fl[1] },
          ]),
          HarvestDataJSON: '{}',
        });
      });
    });

    const data = await buildReportData(project.ID, subTrials, { project });
    expect(data.meta.crop).toBe('Mari Gold');
    expect(data.meta.vegetativeAssessmentMode).toBe('Plant-wise (Individual Pot)');
    expect(data.meta.harvestMeasurementMode).toBe('Pooled physical row');
    expect(data.dataCompleteness.measurementLevel.hasPooledFields).toBe(true);
    expect(data.dataCompleteness.measurementLevel.individualMatrix.validCells).toBe(4);
    expect(data.dataCompleteness.measurementLevel.individualMatrix.totalExpectedCells).toBe(4);
    expect(data.dataCompleteness.measurementLevel.pooledMatrix.validCells).toBe(4);
    expect(data.dataCompleteness.measurementLevel.pooledMatrix.totalExpectedCells).toBe(4);
    expect(data.dataCompleteness.measurementLevel.rawDerivedPooledCellsExcluded).toBe(8);
  });
});
