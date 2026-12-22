/**
 * Pure helper utilities for exporting project datasets to R (CSV), SAS, and JSON analysis bundles.
 */

export function downloadTextFile(filename, content, mimeType = 'text/plain') {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildCsvContent(rows, headers) {
  return [
    headers.join(','),
    ...rows.map(r => headers.map(h => JSON.stringify(r[h] ?? '')).join(',')),
  ].join('\n');
}

export function buildProjectRCsvData(trials, metricKey, getTrialMetricValue) {
  const headers = ['Treatment', 'Block', metricKey, 'Result'];
  const rows = (trials || []).map(t => {
    const val = getTrialMetricValue(t, metricKey);
    const hasVal = val !== null && Number.isFinite(val);
    return {
      Treatment: t.FormulationName,
      Block: t.Replication || t.BlockID || '1',
      [metricKey]: hasVal ? val : 'NA',
      Result: t.Result || (hasVal ? val : 'NA'),
    };
  });
  return { headers, rows, csv: buildCsvContent(rows, headers) };
}

export function buildProjectSasScript(trials, metricKey, getTrialMetricValue) {
  const keyLower = String(metricKey || 'metric').toLowerCase().replace(/[^a-z0-9]/g, '');
  const lines = [
    'data rcbd;',
    `input trt $ block ${keyLower};`,
    'datalines;',
    ...(trials || []).map(t => {
      const val = getTrialMetricValue(t, metricKey);
      const hasVal = val !== null && Number.isFinite(val);
      return `${(t.FormulationName || 'T').replace(/\s/g, '_')} ${t.Replication || t.BlockID || 1} ${hasVal ? val : '.'}`;
    }),
    ';',
    'run;',
    '',
    'proc glm data=rcbd;',
    '  class trt block;',
    `  model ${keyLower}=block trt;`,
    '  lsmeans trt / pdiff adjust=tukey;',
    'run;',
  ];
  return lines.join('\n');
}

export function buildProjectAnalysisBundle({ project, blocks, trials, analysis, narrative = '' }) {
  return {
    project,
    blocks: blocks || [],
    trials: trials || [],
    analysis,
    narrative,
    exportedAt: new Date().toISOString(),
    version: '7.0',
  };
}
