import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ChatArtifactRenderer from '../components/ChatArtifactRenderer.jsx';
import { parseMessageContent } from '../utils/aiChatHelpers.js';
import { verifyEvidenceBeforeAnswer } from '../services/ai/evidenceVerifier.js';
import { sanitizeAiContent } from '../utils/sanitize.js';
import { sanitizeAiChatSessionForFirestore, validateFirestorePayload, fbSaveAiChatSession } from '../services/firebaseDB.js';

const setDocMock = vi.fn(async () => {});
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: vi.fn((_db, col, id) => ({ path: `${col}/${id}` })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  setDoc: (...args) => setDocMock(...args),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  writeBatch: vi.fn(),
  serverTimestamp: () => ({ _methodName: 'serverTimestamp' })
}));
vi.mock('../services/firebase.js', () => ({
  getFirebaseDB: () => ({}),
  getFirebaseAuth: () => ({ currentUser: { uid: 'test-uid' } }),
  COLLECTIONS: { aiChatSessions: 'aiChatSessions' },
  getCategoryCollection: vi.fn((cat, col) => `${cat}_${col}`)
}));

// Mock chart.js so it doesn't fail in node test environment
vi.mock('chart.js/auto', () => {
  return {
    default: vi.fn().mockImplementation(() => ({
      destroy: vi.fn(),
      toBase64Image: vi.fn(() => 'data:image/png;base64,mock')
    }))
  };
});

// Mock react-router-dom useNavigate
vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn()
}));

