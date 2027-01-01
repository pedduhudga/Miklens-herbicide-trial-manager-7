/**
 * institutionalReportRenderer.js
 *
 * Clean, human-friendly, minimalist Field Trial Report generator (PDF & DOCX).
 * Includes ONLY genuine data actually recorded in the app.
 *
 * Strictly omits:
 * - Fake Report Numbers, Document Numbers, Protocol References, SOP Codes, Official Issue Dates
 * - Fake OECD/CIBRC compliance statements and fake review board seals
 * - Unrecorded Biomass tables, unrecorded Phytotoxicity scales, and filler protocol pages
 * - Duplicate species rows and hardcoded response claims
 * - Misleading units (uses actual % cover / metric label, never fake weeds/m²)
 */

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { loadReportImageAsDataUrl } from '../utils/photoUtils.js';
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  ImageRun,
  Table,
  TableRow,
  TableCell,
  AlignmentType,
  WidthType,
  BorderStyle,
  ShadingType,
  VerticalAlign,
  PageBreak,
  Header,
  Footer,
  PageNumber,
} from 'docx';
import { saveAs } from 'file-saver';

// ─── Minimalist Human-Friendly Palette (matches Simple Clean PDF) ─────────────
const ACCENT_RGB     = [31, 95, 74];      // Calm muted forest green (#1F5F4A)
const TEXT_RGB       = [24, 32, 44];      // Crisp charcoal (#18202C)
const MUTED_RGB      = [95, 108, 123];    // Soft slate grey (#5F6C7B)
const BORDER_RGB     = [212, 218, 224];   // Hairline neutral border (#D4DAE0)
const HEADER_BG_RGB  = [241, 245, 244];   // Subtle sage-grey table header (#F1F5F4)
const ALT_ROW_RGB    = [249, 250, 251];   // Very light zebra tint (#F9FAFB)

const HEX_ACCENT     = '1F5F4A';
const HEX_TEXT       = '18202C';
const HEX_MUTED      = '5F6C7B';
const HEX_BORDER     = 'D4DAE0';
const HEX_HEADER_BG  = 'F1F5F4';
const HEX_ALT_ROW    = 'F9FAFB';
const DOCX_FONT      = 'Calibri';

function safeFileName(str) {
  return String(str || 'Trial_Report').replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 60);
}

function isMeaningful(val) {
  if (val === null || val === undefined) return false;
  const s = String(val).trim();
  if (!s) return false;
  return !['—', '-', 'n/a', 'na', 'not recorded', 'not specified', 'none', 'nil'].includes(s.toLowerCase());
}

function unitForCategory(cat) {
  if (cat === 'pesticide' || cat === 'insecticide') return '';
  if (cat === 'fungicide') return '%';
  if (cat === 'nutrition' || cat === 'biostimulant') return '';
  return '%';
}

function formatMetric(val, cat) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  const u = unitForCategory(cat);
  return u ? `${n.toFixed(1)}${u}` : `${n.toFixed(1)}`;
}

function addImgSafe(doc, data, x, y, w, h) {
  if (!data || !w || !h) return false;
  try {
    doc.addImage(data, data.startsWith('data:image/png') ? 'PNG' : 'JPEG', x, y, w, h);
    return true;
  } catch {
    try {
      doc.addImage(data, 'JPEG', x, y, w, h);
      return true;
    } catch {
      return false;
    }
  }
}

function buildTrialDetailRows(reportData) {
  const dc = reportData.docControl || {};
  const cat = (reportData.category || 'herbicide').toLowerCase();
  const treatments = reportData.treatments || [];
  const rows = [];

  const add = (label, value) => {
    if (isMeaningful(value)) rows.push([label, String(value).trim()]);
  };

  if (dc.isNonCrop) {
    add('Site Type', dc.siteType || dc.crop);
  } else {
    add('Crop', dc.cropDisplay || dc.crop);
  }
  add('Test Product', dc.productName);
  if (treatments.length > 0 && isMeaningful(treatments[0].dosePerLitre) && treatments[0].dosePerLitre !== 'As recommended') {
    add('Dosage', treatments[0].dosePerLitre);
  }
  const locationIsCoords = /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(String(dc.locationName || '').trim());
  const hasLatLon = isMeaningful(dc.latitude) && isMeaningful(dc.longitude);
  const formattedGps = hasLatLon
    ? (() => {
        const latNum = Number(String(dc.latitude).replace(/[^0-9.\-]/g, ''));
        const lonNum = Number(String(dc.longitude).replace(/[^0-9.\-]/g, ''));
        return (Number.isFinite(latNum) && Number.isFinite(lonNum))
          ? `${latNum.toFixed(6)}, ${lonNum.toFixed(6)}`
          : `${dc.latitude}, ${dc.longitude}`;
      })()
    : '';
  if (!locationIsCoords) {
    add('Location', dc.locationName);
  }
  if (formattedGps) {
    add('GPS Coordinates', formattedGps);
  } else if (locationIsCoords) {
    add('GPS Coordinates', dc.locationName);
  }
  add('Trial Date', dc.reportDate);
  add('Design', dc.studyDesign);
  add('Replications', dc.replications);
  if (treatments.length > 1) add('Treatments', String(treatments.length));
  add('Plot Size', dc.treatmentPlotArea);
  add('Application Method', dc.applicationMethod);
  add('Application Timing', dc.applicationTiming);
  add('Carrier / Water Volume', dc.sprayVolume);
  add('Nozzle', dc.nozzleType);
  add('Target Stage', dc.weedGrowthStage);
  add('Climate Zone', dc.climateZone);
  add('Tillage', dc.tillageType);
  add('Soil Profile', dc.soilProfile);
  if (cat === 'herbicide') {
    add('Target Weeds', reportData.hasRecordedFlora ? reportData.weedFloraTable.map(w => w.scientificName).join(', ') : '');
  } else if (reportData.hasRecordedFlora) {
    add('Target', reportData.weedFloraTable.map(w => w.scientificName).join(', '));
  }
  add('Investigator', dc.preparedBy);
  if (isMeaningful(dc.state) || isMeaningful(dc.country)) {
    add('Region', [dc.state, dc.country].filter(isMeaningful).join(', '));
  }
  add('Status', dc.status);
  if (isMeaningful(dc.finalControlDuration)) {
    add('Control Duration', `${dc.finalControlDuration}${/day|daa|dat/i.test(String(dc.finalControlDuration)) ? '' : ' days'}`);
  }
  if (isMeaningful(dc.finalizationDate)) {
    add('Finalized On', dc.finalizationDate);
  }
  if (isMeaningful(dc.result) && dc.result !== 'Pending Evaluation') {
    add('Result', dc.result);
  }
  return rows;
}

function buildSummaryParagraph(reportData) {
  const dc = reportData.docControl || {};
  const cat = (reportData.category || 'herbicide').toLowerCase();
  const p = reportData.statistics?.progression || {};
  const timeline = reportData.treatmentTimeline || [];
  const isNut = cat === 'nutrition' || cat === 'biostimulant';
  const product = dc.productName || 'the test treatment';
  const site = dc.isNonCrop ? (dc.siteType || 'an open field plot') : (dc.cropDisplay || 'the trial crop');
  const firstObs = timeline[0];
  const lastObs = timeline[timeline.length - 1];
  const u = unitForCategory(cat);

  const parts = [];
  if (reportData.hasRecordedFlora) {
    const names = reportData.weedFloraTable.slice(0, 3).map(w => w.scientificName).join(', ');
    parts.push(`This report summarizes field observations for ${product} evaluated on ${site} targeting ${names}.`);
  } else {
    parts.push(`This report summarizes field observations for ${product} evaluated on ${site}.`);
  }

  if (timeline.length > 0 && firstObs && lastObs) {
    if (isNut) {
      parts.push(
        `Observations were recorded from ${firstObs.daa} DAA to ${lastObs.daa} DAA. ` +
        `The peak recorded change was ${p.peakControl.toFixed(1)}% at ${p.peakDaa} DAA.`
      );
    } else {
      const metricNoun = cat === 'fungicide'
        ? 'disease severity'
        : (cat === 'pesticide' || cat === 'insecticide')
          ? 'pest count'
          : 'total weed cover';
      const directionVerb = p.finalCover < p.baselineCover
        ? 'decreased'
        : p.finalCover > p.baselineCover
          ? 'increased'
          : 'changed';
      parts.push(
        `Across ${timeline.length} observation${timeline.length === 1 ? '' : 's'} ` +
        `(${firstObs.daa} to ${lastObs.daa} DAA), ${metricNoun} ${directionVerb} from ` +
        `${p.baselineCover.toFixed(1)}${u} to ${p.finalCover.toFixed(1)}${u} ` +
        `(net change: ${p.netReduction.toFixed(1)}%). ` +
        `Peak recorded control was ${p.peakControl.toFixed(1)}% at ${p.peakDaa} DAA.`
      );
    }
  }

  if (reportData.hasPhytotoxicityData) {
    parts.push(
      `Crop phytotoxicity was scored at ${p.phytoScore.toFixed(1)} / 10 (${p.phytoDesc?.injuryLevel || 'Recorded'}).`
    );
  }

  if (isMeaningful(dc.userConclusion)) {
    parts.push(dc.userConclusion.trim());
  }

  return parts.join(' ');
}

