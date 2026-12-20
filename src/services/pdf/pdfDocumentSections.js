/**
 * pdfDocumentSections.js
 *
 * Reusable jsPDF document section renderers extracted from pdfReportRenderer.js:
 * - addSectionHeading / addDecimalHeading
 * - paginate16Photos
 * - renderAuditTrailPage
 * - renderTableOfContents
 */

import autoTable from 'jspdf-autotable';
import { toastService } from '../toastService.js';
import { loadReportImageAsDataUrl } from '../../utils/photoUtils.js';
import { ensureSpace } from '../pdfPrimitives.js';

function checkPageBreak(doc, y, _ph, needed = 30) {
  return ensureSpace(doc, y, needed, 20, 20);
}

/**
 * Draws a colored left-bar section heading.
 * Returns the new y position after the heading.
 */
export function addSectionHeading(doc, text, y, ph, color) {
  y = checkPageBreak(doc, y, ph, 20);
  const pw = doc.internal.pageSize.getWidth();
  // Colored left accent bar
  doc.setFillColor(...color);
  doc.rect(14, y - 4, 3, 10, 'F');
  // Heading text
  doc.setFontSize(13);
  doc.setFont(undefined, 'bold');
  doc.setTextColor(...color);
  doc.text(text, 19, y + 3);
  // Underline
  doc.setDrawColor(...color);
  doc.setLineWidth(0.3);
  doc.line(19, y + 5, pw - 14, y + 5);
  doc.setTextColor(0, 0, 0);
  doc.setFont(undefined, 'normal');
  doc.setFontSize(10);
  return y + 12;
}

// ─── Task 8.2: Paginated photo helper ────────────────────────────────────────

/**
 * Renders photos in batches of 16 onto PDF pages using either a 4×4 thumbnail
 * grid or a one-photo-per-page full-page layout.
 *
 * @param {object}   doc    - jsPDF instance
 * @param {Array}    photos - array of PhotoRecord objects (with resolvedSrc)
 * @param {number}   y      - current y position on the page
 * @param {number}   ph     - page height in mm
 * @param {number[]} color  - [r,g,b] accent colour
 * @param {'thumbnail'|'fullpage'} mode - layout mode
 * @returns {number} Final y position after last photo
 */
