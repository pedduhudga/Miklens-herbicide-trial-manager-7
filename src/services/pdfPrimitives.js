/**
 * Shared pure PDF utility primitives for jsPDF report renderers.
 * Kept dependency-free so any renderer can import them without circular dependencies.
 */

/**
 * Converts a CSS hex color string (#RGB or #RRGGBB) to an [r, g, b] array.
 */
export function hexToRgb(hex, fallback = [15, 23, 42]) {
  if (typeof hex !== 'string') return fallback;
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    return [
      parseInt(cleaned[0] + cleaned[0], 16),
      parseInt(cleaned[1] + cleaned[1], 16),
      parseInt(cleaned[2] + cleaned[2], 16),
    ];
  }
  if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    return [
      parseInt(cleaned.slice(0, 2), 16),
      parseInt(cleaned.slice(2, 4), 16),
      parseInt(cleaned.slice(4, 6), 16),
    ];
  }
  return fallback;
}

/**
 * Sanitizes text for jsPDF's built-in Latin-1 fonts (replacing typographic dashes/quotes
 * and stripping unsupported control characters), with optional truncation.
 */
export function sanitizePdfText(text, maxLen = 0) {
  if (text === null || text === undefined) return '';
  let out = String(text)
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...');
  out = Array.from(out)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
    })
    .join('')
    .trim();
  if (maxLen > 0 && out.length > maxLen) {
    out = `${out.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
  }
  return out;
}

/**
 * Ensures enough vertical space remains on the current PDF page; otherwise adds a page
 * and returns `marginTop`.
 */
export function ensureSpace(doc, currentY, neededHeight = 30, marginTop = 20, marginBottom = 20) {
  const pageHeight = doc?.internal?.pageSize?.getHeight?.() ?? 297;
  if (currentY + neededHeight > pageHeight - marginBottom) {
    doc.addPage();
    return marginTop;
  }
  return currentY;
}

/**
 * Computes scaled { width, height } preserving aspect ratio inside a bounding box.
 */
export function fitImageAspectRatio(imgWidth, imgHeight, maxWidth, maxHeight) {
  const w = Number(imgWidth);
  const h = Number(imgHeight);
  const mw = Number(maxWidth);
  const mh = Number(maxHeight);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || mw <= 0 || mh <= 0) {
    return { width: Math.max(0, mw || 0), height: Math.max(0, mh || 0) };
  }
  const scale = Math.min(mw / w, mh / h);
  return {
    width: w * scale,
    height: h * scale,
  };
}

/**
 * Draws standardized "Page i of N" (optionally prefixed with `label`) across PDF pages.
 */
export function drawPageNumberFooter(
  doc,
  {
    label = '',
    align = 'center',
    marginX = 14,
    offsetBottom = 6,
    fontSize = 8,
    color = [150, 150, 150],
    startPage = 1,
  } = {}
) {
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const pageCount = doc.internal.getNumberOfPages();
  const x = align === 'right' ? pw - marginX : align === 'left' ? marginX : pw / 2;

  for (let i = startPage; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(fontSize);
    doc.setTextColor(...color);
    const pageText = label ? `${label} | Page ${i} of ${pageCount}` : `Page ${i} of ${pageCount}`;
    doc.text(pageText, x, ph - offsetBottom, { align });
  }
  doc.setTextColor(0, 0, 0);
}
