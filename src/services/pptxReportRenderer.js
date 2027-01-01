/**
 * pptxReportRenderer.js
 * Tasks 46-52: PowerPoint report generator for the advanced reporting pipeline.
 * Uses pptxgenjs (already installed: "pptxgenjs": "^4.0.1").
 * Accepts a ReportData object from reportDataBuilder.js.
 */

import pptxgen from 'pptxgenjs';
import { toastService } from './toastService.js';
import { loadReportImageAsDataUrl } from '../utils/photoUtils.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function safeName(s) {
  return (s || 'report').replace(/[^a-z0-9_\-]/gi, '_');
}

function fmt(val, d = 2) {
  const n = parseFloat(val);
  return Number.isFinite(n) ? n.toFixed(d) : '—';
}

function sigStars(p) {
  if (p === null || p === undefined) return '?';
  if (p <= 0.01) return '**';
  if (p <= 0.05) return '*';
  return 'NS';
}

/**
 * Returns hex accent color for a given category.
 * Used for slide headers and chart bars.
 */
function getCategoryHex(category) {
  switch ((category || '').toLowerCase()) {
    case 'fungicide':    return '4F46E5';
    case 'pesticide':
    case 'insecticide':  return 'DC2626';
    case 'nutrition':
    case 'biostimulant': return 'D97706';
    case 'herbicide':
    default:             return '0D9488';
  }
}

function getTier(mean, isCtrl = false) {
  if (isCtrl) return { label: 'UTC/Control', hex: 'DDDDDD' };
  if (mean >= 80) return { label: 'Excellent', hex: 'CCFFCC' };
  if (mean >= 60) return { label: 'Good',      hex: 'FFFFCC' };
  if (mean >= 40) return { label: 'Fair',      hex: 'FFE6CC' };
  return              { label: 'Poor',      hex: 'FFCCCC' };
}

/**
 * Loads an image src to base64 via canvas (for photo slides).
 * Returns null on failure.
 */
async function toBase64(src, maxPx = 600) {
  return loadReportImageAsDataUrl(src, maxPx);
}

// ─── Multi-slide photo renderer ───────────────────────────────────────────────

/**
 * Renders photos in batches of 6 onto separate slides (2 rows × 3 cols grid).
 * Each photo's resolvedSrc is awaited sequentially to avoid memory spikes.
 * Each slide is subtitled "Trial Photos (N of M)" where N = batch end, M = total.
 *
 * @param {object} prs          — pptxgenjs presentation instance
 * @param {object} reportData   — ReportData object (reportData.photos used)
 * @param {object} ctx          — slide-rendering context helpers & constants
 */
async function renderPhotoSlides(prs, reportData, ctx) {
  const { addHeaderBand, LIGHT_BG, GRAY, SLIDE_W, SLIDE_H } = ctx;
  const photos = reportData.photos || [];
  if (photos.length === 0) return;

  const BATCH_SIZE = 6;
  const COLS = 3;
  const IMG_W = 2.9;
  const IMG_H = 1.85;
  const START_X = 0.25;
  const START_Y = 1.0;
  const GUTTER_X = 0.15;
  const GUTTER_Y = 0.15;

  const totalSlides = Math.ceil(photos.length / BATCH_SIZE);

  for (let i = 0; i < photos.length; i += BATCH_SIZE) {
    const batch = photos.slice(i, i + BATCH_SIZE);
    const slideIndex = Math.floor(i / BATCH_SIZE) + 1; // 1-based
    // e.g. "Trial Photos (1 of 3)", "Trial Photos (2 of 3)"
    const subtitle = `Trial Photos (${slideIndex} of ${totalSlides})`;

    const slide = prs.addSlide();
    slide.addShape(prs.ShapeType.rect, {
      x: 0, y: 0, w: SLIDE_W, h: SLIDE_H,
      fill: { color: LIGHT_BG },
    });
    addHeaderBand(slide, 'Trial Photos', subtitle);

    // Process photos in the batch sequentially (one await at a time)
    for (let j = 0; j < batch.length; j++) {
      const col = j % COLS;
      const row = Math.floor(j / COLS);
      const x = START_X + col * (IMG_W + GUTTER_X);
      const y = START_Y + row * (IMG_H + GUTTER_Y);
      const photo = batch[j];

      // Resolve image data — pass full photo object so Drive ID / fileData / URL fallbacks all work
      let imgData = null;
      try {
        imgData = await toBase64(photo, 600); // sequential: one at a time
      } catch (_e) {
        imgData = null;
      }

      if (imgData) {
        slide.addImage({ data: imgData, x, y, w: IMG_W, h: IMG_H });
      } else {
        // Grey placeholder with "Image unavailable" label
        slide.addShape(prs.ShapeType.rect, {
          x, y, w: IMG_W, h: IMG_H,
          fill: { color: 'EEEEEE' },
          line: { color: 'CCCCCC', width: 1 },
        });
        slide.addText('Image unavailable', {
          x, y: y + IMG_H / 2 - 0.15,
          w: IMG_W, h: 0.3,
          fontSize: 8, color: GRAY, align: 'center',
        });
      }

      // Photo caption below image (treatment | DAA)
      const label = [
        photo.treatment || '',
        photo.daa != null ? `${photo.daa} DAA` : '',
      ].filter(Boolean).join(' | ');
      if (label) {
        slide.addText(label, {
          x, y: y + IMG_H + 0.02,
          w: IMG_W, h: 0.18,
          fontSize: 7, color: GRAY, align: 'center',
        });
      }
    }
  }
}