export async function paginate16Photos(doc, photos, y, ph, color, mode) {
  if (!Array.isArray(photos) || photos.length === 0) return y;

  const pw = doc.internal.pageSize.getWidth();

  if (mode === 'fullpage') {
    // ── Full-page mode: 1 photo per page ──────────────────────────────────
    for (const photo of photos) {
      doc.addPage();
      y = 20;

      const imgW = pw - 28;

      if (!photo.resolvedSrc) {
        // Grey placeholder rectangle
        doc.setFillColor(200, 200, 200);
        doc.rect(14, y, imgW, 120, 'F');
        doc.setFontSize(10);
        doc.setTextColor(80, 80, 80);
        doc.text('Image unavailable', 14 + imgW / 2, y + 62, { align: 'center' });
        doc.setTextColor(0, 0, 0);
        y += 128;
      } else {
        try {
          const imgData = await loadReportImageAsDataUrl(photo.resolvedSrc, 1200);
          if (imgData) {
            // Determine height maintaining aspect ratio (max 180mm tall)
            const imgEl = new Image();
            imgEl.src = imgData;
            await new Promise(r => { imgEl.onload = r; imgEl.onerror = r; });
            const ar = (imgEl.width > 0 && imgEl.height > 0) ? imgEl.width / imgEl.height : 1;
            const imgH = Math.min(imgW / ar, 180);
            y = checkPageBreak(doc, y, ph, imgH + 14);
            doc.addImage(imgData, 'JPEG', 14, y, imgW, imgH);
            // Caption
            const caption = [
              photo.treatment || '',
              photo.daa !== null && photo.daa !== undefined ? `${photo.daa} DAA` : '',
              photo.plotNumber ? `Plot ${photo.plotNumber}` : '',
              photo.label || '',
            ].filter(Boolean).join(' | ');
            if (caption) {
              doc.setFontSize(8);
              doc.setTextColor(80, 80, 80);
              doc.text(caption, 14 + imgW / 2, y + imgH + 5, { align: 'center', maxWidth: imgW });
              doc.setTextColor(0, 0, 0);
            }
            y += imgH + 14;
          } else {
            // Fallback placeholder if toBase64 returned null
            doc.setFillColor(200, 200, 200);
            doc.rect(14, y, imgW, 80, 'F');
            doc.setFontSize(10);
            doc.setTextColor(80, 80, 80);
            doc.text('Image unavailable', 14 + imgW / 2, y + 42, { align: 'center' });
            doc.setTextColor(0, 0, 0);
            y += 88;
          }
        } catch {
          doc.setFillColor(200, 200, 200);
          doc.rect(14, y, imgW, 80, 'F');
          doc.setFontSize(10);
          doc.setTextColor(80, 80, 80);
          doc.text('Image unavailable', 14 + imgW / 2, y + 42, { align: 'center' });
          doc.setTextColor(0, 0, 0);
          y += 88;
        }
      }
    }
    return y;
  }

  // ── Thumbnail mode: 4×4 grid, 16 photos per page ─────────────────────────
  const photosPerRow = 4;
  const cellW = (pw - 28) / photosPerRow;   // ≈ (210 - 28) / 4 ≈ 45.5 mm
  const cellH = 30;                          // ≈ 30 mm per cell
  const labelH = 6;
  const rowH = cellH + labelH + 2;

  // Memory guard state: once heap exceeds 512 MB, switch to URL-only mode for
  // all remaining photos in this call (Req 9.2).
  const HEAP_LIMIT = 512 * 1024 * 1024; // 512 MB in bytes
  let urlOnlyMode = false;
  let pageRow = 0;

  for (let i = 0; i < photos.length; i++) {
    const col = i % photosPerRow;

    // New page every 16 photos (except at the very start when y is already set)
    if (i > 0 && i % 16 === 0) {
      doc.addPage();
      y = 20;
      pageRow = 0;

      // ── Memory check at the start of each new batch of 16 (Req 9.2) ──────
      try {
        const heapUsed = performance?.memory?.usedJSHeapSize;
        if (!urlOnlyMode && heapUsed !== undefined && heapUsed > HEAP_LIMIT) {
          urlOnlyMode = true;
          toastService.show({
            msg: 'Memory limit reached — switching to URL-only photo mode',
            type: 'warning',
          });
        }
      } catch {
        // performance.memory not available in this browser — continue without guard
      }
    }

    // Check page break before each row (at the start of each row)
    if (col === 0) {
      const targetRowY = y + pageRow * rowH;
      const checkedY = checkPageBreak(doc, targetRowY, ph, rowH);
      if (checkedY !== targetRowY) {
        y = checkedY;
        pageRow = 0;
      }
    }

    const x = 14 + col * cellW;
    const rowY = y + pageRow * rowH;

    const photo = photos[i];

    if (urlOnlyMode) {
      // ── URL-only mode: grey placeholder + URL text caption (Req 9.2) ─────
      doc.setFillColor(180, 180, 180);
      doc.rect(x, rowY, cellW - 2, cellH, 'F');
      doc.setFontSize(6);
      doc.setTextColor(60, 60, 60);
      doc.text('URL only', x + (cellW - 2) / 2, rowY + cellH / 2, { align: 'center' });
      doc.setTextColor(0, 0, 0);
      const urlCaption = photo.resolvedSrc || photo.url || `Photo ${i + 1}`;
      doc.setFontSize(6);
      doc.setTextColor(60, 60, 60);
      doc.text(urlCaption, x, rowY + cellH + 4, { maxWidth: cellW - 2 });
      doc.setTextColor(0, 0, 0);
    } else if (!photo.resolvedSrc && !photo.url && !photo.fileData && !photo.driveId) {
      // Grey placeholder
      doc.setFillColor(200, 200, 200);
      doc.rect(x, rowY, cellW - 2, cellH, 'F');
      doc.setFontSize(7);
      doc.setTextColor(80, 80, 80);
      doc.text('Image unavailable', x + (cellW - 2) / 2, rowY + cellH / 2, { align: 'center' });
      doc.setTextColor(0, 0, 0);
      const caption = [
        photo.treatment || '',
        photo.daa !== null && photo.daa !== undefined ? `${photo.daa} DAA` : '',
      ].filter(Boolean).join(' | ') || photo.label || `Photo ${i + 1}`;
      doc.setFontSize(6);
      doc.setTextColor(60, 60, 60);
      doc.text(caption, x, rowY + cellH + 4, { maxWidth: cellW - 2 });
      doc.setTextColor(0, 0, 0);
    } else {
      try {
        const imgData = await loadReportImageAsDataUrl(photo, 400);
        if (imgData) {
          doc.addImage(imgData, 'JPEG', x, rowY, cellW - 2, cellH);
        } else {
          doc.setFillColor(200, 200, 200);
          doc.rect(x, rowY, cellW - 2, cellH, 'F');
          doc.setFontSize(7);
          doc.setTextColor(80, 80, 80);
          doc.text('Image unavailable', x + (cellW - 2) / 2, rowY + cellH / 2, { align: 'center' });
          doc.setTextColor(0, 0, 0);
        }
      } catch {
        doc.setFillColor(200, 200, 200);
        doc.rect(x, rowY, cellW - 2, cellH, 'F');
        doc.setFontSize(7);
        doc.setTextColor(80, 80, 80);
        doc.text('Image unavailable', x + (cellW - 2) / 2, rowY + cellH / 2, { align: 'center' });
        doc.setTextColor(0, 0, 0);
      }

      const caption = [
        photo.treatment || '',
        photo.daa !== null && photo.daa !== undefined ? `${photo.daa} DAA` : '',
      ].filter(Boolean).join(' | ') || photo.label || `Photo ${i + 1}`;
      doc.setFontSize(6);
      doc.setTextColor(60, 60, 60);
      doc.text(caption, x, rowY + cellH + 4, { maxWidth: cellW - 2 });
      doc.setTextColor(0, 0, 0);
    }

    if (col === photosPerRow - 1 || i === photos.length - 1) {
      pageRow++;
    }
  }

  y = y + pageRow * rowH;

  return y;
}

