import { createPortal } from 'react-dom';
import {
  Archive, Edit, FileCode, FileDown, FileSpreadsheet, FileText,
  FolderOpen, MonitorPlay, ScanLine, Share2, ShieldCheck, Sparkles, X,
} from 'lucide-react';
import ErrorBoundary from '../ErrorBoundary.jsx';
import { formatDateTime } from '../../utils/dateUtils.js';
import { safeJsonParse } from '../../utils/helpers.js';
import TrialDetailApplicationsTab from './detailTabs/TrialDetailApplicationsTab.jsx';
import TrialDetailInfoTab from './detailTabs/TrialDetailInfoTab.jsx';
import TrialDetailObservationsTab from './detailTabs/TrialDetailObservationsTab.jsx';
import TrialDetailPhotosTab from './detailTabs/TrialDetailPhotosTab.jsx';
import TrialDetailHarvestTab from './detailTabs/TrialDetailHarvestTab.jsx';
import TrialDetailSecondaryTabs from './detailTabs/TrialDetailSecondaryTabs.jsx';

const DETAIL_TABS = [
  ['info', 'Info'],
  ['applications', 'Applications'],
  ['observations', 'Observations'],
  ['harvest', 'Harvest & Yield'],
  ['photos', 'Photos'],
  ['weather', 'Weather'],
  ['chart', 'Chart'],
  ['statistics', 'Statistics'],
  ['qr', 'QR Code'],
  ['ai', 'AI Summary'],
  ['export', 'Export'],
];