function buildPlainStatus(obs, cat) {
  if (!obs || Number(obs.daa || 0) === 0) return 'Baseline';
  const ctrl = Number(obs.controlPct || 0);
  if (cat === 'nutrition' || cat === 'biostimulant') {
    return ctrl >= 20 ? 'Strong response' : ctrl > 0 ? 'Positive response' : 'Stable';
  }
  if (ctrl >= 80) return 'High control';
  if (ctrl >= 60) return 'Moderate control';
  if (ctrl >= 30) return 'Partial control';
  return 'Low control';
}

function drawCleanProgressChart(doc, reportData, x, y, w, h) {
  const timeline = reportData.treatmentTimeline || [];
  const cat = (reportData.category || 'herbicide').toLowerCase();
  const points = timeline
    .filter(t => t.daa !== undefined && t.daa !== null)
    .map(t => ({ daa: Number(t.daa), val: Math.max(0, Math.min(100, Number(t.controlPct || 0))) }))
    .sort((a, b) => a.daa - b.daa);

  // Clean bordered white chart frame
  doc.setFillColor(255, 255, 255);
  doc.rect(x, y, w, h, 'F');
  doc.setDrawColor(...BORDER_RGB);
  doc.setLineWidth(0.3);
  doc.rect(x, y, w, h, 'D');

  if (points.length < 2) {
    doc.setFontSize(8);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(...MUTED_RGB);
    doc.text('Not enough observation dates to plot a progression chart.', x + w / 2, y + h / 2 + 1, { align: 'center' });
    return;
  }

  const labelTitle = (cat === 'nutrition' || cat === 'biostimulant')
    ? 'Response Over Time (%)'
    : 'Control Over Time (%)';
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...TEXT_RGB);
  doc.text(labelTitle, x + 5, y + 6);

  const left = x + 15;
  const right = x + w - 10;
  const top = y + 12;
  const bottom = y + h - 9;
  const pw = right - left;
  const ph = bottom - top;

  // Grid lines & Y-axis labels
  [0, 25, 50, 75, 100].forEach(tick => {
    const ty = bottom - (tick / 100) * ph;
    doc.setDrawColor(232, 236, 240);
    doc.setLineWidth(0.2);
    doc.line(left, ty, right, ty);
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...MUTED_RGB);
    doc.text(`${tick}%`, left - 2, ty + 2, { align: 'right' });
  });

  // Axes
  doc.setDrawColor(...BORDER_RGB);
  doc.setLineWidth(0.35);
  doc.line(left, top, left, bottom);
  doc.line(left, bottom, right, bottom);

  const minDaa = points[0].daa;
  const maxDaa = Math.max(minDaa + 1, points[points.length - 1].daa);
  const gx = (d) => left + ((d - minDaa) / (maxDaa - minDaa)) * pw;
  const gy = (v) => bottom - (v / 100) * ph;

  // Line
  doc.setDrawColor(...ACCENT_RGB);
  doc.setLineWidth(0.75);
  for (let i = 0; i < points.length - 1; i++) {
    doc.line(gx(points[i].daa), gy(points[i].val), gx(points[i + 1].daa), gy(points[i + 1].val));
  }

  // Points & labels
  points.forEach(pt => {
    const px = gx(pt.daa);
    const py = gy(pt.val);
    doc.setFillColor(...ACCENT_RGB);
    doc.circle(px, py, 1.3, 'F');
    doc.setFillColor(255, 255, 255);
    doc.circle(px, py, 0.55, 'F');

    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...TEXT_RGB);
    if (pt.daa === minDaa && pt.val <= 5) {
      doc.text(`${pt.val.toFixed(1)}%`, px + 4.5, py - 3.0, { align: 'left' });
    } else {
      const ly = pt.val >= 86 ? py + 4.2 : py - 2.4;
      doc.text(`${pt.val.toFixed(1)}%`, px, ly, { align: 'center' });
    }

    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...MUTED_RGB);
    doc.text(`${pt.daa} DAA`, px, bottom + 4.5, { align: 'center' });
  });
}

function pdfSectionTitle(doc, text, y, ph, minSpace = 44) {
  let cy = y;
  if (cy > ph - minSpace) {
    doc.addPage();
    cy = 20;
  }
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...ACCENT_RGB);
  doc.text(text, 14, cy);
  doc.setDrawColor(...BORDER_RGB);
  doc.setLineWidth(0.35);
  doc.line(14, cy + 1.8, doc.internal.pageSize.getWidth() - 14, cy + 1.8);
  return cy + 6;
}

function computeDerivedMetrics(timeline = []) {
  const pts = timeline
    .filter(t => t && Number.isFinite(Number(t.daa)) && Number.isFinite(Number(t.controlPct)))
    .map(t => ({ daa: Number(t.daa), controlPct: Number(t.controlPct) }))
    .sort((a, b) => a.daa - b.daa);

  if (pts.length < 2) {
    return { twaControl: null, peakToFinalDelta: null, regrowthRatePerDay: null, peakDaa: null, peakControl: null, finalDaa: null, finalControl: null, durationDays: null };
  }

  let peak = pts[0];
  for (const pt of pts) {
    if (pt.controlPct >= peak.controlPct) peak = pt;
  }
  const first = pts[0];
  const last = pts[pts.length - 1];
  const durationDays = last.daa - first.daa;

  let twaControl = null;
  if (durationDays > 0) {
    let auc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const dt = pts[i + 1].daa - pts[i].daa;
      if (dt > 0) {
        auc += ((pts[i].controlPct + pts[i + 1].controlPct) / 2) * dt;
      }
    }
    twaControl = auc / durationDays;
  }

  const postPeakDays = last.daa - peak.daa;
  const peakToFinalDelta = last.controlPct - peak.controlPct;
  const regrowthRatePerDay = postPeakDays > 0 && peakToFinalDelta < 0
    ? Math.abs(peakToFinalDelta) / postPeakDays
    : null;

  return {
    twaControl,
    peakToFinalDelta,
    regrowthRatePerDay,
    peakDaa: peak.daa,
    peakControl: peak.controlPct,
    finalDaa: last.daa,
    finalControl: last.controlPct,
    durationDays,
  };
}

