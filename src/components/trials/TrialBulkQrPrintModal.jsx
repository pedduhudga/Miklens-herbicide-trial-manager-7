import React from 'react';
import { createPortal } from 'react-dom';
import { Info, Printer, X } from 'lucide-react';

export default function TrialBulkQrPrintModal({
  isOpen,
  onClose,
  selectedForBulk,
  qrCardSize,
  setQrCardSize,
  qrPrintOrder,
  setQrPrintOrder,
  qrFields,
  setQrFields,
  generateBulkQrCardsLegacy,
}) {
  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg text-slate-800 flex items-center gap-2">
            <Printer className="w-5 h-5 text-emerald-600" />
            Print QR Cards
            <span className="text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full text-sm">{selectedForBulk.size} trials</span>
          </h3>
          <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-2">Card Size</label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { value: 'id-card', label: 'ID Card', desc: '85×54mm' },
                { value: 'a6', label: 'A6', desc: '148×105mm' },
                { value: 'a4', label: 'A4', desc: '210×297mm' },
              ].map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setQrCardSize(opt.value)}
                  className={`p-3 rounded-lg border text-left transition ${qrCardSize === opt.value ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 hover:border-emerald-300'}`}
                >
                  <div className="font-semibold text-sm text-slate-700">{opt.label}</div>
                  <div className="text-xs text-slate-500">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-2">Print Sequence / Order</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[
                {
                  value: 'column',
                  label: 'By Column / Treatment (Lane Order)',
                  desc: 'Col 1 (All Pots/Reps) → Col 2 → Col 3 (Recommended)',
                  icon: '🪴',
                },
                {
                  value: 'row',
                  label: 'By Row / Replication (Cross-Lane)',
                  desc: 'Row 1 (All Cols) → Row 2 (All Cols)...',
                  icon: '📐',
                },
                {
                  value: 'plot',
                  label: 'By Plot Number',
                  desc: 'Plot 1 → Plot 2 → Plot 3...',
                  icon: '🔢',
                },
              ].map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setQrPrintOrder(opt.value)}
                  className={`p-2.5 rounded-lg border text-left transition ${qrPrintOrder === opt.value ? 'border-emerald-500 bg-emerald-50 ring-1 ring-emerald-500' : 'border-slate-200 hover:border-emerald-300 bg-white'}`}
                >
                  <div className="font-bold text-xs text-slate-800 flex items-center gap-1.5">
                    <span>{opt.icon}</span>
                    <span>{opt.label}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="bg-slate-50 rounded-lg p-3 space-y-2">
            <label className="block text-xs font-semibold text-slate-600 uppercase">Include Parameters</label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { key: 'formulationName', label: 'Formulation Name' },
                { key: 'investigator', label: 'Investigator' },
                { key: 'date', label: 'Trial Date' },
                { key: 'dosage', label: 'Dosage' },
                { key: 'targetField', label: 'Target Value' },
                { key: 'location', label: 'Location' },
                { key: 'designDetails', label: 'Layout (Block/Plot/Pot)' },
                { key: 'trialId', label: 'Trial ID' },
                { key: 'logo', label: 'Company Logo' },
              ].map((field) => (
                <label key={field.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer hover:text-emerald-700">
                  <input
                    type="checkbox"
                    checked={qrFields[field.key]}
                    onChange={(e) => setQrFields((prev) => ({ ...prev, [field.key]: e.target.checked }))}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 w-3.5 h-3.5"
                  />
                  <span>{field.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 p-3 bg-amber-50 border border-amber-200 rounded-lg">
            <Info className="w-4 h-4 text-amber-600 shrink-0" />
            <p className="text-xs text-amber-700">
              Make sure to allow popups for this site. QR codes will open in a new window ready for printing.
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-2 border-t">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
          >
            Cancel
          </button>
          <button
            onClick={() => {
              generateBulkQrCardsLegacy();
              onClose();
            }}
            className="bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2 rounded-lg text-sm font-semibold flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            Generate & Print
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