export default function TrialDetailModal(props) {
  const {
    detailTrial,
    detailIsCompleted,
    detailEfficacy,
    detailPhotos,
    detailTab,
    setDetailTab,
    setActiveTrial,
    activeCategory,
    projects,
    canDownload,
    isViewer,
    location,
    navigate,
    updateState,
    exportMenuOpen,
    setExportMenuOpen,
    exportMenuRef,
    handleExportInstitutionalDossier,
    handleExportAdvancedExcel,
    handleExportPdf,
    handleExportSciPdf,
    handleExportPpt,
    exportTxtReport,
    exportHtmlSlide,
    exportCsv,
    exportAllCsv,
    exportJson,
    triggerExportWithCustomisation,
    shareTrial,
    handleOpenModal,
    handleMoveToProject,
    ResultBadge,
  } = props;

  if (!detailTrial || typeof document === 'undefined') return null;

  const appCount = safeJsonParse(detailTrial.ApplicationLogJSON, []).length;
  const harvestPhotos = safeJsonParse(detailTrial.HarvestDataJSON, {}).photos || [];
  const locationLabel =
    detailTrial.Location ||
    projects.find(p => String(p.ID) === String(detailTrial.ProjectID))?.Location ||
    'No location';

  return createPortal(
    <div className="fixed inset-0 z-[9998] flex">
      <div className="flex-1 bg-black/40" onClick={() => setActiveTrial(null)} />
      <div className="w-full max-w-2xl bg-white flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className={`p-5 flex items-start justify-between gap-3 ${detailIsCompleted ? 'bg-emerald-50' : 'bg-blue-50'}`}>
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${detailIsCompleted ? 'bg-emerald-200 text-emerald-800' : 'bg-blue-200 text-blue-800'}`}>
                {detailIsCompleted ? 'Finalized' : 'Active'}
              </span>
              {(detailTrial.IsControl === true || detailTrial.IsControl === 'true') && (
                <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-purple-200 text-purple-800">Control</span>
              )}
              <ResultBadge result={detailTrial.Result} />
            </div>
            <h2 className="text-xl font-bold text-slate-800 truncate">{detailTrial.FormulationName}</h2>
            <p className="text-xs text-slate-500 mt-0.5">{formatDateTime(detailTrial.Date)} · {locationLabel}</p>
          </div>
          <div className="flex gap-2 shrink-0" ref={exportMenuRef}>
            {canDownload && (
              <div className="relative">
                <button onClick={() => setExportMenuOpen(v => !v)} title="Export" className="p-2 rounded-lg hover:bg-white/60 text-slate-600 flex items-center gap-1">
                  <FileDown className="w-4 h-4" />
                </button>
                {exportMenuOpen && (
                  <div className="absolute right-0 top-10 z-50 bg-white rounded-xl shadow-2xl border border-slate-200 min-w-52 py-1">
                    <p className="px-3 py-1.5 text-xs font-bold text-slate-400 uppercase">Export This Trial</p>
                    <button
                      onClick={() => {
                        handleExportInstitutionalDossier(detailTrial, 'pdf');
                        setExportMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 text-sm text-emerald-800 bg-emerald-50/70 hover:bg-emerald-100 font-semibold transition"
                      title="15-Page Miklens Bio Institutional Regulatory Dossier (PDF)"
                    >
                      <span className="flex items-center gap-2.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>Institutional Dossier (PDF)</span>
                      </span>
                      <span className="text-[10px] bg-emerald-200 text-emerald-800 px-1.5 py-0.5 rounded font-extrabold uppercase shrink-0">15p</span>
                    </button>
                    <button
                      onClick={() => {
                        handleExportInstitutionalDossier(detailTrial, 'docx');
                        setExportMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 transition"
                      title="15-Page Miklens Bio Institutional Regulatory Dossier (Word DOCX)"
                    >
                      <span className="flex items-center gap-2.5">
                        <FileText className="w-4 h-4 text-teal-600 shrink-0" />
                        <span>Institutional Dossier (DOCX)</span>
                      </span>
                      <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-semibold uppercase shrink-0">DOCX</span>
                    </button>
                    <button onClick={() => { triggerExportWithCustomisation(() => handleExportPdf(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                      <FileDown className="w-4 h-4 text-red-500" /> Comprehensive PDF
                    </button>
                    <button onClick={() => { triggerExportWithCustomisation(() => handleExportSciPdf(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                      <ScanLine className="w-4 h-4 text-indigo-500" /> Scientific PDF
                    </button>
                    <button onClick={() => { handleExportPpt(detailTrial); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                      <MonitorPlay className="w-4 h-4 text-orange-500" /> PowerPoint (.pptx)
                    </button>
                    {activeCategory !== 'herbicide' && (
                      <button onClick={() => { triggerExportWithCustomisation(() => handleExportAdvancedExcel(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                        <FileSpreadsheet className="w-4 h-4 text-amber-500" /> Advanced Excel (11-Sheet)
                      </button>
                    )}
                    <button onClick={() => { triggerExportWithCustomisation(() => exportHtmlSlide(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                      <Archive className="w-4 h-4 text-blue-500" /> HTML Report (printable)
                    </button>
                    <button onClick={() => { triggerExportWithCustomisation(() => exportTxtReport(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                      <FileCode className="w-4 h-4 text-slate-500" /> Field Report (.txt)
                    </button>
                    <button onClick={() => { triggerExportWithCustomisation(() => exportCsv(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-500" /> Observations CSV
                    </button>
                    <button onClick={() => { exportJson(detailTrial); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                      <FileDown className="w-4 h-4 text-violet-500" /> Raw JSON
                    </button>
                    <button onClick={() => { shareTrial(detailTrial); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                      <Share2 className="w-3.5 h-3.5 text-sky-500" /> Share / Copy
                    </button>
                    <hr className="my-1 border-slate-100" />
                    <p className="px-3 py-1.5 text-xs font-bold text-slate-400 uppercase">All Trials</p>
                    <button onClick={() => { triggerExportWithCustomisation(() => exportAllCsv()); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Export All Trials (CSV)
                    </button>
                  </div>
                )}
              </div>
            )}
            {!isViewer && (
              <>
                <button onClick={() => handleMoveToProject(detailTrial)} title="Move to Project" className="p-2 rounded-lg hover:bg-white/60 text-slate-600"><FolderOpen className="w-4 h-4" /></button>
                <button onClick={() => { setActiveTrial(null); handleOpenModal(detailTrial); }} title="Edit" className="p-2 rounded-lg hover:bg-white/60 text-slate-600"><Edit className="w-4 h-4" /></button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                const retId = location?.state?.returnSessionId || sessionStorage.getItem('last_ai_session_id');
                if (retId) updateState({ currentAiChatSessionId: retId });
                sessionStorage.setItem('return_to_ai_assistant', 'true');
                navigate('/ai-assistant');
              }}
              title="Return directly to AI Assistant chat session"
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition shadow-xs cursor-pointer shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Back to AI</span>
            </button>
            <button onClick={() => setActiveTrial(null)} className="p-2 rounded-lg hover:bg-white/60 text-slate-600"><X className="w-5 h-5" /></button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b bg-white overflow-x-auto">
          {DETAIL_TABS
            .filter(([k]) => k !== 'export' || canDownload)
            .map(([k, label]) => (
              <button
                key={k}
                onClick={() => setDetailTab(k)}
                className={`px-4 py-3 text-sm font-semibold border-b-2 transition ${detailTab === k ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
              >
                {label}
                {k === 'applications' && appCount > 0 && <span className="ml-1 text-xs bg-amber-100 text-amber-700 px-1.5 rounded-full">{appCount}</span>}
                {k === 'observations' && detailEfficacy.length > 0 && <span className="ml-1 text-xs bg-emerald-100 text-emerald-700 px-1.5 rounded-full">{detailEfficacy.length}</span>}
                {k === 'harvest' && harvestPhotos.length > 0 && <span className="ml-1 text-xs bg-amber-100 text-amber-700 px-1.5 rounded-full">{harvestPhotos.length}</span>}
                {k === 'photos' && detailPhotos.length > 0 && <span className="ml-1 text-xs bg-blue-100 text-blue-700 px-1.5 rounded-full">{detailPhotos.length}</span>}
              </button>
            ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 pb-24">
          <ErrorBoundary inline={true}>
            {detailTab === 'applications' && <TrialDetailApplicationsTab {...props} />}
            {detailTab === 'info' && <TrialDetailInfoTab {...props} />}
            {detailTab === 'observations' && <TrialDetailObservationsTab {...props} />}
            {detailTab === 'photos' && <TrialDetailPhotosTab {...props} />}
            {detailTab === 'harvest' && <TrialDetailHarvestTab {...props} />}
            {['chart', 'statistics', 'qr', 'ai', 'export', 'weather'].includes(detailTab) && (
              <TrialDetailSecondaryTabs {...props} />
            )}
          </ErrorBoundary>
        </div>
      </div>
    </div>,
    document.body
  );
}
