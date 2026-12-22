/**
 * statsAdvancedModels.js
 *
 * Split-Plot ANOVA, Repeated-Measures ANOVA, and Mixed-Effects Model helpers
 * extracted from statsUtils.js.
 */
import { safeJsonParse } from '../helpers.js';
import { approximatePValue } from './statsDistributions.js';
/**
 * Split-Plot ANOVA for Factorial Designs
 * @param {Array} trials - Trial data
 * @param {Object} options - Analysis options
 * @returns {Object} Split-plot ANOVA results
 */
export function performSplitPlotANOVA(trials, options = {}) {
  const { metric = 'controlPct', daa = null, mainFactor = 'FormulationName', subFactor = 'BlockID', activeCategory = null } = options;
  
  // Category validation: Ensure all trials belong to the same category when activeCategory is specified
  if (activeCategory) {
    const categoryViolations = trials.filter(trial => {
      const trialCategory = trial.Category || 'herbicide';
      return trialCategory !== activeCategory;
    });
    
    if (categoryViolations.length > 0) {
      const violatedCategories = [...new Set(categoryViolations.map(t => t.Category || 'herbicide'))];
      return { 
        error: `Category boundary violation: Expected only '${activeCategory}' category trials, but found trials from categories: ${violatedCategories.join(', ')}`,
        fStatistic: null, 
        pValue: null 
      };
    }
  }
  
  // Group data by main plot and sub-plot
  const mainPlots = {};
  const subPlots = {};
  
  trials.forEach(trial => {
    const mainTrt = trial[mainFactor] || trial.FormulationName || 'Unknown';
    const subTrt = trial[subFactor] || trial.BlockID || trial.Replication || '1';
    
    // Extract metric value
    const efficacy = safeJsonParse(trial.EfficacyDataJSON, []);
    const obs = daa 
      ? efficacy.find(e => e.daa === daa) 
      : efficacy[efficacy.length - 1];
    const value = obs ? parseFloat(obs[metric]) : null;
    
    if (value === null || isNaN(value)) return;
    
    if (!mainPlots[mainTrt]) mainPlots[mainTrt] = [];
    mainPlots[mainTrt].push(value);
    
    const key = `${mainTrt}||${subTrt}`;
    if (!subPlots[key]) subPlots[key] = [];
    subPlots[key].push(value);
  });
  
  const mainTrts = Object.keys(mainPlots);
  const subTrts = Object.keys(subPlots);
  
  if (mainTrts.length < 2) {
    return { error: 'Need at least 2 main plot treatments', fStatistic: null, pValue: null };
  }
  
  // Calculate means
  const allValues = Object.values(mainPlots).flat();
  const grandMean = allValues.reduce((a, b) => a + b, 0) / allValues.length;
  
  // Main plot (between subjects) analysis
  let ssTotal = 0;
  allValues.forEach(v => ssTotal += Math.pow(v - grandMean, 2));
  
  let ssMain = 0;
  mainTrts.forEach(trt => {
    const mean = mainPlots[trt].reduce((a, b) => a + b, 0) / mainPlots[trt].length;
    ssMain += mainPlots[trt].length * Math.pow(mean - grandMean, 2);
  });
  
  // Calculate degrees of freedom
  const a = mainTrts.length; // Number of main plots (treatments)
  const b = subTrts.length / a || 3; // Sub-plots per main plot (approximate)
  const r = Math.max(...Object.values(mainPlots).map(v => v.length)); // Replications
  
  const dfMain = a - 1;
  const dfSub = a * (r - 1);
  const dfTotal = allValues.length - 1;
  const dfError = dfTotal - dfMain;
  
  const msMain = ssMain / dfMain;
  const msError = (ssTotal - ssMain) / dfError;
  const fMain = msError > 0 ? msMain / msError : 0;
  const pMain = approximatePValue(fMain, dfMain, dfError);
  
  // Sub-plot analysis (within subjects)
  let ssSub = 0;
  Object.keys(subPlots).forEach(key => {
    const subMean = subPlots[key].reduce((a, b) => a + b, 0) / subPlots[key].length;
    ssSub += subPlots[key].length * Math.pow(subMean - grandMean, 2);
  });
  
  // Treatment means for both factors
  const mainPlotMeans = {};
  const subPlotMeans = {};
  
  mainTrts.forEach(trt => {
    mainPlotMeans[trt] = mainPlots[trt].reduce((a, b) => a + b, 0) / mainPlots[trt].length;
  });
  
  Object.keys(subPlots).forEach(key => {
    subPlotMeans[key] = subPlots[key].reduce((a, b) => a + b, 0) / subPlots[key].length;
  });
  
  const msSub = ssSub / (a - 1);
  const msSubError = (ssTotal - ssMain - ssSub) / (dfTotal - dfMain - (a - 1));
  const fSub = msSubError > 0 ? msSub / msSubError : 0;
  const pSub = approximatePValue(fSub, a - 1, dfTotal - dfMain - (a - 1));
  
  return {
    anovaTable: {
      source: ['Main Plot (Treatment)', 'Main Plot Error', 'Sub Plot', 'Sub Plot Error', 'Total'],
      ss: [ssMain, ssTotal - ssMain, ssSub, ssTotal - ssMain - ssSub, ssTotal],
      df: [dfMain, dfSub, a - 1, dfTotal - dfMain - (a - 1), dfTotal],
      ms: [msMain, msError, msSub, msSubError, null],
      f: [fMain, null, fSub, null, null],
      p: [pMain, null, pSub, null, null]
    },
    fMainPlot: fMain,
    pMainPlot: pMain,
    significant: pMain < 0.05,
    treatmentMeans: mainPlotMeans,
    subPlotMeans,
    mainPlotCount: a,
    subPlotCount: b,
    grandMean,
    design: 'Split-Plot',
    test: 'Split-Plot ANOVA'
  };
}