// ─── Task 8.3: Audit Trail page renderer ─────────────────────────────────────

/**
 * Adds a new page and renders the Report Audit Trail as a 2-column Field/Value table.
 * Also embeds the reportUUID into the PDF's /Keywords metadata field.
 *
 * @param {object}   doc        - jsPDF instance
 * @param {object}   auditTrail - AuditTrailRecord from reportData.auditTrail
 * @param {number[]} color      - [r,g,b] accent colour
 */
export function renderAuditTrailPage(doc, auditTrail, color) {
  const ph = doc.internal.pageSize.getHeight();
  const pw = doc.internal.pageSize.getWidth();
  const trail = auditTrail || {};

  doc.addPage();
  let y = 20;
  y = addSectionHeading(doc, 'Report Audit Trail', y, ph, color);

  // Horizontal separator line
  doc.setDrawColor(...color);
  doc.setLineWidth(0.4);
  doc.line(14, y, pw - 14, y);
  y += 6;

  // Embed UUID into PDF metadata /Keywords field
  if (trail.reportUUID) {
    try {
      doc.setProperties({ keywords: trail.reportUUID });
    } catch { /* metadata embedding is best-effort */ }
  }

  const generatedBy = trail.generatedBy || {};
  const auditRows = [
    ['Report UUID',         trail.reportUUID || '—'],
    ['Generated On',        trail.generatedOn || '—'],
    ['Generated By (Name)', generatedBy.name || '—'],
    ['Generated By (Email)', generatedBy.email || '—'],
    ['App Version',         trail.appVersion || '—'],
    ['Stats Engine Version', trail.statsEngineVersion || '—'],
    ['Report Template',     trail.reportTemplate || '—'],
    ['Project Name',        trail.projectName || '—'],
    ['Project ID',          trail.projectId || '—'],
  ];

  autoTable(doc, {
    startY: y,
    head: [['Field', 'Value']],
    body: auditRows,
    theme: 'striped',
    headStyles: {
      fillColor: color,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 9,
    },
    bodyStyles: { fontSize: 9 },
    columnStyles: {
      0: { cellWidth: 55, fontStyle: 'bold' },
      1: { cellWidth: 'auto' },
    },
    margin: { left: 14, right: 14 },
  });
}

