/**
 * Pure sorting helpers for printing trial QR cards in lane, row, or plot order.
 */

export function getTrialColNumber(t) {
  if (t.PotCol != null && t.PotCol !== '') {
    const m = String(t.PotCol).match(/(\d+)/);
    if (m) return parseInt(m[1], 10);
  }
  if (t.PotLabel) {
    const m = String(t.PotLabel).match(/C(\d+)/i) || String(t.PotLabel).match(/Col\s*(\d+)/i);
    if (m) return parseInt(m[1], 10);
  }
  if (t.PlotNumber) {
    const m = String(t.PlotNumber).match(/C(\d+)/i) || String(t.PlotNumber).match(/Col\s*(\d+)/i);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

export function getTrialRowNumber(t) {
  if (t.PotRow != null && t.PotRow !== '') {
    const m = String(t.PotRow).match(/(\d+)/);
    if (m) return parseInt(m[1], 10);
  }
  if (t.PotLabel) {
    const m = String(t.PotLabel).match(/R(\d+)/i) || String(t.PotLabel).match(/Row\s*(\d+)/i);
    if (m) return parseInt(m[1], 10);
  }
  if (t.PlotNumber) {
    const m = String(t.PlotNumber).match(/R(\d+)/i) || String(t.PlotNumber).match(/Row\s*(\d+)/i);
    if (m) return parseInt(m[1], 10);
    const num = parseInt(String(t.PlotNumber).replace(/\D+/g, ''), 10);
    if (!isNaN(num)) return num;
  }
  if (t.Replication != null && t.Replication !== '') {
    const m = String(t.Replication).match(/(\d+)/);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

export function getTrialRepNumber(t) {
  if (t.Replication != null && t.Replication !== '') {
    const m = String(t.Replication).match(/(\d+)/);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

export function sortTrialsForCardPrinting(list, mode = 'column', projects = []) {
  return [...list].sort((a, b) => {
    // 1. Group by project if trials across multiple projects are selected
    if (String(a.ProjectID || '') !== String(b.ProjectID || '')) {
      const projA = projects.find((p) => String(p.ID) === String(a.ProjectID))?.Name || String(a.ProjectID || '');
      const projB = projects.find((p) => String(p.ID) === String(b.ProjectID))?.Name || String(b.ProjectID || '');
      const pCmp = projA.localeCompare(projB);
      if (pCmp !== 0) return pCmp;
    }

    const colA = getTrialColNumber(a);
    const colB = getTrialColNumber(b);
    const rowA = getTrialRowNumber(a);
    const rowB = getTrialRowNumber(b);
    const repA = getTrialRepNumber(a);
    const repB = getTrialRepNumber(b);

    if (mode === 'row') {
      if (rowA !== null && rowB !== null && rowA !== rowB) return rowA - rowB;
      if (colA !== null && colB !== null && colA !== colB) return colA - colB;
      if (repA !== null && repB !== null && repA !== repB) return repA - repB;
    } else if (mode === 'plot') {
      const pNumA = parseInt(String(a.PlotNumber || '').replace(/\D+/g, ''), 10);
      const pNumB = parseInt(String(b.PlotNumber || '').replace(/\D+/g, ''), 10);
      if (!isNaN(pNumA) && !isNaN(pNumB) && pNumA !== pNumB) return pNumA - pNumB;
    } else {
      if (colA !== null && colB !== null && colA !== colB) return colA - colB;

      if (colA === null && colB === null) {
        const isCtrlA = a.IsControl === true || a.IsControl === 'true' || /control/i.test(a.FormulationName || '');
        const isCtrlB = b.IsControl === true || b.IsControl === 'true' || /control/i.test(b.FormulationName || '');
        if (isCtrlA !== isCtrlB) return isCtrlA ? -1 : 1;
        const trtA = String(a.FormulationName || a.TrialName || '');
        const trtB = String(b.FormulationName || b.TrialName || '');
        const tCmp = trtA.localeCompare(trtB);
        if (tCmp !== 0) return tCmp;
      } else if (colA !== null && colB === null) {
        return -1;
      } else if (colA === null && colB !== null) {
        return 1;
      }

      if (rowA !== null && rowB !== null && rowA !== rowB) return rowA - rowB;
      if (repA !== null && repB !== null && repA !== repB) return repA - repB;
    }

    const plotA = parseInt(String(a.PlotNumber || '').replace(/\D+/g, ''), 10);
    const plotB = parseInt(String(b.PlotNumber || '').replace(/\D+/g, ''), 10);
    if (!isNaN(plotA) && !isNaN(plotB) && plotA !== plotB) return plotA - plotB;

    const labelA = String(a.PotLabel || a.TrialName || a.ID || '');
    const labelB = String(b.PotLabel || b.TrialName || b.ID || '');
    return labelA.localeCompare(labelB);
  });
}