/**
 * Repeated Measures ANOVA for Time-Series Data (DAA analysis)
 * @param {Array} trials - Trial data
 * @param {Object} options - Analysis options
 * @returns {Object} Repeated measures results
 */
export function performRepeatedMeasuresANOVA(trials, options = {}) {
  const { metric = 'controlPct', timePoints = null, activeCategory = null } = options;
  
  // Category validation: Ensure all trials belong to the same category when activeCategory is specified
  if (activeCategory) {
    const categoryViolations = trials.filter(trial => {
      const trialCategory = trial.Category || 'herbicide';
      return trialCategory !== activeCategory;
    });
    
    if (categoryViolations.length > 0) {
      const violatedCategories = [...new Set(categoryViolations.map(t => t.Category || 'herbicide'))];
      return { 
        error: `Category boundary violation: Expected only '${activeCategory}' category trials, but found trials from categories: ${violatedCategories.join(', ')}`,
        fStatistic: null, 
        pValue: null 
      };
    }
  }
  
  // Group by treatment and time
  const treatmentTimeData = {};
  const allTimePoints = new Set();
  
  trials.forEach(trial => {
    const trt = trial.FormulationName || 'Unknown';
    const efficacy = safeJsonParse(trial.EfficacyDataJSON, []);
    
    efficacy.forEach(obs => {
      const time = obs.daa || obs.daysAfterApplication;
      if (time === null || time === undefined) return;
      if (timePoints && !timePoints.includes(time)) return;
      
      const value = parseFloat(obs[metric]);
      if (isNaN(value)) return;
      
      allTimePoints.add(time);
      
      if (!treatmentTimeData[trt]) treatmentTimeData[trt] = {};
      if (!treatmentTimeData[trt][time]) treatmentTimeData[trt][time] = [];
      treatmentTimeData[trt][time].push(value);
    });
  });
  
  const times = Array.from(allTimePoints).sort((a, b) => a - b);
  const treatments = Object.keys(treatmentTimeData);
  
  if (treatments.length < 2 || times.length < 2) {
    return { error: 'Need at least 2 treatments and 2 time points', fStatistic: null, pValue: null };
  }
  
  // Calculate means
  const allValues = [];
  treatments.forEach(trt => {
    times.forEach(t => {
      if (treatmentTimeData[trt][t]) {
        allValues.push(...treatmentTimeData[trt][t]);
      }
    });
  });
  const grandMean = allValues.reduce((a, b) => a + b, 0) / allValues.length;
  
  // SS Total
  let ssTotal = 0;
  allValues.forEach(v => ssTotal += Math.pow(v - grandMean, 2));
  
  // SS Treatments (between subjects)
  let ssTreatment = 0;
  const trtMeans = {};
  treatments.forEach(trt => {
    const trtVals = [];
    times.forEach(t => {
      if (treatmentTimeData[trt][t]) trtVals.push(...treatmentTimeData[trt][t]);
    });
    const trtMean = trtVals.reduce((a, b) => a + b, 0) / trtVals.length;
    trtMeans[trt] = trtMean;
    ssTreatment += trtVals.length * Math.pow(trtMean - grandMean, 2);
  });
  
  // SS Time (within subjects)
  let ssTime = 0;
  const timeMeans = {};
  times.forEach(t => {
    const timeVals = [];
    treatments.forEach(trt => {
      if (treatmentTimeData[trt][t]) timeVals.push(...treatmentTimeData[trt][t]);
    });
    const timeMean = timeVals.reduce((a, b) => a + b, 0) / timeVals.length;
    timeMeans[t] = timeMean;
    ssTime += timeVals.length * Math.pow(timeMean - grandMean, 2);
  });
  
  // SS Interaction
  let ssInteraction = 0;
  treatments.forEach(trt => {
    times.forEach(t => {
      if (treatmentTimeData[trt][t]) {
        const cellMean = treatmentTimeData[trt][t].reduce((a, b) => a + b, 0) / treatmentTimeData[trt][t].length;
        const overallTrtMean = trtMeans[trt] ?? grandMean;
        const overallTimeMean = timeMeans[t] ?? grandMean;
        ssInteraction += treatmentTimeData[trt][t].length * Math.pow(cellMean - overallTrtMean - overallTimeMean + grandMean, 2);
      }
    });
  });
  
  // SS Error (Subject × Time interaction)
  const ssError = Math.max(0, ssTotal - ssTreatment - ssTime - ssInteraction);
  
  // Degrees of freedom
  const a = treatments.length;
  const b = times.length;
  const n = allValues.length / (a * b);
  const dfTreatment = a - 1;
  const dfTime = b - 1;
  const dfInteraction = (a - 1) * (b - 1);
  const dfError = a * (b - 1) * (n - 1);
  const dfTotal = allValues.length - 1;

  if (dfTreatment <= 0 || dfTime <= 0 || dfError <= 0) {
    return { error: 'Insufficient replication for repeated measures ANOVA' };
  }
  
  // Mean squares
  const msTreatment = ssTreatment / dfTreatment;
  const msTime = ssTime / dfTime;
  const msInteraction = ssInteraction / dfInteraction;
  const msError = Math.max(0.001, ssError / dfError);
  
  // F-statistics
  const fTreatment = msTreatment / msError;
  const fTime = msTime / msError;
  const fInteraction = msInteraction / msError;
  
  // P-values
  const pTreatment = approximatePValue(fTreatment, dfTreatment, dfError);
  const pTime = approximatePValue(fTime, dfTime, dfError);
  const pInteraction = approximatePValue(fInteraction, dfInteraction, dfError);
  
  // Treatment means at each time point
  const meansAtTime = {};
  times.forEach(t => {
    meansAtTime[t] = {};
    treatments.forEach(trt => {
      const vals = treatmentTimeData[trt][t];
      meansAtTime[t][trt] = vals ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    });
  });
  
  return {
    anovaTable: {
      source: ['Treatment (Between)', 'Time (Within)', 'Treatment × Time', 'Error', 'Total'],
      ss: [ssTreatment, ssTime, ssInteraction, ssError, ssTotal],
      df: [dfTreatment, dfTime, dfInteraction, dfError, dfTotal],
      ms: [msTreatment, msTime, msInteraction, msError, null],
      f: [fTreatment, fTime, fInteraction, null, null],
      p: [pTreatment, pTime, pInteraction, null, null]
    },
    fTreatment,
    fTime,
    fInteraction,
    pTreatment,
    pTime,
    pInteraction,
    significant: pTreatment < 0.05,
    treatmentMeans: meansAtTime,
    times,
    treatments,
    nPerCell: n,
    design: 'Repeated Measures',
    test: 'Repeated Measures ANOVA'
  };
}

