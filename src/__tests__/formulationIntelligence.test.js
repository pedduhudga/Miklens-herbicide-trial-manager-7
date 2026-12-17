import { describe, it, expect } from 'vitest';
import {
  scoreTrialConfounders,
  extractCategoryTrialMetrics,
  analyzeFormulationPortfolio
} from '../utils/formulationIntelligence.js';

describe('Phase 13 Item 1: Multi-Category Portfolio Scoring & Confounder Engine', () => {
  it('scores ideal spray conditions at qualityWeight 1.0 and penalizes weather/stage/control confounders down to 0.2', () => {
    const cleanProject = [
      { ID: 'C1', ProjectID: 'P1', FormulationName: 'Untreated Control', IsControl: true },
      {
        ID: 'T1',
        ProjectID: 'P1',
        FormulationName: 'F-Clean',
        BBCH: 14,
        WeatherJSON: JSON.stringify({ temp: 26, wind: 6, humidity: 62, rain: false })
      }
    ];

    const ideal = scoreTrialConfounders(cleanProject[1], 'herbicide', { projectTrials: cleanProject });
    expect(ideal.qualityWeight).toBe(1);
    expect(ideal.confounderFlags).toEqual([]);
    expect(ideal.qualityGrade).toBe('High');

    const badTrial = {
      ID: 'T2',
      ProjectID: 'P2',
      FormulationName: 'F-BadWeather',
      BBCH: 45,
      WeatherJSON: JSON.stringify({ temp: 39, wind: 22, humidity: 25, rain: 'light shower' })
    };
    const confounded = scoreTrialConfounders(badTrial, 'herbicide', { projectTrials: [badTrial] });
    expect(confounded.qualityWeight).toBe(0.2);
    expect(confounded.qualityGrade).toBe('Low');
    expect(confounded.confounderFlags.some(f => f.includes('Rain risk'))).toBe(true);
    expect(confounded.confounderFlags.some(f => f.includes('High wind'))).toBe(true);
    expect(confounded.confounderFlags.some(f => f.includes('Extreme heat'))).toBe(true);
    expect(confounded.confounderFlags.some(f => f.includes('Low humidity'))).toBe(true);
    expect(confounded.confounderFlags.some(f => f.includes('BBCH 45'))).toBe(true);
    expect(confounded.confounderFlags.some(f => f.includes('Missing untreated control'))).toBe(true);
  });

  it('extracts category-native metrics accurately across all 5 categories', () => {
    // 1. Herbicide
    const herb = extractCategoryTrialMetrics({
      ID: 'H1',
      Dosage: '25 ml/L',
      EfficacyDataJSON: JSON.stringify([
        { daa: 0, weedCover: 80 },
        { daa: 7, controlPct: 78 },
        { daa: 14, controlPct: 92 },
        { daa: 28, controlPct: 86 }
      ])
    }, 'herbicide');
    expect(herb.numericDosage).toBe(25);
    expect(herb.peakEfficacy).toBe(92);
    expect(herb.burndownSpeed).toBe(78);
    expect(herb.regrowthSuppression).toBe(94); // 100 - (92 - 86)

    // 2. Fungicide
    const fung = extractCategoryTrialMetrics({
      ID: 'F1',
      Dosage: '2 g/L',
      EfficacyDataJSON: JSON.stringify([
        { daa: 0, diseaseSeverity: 40 },
        { daa: 7, diseaseSeverity: 10, dce: 75 },
        { daa: 14, diseaseSeverity: 6, dce: 85 }
      ])
    }, 'fungicide');
    expect(fung.diseaseSeverityReduction).toBe(85);
    expect(fung.audpc).toBeGreaterThan(0); // ((40+10)/2)*7 + ((10+6)/2)*7 = 175 + 56 = 231
    expect(fung.audpc).toBeCloseTo(231, 1);
    expect(fung.protectivePersistenceDays).toBe(14);

    // 3. Pesticide
    const pest = extractCategoryTrialMetrics({
      ID: 'P1',
      Dosage: '1.5 ml/L',
      EfficacyDataJSON: JSON.stringify([
        { daa: 0, pestCount: 50 },
        { daa: 3, mortality: 88 },
        { daa: 14, mortality: 94 },
        { daa: 21, mortality: 76 }
      ])
    }, 'pesticide');
    expect(pest.knockdownPct).toBe(88);
    expect(pest.peakMortalityPct).toBe(94);
    expect(pest.residualControlDays).toBe(21);

    // 4. Nutrition (% gain over untreated check)
    const nutriCtrl = {
      ID: 'NC1',
      IsControl: true,
      YieldValue: 500,
      EfficacyDataJSON: JSON.stringify([{ daa: 21, spad: 40 }])
    };
    const nutriTreated = extractCategoryTrialMetrics({
      ID: 'NT1',
      Dosage: '5 ml/L',
      YieldValue: 650,
      EfficacyDataJSON: JSON.stringify([{ daa: 21, spad: 48 }])
    }, 'nutrition', { controlTrial: nutriCtrl });
    expect(nutriTreated.traitGains.spadPct).toBe(20);
    expect(nutriTreated.traitGains.yieldPct).toBe(30);
    expect(nutriTreated.pctGainOverControl).toBe(25);

    // 5. Biostimulant (% gain over untreated check)
    const bioCtrl = {
      ID: 'BC1',
      IsControl: true,
      EfficacyDataJSON: JSON.stringify([{ daa: 14, visualVigor: 5, biomass: 100 }])
    };
    const bioTreated = extractCategoryTrialMetrics({
      ID: 'BT1',
      Dosage: '3 ml/L',
      EfficacyDataJSON: JSON.stringify([{ daa: 14, visualVigor: 7, biomass: 120 }])
    }, 'biostimulant', { controlTrial: bioCtrl });
    expect(bioTreated.traitGains.vigorPct).toBe(40);
    expect(bioTreated.traitGains.biomassPct).toBe(20);
    expect(bioTreated.pctGainOverControl).toBe(30);
  });

  it('classifies dosage_gap (25 ml/L target vs 35 ml/L ED90), star, cost_heavy, underperforming and computes costAtEd90', () => {
    const ingredients = [
      { ID: 'I1', Name: 'Active A', Category: 'herbicide', Cost: 400, Unit: 'L' },
      { ID: 'I2', Name: 'Carrier Water', Category: 'herbicide', Cost: 10, Unit: 'L' },
      { ID: 'I3', Name: 'Premium Ester', Category: 'herbicide', Cost: 2000, Unit: 'L' }
    ];

    const formulations = [
      {
        ID: 'F_GAP',
        Name: 'HerbiGap',
        Category: 'herbicide',
        IngredientsJSON: JSON.stringify([
          { name: 'Active A', quantity: 500, unit: 'ml' },
          { name: 'Carrier Water', quantity: 500, unit: 'ml' }
        ]) // ₹205 / L
      },
      {
        ID: 'F_STAR',
        Name: 'HerbiStar',
        Category: 'herbicide',
        IngredientsJSON: JSON.stringify([
          { name: 'Active A', quantity: 400, unit: 'ml' },
          { name: 'Carrier Water', quantity: 600, unit: 'ml' }
        ]) // ₹166 / L
      },
      {
        ID: 'F_COST',
        Name: 'HerbiExpensive',
        Category: 'herbicide',
        IngredientsJSON: JSON.stringify([
          { name: 'Premium Ester', quantity: 500, unit: 'ml' },
          { name: 'Carrier Water', quantity: 500, unit: 'ml' }
        ]) // ₹1005 / L
      },
      {
        ID: 'F_LOW',
        Name: 'HerbiWeak',
        Category: 'herbicide',
        IngredientsJSON: JSON.stringify([
          { name: 'Active A', quantity: 200, unit: 'ml' },
          { name: 'Carrier Water', quantity: 800, unit: 'ml' }
        ]) // ₹88 / L
      }
    ];

    const cleanW = JSON.stringify({ temp: 25, wind: 5, humidity: 60, rain: false });
    const stormW = JSON.stringify({ temp: 38, wind: 22, humidity: 25, rain: true });

    const trials = [
      { ID: 'CTRL', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'Untreated', IsControl: true },

      // HerbiGap: needs 35 ml/L for 90% efficacy, only 72% at 25 ml/L target
      { ID: 'G1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiGap', Dosage: '15 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 50 }]), WeatherJSON: cleanW },
      { ID: 'G2', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiGap', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 72 }]), WeatherJSON: cleanW },
      { ID: 'G3', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiGap', Dosage: '35 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 90 }]), WeatherJSON: cleanW },
      { ID: 'G4', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiGap', Dosage: '50 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 96 }]), WeatherJSON: cleanW },
      { ID: 'G5', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiGap', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 73 }]), WeatherJSON: cleanW },

      // HerbiStar: hits 93-94% at 25 ml/L in clean weather, plus one storm outlier that is down-weighted
      { ID: 'S1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiStar', Dosage: '10 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 58 }]), WeatherJSON: cleanW },
      { ID: 'S2', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiStar', Dosage: '20 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 86 }]), WeatherJSON: cleanW },
      { ID: 'S3', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiStar', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 93 }]), WeatherJSON: cleanW },
      { ID: 'S3b', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiStar', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 94 }]), WeatherJSON: cleanW },
      { ID: 'S4', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiStar', Dosage: '35 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 96 }]), WeatherJSON: cleanW },
      { ID: 'S5', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiStar', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 60 }]), WeatherJSON: stormW },

      // HerbiExpensive: hits 92% at 25 ml/L but costPerLiter is >1.25x median
      { ID: 'C1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiExpensive', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 92 }]), WeatherJSON: cleanW },

      // HerbiWeak: poor efficacy across doses
      { ID: 'W1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiWeak', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 45 }]), WeatherJSON: cleanW },
      { ID: 'W2', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'HerbiWeak', Dosage: '50 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 58 }]), WeatherJSON: cleanW },

      // Unrelated fungicide trial to verify category isolation
      { ID: 'OTHER', ProjectID: 'P9', Category: 'fungicide', FormulationName: 'HerbiWeak', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, dce: 99 }]) }
    ];

    const portfolio = analyzeFormulationPortfolio({
      trials,
      formulations,
      ingredients,
      category: 'herbicide',
      targetDosage: 25,
      targetUnit: 'ml/L',
      targetEfficacy: 85
    });

    expect(portfolio.category).toBe('herbicide');
    expect(portfolio.totalFormulations).toBe(4);
    expect(portfolio.quadrantCounts).toEqual({
      star: 1,
      dosage_gap: 1,
      cost_heavy: 1,
      underperforming: 1
    });

    const gap = portfolio.formulations.find(f => f.formulationName === 'HerbiGap');
    expect(gap.quadrant).toBe('dosage_gap');
    expect(gap.n).toBe(5);
    expect(gap.confidence).toBe('High');
    expect(gap.ed90).toBeCloseTo(35, 0);
    expect(gap.dosageGapRatio).toBeCloseTo(1.4, 1);
    expect(gap.costPerLiter).toBe(205);
    expect(gap.costAtTargetDose).toBeCloseTo(5.13, 1);
    expect(gap.costAtEd90).toBeCloseTo(7.18, 0);

    const star = portfolio.formulations.find(f => f.formulationName === 'HerbiStar');
    expect(star.quadrant).toBe('star');
    // Storm outlier (50% @ weight 0.25) shouldn't pull weightedEfficacy down to unweighted mean
    expect(star.weightedEfficacy).toBeGreaterThan(star.avgEfficacy);
    expect(star.confounderFlags.length).toBeGreaterThan(0);

    const costHeavy = portfolio.formulations.find(f => f.formulationName === 'HerbiExpensive');
    expect(costHeavy.quadrant).toBe('cost_heavy');
    expect(costHeavy.confidence).toBe('Low');

    const weak = portfolio.formulations.find(f => f.formulationName === 'HerbiWeak');
    expect(weak.quadrant).toBe('underperforming');
    expect(weak.n).toBe(2); // Fungicide trial excluded
  });

  it('analyzes nutrition and biostimulant portfolios natively', () => {
    const bioForms = [
      { ID: 'B1', Name: 'SeaweedBoost', Category: 'biostimulant', IngredientsJSON: '[]' }
    ];
    const bioTrials = [
      { ID: 'CTRL', ProjectID: 'PB', Category: 'biostimulant', FormulationName: 'Check', IsControl: true, YieldValue: 100 },
      { ID: 'T1', ProjectID: 'PB', Category: 'biostimulant', FormulationName: 'SeaweedBoost', Dosage: '3 ml/L', YieldValue: 128 },
      { ID: 'T2', ProjectID: 'PB', Category: 'biostimulant', FormulationName: 'SeaweedBoost', Dosage: '3 ml/L', YieldValue: 132 },
      { ID: 'T3', ProjectID: 'PB', Category: 'biostimulant', FormulationName: 'SeaweedBoost', Dosage: '3 ml/L', YieldValue: 130 }
    ];
    const res = analyzeFormulationPortfolio({
      trials: bioTrials,
      formulations: bioForms,
      category: 'biostimulant',
      targetDosage: 3,
      targetUnit: 'ml/L'
    });
    expect(res.totalFormulations).toBe(1);
    expect(res.formulations[0].weightedEfficacy).toBe(30);
    expect(res.formulations[0].confidence).toBe('Medium');
    expect(res.formulations[0].quadrant).toBe('star');
  });

  it('classifies single-dose 40 ml/L trials as dosage_gap at 25 ml/L target, ranks validated n>=3 stars first, and excludes 0-day baseline trials from 0% scoring', () => {
    const cleanW = JSON.stringify({ temp: 26, wind: 4, humidity: 62, rain: false });
    const forms = [
      { ID: 'GMEA4', Name: 'GMEA 4', Category: 'herbicide', IngredientsJSON: '[]' },
      { ID: 'BPD_ID', Name: 'BPD', Category: 'herbicide', IngredientsJSON: '[]' },
      { ID: 'F10_ID', Name: 'F10', Category: 'herbicide', IngredientsJSON: '[]' }
    ];
    const trials = [
      { ID: 'CTRL', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'Untreated', IsControl: true },
      // GMEA 4: 97.9% efficacy but ONLY tested at 40 ml/L (above 25 ml/L target, n=1, ed90=null)
      {
        ID: 'T_GMEA4',
        ProjectID: 'P1',
        Category: 'herbicide',
        FormulationName: 'GMEA 4',
        Dosage: '40 ml/L',
        EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 97.9 }]),
        WeatherJSON: cleanW
      },
      // BPD: validated across 4 trials (n>=3) around 20-25 ml/L with ED90 <= 25 ml/L and 87.4% efficacy
      { ID: 'T_BPD1', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BPD', Dosage: '15 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 78 }]), WeatherJSON: cleanW },
      { ID: 'T_BPD2', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BPD', Dosage: '21.7 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 90 }]), WeatherJSON: cleanW },
      { ID: 'T_BPD3', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BPD', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 91 }]), WeatherJSON: cleanW },
      { ID: 'T_BPD4', ProjectID: 'P1', Category: 'herbicide', FormulationName: 'BPD', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 90.6 }]), WeatherJSON: cleanW },
      // F10: 0-day baseline-only observation (must NOT be scored as 0% or counted in underperforming)
      {
        ID: 'T_F10_0D',
        ProjectID: 'P1',
        Category: 'herbicide',
        FormulationName: 'F10',
        Dosage: '25 ml/L',
        FinalEfficacy: 0,
        EfficacyDataJSON: JSON.stringify([{ daa: 0, weedCover: 85 }]),
        WeatherJSON: cleanW
      }
    ];

    const res = analyzeFormulationPortfolio({
      trials,
      formulations: forms,
      category: 'herbicide',
      targetDosage: 25,
      targetUnit: 'ml/L',
      targetEfficacy: 85
    });

    const gmea4 = res.formulations.find(f => f.formulationName === 'GMEA 4');
    const bpd = res.formulations.find(f => f.formulationName === 'BPD');
    const f10 = res.formulations.find(f => f.formulationName === 'F10');

    expect(gmea4.quadrant).toBe('dosage_gap');
    expect(gmea4.minTestedDosage).toBe(40);
    expect(bpd.quadrant).toBe('star');
    expect(res.formulations[0].formulationName).toBe('BPD');

    expect(f10.pendingEvaluation).toBe(true);
    expect(f10.baselineOnlyTrialsCount).toBe(1);
    expect(f10.weightedEfficacy).toBeNull();
    expect(f10.n).toBe(0);
    expect(f10.quadrant).toBe('pending');
    expect(res.quadrantCounts.underperforming).toBe(0);
    expect(res.pendingEvaluationCount).toBe(1);
  });

  it('classifies single-dose high-efficacy formulations tested <= targetDosage as star and strictly > targetDosage as dosage_gap, and detects 0-day observationDate/controlDuration baselines', () => {
    const cleanW = JSON.stringify({ temp: 25, wind: 4, humidity: 60, rain: false });
    const synthForms = [
      { ID: 'FA', Name: 'SynthLowStar', Category: 'herbicide', IngredientsJSON: '[]' },
      { ID: 'FB', Name: 'SynthHighGap', Category: 'herbicide', IngredientsJSON: '[]' },
      { ID: 'FC', Name: 'SynthDateBase', Category: 'herbicide', IngredientsJSON: '[]' }
    ];
    const synthTrials = [
      { ID: 'C', ProjectID: 'PS', Category: 'herbicide', FormulationName: 'Untreated', IsControl: true },
      // Case (a): Single-dose high efficacy tested <= targetDosage (18 ml/L <= 25 ml/L, ed90=null) -> star
      {
        ID: 'TA1',
        ProjectID: 'PS',
        Category: 'herbicide',
        FormulationName: 'SynthLowStar',
        Dosage: '18 ml/L',
        EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 92 }]),
        WeatherJSON: cleanW
      },
      // Case (b): Single-dose high efficacy tested > targetDosage (28 ml/L > 25 ml/L, ed90=null) -> dosage_gap
      {
        ID: 'TB1',
        ProjectID: 'PS',
        Category: 'herbicide',
        FormulationName: 'SynthHighGap',
        Dosage: '28 ml/L',
        EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 93 }]),
        WeatherJSON: cleanW
      },
      // Baseline-only via observationDate === ApplicationDate and controlDuration: 0
      {
        ID: 'TC1',
        ProjectID: 'PS',
        Category: 'herbicide',
        FormulationName: 'SynthDateBase',
        Dosage: '25 ml/L',
        ApplicationDate: '2026-06-01',
        FinalControlDuration: 0,
        FinalEfficacy: 0,
        observations: [{ observationDate: '2026-06-01', weedCover: 80 }],
        WeatherJSON: cleanW
      }
    ];

    const res = analyzeFormulationPortfolio({
      trials: synthTrials,
      formulations: synthForms,
      category: 'herbicide',
      targetDosage: 25,
      targetUnit: 'ml/L',
      targetEfficacy: 85
    });

    const lowStar = res.formulations.find(f => f.formulationName === 'SynthLowStar');
    const highGap = res.formulations.find(f => f.formulationName === 'SynthHighGap');
    const dateBase = res.formulations.find(f => f.formulationName === 'SynthDateBase');

    expect(lowStar.ed90).toBeNull();
    expect(lowStar.avgTestedDosage).toBe(18);
    expect(lowStar.quadrant).toBe('star');

    expect(highGap.ed90).toBeNull();
    expect(highGap.avgTestedDosage).toBe(28);
    expect(highGap.quadrant).toBe('dosage_gap');

    expect(dateBase.pendingEvaluation).toBe(true);
    expect(dateBase.weightedEfficacy).toBeNull();
    expect(dateBase.quadrant).toBe('pending');
  });

  it('classifies multi-trial (n=5) single/low-dose formulations tested <= targetDosage with high efficacy as star and handles all 0d/baseline tokens without suppressing true 0% post-app scores', () => {
    const cleanW = JSON.stringify({ temp: 25, wind: 4, humidity: 60, rain: false });
    const forms = [
      { ID: 'MULTI5', Name: 'SynthMultiStar', Category: 'herbicide', IngredientsJSON: '[]' },
      { ID: 'B0', Name: 'SynthBaseZero', Category: 'herbicide', IngredientsJSON: '[]' },
      { ID: 'BSTR', Name: 'SynthBaseDay0', Category: 'herbicide', IngredientsJSON: '[]' },
      { ID: 'BEMPTY', Name: 'SynthEmptyObs', Category: 'herbicide', IngredientsJSON: '[]' },
      { ID: 'REAL0', Name: 'SynthRealPostZero', Category: 'herbicide', IngredientsJSON: '[]' }
    ];
    const trials = [
      { ID: 'CTRL', ProjectID: 'P2', Category: 'herbicide', FormulationName: 'Untreated', IsControl: true },
      // n=5, 4 trials at 20 ml/L (93-95%) and 1 slightly lower trial at 25 ml/L (82%): ed90=null, avgTestedDosage=21 <= 25, weightedEfficacy > 85 -> star!
      { ID: 'M1', ProjectID: 'P2', Category: 'herbicide', FormulationName: 'SynthMultiStar', Dosage: '20 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 94 }]), WeatherJSON: cleanW },
      { ID: 'M2', ProjectID: 'P2', Category: 'herbicide', FormulationName: 'SynthMultiStar', Dosage: '20 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 95 }]), WeatherJSON: cleanW },
      { ID: 'M3', ProjectID: 'P2', Category: 'herbicide', FormulationName: 'SynthMultiStar', Dosage: '20 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 93 }]), WeatherJSON: cleanW },
      { ID: 'M4', ProjectID: 'P2', Category: 'herbicide', FormulationName: 'SynthMultiStar', Dosage: '20 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 94 }]), WeatherJSON: cleanW },
      { ID: 'M5', ProjectID: 'P2', Category: 'herbicide', FormulationName: 'SynthMultiStar', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 82 }]), WeatherJSON: cleanW },
      // Baseline token variants ("0", "0d", "Day 0", "baseline", empty observations)
      { ID: 'BZ', ProjectID: 'P2', Category: 'herbicide', FormulationName: 'SynthBaseZero', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: '0d', weedCover: 80 }, { daa: 'baseline', weedCover: 82 }]) },
      { ID: 'BD', ProjectID: 'P2', Category: 'herbicide', FormulationName: 'SynthBaseDay0', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 'Day 0', weedCover: 75 }, { daysAfterApplication: '0', weedCover: 76 }]) },
      { ID: 'BE', ProjectID: 'P2', Category: 'herbicide', FormulationName: 'SynthEmptyObs', Dosage: '25 ml/L', FinalEfficacy: 0, observations: [] },
      // Real post-application 0% control at DAA 14 -> must remain evaluated at 0% (underperforming, NOT pending)
      { ID: 'RZ', ProjectID: 'P2', Category: 'herbicide', FormulationName: 'SynthRealPostZero', Dosage: '25 ml/L', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 0 }]), WeatherJSON: cleanW }
    ];

    const res = analyzeFormulationPortfolio({
      trials,
      formulations: forms,
      category: 'herbicide',
      targetDosage: 25,
      targetUnit: 'ml/L',
      targetEfficacy: 85
    });

    const multiStar = res.formulations.find(f => f.formulationName === 'SynthMultiStar');
    expect(multiStar.n).toBe(5);
    expect(multiStar.ed90).toBeNull();
    expect(multiStar.avgTestedDosage).toBeLessThanOrEqual(25);
    expect(multiStar.weightedEfficacy).toBeGreaterThanOrEqual(85);
    expect(multiStar.quadrant).toBe('star');

    expect(res.formulations.find(f => f.formulationName === 'SynthBaseZero').pendingEvaluation).toBe(true);
    expect(res.formulations.find(f => f.formulationName === 'SynthBaseDay0').pendingEvaluation).toBe(true);
    expect(res.formulations.find(f => f.formulationName === 'SynthEmptyObs').pendingEvaluation).toBe(true);

    const realZero = res.formulations.find(f => f.formulationName === 'SynthRealPostZero');
    expect(realZero.pendingEvaluation).toBe(false);
    expect(realZero.weightedEfficacy).toBe(0);
    expect(realZero.n).toBe(1);
    expect(realZero.quadrant).toBe('underperforming');
  });
});
