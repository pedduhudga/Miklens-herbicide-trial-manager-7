import { describe, it, expect } from 'vitest';
import {
  classifyFunctionalRole,
  analyzeIngredientEffects,
  predictFormulationOutcome,
  generateOptimizationProposals
} from '../utils/formulationOptimizer.js';
import {
  toolAnalyzeFormulationPortfolio,
  toolOptimizeFormulationForTarget,
  detectAndExecuteAgronomicTool
} from '../services/aiTools.js';
import {
  analyzeFormulationPortfolioAction,
  optimizeFormulationForTargetAction
} from '../services/aiActionHandlers.js';

const sampleIngredients = [
  { ID: 'ING1', Name: 'Glufosinate Tech', Category: 'herbicide', Type: 'Active', Cost: 500, Unit: 'L' },
  { ID: 'ING2', Name: 'Silicone Penetrant', Category: 'herbicide', Type: 'Adjuvant', Cost: 800, Unit: 'L' },
  { ID: 'ING3', Name: 'Expensive Glycol Solvent', Category: 'herbicide', Type: 'Solvent', Cost: 600, Unit: 'L' },
  { ID: 'ING4', Name: 'De-Ionized Water Carrier', Category: 'herbicide', Type: 'Solvent', Cost: 20, Unit: 'L' }
];

const sampleFormulations = [
  {
    ID: 'F1',
    Name: 'BaseSolo',
    Category: 'herbicide',
    IngredientsJSON: JSON.stringify([
      { name: 'Glufosinate Tech', quantity: 400, unit: 'ml' },
      { name: 'Expensive Glycol Solvent', quantity: 600, unit: 'ml' }
    ])
  },
  {
    ID: 'F2',
    Name: 'BoostLow',
    Category: 'herbicide',
    IngredientsJSON: JSON.stringify([
      { name: 'Glufosinate Tech', quantity: 400, unit: 'ml' },
      { name: 'Silicone Penetrant', quantity: 20, unit: 'ml' },
      { name: 'De-Ionized Water Carrier', quantity: 580, unit: 'ml' }
    ])
  },
  {
    ID: 'F3',
    Name: 'BoostHeavy',
    Category: 'herbicide',
    IngredientsJSON: JSON.stringify([
      { name: 'Glufosinate Tech', quantity: 700, unit: 'ml' },
      { name: 'De-Ionized Water Carrier', quantity: 300, unit: 'ml' }
    ])
  }
];

const cleanW = JSON.stringify({ temp: 26, wind: 5, humidity: 60, rain: false });

const sampleTrials = [
  { ID: 'CTRL', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'Check', IsControl: true },

  // BaseSolo (without Silicone Penetrant): needs 36 ml/L for ED90, 72% at 25 ml/L
  { ID: 'T1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BaseSolo', Dosage: '15 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 48 }]), WeatherJSON: cleanW },
  { ID: 'T2', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BaseSolo', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 72 }]), WeatherJSON: cleanW },
  { ID: 'T3', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BaseSolo', Dosage: '36 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 90 }]), WeatherJSON: cleanW },

  // BoostLow (with Silicone Penetrant): reaches 92% at 25 ml/L, ED90 ~ 23.5 ml/L
  { ID: 'T4', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BoostLow', Dosage: '15 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 68 }]), WeatherJSON: cleanW },
  { ID: 'T5', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BoostLow', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 92 }]), WeatherJSON: cleanW },
  { ID: 'T6', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BoostLow', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 93 }]), WeatherJSON: cleanW },
  { ID: 'T7', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BoostLow', Dosage: '35 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 96 }]), WeatherJSON: cleanW },

  // BoostHeavy (700ml vs 400ml Glufosinate Tech -> negligible +1% gain over 400ml at 25 ml/L? Actually lower than BoostLow without penetrant!)
  { ID: 'T8', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BoostHeavy', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 73 }]), WeatherJSON: cleanW }
];

