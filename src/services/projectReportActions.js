import { safeJsonParse } from '../utils/helpers.js';
import { escapeHtml } from '../utils/sanitize.js';
import { resolveProjectAnalysisContext, extractLatestValidTrialMetric } from '../utils/analysisUtils.js';
import { formatDate, formatDateTime } from '../utils/dateUtils.js';
import { getCategoryConfig, calculateEfficacy } from '../utils/categoryConfig.js';
import { resolvePhotoSrc } from '../utils/photoUtils.js';
import { SOFTWARE_BUILD_ID } from '../utils/version.js';
import { toastService } from './toastService.js';
import { printHtmlDocument } from '../utils/printHelper.js';

export async function exportAdvancedProjectExcel({ activeProject, trials, activeCategory, toast }) {
  if (!activeProject) {
    toast?.('No active project selected.', 'error');
    return;
  }
  const pTrials = (trials || []).filter((t) => String(t.ProjectID) === String(activeProject.ID));
  if (!pTrials.length) {
    toast?.('No sub-trials/plots found in this project to export.', 'error');
    return;
  }
  const projectCategory = activeProject?.Category || activeCategory;
  toast?.('Generating Project-wide Advanced Excel Report...', 'info');
  try {
    const { AdvancedReportGenerator } = await import('./advancedReportGenerator.js');
    const generator = new AdvancedReportGenerator(pTrials, projectCategory, activeProject);
    await generator.generateCompleteReport();
    toast?.('Project report generated successfully!', 'success');
  } catch (err) {
    console.error(err);
    toast?.(`Failed to generate project report: ${err.message}`, 'error');
  }
}

export async function exportRegulatoryDocx({
  activeProject,
  analysisResults,
  runAnalysis,
  trials,
  narrative,
  toast,
}) {
  if (!activeProject) return;
  let currentAnalysis = analysisResults;
  if (!currentAnalysis) {
    toast?.('Running statistical analysis first...', 'info');
    currentAnalysis = await runAnalysis();
    if (!currentAnalysis) return;
  }
  const pTrials = (trials || []).filter((t) => String(t.ProjectID) === String(activeProject.ID));
  try {
    const { exportMasterDocx } = await import('./trialReports.js');
    await exportMasterDocx(activeProject, pTrials, {
      aiSummary: narrative,
      analysis: currentAnalysis,
    });
    toast?.('Regulatory DOCX generated successfully', 'success');
  } catch (err) {
    console.error(err);
    toast?.(`Failed to generate Regulatory DOCX: ${err.message}`, 'error');
  }
}

export async function downloadMasterProjectPdf({
  activeProject,
  analysisResults,
  runAnalysis,
  trials,
  formulations,
  narrative,
  toast,
}) {
  if (!activeProject) return;
  let currentAnalysis = analysisResults;
  if (!currentAnalysis) {
    toast?.('Running statistical analysis first...', 'info');
    currentAnalysis = await runAnalysis();
  }
  const pTrials = (trials || []).filter((t) => String(t.ProjectID) === String(activeProject.ID));
  try {
    const { generateMasterComprehensivePdf } = await import('./trialReports.js');
    await generateMasterComprehensivePdf(activeProject, pTrials, {
      withIngredients: true,
      withWeeds: true,
      withTimeline: true,
      showPhotoDates: true,
      formulations: formulations || [],
      aiSummary: narrative,
      analysis: currentAnalysis,
    });
  } catch (err) {
    console.error(err);
    toast?.(`Failed to generate Master PDF: ${err.message}`, 'error');
  }
}

export async function downloadMasterProjectDocx({
  activeProject,
  analysisResults,
  runAnalysis,
  trials,
  narrative,
  toast,
}) {
  if (!activeProject) return;
  let currentAnalysis = analysisResults;
  if (!currentAnalysis) {
    toast?.('Running statistical analysis first...', 'info');
    currentAnalysis = await runAnalysis();
  }
  const pTrials = (trials || []).filter((t) => String(t.ProjectID) === String(activeProject.ID));
  try {
    const { exportMasterDocx } = await import('./trialReports.js');
    await exportMasterDocx(activeProject, pTrials, {
      aiSummary: narrative,
      analysis: currentAnalysis,
    });
  } catch (err) {
    console.error(err);
    toast?.(`Failed to generate Master DOCX: ${err.message}`, 'error');
  }
}