// ─── Main export ──────────────────────────────────────────────────────────────

/**
 * Generates and downloads a PowerPoint presentation from a ReportData object.
 *
 * Slides:
 *  1. Title slide
 *  2. Trial Design
 *  3. Treatment Means Bar Chart
 *  4. ANOVA Results Table
 *  5. Statistical Residual Diagnostics (conditional — only when residualDiagnostics.n >= 4)
 *  6. Treatment Ranking
 *  7. Conclusions
 *  8+. Trial Photos — multi-slide 2×3 grid, 6 per slide (optional)
 *
 * @param {object} reportData  — ReportData object from reportDataBuilder.js
 * @param {object} [options]   — { includePhotos }
 */
export async function generateProjectPPTX(reportData, options = {}) {
  const meta      = reportData.meta || {};
  const param     = reportData.primaryParameter || {};
  const anova     = param.anova || null;
  const paramLabel = param.label || param.key || 'Primary Parameter';
  const category   = meta.category || 'herbicide';
  const accentHex  = getCategoryHex(category);
  const accentRgb  = [
    parseInt(accentHex.slice(0,2), 16),
    parseInt(accentHex.slice(2,4), 16),
    parseInt(accentHex.slice(4,6), 16),
  ];

  const paramMeansObj = param.means || {};
  const treatmentNames = Object.keys(paramMeansObj);

  // Guard: need at least 2 treatments
  if (treatmentNames.length < 2) {
    toastService.show({ msg: 'Cannot generate PPTX: fewer than 2 treatment groups found.', type: 'error' });
    return;
  }

  const prs = new pptxgen();
  prs.layout = 'LAYOUT_16x9';
  prs.author  = 'Miklens Trial Manager';
  prs.subject = meta.projectName || 'Trial Report';

  const SLIDE_W = 10;   // inches (16x9)
  const SLIDE_H = 5.625;
  const ACCENT   = accentHex;
  const WHITE    = 'FFFFFF';
  const DARK     = '0F172A';
  const GRAY     = '64748B';
  const LIGHT_BG = 'F8FAFC';
  const BORDER   = 'CBD5E1';
  const FONT     = 'Calibri';
  let slideCounter = 1;

  // Shared header band helper
  function addHeaderBand(slide, title, subtitle = '') {
    slideCounter++;
    slide.addShape(prs.ShapeType.rect, {
      x: 0, y: 0, w: SLIDE_W, h: 0.82,
      fill: { color: ACCENT },
    });
    slide.addText(title, {
      x: 0.4, y: 0.08, w: SLIDE_W - 0.8, h: 0.45,
      fontSize: 19, bold: true, color: WHITE, align: 'left', fontFace: FONT,
    });
    if (subtitle) {
      slide.addText(subtitle, {
        x: 0.4, y: 0.50, w: SLIDE_W - 0.8, h: 0.25,
        fontSize: 10, color: 'E2E8F0', align: 'left', fontFace: FONT,
      });
    }
    // Subtle footer rule & slide number
    slide.addShape(prs.ShapeType.rect, {
      x: 0.4, y: SLIDE_H - 0.34, w: SLIDE_W - 0.8, h: 0.015,
      fill: { color: BORDER },
    });
    slide.addText(`${meta.projectName || 'Trial Report'}  |  Confidential Research Summary`, {
      x: 0.4, y: SLIDE_H - 0.29, w: 6.5, h: 0.22,
      fontSize: 7.5, color: GRAY, align: 'left', fontFace: FONT,
    });
    slide.addText(`Slide ${slideCounter}`, {
      x: SLIDE_W - 1.4, y: SLIDE_H - 0.29, w: 1.0, h: 0.22,
      fontSize: 7.5, bold: true, color: GRAY, align: 'right', fontFace: FONT,
    });
  }

  // ─── SLIDE 1: Title ─────────────────────────────────────────────────────────
  {
    const slide = prs.addSlide();
    // Full background accent colour header
    slide.addShape(prs.ShapeType.rect, {
      x: 0, y: 0, w: SLIDE_W, h: SLIDE_H * 0.55,
      fill: { color: ACCENT },
    });
    // Project name
    slide.addText(meta.projectName || 'Trial Report', {
      x: 0.5, y: 0.6, w: SLIDE_W - 1, h: 1.4,
      fontSize: 32, bold: true, color: WHITE, align: 'center',
      breakLine: false, wrap: true,
    });
    // Category + date subtitle
    const categoryLabel = (category.charAt(0).toUpperCase() + category.slice(1)) + ' Trial';
    slide.addText(categoryLabel, {
      x: 0.5, y: 1.9, w: SLIDE_W - 1, h: 0.4,
      fontSize: 14, color: 'CCFFF8', align: 'center',
    });
    // Trial count badge
    const trialCount = Array.isArray(reportData.treatmentList) ? reportData.treatmentList.reduce((s, t) => s + (t.replicationCount || 0), 0) : '?';
    slide.addText(`${treatmentNames.length} treatments · ${meta.replications || '?'} reps · ${trialCount} plots`, {
      x: 0.5, y: 2.35, w: SLIDE_W - 1, h: 0.3,
      fontSize: 11, color: 'A7F3D0', align: 'center',
    });
    // Light background bottom area
    slide.addShape(prs.ShapeType.rect, {
      x: 0, y: SLIDE_H * 0.55, w: SLIDE_W, h: SLIDE_H * 0.45,
      fill: { color: LIGHT_BG },
    });
    // Metadata row
    const appDates = Array.isArray(meta.applicationDates) ? meta.applicationDates.join(', ') : (meta.applicationDates || '—');
    const metaText = [
      meta.investigator ? `Investigator: ${meta.investigator}` : null,
      meta.location     ? `Location: ${meta.location}` : null,
      appDates          ? `Applied: ${appDates}` : null,
      meta.reportDate   ? `Report: ${meta.reportDate}` : null,
    ].filter(Boolean).join('   |   ');
    slide.addText(metaText, {
      x: 0.5, y: 3.5, w: SLIDE_W - 1, h: 0.35,
      fontSize: 9, color: GRAY, align: 'center',
    });
  }

  // ─── SLIDE 2: Trial Design ──────────────────────────────────────────────────
  {
    const slide = prs.addSlide();
    slide.addShape(prs.ShapeType.rect, { x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fill: { color: LIGHT_BG } });
    addHeaderBand(slide, 'Trial Design', `${meta.designLabel || meta.design || 'RCBD'} — ${meta.targetSpecies || ''}`);

    const appDates = Array.isArray(meta.applicationDates) ? meta.applicationDates.join(', ') : (meta.applicationDates || '—');
    const designCards = [
      { label: 'Design', value: meta.designLabel || meta.design || 'RCBD' },
      { label: 'Treatments',   value: String(meta.treatments || treatmentNames.length) },
      { label: 'Replications', value: String(meta.replications || '?') },
      { label: 'Category',     value: (category.charAt(0).toUpperCase() + category.slice(1)) },
      { label: 'Target',       value: meta.targetSpecies || '—' },
      { label: 'Applied',      value: appDates },
      { label: 'Location',     value: meta.location || '—' },
      { label: 'Crop',         value: meta.crop || '—' },
      ...(meta.vegetativeAssessmentMode ? [{ label: 'Veg. Mode', value: meta.vegetativeAssessmentMode }] : []),
      ...(meta.harvestMeasurementMode ? [{ label: 'Harvest Mode', value: meta.harvestMeasurementMode }] : []),
    ];
    const cardW = 2.2, cardH = 0.85, cols = 4, startX = 0.25, startY = 1.0;
    designCards.forEach((card, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const x = startX + col * (cardW + 0.12);
      const y = startY + row * (cardH + 0.12);
      slide.addShape(prs.ShapeType.rect, { x, y, w: cardW, h: cardH, fill: { color: WHITE }, line: { color: ACCENT, width: 1 } });
      slide.addText(card.label, { x, y: y + 0.06, w: cardW, h: 0.28, fontSize: 8, color: GRAY, align: 'center', bold: false });
      slide.addText(String(card.value), { x, y: y + 0.34, w: cardW, h: 0.44, fontSize: 13, bold: true, color: DARK, align: 'center', wrap: true });
    });
  }

  // ─── SLIDE 3: Treatment Means Bar Chart ─────────────────────────────────────
  {
    const slide = prs.addSlide();
    slide.addShape(prs.ShapeType.rect, { x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fill: { color: LIGHT_BG } });
    addHeaderBand(slide, `Treatment Means — ${paramLabel}`, `Mean values with CLD groupings`);

    // Sort treatments by mean descending for display
    const sortedTrts = [...treatmentNames].sort((a, b) => (paramMeansObj[b]?.mean ?? 0) - (paramMeansObj[a]?.mean ?? 0));
    const means = sortedTrts.map(t => parseFloat(fmt(paramMeansObj[t]?.mean ?? 0)));
    const labels = sortedTrts.map(t => {
      const cld = paramMeansObj[t]?.cldLetter || '';
      return `${t}${cld ? ' (' + cld + ')' : ''}`;
    });

    if (means.length > 0) {
      try {
        prs.addChart
          ? slide.addChart(prs.ChartType?.bar || 'bar', [{ name: paramLabel, labels, values: means }], {
              x: 0.3, y: 0.95, w: SLIDE_W - 0.6, h: SLIDE_H - 1.15,
              barDir: 'bar', // horizontal
              barGrouping: 'clustered',
              chartColors: [ACCENT],
              showValue: true,
              valAxisNumFmt: '0.0',
              catAxisLabelFontSize: 9,
              valAxisLabelFontSize: 9,
              dataLabelFontSize: 9,
              dataLabelColor: DARK,
              dataLabelPosition: 'outEnd',
              titleFontSize: 0,
              showTitle: false,
              showLegend: false,
            })
          : null;
      } catch (_e) {
        // Fallback: text table if chart API unavailable
        slide.addText('Chart rendering not available in this environment.', {
          x: 0.5, y: 2, w: SLIDE_W - 1, h: 0.4, fontSize: 11, color: GRAY, align: 'center',
        });
      }
    }
  }

  // ─── SLIDE 4: ANOVA Results Table ───────────────────────────────────────────
  {
    const slide = prs.addSlide();
    slide.addShape(prs.ShapeType.rect, { x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fill: { color: LIGHT_BG } });
    const pVal0 = anova ? (anova.p?.[0] ?? null) : null;
    const isSig = pVal0 !== null && pVal0 <= 0.05;
    addHeaderBand(slide, 'ANOVA Results', isSig ? `Significant at p = ${fmt(pVal0, 4)}` : (pVal0 !== null ? `Not significant (p = ${fmt(pVal0, 4)})` : ''));

    if (anova && !anova.error && Array.isArray(anova.source)) {
      const tableRows = [
        ['Source', 'SS', 'df', 'MS', 'F-value', 'p-value'].map(h => ({
          text: h,
          options: { bold: true, color: WHITE, fill: { color: '1E293B' }, align: 'center', fontSize: 10, fontFace: FONT },
        })),
        ...anova.source.map((src, ri) => {
          const pV = anova.p?.[ri];
          const fV = anova.f?.[ri];
          const rowBg = (src === 'Treatments' && isSig) ? 'DCFCE7' : (ri % 2 === 0 ? 'F1F5F9' : WHITE);
          const vals = [
            src,
            fmt(anova.ss?.[ri]),
            String(anova.df?.[ri] ?? '—'),
            anova.ms?.[ri] != null ? fmt(anova.ms[ri]) : '—',
            fV != null ? fmt(fV, 3) : '—',
            pV != null ? fmt(pV, 4) : '—',
          ];
          return vals.map((val, ci) => ({
            text: String(val),
            options: {
              fill: { color: rowBg },
              color: DARK,
              bold: ci === 0 || (src === 'Treatments' && isSig && ci >= 4),
              align: ci === 0 ? 'left' : 'center',
              fontSize: 10,
              fontFace: FONT,
            },
          }));
        }),
      ];

      slide.addTable(tableRows, {
        x: 0.4, y: 1.1, w: 9.2,
        colW: [2.7, 1.4, 0.8, 1.5, 1.4, 1.4],
        rowH: 0.44,
        border: { pt: 0.75, color: BORDER },
        valign: 'middle',
      });

      // Stats summary card strip
      const statsY = 1.1 + (anova.source.length + 1) * 0.44 + 0.35;
      slide.addShape(prs.ShapeType.rect, {
        x: 0.4, y: statsY, w: 9.2, h: 0.52,
        fill: { color: WHITE },
        line: { color: ACCENT, width: 1 },
      });
      const statsItems = [
        `Grand Mean: ${fmt(anova.grandMean)}`,
        `CV%: ${anova.cv != null ? fmt(anova.cv, 1) + '%' : '—'}`,
        `SEm±: ${fmt(anova.sem)}`,
        `LSD 5%: ${fmt(anova.lsd5)}`,
      ];
      slide.addText(statsItems.join('     |     '), {
        x: 0.4, y: statsY, w: 9.2, h: 0.52,
        fontSize: 10.5, bold: true, color: DARK, align: 'center', valign: 'middle', fontFace: FONT,
      });
    } else {
      slide.addText('Insufficient replicated data for ANOVA.', {
        x: 0.5, y: 2.5, w: SLIDE_W - 1, h: 0.4, fontSize: 12, color: GRAY, align: 'center', fontFace: FONT,
      });
    }
  }

  // ─── SLIDE 5: Statistical Residual Diagnostics (conditional) ───────────────
  const residDiag = reportData.residualDiagnostics || null;
  if (residDiag && typeof residDiag.n === 'number' && residDiag.n >= 4) {
    const slide = prs.addSlide();
    slide.addShape(prs.ShapeType.rect, { x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fill: { color: LIGHT_BG } });
    addHeaderBand(slide, 'Statistical Residual Diagnostics', `n = ${residDiag.n} observations`);

    // ── 1×3 panel grid ────────────────────────────────────────────────────────
    const panelW  = 3.0;
    const panelH  = 2.6;
    const startX  = 0.25;
    const panelY  = 0.95;
    const gutterX = 0.25;

    const panels = [
      {
        title: 'Histogram of Residuals',
        icon: '1.',
        lines: (() => {
          const res = Array.isArray(residDiag.residuals) ? residDiag.residuals : [];
          if (res.length === 0) return ['No residual data'];
          const mn = Math.min(...res);
          const mx = Math.max(...res);
          const mean = res.reduce((s, v) => s + v, 0) / res.length;
          const sd = Math.sqrt(res.reduce((s, v) => s + (v - mean) ** 2, 0) / res.length);
          return [
            `n = ${res.length}`,
            `Min: ${fmt(mn, 3)}`,
            `Max: ${fmt(mx, 3)}`,
            `Mean: ${fmt(mean, 4)}`,
            `SD: ${fmt(sd, 4)}`,
          ];
        })(),
      },
      {
        title: 'Q-Q Plot (Normality)',
        icon: '2.',
        lines: (() => {
          const normLabel = residDiag.normality === 'pass' ? 'PASS' : 'FAIL';
          const normColor = residDiag.normality === 'pass' ? '15803D' : 'B91C1C';
          return [
            `Shapiro-Wilk W: ${fmt(residDiag.shapiroW, 4)}`,
            `p-value: ${fmt(residDiag.shapiroP, 4)}`,
            { text: `Normality: ${normLabel}`, color: normColor },
            '',
            residDiag.normality === 'fail'
              ? 'Consider Kruskal-Wallis'
              : 'Normal distribution assumed',
          ];
        })(),
      },
      {
        title: 'Fitted vs. Residuals',
        icon: '3.',
        lines: (() => {
          const homoLabel = residDiag.homogeneity === 'pass' ? 'PASS' : 'FAIL';
          const homoColor = residDiag.homogeneity === 'pass' ? '15803D' : 'B91C1C';
          return [
            `Levene F: ${fmt(residDiag.leveneF, 4)}`,
            `p-value: ${fmt(residDiag.leveneP, 4)}`,
            { text: `Homogeneity: ${homoLabel}`, color: homoColor },
            '',
            residDiag.homogeneity === 'fail'
              ? 'Variance unequal across groups'
              : 'Variances approximately equal',
          ];
        })(),
      },
    ];

    panels.forEach((panel, pi) => {
      const x = startX + pi * (panelW + gutterX);

      // Panel background card
      slide.addShape(prs.ShapeType.rect, {
        x, y: panelY, w: panelW, h: panelH,
        fill: { color: WHITE },
        line: { color: ACCENT, width: 1.5 },
      });

      // Panel title bar
      slide.addShape(prs.ShapeType.rect, {
        x, y: panelY, w: panelW, h: 0.38,
        fill: { color: ACCENT },
      });
      slide.addText(`${panel.icon} ${panel.title}`, {
        x: x + 0.1, y: panelY + 0.04, w: panelW - 0.2, h: 0.3,
        fontSize: 9, bold: true, color: WHITE, align: 'center',
      });

      // Panel content lines
      let lineY = panelY + 0.46;
      const lineH = 0.32;
      panel.lines.forEach((line) => {
        if (line === '') { lineY += lineH * 0.4; return; }
        const isObj = typeof line === 'object' && line !== null;
        const text  = isObj ? line.text : line;
        const color = isObj ? line.color : DARK;
        slide.addText(String(text), {
          x: x + 0.12, y: lineY, w: panelW - 0.24, h: lineH,
          fontSize: 9, color, align: 'left', wrap: true,
          bold: isObj,
        });
        lineY += lineH;
      });
    });

    // ── Recommendation strip below panels ─────────────────────────────────────
    if (residDiag.recommendation) {
      const recY = panelY + panelH + 0.14;
      slide.addShape(prs.ShapeType.rect, {
        x: startX, y: recY, w: SLIDE_W - startX * 2, h: 0.38,
        fill: { color: 'FFF8E1' },
        line: { color: 'F59E0B', width: 1 },
      });
      slide.addText(`⚠ Recommendation: ${residDiag.recommendation}`, {
        x: startX + 0.1, y: recY + 0.05, w: SLIDE_W - startX * 2 - 0.2, h: 0.28,
        fontSize: 9, color: '92400E', align: 'left', wrap: true,
      });
    }

    // ── Overall assumption summary (bottom-right) ──────────────────────────────
    const overallPass = residDiag.normality === 'pass' && residDiag.homogeneity === 'pass';
    const overallY    = panelY + panelH + (residDiag.recommendation ? 0.6 : 0.14);
    const summaryText = overallPass
      ? '✓ ANOVA assumptions satisfied — parametric results are valid.'
      : '⚠ One or more assumptions failed — interpret ANOVA results with caution.';
    const summaryColor = overallPass ? '1E8C3A' : 'C0392B';
    slide.addText(summaryText, {
      x: startX, y: overallY, w: SLIDE_W - startX * 2, h: 0.3,
      fontSize: 9, bold: true, color: summaryColor, align: 'center',
    });
  }

  // ─── SLIDE 6 (was 5): Treatment Ranking ──────────────────────────────────────
  {
    const slide = prs.addSlide();
    slide.addShape(prs.ShapeType.rect, { x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fill: { color: LIGHT_BG } });
    addHeaderBand(slide, 'Treatment Ranking', `Ranked by ${paramLabel}`);

    const controlNames = treatmentNames.filter(t => {
      const n = t.toLowerCase();
      return n.includes('control') || n.includes('untreated') || n.includes('check');
    });
    const ranked = [...treatmentNames]
      .sort((a, b) => (paramMeansObj[b]?.mean ?? -Infinity) - (paramMeansObj[a]?.mean ?? -Infinity))
      .filter(t => !controlNames.includes(t));
    const allRanked = [...ranked, ...controlNames];

    const maxRows = Math.min(allRanked.length, 9);
    const rankTableRows = [
      ['#', 'Treatment', 'Mean', 'SE', 'CLD', 'Tier'].map(h => ({
        text: h,
        options: { bold: true, color: WHITE, fill: { color: '1E293B' }, align: 'center', fontSize: 9.5, fontFace: FONT },
      })),
      ...allRanked.slice(0, maxRows).map((trt, idx) => {
        const m = paramMeansObj[trt] || {};
        const isCtrl = controlNames.includes(trt);
        const tier = getTier(m.mean ?? 0, isCtrl);
        const rank = isCtrl ? 'UTC' : String(idx + 1);
        const rowBg = idx % 2 === 0 ? 'F1F5F9' : WHITE;
        const vals = [rank, trt, fmt(m.mean), fmt(m.se), m.cldLetter || '—', tier.label];
        return vals.map((val, ci) => ({
          text: String(val),
          options: {
            fill: { color: ci === 5 ? tier.hex : rowBg },
            bold: ci === 0 || ci === 5,
            color: DARK,
            align: ci === 1 ? 'left' : 'center',
            fontSize: ci === 1 ? 9 : 9.5,
            fontFace: FONT,
          },
        }));
      }),
    ];

    slide.addTable(rankTableRows, {
      x: 0.4, y: 1.0, w: 9.2,
      colW: [0.6, 3.6, 1.3, 1.2, 0.9, 1.6],
      rowH: 0.39,
      border: { pt: 0.75, color: BORDER },
      valign: 'middle',
    });
  }

  // ─── SLIDE 7 (was 6): Conclusions ────────────────────────────────────────────
  {
    const slide = prs.addSlide();
    slide.addShape(prs.ShapeType.rect, { x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fill: { color: LIGHT_BG } });
    addHeaderBand(slide, 'Conclusions & Recommendations', meta.projectName || '');

    const pVal0 = anova ? (anova.p?.[0] ?? null) : null;
    const isSig = pVal0 !== null && pVal0 <= 0.05;

    // Top 3 treatments by mean
    const top3 = [...treatmentNames]
      .filter(t => !t.toLowerCase().includes('control') && !t.toLowerCase().includes('untreated'))
      .sort((a, b) => (paramMeansObj[b]?.mean ?? 0) - (paramMeansObj[a]?.mean ?? 0))
      .slice(0, 3);

    const bullets = [];

    if (isSig) {
      const topStr = top3.length > 0 ? top3.join(', ') : 'top-ranked treatments';
      bullets.push({ label: 'STATISTICAL SIGNIFICANCE', text: `Treatments differed significantly (F = ${fmt(anova?.f?.[0], 3)}, p = ${fmt(pVal0, 4)}) — ${topStr} showed highest performance.` });
    } else {
      bullets.push({ label: 'STATISTICAL SIGNIFICANCE', text: `No statistically significant differences detected (p = ${pVal0 !== null ? fmt(pVal0, 4) : '—'}, NS). Further replication is recommended.` });
    }

    if (anova?.cv != null) {
      const cvQuality = anova.cv < 10 ? 'excellent' : anova.cv <= 20 ? 'good' : 'fair/poor';
      bullets.push({ label: 'EXPERIMENTAL PRECISION', text: `Precision was ${cvQuality} (CV = ${fmt(anova.cv, 1)}%).` });
    }

    if (top3.length > 0) {
      const topMeans = top3.map(t => `${t}: ${fmt(paramMeansObj[t]?.mean)}`).join('  |  ');
      bullets.push({ label: 'TOP PERFORMERS', text: topMeans });
    }

    bullets.push({ label: 'REPORT METADATA', text: `Generated on ${meta.reportDate || new Date().toISOString().slice(0, 10)}` });

    bullets.forEach((item, i) => {
      const by = 1.08 + i * 0.96;
      slide.addShape(prs.ShapeType.rect, {
        x: 0.4, y: by, w: 9.2, h: 0.78,
        fill: { color: WHITE },
        line: { color: BORDER, width: 0.75 },
      });
      slide.addShape(prs.ShapeType.rect, {
        x: 0.4, y: by, w: 0.08, h: 0.78,
        fill: { color: ACCENT },
      });
      slide.addText(item.label, {
        x: 0.62, y: by + 0.08, w: 8.8, h: 0.22,
        fontSize: 8, bold: true, color: ACCENT, align: 'left', fontFace: FONT,
      });
      slide.addText(item.text, {
        x: 0.62, y: by + 0.30, w: 8.8, h: 0.42,
        fontSize: 12, color: DARK, align: 'left', wrap: true, fontFace: FONT,
      });
    });
  }

  // ─── SLIDES: Photos — multi-slide 2×3 grid (batch of 6 per slide) ───────────
  const photos = Array.isArray(reportData.photos) ? reportData.photos : [];
  if (options.includePhotos !== false && photos.length > 0) {
    await renderPhotoSlides(prs, reportData, { addHeaderBand, LIGHT_BG, GRAY, SLIDE_W, SLIDE_H });
  }

  // ─── SLIDE: Audit Trail ──────────────────────────────────────────────────────
  {
    const auditTrail = reportData.auditTrail || {};
    const slide = prs.addSlide();
    slide.addShape(prs.ShapeType.rect, { x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fill: { color: LIGHT_BG } });
    addHeaderBand(slide, 'Report Audit Trail', 'Traceability record for this generated report');

    // Build rows: field name / value pairs
    const auditRows = [
      ['Report UUID',            auditTrail.reportUUID            || '—'],
      ['Generated On',           auditTrail.generatedOn           || '—'],
      ['Generated By (Name)',    auditTrail.generatedBy?.name     || '—'],
      ['Generated By (Email)',   auditTrail.generatedBy?.email    || '—'],
      ['App Version',            auditTrail.appVersion            || '—'],
      ['Stats Engine Version',   auditTrail.statsEngineVersion    || '—'],
      ['Report Template',        auditTrail.reportTemplate        || '—'],
      ['Project Name',           auditTrail.projectName           || '—'],
      ['Project ID',             auditTrail.projectId             || '—'],
    ];

    const auditTableRows = [
      ['Field', 'Value'].map(h => ({
        text: h,
        options: { bold: true, color: WHITE, fill: { color: '1E293B' }, align: 'left', fontSize: 9.5, fontFace: FONT },
      })),
      ...auditRows.map(([field, value], ri) => [
        {
          text: String(field),
          options: { bold: true, color: DARK, fill: { color: ri % 2 === 0 ? 'F1F5F9' : WHITE }, align: 'left', fontSize: 9, fontFace: FONT },
        },
        {
          text: String(value),
          options: { color: DARK, fill: { color: ri % 2 === 0 ? 'F1F5F9' : WHITE }, align: 'left', fontSize: 9, fontFace: FONT },
        },
      ]),
    ];

    slide.addTable(auditTableRows, {
      x: 0.4, y: 1.0, w: 9.2,
      colW: [3.2, 6.0],
      rowH: 0.37,
      border: { pt: 0.75, color: BORDER },
      valign: 'middle',
    });
  }

  // ─── Download ────────────────────────────────────────────────────────────────
  const dateStr  = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const filename = `${safeName(meta.projectName)}_${safeName(category)}_Trial_Summary_${dateStr}.pptx`;
  prs.writeFile({ fileName: filename });
}
