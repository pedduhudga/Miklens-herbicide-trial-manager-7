/**
 * excelReportRenderer.js
 *
 * Excel (.xlsx) report generator for the advanced reporting pipeline.
 * Accepts a ReportData object (from reportDataBuilder.js) and produces
 * a 13-sheet fully-formatted workbook using ExcelJS + file-saver.
 *
 * DO NOT import from trialReports.js to avoid circular dependencies.
 */

import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import { resolvePhotoSrc } from '../utils/photoUtils.js';

// ─── Style constants ───────────────────────────────────────────────────────────

const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2C3E50' } };
const CONTROL_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF9C4' } };
const SIG_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F5E9' } };
const ALT_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8F9FA' } };
const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
const BOLD_FONT = { bold: true, size: 10 };
const NUM_FMT_2 = '0.00';
const NUM_FMT_4 = '0.0000';

// ─── Local helpers ─────────────────────────────────────────────────────────────

/** Sanitise string for use in filename */
function safeName(s) {
  return (s || 'report').replace(/[^a-z0-9_\-]/gi, '_');
}

/** Format a number to d decimal places; return '—' for non-finite values */
function fmt(val, d = 2) {
  const n = parseFloat(val);
  return Number.isFinite(n) ? n.toFixed(d) : '—';
}

/** Return significance stars for a p-value */
function sigStars(p) {
  if (p === null || p === undefined) return '?';
  if (p <= 0.01) return '**';
  if (p <= 0.05) return '*';
  return 'NS';
}

/**
 * Add a styled dark header row to a worksheet.
 * @param {ExcelJS.Worksheet} ws
 * @param {string[]} values
 * @returns {ExcelJS.Row}
 */
function addHeaderRow(ws, values) {
  const row = ws.addRow(values);
  row.eachCell(cell => {
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF000000' } } };
  });
  row.height = 20;
  return row;
}

/**
 * Auto-set column widths based on cell content.
 * @param {ExcelJS.Worksheet} ws
 */
function autoColumnWidths(ws) {
  ws.columns.forEach(col => {
    let maxLen = 10;
    col.eachCell({ includeEmpty: false }, cell => {
      const len = String(cell.value || '').length;
      if (len > maxLen) maxLen = len;
    });
    col.width = Math.min(maxLen + 2, 50);
  });
}

/**
 * Apply alternating row fill to data rows (after the header).
 * @param {ExcelJS.Worksheet} ws
 * @param {number} headerRowCount  - number of header rows to skip
 */
function applyAltFill(ws, headerRowCount = 1) {
  ws.eachRow((row, rowNumber) => {
    if (rowNumber <= headerRowCount) return;
    const dataIndex = rowNumber - headerRowCount;
    if (dataIndex % 2 === 0) {
      row.eachCell({ includeEmpty: true }, cell => {
        if (!cell.fill || cell.fill.fgColor?.argb === 'FFFFFFFF' || !cell.fill.fgColor) {
          cell.fill = ALT_FILL;
        }
      });
    }
  });
}

// ─── Sheet builders ────────────────────────────────────────────────────────────

/**
 * Sheet 1 — Cover / Summary
 */