describe('ChatArtifactRenderer - Interactive In-Chat Visual Artifacts', () => {
  it('handles empty or unknown artifact gracefully', () => {
    const result = ChatArtifactRenderer({ artifactType: null, data: null });
    expect(result).toBe(null);

    const unknown = ChatArtifactRenderer({ artifactType: 'unknown', data: {} });
    expect(unknown).toBe(null);
  });

  it('renders dose-response interactive simulator structure', () => {
    const data = {
      formula: 'Glycyl',
      target: 'Bermudagrass',
      ed50: 12.5,
      currentDosage: 10,
      unit: 'ml/L'
    };

    const element = ChatArtifactRenderer({ artifactType: 'doseresponse', data });
    expect(element).toBeDefined();
    expect(element.props.data.formula).toBe('Glycyl');
    expect(element.props.data.ed50).toBe(12.5);
  });

  it('renders 1-click launch trial widget structure', () => {
    const data = {
      formula: 'Goweed Ultra',
      dosage: '40 ml/L',
      target: 'Cynodon dactylon',
      notes: 'Recommended candidate'
    };

    const element = ChatArtifactRenderer({ artifactType: 'launch_trial', data });
    expect(element).toBeDefined();
    expect(element.props.data.formula).toBe('Goweed Ultra');
  });

  it('renders formulation_portfolio and formulation_optimization cards without raw JSON leaks', () => {
    const portfolioArt = {
      artifactType: 'formulation_portfolio',
      category: 'herbicide',
      targetDosage: 25,
      targetUnit: 'ml/L',
      totalFormulations: 2,
      totalTrialsEvaluated: 8,
      avgCostAtTargetDose: 5.2,
      quadrantCounts: { star: 1, dosage_gap: 1, cost_heavy: 0, underperforming: 0 },
      formulations: [
        {
          formulationId: 'F10',
          formulationName: 'F10',
          quadrant: 'dosage_gap',
          weightedEfficacy: 81,
          ed90: 35,
          dosageGapRatio: 1.4,
          costPerLiter: 205,
          costAtEd90: 7.18,
          n: 5,
          confidence: 'High'
        }
      ]
    };

    const optArt = {
      artifactType: 'formulation_optimization',
      formulationName: 'F10',
      category: 'herbicide',
      targetDosage: 25,
      targetUnit: 'ml/L',
      baselineRow: { ed90: 35, costPerLiter: 205, n: 5, confidence: 'High' },
      baselinePrediction: {
        predictedEfficacyAtTarget: { estimate: 74, min: 70, max: 78 },
        costPerLiter: 205
      },
      optimizedPrediction: {
        predictedEfficacyAtTarget: { estimate: 91, min: 87, max: 95 },
        predictedEd90: 24.5,
        costPerLiter: 195,
        synergyAndAntagonismAlerts: [{ type: 'synergy', title: 'Penetrant synergy', detail: '+14% uptake' }],
        supportingAnalogTrials: [{ formulationId: 'S1', formulationName: 'F10-Star', similarityPct: 88, n: 4, weightedEfficacy: 92 }]
      },
      proposals: [
        {
          id: 'dosage_down',
          type: 'dosage_down',
          title: 'Dosage-Down Boost',
          rationale: 'Add organosilicone adjuvant to lower ED90 toward 25 ml/L'
        }
      ]
    };

    const portHtml = renderToStaticMarkup(
      React.createElement(ChatArtifactRenderer, { artifactType: 'formulation_portfolio', data: portfolioArt })
    );
    expect(portHtml).toContain('Formulation Portfolio');
    expect(portHtml).toContain('F10');
    expect(portHtml).toContain('35 ml/L');
    expect(portHtml).toContain('1.40×');
    expect(portHtml).not.toContain('"artifactType"');

    const optHtml = renderToStaticMarkup(
      React.createElement(ChatArtifactRenderer, { artifactType: 'formulation_optimization', data: optArt })
    );
    expect(optHtml).toContain('Cost-Dosage Optimization Plan: F10');
    expect(optHtml).toContain('Dosage-Down Boost');
    expect(optHtml).toContain('91%');
    expect(optHtml).not.toContain('"artifactType"');

    const fallbackHtml = renderToStaticMarkup(
      React.createElement(ChatArtifactRenderer, { artifactType: 'custom_summary', data: { summary: 'Human readable summary' } })
    );
    expect(fallbackHtml).toContain('Human readable summary');
    expect(fallbackHtml).not.toContain('"artifactType"');
  });

  it('extracts formulation_portfolio and formulation_optimization artifact blocks cleanly without duplicating raw JSON text', () => {
    const md = `### 🧪 Formulation Cost-Dosage Optimizer\n\nSummary text.\n\n\`\`\`artifact\n{"artifactType":"formulation_optimization","formulationName":"F10","proposals":[]}\n\`\`\``;
    const parts = parseMessageContent(md);
    expect(parts.some(p => p.type === 'artifact' && p.artifactType === 'formulation_optimization')).toBe(true);
    const joinedText = parts.filter(p => p.type === 'text').map(p => p.text).join('\n');
    expect(joinedText).not.toContain('"artifactType"');
    expect(joinedText).toContain('Summary text.');
  });

  it('never produces non-empty Evidence Verification Alert issues when Scientific Tool prose omits trial links', () => {
    const ev = verifyEvidenceBeforeAnswer({
      responseText: 'Calculated ED90 for F10 is 35 ml/L with 85% efficacy.',
      trials: [],
      formulations: [{ Name: 'F10', Category: 'herbicide' }],
      activeCategory: 'herbicide'
    });
    const validIssues = (ev.issues || []).filter(iss => iss && typeof iss.message === 'string' && iss.message.trim().length > 0);
    expect(validIssues).toHaveLength(0);
  });

  it('sanitizes Firestore chat sessions with zero nested arrays and renders tested dose / pending badges cleanly', () => {
    const payload = {
      id: 'sess_1',
      messages: [
        {
          role: 'assistant',
          content: 'Summary',
          artifact: {
            artifactType: 'comparison_table',
            rows: [
              ['BPD', 87.4, 'Star'],
              ['GMEA 4', 97.9, 'Dosage Gap']
            ],
            formulations: [
              { formulationName: 'BPD', trialDetails: [{ trialId: 'T1' }, ['nested']] }
            ]
          }
        }
      ]
    };

    const sanitized = sanitizeAiChatSessionForFirestore(payload);
    // Recursively assert zero array elements are themselves arrays
    const assertNoNestedArrays = (val) => {
      if (Array.isArray(val)) {
        val.forEach(item => {
          expect(Array.isArray(item)).toBe(false);
          assertNoNestedArrays(item);
        });
      } else if (val && typeof val === 'object') {
        Object.values(val).forEach(assertNoNestedArrays);
      }
    };
    assertNoNestedArrays(sanitized);
    expect(sanitized.messages[0].artifact.formulations[0].trialDetails).toBeUndefined();

    const portfolioHtml = renderToStaticMarkup(
      React.createElement(ChatArtifactRenderer, {
        artifactType: 'formulation_portfolio',
        data: {
          category: 'herbicide',
          targetDosage: 25,
          targetUnit: 'ml/L',
          quadrantCounts: { star: 0, dosage_gap: 1, cost_heavy: 0, underperforming: 0 },
          formulations: [
            { formulationId: 'G4', formulationName: 'GMEA 4', quadrant: 'dosage_gap', weightedEfficacy: 97.9, ed90: null, avgTestedDosage: 40, n: 1, confidence: 'Low' },
            { formulationId: 'F10', formulationName: 'F10', quadrant: 'pending', weightedEfficacy: null, pendingEvaluation: true, n: 0, confidence: 'Low' }
          ]
        }
      })
    );
    expect(portfolioHtml).toContain('tested @ 40 ml/L');
    expect(portfolioHtml).toContain('Pending (0d)');
    expect(portfolioHtml).toContain('Pending evaluation');
  });

  it('URL-encodes internal focus links with spaces before Markdown parsing', () => {
    const md = 'Check [🧪 Formula: GMEA 4](#/formulations?focus=GMEA 4) and [🔬 Trial: Demo (new 8)](#/trials?focus=new 8).';
    const html = sanitizeAiContent(md);
    expect(html).toContain('href="#/formulations?focus=GMEA%204"');
    expect(html).toContain('href="#/trials?focus=new%208"');
    expect(html).toContain('<a ');
  });

  it('deep-sanitizes multi-level nested arrays, NaN/Infinity, functions, symbols, and class instances from AI chat sessions', () => {
    class SyntheticInstance { constructor() { this.flag = true; } }
    const deepPayload = {
      id: 'sess_deep',
      messages: [
        {
          role: 'assistant',
          content: 'Analysis',
          fnField: () => 'bad',
          symField: Symbol('bad'),
          nanField: Number.NaN,
          infField: Number.POSITIVE_INFINITY,
          instField: new SyntheticInstance(),
          undefField: undefined,
          toolResult: {
            toolName: 'multi_tool_bundle',
            steps: [
              {
                rows: [
                  [['a1', 'a2'], ['b1', 'b2', undefined, Number.NaN, () => {}, new SyntheticInstance()]]
                ],
                observations: [[{ daa: 14 }, { daa: 21 }]],
                ingredients: [[{ name: 'Active X', qty: 100 }]],
                tables: { matrix: [[1, [2, [3]]]] }
              }
            ]
          },
          artifact: {
            artifactType: 'multi_tool_bundle',
            steps: [
              {
                stepNumber: 1,
                artifact: {
                  artifactType: 'formulation_portfolio',
                  rows: [[10, 20], [30, 40]]
                }
              }
            ]
          }
        }
      ]
    };

    const sanitized = sanitizeAiChatSessionForFirestore(deepPayload);
    const walkAndAssertSafe = (val) => {
      expect(val).not.toBeUndefined();
      expect(typeof val).not.toBe('function');
      expect(typeof val).not.toBe('symbol');
      if (typeof val === 'number') {
        expect(Number.isFinite(val)).toBe(true);
      }
      if (Array.isArray(val)) {
        val.forEach(item => {
          expect(Array.isArray(item)).toBe(false);
          walkAndAssertSafe(item);
        });
      } else if (val && typeof val === 'object') {
        const proto = Object.getPrototypeOf(val);
        expect(proto === Object.prototype || proto === null || val instanceof Date).toBe(true);
        Object.values(val).forEach(walkAndAssertSafe);
      }
    };

    walkAndAssertSafe(sanitized);
    expect(sanitized.messages[0].fnField).toBeUndefined();
    expect(sanitized.messages[0].symField).toBeUndefined();
    expect(sanitized.messages[0].nanField).toBeUndefined();
    expect(sanitized.messages[0].infField).toBeUndefined();
    expect(sanitized.messages[0].instField).toBeUndefined();
  });

  it('renders Pending (0d) for baseline-only historical proof analogs and distinguishes net vs gross cost deltas with currency', () => {
    const html = renderToStaticMarkup(
      React.createElement(ChatArtifactRenderer, {
        artifactType: 'formulation_optimization',
        data: {
          formulationName: 'FormulaAlpha',
          category: 'herbicide',
          targetDosage: 25,
          targetUnit: 'ml/L',
          baselineRow: { ed90: 35, confidence: 'Medium', n: 4, costPerLiter: 300 },
          optimizedPrediction: {
            predictedEfficacyAtTarget: { estimate: 90 },
            predictedEd90: 24.5,
            costPerLiter: 320,
            supportingAnalogTrials: [
              { formulationId: 'AN_OK', formulationName: 'AnalogValid', similarityPct: 88, n: 3, weightedEfficacy: 91 },
              { formulationId: 'AN_0D', formulationName: 'AnalogBaseline', similarityPct: 92, n: 1, weightedEfficacy: 0, pendingEvaluation: true }
            ]
          },
          proposals: [
            { id: 'dosage_down', type: 'dosage_down', title: 'Dosage-Down Boost', rationale: 'Add adjuvant', costDeltaPerL: 20 },
            { id: 'cost_down', type: 'cost_down', title: 'Cost-Down Reformulation (₹35.00/L gross reduction)', rationale: 'Trim solvent', costDeltaPerL: -35 }
          ]
        }
      })
    );

    expect(html).toContain('Pending (0d)');
    expect(html).not.toContain('>0%<');
    expect(html).toContain('Net Cost Delta');
    expect(html).toContain('-₹15.00/L');
    expect(html).toContain('Net across combined proposals');
    expect(html).toContain('₹35.00/L gross reduction');
  });

  it('validates the exact payload passed by fbSaveAiChatSession to setDoc has zero nested arrays and distinguishes baseline 0d from true 0% efficacy', async () => {
    setDocMock.mockClear();
    const sent = { _methodName: 'serverTimestamp' };
    const reactEl = React.createElement('div', null, 'badge');
    const complexSession = {
      id: 'sess_setdoc_check',
      category: 'herbicide',
      messages: [
        {
          role: 'assistant',
          content: 'Result',
          reactLeak: reactEl,
          sentInArr: [sent, ['nested1', ['nested2']], () => {}, Number.NaN],
          artifact: {
            artifactType: 'multi_tool_bundle',
            steps: [
              {
                rows: [[1, 2], [3, [4, 5]]]
              }
            ]
          }
        }
      ]
    };

    await fbSaveAiChatSession(complexSession, 'user-1');
    expect(setDocMock).toHaveBeenCalledTimes(1);
    const writtenRecord = setDocMock.mock.calls[0][1];
    const issues = validateFirestorePayload(writtenRecord);
    expect(issues).toEqual([]);

    // Confirm legitimate 0% post-application analog is NOT suppressed, while isBaselineOnly / primaryScore:null IS Pending (0d)
    const html = renderToStaticMarkup(
      React.createElement(ChatArtifactRenderer, {
        artifactType: 'formulation_optimization',
        data: {
          formulationName: 'FormulaCheck',
          category: 'herbicide',
          targetDosage: 25,
          targetUnit: 'ml/L',
          baselineRow: { ed90: null, confidence: 'Medium', n: 3, costPerLiter: 100 },
          optimizedPrediction: {
            predictedEfficacyAtTarget: { estimate: 80 },
            supportingAnalogTrials: [
              { formulationId: 'ZERO_REAL', formulationName: 'PostAppZero', similarityPct: 80, n: 2, weightedEfficacy: 0, primaryScore: 0, isBaselineOnly: false },
              { formulationId: 'BASE_0D', formulationName: 'BaselineZero', similarityPct: 85, n: 0, weightedEfficacy: null, primaryScore: null, isBaselineOnly: true }
            ]
          },
          proposals: []
        }
      })
    );
    expect(html).toContain('PostAppZero');
    expect(html).toContain('>0%<');
    expect(html).toContain('BaselineZero');
    expect(html).toContain('Pending (0d)');
  });

  it('persists a multi_tool_bundle session with formulation_portfolio and formulation_optimization artifacts through JSON round-trip with zero invalid Firestore entities', async () => {
    setDocMock.mockClear();
    const { detectAndExecuteAgronomicTool } = await import('../services/aiTools.js');
    const context = {
      activeCategory: 'herbicide',
      ingredients: [
        { Name: 'Active Synth', Category: 'herbicide', Cost: 500, Unit: 'L' },
        { Name: 'Adjuvant Synth', Category: 'herbicide', Cost: 750, Unit: 'L' },
        { Name: 'Carrier Water', Category: 'herbicide', Cost: 5, Unit: 'L' }
      ],
      formulations: [
        {
          ID: 'F_SYNTH_1',
          Name: 'SynthBundleOne',
          Code: 'SB-1',
          Category: 'herbicide',
          IngredientsJSON: JSON.stringify([
            { name: 'Active Synth', quantity: 300, unit: 'ml' },
            { name: 'Carrier Water', quantity: 700, unit: 'ml' }
          ])
        },
        {
          ID: 'F_SYNTH_2',
          Name: 'SynthBundleTwo',
          Code: 'SB-2',
          Category: 'herbicide',
          IngredientsJSON: JSON.stringify([
            { name: 'Active Synth', quantity: 280, unit: 'ml' },
            { name: 'Adjuvant Synth', quantity: 40, unit: 'ml' },
            { name: 'Carrier Water', quantity: 680, unit: 'ml' }
          ])
        }
      ],
      trials: [
        { ID: 'C1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'Untreated', IsControl: true },
        { ID: 'T1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'SynthBundleOne', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 72 }]) },
        { ID: 'T2', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'SynthBundleOne', Dosage: '35 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 91 }]) },
        { ID: 'T3', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'SynthBundleTwo', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 92 }]) }
      ]
    };

    const executed = await detectAndExecuteAgronomicTool(
      'Which of my herbicide formulations are closest to working at 25 ml/L? and Optimize SynthBundleOne formula for 25 ml/L',
      context
    );
    expect(executed?.toolName).toBe('multi_tool_bundle');

    const bundleSession = {
      id: 'sess_bundle_persist',
      category: 'herbicide',
      updatedAt: Date.now(),
      messages: [
        { role: 'user', content: 'Analyze and optimize' },
        {
          role: 'assistant',
          content: 'Summary',
          artifact: executed.result.artifact,
          meta: {
            provenance: 'Scientific Tool',
            duration: '0.1s'
          }
        }
      ]
    };

    await fbSaveAiChatSession(bundleSession, 'test-uid');
    expect(setDocMock).toHaveBeenCalledTimes(1);
    const written = setDocMock.mock.calls[0][1];
    expect(validateFirestorePayload(written)).toEqual([]);

    const assertNoNestedArrays = (node) => {
      if (Array.isArray(node)) {
        node.forEach(item => {
          expect(Array.isArray(item)).toBe(false);
          assertNoNestedArrays(item);
        });
      } else if (node && typeof node === 'object') {
        Object.values(node).forEach(assertNoNestedArrays);
      }
    };
    assertNoNestedArrays(written);
  });

  it('renders Full-Database Query (data_table) with aligned 5 columns and never omits Trial / Treatment', () => {
    const html = renderToStaticMarkup(
      React.createElement(ChatArtifactRenderer, {
        artifactType: 'data_table',
        data: {
          title: 'Full-Database Query (2/10 HERBICIDE Trials)',
          rows: [
            { trialId: 'TID_1', treatment: 'Synth Alpha', target: 'Bermuda Grass', dosage: '25 ml/L', efficacy: 88, duration: 28 },
            { trialId: 'TID_2', formulation: 'Synth Fallback', target: 'Broadleaf', dosage: '30 ml/L', efficacy: 91, duration: 0 }
          ]
        }
      })
    );
    expect(html).toContain('Trial / Treatment');
    expect(html).toContain('Synth Alpha');
    expect(html).toContain('Synth Fallback');
    expect(html).toContain('Bermuda Grass');
    expect(html).toContain('88%');
    expect(html).toContain('28d');
    const thCount = (html.match(/<th\b/g) || []).length;
    const tdCount = (html.match(/<td\b/g) || []).length;
    expect(thCount).toBe(5);
    expect(tdCount).toBe(10);
  });
});
