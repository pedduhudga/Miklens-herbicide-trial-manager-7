import React from 'react';
import Modal from '../Modal.jsx';
import { getCategoryConfig } from '../../utils/categoryConfig.js';

export default function ProjectReportColumnsModal({
  isOpen,
  onClose,
  activeCategory,
  activeProject,
  pendingReportExport,
  reportFieldSelection,
  setReportFieldSelection,
}) {
  if (!isOpen) return null;
  const customiseReportModalOpen = isOpen;
  const setCustomiseReportModalOpen = (v) => { if (!v) onClose(); };
  return (
      <Modal isOpen={customiseReportModalOpen} onClose={() => setCustomiseReportModalOpen(false)} title="Customise Report Columns">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-500">
              Select the observation variables/columns you want to include in the generated report:
            </p>
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  const isPotTrial = activeProject?.Design === 'PotTrial';
                  const fields = isPotTrial
                    ? (activeProject.PotFields || ['Plant Height', 'Branches', 'Flowers', 'Fruit Count', 'Yield']).map(f => ({ key: f, label: f }))
                    : (getCategoryConfig(activeProject?.Category || activeCategory).observationFields || []);
                  const allOn = {};
                  fields.forEach(f => { allOn[f.key] = true; });
                  setReportFieldSelection(allOn);
                }}
                className="px-2.5 py-1 text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-md font-medium transition"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => {
                  const isPotTrial = activeProject?.Design === 'PotTrial';
                  const fields = isPotTrial
                    ? (activeProject.PotFields || ['Plant Height', 'Branches', 'Flowers', 'Fruit Count', 'Yield']).map(f => ({ key: f, label: f }))
                    : (getCategoryConfig(activeProject?.Category || activeCategory).observationFields || []);
                  const allOff = {};
                  fields.forEach(f => { allOff[f.key] = false; });
                  setReportFieldSelection(allOff);
                }}
                className="px-2.5 py-1 text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md font-medium transition"
              >
                Clear All
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-[50vh] overflow-y-auto pr-1">
            {(() => {
              const isPotTrial = activeProject?.Design === 'PotTrial';
              const fields = isPotTrial
                ? (activeProject.PotFields || ['Plant Height', 'Branches', 'Flowers', 'Fruit Count', 'Yield']).map(f => ({ key: f, label: f }))
                : (getCategoryConfig(activeProject?.Category || activeCategory).observationFields || []);
              return fields.map(f => (
                <label key={f.key} className="flex items-center gap-2.5 p-2 rounded-lg hover:bg-slate-50 cursor-pointer transition">
                  <input
                    type="checkbox"
                    checked={reportFieldSelection[f.key] !== false}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setReportFieldSelection(prev => ({ ...prev, [f.key]: checked }));
                    }}
                    className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  <span className="text-sm font-medium text-slate-700">{f.label}</span>
                </label>
              ));
            })()}
          </div>
          <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
            <button
              onClick={() => setCustomiseReportModalOpen(false)}
              className="px-4 py-2 text-sm font-semibold text-slate-500 hover:text-slate-700 transition"
            >
              Cancel
            </button>
            <button
              onClick={() => {
                if (pendingReportExport) {
                  const projectCategory = activeProject?.Category || activeCategory;
                  if (!window.activeReportFields) window.activeReportFields = {};
                  window.activeReportFields[projectCategory] = reportFieldSelection;
                  pendingReportExport();
                }
                setCustomiseReportModalOpen(false);
              }}
              className="px-4 py-2 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition"
            >
              Generate Report
            </button>
          </div>
        </div>
      </Modal>
  );
}
