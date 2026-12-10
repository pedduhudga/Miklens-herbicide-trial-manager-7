import { useMemo } from 'react';
import { safeJsonParse } from '../utils/helpers.js';
import { getObservationPrimaryValue, calculateEfficacy } from '../utils/categoryConfig.js';
import { resolveProjectAnalysisContext, extractLatestValidTrialMetric } from '../utils/analysisUtils.js';

/**
 * Computes project-level design completeness, WCE timeline, performance chart data,
 * analysis context, and per-treatment descriptive statistics.
 */
export function useProjectStats({ activeProject, activeCategory, trials = [], blocks = [], analysisResults = null }) {
  const meansChartData = useMemo(() => {
    if (!analysisResults?.grouping) return [];
    return analysisResults.grouping.map(g => ({
      label: g.name,
      value: isFinite(g.mean) ? g.mean : 0,
    }));
  }, [analysisResults]);

  const designCheck = useMemo(() => {
    if (!activeProject) return null;
    if (activeProject.Design === 'PotTrial') return null;
    const projBlocks = blocks.filter(b => String(b.ProjectID) === String(activeProject.ID));
    const projTrials = trials.filter(t => String(t.ProjectID) === String(activeProject.ID));
    const treatmentKeys = [...new Set(projTrials.map(t => t.FormulationName || t.FormulationID || 'Unknown'))];
    const expectedCells = projBlocks.length * treatmentKeys.length;

    const blockTrtCounts = {};
    projBlocks.forEach(b => { blockTrtCounts[b.ID] = {}; });
    const duplicates = [];
    projTrials.forEach(t => {
      if (!t.BlockID) return;
      const key = t.FormulationName || t.FormulationID || 'Unknown';
      if (!blockTrtCounts[t.BlockID]) blockTrtCounts[t.BlockID] = {};
      blockTrtCounts[t.BlockID][key] = (blockTrtCounts[t.BlockID][key] || 0) + 1;
      if (blockTrtCounts[t.BlockID][key] > 1) duplicates.push({ blockId: t.BlockID, key });
    });

    const missing = [];
    let observed = 0;
    projBlocks.forEach(b => {
      treatmentKeys.forEach(k => {
        const count = blockTrtCounts[b.ID]?.[k] || 0;
        if (count > 0) observed++;
        else missing.push({ blockName: b.Name || b.ID, key: k });
      });
    });
    const coveragePct = expectedCells > 0 ? Math.round((observed / expectedCells) * 100) : 0;
    const isBalanced = missing.length === 0 && duplicates.length === 0;

    const blockControlChecks = projBlocks.map(b => {
      const bt = projTrials.filter(t => t.BlockID === b.ID);
      const count = bt.filter(t => String(t.IsControl).toLowerCase() === 'true').length;
      return { blockName: b.Name || b.ID, count };
    });
    const noControl = blockControlChecks.filter(x => x.count === 0);
    const multiControl = blockControlChecks.filter(x => x.count > 1);

    return { blocks: projBlocks, trials: projTrials, treatmentKeys, expectedCells, observed, coveragePct, isBalanced, missing, duplicates, noControl, multiControl };
  }, [activeProject, blocks, trials]);

  const wceTimelineData = useMemo(() => {
    if (!activeProject) return { daas: [], series: [] };
    const projectCategory = activeProject?.Category || activeCategory;
    const projTrials = trials.filter(t => String(t.ProjectID) === String(activeProject.ID));
    const daaSet = new Set();
    projTrials.forEach(t => safeJsonParse(t.EfficacyDataJSON, []).forEach(e => { if (e && !e.isInvalid && !e.isPrecluded && e.daa > 0) daaSet.add(e.daa); }));
    const daas = [...daaSet].sort((a, b) => a - b);
    const treatmentNames = [...new Set(projTrials.map(t => t.FormulationName).filter(Boolean))];
    const utcName = treatmentNames.find(n => /control|untreated|check/i.test(n));

    const series = treatmentNames.map(name => {
      const trtTrials = projTrials.filter(t => t.FormulationName === name);
      const values = daas.map(daa => {
        const covers = trtTrials.map(t => {
          const eff = safeJsonParse(t.EfficacyDataJSON, []).filter(e => e && !e.isInvalid && !e.isPrecluded);
          const obs = eff.find(e => e.daa === daa);
          return obs ? Number(getObservationPrimaryValue(projectCategory, obs) ?? 0) : null;
        }).filter(v => v !== null);
        if (covers.length === 0) return null;
        const meanCover = covers.reduce((s, v) => s + v, 0) / covers.length;

        if (utcName && utcName !== name) {
          const utcTrials = projTrials.filter(t => t.FormulationName === utcName);
          const utcCovers = utcTrials.map(t => {
            const eff = safeJsonParse(t.EfficacyDataJSON, []).filter(e => e && !e.isInvalid && !e.isPrecluded);
            const obs = eff.find(e => e.daa === daa);
            return obs ? Number(getObservationPrimaryValue(projectCategory, obs) ?? 0) : null;
          }).filter(v => v !== null);
          if (utcCovers.length > 0) {
            const utcMean = utcCovers.reduce((s, v) => s + v, 0) / utcCovers.length;
            if (utcMean > 0) {
              return parseFloat(calculateEfficacy(projectCategory, meanCover, utcMean).toFixed(1));
            }
            return 0;
          }
        }
        return parseFloat(meanCover.toFixed(1));
      });
      return { name, values };
    });
    return { daas: daas.map(d => `DAA ${d}`), series };
  }, [activeProject, trials, activeCategory]);

  const perfChartData = useMemo(() => {
    if (!analysisResults?.means) return [];
    return Object.entries(analysisResults.means)
      .map(([name, mean]) => ({ label: name.length > 12 ? name.slice(0, 10) + '…' : name, value: isFinite(mean) ? mean : 0 }))
      .sort((a, b) => b.value - a.value);
  }, [analysisResults]);

  const projectAnalysisContext = useMemo(() => {
    if (!activeProject) return null;
    const projectCategory = activeProject?.Category || activeCategory;
    const projTrials = trials.filter(t => String(t.ProjectID) === String(activeProject.ID));
    const projBlocks = blocks.filter(b => String(b.ProjectID) === String(activeProject.ID));
    return resolveProjectAnalysisContext(activeProject, projTrials, projBlocks, projectCategory, analysisResults);
  }, [activeProject, analysisResults, trials, blocks, activeCategory]);

  const treatmentStats = useMemo(() => {
    if (!activeProject || !analysisResults?.means) return [];
    const projectCategory = activeProject?.Category || activeCategory;
    const projTrials = trials.filter(t => String(t.ProjectID) === String(activeProject.ID));
    const projBlocks = blocks.filter(b => String(b.ProjectID) === String(activeProject.ID));
    const ctx = resolveProjectAnalysisContext(activeProject, projTrials, projBlocks, projectCategory, analysisResults);
    const meanKeys = Object.keys(analysisResults.means);
    const utcName =
      meanKeys.find(n => /untreated|utc|negative\s*control/i.test(n)) ||
      meanKeys.find(n => /control/i.test(n)) ||
      meanKeys.find(n => /check/i.test(n));
    const utcMean = utcName ? (analysisResults.means[utcName] ?? 0) : 0;

    return (analysisResults.grouping || []).map(g => {
      const trtTrials = projTrials.filter(t => t.FormulationName === g.name);
      const repValues = trtTrials
        .map(t => extractLatestValidTrialMetric(t, ctx.analyzedMetricKey, projectCategory))
        .filter(v => v !== null && Number.isFinite(v));
      const n = repValues.length;
      const mean = n > 0 ? repValues.reduce((s, v) => s + v, 0) / n : (Number.isFinite(g.mean) ? g.mean : 0);
      const variance = n > 1 ? repValues.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / (n - 1) : 0;
      const sd = Math.sqrt(variance);
      const cv = mean > 0 ? (sd / mean) * 100 : 0;
      const wce = utcMean > 0 ? calculateEfficacy(projectCategory, mean, utcMean) : 0;
      return { name: g.name, n, mean, sd, cv, wce, grouping: g.grouping, repValues };
    });
  }, [activeProject, analysisResults, trials, blocks, activeCategory]);

  return {
    meansChartData,
    designCheck,
    wceTimelineData,
    perfChartData,
    projectAnalysisContext,
    treatmentStats,
  };
}
