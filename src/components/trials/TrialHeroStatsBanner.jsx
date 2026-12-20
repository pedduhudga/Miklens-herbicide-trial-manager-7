import React from 'react';
import { Activity } from 'lucide-react';

function TrialHeroStatsBanner({
  activeCategory,
  totalPlots = 0,
  tabCounts = {},
  avgEfficacy = 0,
  avgControlDays = 0,
  performanceCounts = {},
}) {
  const isGrowth = activeCategory === 'nutrition' || activeCategory === 'biostimulant';

  return (
    <>
      {/* Compact Mobile Field Stats Strip */}
      <div className="sm:hidden px-3.5 py-1.5 flex items-center justify-between border-b border-slate-200/60 bg-white/60 backdrop-blur-xs text-[11px] text-slate-600">
        <div className="flex items-center gap-1.5 truncate">
          <span className="font-bold text-slate-800">{totalPlots} Plots</span>
          <span>•</span>
          <span className="text-[#154734] font-semibold">{tabCounts.active || 0} active</span>
          <span>•</span>
          <span>{avgEfficacy > 0 ? `${avgEfficacy}% eff.` : 'Tracking'}</span>
        </div>
        <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full capitalize shrink-0">
          {activeCategory}
        </span>
      </div>

      {/* Desktop / Tablet Analytics Hero Banner */}
      <div className="hidden sm:block mx-4 mt-3 mb-2 relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-[#0e3525] p-5 text-white shadow-md border border-slate-700/60">
        <div className="absolute -right-10 -top-10 w-60 h-60 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute right-1/3 -bottom-10 w-44 h-44 bg-teal-500/10 rounded-full blur-2xl pointer-events-none" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                <Activity className="w-3 h-3" /> Field R&D Trial Intelligence
              </span>
              <span className="text-xs text-slate-400 capitalize">• {activeCategory} Diagnostics</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white flex items-center gap-2">
              Trial Field Plots
              <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-white/10 text-slate-200">
                {totalPlots} Plots
              </span>
            </h1>
            <p className="text-slate-300 text-xs mt-1 max-w-xl leading-relaxed">
              {activeCategory === 'nutrition'
                ? 'Crop nutrition diagnostics, vegetative vigor, Brix/chlorophyll dynamics, agronomic inputs, and yield tracking.'
                : activeCategory === 'biostimulant'
                ? 'Plant stress mitigation, root/canopy bio-enhancement, growth index tracking, and yield resilience.'
                : activeCategory === 'fungicide'
                ? 'Fungal disease incidence suppression, AUDPC tracking, protective barriers, and crop health scoring.'
                : activeCategory === 'pesticide'
                ? 'Insect pest knock-down, mortality efficacy, predator safety, and pest suppression tracking.'
                : 'Live agronomic monitoring, weed efficacy tracking, photo comparisons, and EPPO/EWRS residual lifecycles.'}
            </p>
          </div>

          {/* Quick KPI stats strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
            <div className="bg-white/5 backdrop-blur-xs rounded-xl p-2.5 border border-white/10 flex flex-col">
              <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wider">Active Plots</span>
              <span className="text-base sm:text-lg font-bold text-white mt-0.5">{tabCounts.active}</span>
              <span className="text-[10px] text-slate-400">In-progress live</span>
            </div>
            <div className="bg-emerald-500/10 backdrop-blur-xs rounded-xl p-2.5 border border-emerald-500/20 flex flex-col">
              <span className="text-[10px] font-medium text-emerald-300 uppercase tracking-wider flex items-center gap-1">
                {isGrowth ? '🌿 Mean Vigor' :
                 activeCategory === 'fungicide' ? '🛡️ Mean Control' :
                 activeCategory === 'pesticide' ? '⚡ Mean Mortality' : '⚡ Mean Efficacy'}
              </span>
              <span className="text-base sm:text-lg font-bold text-emerald-400 mt-0.5">
                {avgEfficacy > 0 ? (isGrowth ? `+${avgEfficacy}%` : `${avgEfficacy}%`) : '–'}
              </span>
              <span className="text-[10px] text-emerald-300/70">
                {isGrowth ? `${performanceCounts.highKill} high-vigor plots` :
                 activeCategory === 'fungicide' ? `${performanceCounts.highKill} high-control plots` :
                 `${performanceCounts.highKill} high-kill plots`}
              </span>
            </div>
            <div className="bg-amber-500/10 backdrop-blur-xs rounded-xl p-2.5 border border-amber-500/20 flex flex-col">
              <span className="text-[10px] font-medium text-amber-300 uppercase tracking-wider flex items-center gap-1">
                {isGrowth ? '📅 Crop Monitoring' :
                 activeCategory === 'fungicide' ? '🛡️ Protection Period' :
                 activeCategory === 'pesticide' ? '⏳ Knockdown Duration' : '⏳ Mean Residual'}
              </span>
              <span className="text-base sm:text-lg font-bold text-amber-400 mt-0.5">
                {avgControlDays > 0 ? `${avgControlDays}d` : '–'}
              </span>
              <span className="text-[10px] text-amber-300/70">
                {isGrowth ? `${performanceCounts.longControl} active monitoring (≥15d)` :
                 activeCategory === 'fungicide' ? `${performanceCounts.longControl} with ≥15d protection` :
                 activeCategory === 'pesticide' ? `${performanceCounts.longControl} with ≥15d suppression` :
                 `${performanceCounts.longControl} with ≥15d control`}
              </span>
            </div>
            <div className="bg-blue-500/10 backdrop-blur-xs rounded-xl p-2.5 border border-blue-500/20 flex flex-col">
              <span className="text-[10px] font-medium text-blue-300 uppercase tracking-wider flex items-center gap-1">
                📸 Photographed
              </span>
              <span className="text-base sm:text-lg font-bold text-blue-400 mt-0.5">
                {performanceCounts.hasPhotos}
              </span>
              <span className="text-[10px] text-blue-300/70">{tabCounts.finalized} finalized</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export default React.memo(TrialHeroStatsBanner);
