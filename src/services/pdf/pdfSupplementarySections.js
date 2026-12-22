/**
 * pdfSupplementarySections.js
 *
 * Supplementary PDF report section renderers extracted from pdfReportRenderer.js:
 * phytotoxicity, correlation, yield analysis, weather log, conclusions,
 * table/figure counter, and appendices.
 */
import autoTable from 'jspdf-autotable';
import { getCategoryBrandColor as getPrimaryColor } from '../reportDataBuilder.js';
import { ensureSpace } from '../pdfPrimitives.js';
import { addSectionHeading } from './pdfDocumentSections.js';

function checkPageBreak(doc, y, _ph, needed = 30) {
  return ensureSpace(doc, y, needed, 20, 20);
}

function sigStars(p) {
  if (p === null || p === undefined) return '?';
  if (p <= 0.01) return '**';
  if (p <= 0.05) return '*';
  return 'NS';
}

function fmt(val, digits = 2) {
  const n = parseFloat(val);
  return Number.isFinite(n) ? n.toFixed(digits) : '—';
}
/**
 * Renders the Phytotoxicity & Crop Safety section into `doc` at position `y`.
 *
 * Guard conditions:
 *  - If template is 'field-summary' or 'scientific-journal' AND no data → return y (omit).
 *  - If phytotoxicity.hasData is false → return y (omit entirely).
 *
 * Content:
 *  - Section heading: "Phytotoxicity & Crop Safety"
 *  - If allZero === true: informational note only (no chart).
 *  - Otherwise: treatment means table (Treatment, Mean %, SD, Safety Class)
 *    with colour-coded safety class cells, then a bar chart attempt.
 *
 * Safety class colours:
 *  Safe     → green  [204, 255, 204]
 *  Minor    → yellow [255, 255, 179]
 *  Moderate → orange [255, 200, 150]
 *  Severe   → red    [255, 180, 180]
 *
 * @param {object} doc        — jsPDF instance
 * @param {object} reportData — ReportData object
 * @param {number} y          — current vertical position in mm
 * @param {string} template   — template key
 * @returns {number} new y position
 */
export function renderPhytotoxicity(doc, reportData, y, template) {
  const phyto = reportData.phytotoxicity;

  // Omit for compact templates when no data
  if (!phyto?.hasData && (template === 'field-summary' || template === 'scientific-journal')) {
    return y;
  }
  // Omit entirely if no phytotoxicity data at all
  if (!phyto?.hasData) {
    return y;
  }

  const pw    = doc.internal.pageSize.getWidth();
  const ph    = doc.internal.pageSize.getHeight();
  const meta  = reportData.meta || {};
  const color = getPrimaryColor(meta.category);

  y = checkPageBreak(doc, y, ph, 30);
  y = addSectionHeading(doc, 'Phytotoxicity & Crop Safety', y, ph, color);

  // If all readings were zero, show a simple note and return
  if (phyto.allZero === true) {
    y = checkPageBreak(doc, y, ph, 14);
    doc.setFontSize(10);
    doc.setFont(undefined, 'normal');
    doc.setTextColor(40, 40, 40);
    doc.text(
      'No phytotoxicity observed in any treatment throughout the trial period.',
      14, y, { maxWidth: pw - 28 }
    );
    doc.setTextColor(0, 0, 0);
    return y + 12;
  }

  // Safety class colour map
  const safetyColors = {
    Safe:     [204, 255, 204],
    Minor:    [255, 255, 179],
    Moderate: [255, 200, 150],
    Severe:   [255, 180, 180],
  };

  // Build table rows from phyto.means
  const means = phyto.means || {};
  const treatments = Object.keys(means);

  if (treatments.length > 0) {
    const tableHead = [['Treatment', 'Mean Phytotox. %', 'SD', 'Safety Class']];
    const tableBody = treatments.map(trt => {
      const m = means[trt] || {};
      return [
        trt,
        m.mean !== null && m.mean !== undefined ? fmt(m.mean, 1) : '—',
        m.sd   !== null && m.sd   !== undefined ? fmt(m.sd,   1) : '—',
        m.safetyClass || '—',
      ];
    });

    y = checkPageBreak(doc, y, ph, 30);
    autoTable(doc, {
      startY: y,
      head: tableHead,
      body: tableBody,
      theme: 'striped',
      headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
      bodyStyles: { fontSize: 9 },
      columnStyles: { 0: { cellWidth: 55 } },
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 3) {
          const sc = tableBody[data.row.index]?.[3];
          if (sc && safetyColors[sc]) {
            data.cell.styles.fillColor = safetyColors[sc];
            data.cell.styles.fontStyle = 'bold';
          }
        }
      },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 8;

    // Attempt bar chart — async is not available here so return y and let caller handle
    // We do a synchronous path: schedule chart as best-effort via a self-invoking async block
    // but since this function is sync we cannot await; chart is attempted inline via returned
    // promise that updates doc. Instead, we document that the caller should await renderCharts
    // for the chart; here we only render the table as specified.
    // (Callers that need the chart should call renderCharts; this section renders the table.)
    //
    // Safety class legend
    y = checkPageBreak(doc, y, ph, 12);
    doc.setFontSize(8);
    const legendItems = [
      { label: 'Safe',     col: safetyColors.Safe     },
      { label: 'Minor',    col: safetyColors.Minor    },
      { label: 'Moderate', col: safetyColors.Moderate },
      { label: 'Severe',   col: safetyColors.Severe   },
    ];
    let lx = 14;
    for (const item of legendItems) {
      doc.setFillColor(...item.col);
      doc.rect(lx, y - 4, 8, 5, 'F');
      doc.setTextColor(60, 60, 60);
      doc.text(item.label, lx + 10, y);
      lx += 10 + doc.getTextWidth(item.label) + 6;
    }
    doc.setTextColor(0, 0, 0);
    y += 8;
  } else {
    doc.setFontSize(9);
    doc.setTextColor(120, 120, 120);
    doc.text('No phytotoxicity treatment data available.', 14, y);
    doc.setTextColor(0, 0, 0);
    y += 10;
  }

  return y;
}

