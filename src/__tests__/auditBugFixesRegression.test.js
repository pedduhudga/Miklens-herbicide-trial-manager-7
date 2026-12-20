import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const addConflictMock = vi.fn(async (obj) => obj.id);
const trialsToArrayMock = vi.fn(async () => [
  { ID: 'T-H1', Category: 'herbicide', FormulationName: 'F-Herb' },
  { ID: 'T-F1', Category: 'fungicide', FormulationName: 'F-Fung' },
]);

vi.mock('../services/dexieDB.js', () => ({
  db: {
    isOpen: vi.fn(() => true),
    open: vi.fn(async () => true),
    conflicts: { add: (...args) => addConflictMock(...args) },
    trials: { toArray: (...args) => trialsToArrayMock(...args) },
    projects: { toArray: vi.fn(async () => []) },
    formulations: { toArray: vi.fn(async () => []) },
    ingredients: { toArray: vi.fn(async () => []) },
    organisations: { toArray: vi.fn(async () => []) },
    syncQueue: {
      where: vi.fn(() => ({ equals: vi.fn(() => ({ toArray: vi.fn(async () => []) })) })),
    },
  },
  initOfflineDB: vi.fn(async () => true),
  storeKey: vi.fn((k) => String(k)),
  parseStoreKey: vi.fn((k) => String(k)),
}));

vi.mock('chart.js/auto', () => ({
  default: vi.fn().mockImplementation(() => ({
    destroy: vi.fn(),
    update: vi.fn(),
    data: {},
    options: {},
  })),
}));

import { getCategoryCollection } from '../services/firebase.js';
import { createConflict, loadOfflineData } from '../services/offlineStorage.js';
import { predictFormulationOutcome } from '../utils/formulationOptimizer.js';
import { detectAndExecuteAgronomicTool, toolParseVoiceScout } from '../services/aiTools.js';
import ChatArtifactRenderer from '../components/ChatArtifactRenderer.jsx';

describe('Audit Bug Fixes Regression Suite', () => {
  it('getCategoryCollection normalizes category casing to lowercase', () => {
    expect(getCategoryCollection('Fungicide', 'trials')).toBe('fungicide_trials');
    expect(getCategoryCollection(' HERBICIDE ', 'formulations')).toBe('formulations');
  });

  it('createConflict includes a unique id and loadOfflineData honors explicit categoryOverride', async () => {
    const id = await createConflict('trials', 'T-1', { Name: 'Local' }, { Name: 'Server' });
    expect(typeof id).toBe('string');
    expect(id.startsWith('conflict_')).toBe(true);
    expect(addConflictMock).toHaveBeenCalledTimes(1);
    expect(addConflictMock.mock.calls[0][0].id).toBe(id);

    const fungTrials = await loadOfflineData('trials', 'Fungicide');
    expect(fungTrials).toHaveLength(1);
    expect(fungTrials[0].ID).toBe('T-F1');
  });

  it('predictFormulationOutcome normalizes compatible units (1 L === 1000 ml)', () => {
    const ingredients = [
      { ID: 'I1', Name: 'Pelargonic Acid', Category: 'herbicide', Role: 'Active', CostPerKg: 500, Unit: 'L' },
    ];
    const formulations = [
      {
        ID: 'F1',
        Code: 'F1',
        Name: 'Formula 1',
        Category: 'herbicide',
        IngredientsJSON: JSON.stringify([{ ingredientId: 'I1', name: 'Pelargonic Acid', qty: 1000, unit: 'ml' }]),
      },
    ];
    const trials = [
      {
        ID: 'T1',
        Category: 'herbicide',
        FormulationID: 'F1',
        FormulationName: 'Formula 1',
        Dosage: '25 ml/L',
        EfficacyDataJSON: JSON.stringify([
          { daa: 0, weedCover: 100 },
          { daa: 14, weedCover: 10, controlPct: 90 },
        ]),
      },
    ];

    const prediction = predictFormulationOutcome({
      draftIngredients: [{ ingredientId: 'I1', name: 'Pelargonic Acid', qty: 1, unit: 'L' }],
      formulations,
      trials,
      ingredients,
      category: 'herbicide',
      targetDosage: 25,
    });

    expect(prediction.supportingAnalogTrials.length).toBe(1);
    expect(prediction.supportingAnalogTrials[0].similarity).toBeGreaterThanOrEqual(0.99);
  });

  it('routes ANOVA queries to run_anova_analysis and avoids false batch_repair_database triggers', async () => {
    const context = {
      activeCategory: 'herbicide',
      trials: [
        {
          ID: 'T1',
          Category: 'herbicide',
          FormulationName: 'F1',
          WeedSpecies: 'Bermuda',
          EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 88 }]),
        },
        {
          ID: 'T2',
          Category: 'herbicide',
          FormulationName: 'F2',
          WeedSpecies: 'Bermuda',
          EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 72 }]),
        },
      ],
      formulations: [],
      ingredients: [],
    };

    const anovaRes = await detectAndExecuteAgronomicTool(
      'Run a one-way ANOVA comparing our top formulations for Bermuda',
      context
    );
    expect(anovaRes).toBeTruthy();
    expect(anovaRes.toolName).toBe('run_anova_analysis');

    const adjuvantRes = await detectAndExecuteAgronomicTool('will an adjuvant fix it?', context);
    expect(adjuvantRes?.toolName).not.toBe('batch_repair_database');
  });

  it('toolParseVoiceScout respects activeCategory isolation', () => {
    const res = toolParseVoiceScout(
      { transcript: 'Applied on Alpha Plot, 85% control at 14 DAA' },
      {
        activeCategory: 'herbicide',
        trials: [
          { ID: 'T-F1', Category: 'fungicide', PlotName: 'Alpha Plot', Target: 'Rust' },
        ],
      }
    );
    expect(res.data?.matchedTrialId).toBeNull();
  });

  it('InChatTrialDoctorWidget hides 1-Click Auto-Fix on non-trial weather issues', () => {
    const html = renderToStaticMarkup(
      React.createElement(ChatArtifactRenderer, {
        artifactType: 'trial_doctor',
        data: {
          totalTrialsScanned: 5,
          healthyCount: 4,
          issueCount: 1,
          issues: [
            {
              id: 'w1',
              severity: 'warning',
              category: 'Weather',
              title: 'High Wind Forecast',
              description: 'Wind speed exceeds 15 km/h',
            },
          ],
        },
        onApplyDataFix: vi.fn(),
      })
    );
    expect(html).toContain('High Wind Forecast');
    expect(html).not.toContain('1-Click Auto-Fix');
  });
});
