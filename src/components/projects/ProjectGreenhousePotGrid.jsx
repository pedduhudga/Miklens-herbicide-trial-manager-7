import { memo } from 'react';
import { Download } from 'lucide-react';
import { safeJsonParse } from '../../utils/helpers.js';
import { getCategoryConfig, getPrimaryObservationField, calculateEfficacy } from '../../utils/categoryConfig.js';

const ProjectGreenhousePotGrid = memo(function ProjectGreenhousePotGrid({
  activeProject,
  activeCategory,
  trials = [],
  blocks = [],
  formulations = [],
  heatmapMode,
  setHeatmapMode,
  selectedLayoutBlock,
  selectedLayoutTreatment,
  getTreatmentColor,
  onDownloadPdf,
  onNavigateToTrial,
}) {
  if (activeProject?.Design !== 'PotTrial') return null;

  const potRows = activeProject.PotRows || 9;
  const potCols = activeProject.PotCols || 4;
  const potLayout = activeProject.PotLayout || 'stripe';
  const potStripeDirection = activeProject.PotStripeDirection || 'Horizontal Rows';
  const potObsMode = activeProject.PotObsMode || 'row-wise';

  const projectCategory = activeProject?.Category || activeCategory;
  const categoryConfig = getCategoryConfig(projectCategory);
  const obsFields = categoryConfig.observationFields || [];

  const projectTrials = (trials || []).filter((t) => String(t.ProjectID) === String(activeProject.ID));
  const uniqueTreatments = [...new Set(projectTrials.map((t) => t.FormulationName || 'Unnamed Treatment'))];

  const projectBlocks = (blocks || []).filter((b) => String(b.ProjectID) === String(activeProject.ID));
  const blocksCount = projectBlocks.length || 3;
  const rowsPerBlock = Math.floor(potRows / blocksCount) || 3;

  const allHeatmapVals = projectTrials
    .map((t) => {
      const eff = safeJsonParse(t.EfficacyDataJSON, []);
      const latest = eff.length ? eff[eff.length - 1] : null;
      if (heatmapMode === 'efficacy') {
        const sorted = [...eff].sort((a, b) => (parseFloat(a.daa) || 0) - (parseFloat(b.daa) || 0));
        if (sorted.length >= 2) {
          const baseline = sorted[0];
          const primaryObsField = getPrimaryObservationField(projectCategory);
          const baseVal = parseFloat(baseline?.[primaryObsField] ?? 100) || 100;
          const latestVal = parseFloat(sorted[sorted.length - 1]?.[primaryObsField] ?? 0) || 0;
          return calculateEfficacy(projectCategory, latestVal, baseVal);
        }
      } else if (latest && heatmapMode !== 'none') {
        return parseFloat(latest[heatmapMode]);
      }
      return null;
    })
    .filter((v) => v !== null && !isNaN(v));

  const minVal = allHeatmapVals.length ? Math.min(...allHeatmapVals) : 0;
  const maxVal = allHeatmapVals.length ? Math.max(...allHeatmapVals) : 100;

  const gridRows = [];
  for (let r = 1; r <= potRows; r++) {
    if (potLayout === 'rcbd-pot' && potRows > 1) {
      const isBlockStart = (r - 1) % rowsPerBlock === 0;
      if (isBlockStart) {
        const blockNum = Math.floor((r - 1) / rowsPerBlock) + 1;
        const startRow = (blockNum - 1) * rowsPerBlock + 1;
        const endRow = Math.min(blockNum * rowsPerBlock, potRows);
        gridRows.push(
          <div
            key={`block-header-${blockNum}`}
            className="pt-4 pb-2 border-t-2 border-dashed border-slate-200 mt-4 first:mt-0 first:pt-0 first:border-t-0 flex items-center justify-between text-[11px] font-bold text-slate-700"
          >
            <span className="uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100">
              BLOCK {blockNum} (Replication {blockNum})
            </span>
            <span className="text-slate-500 font-medium">
              Rows {startRow}–{endRow}
            </span>
          </div>
        );
      }
    }

    const rowCells = [];
    for (let c = 1; c <= potCols; c++) {
      let trial;
      const blockNum = Math.floor((r - 1) / rowsPerBlock) + 1;
      if (potLayout === 'rcbd-pot') {
        if (potRows === 1) {
          trial = projectTrials.find((t) => {
            if (String(t.PotCol) === String(c)) return true;
            try {
              const summary = JSON.parse(t.AISummariesJSON || '{}');
              if (summary && Array.isArray(summary.cols)) {
                return summary.cols.map(String).includes(String(c));
              }
            } catch {
              // ignore malformed AISummariesJSON
            }
            return false;
          });
        } else if (potObsMode === 'column-wise') {
          trial = projectTrials.find((t) => String(t.Replication) === String(blockNum) && String(t.PotCol) === String(c));
        } else if (potObsMode === 'row-wise') {
          trial = projectTrials.find((t) => String(t.Replication) === String(blockNum) && String(t.PotRow) === String(r));
        } else {
          trial = projectTrials.find(
            (t) => String(t.Replication) === String(blockNum) && String(t.PotRow) === String(r) && String(t.PotCol) === String(c)
          );
        }
      } else if (potObsMode === 'row-wise') {
        if (String(potStripeDirection).toLowerCase().includes('horizontal')) {
          trial = projectTrials.find((t) => String(t.PotRow) === String(r));
        } else {
          trial = projectTrials.find((t) => String(t.PotCol) === String(c));
        }
      } else {
        trial = projectTrials.find(
          (t) =>
            (String(t.PotRow) === String(r) && String(t.PotCol) === String(c)) ||
            String(t.PlotNumber) === String(r * 100 + c) ||
            t.PotLabel === `R${r}C${c}`
        );
      }

      const trtName =
        trial?.FormulationName ||
        (trial?.FormulationID ? (formulations || []).find((f) => String(f.ID) === String(trial.FormulationID))?.Name : null) ||
        (trial ? 'Unnamed' : 'No Treatment');
      const colorClasses = getTreatmentColor(trtName, uniqueTreatments);
      const dataStatus = trial?.Status || 'No Data';

      const matchesBlock = selectedLayoutBlock === 'all' || (trial && String(trial.BlockID) === String(selectedLayoutBlock));
      const matchesTreatment = selectedLayoutTreatment === 'all' || (trial && trial.FormulationName === selectedLayoutTreatment);
      const isHighlighted = matchesBlock && matchesTreatment;

      let heatmapStyle = {};
      let heatmapValLabel = '';
      if (heatmapMode !== 'none' && trial) {
        const eff = safeJsonParse(trial.EfficacyDataJSON, []);
        const latest = eff.length ? eff[eff.length - 1] : null;
        let val = null;
        let label = '';
        let isHighGood = true;

        if (heatmapMode === 'efficacy') {
          const sorted = [...eff].sort((a, b) => (parseFloat(a.daa) || 0) - (parseFloat(b.daa) || 0));
          if (sorted.length >= 2) {
            const baseline = sorted[0];
            const primaryObsField = getPrimaryObservationField(projectCategory);
            const baseVal = parseFloat(baseline?.[primaryObsField] ?? 100) || 100;
            const latestVal = parseFloat(sorted[sorted.length - 1]?.[primaryObsField] ?? 0) || 0;
            val = calculateEfficacy(projectCategory, latestVal, baseVal);
            label = `${val.toFixed(1)}%`;
          }
        } else {
          const field = obsFields.find((f) => f.key === heatmapMode);
          if (latest && field) {
            val = parseFloat(latest[heatmapMode]);
            label = `${val}${field.unit || ''}`;
            isHighGood = field.isHighGood !== false;
          }
        }

        if (val !== null && !isNaN(val)) {
          const range = maxVal - minVal || 1;
          const pct = (val - minVal) / range;
          const hue = isHighGood ? pct * 120 : (1 - pct) * 120;
          heatmapStyle = {
            backgroundColor: `hsla(${hue}, 85%, 93%, 0.95)`,
            borderColor: `hsla(${hue}, 80%, 45%, 0.8)`,
            color: `hsla(${hue}, 90%, 20%, 1)`,
          };
          heatmapValLabel = label;
        }
      }

      rowCells.push(
        <div
          key={`${r}-${c}`}
          data-pdf-pot-cell="true"
          onClick={() => trial && onNavigateToTrial(trial.ID)}
          style={heatmapMode !== 'none' && trial ? heatmapStyle : {}}
          className={`flex-1 aspect-square rounded-lg border-2 flex flex-col items-center justify-center p-1.5 cursor-pointer shadow-sm relative group transition-all duration-300 ${
            heatmapMode !== 'none' && trial ? '' : colorClasses
          } ${isHighlighted ? 'scale-100 ring-2 ring-emerald-500 ring-offset-1 z-10' : 'opacity-10 scale-90 border-dashed pointer-events-none'}`}
          title={`Pot R${r}C${c}: ${trtName}`}
        >
          <span className="text-[10px] font-bold">
            {potLayout === 'rcbd-pot' || potObsMode === 'column-wise' ? `R${r}C${c}` : trial?.PotLabel || `R${r}C${c}`}
          </span>

          {heatmapMode !== 'none' && heatmapValLabel ? (
            <span className="text-[10px] font-extrabold mt-1 text-center bg-white/70 px-1 py-0.5 rounded shadow-sm border border-slate-200/50">
              {heatmapValLabel}
            </span>
          ) : (
            <>
              {trial && (
                <span className="text-[8px] opacity-75 font-semibold mt-0.5 truncate max-w-full">
                  {potLayout === 'rcbd-pot'
                    ? `Block ${trial.Replication && parseInt(trial.Replication, 10) <= 50 ? trial.Replication : trial.PotRow || '1'}`
                    : `Col ${c} · Rep ${trial.PotRow || (trial.Replication && parseInt(trial.Replication, 10) <= 50 ? trial.Replication : r)}`}
                </span>
              )}
              {trial && (
                <span className="text-[9px] font-bold mt-1 text-center truncate max-w-full leading-tight">
                  {trtName}
                </span>
              )}
            </>
          )}

          <div className="absolute z-20 hidden group-hover:block bg-slate-900 text-white text-[10px] rounded-lg p-2.5 shadow-xl -top-20 left-1/2 -translate-x-1/2 w-48 pointer-events-none">
            <p className="font-bold border-b border-slate-700 pb-1 mb-1">Pot Position: Row {r}, Col {c}</p>
            <p><span className="text-slate-400">Treatment:</span> {trtName}</p>
            {trial?.Dosage && <p><span className="text-slate-400">Dosage:</span> {trial.Dosage}</p>}
            {heatmapMode !== 'none' && heatmapValLabel && (
              <p><span className="text-slate-400">Heatmap Value:</span> {heatmapValLabel}</p>
            )}
            <p>
              <span className="text-slate-400">Status:</span>{' '}
              <span className={dataStatus === 'Final' ? 'text-emerald-400 font-bold' : 'text-amber-400'}>{dataStatus}</span>
            </p>
            <p className="text-[8px] text-slate-500 mt-1 italic text-center">Click to open data entry sheet</p>
          </div>
        </div>
      );
    }
    gridRows.push(
      <div key={r} className="flex gap-2 items-center">
        <div
          onClick={() => {
            const rowTrial = projectTrials.find((t) => t.PotRow === r || t.Replication === String(r));
            if (rowTrial) onNavigateToTrial(rowTrial.ID);
          }}
          className="w-12 text-[10px] font-bold text-slate-400 hover:text-emerald-600 cursor-pointer uppercase text-right pr-2 hover:underline transition-colors"
          title={`Click to edit Row ${r} observations`}
        >
          R{r}
        </div>
        <div className="flex-1 flex gap-2">{rowCells}</div>
      </div>
    );
  }

  return (
    <div id="greenhouse-layout-container" className="bg-white rounded-xl shadow-sm border border-slate-100 p-5 space-y-4">
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h4 className="font-bold text-slate-800 text-sm">Spatial Heatmap Overlay</h4>
          <p className="text-xs text-slate-500">Render real-time color gradients across pots based on observation metrics.</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-500">Overlay Metric:</span>
          <select
            value={heatmapMode}
            onChange={(e) => setHeatmapMode(e.target.value)}
            className="text-xs border rounded-lg px-2.5 py-1.5 bg-white font-medium focus:outline-none focus:ring-2 focus:ring-emerald-400"
          >
            <option value="none">Default (Treatment Colors)</option>
            <option value="efficacy">Efficacy (calculated %)</option>
            {obsFields.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label} ({f.unit || 'rating'})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
        <div>
          <span className="block text-[10px] font-bold text-slate-400 uppercase">Design</span>
          <span className="font-semibold text-slate-700">{potLayout === 'rcbd-pot' ? 'RCBD Pot Trial' : 'Pot Trial'}</span>
        </div>
        <div>
          <span className="block text-[10px] font-bold text-slate-400 uppercase">Observation Mode</span>
          <span className="font-semibold text-slate-700">
            {potObsMode === 'column-wise' ? 'Treatment Column-Wise (12 Units)' : 'Plant-Wise (36 Units)'}
          </span>
        </div>
        <div>
          <span className="block text-[10px] font-bold text-slate-400 uppercase">Blocks × Treatments</span>
          <span className="font-semibold text-slate-700">{blocksCount} × {uniqueTreatments.length || 4}</span>
        </div>
        <div>
          <span className="block text-[10px] font-bold text-slate-400 uppercase">Physical Pots × Analysis</span>
          <span className="font-semibold text-slate-700">
            {potRows * potCols} Pots · {potLayout === 'rcbd-pot' ? 'RCBD ANOVA' : 'Standard ANOVA'}
          </span>
        </div>
      </div>

      <div className="flex justify-between items-center border-b pb-3">
        <div>
          <h3 className="font-bold text-slate-800 text-sm">Greenhouse Layout Visualization</h3>
          <p className="text-xs text-slate-400">Interactive 2D pot matrix. Click any pot to enter observation records.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onDownloadPdf}
            data-pdf-download-btn
            className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-sm transition-all cursor-pointer"
            title="Download full Greenhouse layout visualization as PDF"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download PDF</span>
          </button>
          <div className="flex items-center gap-1.5 bg-slate-100 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-700">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Greenhouse: {potRows} Rows × {potCols} Columns
          </div>
        </div>
      </div>

      <div className="flex gap-2 items-center">
        <div className="w-12 text-[10px] font-bold text-slate-400 uppercase text-right pr-2">Col</div>
        <div className="flex-1 flex gap-2">
          {Array.from({ length: potCols }).map((_, idx) => {
            const colNum = idx + 1;
            const colTrials = projectTrials.filter((t) => String(t.PotCol) === String(colNum));
            const allSameTrt = colTrials.length > 0 && colTrials.every((t) => t.FormulationName === colTrials[0].FormulationName);
            const colTrtName = allSameTrt ? colTrials[0].FormulationName : null;
            return (
              <div
                key={idx}
                className="flex-1 text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg py-1 px-1 flex flex-col items-center shadow-2xs"
              >
                <span className="text-[10px] font-extrabold text-slate-700 dark:text-slate-200">C{colNum}</span>
                {colTrtName && (
                  <span className="text-[8px] font-semibold text-emerald-700 dark:text-emerald-400 truncate max-w-full">
                    {colTrtName}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">{gridRows}</div>

      <div className="border-t border-slate-100 pt-3">
        <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">Treatments Legend</h4>
        <div className="flex flex-wrap gap-3">
          {uniqueTreatments.map((name) => (
            <div key={name} className="flex items-center gap-1.5">
              <span className={`w-3 h-3 rounded border ${getTreatmentColor(name, uniqueTreatments)}`} />
              <span className="text-xs font-semibold text-slate-700">{name}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});

export default ProjectGreenhousePotGrid;
