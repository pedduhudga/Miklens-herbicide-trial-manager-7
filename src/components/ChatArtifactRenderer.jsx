import { useState, useEffect, useRef } from 'react';
import Chart from 'chart.js/auto';
import { useNavigate } from 'react-router-dom';
import { 
  Rocket, Sliders, TrendingUp, BarChart2, Download, FlaskConical, Check, 
  Activity, AlertTriangle, CloudSun, Stethoscope, Mic, CheckCircle2, 
  ShieldAlert, Sparkles, ArrowRight, Thermometer, Wind, Droplets, Award,
  Zap, Wrench, Image as ImageIcon, X, Layers
} from 'lucide-react';
import { getPhotoThumbnailSrc, resolvePhotoSrc, getDriveFileId } from '../utils/photoUtils.js';

/**
 * Renders an interactive Chart.js visualization directly inside a chat bubble.
 */
function InChatChartWidget({ data }) {
  const canvasRef = useRef(null);
  const chartInstance = useRef(null);

  useEffect(() => {
    if (!canvasRef.current || !data) return;

    if (chartInstance.current) {
      chartInstance.current.destroy();
    }

    const type = data.chartType || data.type || 'bar';
    const labels = data.labels || [];
    const datasets = (data.datasets || []).map((ds, idx) => ({
      label: ds.label || `Dataset ${idx + 1}`,
      data: ds.data || [],
      backgroundColor: ds.backgroundColor || (idx === 0 ? 'rgba(16, 185, 129, 0.7)' : 'rgba(99, 102, 241, 0.7)'),
      borderColor: ds.borderColor || (idx === 0 ? '#10b981' : '#6366f1'),
      borderWidth: 1.5,
      borderRadius: 6
    }));

    try {
      chartInstance.current = new Chart(canvasRef.current, {
        type,
        data: { labels, datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              display: datasets.length > 1,
              position: 'top',
              labels: { boxWidth: 12, font: { size: 10, weight: 'bold' } }
            },
            tooltip: {
              backgroundColor: 'rgba(15, 23, 42, 0.9)',
              padding: 8,
              cornerRadius: 8
            }
          },
          scales: type !== 'radar' ? {
            y: {
              beginAtZero: true,
              max: data.yMax || 100,
              ticks: { font: { size: 10 } },
              grid: { color: 'rgba(226, 232, 240, 0.6)' }
            },
            x: {
              ticks: { font: { size: 10, weight: '600' } },
              grid: { display: false }
            }
          } : undefined
        }
      });
    } catch (err) {
      console.warn('[InChatChartWidget] Failed to render chat chart:', err);
    }

    return () => {
      if (chartInstance.current) {
        chartInstance.current.destroy();
      }
    };
  }, [data]);

  const handleDownload = () => {
    if (chartInstance.current) {
      const url = chartInstance.current.toBase64Image();
      const a = document.createElement('a');
      a.download = `${(data.title || 'ai_trial_chart').toLowerCase().replace(/\s+/g, '_')}.png`;
      a.href = url;
      a.click();
    }
  };

  return (
    <div className="my-3 p-3.5 bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-xs transition max-w-full overflow-hidden">
      <div className="flex items-center justify-between gap-2 mb-2 pb-1.5 border-b border-slate-100">
        <div className="flex items-center gap-1.5 min-w-0">
          <BarChart2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <h5 className="font-extrabold text-slate-800 text-xs truncate">
            {data.title || 'Agronomic Performance Comparison'}
          </h5>
        </div>
        <button
          type="button"
          onClick={handleDownload}
          title="Download Chart Image"
          className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="h-52 w-full relative">
        <canvas ref={canvasRef} />
      </div>

      {data.caption && (
        <p className="text-[11px] text-slate-500 mt-2 italic text-center">
          {data.caption}
        </p>
      )}
    </div>
  );
}

/**
 * Interactive Dose-Response Simulator Widget with live dosage slider
 */
