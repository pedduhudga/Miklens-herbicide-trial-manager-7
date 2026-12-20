// src/components/QuickJumpModal.jsx
// Global Ctrl+K / Cmd+K Quick-Jump Command Palette
// Instant keyboard-driven navigation across pages, active-category trials (including short names like A4/F6),
// formulations, and projects.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search, X, ArrowRight, FlaskConical, FolderKanban, Sparkles,
  LayoutDashboard, ClipboardList, BarChart3, MapPin, FileText,
  Settings, Database, Trash2, Building2, Beaker, AlertTriangle, TrendingUp, ShieldAlert,
} from 'lucide-react';

const NAV_ITEMS = [
  { label: 'Dashboard', path: '/', icon: LayoutDashboard, keywords: 'home overview summary' },
  { label: 'Trials', path: '/trials', icon: ClipboardList, keywords: 'plots field list grid' },
  { label: 'AI Assistant', path: '/ai-assistant', icon: Sparkles, keywords: 'chat gemini rag ask' },
  { label: 'Projects (Grouped)', path: '/projects', icon: FolderKanban, keywords: 'rcbd group study' },
  { label: 'Formulations', path: '/formulations', icon: FlaskConical, keywords: 'formula recipe mix' },
  { label: 'Formulation Lab', path: '/optimizer', icon: Beaker, keywords: 'optimize cost ed90' },
  { label: 'Large Field Trials', path: '/large-scale-trials', icon: ClipboardList, keywords: 'demo scale' },
  { label: 'Analytics', path: '/analytics', icon: TrendingUp, keywords: 'charts graphs trends' },
  { label: 'Statistics', path: '/statistics', icon: BarChart3, keywords: 'anova tukey p-value' },
  { label: 'Dose-Response (ED50)', path: '/dose-response', icon: TrendingUp, keywords: 'curve sigmoid ed90' },
  { label: 'Resistance Tracker', path: '/resistance', icon: ShieldAlert, keywords: 'hrac moa weed' },
  { label: 'Smart Alerts', path: '/alerts', icon: AlertTriangle, keywords: 'notifications overdue' },
  { label: 'Field Map', path: '/map', icon: MapPin, keywords: 'gps location map' },
  { label: 'Reports & Cards', path: '/reports', icon: FileText, keywords: 'pdf excel export qr' },
  { label: 'Organisations', path: '/organisations', icon: Building2, keywords: 'company org' },
  { label: 'Ingredient Costs', path: '/ingredients', icon: Beaker, keywords: 'raw material cost price' },
  { label: 'Data Management', path: '/data', icon: Database, keywords: 'backup sync import export' },
  { label: 'Trash', path: '/trash', icon: Trash2, keywords: 'deleted restore' },
  { label: 'Settings', path: '/settings', icon: Settings, keywords: 'api key model theme' },
];

