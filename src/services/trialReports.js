/**
 * trialReports.js — Full-fidelity port of all export/report functions.
 * Matches exact PDF structure, colors, fonts, table layouts from legacy HTML app.
 */
let _autoTable = null;
async function ensureAutoTable() {
  if (!_autoTable) {
    const mod = await import('jspdf-autotable');
    _autoTable = mod.default || mod;
  }
  return _autoTable;
}
function autoTable(doc, options) {
  if (!_autoTable) {
    throw new Error('jspdf-autotable not initialized — call ensureAutoTable() first.');
  }
  return _autoTable(doc, options);
}
import { formatDate, calculateDAA } from '../utils/dateUtils.js';
import { getCategoryConfig, getPrimaryObservationField, getObservationPrimaryValue } from '../utils/categoryConfig.js';
import { validateEfficacyData } from '../utils/analysisUtils.js';
import { parseNonDeletedJson as safeJsonParse } from './reportDataBuilder.js';
import { formatInvestigatorName } from '../utils/helpers.js';
import { mergeHarvestPickingsWithEfficacy, calculateHarvestTotals } from '../utils/harvestUtils.js';
import {
  performANOVA,
  performTukeyHSD,
  performTwoWayANOVA,
  performDuncanMRT,
  performDunnettTest,
  getStudentTCritical,
} from '../utils/statsUtils.js';
import { drawPageNumberFooter } from './pdfPrimitives.js';
import {
  TEAL,
  DARK,
  AMBER50,
  getReportConfig,
  cleanReportText,
  getCleanNarrative,
  wrapScientificNames,
  italicCellHook,
  getBackupTrials,
  getProjectForTrial,
  getAllTrialDataFields,
  formatSoilProfile,
  getTimelineData,
  toast,
  validateEfficacy,
  fmtDate,
  safeName,
  toBase64,
  photoSrc,
  addImgSafe,
  createDoc,
  calcWCE,
  coverSummary,
  methodologySentence,
  pdfHeader,
  secHeading,
  addPhotoGrid,
  conclusionNotes,
  addScientificInterpretation,
} from './reports/trialReportHelpers.js';

function pdfAddFooter(doc, label) { drawPageNumberFooter(doc, label); }

export { getReportConfig, getAllTrialDataFields, getTimelineData };
export {
  exportToCSV,
  exportMultipleTrialsToCSV,
  exportAllTrialsCSV,
  exportJson,
  exportFieldReportTxt,
  exportHtmlReport,
  shareTrial,
  exportMasterCSV,
  exportMasterHtml,
} from './reports/trialTextExports.js';
export {
  generatePpt,
  exportTrialDocx,
  generateMasterPpt,
  exportMasterDocx,
} from './reports/trialOfficeExports.js';

