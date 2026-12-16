import {
  Activity,
  Beaker,
  ChevronRight,
  Edit,
  Layers,
  Plus,
  Ruler,
  Share2,
  Trash2,
} from 'lucide-react';
import TopBar from '../TopBar.jsx';
import { getCategoryConfig } from '../../utils/categoryConfig.js';
import { formatDateTime } from '../../utils/dateUtils.js';

export default function ProjectListView({
  onMenuClick,
  projects,
  blocks,
  trials,
  config,
  theme,
  activeCategory,
  user,
  isAdmin,
  isOwnData,
  openProject,
  onNewProject,
  onEditProject,
  onOpenShareModal,
  onDeleteProject,
  onOpenBatchObsModal,
  onOpenDataHealthModal,
  renderModals,
}) {
  const ownUid = user?.uid || user?.ID || user?.id;

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50">
      <TopBar title="Projects (Grouped)" onMenuClick={onMenuClick} />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="flex flex-wrap justify-between items-center gap-3 mb-5">
          <h2 className="text-xl font-bold text-slate-800">All Grouped Projects</h2>
          <button
            onClick={onNewProject}
            style={{ backgroundColor: config.color.hex }}
            className="flex items-center gap-2 text-white px-4 py-2 rounded-lg text-sm font-bold shadow-sm transition hover:opacity-90"
          >
            <Plus className="w-4 h-4" /> New Project
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {projects.length > 0 ? projects.map((p) => {
            const pb = (blocks || []).filter((b) => String(b.ProjectID) === String(p.ID));
            const pt = (trials || []).filter((t) => String(t.ProjectID) === String(p.ID));
            const treats = [...new Set(pt.map((t) => t.FormulationName).filter(Boolean))];
            const statusClass =
              p.Status === 'Locked'
                ? 'bg-slate-800 text-white'
                : p.Status === 'Finalized'
                  ? theme.badge
                  : 'bg-amber-100 text-amber-700';
            const isShared = !!(p.CreatedBy && p.CreatedBy !== ownUid);

            return (
              <div
                key={p.ID}
                onClick={() => openProject(p.ID)}
                className="bg-white p-5 rounded-xl shadow-sm border border-slate-100 hover:shadow-md transition cursor-pointer active:scale-[0.99]"
              >
                <div className="flex justify-between items-start mb-3">
                  <div className="flex-1 min-w-0">
                    <h3 className="font-bold text-slate-800 truncate">{p.Name}</h3>
                    <div className="flex gap-1.5 items-center mt-1 flex-wrap">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${statusClass}`}>
                        {p.Status || 'Draft'}
                      </span>
                      {isShared && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center gap-0.5">
                          <Share2 className="w-2.5 h-2.5 animate-pulse" /> Shared
                        </span>
                      )}
                      {!isShared && Array.isArray(p.SharedWith) && p.SharedWith.length > 0 && (
                        <span
                          className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-teal-50 text-teal-700 border border-teal-200 flex items-center gap-0.5"
                          title={`Shared with ${p.SharedWith.length} user(s)`}
                        >
                          <Share2 className="w-2.5 h-2.5" /> Shared ({p.SharedWith.length})
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0 ml-2" onClick={(e) => e.stopPropagation()}>
                    {isAdmin && (
                      <button
                        onClick={(e) => onOpenShareModal(e, p)}
                        className="text-slate-300 hover:text-indigo-600 transition p-1"
                        title="Share Project"
                      >
                        <Share2 className="h-4 w-4" />
                      </button>
                    )}
                    {isOwnData(p) && (
                      <>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditProject(p);
                          }}
                          className="text-slate-300 hover:text-emerald-600 transition p-1"
                          title="Edit Project"
                        >
                          <Edit className="h-4 w-4" />
                        </button>
                        <button
                          onClick={(e) => onDeleteProject(e, p.ID)}
                          className="text-slate-300 hover:text-red-500 transition p-1"
                          title="Delete Project"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="space-y-2 mb-4 text-sm text-slate-500">
                  <div className="flex items-center gap-2">
                    <Layers className="h-3.5 w-3.5" />
                    <span>{pb.length} Block{pb.length !== 1 ? 's' : ''}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Beaker className="h-3.5 w-3.5" />
                    <span>{pt.length} Plot{pt.length !== 1 ? 's' : ''} · {treats.length} Treatment{treats.length !== 1 ? 's' : ''}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Activity className="h-3.5 w-3.5" />
                    <span className="truncate">
                      Metric: {p.Metric || getCategoryConfig(p.Category || activeCategory)?.primaryMetric?.label || 'WCE'}
                    </span>
                  </div>
                  {p.Crop && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-slate-400">Crop:</span>
                      <span>{p.Crop}</span>
                    </div>
                  )}
                  {p.Location && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-slate-400">Location:</span>
                      <span className="truncate">{p.Location}</span>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-50 flex justify-between items-center gap-2">
                  <span className="text-[10px] text-slate-400">{formatDateTime(p.CreatedAt) || '—'}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenBatchObsModal(p, pt);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 rounded-lg shadow-2xs transition"
                      title="Mass Plant Height & Observation Entry"
                    >
                      <Ruler className="w-3 h-3" />
                      <span>Mass Obs</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenDataHealthModal(p);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg shadow-2xs transition"
                      title="Inspect data quality and correct anomalies or missing observations"
                    >
                      <Activity className="w-3 h-3 text-emerald-600" />
                      <span>Data Doctor</span>
                    </button>
                    <span className={`${theme.text} font-bold text-xs flex items-center gap-1`}>
                      View Dashboard <ChevronRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>
              </div>
            );
          }) : (
            <div className="col-span-full text-center py-14 bg-white rounded-xl border-2 border-dashed border-slate-200">
              <Layers className="w-10 h-10 mx-auto text-slate-200 mb-3" />
              <p className="text-slate-500 mb-3">No RCBD Projects yet.</p>
              <button onClick={onNewProject} className={`${theme.text} font-bold hover:underline text-sm`}>
                Create your first project →
              </button>
            </div>
          )}
        </div>
        {renderModals()}
      </div>
    </div>
  );
}
