import { logger } from '../utils/logger.js';

/**
 * Generates and downloads a multi-page Greenhouse Pot Trial layout PDF
 * using html2canvas + jsPDF loaded dynamically on demand.
 */
export async function generateGreenhousePotPDF({
  project,
  trials = [],
  blocks = [],
  toast,
}) {
  try {
    const potRows = project?.PotRows ? parseInt(project.PotRows, 10) : 9;
    const potCols = project?.PotCols ? parseInt(project.PotCols, 10) : 4;

    const element = document.getElementById('greenhouse-layout-container');
    if (!element) {
      toast?.('Greenhouse layout container not found.', 'error');
      return;
    }

    toast?.('Generating Greenhouse Layout PDF...', 'info');

    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
      import('html2canvas'),
      import('jspdf'),
    ]);

    const parseOklch = (colorStr) => {
      const match = colorStr.match(/oklch\(\s*([\d%.]+)\s+([\d%.]+)\s+([\d%.]+)(?:\s*\/\s*([\d%.]+))?\s*\)/i);
      if (!match) return null;
      let L = parseFloat(match[1]);
      if (match[1].endsWith('%')) L = parseFloat(match[1]) / 100;
      let C = parseFloat(match[2]);
      if (match[2].endsWith('%')) C = parseFloat(match[2]) / 100;
      const H = parseFloat(match[3]);
      let A = match[4] !== undefined ? parseFloat(match[4]) : 1;
      if (match[4] && match[4].endsWith('%')) A = parseFloat(match[4]) / 100;
      return { L, C, H, A };
    };

    const parseOklab = (colorStr) => {
      const match = colorStr.match(/oklab\(\s*([\d%.]+)\s+([\d%.+-]+)\s+([\d%.+-]+)(?:\s*\/\s*([\d%.]+))?\s*\)/i);
      if (!match) return null;
      let L = parseFloat(match[1]);
      if (match[1].endsWith('%')) L = parseFloat(match[1]) / 100;
      let a = parseFloat(match[2]);
      if (match[2].endsWith('%')) a = parseFloat(match[2]) / 100;
      let b = parseFloat(match[3]);
      if (match[3].endsWith('%')) b = parseFloat(match[3]) / 100;
      let A = match[4] !== undefined ? parseFloat(match[4]) : 1;
      if (match[4] && match[4].endsWith('%')) A = parseFloat(match[4]) / 100;
      return { L, a, b, A };
    };

    const oklchToOklab = (L, C, H) => {
      const hRad = (H * Math.PI) / 180;
      return { L, a: C * Math.cos(hRad), b: C * Math.sin(hRad) };
    };

    const oklabToLms = (L, a, b) => {
      const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
      const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
      const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
      return {
        l: Math.pow(Math.max(0, l_), 3),
        m: Math.pow(Math.max(0, m_), 3),
        s: Math.pow(Math.max(0, s_), 3),
      };
    };

    const lmsToLinearSrgb = (l, m, s) => ({
      r: +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      b: -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    });

    const linearToSrgb = (c) =>
      c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;

    const clamp = (val) => Math.max(0, Math.min(255, Math.round(val)));

    const convertSingleColorFn = (fnStr) => {
      const trimmed = fnStr.trim().toLowerCase();

      if (trimmed.startsWith('oklch(')) {
        const parsed = parseOklch(fnStr);
        if (parsed) {
          const { L, C, H, A } = parsed;
          const { a, b } = oklchToOklab(L, C, H);
          const { l, m, s } = oklabToLms(L, a, b);
          const lin = lmsToLinearSrgb(l, m, s);
          const R = clamp(linearToSrgb(lin.r) * 255);
          const G = clamp(linearToSrgb(lin.g) * 255);
          const B = clamp(linearToSrgb(lin.b) * 255);
          return A === 1 ? `rgb(${R}, ${G}, ${B})` : `rgba(${R}, ${G}, ${B}, ${A})`;
        }
      }

      if (trimmed.startsWith('oklab(')) {
        const parsed = parseOklab(fnStr);
        if (parsed) {
          const { L, a, b, A } = parsed;
          const { l, m, s } = oklabToLms(L, a, b);
          const lin = lmsToLinearSrgb(l, m, s);
          const R = clamp(linearToSrgb(lin.r) * 255);
          const G = clamp(linearToSrgb(lin.g) * 255);
          const B = clamp(linearToSrgb(lin.b) * 255);
          return A === 1 ? `rgb(${R}, ${G}, ${B})` : `rgba(${R}, ${G}, ${B}, ${A})`;
        }
      }

      return fnStr;
    };

    const convertAllColorsInValue = (value) => {
      if (!value) return value;
      if (!value.includes('oklch(') && !value.includes('oklab(')) return value;
      return value.replace(/ok(?:lch|lab)\([^)]*\)/gi, (match) => convertSingleColorFn(match));
    };

    const VISUAL_PROPS = [
      'background', 'backgroundColor',
      'color',
      'border', 'borderColor', 'borderWidth', 'borderStyle', 'borderRadius',
      'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor',
      'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
      'borderTopStyle', 'borderRightStyle', 'borderBottomStyle', 'borderLeftStyle',
      'boxShadow',
      'outline', 'outlineColor',
      'textDecoration', 'textDecorationColor',
      'font', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight',
      'letterSpacing', 'textAlign', 'textTransform', 'whiteSpace', 'wordBreak',
      'display', 'flex', 'flexDirection', 'flexWrap', 'flexGrow', 'flexShrink',
      'justifyContent', 'alignItems', 'alignSelf',
      'gap', 'rowGap', 'columnGap',
      'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
      'margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
      'width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight',
      'position', 'top', 'left', 'right', 'bottom',
      'overflow', 'overflowX', 'overflowY',
      'opacity', 'transform',
      'zIndex', 'visibility',
      'aspectRatio', 'boxSizing',
      'verticalAlign', 'cursor',
    ];

    let convertedCount = 0;

    const copySelectedComputedStyles = (src, dest) => {
      const computed = window.getComputedStyle(src);

      for (const prop of VISUAL_PROPS) {
        try {
          let value = computed[prop];
          if (value === undefined || value === '') continue;

          if (typeof value === 'string' && (value.includes('oklch(') || value.includes('oklab('))) {
            value = convertAllColorsInValue(value);
            convertedCount++;
          }

          dest.style[prop] = value;
        } catch {
          // Some shorthand properties may not be readable; skip silently
        }
      }

      const srcChildren = src.children;
      const destChildren = dest.children;
      for (let i = 0; i < srcChildren.length; i++) {
        if (destChildren[i]) {
          copySelectedComputedStyles(srcChildren[i], destChildren[i]);
        }
      }
    };

    const clone = element.cloneNode(true);

    const downloadBtn = clone.querySelector('[data-pdf-download-btn]');
    if (downloadBtn) downloadBtn.remove();

    clone.querySelectorAll('.group-hover\\:block, [class*="group-hover"]').forEach((el) => el.remove());

    clone.style.position = 'fixed';
    clone.style.top = '0';
    clone.style.left = '-9999px';
    clone.style.width = element.offsetWidth + 'px';
    clone.style.height = 'auto';
    clone.style.zIndex = '-1';
    clone.style.backgroundColor = '#ffffff';
    document.body.appendChild(clone);

    logger.log('[PDF Export] Starting computed style copy...');
    copySelectedComputedStyles(element, clone);
    logger.log(`[PDF Export] Converted ${convertedCount} oklch/oklab color values to RGB.`);

    clone.removeAttribute('class');
    clone.querySelectorAll('*').forEach((el) => {
      el.removeAttribute('class');
    });

    clone.querySelectorAll('h4').forEach((h4) => {
      if (h4.textContent.includes('Spatial Heatmap Overlay')) {
        const container = h4.parentElement?.parentElement;
        if (container) container.remove();
      }
    });

    clone.querySelectorAll('h3').forEach((h3) => {
      if (h3.textContent.includes('Greenhouse Layout Visualization')) {
        const textContainer = h3.parentElement;
        if (textContainer) textContainer.remove();
      }
    });

    const headerDiv = document.createElement('div');
    headerDiv.style.padding = '24px';
    headerDiv.style.marginBottom = '25px';
    headerDiv.style.borderBottom = '2px solid #e2e8f0';
    headerDiv.style.fontFamily = 'system-ui, -apple-system, sans-serif';
    headerDiv.style.backgroundColor = '#ffffff';

    const title = document.createElement('h1');
    title.innerText = project?.Name || 'Greenhouse Trial Layout';
    title.style.fontSize = '24px';
    title.style.fontWeight = '800';
    title.style.color = '#0f172a';
    title.style.margin = '0 0 16px 0';
    headerDiv.appendChild(title);

    const grid = document.createElement('div');
    grid.style.display = 'grid';
    grid.style.gridTemplateColumns = 'repeat(3, 1fr)';
    grid.style.gap = '20px';
    grid.style.marginBottom = '20px';

    const createMetaField = (labelText, valueText, withMarginBottom = false) => {
      const wrapper = document.createElement('div');
      if (withMarginBottom) wrapper.style.marginBottom = '12px';

      const labelEl = document.createElement('div');
      labelEl.style.color = '#64748b';
      labelEl.style.fontSize = '10px';
      labelEl.style.fontWeight = '700';
      labelEl.style.letterSpacing = '0.05em';
      labelEl.style.textTransform = 'uppercase';
      labelEl.textContent = labelText;

      const valueEl = document.createElement('div');
      valueEl.style.fontSize = '14px';
      valueEl.style.color = '#1e293b';
      valueEl.style.fontWeight = '600';
      valueEl.style.marginTop = '2px';
      valueEl.textContent = valueText;

      wrapper.appendChild(labelEl);
      wrapper.appendChild(valueEl);
      return wrapper;
    };

    const col1 = document.createElement('div');
    col1.appendChild(createMetaField('Investigator', project?.Investigator || 'N/A', true));
    col1.appendChild(createMetaField('Location', project?.Location || 'N/A'));
    grid.appendChild(col1);

    const col2 = document.createElement('div');
    col2.appendChild(createMetaField('Crop', project?.Crop || 'N/A'));
    grid.appendChild(col2);

    const col3 = document.createElement('div');
    const designLabel = `${project?.Design === 'PotTrial' ? 'Pot Trial' : 'RCBD Pot Trial'} (${blocks?.length || 0} Blocks)`;
    col3.appendChild(createMetaField('Design / Layout', designLabel, true));
    col3.appendChild(createMetaField('Evaluation Metric', project?.Metric || 'Weed Control Efficiency'));
    grid.appendChild(col3);

    headerDiv.appendChild(grid);

    const projectTrials = (trials || []).filter((t) => String(t.ProjectID) === String(project?.ID));
    const uniqueTreatmentsMap = new Map();
    projectTrials.forEach((t) => {
      if (!t.FormulationName) return;
      const key = `${t.FormulationName} (Dosage: ${t.Dosage || 'Default'})`;
      uniqueTreatmentsMap.set(key, {
        name: t.FormulationName,
        dosage: t.Dosage,
        isControl: String(t.IsControl).toLowerCase() === 'true',
      });
    });

    if (uniqueTreatmentsMap.size > 0) {
      const trSection = document.createElement('div');
      trSection.style.marginTop = '16px';
      trSection.style.paddingTop = '16px';
      trSection.style.borderTop = '1px dashed #e2e8f0';

      const trTitle = document.createElement('div');
      trTitle.innerText = 'Treatment Details';
      trTitle.style.color = '#64748b';
      trTitle.style.fontSize = '10px';
      trTitle.style.fontWeight = '700';
      trTitle.style.letterSpacing = '0.05em';
      trTitle.style.textTransform = 'uppercase';
      trTitle.style.marginBottom = '10px';
      trSection.appendChild(trTitle);

      const trList = document.createElement('div');
      trList.style.display = 'flex';
      trList.style.flexWrap = 'wrap';
      trList.style.gap = '8px';

      uniqueTreatmentsMap.forEach((tr) => {
        const badge = document.createElement('span');
        badge.style.display = 'inline-block';
        badge.style.padding = '5px 10px';
        badge.style.backgroundColor = tr.isControl ? '#f8fafc' : '#f0fdf4';
        badge.style.border = tr.isControl ? '1px solid #cbd5e1' : '1px solid #bbf7d0';
        badge.style.color = tr.isControl ? '#475569' : '#166534';
        badge.style.borderRadius = '8px';
        badge.style.fontSize = '12px';
        badge.style.fontWeight = '600';
        badge.innerText = `${tr.name}${tr.dosage ? ` (${tr.dosage})` : ''}`;
        trList.appendChild(badge);
      });

      trSection.appendChild(trList);
      headerDiv.appendChild(trSection);
    }

    clone.prepend(headerDiv);

    clone.querySelectorAll('[data-pdf-pot-cell] span').forEach((span) => {
      span.style.fontSize = '8px';
      span.style.lineHeight = '1.2';
      span.style.marginTop = '1px';
      span.style.marginBottom = '0px';
      span.style.whiteSpace = 'normal';
      span.style.wordBreak = 'break-word';
      span.style.overflow = 'visible';
    });

    if (potRows === 1 && potCols > 10) {
      clone.querySelectorAll('div').forEach((container) => {
        const firstCell = container.querySelector('[data-pdf-pot-cell="true"]');
        if (firstCell && firstCell.parentElement === container) {
          container.style.display = 'flex';
          container.style.flexDirection = 'row';
          container.style.flexWrap = 'wrap';
          container.style.gap = '8px';
          container.style.width = '100%';
          container.style.maxWidth = '100%';
          container.style.overflow = 'visible';

          container.querySelectorAll('[data-pdf-pot-cell="true"]').forEach((cell) => {
            cell.style.flex = '0 0 calc(10% - 8px)';
            cell.style.width = 'calc(10% - 8px)';
            cell.style.aspectRatio = '1/1';
            cell.style.minWidth = '0';
            cell.style.minHeight = '0';
            cell.style.boxSizing = 'border-box';
          });
        }
      });
    }

    let scrollableWrapper = Array.from(clone.querySelectorAll('div')).find((div) =>
      Array.from(div.children).some((child) => child.textContent.toUpperCase().includes('BLOCK 1'))
    );

    if (!scrollableWrapper) {
      scrollableWrapper = Array.from(clone.querySelectorAll('div')).find((div) =>
        Array.from(div.children).some((child) => child.textContent.trim().startsWith('R1'))
      );
    }

    const colHeadersRow = Array.from(clone.children).find((child) =>
      child.textContent.includes('C1') && child.textContent.includes('C2')
    );

    if (potRows === 1 && potCols > 10 && colHeadersRow) {
      colHeadersRow.style.display = 'none';
    }

    const beforeGridElements = [];
    const childrenOfClone = Array.from(clone.children);
    const wrapperIndex = scrollableWrapper ? childrenOfClone.indexOf(scrollableWrapper) : -1;

    childrenOfClone.forEach((child, idx) => {
      if (wrapperIndex !== -1 && idx < wrapperIndex && child !== colHeadersRow) {
        beforeGridElements.push(child);
      }
    });

    const legendRow = childrenOfClone.find((child) => child.textContent.includes('Treatments Legend'));

    const gridElements = scrollableWrapper ? Array.from(scrollableWrapper.children) : [];
    let currentBlockIndex = 0;

    const block1Items = [];
    const block2Items = [];
    const block3Items = [];

    gridElements.forEach((child) => {
      const text = child.textContent.toUpperCase();
      if (text.includes('BLOCK 1')) {
        currentBlockIndex = 0;
        block1Items.push(child);
        return;
      }
      if (text.includes('BLOCK 2')) {
        currentBlockIndex = 1;
        block2Items.push(child);
        return;
      }
      if (text.includes('BLOCK 3')) {
        currentBlockIndex = 2;
        block3Items.push(child);
        return;
      }

      if (currentBlockIndex === 0) {
        block1Items.push(child);
      } else if (currentBlockIndex === 1) {
        block2Items.push(child);
      } else {
        block3Items.push(child);
      }
    });

    const pageContainers = [];

    const p1 = document.createElement('div');
    p1.style.width = element.offsetWidth + 'px';
    p1.style.backgroundColor = '#ffffff';
    p1.style.padding = '24px';
    p1.style.boxSizing = 'border-box';
    p1.style.display = 'flex';
    p1.style.flexDirection = 'column';
    p1.style.gap = '16px';

    beforeGridElements.forEach((el) => p1.appendChild(el.cloneNode(true)));
    if (colHeadersRow) p1.appendChild(colHeadersRow.cloneNode(true));

    const w1 = document.createElement('div');
    w1.style.display = 'flex';
    w1.style.flexDirection = 'column';
    w1.style.gap = '8px';
    block1Items.forEach((el) => w1.appendChild(el.cloneNode(true)));
    p1.appendChild(w1);

    if (block2Items.length === 0 && legendRow) {
      p1.appendChild(legendRow.cloneNode(true));
    }

    pageContainers.push(p1);

    if (block2Items.length > 0) {
      const p2 = document.createElement('div');
      p2.style.width = element.offsetWidth + 'px';
      p2.style.backgroundColor = '#ffffff';
      p2.style.padding = '24px';
      p2.style.boxSizing = 'border-box';
      p2.style.display = 'flex';
      p2.style.flexDirection = 'column';
      p2.style.gap = '16px';

      if (colHeadersRow) p2.appendChild(colHeadersRow.cloneNode(true));

      const w2 = document.createElement('div');
      w2.style.display = 'flex';
      w2.style.flexDirection = 'column';
      w2.style.gap = '8px';
      block2Items.forEach((el) => w2.appendChild(el.cloneNode(true)));
      p2.appendChild(w2);

      pageContainers.push(p2);
    }

    if (block3Items.length > 0) {
      const p3 = document.createElement('div');
      p3.style.width = element.offsetWidth + 'px';
      p3.style.backgroundColor = '#ffffff';
      p3.style.padding = '24px';
      p3.style.boxSizing = 'border-box';
      p3.style.display = 'flex';
      p3.style.flexDirection = 'column';
      p3.style.gap = '16px';

      if (colHeadersRow) p3.appendChild(colHeadersRow.cloneNode(true));

      const w3 = document.createElement('div');
      w3.style.display = 'flex';
      w3.style.flexDirection = 'column';
      w3.style.gap = '8px';
      block3Items.forEach((el) => w3.appendChild(el.cloneNode(true)));
      p3.appendChild(w3);

      if (legendRow) {
        p3.appendChild(legendRow.cloneNode(true));
      }

      pageContainers.push(p3);
    }

    pageContainers.forEach((container) => {
      container.style.position = 'fixed';
      container.style.top = '0';
      container.style.left = '-9999px';
      container.style.zIndex = '-1';
      document.body.appendChild(container);
    });

    document.body.removeChild(clone);

    const canvases = [];
    for (const container of pageContainers) {
      container.querySelectorAll('*').forEach((el) => {
        const isScrollable =
          el.scrollHeight > el.clientHeight ||
          el.style.overflow === 'auto' ||
          el.style.overflow === 'scroll' ||
          el.style.overflowY === 'auto' ||
          el.style.overflowY === 'scroll' ||
          el.style.maxHeight !== 'none';
        if (isScrollable) {
          el.style.maxHeight = 'none';
          el.style.height = 'auto';
          el.style.overflow = 'visible';
          el.style.overflowY = 'visible';
          el.style.overflowX = 'visible';
        }
      });

      container.style.position = 'absolute';
      container.style.top = '0';
      container.style.left = '0';
      container.style.zIndex = '99999';
      container.style.overflow = 'visible';
      container.style.maxHeight = 'none';
      container.style.height = container.scrollHeight + 'px';

      const canvas = await html2canvas(container, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        logging: true,
        windowWidth: container.scrollWidth,
        windowHeight: container.scrollHeight,
      });
      canvases.push(canvas);

      document.body.removeChild(container);
    }

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    const pageWidth = 210;
    const margin = 10;
    const contentWidth = pageWidth - margin * 2;
    const contentHeight = 297 - margin * 2;
    const scaleFactor = 2;
    const pxPerMm = (96 * scaleFactor) / 25.4;

    canvases.forEach((canvas, idx) => {
      const canvasWidthMm = canvas.width / pxPerMm;
      const canvasHeightMm = canvas.height / pxPerMm;

      const ratio = contentWidth / canvasWidthMm;
      let finalWidth = contentWidth;
      let finalHeight = canvasHeightMm * ratio;

      if (finalHeight > contentHeight) {
        const fitRatio = contentHeight / finalHeight;
        finalWidth = finalWidth * fitRatio;
        finalHeight = contentHeight;
      }

      if (idx > 0) {
        pdf.addPage();
      }

      const imgData = canvas.toDataURL('image/png', 1.0);
      const xOffset = margin + (contentWidth - finalWidth) / 2;
      const yOffset = margin;

      pdf.addImage(imgData, 'PNG', xOffset, yOffset, finalWidth, finalHeight);
    });

    const fileName = `${project?.Name || 'Project'}-greenhouse-layout.pdf`;
    pdf.save(fileName);
    toast?.('Greenhouse layout PDF downloaded successfully!', 'success');
  } catch (error) {
    console.error('[PDF Export] Failed to generate PDF:', error);
    toast?.('Failed to generate PDF: ' + error.message, 'error');
  }
}
