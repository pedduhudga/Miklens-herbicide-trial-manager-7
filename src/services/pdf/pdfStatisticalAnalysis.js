/**
 * pdfStatisticalAnalysis.js
 *
 * Standalone Statistical Analysis PDF section renderer extracted from pdfReportRenderer.js:
 * - ANOVA source table & summary strip
 * - Effect sizes (eta², omega², Cohen's f)
 * - Assumption tests (Shapiro-Wilk / Jarque-Bera / Levene)
 * - Post-hoc pairwise comparisons
 * - Power analysis
 */

import autoTable from 'jspdf-autotable';
import { getCategoryBrandColor as getPrimaryColor } from '../reportDataBuilder.js';
import { ensureSpace } from '../pdfPrimitives.js';
import { addSectionHeading } from './pdfDocumentSections.js';

function checkPageBreak(doc, y, _ph, needed = 30) {
  return ensureSpace(doc, y, needed, 20, 20);
}

function fmt(val, digits = 2) {
  const n = parseFloat(val);
  return Number.isFinite(n) ? n.toFixed(digits) : '—';
}

/** Interprets η² / ω² magnitude per Cohen's conventions */
function interpretEtaSquared(val) {
  const v = parseFloat(val);
  if (!Number.isFinite(v)) return '—';
  if (v >= 0.14) return 'Large';
  if (v >= 0.06) return 'Medium';
  if (v >= 0.01) return 'Small';
  return 'Negligible';
}

/** Interprets Cohen's f magnitude */
function interpretCohensF(val) {
  const v = parseFloat(val);
  if (!Number.isFinite(v)) return '—';
  if (v >= 0.40) return 'Large';
  if (v >= 0.25) return 'Medium';
  if (v >= 0.10) return 'Small';
  return 'Negligible';
}

/**
 * Renders a full statistical analysis section onto the given jsPDF doc.
 *
 * @param {object} doc        — jsPDF instance
 * @param {object} reportData — ReportData object from reportDataBuilder.js
 * @param {number} y          — Current vertical position (mm)
 * @returns {number} New y position after all rendered content
 */
