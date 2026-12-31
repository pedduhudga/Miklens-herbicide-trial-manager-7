import React from 'react';
import { Info, Plus, Shuffle, Trash2 } from 'lucide-react';
import Modal from '../Modal.jsx';

export default function ProjectRandomizeModal({
  isOpen,
  onClose,
  activeFormulations,
  activeProject,
  addTreatmentRow,
  allocationPreview,
  applyRandomization,
  blocksCount,
  config,
  customColumnOrder,
  customRowOrder = [],
  assignRowTreatment,
  moveRow,
  autoAssignRowsBalanced,
  deleteTreatmentRow,
  formatRowRanges,
  generateFactorialCombinations,
  getPotRowAssignments,
  handleAddPotField,
  handleMovePotField,
  handleRemovePotField,
  potCols,
  potRows,
  randomizeForm,
  setRandomizeForm,
  randomizeTreatments,
  renderLayoutPreview,
  rowsPerBlock,
  setIsDesignGuideOpen,
  updateTreatmentRow,
  INPUT,
  theme,
}) {
  if (!isOpen) return null;
  const isRandomizeModalOpen = isOpen;
  const setIsRandomizeModalOpen = (v) => { if (!v) onClose(); };
  return (
      <Modal isOpen={isRandomizeModalOpen} onClose={() => setIsRandomizeModalOpen(false)} title="Randomize & Generate Layout" maxWidth="max-w-4xl">
        <form onSubmit={applyRandomization} className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
          <div className={`${theme.bgLight} border ${theme.borderLight} rounded-lg p-3`}>
            <p className={`text-xs font-bold ${theme.text} uppercase`}>Target Project</p>
            <p className={`text-base font-bold text-${config.color.primary.split('-')[0]}-900`}>{activeProject?.Name}</p>
          </div>
          <p className="text-xs text-slate-500">Configure treatment rows to distribute across all blocks. You can map multiple rows to the same active formulation (e.g. testing different rates) and leave the formulation blank for untreated control treatments.</p>
          
        {/* Default Plot Info Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-3 bg-slate-50 p-4 rounded-xl border">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[10px] font-bold text-slate-500 uppercase">Trial Design Type</label>
              <button
                type="button"
                onClick={() => setIsDesignGuideOpen(true)}
                className="text-slate-400 hover:text-emerald-600 transition-colors flex items-center gap-0.5 text-[8px] font-bold"
                title="View Design Guide"
              >
                <Info className="w-2.5 h-2.5" /> Guide
              </button>
            </div>
            <select 
              value={randomizeForm.trialDesign} 
              onChange={e => setRandomizeForm(p => ({ ...p, trialDesign: e.target.value }))} 
              className={INPUT}
            >
              <optgroup label="🏠 Inhouse & Greenhouse Designs (Primary)">
                <option value="PotTrial">🌿 Pot Trial / Greenhouse Grid (Rows × Pots/Benches)</option>
                <option value="CRD">🧪 CRD — Completely Randomized (Growth Chamber / Pots / Lab)</option>
                <option value="RCBD">🪴 RCBD Pot / Bench Trial (Grouped by Bench)</option>
              </optgroup>
              <optgroup label="🌾 Commercial Field Designs (Secondary)">
                <option value="RCBD">RCBD Field Trial (Randomized Complete Block)</option>
                <option value="Split-Plot">Split-Plot (Main × Sub-factor)</option>
                <option value="Factorial">Factorial Multi-Factor</option>
                <option value="Lattice">Alpha-Lattice</option>
                <option value="Strip-Plot">Strip-Plot</option>
              </optgroup>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Replications (Blocks)</label>
              <select 
                value={randomizeForm.replications} 
                onChange={e => {
                  const val = e.target.value;
                  setRandomizeForm(p => ({ ...p, replications: val, potBlocks: val }));
                }}
                className={INPUT}
              >
                {[2, 3, 4, 5, 6, 7, 8].map(n => (
                  <option key={n} value={String(n)}>{n} Replications</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Investigator</label>
              <input 
                type="text" 
                placeholder="Investigator" 
                value={randomizeForm.investigatorName} 
                onChange={e => setRandomizeForm(p => ({ ...p, investigatorName: e.target.value }))} 
                className={INPUT} 
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Default Dosage</label>
              <input 
                type="text" 
                placeholder="e.g. 100 mL/ha" 
                value={randomizeForm.dosage} 
                onChange={e => setRandomizeForm(p => ({ ...p, dosage: e.target.value }))} 
                className={INPUT} 
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Target {config.targetLabel}</label>
              <input 
                type="text" 
                placeholder={`Target ${config.targetLabel}`} 
                value={randomizeForm.weedSpecies} 
                onChange={e => setRandomizeForm(p => ({ ...p, weedSpecies: e.target.value }))} 
                className={INPUT} 
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Start Date</label>
              <input 
                type="date" 
                value={randomizeForm.date} 
                onChange={e => setRandomizeForm(p => ({ ...p, date: e.target.value }))} 
                className={INPUT} 
              />
            </div>
          </div>

        {/* Pot Trial Layout Config */}
        {randomizeForm.trialDesign === 'PotTrial' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-emerald-50 p-4 rounded-xl border border-emerald-200">
            <div>
              <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-1">Greenhouse Rows</label>
              <input 
                type="number"
                min="1"
                max="100"
                value={randomizeForm.potRows}
                onChange={e => setRandomizeForm(p => ({ ...p, potRows: e.target.value }))}
                className={INPUT}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-1">Greenhouse Columns</label>
              <input 
                type="number"
                min="1"
                max="100"
                value={randomizeForm.potCols}
                onChange={e => setRandomizeForm(p => ({ ...p, potCols: e.target.value }))}
                className={INPUT}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-1">Layout Option</label>
              <select
                value={randomizeForm.potLayout}
                onChange={e => {
                  const layout = e.target.value;
                  setRandomizeForm(p => ({
                    ...p,
                    potLayout: layout,
                    ...(layout === 'rcbd-pot' ? {
                      potObsMode: 'column-wise',
                      replications: 'column',
                      potStripeDirection: 'Vertical Columns',
                      potBlocks: p.potBlocks || '3'
                    } : {})
                  }));
                }}
                className={INPUT}
              >
                <option value="stripe">Stripe Layout (Sequential)</option>
                <option value="randomized-row">Randomized Row Layout</option>
                <option value="balanced-pot">Balanced Pot Randomization</option>
                <option value="rcbd-pot">RCBD Pot Trial (Stripe Columns by Block)</option>
              </select>
            </div>
            {(randomizeForm.potLayout === 'stripe' || randomizeForm.potLayout === 'randomized-row' || randomizeForm.potLayout === 'rcbd-pot') && (
              <div>
                <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-1">Stripe Direction</label>
                <select
                  value={randomizeForm.potStripeDirection}
                  onChange={e => {
                    const dir = e.target.value;
                    const isHoriz = dir.toLowerCase().includes('horizontal');
                    setRandomizeForm(p => ({
                      ...p,
                      potStripeDirection: dir,
                      ...(p.potLayout === 'rcbd-pot' ? {
                        potObsMode: isHoriz ? 'row-wise' : 'column-wise',
                        replications: isHoriz ? 'row' : 'column'
                      } : {})
                    }));
                  }}
                  className={INPUT}
                >
                  <option value="Horizontal Rows">Horizontal Rows</option>
                  <option value="Vertical Columns">Vertical Columns</option>
                </select>
              </div>
            )}
            {randomizeForm.potLayout === 'rcbd-pot' && (
              <div>
                <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-1">Number of Blocks (Replications)</label>
                <input
                  type="number"
                  min="1"
                  max={parseInt(randomizeForm.potRows) === 1 ? randomizeForm.potCols : randomizeForm.potRows}
                  value={randomizeForm.potBlocks || '3'}
                  onChange={e => {
                    const val = e.target.value;
                    setRandomizeForm(p => ({ ...p, potBlocks: val, replications: val }));
                  }}
                  className={INPUT}
                />
                {((parseInt(randomizeForm.potRows) === 1)
                  ? (parseInt(randomizeForm.potCols) % (parseInt(randomizeForm.potBlocks) || 1) !== 0)
                  : (parseInt(randomizeForm.potRows) % (parseInt(randomizeForm.potBlocks) || 1) !== 0)) && (
                  <p className="text-[10px] text-red-600 mt-1 font-semibold">
                    ⚠️ {parseInt(randomizeForm.potRows) === 1 ? 'Columns' : 'Rows'} ({parseInt(randomizeForm.potRows) === 1 ? randomizeForm.potCols : randomizeForm.potRows}) must be a multiple of Blocks ({randomizeForm.potBlocks || 1})!
                  </p>
                )}
              </div>
            )}
            {randomizeForm.potLayout === 'rcbd-pot' && parseInt(randomizeForm.potRows) === 1 && (
              <div>
                <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-1">Treatment Placement</label>
                <select
                  value={randomizeForm.potAllocationMode || 'randomly'}
                  onChange={e => setRandomizeForm(p => ({ ...p, potAllocationMode: e.target.value }))}
                  className={INPUT}
                >
                  <option value="randomly">Randomly</option>
                  <option value="beside">Beside</option>
                </select>
              </div>
            )}
            {/* Preview moved outside */}
             <div>
              <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-1">Observation Mode</label>
              <select
                value={randomizeForm.potObsMode}
                onChange={e => {
                  const mode = e.target.value;
                  setRandomizeForm(p => ({ 
                    ...p, 
                    potObsMode: mode,
                    replications: mode === 'row-wise' ? 'row' : (mode === 'column-wise' ? 'column' : 'pot')
                  }));
                }}
                className={INPUT}
              >
                {randomizeForm.potLayout === 'rcbd-pot' ? (
                  <>
                    {String(randomizeForm.potStripeDirection).toLowerCase().includes('horizontal') ? (
                      <option value="row-wise">Treatment Row-Wise ({blocksCount * rowsPerBlock} Units - Recommended)</option>
                    ) : (
                      <option value="column-wise">Treatment Column-Wise ({blocksCount * potCols} Units - Recommended)</option>
                    )}
                    <option value="plant-wise">Plant-Wise ({potRows * potCols} Pots - Research Grade)</option>
                  </>
                ) : (
                  <>
                    <option value="row-wise">Row-Wise Data Entry</option>
                    <option value="plant-wise">Plant-Wise Data Entry</option>
                  </>
                )}
              </select>
              {randomizeForm.potLayout === 'rcbd-pot' && randomizeForm.potObsMode === 'column-wise' && (
                <p className="text-[9px] text-emerald-600 mt-1 font-semibold">ℹ️ Recommended: Simplifies observations into {blocksCount * potCols} units (Block × Treatment).</p>
              )}
            </div>
            <div>
              <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-1">Experimental Unit (Locked)</label>
              <input 
                type="text"
                readOnly
                value={randomizeForm.potObsMode === 'row-wise' ? 'Row' : (randomizeForm.potObsMode === 'column-wise' ? 'Treatment Column' : 'Pot')}
                className={`${INPUT} bg-slate-100 cursor-not-allowed font-semibold text-slate-700`}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-1">Pot Identifier Format</label>
              <select
                value={randomizeForm.potIdentifierFormat || 'row-col'}
                onChange={e => setRandomizeForm(p => ({ ...p, potIdentifierFormat: e.target.value }))}
                className={INPUT}
              >
                <option value="row-col">Row-Column Style (R1C1, R1C2...)</option>
                <option value="sequential">Sequential Style (P001, P002...)</option>
              </select>
            </div>
            {randomizeForm.potObsMode === 'row-wise' && (
              <div>
                <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-1">Row Aggregation Method</label>
                <select
                  value={randomizeForm.potDataMethod}
                  onChange={e => setRandomizeForm(p => ({ ...p, potDataMethod: e.target.value }))}
                  className={INPUT}
                >
                  <option value="total">Sum (Total) of Row Pots</option>
                  <option value="average">Mean (Average) of Row Pots</option>
                </select>
              </div>
            )}
          </div>
        )}

        {/* Factorial / Split-Plot combinations generator */}
        {(randomizeForm.trialDesign === 'Split-Plot' || randomizeForm.trialDesign === 'Factorial' || randomizeForm.trialDesign === 'Strip-Plot') && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-amber-50 p-4 rounded-xl border border-amber-200">
            <div>
              <label className="block text-[10px] font-bold text-amber-700 uppercase mb-1">Factor A Levels (comma-separated)</label>
              <input 
                type="text" 
                placeholder="e.g. Irrigated, Dry" 
                value={randomizeForm.mainFactorLevels} 
                onChange={e => setRandomizeForm(p => ({ ...p, mainFactorLevels: e.target.value }))} 
                className={INPUT} 
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-amber-700 uppercase mb-1">Factor B Levels (comma-separated)</label>
              <input 
                type="text" 
                placeholder="e.g. 0 N, 50 N, 100 N" 
                value={randomizeForm.subFactorLevels} 
                onChange={e => setRandomizeForm(p => ({ ...p, subFactorLevels: e.target.value }))} 
                className={INPUT} 
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={generateFactorialCombinations}
                className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold transition"
              >
                Generate Combinations
              </button>
            </div>
          </div>
        )}

        {/* Replication Warning Alert */}
        {randomizeForm.trialDesign === 'PotTrial' && randomizeForm.potObsMode === 'row-wise' && (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-3 text-xs flex items-start gap-2">
            <span className="font-bold text-base mt-0.5">⚠️</span>
            <div>
              <p className="font-bold">Row-Wise Mode Reduces Replications</p>
              <p>You have selected Row-Wise observation. This treats each entire Row as the experimental unit. The replication count is reduced to the number of rows ({randomizeForm.potRows || 9}) instead of the total number of pots ({parseInt(randomizeForm.potRows || 9) * parseInt(randomizeForm.potCols || 4)}). This reduces statistical resolution but simplifies field workload.</p>
            </div>
          </div>
        )}

        {/* Tabular Treatments Setup */}
        <div className="space-y-3 bg-white p-3.5 rounded-xl border border-slate-200">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2">
              <label className="block text-sm font-bold text-slate-800">Treatments Setup</label>
              <span className="text-[11px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full font-bold">
                {randomizeTreatments.length} {randomizeTreatments.length === 1 ? 'Treatment' : 'Treatments'}
              </span>
            </div>
            <button
              type="button"
              onClick={addTreatmentRow}
              className={`flex items-center gap-1.5 text-xs ${theme.bg} text-white px-3 py-1.5 rounded-lg font-bold transition shadow-xs`}
            >
              <Plus className="w-3.5 h-3.5" /> Add Treatment Row
            </button>
          </div>
          
          <div className="overflow-x-auto border rounded-xl bg-slate-50">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 text-slate-600 font-bold uppercase border-b border-slate-200">
                <tr>
                  <th className="p-3">Treatment Name *</th>
                  <th className="p-3">Active Formulation</th>
                  <th className="p-3">Dosage / Rate</th>
                  <th className="p-3">Role</th>
                  {randomizeForm.trialDesign === 'PotTrial' && (
                    <th className="p-3">
                      {String(randomizeForm.potStripeDirection).toLowerCase().includes('horizontal') ? 'Assigned Rows' : 'Assigned Column'}
                    </th>
                  )}
                  <th className="p-3 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {randomizeTreatments.map((t) => {
                  const assignedCols = customColumnOrder
                    .map((colId, cIdx) => (colId === t.id ? cIdx + 1 : null))
                    .filter(Boolean);

                  return (
                    <tr key={t.id} className="hover:bg-slate-50 transition-colors">
                      <td className="p-2">
                        <input
                          required
                          type="text"
                          placeholder="Treatment Name (e.g. UTC, T1, T2)"
                          value={t.name}
                          onChange={e => updateTreatmentRow(t.id, 'name', e.target.value)}
                          className={`w-full px-2 py-1.5 border rounded-lg focus:outline-none focus:ring-1 ${theme.ringFocus} bg-white`}
                        />
                      </td>
                      <td className="p-2">
                        <select
                          value={t.formulationId}
                          onChange={e => updateTreatmentRow(t.id, 'formulationId', e.target.value)}
                          className={`w-full px-2 py-1.5 border rounded-lg focus:outline-none focus:ring-1 ${theme.ringFocus} bg-white`}
                        >
                          <option value="">None (Untreated Control)</option>
                          {activeFormulations.map(f => (
                            <option key={f.ID} value={f.ID}>{f.Name}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          placeholder="e.g. 100 mL/ha"
                          value={t.dosage}
                          onChange={e => updateTreatmentRow(t.id, 'dosage', e.target.value)}
                          className={`w-full px-2 py-1.5 border rounded-lg focus:outline-none focus:ring-1 ${theme.ringFocus} bg-white`}
                        />
                      </td>
                      <td className="p-2">
                        <select
                          value={t.role}
                          onChange={e => updateTreatmentRow(t.id, 'role', e.target.value)}
                          className={`w-full px-2 py-1.5 border rounded-lg focus:outline-none focus:ring-1 ${theme.ringFocus} bg-white`}
                        >
                          <option value="experimental">Experimental</option>
                          <option value="standard">Standard Check</option>
                          <option value="control">Untreated Control</option>
                        </select>
                      </td>
                      {randomizeForm.trialDesign === 'PotTrial' && (
                        <td className="p-2 whitespace-nowrap">
                          {String(randomizeForm.potStripeDirection).toLowerCase().includes('horizontal') ? (
                            (() => {
                              const rowAssignments = getPotRowAssignments(parseInt(randomizeForm.potRows) || 9, randomizeTreatments);
                              const assignedRows = Object.entries(rowAssignments)
                                .filter(([, trtId]) => trtId === t.id)
                                .map(([r]) => parseInt(r));
                              return assignedRows.length > 0 ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-md">
                                  {formatRowRanges(assignedRows)}
                                </span>
                              ) : (
                                <span className="text-[10px] text-slate-400 italic">Unassigned</span>
                              );
                            })()
                          ) : (
                            assignedCols.length > 0 ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-md">
                                Col {assignedCols.join(', ')}
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400 italic">Unassigned</span>
                            )
                          )}
                        </td>
                      )}
                      <td className="p-2 text-center">
                        <button
                          type="button"
                          onClick={() => deleteTreatmentRow(t.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                          title="Delete row"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {randomizeTreatments.length === 0 && (
                  <tr>
                    <td colSpan={randomizeForm.trialDesign === 'PotTrial' ? 6 : 5} className="text-center py-6 text-slate-400 italic bg-white animate-pulse">
                      No treatments added yet. Click "+ Add Treatment Row" to begin.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Interactive Horizontal Row Assignment Bar (Stripe Layout) */}
        {randomizeForm.trialDesign === 'PotTrial' &&
          randomizeForm.potLayout === 'stripe' &&
          String(randomizeForm.potStripeDirection).toLowerCase().includes('horizontal') && (
            <div className="bg-white rounded-xl border border-emerald-200 p-3.5 space-y-2.5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div>
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Row Assignment (Horizontal Stripe)
                  </span>
                  <p className="text-[10px] text-slate-500">
                    Assign any treatment to any row (you can assign the same control or treatment to multiple rows, or reorder rows freely).
                  </p>
                </div>
                {autoAssignRowsBalanced && (
                  <button
                    type="button"
                    onClick={autoAssignRowsBalanced}
                    className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 transition"
                  >
                    Balanced Auto-Assign
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {Array.from({ length: parseInt(randomizeForm.potRows, 10) || 1 }).map((_, rIdx) => {
                  const rowAssignments = getPotRowAssignments(parseInt(randomizeForm.potRows, 10) || 1, randomizeTreatments);
                  const assignedId = customRowOrder[rIdx] || rowAssignments[rIdx + 1] || randomizeTreatments[0]?.id || '';
                  return (
                    <div key={rIdx} className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg p-1.5">
                      <span className="text-[11px] font-extrabold text-slate-700 w-12 shrink-0 pl-1">
                        Row {rIdx + 1}
                      </span>
                      <select
                        value={assignedId}
                        onChange={(e) => assignRowTreatment && assignRowTreatment(rIdx, e.target.value)}
                        className="flex-1 min-w-0 text-[11px] font-semibold py-1 px-1.5 bg-white border rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      >
                        {randomizeTreatments.map((t, tIdx) => (
                          <option key={t.id || tIdx} value={t.id}>
                            {t.name || `Treatment ${tIdx + 1}`}{t.dosage ? ` (${t.dosage})` : ''}
                          </option>
                        ))}
                      </select>
                      {moveRow && (
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => moveRow(rIdx, 'up')}
                            disabled={rIdx === 0}
                            className="px-1 py-0.5 rounded hover:bg-slate-200 disabled:opacity-25 text-[10px] font-bold"
                            title="Move Row Up"
                          >
                            ▲
                          </button>
                          <button
                            type="button"
                            onClick={() => moveRow(rIdx, 'down')}
                            disabled={rIdx === (parseInt(randomizeForm.potRows, 10) || 1) - 1}
                            className="px-1 py-0.5 rounded hover:bg-slate-200 disabled:opacity-25 text-[10px] font-bold"
                            title="Move Row Down"
                          >
                            ▼
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

        {/* Layout Preview for all designs */}
        <div className="mt-4">
          {renderLayoutPreview()}
        </div>

        {/* Treatment Allocation Preview */}
        {allocationPreview && (
          <div className="bg-emerald-50/50 border border-emerald-100 rounded-xl p-4 space-y-2">
            <h4 className="text-xs font-bold text-emerald-900 uppercase tracking-wider">Treatment Allocation Preview</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-emerald-200 text-emerald-800 font-bold">
                      <th className="py-1.5 pr-4">Treatment</th>
                      {allocationPreview.potLayout === 'stripe' && allocationPreview.potStripeDirection === 'Horizontal Rows' ? (
                        <>
                          <th className="py-1.5 text-right pr-4">Rows</th>
                          <th className="py-1.5 text-right">Pots</th>
                        </>
                      ) : (
                        <th className="py-1.5 text-right">Pots</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-emerald-100">
                    {allocationPreview.allocations.map(item => (
                      <tr key={item.name} className="text-slate-700">
                        <td className="py-1.5 pr-4 font-medium">{item.name}</td>
                        {allocationPreview.potLayout === 'stripe' && allocationPreview.potStripeDirection === 'Horizontal Rows' ? (
                          <>
                            <td className="py-1.5 text-right pr-4 font-semibold">{item.rows}</td>
                            <td className="py-1.5 text-right font-semibold">{item.pots}</td>
                          </>
                        ) : (
                          <td className="py-1.5 text-right font-semibold">{item.pots}</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="space-y-2 flex flex-col justify-center">
                {allocationPreview.potLayout === 'rcbd-pot' ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs space-y-1 text-slate-700">
                    <h5 className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">Expected Design Summary</h5>
                    <div className="grid grid-cols-1 gap-y-0.5 font-medium">
                      <div>Design: <span className="font-bold text-emerald-700">RCBD Pot Trial</span></div>
                      <div>Replications: <span className="font-bold text-emerald-700">{allocationPreview.potBlocks} Blocks</span></div>
                      <div>Experimental Unit: <span className="font-bold text-emerald-700">{allocationPreview.potObsMode === 'column-wise' ? 'Treatment Column' : 'Pot'}</span></div>
                      <div>Total Pots: <span className="font-bold text-emerald-700">{allocationPreview.potRows * allocationPreview.potCols}</span></div>
                      {allocationPreview.potObsMode === 'column-wise' && (
                        <div>Observation Units: <span className="font-bold text-emerald-700">{allocationPreview.potBlocks * allocationPreview.potCols}</span></div>
                      )}
                      <div>Pots per Treatment: <span className="font-bold text-emerald-700">{allocationPreview.potRows}</span></div>
                      <div>Pots per Block: <span className="font-bold text-emerald-700">{allocationPreview.potRows === 1 ? Math.floor(allocationPreview.potCols / allocationPreview.potBlocks) : (Math.floor(allocationPreview.potRows / allocationPreview.potBlocks) * allocationPreview.potCols)}</span></div>
                      <div>Analysis Method: <span className="font-bold text-slate-700">RCBD ANOVA</span></div>
                    </div>
                  </div>
                ) : allocationPreview.isBalanced ? (
                  <div className="bg-emerald-100 border border-emerald-200 text-emerald-800 rounded-lg p-2.5 text-xs font-medium">
                    ✓ <strong>Perfectly Balanced Layout</strong> {allocationPreview.potLayout === 'stripe' && allocationPreview.potStripeDirection === 'Vertical Columns' ? `(each treatment receives exactly ${allocationPreview.allocations[0]?.pots || 0} pots)` : '(each treatment has equal replicates)'}
                  </div>
                ) : (
                  <div className="bg-amber-100 border border-amber-200 text-amber-800 rounded-lg p-2.5 text-xs font-medium">
                    ⚠️ <strong>Near Balanced Layout:</strong> Treatment replication is unequal.
                  </div>
                )}
              </div>
              {allocationPreview.potLayout === 'stripe' && (
                <div className="mt-3 md:col-span-2 p-3 bg-blue-50 border border-blue-200 rounded-xl space-y-2 text-xs text-blue-900">
                  <h5 className="font-bold uppercase tracking-wider text-[10px] text-blue-800">Layout Recommendations</h5>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <span className="inline-block bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded font-bold text-[9px] uppercase mb-1">Scientific Recommendation</span>
                      <p className="font-bold text-slate-800">Vertical Columns</p>
                      <p className="text-slate-600 text-[11px] mt-0.5">
                        Each treatment receives exactly {allocationPreview.potRows} independent pots. Perfect treatment balance. Stronger statistical comparison.
                      </p>
                    </div>
                    <div>
                      <span className="inline-block bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-bold text-[9px] uppercase mb-1">Operational Recommendation</span>
                      <p className="font-bold text-slate-800">Horizontal Rows</p>
                      <p className="text-slate-600 text-[11px] mt-0.5">
                        Easier spraying and treatment application. Suitable for farmer demonstrations and routine product evaluation.
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Custom Pot Observation Fields Setup */}
        {randomizeForm.trialDesign === 'PotTrial' && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Pot Observation Fields Setup</h4>
            <p className="text-[11px] text-slate-500">Configure the variables recorded for each experimental unit (e.g. height, flowers, yield). These will appear as observation columns in the data entry sheets.</p>
            
            <div className="flex flex-wrap gap-2 items-center bg-white p-2.5 rounded-lg border">
              {(randomizeForm.potFields || []).map((field, idx) => (
                <span key={field} className="inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-1 rounded text-xs font-medium">
                  {field}
                  <div className="flex items-center gap-0.5 border-l border-emerald-200 pl-1.5 ml-1">
                    <button type="button" onClick={() => handleMovePotField(idx, 'up')} disabled={idx === 0} className="hover:text-emerald-900 disabled:opacity-30">▲</button>
                    <button type="button" onClick={() => handleMovePotField(idx, 'down')} disabled={idx === (randomizeForm.potFields || []).length - 1} className="hover:text-emerald-900 disabled:opacity-30">▼</button>
                    <button type="button" onClick={() => handleRemovePotField(field)} className="text-red-600 hover:text-red-900 ml-1">×</button>
                  </div>
                </span>
              ))}
            </div>

            <div className="flex gap-2">
              <input 
                type="text" 
                id="new_pot_field_input_2" 
                placeholder="Add Custom Field (e.g., Shoot weight)" 
                className={`${INPUT} max-w-xs`} 
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddPotField(e.target.value);
                    e.target.value = '';
                  }
                }}
              />
              <button
                type="button"
                onClick={() => {
                  const input = document.getElementById('new_pot_field_input_2');
                  if (input) {
                    handleAddPotField(input.value);
                    input.value = '';
                  }
                }}
                className="bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold px-3 py-1.5 rounded-lg"
              >
                Add Field
              </button>
            </div>
          </div>
        )}
          
          <div className="bg-amber-50 border border-amber-100 rounded-lg p-3 text-xs text-amber-800">
            <strong>Data Safety:</strong> If this project already has recorded observations, photos, or harvest data and grid dimensions are unchanged, you&apos;ll be prompted to update treatment/layout metadata in-place without losing any recorded data.
          </div>
          <div className="pt-4 flex justify-end gap-3 border-t">
            <button type="button" onClick={() => setIsRandomizeModalOpen(false)} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg text-sm font-medium">Cancel</button>
            <button type="submit" className={`${theme.bg} text-white px-5 py-2 rounded-lg text-sm font-bold flex items-center gap-2`}>
              <Shuffle className="w-4 h-4" /> Generate & Randomize
            </button>
          </div>
        </form>
      </Modal>
  );
}
