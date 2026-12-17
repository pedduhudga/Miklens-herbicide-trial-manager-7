import { useState, useMemo, useRef, useDeferredValue, useEffect, useCallback } from 'react';
import {
  useTrials,
  useProjects,
  useFormulations,
  useIngredients,
  useOrganisations,
  useActiveCategory,
  useAppActions,
} from '../hooks/useAppState.jsx';
import TopBar from '../components/TopBar.jsx';
import { useNavigate } from 'react-router-dom';
import { Search, X, Activity, FolderOpen, FlaskConical, Leaf, Building2, Clock } from 'lucide-react';
import { safeJsonParse } from '../utils/helpers.js';
import { getCategoryConfig } from '../utils/categoryConfig.js';
import safeStorage from '../utils/safeStorage.js';

const TYPE_CONFIG = {
  trial:        { label: 'Trial',        icon: Activity,    color: 'bg-emerald-100 text-emerald-700', dot: 'bg-emerald-500' },
  project:      { label: 'Project',      icon: FolderOpen,  color: 'bg-purple-100 text-purple-700',  dot: 'bg-purple-500' },
  formulation:  { label: 'Formulation',  icon: FlaskConical, color: 'bg-amber-100 text-amber-700',  dot: 'bg-amber-500' },
  ingredient:   { label: 'Ingredient',   icon: Leaf,        color: 'bg-blue-100 text-blue-700',    dot: 'bg-blue-500' },
  organisation: { label: 'Organisation', icon: Building2,   color: 'bg-rose-100 text-rose-700',    dot: 'bg-rose-500' },
};

function renderHighlightedText(text, query) {
  if (!text) return '';
  const str = String(text);
  const trimmed = String(query || '').trim();
  if (!trimmed) return str;
  const escapedQuery = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = str.split(new RegExp(`(${escapedQuery})`, 'gi'));
  const lowerQuery = trimmed.toLowerCase();
  return parts.map((part, idx) =>
    part.toLowerCase() === lowerQuery
      ? <mark key={idx} className="bg-yellow-200 text-yellow-900 rounded px-0.5">{part}</mark>
      : part
  );
}

function buildIndex(state, activeCategory) {
  const items = [];
  const cat = activeCategory || 'herbicide';

  (state.trials || []).forEach(t => {
    const tCat = t.Category || 'herbicide';
    if (tCat !== cat) return;
    const obs = safeJsonParse(t.EfficacyDataJSON, []);
    const targetDetails = obs.flatMap(o => (o.weedDetails || o.targetDetails || []).map(w => w.species || w.name || w.target)).filter(Boolean);
    const targetVal = t.WeedSpecies || t.DiseaseTarget || t.PestTarget || t.NutrientTarget || t.BiostimulantTarget || t.Target || '';
    items.push({
      type: 'trial', id: t.ID,
      title: t.FormulationName || 'Unknown Trial',
      sub: [t.Location, t.Date ? new Date(t.Date).toLocaleDateString() : null, t.Result].filter(Boolean).join(' · '),
      tags: [t.FormulationName, t.Location, targetVal, t.Crop, t.InvestigatorName, t.Result, t.ID, ...targetDetails,
             ...targetVal.split(',').map(s => s.trim())].filter(Boolean),
      raw: t,
    });
  });

  (state.projects || []).forEach(p => {
    const pCat = p.Category || 'herbicide';
    if (pCat !== cat) return;
    const pTarget = p.TargetWeed || p.TargetDisease || p.TargetPest || p.TargetNutrient || p.TargetStress || p.Target || '';
    items.push({
      type: 'project', id: p.ID,
      title: p.Name || 'Unknown Project',
      sub: [p.Metric, pTarget, p.Crop, p.Location].filter(Boolean).join(' · '),
      tags: [p.Name, pTarget, p.Crop, p.Location, p.Metric].filter(Boolean),
      raw: p,
    });
  });

  (state.formulations || []).forEach(f => {
    const fCat = f.Category || 'herbicide';
    if (fCat !== cat) return;
    const ings = safeJsonParse(f.IngredientsJSON, []).map(i => i.name).filter(Boolean);
    items.push({
      type: 'formulation', id: f.ID,
      title: f.Name || 'Unknown Formulation',
      sub: ings.length > 0 ? `Ingredients: ${ings.slice(0, 3).join(', ')}` : f.Notes || '',
      tags: [f.Name, ...ings, f.Notes].filter(Boolean),
      raw: f,
    });
  });

  (state.ingredients || []).forEach(i => {
    const iCat = i.Category || 'herbicide';
    if (iCat !== cat) return;
    items.push({
      type: 'ingredient', id: i.ID,
      title: i.Name || 'Unknown Ingredient',
      sub: [i.Unit && `Unit: ${i.Unit}`, i.Cost && `Cost: ${i.Cost}`].filter(Boolean).join(' · '),
      tags: [i.Name, i.Unit].filter(Boolean),
      raw: i,
    });
  });

  (state.organisations || []).forEach(o => {
    const oCat = o.Category || 'herbicide';
    if (oCat !== cat) return;
    items.push({
      type: 'organisation', id: o.ID,
      title: o.Name || 'Unknown Organisation',
      sub: o.Description || '',
      tags: [o.Name, o.Description].filter(Boolean),
      raw: o,
    });
  });

  return items;
}

