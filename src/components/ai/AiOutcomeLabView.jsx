import {
  Sliders, FlaskConical, Sparkles, ShieldAlert, Wrench, MessageSquare,
} from 'lucide-react';

export default function AiOutcomeLabView({
  config,
  categoryFormulations,
  simFormId,
  setSimFormId,
  simCustomForm,
  setSimCustomForm,
  simTarget,
  setSimTarget,
  uniqueTargets,
  simDosage,
  setSimDosage,
  simCrop,
  setSimCrop,
  simTemp,
  setSimTemp,
  simRain,
  setSimRain,
  isSimulating,
  handleRunSimulation,
  simResult,
  sendMessage,
  setActiveTab,
  navigate,
}) {
  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar pb-24 md:pb-6">
      <div className="max-w-5xl mx-auto space-y-6">

        {/* Lab Banner */}
        <div className="bg-white text-[#0F172A] p-5 rounded-xl shadow-xs border border-[#E2E8F0]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#059669]/10 text-[#059669] flex items-center justify-center shrink-0">
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#0F172A]">
                Agronomic Trial Outcome Simulator
              </h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                Predict field efficacy, control duration, and crop safety using chemical mode-of-action models and historical {config.name} trial benchmarks.
              </p>
            </div>
          </div>
        </div>

        {/* 2-Column Responsive Lab Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

          {/* Left Column: Experimental Setup Card (5 cols) */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl shadow-xs p-5 space-y-4">
            <h4 className="font-bold text-xs uppercase tracking-wider text-slate-700 pb-2 border-b border-slate-100 flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-indigo-600" /> Scenario Parameters
            </h4>

            {/* Formulation */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Formulation Candidate
              </label>
              <select
                value={simFormId}
                onChange={(e) => {
                  setSimFormId(e.target.value);
                  if (e.target.value !== 'custom') setSimCustomForm('');
                }}
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
              >
                <option value="">Select Formulation from Database...</option>
                {categoryFormulations.map(f => (
                  <option key={f.ID || f.id} value={f.ID || f.id}>
                    {f.Code ? `[${f.Code}] ` : ''}{f.Name}
                  </option>
                ))}
                <option value="custom">✏️ Enter Custom Formulation Recipe...</option>
              </select>
              {simFormId === 'custom' && (
                <input
                  type="text"
                  placeholder="e.g. Glyphosate 41% + Organosilicone 0.1%"
                  value={simCustomForm}
                  onChange={(e) => setSimCustomForm(e.target.value)}
                  className="w-full mt-2 text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-medium"
                />
              )}
            </div>

            {/* Target Problem */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Target {config.targetLabel || 'Weed / Pest / Disease'}
              </label>
              <input
                type="text"
                list="sim-target-list-tab"
                placeholder={`e.g. ${uniqueTargets[0] || 'Target flora'}`}
                value={simTarget}
                onChange={(e) => setSimTarget(e.target.value)}
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
              />
              <datalist id="sim-target-list-tab">
                {uniqueTargets.map((t, idx) => (
                  <option key={idx} value={t} />
                ))}
              </datalist>

              {/* Quick target tags */}
              <div className="flex flex-wrap gap-1 mt-2">
                {uniqueTargets.slice(0, 4).map((t, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSimTarget(t)}
                    className="text-[10px] px-2 py-0.5 rounded-md bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 transition cursor-pointer"
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            {/* Dosage & Crop */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Dosage Rate
                </label>
                <input
                  type="text"
                  value={simDosage}
                  onChange={(e) => setSimDosage(e.target.value)}
                  placeholder="2.5 ml/L"
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Host Crop
                </label>
                <input
                  type="text"
                  value={simCrop}
                  onChange={(e) => setSimCrop(e.target.value)}
                  placeholder="e.g. Soybean"
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            {/* Microclimate */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Temperature
                </label>
                <select
                  value={simTemp}
                  onChange={(e) => setSimTemp(e.target.value)}
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="20°C">20°C (Mild)</option>
                  <option value="28°C">28°C (Optimal)</option>
                  <option value="35°C">35°C (High Heat)</option>
                  <option value="40°C">40°C (Extreme)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Rain Window
                </label>
                <select
                  value={simRain}
                  onChange={(e) => setSimRain(e.target.value)}
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="No Rain (Dry 24h)">Dry (24h+)</option>
                  <option value="Rain in 2h (<5mm)">Rain in 2h</option>
                  <option value="Heavy Rain (>20mm)">Heavy Rain</option>
                </select>
              </div>
            </div>

            {/* Run Simulation CTA */}
            <button
              type="button"
              onClick={handleRunSimulation}
              disabled={isSimulating}
              className="w-full py-3 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white font-bold text-xs rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
            >
              {isSimulating ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Simulating Agronomic Model...</span>
                </>
              ) : (
                <>
                  <Sliders className="w-4 h-4" />
                  <span>Run AI Agronomic Simulation</span>
                </>
              )}
            </button>
          </div>

          {/* Right Column: Telemetry & Results (7 cols) */}
          <div className="lg:col-span-7 space-y-4">
            {simResult ? (
              <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-5 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                      Simulation Verified
                    </span>
                    <h4 className="font-bold text-sm text-slate-900 mt-1">
                      {simResult.formulationName} vs {simResult.target}
                    </h4>
                  </div>
                  <span className="text-[10px] text-slate-400 font-mono">
                    {simResult.simulatedAt}
                  </span>
                </div>

                {/* 5 KPI Metric Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 text-center">
                    <span className="text-[10px] font-bold uppercase text-emerald-800 block">Predicted Efficacy</span>
                    <span className="text-2xl font-black text-emerald-700">{simResult.predictedEfficacy}%</span>
                  </div>
                  <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3 text-center">
                    <span className="text-[10px] font-bold uppercase text-blue-800 block">Residual Duration</span>
                    <span className="text-2xl font-black text-blue-700">{simResult.residualDays}d</span>
                  </div>
                  <div className="bg-purple-50/70 border border-purple-200 rounded-xl p-3 text-center">
                    <span className="text-[10px] font-bold uppercase text-purple-800 block">Crop Safety</span>
                    <span className="text-2xl font-black text-purple-700">{simResult.cropSafetyScore}/10</span>
                  </div>
                  <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 text-center">
                    <span className="text-[10px] font-bold uppercase text-amber-800 block">Phytotoxicity Risk</span>
                    <span className="text-xs font-bold text-amber-900 block mt-1.5 uppercase">{simResult.phytotoxicityRisk}</span>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-center sm:col-span-2">
                    <span className="text-[10px] font-bold uppercase text-slate-700 block">Knockdown Speed</span>
                    <span className="text-xs font-bold text-slate-900 block mt-1.5">{simResult.knockdownSpeed}</span>
                  </div>
                </div>

                {/* Scientific Mode-of-Action Summary */}
                {simResult.scientificSummary && (
                  <div className="text-xs text-slate-700 bg-slate-50 p-3 rounded-xl border border-slate-200 leading-relaxed">
                    <span className="font-bold text-slate-900">Mode-of-Action Analysis: </span>
                    {simResult.scientificSummary}
                  </div>
                )}

                {/* Agronomic Risks & Recommendations */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {simResult.keyRiskFactors?.length > 0 && (
                    <div className="bg-amber-50/60 border border-amber-200 p-3 rounded-xl">
                      <span className="font-bold text-amber-900 flex items-center gap-1 mb-1">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-600" /> Agronomic Risks
                      </span>
                      <ul className="list-disc list-inside space-y-0.5 text-[11px] text-amber-800">
                        {simResult.keyRiskFactors.map((r, i) => <li key={i}>{r}</li>)}
                      </ul>
                    </div>
                  )}

                  {simResult.agronomicRecommendations?.length > 0 && (
                    <div className="bg-emerald-50/60 border border-emerald-200 p-3 rounded-xl">
                      <span className="font-bold text-emerald-900 flex items-center gap-1 mb-1">
                        <Sparkles className="w-3.5 h-3.5 text-emerald-600" /> Advice
                      </span>
                      <ul className="list-disc list-inside space-y-0.5 text-[11px] text-emerald-800">
                        {simResult.agronomicRecommendations.map((r, i) => <li key={i}>{r}</li>)}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Full-Database Evidence Coverage */}
                {simResult.evidenceSummary && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] bg-[#F1F5F9] px-3 py-2 rounded-lg border border-[#E2E8F0] text-[#0F172A]">
                    <span className="font-semibold text-[#059669]">Database Scanned:</span>
                    <span>{simResult.evidenceSummary.totalDatabaseTrials} trials &amp; {simResult.evidenceSummary.totalFormulationsScanned} formulations</span>
                    <span className="text-[#64748B]">•</span>
                    <span>{simResult.evidenceSummary.directTrials} direct ({simResult.formulationName} + {simResult.target})</span>
                    <span className="text-[#64748B]">•</span>
                    <span>{simResult.evidenceSummary.formulaTrials} formula total</span>
                    <span className="text-[#64748B]">•</span>
                    <span>Est. Cost: <strong>{simResult.evidenceSummary.costPerL}</strong></span>
                  </div>
                )}

                {/* Formula Improvement Suggestions */}
                {simResult.formulaImprovements?.length > 0 && (
                  <div className="bg-blue-50/60 border border-blue-200 p-3 rounded-xl">
                    <span className="font-bold text-xs text-blue-950 flex items-center gap-1.5 mb-1.5">
                      <Wrench className="w-3.5 h-3.5 text-blue-600" /> Product &amp; Formula Improvement Suggestions
                    </span>
                    <ul className="list-disc list-inside space-y-1 text-[11px] text-blue-900">
                      {simResult.formulaImprovements.map((imp, i) => <li key={i}>{imp}</li>)}
                    </ul>
                  </div>
                )}

                {/* New / Upgraded Formula Suggestions */}
                {simResult.newFormulaSuggestions?.length > 0 && (
                  <div className="space-y-2">
                    <span className="font-bold text-xs text-[#0F172A] flex items-center gap-1.5">
                      <FlaskConical className="w-3.5 h-3.5 text-[#059669]" /> Suggested New / Upgraded Formulas (From Your Winners &amp; Inventory)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {simResult.newFormulaSuggestions.map((nf, idx) => (
                        <div key={idx} className="p-3 bg-[#F1F5F9]/70 border border-[#E2E8F0] rounded-xl flex flex-col justify-between space-y-2">
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <h5 className="font-bold text-xs text-[#0F172A]">{nf.name}</h5>
                              <span className="text-[10px] font-mono font-bold text-[#059669] bg-[#059669]/10 px-1.5 py-0.5 rounded shrink-0">
                                {nf.predictedEfficacy}% • {nf.predictedDays}d
                              </span>
                            </div>
                            <p className="text-[11px] text-[#64748B] mt-1 leading-snug">{nf.rationale}</p>
                            {nf.ingredients?.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-1.5">
                                {nf.ingredients.map((ing, j) => (
                                  <span key={j} className="text-[10px] px-1.5 py-0.5 bg-white border border-[#E2E8F0] rounded text-[#0F172A]">
                                    {ing.name} ({ing.quantity}{ing.unit})
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center justify-between pt-1.5 border-t border-[#E2E8F0] text-[10px]">
                            <span className="text-[#64748B] font-mono">Est: {nf.estimatedCostPerL}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab('chat');
                                sendMessage(`Evaluate and refine the candidate recipe "${nf.name}" (${(nf.ingredients || []).map(x => `${x.name} ${x.quantity}${x.unit}`).join(' + ')}) for ${simResult.target}. Check Colby synergy, cost, and design an RCBD trial.`);
                              }}
                              className="font-semibold text-[#059669] hover:underline cursor-pointer"
                            >
                              Test in AI Chat →
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Top Historical Benchmarks on Target */}
                {simResult.topBenchmarks?.length > 0 && (
                  <div className="border border-[#E2E8F0] rounded-xl overflow-hidden">
                    <div className="px-3 py-2 bg-[#F1F5F9] border-b border-[#E2E8F0] text-[11px] font-bold text-[#0F172A]">
                      Top Historical Formulas on {simResult.target || config.name} (From Your Trials)
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead className="bg-white text-[#64748B] border-b border-[#E2E8F0]">
                          <tr>
                            <th className="py-1.5 px-2.5 font-semibold">Formulation</th>
                            <th className="py-1.5 px-2.5 font-semibold">Trials</th>
                            <th className="py-1.5 px-2.5 font-semibold">Avg / Peak</th>
                            <th className="py-1.5 px-2.5 font-semibold">Max Control</th>
                            <th className="py-1.5 px-2.5 font-semibold">Best Rate</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]">
                          {simResult.topBenchmarks.map((b, idx) => (
                            <tr key={idx} className="hover:bg-[#F1F5F9]/50">
                              <td className="py-1.5 px-2.5 font-semibold text-[#0F172A]">{b.formulation}</td>
                              <td className="py-1.5 px-2.5 font-mono text-[#64748B]">{b.trials}</td>
                              <td className="py-1.5 px-2.5 font-mono font-bold text-[#059669]">{b.avgEfficacy}% / {b.peakEfficacy}%</td>
                              <td className="py-1.5 px-2.5 font-mono text-[#0F172A]">{b.maxControlDays}d</td>
                              <td className="py-1.5 px-2.5 font-mono text-[#64748B]">{b.bestDosage}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => navigate('/trials', {
                        state: {
                          newTrialWithFormulation: {
                            formId: simResult.formulationId,
                            formName: simResult.formulationName,
                            target: simResult.target,
                            crop: simResult.crop,
                            dosage: simResult.dosage
                          }
                        }
                      })}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>🌿</span> Launch Microplot
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/large-scale-trials', {
                        state: {
                          newTrialWithFormulation: {
                            formId: simResult.formulationId,
                            formName: simResult.formulationName,
                            target: simResult.target,
                            crop: simResult.crop,
                            dosage: simResult.dosage
                          }
                        }
                      })}
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>🚜</span> Launch Field Study
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('chat');
                      sendMessage(`Based on the simulation for "${simResult.formulationName}" on "${simResult.target}" (predicted efficacy: ${simResult.predictedEfficacy}%, residual: ${simResult.residualDays} days), what adjuvants or application timing tweaks can elevate its performance even further?`);
                    }}
                    className="text-xs text-indigo-700 hover:text-indigo-900 font-bold underline flex items-center gap-1 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" /> Discuss in AI Chat
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-8 text-center flex flex-col items-center justify-center min-h-[360px]">
                <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3">
                  <Sliders className="w-7 h-7" />
                </div>
                <h4 className="font-bold text-slate-800 text-sm mb-1">
                  Simulator Ready
                </h4>
                <p className="text-xs text-slate-500 max-w-sm mb-4">
                  Configure a candidate recipe and environmental window on the left, then click "Run AI Agronomic Simulation" to generate instant efficacy and safety projections.
                </p>
              </div>
            )}
          </div>

        </div>

      </div>
    </div>
  );
}
