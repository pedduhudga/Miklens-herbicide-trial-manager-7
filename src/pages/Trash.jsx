import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Trash2, RotateCcw, Search, FlaskConical, ListChecks,
  FolderKanban, AlertTriangle, Clock, CheckCircle2, RefreshCw
} from 'lucide-react';
import TopBar from '../components/TopBar.jsx';
import { useAppActions, useActiveCategory } from '../hooks/useAppState.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { useConfirm } from '../components/ConfirmDialogProvider.jsx';
import { CATEGORIES } from '../utils/categoryConfig.js';
import { toastService } from '../services/toastService.js';
import {
  getTrashItems,
  restoreFromTrash,
  removeTrashItem,
  clearTrash,
} from '../services/trashService.js';

const TYPE_META = {
  trial: { label: 'Trial', icon: ListChecks, badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  formulation: { label: 'Formulation', icon: FlaskConical, badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  project: { label: 'Project', icon: FolderKanban, badge: 'bg-amber-50 text-amber-800 border-amber-200' },
};

function formatTimeAgo(iso) {
  if (!iso) return 'Recently';
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export default function Trash({ onMenuClick }) {
  const { getAppState, updateState } = useAppActions();
  const activeCategory = useActiveCategory();
  const { isViewer } = useAuth();
  const { confirm, prompt } = useConfirm();

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'trial' | 'formulation' | 'project'
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const list = await getTrashItems();
      setItems(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadItems();
  }, [loadItems]);

  const counts = useMemo(() => {
    return {
      all: items.length,
      trial: items.filter(i => i.entityType === 'trial').length,
      formulation: items.filter(i => i.entityType === 'formulation').length,
      project: items.filter(i => i.entityType === 'project').length,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return items.filter(item => {
      if (typeFilter !== 'all' && item.entityType !== typeFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (q) {
        const hay = `${item.title || ''} ${item.subtitle || ''} ${item.category || ''} ${item.deletedBy || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, typeFilter, categoryFilter, searchTerm]);

  const handleRestore = async (item) => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot restore items.', type: 'error' });
      return;
    }
    setBusyId(item.id);
    try {
      await restoreFromTrash(item, { getAppState, updateState });
      setItems(prev => prev.filter(i => i.id !== item.id));
      const catLabel = (CATEGORIES[item.category] || Object.values(CATEGORIES).find(c => c.id === item.category))?.name || item.category;
      toastService.show({
        msg: `Restored "${item.title}" to ${catLabel}${item.category !== activeCategory ? ' (switch category to view)' : ''}`,
        type: 'success',
      });
    } catch (err) {
      toastService.show({ msg: err?.message || 'Failed to restore item', type: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteForever = async (item) => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot permanently delete items.', type: 'error' });
      return;
    }
    if (!(await confirm(`Permanently delete "${item.title}"? This cannot be recovered.`, {
      title: 'Delete Forever',
      confirmLabel: 'Continue',
      variant: 'danger',
    }))) return;

    const typed = await prompt(`Type DELETE to permanently remove "${item.title}" from Trash:`, '', {
      title: 'Permanent Deletion',
      placeholder: 'Type DELETE',
      confirmLabel: 'Delete Forever',
      variant: 'danger',
      required: true,
      validate: (v) => (String(v).trim() === 'DELETE' ? true : 'Please type DELETE (in all caps) to confirm.'),
    });
    if (String(typed || '').trim() !== 'DELETE') return;

    setBusyId(item.id);
    try {
      await removeTrashItem(item.id);
      setItems(prev => prev.filter(i => i.id !== item.id));
      toastService.show({ msg: 'Permanently deleted from Trash', type: 'success' });
    } finally {
      setBusyId(null);
    }
  };

  const handleEmptyTrash = async () => {
    if (isViewer || items.length === 0) return;
    if (!(await confirm(`Permanently delete all ${items.length} item(s) in Trash? This cannot be undone.`, {
      title: 'Empty Trash',
      confirmLabel: 'Continue',
      variant: 'danger',
    }))) return;

    const typed = await prompt(`Type DELETE to empty all ${items.length} item(s) from Trash:`, '', {
      title: 'Confirm Empty Trash',
      placeholder: 'Type DELETE',
      confirmLabel: 'Empty Trash',
      variant: 'danger',
      required: true,
      validate: (v) => (String(v).trim() === 'DELETE' ? true : 'Please type DELETE (in all caps) to confirm.'),
    });
    if (String(typed || '').trim() !== 'DELETE') return;

    await clearTrash();
    setItems([]);
    toastService.show({ msg: 'Trash emptied', type: 'success' });
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50/70">
      <TopBar title="Trash" onMenuClick={onMenuClick} />

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 max-w-6xl w-full mx-auto">
        {/* Header Banner */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-800">Deleted Items & Recovery</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Deleted trials, formulations, and projects are safely held here for <strong>60 days</strong> so you can recover them anytime.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadItems}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {!isViewer && items.length > 0 && (
              <button
                type="button"
                onClick={handleEmptyTrash}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition active:scale-95"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Empty Trash ({items.length})
              </button>
            )}
          </div>
        </div>

        {/* Filters */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-3 sm:p-4 shadow-xs space-y-3">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search deleted trials, formulations, projects..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="all">All Categories</option>
              {Object.values(CATEGORIES).map(c => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {[
              { id: 'all', label: 'All Deleted', count: counts.all },
              { id: 'trial', label: 'Trials', count: counts.trial },
              { id: 'formulation', label: 'Formulations', count: counts.formulation },
              { id: 'project', label: 'Projects', count: counts.project },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTypeFilter(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 flex items-center gap-1.5 ${
                  typeFilter === tab.id
                    ? 'bg-slate-800 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                  typeFilter === tab.id ? 'bg-white/20 text-white' : 'bg-white text-slate-700'
                }`}>
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Trash List */}
        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-10 text-center text-sm text-slate-400">
            Loading Trash...
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-12 text-center space-y-2">
            <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
            <p className="font-bold text-slate-700">
              {items.length === 0 ? 'Trash is empty' : 'No matching deleted items'}
            </p>
            <p className="text-xs text-slate-400">
              {items.length === 0
                ? 'Any deleted trial, formulation, or project will appear here for easy recovery.'
                : 'Try clearing your search or category filter.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredItems.map(item => {
              const meta = TYPE_META[item.entityType] || TYPE_META.trial;
              const TypeIcon = meta.icon;
              const catName = (CATEGORIES[item.category] || Object.values(CATEGORIES).find(c => c.id === item.category))?.name || item.category;
              const isBusy = busyId === item.id;

              return (
                <div
                  key={item.id}
                  className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs hover:shadow-sm transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${meta.badge}`}>
                        <TypeIcon className="w-3 h-3" />
                        {meta.label}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 capitalize">
                        {catName}
                      </span>
                      <span className="text-[11px] text-slate-400 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Deleted {formatTimeAgo(item.deletedAt)}
                      </span>
                    </div>
                    <h3 className="font-bold text-slate-800 text-sm sm:text-base truncate">{item.title}</h3>
                    {item.subtitle && (
                      <p className="text-xs text-slate-500 truncate">{item.subtitle}</p>
                    )}
                    {item.entityType === 'project' && (item.associatedBlocks?.length > 0 || item.associatedTrials?.length > 0) && (
                      <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200/80 rounded-lg px-2 py-0.5 inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" />
                        Includes {item.associatedBlocks?.length || 0} block(s) & {item.associatedTrials?.length || 0} plot(s) — all will be recovered together
                      </p>
                    )}
                  </div>

                  {!isViewer && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleRestore(item)}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition active:scale-95 disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {isBusy ? 'Restoring...' : 'Recover'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeleteForever(item)}
                        className="px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold flex items-center gap-1.5 transition active:scale-95 disabled:opacity-50"
                        title="Delete permanently"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Delete Forever</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