/**
 * Mixed Effects Model (Simplified REML-like approximation)
 * For unbalanced designs with random effects
 * @param {Array} trials - Trial data  
 * @param {Object} options - Model specification
 * @returns {Object} Mixed model results
 */
export function performMixedModel(trials, options = {}) {
  const { 
    metric = 'controlPct', 
    fixedEffect = 'FormulationName', 
    randomEffect = 'BlockID',
    daa = null,
    activeCategory = null 
  } = options;
  
  // Category validation: Ensure all trials belong to the same category when activeCategory is specified
  if (activeCategory) {
    const categoryViolations = trials.filter(trial => {
      const trialCategory = trial.Category || 'herbicide';
      return trialCategory !== activeCategory;
    });
    
    if (categoryViolations.length > 0) {
      const violatedCategories = [...new Set(categoryViolations.map(t => t.Category || 'herbicide'))];
      return { 
        error: `Category boundary violation: Expected only '${activeCategory}' category trials, but found trials from categories: ${violatedCategories.join(', ')}`,
        fStatistic: null, 
        pValue: null 
      };
    }
  }
  
  // Group data
  const fixedGroups = {};
  const randomGroups = {};
  const allValues = [];
  
  trials.forEach(trial => {
    const fixed = trial[fixedEffect] || trial.FormulationName || 'Unknown';
    const random = trial[randomEffect] || trial.BlockID || trial.Replication || '1';
    
    const efficacy = safeJsonParse(trial.EfficacyDataJSON, []);
    const obs = daa 
      ? efficacy.find(e => e.daa === daa) 
      : efficacy[efficacy.length - 1];
    const value = obs ? parseFloat(obs[metric]) : null;
    
    if (value === null || isNaN(value)) return;
    
    allValues.push(value);
    
    if (!fixedGroups[fixed]) fixedGroups[fixed] = [];
    fixedGroups[fixed].push(value);
    
    if (!randomGroups[random]) randomGroups[random] = [];
    randomGroups[random].push(value);
  });
  
  const fixedLevels = Object.keys(fixedGroups);
  const randomLevels = Object.keys(randomGroups);
  
  if (fixedLevels.length < 2) {
    return { error: 'Need at least 2 fixed effect levels', fStatistic: null, pValue: null };
  }
  
  const grandMean = allValues.reduce((a, b) => a + b, 0) / allValues.length;
  const N = allValues.length;
  
  let ssTotal = 0;
  allValues.forEach(v => ssTotal += Math.pow(v - grandMean, 2));
  
  // Calculate variance components (REML-like approximation)
  // Between-group variance (treatment)
  let ssTreatment = 0;
  fixedLevels.forEach(trt => {
    const mean = fixedGroups[trt].reduce((a, b) => a + b, 0) / fixedGroups[trt].length;
    ssTreatment += fixedGroups[trt].length * Math.pow(mean - grandMean, 2);
  });
  
  // Within-group variance (error/residual)
  let ssError = 0;
  fixedLevels.forEach(trt => {
    const vals = fixedGroups[trt];
    const fixedMean = vals.reduce((a, b) => a + b, 0) / vals.length;
    vals.forEach(v => {
      ssError += Math.pow(v - fixedMean, 2);
    });
  });
  
  // Estimate variance components
  const dfTreatment = fixedLevels.length - 1;
  const dfError = N - fixedLevels.length;

  if (dfError <= 0) {
    return { error: 'Need replicated observations within fixed effect levels', fStatistic: null, pValue: null };
  }
  
  const msTreatment = ssTreatment / dfTreatment;
  const msError = ssError / dfError;
  
  // F-test for fixed effects
  const fStatistic = msError > 0 ? msTreatment / msError : (msTreatment > 0 ? Infinity : 0);
  const pValue = approximatePValue(fStatistic, dfTreatment, dfError);
  
  // Variance components
  const sigma2Between = Math.max(0, (msTreatment - msError) / (N / fixedLevels.length));
  const sigma2Within = msError;
  
  const totalVariance = sigma2Between + sigma2Within;
  const icc = totalVariance > 0 ? sigma2Between / totalVariance : 0; // Intraclass correlation
  
  // Fixed effect means with shrinkage (partial pooling)
  const fixedMeans = {};
  const shrinkageDenom = sigma2Within + sigma2Between / (N / fixedLevels.length);
  const shrinkageFactor = shrinkageDenom > 0 ? sigma2Within / shrinkageDenom : 1;
  
  fixedLevels.forEach(trt => {
    const rawMean = fixedGroups[trt].reduce((a, b) => a + b, 0) / fixedGroups[trt].length;
    // Shrinkage estimator (partial pooling towards grand mean for high-variance groups)
    fixedMeans[trt] = shrinkageFactor * grandMean + (1 - shrinkageFactor) * rawMean;
  });
  
  // Model fit statistics
  const rSquared = ssTotal > 0 ? ssTreatment / ssTotal : 0;
  const adjDenom = N - fixedLevels.length - 1;
  const adjustedR2 = adjDenom > 0 ? 1 - (1 - rSquared) * (N - 1) / adjDenom : rSquared;
  
  // AIC and BIC (approximate)
  const logLikelihood = -N / 2 * Math.log(2 * Math.PI * Math.max(1e-9, sigma2Within)) - N / 2;
  const aic = -2 * logLikelihood + 2 * (fixedLevels.length + 1);
  const bic = -2 * logLikelihood + Math.log(N) * (fixedLevels.length + 1);
  
  return {
    fixedEffects: {
      source: 'Treatment',
      ss: ssTreatment,
      df: dfTreatment,
      ms: msTreatment,
      f: fStatistic,
      p: pValue
    },
    varianceComponents: {
      betweenGroup: sigma2Between,
      withinGroup: sigma2Within,
      total: totalVariance,
      icc,
      interpretation: icc < 0.01 ? 'Low' : icc < 0.05 ? 'Moderate' : icc < 0.25 ? 'Substantial' : 'High'
    },
    fStatistic,
    pValue,
    significant: pValue < 0.05,
    treatmentMeans: fixedMeans,
    randomEffectLevels: randomLevels,
    grandMean,
    N,
    design: 'Mixed Effects (REML approximation)',
    test: 'Linear Mixed Model',
    modelFit: {
      rSquared,
      adjustedR2,
      aic,
      bic,
      rmse: Math.sqrt(sigma2Within)
    },
    recommendation: icc > 0.05 
      ? 'High ICC suggests random effects are important. Consider using mixed model.'
      : 'Low ICC indicates simple fixed effects model is sufficient.'
  };
}

