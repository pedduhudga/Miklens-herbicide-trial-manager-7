import { getPrimaryObservationField, getObservationPrimaryValue } from '../../utils/categoryConfig.js';
import { parseNonDeletedJson as safeJsonParse } from '../reportDataBuilder.js';
import { performANOVA, performTukeyHSD, performDuncanMRT, performDunnettTest, getStudentTCritical } from '../../utils/statsUtils.js';
import {
  getReportConfig,
  getBackupTrials,
  getAllTrialDataFields,
  formatSoilProfile,
  getTimelineData,
  toast,
  validateEfficacy,
  fmtDate,
  safeName,
  safeFormatDate,
  getCleanPhotoLabel,
  dlBlob,
  toBase64,
  photoSrc,
  calcWCE,
} from './trialReportHelpers.js';

export async function generatePpt(trial) {
  const repConfig = getReportConfig(trial);
  const categoryId = repConfig.cat;
  const primaryHex = repConfig.config.color?.hex?.replace('#', '') || '0D9488';
  
  toast(`Generating ${repConfig.config.name} PowerPoint…`, 'info');
  const { default: pptxgen } = await import('pptxgenjs');
  const pptx     = new pptxgen();
  const efficacy = validateEfficacy(safeJsonParse(trial.EfficacyDataJSON, []));
  const photos   = safeJsonParse(trial.PhotoURLs, []);
  const wce      = calcWCE(efficacy, categoryId, trial);
  pptx.layout = 'LAYOUT_16x9';

  // Slide 1 – Title
  const s1 = pptx.addSlide();
  s1.background = { color: primaryHex };
  s1.addText(`${repConfig.config.name.toUpperCase()} TRIAL REPORT`, { x: 0.5, y: 1.5, w: 9, h: 1.2, fontSize: 36, bold: true, color: 'FFFFFF', align: 'center' });
  s1.addText(trial.FormulationName || '—', { x: 0.5, y: 2.8, w: 9, h: 0.7, fontSize: 22, color: 'FFFFFF', align: 'center' });
  s1.addText(`${fmtDate(trial.Date)} | ${trial.Location || '—'} | ${trial.InvestigatorName || '—'}`, { x: 0.5, y: 3.6, w: 9, h: 0.5, fontSize: 14, color: 'E0F2F1', align: 'center' });

  // Slide 2 – Trial Details
  const dataFields = getAllTrialDataFields(trial);
  const s2 = pptx.addSlide();
  s2.addText('Trial Details', { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 24, bold: true, color: primaryHex });
  s2.addTable([
    [{ text: 'Investigator', options: { bold: true } }, trial.InvestigatorName || '—', { text: 'Date', options: { bold: true } }, fmtDate(trial.Date)],
    [{ text: 'Location', options: { bold: true } }, trial.Location || '—', { text: 'Dosage', options: { bold: true } }, trial.Dosage || '—'],
    [{ text: dataFields.cropLabel, options: { bold: true } }, dataFields.crop, { text: 'Yield', options: { bold: true } }, dataFields.yieldValue],
    [{ text: 'App Timing', options: { bold: true } }, dataFields.applicationTiming, { text: 'Growth Stage', options: { bold: true } }, dataFields.cropStage],
    [{ text: 'BBCH Code', options: { bold: true } }, dataFields.bbchCode, { text: 'App Method', options: { bold: true } }, dataFields.applicationMethod],
    [{ text: 'Spray Volume', options: { bold: true } }, dataFields.sprayVolume, { text: 'Nozzle', options: { bold: true } }, dataFields.nozzle],
    [{ text: repConfig.targetLabel, options: { bold: true } }, repConfig.targetValue || '—', { text: 'Result', options: { bold: true } }, trial.Result || 'Pending'],
    [{ text: 'Temperature', options: { bold: true } }, trial.Temperature ? `${trial.Temperature}°C` : '—', { text: 'Humidity', options: { bold: true } }, trial.Humidity ? `${trial.Humidity}%` : '—'],
    [{ text: 'Wind', options: { bold: true } }, trial.Windspeed ? `${trial.Windspeed} km/h` : '—', { text: 'Rain', options: { bold: true } }, trial.Rain ? `${trial.Rain} mm` : '—'],
    [{ text: 'Replication', options: { bold: true } }, trial.Replication || '—', { text: 'Status', options: { bold: true } }, (trial.IsCompleted === true || trial.IsCompleted === 'true') ? 'Finalized' : 'Ongoing'],
  ], { x: 0.4, y: 1.0, w: 9.2, fontSize: 11, colW: [1.8, 2.8, 1.8, 2.8], border: { pt: 0.5, color: 'CBD5E1' }, fill: { color: 'F8FAFC' } });

  // Slide 3 – WCE
  if (wce.length) {
    const s3 = pptx.addSlide();
    const isVigor = (categoryId === 'nutrition' || categoryId === 'biostimulant');
    const hasYield = parseFloat(trial.YieldValue || trial.Yield || 0) > 0;
    let slideTitle = `Efficacy Analysis – ${repConfig.primaryMetricKey} per ${repConfig.targetLabel}`;
    let metricHeaderCell = repConfig.primaryMetricKey.includes('(%)') ? repConfig.primaryMetricKey : `${repConfig.primaryMetricKey} (%)`;
    if (isVigor) {
      if (hasYield) {
        slideTitle = `Efficacy Analysis – Yield Improvement per ${repConfig.targetLabel}`;
        metricHeaderCell = `Yield Improvement (%)`;
      } else {
        slideTitle = `Efficacy Analysis – Visual Vigor per ${repConfig.targetLabel}`;
        metricHeaderCell = `Visual Vigor Rating (0–10)`;
      }
    }
    s3.addText(slideTitle, { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: primaryHex });
    const hdr = [{ text: repConfig.targetLabel, options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } },
                 { text: `Initial ${repConfig.primaryObsLabel}`, options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } },
                 { text: `Final ${repConfig.primaryObsLabel}`, options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } },
                 { text: metricHeaderCell, options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } }];
    const obsUnit = isVigor ? '/10' : '';
    s3.addTable([hdr, ...wce.map(w => [w.species, w.initialCover.toFixed(1) + obsUnit, w.finalCover.toFixed(1) + obsUnit, w.wce.toFixed(1)])],
      { x: 0.4, y: 1.0, w: 9.2, fontSize: 13, colW: [3, 2, 2, 2.2], border: { pt: 0.5, color: 'CBD5E1' } });
  }

  // Slide 3.5 – ANOVA & Tukey Significance Letters
  const allTrialsPpt = getBackupTrials();
  const projectTrialsPpt = allTrialsPpt.filter(t => t.ProjectID && trial.ProjectID && String(t.ProjectID) === String(trial.ProjectID));
  if (projectTrialsPpt.length >= 2) {
    const trialDesign = trial.TrialDesign || trial.Design || 'RCBD';
    const design = /CRD/i.test(trialDesign) ? 'CRD' : 'RCBD';
    const primaryField = getPrimaryObservationField(categoryId);
    const anova = performANOVA(projectTrialsPpt, { metric: primaryField, design });
    
    if (anova && !anova.error) {
      const tukey = performTukeyHSD(projectTrialsPpt, { metric: primaryField, anova });
      if (tukey && tukey.groups) {
        const s35 = pptx.addSlide();
        s35.addText(`ANOVA & Tukey HSD Significance Groupings`, { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: primaryHex });
        
        const tableRows = [
          [{ text: 'Treatment Name', options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } },
           { text: `${repConfig.primaryMetricLabel} Mean`, options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } },
           { text: 'Tukey Grouping', options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } }]
        ];
        
        const sortedMeans = Object.entries(anova.treatmentMeans)
          .map(([trt, val]) => ({ trt, val, letter: tukey.groups[trt] || 'a' }))
          .sort((a, b) => b.val - a.val);

        sortedMeans.forEach(r => {
          tableRows.push([r.trt, r.val.toFixed(2), r.letter]);
        });
        
        s35.addTable(tableRows, { x: 0.4, y: 1.0, w: 5.5, fontSize: 13, border: { pt: 0.5, color: 'CBD5E1' } });
        
        s35.addText(`Interpretation:\nTreatments sharing a letter are not significantly different (alpha = 0.05).\nANOVA p-value: ${anova.pValue.toFixed(4)} (${anova.pValue < 0.05 ? 'Significant Effect' : 'No Significant Difference'})\n\nCoefficient of Variation (CV%): ${anova.cv ? anova.cv.toFixed(2) + '%' : 'N/A'}\nGlobal SEm±: ${anova.semGlobal ? '± ' + anova.semGlobal.toFixed(4) : 'N/A'}\nCD / LSD (5% Level): ${anova.cd5 ? anova.cd5.toFixed(4) : 'N/A'}\nCD / LSD (1% Level): ${anova.cd1 ? anova.cd1.toFixed(4) : 'N/A'}\nOutliers Detected: ${anova.detectedOutliers?.length || 0} plot(s)`, {
          x: 6.2, y: 1.0, w: 3.4, h: 3.8, fontSize: 11, color: '475569', fill: { color: 'F8FAFC' }, border: { pt: 0.5, color: 'E2E8F0' }
        });

        // Add Graphical Bar Chart Slide for Tukey
        const chartSlide = pptx.addSlide();
        chartSlide.addText(`Mean Efficacy Chart with Tukey HSD Groupings`, { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: primaryHex });
        
        const chartData = [];
        const labels = [];
        const values = [];
        
        Object.entries(anova.treatmentMeans).forEach(([trt, val]) => {
          const letter = tukey.groups[trt] || 'a';
          labels.push(`${trt} (${letter})`);
          values.push(parseFloat(val.toFixed(2)));
        });
        
        chartData.push({
          name: repConfig.primaryMetricKey,
          labels: labels,
          values: values
        });
        
        chartSlide.addChart(pptx.ChartType.bar, chartData, {
          x: 0.5, y: 1.0, w: 8.5, h: 5.0,
          showVal: true,
          valFontSize: 11,
          valGridLine: { style: 'none' },
          catAxisLabelColor: '475569',
          catAxisLabelFontSize: 10,
          title: `${repConfig.primaryMetricLabel} per Treatment`,
          titleFontSize: 12,
          chartColors: [primaryHex]
        });
      }

      // Add Duncan MRT slide
      const duncan = performDuncanMRT(projectTrialsPpt, { metric: primaryField });
      if (duncan && duncan.groups && !duncan.error) {
        const sDuncan = pptx.addSlide();
        sDuncan.addText(`Duncan's MRT Significance Groupings`, { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: primaryHex });
        const duncanRows = [
          [{ text: 'Treatment Name', options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } },
           { text: `${repConfig.primaryMetricLabel} Mean`, options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } },
           { text: 'Duncan Grouping', options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } }]
        ];
        Object.entries(anova.treatmentMeans).forEach(([trt, val]) => {
          const letter = duncan.groups[trt] || 'a';
          duncanRows.push([trt, val.toFixed(2), letter]);
        });
        sDuncan.addTable(duncanRows, { x: 0.4, y: 1.0, w: 5.5, fontSize: 13, border: { pt: 0.5, color: 'CBD5E1' } });
      }

      // Add Dunnett comparison slide
      const controlName = Object.keys(anova.treatmentMeans).find(f => 
        f?.toLowerCase().includes('control') || 
        f?.toLowerCase().includes('untreated') ||
        f?.toLowerCase().includes('check') ||
        f?.toLowerCase().includes('utc')
      );
      if (controlName && anova.pValue < 0.05) {
        const dunnett = performDunnettTest(projectTrialsPpt, controlName, { metric: primaryField });
        if (dunnett && dunnett.comparisons && !dunnett.error) {
          const sDunnett = pptx.addSlide();
          sDunnett.addText(`Dunnett's Comparative Test vs. Control (${controlName})`, { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: primaryHex });
          const dunnettHdr = [
            { text: 'Treatment', options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } },
            { text: 'Mean', options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } },
            { text: 'Difference', options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } },
            { text: 't-Stat', options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } },
            { text: 'Significance', options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } } }
          ];
          const dunRows = [dunnettHdr];
          dunnett.comparisons.forEach(c => {
            dunRows.push([
              c.treatment,
              c.treatmentMean.toFixed(2),
              c.difference.toFixed(2),
              c.tStatistic.toFixed(2),
              c.significant ? 'Significant (*)' : 'ns'
            ]);
          });
          sDunnett.addTable(dunRows, { x: 0.4, y: 1.0, w: 9.2, fontSize: 11, border: { pt: 0.5, color: 'CBD5E1' } });
        }
      }
    }
  }

  // Slide 4 – Timeline
  if (efficacy.length) {
    const s4 = pptx.addSlide();
    const timelineTitle = 
      categoryId === 'herbicide' ? 'Treatment Timeline' : 
      categoryId === 'fungicide' ? 'Disease Progress Timeline' :
      categoryId === 'pesticide' ? 'Pest Population Timeline' :
      'Crop Development Timeline';
    s4.addText(timelineTitle, { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: primaryHex });
    
    const timelineData = getTimelineData(efficacy, categoryId, trial);
    const pptHdr = timelineData.headers.map(h => ({
      text: h,
      options: { bold: true, color: 'FFFFFF', fill: { color: primaryHex } }
    }));
    
    const colCount = timelineData.headers.length;
    const colW = Array(colCount).fill(1.0);
    if (colCount >= 5) {
      colW[1] = 1.8;
      colW[colCount - 1] = 2.5;
    }
    const sum = colW.reduce((a, b) => a + b, 0);
    const scaledColW = colW.map(w => (w / sum) * 9.2);

    s4.addTable([pptHdr, ...timelineData.rows], { x: 0.4, y: 1.0, w: 9.2, fontSize: 10, colW: scaledColW, border: { pt: 0.5, color: 'CBD5E1' } });
  }

  // Slide 5 – Photos (up to 4)
  if (photos.length) {
    const s5 = pptx.addSlide();
    s5.addText('Field Photo Log', { x: 0.4, y: 0.2, w: 9, h: 0.6, fontSize: 22, bold: true, color: primaryHex });
    const pos = [[0.3, 0.9, 4.2, 3.0], [5.1, 0.9, 4.2, 3.0], [0.3, 4.1, 4.2, 3.0], [5.1, 4.1, 4.2, 3.0]];
    for (let i = 0; i < Math.min(photos.length, 4); i++) {
      const src = photoSrc(photos[i]); if (!src) continue;
      try {
        const imgData = await toBase64(photos[i], 600); if (!imgData) continue;
        const [px, py, pw2, ph2] = pos[i];
        s5.addImage({ data: imgData, x: px, y: py, w: pw2, h: ph2 });
        s5.addText(getCleanPhotoLabel(photos[i], i), { x: px, y: py + ph2 + 0.05, w: pw2, h: 0.3, fontSize: 9, color: '475569' });
      } catch { /* skip */ }
    }
  }

  // Slide 6 – Conclusion
  const s6 = pptx.addSlide();
  s6.addText('Conclusion & Notes', { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: primaryHex });
  if (trial.Conclusion) s6.addText([{ text: 'Conclusion\n', options: { bold: true } }, { text: trial.Conclusion }], { x: 0.4, y: 1.0, w: 9.2, h: 2.5, fontSize: 13, color: '1E293B' });
  if (trial.Notes) s6.addText([{ text: 'Notes\n', options: { bold: true } }, { text: trial.Notes }], { x: 0.4, y: 3.8, w: 9.2, h: 2.0, fontSize: 12, color: '475569' });

  await pptx.writeFile({ fileName: `Trial_PPT_${safeName(trial.FormulationName)}_${trial.Date || 'nodate'}.pptx` });
  toast(`${repConfig.config.name} PowerPoint downloaded!`, 'success');
}