function anovaTable(doc, stats, y, ph, trial, options = {}) {
  const allTrials = getBackupTrials();
  const projectTrials = allTrials.filter(t => t.ProjectID && trial.ProjectID && String(t.ProjectID) === String(trial.ProjectID));
  
  const categoryId = trial.Category || 'herbicide';
  const config = getCategoryConfig(categoryId);
  const primaryField = getPrimaryObservationField(categoryId);
  const metricLabel = config.primaryMetric?.label || 'Efficacy';
  const metricUnit = config.primaryMetric?.unit || '%';
  const { excludeOutliers = false } = options;

  // Compute maximum DAA across all project trials for early-stage detection
  let maxDaa = 0;
  projectTrials.forEach(t => {
    const eff = safeJsonParse(t.EfficacyDataJSON, []);
    eff.forEach(o => {
      if (o.daa !== undefined && o.daa !== null && Number(o.daa) > maxDaa) {
        maxDaa = Number(o.daa);
      }
    });
  });
  const isEarlyStage = maxDaa <= 3;

  // Group trials by treatment
  const treatments = {};
  projectTrials.forEach(t => {
    const trt = t.FormulationName || 'Untreated Check';
    if (!treatments[trt]) treatments[trt] = [];
    
    const eff = safeJsonParse(t.EfficacyDataJSON, []);
    if (eff.length > 0) {
      const latest = [...eff].sort((a, b) => (b.daa ?? 0) - (a.daa ?? 0))[0];
      const val = getObservationPrimaryValue(categoryId, latest);
      if (val !== undefined && val !== null && !isNaN(val)) {
        treatments[trt].push(parseFloat(val));
      }
    }
  });

  // Stage 1: Descriptive Statistics
  const isPositiveMetric = (categoryId === 'nutrition' || categoryId === 'biostimulant');
  const descRows = [];
  Object.entries(treatments).forEach(([trt, vals]) => {
    const n = vals.length;
    if (n === 0) return;
    const mean = vals.reduce((a, b) => a + b, 0) / n;
    let sd = 0;
    let cv = 0;
    let se = 0;
    if (n > 1) {
      const squaredDiffs = vals.map(v => Math.pow(v - mean, 2));
      const variance = squaredDiffs.reduce((a, b) => a + b, 0) / (n - 1);
      sd = Math.sqrt(variance);
      cv = mean > 0 ? (sd / mean) * 100 : 0;
      se = sd / Math.sqrt(n);
    }
    const tCrit = n > 1 ? getStudentTCritical(0.05, n - 1) : 0;
    const ci_lower = mean - (tCrit * se);
    const ci_upper = mean + (tCrit * se);

    descRows.push({
      treatment: trt,
      mean: mean.toFixed(2),
      meanSE: `${mean.toFixed(2)} ± ${se.toFixed(2)}`,
      sd: sd.toFixed(2),
      se: se.toFixed(2),
      cv: cv.toFixed(1) + '%',
      ciRange: `95% CI: ${ci_lower.toFixed(2)}–${ci_upper.toFixed(2)}`,
      n,
      meanVal: mean
    });
  });

  // Calculate Treatment Improvement over Control
  const controlName = Object.keys(treatments).find(f => 
    f?.toLowerCase().includes('control') || 
    f?.toLowerCase().includes('untreated') ||
    f?.toLowerCase().includes('check') ||
    f?.toLowerCase().includes('utc')
  ) || Object.keys(treatments)[0];

  const improvementText = [];
  if (controlName) {
    const controlMeanObj = descRows.find(r => r.treatment === controlName);
    const controlMean = controlMeanObj ? controlMeanObj.meanVal : 0;
    if (controlMean > 0) {
      descRows.forEach(r => {
        if (r.treatment !== controlName) {
          if (isPositiveMetric) {
            const diffPct = ((r.meanVal - controlMean) / controlMean) * 100;
            if (diffPct >= 0) {
              improvementText.push(`${r.treatment} increased ${metricLabel} by ${diffPct.toFixed(1)}% over untreated control (${controlName}).`);
            } else {
              improvementText.push(`${r.treatment} resulted in ${Math.abs(diffPct).toFixed(1)}% lower ${metricLabel} compared to untreated control (${controlName}) (untreated control performed higher).`);
            }
          } else {
            const diffPct = ((controlMean - r.meanVal) / controlMean) * 100;
            if (diffPct >= 0) {
              improvementText.push(`${r.treatment} reduced ${metricLabel} by ${diffPct.toFixed(1)}% relative to untreated control (${controlName}).`);
            } else {
              improvementText.push(`${r.treatment} resulted in ${Math.abs(diffPct).toFixed(1)}% higher ${metricLabel} than untreated control (${controlName}).`);
            }
          }
        }
      });
    }
  }

  // Draw Descriptive Table
  if (y + 20 > ph - 20) { doc.addPage(); y = 20; }
  doc.setFont(undefined, 'bold'); doc.setFontSize(10);
  doc.text(`Stage 1: Descriptive Statistics (${metricLabel} - Final Timing)`, 14, y);
  y += 5;

  autoTable(doc, {
    startY: y,
    head: [['Treatment/Formulation', 'Mean ± SE', 'SD', 'CV%', '95% Confidence Interval', 'N (Replications)']],
    body: descRows.map(r => [r.treatment, r.meanSE, r.sd, r.cv, r.ciRange, String(r.n)]),
    headStyles: { fillColor: DARK },
    theme: 'striped',
    styles: { fontSize: 8.5 }
  });
  
  y = (doc.lastAutoTable?.finalY ?? y) + 5;

  // Print treatment improvements if any
  if (improvementText.length > 0) {
    if (y + (improvementText.length * 5) > ph - 20) { doc.addPage(); y = 20; }
    doc.setFont(undefined, 'normal'); doc.setFontSize(8.5);
    improvementText.forEach(txt => {
      doc.text(`• ${txt}`, 14, y);
      y += 5;
    });
    y += 5;
  }

  // Stage 2: ANOVA (only if Replications >= 3)
  const maxN = Math.max(...descRows.map(r => r.n), 0);
  if (isEarlyStage) {
    // Show preliminary analysis warning instead of full ANOVA for early-stage data
    const earlyPw = doc.internal.pageSize.getWidth();
    if (y + 30 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFillColor(255, 251, 235);
    doc.rect(14, y, earlyPw - 28, 22, 'F');
    doc.setDrawColor(217, 119, 6);
    doc.rect(14, y, earlyPw - 28, 22, 'S');
    doc.setFont(undefined, 'bold'); doc.setFontSize(9);
    doc.setTextColor(146, 64, 14);
    doc.text('Preliminary Analysis (Early Observation Only)', 18, y + 6);
    doc.setFont(undefined, 'normal'); doc.setFontSize(8);
    doc.text(`Results are based on early vegetative observations (0-${maxDaa} DAA) and should not be interpreted`, 18, y + 12);
    doc.text('as final treatment performance. ANOVA has been omitted for early-stage data.', 18, y + 16);
    doc.setTextColor(0, 0, 0);
    y += 28;
  } else if (maxN >= 3 && descRows.length >= 2) {
    const trialDesign = trial.TrialDesign || trial.Design || 'RCBD';
    let anova;
    let designName = trialDesign;
    if (trialDesign === 'Factorial' || trialDesign === 'Split-Plot') {
      anova = performTwoWayANOVA(projectTrials, { metric: primaryField, excludeOutliers });
      if (anova.error) anova = performANOVA(projectTrials, { metric: primaryField, design: 'RCBD', excludeOutliers });
      else designName = trialDesign === 'Split-Plot' ? 'Split-Plot (Two-Way)' : 'Factorial Two-Way';
    } else {
      const design = /CRD/i.test(trialDesign) ? 'CRD' : 'RCBD';
      anova = performANOVA(projectTrials, { metric: primaryField, design, excludeOutliers });
      designName = design;
    }
    
    if (anova && !anova.error && anova.anovaTable) {
      if (y + 20 > ph - 20) { doc.addPage(); y = 20; }
      doc.setFont(undefined, 'bold'); doc.setFontSize(10);
      doc.text(`Stage 2: Analysis of Variance (ANOVA - ${designName})`, 14, y);
      y += 5;

      const nf = (v, d = 2) => Number.isFinite(v) ? Number(v).toFixed(d) : '—';
      autoTable(doc, {
        startY: y,
        head: [['Source of Variation', 'DF', 'SS', 'MS', 'F-Value', 'P-Value', 'Significance']],
        body: anova.anovaTable.source.map((src, i) => {
          const pVal = anova.anovaTable.p[i];
          const sig = pVal !== null && pVal !== undefined ? (pVal < 0.01 ? '**' : pVal < 0.05 ? '*' : 'ns') : '';
          return [
            src,
            anova.anovaTable.df[i] ?? '—',
            nf(anova.anovaTable.ss[i]),
            nf(anova.anovaTable.ms[i]),
            nf(anova.anovaTable.f[i]),
            pVal !== null && pVal !== undefined ? pVal.toFixed(4) : '—',
            sig
          ];
        }),
        headStyles: { fillColor: DARK },
        theme: 'grid',
        styles: { fontSize: 8.5 }
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 6;

      // Draw Experimental Quality & Precision Block
      if (y + 40 > ph - 20) { doc.addPage(); y = 20; }
      doc.setFont(undefined, 'bold'); doc.setFontSize(9.5);
      doc.text('Experimental Precision & Quality Certification:', 14, y);
      y += 5;
      
      const getCvRating = (c) => {
        if (c < 10) return 'Excellent Precision';
        if (c <= 20) return 'Good Precision';
        if (c <= 30) return 'Acceptable Precision';
        return 'Poor Precision (High Variation)';
      };

      const cvVal = anova.cv ?? 0;
      const semVal = anova.semGlobal ?? 0;
      const cd5Val = anova.cd5 ?? 0;
      const cd1Val = anova.cd1 ?? 0;
      const balanceStatus = anova.balanceWarning ? 'Unbalanced Layout' : 'Balanced Layout';
      const outlierCount = anova.detectedOutliers?.length || 0;
      const outlierHandling = excludeOutliers ? 'Automatically Excluded' : 'Flagged but Kept';

      const qualityRows = [
        ['Coefficient of Variation (CV%)', `${cvVal.toFixed(2)}% (${getCvRating(cvVal)})`, 'Design Balance Status', balanceStatus],
        ['Global Standard Error (SEm±)', `± ${semVal.toFixed(4)}`, 'Layout Configuration', `${anova.treatments?.length || 0} Treatments × ${maxN} Replications`],
        ['Critical Difference (CD / LSD 5%)', cd5Val.toFixed(4), 'Outliers Detected', `${outlierCount} plot(s)`],
        ['Critical Difference (CD / LSD 1%)', cd1Val.toFixed(4), 'Outliers Handling Status', outlierHandling]
      ];

      autoTable(doc, {
        startY: y,
        body: qualityRows,
        theme: 'plain',
        styles: { fontSize: 8, cellPadding: 2 },
        columnStyles: {
          0: { fontStyle: 'bold', cellWidth: 50 },
          2: { fontStyle: 'bold', cellWidth: 50 }
        }
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 6;

      // Print Outlier details
      if (anova.detectedOutliers && anova.detectedOutliers.length > 0) {
        if (y + 15 > ph - 20) { doc.addPage(); y = 20; }
        doc.setFont(undefined, 'bold'); doc.setFontSize(8.5);
        doc.text('Flagged Outliers Log:', 14, y);
        y += 4;
        doc.setFont(undefined, 'normal'); doc.setFontSize(8);
        anova.detectedOutliers.forEach(out => {
          doc.text(`• Treatment: ${out.treatment} | Rep/Block: ${out.block} | Observed Value: ${out.value} | Residual Z-score: ${out.zScore.toFixed(2)} (${outlierHandling})`, 16, y);
          y += 4;
        });
        y += 3;
      }

      // Experimental Assumption Checks
      if (anova.assumptions) {
        if (y + 25 > ph - 20) { doc.addPage(); y = 20; }
        doc.setFont(undefined, 'bold'); doc.setFontSize(9);
        doc.text('Experimental Assumption Verification:', 14, y);
        y += 5;
        doc.setFont(undefined, 'normal'); doc.setFontSize(8.5);
        const normPass = anova.assumptions.normalityPassed ? 'Passed' : 'Failed (p < 0.05)';
        const varPass = anova.assumptions.variancePassed ? 'Passed' : 'Failed (p < 0.05)';
        doc.text(`• Normality of Residuals (JB Test): ${normPass} | Statistic: ${anova.assumptions.statistic?.toFixed(3) || '—'} (p = ${anova.assumptions.normalityP !== null && anova.assumptions.normalityP !== undefined ? anova.assumptions.normalityP.toFixed(4) : '—'})`, 14, y);
        y += 4.5;
        doc.text(`• Homogeneity of Variances (Levene's Test): ${varPass} | Statistic: ${anova.assumptions.fStatistic?.toFixed(3) || '—'} (p = ${anova.assumptions.varianceP !== null && anova.assumptions.varianceP !== undefined ? anova.assumptions.varianceP.toFixed(4) : '—'})`, 14, y);
        y += 4.5;
        if (anova.assumptions.recommendation) {
          doc.setFont(undefined, 'italic');
          doc.text(`• Recommendation: ${anova.assumptions.recommendation}`, 14, y);
          doc.setFont(undefined, 'normal');
          y += 5;
        }
        y += 4;
      }

      // Stage 3: Multiple Comparison Tests
      const hasSignificantEffect = anova.isTwoWay ? (anova.factorA?.p < 0.05 || anova.factorB?.p < 0.05 || anova.interaction?.p < 0.05) : (anova.pValue < 0.05);
      if (hasSignificantEffect) {
        if (y + 22 > ph - 20) { doc.addPage(); y = 20; }
        doc.setFont(undefined, 'bold'); doc.setFontSize(9.5);
        doc.text('Stage 3: Multiple Comparisons (Tukey HSD Letter Groupings)', 14, y);
        y += 5;

        const tukey = performTukeyHSD(projectTrials, { metric: primaryField, anova });
        if (tukey && tukey.groups) {
          const groupRows = descRows.map(r => {
            const letter = tukey.groups[r.treatment] || 'a';
            return {
              treatment: r.treatment,
              meanVal: r.meanVal,
              letter: letter
            };
          });
          
          groupRows.sort((a, b) => b.meanVal - a.meanVal);

          autoTable(doc, {
            startY: y,
            head: [['Treatment/Formulation', `Mean (${metricUnit})`, 'Tukey HSD Grouping']],
            body: groupRows.map(r => [r.treatment, r.meanVal.toFixed(2), r.letter]),
            headStyles: { fillColor: TEAL },
            theme: 'striped',
            styles: { fontSize: 8.5 }
          });
          y = (doc.lastAutoTable?.finalY ?? y) + 8;
        }

        // Duncan's Multiple Range Test (MRT)
        const duncan = performDuncanMRT(projectTrials, { metric: primaryField });
        if (duncan && duncan.groups && !duncan.error) {
          if (y + 22 > ph - 20) { doc.addPage(); y = 20; }
          doc.setFont(undefined, 'bold'); doc.setFontSize(9.5);
          doc.text("Duncan's Multiple Range Test (MRT) Groupings", 14, y);
          y += 5;
          
          const duncanRows = descRows.map(r => {
            const letter = duncan.groups[r.treatment] || 'a';
            return {
              treatment: r.treatment,
              meanVal: r.meanVal,
              letter: letter
            };
          });
          
          duncanRows.sort((a, b) => b.meanVal - a.meanVal);

          autoTable(doc, {
            startY: y,
            head: [['Treatment/Formulation', `Mean (${metricUnit})`, 'Duncan Grouping']],
            body: duncanRows.map(r => [r.treatment, r.meanVal.toFixed(2), r.letter]),
            headStyles: { fillColor: [37, 99, 235] },
            theme: 'striped',
            styles: { fontSize: 8.5 }
          });
          y = (doc.lastAutoTable?.finalY ?? y) + 8;
        }

        // Dunnett's Test vs Control (UTC)
        if (controlName) {
          const dunnett = performDunnettTest(projectTrials, controlName, { metric: primaryField });
          if (dunnett && dunnett.comparisons && !dunnett.error) {
            if (y + 22 > ph - 20) { doc.addPage(); y = 20; }
            doc.setFont(undefined, 'bold'); doc.setFontSize(9.5);
            doc.text(`Dunnett's Comparative Test vs. Control (${controlName})`, 14, y);
            y += 5;
            const dunnettRows = dunnett.comparisons.map(c => [
              c.treatment,
              c.treatmentMean.toFixed(2),
              c.controlMean.toFixed(2),
              c.difference.toFixed(2),
              c.tStatistic.toFixed(2),
              c.significant ? 'Significant (*)' : 'Non-significant (ns)'
            ]);
            autoTable(doc, {
              startY: y,
              head: [['Treatment', 'Mean', 'Control Mean', 'Difference', 't-Stat', 'Significance (α=0.05)']],
              body: dunnettRows,
              headStyles: { fillColor: [147, 51, 234] },
              theme: 'striped',
              styles: { fontSize: 8.5 }
            });
            y = (doc.lastAutoTable?.finalY ?? y) + 10;
          }
        }
      } else {
        if (y + 12 > ph - 20) { doc.addPage(); y = 20; }
        doc.setFontSize(9); doc.setTextColor(120, 120, 120);
        doc.text('Stage 3: Post-hoc tests (Tukey/Duncan/Dunnett) skipped because ANOVA is not significant (P >= 0.05).', 14, y);
        doc.setTextColor(0, 0, 0); doc.setFontSize(10);
        y += 8;
      }
    } else {
      if (y + 12 > ph - 20) { doc.addPage(); y = 20; }
      doc.setFontSize(9); doc.setTextColor(120, 120, 120);
      doc.text('ANOVA calculation error: ' + (anova?.error || 'Unknown error'), 14, y);
      doc.setTextColor(0, 0, 0); doc.setFontSize(10);
      y += 8;
    }
  } else {
    if (y + 12 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFontSize(9); doc.setTextColor(120, 120, 120);
    doc.text('ANOVA and multiple comparisons omitted (replications < 3).', 14, y);
    doc.setTextColor(0, 0, 0); doc.setFontSize(10);
    y += 8;
  }
  return y;
}

function yieldAnovaTable(doc, y, ph, trial) {
  const allTrials = getBackupTrials();
  const projectTrials = allTrials.filter(t => t.ProjectID && trial.ProjectID && String(t.ProjectID) === String(trial.ProjectID));
  
  const categoryId = trial.Category || 'herbicide';
  if (categoryId !== 'nutrition' && categoryId !== 'biostimulant') return y;

  // Check if any trials have yield values
  const hasYield = projectTrials.some(t => t.YieldValue || t.Yield);
  if (!hasYield) return y;

  const treatments = {};
  projectTrials.forEach(t => {
    const trt = t.FormulationName || 'Untreated Check';
    if (!treatments[trt]) treatments[trt] = [];
    const val = parseFloat(t.YieldValue || t.Yield);
    if (val !== undefined && val !== null && !isNaN(val)) {
      treatments[trt].push(val);
    }
  });

  const descRows = [];
  Object.entries(treatments).forEach(([trt, vals]) => {
    const n = vals.length;
    if (n === 0) return;
    const mean = vals.reduce((a, b) => a + b, 0) / n;
    let sd = 0, cv = 0, se = 0;
    if (n > 1) {
      const squaredDiffs = vals.map(v => Math.pow(v - mean, 2));
      const variance = squaredDiffs.reduce((a, b) => a + b, 0) / (n - 1);
      sd = Math.sqrt(variance);
      cv = mean > 0 ? (sd / mean) * 100 : 0;
      se = sd / Math.sqrt(n);
    }
    const tCrit = n > 1 ? getStudentTCritical(0.05, n - 1) : 0;
    const ci_lower = mean - (tCrit * se);
    const ci_upper = mean + (tCrit * se);
    descRows.push({
      treatment: trt,
      meanSE: `${mean.toFixed(2)} ± ${se.toFixed(2)}`,
      sd: sd.toFixed(2),
      se: se.toFixed(2),
      cv: cv.toFixed(1) + '%',
      ciRange: `95% CI: ${ci_lower.toFixed(2)}–${ci_upper.toFixed(2)}`,
      n,
      meanVal: mean
    });
  });

  if (descRows.length < 2) return y;

  if (y + 20 > ph - 20) { doc.addPage(); y = 20; }
  doc.setFont(undefined, 'bold'); doc.setFontSize(10);
  doc.text(`Stage 4: Crop Yield Descriptive Statistics & ANOVA`, 14, y);
  y += 5;

  autoTable(doc, {
    startY: y,
    head: [['Treatment/Formulation', 'Yield Mean ± SE', 'SD', 'CV%', '95% Confidence Interval', 'Replications']],
    body: descRows.map(r => [r.treatment, r.meanSE, r.sd, r.cv, r.ciRange, String(r.n)]),
    headStyles: { fillColor: DARK },
    theme: 'striped',
    styles: { fontSize: 8.5 }
  });
  y = (doc.lastAutoTable?.finalY ?? y) + 5;

  const maxN = Math.max(...descRows.map(r => r.n), 0);
  if (maxN >= 3) {
    const trialDesign = trial.TrialDesign || trial.Design || 'RCBD';
    const design = /CRD/i.test(trialDesign) ? 'CRD' : 'RCBD';
    
    // We mock projectTrials with yield values inside EfficacyDataJSON to run ANOVA
    const mockTrials = projectTrials.map(t => {
      const yieldVal = parseFloat(t.YieldValue || t.Yield || 0);
      return {
        ...t,
        EfficacyDataJSON: JSON.stringify([{
          daa: 999,
          yield: yieldVal
        }])
      };
    });

    const anova = performANOVA(mockTrials, { metric: 'yield', daa: 999, design });
    if (anova && !anova.error && anova.anovaTable) {
      autoTable(doc, {
        startY: y,
        head: [['Yield Variation Source', 'DF', 'SS', 'MS', 'F-Value', 'P-Value', 'Significance']],
        body: anova.anovaTable.source.map((src, i) => {
          const pVal = anova.anovaTable.p[i];
          const sig = pVal !== null && pVal !== undefined ? (pVal < 0.01 ? '**' : pVal < 0.05 ? '*' : 'ns') : '';
          return [
            src,
            anova.anovaTable.df[i] ?? '—',
            anova.anovaTable.ss[i]?.toFixed(2) ?? '—',
            anova.anovaTable.ms[i]?.toFixed(2) ?? '—',
            anova.anovaTable.f[i]?.toFixed(2) ?? '—',
            pVal !== null && pVal !== undefined ? pVal.toFixed(4) : '—',
            sig
          ];
        }),
        headStyles: { fillColor: DARK },
        theme: 'grid',
        styles: { fontSize: 8.5 }
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 10;
    }
  }
  return y;
}

async function addWeedIdSection(doc, weedPhotos, trial, y, ph, sectionNumber = 6) {
  if (!weedPhotos.length) return y;
  doc.addPage(); y = 20;
  const repConfig = getReportConfig(trial);
  const recordLabel = repConfig.cat === 'herbicide' ? 'Weed Identification Record' :
                      repConfig.cat === 'fungicide' ? 'Disease Identification Record' :
                      repConfig.cat === 'pesticide' ? 'Pest Identification Record' :
                      'Target Identification Record';
  y = secHeading(doc, `${sectionNumber}. ${recordLabel}`, y, ph);
  const targetVal = trial[repConfig.config.targetField] || trial.WeedSpecies;
  if (targetVal?.trim()) {
    doc.setFont(undefined, 'bold'); doc.text(`${repConfig.targetLabel}:`, 14, y); y += 5;
    doc.setFont(undefined, 'normal');
    doc.text(doc.splitTextToSize(targetVal, doc.internal.pageSize.getWidth() - 28), 14, y);
    y += 12;
  }
  for (const p of weedPhotos) {
    const src = photoSrc(p); if (!src) continue;
    if (y + 80 > ph - 20) { doc.addPage(); y = 20; }
    try {
      const imgData = await toBase64(src, 400); if (!imgData) continue;
      const img = new Image(); img.src = imgData;
      await new Promise(r => { img.onload = r; img.onerror = r; });
      const ar = img.width > 0 ? img.width / img.height : 1;
      const iw = ar >= 1 ? 60 : 60 * ar; const ih = ar >= 1 ? 60 / ar : 60;
      addImgSafe(doc, imgData, 14, y, iw, ih);
      const best = p.identifications?.[0];
      doc.setFontSize(12); doc.setFont(undefined, 'bold');
      doc.text(best?.name || 'Unknown Species', 82, y + 10);
      doc.setFontSize(10); doc.setFont(undefined, 'normal');
      doc.text(`Common name: ${best?.commonNames?.[0] || '—'}`, 82, y + 20);
      doc.text(`Confidence: ${best?.confidence ? (best.confidence * 100).toFixed(1) + '%' : 'N/A'}`, 82, y + 30);
      y += 72;
    } catch { /* skip */ }
  }
  return y;
}

// ═════════════════════════════════════════════════════════════════════════════
//  EXPORT 1 — generateComprehensivePdf
//  Full multi-page PDF: header, metadata, weather, soil, ANOVA, efficacy,
//  WCE table, timeline, conclusion, ingredients, photo log, weed ID, brief
// ═════════════════════════════════════════════════════════════════════════════
export async function generateComprehensivePdf(trial, options = {}) {
  const { withIngredients = true, withWeeds = true, withTimeline = true,
          showPhotoDates = true, formulations = [] } = options;
  const repConfig = getReportConfig(trial);
  const categoryId = repConfig.cat;
  const primaryColor = repConfig.primaryColor;
  
  toast(`Generating Comprehensive ${repConfig.config.name} PDF…`, 'info');
  const [doc] = await Promise.all([createDoc(), ensureAutoTable()]);
  const pw       = doc.internal.pageSize.getWidth();
  const ph       = doc.internal.pageSize.getHeight();
  const efficacy = validateEfficacyData(safeJsonParse(trial.EfficacyDataJSON, []), categoryId, true);
  const photos   = safeJsonParse(trial.PhotoURLs, []);
  const weedPhotos = safeJsonParse(trial.WeedPhotosJSON, []);
  const trialDate = fmtDate(trial.Date);
  const dataFields = getAllTrialDataFields(trial, options);

  pdfHeader(doc, `${repConfig.config.name} Trial Report`, trial.FormulationName);
  let y = 50;

  // Set category colors dynamically
  const proj = getProjectForTrial(trial);
  const isNonCrop = categoryId === 'herbicide' && (!trial.Crop || trial.Crop === '—' || trial.Crop === 'N/A' || trial.Crop.toLowerCase().includes('non-crop') || trial.Crop.toLowerCase().includes('non crop') || trial.Crop === 'Non-Crop');
  const cropLabel = isNonCrop ? 'Site Type' : 'Crop';
  const cropValue = isNonCrop ? (trial.SiteType || proj?.SiteType || trial.Site || 'Open field') : dataFields.crop;

  // 2-column metadata
  doc.setFontSize(10);
  const lx = 14, rx = pw / 2 + 10;
  
  const rawMeta = [];
  const addMeta = (label, val, force = false) => {
    const isEmpty = !val || String(val).trim() === '' || String(val).trim() === '—' || String(val).trim() === 'N/A';
    if (!isEmpty || force) {
      rawMeta.push({ label, val: val || 'N/A' });
    }
  };

  addMeta('Investigator', formatInvestigatorName(trial.InvestigatorName), true);
  addMeta('Date', trialDate, true);
  addMeta('Location', trial.Location, true);
  addMeta('Dosage', trial.Dosage, true);
  addMeta(cropLabel, cropValue, true);
  addMeta(categoryId === 'herbicide' ? 'Weed Growth Stage' : 'Growth Stage', categoryId === 'herbicide' ? trial.WeedGrowthStage : dataFields.cropStage);
  if (categoryId !== 'herbicide') {
    addMeta('Yield', dataFields.yieldValue);
    addMeta('BBCH Code', dataFields.bbchCode);
  }
  addMeta('Application Timing', dataFields.applicationTiming);
  addMeta('Application Method', dataFields.applicationMethod);
  addMeta('Spray Volume', dataFields.sprayVolume);
  addMeta('Nozzle', dataFields.nozzle);
  addMeta('Result', trial.Result || 'Pending', true);
  addMeta('Replication', trial.Replication);
  addMeta('Status', (trial.IsCompleted === true || trial.IsCompleted === 'true') ? 'Finalized' : 'Ongoing', true);
  if (trial.PlotNumber) {
    addMeta('Plot #', trial.PlotNumber);
  }

  const meta2 = [];
  for (let i = 0; i < rawMeta.length; i += 2) {
    const left = rawMeta[i];
    const right = rawMeta[i + 1];
    const leftStr = `${left.label}: ${left.val}`;
    const rightStr = right ? `${right.label}: ${right.val}` : '';
    meta2.push([leftStr, rightStr]);
  }

  meta2.forEach(([l, r]) => { doc.text(l, lx, y); if (r) doc.text(r, rx, y); y += 6; });
  y += 2;

  if (repConfig.targetValue?.trim() && repConfig.targetValue !== 'N/A') {
    doc.setFont(undefined, 'bold'); doc.text(`Target ${repConfig.targetLabel}:`, lx, y); y += 5;
    doc.setFont(undefined, 'normal');
    const wl = doc.splitTextToSize(repConfig.targetValue, pw - 28);
    doc.text(wl, lx, y); y += wl.length * 5 + 5;
  }

  // Weather box
  if (trial.Temperature) {
    if (y + 22 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFillColor(241, 245, 249); doc.rect(lx, y - 4, pw - 28, 20, 'F');
    doc.setFont(undefined, 'bold'); doc.text('Weather on Application Day:', 16, y);
    doc.setFont(undefined, 'normal');
    let weatherStr = `Temp: ${trial.Temperature}°C  |  Humidity: ${trial.Humidity || '—'}%  |  Wind: ${trial.Windspeed || '0'} km/h  |  Rain: ${trial.Rain || '0'} mm`;
    if (trial.DewPoint) weatherStr += `  |  Dew Point: ${trial.DewPoint}°C`;
    if (trial.CloudCover) weatherStr += `  |  Cloud Cover: ${trial.CloudCover}%`;
    if (trial.Sunlight) weatherStr += `  |  Solar Radiation: ${trial.Sunlight} W/m²`;
    doc.text(weatherStr, 16, y + 7);
    y += 24;
  }

  // Soil box - only render if actual soil profile data exists
  const sl = formatSoilProfile(dataFields.soil);
  if (dataFields.soil && sl && sl !== '—') {
    if (y + 22 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFillColor(...AMBER50); doc.rect(lx, y - 4, pw - 28, 20, 'F');
    doc.setFont(undefined, 'bold'); doc.text('Soil Profile (0-30 cm):', 16, y);
    doc.setFont(undefined, 'normal');
    doc.text(doc.splitTextToSize(sl, pw - 34), 16, y + 7);
    y += 24;
  }

  y += 4;

  // Trial Design heading
  y = secHeading(doc, '1. Trial Design & Conditions', y, ph);

  let nextSec = 2;

  // ANOVA - only for project-grouped/replicated trials
  if (trial.ProjectID) {
    y = secHeading(doc, `${nextSec++}. Statistical Analysis (ANOVA)`, y, ph);
    y = anovaTable(doc, safeJsonParse(trial.StatisticsJSON, {}), y, ph, trial, options);
  }

  // Efficacy Analysis
  const effSecNum = nextSec++;
  y = secHeading(doc, `${effSecNum}. Efficacy Analysis`, y, ph);
  const summary = coverSummary(efficacy, trial);
  if (summary) {
    const cls = doc.splitTextToSize('Analysis: ' + summary, pw - 28);
    if (y + cls.length * 5 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFontSize(9); doc.text(cls, 14, y, { maxWidth: pw - 28 });
    y += cls.length * 5 + 8; doc.setFontSize(10);
  }
  const wce = calcWCE(efficacy, categoryId, trial);
  if (wce.length) {
    if (y + 30 > ph - 20) { doc.addPage(); y = 20; }
    const isVigor = (categoryId === 'nutrition' || categoryId === 'biostimulant');
    const obsUnit = isVigor ? '/10' : '';
    const hasYield = parseFloat(trial.YieldValue || trial.Yield || 0) > 0;
    const metricColHeader = (isVigor && !hasYield) ? 'Visual Vigor Rating (0–10)' : `${repConfig.primaryMetricKey} (${repConfig.primaryMetricUnit})`;
    autoTable(doc, {
      startY: y,
      head: [[repConfig.targetLabel, `Initial ${repConfig.primaryObsLabel}`, `Final ${repConfig.primaryObsLabel}`, metricColHeader]],
      body: wce.map(w => [w.species, w.initialCover.toFixed(1) + obsUnit, w.finalCover.toFixed(1) + obsUnit, w.wce.toFixed(1)]),
      headStyles: { fillColor: primaryColor }, theme: 'striped', styles: { fontSize: 9 },
      didParseCell: italicCellHook
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 10;
    if (categoryId === 'herbicide') {
      doc.setFont(undefined, 'italic'); doc.setFontSize(8); doc.setTextColor(100, 100, 100);
      doc.text('*Note: Total cover represents estimated canopy cover of the plot, not the mathematical sum of individual species covers.', 14, y - 6);
      doc.setFont(undefined, 'normal'); doc.setFontSize(10); doc.setTextColor(0, 0, 0);
    }
  }



  // Crop Yield Analysis Section
  if (categoryId === 'nutrition' || categoryId === 'biostimulant') {
    y = yieldAnovaTable(doc, y, ph, trial);
  }

  // Timeline
  if (withTimeline && efficacy.length) {
    const timelineTitle = 
      categoryId === 'herbicide' ? 'Treatment Timeline' : 
      categoryId === 'fungicide' ? 'Disease Progress Timeline' :
      categoryId === 'pesticide' ? 'Pest Population Timeline' :
      'Crop Development Timeline';
    y = secHeading(doc, `${nextSec++}. ${timelineTitle}`, y, ph);
    const timelineData = getTimelineData(efficacy, categoryId, trial);
    autoTable(doc, {
      startY: y,
      head: [timelineData.headers],
      body: timelineData.rows,
      headStyles: { fillColor: primaryColor },
      theme: 'striped',
      styles: {
        fontSize: Math.max(5.5, Math.min(8, 9 - timelineData.headers.length * 0.4)),
        overflow: 'linebreak',
        cellPadding: 1.5
      },
      didParseCell: italicCellHook
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 12;
  }

  // Visual Analytics (Charts)
  if (categoryId === 'herbicide' && efficacy.length >= 2) {
    if (y + 55 > ph - 20) { doc.addPage(); y = 20; }
    y = secHeading(doc, `${nextSec++}. Visual Analytics & Trajectories`, y, ph);
    
    const getDaaVal = (o) => {
      if (o.daa !== undefined && o.daa !== null && o.daa !== '' && o.daa !== '—') {
        const parsed = Number(o.daa);
        if (!isNaN(parsed)) return parsed;
      }
      return calculateDAA(o.date, trial.Date || '');
    };
    const sorted = [...efficacy].sort((a,b) => getDaaVal(a) - getDaaVal(b));
    const xVal = sorted.map(o => getDaaVal(o));
    
    const coverVal = sorted.map(o => getObservationPrimaryValue(categoryId, o) ?? 0);
    const baseCover = coverVal[0] || 0;
    const greenVal = sorted.map(o => {
      const ct = getObservationPrimaryValue(categoryId, o) ?? 0;
      const wceVal = baseCover > 0 ? Math.max(0, ((baseCover - ct) / baseCover) * 100) : 0;
      return Math.max(0, Math.min(100, ct * (1 - wceVal / 100)));
    });
    
    const necroVal = greenVal.map(g => baseCover > 0 ? Math.max(0, Math.min(100, ((baseCover - g) / baseCover) * 100)) : 0);
    const densityVal = coverVal.map(c => Math.max(0, Math.round(c * 1.5)));
    
    const chartW = 85;
    const chartH = 42;
    
    drawVectorChart(doc, 14, y, chartW, chartH, 'Weed Cover (%) vs DAA', xVal, coverVal, 100, '%');
    drawVectorChart(doc, 111, y, chartW, chartH, 'Greenness Score (%) vs DAA', xVal, greenVal, 100, '%');
    y += chartH + 5;
    
    if (y + chartH > ph - 20) { doc.addPage(); y = 20; }
    drawVectorChart(doc, 14, y, chartW, chartH, 'Necrosis (%) vs DAA', xVal, necroVal, 100, '%');
    drawVectorChart(doc, 111, y, chartW, chartH, 'Weed Density (est. plants/m²) vs DAA', xVal, densityVal, Math.max(10, ...densityVal), '');
    y += chartH + 10;
  }

  // Conclusion & Notes
  y = conclusionNotes(doc, trial, y, ph);
  y = addScientificInterpretation(doc, trial, efficacy, categoryId, y, ph);

  // Ingredients
  if (withIngredients && trial.FormulationID) {
    const form = formulations.find(f => f.ID === trial.FormulationID);
    const ings = safeJsonParse(form?.IngredientsJSON, []);
    if (ings.length) {
      y = secHeading(doc, 'Formulation Ingredients', y, ph);
      autoTable(doc, {
        startY: y,
        head: [['Ingredient', 'Quantity', 'Unit']],
        body: ings.map(i => [i.name, i.quantity, i.unit]),
        headStyles: { fillColor: primaryColor }, theme: 'striped'
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 10;
    }
  }

  // Photos
  if (photos.length) {
    y = secHeading(doc, `${nextSec++}. Field Photo Log`, y, ph);
    y = await addPhotoGrid(doc, photos, y, ph, 50, showPhotoDates, trial.Date);
  }

  // Agronomic Inputs & Crop Management Operations Log
  const trialApps = safeJsonParse(trial.ApplicationLogJSON || trial.agronomicInputsJSON, []);
  if (trialApps.length > 0) {
    y = secHeading(doc, `${nextSec++}. Agronomic Management & Trial Inputs Log`, y, ph);
    const appHead = [['App #', 'Date', 'Type', 'Product / Formulation', 'Dosage & Unit', 'Method', 'Crop Stage', 'Target / Purpose', 'Notes']];
    const appBody = trialApps.map((a, aIdx) => [
      a.code || `App ${aIdx + 1}`,
      a.date ? String(a.date).split('T')[0] : '—',
      (a.inputType || 'Input').toUpperCase(),
      [a.productName, a.activeIngredient ? `(${a.activeIngredient})` : ''].filter(Boolean).join(' ') || '—',
      [a.dosage, a.dosageUnit].filter(Boolean).join(' ') || '—',
      a.method || 'Foliar Spray',
      a.cropStage || '—',
      a.targetPurpose || '—',
      a.notes || '—',
    ]);
    autoTable(doc, {
      startY: y,
      head: appHead,
      body: appBody,
      headStyles: { fillColor: primaryColor },
      theme: 'striped',
      styles: { fontSize: 8 },
      margin: { left: 14, right: 14 },
    });
  }

  // Harvest & Yield Report Section
  const rawHarvest = safeJsonParse(trial.HarvestDataJSON, {}) || {};
  const rawPickingsList = Array.isArray(rawHarvest.pickings) ? rawHarvest.pickings : [];
  const pickingsList = mergeHarvestPickingsWithEfficacy(trial, rawPickingsList);
  const mergedTotals = pickingsList.length > 0 ? calculateHarvestTotals(pickingsList) : null;
  const harvest = {
    ...rawHarvest,
    actualMarketableWeight: rawHarvest.actualMarketableWeight || mergedTotals?.cumulativeMarketableYield || '',
    actualUnmarketableWeight: rawHarvest.actualUnmarketableWeight || mergedTotals?.cumulativeUnmarketableYield || '',
    actualFruitCount: rawHarvest.actualFruitCount || mergedTotals?.cumulativeFruitCount || '',
    harvestDate: rawHarvest.harvestDate || pickingsList[pickingsList.length - 1]?.harvestDate || '',
    yieldUnit: rawHarvest.yieldUnit || pickingsList[0]?.yieldUnit || trial.YieldUnit || 'kg/plot',
  };
  if (harvest && (harvest.actualFruitCount || harvest.actualMarketableWeight || harvest.actualUnmarketableWeight || harvest.notes || pickingsList.length > 0 || trial.YieldValue)) {
    y = secHeading(doc, `${nextSec++}. Harvest & Yield Report`, y, ph);
    const totalW = (parseFloat(harvest.actualMarketableWeight || 0) + parseFloat(harvest.actualUnmarketableWeight || 0));
    const avgW = harvest.actualFruitCount > 0 ? (totalW / harvest.actualFruitCount).toFixed(1) : '—';
    const markPct = totalW > 0 ? ((parseFloat(harvest.actualMarketableWeight || 0) / totalW) * 100).toFixed(1) : '—';
    const unit = harvest.yieldUnit || trial.YieldUnit || 'kg/plot';

    autoTable(doc, {
      startY: y,
      head: [['Metric Parameter', 'Recorded Value']],
      body: [
        ['Harvest Date', harvest.harvestDate || '—'],
        ['Fruit Count per Plant', harvest.actualFruitCount ? String(harvest.actualFruitCount) : '—'],
        [`Marketable Yield (${unit})`, harvest.actualMarketableWeight ? `${harvest.actualMarketableWeight} ${unit}` : (trial.YieldValue ? `${trial.YieldValue} ${unit}` : '—')],
        [`Unmarketable Yield (${unit})`, harvest.actualUnmarketableWeight ? `${harvest.actualUnmarketableWeight} ${unit}` : '—'],
        [`Total Yield Weight (${unit})`, totalW ? `${totalW} ${unit}` : '—'],
        ['Average Unit Weight (g)', avgW !== '—' ? `${avgW} g` : '—'],
        ['Marketable Percentage (%)', markPct !== '—' ? `${markPct}%` : '—'],
        ['Remarks / Harvest Notes', harvest.notes || '—']
      ],
      headStyles: { fillColor: primaryColor },
      theme: 'striped',
      styles: { fontSize: 9 }
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 8;

    // Multi-Picking Breakdown Table
    if (pickingsList.length > 0) {
      if (y + 35 > ph - 20) { doc.addPage(); y = 20; }
      doc.setFont(undefined, 'bold'); doc.setFontSize(9.5);
      doc.text('Sequential Harvest Pickings Breakdown:', 14, y); y += 5;
      doc.setFont(undefined, 'normal');

      const pickHead = [['Pick #', 'Date', 'Marketable', 'Unmarketable', 'Total', 'Market %', 'Count', 'Notes']];
      const pickBody = pickingsList.map(p => {
        const m = p.actualMarketableWeight ?? p.marketableWeight ?? '—';
        const u = p.actualUnmarketableWeight ?? p.unmarketableWeight ?? '—';
        const pTot = (parseFloat(m || 0) + parseFloat(u || 0)) || '—';
        const pRatio = pTot > 0 && typeof m === 'number' ? `${((m / pTot) * 100).toFixed(1)}%` : (p.marketableRatio || '—');
        return [
          String(p.pickingNumber ?? 1),
          p.harvestDate || '—',
          m !== '—' ? `${m} ${p.yieldUnit || unit}` : '—',
          u !== '—' ? `${u} ${p.yieldUnit || unit}` : '—',
          pTot !== '—' ? `${pTot} ${p.yieldUnit || unit}` : '—',
          pRatio,
          String(p.actualFruitCount ?? p.fruitCount ?? '—'),
          [p.cullReason, p.notes].filter(Boolean).join(' | ') || '—'
        ];
      });

      autoTable(doc, {
        startY: y,
        head: pickHead,
        body: pickBody,
        headStyles: { fillColor: primaryColor },
        theme: 'striped',
        styles: { fontSize: 8 }
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 10;
    }

    // Render Harvest Photos if any
    const harvestPhotos = harvest.photos || [];
    if (harvestPhotos.length > 0) {
      if (y + 40 > ph - 20) { doc.addPage(); y = 20; }
      doc.setFont(undefined, 'bold'); doc.setFontSize(10);
      doc.text('Harvest Photo Gallery:', 14, y); y += 6;
      y = await addPhotoGrid(doc, harvestPhotos, y, ph, 40, false, trial.Date);
    }
  }

  // Target Identification Record Section
  if (withWeeds) await addWeedIdSection(doc, weedPhotos, trial, y, ph, nextSec);

  // Executive Brief
  doc.addPage(); y = 20;
  y = secHeading(doc, 'One-Page Executive Brief', y, ph, 16);
  const brief = [
    ['Treatment', trial.FormulationName || '—'],
    ['Objective', `Assess post-application efficacy and performance of ${trial.FormulationName || 'treatment'} targeting ${repConfig.targetValue} at ${trial.Location || 'test site'}.`],
    ['Key Finding', summary],
    ['Recommendation', (trial.Result === 'Excellent' || trial.Result === 'Good') ? 'Recommend for continued evaluation at expanded sites.' : 'Further evaluation required under varied conditions.'],
    ['Risk & Context', trial.Temperature ? `Applied under ${trial.Temperature}°C, ${trial.Humidity || '—'}% RH, ${trial.Windspeed || '0'} km/h wind.` : 'Weather conditions not recorded.'],
  ];
  brief.forEach(([label, val]) => {
    const wrapped = doc.splitTextToSize(val, pw - 28);
    if (y + wrapped.length * 5 + 10 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFont(undefined, 'bold'); doc.setFontSize(10); doc.text(`${label}:`, 14, y); y += 5;
    doc.setFont(undefined, 'normal'); doc.setFontSize(9);
    doc.text(wrapped, 14, y); y += wrapped.length * 5 + 5;
    doc.setFontSize(10);
  });

  pdfAddFooter(doc, trial.FormulationName || 'Trial');
  doc.save(`Trial_Report_${safeName(trial.FormulationName)}_${trial.Date || 'nodate'}.pdf`);
  toast('PDF downloaded!', 'success');
}

function drawVectorChart(doc, x, y, w, h, title, xVal, yVal, yMax = 100, yUnit = '%') {
  doc.setFillColor(248, 250, 252);
  doc.rect(x, y, w, h, 'F');
  doc.setDrawColor(226, 232, 240);
  doc.rect(x, y, w, h, 'S');
  
  doc.setFont(undefined, 'bold');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(title, x + 5, y + 6);
  
  const px = x + 15;
  const py = y + h - 11;
  const pw_plot = w - 22;
  const ph_plot = h - 22;
  
  doc.setDrawColor(71, 85, 105);
  doc.setLineWidth(0.5);
  doc.line(px, py, px + pw_plot, py);
  doc.line(px, py, px, py - ph_plot);
  
  if (xVal.length === 0) return;
  
  const xMin = Math.min(...xVal);
  const xMax = Math.max(...xVal) || 1;
  const xRange = xMax - xMin || 1;
  
  doc.setDrawColor(13, 148, 136);
  doc.setFillColor(13, 148, 136);
  doc.setLineWidth(1);
  
  const coords = xVal.map((xv, idx) => {
    const yv = yVal[idx] ?? 0;
    const cx = px + ((xv - xMin) / xRange) * pw_plot;
    const cy = py - (yv / yMax) * ph_plot;
    return { cx, cy, xv, yv };
  });
  
  for (let i = 0; i < coords.length - 1; i++) {
    doc.line(coords[i].cx, coords[i].cy, coords[i+1].cx, coords[i+1].cy);
  }
  
  doc.setFont(undefined, 'normal');
  doc.setFontSize(5);
  doc.setTextColor(100, 116, 139);
  
  coords.forEach(pt => {
    doc.circle(pt.cx, pt.cy, 1.2, 'F');
    doc.text(`${pt.yv.toFixed(0)}${yUnit}`, pt.cx - 2, pt.cy - 3);
    doc.text(`D${pt.xv}`, pt.cx - 2, py + 5);
  });
  
  // Axes ticks
  doc.text('0', px - 7, py + 2);
  doc.text(`${(yMax/2).toFixed(0)}`, px - 9, py - ph_plot/2 + 2);
  doc.text(`${yMax.toFixed(0)}`, px - 9, py - ph_plot + 2);

  // Axis Labels
  doc.setFont(undefined, 'bold');
  doc.setFontSize(5);
  doc.text('Days After Application (DAA)', x + w / 2 - 15, y + h - 2);
  
  const yAxisLabel = title.includes('Density') ? 'Plants/m²' : 'Value (%)';
  doc.text(yAxisLabel, px - 6, py - ph_plot - 2);
}

function drawTextWithItalics(doc, text, x, y, maxWidth, lineHeight = 5) {
  const lines = text.split('\n');
  let currentY = y;
  const ph = doc.internal.pageSize.getHeight();
  
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      currentY += 3;
      continue;
    }
    
    const isHeader = /^(Methodology|Results|Conclusions?)\s*:?\s*$/i.test(line) || /^\d+\.\s+[A-Za-z]/.test(line);
    if (isHeader) {
      if (currentY + 12 > ph - 20) { doc.addPage(); currentY = 20; }
      doc.setFont(undefined, 'bold');
      doc.setFontSize(11);
      doc.text(line, x, currentY);
      currentY += 7;
      doc.setFont(undefined, 'normal');
      doc.setFontSize(10);
      continue;
    }
    
    if (currentY + 10 > ph - 20) {
      doc.addPage();
      currentY = 20;
    }
    
    const segments = [];
    const parts = line.split('*');
    parts.forEach((part, index) => {
      const isItalic = (index % 2 === 1);
      if (part) {
        segments.push({ text: part, isItalic });
      }
    });
    
    let currentX = x;
    let lineSegments = [];
    const words = [];
    
    segments.forEach(seg => {
      const segWords = seg.text.split(/(\s+)/);
      segWords.forEach(w => {
        if (w) {
          words.push({ text: w, isItalic: seg.isItalic });
        }
      });
    });
    
    for (const word of words) {
      doc.setFont(undefined, word.isItalic ? 'italic' : 'normal');
      const wordWidth = doc.getTextWidth(word.text);
      
      if (currentX + wordWidth > x + maxWidth && word.text.trim()) {
        lineSegments.forEach(ls => {
          doc.setFont(undefined, ls.isItalic ? 'italic' : 'normal');
          doc.text(ls.text, ls.x, currentY);
        });
        
        currentY += lineHeight;
        if (currentY > ph - 20) {
          doc.addPage();
          currentY = 20;
        }
        currentX = x;
        lineSegments = [];
      }
      
      lineSegments.push({ text: word.text, isItalic: word.isItalic, x: currentX });
      currentX += wordWidth;
    }
    
    lineSegments.forEach(ls => {
      doc.setFont(undefined, ls.isItalic ? 'italic' : 'normal');
      doc.text(ls.text, ls.x, currentY);
    });
    
    currentY += lineHeight + 2;
  }
  
  doc.setFont(undefined, 'normal');
  return currentY;
}

// ═════════════════════════════════════════════════════════════════════════════
//  EXPORT 2 — generateScientificReport  (scientific layout with AI narrative)
// ═════════════════════════════════════════════════════════════════════════════
export async function generateScientificReport(trial, options = {}) {
  const { withIngredients = false, aiSummary = '', showPhotoDates = true, formulations = [] } = options;
  const repConfig = getReportConfig(trial);
  const categoryId = repConfig.cat;

  toast(`Generating Scientific ${repConfig.config.name} Report…`, 'info');
  const [doc] = await Promise.all([createDoc(), ensureAutoTable()]);
  const pw       = doc.internal.pageSize.getWidth();
  const ph       = doc.internal.pageSize.getHeight();
  const efficacy = validateEfficacyData(safeJsonParse(trial.EfficacyDataJSON, []), categoryId, true);
  const photos   = safeJsonParse(trial.PhotoURLs, []);
  const weedPhotos = safeJsonParse(trial.WeedPhotosJSON, []);
  const trialDate  = fmtDate(trial.Date);
  const summary    = coverSummary(efficacy, trial);
  const methodology = methodologySentence(trial, trialDate);

  const primaryColor = repConfig.primaryColor;

  // Header
  doc.setFillColor(...primaryColor); doc.rect(0, 0, pw, 45, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(20); doc.setFont(undefined, 'bold');
  doc.text(`SCIENTIFIC ${repConfig.config.name.toUpperCase()} TRIAL REPORT`, pw / 2, 22, { align: 'center' });
  doc.setFontSize(13); doc.setFont(undefined, 'normal');
  doc.text(`Trial Protocol: ${trial.FormulationName}`, pw / 2, 34, { align: 'center' });
  doc.setTextColor(0, 0, 0);
  let y = 55;

  const dataFields = getAllTrialDataFields(trial, options);

  const proj = getProjectForTrial(trial);
  const isNonCrop = categoryId === 'herbicide' && (
    trial.SiteType ? (trial.SiteType !== 'Crop' && trial.SiteType !== '') :
    (!trial.Crop || trial.Crop === '—' || trial.Crop === 'N/A' || trial.Crop.toLowerCase().includes('non-crop') || trial.Crop.toLowerCase().includes('non crop') || trial.Crop === 'Non-Crop')
  );
  const cropLabel = isNonCrop ? 'Site Type' : 'Crop';
  const cropValue = isNonCrop ? (trial.SiteType || proj?.SiteType || trial.Site || 'Open field') : dataFields.crop;

  // Metadata table (4-column)
  const rawMeta = [];
  const addMeta = (label, val, force = false) => {
    const isEmpty = !val || String(val).trim() === '' || String(val).trim() === '—' || String(val).trim() === 'N/A';
    if (!isEmpty || force) {
      rawMeta.push({ label, val: val || '—' });
    }
  };

  addMeta('Investigator', formatInvestigatorName(trial.InvestigatorName), true);
  addMeta('Date', trialDate, true);
  addMeta('Location', trial.Location, true);
  addMeta('Dosage', trial.Dosage, true);
  addMeta(cropLabel, cropValue, true);
  addMeta(categoryId === 'herbicide' ? 'Weed Growth Stage' : 'Growth Stage', categoryId === 'herbicide' ? trial.WeedGrowthStage : dataFields.cropStage);
  if (categoryId !== 'herbicide') {
    addMeta('Yield', dataFields.yieldValue);
    addMeta('BBCH Code', dataFields.bbchCode);
  }
  addMeta('App Timing', dataFields.applicationTiming);
  addMeta('App Method', dataFields.applicationMethod);
  addMeta('Spray Volume', dataFields.sprayVolume);
  addMeta('Nozzle', dataFields.nozzle);
  addMeta('Status', (trial.IsCompleted === true || trial.IsCompleted === 'true') ? 'Finalized' : 'Ongoing', true);
  addMeta('Result', trial.Result || 'Pending', true);
  addMeta(repConfig.targetLabel, repConfig.targetValue);
  addMeta('Replication', trial.Replication);
  if (trial.PlotNumber) {
    addMeta('Plot #', trial.PlotNumber);
  }

  const metaRows = [];
  for (let i = 0; i < rawMeta.length; i += 2) {
    const left = rawMeta[i];
    const right = rawMeta[i + 1];
    if (right) {
      metaRows.push([left.label, left.val, right.label, right.val]);
    } else {
      metaRows.push([left.label, left.val, '', '']);
    }
  }

  autoTable(doc, {
    startY: y, body: metaRows, theme: 'plain',
    styles: { fontSize: 10, cellPadding: 2 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 35 }, 2: { fontStyle: 'bold', cellWidth: 35 } }
  });
  y = (doc.lastAutoTable?.finalY ?? y) + 10;

  // Executive Summary / AI Narrative
  y = secHeading(doc, 'Executive Summary', y, ph);
  const rawNarrative = aiSummary ||
    `Methodology\n${methodology}\n\nResults\n${summary}\n\nConclusions\n${trial.Conclusion || 'See observations for detailed results.'}`;
  const narrative = getCleanNarrative(rawNarrative, isNonCrop);
  doc.setFont(undefined, 'normal'); doc.setFontSize(10); doc.setTextColor(0, 0, 0);
  y = drawTextWithItalics(doc, narrative, 14, y, pw - 28);
  y += 8;

  // Trial Design
  y = secHeading(doc, '1. Trial Design & Conditions', y, ph);
  if (trial.Temperature) {
    if (y + 22 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFillColor(241, 245, 249); doc.rect(14, y - 4, pw - 28, 20, 'F');
    doc.setFont(undefined, 'bold'); doc.text('Weather Conditions:', 16, y);
    doc.setFont(undefined, 'normal');
    let weatherStr = `Temp: ${trial.Temperature}°C  Humidity: ${trial.Humidity || '—'}%  Wind: ${trial.Windspeed || '—'} km/h  Rain: ${trial.Rain || '—'} mm`;
    if (trial.DewPoint) weatherStr += `  Dew Point: ${trial.DewPoint}°C`;
    if (trial.CloudCover) weatherStr += `  Cloud Cover: ${trial.CloudCover}%`;
    if (trial.Sunlight) weatherStr += `  Solar Radiation: ${trial.Sunlight} W/m²`;
    doc.text(weatherStr, 16, y + 7);
    y += 24;
  }
  const sl2 = formatSoilProfile(dataFields.soil);
  if (dataFields.soil && sl2 && sl2 !== '—') {
    if (y + 22 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFillColor(...AMBER50); doc.rect(14, y - 4, pw - 28, 20, 'F');
    doc.setFont(undefined, 'bold'); doc.text('Soil Profile (0-30 cm):', 16, y);
    doc.setFont(undefined, 'normal');
    doc.text(doc.splitTextToSize(sl2, pw - 34), 16, y + 7);
    y += 24;
  }

  let nextSec = 2;

  // ANOVA - only for project-grouped/replicated trials
  if (trial.ProjectID) {
    y = secHeading(doc, `${nextSec++}. Statistical Analysis (ANOVA)`, y, ph);
    y = anovaTable(doc, safeJsonParse(trial.StatisticsJSON, {}), y, ph, trial, options);
  }

  // Efficacy
  const effSecNum = nextSec++;
  y = secHeading(doc, `${effSecNum}. Efficacy Analysis`, y, ph);
  const wce = calcWCE(efficacy, categoryId, trial);
  if (wce.length) {
    const isVigor = (categoryId === 'nutrition' || categoryId === 'biostimulant');
    const obsUnit = isVigor ? '/10' : '';
    const hasYield = parseFloat(trial.YieldValue || trial.Yield || 0) > 0;
    const metricColHeader = (isVigor && !hasYield) ? 'Visual Vigor Rating (0–10)' : `${repConfig.primaryMetricKey} (${repConfig.primaryMetricUnit})`;
    autoTable(doc, {
      startY: y,
      head: [[repConfig.targetLabel, `Initial ${repConfig.primaryObsLabel}`, `Final ${repConfig.primaryObsLabel}`, metricColHeader]],
      body: wce.map(w => [w.species, w.initialCover.toFixed(1) + obsUnit, w.finalCover.toFixed(1) + obsUnit, w.wce.toFixed(1)]),
      headStyles: { fillColor: primaryColor }, theme: 'striped', styles: { fontSize: 9 },
      didParseCell: italicCellHook
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 10;
    if (categoryId === 'herbicide') {
      doc.setFont(undefined, 'italic'); doc.setFontSize(8); doc.setTextColor(100, 100, 100);
      doc.text('*Note: Total cover represents estimated canopy cover of the plot, not the mathematical sum of individual species covers.', 14, y - 6);
      doc.setFont(undefined, 'normal'); doc.setFontSize(10); doc.setTextColor(0, 0, 0);
    }
  } else {
    doc.setFontSize(9); doc.setTextColor(100, 100, 100);
    doc.text('No structured efficacy observations recorded.', 14, y); y += 10;
    doc.setTextColor(0, 0, 0); doc.setFontSize(10);
  }



  // Crop Yield Analysis Section
  if (categoryId === 'nutrition' || categoryId === 'biostimulant') {
    y = yieldAnovaTable(doc, y, ph, trial);
  }

  // Timeline
  if (efficacy.length) {
    const timelineTitle = 
      categoryId === 'herbicide' ? 'Treatment Timeline' : 
      categoryId === 'fungicide' ? 'Disease Progress Timeline' :
      categoryId === 'pesticide' ? 'Pest Population Timeline' :
      'Crop Development Timeline';
    y = secHeading(doc, `${nextSec++}. ${timelineTitle}`, y, ph);
    const timelineData = getTimelineData(efficacy, categoryId, trial);
    autoTable(doc, {
      startY: y,
      head: [timelineData.headers],
      body: timelineData.rows,
      headStyles: { fillColor: primaryColor },
      theme: 'striped',
      styles: {
        fontSize: Math.max(5.5, Math.min(8, 9 - timelineData.headers.length * 0.4)),
        overflow: 'linebreak',
        cellPadding: 1.5
      },
      didParseCell: italicCellHook
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 12;
  }

  // Visual Analytics (Charts)
  if (categoryId === 'herbicide' && efficacy.length >= 2) {
    if (y + 55 > ph - 20) { doc.addPage(); y = 20; }
    y = secHeading(doc, `${nextSec++}. Visual Analytics & Trajectories`, y, ph);
    
    const getDaaVal = (o) => {
      if (o.daa !== undefined && o.daa !== null && o.daa !== '' && o.daa !== '—') {
        const parsed = Number(o.daa);
        if (!isNaN(parsed)) return parsed;
      }
      return calculateDAA(o.date, trial.Date || '');
    };
    const sorted = [...efficacy].sort((a,b) => getDaaVal(a) - getDaaVal(b));
    const xVal = sorted.map(o => getDaaVal(o));
    
    const coverVal = sorted.map(o => getObservationPrimaryValue(categoryId, o) ?? 0);
    const baseCover = coverVal[0] || 0;
    const greenVal = sorted.map(o => {
      const ct = getObservationPrimaryValue(categoryId, o) ?? 0;
      const wceVal = baseCover > 0 ? Math.max(0, ((baseCover - ct) / baseCover) * 100) : 0;
      return Math.max(0, Math.min(100, ct * (1 - wceVal / 100)));
    });
    
    const necroVal = greenVal.map(g => baseCover > 0 ? Math.max(0, Math.min(100, ((baseCover - g) / baseCover) * 100)) : 0);
    const densityVal = coverVal.map(c => Math.max(0, Math.round(c * 1.5)));
    
    const chartW = 85;
    const chartH = 42;
    
    drawVectorChart(doc, 14, y, chartW, chartH, 'Weed Cover (%) vs DAA', xVal, coverVal, 100, '%');
    drawVectorChart(doc, 111, y, chartW, chartH, 'Greenness Score (%) vs DAA', xVal, greenVal, 100, '%');
    y += chartH + 5;
    
    if (y + chartH > ph - 20) { doc.addPage(); y = 20; }
    drawVectorChart(doc, 14, y, chartW, chartH, 'Necrosis (%) vs DAA', xVal, necroVal, 100, '%');
    drawVectorChart(doc, 111, y, chartW, chartH, 'Weed Density (est. plants/m²) vs DAA', xVal, densityVal, Math.max(10, ...densityVal), '');
    y += chartH + 10;
  }

  y = conclusionNotes(doc, trial, y, ph);
  y = addScientificInterpretation(doc, trial, efficacy, categoryId, y, ph);

  // Ingredients
  if (withIngredients && trial.FormulationID) {
    const form = formulations.find(f => f.ID === trial.FormulationID);
    const ings = safeJsonParse(form?.IngredientsJSON, []);
    if (ings.length) {
      y = secHeading(doc, 'Formulation Ingredients', y, ph);
      autoTable(doc, { startY: y, head: [['Ingredient', 'Quantity', 'Unit']], body: ings.map(i => [i.name, i.quantity, i.unit]), headStyles: { fillColor: primaryColor }, theme: 'striped' });
      y = (doc.lastAutoTable?.finalY ?? y) + 10;
    }
  }

  // Photos
  if (photos.length) {
    y = secHeading(doc, `${nextSec++}. Field Photo Log`, y, ph);
    y = await addPhotoGrid(doc, photos, y, ph, 50, showPhotoDates, trial.Date);
  }

  // Agronomic Inputs & Crop Management Operations Log
  const trialAppsSci = safeJsonParse(trial.ApplicationLogJSON || trial.agronomicInputsJSON, []);
  if (trialAppsSci.length > 0) {
    y = secHeading(doc, `${nextSec++}. Agronomic Management & Trial Inputs Log`, y, ph);
    const appHead = [['App #', 'Date', 'Type', 'Product / Formulation', 'Dosage & Unit', 'Method', 'Crop Stage', 'Target / Purpose', 'Notes']];
    const appBody = trialAppsSci.map((a, aIdx) => [
      a.code || `App ${aIdx + 1}`,
      a.date ? String(a.date).split('T')[0] : '—',
      (a.inputType || 'Input').toUpperCase(),
      [a.productName, a.activeIngredient ? `(${a.activeIngredient})` : ''].filter(Boolean).join(' ') || '—',
      [a.dosage, a.dosageUnit].filter(Boolean).join(' ') || '—',
      a.method || 'Foliar Spray',
      a.cropStage || '—',
      a.targetPurpose || '—',
      a.notes || '—',
    ]);
    autoTable(doc, {
      startY: y,
      head: appHead,
      body: appBody,
      headStyles: { fillColor: primaryColor },
      theme: 'striped',
      styles: { fontSize: 8 },
      margin: { left: 14, right: 14 },
    });
  }

  // Harvest & Yield Report Section
  const rawHarvest = safeJsonParse(trial.HarvestDataJSON, {}) || {};
  const rawPickingsList = Array.isArray(rawHarvest.pickings) ? rawHarvest.pickings : [];
  const pickingsList = mergeHarvestPickingsWithEfficacy(trial, rawPickingsList);
  const mergedTotals = pickingsList.length > 0 ? calculateHarvestTotals(pickingsList) : null;
  const harvest = {
    ...rawHarvest,
    actualMarketableWeight: rawHarvest.actualMarketableWeight || mergedTotals?.cumulativeMarketableYield || '',
    actualUnmarketableWeight: rawHarvest.actualUnmarketableWeight || mergedTotals?.cumulativeUnmarketableYield || '',
    actualFruitCount: rawHarvest.actualFruitCount || mergedTotals?.cumulativeFruitCount || '',
    harvestDate: rawHarvest.harvestDate || pickingsList[pickingsList.length - 1]?.harvestDate || '',
    yieldUnit: rawHarvest.yieldUnit || pickingsList[0]?.yieldUnit || trial.YieldUnit || 'kg/plot',
  };
  if (harvest && (harvest.actualFruitCount || harvest.actualMarketableWeight || harvest.actualUnmarketableWeight || harvest.notes || pickingsList.length > 0 || trial.YieldValue)) {
    y = secHeading(doc, `${nextSec++}. Harvest & Yield Report`, y, ph);
    const totalW = (parseFloat(harvest.actualMarketableWeight || 0) + parseFloat(harvest.actualUnmarketableWeight || 0));
    const avgW = harvest.actualFruitCount > 0 ? (totalW / harvest.actualFruitCount).toFixed(1) : '—';
    const markPct = totalW > 0 ? ((parseFloat(harvest.actualMarketableWeight || 0) / totalW) * 100).toFixed(1) : '—';
    const unit = harvest.yieldUnit || trial.YieldUnit || 'kg/plot';

    autoTable(doc, {
      startY: y,
      head: [['Metric Parameter', 'Recorded Value']],
      body: [
        ['Harvest Date', harvest.harvestDate || '—'],
        ['Fruit Count per Plant', harvest.actualFruitCount ? String(harvest.actualFruitCount) : '—'],
        [`Marketable Yield (${unit})`, harvest.actualMarketableWeight ? `${harvest.actualMarketableWeight} ${unit}` : (trial.YieldValue ? `${trial.YieldValue} ${unit}` : '—')],
        [`Unmarketable Yield (${unit})`, harvest.actualUnmarketableWeight ? `${harvest.actualUnmarketableWeight} ${unit}` : '—'],
        [`Total Yield Weight (${unit})`, totalW ? `${totalW} ${unit}` : '—'],
        ['Average Unit Weight (g)', avgW !== '—' ? `${avgW} g` : '—'],
        ['Marketable Percentage (%)', markPct !== '—' ? `${markPct}%` : '—'],
        ['Remarks / Harvest Notes', harvest.notes || '—']
      ],
      headStyles: { fillColor: primaryColor },
      theme: 'striped',
      styles: { fontSize: 9 }
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 8;

    // Multi-Picking Breakdown Table
    if (pickingsList.length > 0) {
      if (y + 35 > ph - 20) { doc.addPage(); y = 20; }
      doc.setFont(undefined, 'bold'); doc.setFontSize(9.5);
      doc.text('Sequential Harvest Pickings Breakdown:', 14, y); y += 5;
      doc.setFont(undefined, 'normal');

      const pickHead = [['Pick #', 'Date', 'Marketable', 'Unmarketable', 'Total', 'Market %', 'Count', 'Notes']];
      const pickBody = pickingsList.map(p => {
        const m = p.actualMarketableWeight ?? p.marketableWeight ?? '—';
        const u = p.actualUnmarketableWeight ?? p.unmarketableWeight ?? '—';
        const pTot = (parseFloat(m || 0) + parseFloat(u || 0)) || '—';
        const pRatio = pTot > 0 && typeof m === 'number' ? `${((m / pTot) * 100).toFixed(1)}%` : (p.marketableRatio || '—');
        return [
          String(p.pickingNumber ?? 1),
          p.harvestDate || '—',
          m !== '—' ? `${m} ${p.yieldUnit || unit}` : '—',
          u !== '—' ? `${u} ${p.yieldUnit || unit}` : '—',
          pTot !== '—' ? `${pTot} ${p.yieldUnit || unit}` : '—',
          pRatio,
          String(p.actualFruitCount ?? p.fruitCount ?? '—'),
          [p.cullReason, p.notes].filter(Boolean).join(' | ') || '—'
        ];
      });

      autoTable(doc, {
        startY: y,
        head: pickHead,
        body: pickBody,
        headStyles: { fillColor: primaryColor },
        theme: 'striped',
        styles: { fontSize: 8 }
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 10;
    }

    // Render Harvest Photos if any
    const harvestPhotos = harvest.photos || [];
    if (harvestPhotos.length > 0) {
      if (y + 40 > ph - 20) { doc.addPage(); y = 20; }
      doc.setFont(undefined, 'bold'); doc.setFontSize(10);
      doc.text('Harvest Photo Gallery:', 14, y); y += 6;
      y = await addPhotoGrid(doc, harvestPhotos, y, ph, 40, false, trial.Date);
    }
  }

  // Target Identification Record Section
  await addWeedIdSection(doc, weedPhotos, trial, y, ph, nextSec);
  pdfAddFooter(doc, trial.FormulationName || 'Trial');
  doc.save(`Scientific_Report_${safeName(trial.FormulationName)}_${trial.Date || 'nodate'}.pdf`);
  toast('Scientific Report downloaded!', 'success');
}

// ═════════════════════════════════════════════════════════════════════════════
//  EXPORT 3 — generatePpt  (PowerPoint slide deck)
// ═════════════════════════════════════════════════════════════════════════════

export async function generateMasterComprehensivePdf(project, subTrials, options = {}) {
  const { showPhotoDates = true, aiSummary = '', analysis = null } = options;
  toast('Generating Master PDF…', 'info');
  
  const categoryId = (project.Category || (subTrials[0]?.Category) || 'herbicide').toLowerCase();
  const repConfig = getReportConfig({ Category: categoryId });
  const primaryColor = repConfig.primaryColor;

  const [doc] = await Promise.all([createDoc(), ensureAutoTable()]);
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();

  pdfHeader(doc, 'Master Field Study Report', project.Name, primaryColor);
  let y = 50;

  // Metadata block
  doc.setFontSize(10);
  const lx = 14, rx = pw / 2 + 10;
  doc.text(`Crop: ${project.Crop || 'N/A'}`, lx, y);
  doc.text(`Location: ${project.Location || 'N/A'}`, rx, y);
  y += 6;
  doc.text(`Investigator: ${formatInvestigatorName(project.Investigator) || 'N/A'}`, lx, y);
  doc.text(`Created: ${project.CreatedAt ? formatDate(project.CreatedAt) : 'N/A'}`, rx, y);
  y += 6;

  const yields = subTrials.map(st => parseFloat(st.YieldValue || st.Yield || 0)).filter(y => y > 0);
  const avgYield = yields.length ? (yields.reduce((a, b) => a + b, 0) / yields.length).toFixed(2) : null;
  const yieldUnit = subTrials[0]?.YieldUnit || subTrials[0]?.yieldUnit || (categoryId === 'herbicide' ? 't/ha' : 'kg/ha');
  doc.text(`Avg Yield: ${avgYield ? `${avgYield} ${yieldUnit}` : 'N/A'}`, lx, y);
  doc.text(`Spray Volume: ${project.SprayVolume ? `${project.SprayVolume} L/ha` : 'N/A'}`, rx, y);
  y += 8;
  
  const targetLabel = repConfig.targetLabel;
  const targetValue = project[repConfig.config.targetField] || project.TargetWeeds || 'N/A';
  if (targetValue && targetValue !== 'N/A') {
    doc.setFont(undefined, 'bold'); doc.text(`Target ${targetLabel}:`, lx, y); y += 5;
    doc.setFont(undefined, 'normal');
    const tw = doc.splitTextToSize(targetValue, pw - 28);
    doc.text(tw, lx, y); y += tw.length * 5 + 5;
  }

  // Calculate dynamic stats
  let maxDaa = 0;
  let totalObs = 0;
  let totalPhotos = 0;
  subTrials.forEach(t => {
    const eff = safeJsonParse(t.EfficacyDataJSON, []);
    totalObs += eff.length;
    const phs = safeJsonParse(t.PhotoURLs, []);
    totalPhotos += phs.length;
    eff.forEach(o => {
      const dVal = (o.daa !== undefined && o.daa !== null && o.daa !== '' && o.daa !== '—') ? Number(o.daa) : calculateDAA(o.date, t.Date);
      if (!isNaN(dVal) && dVal > maxDaa) {
        maxDaa = dVal;
      }
    });
  });

  // Preliminary Report Warning Banner
  if (maxDaa <= 3) {
    if (y + 26 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(245, 158, 11);
    doc.rect(14, y, pw - 28, 22, 'FD');
    doc.setTextColor(146, 64, 14);
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text('PRELIMINARY REPORT', 18, y + 5);
    doc.setFont(undefined, 'normal');
    doc.setFontSize(8.5);
    doc.text(`Observation Window: 0–${maxDaa} DAA`, 18, y + 10);
    const bannerMsg = 'This report represents early vegetative observations. Final treatment efficacy should be interpreted after 7, 15, 30 and 45 DAA assessments.';
    const wrappedBannerMsg = doc.splitTextToSize(bannerMsg, pw - 36);
    doc.text(wrappedBannerMsg, 18, y + 14);
    doc.setTextColor(0, 0, 0);
    y += 28;
  }

  // Trial Progress Summary Box
  if (y + 35 > ph - 20) { doc.addPage(); y = 20; }
  doc.setFontSize(10); doc.setFont(undefined, 'bold');
  doc.text('Trial Progress Summary', 14, y); y += 4;
  doc.setFont(undefined, 'normal');
  const confidence = maxDaa <= 3 ? `Low–Moderate Confidence (Observation Window 0–${maxDaa} DAA)` : maxDaa <= 14 ? 'Medium (Mid Stage)' : 'High (Final Stage)';
  const progressRows = [
    ['Plots Evaluated', `${subTrials.length}/${subTrials.length}`, 'Total Observations (DAA Records)', String(totalObs)],
    ['DAA Observation Range', `0–${maxDaa} DAA`, 'Total Photos', String(totalPhotos)],
    ['Scientific Confidence', confidence, '', '']
  ];
  autoTable(doc, {
    startY: y,
    body: progressRows,
    theme: 'striped',
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: (pw - 28) / 4 }, 2: { fontStyle: 'bold', cellWidth: (pw - 28) / 4 } }
  });
  y = (doc.lastAutoTable?.finalY ?? y) + 10;

  let sectionCounter = 1;
  y = secHeading(doc, `${sectionCounter++}. Sub-Trials Summary`, y, ph, 14, primaryColor);

  // Table showing all sub-trials
  const subTrialRows = subTrials.map(st => {
    return [
      st.FormulationName || 'Untreated Check',
      st.Dosage || 'N/A',
      st.Replication || 'R1',
      st.PlotNumber || 'N/A',
      st.Location || 'N/A',
      st.Result || 'Pending'
    ];
  });

  autoTable(doc, {
    startY: y,
    head: [['Sub-Trial Spot', 'Dosage', 'Rep', 'Plot #', 'Location', 'Efficacy Result']],
    body: subTrialRows,
    headStyles: { fillColor: DARK }, theme: 'striped', styles: { fontSize: 8 }
  });
  y = (doc.lastAutoTable?.finalY ?? y) + 10;

  // AI Narrative Summary
  if (aiSummary) {
    y = secHeading(doc, `${sectionCounter++}. Master AI Synthesis & Narrative`, y, ph, 14, primaryColor);
    const narrativeClean = wrapScientificNames(aiSummary);
    doc.setFont(undefined, 'normal'); doc.setFontSize(9); doc.setTextColor(0, 0, 0);
    y = drawTextWithItalics(doc, narrativeClean, 14, y, pw - 28, 4);
    y += 6;
    doc.setFontSize(10);
  }

  if (analysis?.anova) {
    y = secHeading(doc, `${sectionCounter++}. Statistical Analysis Summary`, y, ph, 14, primaryColor);
    const anova = analysis.anova;
    const method = analysis.analysisMethod || anova.design || 'ANOVA';
    doc.setFontSize(9);
    doc.text(`Analysis method: ${method}`, 14, y); y += 5;
    doc.text(`Design interpretation: ${analysis.design || (anova.design || 'RCBD')}`, 14, y); y += 5;
    const nPlots = subTrials.length;
    const nReplicates = [...new Set(subTrials.map(t => t.Replication || t.BlockID || 'R1'))].length;
    const nTreatments = [...new Set(subTrials.map(t => t.FormulationName || 'Untreated Check'))].length;
    doc.text(`ANOVA: F = ${anova.fStatistic?.toFixed(2) || 'N/A'}, p = ${anova.pValue?.toFixed(4) || 'N/A'} (n = ${nPlots} plots, ${nReplicates} replicates, ${nTreatments} treatments)`, 14, y); y += 5;
    doc.text(`${anova.significant ? 'Statistically significant differences were detected between treatments.' : 'Treatment differences were not statistically significant at α=0.05.'}`, 14, y); y += 6;
    if (analysis.postHoc?.groups) {
      const groups = Object.entries(analysis.postHoc.groups)
        .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
        .map(([treatment, letter]) => `${treatment} (${letter})`)
        .join(', ');
      const wrapped = doc.splitTextToSize(`Post-hoc grouping: ${groups}`, pw - 28);
      doc.text(wrapped, 14, y); y += wrapped.length * 5 + 4;
    }
    y += 6;
  }

  // Consolidated comparative efficacy
  let sectionMetricLabel = `Comparative ${repConfig.primaryMetricLabel} (${repConfig.primaryMetricUnit})`;
  let metricColHeader = `${repConfig.primaryMetricLabel} (${repConfig.primaryMetricUnit})`;
  if ((categoryId === 'nutrition' || categoryId === 'biostimulant') && yields.length === 0) {
    sectionMetricLabel = 'Comparative Vigor Improvement (%)';
    metricColHeader = 'Vigor Improvement (%)';
  }
  y = secHeading(doc, `${sectionCounter++}. ${sectionMetricLabel}`, y, ph, 14, primaryColor);
  const wceRows = [];
  subTrials.forEach(st => {
    const eff = validateEfficacy(safeJsonParse(st.EfficacyDataJSON, []));
    const wces = calcWCE(eff, categoryId, st);
    wces.forEach(w => {
      const isVigor = (categoryId === 'nutrition' || categoryId === 'biostimulant');
      const unitSuff = isVigor ? '/10' : repConfig.primaryMetricUnit;
      wceRows.push([
        st.FormulationName || 'Untreated Check',
        st.Replication || 'R1',
        w.species,
        w.initialCover.toFixed(1) + unitSuff,
        w.finalCover.toFixed(1) + unitSuff,
        w.wce.toFixed(1) + '%'
      ]);
    });
  });

  if (wceRows.length) {
    autoTable(doc, {
      startY: y,
      head: [['Sub-Trial / Spot', 'Rep', repConfig.targetLabel, `Initial ${repConfig.primaryObsLabel}`, `Final ${repConfig.primaryObsLabel}`, metricColHeader]],
      body: wceRows,
      headStyles: { fillColor: primaryColor }, theme: 'striped', styles: { fontSize: 8 }
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 10;
  } else {
    doc.setFontSize(9); doc.text('No structured observations available for comparison.', 14, y);
    y += 10;
  }

  // Project Agronomic Inputs & Crop Management Operations Log
  const masterApps = [];
  const pApps = safeJsonParse(project.ApplicationLogJSON || project.AgronomicInputsJSON, []);
  if (Array.isArray(pApps)) {
    pApps.forEach((a, idx) => masterApps.push({ ...a, plot: 'All Plots', code: a.code || `App ${idx + 1}` }));
  }
  subTrials.forEach(st => {
    const stApps = safeJsonParse(st.ApplicationLogJSON || st.agronomicInputsJSON, []);
    stApps.forEach((a, idx) => masterApps.push({ ...a, plot: st.PlotNumber ? `Plot ${st.PlotNumber}` : (st.FormulationName || 'Plot'), code: a.code || `App ${idx + 1}` }));
  });

  if (masterApps.length > 0) {
    if (y + 40 > ph - 20) { doc.addPage(); y = 20; }
    y = secHeading(doc, `${sectionCounter++}. Agronomic Management & Trial Inputs Log`, y, ph, 14, primaryColor);
    const mHead = [['App #', 'Date', 'Type', 'Product / Formulation', 'Dosage & Unit', 'Method', 'Crop Stage', 'Target / Purpose', 'Scope']];
    const mBody = masterApps.map(a => [
      a.code || '—',
      a.date ? String(a.date).split('T')[0] : '—',
      (a.inputType || 'Input').toUpperCase(),
      [a.productName, a.activeIngredient ? `(${a.activeIngredient})` : ''].filter(Boolean).join(' ') || '—',
      [a.dosage, a.dosageUnit].filter(Boolean).join(' ') || '—',
      a.method || 'Foliar Spray',
      a.cropStage || '—',
      a.targetPurpose || '—',
      a.plot || 'All Plots',
    ]);
    autoTable(doc, {
      startY: y,
      head: mHead,
      body: mBody,
      headStyles: { fillColor: primaryColor },
      theme: 'striped',
      styles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
  }

  // Multi-Harvest Pickings & Yield Distribution
  const masterPickings = [];
  subTrials.forEach(st => {
    const hData = safeJsonParse(st.HarvestDataJSON, {});
    let pList = Array.isArray(hData.pickings) ? [...hData.pickings] : [];
    if (pList.length === 0 && (hData.actualMarketableWeight || hData.actualFruitCount || st.YieldValue)) {
      pList = [{
        pickingNumber: 1,
        harvestDate: hData.harvestDate || st.Date || '',
        actualMarketableWeight: hData.actualMarketableWeight || st.YieldValue || '',
        actualUnmarketableWeight: hData.actualUnmarketableWeight || '',
        actualFruitCount: hData.actualFruitCount || '',
        yieldUnit: hData.yieldUnit || st.YieldUnit || 'kg/plot',
        notes: hData.notes || '',
      }];
    }
    pList = mergeHarvestPickingsWithEfficacy(st, pList);
    pList.forEach(p => {
      masterPickings.push({
        ...p,
        treatment: st.FormulationName || 'Treated',
        plot: st.PlotNumber || '',
        rep: st.Replication || 'R1',
        unit: p.yieldUnit || st.YieldUnit || 'kg/plot',
      });
    });
  });

  if (masterPickings.length > 0) {
    if (y + 40 > ph - 20) { doc.addPage(); y = 20; }
    y = secHeading(doc, `${sectionCounter}. Sequential Harvest Pickings & Yield Log`, y, ph, 14, primaryColor);
    const hHead = [['Pick #', 'Harvest Date', 'Treatment', 'Rep', 'Plot', 'Marketable Yield', 'Unmarketable Yield', 'Total Yield', 'Market %', 'Count', 'Notes']];
    const hBody = masterPickings.map(p => {
      const m = p.actualMarketableWeight ?? p.marketableWeight ?? '—';
      const u = p.actualUnmarketableWeight ?? p.unmarketableWeight ?? '—';
      const tot = (parseFloat(m || 0) + parseFloat(u || 0)) || '—';
      const mRatio = tot > 0 && typeof m === 'number' ? `${((m / tot) * 100).toFixed(1)}%` : (p.marketableRatio || '—');
      return [
        String(p.pickingNumber ?? 1),
        p.harvestDate ? String(p.harvestDate).split('T')[0] : '—',
        p.treatment || '—',
        p.rep || '—',
        p.plot || '—',
        m !== '—' ? `${m} ${p.unit}` : '—',
        u !== '—' ? `${u} ${p.unit}` : '—',
        tot !== '—' ? `${tot} ${p.unit}` : '—',
        mRatio,
        String(p.actualFruitCount ?? p.fruitCount ?? '—'),
        [p.cullReason, p.notes].filter(Boolean).join(' | ') || '—'
      ];
    });
    autoTable(doc, {
      startY: y,
      head: hHead,
      body: hBody,
      headStyles: { fillColor: primaryColor },
      theme: 'striped',
      styles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
  }

  // Add individual Sub-Trial details sequentially
  for (let i = 0; i < subTrials.length; i++) {
    const st = subTrials[i];
    doc.addPage(); y = 20;
    y = secHeading(doc, `Sub-Trial: ${st.FormulationName || 'Untreated Check'} (${st.Replication || 'R1'})`, y, ph, 14, primaryColor);
    
    // Details
    const stFields = getAllTrialDataFields(st, { projects: [project] });
    doc.setFontSize(9);
    doc.text(`Location: ${st.Location || 'N/A'}  |  Dosage: ${st.Dosage || 'N/A'}  |  Plot: ${st.PlotNumber || 'N/A'}  |  Crop: ${stFields.crop}  |  Yield: ${stFields.yieldValue}`, 14, y); y += 6;
    doc.text(`Timing: ${stFields.applicationTiming}  |  Growth Stage: ${stFields.cropStage}  |  BBCH: ${stFields.bbchCode}  |  Method: ${stFields.applicationMethod}`, 14, y); y += 6;
    const soilProf = formatSoilProfile(stFields.soil);
    if (soilProf && soilProf !== '—') {
      doc.text(`Soil Profile: ${soilProf}`, 14, y, { maxWidth: pw - 28 }); y += 8;
    }
    if (st.Notes) {
      doc.text(`Notes: ${cleanReportText(st.Notes)}`, 14, y, { maxWidth: pw - 28 });
      y += 10;
    }
    
    // Timeline Table
    const eff = validateEfficacy(safeJsonParse(st.EfficacyDataJSON, []));
    if (eff.length) {
      const timelineData = getTimelineData(eff, categoryId, st);
      autoTable(doc, {
        startY: y,
        head: [timelineData.headers],
        body: timelineData.rows,
        headStyles: { fillColor: primaryColor },
        theme: 'striped',
        styles: {
          fontSize: Math.max(5.5, Math.min(8, 9 - timelineData.headers.length * 0.4)),
          overflow: 'linebreak',
          cellPadding: 1.5
        },
        didParseCell: italicCellHook
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 8;
    }
    
    // Photos
    const photos = safeJsonParse(st.PhotoURLs, []);
    if (photos.length) {
      await addPhotoGrid(doc, photos, y, ph, 40, showPhotoDates);
    }
  }

  pdfAddFooter(doc, `Master Report: ${project.Name}`);
  doc.save(`Master_Report_${safeName(project.Name)}.pdf`);
  toast('Master PDF downloaded!', 'success');
}

export async function generateMasterScientificReport(project, subTrials, options = {}) {
  const { aiSummary = '', analysis = null } = options;
  toast('Generating Master Scientific Report…', 'info');

  const categoryId = (project.Category || (subTrials[0]?.Category) || 'herbicide').toLowerCase();
  const repConfig = getReportConfig({ Category: categoryId });
  const primaryColor = repConfig.primaryColor;

  const [doc] = await Promise.all([createDoc(), ensureAutoTable()]);
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();

  doc.setFillColor(...primaryColor); doc.rect(0, 0, pw, 45, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(22); doc.setFont(undefined, 'bold');
  doc.text('SCIENTIFIC STUDY MASTER REPORT', pw / 2, 22, { align: 'center' });
  doc.setFontSize(12); doc.setFont(undefined, 'normal');
  doc.text(`Master Workspace: ${project.Name}`, pw / 2, 34, { align: 'center' });
  doc.setTextColor(0, 0, 0);
  let y = 55;

  // Summary metadata
  const metaRows = [
    ['Project / Study Name', project.Name, 'Target Crop', project.Crop || 'N/A'],
    ['Investigator', formatInvestigatorName(project.Investigator) || 'N/A', 'Location / Bounds', project.Location || 'N/A'],
    ['Spray Volume', project.SprayVolume ? `${project.SprayVolume} L/ha` : 'N/A', 'Sub-Trials Count', String(subTrials.length)],
    ['Created Date', project.CreatedAt ? formatDate(project.CreatedAt) : 'N/A', '', '']
  ];
  autoTable(doc, {
    startY: y, body: metaRows, theme: 'plain',
    styles: { fontSize: 10, cellPadding: 2 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 40 }, 2: { fontStyle: 'bold', cellWidth: 40 } }
  });
  y = (doc.lastAutoTable?.finalY ?? y) + 10;

  // Calculate dynamic stats
  let maxDaa = 0;
  let totalObs = 0;
  let totalPhotos = 0;
  subTrials.forEach(t => {
    const eff = safeJsonParse(t.EfficacyDataJSON, []);
    totalObs += eff.length;
    const phs = safeJsonParse(t.PhotoURLs, []);
    totalPhotos += phs.length;
    eff.forEach(o => {
      const dVal = (o.daa !== undefined && o.daa !== null && o.daa !== '' && o.daa !== '—') ? Number(o.daa) : calculateDAA(o.date, t.Date);
      if (!isNaN(dVal) && dVal > maxDaa) {
        maxDaa = dVal;
      }
    });
  });

  // Preliminary Report Warning Banner
  if (maxDaa <= 3) {
    if (y + 26 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(245, 158, 11);
    doc.rect(14, y, pw - 28, 22, 'FD');
    doc.setTextColor(146, 64, 14);
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text('PRELIMINARY REPORT', 18, y + 5);
    doc.setFont(undefined, 'normal');
    doc.setFontSize(8.5);
    doc.text(`Observation Window: 0–${maxDaa} DAA`, 18, y + 10);
    const bannerMsg = 'This report represents early vegetative observations. Final treatment efficacy should be interpreted after 7, 15, 30 and 45 DAA assessments.';
    const wrappedBannerMsg = doc.splitTextToSize(bannerMsg, pw - 36);
    doc.text(wrappedBannerMsg, 18, y + 14);
    doc.setTextColor(0, 0, 0);
    y += 28;
  }

  // Trial Progress Summary Box
  if (y + 35 > ph - 20) { doc.addPage(); y = 20; }
  doc.setFontSize(10); doc.setFont(undefined, 'bold');
  doc.text('Trial Progress Summary', 14, y); y += 4;
  doc.setFont(undefined, 'normal');
  const confidence = maxDaa <= 3 ? `Low–Moderate Confidence (Observation Window 0–${maxDaa} DAA)` : maxDaa <= 14 ? 'Medium (Mid Stage)' : 'High (Final Stage)';
  const progressRows = [
    ['Plots Evaluated', `${subTrials.length}/${subTrials.length}`, 'Total Observations (DAA Records)', String(totalObs)],
    ['DAA Observation Range', `0–${maxDaa} DAA`, 'Total Photos', String(totalPhotos)],
    ['Scientific Confidence', confidence, '', '']
  ];
  autoTable(doc, {
    startY: y,
    body: progressRows,
    theme: 'striped',
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: (pw - 28) / 4 }, 2: { fontStyle: 'bold', cellWidth: (pw - 28) / 4 } }
  });
  y = (doc.lastAutoTable?.finalY ?? y) + 10;

  // Executive summary
  y = secHeading(doc, 'Executive Summary', y, ph, 14, primaryColor);
  const narrativeRaw = aiSummary || `This master scientific report aggregates findings from ${subTrials.length} Sub-Trial monitoring locations evaluated within the ${project.Name} area. Localized efficacy tracking, target species distribution timelines, and photographic logs were evaluated. Overall efficacy profiles and target responses are compiled below.`;
  const narrative = cleanReportText(narrativeRaw);
  doc.setFont(undefined, 'normal'); doc.setFontSize(10); doc.setTextColor(0, 0, 0);
  y = drawTextWithItalics(doc, narrative, 14, y, pw - 28);
  y += 8;

  if (analysis?.anova) {
    y = secHeading(doc, 'Statistical Analysis Overview', y, ph, 14, primaryColor);
    const anova = analysis.anova;
    const method = analysis.analysisMethod || anova.design || 'ANOVA';
    doc.setFontSize(10);
    doc.text(`Analysis method: ${method}`, 14, y); y += 5;
    doc.text(`Design interpretation: ${analysis.design || (anova.design || 'RCBD')}`, 14, y); y += 6;
    doc.text(`Treatments analyzed: ${analysis.treatmentSummary?.length || Object.keys(anova.treatmentMeans || {}).length}`, 14, y); y += 6;
    const nPlots = subTrials.length;
    const nReplicates = [...new Set(subTrials.map(t => t.Replication || t.BlockID || 'R1'))].length;
    const nTreatments = [...new Set(subTrials.map(t => t.FormulationName || 'Untreated Check'))].length;
    doc.text(`ANOVA results: F = ${anova.fStatistic?.toFixed(2) || 'N/A'}, p = ${anova.pValue?.toFixed(4) || 'N/A'} (n = ${nPlots} plots, ${nReplicates} replicates, ${nTreatments} treatments); ${anova.significant ? 'Statistically significant treatment differences detected.' : 'No statistically significant treatment differences detected.'}`, 14, y); y += 8;
    if (analysis.postHoc?.groups) {
      const groups = Object.entries(analysis.postHoc.groups)
        .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
        .map(([treatment, letter]) => `${treatment} (${letter})`)
        .join(', ');
      const wrapped = doc.splitTextToSize(`Post-hoc groupings: ${groups}`, pw - 28);
      doc.text(wrapped, 14, y); y += wrapped.length * 5 + 4;
    }
    y += 4;
  }

  // Comparative Efficacy Results Table
  y = secHeading(doc, '1. Comparative Treatment Efficacy Matrix', y, ph, 14, primaryColor);
  const wceRows = [];
  subTrials.forEach(st => {
    const eff = validateEfficacy(safeJsonParse(st.EfficacyDataJSON, []));
    const wces = calcWCE(eff, categoryId, st);
    wces.forEach(w => {
      const isVigor = (categoryId === 'nutrition' || categoryId === 'biostimulant');
      const unitSuff = isVigor ? '/10' : repConfig.primaryMetricUnit;
      wceRows.push([
        st.FormulationName || 'Untreated Check',
        st.Replication || 'R1',
        w.species,
        w.initialCover.toFixed(1) + unitSuff,
        w.finalCover.toFixed(1) + unitSuff,
        w.wce.toFixed(1) + '%'
      ]);
    });
  });

  const masterSciYields = subTrials.map(st => parseFloat(st.YieldValue || st.Yield || 0)).filter(y => y > 0);
  let metricColHeader = `${repConfig.primaryMetricKey} %`;
  if ((categoryId === 'nutrition' || categoryId === 'biostimulant') && masterSciYields.length === 0) {
    metricColHeader = 'Vigor Improvement (%)';
  }

  if (wceRows.length) {
    autoTable(doc, {
      startY: y,
      head: [['Sub-Trial / Spot', 'Rep', repConfig.targetLabel, `Initial ${repConfig.primaryObsLabel}`, `Final ${repConfig.primaryObsLabel}`, metricColHeader]],
      body: wceRows,
      headStyles: { fillColor: primaryColor }, theme: 'striped', styles: { fontSize: 9 },
      didParseCell: italicCellHook
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 10;
  }

  // Timeline per Sub-Trial
  y = secHeading(doc, '2. Spatial & Temporal Observations', y, ph, 14, primaryColor);
  for (let i = 0; i < subTrials.length; i++) {
    const st = subTrials[i];
    if (y + 40 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFont(undefined, 'bold'); doc.setFontSize(11);
    doc.text(`Sub-Trial: ${st.FormulationName || 'Untreated Check'} (${st.Replication || 'R1'})`, 14, y); y += 6;
    doc.setFont(undefined, 'normal'); doc.setFontSize(9);
    
    const stFields = getAllTrialDataFields(st, { projects: [project] });
    doc.text(`Location: ${st.Location || 'N/A'}  |  Dosage: ${st.Dosage || 'N/A'}  |  Plot: ${st.PlotNumber || 'N/A'}  |  Yield: ${stFields.yieldValue}`, 14, y); y += 5;
    doc.text(`Timing: ${stFields.applicationTiming}  |  Growth Stage: ${stFields.cropStage}  |  BBCH: ${stFields.bbchCode}  |  Method: ${stFields.applicationMethod}`, 14, y); y += 5;
    const soilProf2 = formatSoilProfile(stFields.soil);
    if (soilProf2 && soilProf2 !== '—') {
      doc.text(`Soil Profile: ${soilProf2}`, 14, y, { maxWidth: pw - 28 }); y += 7;
    }

    const eff = validateEfficacy(safeJsonParse(st.EfficacyDataJSON, []));
    if (eff.length) {
      const timelineData = getTimelineData(eff, categoryId, st);
      autoTable(doc, {
        startY: y,
        head: [timelineData.headers],
        body: timelineData.rows,
        headStyles: { fillColor: DARK },
        theme: 'striped',
        styles: {
          fontSize: Math.max(5.5, Math.min(8, 9 - timelineData.headers.length * 0.4)),
          overflow: 'linebreak',
          cellPadding: 1.5
        },
        didParseCell: italicCellHook
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 8;
    }
  }

  pdfAddFooter(doc, `Master study: ${project.Name}`);
  doc.save(`Scientific_Master_Report_${safeName(project.Name)}.pdf`);
  toast('Master Scientific Report downloaded!', 'success');
}

