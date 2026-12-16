import { describe, it, expect, vi } from 'vitest';
import { generatePhenotypeHeatmap } from '../utils/phenotyping.js';
import { toolEvaluateColbyAndCost } from '../services/aiTools.js';
import { exportFormulationDossier } from '../services/formulationDossier.js';

describe('Codebase Audit Regression Fixes', () => {
  it('generatePhenotypeHeatmap processes green & necrotic pixels without ReferenceError on exr', () => {
    const pixels = new Uint8ClampedArray([
      30, 160, 30, 255,   // green foliage
      180, 110, 40, 255,  // necrotic foliage
      150, 80, 70, 255,   // high ExR desiccation
      20, 20, 20, 255     // background
    ]);

    const mockCtx = {
      drawImage: vi.fn(),
      getImageData: () => ({ data: pixels }),
      putImageData: vi.fn()
    };
    const mockCanvas = {
      width: 2,
      height: 2,
      getContext: () => mockCtx,
      toDataURL: () => 'data:image/jpeg;base64,ok'
    };

    const origDocument = globalThis.document;
    globalThis.document = {
      createElement: () => mockCanvas
    };

    try {
      const result = generatePhenotypeHeatmap({ width: 2, height: 2 });
      expect(result).toBe('data:image/jpeg;base64,ok');
      expect(mockCtx.putImageData).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.document = origDocument;
    }
  });

  it('toolEvaluateColbyAndCost detects duplicate formulations cleanly without ReferenceError', async () => {
    const ingredients = [{ name: 'Glyphosate 41% SL', quantity: 500, unit: 'ml' }];
    const existingFormulations = [
      {
        ID: 'F1',
        Name: 'Glyphosate Standard',
        Category: 'herbicide',
        IngredientsJSON: JSON.stringify([{ name: 'Glyphosate 41% SL', quantity: 500, unit: 'ml' }])
      }
    ];

    const res = await toolEvaluateColbyAndCost(
      { ingredients, targetSpecies: 'Echinochloa crus-galli' },
      { trials: [], ingredients: [], formulations: existingFormulations, activeCategory: 'herbicide' }
    );

    expect(res.success).toBe(true);
    expect(res.data.isDuplicate).toBe(true);
    expect(res.data.duplicateName).toBe('Glyphosate Standard');
  });

  it('exportFormulationDossier renders valid HTML without undefined metrics or double percent signs', () => {
    let writtenHtml = '';
    const mockIframe = {
      style: {},
      setAttribute: vi.fn(),
      set srcdoc(val) { writtenHtml = val; },
      get srcdoc() { return writtenHtml; },
    };
    const origDocument = globalThis.document;
    globalThis.document = {
      createElement: vi.fn(() => mockIframe),
      body: {
        appendChild: vi.fn(() => {
          mockIframe.contentWindow = { print: vi.fn(), focus: vi.fn() };
          mockIframe.onload?.();
        }),
        removeChild: vi.fn(),
      },
    };

    try {
      exportFormulationDossier(
        {
          ID: 'FORM-1',
          Code: 'MB-101',
          Name: 'Test Herbicide Mix',
          IngredientsJSON: JSON.stringify([{ name: 'Active A', quantity: 100, unit: 'ml' }])
        },
        [
          {
            ID: 'T1',
            Category: 'herbicide',
            FormulationID: 'FORM-1',
            FormulationName: 'Test Herbicide Mix',
            Result: 'Excellent',
            EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 85 }])
          }
        ],
        [],
        'herbicide',
        []
      );

      expect(writtenHtml).toContain('1 of 1 trials rated Good/Exc');
      expect(writtenHtml).toContain('1 Microplot • 0 Large Field');
      expect(writtenHtml).toContain('85%');
      expect(writtenHtml).not.toContain('85%%');
    } finally {
      globalThis.document = origDocument;
    }
  });
});