export default function QuickJumpModal({ trials = [], formulations = [], projects = [], activeCategory = 'herbicide' }) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen(prev => {
          const next = !prev;
          if (next) {
            setQuery('');
            setActiveIdx(0);
          }
          return next;
        });
      } else if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  const results = useMemo(() => {
    const cat = String(activeCategory || 'herbicide').toLowerCase();
    const q = query.trim().toLowerCase();
    const items = [];

    // 1. Pages
    for (const nav of NAV_ITEMS) {
      if (!q || nav.label.toLowerCase().includes(q) || nav.keywords.includes(q)) {
        items.push({
          id: `nav:${nav.path}`,
          group: 'Page',
          title: nav.label,
          subtitle: nav.path,
          path: nav.path,
          icon: nav.icon,
        });
      }
    }

    if (q.length >= 1) {
      // 2. Active-category Formulations (supports short names like A4, F6, B, G, H)
      const catForms = (formulations || []).filter(f => String(f?.Category || 'herbicide').toLowerCase() === cat);
      for (const f of catForms) {
        const name = String(f?.Name || '').trim();
        if (!name) continue;
        if (name.toLowerCase().includes(q) || String(f?.Code || '').toLowerCase().includes(q)) {
          items.push({
            id: `form:${f.ID || name}`,
            group: 'Formulation',
            title: name,
            subtitle: f?.Dosage ? `Dose: ${f.Dosage}` : `${cat} formulation`,
            path: `/formulations?focus=${encodeURIComponent(name)}`,
            icon: FlaskConical,
          });
        }
        if (items.length >= 30) break;
      }

      // 3. Active-category Trials (supports short names like A4, F6)
      const catTrials = (trials || []).filter(t => String(t?.Category || 'herbicide').toLowerCase() === cat);
      for (const t of catTrials) {
        const tid = String(t?.ID || t?.id || '').trim();
        const formName = String(t?.FormulationName || '').trim();
        const trialName = String(t?.TrialName || '').trim();
        const target = String(t?.WeedSpecies || t?.DiseaseTarget || t?.PestTarget || t?.Target || '').trim();
        if (
          formName.toLowerCase().includes(q) ||
          trialName.toLowerCase().includes(q) ||
          target.toLowerCase().includes(q) ||
          tid.toLowerCase().includes(q)
        ) {
          items.push({
            id: `trial:${tid}`,
            group: 'Trial',
            title: `${formName || trialName || tid}${t?.Dosage ? ` @ ${t.Dosage}` : ''}`,
            subtitle: [target, t?.Location].filter(Boolean).join(' • ') || tid,
            path: `/trials?focus=${encodeURIComponent(tid)}`,
            icon: ClipboardList,
          });
        }
        if (items.length >= 40) break;
      }

      // 4. Active-category Projects
      const catProjs = (projects || []).filter(p => String(p?.Category || 'herbicide').toLowerCase() === cat);
      for (const p of catProjs) {
        const pname = String(p?.ProjectName || p?.Name || '').trim();
        if (!pname) continue;
        if (pname.toLowerCase().includes(q)) {
          items.push({
            id: `proj:${p.ID || pname}`,
            group: 'Project',
            title: pname,
            subtitle: p?.Design || `${cat} project`,
            path: '/projects',
            icon: FolderKanban,
          });
        }
      }
    }

    return items.slice(0, 18);
  }, [query, trials, formulations, projects, activeCategory]);

  if (!isOpen) return null;

  const safeIdx = results.length > 0 ? Math.min(activeIdx, results.length - 1) : 0;

  const goTo = (item) => {
    if (!item) return;
    setIsOpen(false);
    navigate(item.path);
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-slate-900/50 backdrop-blur-xs flex items-start justify-center pt-[12vh] px-4"
      onClick={() => setIsOpen(false)}
    >
      <div
        className="w-full max-w-xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200">
          <Search className="w-4 h-4 text-emerald-600 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx(prev => (results.length ? (prev + 1) % results.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx(prev => (results.length ? (prev - 1 + results.length) % results.length : 0));
              } else if (e.key === 'Enter' && results[safeIdx]) {
                e.preventDefault();
                goTo(results[safeIdx]);
              }
            }}
            placeholder={`Jump to page, trial, formulation, or project (${activeCategory})...`}
            className="flex-1 text-sm text-slate-900 placeholder-slate-400 outline-none bg-transparent"
          />
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="p-1 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-0.5">
          {results.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No matches for "{query}"
            </div>
          ) : (
            results.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === safeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => goTo(item)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left transition cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-50 text-emerald-950 border border-emerald-200/80'
                      : 'text-slate-700 hover:bg-slate-50 border border-transparent'
                  }`}
                >
                  <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                    isSelected ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'
                  }`}>
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-semibold truncate">{item.title}</div>
                    <div className="text-[11px] text-slate-500 truncate">{item.subtitle}</div>
                  </div>
                  <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 shrink-0">
                    {item.group}
                  </span>
                  {isSelected && <ArrowRight className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-100 bg-slate-50/80 flex items-center justify-between text-[10px] text-slate-500">
          <span>↑↓ Navigate • Enter Open • Esc Close</span>
          <span className="font-mono">Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
