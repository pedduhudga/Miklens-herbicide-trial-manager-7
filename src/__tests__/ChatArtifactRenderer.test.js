import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ChatArtifactRenderer from '../components/ChatArtifactRenderer.jsx';
import { parseMessageContent } from '../utils/aiChatHelpers.js';
import { verifyEvidenceBeforeAnswer } from '../services/ai/evidenceVerifier.js';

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
});