export function renderStatisticalAnalysis(doc, reportData, y) {
  const pw    = doc.internal.pageSize.getWidth();
  const ph    = doc.internal.pageSize.getHeight();
  const meta  = reportData.meta || {};
  const color = getPrimaryColor(meta.category);
  const param = reportData.primaryParameter || {};
  const anova = param.anova || null;

  // ── Section heading ──────────────────────────────────────────────────────
  y = addSectionHeading(doc, 'Statistical Analysis', y, ph, color);

  // ── 1. ANOVA guard ───────────────────────────────────────────────────────
  if ((meta.treatments || 0) < 2) {
    y = checkPageBreak(doc, y, ph, 20);
    doc.setFillColor(255, 243, 205);
    doc.setDrawColor(217, 119, 6);
    doc.setLineWidth(0.4);
    doc.rect(14, y, pw - 28, 16, 'FD');
    doc.setFontSize(9);
    doc.setTextColor(120, 60, 0);
    doc.setFont(undefined, 'bold');
    doc.text('⚠  ANOVA cannot be performed: fewer than 2 treatments detected.', 18, y + 6);
    doc.setFont(undefined, 'normal');
    doc.text('Add at least one additional treatment before running a statistical analysis.', 18, y + 12);
    doc.setTextColor(0, 0, 0);
    doc.setDrawColor(0, 0, 0);
    return y + 22;
  }

  // ── 2. ANOVA source table ────────────────────────────────────────────────
  if (anova && !anova.error) {
    y = checkPageBreak(doc, y, ph, 40);
    const modelNote = meta.analysisModel ? ` — ${meta.analysisModel} model` : '';
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text(`ANOVA Source Table${modelNote}`, 14, y);
    doc.setFont(undefined, 'normal');
    y += 6;

    const anovaHead = [['Source of Variation', 'SS', 'df', 'MS', 'F-value', 'p-value']];
    const sources   = anova.source || [];
    const anovaBody = sources.map((src, i) => [
      src,
      fmt(anova.ss?.[i]),
      String(anova.df?.[i] ?? '—'),
      anova.ms?.[i] != null ? fmt(anova.ms[i])        : '—',
      anova.f?.[i]  != null ? fmt(anova.f[i], 3)      : '—',
      anova.p?.[i]  != null ? fmt(anova.p[i], 4)      : '—',
    ]);

    autoTable(doc, {
      startY: y,
      head: anovaHead,
      body: anovaBody,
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
    y = doc.lastAutoTable.finalY + 8;

    // ── 3. Stat summary strip ──────────────────────────────────────────────
    y = checkPageBreak(doc, y, ph, 20);
    const statsItems = [
      ['Grand Mean', fmt(anova.grandMean)],
      ['SEm±',       fmt(anova.sem)],
      ['LSD 5%',     fmt(anova.lsd5)],
      ['LSD 1%',     fmt(anova.lsd1)],
      ['CV%',        anova.cv != null ? `${fmt(anova.cv, 1)}%` : '—'],
    ];
    const blockW = (pw - 28) / statsItems.length;
    statsItems.forEach(([label, val], idx) => {
      const bx = 14 + idx * blockW;
      doc.setFillColor(245, 245, 245);
      doc.rect(bx, y, blockW - 2, 14, 'F');
      doc.setFont(undefined, 'bold');
      doc.setFontSize(8);
      doc.text(label, bx + (blockW - 2) / 2, y + 5, { align: 'center' });
      doc.setFont(undefined, 'normal');
      doc.text(String(val), bx + (blockW - 2) / 2, y + 11, { align: 'center' });
    });
    y += 20;

    // Significance statement
    y = checkPageBreak(doc, y, ph, 10);
    doc.setFontSize(10);
    doc.setFont(undefined, 'italic');
    doc.text(anova.significance_label || '—', 14, y);
    doc.setFont(undefined, 'normal');
    y += 8;
  } else {
    y = checkPageBreak(doc, y, ph, 10);
    doc.setFontSize(9);
    doc.setTextColor(120, 120, 120);
    doc.text('ANOVA table not available for this dataset.', 14, y);
    doc.setTextColor(0, 0, 0);
    y += 10;
  }

  // ── 4. Effect sizes ──────────────────────────────────────────────────────
  const effectSizes = reportData.effectSizes;
  if (effectSizes != null) {
    y = checkPageBreak(doc, y, ph, 30);
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text('Effect Sizes', 14, y);
    doc.setFont(undefined, 'normal');
    y += 6;

    const esHead = [['Measure', 'Symbol', 'Value', 'Interpretation']];
    const esBody = [
      [effectSizes.etaLabel   || 'Eta Squared',    'η²',      fmt(effectSizes.etaSquared,   4), interpretEtaSquared(effectSizes.etaSquared)],
      [effectSizes.omegaLabel || 'Omega Squared',  'ω²',      fmt(effectSizes.omegaSquared, 4), interpretEtaSquared(effectSizes.omegaSquared)],
      [effectSizes.cohensLabel || "Cohen's f",     'f',       fmt(effectSizes.cohensF,      4), interpretCohensF(effectSizes.cohensF)],
    ];

    autoTable(doc, {
      startY: y,
      head: esHead,
      body: esBody,
      theme: 'striped',
      headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
      bodyStyles: { fontSize: 9 },
      columnStyles: { 1: { cellWidth: 14 }, 2: { cellWidth: 22 } },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 8;
  }

  // ── 5. Assumption tests ──────────────────────────────────────────────────
  const diag = reportData.residualDiagnostics;
  if (diag) {
    y = checkPageBreak(doc, y, ph, 40);
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text('Assumption Tests', 14, y);
    doc.setFont(undefined, 'normal');
    y += 6;

    const assumHead = [['Test', 'Statistic', 'p-value', 'Result']];
    const assumBody = [];

    if (diag.n <= 50) {
      const wStr = diag.shapiroW != null ? diag.shapiroW.toFixed(4) : '—';
      const pStr = diag.shapiroP != null ? fmt(diag.shapiroP, 4)    : '—';
      const normPass = diag.normality === 'pass';
      assumBody.push([
        'Shapiro-Wilk (Normality)',
        `W = ${wStr}`,
        pStr,
        normPass ? 'PASS ✓' : 'FAIL ✗',
      ]);
    } else if (diag.jbStat != null) {
      const jbStr = fmt(diag.jbStat, 4);
      const jpStr = diag.jbP != null ? fmt(diag.jbP, 4) : '—';
      const normPass = diag.normality === 'pass';
      assumBody.push([
        'Jarque-Bera (Normality)',
        `JB = ${jbStr}`,
        jpStr,
        normPass ? 'PASS ✓' : 'FAIL ✗',
      ]);
    }

    const leveneF = diag.leveneF != null ? `F = ${fmt(diag.leveneF, 4)}` : '—';
    const leveneP = diag.leveneP != null ? fmt(diag.leveneP, 4) : '—';
    const homPass = diag.homogeneity === 'pass';
    assumBody.push([
      'Levene (Homogeneity of Variance)',
      leveneF,
      leveneP,
      homPass ? 'PASS ✓' : 'FAIL ✗',
    ]);

    const passColor = [230, 255, 230];
    const failColor = [255, 220, 220];

    autoTable(doc, {
      startY: y,
      head: assumHead,
      body: assumBody,
      theme: 'striped',
      headStyles: { fillColor: [60, 60, 60], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
      bodyStyles: { fontSize: 9 },
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 3) {
          const val = data.cell.raw || '';
          if (String(val).includes('PASS')) {
            data.cell.styles.fillColor = passColor;
            data.cell.styles.textColor = [0, 100, 0];
            data.cell.styles.fontStyle = 'bold';
          } else if (String(val).includes('FAIL')) {
            data.cell.styles.fillColor = failColor;
            data.cell.styles.textColor = [150, 0, 0];
            data.cell.styles.fontStyle = 'bold';
          }
        }
      },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 8;

    // ── 6. Non-parametric warning ──────────────────────────────────────────
    const normFail = diag.normality === 'fail';
    const homFail  = diag.homogeneity === 'fail';
    if (normFail || homFail) {
      y = checkPageBreak(doc, y, ph, 22);
      doc.setFillColor(255, 249, 195);
      doc.setDrawColor(180, 130, 0);
      doc.setLineWidth(0.4);
      doc.rect(14, y, pw - 28, 18, 'FD');
      doc.setFontSize(9);
      doc.setTextColor(100, 70, 0);
      doc.setFont(undefined, 'bold');
      const failedTests = [normFail && 'normality', homFail && 'homogeneity of variance'].filter(Boolean).join(' and ');
      doc.text(`⚠  Assumption failure: ${failedTests} not satisfied.`, 18, y + 6);
      doc.setFont(undefined, 'normal');
      doc.text(
        'The Kruskal-Wallis non-parametric test is recommended as a robust alternative to one-way ANOVA.',
        18, y + 13, { maxWidth: pw - 36 }
      );
      doc.setTextColor(0, 0, 0);
      doc.setDrawColor(0, 0, 0);
      y += 24;
    }
  }

  // ── 7. Post-hoc pairwise comparison table ────────────────────────────────
  const comparisons = anova?.comparisons;
  if (Array.isArray(comparisons) && comparisons.length > 0) {
    y = checkPageBreak(doc, y, ph, 40);
    const phMethod = (param.postHocMethod || 'LSD').toUpperCase();
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text(`Post-Hoc Comparisons (${phMethod})`, 14, y);
    doc.setFont(undefined, 'normal');
    y += 6;

    const phHead = [['Treatment A', 'Treatment B', 'Mean A', 'Mean B', 'Difference', 'Critical Value', 'Significant']];
    const phBody = comparisons.map(c => {
      const diff    = c.diff != null ? fmt(c.diff, 4) : '—';
      const critVal = (c.hsd ?? c.lsd ?? c.range) != null ? fmt(c.hsd ?? c.lsd ?? c.range, 4) : '—';
      const isSig   = c.significant === true || c.sig === true;
      return [
        c.treatmentA || c.a || '—',
        c.treatmentB || c.b || '—',
        c.meanA != null ? fmt(c.meanA) : '—',
        c.meanB != null ? fmt(c.meanB) : '—',
        diff,
        critVal,
        isSig ? 'Yes *' : 'No',
      ];
    });

    autoTable(doc, {
      startY: y,
      head: phHead,
      body: phBody,
      theme: 'striped',
      headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
      bodyStyles: { fontSize: 8 },
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 6) {
          const val = String(data.cell.raw || '');
          if (val.startsWith('Yes')) {
            data.cell.styles.fontStyle = 'bold';
            data.cell.styles.textColor = [0, 100, 0];
          }
        }
      },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 8;
  }

  // ── 8. Power analysis ────────────────────────────────────────────────────
  const power = reportData.powerAnalysis;
  if (power != null) {
    y = checkPageBreak(doc, y, ph, 40);
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text('Power Analysis', 14, y);
    doc.setFont(undefined, 'normal');
    y += 6;

    doc.setFontSize(9);
    const pwItems = [
      ['Achieved Power', power.achievedPower != null ? `${fmt(power.achievedPower * 100, 1)}%` : '—'],
      ['Required N',     String(power.requiredN ?? '—')],
      ['Interpretation', power.interpretation || '—'],
    ];
    const pwBlockW = (pw - 28) / pwItems.length;
    y = checkPageBreak(doc, y, ph, 16);
    pwItems.forEach(([label, val], idx) => {
      const bx = 14 + idx * pwBlockW;
      doc.setFillColor(245, 245, 245);
      doc.rect(bx, y, pwBlockW - 2, 14, 'F');
      doc.setFont(undefined, 'bold');
      doc.setFontSize(8);
      doc.text(label, bx + (pwBlockW - 2) / 2, y + 5, { align: 'center' });
      doc.setFont(undefined, 'normal');
      doc.text(String(val), bx + (pwBlockW - 2) / 2, y + 11, { align: 'center' });
    });
    y += 20;

    if (Array.isArray(power.powerTable) && power.powerTable.length > 0) {
      y = checkPageBreak(doc, y, ph, 30);
      const ptHead = [['Sample Size (n)', 'Power (%)']];
      const ptBody = power.powerTable.map(row => [
        String(row.n ?? '—'),
        row.power != null ? `${fmt(row.power * 100, 1)}%` : '—',
      ]);
      autoTable(doc, {
        startY: y,
        head: ptHead,
        body: ptBody,
        theme: 'striped',
        headStyles: { fillColor: color, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
        bodyStyles: { fontSize: 9 },
        tableWidth: 60,
        margin: { left: 14, right: pw - 74 },
      });
      y = doc.lastAutoTable.finalY + 8;
    }
  }

  return y;
}
