import { useRef, useEffect } from 'react';
import { CheckCircle2, AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { safeJsonParse } from '../../utils/helpers.js';
import { getCategoryConfig, getPrimaryObservationField } from '../../utils/categoryConfig.js';
import { getThemeClasses } from '../../utils/projectTheme.js';

export function MiniBar({ value, max, color = 'bg-slate-400' }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
      <div className={`h-full rounded-full ${color} transition-all`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function InlineBarChart({ data, color = '#10b981', height = 120 }) {
  if (!data || data.length === 0) return <p className="text-xs text-slate-400 text-center py-4">No data</p>;
  const max = Math.max(...data.map(d => d.value), 1);
  return (
    <div className="flex items-end gap-1" style={{ height }}>
      {data.map((d, i) => (
        <div key={i} className="flex-1 flex flex-col items-center gap-0.5 group min-w-0">
          <span className="text-[8px] text-slate-400 hidden group-hover:block truncate">{d.value.toFixed(1)}</span>
          <div
            className="w-full rounded-t transition-all hover:opacity-80"
            style={{ height: `${Math.max(4, (d.value / max) * (height - 20))}px`, background: color }}
            title={`${d.label}: ${d.value.toFixed(1)}`}
          />
          <span className="text-[8px] text-slate-400 truncate w-full text-center leading-tight">{d.label}</span>
        </div>
      ))}
    </div>
  );
}

export function NormalityPlot({ residuals }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!canvasRef.current || !residuals || residuals.length === 0) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    ctx.clearRect(0, 0, w, h);

    const n = residuals.length;
    const mean = residuals.reduce((a, b) => a + b, 0) / n;
    const variance = residuals.reduce((acc, val) => acc + Math.pow(val - mean, 2), 0) / (n - 1 || 1);
    const std = Math.sqrt(variance) || 1;

    const minX = mean - 3.5 * std;
    const maxX = mean + 3.5 * std;
    const rangeX = maxX - minX;

    const pdf = (x) =>
      (1 / (std * Math.sqrt(2 * Math.PI))) * Math.exp(-0.5 * Math.pow((x - mean) / std, 2));

    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1;
    for (let xOffset = 0.1; xOffset < 1; xOffset += 0.2) {
      ctx.beginPath();
      ctx.moveTo(xOffset * w, 0);
      ctx.lineTo(xOffset * w, h);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, xOffset * h);
      ctx.lineTo(w, xOffset * h);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2.5;
    const maxPdfVal = pdf(mean);

    for (let i = 0; i <= 100; i++) {
      const xVal = minX + (i / 100) * rangeX;
      const yVal = pdf(xVal);
      const canvasX = 15 + (i / 100) * (w - 30);
      const canvasY = h - 15 - (yVal / maxPdfVal) * (h - 30);
      if (i === 0) ctx.moveTo(canvasX, canvasY);
      else ctx.lineTo(canvasX, canvasY);
    }
    ctx.stroke();

    const sorted = [...residuals].sort((a, b) => a - b);

    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.5;
    sorted.forEach(val => {
      const pct = (val - minX) / rangeX;
      if (pct >= 0 && pct <= 1) {
        const tickX = 15 + pct * (w - 30);
        ctx.beginPath();
        ctx.moveTo(tickX, h - 15);
        ctx.lineTo(tickX, h - 25);
        ctx.stroke();
      }
    });

    const bandwidth = 1.06 * std * Math.pow(n, -0.2) || 1;
    const kde = (x) => {
      let sum = 0;
      sorted.forEach(val => {
        sum += (1 / (bandwidth * Math.sqrt(2 * Math.PI))) * Math.exp(-0.5 * Math.pow((x - val) / bandwidth, 2));
      });
      return sum / n;
    };

    const kdeVals = [];
    for (let i = 0; i <= 100; i++) {
      kdeVals.push(kde(minX + (i / 100) * rangeX));
    }
    const maxKdeVal = Math.max(...kdeVals) || 1;

    ctx.beginPath();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 2]);
    for (let i = 0; i <= 100; i++) {
      const xVal = minX + (i / 100) * rangeX;
      const yVal = kde(xVal);
      const canvasX = 15 + (i / 100) * (w - 30);
      const canvasY = h - 15 - (yVal / maxKdeVal) * (h - 30);
      if (i === 0) ctx.moveTo(canvasX, canvasY);
      else ctx.lineTo(canvasX, canvasY);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#64748b';
    ctx.font = '8px monospace';
    ctx.fillText('Normal Curve (ideal)', 20, 15);
    ctx.fillStyle = '#ef4444';
    ctx.fillText('Residuals KDE (actual)', 20, 26);
  }, [residuals]);

  return (
    <div className="relative bg-white border rounded-lg p-2.5 shadow-inner mt-2">
      <canvas ref={canvasRef} width={220} height={110} className="w-full h-auto block" />
    </div>
  );
}

