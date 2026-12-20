import React from 'react';
import {
  FileText, SlidersHorizontal, MapPin, Activity, Leaf,
  Sparkles, Download, BarChart2, TrendingUp, Layers,
  BookOpen, Hash,
} from 'lucide-react';
import { safeJsonParse } from '../../utils/helpers';

function LargeScaleReportsHub({
  subTrials = [],
  activeProject,
  canDownload,
  onOpenCustomBuilder,
  onQuickMasterExport,
  onDownloadDenied,
}) {
  const handleCustomBuilderClick = () => {
    if (!canDownload) {
      onDownloadDenied?.();
      return;
    }
    onOpenCustomBuilder?.();
  };

  return (
    <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100 space-y-6">
      {/* Executive Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-purple-700 bg-purple-50 px-2.5 py-0.5 rounded-full border border-purple-200">
              Master Study Dossier Hub
            </span>
            <span className="text-xs text-slate-400 font-mono">
              {subTrials.length} Monitoring Spots
            </span>
          </div>
          <h3 className="font-bold text-slate-900 text-lg mt-1 flex items-center gap-2">
            <FileText className="w-5 h-5 text-purple-600" />
            {activeProject?.Name || 'Large Scale Field Study'}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Generate official agronomic study dossiers, regulatory filings, statistical summaries, and slide decks across all sub-trial zones.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleCustomBuilderClick}
            className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer active:scale-95"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Custom Report Builder
          </button>
        </div>
      </div>

      {/* Study Pre-Flight Readiness Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl">
          <span className="text-[10px] font-bold text-slate-400 uppercase block">Spatial Mapping</span>
          <div className="flex items-center gap-1.5 mt-1">
            <MapPin className="w-4 h-4 text-emerald-600" />
            <span className="text-sm font-black text-slate-800">
              {subTrials.filter(s => s.Lat && s.Lon).length} / {subTrials.length}
            </span>
            <span className="text-[10px] text-slate-500">mapped</span>
          </div>
        </div>

        <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl">
          <span className="text-[10px] font-bold text-slate-400 uppercase block">DAA Assessment Visits</span>
          <div className="flex items-center gap-1.5 mt-1">
            <Activity className="w-4 h-4 text-blue-600" />
            <span className="text-sm font-black text-slate-800">
              {subTrials.reduce((acc, st) => acc + safeJsonParse(st.EfficacyDataJSON, []).length, 0)}
            </span>
            <span className="text-[10px] text-slate-500">logs recorded</span>
          </div>
        </div>

        <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl">
          <span className="text-[10px] font-bold text-slate-400 uppercase block">Harvest Pickings</span>
          <div className="flex items-center gap-1.5 mt-1">
            <Leaf className="w-4 h-4 text-amber-600" />
            <span className="text-sm font-black text-slate-800">
              {subTrials.reduce((acc, st) => acc + (safeJsonParse(st.HarvestDataJSON, {}).pickings || []).length, 0)}
            </span>
            <span className="text-[10px] text-slate-500">pickings</span>
          </div>
        </div>

        <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl">
          <span className="text-[10px] font-bold text-slate-400 uppercase block">AI Executive Narrative</span>
          <div className="flex items-center gap-1.5 mt-1">
            <Sparkles className="w-4 h-4 text-purple-600" />
            <span className="text-xs font-bold text-slate-800 truncate">
              {activeProject?._aiMasterSummary ? 'Synthesized' : 'Pending'}
            </span>
          </div>
        </div>
      </div>

      {/* Primary Document Generation Grid */}
      <div className="space-y-3">
        <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block">
          Official Publications & Executive Reports
        </span>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* 1. Comprehensive Master PDF */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white hover:border-emerald-300 hover:shadow-md transition group flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center font-bold">
                  <FileText className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-bold">
                  PDF
                </span>
              </div>
              <h4 className="font-bold text-sm text-slate-900 group-hover:text-emerald-700 transition">
                Comprehensive Master Dossier
              </h4>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Complete field study publication with company header, microclimate parameters, treatment table, DAA timeline curves, harvest yields, and photographic documentation.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onQuickMasterExport?.('pdf-comprehensive')}
              className="mt-4 w-full py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
            >
              <Download className="w-3.5 h-3.5" /> Download Comprehensive PDF
            </button>
          </div>

          {/* 2. Scientific Report PDF */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white hover:border-sky-300 hover:shadow-md transition group flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center font-bold">
                  <BarChart2 className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-sky-100 text-sky-800 font-bold">
                  PDF
                </span>
              </div>
              <h4 className="font-bold text-sm text-slate-900 group-hover:text-sky-700 transition">
                Institutional Scientific Report
              </h4>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Research paper format with one-way ANOVA F-statistic table, Tukey HSD post-hoc groupings, treatment CV%, and scientific efficacy progression charts.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onQuickMasterExport?.('pdf-scientific')}
              className="mt-4 w-full py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
            >
              <Download className="w-3.5 h-3.5" /> Download Scientific PDF
            </button>
          </div>

          {/* 3. Multi-Sheet Excel Workbook */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white hover:border-emerald-300 hover:shadow-md transition group flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center font-bold">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-bold">
                  XLSX
                </span>
              </div>
              <h4 className="font-bold text-sm text-slate-900 group-hover:text-emerald-700 transition">
                Master Multi-Sheet Excel Workbook
              </h4>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Comprehensive workbook containing formatted sheets for Master Study Details, Replicate Treatments, Longitudinal DAA Observations, and Picking Yield Totals.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onQuickMasterExport?.('excel')}
              className="mt-4 w-full py-2 bg-emerald-800 hover:bg-emerald-900 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
            >
              <Download className="w-3.5 h-3.5" /> Download Excel Workbook (.xlsx)
            </button>
          </div>

          {/* 4. PowerPoint Deck */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white hover:border-amber-300 hover:shadow-md transition group flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center font-bold">
                  <SlidersHorizontal className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-bold">
                  PPTX
                </span>
              </div>
              <h4 className="font-bold text-sm text-slate-900 group-hover:text-amber-700 transition">
                Executive Slide Deck
              </h4>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Ready-to-present widescreen slide deck with study setup, treatment comparisons, high-resolution plot images, and statistical findings.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onQuickMasterExport?.('ppt')}
              className="mt-4 w-full py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
            >
              <Download className="w-3.5 h-3.5" /> Download PowerPoint Deck (.pptx)
            </button>
          </div>

          {/* 5. ARM Exchange CSV */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white hover:border-teal-300 hover:shadow-md transition group flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="w-9 h-9 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center font-bold">
                  <Layers className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-teal-100 text-teal-800 font-bold">
                  ARM CSV
                </span>
              </div>
              <h4 className="font-bold text-sm text-slate-900 group-hover:text-teal-700 transition">
                ARM Data Exchange File
              </h4>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Formatted for import directly into Agricultural Research Manager (ARM) software for GEP/GLP regulatory registration compliance.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onQuickMasterExport?.('arm')}
              className="mt-4 w-full py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
            >
              <Download className="w-3.5 h-3.5" /> Export ARM CSV Exchange
            </button>
          </div>

          {/* 6. Word Document DOCX */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white hover:border-indigo-300 hover:shadow-md transition group flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center font-bold">
                  <BookOpen className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 font-bold">
                  DOCX
                </span>
              </div>
              <h4 className="font-bold text-sm text-slate-900 group-hover:text-indigo-700 transition">
                Formal Word Document
              </h4>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Editable Microsoft Word (.docx) document formatted with standard agricultural trial sections, tables, and narrative blocks for custom editing.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onQuickMasterExport?.('docx')}
              className="mt-4 w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
            >
              <Download className="w-3.5 h-3.5" /> Download Word Document (.docx)
            </button>
          </div>

          {/* 7. Flat CSV Dataset */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white hover:border-purple-300 hover:shadow-md transition group flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center font-bold">
                  <Hash className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 font-bold">
                  CSV
                </span>
              </div>
              <h4 className="font-bold text-sm text-slate-900 group-hover:text-purple-700 transition">
                Raw Data Matrix (CSV)
              </h4>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Unformatted tabular CSV matrix suitable for statistical analysis in R, SAS, JMP, Python pandas, or external data pipelines.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onQuickMasterExport?.('csv')}
              className="mt-4 w-full py-2 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
            >
              <Download className="w-3.5 h-3.5" /> Download Raw CSV Dataset
            </button>
          </div>

          {/* 8. Standalone HTML Dossier */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white hover:border-slate-300 hover:shadow-md transition group flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center font-bold">
                  <Leaf className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-slate-200 text-slate-800 font-bold">
                  HTML
                </span>
              </div>
              <h4 className="font-bold text-sm text-slate-900 group-hover:text-slate-700 transition">
                Standalone Web Dossier
              </h4>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Portable HTML file that can be opened in any web browser without needing internet or app access. Perfect for emailing to stakeholders.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onQuickMasterExport?.('html')}
              className="mt-4 w-full py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
            >
              <Download className="w-3.5 h-3.5" /> Export Standalone HTML
            </button>
          </div>

          {/* 9. Pro Report Configurator Modal */}
          <div className="p-4 rounded-2xl border-2 border-dashed border-purple-200 bg-purple-50/50 hover:bg-purple-50 hover:border-purple-300 transition flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="w-9 h-9 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center font-bold">
                  <SlidersHorizontal className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-purple-200 text-purple-900 font-bold">
                  Custom
                </span>
              </div>
              <h4 className="font-bold text-sm text-purple-950">
                Institutional Customizer
              </h4>
              <p className="text-xs text-purple-700 mt-1 leading-relaxed">
                Fine-tune document sections, include/exclude raw replicate tables, select branding logos, and customize investigator signatures.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCustomBuilderClick}
              className="mt-4 w-full py-2 bg-purple-700 hover:bg-purple-800 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" /> Configure Custom Report
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default React.memo(LargeScaleReportsHub);