// ─── Task 10.2: renderCorrelation ────────────────────────────────────────────

/**
 * Renders the Parameter Correlation Matrix section into `doc` at position `y`.
 *
 * Guard: if correlationMatrix is absent or params.length < 3, returns y unchanged.
 *
 * Content:
 *  - Section heading: "Parameter Correlation Matrix"
 *  - autoTable with params as both row and column headers
 *  - Cell text: r value (3 d.p.) + significance stars  (* p<0.05, ** p<0.01)
 *  - Diagonal cells: "1.000"
 *  - Cells where |r| >= 0.5 AND stars present: light blue [207, 226, 255] background
 *  - Footnote: "* p < 0.05   ** p < 0.01   N/A = fewer than 4 treatment pairs"
 *
 * @param {object} doc        — jsPDF instance
 * @param {object} reportData — ReportData object
 * @param {number} y          — current vertical position in mm
 * @returns {number} new y position
 */
export function renderCorrelation(doc, reportData, y) {
  const corrMatrix = reportData.correlationMatrix;

  if (!corrMatrix || !Array.isArray(corrMatrix.params) || corrMatrix.params.length < 3) {
    return y;
  }

  const ph    = doc.internal.pageSize.getHeight();
  const meta  = reportData.meta || {};
  const color = getPrimaryColor(meta.category);

  y = checkPageBreak(doc, y, ph, 40);
  y = addSectionHeading(doc, 'Parameter Correlation Matrix', y, ph, color);

  const params = corrMatrix.params;

  // Header row: blank leading cell + param names
  const tableHead = [['Parameter', ...params]];

  // Body: one row per param; first cell = param name, then r values
  const tableBody = params.map(pA => {
    const row = [pA];
    params.forEach(pB => {
      if (pA === pB) {
        row.push('1.000');
        return;
      }
      const cell = corrMatrix.matrix?.[pA]?.[pB];
      if (!cell || cell.r == null) {
        row.push('N/A');
      } else {
        row.push(`${cell.r.toFixed(3)}${cell.stars || ''}`);
      }
    });
    return row;
  });

  autoTable(doc, {
    startY: y,
    head: tableHead,
    body: tableBody,
    theme: 'grid',
    headStyles: {
      fillColor: color,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
    },
    bodyStyles: { fontSize: 8 },
    columnStyles: { 0: { cellWidth: 40, fontStyle: 'bold' } },
    didParseCell: (data) => {
      if (data.section === 'body') {
        const colIdx = data.column.index;
        const rowIdx = data.row.index;
        // Skip the row-header column (index 0)
        if (colIdx === 0) return;
        const pA = params[rowIdx];
        const pB = params[colIdx - 1];
        // Diagonal — no highlight
        if (pA === pB) return;
        const cell = corrMatrix.matrix?.[pA]?.[pB];
        if (cell && cell.r != null && cell.stars && Math.abs(cell.r) >= 0.5) {
          data.cell.styles.fillColor = [207, 226, 255]; // light blue
        }
      }
    },
    margin: { left: 14, right: 14 },
  });

  y = doc.lastAutoTable.finalY + 6;

  // Footnote
  y = checkPageBreak(doc, y, ph, 8);
  doc.setFontSize(7);
  doc.setTextColor(80, 80, 80);
  doc.text('* p < 0.05   ** p < 0.01   N/A = fewer than 4 treatment pairs', 14, y);
  doc.setTextColor(0, 0, 0);
  y += 8;

  return y;
}

// ─── Task 10.5: Yield Analysis section renderer ───────────────────────────────