export function PlotMiniCard({ trial, activeCategory = 'herbicide', onClick, outlierInfo, isDimmed }) {
  const isControl = String(trial.IsControl).toLowerCase() === 'true';
  const isCheck = String(trial.IsStandardCheck).toLowerCase() === 'true';
  const isCompleted = String(trial.IsCompleted).toLowerCase() === 'true';

  const bg = isControl ? 'bg-orange-50 border-orange-300' : isCheck ? 'bg-purple-50 border-purple-300' : 'bg-blue-50 border-blue-200';
  const ribbon = isControl ? 'bg-orange-500' : isCheck ? 'bg-purple-500' : 'bg-blue-500';
  const badge = isControl
    ? <span className="text-[7px] font-extrabold bg-orange-500 text-white px-1 py-0.5 rounded uppercase">Control</span>
    : isCheck
      ? <span className="text-[7px] font-extrabold bg-purple-500 text-white px-1 py-0.5 rounded uppercase">Standard</span>
      : <span className="text-[7px] font-extrabold bg-blue-500 text-white px-1 py-0.5 rounded uppercase">Exptl</span>;

  const categoryId = trial.Category || activeCategory;
  const projectConfig = getCategoryConfig(categoryId);
  const primaryObsField = getPrimaryObservationField(categoryId);
  const theme = getThemeClasses(projectConfig.color.accent);

  const efficacy = safeJsonParse(trial.EfficacyDataJSON, []);
  const latest = efficacy.length ? efficacy[efficacy.length - 1] : null;
  const plotNum = trial.RandomizationOrder || trial.PlotNumber || '?';

  const metricVal = latest ? latest[primaryObsField] : null;
  const borderStyle = outlierInfo ? 'border-red-400 ring-1 ring-red-400 ring-opacity-50 shadow-red-50' : '';

  return (
    <div onClick={onClick} className={`w-40 flex-shrink-0 border-2 rounded-lg p-3 shadow-sm hover:shadow-md transition-all relative overflow-hidden cursor-pointer ${bg} ${borderStyle} ${isDimmed ? 'opacity-20 scale-95 border-dashed pointer-events-none' : ''}`}>
      <div className={`absolute top-0 left-0 w-1 h-full ${ribbon}`} />
      <div className="flex justify-between items-start mb-1">
        <span className="text-[9px] font-bold text-slate-400">PLOT {plotNum}</span>
        <div className="flex gap-1 items-center">
          {outlierInfo && (
            <span className="text-[7px] font-extrabold bg-red-500 text-white px-1 py-0.5 rounded uppercase" title={`Outlier detected (Z = ${outlierInfo.zScore.toFixed(2)})`}>
              Outlier
            </span>
          )}
          {badge}
        </div>
      </div>
      <p className="font-bold text-xs text-slate-800 truncate mb-0.5" title={trial.FormulationName}>{trial.FormulationName || '—'}</p>
      <p className="text-[9px] text-slate-500 truncate">{trial.Dosage || '—'}</p>
      {trial.TrialDesign === 'Split-Plot' && trial.SubFactor && (
        <p className="text-[9px] font-semibold text-slate-500 truncate">Sub: {trial.SubFactor}</p>
      )}
      {trial.TrialDesign === 'Factorial' && (trial.MainFactor || trial.SubFactor) && (
        <p className="text-[8px] font-semibold text-slate-500 truncate">Fac: {trial.MainFactor || 'A'} x {trial.SubFactor || 'B'}</p>
      )}
      {trial.TrialDesign === 'Strip-Plot' && (trial.MainFactor || trial.SubFactor) && (
        <p className="text-[8px] font-semibold text-slate-500 truncate">Strip: {trial.MainFactor} x {trial.SubFactor}</p>
      )}
      {trial.TrialDesign === 'Lattice' && trial.SubBlockID && (
        <p className="text-[9px] font-semibold text-slate-500 truncate">Blk: {trial.SubBlockID}</p>
      )}
      {metricVal !== undefined && metricVal !== null && (
        <div className={`mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 ${theme.bgLight} border ${theme.border} rounded text-[8px]`}>
          <span className={`font-bold ${theme.textDark}`}>{metricVal}{projectConfig.primaryMetric.unit || ''} {projectConfig.primaryMetric.key}</span>
        </div>
      )}
      <div className="mt-1.5 flex justify-end">
        <span className={`text-[9px] font-bold ${isCompleted ? theme.text : 'text-amber-500'}`}>
          {isCompleted ? 'DONE' : 'ACTIVE'}
        </span>
      </div>
    </div>
  );
}