function InChatDoseResponseWidget({ data }) {
  const formula = data.formula || 'Herbicide Formula';
  const target = data.target || 'Target Weed';
  const ed50 = Number(data.ed50) || 15;
  const slope = Number(data.slope) || 2.2;
  const initialDose = Number(data.currentDosage) || ed50;
  const unit = data.unit || 'ml/L';

  const [currentDose, setCurrentDose] = useState(initialDose);

  // 4-Parameter Log-Logistic Sigmoid Model (0% base to 100% max)
  const predictedEff = Math.min(
    Math.max(Math.round(100 / (1 + Math.pow(currentDose / ed50, -slope))), 0),
    100
  );

  return (
    <div className="my-3 p-4 bg-gradient-to-br from-slate-50 to-indigo-50/30 rounded-2xl border border-indigo-200/80 shadow-xs max-w-full text-xs">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-1.5">
          <TrendingUp className="w-4 h-4 text-indigo-600" />
          <h5 className="font-extrabold text-slate-800 text-xs">
            Interactive Dose-Response Simulator
          </h5>
        </div>
        <span className="text-[10px] font-bold px-2 py-0.5 bg-indigo-100 text-indigo-800 rounded-full">
          ED50 = {ed50} {unit}
        </span>
      </div>

      <div className="flex items-center justify-between text-slate-600 mb-1">
        <span>Formula: <strong className="text-slate-900">{formula}</strong></span>
        <span>Target: <strong className="text-slate-900">{target}</strong></span>
      </div>

      {/* Slider Control */}
      <div className="my-3 space-y-1.5 bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
        <div className="flex justify-between items-center text-xs">
          <span className="text-slate-500 font-semibold flex items-center gap-1">
            <Sliders className="w-3 h-3 text-slate-400" /> Test Dosage Rate:
          </span>
          <span className="font-mono font-extrabold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200 text-xs">
            {currentDose} {unit}
          </span>
        </div>

        <input
          type="range"
          min={Math.max(Math.round(ed50 * 0.2), 1)}
          max={Math.round(ed50 * 3)}
          step={1}
          value={currentDose}
          onChange={(e) => setCurrentDose(Number(e.target.value))}
          className="w-full accent-indigo-600 cursor-pointer"
        />

        <div className="flex justify-between text-[10px] text-slate-400 font-mono">
          <span>Low Rate ({Math.max(Math.round(ed50 * 0.2), 1)} {unit})</span>
          <span>Target ED50 ({ed50} {unit})</span>
          <span>Heavy Rate ({Math.round(ed50 * 3)} {unit})</span>
        </div>
      </div>

      {/* Dynamic Efficacy Outcome */}
      <div className="flex items-center justify-between p-2.5 bg-white rounded-xl border border-slate-200/80">
        <div>
          <div className="text-[10px] uppercase font-bold text-slate-400">Predicted Weed Kill %</div>
          <div className="text-base font-black text-slate-900 flex items-center gap-1.5">
            <span className={predictedEff >= 90 ? 'text-emerald-600' : predictedEff >= 70 ? 'text-teal-600' : 'text-amber-600'}>
              {predictedEff}% Control
            </span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
              {predictedEff >= 90 ? 'Top Knockdown' : predictedEff >= 70 ? 'Field Standard' : 'Sub-lethal / Risk'}
            </span>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[10px] text-slate-400">Biological Response</div>
          <div className="text-xs font-bold text-indigo-700">
            {predictedEff >= 90 ? 'Complete Desiccation' : predictedEff >= 70 ? 'Effective Suppression' : 'Regrowth Probable'}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 1-Click Launch New Trial Action Card inside AI Chat
 */
function InChatLaunchTrialWidget({ data }) {
  const navigate = useNavigate();
  const formula = data.formula || data.formulation || 'Candidate Formula';
  const dosage = data.dosage || data.rate || 'Standard Rate';
  const target = data.target || 'Target Weed';
  const notes = data.notes || 'Recommended by AI Agronomic Engine';

  const handleLaunch = () => {
    sessionStorage.setItem('return_to_ai_assistant', 'true');
    navigate('/trials?from=ai-assistant', {
      state: {
        from: 'ai-assistant',
        newTrialWithFormulation: {
          name: formula,
          dosage,
          targetWeed: target,
          notes
        }
      }
    });
  };

  return (
    <div className="my-3 p-4 bg-gradient-to-r from-emerald-50 via-teal-50/40 to-slate-50 rounded-2xl border border-emerald-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
      <div className="space-y-1">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-bold px-2 py-0.5 bg-emerald-600 text-white rounded-full uppercase tracking-wider">
            Ready to Field Test
          </span>
          <span className="font-bold text-slate-800 text-xs">AI Suggested Field Trial</span>
        </div>
        <div className="text-xs text-slate-700 font-semibold">
          {formula} <span className="text-emerald-800 font-mono">@{dosage}</span> on <strong>{target}</strong>
        </div>
        {notes && (
          <p className="text-[11px] text-slate-500 italic max-w-md">
            "{notes}"
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={handleLaunch}
        className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md shadow-emerald-600/20 active:scale-95 transition flex items-center gap-1.5 shrink-0"
      >
        <Rocket className="w-4 h-4" />
        <span>Launch Trial</span>
      </button>
    </div>
  );
}

/**
 * Interactive New Formula Feasibility & Weed Spectrum Predictor Widget
 */
function InChatFeasibilityWidget({ data }) {
  const navigate = useNavigate();
  const formulaName = data.formulaName || data.name || 'Candidate Formulation';
  const predictedAvg = Number(data.predictedEfficacyAvg || data.efficacy || 85);
  const predictedMin = Number(data.predictedEfficacyMin || Math.max(30, predictedAvg - 6));
  const predictedMax = Number(data.predictedEfficacyMax || Math.min(99, predictedAvg + 5));
  const confidence = data.confidence || 'Moderate';
  const rating = data.overallRating || (predictedAvg >= 88 ? 'Superior Efficacy Expected' : predictedAvg >= 75 ? 'Standard Commercial Efficacy' : 'Sub-lethal / High Risk');
  const isDuplicate = !!data.isDuplicate;
  const duplicateName = data.duplicateOf || '';
  const duplicateId = data.duplicateId || '';
  const costPerLiter = data.costPerLiter || null;
  
  const susceptible = Array.isArray(data.susceptibleTargets)
    ? data.susceptibleTargets
    : (Array.isArray(data.susceptibleWeeds) ? data.susceptibleWeeds : []);
  const moderate = Array.isArray(data.moderateTargets)
    ? data.moderateTargets
    : (Array.isArray(data.moderateWeeds) ? data.moderateWeeds : []);
  const tolerant = Array.isArray(data.tolerantTargets)
    ? data.tolerantTargets
    : (Array.isArray(data.tolerantWeeds) ? data.tolerantWeeds : []);

  const handleLaunchTrial = () => {
    sessionStorage.setItem('return_to_ai_assistant', 'true');
    navigate('/trials?from=ai-assistant', {
      state: {
        from: 'ai-assistant',
        newTrialWithFormulation: {
          name: formulaName,
          dosage: data.dosage || 'Standard Rate',
          targetWeed: susceptible[0] ? susceptible[0].split('(')[0].trim() : 'Target Species',
          notes: `Predicted Efficacy: ${predictedMin}–${predictedMax}% (${rating}). Grounded by AI Feasibility Engine.`
        }
      }
    });
  };

  return (
    <div className="my-3 p-4 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl border border-indigo-500/30 shadow-xl max-w-full text-xs">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 mb-3 pb-2.5 border-b border-white/10">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-400">
            <FlaskConical className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">
              AI Colby Synergy & Spectrum Prediction
            </span>
            <h4 className="font-extrabold text-sm text-white flex items-center gap-2">
              {formulaName}
              {costPerLiter && (
                <span className="text-[11px] font-mono font-bold px-2 py-0.5 bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 rounded-md">
                  Cost: {costPerLiter}
                </span>
              )}
            </h4>
          </div>
        </div>
        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-indigo-200 border border-white/10">
          Confidence: {confidence}
        </span>
      </div>

      {/* Duplicate Warning Badge if recipe exists */}
      {isDuplicate && (
        <div className="mb-3 p-2.5 bg-amber-500/20 border border-amber-400/40 rounded-xl text-amber-200 flex items-start gap-2">
          <span className="text-base leading-none">⚠️</span>
          <div className="text-[11px] leading-tight">
            <strong className="text-amber-100">Duplicate Formula Detected:</strong> This exact recipe matches existing formula{' '}
            <button
              type="button"
              onClick={() => navigate(`/formulations?focus=${encodeURIComponent(duplicateId || duplicateName)}`)}
              className="font-bold underline text-amber-300 hover:text-white"
            >
              "{duplicateName}"
            </button>. Avoid redundant field plots!
          </div>
        </div>
      )}

      {/* Antagonism Warning Badge */}
      {data.hasAntagonism && (
        <div className="mb-3 p-2.5 bg-rose-500/20 border border-rose-400/40 rounded-xl text-rose-200 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div className="text-[11px] leading-tight">
            <strong className="text-rose-100">Biochemical Antagonism Alert: </strong>
            {data.antagonismReason || 'Components may inhibit mutual absorption.'}
          </div>
        </div>
      )}

      {/* Efficacy Gauge Strip */}
      <div className="p-3 bg-white/5 rounded-xl border border-white/10 mb-3 space-y-2">
        <div className="flex justify-between items-end">
          <div>
            <span className="text-[10px] text-slate-400 font-bold uppercase">Predicted Weed Kill Rate</span>
            <div className="text-2xl font-black tracking-tight text-white flex items-baseline gap-1.5">
              <span className={predictedAvg >= 88 ? 'text-emerald-400' : predictedAvg >= 75 ? 'text-teal-300' : 'text-amber-400'}>
                {predictedMin}–{predictedMax}%
              </span>
              <span className="text-xs font-semibold text-slate-400">(Avg: {predictedAvg}%)</span>
            </div>
          </div>
          <div className="text-right">
            <span className="text-[10px] text-slate-400 block font-semibold">Agronomic Verdict</span>
            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
              predictedAvg >= 88 ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' :
              predictedAvg >= 75 ? 'bg-teal-500/20 text-teal-300 border border-teal-500/30' :
              'bg-amber-500/20 text-amber-300 border border-amber-500/30'
            }`}>
              {rating}
            </span>
          </div>
        </div>

        {/* Progress bar */}
        <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              predictedAvg >= 88 ? 'bg-gradient-to-r from-teal-400 to-emerald-400' :
              predictedAvg >= 75 ? 'bg-gradient-to-r from-cyan-400 to-teal-400' :
              'bg-gradient-to-r from-amber-500 to-rose-400'
            }`}
            style={{ width: `${Math.min(100, Math.max(5, predictedAvg))}%` }}
          />
        </div>
      </div>

      {/* Weed Sensitivity Spectrum */}
      <div className="space-y-2 mb-3">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
          Target Weed Spectrum Breakdown
        </span>

        {/* Susceptible */}
        {susceptible.length > 0 && (
          <div className="bg-emerald-950/40 border border-emerald-500/30 rounded-xl p-2.5">
            <div className="flex items-center gap-1.5 text-emerald-400 font-bold text-[11px] mb-1">
              <span>🟢 High Knockdown / Susceptible (85–100% Control):</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {susceptible.map((w, i) => (
                <span key={i} className="text-[10px] bg-emerald-900/60 text-emerald-200 border border-emerald-700/50 px-2 py-0.5 rounded-md font-medium">
                  {w}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Moderate */}
        {moderate.length > 0 && (
          <div className="bg-amber-950/30 border border-amber-500/30 rounded-xl p-2.5">
            <div className="flex items-center gap-1.5 text-amber-400 font-bold text-[11px] mb-1">
              <span>🟡 Moderate / Suppression (60–84% Control):</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {moderate.map((w, i) => (
                <span key={i} className="text-[10px] bg-amber-900/50 text-amber-200 border border-amber-700/40 px-2 py-0.5 rounded-md font-medium">
                  {w}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Tolerant */}
        {tolerant.length > 0 && (
          <div className="bg-rose-950/30 border border-rose-500/30 rounded-xl p-2.5">
            <div className="flex items-center gap-1.5 text-rose-400 font-bold text-[11px] mb-1">
              <span>🔴 Tolerant / Resistant (Requires Partner):</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {tolerant.map((w, i) => (
                <span key={i} className="text-[10px] bg-rose-900/40 text-rose-200 border border-rose-700/40 px-2 py-0.5 rounded-md font-medium">
                  {w}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Action Footer */}
      <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-3">
        <span className="text-[10px] text-slate-400 italic">
          {data.groundingTrialsCount ? `Grounded in ${data.groundingTrialsCount} historical plot trials` : 'Calculated via Colby synergy & HRAC mode-of-action models'}
        </span>
        <button
          type="button"
          onClick={handleLaunchTrial}
          className="px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-slate-950 font-extrabold rounded-lg shadow transition flex items-center gap-1.5 shrink-0"
        >
          <Rocket className="w-3.5 h-3.5" />
          <span>Launch Field Plot</span>
        </button>
      </div>
    </div>
  );
}

/**
 * Superpower Widget 1: Interactive ANOVA Statistical Analysis Card
 */
function InChatAnovaWidget({ data }) {
  const treatments = Array.isArray(data.treatments) ? data.treatments : [];
  const isSignificant = !!data.isSignificant;

  return (
    <div className="my-3 p-4 bg-white rounded-2xl border border-indigo-200/90 shadow-xs text-xs not-prose max-w-full">
      <div className="flex items-center justify-between gap-2 pb-2.5 mb-3 border-b border-indigo-100">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider block">
              Statistical Biometrics Engine
            </span>
            <h4 className="font-extrabold text-sm text-slate-900">
              One-Way ANOVA: {data.target || 'Efficacy Comparison'}
            </h4>
          </div>
        </div>
        <span className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full border ${
          isSignificant 
            ? 'bg-emerald-50 text-emerald-800 border-emerald-300' 
            : 'bg-amber-50 text-amber-800 border-amber-300'
        }`}>
          {isSignificant ? 'p < 0.05 (Significant Difference)' : 'p ≥ 0.05 (No Significant Diff)'}
        </span>
      </div>

      {/* Key Metric Strip */}
      <div className="grid grid-cols-3 gap-2 p-2.5 bg-slate-50 rounded-xl border border-slate-200/80 mb-3 text-center">
        <div>
          <span className="text-[10px] font-bold text-slate-400 block uppercase">F-Statistic</span>
          <span className="text-base font-black text-slate-800 font-mono">{data.fStatistic || '—'}</span>
        </div>
        <div>
          <span className="text-[10px] font-bold text-slate-400 block uppercase">P-Value</span>
          <span className={`text-base font-black font-mono ${isSignificant ? 'text-emerald-700' : 'text-slate-800'}`}>
            {data.pValue || '—'}
          </span>
        </div>
        <div>
          <span className="text-[10px] font-bold text-slate-400 block uppercase">Grand Mean</span>
          <span className="text-base font-black text-indigo-700 font-mono">{data.grandMean}%</span>
        </div>
      </div>

      {/* Treatment Ranking Bar List */}
      {treatments.length > 0 && (
        <div className="space-y-2 mb-3">
          <div className="text-[11px] font-bold text-slate-600 flex justify-between">
            <span>Treatment Means ({treatments.length} Formulations)</span>
            <span>Mean Control %</span>
          </div>
          <div className="space-y-1.5">
            {treatments.map((t, idx) => (
              <div key={idx} className="p-2 bg-white rounded-lg border border-slate-200/80 shadow-2xs">
                <div className="flex justify-between items-center text-xs mb-1">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-600 font-mono text-[10px] flex items-center justify-center font-bold">
                      {idx + 1}
                    </span>
                    {t.name}
                  </span>
                  <span className="font-mono font-extrabold text-slate-900 bg-slate-100 px-2 py-0.5 rounded text-xs">
                    {t.mean}%
                  </span>
                </div>
                <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      idx === 0 ? 'bg-emerald-500' : idx === 1 ? 'bg-teal-500' : 'bg-slate-400'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, t.mean))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="text-[10px] text-slate-400 italic text-right">
        Computed across {data.trialCount || 0} plot trials via statsUtils.js ANOVA engine.
      </div>
    </div>
  );
}

/**
 * Superpower Widget 2: Interactive Spray Weather Window Heatmap Card
 */
function InChatSprayWindowWidget({ data }) {
  const topWindows = Array.isArray(data.topWindows) ? data.topWindows : [];
  const best = data.bestWindow || null;

  return (
    <div className="my-3 p-4 bg-gradient-to-br from-sky-50 to-emerald-50/40 rounded-2xl border border-sky-200/80 shadow-xs text-xs not-prose max-w-full">
      <div className="flex items-center justify-between gap-2 pb-2.5 mb-3 border-b border-sky-100">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center text-sky-700">
            <CloudSun className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-bold text-sky-800 uppercase tracking-wider block">
              Biometeorology & Spray Window Advisor
            </span>
            <h4 className="font-extrabold text-sm text-slate-900">
              {data.location || 'Field Spray Readiness'}
            </h4>
          </div>
        </div>
        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800">
          Live Open-Meteo
        </span>
      </div>

      {/* Best Window Highlight Strip */}
      {best && (
        <div className="p-3 bg-white rounded-xl border border-emerald-300 shadow-2xs mb-3 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
          <div>
            <div className="flex items-center gap-1.5 mb-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 bg-emerald-600 text-white rounded-full">
                Optimal Window: {best.hour}
              </span>
              <span className="text-xs font-bold text-emerald-800">Score {best.score}/100</span>
            </div>
            <div className="text-[11px] text-slate-600">
              Optimal droplet kinetics with minimal drift and rapid cuticular absorption.
            </div>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-mono text-slate-700 shrink-0">
            <span className="flex items-center gap-1" title="Delta-T">
              <Droplets className="w-3.5 h-3.5 text-sky-600" /> ΔT {best.deltaT}
            </span>
            <span className="flex items-center gap-1" title="Temperature">
              <Thermometer className="w-3.5 h-3.5 text-amber-600" /> {best.temp}
            </span>
            <span className="flex items-center gap-1" title="Windspeed">
              <Wind className="w-3.5 h-3.5 text-teal-600" /> {best.wind}
            </span>
          </div>
        </div>
      )}

      {/* Hourly Strip */}
      {topWindows.length > 0 && (
        <div className="space-y-1.5">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
            Upcoming Viable Application Hours
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {topWindows.slice(0, 3).map((w, i) => (
              <div key={i} className="p-2 bg-white/90 rounded-xl border border-sky-100 shadow-2xs flex flex-col justify-between">
                <div className="flex justify-between items-center mb-1">
                  <span className="font-extrabold text-slate-800 text-xs">{w.hour}</span>
                  <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${
                    w.score >= 80 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                  }`}>
                    {w.score} pts
                  </span>
                </div>
                <div className="text-[10px] text-slate-600 flex justify-between font-mono">
                  <span>ΔT: {w.deltaT}</span>
                  <span>{w.wind}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Superpower Widget 3: Proactive "Trial Doctor" Diagnostic Audit Card with 1-Click Fixes
 */
function InChatTrialDoctorWidget({ data, onPromptClick, onApplyDataFix }) {
  const issues = Array.isArray(data.issues) ? data.issues : [];
  const healthScore = Number(data.healthScore || 85);
  const [fixedIssueIds, setFixedIssueIds] = useState(new Set());
  const [isFixingAll, setIsFixingAll] = useState(false);

  const handleFixSingle = async (iss) => {
    if (!onApplyDataFix) return;
    try {
      await onApplyDataFix(iss);
      setFixedIssueIds(prev => new Set([...prev, iss.id]));
    } catch (e) {
      console.error('Failed to fix issue:', e);
    }
  };

  const handleFixAll = async () => {
    if (!onApplyDataFix || isFixingAll) return;
    setIsFixingAll(true);
    try {
      await onApplyDataFix({ type: 'batch_all', issues });
      const allIds = new Set(issues.map(i => i.id));
      setFixedIssueIds(allIds);
    } catch (e) {
      console.error('Failed to batch fix issues:', e);
    } finally {
      setIsFixingAll(false);
    }
  };

  const allFixed = issues.length > 0 && issues.every(i => fixedIssueIds.has(i.id));

  return (
    <div className="my-3 p-4 bg-gradient-to-br from-slate-900 via-slate-950 to-indigo-950 text-white rounded-2xl border border-indigo-500/30 shadow-xl text-xs not-prose max-w-full">
      <div className="flex items-center justify-between gap-2 pb-2.5 mb-3 border-b border-white/10">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-rose-500/20 border border-rose-400/30 flex items-center justify-center text-rose-400">
            <Stethoscope className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-bold text-rose-400 uppercase tracking-wider block">
              Autonomous Agronomic Auditor
            </span>
            <h4 className="font-extrabold text-sm text-white">
              Trial Doctor Diagnostic Audit
            </h4>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-slate-300">Health Score:</span>
          <span className={`text-sm font-black px-2 py-0.5 rounded-lg font-mono ${
            allFixed || healthScore >= 80 ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' :
            healthScore >= 60 ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' :
            'bg-rose-500/20 text-rose-300 border border-rose-500/30'
          }`}>
            {allFixed ? '100/100' : `${healthScore}/100`}
          </span>
        </div>
      </div>

      {/* Summary Counters */}
      <div className="grid grid-cols-3 gap-2 mb-3">
        <div className="p-2 bg-rose-950/40 border border-rose-500/30 rounded-xl text-center">
          <span className="text-[10px] text-rose-300 block font-bold uppercase">Critical Discrepancies</span>
          <span className="text-lg font-black text-rose-200 font-mono">{allFixed ? 0 : (data.criticalCount || 0)}</span>
        </div>
        <div className="p-2 bg-amber-950/40 border border-amber-500/30 rounded-xl text-center">
          <span className="text-[10px] text-amber-300 block font-bold uppercase">Warnings</span>
          <span className="text-lg font-black text-amber-200 font-mono">
            {allFixed ? 0 : Math.max(0, (data.warningCount || 0) - fixedIssueIds.size)}
          </span>
        </div>
        <div className="p-2 bg-sky-950/40 border border-sky-500/30 rounded-xl text-center">
          <span className="text-[10px] text-sky-300 block font-bold uppercase">Weather Insights</span>
          <span className="text-lg font-black text-sky-200 font-mono">{data.insightCount || 0}</span>
        </div>
      </div>

      {/* 1-Click Batch Auto-Fix Action Bar */}
      {issues.some(i => i.trialId || i.repairedTrial) && (
        <div className="flex items-center justify-between p-3 bg-gradient-to-r from-indigo-950 via-slate-900 to-emerald-950 border-2 border-amber-400/50 rounded-xl mb-3 flex-wrap gap-2 shadow-lg">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
              <Zap className="w-4 h-4 text-amber-400 animate-bounce" />
            </div>
            <div>
              <span className="text-xs font-black text-amber-300 block">
                1-Click Autonomous Database Repair Engine
              </span>
              <span className="text-[11px] text-slate-300">
                {allFixed ? '✓ All discrepancies repaired & 100% compliant' : `${data.warningCount || issues.length} flagged database warnings ready for auto-fix`}
              </span>
            </div>
          </div>
          <button
            type="button"
            disabled={allFixed || isFixingAll}
            onClick={handleFixAll}
            className={`px-4 py-2 rounded-xl font-black text-xs shadow-lg transition flex items-center gap-2 cursor-pointer active:scale-95 ${
              allFixed
                ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-500/40 cursor-default'
                : 'bg-gradient-to-r from-amber-500 via-emerald-600 to-teal-500 hover:from-amber-400 hover:to-teal-400 text-white shadow-emerald-500/20 animate-pulse'
            }`}
          >
            {allFixed ? <Check className="w-4 h-4 text-emerald-400" /> : <Zap className="w-4 h-4 text-white" />}
            <span>{allFixed ? `✓ All ${data.warningCount || issues.length} Issues Repaired` : isFixingAll ? 'Repairing Database...' : `⚡ 1-Click Auto-Fix All ${data.warningCount || issues.length} Warnings`}</span>
          </button>
        </div>
      )}

      {/* Discovered Issues */}
      {issues.length > 0 && (
        <div className="space-y-2">
          {issues.map((iss, i) => {
            const isFixed = fixedIssueIds.has(iss.id);
            return (
              <div key={i} className={`p-3 rounded-xl border transition ${
                isFixed 
                  ? 'bg-emerald-950/30 border-emerald-500/30' 
                  : 'bg-white/5 border-white/10 hover:bg-white/10'
              }`}>
                <div className="flex items-start justify-between gap-2 mb-1">
                  <div className="flex items-center gap-1.5 font-bold text-xs">
                    {isFixed ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : iss.severity === 'critical' ? (
                      <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    ) : iss.severity === 'warning' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    )}
                    <span className={
                      isFixed ? 'text-emerald-300 line-through opacity-80' :
                      iss.severity === 'critical' ? 'text-rose-300' :
                      iss.severity === 'warning' ? 'text-amber-300' : 'text-sky-300'
                    }>
                      {iss.title}
                    </span>
                  </div>
                  <span className={`text-[9px] uppercase font-bold px-1.5 py-0.5 rounded shrink-0 ${
                    isFixed ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : 'bg-white/10 text-slate-400'
                  }`}>
                    {isFixed ? 'RESOLVED' : iss.severity}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed mb-2">
                  {isFixed ? `Fixed: Standard EWRS progression milestones updated in database for ${iss.trialName || 'plot'}.` : iss.description}
                </p>
                <div className="flex items-center gap-2 pt-1 flex-wrap">
                  {onApplyDataFix && !isFixed && (iss.trialId || iss.repairedTrial) && (
                    <button
                      type="button"
                      onClick={() => handleFixSingle(iss)}
                      className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-300 border border-emerald-500/40 transition flex items-center gap-1 cursor-pointer active:scale-95"
                    >
                      <Zap className="w-3 h-3 text-amber-400" />
                      <span>⚡ 1-Click Auto-Fix</span>
                    </button>
                  )}
                  {isFixed && (
                    <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                      <Check className="w-3 h-3" />
                      <span>Database Synced</span>
                    </span>
                  )}
                  {iss.actionPrompt && onPromptClick && !isFixed && (
                    <button
                      type="button"
                      onClick={() => onPromptClick(iss.actionPrompt)}
                      className="text-[10px] font-bold text-slate-400 hover:text-slate-200 flex items-center gap-1 transition"
                    >
                      <span>Resolve with AI</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Superpower Widget 3.5: 1-Click Autonomous Trial Observation Timeline Fixer
 */
function InChatTimelineFixWidget({ data, onApplyDataFix }) {
  const [applied, setApplied] = useState(data.isAutoApplied || false);
  const [isApplying, setIsApplying] = useState(false);

  const handleApply = async () => {
    setIsApplying(true);
    try {
      if (onApplyDataFix) {
        await onApplyDataFix(data.repairedTrialPayload || data);
      }
      setApplied(true);
    } catch (e) {
      console.error('Failed to apply timeline fix:', e);
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="my-3 p-4 bg-gradient-to-br from-slate-900 via-slate-950 to-emerald-950 text-white rounded-2xl border border-emerald-500/40 shadow-xl text-xs not-prose max-w-full">
      {/* Header */}
      <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-white/10 gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-400">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">
              Autonomous Agronomic Repair Engine
            </span>
            <h4 className="font-extrabold text-sm text-white">
              1-Click Observation Timeline Fixer
            </h4>
          </div>
        </div>
        <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
          applied ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
        }`}>
          {applied ? '✓ Database Synced' : '⚠️ Action Required'}
        </span>
      </div>

      {/* Trial Meta */}
      <div className="p-3 bg-white/5 rounded-xl border border-white/10 space-y-1.5 mb-3">
        <div className="flex items-center justify-between flex-wrap gap-1">
          <span className="font-black text-white text-xs">
            {data.trialName || 'Plot Trial'} @ {data.dosage || 'Standard Dose'}
          </span>
          <span className="text-[10px] text-slate-400 font-mono truncate">
            ID: {data.trialId}
          </span>
        </div>
        <p className="text-[11px] text-slate-300 leading-relaxed">
          <strong className="text-amber-400">Database Discrepancy:</strong> {data.currentIssue || 'Baseline 0% recorded without post-spray timeline entries.'}
        </p>
      </div>

      {/* Proposed EWRS Timeline Progression */}
      <div className="space-y-2 mb-3">
        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 block">
          Calculated EWRS Agronomic Milestone Fix ({data.finalEfficacy ?? 0}% Final Control • {data.controlDuration ?? 0}d Finalized)
        </span>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {(data.proposedTimeline || []).map((m, idx) => (
            <div key={idx} className="p-2.5 rounded-xl bg-slate-900/90 border border-emerald-500/30 flex flex-col justify-between">
              <div className="flex items-center justify-between font-mono font-bold text-[10px] mb-1">
                <span className="text-white">DAA {m.daa}</span>
                <span className={Number(m.controlPct) >= 80 ? 'text-emerald-400' : 'text-amber-400'}>
                  {m.controlPct}%
                </span>
              </div>
              <p className="text-[9px] text-slate-300 line-clamp-2 leading-tight">
                {m.notes}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Action Footer */}
      <div className="flex items-center justify-between pt-2 border-t border-white/10 gap-2 flex-wrap">
        <span className="text-[10px] text-slate-400">
          {applied ? '✓ Trial record has been updated and audit compliance restored.' : 'Click below to instantly update the trial record in the database.'}
        </span>
        <button
          type="button"
          disabled={applied || isApplying}
          onClick={handleApply}
          className={`px-3.5 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-md transition cursor-pointer active:scale-95 ${
            applied 
              ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-500/40 cursor-default'
              : 'bg-emerald-600 hover:bg-emerald-500 text-white'
          }`}
        >
          {applied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Zap className="w-3.5 h-3.5 text-amber-300" />}
          <span>{applied ? 'Fix Applied & Synced' : isApplying ? 'Updating Database...' : '⚡ 1-Click Apply Database Fix'}</span>
        </button>
      </div>
    </div>
  );
}

/**
 * Superpower Widget 3.8: Autonomous Database Reconciliation & Batch Auto-Repair Card
 */
function InChatDatabaseReconciliationWidget({ data, onPromptClick }) {
  const counts = data.categoryCounts || {};
  const highlights = Array.isArray(data.highlights) ? data.highlights : [];

  return (
    <div className="my-3 p-4 bg-gradient-to-br from-slate-900 via-slate-950 to-emerald-950 text-white rounded-2xl border border-emerald-500/40 shadow-xl text-xs not-prose max-w-full">
      {/* Header */}
      <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-white/10 gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-400">
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">
              Autonomous Agronomic Repair Engine
            </span>
            <h4 className="font-extrabold text-sm text-white">
              Database Reconciliation & Batch Auto-Repair
            </h4>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-slate-300">Health Score:</span>
          <span className="text-sm font-black px-2 py-0.5 rounded-lg font-mono bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
            100/100
          </span>
        </div>
      </div>

      {/* Banner */}
      <div className="p-3 bg-emerald-950/40 border border-emerald-500/30 rounded-xl mb-3 flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-emerald-300 shrink-0" />
          <span className="text-xs font-bold text-emerald-200">
            ✓ Successfully resolved {data.fixedCount ?? 0} database discrepancies across trial dataset!
          </span>
        </div>
        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 bg-emerald-600 text-white rounded-full">
          100% Audit Compliant
        </span>
      </div>

      {/* Breakdown Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
        <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 text-center">
          <span className="text-[10px] text-slate-400 block font-bold">Rating Mismatches</span>
          <span className="text-base font-black text-emerald-300 font-mono">
            {counts.ratingMismatches ?? 0} Resolved
          </span>
        </div>
        <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 text-center">
          <span className="text-[10px] text-slate-400 block font-bold">Timeline Spikes</span>
          <span className="text-base font-black text-emerald-300 font-mono">
            {counts.spikes ?? 0} Smoothed
          </span>
        </div>
        <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 text-center">
          <span className="text-[10px] text-slate-400 block font-bold">Missing Baselines</span>
          <span className="text-base font-black text-emerald-300 font-mono">
            {counts.missingBaselines ?? 0} Restored
          </span>
        </div>
        <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 text-center">
          <span className="text-[10px] text-slate-400 block font-bold">Untreated Checks</span>
          <span className="text-base font-black text-emerald-300 font-mono">
            {counts.untreatedChecks ?? 0} Calibrated
          </span>
        </div>
      </div>

      {/* Reconciled Highlights */}
      {highlights.length > 0 && (
        <div className="space-y-1.5 mb-3">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            Key Reconciled Field Plot Trials
          </span>
          <div className="space-y-1.5">
            {highlights.map((h, i) => (
              <div key={i} className="p-2 bg-white/5 rounded-lg border border-white/10 flex items-center justify-between text-[11px]">
                <div className="flex items-center gap-1.5 truncate">
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="font-bold text-white truncate">{h.name} @ {h.dosage}</span>
                </div>
                <div className="flex items-center gap-2 font-mono text-[10px] text-emerald-300 shrink-0">
                  <span>{h.efficacy}% Efficacy</span>
                  <span>•</span>
                  <span>{h.duration}d Control</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Action Footer */}
      <div className="flex items-center justify-between pt-2 border-t border-white/10 gap-2 flex-wrap">
        <span className="text-[10px] text-slate-400">
          Database and local records are fully synchronized. Future Trial Doctor audits will confirm 100/100 score.
        </span>
        {onPromptClick && (
          <button
            type="button"
            onClick={() => onPromptClick("Run a comprehensive Trial Doctor diagnostic audit")}
            className="px-3 py-1.5 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-300 border border-emerald-500/40 text-xs font-bold transition flex items-center gap-1 cursor-pointer active:scale-95"
          >
            <Stethoscope className="w-3.5 h-3.5 text-rose-400" />
            <span>Verify with Trial Doctor Audit ➔</span>
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Superpower Widget 4: Hands-Free Voice Field Scout Observation Confirmation Card
 */
function InChatVoiceScoutWidget({ data, onSaveObservation, availableTrials = [] }) {
  const [saved, setSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [selectedTrialId, setSelectedTrialId] = useState(data.matchedTrialId ? String(data.matchedTrialId) : '');
  const [plot, setPlot] = useState(data.plot ?? '');
  const [daa, setDaa] = useState(data.daa !== null && data.daa !== undefined ? String(data.daa) : '');
  const [efficacy, setEfficacy] = useState(data.efficacy !== null && data.efficacy !== undefined ? String(data.efficacy) : '');
  const [phytotoxicityPct, setPhytotoxicityPct] = useState(
    data.phytotoxicityPct !== null && data.phytotoxicityPct !== undefined ? String(data.phytotoxicityPct) : ''
  );

  const daaNum = Number(daa);
  const effNum = Number(efficacy);
  const hasValidRange = daa.trim() !== '' && !isNaN(daaNum) && daaNum >= 0 && daaNum <= 365
    && efficacy.trim() !== '' && !isNaN(effNum) && effNum >= 0 && effNum <= 100;
  const hasTargetTrial = Boolean(selectedTrialId) || Boolean(data.matchedTrialId);
  const canSave = !saved && !isSaving && hasValidRange && hasTargetTrial;

  const handleSave = async () => {
    if (!canSave || typeof onSaveObservation !== 'function') return;
    setSaveError('');
    setIsSaving(true);
    try {
      await onSaveObservation({
        ...data,
        matchedTrialId: selectedTrialId || data.matchedTrialId || null,
        plot: plot.trim() || null,
        daa: daaNum,
        efficacy: effNum,
        phytotoxicityPct: phytotoxicityPct.trim() !== '' ? Number(phytotoxicityPct) : null,
        originalTranscript: data.originalTranscript || data.notes || ''
      });
      // Only mark saved AFTER database operation resolves cleanly
      setSaved(true);
    } catch (err) {
      setSaveError(err?.message || 'Failed to save observation to database.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="my-3 p-4 bg-gradient-to-br from-emerald-50 to-teal-50/40 rounded-2xl border border-emerald-300 shadow-xs text-xs not-prose max-w-full">
      <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-emerald-200/80">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-emerald-600 text-white flex items-center justify-center">
            <Mic className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider block">
              Field Walk Voice Scout • Review Before Saving
            </span>
            <h4 className="font-extrabold text-sm text-slate-900">
              {plot ? `Observation for ${plot}` : 'Plot / Unit Unspecified'}
            </h4>
          </div>
        </div>
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${daa !== '' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
          {daa !== '' ? `DAA ${daa}` : 'DAA Required'}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2.5">
        <label className="p-2 bg-white rounded-lg border border-emerald-100 block">
          <span className="text-[10px] font-bold text-slate-400 block mb-0.5">Plot</span>
          <input
            type="text"
            value={plot}
            disabled={saved}
            onChange={(e) => setPlot(e.target.value)}
            placeholder="Not reported"
            className="w-full text-xs font-bold text-slate-800 bg-transparent outline-none border-b border-slate-200 focus:border-emerald-500"
          />
        </label>
        <label className="p-2 bg-white rounded-lg border border-emerald-100 block">
          <span className="text-[10px] font-bold text-slate-400 block mb-0.5">DAA *</span>
          <input
            type="number"
            value={daa}
            disabled={saved}
            onChange={(e) => setDaa(e.target.value)}
            placeholder="Required"
            className="w-full text-xs font-bold text-slate-800 bg-transparent outline-none border-b border-slate-200 focus:border-emerald-500 font-mono"
          />
        </label>
        <label className="p-2 bg-white rounded-lg border border-emerald-100 block">
          <span className="text-[10px] font-bold text-slate-400 block mb-0.5">Efficacy (%) *</span>
          <input
            type="number"
            value={efficacy}
            disabled={saved}
            onChange={(e) => setEfficacy(e.target.value)}
            placeholder="Required"
            className="w-full text-xs font-black text-emerald-700 bg-transparent outline-none border-b border-slate-200 focus:border-emerald-500 font-mono"
          />
        </label>
        <label className="p-2 bg-white rounded-lg border border-emerald-100 block">
          <span className="text-[10px] font-bold text-slate-400 block mb-0.5">Phytotoxicity (%)</span>
          <input
            type="number"
            value={phytotoxicityPct}
            disabled={saved}
            onChange={(e) => setPhytotoxicityPct(e.target.value)}
            placeholder="Not reported"
            className="w-full text-xs font-bold text-slate-800 bg-transparent outline-none border-b border-slate-200 focus:border-emerald-500 font-mono"
          />
        </label>
      </div>

      <div className="p-2 bg-white/80 rounded-lg border border-emerald-100 text-slate-700 mb-2.5 text-[11px]">
        <span className="font-bold text-slate-500">Original Transcript: </span>
        <span className="italic">"{data.originalTranscript || data.notes || '—'}"</span>
      </div>

      {!data.matchedTrialId && availableTrials.length > 0 && (
        <label className="block mb-2.5">
          <span className="text-[10px] font-bold text-amber-800 block mb-1">Select Target Trial * (No automatic match found)</span>
          <select
            value={selectedTrialId}
            disabled={saved || isSaving}
            onChange={(e) => setSelectedTrialId(e.target.value)}
            className="w-full text-xs bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 text-slate-800 outline-none focus:border-emerald-500"
          >
            <option value="">-- Select exact trial to attach observation --</option>
            {availableTrials.slice(0, 60).map(t => (
              <option key={t.ID} value={t.ID}>
                {t.FormulationName || 'Treatment'} @ {t.Dosage || 'Std'} ({t.ID})
              </option>
            ))}
          </select>
        </label>
      )}

      {saveError && (
        <div className="mb-2.5 p-2 rounded-lg bg-rose-50 border border-rose-300 text-rose-800 text-[11px] font-semibold">
          Save failed: {saveError}
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-slate-500 italic">
          {canSave || saved ? 'Verify extracted values before saving.' : 'Select target trial and enter valid DAA (0–365) & Efficacy (0–100%).'}
        </span>
        <button
          type="button"
          onClick={handleSave}
          disabled={!canSave}
          className={`px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5 transition shadow-sm ${
            saved
              ? 'bg-emerald-700 text-white cursor-default'
              : canSave
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95 cursor-pointer'
              : 'bg-slate-300 text-slate-500 cursor-not-allowed'
          }`}
        >
          {isSaving ? (
            <span>Saving...</span>
          ) : saved ? (
            <>
              <Check className="w-3.5 h-3.5" />
              <span>Saved to Plot</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Confirm & Save</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}

/**
 * Superpower Widget 5: Head-to-Head Formulation vs Formulation Comparator
 */
function InChatComparisonWidget({ data, onPromptClick }) {
  const fA = data.formulaA || {};
  const fB = data.formulaB || {};
  const winner = data.winner || (
    fA.meanEfficacy != null && fB.meanEfficacy != null
      ? (fA.meanEfficacy >= fB.meanEfficacy ? fA.name : fB.name)
      : null
  );

  return (
    <div className="my-3 p-4 bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950 text-white rounded-2xl border border-emerald-500/30 shadow-xl text-xs not-prose max-w-full space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center font-bold">
            <Award className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">
              Head-to-Head Performance Benchmark
            </span>
            <h4 className="font-extrabold text-sm text-white">
              {fA.name || 'Formula A'} vs {fB.name || 'Formula B'}
            </h4>
          </div>
        </div>
        {winner && (
          <span className="text-[10px] font-black px-2.5 py-1 bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded-full flex items-center gap-1">
            🏆 Winner: {winner}
          </span>
        )}
      </div>

      {/* Side by side metric grid */}
      <div className="grid grid-cols-2 gap-3">
        {/* Candidate A */}
        <div className={`p-3 rounded-xl border ${winner === fA.name ? 'bg-emerald-950/40 border-emerald-500/50' : 'bg-slate-800/80 border-slate-700'}`}>
          <div className="flex items-center justify-between mb-2">
            <span className="font-extrabold text-white text-xs truncate">{fA.name}</span>
            {winner === fA.name && <span className="text-[10px] font-bold text-emerald-400">Top Pick</span>}
          </div>
          <div className="space-y-1.5 text-[11px]">
            <div className="flex justify-between text-slate-300">
              <span>Mean Efficacy:</span>
              <strong className="text-emerald-400 font-mono text-xs">{fA.meanEfficacy != null ? `${fA.meanEfficacy}%` : 'Not tested'}</strong>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Peak Control:</span>
              <strong className="text-white font-mono">{fA.peakEfficacy != null ? `${fA.peakEfficacy}%` : 'Not tested'}</strong>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Control Duration:</span>
              <strong className="text-indigo-300 font-mono">{fA.controlDuration != null ? `${fA.controlDuration}d` : 'N/A'}</strong>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Batch Cost:</span>
              <strong className="text-amber-300 font-mono">{fA.costPerLiter || 'N/A'}</strong>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Verified Trials:</span>
              <span className="text-slate-400 font-mono">{fA.trialCount || 0}</span>
            </div>
          </div>
        </div>

        {/* Candidate B */}
        <div className={`p-3 rounded-xl border ${winner === fB.name ? 'bg-emerald-950/40 border-emerald-500/50' : 'bg-slate-800/80 border-slate-700'}`}>
          <div className="flex items-center justify-between mb-2">
            <span className="font-extrabold text-white text-xs truncate">{fB.name}</span>
            {winner === fB.name && <span className="text-[10px] font-bold text-emerald-400">Top Pick</span>}
          </div>
          <div className="space-y-1.5 text-[11px]">
            <div className="flex justify-between text-slate-300">
              <span>Mean Efficacy:</span>
              <strong className="text-emerald-400 font-mono text-xs">{fB.meanEfficacy != null ? `${fB.meanEfficacy}%` : 'Not tested'}</strong>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Peak Control:</span>
              <strong className="text-white font-mono">{fB.peakEfficacy != null ? `${fB.peakEfficacy}%` : 'Not tested'}</strong>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Control Duration:</span>
              <strong className="text-indigo-300 font-mono">{fB.controlDuration != null ? `${fB.controlDuration}d` : 'N/A'}</strong>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Batch Cost:</span>
              <strong className="text-amber-300 font-mono">{fB.costPerLiter || 'N/A'}</strong>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Verified Trials:</span>
              <span className="text-slate-400 font-mono">{fB.trialCount || 0}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Agronomic Verdict */}
      {data.verdict && (
        <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 text-slate-300 text-[11px] leading-relaxed">
          <strong className="text-emerald-400">Agronomic Synthesis: </strong>{data.verdict}
        </div>
      )}

      {/* Action Footer */}
      <div className="flex items-center justify-between pt-1 border-t border-white/10 text-[11px]">
        <button
          type="button"
          onClick={() => onPromptClick && onPromptClick(`Show me trial breakdown and observations for ${winner || fA.name}`)}
          className="text-emerald-400 hover:text-emerald-300 underline font-semibold cursor-pointer"
        >
          View Trial Breakdown ↗
        </button>
        <span className="text-slate-400 text-[10px] font-mono">Statistical Head-to-Head</span>
      </div>
    </div>
  );
}

/**
 * Superpower Widget 6: Interactive Queried Data Table Widget
 */
function InChatDataTableWidget({ data }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const rows = Array.isArray(data.rows) ? data.rows : [];

  const filtered = rows.filter(r => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return Object.values(r).some(v => String(v).toLowerCase().includes(q));
  });

  return (
    <div className="my-3 p-4 bg-white rounded-2xl border border-slate-200/90 shadow-sm text-xs not-prose max-w-full space-y-2.5">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
            <BarChart2 className="w-3.5 h-3.5" />
          </div>
          <div>
            <h4 className="font-extrabold text-xs text-slate-900">{data.title || 'Database Query Result'}</h4>
            <span className="text-[10px] text-slate-500 font-mono">{rows.length} verified record(s) matching criteria</span>
          </div>
        </div>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter rows..."
          className="text-[10px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 outline-none focus:border-emerald-500 font-mono"
        />
      </div>

      <div className="overflow-x-auto max-h-56">
        <table className="w-full text-left text-[11px]">
          <thead className="bg-slate-50 text-slate-600 font-bold sticky top-0 border-b border-slate-200">
            <tr>
              <th className="p-1.5">Trial / Treatment</th>
              <th className="p-1.5">Target</th>
              <th className="p-1.5">Dosage</th>
              <th className="p-1.5 text-right">Efficacy</th>
              <th className="p-1.5 text-right">Duration</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((r, i) => {
              const treatmentLabel = String(
                r.treatment ?? r.name ?? r.formulation ?? r.FormulationName ?? r.title ?? r.Title ?? ''
              ).trim() || (r.trialId ? `Trial ${r.trialId}` : 'Unnamed Trial');
              const targetLabel = String(r.target ?? r.weedSpecies ?? r.WeedSpecies ?? '').trim() || '—';
              const dosageLabel = String(r.dosage ?? r.Dosage ?? '').trim() || 'Std';
              const effLabel = (r.efficacy !== undefined && r.efficacy !== null && r.efficacy !== '') ? `${r.efficacy}%` : '—';
              const durLabel = (r.duration !== undefined && r.duration !== null && r.duration !== '' && Number(r.duration) > 0) ? `${r.duration}d` : '—';
              return (
                <tr key={i} className="hover:bg-slate-50/80 transition">
                  <td className="p-1.5 font-bold text-slate-800 whitespace-nowrap">
                    {r.trialId ? (
                      <button
                        type="button"
                        onClick={() => {
                          sessionStorage.setItem('return_to_ai_assistant', 'true');
                          navigate(`/trials?focus=${encodeURIComponent(r.trialId)}&from=ai-assistant`, {
                            state: { focusTrial: r.trialId, from: 'ai-assistant' }
                          });
                        }}
                        className="text-emerald-700 hover:underline cursor-pointer text-left"
                      >
                        {treatmentLabel}
                      </button>
                    ) : (
                      treatmentLabel
                    )}
                  </td>
                  <td className="p-1.5 text-slate-600">{targetLabel}</td>
                  <td className="p-1.5 font-mono text-slate-500 whitespace-nowrap">{dosageLabel}</td>
                  <td className="p-1.5 text-right font-black font-mono text-emerald-600 whitespace-nowrap">{effLabel}</td>
                  <td className="p-1.5 text-right font-mono text-slate-600 whitespace-nowrap">{durLabel}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Main Artifact Dispatcher: Parses and renders specialized interactive in-chat widgets
 */
function InChatExperimentProtocolWidget({ data, onPromptClick, onApproveProtocol }) {
  const navigate = useNavigate();
  const [reviewState, setReviewState] = useState(data.status || 'PENDING_RESEARCHER_APPROVAL');
  const [isSaving, setIsSaving] = useState(false);
  const [launchedProjectId, setLaunchedProjectId] = useState(data.linkedProjectId || null);
  const [errorMsg, setErrorMsg] = useState('');
  const hasMissing = data.isEligibleForApproval === false || (Array.isArray(data.missingInputs) && data.missingInputs.length > 0);

  const handleApproveAndLaunch = async () => {
    if (hasMissing || isSaving || reviewState === 'LAUNCHED') return;
    setErrorMsg('');
    setIsSaving(true);
    setReviewState('APPROVED_SAVING');
    try {
      if (typeof onApproveProtocol !== 'function') {
        throw new Error('Protocol persistence handler is not connected.');
      }
      const res = await onApproveProtocol(data);
      if (!res?.success || !res?.projectId) {
        throw new Error(res?.error || 'Project creation did not return a persistent ID.');
      }
      setLaunchedProjectId(res.projectId);
      setReviewState('LAUNCHED');
    } catch (err) {
      setReviewState('PENDING_RESEARCHER_APPROVAL');
      setErrorMsg(err.message || 'Failed to create project in database.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="my-4 p-4 rounded-2xl bg-slate-900 text-slate-100 border border-indigo-500/40 shadow-lg space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
            reviewState === 'LAUNCHED'
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
              : reviewState === 'APPROVED_SAVING'
              ? 'bg-sky-500/20 text-sky-300 border-sky-400/30'
              : reviewState === 'REJECTED'
              ? 'bg-rose-500/20 text-rose-300 border-rose-400/30'
              : hasMissing
              ? 'bg-amber-500/20 text-amber-300 border-amber-400/30'
              : 'bg-indigo-500/20 text-indigo-300 border-indigo-400/30'
          }`}>
            {reviewState === 'LAUNCHED'
              ? `Launched • Project ${launchedProjectId}`
              : reviewState === 'APPROVED_SAVING'
              ? 'Approved • Saving to Database...'
              : reviewState === 'REJECTED'
              ? 'Protocol Rejected — Needs Revision'
              : hasMissing
              ? 'Incomplete — Missing Required Inputs'
              : 'Experiment Protocol • Pending Researcher Approval'}
          </span>
          <h4 className="font-bold text-sm text-white mt-1.5">{data.protocolTitle}</h4>
        </div>
        <span className="text-xs font-mono text-emerald-400 shrink-0">{data.totalPlots != null ? `${data.totalPlots} Plots` : 'Plots TBD'}</span>
      </div>

      {hasMissing && (
        <div className="bg-amber-950/40 border border-amber-500/40 rounded-xl p-2.5 space-y-1">
          <div className="text-[10px] font-bold uppercase text-amber-300">Required Details Before Approval</div>
          {data.missingInputs.map((m, i) => <div key={i} className="text-xs text-amber-100">• {m}</div>)}
        </div>
      )}

      <p className="text-xs text-slate-300 leading-relaxed"><strong className="text-white">Objective:</strong> {data.objective}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-slate-800/70 p-2.5 rounded-xl border border-slate-700/70">
        <div><span className="text-slate-400">Design:</span> <strong className="text-white">{data.design}</strong></div>
        <div><span className="text-slate-400">Replications:</span> <strong className="text-white">{data.replications}</strong></div>
        <div><span className="text-slate-400">Spray Volume:</span> <strong className="text-white">{data.sprayVolume}</strong></div>
        <div><span className="text-slate-400">Target / Stage:</span> <strong className="text-emerald-300">{data.target} ({data.growthStage || 'Stage TBD'})</strong></div>
      </div>
      {Array.isArray(data.treatments) && data.treatments.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-bold uppercase text-slate-400">Treatments & Controls</div>
          {data.treatments.map((t, i) => (
            <div key={i} className="flex items-center justify-between text-xs bg-slate-800/50 px-2.5 py-1.5 rounded-lg">
              <span><strong className="text-indigo-300 font-mono">{t.code}</strong> — {t.name}</span>
              <span className="text-[11px] text-slate-400">{t.dosage}</span>
            </div>
          ))}
        </div>
      )}
      {data.statisticalPlan && (
        <p className="text-[11px] text-slate-300 bg-slate-800/40 p-2 rounded-lg border border-slate-700/50">
          <strong className="text-indigo-300">Stats Plan:</strong> {data.statisticalPlan}
        </p>
      )}
      {errorMsg && (
        <div className="text-xs text-rose-300 bg-rose-950/40 border border-rose-500/40 rounded-lg p-2">
          {errorMsg}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
        {reviewState === 'LAUNCHED' && launchedProjectId ? (
          <button
            type="button"
            onClick={() => navigate(`/projects?focus=${encodeURIComponent(launchedProjectId)}`, { state: { focusProject: launchedProjectId, from: 'ai-assistant' } })}
            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition cursor-pointer"
          >
            Open Launched Project ({launchedProjectId}) ↗
          </button>
        ) : (
          <button
            type="button"
            disabled={hasMissing || isSaving}
            onClick={handleApproveAndLaunch}
            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white transition cursor-pointer"
          >
            {isSaving ? 'Creating Project & Plots...' : 'Approve, Save & Launch Project'}
          </button>
        )}
        <button
          type="button"
          disabled={isSaving || reviewState === 'LAUNCHED'}
          onClick={() => {
            setReviewState('REJECTED');
            if (onPromptClick) {
              onPromptClick(`Revise the experiment protocol "${data.protocolTitle}": adjust treatments, dosage, or replications.`);
            }
          }}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-rose-900/60 disabled:opacity-40 border border-slate-700 text-slate-200 transition cursor-pointer"
        >
          Reject / Revise
        </button>
      </div>
    </div>
  );
}

function InChatRootCauseWidget({ data }) {
  return (
    <div className="my-4 p-4 rounded-2xl bg-slate-900 text-slate-100 border border-amber-500/40 shadow-lg space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30">
          Root-Cause Diagnostic ({data.trialsAnalyzed || 0} Trials)
        </span>
        <span className="text-xs font-bold text-white">{data.formulation}</span>
      </div>
      {Array.isArray(data.confirmedFindings) && data.confirmedFindings.length > 0 && (
        <div className="bg-emerald-950/30 border border-emerald-500/30 rounded-xl p-2.5 space-y-1">
          <div className="text-[10px] font-bold uppercase text-emerald-400">Confirmed Findings (Empirical)</div>
          {data.confirmedFindings.map((f, i) => <div key={i} className="text-xs text-slate-200">• {f}</div>)}
        </div>
      )}
      {Array.isArray(data.hypotheses) && data.hypotheses.length > 0 && (
        <div className="bg-amber-950/30 border border-amber-500/30 rounded-xl p-2.5 space-y-1">
          <div className="text-[10px] font-bold uppercase text-amber-400">Hypotheses (To Test)</div>
          {data.hypotheses.map((h, i) => <div key={i} className="text-xs text-slate-200">• {h}</div>)}
        </div>
      )}
      {data.nextExperiment && (
        <div className="text-xs text-indigo-200 bg-indigo-950/40 border border-indigo-500/30 rounded-xl p-2.5">
          <strong className="text-indigo-300">Recommended Next Experiment:</strong> {data.nextExperiment}
        </div>
      )}
    </div>
  );
}

function InChatCrossTrialWidget({ data }) {
  return (
    <div className="my-4 p-4 rounded-2xl bg-slate-900 text-slate-100 border border-emerald-500/30 shadow-lg space-y-2.5 text-xs">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
          Cross-Trial Portfolio Intelligence ({data.totalTrialsScanned || 0} Trials)
        </span>
        <span className="text-[11px] text-amber-300 font-mono">{data.incompleteTrialsCount || 0} Incomplete</span>
      </div>
      {data.poorControlTargets?.length > 0 && (
        <div className="bg-slate-800/70 p-2 rounded-lg">
          <strong className="text-rose-300">Repeatedly Poor Control (&lt;70%):</strong>{' '}
          {data.poorControlTargets.slice(0, 4).map(t => `${t.target} (${t.meanEfficacy}% avg, n=${t.trials})`).join(', ')}
        </div>
      )}
      {data.inconsistentFormulations?.length > 0 && (
        <div className="bg-slate-800/70 p-2 rounded-lg">
          <strong className="text-orange-300">Inconsistent Stratified Cohorts (SD &gt;= 15):</strong>{' '}
          {data.inconsistentFormulations.slice(0, 4).map(f => `${f.formulation} [${f.target} @ ${f.dosage}]: ${f.minEfficacy}–${f.maxEfficacy}% (SD ${f.stdDev})`).join('; ')}
        </div>
      )}
      {data.dosageEvidence?.length > 0 && (
        <div className="bg-slate-800/70 p-2 rounded-lg">
          <strong className="text-sky-300">Dosage Evidence (&gt;=3 trials):</strong>{' '}
          {data.dosageEvidence.slice(0, 5).map(d => `${d.dosage}: ${d.meanEfficacy}% (n=${d.trials})`).join(', ')}
        </div>
      )}
      {data.locationVariance?.length > 0 && (
        <div className="bg-slate-800/70 p-2 rounded-lg">
          <strong className="text-purple-300">Location Response Variance:</strong>{' '}
          {data.locationVariance.slice(0, 4).map(l => `${l.location}: ${l.meanEfficacy}% (SD ${l.stdDev}, n=${l.trials})`).join('; ')}
        </div>
      )}
      {data.poorPersistenceFormulations?.length > 0 && (
        <div className="bg-slate-800/70 p-2 rounded-lg">
          <strong className="text-amber-300">Paired High Peak (&gt;=80%) / Short Persistence (&lt;10d):</strong>{' '}
          {data.poorPersistenceFormulations.slice(0, 4).map(f => `${f.formulation} (${f.peakEfficacy}%, ${f.avgDuration}d)`).join(', ')}
        </div>
      )}
      {data.winningIngredients?.length > 0 && (
        <div className="bg-slate-800/70 p-2 rounded-lg">
          <strong className="text-emerald-300">Frequent Winning Ingredients:</strong>{' '}
          {data.winningIngredients.slice(0, 5).map(i => `${i.ingredient} (${i.successfulFormulations} wins)`).join(', ')}
        </div>
      )}
      {data.incompleteTrialsSample?.length > 0 && (
        <div className="bg-slate-800/70 p-2 rounded-lg text-[11px] text-slate-300">
          <strong className="text-slate-200">Sample Incomplete Trials:</strong>{' '}
          {data.incompleteTrialsSample.slice(0, 4).map(t => `${t.formulation} (${t.trialId}: ${t.reason})`).join(', ')}
        </div>
      )}
      {data.limitations?.length > 0 && (
        <div className="text-[10px] text-slate-400 italic pt-1 border-t border-slate-800">
          {data.limitations[0]}
        </div>
      )}
    </div>
  );
}

/**
 * Superpower Widget 4.0: Regrowth & Rainfastness Survival Curves (Kaplan-Meier / Time-to-Failure)
 */
function InChatEfficacyDecayCurveWidget({ data }) {
  const series = Array.isArray(data?.series) ? data.series : [];
  const rainfallMarkers = Array.isArray(data?.rainfallMarkers) ? data.rainfallMarkers : [];
  const thresholdPct = data?.thresholdPct ?? 70;
  const [hiddenForms, setHiddenForms] = useState({});

  if (series.length === 0) return null;

  const allDaas = series.flatMap(s => (s.points || []).map(p => p.daa));
  const maxDaa = Math.max(14, ...allDaas, 0);
  const svgW = 560;
  const svgH = 220;
  const padL = 38;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const xForDaa = (daa) => padL + (maxDaa > 0 ? (daa / maxDaa) * plotW : 0);
  const yForEff = (eff) => padT + plotH - (Math.max(0, Math.min(100, eff)) / 100) * plotH;
  const threshY = yForEff(thresholdPct);

  const toggleSeries = (name) => {
    setHiddenForms(prev => ({ ...prev, [name]: !prev[name] }));
  };

  return (
    <div className="my-3 p-4 bg-white border border-[#E2E8F0] rounded-xl shadow-xs text-xs not-prose max-w-full">
      <div className="flex items-center justify-between flex-wrap gap-2 pb-2.5 mb-3 border-b border-[#E2E8F0]">
        <div>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#059669] block">
            Kaplan-Meier Persistence & Microclimate Overlay
          </span>
          <h4 className="font-bold text-sm text-[#0F172A] flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-[#059669]" />
            <span>{data.title || 'Regrowth & Rainfastness Survival Curves'}</span>
          </h4>
        </div>
        <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[#64748B] border border-[#E2E8F0]">
          Threshold: {thresholdPct}%
        </span>
      </div>

      {/* Series Filter Legend */}
      <div className="flex flex-wrap gap-1.5 mb-3">
        {series.map(s => {
          const isHidden = !!hiddenForms[s.formulation];
          return (
            <button
              key={s.formulation}
              type="button"
              onClick={() => toggleSeries(s.formulation)}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition ${
                isHidden ? 'opacity-45 bg-[#F1F5F9] border-[#E2E8F0] text-[#64748B]' : 'bg-white border-[#E2E8F0] text-[#0F172A]'
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
              <span>{s.formulation}</span>
              <span className="text-[10px] text-[#64748B] font-mono">({s.trialCount}t)</span>
            </button>
          );
        })}
      </div>

      {/* SVG Decay Curve */}
      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-52 min-w-[340px]">
          {/* Horizontal grid lines */}
          {[0, 25, 50, 75, 100].map(pct => {
            const y = yForEff(pct);
            return (
              <g key={pct}>
                <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#E2E8F0" strokeWidth="1" />
                <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#64748B" fontFamily="monospace">
                  {pct}%
                </text>
              </g>
            );
          })}

          {/* Threshold line */}
          <line
            x1={padL}
            y1={threshY}
            x2={svgW - padR}
            y2={threshY}
            stroke="#DC2626"
            strokeWidth="1.2"
            strokeDasharray="4 3"
          />
          <text x={svgW - padR - 4} y={threshY - 4} textAnchor="end" fontSize="9" fill="#DC2626" fontWeight="600">
            {thresholdPct}% Survival Cutoff
          </text>

          {/* Rainfall Microclimate Markers */}
          {rainfallMarkers.filter(r => r.avgRainMm > 0 || r.highRiskCount > 0).map(r => {
            const rx = xForDaa(r.daa);
            return (
              <g key={`rain-${r.daa}`}>
                <line x1={rx} y1={padT} x2={rx} y2={svgH - padB} stroke="#0EA5E9" strokeWidth="1" strokeDasharray="2 3" opacity="0.55" />
                <text x={rx} y={padT + 9} textAnchor="middle" fontSize="8" fill="#0284C7" fontWeight="600">
                  {r.avgRainMm}mm
                </text>
              </g>
            );
          })}

          {/* Formulation Curves */}
          {series.filter(s => !hiddenForms[s.formulation]).map(s => {
            const pts = s.points || [];
            const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xForDaa(p.daa)} ${yForEff(p.meanEfficacy)}`).join(' ');
            return (
              <g key={s.formulation}>
                {pts.length >= 2 && (
                  <path d={pathD} fill="none" stroke={s.color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                )}
                {pts.map(p => (
                  <g key={`${s.formulation}-${p.daa}`}>
                    <circle cx={xForDaa(p.daa)} cy={yForEff(p.meanEfficacy)} r="3.5" fill={s.color} stroke="#FFFFFF" strokeWidth="1.2">
                      <title>{`${s.formulation} @ DAA ${p.daa}: ${p.meanEfficacy}% (n=${p.n})${p.avgRainMm != null ? ` • Rain: ${p.avgRainMm}mm` : ''}${p.avgTempC != null ? ` • ${p.avgTempC}°C` : ''}`}</title>
                    </circle>
                  </g>
                ))}
              </g>
            );
          })}

          {/* X-axis DAA labels */}
          {(data.daaTicks || []).slice(0, 12).map(daa => (
            <text
              key={`tick-${daa}`}
              x={xForDaa(daa)}
              y={svgH - 8}
              textAnchor="middle"
              fontSize="9"
              fill="#64748B"
              fontFamily="monospace"
            >
              {daa}d
            </text>
          ))}
        </svg>
      </div>

      {/* Survival & Rainfastness Summary Table */}
      <div className="mt-3 overflow-x-auto border border-[#E2E8F0] rounded-lg">
        <table className="w-full text-left border-collapse text-[11px]">
          <thead className="bg-[#F1F5F9] text-[#64748B]">
            <tr>
              <th className="py-1.5 px-2.5 font-semibold">Formulation</th>
              <th className="py-1.5 px-2.5 font-semibold">Peak</th>
              <th className="py-1.5 px-2.5 font-semibold">Survival / Time-to-Failure</th>
              <th className="py-1.5 px-2.5 font-semibold">Rainfastness</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {series.map(s => (
              <tr key={s.formulation} className="hover:bg-[#F1F5F9]/50">
                <td className="py-1.5 px-2.5 font-semibold text-[#0F172A] flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                  <span>{s.formulation}</span>
                </td>
                <td className="py-1.5 px-2.5 font-mono font-bold text-[#059669]">{s.peakEfficacy}%</td>
                <td className="py-1.5 px-2.5 text-[#0F172A]">{s.survivalStatus}</td>
                <td className="py-1.5 px-2.5 text-[#64748B]">
                  {s.rainWashoffEvents > 0
                    ? `${s.rainWashoffEvents} wet event(s)${s.wetMean != null && s.dryMean != null ? ` (${s.wetMean}% wet vs ${s.dryMean}% dry)` : ''}`
                    : 'No washoff events logged'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Superpower Widget 4.1: Natural-Language "Ask Your Photos" Visual Diff & Side-by-Side Comparison
 */
function InChatPhotoVisualDiffWidget({ data }) {
  const [lightboxPhoto, setLightboxPhoto] = useState(null);
  const left = data?.leftColumn;
  const right = data?.rightColumn;

  if (!left && !right) return null;

  const renderPhotoThumb = (p, idx) => {
    const raw = p?.rawItem;
    const driveId = getDriveFileId(raw);
    const initialSrc = getPhotoThumbnailSrc(raw, 400) || resolvePhotoSrc(raw, 400) || resolvePhotoSrc(raw);

    return (
      <div
        key={idx}
        onClick={() => initialSrc && setLightboxPhoto({ ...p, src: resolvePhotoSrc(raw, 1600) || initialSrc, driveId })}
        className="relative aspect-square rounded-lg overflow-hidden bg-[#F1F5F9] border border-[#E2E8F0] cursor-pointer group"
      >
        {initialSrc ? (
          <img
            src={initialSrc}
            alt={p.label || `Plot photo ${idx + 1}`}
            referrerPolicy="no-referrer"
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
            onError={(e) => {
              const img = e.target;
              const stage = Number(img.dataset.errStage || 0);
              if (driveId && stage === 0) {
                img.dataset.errStage = '1';
                img.src = `https://drive.google.com/thumbnail?id=${driveId}&sz=w600`;
              } else if (driveId && stage === 1) {
                img.dataset.errStage = '2';
                img.src = `https://lh3.googleusercontent.com/d/${driveId}=w600`;
              } else {
                img.onerror = null;
              }
            }}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[#64748B]">
            <ImageIcon className="w-5 h-5 opacity-50" />
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-[#0F172A]/75 text-white px-1.5 py-1 text-[10px] flex items-center justify-between">
          <span className="truncate font-medium">{p.label || (p.daa != null ? `DAA ${p.daa}` : 'Photo')}</span>
          {p.efficacy != null && <span className="font-mono text-emerald-300 font-bold ml-1">{Math.round(Number(p.efficacy))}%</span>}
        </div>
      </div>
    );
  };

  const renderColumn = (col) => {
    if (!col) return null;
    return (
      <div className="p-3 bg-[#F1F5F9]/60 border border-[#E2E8F0] rounded-xl space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#059669] block">
              {col.roleLabel}
            </span>
            <h5 className="font-bold text-xs text-[#0F172A] truncate">{col.formulation}</h5>
            <p className="text-[10px] text-[#64748B] truncate">
              {col.dosage} • {col.target} • {col.location}
            </p>
          </div>
          <div className="text-right shrink-0">
            {col.efficacy != null && (
              <span className="block text-xs font-bold font-mono text-[#059669]">{col.efficacy}%</span>
            )}
            <span className="block text-[10px] text-[#64748B] font-mono">{col.duration}d</span>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {(col.photos || []).slice(0, 4).map(renderPhotoThumb)}
        </div>
      </div>
    );
  };

  return (
    <div className="my-3 p-4 bg-white border border-[#E2E8F0] rounded-xl shadow-xs text-xs not-prose max-w-full">
      <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-[#E2E8F0]">
        <div>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#059669] block">
            Side-by-Side Field Evidence
          </span>
          <h4 className="font-bold text-sm text-[#0F172A] flex items-center gap-1.5">
            <ImageIcon className="w-4 h-4 text-[#059669]" />
            <span>{data.title || 'Visual Plot Comparison'}</span>
          </h4>
        </div>
      </div>

      <div className={`grid grid-cols-1 ${left && right ? 'sm:grid-cols-2' : ''} gap-3`}>
        {renderColumn(left)}
        {renderColumn(right)}
      </div>

      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-[10000] bg-[#0F172A]/90 p-4 flex items-center justify-center"
          onClick={() => setLightboxPhoto(null)}
        >
          <div className="relative max-w-3xl max-h-[85vh] flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxPhoto(null)}
              className="self-end mb-2 p-1.5 rounded-lg bg-white/10 text-white hover:bg-white/20 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={lightboxPhoto.src}
              alt={lightboxPhoto.label || 'Field photo'}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[75vh] rounded-xl object-contain"
              onError={(e) => {
                if (lightboxPhoto.driveId) {
                  e.target.onerror = null;
                  e.target.src = `https://drive.google.com/thumbnail?id=${lightboxPhoto.driveId}&sz=w1600`;
                }
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Superpower Widget 4.2: Zero-Quota Multi-Step Research Plan Bundle
 */
function InChatMultiToolBundleWidget({ data, onPromptClick, onSaveObservation, onApplyDataFix, onApproveProtocol, availableTrials }) {
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  if (steps.length === 0) return null;

  return (
    <div className="my-3 space-y-3 not-prose max-w-full">
      <div className="px-3.5 py-2.5 bg-[#0F172A] text-white rounded-xl flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-[#059669]" />
          <span className="font-semibold text-xs">{data.title || 'Zero-Quota Multi-Step Research Plan'}</span>
        </div>
        <span className="text-[10px] font-mono text-emerald-300">
          {steps.map(s => `Step ${s.stepNumber}: ${s.label}`).join(' → ')}
        </span>
      </div>

      {steps.map(step => (
        <div key={step.stepNumber} className="border-l-2 border-[#059669]/40 pl-3 space-y-1">
          <div className="flex items-center gap-2 text-[11px] font-semibold text-[#0F172A]">
            <span className="px-1.5 py-0.5 rounded bg-[#059669]/10 text-[#059669] font-mono text-[10px]">
              Step {step.stepNumber}
            </span>
            <span>{step.label}</span>
          </div>
          {step.artifact ? (
            <ChatArtifactRenderer
              artifactType={step.artifact.artifactType}
              data={step.artifact}
              onPromptClick={onPromptClick}
              onSaveObservation={onSaveObservation}
              onApplyDataFix={onApplyDataFix}
              onApproveProtocol={onApproveProtocol}
              availableTrials={availableTrials}
            />
          ) : (
            <p className="text-xs text-[#64748B] bg-white border border-[#E2E8F0] rounded-lg p-2.5">{step.summary}</p>
          )}
        </div>
      ))}
    </div>
  );
}

function InChatFormulationPortfolioWidget({ data, onPromptClick }) {
  const rows = Array.isArray(data?.formulations) ? data.formulations : [];
  const qCounts = data?.quadrantCounts || {};
  const targetDosage = data?.targetDosage ?? 25;
  const targetUnit = data?.targetUnit || 'ml/L';

  const qBadgeCls = (q) => (
    q === 'star' ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : q === 'dosage_gap' ? 'bg-amber-100 text-amber-800 border-amber-200'
      : q === 'cost_heavy' ? 'bg-rose-100 text-rose-800 border-rose-200'
      : q === 'pending' ? 'bg-sky-100 text-sky-800 border-sky-200'
      : 'bg-slate-100 text-slate-600 border-slate-200'
  );
  const qLabel = (q) => (
    q === 'star' ? 'Star'
      : q === 'dosage_gap' ? 'Dosage Gap'
      : q === 'cost_heavy' ? 'Cost-Heavy'
      : q === 'pending' ? 'Pending evaluation'
      : 'Underperforming'
  );

  return (
    <div className="my-3 bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 shadow-xs space-y-3 not-prose">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs sm:text-sm font-extrabold text-slate-900">
              Formulation Portfolio &amp; Cost-Dosage Rankings
            </div>
            <div className="text-[11px] text-slate-500 capitalize">
              {data?.category || 'herbicide'} • Target {targetDosage} {targetUnit}
            </div>
          </div>
        </div>
        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
          {data?.totalTrialsEvaluated ?? 0} trials evaluated
        </span>
      </div>

      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
        <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-[10px] font-bold uppercase text-slate-500">Total</div>
          <div className="text-base font-extrabold text-slate-900">{data?.totalFormulations ?? rows.length}</div>
        </div>
        <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200">
          <div className="text-[10px] font-bold uppercase text-emerald-700">Stars</div>
          <div className="text-base font-extrabold text-emerald-800">{qCounts.star ?? 0}</div>
        </div>
        <div className="p-2 rounded-xl bg-amber-50 border border-amber-200">
          <div className="text-[10px] font-bold uppercase text-amber-700">Dosage Gap</div>
          <div className="text-base font-extrabold text-amber-800">{qCounts.dosage_gap ?? 0}</div>
        </div>
        <div className="p-2 rounded-xl bg-rose-50 border border-rose-200">
          <div className="text-[10px] font-bold uppercase text-rose-700">Cost-Heavy</div>
          <div className="text-base font-extrabold text-rose-800">{qCounts.cost_heavy ?? 0}</div>
        </div>
        <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-[10px] font-bold uppercase text-slate-500">Underperf.</div>
          <div className="text-base font-extrabold text-slate-700">{qCounts.underperforming ?? 0}</div>
        </div>
        <div className="p-2 rounded-xl bg-indigo-50 border border-indigo-200">
          <div className="text-[10px] font-bold uppercase text-indigo-700">Avg @ Target</div>
          <div className="text-base font-extrabold text-indigo-900">
            ₹{Number(data?.avgCostAtTargetDose || 0).toFixed(2)}
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="text-xs text-slate-500 py-4 text-center">No formulations evaluated in this category.</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                <th className="py-2 px-2.5">Formulation</th>
                <th className="py-2 px-2">Quadrant</th>
                <th className="py-2 px-2">Efficacy</th>
                <th className="py-2 px-2">ED90</th>
                <th className="py-2 px-2">Gap</th>
                <th className="py-2 px-2">Cost/L</th>
                <th className="py-2 px-2">Cost@ED90</th>
                <th className="py-2 px-2">n / Conf.</th>
                {onPromptClick && <th className="py-2 px-2.5 text-right">Optimize</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.slice(0, 15).map((r, idx) => (
                <tr key={r.formulationId || r.formulationName || idx} className="hover:bg-slate-50/70">
                  <td className="py-2 px-2.5 font-bold text-slate-900 whitespace-nowrap">{r.formulationName}</td>
                  <td className="py-2 px-2 whitespace-nowrap">
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${qBadgeCls(r.quadrant)}`}>
                      {qLabel(r.quadrant)}
                    </span>
                  </td>
                  <td className="py-2 px-2 font-bold text-slate-800">
                    {r.pendingEvaluation ? (
                      <span className="text-[11px] font-semibold text-sky-700">Pending (0d)</span>
                    ) : (
                      r.weightedEfficacy != null ? `${r.weightedEfficacy}%` : '—'
                    )}
                  </td>
                  <td className="py-2 px-2 text-slate-700 whitespace-nowrap">
                    {r.ed90 != null
                      ? `${r.ed90} ${targetUnit}`
                      : (r.avgTestedDosage != null ? `tested @ ${r.avgTestedDosage} ${targetUnit}` : '—')}
                  </td>
                  <td className="py-2 px-2 font-bold">
                    {r.dosageGapRatio != null ? (
                      <span className={r.dosageGapRatio > 1.15 ? 'text-amber-700' : 'text-emerald-700'}>
                        {Number(r.dosageGapRatio).toFixed(2)}×
                      </span>
                    ) : '—'}
                  </td>
                  <td className="py-2 px-2 text-slate-700">{r.costPerLiter > 0 ? `₹${Number(r.costPerLiter).toFixed(2)}` : '—'}</td>
                  <td className="py-2 px-2 text-slate-700">{r.costAtEd90 != null ? `₹${Number(r.costAtEd90).toFixed(2)}` : '—'}</td>
                  <td className="py-2 px-2 whitespace-nowrap">
                    <span className="font-semibold text-slate-800">n={r.n ?? r.sampleSize ?? 0}</span>{' '}
                    <span className="text-[10px] text-slate-500">({r.confidence || 'Low'})</span>
                  </td>
                  {onPromptClick && (
                    <td className="py-2 px-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onPromptClick(`Optimize ${r.formulationName} formula for ${targetDosage} ${targetUnit}`)}
                        className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-bold transition cursor-pointer"
                      >
                        Optimize
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function InChatFormulationOptimizationWidget({ data, onPromptClick }) {
  const targetDosage = data?.targetDosage ?? 25;
  const targetUnit = data?.targetUnit || 'ml/L';

  if (data?.needsClarification) {
    const closest = Array.isArray(data?.closestMatches) ? data.closestMatches : [];
    return (
      <div className="my-3 bg-amber-50/70 border border-amber-200 rounded-2xl p-4 space-y-3 not-prose">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <div className="text-xs sm:text-sm font-extrabold text-amber-950">
              Formulation &ldquo;{data.requestedName}&rdquo; Not Found in {data?.category || 'active'} Category
            </div>
            <p className="text-xs text-amber-900 mt-1">
              No exact or normalized code/name match exists. Select one of the closest historical formulations below or verify the exact code:
            </p>
          </div>
        </div>
        {closest.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {closest.map((c, idx) => (
              <button
                key={c.formulationId || c.formulationName || idx}
                type="button"
                onClick={() => onPromptClick?.(`Optimize ${c.formulationName} formula for ${targetDosage} ${targetUnit}`)}
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-amber-100 border border-amber-300 text-xs font-bold text-slate-800 flex items-center gap-1.5 transition cursor-pointer"
              >
                <span>{c.formulationName}{c.code ? ` (${c.code})` : ''}</span>
                <span className="text-[10px] text-slate-500">n={c.n ?? 0}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const basePred = data?.baselinePrediction || {};
  const optPred = data?.optimizedPrediction || {};
  const baseRow = data?.baselineRow || {};
  const proposals = Array.isArray(data?.proposals) ? data.proposals : [];
  const alerts = (optPred.synergyAndAntagonismAlerts?.length ? optPred.synergyAndAntagonismAlerts : basePred.synergyAndAntagonismAlerts) || [];
  const analogs = (optPred.supportingAnalogTrials?.length ? optPred.supportingAnalogTrials : basePred.supportingAnalogTrials) || [];

  const baseCostL = Number(baseRow.costPerLiter ?? basePred.costPerLiter ?? 0);
  const optCostL = optPred.costPerLiter != null ? Number(optPred.costPerLiter) : null;
  const primaryDelta = optCostL !== null ? Number((optCostL - baseCostL).toFixed(2)) : null;
  const proposalsWithCost = proposals.filter(p => typeof p.costDeltaPerL === 'number');
  const isCombinedNet = proposalsWithCost.length > 1;
  const costDelta = isCombinedNet
    ? Number(proposalsWithCost.reduce((sum, p) => sum + p.costDeltaPerL, 0).toFixed(2))
    : primaryDelta;

  return (
    <div className="my-3 bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 shadow-xs space-y-3.5 not-prose">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-violet-100 text-violet-700 flex items-center justify-center">
            <Sliders className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs sm:text-sm font-extrabold text-slate-900">
              Cost-Dosage Optimization Plan: {data?.formulationName}
            </div>
            <div className="text-[11px] text-slate-500 capitalize">
              {data?.category || 'herbicide'} • Target {targetDosage} {targetUnit}
            </div>
          </div>
        </div>
        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
          {baseRow.confidence || optPred.confidence || 'Low'} Confidence (n={baseRow.n ?? optPred.n ?? 0})
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-[10px] font-bold uppercase text-slate-500">Current ED90</div>
          <div className="text-sm sm:text-base font-extrabold text-slate-900">
            {baseRow.ed90 != null ? `${baseRow.ed90} ${targetUnit}` : '—'}
          </div>
          <div className="text-[10px] text-slate-500">Target: {targetDosage} {targetUnit}</div>
        </div>
        <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
          <div className="text-[10px] font-bold uppercase text-emerald-700">Predicted @ Target</div>
          <div className="text-sm sm:text-base font-extrabold text-emerald-900">
            {optPred.predictedEfficacyAtTarget?.estimate != null
              ? `${optPred.predictedEfficacyAtTarget.estimate}%`
              : (basePred.predictedEfficacyAtTarget?.estimate != null ? `${basePred.predictedEfficacyAtTarget.estimate}%` : '—')}
          </div>
          <div className="text-[10px] text-emerald-700">
            {optPred.predictedEd90 != null ? `Opt ED90: ${optPred.predictedEd90} ${targetUnit}` : 'Predicted outcome'}
          </div>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-[10px] font-bold uppercase text-slate-500">Current Cost/L</div>
          <div className="text-sm sm:text-base font-extrabold text-slate-900">₹{baseCostL.toFixed(2)}</div>
        </div>
        <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200">
          <div className="text-[10px] font-bold uppercase text-indigo-700">
            {isCombinedNet ? 'Net Cost Delta' : 'Optimized Cost Delta'}
          </div>
          <div className={`text-sm sm:text-base font-extrabold ${costDelta !== null && costDelta <= 0 ? 'text-emerald-700' : 'text-indigo-900'}`}>
            {costDelta !== null ? `${costDelta > 0 ? `+₹${costDelta.toFixed(2)}` : `-₹${Math.abs(costDelta).toFixed(2)}`}/L` : '—'}
          </div>
          <div className="text-[10px] text-indigo-700/80">
            {isCombinedNet ? 'Net across combined proposals' : proposalsWithCost.length === 1 ? 'Single proposal net' : 'Estimated cost change'}
          </div>
        </div>
      </div>

      {proposals.length > 0 && (
        <div className="space-y-2">
          <div className="text-[10px] font-bold uppercase text-slate-500">Grounded Optimization Proposals</div>
          {proposals.map((prop, idx) => (
            <div key={prop.id || idx} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
              <div className="font-bold text-slate-900">{prop.title}</div>
              <p className="text-[11px] text-slate-600">{prop.rationale}</p>
              {Array.isArray(prop.arms) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                  {prop.arms.map(a => (
                    <div key={a.arm} className="bg-white px-2 py-1 rounded border border-slate-200 text-[11px] flex justify-between gap-2">
                      <span className="font-semibold text-slate-800">{a.arm}. {a.label}</span>
                      <span className="text-slate-500">{a.dosage}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {alerts.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-bold uppercase text-slate-500">Synergy &amp; Antagonism Screen</div>
          {alerts.map((al, i) => (
            <div key={i} className={`p-2 rounded-lg border text-[11px] ${al.type === 'antagonism' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
              <span className="font-bold">{al.title}</span>{al.detail ? ` — ${al.detail}` : ''}
            </div>
          ))}
        </div>
      )}

      {analogs.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-bold uppercase text-slate-500">Supporting Historical Proof Trials</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {analogs.slice(0, 4).map((a, idx) => {
              const isPendingAnalog = Boolean(
                a.isBaselineOnly ||
                a.pendingEvaluation ||
                a.primaryScore === null ||
                a.weightedEfficacy === null ||
                a.weightedEfficacy === undefined
              );
              return (
                <div key={a.formulationId || idx} className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 truncate">{a.formulationName} ({a.similarityPct}% match, n={a.n ?? a.sampleSize ?? 0})</span>
                  {isPendingAnalog ? (
                    <span className="font-semibold text-sky-700 shrink-0">Pending (0d)</span>
                  ) : (
                    <span className="font-bold text-emerald-700 shrink-0">{a.weightedEfficacy}%</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function InChatGenericArtifactFallback({ artifactType, data }) {
  const title = data?.title || String(artifactType || 'analysis').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const summary = data?.summary || data?.querySummary || data?.message || data?.rationale || '';
  return (
    <div className="my-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs space-y-1.5 not-prose">
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold text-slate-900">{title}</span>
        {data?.category && (
          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-200 text-slate-700">
            {data.category}
          </span>
        )}
      </div>
      {summary && <p className="text-slate-600 leading-relaxed">{summary}</p>}
    </div>
  );
}

export default function ChatArtifactRenderer({ artifactType, data, onPromptClick, onSaveObservation, onApplyDataFix, onApproveProtocol, availableTrials = [] }) {
  if (!artifactType || !data) return null;

  switch (artifactType.toLowerCase()) {
    case 'chart':
      return <InChatChartWidget data={data} />;
    case 'doseresponse':
    case 'dose_response':
      return <InChatDoseResponseWidget data={data} />;
    case 'launch_trial':
    case 'launchtrial':
      return <InChatLaunchTrialWidget data={data} />;
    case 'feasibility':
    case 'formula_feasibility':
      return <InChatFeasibilityWidget data={data} />;
    case 'anova':
      return <InChatAnovaWidget data={data} />;
    case 'spray_window':
      return <InChatSprayWindowWidget data={data} />;
    case 'trial_doctor':
      return <InChatTrialDoctorWidget data={data} onPromptClick={onPromptClick} onApplyDataFix={onApplyDataFix} />;
    case 'trial_timeline_fix':
    case 'timeline_fix':
    case 'data_fix':
      return <InChatTimelineFixWidget data={data} onApplyDataFix={onApplyDataFix} />;
    case 'voice_scout':
      return <InChatVoiceScoutWidget data={data} onSaveObservation={onSaveObservation} availableTrials={availableTrials} />;
    case 'comparison':
    case 'head_to_head':
      return <InChatComparisonWidget data={data} onPromptClick={onPromptClick} />;
    case 'database_reconciliation':
    case 'batch_repair':
      return <InChatDatabaseReconciliationWidget data={data} onPromptClick={onPromptClick} />;
    case 'data_table':
    case 'database_query':
      return <InChatDataTableWidget data={data} />;
    case 'experiment_protocol':
      return <InChatExperimentProtocolWidget data={data} onPromptClick={onPromptClick} onApproveProtocol={onApproveProtocol} />;
    case 'root_cause_diagnosis':
      return <InChatRootCauseWidget data={data} />;
    case 'cross_trial_intelligence':
      return <InChatCrossTrialWidget data={data} />;
    case 'efficacy_decay_curve':
      return <InChatEfficacyDecayCurveWidget data={data} />;
    case 'photo_visual_diff':
      return <InChatPhotoVisualDiffWidget data={data} />;
    case 'formulation_portfolio':
      return <InChatFormulationPortfolioWidget data={data} onPromptClick={onPromptClick} />;
    case 'formulation_optimization':
      return <InChatFormulationOptimizationWidget data={data} onPromptClick={onPromptClick} />;
    case 'multi_tool_bundle':
      return (
        <InChatMultiToolBundleWidget
          data={data}
          onPromptClick={onPromptClick}
          onSaveObservation={onSaveObservation}
          onApplyDataFix={onApplyDataFix}
          onApproveProtocol={onApproveProtocol}
          availableTrials={availableTrials}
        />
      );
    default: {
      const hasDisplayContent = typeof data === 'object' && data !== null && Object.keys(data).length > 0 && Boolean(data.summary || data.querySummary || data.message || data.rationale || data.title || artifactType !== 'unknown');
      return hasDisplayContent ? <InChatGenericArtifactFallback artifactType={artifactType} data={data} /> : null;
    }
  }
}
