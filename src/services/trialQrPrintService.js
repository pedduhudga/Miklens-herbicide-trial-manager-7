import QRCodeLib from 'qrcode';
import { escapeHtml } from '../utils/sanitize.js';
import { formatDate, formatDateTime } from '../utils/dateUtils.js';
import { getCategoryConfig } from '../utils/categoryConfig.js';
import { sortTrialsForCardPrinting } from '../utils/trialCardPrintUtils.js';
import { toastService } from './toastService.js';

export function sanitizePrintHtml(value) {
  if (value == null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function getTrialCardPrintSettings(qrCardSize) {
  const sizeMap = {
    'id-card': { cardWidth: 9, cardHeight: 6, label: 'ID' },
    a6: { cardWidth: 10, cardHeight: 14, label: 'A6' },
    a4: { cardWidth: 19, cardHeight: 13, label: 'A4' },
  };
  return sizeMap[qrCardSize] || sizeMap['id-card'];
}

export async function generateQrCodeDataUrl(dataString) {
  try {
    return await QRCodeLib.toDataURL(dataString, {
      width: 256,
      margin: 2,
      color: { dark: '#000000', light: '#ffffff' },
      errorCorrectionLevel: 'M',
    });
  } catch (error) {
    console.error('QR code generation failed:', error);
    return null;
  }
}

export function buildTrialCardsCss(cardWidth, cardHeight) {
  return `
      @page {
        size: auto;
        margin: 0mm;
      }
      @media print {
        body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .no-print { display: none !important; }
      }
      body { margin: 10mm; font-family: system-ui, -apple-system, sans-serif; background: #ffffff; }
      .print-header {
        margin-bottom: 0.5cm;
        padding: 0.35cm 0.45cm;
        border: 1px solid #e2e8f0;
        border-radius: 6px;
        background: #f8fafc;
      }
      .print-header h2 { margin: 0 0 0.15cm; font-size: 14pt; color: #0f172a; }
      .print-header p { margin: 0; font-size: 9pt; color: #64748b; }
      .page {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(${cardWidth}cm, 1fr));
        gap: 0.5cm;
        page-break-after: always;
      }
      .card {
        width: ${cardWidth}cm;
        height: ${cardHeight}cm;
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        padding: 0px;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        page-break-inside: avoid;
        overflow: hidden;
        position: relative;
        background: #ffffff;
        box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05);
      }
      .card-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 10px;
        font-size: 8pt;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        border-bottom: 1px solid;
      }
      .block-theme-1 { background-color: #ecfdf5; border-color: #a7f3d0; color: #065f46; }
      .block-theme-2 { background-color: #eff6ff; border-color: #bfdbfe; color: #1e40af; }
      .block-theme-3 { background-color: #faf5ff; border-color: #e9d5ff; color: #6b21a8; }
      .block-theme-4 { background-color: #fff7ed; border-color: #fed7aa; color: #9a3412; }
      .block-theme-5 { background-color: #fef2f2; border-color: #fecaca; color: #991b1b; }
      .block-theme-6 { background-color: #fefce8; border-color: #fef08a; color: #854d0e; }
      
      .card-content {
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        height: calc(100% - 28px);
        box-sizing: border-box;
        position: relative;
      }
      .card-title-row {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 8px;
        margin-bottom: 6px;
      }
      .card-title-row h3 {
        font-size: 11pt;
        margin: 0;
        font-weight: 800;
        color: #0f172a;
        line-height: 1.25;
      }
      .logo { max-width: 2.2cm; max-height: 1cm; object-fit: contain; flex-shrink: 0; }
      .card-body { padding-right: 2.6cm; flex-grow: 1; }
      .card-body p { font-size: 8pt; margin: 3px 0; color: #475569; display: flex; align-items: center; gap: 4px; }
      .card-body p strong { color: #1e293b; font-weight: 600; }
      .card-footer {
        position: absolute;
        right: 12px;
        bottom: 10px;
        text-align: right;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
      }
      .qr-code { width: 2.2cm; height: 2.2cm; display: block; border: 1px solid #f1f5f9; border-radius: 6px; padding: 2px; background: #ffffff; }
      .trial-id { font-size: 7.5px; color: #94a3b8; margin-top: 4px; font-family: monospace; }
      .coord-grid {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        margin-top: 6px;
      }
      .coord-item {
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 4px;
        padding: 3px 7px;
        font-size: 7.5pt;
        color: #334155;
        line-height: 1.3;
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .coord-item strong {
        color: #64748b;
        font-size: 6pt;
        text-transform: uppercase;
        font-weight: 700;
      }
      .coord-item span {
        color: #1e293b;
        font-weight: 700;
        letter-spacing: 0.01em;
      }
    `;
}

export async function buildTrialCardsMarkup({
  selectedTrials,
  companyLogo,
  fields,
  blocks,
  projects,
  buildPrintableTrialUrl,
}) {
  const cards = [];
  const emojiMap = ['🟢', '🔵', '🟣', '🟠', '🔴', '🟡'];

  for (const trial of selectedTrials) {
    const qrCodeUrl = await generateQrCodeDataUrl(buildPrintableTrialUrl(trial));
    const formattedDate = formatDateTime(trial.Date);

    const trialCat = trial.Category || 'herbicide';
    const cConf = getCategoryConfig(trialCat);
    const targetLabel = cConf.targetLabel || 'Weed Species';
    const targetValue = trialCat === 'herbicide' ? trial.WeedSpecies || '' : trial[cConf.targetField] || '';

    const blockIndex = blocks && trial.BlockID ? blocks.findIndex((b) => String(b.ID) === String(trial.BlockID)) : -1;
    const blockColorIdx = blockIndex !== -1 ? blockIndex % 6 : 0;
    const blockThemeClass = `block-theme-${blockColorIdx + 1}`;
    const blockEmoji = emojiMap[blockColorIdx] || '🟢';

    const blockName = trial.BlockID ? blocks?.find((b) => String(b.ID) === String(trial.BlockID))?.Name || '' : '';
    const rawDesignType = trial.TrialDesign || (trial.ProjectID ? 'RCBD' : 'Standard');
    const isOpenFieldMisdefaultedPot =
      rawDesignType === 'PotTrial' &&
      !trial.ProjectID &&
      !trial.PotRow &&
      !trial.PotCol &&
      !trial.PotLabel &&
      (!trial.SiteType || /open field|fallow|non-crop/i.test(trial.SiteType));
    const isUngroupedMisdefaultedRcbd =
      rawDesignType === 'RCBD' && !trial.ProjectID && !trial.BlockID && !trial.PlotNumber && !trial.Replication;
    const designType = isOpenFieldMisdefaultedPot || isUngroupedMisdefaultedRcbd ? 'Standard' : rawDesignType;

    const trialProj = projects?.find((p) => p.ID === trial.ProjectID);
    const designLabel =
      designType === 'PotTrial'
        ? trialProj?.Name || 'Pot Trials'
        : designType === 'Standard'
          ? /pot|greenhouse|indoor|lab|shade/i.test(trial.SiteType || '')
            ? 'Standard Trial'
            : 'Individual Field'
          : designType;

    const isLayoutDescriptor = /greenhouse|pot layout|polyhouse|grid layout/i.test(blockName);
    const meaningfulBlockName = blockName && !isLayoutDescriptor ? blockName : '';
    const bannerTitle = meaningfulBlockName
      ? `${blockEmoji} ${meaningfulBlockName}`
      : designType === 'PotTrial'
        ? '🪴 Trial Card'
        : '📋 Trial Card';

    let designMarkup = '';
    if (fields.designDetails) {
      const items = [];
      if (designType === 'PotTrial') {
        const colNum = String(trial.PotCol || '').trim();
        const rowNum = String(trial.PotRow || '').trim();
        const repNum = String(trial.Replication || '').trim();
        const colParts = [];
        if (colNum) colParts.push(`Col ${colNum}`);
        if (rowNum) colParts.push(`Row ${rowNum}`);
        if (repNum) colParts.push(`Rep ${repNum}`);
        if (colParts.length > 0) {
          items.push(`<strong>Pos</strong><span>${sanitizePrintHtml(colParts.join(' · '))}</span>`);
        } else if (trial.PotLabel) {
          items.push(`<strong>Pot</strong><span>${sanitizePrintHtml(trial.PotLabel)}</span>`);
        }
      } else {
        if (blockName) items.push(`<strong>Block</strong><span>${sanitizePrintHtml(blockName)}</span>`);
        if (trial.Replication) items.push(`<strong>Rep</strong><span>${sanitizePrintHtml(trial.Replication)}</span>`);
        if (trial.PlotNumber) items.push(`<strong>Plot</strong><span>#${sanitizePrintHtml(trial.PlotNumber)}</span>`);
        if (trial.SubBlockID) items.push(`<strong>Sub-Blk</strong><span>${sanitizePrintHtml(trial.SubBlockID)}</span>`);
        if (trial.MainFactor) items.push(`<strong>Main Fac</strong><span>${sanitizePrintHtml(trial.MainFactor)}</span>`);
        if (trial.SubFactor) items.push(`<strong>Sub Fac</strong><span>${sanitizePrintHtml(trial.SubFactor)}</span>`);
      }

      if (items.length > 0) {
        designMarkup = `
            <div class="coord-grid">
              ${items.map((item) => `<div class="coord-item">${item}</div>`).join('')}
            </div>
          `;
      }
    }

    const hasLogo =
      fields.logo &&
      companyLogo &&
      (companyLogo.startsWith('data:') || companyLogo.startsWith('http') || companyLogo.startsWith('/') || companyLogo.startsWith('.'));

    cards.push(`
        <div class="card">
          <div class="card-banner ${blockThemeClass}">
            <span>${sanitizePrintHtml(bannerTitle)}</span>
            <span>${sanitizePrintHtml(designLabel)}</span>
          </div>
          <div class="card-content">
            <div>
              <div class="card-title-row">
                <h3>${fields.formulationName ? sanitizePrintHtml(trial.FormulationName || 'Untitled Trial') : 'Trial Card'}</h3>
                ${hasLogo ? `<img src="${companyLogo}" class="logo" alt="Logo">` : ''}
              </div>
              <div class="card-body">
                ${fields.investigator && trial.InvestigatorName ? `<p>👤 <strong>Inv:</strong> ${sanitizePrintHtml(trial.InvestigatorName)}</p>` : ''}
                ${fields.date && trial.Date ? `<p>📅 <strong>Date:</strong> ${sanitizePrintHtml(formattedDate)}</p>` : ''}
                ${fields.dosage && trial.Dosage ? `<p>🧪 <strong>Dose:</strong> ${sanitizePrintHtml(trial.Dosage)}</p>` : ''}
                ${fields.location && trial.Location ? `<p>📍 <strong>Loc:</strong> ${sanitizePrintHtml(trial.Location)}</p>` : ''}
                ${fields.targetField && targetValue ? `<p>🎯 <strong>${escapeHtml(targetLabel)}:</strong> ${sanitizePrintHtml(targetValue)}</p>` : ''}
                ${designMarkup}
              </div>
            </div>
            <div class="card-footer">
              ${qrCodeUrl ? `<img src="${qrCodeUrl}" class="qr-code" alt="QR Code">` : ''}
              ${fields.trialId ? `<div class="trial-id">ID: ${escapeHtml(trial.ID.slice(-10))}</div>` : ''}
            </div>
          </div>
        </div>
      `);
  }
  return `<div class="page">${cards.join('')}</div>`;
}

export async function printBulkQrCards({
  trials,
  selectedForBulk,
  qrPrintOrder,
  qrCardSize,
  projects,
}) {
  const rawSelectedTrials = (trials || []).filter((t) => selectedForBulk.has(t.ID));
  if (rawSelectedTrials.length === 0) return;
  const selectedTrials = sortTrialsForCardPrinting(rawSelectedTrials, qrPrintOrder, projects || []);
  if (selectedTrials.length === 0) return;

  const sizeConfig = {
    'id-card': { width: '85mm', height: '54mm', cols: 2, qrSize: 120, fontSize: '10px' },
    a6: { width: '148mm', height: '105mm', cols: 1, qrSize: 180, fontSize: '12px' },
    a4: { width: '210mm', height: '297mm', cols: 2, qrSize: 200, fontSize: '14px' },
  };
  const config = sizeConfig[qrCardSize] || sizeConfig['id-card'];

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    toastService.warning('Popup blocked — please allow popups to print.');
    return;
  }

  const appBase = window.location.origin + window.location.pathname;
  const trialUrls = {};
  selectedTrials.forEach((t) => {
    trialUrls[t.ID] = `${appBase}#/live/${t.ID}`;
  });

  const fmtD = (d) => formatDate(d);

  const cardsHtml = selectedTrials
    .map((trial) => {
      const trialCat = trial.Category || 'herbicide';
      const cConf = getCategoryConfig(trialCat);
      const targetLabel = cConf.targetLabel || 'Weed Species';
      const targetValue = trial[cConf.targetField] || trial.WeedSpecies || '';
      return `
        <div class="qr-card" style="
          width: ${config.width};
          min-height: ${config.height};
          border: 2px solid #0d9488;
          border-radius: 12px;
          padding: 14px 12px;
          margin: 8px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: space-between;
          background: white;
          box-shadow: 0 2px 8px rgba(0,0,0,0.1);
          page-break-inside: avoid;
          box-sizing: border-box;
        ">
          <div style="font-size: ${config.fontSize}; font-weight: 800; color: #0d9488; text-align: center; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-bottom: 6px;">
            ${escapeHtml(trial.FormulationName || 'Trial')}
          </div>
          <canvas id="qr-${escapeHtml(trial.ID)}" style="display:block; margin: 4px auto;"></canvas>
          <div style="font-size: calc(${config.fontSize} - 1px); color: #475569; text-align: center; line-height: 1.5; margin-top: 6px; width: 100%;">
            ${trial.InvestigatorName ? `<div><b>Inv:</b> ${escapeHtml(trial.InvestigatorName)}</div>` : ''}
            ${trial.Location ? `<div><b>Loc:</b> ${escapeHtml(trial.Location)}</div>` : ''}
            ${trial.Date ? `<div><b>Date:</b> ${escapeHtml(fmtD(trial.Date))}</div>` : ''}
            ${trial.Dosage ? `<div><b>Dose:</b> ${escapeHtml(trial.Dosage)}</div>` : ''}
            ${targetValue ? `<div style="font-size:9px; color:#64748b; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:100%;"><b>${escapeHtml(targetLabel)}:</b> ${escapeHtml(targetValue)}</div>` : ''}
            <div style="font-size: 8px; color: #94a3b8; margin-top: 5px; font-family: monospace;">ID: ${escapeHtml(trial.ID.slice(-10))}</div>
          </div>
        </div>
      `;
    })
    .join('');

  const urlMapJson = JSON.stringify(trialUrls).replace(/<\/script>/gi, '<\\/script>');

  printWindow.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>QR Trial Cards</title>
  <script src="https://cdn.jsdelivr.net/npm/qrcode/build/qrcode.min.js">${'</scr' + 'ipt>'}
  <style>
    @media print {
      body { margin: 0; padding: 0; }
      .no-print { display: none !important; }
      .qr-card { break-inside: avoid; }
    }
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; margin: 0; padding: 20px; }
    .controls { text-align: center; padding: 20px; background: white; border-radius: 12px; margin-bottom: 20px; box-shadow: 0 2px 8px rgba(0,0,0,0.1); }
    .print-btn { background: #0d9488; color: white; border: none; padding: 12px 24px; border-radius: 8px; font-size: 16px; cursor: pointer; }
    .print-btn:hover { background: #0f766e; }
    .cards-container { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
  </style>
</head>
<body>
  <div class="controls no-print">
    <h2 style="margin:0 0 8px;">QR Trial Cards &mdash; ${selectedTrials.length} card${selectedTrials.length > 1 ? 's' : ''}</h2>
    <p style="margin:0 0 12px; color:#64748b;">Size: ${escapeHtml(qrCardSize.toUpperCase())} &bull; Each QR links to the live trial page</p>
    <button class="print-btn" onclick="window.print()">🖨 Print Cards</button>
  </div>
  <div class="cards-container">
    ${cardsHtml}
  </div>
  <script>
    var urlMap = ${urlMapJson};
    function generateAll() {
      var ids = Object.keys(urlMap);
      ids.forEach(function(id) {
        var canvas = document.getElementById('qr-' + id);
        if (!canvas) return;
        QRCode.toCanvas(canvas, urlMap[id], {
          width: ${config.qrSize},
          margin: 1,
          color: { dark: '#0d9488', light: '#ffffff' },
          errorCorrectionLevel: 'H'
        }, function(err) { if (err) console.error('QR error for', id, err); });
      });
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', generateAll);
    } else {
      generateAll();
    }
  ${'</scr' + 'ipt>'}
</body>
</html>`);
  printWindow.document.close();
}

export async function printBulkQrCardsLegacy({
  trials,
  selectedForBulk,
  qrPrintOrder,
  qrCardSize,
  projects,
  blocks,
  settings,
  qrFields,
  buildPrintableTrialUrl,
}) {
  const rawSelectedTrials = (trials || []).filter((t) => selectedForBulk.has(t.ID));
  if (rawSelectedTrials.length === 0) return;

  const selectedTrials = sortTrialsForCardPrinting(rawSelectedTrials, qrPrintOrder, projects || []);

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    toastService.warning('Popup blocked — please allow popups to print.');
    return;
  }

  toastService.show({ msg: 'Generating print layout in sequential lane order...', type: 'info' });

  const firstTrial = selectedTrials[0];
  const proj = projects?.find((p) => p.ID === firstTrial?.ProjectID);
  const titleName = proj ? proj.Name : firstTrial?.FormulationName || 'Trials';
  const cleanTitle = titleName.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim() || 'Trial_Cards';
  const dateStr = new Date().toISOString().slice(0, 10);
  const documentTitle = `Trial_Cards_${cleanTitle.replace(/\s+/g, '_')}_${dateStr}`;

  const { cardWidth, cardHeight, label } = getTrialCardPrintSettings(qrCardSize);
  const companyLogo = settings?.logoBase64 || '';
  const cardsMarkup = await buildTrialCardsMarkup({
    selectedTrials,
    companyLogo,
    fields: qrFields,
    blocks,
    projects,
    buildPrintableTrialUrl,
  });
  const cardsCss = buildTrialCardsCss(cardWidth, cardHeight);
  const orderTitle =
    qrPrintOrder === 'row'
      ? 'By Row / Replication'
      : qrPrintOrder === 'plot'
        ? 'By Plot Number'
        : 'By Column / Treatment (Lane Order)';

  printWindow.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(documentTitle)}</title>
  <style>${cardsCss}</style>
</head>
<body>
  <div class="print-header no-print">
    <h2>Trial Cards</h2>
    <p>${selectedTrials.length} card${selectedTrials.length > 1 ? 's' : ''} • Size ${escapeHtml(label)} • Sequence: <b>${escapeHtml(orderTitle)}</b></p>
  </div>
  ${cardsMarkup}
</body>
</html>`);
  printWindow.document.close();
  setTimeout(() => {
    printWindow.focus();
    printWindow.print();
    printWindow.close();
  }, 500);
}