function applyCleanPdfFooters(doc, titleText) {
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const total = doc.internal.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setDrawColor(...BORDER_RGB);
    doc.setLineWidth(0.25);
    doc.line(14, ph - 12, pw - 14, ph - 12);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...MUTED_RGB);
    doc.text(titleText, 14, ph - 7.5);
    doc.text(`Page ${i} of ${total}`, pw - 14, ph - 7.5, { align: 'right' });
  }
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * CLEAN, SIMPLE, HUMAN-FRIENDLY PDF REPORT
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function generateInstitutionalPDF(reportData, options = {}) {
  const sec = {
    includeTrialDetails: true,
    includeWeather: true,
    includeSummary: true,
    includeSpecies: true,
    includeSpeciesMatrix: true,
    includeNutrition: true,
    includeMicroclimate: true,
    includeComparison: true,
    includeHarvest: true,
    includeChart: true,
    includeTimeline: true,
    includePhotos: true,
    includeSignOff: true,
    ...(options?.sections || {}),
  };
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const contentW = pw - 28;

  const dc = reportData.docControl || {};
  const cat = (reportData.category || 'herbicide').toLowerCase();
  const p = reportData.statistics?.progression || { baselineCover: 0, finalCover: 0, netReduction: 0, peakControl: 0, peakDaa: 0, phytoScore: 0 };
  const timeline = reportData.treatmentTimeline || [];
  const u = unitForCategory(cat);
  const isNut = cat === 'nutrition' || cat === 'biostimulant';

  const productLabel = dc.productName || 'Field Trial';
  const contextLabel = dc.isNonCrop ? (dc.siteType || 'Open Field') : (dc.cropDisplay || dc.crop || '');
  const reportTitle = (options?.customTitle && options.customTitle.trim())
    ? options.customTitle.trim()
    : (contextLabel ? `${productLabel} — ${contextLabel}` : productLabel);

  // Dynamic sequential section numbering — never skips or leaves gaps
  let pdfSecNo = 0;
  const nextPdfTitle = (label) => `${++pdfSecNo}. ${label}`;
  let currentPhotosSecNo = null;

  // ── Header (Minimalist, zero fake report numbers/SOPs) ─────────────────────
  let y = 16;
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...ACCENT_RGB);
  doc.text('MIKLENS BIO RESEARCH & DEVELOPMENT', 14, y);

  doc.setDrawColor(...ACCENT_RGB);
  doc.setLineWidth(0.7);
  doc.line(14, y + 2.5, pw - 14, y + 2.5);
  y += 10;

  doc.setFontSize(17);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...TEXT_RGB);
  const titleLines = doc.splitTextToSize(reportTitle, contentW);
  doc.text(titleLines, 14, y);
  y += titleLines.length * 6.8;

  const locationIsCoordsHeader = /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(String(dc.locationName || '').trim());
  const headerLocation = (() => {
    if (locationIsCoordsHeader && isMeaningful(dc.latitude) && isMeaningful(dc.longitude)) {
      const latNum = Number(String(dc.latitude).replace(/[^0-9.\-]/g, ''));
      const lonNum = Number(String(dc.longitude).replace(/[^0-9.\-]/g, ''));
      if (Number.isFinite(latNum) && Number.isFinite(lonNum)) {
        return `${latNum.toFixed(6)}, ${lonNum.toFixed(6)}`;
      }
    }
    return isMeaningful(dc.locationName) ? dc.locationName : '';
  })();
  const subtitleParts = [
    cat.charAt(0).toUpperCase() + cat.slice(1) + ' Field Trial Report',
    headerLocation,
    isMeaningful(dc.reportDate) ? dc.reportDate : '',
  ].filter(Boolean);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...MUTED_RGB);
  doc.text(subtitleParts.join('  •  '), 14, y);
  y += 9;

  // ── 1. Trial Details ───────────────────────────────────────────────────────
  const detailRows = buildTrialDetailRows(reportData);
  if (sec.includeTrialDetails && detailRows.length > 0) {
    y = pdfSectionTitle(doc, nextPdfTitle('Trial Details'), y, ph);
    const pairedRows = [];
    for (let i = 0; i < detailRows.length; i += 2) {
      const left = detailRows[i];
      const right = detailRows[i + 1] || ['', ''];
      pairedRows.push([left[0], left[1], right[0], right[1]]);
    }
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      tableWidth: contentW,
      body: pairedRows,
      theme: 'grid',
      styles: { fontSize: 8.2, cellPadding: 2.3, lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB },
      alternateRowStyles: { fillColor: ALT_ROW_RGB },
      columnStyles: {
        0: { cellWidth: 32, fontStyle: 'bold', textColor: MUTED_RGB },
        1: { cellWidth: 59 },
        2: { cellWidth: 32, fontStyle: 'bold', textColor: MUTED_RGB },
        3: { cellWidth: 59 },
      },
    });
    y = doc.lastAutoTable.finalY + 7;
  }

  // ── Weather (only if genuinely recorded) ───────────────────────────────────
  const w = dc.weather || {};
  const obs0 = timeline.find(t => Number(t.daa) === 0);
  const rainfastAt0 = obs0 && isMeaningful(obs0.rainfastnessRisk) ? String(obs0.rainfastnessRisk) : null;
  const weatherPairs = [
    ['Temperature', isMeaningful(w.temperature) ? `${w.temperature} °C` : null],
    ['Humidity', isMeaningful(w.humidity) ? `${w.humidity}%` : null],
    ['Wind Speed', isMeaningful(w.wind) ? `${w.wind} km/h` : null],
    ['Rainfall', isMeaningful(w.rain) ? `${w.rain} mm` : null],
    ['Rainfastness (0 DAA)', rainfastAt0],
  ].filter(([, val]) => val !== null);

  if (sec.includeWeather && weatherPairs.length > 0) {
    y = pdfSectionTitle(doc, nextPdfTitle('Weather Conditions (Trial Setup)'), y, ph);
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      tableWidth: contentW,
      head: [weatherPairs.map(([label]) => label)],
      body: [weatherPairs.map(([, val]) => val)],
      theme: 'grid',
      headStyles: { fillColor: HEADER_BG_RGB, textColor: TEXT_RGB, fontStyle: 'bold', fontSize: 8, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2 },
      styles: { fontSize: 8.5, cellPadding: 2.3, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB },
    });
    y = doc.lastAutoTable.finalY + 7;
  }

  // ── 2. Key Findings & Summary ──────────────────────────────────────────────
  if (sec.includeSummary) {
  y = pdfSectionTitle(doc, nextPdfTitle('Summary & Key Results'), y, ph);
  const summaryRows = [];
  const derived = computeDerivedMetrics(timeline);
  if (timeline.length > 0) {
    summaryRows.push([
      isNut ? 'Peak Response' : 'Peak Control',
      `${p.peakControl.toFixed(1)}%`,
      p.peakDaa ? `Recorded at ${p.peakDaa} DAA` : '—',
    ]);
    summaryRows.push([
      isNut ? 'Baseline to Final' : 'Overall Change',
      `${p.baselineCover.toFixed(1)}${u} to ${p.finalCover.toFixed(1)}${u}`,
      `Net ${isNut ? 'change' : 'reduction'}: ${p.netReduction.toFixed(1)}%`,
    ]);
    if (!isNut && derived.peakToFinalDelta !== null && derived.finalDaa > derived.peakDaa) {
      const deltaStr = `${derived.peakToFinalDelta >= 0 ? '+' : ''}${derived.peakToFinalDelta.toFixed(1)} pp`;
      const rateStr = derived.regrowthRatePerDay !== null
        ? `; ~${derived.regrowthRatePerDay.toFixed(1)} pp/day regrowth`
        : '';
      summaryRows.push([
        'Peak to Final Shift',
        `${derived.peakControl.toFixed(1)}% to ${derived.finalControl.toFixed(1)}%`,
        `${derived.peakDaa} to ${derived.finalDaa} DAA (${deltaStr}${rateStr})`,
      ]);
    }
    if (!isNut && derived.twaControl !== null && derived.durationDays > 0) {
      summaryRows.push([
        'Time-Weighted Control',
        `${derived.twaControl.toFixed(1)}%`,
        `Trapezoidal AUC / ${derived.durationDays} days`,
      ]);
    }
  }
  if (reportData.hasPhytotoxicityData) {
    summaryRows.push([
      'Crop Phytotoxicity',
      `${p.phytoScore.toFixed(1)} / 10`,
      p.phytoDesc?.injuryLevel || 'Recorded',
    ]);
  }
  if (summaryRows.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      tableWidth: contentW,
      head: [['Metric', 'Value', 'Notes']],
      body: summaryRows,
      theme: 'grid',
      headStyles: { fillColor: HEADER_BG_RGB, textColor: TEXT_RGB, fontStyle: 'bold', fontSize: 8.2, lineColor: BORDER_RGB, lineWidth: 0.2 },
      styles: { fontSize: 8.5, cellPadding: 2.4, lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB },
      columnStyles: {
        0: { cellWidth: 46, fontStyle: 'bold' },
        1: { cellWidth: 46, halign: 'center', fontStyle: 'bold', textColor: ACCENT_RGB },
        2: { cellWidth: 90, textColor: MUTED_RGB },
      },
    });
    y = doc.lastAutoTable.finalY + 4;
  }

  const summaryText = buildSummaryParagraph(reportData);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...TEXT_RGB);
  const sLines = doc.splitTextToSize(summaryText, contentW);
  if (y + sLines.length * 4.6 > ph - 18) { doc.addPage(); y = 20; }
  doc.text(sLines, 14, y + 1);
  y += sLines.length * 4.6 + 4;

  // Regrowth / finalization clarity (strictly from saved DB fields)
  if (String(dc.status || '').toLowerCase() === 'finalized') {
    const spRows = reportData.speciesByDaa || [];
    const spDaasAll = reportData.speciesMatrixDaas || [];
    const finalDaaVal = spDaasAll.length > 0 ? spDaasAll[spDaasAll.length - 1] : (timeline.length > 0 ? timeline[timeline.length - 1].daa : null);
    const regrowthSp = spRows.find(r => /regrowth/i.test(String(r.latestStatus || '')));
    if (regrowthSp && finalDaaVal !== null) {
      const cov = regrowthSp.byDaa?.[finalDaaVal];
      const covText = (cov !== undefined && cov !== null) ? ` (${Number(cov).toFixed(1)}% cover)` : '';
      const rLine = `Trial finalized at ${finalDaaVal} DAA with active regrowth noted in ${regrowthSp.species}${covText}, indicating the end of effective control duration.`;
      doc.setFontSize(8.2);
      doc.setFont('helvetica', 'italic');
      doc.setTextColor(...TEXT_RGB);
      const rLines = doc.splitTextToSize(rLine, contentW);
      if (y + rLines.length * 4.2 > ph - 18) { doc.addPage(); y = 20; }
      doc.text(rLines, 14, y + 1);
      y += rLines.length * 4.2 + 3;
    }
  }

  // Non-replicated single-plot methodology note
  if (/non-replicated|single plot/i.test(String(dc.replications || ''))) {
    const mNote = 'Note: Single-plot non-replicated screening trial; observed control (%) is calculated relative to the 0 DAA pre-treatment baseline rather than a concurrent untreated control (UTC).';
    doc.setFontSize(7.8);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(...MUTED_RGB);
    const mLines = doc.splitTextToSize(mNote, contentW);
    if (y + mLines.length * 3.8 > ph - 18) { doc.addPage(); y = 20; }
    doc.text(mLines, 14, y + 1);
    y += mLines.length * 3.8 + 4;
  } else {
    y += 2;
  }
  }

  // ── 3. Recorded Target Species (deduplicated, ONLY if recorded) ────────────
  if (sec.includeSpecies && reportData.hasRecordedFlora && reportData.weedFloraTable.length > 0) {
    y = pdfSectionTitle(doc, nextPdfTitle(cat === 'herbicide' ? 'Observed Weed Species' : 'Recorded Targets'), y, ph);
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      tableWidth: contentW,
      head: [['#', 'Scientific Name', 'Common Name', 'Family', 'Type']],
      body: reportData.weedFloraTable.map(sp => [
        String(sp.sNo),
        sp.scientificName,
        sp.commonName || '—',
        sp.botanicalFamily || '—',
        sp.habit || '—',
      ]),
      theme: 'grid',
      headStyles: { fillColor: HEADER_BG_RGB, textColor: TEXT_RGB, fontStyle: 'bold', fontSize: 8, lineColor: BORDER_RGB, lineWidth: 0.2 },
      styles: { fontSize: 8, cellPadding: 2.1, lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB },
      alternateRowStyles: { fillColor: ALT_ROW_RGB },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center' },
        1: { cellWidth: 48, fontStyle: 'italic' },
        2: { cellWidth: 50 },
        3: { cellWidth: 42 },
        4: { cellWidth: 32 },
      },
    });
    y = doc.lastAutoTable.finalY + 7;
  }

  // ── 3b. Species-by-DAA Cover Progression (from real weedDetails) ───────────
  const spMatrix = reportData.speciesByDaa || [];
  const spDaas = reportData.speciesMatrixDaas || [];
  if (sec.includeSpeciesMatrix && spMatrix.length > 0 && spDaas.length > 0 && cat === 'herbicide') {
    y = pdfSectionTitle(doc, nextPdfTitle('Weed Cover by Species (%)'), y, ph, Math.min(72, 34 + Math.min(spMatrix.length, 4) * 9));
    const shownDaas = spDaas.slice(0, 6);
    const baseDaa = spDaas[0];
    const lastSpDaa = spDaas[spDaas.length - 1];
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14, bottom: 18 },
      tableWidth: contentW,
      head: [['Species', ...shownDaas.map(d => `${d} DAA`), 'Reduction', 'Status']],
      body: spMatrix.map(row => {
        const initVal = row.byDaa[baseDaa];
        const endVal = row.byDaa[lastSpDaa];
        const hasReduction = initVal !== undefined && endVal !== undefined && Number(initVal) > 0 && lastSpDaa !== baseDaa;
        const redPct = hasReduction ? `${(((Number(initVal) - Number(endVal)) / Number(initVal)) * 100).toFixed(1)}%` : '—';
        return [
          row.species,
          ...shownDaas.map(d => row.byDaa[d] !== undefined ? `${Number(row.byDaa[d]).toFixed(1)}%` : '—'),
          redPct,
          row.latestStatus || '—',
        ];
      }),
      theme: 'grid',
      rowPageBreak: 'avoid',
      headStyles: { fillColor: HEADER_BG_RGB, textColor: TEXT_RGB, fontStyle: 'bold', fontSize: 7.8, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2 },
      styles: { fontSize: 7.6, cellPadding: 2, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB },
      alternateRowStyles: { fillColor: ALT_ROW_RGB },
      columnStyles: { 0: { halign: 'left', fontStyle: 'italic' } },
    });
    y = doc.lastAutoTable.finalY + 7;
  }

  // ── 3c. Nutrition Assessment Metrics (only if recorded) ────────────────────
  const nutRows = reportData.nutritionTimeline || [];
  if (sec.includeNutrition && nutRows.length > 0 && (cat === 'nutrition' || cat === 'biostimulant')) {
    y = pdfSectionTitle(doc, nextPdfTitle('Crop Nutrition & Vigor Measurements'), y, ph);
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      tableWidth: contentW,
      head: [['DAA', 'Vigor', 'Canopy %', 'Height', 'Leaf Color', 'Chlorosis %', 'Deficiency']],
      body: nutRows.map(r => [
        String(r.daa),
        r.visualVigor !== null ? String(r.visualVigor) : '—',
        r.canopyCoveragePct !== null ? `${r.canopyCoveragePct}%` : '—',
        r.plantHeight !== null ? String(r.plantHeight) : '—',
        r.leafColorScore !== null ? String(r.leafColorScore) : '—',
        r.chlorosisIncidencePct !== null ? `${r.chlorosisIncidencePct}%` : '—',
        r.deficiencySign || '—',
      ]),
      theme: 'grid',
      headStyles: { fillColor: HEADER_BG_RGB, textColor: TEXT_RGB, fontStyle: 'bold', fontSize: 7.6, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2 },
      styles: { fontSize: 7.6, cellPadding: 2, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB },
      alternateRowStyles: { fillColor: ALT_ROW_RGB },
    });
    y = doc.lastAutoTable.finalY + 7;
  }

  // ── 3d. Observation Weather & Soil Microclimate (only if recorded) ─────────
  const microRows = reportData.microclimateTimeline || [];
  if (sec.includeMicroclimate && microRows.length > 0) {
    y = pdfSectionTitle(doc, nextPdfTitle('Weather & Soil Microclimate (Per Observation)'), y, ph);
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      tableWidth: contentW,
      head: [['DAA', 'Temp (°C)', 'RH (%)', 'Soil Temp', 'Soil Moist.', 'Cum. Rain', 'GDD (base 10°C)', 'Rainfast']],
      body: microRows.map(r => [
        String(r.daa),
        r.weatherTemp !== null ? String(r.weatherTemp) : '—',
        r.weatherHumidity !== null ? String(r.weatherHumidity) : '—',
        r.soilTemp !== null ? `${r.soilTemp}°C` : '—',
        r.soilMoisture !== null ? `${r.soilMoisture}%` : '—',
        r.cumulativeRainSinceApp !== null ? `${r.cumulativeRainSinceApp} mm` : '—',
        r.gddSinceApp !== null ? String(r.gddSinceApp) : '—',
        r.rainfastnessRisk || '—',
      ]),
      theme: 'grid',
      headStyles: { fillColor: HEADER_BG_RGB, textColor: TEXT_RGB, fontStyle: 'bold', fontSize: 7.4, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2 },
      styles: { fontSize: 7.4, cellPadding: 1.9, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB },
      alternateRowStyles: { fillColor: ALT_ROW_RGB },
    });
    y = doc.lastAutoTable.finalY + 7;
    const mismatchedDaas = microRows
      .filter(r => r.weatherFetchedForDate && r.obsDate && String(r.weatherFetchedForDate).slice(0, 10) !== String(r.obsDate).slice(0, 10))
      .map(r => `${r.daa} DAA (fetched ${String(r.weatherFetchedForDate).slice(0, 10)})`);
    if (mismatchedDaas.length > 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7.5);
      doc.setTextColor(...MUTED_RGB);
      const note = `Note: Stored weather snapshot date differs from observation date for ${mismatchedDaas.join(', ')}.`;
      const lines = doc.splitTextToSize(note, contentW);
      doc.text(lines, 14, y - 3);
      y += lines.length * 3.5 + 2;
    }
  }

  // ── 4. Treatment Comparison (ONLY if multiple treatments exist) ────────────
  const tMetrics = reportData.treatmentMetrics || [];
  if (sec.includeComparison && tMetrics.length > 1) {
    y = pdfSectionTitle(doc, nextPdfTitle('Treatment Comparison'), y, ph);
    const intervals = (reportData.assessmentIntervals || []).slice(0, 4);
    const headRow = ['Treatment', 'Dosage', '0 DAA', ...intervals.map(d => `${d} DAA`)];
    const bodyRows = tMetrics.map(t => [
      t.productName,
      t.dose || '—',
      formatMetric(t.density?.pre, cat),
      ...intervals.map(d => (t.density?.byDaa?.[d] !== undefined && t.density?.byDaa?.[d] !== null) ? formatMetric(t.density.byDaa[d], cat) : '—'),
    ]);
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      tableWidth: contentW,
      head: [headRow],
      body: bodyRows,
      theme: 'grid',
      headStyles: { fillColor: HEADER_BG_RGB, textColor: TEXT_RGB, fontStyle: 'bold', fontSize: 8, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2 },
      styles: { fontSize: 8, cellPadding: 2.1, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB },
      alternateRowStyles: { fillColor: ALT_ROW_RGB },
      columnStyles: { 0: { halign: 'left', fontStyle: 'bold' } },
    });
    y = doc.lastAutoTable.finalY + 7;

    // ANOVA table ONLY if valid (no error)
    const anova = reportData.statistics?.anova;
    if (anova && !anova.error && (anova.fStatistic ?? anova.fVal) != null) {
      y = pdfSectionTitle(doc, nextPdfTitle('Statistical Summary (ANOVA)'), y, ph);
      const rows = [
        ['Treatments', String(anova.dfTreat ?? '—'), (anova.ssTreat ?? 0).toFixed(2), (anova.msTreat ?? 0).toFixed(2), (anova.fStatistic ?? anova.fVal).toFixed(2), anova.pValue != null ? (anova.pValue < 0.0001 ? '< 0.0001' : anova.pValue.toFixed(4)) : '—'],
        ...(anova.dfBlock > 0 ? [['Blocks', String(anova.dfBlock), (anova.ssBlock ?? 0).toFixed(2), (anova.msBlock ?? 0).toFixed(2), anova.fBlock != null ? anova.fBlock.toFixed(2) : '—', anova.pBlock != null ? anova.pBlock.toFixed(4) : '—']] : []),
        ['Error', String(anova.dfError ?? '—'), (anova.ssError ?? 0).toFixed(2), (anova.msError ?? 0).toFixed(2), '—', '—'],
        ['Total', String(anova.dfTotal ?? '—'), (anova.ssTotal ?? 0).toFixed(2), '—', '—', '—'],
      ];
      autoTable(doc, {
        startY: y,
        margin: { left: 14, right: 14 },
        tableWidth: contentW,
        head: [['Source', 'df', 'SS', 'MS', 'F-Value', 'p-Value']],
        body: rows,
        theme: 'grid',
        headStyles: { fillColor: HEADER_BG_RGB, textColor: TEXT_RGB, fontStyle: 'bold', fontSize: 8, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2 },
        styles: { fontSize: 8, cellPadding: 2, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB },
        columnStyles: { 0: { halign: 'left', fontStyle: 'bold' } },
      });
      y = doc.lastAutoTable.finalY + 3;
      doc.setFontSize(7.8);
      doc.setFont('helvetica', 'italic');
      doc.setTextColor(...MUTED_RGB);
      doc.text(`SE(m) ± ${reportData.statistics.sem}   |   CD (5%) = ${reportData.statistics.cd5}   |   CV = ${reportData.statistics.cv}%`, 14, y + 2);
      y += 8;
    }
  }

  // ── 5. Harvest Pickings (ONLY if recorded) ─────────────────────────────────
  if (sec.includeHarvest && reportData.harvestPickings && reportData.harvestPickings.length > 0) {
    y = pdfSectionTitle(doc, nextPdfTitle('Harvest Records'), y, ph);
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      tableWidth: contentW,
      head: [['Pick #', 'Date', 'Treatment', 'Marketable', 'Unmarketable', 'Total', 'Market %']],
      body: reportData.harvestPickings.map(h => [
        `#${h.pickingNumber}`,
        h.harvestDate,
        h.treatmentName,
        String(h.marketableYield),
        String(h.unmarketableYield),
        String(h.totalYield),
        h.marketablePct,
      ]),
      theme: 'grid',
      headStyles: { fillColor: HEADER_BG_RGB, textColor: TEXT_RGB, fontStyle: 'bold', fontSize: 8, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2 },
      styles: { fontSize: 7.8, cellPadding: 2, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB },
      columnStyles: { 2: { halign: 'left' } },
    });
    y = doc.lastAutoTable.finalY + 7;

    const perPlotEntries = Object.entries(reportData.harvestPerPlotSummary || {});
    if (perPlotEntries.length > 0) {
      if (y + 28 > ph - 18) { doc.addPage(); y = 20; }
      autoTable(doc, {
        startY: y,
        margin: { left: 14, right: 14 },
        tableWidth: contentW,
        head: [['Treatment', 'Plots w/ Pickings', 'Mean Yield / Plot']],
        body: perPlotEntries.map(([tName, s]) => [
          tName,
          String(s.plotsWithPickings ?? 0),
          `${Number(s.meanYieldPerPlot || 0).toFixed(2)} ${s.yieldUnit || 'g/pot'}`,
        ]),
        theme: 'grid',
        headStyles: { fillColor: HEADER_BG_RGB, textColor: TEXT_RGB, fontStyle: 'bold', fontSize: 8, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2 },
        styles: { fontSize: 7.8, cellPadding: 2, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB },
        columnStyles: { 0: { halign: 'left' } },
      });
      y = doc.lastAutoTable.finalY + 7;
    }
  }

  // ── 6. Progression Chart ───────────────────────────────────────────────────
  if (sec.includeChart && timeline.length >= 2) {
    if (y + 52 > ph - 18) { doc.addPage(); y = 20; }
    y = pdfSectionTitle(doc, nextPdfTitle('Observation Progression'), y, ph);
    drawCleanProgressChart(doc, reportData, 14, y, contentW, 46);
    y += 53;
  }

  // ── 7. Chronological Observation Log ───────────────────────────────────────
  if (sec.includeTimeline && timeline.length > 0) {
    y = pdfSectionTitle(doc, nextPdfTitle('Observation Log'), y, ph);
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      tableWidth: contentW,
      head: [['DAA', 'Date', reportData.metricLabel || 'Value', reportData.controlLabel || 'Change (%)', 'Notes']],
      body: timeline.map(t => [
        t.daa === 0 ? '0' : String(t.daa),
        t.date || '—',
        formatMetric(t.weedCover, cat),
        `${Number(t.controlPct || 0).toFixed(1)}%`,
        [t.bbchStage ? `[${t.bbchStage}]` : '', t.notes || ''].filter(Boolean).join(' ') || '—',
      ]),
      theme: 'grid',
      headStyles: { fillColor: HEADER_BG_RGB, textColor: TEXT_RGB, fontStyle: 'bold', fontSize: 8, halign: 'center', lineColor: BORDER_RGB, lineWidth: 0.2 },
      styles: { fontSize: 7.8, cellPadding: 2.2, lineColor: BORDER_RGB, lineWidth: 0.2, textColor: TEXT_RGB, valign: 'top' },
      alternateRowStyles: { fillColor: ALT_ROW_RGB },
      columnStyles: {
        0: { cellWidth: 13, halign: 'center', fontStyle: 'bold' },
        1: { cellWidth: 21, halign: 'center' },
        2: { cellWidth: 24, halign: 'center' },
        3: { cellWidth: 24, halign: 'center', fontStyle: 'bold', textColor: ACCENT_RGB },
        4: { cellWidth: 100 },
      },
    });
    y = doc.lastAutoTable.finalY + 8;
  }

  // ── 9. Field Photos (ONLY if photos exist — clean 2x2 grid) ────────────────
  const photos = Array.isArray(reportData.photoUrls) ? reportData.photoUrls : [];
  if (sec.includePhotos && photos.length > 0) {
    doc.addPage();
    currentPhotosSecNo = ++pdfSecNo;
    y = pdfSectionTitle(doc, `${currentPhotosSecNo}. Field Photos (${photos.length})`, 20, ph);

    const cols = 2;
    const gapX = 6;
    const gapY = 8;
    const cardW = (contentW - gapX) / cols;
    const imgH = 62;
    const cardH = imgH + 14;

    for (let i = 0; i < photos.length; i++) {
      const col = i % cols;
      const rowInPage = Math.floor((i % 4) / cols);
      if (i > 0 && i % 4 === 0) {
        doc.addPage();
        y = pdfSectionTitle(doc, `${currentPhotosSecNo}. Field Photos (${i + 1}–${Math.min(i + 4, photos.length)} of ${photos.length})`, 20, ph);
      }

      const cx = 14 + col * (cardW + gapX);
      const cy = y + rowInPage * (cardH + gapY);
      const photo = photos[i];

      doc.setFillColor(255, 255, 255);
      doc.rect(cx, cy, cardW, cardH, 'F');
      doc.setDrawColor(...BORDER_RGB);
      doc.setLineWidth(0.25);
      doc.rect(cx, cy, cardW, cardH, 'D');

      const dataUrl = await loadReportImageAsDataUrl(photo.url || photo, 600);
      if (dataUrl) {
        addImgSafe(doc, dataUrl, cx + 2, cy + 2, cardW - 4, imgH - 2);
      } else {
        doc.setFillColor(245, 247, 249);
        doc.rect(cx + 2, cy + 2, cardW - 4, imgH - 2, 'F');
        doc.setFontSize(7.5);
        doc.setTextColor(...MUTED_RGB);
        doc.text('Photo unavailable', cx + cardW / 2, cy + imgH / 2, { align: 'center' });
      }

      const captionLeft = photo.daa !== null && photo.daa !== undefined
        ? `${photo.daa} DAA`
        : (photo.label || `Photo ${i + 1}`);
      const captionRight = photo.date || '';

      doc.setFontSize(7.8);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...TEXT_RGB);
      doc.text(doc.splitTextToSize(captionLeft, cardW * 0.55)[0] || captionLeft, cx + 3, cy + imgH + 5);

      if (captionRight) {
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...MUTED_RGB);
        doc.text(String(captionRight), cx + cardW - 3, cy + imgH + 5, { align: 'right' });
      }

      if (isMeaningful(photo.label) && captionLeft !== photo.label) {
        doc.setFontSize(7.2);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...MUTED_RGB);
        doc.text(doc.splitTextToSize(photo.label, cardW - 6)[0] || '', cx + 3, cy + imgH + 9.5);
      }
    }
  }

  applyCleanPdfFooters(doc, reportTitle);
  const filename = `${safeFileName(productLabel)}_Trial_Report.pdf`;
  doc.save(filename);
  return filename;
}