// ═════════════════════════════════════════════════════════════════════════════
//  EXPORT 4 — exportToCSV  (observations spreadsheet — same as legacy)
// ═════════════════════════════════════════════════════════════════════════════

export async function exportTrialDocx(trial, options = {}) {
  const { withIngredients = false, withWeeds = true, formulations = [] } = options;
  toast('Generating Word document…', 'info');

  const categoryId = trial.Category || 'herbicide';
  const repConfig = getReportConfig(trial);
  const primaryHex = repConfig.config.color?.hex || '#0d9488';
  const isVigor = (categoryId === 'nutrition' || categoryId === 'biostimulant');
  const hasYield = parseFloat(trial.YieldValue || trial.Yield || 0) > 0;
  let sectionMetricLabel = `${repConfig.primaryMetricLabel} (${repConfig.primaryMetricUnit})`;
  let metricColHeader = `${repConfig.primaryMetricLabel} (${repConfig.primaryMetricUnit})`;
  if (isVigor) {
    if (hasYield) {
      sectionMetricLabel = 'Comparative Yield Improvement (%)';
      metricColHeader = 'Yield Improvement (%)';
    } else {
      sectionMetricLabel = 'Comparative Vigor Improvement (%)';
      metricColHeader = 'Visual Vigor Rating (0–10)';
    }
  }

  const efficacy  = validateEfficacy(safeJsonParse(trial.EfficacyDataJSON, []));
  const photos    = safeJsonParse(trial.PhotoURLs, []);
  const weedPhotos = safeJsonParse(trial.WeedPhotosJSON, []);
  const wce       = calcWCE(efficacy, categoryId, trial);
  const trialDate = fmtDate(trial.Date);
  const isFinalized = trial.IsCompleted === true || trial.IsCompleted === 'true';
  const badgeColor  = { Excellent: '#10b981', Good: '#3b82f6', Fair: '#f59e0b', Poor: '#ef4444', Control: '#8b5cf6' }[trial.Result] || '#6b7280';

  const dataFields = getAllTrialDataFields(trial);

  const metaRows = [
    ['Trial ID', trial.ID || '—', 'Formulation', trial.FormulationName || '—'],
    ['Investigator', trial.InvestigatorName || '—', 'Date', trialDate],
    ['Location', trial.Location || '—', 'Dosage', trial.Dosage || '—'],
    [dataFields.cropLabel, dataFields.crop, 'Yield', dataFields.yieldValue],
    ['App Timing', dataFields.applicationTiming, 'Growth Stage', dataFields.cropStage],
    ['BBCH Code', dataFields.bbchCode, 'App Method', dataFields.applicationMethod],
    ['Spray Volume', dataFields.sprayVolume, 'Nozzle', dataFields.nozzle],
    [`Target ${repConfig.targetLabel}`, repConfig.targetValue || '—', 'Result', trial.Result || 'Pending'],
    ['Replication', trial.Replication || '—', 'Plot #', trial.PlotNumber || '—'],
    ['Status', isFinalized ? 'Finalized' : 'Ongoing', '', ''],
  ];

  const metaTableHtml = `
    <table style="width:100%;border-collapse:collapse;font-size:11pt;margin-bottom:16px;">
      ${metaRows.map(([l1, v1, l2, v2]) => `
        <tr>
          <td style="border:1px solid #cbd5e1;padding:6px 10px;font-weight:bold;background:#f8fafc;width:22%;">${l1}</td>
          <td style="border:1px solid #cbd5e1;padding:6px 10px;width:28%;">${v1}</td>
          ${l2 ? `<td style="border:1px solid #cbd5e1;padding:6px 10px;font-weight:bold;background:#f8fafc;width:22%;">${l2}</td><td style="border:1px solid #cbd5e1;padding:6px 10px;width:28%;">${v2}</td>` : `<td colspan="2" style="border:1px solid #cbd5e1;"></td>`}
        </tr>`).join('')}
    </table>`;

  const weatherHtml = trial.Temperature ? `
    <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">Weather on Application Day</h2>
    <p style="font-size:11pt;">Temp: <strong>${trial.Temperature}°C</strong> &nbsp;|&nbsp; Humidity: <strong>${trial.Humidity || '—'}%</strong> &nbsp;|&nbsp; Wind: <strong>${trial.Windspeed || '—'} km/h</strong> &nbsp;|&nbsp; Rain: <strong>${trial.Rain || '—'} mm</strong></p>` : '';

  const slDocx = formatSoilProfile(dataFields.soil);
  const soilHtml = (dataFields.soil && slDocx && slDocx !== '—') ? `
    <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">Soil Profile (0-30 cm)</h2>
    <p style="font-size:11pt;">${slDocx}</p>` : '';

  const timelineData = getTimelineData(efficacy, categoryId, trial);
  const docxObsHeadersHtml = timelineData.headers.map(h => `<th style="padding:6px 8px;text-align:left;">${h}</th>`).join('');
  const docxObsRowsHtml = timelineData.rows.map(row => `
    <tr>
      ${row.map((val, idx) => {
        if (timelineData.headers[idx] === 'Status') {
          const sc = { Excellent: '#10b981', Good: '#3b82f6', Fair: '#f59e0b', Poor: '#ef4444' }[val] || '#6b7280';
          return `<td style="border:1px solid #e2e8f0;padding:5px 8px;color:${sc};font-weight:bold;">${val}</td>`;
        }
        return `<td style="border:1px solid #e2e8f0;padding:5px 8px;">${val}</td>`;
      }).join('')}
    </tr>
  `).join('');

  const efficacyHtml = efficacy.length ? `
    <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">Efficacy Observations</h2>
    <table style="width:100%;border-collapse:collapse;font-size:10pt;">
      <thead><tr style="background:${primaryHex};color:#fff;">
        ${docxObsHeadersHtml}
      </tr></thead>
      <tbody>${docxObsRowsHtml}</tbody>
    </table>` : '';

  const wceRows = wce.map(w => {
    const obsUnit = isVigor ? '/10' : repConfig.primaryMetricUnit;
    const valueUnit = (isVigor && !hasYield) ? '' : '%';
    return `<tr>
    <td style="border:1px solid #e2e8f0;padding:5px 8px;">${w.species}</td>
    <td style="border:1px solid #e2e8f0;padding:5px 8px;">${w.initialCover.toFixed(1)}${obsUnit}</td>
    <td style="border:1px solid #e2e8f0;padding:5px 8px;">${w.finalCover.toFixed(1)}${obsUnit}</td>
    <td style="border:1px solid #e2e8f0;padding:5px 8px;font-weight:bold;color:${w.wce >= 80 ? '#10b981' : w.wce >= 60 ? '#3b82f6' : w.wce >= 40 ? '#f59e0b' : '#ef4444'};">${w.wce.toFixed(1)}${valueUnit}</td>
  </tr>`;
  }).join('');

  const wceHtml = wce.length ? `
    <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">${sectionMetricLabel}</h2>
    <table style="width:100%;border-collapse:collapse;font-size:10pt;">
      <thead><tr style="background:${primaryHex};color:#fff;">
        <th style="padding:6px 8px;text-align:left;">${repConfig.targetLabel}</th><th style="padding:6px 8px;text-align:left;">Initial ${repConfig.primaryObsLabel}</th>
        <th style="padding:6px 8px;text-align:left;">Final ${repConfig.primaryObsLabel}</th><th style="padding:6px 8px;text-align:left;">${metricColHeader}</th>
      </tr></thead>
      <tbody>${wceRows}</tbody>
    </table>` : '';

  let ingredientsHtml = '';
  if (withIngredients && trial.FormulationID) {
    const form = formulations.find(f => f.ID === trial.FormulationID);
    const ings = safeJsonParse(form?.IngredientsJSON, []);
    if (ings.length) {
      const ingRows = ings.map(i => `<tr>
        <td style="border:1px solid #e2e8f0;padding:5px 8px;">${i.name || '—'}</td>
        <td style="border:1px solid #e2e8f0;padding:5px 8px;">${i.quantity || '—'}</td>
        <td style="border:1px solid #e2e8f0;padding:5px 8px;">${i.unit || '—'}</td>
      </tr>`).join('');
      ingredientsHtml = `
        <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">Formulation Ingredients</h2>
        <table style="width:100%;border-collapse:collapse;font-size:10pt;">
          <thead><tr style="background:${primaryHex};color:#fff;">
            <th style="padding:6px 8px;text-align:left;">Ingredient</th>
            <th style="padding:6px 8px;text-align:left;">Quantity</th>
            <th style="padding:6px 8px;text-align:left;">Unit</th>
          </tr></thead>
          <tbody>${ingRows}</tbody>
        </table>`;
    }
  }

  // Resolve photos to inline base64 for Word embedding (Protected View blocks remote URLs)
  let photoHtml = '';
  if (photos.length) {
    const photoCards = [];
    for (let pi = 0; pi < photos.length; pi++) {
      const p = photos[pi];
      const src = photoSrc(p);
      const label = getCleanPhotoLabel(p, pi);
      const dateStr = p.date ? safeFormatDate(p.date) : '';
      if (src) {
        try {
          const b64 = await toBase64(src, 400);
          if (b64) {
            photoCards.push(`
              <div style="display:inline-block;width:45%;margin:2%;border:1px solid #ccc;padding:5px;text-align:center;vertical-align:top;">
                <p style="font-size:9pt;font-weight:bold;margin:5px 0;">${label}</p>
                ${dateStr ? `<p style="font-size:8pt;color:#666;margin:0 0 5px 0;">Captured: ${dateStr}</p>` : ''}
                <img src="${b64}" style="max-width:100%;max-height:180px;display:block;margin:5px auto;" />
              </div>
            `);
            continue;
          }
        } catch { /* skip */ }
      }
      photoCards.push(`<li>${label}${dateStr ? ` — ${dateStr}` : ''}</li>`);
    }
    const imgCards = photoCards.filter(c => c.includes('<img'));
    const listCards = photoCards.filter(c => c.includes('<li'));
    photoHtml = `
      <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">Field Photos (${photos.length})</h2>
      ${imgCards.length ? `<div style="width:100%;">${imgCards.join('')}</div>` : ''}
      ${listCards.length ? `<ul style="font-size:10pt;">${listCards.join('')}</ul>` : ''}
    `;
  }

  const recordLabel = categoryId === 'herbicide' ? 'Weed Identification Record' :
                      categoryId === 'fungicide' ? 'Disease Identification Record' :
                      categoryId === 'pesticide' ? 'Pest Identification Record' :
                      'Target Identification Record';
  const weedIdHtml = (withWeeds && weedPhotos.length) ? `
    <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">${recordLabel}</h2>
    <table style="width:100%;border-collapse:collapse;font-size:10pt;">
      <thead><tr style="background:${primaryHex};color:#fff;">
        <th style="padding:6px 8px;text-align:left;">Species</th>
        <th style="padding:6px 8px;text-align:left;">Common Name</th>
        <th style="padding:6px 8px;text-align:left;">Confidence</th>
      </tr></thead>
      <tbody>
        ${weedPhotos.map(p => {
          const best = p.identifications?.[0];
          return `<tr>
            <td style="border:1px solid #e2e8f0;padding:5px 8px;">${best?.name || 'Unknown Species'}</td>
            <td style="border:1px solid #e2e8f0;padding:5px 8px;">${best?.commonNames?.[0] || '—'}</td>
            <td style="border:1px solid #e2e8f0;padding:5px 8px;">${best?.confidence ? (best.confidence * 100).toFixed(1) + '%' : 'N/A'}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>` : '';

  const allTrials = getBackupTrials();
  const projectTrials = allTrials.filter(t => t.ProjectID && trial.ProjectID && String(t.ProjectID) === String(trial.ProjectID));
  const replicationsCount = Math.max(...projectTrials.map(t => parseInt(t.Replication) || 1), projectTrials.length);

  let docxAnovaHtml = '';
  if (replicationsCount >= 3) {
    const { excludeOutliers = false } = options;
    const primaryField = getPrimaryObservationField(categoryId);
    const trialDesign = trial.TrialDesign || trial.Design || 'RCBD';
    const design = /CRD/i.test(trialDesign) ? 'CRD' : 'RCBD';
    const anova = performANOVA(projectTrials, { metric: primaryField, design, excludeOutliers });

    if (anova && !anova.error) {
      const tukey = performTukeyHSD(projectTrials, { metric: primaryField, anova });
      
      // Group by treatment for desc stats
      const treatments = {};
      projectTrials.forEach(t => {
        const trt = t.FormulationName || 'Untreated Check';
        if (!treatments[trt]) treatments[trt] = [];
        const stEff = validateEfficacy(safeJsonParse(t.EfficacyDataJSON, []));
        if (stEff.length) {
          const lastVal = getObservationPrimaryValue(categoryId, stEff[stEff.length - 1]);
          if (lastVal !== null && lastVal !== undefined && !isNaN(lastVal)) {
            treatments[trt].push(lastVal);
          }
        }
      });

      const descRows = [];
      Object.entries(treatments).forEach(([trt, vals]) => {
        const n = vals.length;
        if (n === 0) return;
        const mean = vals.reduce((a, b) => a + b, 0) / n;
        let sd = 0, se = 0, cv = 0;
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
          cv: cv.toFixed(1) + '%',
          ciRange: `${ci_lower.toFixed(2)}–${ci_upper.toFixed(2)}`,
          n,
          meanVal: mean
        });
      });

      const descHtmlRows = descRows.map(r => `
        <tr>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;"><b>${r.treatment}</b></td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;">${r.meanSE}</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;">${r.sd}</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;">${r.cv}</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;">${r.ciRange}</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;">${r.n}</td>
        </tr>
      `).join('');

      let anovaRows = '';
      if (anova.anovaTable) {
        anovaRows = anova.anovaTable.source.map((src, i) => {
          const pVal = anova.anovaTable.p[i];
          const sig = pVal !== null && pVal !== undefined ? (pVal < 0.01 ? '**' : pVal < 0.05 ? '*' : 'ns') : '';
          return `
            <tr>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;">${src}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;">${anova.anovaTable.df[i] ?? '—'}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;">${anova.anovaTable.ss[i]?.toFixed(2) ?? '—'}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;">${anova.anovaTable.ms[i]?.toFixed(2) ?? '—'}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;">${anova.anovaTable.f[i]?.toFixed(2) ?? '—'}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;">${pVal !== null && pVal !== undefined ? pVal.toFixed(4) : '—'}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;color:${sig === 'ns' ? '#6b7280' : '#b91c1c'};">${sig}</td>
            </tr>
          `;
        }).join('');
      }

      // Experimental Quality and Precision summary table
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

      const qualityHtml = `
        <h3 style="color:${primaryHex};font-size:12pt;margin-top:16px;">Experimental Precision & Quality Certification</h3>
        <table style="width:100%;border-collapse:collapse;font-size:10pt;margin-bottom:12px;">
          <tr>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;width:25%;">Coefficient of Variation (CV%)</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;width:25%;">${cvVal.toFixed(2)}% (${getCvRating(cvVal)})</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;width:25%;">Design Balance Status</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;width:25%;">${balanceStatus}</td>
          </tr>
          <tr>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">Global Standard Error (SEm±)</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;">± ${semVal.toFixed(4)}</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">Layout Configuration</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;">${anova.treatments?.length || 0} Treatments × ${replicationsCount} Replications</td>
          </tr>
          <tr>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">CD / LSD (5% Level)</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;">${cd5Val.toFixed(4)}</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">Outliers Detected</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;">${outlierCount} plot(s)</td>
          </tr>
          <tr>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">CD / LSD (1% Level)</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;">${cd1Val.toFixed(4)}</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">Outliers Handling</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;">${outlierHandling}</td>
          </tr>
        </table>
      `;

      let outlierLogHtml = '';
      if (anova.detectedOutliers && anova.detectedOutliers.length > 0) {
        outlierLogHtml = `
          <h3 style="color:${primaryHex};font-size:11pt;margin-top:12px;">Flagged Outliers Log</h3>
          <ul style="font-size:9.5pt;margin-bottom:12px;">
            ${anova.detectedOutliers.map(out => `<li>Treatment: <b>${out.treatment}</b> | Rep/Block: <b>${out.block}</b> | Observed Value: <b>${out.value}</b> | Residual Z-score: <b>${out.zScore.toFixed(2)}</b> (${outlierHandling})</li>`).join('')}
          </ul>
        `;
      }

      let tukeyHtml = '';
      if (tukey && tukey.groups && anova.pValue < 0.05) {
        const sortedTukeyRows = descRows.map(r => {
          const letter = tukey.groups[r.treatment] || 'a';
          return {
            treatment: r.treatment,
            meanVal: r.meanVal,
            letter: letter
          };
        }).sort((a, b) => b.meanVal - a.meanVal);

        const tukeyRows = sortedTukeyRows.map(r => `
          <tr>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;"><b>${r.treatment}</b></td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;">${r.meanVal.toFixed(2)}</td>
            <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;color:${primaryHex};">${r.letter}</td>
          </tr>
        `).join('');

        tukeyHtml = `
          <h3 style="color:${primaryHex};font-size:12pt;margin-top:16px;">Tukey HSD Multiple Comparisons</h3>
          <table style="width:100%;border-collapse:collapse;font-size:10pt;">
            <thead><tr style="background:${primaryHex};color:#fff;">
              <th style="padding:6px 8px;text-align:left;">Treatment</th>
              <th style="padding:6px 8px;text-align:left;">Mean</th>
              <th style="padding:6px 8px;text-align:left;">Tukey Grouping</th>
            </tr></thead>
            <tbody>${tukeyRows}</tbody>
          </table>
        `;
      }

      // Dunnett's Test vs Control
      let dunnettHtml = '';
      const controlName = Object.keys(anova.treatmentMeans).find(f => 
        f?.toLowerCase().includes('control') || 
        f?.toLowerCase().includes('untreated') ||
        f?.toLowerCase().includes('check') ||
        f?.toLowerCase().includes('utc')
      );
      if (controlName && anova.significant) {
        const dunnett = performDunnettTest(projectTrials, controlName, { metric: primaryField });
        if (dunnett && dunnett.comparisons && !dunnett.error) {
          const dunnettRows = dunnett.comparisons.map(c => `
            <tr>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;"><b>${c.treatment}</b></td>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;">${c.treatmentMean.toFixed(2)}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;">${c.controlMean.toFixed(2)}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;">${c.difference.toFixed(2)}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;">${c.tStatistic.toFixed(2)}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;color:${c.significant ? '#b91c1c' : '#6b7280'};">${c.significant ? 'Significant (*)' : 'ns'}</td>
            </tr>
          `).join('');
          
          dunnettHtml = `
            <h3 style="color:${primaryHex};font-size:12pt;margin-top:16px;">Dunnett's Test vs. Control (${controlName})</h3>
            <table style="width:100%;border-collapse:collapse;font-size:10pt;">
              <thead><tr style="background:${primaryHex};color:#fff;">
                <th style="padding:6px 8px;text-align:left;">Treatment</th>
                <th style="padding:6px 8px;text-align:left;">Mean</th>
                <th style="padding:6px 8px;text-align:left;">Control Mean</th>
                <th style="padding:6px 8px;text-align:left;">Difference</th>
                <th style="padding:6px 8px;text-align:left;">t-Stat</th>
                <th style="padding:6px 8px;text-align:left;">Significance (α=0.05)</th>
              </tr></thead>
              <tbody>${dunnettRows}</tbody>
            </table>
          `;
        }
      }

      docxAnovaHtml = `
        <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">Descriptive Statistics & ANOVA</h2>
        <table style="width:100%;border-collapse:collapse;font-size:10pt;margin-bottom:12px;">
          <thead><tr style="background:${primaryHex};color:#fff;">
            <th style="padding:6px 8px;text-align:left;">Treatment / Formulation</th>
            <th style="padding:6px 8px;text-align:left;">Mean ± SE</th>
            <th style="padding:6px 8px;text-align:left;">SD</th>
            <th style="padding:6px 8px;text-align:left;">CV%</th>
            <th style="padding:6px 8px;text-align:left;">95% Confidence Interval</th>
            <th style="padding:6px 8px;text-align:left;">Replications</th>
          </tr></thead>
          <tbody>${descHtmlRows}</tbody>
        </table>
        
        <h3 style="color:${primaryHex};font-size:12pt;margin-top:16px;">ANOVA Table</h3>
        <table style="width:100%;border-collapse:collapse;font-size:10pt;margin-bottom:12px;">
          <thead><tr style="background:${primaryHex};color:#fff;">
            <th style="padding:6px 8px;text-align:left;">Source of Variation</th>
            <th style="padding:6px 8px;text-align:left;">DF</th>
            <th style="padding:6px 8px;text-align:left;">SS</th>
            <th style="padding:6px 8px;text-align:left;">MS</th>
            <th style="padding:6px 8px;text-align:left;">F-Value</th>
            <th style="padding:6px 8px;text-align:left;">P-Value</th>
            <th style="padding:6px 8px;text-align:left;">Sig.</th>
          </tr></thead>
          <tbody>${anovaRows}</tbody>
        </table>
        ${qualityHtml}
        ${outlierLogHtml}
        ${tukeyHtml}
        ${dunnettHtml}
      `;
    }
  }

  const conclusionHtml = [
    trial.Conclusion ? `<h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">Conclusion</h2><p style="font-size:11pt;line-height:1.7;">${trial.Conclusion}</p>` : '',
    trial.Notes ? `<h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">Notes</h2><p style="font-size:11pt;line-height:1.7;">${trial.Notes}</p>` : '',
  ].join('');

  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"/>
    <style>
      body { font-family: 'Calibri', Arial, sans-serif; color: #1e293b; margin: 40px; }
      h1 { font-size: 22pt; color: ${primaryHex}; margin-bottom: 4px; }
      .badge { display: inline-block; background: ${badgeColor}; color: #fff; padding: 3px 12px; border-radius: 12px; font-size: 11pt; font-weight: bold; margin-top: 6px; }
      p { margin: 4px 0; }
    </style>
  </head><body>
    <h1>${trial.FormulationName || `${repConfig.config.name} Trial Report`}</h1>
    <p style="font-size:11pt;color:#475569;">Investigator: ${trial.InvestigatorName || '—'} &nbsp;|&nbsp; Date: ${trialDate} &nbsp;|&nbsp; Location: ${trial.Location || '—'}</p>
    <span class="badge">${trial.Result || 'Pending'}</span>
    ${isFinalized ? '<span class="badge" style="background:#8b5cf6;margin-left:6px;">Finalized</span>' : ''}

    <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">Trial Details</h2>
    ${metaTableHtml}
    ${weatherHtml}
    ${soilHtml}
    ${efficacyHtml}
    ${wceHtml}
    ${ingredientsHtml}
    ${docxAnovaHtml}
    ${conclusionHtml}
    ${photoHtml}
    ${weedIdHtml}
    <p style="text-align:center;color:#94a3b8;font-size:9pt;margin-top:32px;">Generated ${new Date().toLocaleString()} — ${repConfig.config.name} Trial Manager</p>
  </body></html>`;

  // Build a minimal Word-compatible RTF blob that Word/LibreOffice opens natively
  // We use the MHTML/Word-HTML trick: wrap HTML in a Word-compatible MIME envelope
  const wordHtml = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="UTF-8"/>
  <!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>90</w:Zoom></w:WordDocument></xml><![endif]-->
  <style>
    @page { size: A4; margin: 2.54cm; }
    body { font-family: Calibri, Arial, sans-serif; font-size: 12pt; color: #1e293b; }
    h1 { font-size: 18pt; color: ${primaryHex}; }
    h2 { font-size: 13pt; color: ${primaryHex}; border-bottom: 1pt solid ${primaryHex}; padding-bottom: 3pt; margin-top: 18pt; }
    table { border-collapse: collapse; width: 100%; margin-bottom: 12pt; }
    td, th { border: 1pt solid #cbd5e1; padding: 4pt 7pt; font-size: 10pt; }
    th { background: ${primaryHex}; color: #fff; font-weight: bold; }
    .badge { background: ${badgeColor}; color: #fff; padding: 2pt 8pt; font-size: 10pt; font-weight: bold; }
  </style>
</head>
${html.replace(/<!DOCTYPE html>[\s\S]*?<\/head>/i, '').replace(/<\/html>/i, '')}</html>`;

  dlBlob(
    new Blob([wordHtml], { type: 'application/msword' }),
    `Trial_DOC_${safeName(trial.FormulationName)}_${trial.Date || 'nodate'}.doc`
  );
  toast('Word document downloaded!', 'success');
}

// ─────────────────────────────────────────────────────────────────────────────
//  MASTER REPORTS
// ─────────────────────────────────────────────────────────────────────────────


export async function generateMasterPpt(project, subTrials) {
  toast('Generating Master PowerPoint…', 'info');
  
  const categoryId = project.Category || (subTrials[0]?.Category) || 'herbicide';
  const repConfig = getReportConfig({ Category: categoryId });
  const themeHex = repConfig.config.color?.hex?.replace('#', '') || '0D9488';
  
  const { default: pptxgen } = await import('pptxgenjs');
  const pptx = new pptxgen();
  pptx.layout = 'LAYOUT_16x9';

  // Slide 1: Title
  const s1 = pptx.addSlide();
  s1.background = { color: themeHex };
  s1.addText('MASTER FIELD TRIAL REPORT', { x: 0.5, y: 1.5, w: 9, h: 1.2, fontSize: 34, bold: true, color: 'FFFFFF', align: 'center' });
  s1.addText(project.Name, { x: 0.5, y: 2.7, w: 9, h: 0.7, fontSize: 20, color: 'FFFFFF', align: 'center' });
  s1.addText(`Crop: ${String(project.Crop || '—').replace(/\s+/g, ' ').trim()} | Location: ${project.Location || '—'} | Investigator: ${project.Investigator || '—'}`, { x: 0.5, y: 3.5, w: 9, h: 0.5, fontSize: 13, color: 'E0F2F1', align: 'center' });

  // Slide 2: Sub-Trials List
  const s2 = pptx.addSlide();
  s2.addText('Summary of Sub-Trials / Spots', { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: themeHex });
  const tableRows = [
    [{ text: 'Sub-Trial Spot', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
     { text: 'Formulation', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
     { text: 'Dosage', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
     { text: 'Rep / Plot', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
     { text: 'Result', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } }]
  ];
  subTrials.forEach(st => {
    tableRows.push([
      st.Location || 'Spot Coordinate',
      st.FormulationName || 'Untreated Check',
      st.Dosage || 'N/A',
      `${st.Replication || 'R1'} / ${st.PlotNumber || 'N/A'}`,
      st.Result || 'Pending'
    ]);
  });
  s2.addTable(tableRows, { x: 0.4, y: 1.0, w: 9.2, fontSize: 11, colW: [2.5, 2.5, 1.4, 1.4, 1.4], border: { pt: 0.5, color: 'CBD5E1' } });

  // Slide 3: Efficacy Comparison
  const s3 = pptx.addSlide();
  s3.addText(`${repConfig.primaryMetricLabel} (${repConfig.primaryMetricKey}) Comparison`, { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: themeHex });
  const wceHeader = [
    { text: 'Sub-Trial', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
    { text: repConfig.targetLabel, options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
    { text: `Initial ${repConfig.primaryObsLabel}`, options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
    { text: `Final ${repConfig.primaryObsLabel}`, options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
    { text: `${repConfig.primaryMetricKey} %`, options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } }
  ];
  const wceRows = [wceHeader];
  subTrials.forEach(st => {
    const eff = validateEfficacy(safeJsonParse(st.EfficacyDataJSON, []));
    const wces = calcWCE(eff, categoryId, st);
    wces.forEach(w => {
      const isVigor = (categoryId === 'nutrition' || categoryId === 'biostimulant');
      const obsUnit = isVigor ? '/10' : repConfig.primaryMetricUnit;
      wceRows.push([
        st.FormulationName || 'Untreated Check',
        w.species,
        w.initialCover.toFixed(1) + obsUnit,
        w.finalCover.toFixed(1) + obsUnit,
        w.wce.toFixed(1) + '%'
      ]);
    });
  });
  s3.addTable(wceRows, { x: 0.4, y: 1.0, w: 9.2, fontSize: 11, colW: [2.8, 2.2, 1.4, 1.4, 1.4], border: { pt: 0.5, color: 'CBD5E1' } });

  // Slide 3.5 – ANOVA & Tukey HSD Significance Groups
  const maxN = Math.max(...subTrials.map(st => {
    return subTrials.filter(x => x.FormulationName === st.FormulationName).length;
  }), 0);

  if (maxN >= 3 && subTrials.length >= 2) {
    const trialDesign = project.TrialDesign || project.Design || 'RCBD';
    const design = /CRD/i.test(trialDesign) ? 'CRD' : 'RCBD';
    const primaryField = getPrimaryObservationField(categoryId);
    const anova = performANOVA(subTrials, { metric: primaryField, design });
    
    if (anova && !anova.error) {
      const tukey = performTukeyHSD(subTrials, { metric: primaryField, anova });
      
      const s35 = pptx.addSlide();
      s35.addText(`ANOVA & Tukey HSD Significance Groups`, { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: themeHex });
      
      const tableRows = [
        [{ text: 'Treatment Formulation', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
         { text: `${repConfig.primaryMetricKey} Mean`, options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
         { text: 'Tukey Grouping', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } }]
      ];
      
      const sortedMeans = Object.entries(anova.treatmentMeans)
        .map(([trt, val]) => ({ trt, val, letter: (tukey && tukey.groups) ? (tukey.groups[trt] || 'a') : 'a' }))
        .sort((a, b) => b.val - a.val);

      sortedMeans.forEach(r => {
        tableRows.push([r.trt, r.val.toFixed(2), r.letter]);
      });
      
      s35.addTable(tableRows, { x: 0.4, y: 1.0, w: 5.5, fontSize: 11, border: { pt: 0.5, color: 'CBD5E1' } });
      
      s35.addText(`Interpretation:\nTreatments sharing a letter are not significantly different (alpha = 0.05).\nANOVA p-value: ${anova.pValue.toFixed(4)} (${anova.pValue < 0.05 ? 'Significant Effect' : 'No Significant Difference'})\n\nCoefficient of Variation (CV%): ${anova.cv ? anova.cv.toFixed(2) + '%' : 'N/A'}\nGlobal SEm±: ${anova.semGlobal ? '± ' + anova.semGlobal.toFixed(4) : 'N/A'}\nCD / LSD (5% Level): ${anova.cd5 ? anova.cd5.toFixed(4) : 'N/A'}\nCD / LSD (1% Level): ${anova.cd1 ? anova.cd1.toFixed(4) : 'N/A'}\nOutliers Detected: ${anova.detectedOutliers?.length || 0} plot(s)`, {
        x: 6.2, y: 1.0, w: 3.4, h: 3.8, fontSize: 11, color: '475569', fill: { color: 'F8FAFC' }, border: { pt: 0.5, color: 'E2E8F0' }
      });

      // Tukey Graphical Representation Slide (Bar Chart)
      const chartSlide = pptx.addSlide();
      chartSlide.addText(`Mean Efficacy Chart with Tukey HSD Groupings`, { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: themeHex });
      
      const chartData = [];
      const labels = [];
      const values = [];
      
      Object.entries(anova.treatmentMeans).forEach(([trt, val]) => {
        const letter = (tukey && tukey.groups) ? (tukey.groups[trt] || 'a') : 'a';
        labels.push(`${trt} (${letter})`);
        values.push(parseFloat(val.toFixed(2)));
      });
      
      chartData.push({
        name: repConfig.primaryMetricKey,
        labels: labels,
        values: values
      });
      
      chartSlide.addChart(pptx.ChartType.bar, chartData, {
        x: 0.5, y: 1.0, w: 8.5, h: 5.0,
        showVal: true,
        valFontSize: 11,
        valGridLine: { style: 'none' },
        catAxisLabelColor: '475569',
        catAxisLabelFontSize: 10,
        title: `${repConfig.primaryMetricLabel} per Treatment`,
        titleFontSize: 12,
        chartColors: [themeHex]
      });

      // Dunnett's test vs Control table in PPTX
      const controlName = Object.keys(anova.treatmentMeans).find(f => 
        f?.toLowerCase().includes('control') || 
        f?.toLowerCase().includes('untreated') ||
        f?.toLowerCase().includes('check') ||
        f?.toLowerCase().includes('utc')
      );
      if (controlName && anova.pValue < 0.05) {
        const dunnett = performDunnettTest(subTrials, controlName, { metric: primaryField });
        if (dunnett && dunnett.comparisons && !dunnett.error) {
          const s36 = pptx.addSlide();
          s36.addText(`Dunnett's Test vs. Control (${controlName})`, { x: 0.4, y: 0.2, w: 9, h: 0.7, fontSize: 22, bold: true, color: themeHex });
          
          const dunnettHdr = [
            { text: 'Treatment', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
            { text: 'Treatment Mean', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
            { text: 'Difference', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
            { text: 't-Stat', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } },
            { text: 'Significance', options: { bold: true, color: 'FFFFFF', fill: { color: themeHex } } }
          ];
          const dunRows = [dunnettHdr];
          dunnett.comparisons.forEach(c => {
            dunRows.push([
              c.treatment,
              c.treatmentMean.toFixed(2),
              c.difference.toFixed(2),
              c.tStatistic.toFixed(2),
              c.significant ? 'Significant (*)' : 'ns'
            ]);
          });
          s36.addTable(dunRows, { x: 0.4, y: 1.0, w: 9.2, fontSize: 11, border: { pt: 0.5, color: 'CBD5E1' } });
        }
      }
    }
  }

  // Slide 4: Unified Photos
  const s4 = pptx.addSlide();
  s4.addText('Field Photographs Summary', { x: 0.4, y: 0.2, w: 9, h: 0.6, fontSize: 22, bold: true, color: themeHex });
  const pos = [[0.3, 0.9, 4.2, 3.0], [5.1, 0.9, 4.2, 3.0], [0.3, 4.1, 4.2, 3.0], [5.1, 4.1, 4.2, 3.0]];
  let photoCount = 0;
  for (let i = 0; i < subTrials.length; i++) {
    const st = subTrials[i];
    const photos = safeJsonParse(st.PhotoURLs, []);
    if (photos.length && photoCount < 4) {
      const src = photoSrc(photos[0]);
      if (src) {
        try {
          const imgData = await toBase64(photos[0], 600);
          if (imgData) {
            const [px, py, pw2, ph2] = pos[photoCount];
            s4.addImage({ data: imgData, x: px, y: py, w: pw2, h: ph2 });
            s4.addText(`${st.FormulationName || 'Untreated Check'} - ${getCleanPhotoLabel(photos[0], 0)}`, { x: px, y: py + ph2 + 0.05, w: pw2, h: 0.3, fontSize: 9, color: '475569' });
            photoCount++;
          }
        } catch { /* skip */ }
      }
    }
  }

  await pptx.writeFile({ fileName: `Master_Report_${safeName(project.Name)}.pptx` });
  toast('Master PowerPoint downloaded!', 'success');
}


export async function exportMasterDocx(project, subTrials, options = {}) {
  const { aiSummary = '', analysis = null } = options;
  const categoryId = project.Category || (subTrials[0]?.Category) || 'herbicide';
  const repConfig = getReportConfig({ Category: categoryId });
  const primaryHex = repConfig.config.color?.hex || '#0d9488';

  const analysisHtml = analysis && analysis.anova ? (() => {
    const anova = analysis.anova;
    
    // ANOVA table rows
    let anovaRows = '';
    if (anova.anovaTable) {
      anovaRows = anova.anovaTable.source.map((src, i) => {
        const dfVal = anova.anovaTable.df[i] ?? '—';
        const ssVal = anova.anovaTable.ss[i]?.toFixed(2) ?? '—';
        const msVal = anova.anovaTable.ms[i]?.toFixed(2) ?? '—';
        const fVal = anova.anovaTable.f[i]?.toFixed(2) ?? '—';
        const pVal = anova.anovaTable.p[i] !== null && anova.anovaTable.p[i] !== undefined ? anova.anovaTable.p[i].toFixed(4) : '—';
        const sig = anova.anovaTable.p[i] !== null && anova.anovaTable.p[i] !== undefined ? (anova.anovaTable.p[i] < 0.01 ? '**' : anova.anovaTable.p[i] < 0.05 ? '*' : 'ns') : '';
        return `
          <tr>
            <td>${src}</td>
            <td>${dfVal}</td>
            <td>${ssVal}</td>
            <td>${msVal}</td>
            <td>${fVal}</td>
            <td>${pVal}</td>
            <td style="font-weight:bold;color:${sig === 'ns' ? '#6b7280' : '#b91c1c'};">${sig}</td>
          </tr>
        `;
      }).join('');
    }

    // Tukey post-hoc table rows (sorted descending by mean)
    let postHocHtml = '';
    if (analysis.postHoc?.groups) {
      const sortedTukey = Object.entries(anova.treatmentMeans || {})
        .map(([trt, val]) => ({
          trt,
          val,
          letter: analysis.postHoc.groups[trt] || 'a'
        }))
        .sort((a, b) => b.val - a.val);

      const tukeyRows = sortedTukey.map(r => `
        <tr>
          <td><b>${r.trt}</b></td>
          <td>${r.val.toFixed(2)}</td>
          <td style="font-weight:bold;color:${primaryHex};">${r.letter}</td>
        </tr>
      `).join('');

      postHocHtml = `
        <h3>Tukey HSD Multiple Comparisons (Letter Grouping)</h3>
        <table style="width:100%;border-collapse:collapse;margin-bottom:12pt;font-size:9pt;">
          <thead>
            <tr style="background:${primaryHex};color:#fff;">
              <th style="padding:4pt;text-align:left;">Treatment</th>
              <th style="padding:4pt;text-align:left;">Mean Efficacy</th>
              <th style="padding:4pt;text-align:left;">Tukey Significance Letter</th>
            </tr>
          </thead>
          <tbody>${tukeyRows}</tbody>
        </table>
      `;
    }

    // Dunnett's test table rows
    let dunnettHtml = '';
    const controlName = Object.keys(anova.treatmentMeans || {}).find(f => 
      f?.toLowerCase().includes('control') || 
      f?.toLowerCase().includes('untreated') ||
      f?.toLowerCase().includes('check') ||
      f?.toLowerCase().includes('utc')
    );
    if (controlName && anova.significant) {
      const primaryField = getPrimaryObservationField(categoryId);
      const dunnett = performDunnettTest(subTrials, controlName, { metric: primaryField });
      if (dunnett && dunnett.comparisons && !dunnett.error) {
        const dunnettRows = dunnett.comparisons.map(c => `
          <tr>
            <td><b>${c.treatment}</b></td>
            <td>${c.treatmentMean.toFixed(2)}</td>
            <td>${c.controlMean.toFixed(2)}</td>
            <td>${c.difference.toFixed(2)}</td>
            <td>${c.tStatistic.toFixed(2)}</td>
            <td style="font-weight:bold;color:${c.significant ? '#b91c1c' : '#6b7280'};">${c.significant ? 'Significant (*)' : 'ns'}</td>
          </tr>
        `).join('');
        
        dunnettHtml = `
          <h3>Dunnett's Test vs. Control (${controlName})</h3>
          <table style="width:100%;border-collapse:collapse;margin-bottom:12pt;font-size:9pt;">
            <thead>
              <tr style="background:${primaryHex};color:#fff;">
                <th style="padding:4pt;text-align:left;">Treatment</th>
                <th style="padding:4pt;text-align:left;">Mean</th>
                <th style="padding:4pt;text-align:left;">Control Mean</th>
                <th style="padding:4pt;text-align:left;">Difference</th>
                <th style="padding:4pt;text-align:left;">t-Stat</th>
                <th style="padding:4pt;text-align:left;">Significance (α=0.05)</th>
              </tr>
            </thead>
            <tbody>${dunnettRows}</tbody>
          </table>
        `;
      }
    }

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
    const outlierHandling = anova.detectedOutliers ? 'Flagged/Kept' : 'None';

    const qualityHtml = `
      <h3>Experimental Precision & Quality Certification</h3>
      <table style="width:100%;border-collapse:collapse;margin-bottom:12pt;font-size:9pt;">
        <tr>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;width:25%;">Coefficient of Variation (CV%)</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;width:25%;">${cvVal.toFixed(2)}% (${getCvRating(cvVal)})</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;width:25%;">Design Balance Status</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;width:25%;">${balanceStatus}</td>
        </tr>
        <tr>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">Global Standard Error (SEm±)</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;">± ${semVal.toFixed(4)}</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">Layout Configuration</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;">${anova.treatments?.length || 0} Treatments × ${Math.max(1, Math.round(subTrials.length / (anova.treatments?.length || 1)))} Reps</td>
        </tr>
        <tr>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">CD / LSD (5% Level)</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;">${cd5Val.toFixed(4)}</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">Outliers Detected</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;">${outlierCount} plot(s)</td>
        </tr>
        <tr>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">CD / LSD (1% Level)</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;">${cd1Val.toFixed(4)}</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;font-weight:bold;background:#f8fafc;">Outliers Status</td>
          <td style="border:1px solid #cbd5e1;padding:5px 8px;">${outlierHandling}</td>
        </tr>
      </table>
    `;

    let outlierLogHtml = '';
    if (anova.detectedOutliers && anova.detectedOutliers.length > 0) {
      outlierLogHtml = `
        <h3 style="font-size:12px;color:#475569;margin-top:12px;margin-bottom:6px;">Flagged Outliers Log</h3>
        <ul style="font-size:9.5pt;margin-bottom:12px;">
          ${anova.detectedOutliers.map(out => `<li>Treatment: <b>${out.treatment}</b> | Rep/Block: <b>${out.block}</b> | Observed Value: <b>${out.value}</b> | Residual Z-score: <b>${out.zScore.toFixed(2)}</b></li>`).join('')}
        </ul>
      `;
    }

    return `
      <h2>Statistical Analysis Summary</h2>
      <p><strong>Analysis method:</strong> ${analysis.analysisMethod || 'ANOVA'}</p>
      <p><strong>Design:</strong> ${analysis.design || (anova.design || 'RCBD')}</p>
      <p><strong>ANOVA result:</strong> F = ${anova.fStatistic?.toFixed(2) || 'N/A'}, p = ${anova.pValue?.toFixed(4) || 'N/A'} (${anova.significant ? 'significant' : 'not significant'})</p>
      ${analysis.balanceWarning ? `<p style="color:#9a3412"><b>Warning:</b> ${analysis.balanceWarning}</p>` : ''}
      ${analysis.missingFinalWarning ? `<p style="color:#9a3412"><b>Note:</b> ${analysis.missingFinalWarning}</p>` : ''}
      
      <h3>ANOVA Table</h3>
      <table style="width:100%;border-collapse:collapse;margin-bottom:12pt;font-size:9pt;">
        <thead>
          <tr style="background:${primaryHex};color:#fff;">
            <th style="padding:4pt;text-align:left;">Source of Variation</th>
            <th style="padding:4pt;text-align:left;">DF</th>
            <th style="padding:4pt;text-align:left;">SS</th>
            <th style="padding:4pt;text-align:left;">MS</th>
            <th style="padding:4pt;text-align:left;">F-Value</th>
            <th style="padding:4pt;text-align:left;">P-Value</th>
            <th style="padding:4pt;text-align:left;">Sig.</th>
          </tr>
        </thead>
        <tbody>${anovaRows}</tbody>
      </table>
      ${qualityHtml}
      ${outlierLogHtml}
      ${postHocHtml}
      ${dunnettHtml}
    `;
  })() : '';

  const aiSummaryHtml = aiSummary ? `
    <h2>AI Narrative Summary</h2>
    <div style="background:#f8fafc;border:1pt solid #cbd5e1;padding:8pt;margin-bottom:12pt;white-space:pre-wrap;line-height:1.4;">${aiSummary.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>
  ` : '';

  const hasSoilInAnySubTrialWord = subTrials.some(st => {
    const stFields = getAllTrialDataFields(st, { projects: [project] });
    const s = formatSoilProfile(stFields.soil);
    return s && s !== '—';
  });

  const subTrialRowsHtml = subTrials.map(st => {
    const eff = validateEfficacy(safeJsonParse(st.EfficacyDataJSON, []));
    const wces = calcWCE(eff, categoryId, st);
    const wceList = wces.map(w => `${w.species}: ${w.wce.toFixed(0)}%`).join(', ') || 'N/A';
    const stFields = getAllTrialDataFields(st, { projects: [project] });

    return `<tr>
      <td style="border:1pt solid #cbd5e1;padding:4pt;"><b>${st.FormulationName || 'Untreated Check'}</b></td>
      <td style="border:1pt solid #cbd5e1;padding:4pt;">${st.Dosage || 'N/A'}</td>
      <td style="border:1pt solid #cbd5e1;padding:4pt;">${st.Replication || 'R1'}</td>
      <td style="border:1pt solid #cbd5e1;padding:4pt;">${st.Location || 'N/A'}</td>
      <td style="border:1pt solid #cbd5e1;padding:4pt;">${stFields.crop}</td>
      <td style="border:1pt solid #cbd5e1;padding:4pt;">${stFields.yieldValue}</td>
      <td style="border:1pt solid #cbd5e1;padding:4pt;">${stFields.applicationTiming} / ${stFields.cropStage}</td>
      ${hasSoilInAnySubTrialWord ? `<td style="border:1pt solid #cbd5e1;padding:4pt;">${formatSoilProfile(stFields.soil)}</td>` : ''}
      <td style="border:1pt solid #cbd5e1;padding:4pt;">${st.Result || 'Pending'}</td>
      <td style="border:1pt solid #cbd5e1;padding:4pt;">${wceList}</td>
    </tr>`;
  }).join('');

  // Resolve all sub-trial photos to inline base64 with safe date formatting
  const photoLogParts = [];
  for (const st of subTrials) {
    const stPhotos = safeJsonParse(st.PhotoURLs, []);
    if (!stPhotos.length) continue;
    const imgCards = [];
    for (let idx = 0; idx < stPhotos.length; idx++) {
      const p = stPhotos[idx];
      const label = `[${st.FormulationName || 'Untreated Check'}] ${getCleanPhotoLabel(p, idx)}`;
      const dateStr = p.date ? safeFormatDate(p.date) : '';
      const rawSrc = photoSrc(p);
      if (!rawSrc) continue;
      let resolvedSrc = rawSrc;
      try {
        const b64 = await toBase64(rawSrc, 400);
        if (b64) resolvedSrc = b64;
      } catch { /* use original */ }
      imgCards.push(`
        <div style="display:inline-block;width:45%;margin:2%;border:1px solid #ccc;padding:5px;text-align:center;vertical-align:top;">
          <p style="font-size:9pt;font-weight:bold;margin:5px 0;">${label}</p>
          ${dateStr ? `<p style="font-size:8pt;color:#666;margin:0 0 5px 0;">Captured: ${dateStr}</p>` : ''}
          <img src="${resolvedSrc}" style="max-width:100%;max-height:180px;display:block;margin:5px auto;" />
        </div>
      `);
    }
    if (imgCards.length) {
      photoLogParts.push(`<h3>Photos for ${st.FormulationName || 'Untreated Check'} (${stPhotos.length})</h3><div style="width:100%;">${imgCards.join('')}</div>`);
    }
  }
  const photoLogHtml = photoLogParts.join('');

  const photoSection = photoLogHtml ? `<h2>Photographic Log</h2>${photoLogHtml}` : '';

  // Project Agronomic Inputs & Crop Management HTML
  const masterAppsWord = [];
  const pAppsWord = safeJsonParse(project.ApplicationLogJSON || project.AgronomicInputsJSON, []);
  if (Array.isArray(pAppsWord)) {
    pAppsWord.forEach((a, idx) => masterAppsWord.push({ ...a, plot: 'All Plots', code: a.code || `App ${idx + 1}` }));
  }
  subTrials.forEach(st => {
    const stApps = safeJsonParse(st.ApplicationLogJSON || st.agronomicInputsJSON, []);
    stApps.forEach((a, idx) => masterAppsWord.push({ ...a, plot: st.PlotNumber ? `Plot ${st.PlotNumber}` : (st.FormulationName || 'Plot'), code: a.code || `App ${idx + 1}` }));
  });

  let agronomicInputsHtml = '';
  if (masterAppsWord.length > 0) {
    agronomicInputsHtml = `
      <h2>Agronomic Management & Trial Inputs Log</h2>
      <table>
        <thead>
          <tr>
            <th>App #</th>
            <th>Date</th>
            <th>Type</th>
            <th>Product / Formulation</th>
            <th>Active Ingredient</th>
            <th>Dosage & Unit</th>
            <th>Method</th>
            <th>Crop Stage</th>
            <th>Target / Purpose</th>
            <th>Scope</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          ${masterAppsWord.map(a => `
            <tr>
              <td><b>${a.code || '—'}</b></td>
              <td>${a.date ? String(a.date).split('T')[0] : '—'}</td>
              <td>${(a.inputType || 'Input').toUpperCase()}</td>
              <td>${a.productName || '—'}</td>
              <td>${a.activeIngredient || '—'}</td>
              <td>${[a.dosage, a.dosageUnit].filter(Boolean).join(' ') || '—'}</td>
              <td>${a.method || 'Foliar Spray'}</td>
              <td>${a.cropStage || '—'}</td>
              <td>${a.targetPurpose || '—'}</td>
              <td>${a.plot || 'All Plots'}</td>
              <td>${a.notes || '—'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  // Multi-Harvest Pickings HTML
  const masterPickingsWord = [];
  subTrials.forEach(st => {
    const hData = safeJsonParse(st.HarvestDataJSON, {});
    let pList = Array.isArray(hData.pickings) ? hData.pickings : [];
    if (pList.length === 0 && (hData.actualMarketableWeight || hData.actualFruitCount || st.YieldValue)) {
      pList = [{
        pickingNumber: 1,
        harvestDate: hData.harvestDate || st.Date || '',
        actualMarketableWeight: hData.actualMarketableWeight || st.YieldValue || '',
        actualUnmarketableWeight: hData.actualUnmarketableWeight || '',
        actualFruitCount: hData.actualFruitCount || '',
        yieldUnit: st.YieldUnit || 'kg/plot',
        notes: hData.notes || '',
      }];
    }
    pList.forEach(p => {
      masterPickingsWord.push({
        ...p,
        treatment: st.FormulationName || 'Treated',
        plot: st.PlotNumber || '',
        rep: st.Replication || 'R1',
        unit: p.yieldUnit || st.YieldUnit || 'kg/plot',
      });
    });
  });

  let harvestLogHtml = '';
  if (masterPickingsWord.length > 0) {
    harvestLogHtml = `
      <h2>Sequential Harvest Pickings & Yield Log</h2>
      <table>
        <thead>
          <tr>
            <th>Pick #</th>
            <th>Harvest Date</th>
            <th>Treatment</th>
            <th>Rep</th>
            <th>Plot</th>
            <th>Marketable Yield</th>
            <th>Unmarketable Yield</th>
            <th>Total Yield</th>
            <th>Market %</th>
            <th>Count</th>
            <th>Quality Notes</th>
          </tr>
        </thead>
        <tbody>
          ${masterPickingsWord.map(p => {
            const m = p.actualMarketableWeight ?? p.marketableWeight ?? '—';
            const u = p.actualUnmarketableWeight ?? p.unmarketableWeight ?? '—';
            const mNum = parseFloat(m);
            const uNum = parseFloat(u);
            const hasWeight = !isNaN(mNum) || !isNaN(uNum);
            const totVal = (isNaN(mNum) ? 0 : mNum) + (isNaN(uNum) ? 0 : uNum);
            const tot = hasWeight && totVal > 0 ? totVal : '—';
            const mRatio = totVal > 0 && !isNaN(mNum) ? `${((mNum / totVal) * 100).toFixed(1)}%` : (p.marketableRatio || '—');
            return `
              <tr>
                <td><b>P#${p.pickingNumber ?? 1}</b></td>
                <td>${p.harvestDate ? String(p.harvestDate).split('T')[0] : '—'}</td>
                <td>${p.treatment || '—'}</td>
                <td>${p.rep || '—'}</td>
                <td>${p.plot || '—'}</td>
                <td>${m !== '—' ? `${m} ${p.unit}` : '—'}</td>
                <td>${u !== '—' ? `${u} ${p.unit}` : '—'}</td>
                <td>${tot !== '—' ? `${tot} ${p.unit}` : '—'}</td>
                <td>${mRatio}</td>
                <td>${String(p.actualFruitCount ?? p.fruitCount ?? '—')}</td>
                <td>${[p.cullReason, p.notes].filter(Boolean).join(' | ') || '—'}</td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;
  }

  const wordHtml = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="UTF-8"/>
  <style>
    @page { size: A4; margin: 2.54cm; }
    body { font-family: Calibri, Arial, sans-serif; font-size: 12pt; color: #1e293b; }
    h1 { font-size: 18pt; color: ${primaryHex}; }
    h2 { font-size: 13pt; color: ${primaryHex}; border-bottom: 1pt solid ${primaryHex}; padding-bottom: 3pt; margin-top: 18pt; }
    table { border-collapse: collapse; width: 100%; margin-bottom: 12pt; font-size: 9pt; }
    td, th { border: 1pt solid #cbd5e1; padding: 4pt 7pt; }
    th { background: ${primaryHex}; color: #fff; font-weight: bold; }
  </style>
</head>
<body>
  <h1>Master Study Report: ${project.Name}</h1>
  <p style="font-size:11pt;color:#475569;">Crop: ${String(project.Crop || 'N/A').replace(/\s+/g, ' ').trim()} | Location: ${project.Location || 'N/A'} | Investigator: ${project.Investigator || 'N/A'}</p>

  <h2>Sub-Trials Overview</h2>
  <table>
    <thead>
      <tr>
        <th style="background:${primaryHex};color:#fff;">Sub-Trial Spot</th>
        <th style="background:${primaryHex};color:#fff;">Dosage</th>
        <th style="background:${primaryHex};color:#fff;">Rep</th>
        <th style="background:${primaryHex};color:#fff;">Location</th>
        <th style="background:${primaryHex};color:#fff;">Crop</th>
        <th style="background:${primaryHex};color:#fff;">Yield</th>
        <th style="background:${primaryHex};color:#fff;">Timing / Stage</th>
        ${hasSoilInAnySubTrialWord ? `<th style="background:${primaryHex};color:#fff;">Soil Profile</th>` : ''}
        <th style="background:${primaryHex};color:#fff;">Result</th>
        <th style="background:${primaryHex};color:#fff;">${repConfig.primaryMetricLabel} (${repConfig.primaryMetricKey})</th>
      </tr>
    </thead>
    <tbody>
      ${subTrialRowsHtml}
    </tbody>
  </table>
  ${agronomicInputsHtml}
  ${harvestLogHtml}
  ${aiSummaryHtml}
  ${analysisHtml}
  ${photoSection}
</body></html>`;

  dlBlob(new Blob([wordHtml], { type: 'application/msword' }), `Master_Report_${safeName(project.Name)}.doc`);
  toast('Master Word Document downloaded!', 'success');
}