const MAX_RECENT = 8;

export default function SmartSearch({ onMenuClick }) {
  const rawTrials = useTrials();
  const rawProjects = useProjects();
  const rawFormulations = useFormulations();
  const rawIngredients = useIngredients();
  const rawOrganisations = useOrganisations();
  const rawActiveCategory = useActiveCategory();
  const { getAppState } = useAppActions();
  const state = useMemo(() => {
    const full = getAppState ? (getAppState() || {}) : {};
    return {
      trials: rawTrials,
      projects: rawProjects,
      formulations: rawFormulations,
      ingredients: rawIngredients,
      organisations: (rawOrganisations && rawOrganisations.length > 0) ? rawOrganisations : (full.organisations || []),
      activeCategory: rawActiveCategory,
    };
  }, [rawTrials, rawProjects, rawFormulations, rawIngredients, rawOrganisations, getAppState, rawActiveCategory]);
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [typeFilter, setTypeFilter] = useState('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState(() => {
    const saved = safeStorage.getJson('smartSearch_recent', []);
    return Array.isArray(saved) ? saved : [];
  });
  const inputRef = useRef(null);

  const activeCategory = state.activeCategory || 'herbicide';
  const catConfig = useMemo(() => getCategoryConfig(activeCategory), [activeCategory]);

  const index = useMemo(() => buildIndex(state, activeCategory), [state, activeCategory]);

  useEffect(() => {
    const q = deferredQuery.trim();
    if (q.length > 1) {
      const timeoutId = setTimeout(() => {
        setRecentSearches(prev => {
          if (prev[0] === q) return prev; // Avoid unnecessary state updates
          const updated = [q, ...prev.filter(s => s !== q)].slice(0, MAX_RECENT);
          safeStorage.setJson('smartSearch_recent', updated);
          return updated;
        });
      }, 500); // Debounce to avoid setting state too often inside effect

      return () => clearTimeout(timeoutId);
    }
  }, [deferredQuery]);

  const results = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/);
    return index
      .map(item => {
        const haystack = item.tags.join(' ').toLowerCase();
        const score = words.reduce((acc, w) => acc + (haystack.includes(w) ? 1 : 0), 0);
        return { ...item, score };
      })
      .filter(item => item.score > 0 && (typeFilter === 'all' || item.type === typeFilter))
      .sort((a, b) => b.score - a.score)
      .slice(0, 50);
  }, [deferredQuery, index, typeFilter]);

  const handleNavigate = useCallback((item) => {
    if (item.type === 'trial') {
      navigate(`/trials?focus=${item.id}`);
      return;
    }
    const routes = { trial: '/trials', project: '/projects', formulation: '/formulations', ingredient: '/ingredients', organisation: '/organisations' };
    navigate(routes[item.type] || '/');
  }, [navigate]);

  const handleSearch = (q) => {
    setQuery(q);
    setSelectedIndex(0);
  };

  // Keyboard navigation shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (!query) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => Math.min(prev + 1, results.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => Math.max(prev - 1, 0));
      } else if (e.key === 'Enter') {
        const clampedIdx = Math.min(selectedIndex, Math.max(0, results.length - 1));
        if (results[clampedIdx]) {
          e.preventDefault();
          handleNavigate(results[clampedIdx]);
        }
      } else if (e.key === 'Escape') {
        setQuery('');
        setSelectedIndex(0);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [results, selectedIndex, query, handleNavigate]);

  const counts = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return {};
    const words = q.split(/\s+/);
    const c = { trial: 0, project: 0, formulation: 0, ingredient: 0, organisation: 0 };
    index.forEach(item => {
      const haystack = item.tags.join(' ').toLowerCase();
      if (words.some(w => haystack.includes(w))) {
        c[item.type] = (c[item.type] || 0) + 1;
      }
    });
    return c;
  }, [deferredQuery, index]);

  const FILTERS = [
    { key: 'all', label: 'All' },
    { key: 'trial', label: 'Trials' },
    { key: 'project', label: 'Projects' },
    { key: 'formulation', label: 'Formulations' },
    { key: 'ingredient', label: 'Ingredients' },
    { key: 'organisation', label: 'Organisations' },
  ];

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50">
      <TopBar title="Smart Search" onMenuClick={onMenuClick} />

      <div className="flex-1 overflow-y-auto">
        {/* Search bar */}
        <div className="sticky top-0 z-10 bg-white border-b px-4 py-3 shadow-sm">
          <div className="max-w-3xl mx-auto">
            <div className="relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
              <input
                ref={inputRef}
                autoFocus
                type="text"
                value={query}
                onChange={e => handleSearch(e.target.value)}
                placeholder={`Search ${catConfig.name} trials, projects, formulations, ${catConfig.targetLabel?.toLowerCase() || 'targets'}, active ingredients…`}
                className="w-full pl-11 pr-10 py-3 text-sm border rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-slate-50"
              />
              {query && (
                <button onClick={() => { setQuery(''); setTypeFilter('all'); inputRef.current?.focus(); }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Type filters */}
            {query && (
              <div className="flex gap-2 mt-2 flex-wrap">
                {FILTERS.map(f => (
                  <button key={f.key} onClick={() => { setTypeFilter(f.key); setSelectedIndex(0); }}
                    className={`text-xs px-3 py-1 rounded-full font-semibold transition border ${typeFilter === f.key ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'}`}>
                    {f.label}{f.key !== 'all' && counts[f.key] !== undefined ? ` (${counts[f.key]})` : f.key === 'all' && deferredQuery ? ` (${results.length})` : ''}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="max-w-3xl mx-auto px-4 py-4 space-y-2">
          {!deferredQuery ? (
            <div className="text-center py-10 text-slate-400">
              <Search className="w-12 h-12 mx-auto mb-4 opacity-20" />
              <p className="font-semibold text-slate-500">Search across your {activeCategory} data</p>
              <p className="text-sm mt-2">Try: formulation name, target species, location, investigator, result rating…</p>
              {recentSearches.length > 0 && (
                <div className="mt-6 max-w-md mx-auto">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs font-bold text-slate-400 flex items-center gap-1"><Clock className="w-3 h-3" />Recent Searches</p>
                    <button onClick={() => { setRecentSearches([]); safeStorage.removeItem('smartSearch_recent'); }}
                      className="text-xs text-red-400 hover:text-red-600">Clear</button>
                  </div>
                  <div className="flex flex-wrap gap-2 justify-center">
                    {recentSearches.map(s => (
                      <button key={s} onClick={() => handleSearch(s)}
                        className="flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-200 rounded-full text-sm text-slate-600 hover:bg-slate-50 hover:border-emerald-300 transition font-medium">
                        <Clock className="w-3 h-3 text-slate-300" />{s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="mt-6 flex flex-wrap gap-2 justify-center">
                <p className="w-full text-xs text-slate-400 mb-1">Suggestions:</p>
                {['Excellent', 'Yield', 'Plot', 'Standard'].map(s => (
                  <button key={s} onClick={() => handleSearch(s)}
                    className="px-3 py-1.5 bg-white border border-slate-200 rounded-full text-sm text-slate-600 hover:bg-slate-50 hover:border-emerald-300 transition font-medium">
                    {s}
                  </button>
                ))}
              </div>
              <p className="text-xs text-slate-300 mt-6">{index.length} items indexed in active category · {activeCategory.toUpperCase()}</p>
            </div>
          ) : results.length === 0 ? (
            <div className="text-center py-16 text-slate-400">
              <Search className="w-10 h-10 mx-auto mb-3 opacity-20" />
              <p className="font-semibold">No results for "{deferredQuery}"</p>
              <p className="text-sm mt-1">Try different keywords or remove filters</p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between pb-1">
                <p className="text-xs text-slate-400 font-semibold">{results.length} result{results.length !== 1 ? 's' : ''} for "{deferredQuery}"</p>
                <span className="text-2xs text-slate-400">Use ↑↓ keys and Enter to navigate</span>
              </div>
              {results.map((item, idx) => {
                const cfg = TYPE_CONFIG[item.type];
                const Icon = cfg.icon;
                const isSelected = idx === selectedIndex;
                return (
                  <button 
                    key={`${item.type}-${item.id}`} 
                    onClick={() => handleNavigate(item)}
                    className={`w-full flex items-center gap-3 rounded-xl border p-4 transition text-left group ${
                      isSelected 
                        ? 'bg-emerald-50/70 border-emerald-300 ring-2 ring-emerald-100/50 shadow-md' 
                        : 'bg-white border-slate-100 hover:shadow-md hover:border-emerald-200'
                    }`}
                  >
                    <div className={`p-2.5 rounded-xl shrink-0 ${cfg.color}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${cfg.color}`}>{cfg.label}</span>
                      </div>
                      <p className="text-sm font-semibold text-slate-800 truncate">
                        {renderHighlightedText(item.title, deferredQuery.trim())}
                      </p>
                      {item.sub && (
                        <p className="text-xs text-slate-400 truncate mt-0.5">
                          {renderHighlightedText(item.sub, deferredQuery.trim())}
                        </p>
                      )}
                    </div>
                    <span className={`text-xs font-semibold shrink-0 transition ${isSelected ? 'text-emerald-600 opacity-100' : 'text-emerald-600 opacity-0 group-hover:opacity-100'}`}>View →</span>
                  </button>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}