// ─── Task 8.4: Decimal-numbered section heading ───────────────────────────────

/**
 * Renders a decimal-numbered section heading (e.g. "1.0 Introduction",
 * "2.1 Methods") with the same visual style as addSectionHeading().
 * The caller passes the full text including the decimal prefix.
 *
 * @param {object}   doc   - jsPDF instance
 * @param {string}   text  - Full heading text, e.g. "1.0 Introduction"
 * @param {number}   y     - Current y position
 * @param {number}   ph    - Page height in mm
 * @param {number[]} color - [r,g,b] accent colour
 * @returns {number} New y position after heading
 */
export function addDecimalHeading(doc, text, y, ph, color) {
  y = checkPageBreak(doc, y, ph, 20);
  const pw = doc.internal.pageSize.getWidth();

  // Coloured left accent bar (same geometry as addSectionHeading)
  doc.setFillColor(...color);
  doc.rect(14, y - 4, 3, 10, 'F');

  // Heading text — bold, coloured, 13pt
  doc.setFontSize(13);
  doc.setFont(undefined, 'bold');
  doc.setTextColor(...color);
  doc.text(text, 19, y + 3);

  // Underline
  doc.setDrawColor(...color);
  doc.setLineWidth(0.3);
  doc.line(19, y + 5, pw - 14, y + 5);

  // Reset styles
  doc.setTextColor(0, 0, 0);
  doc.setFont(undefined, 'normal');
  doc.setFontSize(10);

  return y + 12;
}

// ─── Task 9.2: Table of Contents renderer ────────────────────────────────────

/**
 * Renders a "Table of Contents" section onto the current page.
 * Each entry shows the section title on the left, dot-leaders, and the page
 * number on the right.
 *
 * @param {object}   doc      - jsPDF instance
 * @param {Array<{title:string, page:number}>} sections - TOC entries
 * @param {number}   y        - Current y position
 * @param {number}   ph       - Page height in mm
 * @param {number[]} color    - [r,g,b] accent colour
 * @returns {number} Final y position after the last TOC entry
 */
export function renderTableOfContents(doc, sections, y, ph, color) {
  const pw = doc.internal.pageSize.getWidth();
  const leftX  = 14;
  const rightX = pw - 14;
  const contentW = rightX - leftX;

  y = addSectionHeading(doc, 'Table of Contents', y, ph, color);

  if (!Array.isArray(sections) || sections.length === 0) {
    doc.setFontSize(9);
    doc.setTextColor(120, 120, 120);
    doc.text('No sections available.', leftX, y);
    doc.setTextColor(0, 0, 0);
    return y + 8;
  }

  doc.setFontSize(10);

  for (const section of sections) {
    y = checkPageBreak(doc, y, ph, 8);

    const title   = String(section.title || '');
    const pageNum = String(section.page != null ? section.page : '—');

    // Measure widths
    doc.setFont(undefined, 'normal');
    const titleW   = doc.getTextWidth(title);
    const pageW    = doc.getTextWidth(pageNum);
    const dotChar  = '.';
    const dotW     = doc.getTextWidth(dotChar);
    const gapW     = 4; // mm padding on each side of dots

    // Available space for dots
    const dotsSpace = contentW - titleW - pageW - gapW * 2;
    const dotCount  = dotsSpace > 0 ? Math.floor(dotsSpace / dotW) : 0;
    const dots      = dotChar.repeat(Math.max(dotCount, 3));

    // Draw title
    doc.setTextColor(0, 0, 0);
    doc.text(title, leftX, y);

    // Draw dots
    doc.setTextColor(160, 160, 160);
    doc.text(dots, leftX + titleW + gapW, y);

    // Draw page number right-aligned
    doc.setTextColor(0, 0, 0);
    doc.text(pageNum, rightX, y, { align: 'right' });

    y += 7;
  }

  doc.setFont(undefined, 'normal');
  doc.setFontSize(10);
  doc.setTextColor(0, 0, 0);

  return y + 4;
}