// ─── DOCX Helpers ─────────────────────────────────────────────────────────────

const DOCX_BORDER = { style: BorderStyle.SINGLE, size: 4, color: HEX_BORDER };
const DOCX_CELL_BORDERS = { top: DOCX_BORDER, bottom: DOCX_BORDER, left: DOCX_BORDER, right: DOCX_BORDER };

function dCell(text, { bold = false, italic = false, isHeader = false, isAlt = false, align = AlignmentType.LEFT, color, width } = {}) {
  return new TableCell({
    verticalAlign: VerticalAlign.CENTER,
    width: width ? { size: width, type: WidthType.PERCENTAGE } : undefined,
    borders: DOCX_CELL_BORDERS,
    shading: { type: ShadingType.CLEAR, fill: isHeader ? HEX_HEADER_BG : (isAlt ? HEX_ALT_ROW : 'FFFFFF') },
    margins: { top: 65, bottom: 65, left: 95, right: 95 },
    children: [
      new Paragraph({
        alignment: align,
        children: [
          new TextRun({
            text: String(text ?? '—'),
            bold: bold || isHeader,
            italic,
            size: isHeader ? 17 : 18,
            color: color || HEX_TEXT,
            font: DOCX_FONT,
          }),
        ],
      }),
    ],
  });
}