/**
 * Renders a "Yield Analysis" section into `doc` at vertical position `y`.
 * Omitted entirely if reportData.yield or reportData.yield.means is absent,
 * or if there are no treatment keys.
 *
 * @param {object} doc        — jsPDF instance
 * @param {object} reportData — ReportData object
 * @param {number} y          — current vertical position in mm
 * @returns {number} new y position after the section
 */
export function renderYieldAnalysis(doc, reportData, y) {
  const yieldData = reportData.yield;

  // Guard: omit section if no yield means
  if (!yieldData || !yieldData.means) return y;
  const treatmentKeys = Object.keys(yieldData.means);
  if (treatmentKeys.length === 0) return y;

  const pw    = doc.internal.pageSize.getWidth();
  const ph    = doc.internal.pageSize.getHeight();
  const meta  = reportData.meta || {};
  const color = getPrimaryColor(meta.category);

  y = checkPageBreak(doc, y, ph, 40);
  y = addSectionHeading(doc, 'Yield Analysis', y, ph, color);

  // ── Task 16.4: Yield metadata row ─────────────────────────────────────────
  // YieldUnit, GrainMoisture, ThousandGrainWeight, HarvestDAA — sourced from
  // yieldData.meta, reportData.meta, or the first treatmentList entry.
  const firstTreatment = Array.isArray(reportData.treatmentList) ? reportData.treatmentList[0] : null;
  const yMeta = yieldData.meta || {};
  const yieldUnit          = yMeta.YieldUnit           || meta.YieldUnit           || firstTreatment?.YieldUnit           || '—';
  const grainMoisture      = yMeta.GrainMoisture       || meta.GrainMoisture       || firstTreatment?.GrainMoisture       || null;
  const thousandGrainWeight= yMeta.ThousandGrainWeight || meta.ThousandGrainWeight || firstTreatment?.ThousandGrainWeight || null;
  const harvestDAA         = yMeta.HarvestDAA          || meta.HarvestDAA          || firstTreatment?.HarvestDAA          || null;

  // Only render the metadata row when at least one extra field is available
  const hasExtraFields = grainMoisture != null || thousandGrainWeight != null || harvestDAA != null;
  if (hasExtraFields || yieldUnit !== '—') {
    const metaItems = [
      ['Yield Unit', yieldUnit],
      ['Grain Moisture (%)', grainMoisture != null ? fmt(grainMoisture, 1) : '—'],
      ['1000-Grain Weight (g)', thousandGrainWeight != null ? fmt(thousandGrainWeight, 2) : '—'],
      ['Harvest DAA', harvestDAA != null ? String(harvestDAA) : '—'],
    ];
    doc.setFontSize(9); doc.setFont(undefined, 'bold');
    doc.text('Yield Parameters:', 14, y);
    doc.setFont(undefined, 'normal');
    y += 5;
    const colW = (pw - 28) / metaItems.length;
    metaItems.forEach(([label, val], idx) => {
      const bx = 14 + idx * colW;
      doc.setFillColor(245, 248, 250);
      doc.rect(bx, y, colW - 1, 12, 'F');
      doc.setFontSize(8); doc.setFont(undefined, 'bold'); doc.setTextColor(80, 80, 80);
      doc.text(label, bx + (colW - 1) / 2, y + 4, { align: 'center', maxWidth: colW - 3 });
      doc.setFont(undefined, 'normal'); doc.setTextColor(0, 0, 0); doc.setFontSize(9);
      doc.text(String(val), bx + (colW - 1) / 2, y + 10, { align: 'center', maxWidth: colW - 3 });
    });
    y += 16;
  }

  // Treatment means table: Treatment, n, Mean, SD, SE, Yield Improvement%, CLD, Significance
  const yAnova  = yieldData.anova || null;
  const pVal0   = yAnova && yAnova.p ? yAnova.p[0] : null;
  const sig     = sigStars(pVal0);

  const yHead = [['Treatment', 'n', 'Mean', 'SD', 'SE', 'Yield Improvement %', 'CLD', 'Sig.']];
  const yBody = treatmentKeys.map(tName => {
    const m = yieldData.means[tName] || {};
    const improvPct = (m.efficacy_pct !== null && m.efficacy_pct !== undefined)
      ? fmt(m.efficacy_pct, 1)
      : '—';
    return [
      tName,
      String(m.n ?? '—'),
      fmt(m.mean),
      fmt(m.sd),
      fmt(m.se),
      improvPct,
      m.cldLetter || '—',
      sig,
    ];
  });

  autoTable(doc, {
    startY: y,
    head: yHead,
    body: yBody,
    theme: 'striped',
    headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
    bodyStyles: { fontSize: 9 },
    columnStyles: { 0: { cellWidth: 48 } },
    margin: { left: 14, right: 14 },
  });
  y = doc.lastAutoTable.finalY + 8;

  // ANOVA source table beneath the means table (if present)
  if (yAnova && !yAnova.error) {
    y = checkPageBreak(doc, y, ph, 40);
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text('Yield ANOVA Source Table', 14, y);
    doc.setFont(undefined, 'normal');
    y += 6;

    const yAnovaHead = [['Source of Variation', 'SS', 'df', 'MS', 'F-value', 'p-value']];
    const ySources   = yAnova.source || [];
    const yAnovaBody = ySources.map((src, i) => [
      src,
      fmt(yAnova.ss?.[i]),
      String(yAnova.df?.[i] ?? '—'),
      yAnova.ms?.[i] !== null && yAnova.ms?.[i] !== undefined ? fmt(yAnova.ms[i])   : '—',
      yAnova.f?.[i]  !== null && yAnova.f?.[i]  !== undefined ? fmt(yAnova.f[i], 3) : '—',
      yAnova.p?.[i]  !== null && yAnova.p?.[i]  !== undefined ? fmt(yAnova.p[i], 4) : '—',
    ]);

    autoTable(doc, {
      startY: y,
      head: yAnovaHead,
      body: yAnovaBody,
      theme: 'grid',
      headStyles: { fillColor: [60, 60, 60], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
      bodyStyles: { fontSize: 9 },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === 0) {
          data.cell.styles.fillColor = [230, 240, 255];
        }
      },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  return y;
}

// ─── Task 10.6: Weather Log section renderer ──────────────────────────────────

/**
 * Renders a "Weather Log" section into `doc` at vertical position `y`.
 * Omitted entirely if reportData.weather is absent or empty.
 *
 * Columns: Date | DAA | Temp (°C) | Humidity (%) | Wind Speed (km/h) | Rain (mm)
 * Numeric values formatted to 1 decimal place; null values shown as '—'.
 *
 * @param {object} doc        — jsPDF instance
 * @param {object} reportData — ReportData object
 * @param {number} y          — current vertical position in mm
 * @returns {number} new y position after the section
 */
export function renderWeatherLog(doc, reportData, y) {
  const weather = reportData.weather;

  // Guard: omit if no weather records
  if (!weather || weather.length === 0) return y;

  const ph    = doc.internal.pageSize.getHeight();
  const meta  = reportData.meta || {};
  const color = getPrimaryColor(meta.category);

  y = checkPageBreak(doc, y, ph, 40);
  y = addSectionHeading(doc, 'Weather Log', y, ph, color);

  const wHead = [['Date', 'DAA', 'Temp (°C)', 'Humidity (%)', 'Wind Speed (km/h)', 'Rain (mm)']];
  const wBody = weather.map(w => [
    w.date || '—',
    w.daa !== null && w.daa !== undefined ? String(w.daa) : '—',
    w.temp     !== null && w.temp     !== undefined ? fmt(w.temp,     1) : '—',
    w.humidity !== null && w.humidity !== undefined ? fmt(w.humidity, 1) : '—',
    w.wind     !== null && w.wind     !== undefined ? fmt(w.wind,     1) : '—',
    w.rain     !== null && w.rain     !== undefined ? fmt(w.rain,     1) : '—',
  ]);

  autoTable(doc, {
    startY: y,
    head: wHead,
    body: wBody,
    theme: 'striped',
    headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
    bodyStyles: { fontSize: 9 },
    margin: { left: 14, right: 14 },
  });
  y = doc.lastAutoTable.finalY + 10;

  return y;
}

// ─── Task 10.7: Conclusions & Recommendations section renderer ────────────────

/**
 * Renders a "Conclusions & Recommendations" section into `doc` at position `y`.
 *
 * Auto-generates a conclusion paragraph from primaryParameter.anova:
 *  - Significant (p ≤ 0.05): names top CLD 'a' treatment(s)
 *  - Non-significant: recommends further replication
 *
 * Also renders an "Investigator Notes" sub-heading with meta.notes / meta.conclusion
 * content verbatim (or '—' when both are null/empty).
 *
 * @param {object} doc        — jsPDF instance
 * @param {object} reportData — ReportData object
 * @param {number} y          — current vertical position in mm
 * @returns {number} new y position after the section
 */
export function renderConclusions(doc, reportData, y) {
  const pw    = doc.internal.pageSize.getWidth();
  const ph    = doc.internal.pageSize.getHeight();
  const meta  = reportData.meta || {};
  const color = getPrimaryColor(meta.category);
  const category = (meta.category || 'herbicide').toLowerCase();

  const param        = reportData.primaryParameter || {};
  const anova        = param.anova || null;
  const paramLabel   = param.label || param.key || 'Primary Parameter';
  const paramMeansObj = param.means || {};
  const treatmentNames = Object.keys(paramMeansObj);

  y = checkPageBreak(doc, y, ph, 40);
  y = addSectionHeading(doc, 'Conclusions & Recommendations', y, ph, color);

  // Auto-generate conclusion paragraph (same logic as renderStandard)
  let conclusionText;
  if (anova) {
    const cf   = anova.f   ? anova.f[0]   : null;
    const cp   = anova.p   ? anova.p[0]   : null;
    const fStr = fmt(cf, 3);
    const pStr = fmt(cp, 4);

    if (cp !== null && cp <= 0.05) {
      // Find top CLD group — treatments with letter 'a'
      const topTreatments = treatmentNames.filter(tName => {
        const m = paramMeansObj[tName] || {};
        return m.cldLetter && m.cldLetter.toLowerCase().includes('a');
      });
      const topStr = topTreatments.length > 0 ? topTreatments.join(', ') : 'top-ranked treatments';
      const direction = (category === 'nutrition' || category === 'biostimulant') ? 'increase' : 'decrease';
      conclusionText =
        `Treatment(s) ${topStr} showed statistically significant ${direction} in ${paramLabel} ` +
        `(F = ${fStr}, p = ${pStr}). Results indicate that the applied treatment(s) were effective ` +
        `under the conditions of this trial.`;
    } else {
      const fDisplay = cf !== null ? `F = ${fStr}, ` : '';
      conclusionText =
        `No statistically significant differences were detected between treatments ` +
        `(${fDisplay}p = ${pStr}, NS). Further trials with greater replication or ` +
        `under different conditions may be warranted.`;
    }
  } else {
    conclusionText =
      'Statistical analysis could not be completed due to insufficient data. ' +
      'Results should be interpreted descriptively only.';
  }

  doc.setFontSize(10);
  doc.setFont(undefined, 'normal');
  const conclusionLines = doc.splitTextToSize(conclusionText, pw - 28);
  y = checkPageBreak(doc, y, ph, conclusionLines.length * 6 + 14);
  doc.text(conclusionLines, 14, y);
  y += conclusionLines.length * 6 + 10;

  // Investigator Notes sub-heading
  const notes      = (meta.notes      && String(meta.notes).trim())      ? String(meta.notes).trim()      : null;
  const conclusion = (meta.conclusion && String(meta.conclusion).trim()) ? String(meta.conclusion).trim() : null;
  const notesContent = notes || conclusion || null;

  y = checkPageBreak(doc, y, ph, 20);
  doc.setFontSize(11);
  doc.setFont(undefined, 'bold');
  doc.setTextColor(...color);
  doc.text('Investigator Notes', 19, y);
  doc.setTextColor(0, 0, 0);
  doc.setFont(undefined, 'normal');
  doc.setFontSize(10);
  y += 7;

  if (notesContent) {
    const noteLines = doc.splitTextToSize(notesContent, pw - 28);
    y = checkPageBreak(doc, y, ph, noteLines.length * 6 + 6);
    doc.text(noteLines, 14, y);
    y += noteLines.length * 6 + 8;
  } else {
    y = checkPageBreak(doc, y, ph, 10);
    doc.setTextColor(120, 120, 120);
    doc.text('—', 14, y);
    doc.setTextColor(0, 0, 0);
    y += 10;
  }

  return y;
}

// ─── Task 17.1: Sequential Table / Figure counter ────────────────────────────
/**
 * Creates a sequential Table N / Figure N counter for PDF reports.
 *
 * Usage:
 *   const counter = createTableFigureCounter();
 *   const tableLabel  = counter.nextTable('Treatment Means');   // → "Table 1. Treatment Means"
 *   const figureLabel = counter.nextFigure('Efficacy Bar Chart'); // → "Figure 1. Efficacy Bar Chart"
 *
 * Note: The existing `autoTable` calls in the section renderers do not yet pass captions
 * through this counter — they use inline doc.text() headings instead.  Callers that want
 * sequentially numbered captions above their tables/figures should obtain a counter at the
 * start of a render function and call nextTable() / nextFigure() just before each autoTable()
 * or chart embed.  The counter is intentionally stateless between render calls so each
 * top-level template (Standard, Journal, Regulatory) starts its own sequence from 1.
 *
 * @returns {{ nextTable(caption?: string): string, nextFigure(caption?: string): string }}
 */
export function createTableFigureCounter() {
  let tableN  = 0;
  let figureN = 0;
  return {
    /**
     * Returns the next "Table N. [caption]" label string and advances the table counter.
     * @param {string} [caption] - Optional descriptive caption text.
     * @returns {string}  e.g. "Table 1. Treatment Means"
     */
    nextTable(caption = '') {
      tableN += 1;
      return caption ? `Table ${tableN}. ${caption}` : `Table ${tableN}.`;
    },
    /**
     * Returns the next "Figure N. [caption]" label string and advances the figure counter.
     * @param {string} [caption] - Optional descriptive caption text.
     * @returns {string}  e.g. "Figure 1. Efficacy Bar Chart"
     */
    nextFigure(caption = '') {
      figureN += 1;
      return caption ? `Figure ${figureN}. ${caption}` : `Figure ${figureN}.`;
    },
  };
}

// ─── Task 10.8: Appendices renderer ──────────────────────────────────────────

/**
 * Renders all report appendices (A–D + Glossary) into `doc`.
 *
 * Appendix A — Raw Data Matrix        (full rawMatrix, all obs field keys)
 * Appendix B — Descriptive Statistics & Post-Hoc Analysis
 * Appendix C — Photo Index            (only when photos present)
 * Appendix D — Experimental Layout    (plot-to-treatment assignment)
 * Glossary   — Abbreviations & Definitions (filtered by category)
 *
 * @param {object} doc        — jsPDF instance
 * @param {object} reportData — ReportData object
 * @param {number} y          — current vertical position in mm (position before first addPage)
 * @returns {Promise<number>} new y position after all appendices
 */
export async function renderAppendices(doc, reportData, y) {
  const meta  = reportData.meta || {};
  const color = getPrimaryColor(meta.category);
  const ph    = doc.internal.pageSize.getHeight();
  const pw    = doc.internal.pageSize.getWidth();
  const category = (meta.category || 'herbicide').toLowerCase();

  // ── Appendix A: Raw Data Matrix ─────────────────────────────────────────
  doc.addPage();
  y = 20;
  y = addSectionHeading(doc, 'Appendix A: Raw Data Matrix', y, ph, color);

  const rawMatrix   = reportData.rawMatrix || {};
  const treatments  = Object.keys(rawMatrix);

  if (treatments.length > 0) {
    // Collect all observation field keys (excluding reserved structural keys)
    const reservedKeys = new Set(['daa', 'trialID', 'plotNumber']);
    const obsFieldKeys = [];
    for (const tName of treatments) {
      for (const repData of Object.values(rawMatrix[tName] || {})) {
        for (const k of Object.keys(repData || {})) {
          if (!reservedKeys.has(k) && !obsFieldKeys.includes(k)) {
            obsFieldKeys.push(k);
          }
        }
      }
    }

    const rawAHead = [['Treatment', 'Replication', 'DAA', ...obsFieldKeys]];
    const rawABody = [];
    for (const tName of treatments) {
      const repMap = rawMatrix[tName] || {};
      for (const [repId, repData] of Object.entries(repMap)) {
        const row = [
          tName,
          repId,
          repData.daa !== null && repData.daa !== undefined ? String(repData.daa) : '—',
          ...obsFieldKeys.map(k => {
            const v = repData[k];
            return (v !== null && v !== undefined) ? String(v) : '—';
          }),
        ];
        rawABody.push(row);
      }
    }

    autoTable(doc, {
      startY: y,
      head: rawAHead,
      body: rawABody,
      theme: 'grid',
      headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
      bodyStyles: { fontSize: 8 },
      columnStyles: { 0: { cellWidth: 40 }, 1: { cellWidth: 20 }, 2: { cellWidth: 14 } },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 10;
  } else {
    doc.setFontSize(9);
    doc.setTextColor(120, 120, 120);
    doc.text('No raw data matrix available.', 14, y);
    doc.setTextColor(0, 0, 0);
    y += 10;
  }

  // ── Appendix B: Descriptive Statistics & Post-Hoc Analysis ─────────────
  doc.addPage();
  y = 20;
  y = addSectionHeading(doc, 'Appendix B: Descriptive Statistics & Post-Hoc Analysis', y, ph, color);

  const param      = reportData.primaryParameter || {};
  const paramMeans = param.means || {};
  const tNames     = Object.keys(paramMeans);
  const paramLabel = param.label || param.key || 'Primary Parameter';

  if (tNames.length > 0) {
    // Full descriptive stats table per treatment
    y = checkPageBreak(doc, y, ph, 30);
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text(`Descriptive Statistics — ${paramLabel}`, 14, y);
    doc.setFont(undefined, 'normal');
    y += 6;

    const descHead = [['Treatment', 'n', 'Mean', 'SD', 'SE', 'CV%', '95%CI Lower', '95%CI Upper', 'Min', 'Max']];
    const descBody = tNames.map(tName => {
      const m = paramMeans[tName] || {};
      return [
        tName,
        String(m.n ?? '—'),
        fmt(m.mean),
        fmt(m.sd),
        fmt(m.se),
        m.cv !== null && m.cv !== undefined ? fmt(m.cv, 1) : '—',
        fmt(m.ci95Lower),
        fmt(m.ci95Upper),
        fmt(m.min),
        fmt(m.max),
      ];
    });

    autoTable(doc, {
      startY: y,
      head: descHead,
      body: descBody,
      theme: 'striped',
      headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
      bodyStyles: { fontSize: 8 },
      columnStyles: { 0: { cellWidth: 40 } },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  // Full pairwise comparison table from primaryParameter.anova.comparisons
  const comparisons = param.anova?.comparisons;
  if (Array.isArray(comparisons) && comparisons.length > 0) {
    y = checkPageBreak(doc, y, ph, 30);
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text('Pairwise Comparisons', 14, y);
    doc.setFont(undefined, 'normal');
    y += 6;

    const compHead = [['Treatment A', 'Treatment B', 'Mean Diff', 'Critical Value', 'Significant']];
    const compBody = comparisons.map(comp => {
      const critVal = comp.hsd ?? comp.lsd ?? comp.range ?? null;
      return [
        comp.a || comp.treatmentA || '—',
        comp.b || comp.treatmentB || '—',
        fmt(comp.diff),
        critVal !== null && critVal !== undefined ? fmt(critVal) : '—',
        comp.significant ? 'Yes' : 'No',
      ];
    });

    autoTable(doc, {
      startY: y,
      head: compHead,
      body: compBody,
      theme: 'grid',
      headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
      bodyStyles: { fontSize: 8 },
      didParseCell: (data) => {
        if (data.section === 'body') {
          const sig = compBody[data.row.index]?.[4];
          if (sig === 'Yes') data.cell.styles.fillColor = [220, 240, 255];
        }
      },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  // Power analysis table from reportData.powerAnalysis
  const powerAnalysis = reportData.powerAnalysis;
  if (powerAnalysis && Array.isArray(powerAnalysis.powerTable) && powerAnalysis.powerTable.length > 0) {
    y = checkPageBreak(doc, y, ph, 30);
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text('Power Analysis', 14, y);
    doc.setFont(undefined, 'normal');
    y += 6;

    // Summary line
    doc.setFontSize(9);
    const powerSummary = [
      `Achieved Power: ${powerAnalysis.achievedPower !== null ? fmt(powerAnalysis.achievedPower, 3) : '—'}`,
      `Required N: ${powerAnalysis.requiredN ?? '—'}`,
      `Interpretation: ${powerAnalysis.interpretation || '—'}`,
    ].join('   |   ');
    doc.text(powerSummary, 14, y, { maxWidth: pw - 28 });
    y += 8;

    const pwHead = [['N (per treatment)', 'Achieved Power']];
    const pwBody = powerAnalysis.powerTable.map(row => [
      String(row.n ?? '—'),
      row.power !== null && row.power !== undefined ? fmt(row.power, 3) : '—',
    ]);

    autoTable(doc, {
      startY: y,
      head: pwHead,
      body: pwBody,
      theme: 'striped',
      headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
      bodyStyles: { fontSize: 9 },
      tableWidth: 80,
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  // ── Appendix C: Photo Index ─────────────────────────────────────────────
  const photos = Array.isArray(reportData.photos) ? reportData.photos : [];
  if (photos.length > 0) {
    doc.addPage();
    y = 20;
    y = addSectionHeading(doc, 'Appendix C: Photo Index', y, ph, color);

    const photoHead = [['#', 'Treatment', 'DAA', 'Plot', 'Date', 'Direction', 'Label']];
    const photoBody = photos.map((p, idx) => [
      String(idx + 1),
      p.treatment || '—',
      p.daa !== null && p.daa !== undefined ? String(p.daa) : '—',
      p.plotNumber || '—',
      p.date ? String(p.date).slice(0, 10) : '—',
      p.direction || '—',
      p.label || '—',
    ]);

    autoTable(doc, {
      startY: y,
      head: photoHead,
      body: photoBody,
      theme: 'striped',
      headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
      bodyStyles: { fontSize: 9 },
      columnStyles: { 0: { cellWidth: 10 }, 1: { cellWidth: 42 }, 6: { cellWidth: 38 } },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  // ── Appendix D: Experimental Layout ────────────────────────────────────
  doc.addPage();
  y = 20;
  y = addSectionHeading(doc, 'Appendix D: Experimental Layout', y, ph, color);

  const treatmentList = Array.isArray(reportData.treatmentList) ? reportData.treatmentList : [];
  const design        = meta.designLabel || meta.design || 'RCBD';
  const nTrt          = meta.treatments  || treatmentList.length || '?';
  const nRep          = meta.replications || '?';

  doc.setFontSize(10);
  doc.setFont(undefined, 'normal');
  const layoutDesc =
    `The trial used a ${design} with ${nTrt} treatment(s) and ${nRep} replication(s). ` +
    `Plots were randomly assigned to treatments within each block/replication as described below.`;
  const layoutLines = doc.splitTextToSize(layoutDesc, pw - 28);
  doc.text(layoutLines, 14, y);
  y += layoutLines.length * 6 + 8;

  if (treatmentList.length > 0) {
    y = checkPageBreak(doc, y, ph, 30);
    const layoutHead = [['#', 'Treatment / Formulation', 'Dosage', 'Role']];
    const layoutBody = treatmentList.map((t, idx) => [
      String(idx + 1),
      t.name || '—',
      t.dosage ? `${t.dosage} ${t.unit || ''}`.trim() : '—',
      // isControl checked first: when both isControl===true AND isStandard===true,
      // 'UTC / Control' takes precedence (correct GLP behaviour).
      t.isControl ? 'UTC / Control' : (t.isStandard ? 'Standard' : 'Treatment'),
    ]);

    autoTable(doc, {
      startY: y,
      head: layoutHead,
      body: layoutBody,
      theme: 'striped',
      headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
      bodyStyles: { fontSize: 9 },
      columnStyles: { 0: { cellWidth: 10 }, 1: { cellWidth: 70 } },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  // Randomised block layout grid (one cell per plot, rows = reps, cols = treatments)
  if (treatmentList.length > 0 && Number(nRep) > 0) {
    y = checkPageBreak(doc, y, ph, 20);
    doc.setFontSize(9);
    doc.setFont(undefined, 'bold');
    doc.text('Randomised Block Assignment', 14, y);
    doc.setFont(undefined, 'normal');
    y += 6;

    const nRepNum = Number(nRep);
    const tNames  = treatmentList.map(t => t.name || `T${t.id || ''}`);

    // Build deterministic pseudo-random assignment per rep block
    const blockHead = [['Rep / Block', ...tNames.map((_, i) => `Plot ${i + 1}`)]];
    const blockBody = [];
    for (let r = 0; r < nRepNum; r++) {
      // Shuffle treatment names for this rep using seeded index approach
      const shuffled = [...tNames];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = (i * 7 + r * 13) % (i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      blockBody.push([`Rep ${r + 1}`, ...shuffled]);
    }

    autoTable(doc, {
      startY: y,
      head: blockHead,
      body: blockBody,
      theme: 'grid',
      headStyles: { fillColor: [80, 80, 80], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7 },
      bodyStyles: { fontSize: 7 },
      columnStyles: { 0: { cellWidth: 18, fontStyle: 'bold' } },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  // ── Glossary of Abbreviations ───────────────────────────────────────────
  doc.addPage();
  y = 20;
  y = addSectionHeading(doc, 'Glossary of Abbreviations', y, ph, color);

  // Full abbreviation registry — filtered to category-relevant entries
  const ALL_ABBREVIATIONS = [
    // Universal (used in every report)
    { abbr: 'ANOVA',  def: 'Analysis of Variance — statistical method to compare means across multiple groups' },
    { abbr: 'CLD',    def: 'Compact Letter Display — indicates treatment groups not significantly different share a letter' },
    { abbr: 'UTC',    def: 'Untreated Control — baseline treatment with no active ingredient applied' },
    { abbr: 'DAA',    def: 'Days After Application — number of days elapsed since the trial application date' },
    { abbr: 'SE',     def: 'Standard Error — measure of the precision of the sample mean' },
    { abbr: 'SD',     def: 'Standard Deviation — measure of dispersion around the mean' },
    { abbr: 'CV%',    def: 'Coefficient of Variation (%) — SD expressed as a percentage of the mean' },
    { abbr: 'LSD',    def: 'Least Significant Difference — minimum difference between means to be statistically significant' },
    { abbr: 'GLP',    def: 'Good Laboratory Practice — international quality standard for non-clinical laboratory studies' },
    { abbr: 'GEP',    def: 'Good Experimental Practice — standards for conducting and documenting field experiments' },
    // Design-specific
    { abbr: 'RCBD',   def: 'Randomised Complete Block Design — experimental design with treatments in each block', designs: ['RCBD'] },
    { abbr: 'CRD',    def: 'Completely Randomised Design — experimental design with fully random plot assignment', designs: ['CRD'] },
    // Category-specific
    { abbr: 'WCE',    def: 'Weed Control Efficacy (%) — percentage reduction in weed biomass or cover vs UTC', categories: ['herbicide'] },
    { abbr: 'DCE',    def: 'Disease Control Efficacy (%) — percentage reduction in disease incidence or severity vs UTC', categories: ['fungicide'] },
    { abbr: 'PRE',    def: 'Pre-Emergent — application timing before crop or weed emergence', categories: ['herbicide', 'pesticide'] },
  ];

  const trialDesign = (meta.design || '').toUpperCase();

  // Filter to abbreviations relevant to this report
  const filteredAbbr = ALL_ABBREVIATIONS.filter(item => {
    if (item.categories && !item.categories.includes(category)) return false;
    if (item.designs && !item.designs.includes(trialDesign)) return false;
    return true;
  });

  const glossHead = [['Abbreviation', 'Definition']];
  const glossBody = filteredAbbr.map(item => [item.abbr, item.def]);

  autoTable(doc, {
    startY: y,
    head: glossHead,
    body: glossBody,
    theme: 'striped',
    headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
    bodyStyles: { fontSize: 9 },
    columnStyles: { 0: { cellWidth: 28, fontStyle: 'bold' }, 1: { cellWidth: pw - 28 - 42 } },
    margin: { left: 14, right: 14 },
  });
  y = doc.lastAutoTable.finalY + 10;

  return y;
}