function buildSheet1Cover(wb, reportData) {
  const ws = wb.addWorksheet('Cover');
  const meta = reportData.meta || {};
  const anova = reportData.primaryParameter?.anova || null;
  const param = reportData.primaryParameter || {};

  // Title row — merged A1:F1
  ws.mergeCells('A1:F1');
  const titleCell = ws.getCell('A1');
  titleCell.value = meta.projectName || 'Project Report';
  titleCell.font = { bold: true, size: 18, color: { argb: 'FF2C3E50' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 36;

  // Metadata rows
  const metaRows = [
    ['Crop',             meta.crop || '—'],
    ['Location',         meta.location || '—'],
    ['Investigator',     meta.investigator || '—'],
    ['Organisation',     meta.organisation || '—'],
    ['Design',           meta.designLabel || meta.design || '—'],
    ['Report Date',      meta.reportDate || new Date().toISOString().slice(0, 10)],
  ];
  if (reportData.soilProfile && typeof reportData.soilProfile === 'object') {
    const sp = reportData.soilProfile;
    const parts = [];
    if (sp.ph ?? sp.SoilPH) parts.push(`pH ${sp.ph ?? sp.SoilPH}`);
    if (sp.texture ?? sp.SoilTexture) parts.push(String(sp.texture ?? sp.SoilTexture));
    if (sp.oc ?? sp.SoilOC) parts.push(`OC ${sp.oc ?? sp.SoilOC}%`);
    if (sp.clay ?? sp.SoilClay) parts.push(`Clay ${sp.clay ?? sp.SoilClay}%`);
    if (sp.sand ?? sp.SoilSand) parts.push(`Sand ${sp.sand ?? sp.SoilSand}%`);
    if (parts.length > 0) metaRows.push(['Soil Profile', parts.join(' | ')]);
  }
  metaRows.forEach(([label, value]) => {
    const row = ws.addRow([label, value]);
    row.getCell(1).font = BOLD_FONT;
    row.getCell(1).alignment = { horizontal: 'right' };
  });

  ws.addRow([]);

  // Summary stats section
  const summaryLabel = ws.addRow(['— Summary Statistics —']);
  summaryLabel.getCell(1).font = { bold: true, size: 11, color: { argb: 'FF2C3E50' } };
  ws.mergeCells(`A${summaryLabel.number}:F${summaryLabel.number}`);

  const grandMean = anova?.grandMean ?? null;
  const cv = anova?.cv ?? null;

  const statsRows = [
    ['Treatments',        String(meta.treatments ?? '—')],
    ['Max Replications',  String(meta.replications ?? '—')],
    ['Primary Parameter', param.label || param.key || '—'],
    ['Grand Mean',        grandMean !== null ? fmt(grandMean) : '—'],
    ['CV%',               cv !== null ? fmt(cv, 1) + '%' : '—'],
  ];
  const mc = reportData.dataCompleteness?.measurementLevel;
  if (mc?.hasPooledFields) {
    statsRows.push([
      'Individual-Pot Completeness',
      `${mc.individualMatrix.validCells} / ${mc.individualMatrix.totalExpectedCells} (${mc.individualMatrix.completenessPct.toFixed(1)}%) — excludes ${mc.rawDerivedPooledCellsExcluded} derived pot-linked harvest cells`
    ]);
    statsRows.push([
      `Pooled Harvest Completeness (${mc.pooledMatrix.unitLabel}-Date)`,
      `${mc.pooledMatrix.validCells} / ${mc.pooledMatrix.totalExpectedCells} (${mc.pooledMatrix.completenessPct.toFixed(1)}%; ${mc.pooledMatrix.unitCount} physical ${mc.pooledMatrix.unitLabel.toLowerCase()}s × ${mc.pooledMatrix.dateCount} picking date${mc.pooledMatrix.dateCount === 1 ? '' : 's'})`
    ]);
  }
  statsRows.forEach(([label, value]) => {
    const row = ws.addRow([label, value]);
    row.getCell(1).font = BOLD_FONT;
  });

  autoColumnWidths(ws);
}

/**
 * Sheet 2 — Trial Info
 */
function buildSheet2TrialInfo(wb, reportData) {
  const ws = wb.addWorksheet('Trial Info');
  const meta = reportData.meta || {};

  addHeaderRow(ws, ['Label', 'Value']);

  const appDates = Array.isArray(meta.applicationDates)
    ? meta.applicationDates.join(', ')
    : (meta.applicationDates || '—');

  const fields = [
    ['Name',             meta.projectName || '—'],
    ['Crop',             meta.crop || '—'],
    ['Variety',          meta.variety || '—'],
    ['Location',         meta.location || '—'],
    ['Investigator',     meta.investigator || '—'],
    ['Organisation',     meta.organisation || '—'],
    ['Design',           meta.designLabel || meta.design || '—'],
    // PI-3: show analysis model for Pot Trial / CRD
    ['Analysis Model',   meta.analysisModel || meta.design || '—'],
    ...(meta.vegetativeAssessmentMode ? [['Vegetative Assessment Mode', meta.vegetativeAssessmentMode]] : []),
    ...(meta.harvestMeasurementMode ? [['Harvest Measurement Mode', meta.harvestMeasurementMode]] : []),
    ['Target Species',   meta.targetSpecies || '—'],
    ['Application Dates', appDates],
    ['Category',         meta.category || '—'],
    ['Replications',     String(meta.replications ?? '—')],
    ['Treatments',       String(meta.treatments ?? '—')],
    ['Previous Crop',    meta.previousCrop || '—'],
    ['Irrigation Method',meta.irrigationMethod || '—'],
    ['Plant Population', meta.plantPopulation || '—'],
    ['Report Date',      meta.reportDate || new Date().toISOString().slice(0, 10)],
  ];

  fields.forEach(([label, value], i) => {
    const row = ws.addRow([label, value]);
    row.getCell(1).font = BOLD_FONT;
    if (i % 2 === 0) {
      row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
    }
  });

  // Application Log — full agronomic inputs & crop management operations table
  const appLog = reportData.applicationLog || [];
  if (appLog.length > 0) {
    ws.addRow([]);
    const appLogLabel = ws.addRow(['Agronomic Management & Trial Inputs Log (Fertilizers, Pesticides, Fungicides, Biostimulants)']);
    appLogLabel.getCell(1).font = { bold: true, size: 11, color: { argb: 'FF2C3E50' } };
    ws.mergeCells(`A${appLogLabel.number}:K${appLogLabel.number}`);
    const appHead = ws.addRow(['Application #', 'Date', 'Type', 'Product / Formulation', 'Active Ingredient', 'Dosage & Unit', 'Method', 'Crop Stage', 'Target / Purpose', 'Scope / Plot', 'Notes']);
    appHead.eachCell({ includeEmpty: true }, cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4A6FA5' } }; cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; });
    appLog.forEach((app, idx) => {
      const doseUnit = [app.dosage, app.dosageUnit].filter(Boolean).join(' ') || '—';
      const row = ws.addRow([
        app.code || `App ${idx + 1}`,
        app.date || '',
        (app.inputType || 'Input').toUpperCase(),
        app.productName || '—',
        app.activeIngredient || '—',
        doseUnit,
        app.method || 'Foliar Spray',
        app.cropStage || '—',
        app.targetPurpose || '—',
        app.appliedScope || 'All Plots',
        app.notes || '—'
      ]);
      if (idx % 2 === 0) row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
    });
  }

  // Multi-Harvest Pickings Table (collapses to 1 row per physical unit × date when pooled)
  const pickings = reportData.harvestPickings || [];
  if (pickings.length > 0) {
    ws.addRow([]);
    const pooledMeta = reportData.harvestPooledMeta || {};
    const isPooled = Boolean(pooledMeta.isPooledHarvest) || pickings.every(p => p?.isPooled === true && (p?.harvestUnit === 'row' || p?.harvestUnit === 'col'));

    if (isPooled) {
      const axisKey = pooledMeta.axisKey || (pickings[0]?.harvestUnit === 'col' ? 'potCol' : 'potRow');
      const axisFallback = axisKey === 'potCol' ? 'PotCol' : 'PotRow';
      const unitLabel = pooledMeta.unitLabel || (axisKey === 'potCol' ? 'Column' : 'Row');
      const harvestLabel = ws.addRow([`Sequential Harvest Pickings Log (Collapsed to 1 Row per Physical ${unitLabel} × Date)`]);
      harvestLabel.getCell(1).font = { bold: true, size: 11, color: { argb: 'FF2C3E50' } };
      ws.mergeCells(`A${harvestLabel.number}:J${harvestLabel.number}`);
      const hHead = ws.addRow(['Pick #', 'Harvest Date', `Physical ${unitLabel}`, 'Treatment Name', 'Plants Harvested', 'Pooled Unit Total', 'Derived Mean / Plant', 'Unmarketable', 'Source', 'Quality Notes']);
      hHead.eachCell({ includeEmpty: true }, cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF27AE60' } }; cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; });

      const grouped = new Map();
      pickings.forEach(p => {
        const dKey = String(p.harvestDate || p.date || '').slice(0, 10);
        const uKey = String(p[axisKey] ?? p[axisFallback] ?? '').trim();
        const k = `${dKey}__${uKey}`;
        if (!grouped.has(k)) grouped.set(k, { dKey, uKey, items: [] });
        grouped.get(k).items.push(p);
      });
      const sortedDates = [...new Set(Array.from(grouped.values()).map(g => g.dKey))].sort();
      const sortedGroups = Array.from(grouped.values()).sort((a, b) => {
        if (a.dKey !== b.dKey) return a.dKey.localeCompare(b.dKey);
        return (parseInt(a.uKey, 10) || 0) - (parseInt(b.uKey, 10) || 0);
      });
      sortedGroups.forEach((g, idx) => {
        const plantsHarvested = g.items.length;
        const repP = g.items[0];
        const unit = repP.yieldUnit || 'g/pot';
        const pooledTotal = g.items.reduce((s, p) => s + (parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0), 0);
        const explicitUnm = g.items
          .map(p => p.actualUnmarketableWeight ?? p.unmarketableWeight)
          .filter(v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)))
          .map(Number);
        const hasExplicitUnm = explicitUnm.length > 0;
        const unmarkTotal = hasExplicitUnm ? explicitUnm.reduce((s, v) => s + v, 0) : null;
        const meanPerPlant = plantsHarvested > 0 ? pooledTotal / plantsHarvested : 0;
        const pickNum = sortedDates.indexOf(g.dKey) + 1;
        const row = ws.addRow([
          pickNum,
          g.dKey,
          `${unitLabel} ${g.uKey}`,
          repP.treatmentName || '—',
          plantsHarvested,
          `${parseFloat(pooledTotal.toFixed(2))} ${unit.split('/')[0]}`,
          `${parseFloat(meanPerPlant.toFixed(3))} ${unit}`,
          hasExplicitUnm ? `${parseFloat(unmarkTotal.toFixed(2))} ${unit.split('/')[0]}` : 'Not Recorded',
          repP.source === 'mass-observation' ? 'Mass Obs (Pooled)' : 'Harvest Log (Pooled)',
          [repP.cullReason, repP.notes].filter(Boolean).join(' | ') || '—',
        ]);
        if (idx % 2 === 0) row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
      });
    } else {
      const harvestLabel = ws.addRow(['Sequential Harvest Pickings & Yield Log']);
      harvestLabel.getCell(1).font = { bold: true, size: 11, color: { argb: 'FF2C3E50' } };
      ws.mergeCells(`A${harvestLabel.number}:J${harvestLabel.number}`);
      const hHead = ws.addRow(['Pick #', 'Harvest Date', 'Treatment Name', 'Plot #', 'Marketable Yield', 'Unmarketable Yield', 'Total Yield', 'Marketable %', 'Fruit Count', 'Quality Notes']);
      hHead.eachCell({ includeEmpty: true }, cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF27AE60' } }; cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; });
      pickings.forEach((p, idx) => {
        const unit = p.yieldUnit || 'kg/plot';
        const mStr = p.actualMarketableWeight ? `${p.actualMarketableWeight} ${unit}` : '—';
        const uStr = p.actualUnmarketableWeight ? `${p.actualUnmarketableWeight} ${unit}` : '—';
        const totStr = p.totalWeight ? `${p.totalWeight} ${unit}` : '—';
        const notes = [p.cullReason, p.notes].filter(Boolean).join(' | ') || '—';
        const row = ws.addRow([
          p.pickingNumber ?? (idx + 1),
          p.harvestDate || '',
          p.treatmentName || '—',
          p.plotNumber || '—',
          mStr,
          uStr,
          totStr,
          p.marketableRatio || p.marketablePct || '—',
          p.actualFruitCount ?? '—',
          notes
        ]);
        if (idx % 2 === 0) row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
      });
    }
  }

  // PI-5: LargeScale sector summary table
  if (meta.isLargeScale && meta.largescaleSectors && meta.largescaleSectors.length > 0) {    ws.addRow([]);
    const sectorLabel = ws.addRow(['Sector / Quadrant Summary (LargeScale)']);
    sectorLabel.getCell(1).font = { bold: true, size: 11, color: { argb: 'FF2C3E50' } };
    ws.mergeCells(`A${sectorLabel.number}:D${sectorLabel.number}`);

    addHeaderRow(ws, ['Sector Code', 'Treatment / Dosage', 'GPS (Lat, Lon)', 'Spatial CV%']);
    meta.largescaleSectors.forEach((s, idx) => {
      const sp = meta.spatialSummary?.[s.Name || s.Code];
      const row = ws.addRow([
        s.Code || s.ID || '—',
        [s.Name, s.Dosage].filter(Boolean).join(' @ ') || '—',
        (s.Lat && s.Lon) ? `${parseFloat(s.Lat).toFixed(5)}, ${parseFloat(s.Lon).toFixed(5)}` : '—',
        sp?.spatialCV !== null && sp?.spatialCV !== undefined ? parseFloat(fmt(sp.spatialCV, 1)) : '—',
      ]);
      if (idx % 2 === 0) {
        row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
      }
    });
  }

  autoColumnWidths(ws);
}

/**
 * Sheet 3 — Treatment List
 */
function buildSheet3TreatmentList(wb, reportData) {
  const ws = wb.addWorksheet('Treatment List');
  const treatmentList = Array.isArray(reportData.treatmentList) ? reportData.treatmentList : [];

  addHeaderRow(ws, ['#', 'Treatment / Formulation', 'Dosage', 'App. Timing', 'Replications', 'Role']);

  treatmentList.forEach((t, idx) => {
    // isControl checked first: when both isControl===true AND isStandard===true,
    // 'UTC / Control' takes precedence (correct GLP behaviour).
    const role = t.isControl ? 'UTC / Control' : (t.isStandard ? 'Standard' : 'Treatment');
    const dosageStr = t.dosage ? `${t.dosage} ${t.unit || ''}`.trim() : '—';
    const row = ws.addRow([
      idx + 1,
      t.name || '—',
      dosageStr,
      t.timing || '—',
      t.replicationCount ?? '—',
      role,
    ]);

    if (t.isControl) {
      row.eachCell({ includeEmpty: true }, cell => { cell.fill = CONTROL_FILL; });
    } else if (idx % 2 === 0) {
      row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
    }
  });

  autoColumnWidths(ws);
}

/**
 * Sheet 4 — Raw Data Matrix
 */
function buildSheet4RawData(wb, reportData) {
  const ws = wb.addWorksheet('Raw Data Matrix');
  const rawMatrix = reportData.rawMatrix || {};
  const meta = reportData.meta || {};
  const categoryConfig = meta.categoryConfig || {};
  const observationFields = (categoryConfig.observationFields || []).filter(f => f.type === 'number' || f.key === 'flowerStage');

  // Build headers: Treatment | Replication | Plot Number | Date | DAA | [field labels...]
  const fieldKeys = observationFields.map(f => f.key);
  const fieldLabels = observationFields.map(f => f.label || f.key);
  addHeaderRow(ws, ['Treatment', 'Replication', 'Plot Number', 'Date', 'DAA', ...fieldLabels]);

  let rowIdx = 0;
  if (Array.isArray(reportData.allObservations) && reportData.allObservations.length > 0) {
    reportData.allObservations.forEach(obs => {
      const rowValues = [
        obs.treatment,
        obs.replication,
        obs.plotNumber || '—',
        obs.date || '—',
        obs.daa !== null && obs.daa !== undefined ? obs.daa : '—',
        ...fieldKeys.map(key => {
          const v = obs[key];
          return v !== null && v !== undefined ? v : '—';
        }),
      ];
      const row = ws.addRow(rowValues);
      if (rowIdx % 2 === 0) {
        row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
      }
      fieldKeys.forEach((_, colOffset) => {
        const cell = row.getCell(6 + colOffset);
        if (typeof cell.value === 'number') cell.numFmt = NUM_FMT_2;
      });
      rowIdx++;
    });
  } else {
    for (const [treatmentName, reps] of Object.entries(rawMatrix)) {
      for (const [repId, repData] of Object.entries(reps || {})) {
        const rowValues = [
          treatmentName,
          repId,
          repData.plotNumber || '—',
          repData.date || '—',
          repData.daa ?? '—',
          ...fieldKeys.map(key => {
            const v = repData[key];
            return v !== null && v !== undefined ? v : '—';
          }),
        ];
        // Streaming row-by-row — safe for >30 treatments (no pre-built array)
        const row = ws.addRow(rowValues);
        if (rowIdx % 2 === 0) {
          row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
        }
        // Apply number format to data columns
        fieldKeys.forEach((_, colOffset) => {
          const cell = row.getCell(6 + colOffset);
          if (typeof cell.value === 'number') cell.numFmt = NUM_FMT_2;
        });
        rowIdx++;
      }
    }
  }

  autoColumnWidths(ws);
}

/**
 * Sheet 5 — Treatment Means (Primary Parameter)
 */
function buildSheet5TreatmentMeans(wb, reportData) {
  const ws = wb.addWorksheet('Treatment Means');
  const param = reportData.primaryParameter || {};
  const anova = param.anova || null;
  const meansObj = param.means || {};
  const treatmentNames = Object.keys(meansObj);
  // PI-4: phytotoxicity and similar parameters excluded from efficacy display
  const efficacyExcluded = param.efficacyExcluded === true;
  const efficacyHeader = efficacyExcluded ? 'Efficacy% (N/A)' : 'Efficacy (%)';

  // Title row
  const titleRow = ws.addRow([`Treatment Means — ${param.label || param.key || 'Primary Parameter'}`]);
  titleRow.getCell(1).font = { bold: true, size: 12, color: { argb: 'FF2C3E50' } };
  ws.mergeCells(`A${titleRow.number}:I${titleRow.number}`);
  titleRow.height = 22;

  addHeaderRow(ws, ['Treatment', 'n', 'Mean', 'SD', 'SE', 'CV%', efficacyHeader, 'CLD Letter', 'Significance']);

  const pVal0 = anova?.p?.[0] ?? null;
  const sig = sigStars(pVal0);

  treatmentNames.forEach((tName, idx) => {
    const m = meansObj[tName] || {};
    // PI-4: excluded params show 'N/A*' in efficacy column
    const efficacyVal = efficacyExcluded
      ? 'N/A*'
      : (m.efficacy_pct !== null && m.efficacy_pct !== undefined ? parseFloat(fmt(m.efficacy_pct, 1)) : '—');
    const row = ws.addRow([
      tName,
      m.n ?? '—',
      m.mean !== null && m.mean !== undefined ? parseFloat(fmt(m.mean)) : '—',
      m.sd   !== null && m.sd   !== undefined ? parseFloat(fmt(m.sd))   : '—',
      m.se   !== null && m.se   !== undefined ? parseFloat(fmt(m.se))   : '—',
      m.cv   !== null && m.cv   !== undefined ? parseFloat(fmt(m.cv, 1)) : '—',
      efficacyVal,
      m.cldLetter || '—',
      sig,
    ]);
    // Number format on numeric columns
    ['C', 'D', 'E', 'F'].forEach(col => {
      const cell = row.getCell(col);
      if (typeof cell.value === 'number') cell.numFmt = NUM_FMT_2;
    });
    if (idx % 2 === 0) {
      row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
    }
  });

  // PI-4: footnote row for excluded params
  if (efficacyExcluded) {
    ws.addRow([]);
    const noteRow = ws.addRow([`* ${param.label || param.key} is an adverse-effect parameter. Efficacy % is not scientifically applicable.`]);
    noteRow.getCell(1).font = { italic: true, color: { argb: 'FF888888' } };
    ws.mergeCells(`A${noteRow.number}:I${noteRow.number}`);
  }

  // Footer rows
  ws.addRow([]);
  if (anova) {
    const footerData = [
      ['Grand Mean', anova.grandMean !== null ? parseFloat(fmt(anova.grandMean)) : '—'],
      ['SEm±',       anova.sem        !== null ? parseFloat(fmt(anova.sem))       : '—'],
      ['LSD 5%',     anova.lsd5       !== null ? parseFloat(fmt(anova.lsd5))      : '—'],
      ['LSD 1%',     anova.lsd1       !== null ? parseFloat(fmt(anova.lsd1))      : '—'],
      ['CV%',        anova.cv         !== null ? fmt(anova.cv, 1) + '%'           : '—'],
    ];
    footerData.forEach(([label, value]) => {
      const row = ws.addRow([label, value]);
      row.getCell(1).font = BOLD_FONT;
      if (typeof value === 'number') row.getCell(2).numFmt = NUM_FMT_2;
    });
  }

  autoColumnWidths(ws);
}

/**
 * Sheet 6 — ANOVA Table
 */
function buildSheet6Anova(wb, reportData) {
  const ws = wb.addWorksheet('ANOVA Table');
  const param = reportData.primaryParameter || {};
  const anova = param.anova || null;
  const meta  = reportData.meta || {};

  const isStripeDesc = Boolean(meta.isNonRandomizedStripe || param.eligibilityReason === 'non_randomized_stripe');
  if (isStripeDesc) {
    const titleRow = ws.addRow([`Descriptive Summary (Non-Randomized Stripe Layout) — ${param.label || param.key || 'Primary Parameter'}`]);
    titleRow.getCell(1).font = { bold: true, size: 12, color: { argb: 'FF2C3E50' } };
    ws.mergeCells(`A${titleRow.number}:H${titleRow.number}`);
    titleRow.height = 22;

    addHeaderRow(ws, ['Treatment', 'n', 'Mean', 'Median', 'SD', 'SE', 'Min', 'Max']);
    const descMap = param.descriptiveStats || {};
    const meansMap = param.means || {};
    const trtNames = [...new Set([...Object.keys(descMap), ...Object.keys(meansMap)])];
    trtNames.forEach((tName, idx) => {
      const ds = descMap[tName] || meansMap[tName] || {};
      const row = ws.addRow([
        tName,
        ds.n ?? '—',
        typeof ds.mean === 'number' ? parseFloat(ds.mean.toFixed(2)) : (typeof ds === 'number' ? parseFloat(ds.toFixed(2)) : '—'),
        typeof ds.median === 'number' ? parseFloat(ds.median.toFixed(2)) : '—',
        typeof ds.sd === 'number' ? parseFloat(ds.sd.toFixed(2)) : '—',
        typeof ds.se === 'number' ? parseFloat(ds.se.toFixed(2)) : '—',
        typeof ds.min === 'number' ? parseFloat(ds.min.toFixed(2)) : '—',
        typeof ds.max === 'number' ? parseFloat(ds.max.toFixed(2)) : '—',
      ]);
      if (idx % 2 === 0) row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
    });

    ws.addRow([]);
    const limRow = ws.addRow([
      `Limitation: ${param.limitations || 'Inferential ANOVA, F-values, p-values, and LSD grouping letters were omitted because this stripe layout is non-randomized. Descriptive statistics only.'}`
    ]);
    limRow.getCell(1).font = { italic: true, size: 10, color: { argb: 'FF7F8C8D' } };
    ws.mergeCells(`A${limRow.number}:H${limRow.number}`);
    autoColumnWidths(ws);
    return;
  }

  // Derive header model strictly from the actual ANOVA source rows when present (never print "(CRD model)" above a 4-row RCBD table!)
  let headerModel = meta.analysisModel || '';
  if (anova && Array.isArray(anova.source)) {
    headerModel = anova.source.includes('Blocks') ? 'RCBD' : 'CRD';
  }
  const modelNote = headerModel && headerModel !== 'RCBD'
    ? ` (${headerModel} model)`
    : '';

  // Title row
  const titleRow = ws.addRow([`ANOVA Source Table${modelNote} — ${param.label || param.key || 'Primary Parameter'}`]);
  titleRow.getCell(1).font = { bold: true, size: 12, color: { argb: 'FF2C3E50' } };
  ws.mergeCells(`A${titleRow.number}:F${titleRow.number}`);
  titleRow.height = 22;

  addHeaderRow(ws, ['Source of Variation', 'SS', 'df', 'MS', 'F-value', 'p-value']);

  if (anova && !anova.error) {
    const sources = anova.source || [];
    sources.forEach((src, i) => {
      const pVal = anova.p?.[i] ?? null;
      const fVal = anova.f?.[i] ?? null;
      const msVal = anova.ms?.[i] ?? null;
      const row = ws.addRow([
        src,
        anova.ss?.[i] ?? '—',
        anova.df?.[i] ?? '—',
        msVal !== null ? msVal : '—',
        fVal  !== null ? fVal  : '—',
        pVal  !== null ? pVal  : '—',
      ]);

      // Number formats
      const bCell = row.getCell(2); if (typeof bCell.value === 'number') bCell.numFmt = NUM_FMT_2;
      const dCell = row.getCell(4); if (typeof dCell.value === 'number') dCell.numFmt = NUM_FMT_2;
      const eCell = row.getCell(5); if (typeof eCell.value === 'number') eCell.numFmt = NUM_FMT_2;
      const fCell = row.getCell(6); if (typeof fCell.value === 'number') fCell.numFmt = NUM_FMT_4;

      // Highlight significant Treatment row (p < 0.05)
      if (src === 'Treatments' && pVal !== null && pVal < 0.05) {
        row.eachCell({ includeEmpty: true }, cell => { cell.fill = SIG_FILL; });
      } else if (i % 2 === 0) {
        row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
      }
    });
    // Significance statement
    ws.addRow([]);
    const sigRow = ws.addRow([anova.significance_label || '']);
    sigRow.getCell(1).font = { italic: true, size: 10 };
    ws.mergeCells(`A${sigRow.number}:F${sigRow.number}`);
  } else {
    const noRow = ws.addRow(['Insufficient data for ANOVA.']);
    noRow.getCell(1).font = { italic: true, color: { argb: 'FF888888' } };
  }

  autoColumnWidths(ws);
}

/**
 * Sheet 7 — Post-Hoc Comparisons
 *
 * Reads `reportData.primaryParameter.anova.comparisons` (normalised by
 * buildAnovaShape in reportDataBuilder.js).  Each comparison object has:
 *   treatmentA, treatmentB, meanA, meanB, diff, criticalValue, significant
 */
function buildSheet7PostHoc(wb, reportData) {
  const ws = wb.addWorksheet('Post-Hoc Comparisons');
  const param = reportData.primaryParameter || {};
  const anova = param.anova || null;
  const postHocMethod = param.postHocMethod || '';

  // Title row indicating which post-hoc test was used
  const methodLabel = postHocMethod
    ? `Post-Hoc Comparisons — ${param.label || param.key || 'Primary Parameter'} (${postHocMethod.toUpperCase()})`
    : `Post-Hoc Comparisons — ${param.label || param.key || 'Primary Parameter'}`;
  const titleRow = ws.addRow([methodLabel]);
  titleRow.getCell(1).font = { bold: true, size: 12, color: { argb: 'FF2C3E50' } };
  ws.mergeCells(`A${titleRow.number}:G${titleRow.number}`);
  titleRow.height = 22;

  // Header columns: Treatment A | Treatment B | Mean A | Mean B | Mean Difference | Critical Value | Significant
  addHeaderRow(ws, ['Treatment A', 'Treatment B', 'Mean A', 'Mean B', 'Mean Difference', 'Critical Value', 'Significant']);

  // Read comparisons from anova.comparisons (populated by buildAnovaShape)
  const comparisons = Array.isArray(anova?.comparisons) ? anova.comparisons : [];

  if (comparisons.length > 0) {
    comparisons.forEach((comp, idx) => {
      const meanAVal      = comp.meanA          !== null && comp.meanA          !== undefined ? parseFloat(fmt(comp.meanA))          : '—';
      const meanBVal      = comp.meanB          !== null && comp.meanB          !== undefined ? parseFloat(fmt(comp.meanB))          : '—';
      const diffVal       = comp.diff           !== null && comp.diff           !== undefined ? parseFloat(fmt(comp.diff))           : '—';
      const critVal       = comp.criticalValue  !== null && comp.criticalValue  !== undefined ? parseFloat(fmt(comp.criticalValue))  : '—';
      const sigLabel      = comp.significant ? 'Yes' : 'No';

      const row = ws.addRow([
        comp.treatmentA || '—',
        comp.treatmentB || '—',
        meanAVal,
        meanBVal,
        diffVal,
        critVal,
        sigLabel,
      ]);

      // Number formats for numeric columns: C (Mean A), D (Mean B), E (Mean Diff), F (Critical Value)
      ['C', 'D', 'E', 'F'].forEach(col => {
        const cell = row.getCell(col);
        if (typeof cell.value === 'number') cell.numFmt = NUM_FMT_2;
      });

      // Highlight significant pairs with green tint
      if (comp.significant) {
        row.eachCell({ includeEmpty: true }, cell => { cell.fill = SIG_FILL; });
      } else if (idx % 2 === 0) {
        row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
      }
    });
  } else {
    // No comparisons available — write informative message instead of a placeholder row
    const noRow = ws.addRow(['No post-hoc comparisons available for this dataset']);
    ws.mergeCells(`A${noRow.number}:G${noRow.number}`);
    noRow.getCell(1).font = { italic: true, color: { argb: 'FF888888' } };
  }

  autoColumnWidths(ws);
}

/**
 * Sheet 8 — All Parameters Data
 *
 * Task 16.2 (Excel): Excel workbooks do not have Compact_Template vs Comprehensive_Template
 * distinction (unlike PDF). All parameters are always rendered, including those where all
 * treatment means are null/absent (displayed as '—'). This is the Comprehensive behaviour
 * and is intentional — users may filter or hide rows as needed in Excel.
 */
function buildSheet8AllParameters(wb, reportData) {
  const ws = wb.addWorksheet('All Parameters');
  const allParams = Array.isArray(reportData.parameters) ? reportData.parameters : [];

  const LIGHT_BLUE_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE3F2FD' } };

  allParams.forEach((paramEntry, paramIdx) => {
    if (paramIdx > 0) ws.addRow([]); // blank separator

    // Parameter label row
    const labelRow = ws.addRow([paramEntry.label || paramEntry.key || `Parameter ${paramIdx + 1}`]);
    labelRow.getCell(1).font = { bold: true, size: 11 };
    labelRow.eachCell({ includeEmpty: true }, cell => { cell.fill = LIGHT_BLUE_FILL; });
    ws.mergeCells(`A${labelRow.number}:H${labelRow.number}`);

    // Means table header
    addHeaderRow(ws, ['Treatment', 'n', 'Mean', 'SD', 'SE', 'CLD', 'F-value', 'p-value']);

    const meansObj = paramEntry.means || {};
    const anova = paramEntry.anova || null;
    const fVal = anova?.f?.[0] ?? null;
    const pVal = anova?.p?.[0] ?? null;
    const treatNames = Object.keys(meansObj);

    treatNames.forEach((tName, idx) => {
      const m = meansObj[tName] || {};
      const row = ws.addRow([
        tName,
        m.n ?? '—',
        m.mean !== null && m.mean !== undefined ? parseFloat(fmt(m.mean)) : '—',
        m.sd   !== null && m.sd   !== undefined ? parseFloat(fmt(m.sd))   : '—',
        m.se   !== null && m.se   !== undefined ? parseFloat(fmt(m.se))   : '—',
        m.cldLetter || '—',
        idx === 0 && fVal !== null ? parseFloat(fmt(fVal, 3)) : '',
        idx === 0 && pVal !== null ? pVal : '',
      ]);
      ['C', 'D', 'E'].forEach(col => {
        const cell = row.getCell(col);
        if (typeof cell.value === 'number') cell.numFmt = NUM_FMT_2;
      });
      const pCell = row.getCell('H');
      if (typeof pCell.value === 'number') pCell.numFmt = NUM_FMT_4;

      if (idx % 2 === 0) {
        row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
      }
    });
  });

  autoColumnWidths(ws);
}

/**
 * Sheet 9 — Time-Series Data
 */
function buildSheet9TimeSeries(wb, reportData) {
  const ws = wb.addWorksheet('Time-Series Data');
  const timeSeries = reportData.timeSeries || {};
  const daas = Array.isArray(timeSeries.daas) ? timeSeries.daas : [];

  // Header: Treatment | [DAA1] DAA | [DAA2] DAA | ...
  addHeaderRow(ws, ['Treatment', ...daas.map(d => `${d} DAA`)]);

  // Collect treatment names from timeSeries (skip 'daas' key)
  const treatmentNames = Object.keys(timeSeries).filter(k => k !== 'daas');

  treatmentNames.forEach((tName, idx) => {
    const tsRow = [tName, ...daas.map(daa => {
      const cell = timeSeries[tName]?.[daa];
      return cell && cell.mean !== null && cell.mean !== undefined
        ? parseFloat(fmt(cell.mean))
        : '—';
    })];
    const row = ws.addRow(tsRow);
    // Number format for DAA columns
    daas.forEach((_, colOffset) => {
      const cell = row.getCell(2 + colOffset);
      if (typeof cell.value === 'number') cell.numFmt = NUM_FMT_2;
    });
    if (idx % 2 === 0) {
      row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
    }
  });

  autoColumnWidths(ws);
}

/**
 * Sheet 10 — Yield
 */
function buildSheet10Yield(wb, reportData) {
  const ws = wb.addWorksheet('Yield');
  const yieldData = reportData.yield;
  const yieldMeans = yieldData?.means && Object.keys(yieldData.means).length > 0
    ? yieldData.means
    : null;
  const harvestPickings = Array.isArray(reportData.harvestPickings) ? reportData.harvestPickings : [];
  const harvestSummary = reportData.harvestSummary || {};

  if (!yieldMeans && harvestPickings.length === 0) {
    ws.addRow(['No yield or harvest data recorded in this project']);
    autoColumnWidths(ws);
    return;
  }

  // Title row
  const titleRow = ws.addRow(['Yield & Agronomic Harvest Analysis']);
  titleRow.getCell(1).font = { bold: true, size: 14, color: { argb: 'FF2C3E50' } };
  ws.mergeCells(`A${titleRow.number}:J${titleRow.number}`);
  titleRow.height = 24;

  // 1. Dynamic Harvest Pickings Log Table (respects unit, grading status & single vs multi-picking)
  if (harvestPickings.length > 0) {
    const parseOptNum = (v) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) ? Number(v) : null;
    const sumUnit = Object.values(harvestSummary).find(s => s?.yieldUnit)?.yieldUnit
      || harvestPickings.find(p => p?.yieldUnit)?.yieldUnit
      || 'kg/plot';
    const isAreaPickUnit = /\/(ha|ac|acre|m2|m²|sq\.?\s*m)/i.test(sumUnit);
    const pickWeightUnit = isAreaPickUnit ? sumUnit : (sumUnit.split('/')[0] || 'kg');
    const unitDenomLabel = /\/ha/i.test(sumUnit) ? 'ha'
      : /\/(ac|acre)/i.test(sumUnit) ? 'acre'
      : /\/(m2|m²|sq\.?\s*m)/i.test(sumUnit) ? 'm²'
      : /\/plant/i.test(sumUnit) ? 'Plant'
      : /\/pot/i.test(sumUnit) ? 'Pot'
      : 'Plot';
    const uniquePickDates = [...new Set(harvestPickings.map(p => String(p.harvestDate || p.date || '').slice(0, 10)).filter(Boolean))];
    const isMultiPick = uniquePickDates.length > 1;
    const anyExplicitUnm = harvestPickings.some(p => parseOptNum(p.actualUnmarketableWeight ?? p.unmarketableWeight) !== null);

    ws.addRow([]);
    const sec1 = ws.addRow([isMultiPick ? '1. Sequential Harvest Pickings Log' : '1. Harvest Log (Single Picking)']);
    sec1.getCell(1).font = { bold: true, size: 11, color: { argb: 'FF2C3E50' } };
    ws.mergeCells(`A${sec1.number}:J${sec1.number}`);

    const pickHead = ws.addRow([
      'Picking #', 'Harvest Date', 'Treatment Name', 'Plot #',
      `${anyExplicitUnm ? 'Marketable' : 'Recorded'} Yield (${pickWeightUnit})`,
      `Unmarketable Yield (${pickWeightUnit})`,
      `Total Yield (${pickWeightUnit})`,
      'Marketable %', 'Specimen Count', 'Quality Notes'
    ]);
    pickHead.eachCell({ includeEmpty: true }, cell => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF27AE60' } };
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { horizontal: 'center' };
    });

    harvestPickings.forEach((p, idx) => {
      const mVal = parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0;
      const rawU = parseOptNum(p.actualUnmarketableWeight ?? p.unmarketableWeight);
      const hasU = rawU !== null;
      const tot = hasU ? (mVal + rawU) : mVal;
      const mPct = hasU ? (tot > 0 ? ((mVal / tot) * 100).toFixed(1) + '%' : '—') : 'Not Assessed';
      const row = ws.addRow([
        `Picking ${p.pickingNumber || (idx + 1)}`,
        p.harvestDate || '—',
        p.treatmentName || '—',
        p.plotNumber || '—',
        mVal > 0 ? parseFloat(fmt(mVal)) : (p.actualMarketableWeight ?? '—'),
        hasU ? parseFloat(fmt(rawU)) : 'Not Recorded',
        tot > 0 ? parseFloat(fmt(tot)) : '—',
        mPct,
        p.actualFruitCount ?? p.fruitCount ?? p.flowerCount ?? '—',
        p.notes || '—'
      ]);
      if (idx % 2 === 0) row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
    });

    // 2. Treatment Harvest Yield Summary (adapts single vs multi-picking, unit & grading status)
    if (Object.keys(harvestSummary).length > 0) {
      ws.addRow([]);
      const sec2 = ws.addRow([isMultiPick ? '2. Cumulative Treatment Harvest Yield Summary' : '2. Treatment Harvest Yield Summary']);
      sec2.getCell(1).font = { bold: true, size: 11, color: { argb: 'FF2C3E50' } };
      ws.mergeCells(`A${sec2.number}:H${sec2.number}`);

      const sumPrefix = isMultiPick ? 'Cumulative ' : '';
      const sumHead = ws.addRow([
        'Treatment Name', 'Pickings Count', `${sumPrefix}${anyExplicitUnm ? 'Marketable' : 'Recorded'} (${sumUnit})`,
        `${sumPrefix}Unmarketable (${sumUnit})`, `${sumPrefix}Total (${sumUnit})`,
        `Mean Yield / ${unitDenomLabel} (${sumUnit})`, 'Overall Marketable %',
        'Total Count', '% Gain vs Control'
      ]);
      sumHead.eachCell({ includeEmpty: true }, cell => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF34495E' } };
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.alignment = { horizontal: 'center' };
      });

      const ctlEntry = Object.entries(harvestSummary).find(([k]) => /control|untreated|check|utc/i.test(k));
      const ctlYield = ctlEntry
        ? (ctlEntry[1].meanYieldPerPlot ?? ctlEntry[1].cumMarketable)
        : (Object.values(harvestSummary)[0]?.meanYieldPerPlot ?? Object.values(harvestSummary)[0]?.cumMarketable ?? 0);

      Object.entries(harvestSummary).forEach(([tName, s], sIdx) => {
        let diffStr = 'Control (Ref)';
        const cmpVal = s.meanYieldPerPlot ?? s.cumMarketable;
        if (!/control|untreated|check|utc/i.test(tName)) {
          if (ctlYield > 0 && cmpVal > 0) {
            const diff = ((cmpVal - ctlYield) / ctlYield) * 100;
            diffStr = `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%`;
          } else {
            diffStr = '—';
          }
        }
        const rowHasU = s.hasExplicitUnmarketable === true || (s.hasExplicitUnmarketable === undefined && s.cumUnmarketable > 0);
        const row = ws.addRow([
          tName,
          s.pickingsCount,
          parseFloat(fmt(s.cumMarketable)),
          rowHasU && s.cumUnmarketable !== null ? parseFloat(fmt(s.cumUnmarketable)) : 'Not Recorded',
          parseFloat(fmt(s.cumTotal)),
          s.meanYieldPerPlot !== undefined ? parseFloat(fmt(s.meanYieldPerPlot)) : '—',
          rowHasU && s.marketablePct !== null ? fmt(s.marketablePct, 1) + '%' : 'Not Assessed',
          s.cumFruitCount > 0 ? s.cumFruitCount : '—',
          diffStr
        ]);
        if (sIdx % 2 === 0) row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
      });
    }
  }

  // 3. Statistical Means & ANOVA (if available)
  if (yieldMeans) {
    ws.addRow([]);
    const sec3 = ws.addRow(['3. Statistical Yield Means & Variance Analysis']);
    sec3.getCell(1).font = { bold: true, size: 11, color: { argb: 'FF2C3E50' } };
    ws.mergeCells(`A${sec3.number}:I${sec3.number}`);

    const yAnova = yieldData.anova || null;
    const pVal0  = yAnova?.p?.[0] ?? null;
    const sig    = sigStars(pVal0);

    const meta = reportData.meta || {};
    const firstTreatment = Array.isArray(reportData.treatmentList) ? reportData.treatmentList[0] : null;
    const yMeta = yieldData.meta || {};
    const yieldUnit          = yMeta.YieldUnit           || meta.YieldUnit           || firstTreatment?.YieldUnit           || 'kg';
    const grainMoisture      = yMeta.GrainMoisture       || meta.GrainMoisture       || firstTreatment?.GrainMoisture       || null;
    const thousandGrainWeight= yMeta.ThousandGrainWeight || meta.ThousandGrainWeight || firstTreatment?.ThousandGrainWeight || null;
    const harvestDAA         = yMeta.HarvestDAA          || meta.HarvestDAA          || firstTreatment?.HarvestDAA          || null;

    const metaHeaderRow = ws.addRow(['Yield Unit', 'Grain Moisture (%)', '1000-Grain Wt (g)', 'Harvest DAA']);
    metaHeaderRow.eachCell({ includeEmpty: true }, cell => {
      cell.font = { bold: true, size: 9, color: { argb: 'FF555555' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F5E9' } };
    });
    const metaValRow = ws.addRow([
      yieldUnit,
      grainMoisture  != null ? parseFloat(fmt(grainMoisture, 1))       : '—',
      thousandGrainWeight != null ? parseFloat(fmt(thousandGrainWeight, 2)) : '—',
      harvestDAA     != null ? harvestDAA                               : '—',
    ]);
    metaValRow.eachCell({ includeEmpty: true }, cell => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F8E9' } };
    });
    ws.addRow([]);

    addHeaderRow(ws, ['Treatment', 'n', 'Mean', 'SD', 'SE', 'CV%', 'Efficacy (%)', 'CLD Letter', 'Significance']);

    Object.entries(yieldMeans).forEach(([tName, m], idx) => {
      const row = ws.addRow([
        tName,
        m.n ?? '—',
        m.mean !== null && m.mean !== undefined ? parseFloat(fmt(m.mean)) : '—',
        m.sd   !== null && m.sd   !== undefined ? parseFloat(fmt(m.sd))   : '—',
        m.se   !== null && m.se   !== undefined ? parseFloat(fmt(m.se))   : '—',
        m.cv   !== null && m.cv   !== undefined ? parseFloat(fmt(m.cv, 1)) : '—',
        m.efficacy_pct !== null && m.efficacy_pct !== undefined ? parseFloat(fmt(m.efficacy_pct, 1)) : '—',
        m.cldLetter || '—',
        sig,
      ]);
      ['C', 'D', 'E', 'F', 'G'].forEach(col => {
        const cell = row.getCell(col);
        if (typeof cell.value === 'number') cell.numFmt = NUM_FMT_2;
      });
      if (idx % 2 === 0) {
        row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
      }
    });

    ws.addRow([]);
    if (yAnova) {
      [
        ['Grand Mean', yAnova.grandMean],
        ['SEm±',       yAnova.sem],
        ['LSD 5%',     yAnova.lsd5],
        ['LSD 1%',     yAnova.lsd1],
        ['CV%',        yAnova.cv !== null ? fmt(yAnova.cv, 1) + '%' : '—'],
      ].forEach(([label, value]) => {
        const row = ws.addRow([label, value !== null && value !== undefined ? value : '—']);
        row.getCell(1).font = BOLD_FONT;
      });
    }
  }

  autoColumnWidths(ws);
}

/**
 * Sheet 11 — Weather
 */
function buildSheet11Weather(wb, reportData) {
  const ws = wb.addWorksheet('Weather');
  const weather = Array.isArray(reportData.weather) ? reportData.weather : [];

  addHeaderRow(ws, ['Date', 'DAA', 'Temp (°C)', 'Humidity (%)', 'Wind (km/h)', 'Rain (mm)']);

  if (weather.length === 0) {
    const noRow = ws.addRow(['No weather data recorded']);
    ws.mergeCells(`A${noRow.number}:F${noRow.number}`);
    noRow.getCell(1).font = { italic: true, color: { argb: 'FF888888' } };
  } else {
    weather.forEach((w, idx) => {
      const row = ws.addRow([
        w.date || '—',
        w.daa  !== null && w.daa  !== undefined ? w.daa  : '—',
        w.temp !== null && w.temp !== undefined ? w.temp : '—',
        w.humidity !== null && w.humidity !== undefined ? w.humidity : '—',
        w.wind !== null && w.wind !== undefined ? w.wind : '—',
        w.rain !== null && w.rain !== undefined ? w.rain : '—',
      ]);
      ['C', 'D', 'E', 'F'].forEach(col => {
        const cell = row.getCell(col);
        if (typeof cell.value === 'number') cell.numFmt = NUM_FMT_2;
      });
      if (idx % 2 === 0) {
        row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
      }
    });
  }

  autoColumnWidths(ws);
}

/**
 * Sheet 12 — Charts (data for charting)
 */
function buildSheet12Charts(wb, reportData) {
  const ws = wb.addWorksheet('Charts');
  const param = reportData.primaryParameter || {};
  const meansObj = param.means || {};
  const timeSeries = reportData.timeSeries || {};
  const daas = Array.isArray(timeSeries.daas) ? timeSeries.daas : [];

  // Note cell
  const noteRow = ws.addRow(['Use the data ranges below to create charts in Excel']);
  noteRow.getCell(1).font = { italic: true, size: 10, color: { argb: 'FF555555' } };
  ws.mergeCells(`A${noteRow.number}:G${noteRow.number}`);
  ws.addRow([]);

  // Bar chart data table
  const barLabelRow = ws.addRow(['Bar Chart Data — Treatment Means with SE']);
  barLabelRow.getCell(1).font = BOLD_FONT;
  ws.mergeCells(`A${barLabelRow.number}:C${barLabelRow.number}`);

  addHeaderRow(ws, ['Treatment', 'Mean', 'SE']);
  const treatmentNames = Object.keys(meansObj);
  treatmentNames.forEach((tName, idx) => {
    const m = meansObj[tName] || {};
    const row = ws.addRow([
      tName,
      m.mean !== null && m.mean !== undefined ? parseFloat(fmt(m.mean)) : '—',
      m.se   !== null && m.se   !== undefined ? parseFloat(fmt(m.se))   : '—',
    ]);
    ['B', 'C'].forEach(col => {
      const cell = row.getCell(col);
      if (typeof cell.value === 'number') cell.numFmt = NUM_FMT_2;
    });
    if (idx % 2 === 0) {
      row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
    }
  });

  ws.addRow([]);

  // Time-series data table
  if (daas.length > 0) {
    const tsLabelRow = ws.addRow(['Time-Series Data — Treatment Means by DAA']);
    tsLabelRow.getCell(1).font = BOLD_FONT;
    ws.mergeCells(tsLabelRow.number, 1, tsLabelRow.number, 1 + daas.length);

    addHeaderRow(ws, ['Treatment', ...daas.map(d => `${d} DAA`)]);
    const tsNames = Object.keys(timeSeries).filter(k => k !== 'daas');
    tsNames.forEach((tName, idx) => {
      const row = ws.addRow([
        tName,
        ...daas.map(daa => {
          const cell = timeSeries[tName]?.[daa];
          return cell?.mean !== null && cell?.mean !== undefined
            ? parseFloat(fmt(cell.mean))
            : '—';
        }),
      ]);
      daas.forEach((_, colOffset) => {
        const cell = row.getCell(2 + colOffset);
        if (typeof cell.value === 'number') cell.numFmt = NUM_FMT_2;
      });
      if (idx % 2 === 0) {
        row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
      }
    });
  }

  autoColumnWidths(ws);
}

/**
 * Sheet 13 — Photos
 */
function buildSheet13Photos(wb, reportData) {
  const ws = wb.addWorksheet('Photos');
  const photos = Array.isArray(reportData.photos) ? reportData.photos : [];

  // ── Task 18.4: Workbook size guard ────────────────────────────────────────
  // Count photos whose fileData is actual base64 (not a URL, not null, not the
  // sentinel '[base64-removed]') and estimate projected size at ~300 KB each.
  const PHOTO_SIZE_ESTIMATE_BYTES = 300 * 1024; // 300 KB per photo
  const WORKBOOK_SIZE_LIMIT_BYTES = 50 * 1024 * 1024; // 50 MB

  const photosWithFileData = photos.filter(p =>
    p.fileData &&
    p.fileData !== '[base64-removed]' &&
    !p.fileData.startsWith('http') // not a URL
  );
  const projectedSize = photosWithFileData.length * PHOTO_SIZE_ESTIMATE_BYTES;
  const exceedsSizeLimit = projectedSize > WORKBOOK_SIZE_LIMIT_BYTES;

  // If >50 photos OR projected base64 size >50 MB, insert a header warning row
  if (photos.length > 50 || exceedsSizeLimit) {
    const warningMsg = exceedsSizeLimit
      ? `Note: Large photo count detected (${photos.length} photos, ~${Math.round(projectedSize / (1024 * 1024))} MB projected). Images referenced by URL only to stay within 50 MB workbook limit.`
      : `Note: Large photo count detected. Images referenced by URL only to stay within 50 MB workbook limit.`;
    const warnRow = ws.addRow([warningMsg]);
    ws.mergeCells(`A${warnRow.number}:D${warnRow.number}`);
    warnRow.getCell(1).font = { bold: true, color: { argb: 'FF856404' } };
    warnRow.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF3CD' } };
    warnRow.height = 22;
  }

  addHeaderRow(ws, ['Treatment', 'DAA', 'Date', 'URL']);

  // Note about embedded images
  const noteRow = ws.addRow(['Embedded photo images require manual insertion — URLs listed for reference']);
  ws.mergeCells(`A${noteRow.number}:D${noteRow.number}`);
  noteRow.getCell(1).font = { italic: true, color: { argb: 'FF888888' } };

  photos.forEach((photo, idx) => {
    // Task 5.2: Use resolvePhotoSrc() instead of raw photo.url
    const resolvedUrl = resolvePhotoSrc(photo);
    const row = ws.addRow([
      photo.treatment || '—',
      photo.daa !== null && photo.daa !== undefined ? photo.daa : '—',
      photo.date || '—',
      resolvedUrl || 'Image unavailable',
    ]);
    if (idx % 2 === 0) {
      row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
    }
    // Make URL cell a hyperlink only when a valid resolved URL exists
    if (resolvedUrl) {
      const urlCell = row.getCell(4);
      urlCell.value = { text: resolvedUrl, hyperlink: resolvedUrl };
      urlCell.font = { color: { argb: 'FF0563C1' }, underline: true };
    }
  });

  autoColumnWidths(ws);
}

/**
 * Sheet 14 — Audit Trail (protected, read-only)
 */
function buildSheet14AuditTrail(wb, reportData) {
  const ws = wb.addWorksheet('Audit Trail');
  const auditTrail = reportData.auditTrail || {};

  addHeaderRow(ws, ['Field', 'Value']);

  // Flatten audit trail fields — generatedBy is an object, expand to separate rows
  const fields = [
    ['Report UUID',           auditTrail.reportUUID       || '—'],
    ['Generated On',          auditTrail.generatedOn      || '—'],
    ['Generated By (Name)',   auditTrail.generatedBy?.name  || '—'],
    ['Generated By (Email)',  auditTrail.generatedBy?.email || '—'],
    ['App Version',           auditTrail.appVersion       || '—'],
    ['Stats Engine Version',  auditTrail.statsEngineVersion || '—'],
    ['Report Template',       auditTrail.reportTemplate   || '—'],
    ['Project Name',          auditTrail.projectName      || '—'],
    ['Project ID',            auditTrail.projectId        || '—'],
  ];

  fields.forEach(([field, value], idx) => {
    const row = ws.addRow([field, value]);
    row.getCell(1).font = BOLD_FONT;
    if (idx % 2 === 0) {
      row.eachCell({ includeEmpty: true }, cell => { cell.fill = ALT_FILL; });
    }
  });

  autoColumnWidths(ws);

  // Task 5.3: Protect the sheet (locked, no password required)
  ws.protect('', {
    selectLockedCells: true,
    selectUnlockedCells: true,
  });
}

/**
 * Sheet 14 — Correlation Matrix
 */
function buildSheet14Correlation(wb, reportData) {
  const ws = wb.addWorksheet('Correlation Matrix');
  const corrMatrix = reportData.correlationMatrix;
  if (!corrMatrix || corrMatrix.params?.length < 2) {
    ws.addRow(['No correlation data available (need ≥ 2 parameters with data)']);
    return;
  }
  const params = corrMatrix.params;
  const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0D9488' } };
  const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  const SIG_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD4EDDA' } };
  const NUM_FMT_4 = '0.0000';

  // Header row: blank, then param labels
  const headerRow = ws.addRow(['Parameter', ...params]);
  headerRow.eachCell(c => { c.fill = HEADER_FILL; c.font = HEADER_FONT; c.alignment = { horizontal: 'center' }; });
  headerRow.height = 18;

  // Body rows: one per parameter
  params.forEach((pA, rowIdx) => {
    const rowValues = [pA];
    params.forEach(pB => {
      const cell = corrMatrix.matrix?.[pA]?.[pB];
      if (!cell || cell.r == null) {
        rowValues.push('N/A');
      } else if (pA === pB) {
        rowValues.push(1.000);
      } else {
        const label = cell.stars ? `${parseFloat(cell.r.toFixed(4))}${cell.stars}` : parseFloat(cell.r.toFixed(4));
        rowValues.push(label);
      }
    });
    const row = ws.addRow(rowValues);
    row.getCell(1).font = { bold: true };
    // Highlight high positive/negative correlations
    params.forEach((pB, colIdx) => {
      const cell = corrMatrix.matrix?.[pA]?.[pB];
      if (cell && cell.r != null && Math.abs(cell.r) >= 0.7 && cell.p < 0.05) {
        const excelCell = row.getCell(colIdx + 2);
        excelCell.fill = SIG_FILL;
      }
    });
    if (rowIdx % 2 === 0) {
      row.eachCell({ includeEmpty: false }, (c, cn) => {
        if (cn > 1 && !c.fill?.fgColor?.argb?.includes('D4')) {
          c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0FAF8' } };
        }
      });
    }
  });

  // Footnote
  ws.addRow([]);
  const noteRow = ws.addRow(['* p < 0.05  ** p < 0.01  N/A = fewer than 4 treatment pairs available']);
  noteRow.getCell(1).font = { italic: true, color: { argb: 'FF888888' } };
  ws.mergeCells(noteRow.number, 1, noteRow.number, 1 + params.length);

  // Auto column widths
  ws.columns.forEach(col => {
    let max = 14;
    col.eachCell({ includeEmpty: false }, c => { const l = String(c.value || '').length; if (l > max) max = l; });
    col.width = Math.min(max + 2, 30);
  });
}

/**
 * Sheet 15 — Tidy Data
 */
function buildSheet15TidyData(wb, reportData) {
  const ws = wb.addWorksheet('Tidy Data');
  const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2C3E50' } };
  const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  const ALT_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8F9FA' } };

  const meta = reportData.meta || {};
  const categoryConfig = meta.categoryConfig || {};
  const obsFields = (categoryConfig.observationFields || [])
    .filter(f => f.type === 'number')
    .map(f => f.key);

  const fixedCols = [
    'ProjectID', 'ProjectName', 'TrialID', 'PlotNumber', 'BlockID',
    'TreatmentName', 'DosageValue', 'DosageUnit', 'BBCH',
    'Crop', 'Variety', 'PreviousCrop', 'IrrigationMethod', 'PlantPopulation',
    'GPSLatitude', 'GPSLongitude', 'SoilPH', 'SoilClay',
    'DAA', 'ObservationDate',
  ];

  // Header row
  const headerRow = ws.addRow([...fixedCols, ...obsFields]);
  headerRow.eachCell(c => { c.fill = HEADER_FILL; c.font = HEADER_FONT; c.alignment = { horizontal: 'center' }; });
  headerRow.height = 18;

  // Build rows from rawMatrix if available
  const rawMatrix = reportData.rawMatrix || {};
  const projectId = meta.projectName ? String(meta.projectName).slice(0, 20) : 'N/A';

  let rowIdx = 0;
  for (const [treatmentName, reps] of Object.entries(rawMatrix)) {
    for (const [repId, repData] of Object.entries(reps || {})) {
      const dataRow = [
        projectId,
        meta.projectName || '—',
        repData.trialID || repId,
        repData.plotNumber || repId || '—',
        repId,
        treatmentName,
        repData.dosage || '—',
        repData.unit || '—',
        repData.bbch || '',
        repData.crop || '',
        repData.variety || '',
        repData.previousCrop || '',
        repData.irrigationMethod || '',
        repData.plantPopulation || '',
        repData.lat || '',
        repData.lon || '',
        repData.soilPH || '',
        repData.soilClay || '',
        repData.daa ?? '',
        repData.date || '',
        ...obsFields.map(k => {
          const v = repData[k];
          return (v === null || v === undefined) ? '' : v;
        }),
      ];
      const row = ws.addRow(dataRow);
      if (rowIdx % 2 === 0) {
        row.eachCell({ includeEmpty: true }, c => { c.fill = ALT_FILL; });
      }
      rowIdx++;
    }
  }

  if (rowIdx === 0) {
    const noDataRow = ws.addRow(['No tidy data available — rawMatrix is empty. Use Tidy Data Export (CSV) from the Reports page for complete per-observation rows.']);
    ws.mergeCells(noDataRow.number, 1, noDataRow.number, fixedCols.length + obsFields.length);
    noDataRow.getCell(1).font = { italic: true, color: { argb: 'FF888888' } };
  }

  ws.columns.forEach(col => {
    let max = 12;
    col.eachCell({ includeEmpty: false }, c => { const l = String(c.value || '').length; if (l > max) max = l; });
    col.width = Math.min(max + 2, 30);
  });
}

// ─── Main export ───────────────────────────────────────────────────────────────

/**
 * Generates and triggers download of a 15-sheet Excel project report.
 *
 * @param {object} reportData  — ReportData object from reportDataBuilder.js
 * @param {object} [options]   — reserved for future use
 */
export async function generateProjectExcel(reportData, options = {}) {
  const wb = new ExcelJS.Workbook();

  // Workbook metadata
  wb.creator = 'Miklens Trial Manager';
  wb.lastModifiedBy = 'Miklens Trial Manager';
  wb.created  = new Date();
  wb.modified = new Date();
  wb.properties.date1904 = false;

  // Build all sheets in order
  buildSheet1Cover(wb, reportData);
  buildSheet2TrialInfo(wb, reportData);
  buildSheet3TreatmentList(wb, reportData);
  buildSheet4RawData(wb, reportData);
  buildSheet5TreatmentMeans(wb, reportData);
  buildSheet6Anova(wb, reportData);
  buildSheet7PostHoc(wb, reportData);
  buildSheet8AllParameters(wb, reportData);
  buildSheet9TimeSeries(wb, reportData);
  buildSheet10Yield(wb, reportData);
  buildSheet11Weather(wb, reportData);
  buildSheet12Charts(wb, reportData);
  buildSheet13Photos(wb, reportData);
  buildSheet14AuditTrail(wb, reportData);
  buildSheet14Correlation(wb, reportData);
  buildSheet15TidyData(wb, reportData);

  if (options.returnWorkbook) return wb;

  // Write to buffer and trigger download
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob(
    [buffer],
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  );

  const dateStr  = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const filename = `ProjectReport_${safeName(reportData.meta?.projectName)}_${dateStr}.xlsx`;
  saveAs(blob, filename);
}