function dHeading(text) {
  return new Paragraph({
    spacing: { before: 240, after: 90 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 3, color: HEX_BORDER } },
    children: [new TextRun({ text, bold: true, size: 22, color: HEX_ACCENT, font: DOCX_FONT })],
  });
}

function dPara(text, { italic = false, size = 19, color = HEX_TEXT, spaceAfter = 90 } = {}) {
  return new Paragraph({
    spacing: { after: spaceAfter, line: 276 },
    children: [new TextRun({ text: String(text), italic, size, color, font: DOCX_FONT })],
  });
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * CLEAN, SIMPLE, HUMAN-FRIENDLY DOCX REPORT
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function generateInstitutionalDocx(reportData, options = {}) {
  const sec = {
    includeTrialDetails: true,
    includeWeather: true,
    includeSummary: true,
    includeSpecies: true,
    includeSpeciesMatrix: true,
    includeNutrition: true,
    includeMicroclimate: true,
    includeComparison: true,
    includeHarvest: true,
    includeChart: true,
    includeTimeline: true,
    includePhotos: true,
    includeSignOff: true,
    ...(options?.sections || {}),
  };
  const dc = reportData.docControl || {};
  const cat = (reportData.category || 'herbicide').toLowerCase();
  const p = reportData.statistics?.progression || { baselineCover: 0, finalCover: 0, netReduction: 0, peakControl: 0, peakDaa: 0, phytoScore: 0 };
  const timeline = reportData.treatmentTimeline || [];
  const u = unitForCategory(cat);
  const isNut = cat === 'nutrition' || cat === 'biostimulant';

  const productLabel = dc.productName || 'Field Trial';
  const contextLabel = dc.isNonCrop ? (dc.siteType || 'Open Field') : (dc.cropDisplay || dc.crop || '');
  const reportTitle = (options?.customTitle && options.customTitle.trim())
    ? options.customTitle.trim()
    : (contextLabel ? `${productLabel} — ${contextLabel}` : productLabel);

  // Dynamic sequential section numbering — never skips or leaves gaps
  let pdfSecNo = 0;
  const nextPdfTitle = (label) => `${++pdfSecNo}. ${label}`;
  let currentPhotosSecNo = null;

  const children = [];
  // Dynamic sequential section numbering — never skips or leaves gaps
  let docxSecNo = 0;
  const nextDocxTitle = (label) => `${++docxSecNo}. ${label}`;

  // Header
  children.push(
    new Paragraph({
      spacing: { after: 60 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 12, space: 4, color: HEX_ACCENT } },
      children: [new TextRun({ text: 'MIKLENS BIO RESEARCH & DEVELOPMENT', bold: true, size: 18, color: HEX_ACCENT, font: DOCX_FONT })],
    }),
    new Paragraph({
      spacing: { before: 120, after: 40 },
      children: [new TextRun({ text: reportTitle, bold: true, size: 34, color: HEX_TEXT, font: DOCX_FONT })],
    }),
    dPara(
      [
        cat.charAt(0).toUpperCase() + cat.slice(1) + ' Field Trial Report',
        isMeaningful(dc.locationName) ? dc.locationName : '',
        isMeaningful(dc.reportDate) ? dc.reportDate : '',
      ].filter(Boolean).join('  •  '),
      { size: 18, color: HEX_MUTED, spaceAfter: 140 }
    )
  );

  // Trial Details
  const detailRows = buildTrialDetailRows(reportData);
  if (sec.includeTrialDetails && detailRows.length > 0) {
    children.push(dHeading(nextDocxTitle('Trial Details')));
    const tableRows = [];
    for (let i = 0; i < detailRows.length; i += 2) {
      const left = detailRows[i];
      const right = detailRows[i + 1] || ['', ''];
      const isAlt = (i / 2) % 2 === 1;
      tableRows.push(new TableRow({
        children: [
          dCell(left[0], { bold: true, isAlt, color: HEX_MUTED, width: 18 }),
          dCell(left[1], { isAlt, width: 32 }),
          dCell(right[0], { bold: true, isAlt, color: HEX_MUTED, width: 18 }),
          dCell(right[1], { isAlt, width: 32 }),
        ],
      }));
    }
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: tableRows }));
  }

  // Weather
  const w = dc.weather || {};
  const weatherPairs = [
    ['Temperature', isMeaningful(w.temperature) ? `${w.temperature} °C` : null],
    ['Humidity', isMeaningful(w.humidity) ? `${w.humidity}%` : null],
    ['Wind Speed', isMeaningful(w.wind) ? `${w.wind} km/h` : null],
    ['Rainfall', isMeaningful(w.rain) ? `${w.rain} mm` : null],
  ].filter(([, val]) => val !== null);

  if (sec.includeWeather && weatherPairs.length > 0) {
    children.push(
      dHeading(nextDocxTitle('Weather Conditions (Trial Setup)')),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({ children: weatherPairs.map(([label]) => dCell(label, { isHeader: true, align: AlignmentType.CENTER })) }),
          new TableRow({ children: weatherPairs.map(([, val]) => dCell(val, { align: AlignmentType.CENTER })) }),
        ],
      })
    );
  }

  // Summary & Key Results
  if (sec.includeSummary) {
  children.push(dHeading(nextDocxTitle('Summary & Key Results')));
  const summaryRows = [];
  const derivedDocx = computeDerivedMetrics(timeline);
  if (timeline.length > 0) {
    summaryRows.push([isNut ? 'Peak Response' : 'Peak Control', `${p.peakControl.toFixed(1)}%`, p.peakDaa ? `Recorded at ${p.peakDaa} DAA` : '—']);
    summaryRows.push([isNut ? 'Baseline to Final' : 'Overall Change', `${p.baselineCover.toFixed(1)}${u} to ${p.finalCover.toFixed(1)}${u}`, `Net ${isNut ? 'change' : 'reduction'}: ${p.netReduction.toFixed(1)}%`]);
    if (!isNut && derivedDocx.peakToFinalDelta !== null && derivedDocx.finalDaa > derivedDocx.peakDaa) {
      const deltaStr = `${derivedDocx.peakToFinalDelta >= 0 ? '+' : ''}${derivedDocx.peakToFinalDelta.toFixed(1)} pp`;
      const rateStr = derivedDocx.regrowthRatePerDay !== null
        ? `; ~${derivedDocx.regrowthRatePerDay.toFixed(1)} pp/day regrowth`
        : '';
      summaryRows.push(['Peak to Final Shift', `${derivedDocx.peakControl.toFixed(1)}% to ${derivedDocx.finalControl.toFixed(1)}%`, `${derivedDocx.peakDaa} to ${derivedDocx.finalDaa} DAA (${deltaStr}${rateStr})`]);
    }
    if (!isNut && derivedDocx.twaControl !== null && derivedDocx.durationDays > 0) {
      summaryRows.push(['Time-Weighted Control', `${derivedDocx.twaControl.toFixed(1)}%`, `Trapezoidal AUC / ${derivedDocx.durationDays} days`]);
    }
  }
  if (reportData.hasPhytotoxicityData) {
    summaryRows.push(['Crop Phytotoxicity', `${p.phytoScore.toFixed(1)} / 10`, p.phytoDesc?.injuryLevel || 'Recorded']);
  }
  if (summaryRows.length > 0) {
    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            dCell('Metric', { isHeader: true, width: 28 }),
            dCell('Value', { isHeader: true, align: AlignmentType.CENTER, width: 26 }),
            dCell('Notes', { isHeader: true, width: 46 }),
          ],
        }),
        ...summaryRows.map(([m, v, n], idx) => new TableRow({
          children: [
            dCell(m, { bold: true, isAlt: idx % 2 === 1 }),
            dCell(v, { bold: true, align: AlignmentType.CENTER, color: HEX_ACCENT, isAlt: idx % 2 === 1 }),
            dCell(n, { color: HEX_MUTED, isAlt: idx % 2 === 1 }),
          ],
        })),
      ],
    }));
  }
  children.push(new Paragraph({ text: '' }), dPara(buildSummaryParagraph(reportData)));
  }

  // Target Species (deduplicated)
  if (sec.includeSpecies && reportData.hasRecordedFlora && reportData.weedFloraTable.length > 0) {
    children.push(
      dHeading(nextDocxTitle(cat === 'herbicide' ? 'Observed Weed Species' : 'Recorded Targets')),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              dCell('#', { isHeader: true, align: AlignmentType.CENTER, width: 6 }),
              dCell('Scientific Name', { isHeader: true, width: 28 }),
              dCell('Common Name', { isHeader: true, width: 28 }),
              dCell('Family', { isHeader: true, width: 22 }),
              dCell('Type', { isHeader: true, width: 16 }),
            ],
          }),
          ...reportData.weedFloraTable.map((sp, idx) => new TableRow({
            children: [
              dCell(sp.sNo, { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(sp.scientificName, { italic: true, isAlt: idx % 2 === 1 }),
              dCell(sp.commonName || '—', { isAlt: idx % 2 === 1 }),
              dCell(sp.botanicalFamily || '—', { isAlt: idx % 2 === 1 }),
              dCell(sp.habit || '—', { isAlt: idx % 2 === 1 }),
            ],
          })),
        ],
      })
    );
  }

  // Treatment Comparison (multi-treatment only)
  const tMetrics = reportData.treatmentMetrics || [];
  if (sec.includeComparison && tMetrics.length > 1) {
    const intervals = (reportData.assessmentIntervals || []).slice(0, 4);
    children.push(
      dHeading(nextDocxTitle('Treatment Comparison')),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: ['Treatment', 'Dosage', '0 DAA', ...intervals.map(d => `${d} DAA`)].map((h, ci) =>
              dCell(h, { isHeader: true, align: ci === 0 ? AlignmentType.LEFT : AlignmentType.CENTER })
            ),
          }),
          ...tMetrics.map((t, idx) => new TableRow({
            children: [
              dCell(t.productName, { bold: true, isAlt: idx % 2 === 1 }),
              dCell(t.dose || '—', { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(formatMetric(t.density?.pre, cat), { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              ...intervals.map(d => dCell(
                (t.density?.byDaa?.[d] !== undefined && t.density?.byDaa?.[d] !== null) ? formatMetric(t.density.byDaa[d], cat) : '—',
                { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }
              )),
            ],
          })),
        ],
      })
    );

    const anova = reportData.statistics?.anova;
    if (anova && !anova.error && (anova.fStatistic ?? anova.fVal) != null) {
      children.push(
        dHeading(nextDocxTitle('Statistical Summary (ANOVA)')),
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: ['Source', 'df', 'SS', 'MS', 'F-Value', 'p-Value'].map((h, ci) =>
                dCell(h, { isHeader: true, align: ci === 0 ? AlignmentType.LEFT : AlignmentType.CENTER })
              ),
            }),
            new TableRow({
              children: [
                dCell('Treatments', { bold: true }),
                dCell(anova.dfTreat ?? '—', { align: AlignmentType.CENTER }),
                dCell((anova.ssTreat ?? 0).toFixed(2), { align: AlignmentType.CENTER }),
                dCell((anova.msTreat ?? 0).toFixed(2), { align: AlignmentType.CENTER }),
                dCell((anova.fStatistic ?? anova.fVal).toFixed(2), { align: AlignmentType.CENTER }),
                dCell(anova.pValue != null ? (anova.pValue < 0.0001 ? '< 0.0001' : anova.pValue.toFixed(4)) : '—', { align: AlignmentType.CENTER }),
              ],
            }),
            new TableRow({
              children: [
                dCell('Error', { bold: true, isAlt: true }),
                dCell(anova.dfError ?? '—', { align: AlignmentType.CENTER, isAlt: true }),
                dCell((anova.ssError ?? 0).toFixed(2), { align: AlignmentType.CENTER, isAlt: true }),
                dCell((anova.msError ?? 0).toFixed(2), { align: AlignmentType.CENTER, isAlt: true }),
                dCell('—', { align: AlignmentType.CENTER, isAlt: true }),
                dCell('—', { align: AlignmentType.CENTER, isAlt: true }),
              ],
            }),
          ],
        }),
        dPara(`SE(m) ± ${reportData.statistics.sem}   |   CD (5%) = ${reportData.statistics.cd5}   |   CV = ${reportData.statistics.cv}%`, { italic: true, size: 16, color: HEX_MUTED })
      );
    }
  }

  // Harvest Records (if recorded)
  if (sec.includeHarvest && reportData.harvestPickings && reportData.harvestPickings.length > 0) {
    children.push(
      dHeading(nextDocxTitle('Harvest Records')),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: ['Pick #', 'Date', 'Treatment', 'Marketable', 'Unmarketable', 'Total', 'Market %'].map((h, ci) =>
              dCell(h, { isHeader: true, align: ci === 2 ? AlignmentType.LEFT : AlignmentType.CENTER })
            ),
          }),
          ...reportData.harvestPickings.map((h, idx) => new TableRow({
            children: [
              dCell(`#${h.pickingNumber}`, { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(h.harvestDate, { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(h.treatmentName, { isAlt: idx % 2 === 1 }),
              dCell(h.marketableYield, { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(h.unmarketableYield, { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(h.totalYield, { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(h.marketablePct, { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
            ],
          })),
        ],
      })
    );
    const perPlotEntriesDocx = Object.entries(reportData.harvestPerPlotSummary || {});
    if (perPlotEntriesDocx.length > 0) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: 'Mean Yield per Plot Summary', bold: true, size: 19, font: DOCX_FONT, color: HEX_TEXT })],
          spacing: { before: 120, after: 60 },
        }),
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: ['Treatment', 'Plots w/ Pickings', 'Mean Yield / Plot'].map((h, ci) =>
                dCell(h, { isHeader: true, align: ci === 0 ? AlignmentType.LEFT : AlignmentType.CENTER })
              ),
            }),
            ...perPlotEntriesDocx.map(([tName, s], idx) => new TableRow({
              children: [
                dCell(tName, { isAlt: idx % 2 === 1 }),
                dCell(String(s.plotsWithPickings ?? 0), { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
                dCell(`${Number(s.meanYieldPerPlot || 0).toFixed(2)} ${s.yieldUnit || 'g/pot'}`, { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              ],
            })),
          ],
        })
      );
    }
  }

  // Observation Log
  if (sec.includeTimeline && timeline.length > 0) {
    children.push(
      dHeading(nextDocxTitle('Observation Log')),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              dCell('DAA', { isHeader: true, align: AlignmentType.CENTER, width: 8 }),
              dCell('Date', { isHeader: true, align: AlignmentType.CENTER, width: 14 }),
              dCell(reportData.metricLabel || 'Value', { isHeader: true, align: AlignmentType.CENTER, width: 15 }),
              dCell(reportData.controlLabel || 'Change (%)', { isHeader: true, align: AlignmentType.CENTER, width: 15 }),
              dCell('Status', { isHeader: true, align: AlignmentType.CENTER, width: 14 }),
              dCell('Notes', { isHeader: true, width: 34 }),
            ],
          }),
          ...timeline.map((t, idx) => new TableRow({
            children: [
              dCell(t.daa === 0 ? '0' : String(t.daa), { bold: true, align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(t.date || '—', { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(formatMetric(t.weedCover, cat), { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(`${Number(t.controlPct || 0).toFixed(1)}%`, { bold: true, color: HEX_ACCENT, align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(buildPlainStatus(t, cat), { align: AlignmentType.CENTER, isAlt: idx % 2 === 1 }),
              dCell(t.notes || '—', { isAlt: idx % 2 === 1 }),
            ],
          })),
        ],
      })
    );
  }

  // Photos (embedded images in clean 2-column grid when available)
  const photos = Array.isArray(reportData.photoUrls) ? reportData.photoUrls : [];
  if (sec.includePhotos && photos.length > 0) {
    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      dHeading(nextDocxTitle(`Field Photos (${photos.length})`))
    );

    const photoCards = [];
    for (let i = 0; i < photos.length; i++) {
      const phItem = photos[i];
      const dataUrl = await loadReportImageAsDataUrl(phItem.url || phItem, 520);
      const cellChildren = [];

      if (dataUrl && dataUrl.startsWith('data:image/')) {
        try {
          const base64 = dataUrl.split(',')[1];
          const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
          const isPng = dataUrl.startsWith('data:image/png');
          cellChildren.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 40 },
            children: [
              new ImageRun({
                data: bytes,
                transformation: { width: 255, height: 170 },
                type: isPng ? 'png' : 'jpg',
              }),
            ],
          }));
        } catch {
          cellChildren.push(dPara('Photo unavailable', { italic: true, size: 16, color: HEX_MUTED }));
        }
      } else {
        cellChildren.push(dPara('Photo unavailable', { italic: true, size: 16, color: HEX_MUTED }));
      }

      const cap = [
        phItem.daa !== null && phItem.daa !== undefined ? `${phItem.daa} DAA` : '',
        phItem.date || '',
      ].filter(Boolean).join('  •  ') || `Photo ${i + 1}`;
      cellChildren.push(new Paragraph({
        spacing: { after: 20 },
        children: [new TextRun({ text: cap, bold: true, size: 16, color: HEX_TEXT, font: DOCX_FONT })],
      }));
      if (isMeaningful(phItem.label)) {
        cellChildren.push(new Paragraph({
          children: [new TextRun({ text: phItem.label, size: 15, color: HEX_MUTED, font: DOCX_FONT })],
        }));
      }

      photoCards.push(new TableCell({
        width: { size: 50, type: WidthType.PERCENTAGE },
        borders: DOCX_CELL_BORDERS,
        margins: { top: 80, bottom: 80, left: 80, right: 80 },
        children: cellChildren,
      }));
    }

    const gridRows = [];
    for (let i = 0; i < photoCards.length; i += 2) {
      const pair = [photoCards[i]];
      if (photoCards[i + 1]) {
        pair.push(photoCards[i + 1]);
      } else {
        pair.push(new TableCell({
          width: { size: 50, type: WidthType.PERCENTAGE },
          borders: {
            top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
          },
          children: [new Paragraph({ text: '' })],
        }));
      }
      gridRows.push(new TableRow({ children: pair }));
    }

    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: gridRows,
    }));
  }

  const docxDoc = new Document({
    sections: [
      {
        properties: {
          page: { margin: { top: 800, bottom: 800, left: 850, right: 850 } },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [new TextRun({ text: 'Miklens Bio Research & Development', size: 15, color: HEX_MUTED, font: DOCX_FONT })],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                border: { top: { style: BorderStyle.SINGLE, size: 4, space: 4, color: HEX_BORDER } },
                children: [
                  new TextRun({ text: `${reportTitle}  |  Page `, size: 15, color: HEX_MUTED, font: DOCX_FONT }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 15, color: HEX_TEXT, font: DOCX_FONT }),
                  new TextRun({ text: ' of ', size: 15, color: HEX_MUTED, font: DOCX_FONT }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 15, color: HEX_TEXT, font: DOCX_FONT }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(docxDoc);
  const filename = `${safeFileName(productLabel)}_Trial_Report.docx`;
  saveAs(blob, filename);
  return filename;
}