describe('Phase 13 Item 2: Cross-Trial Ingredient Attribution & What-If Optimizer', () => {
  it('classifies detailed functional ingredient roles cleanly across agrochemical terms', () => {
    expect(classifyFunctionalRole({ Name: 'Silicone Penetrant', Type: 'Adjuvant' }, 'herbicide')).toBe('surfactant/adjuvant');
    expect(classifyFunctionalRole({ Name: 'De-Ionized Water Carrier' }, 'herbicide')).toBe('solvent');
    expect(classifyFunctionalRole({ Name: 'Xanthan Gum Buffer Stabilizer' }, 'herbicide')).toBe('stabilizer');
    expect(classifyFunctionalRole({ Name: 'Seaweed Extract Ascophyllum' }, 'biostimulant')).toBe('nutrient/bio-active');
    expect(classifyFunctionalRole({ Name: 'Azoxystrobin Tech', Type: 'Active' }, 'fungicide')).toBe('active');
  });

  it('analyzes ingredient lift, ED90 shift, role summary, and over-dosing diminishing returns', () => {
    const effects = analyzeIngredientEffects({
      trials: sampleTrials,
      formulations: sampleFormulations,
      ingredients: sampleIngredients,
      category: 'herbicide',
      targetDosage: 25,
      targetUnit: 'ml/L'
    });

    const penetrant = effects.ingredients.find(i => i.name === 'Silicone Penetrant');
    expect(penetrant).toBeDefined();
    expect(penetrant.role).toBe('surfactant/adjuvant');
    expect(penetrant.sampleSize).toBe(4);
    expect(penetrant.efficacyLiftAtTarget).toBeGreaterThan(15);
    expect(penetrant.ed90Shift).toBeLessThan(0); // Reduces ED90 compared to formulas without it

    const tech = effects.ingredients.find(i => i.name === 'Glufosinate Tech');
    expect(tech.diminishingReturns).toBe(true); // 700ml gives 73% vs 400ml BaseSolo 72% (<=2% gain)
    expect(tech.diminishingReturnsNote).toContain('Over-dosing signal');
    expect(effects.roleSummary.length).toBeGreaterThanOrEqual(2);
  });

  it('predicts formulation outcome via ingredient similarity, lift deltas, synergy alerts, and confidence', () => {
    const prediction = predictFormulationOutcome({
      draftIngredients: [
        { name: 'Glufosinate Tech', quantity: 400, unit: 'ml' },
        { name: 'Silicone Penetrant', quantity: 20, unit: 'ml' },
        { name: 'De-Ionized Water Carrier', quantity: 580, unit: 'ml' }
      ],
      formulations: sampleFormulations,
      trials: sampleTrials,
      ingredients: sampleIngredients,
      category: 'herbicide',
      targetDosage: 25,
      targetUnit: 'ml/L'
    });

    expect(prediction.predictedEfficacyAtTarget.estimate).toBeGreaterThanOrEqual(85);
    expect(prediction.predictedEfficacyAtTarget.min).toBeLessThanOrEqual(prediction.predictedEfficacyAtTarget.estimate);
    expect(prediction.predictedEfficacyAtTarget.max).toBeGreaterThanOrEqual(prediction.predictedEfficacyAtTarget.estimate);
    expect(prediction.predictedEd90).toBeLessThanOrEqual(26);
    expect(prediction.costPerLiter).toBeGreaterThan(0);
    expect(prediction.costAtTargetDose).toBeGreaterThan(0);
    expect(prediction.confidence).toBe('High');
    expect(prediction.supportingAnalogTrials.length).toBeGreaterThan(0);
    expect(prediction.supportingAnalogTrials[0].formulationName).toBe('BoostLow');
  });

  it('generates dosage-down, cost-down, and 4-arm RCBD validation proposals for dosage-gap / cost-heavy formulas', () => {
    const res = generateOptimizationProposals({
      formulation: sampleFormulations[0], // BaseSolo: no penetrant + expensive glycol solvent
      trials: sampleTrials,
      formulations: sampleFormulations,
      ingredients: sampleIngredients,
      category: 'herbicide',
      targetDosage: 25,
      targetUnit: 'ml/L'
    });

    expect(res.formulationName).toBe('BaseSolo');
    expect(res.proposals.length).toBe(3);

    const dosageDown = res.proposals.find(p => p.type === 'dosage_down');
    expect(dosageDown).toBeDefined();
    expect(dosageDown.proposedIngredients.some(i => i.name === 'Silicone Penetrant')).toBe(true);

    const costDown = res.proposals.find(p => p.type === 'cost_down');
    expect(costDown).toBeDefined();
    expect(costDown.costDeltaPerL).toBeLessThan(0);

    const protocol = res.proposals.find(p => p.type === 'validation_protocol');
    expect(protocol).toBeDefined();
    expect(protocol.design).toBe('RCBD');
    expect(protocol.arms).toHaveLength(4);
    expect(protocol.arms.map(a => a.label)).toEqual([
      'Current @ Target',
      'Current @ High',
      'Optimized @ Target',
      'Standard Check'
    ]);
  });

  it('handles empty drafts and zero historical trials gracefully without NaN or crashes', () => {
    const emptyPred = predictFormulationOutcome({ draftIngredients: [] });
    expect(emptyPred.predictedEfficacyAtTarget.estimate).toBeNull();
    expect(emptyPred.predictedEd90).toBeNull();
    expect(emptyPred.confidence).toBe('Low');
    expect(emptyPred.n).toBe(0);

    const noHistoryPred = predictFormulationOutcome({
      draftIngredients: [{ name: 'Novel Molecule X', quantity: 100, unit: 'ml' }],
      trials: [],
      formulations: [],
      ingredients: [],
      category: 'fungicide'
    });
    expect(noHistoryPred.category).toBe('fungicide');
    expect(noHistoryPred.predictedEfficacyAtTarget.estimate).toBeNull();
    expect(noHistoryPred.confidence).toBe('Low');

    const emptyProposals = generateOptimizationProposals({
      formulation: { ID: 'N1', Name: 'EmptyForm', IngredientsJSON: '[]' },
      category: 'nutrition'
    });
    expect(emptyProposals.proposals.some(p => p.type === 'validation_protocol')).toBe(true);
  });

  it('exposes grounded analyze_formulation_portfolio and optimize_formulation_for_target AI tools and action handlers', async () => {
    const context = {
      trials: sampleTrials,
      formulations: sampleFormulations,
      ingredients: sampleIngredients,
      activeCategory: 'herbicide'
    };

    const portTool = await toolAnalyzeFormulationPortfolio({ targetDosage: 25, targetUnit: 'ml/L' }, context);
    expect(portTool.success).toBe(true);
    expect(portTool.data.dosageGapCandidates.some(f => f.formulationName === 'BaseSolo')).toBe(true);
    expect(portTool.data.starFormulations.some(f => f.formulationName === 'BoostLow')).toBe(true);

    const optTool = await toolOptimizeFormulationForTarget({ formulaName: 'BaseSolo', targetDosage: 25, targetUnit: 'ml/L' }, context);
    expect(optTool.success).toBe(true);
    expect(optTool.data.formulationName).toBe('BaseSolo');
    expect(optTool.data.proposals.length).toBe(3);

    const routedPort = await detectAndExecuteAgronomicTool('Analyze formulation portfolio at 25 ml/L', context);
    expect(routedPort?.toolName).toBe('analyze_formulation_portfolio');
    expect(routedPort?.result?.success).toBe(true);

    const routedOpt = await detectAndExecuteAgronomicTool('Optimize BaseSolo for 25 ml/L', context);
    expect(routedOpt?.toolName).toBe('optimize_formulation_for_target');
    expect(routedOpt?.result?.data?.formulationName).toBe('BaseSolo');

    const viaAction = await optimizeFormulationForTargetAction({ formulaName: 'BaseSolo', targetDosage: 25 }, context);
    const portAction = await analyzeFormulationPortfolioAction({ targetDosage: 25 }, context);
    expect(viaAction.success).toBe(true);
    expect(portAction.success).toBe(true);
  });

  it('matches F10 accurately over GMEA 4, handles combined portfolio+optimize prompts, and never defaults to unrelated formulas', async () => {
    const f10Formulations = [
      { ID: 'G4', Name: 'GMEA 4', Code: 'GMEA-4', Category: 'herbicide', IngredientsJSON: JSON.stringify([{ name: 'Glufosinate Tech', quantity: 300, unit: 'ml' }]) },
      { ID: 'F10_ID', Name: 'F10', Code: 'F-10', Category: 'herbicide', IngredientsJSON: JSON.stringify([{ name: 'Glufosinate Tech', quantity: 450, unit: 'ml' }]) }
    ];
    const f10Trials = [
      { ID: 'CTRL', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'Check', IsControl: true },
      { ID: 'GT1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'GMEA 4', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 60 }]) },
      { ID: 'FT1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'F10', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 75 }]) },
      { ID: 'FT2', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'F10', Dosage: '35 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 91 }]) }
    ];
    const ctx = { trials: f10Trials, formulations: f10Formulations, ingredients: sampleIngredients, activeCategory: 'herbicide' };

    const single = await detectAndExecuteAgronomicTool('Optimize F10 formula for 25 ml/L', ctx);
    expect(single?.toolName).toBe('optimize_formulation_for_target');
    expect(single?.result?.data?.formulationName).toBe('F10');
    expect(single?.result?.data?.formulationName).not.toBe('GMEA 4');

    const combined = await detectAndExecuteAgronomicTool(
      'Which of my herbicide formulations are closest to working at 25 ml/L? and Optimize F10 formula for 25 ml/L',
      ctx
    );
    expect(combined?.toolName).toBe('multi_tool_bundle');
    expect(combined?.result?.data?.steps?.map(s => s.toolName)).toEqual([
      'analyze_formulation_portfolio',
      'optimize_formulation_for_target'
    ]);
    expect(combined?.result?.artifact?.steps?.[1]?.data?.formulationName).toBe('F10');

    const missing = await detectAndExecuteAgronomicTool('Optimize MissingFormula99 for 25 ml/L', ctx);
    expect(missing?.toolName).toBe('optimize_formulation_for_target');
    expect(missing?.result?.data?.needsClarification).toBe(true);
    expect(missing?.result?.data?.closestMatches?.length).toBeGreaterThan(0);
    expect(missing?.result?.data?.formulationName).toBeUndefined();
  });

  it('normalizes mixed ingredient units (L vs ml) so cost-down plateaus never print 0.05ml and excludes 0-day analogs', () => {
    const ings = [
      { Name: 'Pelargonic acid', Category: 'herbicide', Cost: 600, Unit: 'L' },
      { Name: 'Water', Category: 'herbicide', Cost: 2, Unit: 'L' }
    ];
    const forms = [
      {
        ID: 'P_LOW',
        Name: 'Pelargonic Low',
        Category: 'herbicide',
        IngredientsJSON: JSON.stringify([
          { name: 'Pelargonic acid', quantity: 0.05, unit: 'L' },
          { name: 'Water', quantity: 950, unit: 'ml' }
        ])
      },
      {
        ID: 'P_HIGH',
        Name: 'Pelargonic High',
        Category: 'herbicide',
        IngredientsJSON: JSON.stringify([
          { name: 'Pelargonic acid', quantity: 200, unit: 'ml' },
          { name: 'Water', quantity: 800, unit: 'ml' }
        ])
      },
      {
        ID: 'F10_0D',
        Name: 'F10 Pending',
        Category: 'herbicide',
        IngredientsJSON: JSON.stringify([
          { name: 'Pelargonic acid', quantity: 180, unit: 'ml' },
          { name: 'Water', quantity: 820, unit: 'ml' }
        ])
      }
    ];
    const trls = [
      { ID: 'C', ProjectID: 'P', Category: 'herbicide', FormulationName: 'Check', IsControl: true },
      { ID: 'TL1', ProjectID: 'P', Category: 'herbicide', FormulationName: 'Pelargonic Low', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 86 }]) },
      { ID: 'TH1', ProjectID: 'P', Category: 'herbicide', FormulationName: 'Pelargonic High', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 87 }]) },
      { ID: 'T0D', ProjectID: 'P', Category: 'herbicide', FormulationName: 'F10 Pending', Dosage: '25 ml/L', FinalEfficacy: 0, EfficacyDataJSON: JSON.stringify([{ daa: 0, weedCover: 90 }]) }
    ];

    const opt = generateOptimizationProposals({
      formulation: forms[1],
      trials: trls,
      formulations: forms,
      ingredients: ings,
      category: 'herbicide',
      targetDosage: 25,
      targetUnit: 'ml/L'
    });

    const costProposal = opt.proposals.find(p => p.id === 'cost_down');
    expect(costProposal).toBeDefined();
    expect(costProposal.rationale).toContain('200ml to 150ml');
    expect(costProposal.rationale).not.toContain('0.05ml');

    const pred = predictFormulationOutcome({
      draftIngredients: JSON.parse(forms[2].IngredientsJSON),
      formulations: forms,
      trials: trls,
      ingredients: ings,
      category: 'herbicide',
      targetDosage: 25,
      targetUnit: 'ml/L'
    });
    expect(pred.supportingAnalogTrials.some(a => a.formulationName === 'F10 Pending')).toBe(false);
    expect(costProposal.title).toContain('₹');
  });

  it('omits N/A placeholders from portfolio summaries and avoids duplicating step summaries in multi_tool_bundle', async () => {
    const ings = [
      { Name: 'Active Synth', Category: 'herbicide', Cost: 500, Unit: 'L' },
      { Name: 'Carrier Water', Category: 'herbicide', Cost: 5, Unit: 'L' }
    ];
    const forms = [
      {
        ID: 'S_ONE',
        Name: 'SynthSingle',
        Code: 'SS-1',
        Category: 'herbicide',
        IngredientsJSON: JSON.stringify([
          { name: 'Active Synth', quantity: 300, unit: 'ml' },
          { name: 'Carrier Water', quantity: 700, unit: 'ml' }
        ])
      }
    ];
    const trls = [
      { ID: 'CS1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'Untreated', IsControl: true },
      { ID: 'TS1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'SynthSingle', Dosage: '30 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 91 }]) }
    ];

    const bundled = await detectAndExecuteAgronomicTool(
      'Which of my herbicide formulations are closest to working at 25 ml/L? and Optimize SynthSingle formula for 25 ml/L',
      { trials: trls, formulations: forms, ingredients: ings, activeCategory: 'herbicide' }
    );

    expect(bundled?.toolName).toBe('multi_tool_bundle');
    const step1Sum = bundled.result.data.steps[0].summary;
    const step2Sum = bundled.result.data.steps[1].summary;
    expect(step1Sum).not.toContain('ED90=N/A');
    expect(step1Sum).not.toContain('N/Ax');
    expect(step1Sum).not.toContain('Cost@ED90=N/A');
    expect(step1Sum).toContain('tested @ 30 ml/L');
    expect(step2Sum).not.toContain('ED90=N/A');
    expect(bundled.result.data.summary).not.toContain(step1Sum);
    expect(bundled.result.data.summary).not.toContain(step2Sum);
  });
});
