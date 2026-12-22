import { useState, useMemo } from 'react';
import { FolderOpen, Search, Check } from 'lucide-react';
import Modal from './Modal.jsx';

export default function MoveToProjectModal({
  isOpen,
  onClose,
  projects = [],
  currentProjectId = '',
  title = 'Move to Project',
  subtitle = 'Select the destination project.',
  emptyMessage = 'No matching projects found.',
  onSelect,
}) {
  const [query, setQuery] = useState('');

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => {
      const name = String(p?.Name || '').toLowerCase();
      const loc = String(p?.Location || '').toLowerCase();
      const crop = String(p?.Crop || '').toLowerCase();
      return name.includes(q) || loc.includes(q) || crop.includes(q);
    });
  }, [projects, query]);

  const handleClose = () => {
    setQuery('');
    onClose?.();
  };

  const handlePick = (project) => {
    setQuery('');
    onSelect?.(project);
    onClose?.();
  };

  if (!isOpen) return null;

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={title} maxWidth="max-w-md">
      <div className="space-y-3">
        <p className="text-xs text-slate-500">{subtitle}</p>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects by name, crop, or location..."
            autoFocus
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
          />
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {filteredProjects.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-400">{emptyMessage}</div>
          ) : (
            filteredProjects.map((project) => {
              const isCurrent = String(project.ID) === String(currentProjectId);
              const metaParts = [project.Crop, project.Location].filter(Boolean);
              return (
                <button
                  key={project.ID}
                  type="button"
                  disabled={isCurrent}
                  onClick={() => handlePick(project)}
                  className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors ${
                    isCurrent
                      ? 'bg-emerald-50/70 text-emerald-800 cursor-default'
                      : 'hover:bg-slate-50 text-slate-800 cursor-pointer'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FolderOpen className={`w-4 h-4 shrink-0 ${isCurrent ? 'text-emerald-600' : 'text-slate-400'}`} />
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{project.Name || 'Untitled Project'}</div>
                      {metaParts.length > 0 && (
                        <div className="text-xs text-slate-500 truncate">{metaParts.join(' • ')}</div>
                      )}
                    </div>
                  </div>
                  {isCurrent && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 shrink-0">
                      <Check className="w-3.5 h-3.5" /> Current
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 text-sm font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
          >
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  );
}