export async function downloadMasterProjectPpt({ activeProject, trials, toast }) {
  if (!activeProject) return;
  const pTrials = (trials || []).filter((t) => String(t.ProjectID) === String(activeProject.ID));
  try {
    const { generateMasterPpt } = await import('./trialReports.js');
    await generateMasterPpt(activeProject, pTrials);
  } catch (err) {
    console.error(err);
    toast?.(`Failed to generate Master PPT: ${err.message}`, 'error');
  }
}

export async function printRegulatoryProjectReport({
  activeProject,
  analysisResults,
  runAnalysis,
  activeCategory,
  trials,
  blocks,
  postHocMethod,
  narrative,
  toast,
}) {
  if (!activeProject) return;
  let currentAnalysis = analysisResults;
  if (!currentAnalysis) {
    toast?.('Running statistical analysis first...', 'info');
    currentAnalysis = await runAnalysis();
    if (!currentAnalysis) return;
  }

  const projectCategory = activeProject?.Category || activeCategory;
  const projectConfig = getCategoryConfig(projectCategory);
  const pTrials = (trials || []).filter((t) => String(t.ProjectID) === String(activeProject.ID));
  const pBlocks = (blocks || []).filter((b) => String(b.ProjectID) === String(activeProject.ID));
  const ctx = resolveProjectAnalysisContext(activeProject, pTrials, pBlocks, projectCategory, currentAnalysis);

  const meanKeys = Object.keys(currentAnalysis.means || {});
  const utcName =
    meanKeys.find((n) => /untreated|utc|negative\s*control/i.test(n)) ||
    meanKeys.find((n) => /control/i.test(n)) ||
    meanKeys.find((n) => /check/i.test(n));
  const utcMean = utcName ? currentAnalysis.means[utcName] ?? 0 : 0;

  const hasValidGrouping = Array.isArray(currentAnalysis.grouping) && currentAnalysis.grouping.length > 0;
  const cv = isFinite(currentAnalysis.anova?.cv) ? currentAnalysis.anova.cv.toFixed(1) : 'N/A';

  const rows = hasValidGrouping
    ? currentAnalysis.grouping
        .map((g) => {
          const trtTrials = pTrials.filter((t) => t.FormulationName === g.name);
          const repValues = trtTrials
            .map((t) => extractLatestValidTrialMetric(t, ctx.analyzedMetricKey, projectCategory))
            .filter((v) => v !== null && Number.isFinite(v));
          const n = repValues.length;
          const mean = n > 0 ? repValues.reduce((s, v) => s + v, 0) / n : isFinite(g.mean) ? g.mean : 0;
          const variance = n > 1 ? repValues.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / (n - 1) : 0;
          const sd = Math.sqrt(variance);
          const trtCv = mean > 0 ? (sd / mean) * 100 : 0;

          let metricCell = '—';
          if (utcName && g.name === utcName) {
            metricCell = 'Control (Ref)';
          } else if (utcName && utcMean <= 0) {
            metricCell = 'N/A – Control baseline is zero';
          } else if (utcMean > 0) {
            const diffPct = calculateEfficacy(projectCategory, mean, utcMean);
            if (projectCategory === 'nutrition' || projectCategory === 'biostimulant') {
              metricCell = `${diffPct > 0 ? '+' : ''}${diffPct.toFixed(1)}%`;
            } else {
              metricCell = `${diffPct.toFixed(1)}${projectConfig.primaryMetric.unit || '%'}`;
            }
          }

          return `<tr><td style="padding:6px 10px;border:1px solid #ddd">${escapeHtml(g.name)}</td>
        <td style="padding:6px 10px;border:1px solid #ddd;text-align:center">${n}</td>
        <td style="padding:6px 10px;border:1px solid #ddd;text-align:center">${isFinite(mean) ? mean.toFixed(2) : '-'}</td>
        <td style="padding:6px 10px;border:1px solid #ddd;text-align:center">${n > 1 ? sd.toFixed(2) : '—'}</td>
        <td style="padding:6px 10px;border:1px solid #ddd;text-align:center">${n > 1 && mean > 0 ? trtCv.toFixed(1) + '%' : '—'}</td>
        <td style="padding:6px 10px;border:1px solid #ddd;text-align:center">${escapeHtml(metricCell)}</td>
        <td style="padding:6px 10px;border:1px solid #ddd;text-align:center;font-weight:bold;color:#059669">${escapeHtml(g.grouping)}</td></tr>`;
        })
        .join('')
    : '';

  const allPhotos = [];
  const seenPhotoKeys = new Set();
  pTrials.forEach((t) => {
    const pList = safeJsonParse(t.PhotoURLs, []);
    pList.forEach((p) => {
      if (!p || p.deleted) return;
      const resolved = resolvePhotoSrc(p) || p.fileData || p.url || p.src || '';
      const dedupKey = String(p.driveId || p.id || resolved || '').trim();
      if (!resolved || (dedupKey && seenPhotoKeys.has(dedupKey))) return;
      if (dedupKey) seenPhotoKeys.add(dedupKey);
      allPhotos.push({
        ...p,
        resolvedSrc: resolved,
        trialName: t.FormulationName || 'Untreated Control',
        rep: t.Replication || '1',
        plotNum: t.PlotNumber || '',
      });
    });
  });

  let photosHtml = '';
  if (allPhotos.length > 0) {
    photosHtml = `
        <h2 style="page-break-before: always;">Photographic Evidence Log (${allPhotos.length} unique photos)</h2>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px;">
          ${allPhotos
            .map((p, idx) => {
              const label = p.label
                ? `[Plot ${p.plotNum} · Rep ${p.rep} · ${p.trialName}] ${p.label}`
                : `Plot ${p.plotNum} · Rep ${p.rep} · ${p.trialName} — Photo ${idx + 1}`;
              const rawDateFormatted = p.date
                ? formatDateTime(p.date) !== 'N/A'
                  ? formatDateTime(p.date)
                  : formatDate(p.date)
                : 'Not recorded';
              const dateStr = rawDateFormatted && !/NaN/i.test(rawDateFormatted) ? rawDateFormatted : 'Not recorded';
              return `
              <div style="border: 1px solid #ddd; padding: 10px; border-radius: 8px; text-align: center; background: #fff; page-break-inside: avoid; break-inside: avoid;">
                <p style="font-size: 11px; font-weight: bold; margin: 4px 0; color: #1e293b;">${escapeHtml(label)}</p>
                <p style="font-size: 9px; color: #64748b; margin: 0 0 8px 0;">Captured: ${escapeHtml(dateStr)}</p>
                <img src="${escapeHtml(p.resolvedSrc)}" referrerpolicy="no-referrer" style="width: 100%; height: 190px; object-fit: contain; background: #f8fafc; border-radius: 4px; display: block; margin: 0 auto;" />
              </div>
            `;
            })
            .join('')}
        </div>
      `;
  }

  const diffColHeader =
    projectCategory === 'nutrition' || projectCategory === 'biostimulant'
      ? '% vs Control'
      : `${projectConfig.primaryMetric.label || 'Efficacy'} (${projectConfig.primaryMetric.unit || '%'})`;

  const yieldStatusBanner = !ctx.hasYield
    ? `<div style="margin:14px 0;padding:10px 14px;background:#fffbeb;border:1px solid #f59e0b;border-radius:6px;font-size:12px;color:#92400e;">
           <strong>Yield Data Status:</strong> No harvest or yield observations have been recorded for this trial yet. The statistical analysis below evaluates recorded <strong>${escapeHtml(ctx.analyzedMetricLabel)}</strong> data only; yield performance and yield efficacy cannot yet be evaluated.
         </div>`
    : '';

  const sigStars = (p) => (!isFinite(p) ? '-' : p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : 'ns');

  const statsSectionHtml = hasValidGrouping
    ? `
<h2>Treatment Means & Statistical Grouping — ${escapeHtml(ctx.analyzedMetricLabel)}</h2>
<table><thead><tr><th>Treatment</th><th style="text-align:center">n</th><th style="text-align:center">Mean</th><th style="text-align:center">SD</th><th style="text-align:center">CV%</th><th style="text-align:center">${escapeHtml(diffColHeader)}</th><th style="text-align:center">Group (${postHocMethod === 'tukey' ? 'Tukey' : 'LSD'})</th></tr></thead><tbody>${rows}</tbody></table>
<p style="font-size:11px;color:#64748b;margin-top:6px">Means sharing the same letter are not significantly different (${postHocMethod === 'tukey' ? 'Tukey HSD' : "Fisher's LSD"}, α=0.05). ${postHocMethod === 'tukey' ? 'HSD' : 'LSD'} (0.05): ${isFinite(currentAnalysis.postHoc?.value) ? currentAnalysis.postHoc.value.toFixed(2) : 'N/A'}. Independent plot-level values (1 value per experimental unit on the latest valid assessment date).</p>
<h2>ANOVA Table (${escapeHtml(ctx.analyzedMetricLabel)})</h2>
<table><thead><tr><th>Source</th><th style="text-align:right">DF</th><th style="text-align:right">SS</th><th style="text-align:right">MS</th><th style="text-align:right">F</th><th style="text-align:right">P</th><th style="text-align:center">Sig</th></tr></thead><tbody>
<tr><td style="padding:6px 10px;border:1px solid #ddd">Treatment</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${currentAnalysis.anova?.dfTreat ?? '-'}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${isFinite(currentAnalysis.anova?.ssTreat) ? currentAnalysis.anova.ssTreat.toFixed(2) : '-'}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${isFinite(currentAnalysis.anova?.msTreat) ? currentAnalysis.anova.msTreat.toFixed(2) : '-'}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right;font-weight:bold">${isFinite(currentAnalysis.anova?.fVal) ? currentAnalysis.anova.fVal.toFixed(2) : '-'}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${isFinite(currentAnalysis.anova?.pVal) ? currentAnalysis.anova.pVal.toFixed(4) : '-'}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:center" class="sig">${sigStars(currentAnalysis.anova?.pVal)}</td></tr>
${currentAnalysis.anova?.dfBlock > 0 ? `<tr><td style="padding:6px 10px;border:1px solid #ddd">Block (Replications)</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${currentAnalysis.anova.dfBlock}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${isFinite(currentAnalysis.anova?.ssBlock) ? currentAnalysis.anova.ssBlock.toFixed(2) : '-'}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${isFinite(currentAnalysis.anova?.msBlock) ? currentAnalysis.anova.msBlock.toFixed(2) : '-'}</td><td style="padding:6px 10px;border:1px solid #ddd"></td><td style="padding:6px 10px;border:1px solid #ddd"></td><td style="padding:6px 10px;border:1px solid #ddd"></td></tr>` : ''}
<tr><td style="padding:6px 10px;border:1px solid #ddd">Error</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${currentAnalysis.anova?.dfError ?? '-'}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${isFinite(currentAnalysis.anova?.ssError) ? currentAnalysis.anova.ssError.toFixed(2) : '-'}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${isFinite(currentAnalysis.anova?.msError) ? currentAnalysis.anova.msError.toFixed(2) : '-'}</td><td style="padding:6px 10px;border:1px solid #ddd"></td><td style="padding:6px 10px;border:1px solid #ddd"></td><td style="padding:6px 10px;border:1px solid #ddd"></td></tr>
<tr style="font-weight:bold;background:#f8fafc"><td style="padding:6px 10px;border:1px solid #ddd">Total</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${currentAnalysis.anova?.dfTotal ?? '-'}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:right">${isFinite(currentAnalysis.anova?.ssTotal) ? currentAnalysis.anova.ssTotal.toFixed(2) : '-'}</td><td colspan="4" style="padding:6px 10px;border:1px solid #ddd"></td></tr>
</tbody></table>
<p style="font-size:11px;color:#64748b;margin-top:6px">CV: ${cv}% · Design: ${currentAnalysis.balance?.isBalanced ? 'Balanced' : 'Unbalanced'} ${escapeHtml(ctx.designLabel)} (${ctx.treatmentCount} treatments × ${ctx.effectiveBlocks} replications = ${ctx.experimentalUnits} experimental units)</p>
`
    : `<div style="margin:16px 0;padding:14px;background:#fef2f2;border:1px solid #ef4444;border-radius:6px;font-size:12px;color:#991b1b;">
       <strong>No Valid Quantitative Observations Found:</strong> No numeric observations have been recorded for <strong>${escapeHtml(ctx.analyzedMetricLabel)}</strong> yet. Statistical ANOVA and treatment comparisons are omitted until valid measurements are entered.
     </div>`;

  const html = `<!DOCTYPE html><html><head><title>Regulatory Report - ${escapeHtml(activeProject.Name)}</title>
<style>body{font-family:Arial,sans-serif;margin:40px;color:#1e293b}h1{color:#065f46;margin-bottom:6px}h2{color:#334155;margin-top:24px;font-size:14px;text-transform:uppercase;letter-spacing:1px}table{border-collapse:collapse;width:100%}th{background:#f1f5f9;padding:8px 10px;border:1px solid #ddd;text-align:left;font-size:11px;text-transform:uppercase}td{font-size:12px}.meta{display:grid;grid-template-columns:1fr 1fr;gap:8px 24px;font-size:12px;color:#475569;background:#f8fafc;padding:12px 16px;border-radius:8px;border:1px solid #e2e8f0}.meta span{font-weight:600;color:#1e293b}.sig{background:#dcfce7;padding:2px 6px;border-radius:4px;font-size:11px;font-weight:600;color:#166534}@media print{img{page-break-inside:avoid;break-inside:avoid}}</style></head>
<body><h1>${escapeHtml(ctx.designLabel)} Regulatory Report: ${escapeHtml(activeProject.Name)}</h1>
<div class="meta">
  <div>Trial / Project ID: <span>${escapeHtml(activeProject.ID || 'N/A')}</span></div><div>Design: <span>${escapeHtml(ctx.designLabel)}</span></div>
  <div>Location: <span>${escapeHtml(ctx.location || 'Not specified')}</span></div><div>Investigator: <span>${escapeHtml(activeProject.Investigator || 'N/A')}</span></div>
  <div>Crop: <span>${escapeHtml(activeProject.Crop || 'N/A')}</span></div><div>Analyzed Parameter: <span>${escapeHtml(ctx.analyzedMetricLabel)}</span></div>
  <div>Treatments: <span>${ctx.treatmentCount}</span></div><div>Replications / Blocks: <span>${ctx.effectiveBlocks}</span></div>
  <div>Independent Units: <span>${ctx.independentUnits} (${ctx.plotDateRecords} plot-date records)</span></div><div>Yield Data Status: <span>${ctx.hasYield ? 'Recorded' : 'Not yet harvested'}</span></div>
  <div>Start Date: <span>${formatDateTime(activeProject.StartDate) !== 'N/A' ? formatDateTime(activeProject.StartDate) : formatDate(activeProject.StartDate) || 'N/A'}</span></div><div>Generated: <span>${formatDateTime(new Date())}</span></div>
  <div>Software Version: <span>${escapeHtml(SOFTWARE_BUILD_ID)}</span></div><div>Report Engine: <span>Miklens Statistical Suite</span></div>
</div>
${yieldStatusBanner}
${statsSectionHtml}
${narrative ? `<h2>Agronomist Narrative</h2><p style="font-size:13px;line-height:1.6;white-space:pre-wrap">${escapeHtml(narrative)}</p>` : ''}
${photosHtml}
<p style="font-size:10px;color:#94a3b8;margin-top:24px;text-align:right">Report generated by Miklens Regulatory Reporting Suite ${escapeHtml(SOFTWARE_BUILD_ID)}</p>
<script>
(function() {
  var printed = false;
  function doPrint() {
    if (printed) return;
    printed = true;
    setTimeout(function() { try { window.print(); } catch (e) {} }, 150);
  }
  window.addEventListener('load', function() {
    var imgs = Array.prototype.slice.call(document.images || []);
    if (imgs.length === 0) { doPrint(); return; }
    var remaining = imgs.length;
    var safety = setTimeout(doPrint, 8000);
    function done() {
      remaining--;
      if (remaining <= 0) { clearTimeout(safety); doPrint(); }
    }
    imgs.forEach(function(img) {
      if (img.complete) {
        if (img.decode) { img.decode().then(done, done); } else { done(); }
      } else {
        img.addEventListener('load', function() {
          if (img.decode) { img.decode().then(done, done); } else { done(); }
        }, { once: true });
        img.addEventListener('error', done, { once: true });
      }
    });
  });
})();
</script>
</body></html>`;

  try {
    const ok = await printHtmlDocument(html, {
      waitForImages: true,
      imageWaitMs: 6000,
      downloadFallbackFilename: `Regulatory-Report-${String(activeProject?.Name || 'Project').replace(/[^a-zA-Z0-9_-]/g, '_')}.html`,
    });
    if (ok) {
      toast?.('Regulatory report print dialog opened');
    } else {
      toastService.warning('Unable to open print dialog.');
    }
  } catch (err) {
    toast?.('Could not open print dialog: ' + err.message, 'error');
  }
}