const GROUP_DESIGN_META = {
  'Split-Plot': { field: 'MainFactor', fallback: 'No Main Factor', label: 'Main Factor' },
  Lattice: { field: 'SubBlockID', fallback: 'No Sub-Block', label: 'Sub-Block' },
  'Strip-Plot': { field: 'MainFactor', fallback: 'No Main Factor', label: 'Row Factor (Main)' },
};

export function BlockCard({ block, trials, activeCategory, onPlotClick, onDeleteBlock, onAddPlot, isLocked, outliers, highlightedTreatment }) {
  const projectConfig = getCategoryConfig(activeCategory);
  const theme = getThemeClasses(projectConfig.color.accent);
  const controls = trials.filter(t => String(t.IsControl).toLowerCase() === 'true');
  const hasControl = controls.length > 0;
  const icon = hasControl
    ? <CheckCircle2 className={`w-4 h-4 ${theme.text}`} title={controls.length > 1 ? `${controls.length} controls present` : 'Control present'} />
    : <AlertTriangle className="w-4 h-4 text-amber-500" title="Missing control!" />;

  const designType = trials[0]?.TrialDesign || 'RCBD';

  const renderPlotsContent = () => {
    if (trials.length === 0) {
      return <p className="text-xs text-slate-400 italic py-3">No plots in this block.</p>;
    }

    const groupMeta = GROUP_DESIGN_META[designType];
    if (groupMeta) {
      const groups = {};
      trials.forEach(t => {
        const key = t[groupMeta.field] || groupMeta.fallback;
        if (!groups[key]) groups[key] = [];
        groups[key].push(t);
      });
      return (
        <div className="space-y-4">
          {Object.entries(groups).map(([groupName, groupTrials]) => (
            <div key={groupName} className="border-t border-slate-100 pt-2 first:border-0 first:pt-0">
              <div className="text-[10px] font-bold text-indigo-600 mb-1.5 uppercase tracking-wider">{groupMeta.label}: {groupName}</div>
              <div className="flex gap-3 overflow-x-auto pb-1">
                {[...groupTrials]
                  .sort((a, b) => (parseInt(a.RandomizationOrder, 10) || 999) - (parseInt(b.RandomizationOrder, 10) || 999))
                  .map(t => {
                    const isDimmed = highlightedTreatment !== 'all' && t.FormulationName !== highlightedTreatment;
                    return <PlotMiniCard key={t.ID} trial={t} activeCategory={activeCategory} onClick={() => onPlotClick && onPlotClick(t.ID)} outlierInfo={outliers?.[t.ID]} isDimmed={isDimmed} />;
                  })}
              </div>
            </div>
          ))}
        </div>
      );
    }

    return (
      <div className="flex gap-3 min-w-max pb-1">
        {[...trials]
          .sort((a, b) => (parseInt(a.RandomizationOrder, 10) || 999) - (parseInt(b.RandomizationOrder, 10) || 999))
          .map(t => {
            const isDimmed = highlightedTreatment !== 'all' && t.FormulationName !== highlightedTreatment;
            return <PlotMiniCard key={t.ID} trial={t} activeCategory={activeCategory} onClick={() => onPlotClick && onPlotClick(t.ID)} outlierInfo={outliers?.[t.ID]} isDimmed={isDimmed} />;
          })}
      </div>
    );
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-100 overflow-hidden">
      <div className="bg-slate-50 px-4 py-3 flex justify-between items-center border-b">
        <div className="flex items-center gap-3">
          <div className={`${theme.bg} text-white w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs`}>
            R{block.ReplicationNum || '?'}
          </div>
          <span className="font-bold text-slate-800 text-sm">{block.Name}</span>
          {icon}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400">{trials.length} plot{trials.length !== 1 ? 's' : ''}</span>
          {!isLocked && onAddPlot && (
            <button
              onClick={(e) => { e.stopPropagation(); onAddPlot(block.ID); }}
              className={`p-1 rounded ${theme.hoverBgLight} ${theme.text} transition`} title="Add plot to this block"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
          {!isLocked && onDeleteBlock && (
            <button
              onClick={(e) => { e.stopPropagation(); onDeleteBlock(block.ID, block.Name); }}
              className="p-1 rounded hover:bg-red-100 text-red-400 hover:text-red-600 transition" title="Delete block"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
      <div className="p-3 overflow-x-auto">
        {renderPlotsContent()}
      </div>
    </div>
  );
}
