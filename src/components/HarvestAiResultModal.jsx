import { Sparkles } from 'lucide-react';
import Modal from './Modal.jsx';

export default function HarvestAiResultModal({
  result,
  onClose,
  onAccept,
  acceptLabel = 'Accept Suggestions & Apply',
}) {
  if (!result) return null;

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title="AI Harvest Analysis Results"
    >
      <div className="space-y-4">
        <p className="text-xs text-slate-500">
          AI has completed the analysis. Please review the suggested values and confirm if you want to apply them:
        </p>

        <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-lg border">
          {result.harvestDate && (
            <div className="col-span-2 border-b pb-1.5 mb-1">
              <span className="font-semibold text-slate-500">Suggested Date:</span>{' '}
              <span className="font-bold text-slate-800">{result.harvestDate}</span>
            </div>
          )}
          <div>
            <span className="font-semibold text-slate-500">Fruit Count:</span>{' '}
            <span className="font-bold text-slate-800">{result.fruitCount}</span>
          </div>
          <div>
            <span className="font-semibold text-slate-500">Defects/Notes:</span>{' '}
            <span className="font-bold text-slate-800 truncate block">{result.defects || 'None'}</span>
          </div>
          <div className="col-span-2 border-t pt-2 mt-1">
            <p className="font-bold text-slate-700 mb-1 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-purple-600" /> Suggested Weights (Needs Confirmation)
            </p>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="bg-emerald-50 border border-emerald-100 p-2 rounded">
                <span className="block text-slate-500 font-semibold">Marketable Weight:</span>
                <span className="text-emerald-700 font-bold text-sm">{result.marketableWeight} g</span>
              </div>
              <div className="bg-red-50 border border-red-100 p-2 rounded">
                <span className="block text-slate-500 font-semibold">Unmarketable Weight:</span>
                <span className="text-red-700 font-bold text-sm">{result.unmarketableWeight} g</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2 border rounded-xl text-xs font-bold text-slate-600 bg-white hover:bg-slate-50 transition"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onAccept(result)}
            className="flex-1 py-2 bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold rounded-xl shadow transition"
          >
            {acceptLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
