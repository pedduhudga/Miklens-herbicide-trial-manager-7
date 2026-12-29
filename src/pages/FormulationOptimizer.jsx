import { useState, useMemo } from 'react';
import {
  useTrials,
  useFormulations,
  useIngredients,
  useActiveCategory,
  useAppActions
} from '../hooks/useAppState.jsx';
import { useAuth } from '../hooks/useAuth.js';
import TopBar from '../components/TopBar.jsx';
import { getCategoryConfig } from '../utils/categoryConfig.js';
import { safeJsonParse } from '../utils/helpers.js';
import { addFormulation, validateCategoryDataOperation } from '../services/dataLayer.js';
import { toastService } from '../services/toastService.js';
import { analyzeFormulationPortfolio } from '../utils/formulationIntelligence.js';
import {
  analyzeIngredientEffects,
  predictFormulationOutcome,
  generateOptimizationProposals
} from '../utils/formulationOptimizer.js';
import {
  Wand2,
  FlaskConical,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  Plus,
  Trash2,
  Save,
  Search,
  Layers,
  Award,
  DollarSign,
  Sliders,
  ArrowUpDown,
  Beaker
} from 'lucide-react';

const DEFAULT_TARGETS_BY_CAT = {
  herbicide: { targetDosage: 25, targetUnit: 'ml/L', targetEfficacy: 85 },
  fungicide: { targetDosage: 2, targetUnit: 'g/L', targetEfficacy: 85 },
  pesticide: { targetDosage: 2, targetUnit: 'ml/L', targetEfficacy: 85 },
  nutrition: { targetDosage: 5, targetUnit: 'ml/L', targetEfficacy: 20 },
  biostimulant: { targetDosage: 3, targetUnit: 'ml/L', targetEfficacy: 20 }
};

const QUADRANT_BADGES = {
  star: { label: 'Star', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  dosage_gap: { label: 'Dosage Gap', cls: 'bg-amber-100 text-amber-800 border-amber-200' },
  cost_heavy: { label: 'Cost-Heavy', cls: 'bg-rose-100 text-rose-800 border-rose-200' },
  pending: { label: 'Pending evaluation', cls: 'bg-sky-100 text-sky-800 border-sky-200' },
  underperforming: { label: 'Underperforming', cls: 'bg-slate-100 text-slate-600 border-slate-200' }
};

const CONFIDENCE_BADGES = {
  High: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Medium: 'bg-sky-50 text-sky-700 border-sky-200',
  Low: 'bg-amber-50 text-amber-700 border-amber-200'
};

const UNIT_OPTIONS = ['ml/L', 'g/L', 'L/ha', 'kg/ha', 'ml/10L'];

export default function FormulationOptimizer({ onMenuClick }) {
  const rawTrials = useTrials();
  const rawFormulations = useFormulations();
  const rawIngredientsList = useIngredients();
  const trials = useMemo(() => rawTrials || [], [rawTrials]);
  const formulations = useMemo(() => rawFormulations || [], [rawFormulations]);
  const ingredientsList = useMemo(() => rawIngredientsList || [], [rawIngredientsList]);
  const activeCategory = useActiveCategory() || 'herbicide';
  const { updateState, getAppState } = useAppActions();
  const { isViewer, user } = useAuth();

  const catConfig = getCategoryConfig(activeCategory);
  const isGrowthCat = activeCategory === 'nutrition' || activeCategory === 'biostimulant';

  const [targetsByCat, setTargetsByCat] = useState(DEFAULT_TARGETS_BY_CAT);
  const activeTarget = targetsByCat[activeCategory] || DEFAULT_TARGETS_BY_CAT.herbicide;

  const updateTarget = (patch) => {
    setTargetsByCat(prev => ({
      ...prev,
      [activeCategory]: {
        ...(prev[activeCategory] || DEFAULT_TARGETS_BY_CAT.herbicide),
        ...patch
      }
    }));
  };

  const [activeTab, setActiveTab] = useState('portfolio'); // 'portfolio' | 'ingredients' | 'workbench'
  const [quadrantFilter, setQuadrantFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('quadrant'); // 'quadrant' | 'efficacy' | 'ed90' | 'gap' | 'cost' | 'n'
  const [roleFilter, setRoleFilter] = useState('all');

  // Workbench state
  const [selectedFormulaId, setSelectedFormulaId] = useState('');
  const [draftName, setDraftName] = useState('');
  const [draftCode, setDraftCode] = useState('');
  const [draftNotes, setDraftNotes] = useState('');
  const [draftIngredients, setDraftIngredients] = useState([]);
  const [newIngName, setNewIngName] = useState('');
  const [newIngQty, setNewIngQty] = useState('25');
  const [newIngUnit, setNewIngUnit] = useState('ml');
  const [proposalsResult, setProposalsResult] = useState(null);
  const [isSavingDraft, setIsSavingDraft] = useState(false);

  const categoryIngredients = useMemo(() => {
    return (ingredientsList || []).filter(
      i => !i.Category || String(i.Category).toLowerCase() === activeCategory
    );
  }, [ingredientsList, activeCategory]);

  const portfolio = useMemo(() => {
    return analyzeFormulationPortfolio({
      trials,
      formulations,
      ingredients: ingredientsList,
      category: activeCategory,
      targetDosage: activeTarget.targetDosage,
      targetUnit: activeTarget.targetUnit,
      targetEfficacy: activeTarget.targetEfficacy
    });
  }, [trials, formulations, ingredientsList, activeCategory, activeTarget]);

  const ingredientEffects = useMemo(() => {
    return analyzeIngredientEffects({
      portfolio,
      trials,
      formulations,
      ingredients: ingredientsList,
      category: activeCategory,
      targetDosage: activeTarget.targetDosage,
      targetUnit: activeTarget.targetUnit
    });
  }, [portfolio, trials, formulations, ingredientsList, activeCategory, activeTarget]);

  const filteredPortfolioRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const rows = portfolio.formulations.filter(row => {
      if (quadrantFilter !== 'all' && row.quadrant !== quadrantFilter) return false;
      if (q) {
        const matchName = (row.formulationName || '').toLowerCase().includes(q);
        const matchCode = (row.code || '').toLowerCase().includes(q);
        const matchIng = (row.ingredients || []).some(i => String(i.name || '').toLowerCase().includes(q));
        if (!matchName && !matchCode && !matchIng) return false;
      }
      return true;
    });

    const sorted = [...rows];
    if (sortBy === 'efficacy') {
      sorted.sort((a, b) => (b.weightedEfficacy ?? -1) - (a.weightedEfficacy ?? -1));
    } else if (sortBy === 'ed90') {
      sorted.sort((a, b) => (a.ed90 ?? Infinity) - (b.ed90 ?? Infinity));
    } else if (sortBy === 'gap') {
      sorted.sort((a, b) => (b.dosageGapRatio ?? -1) - (a.dosageGapRatio ?? -1));
    } else if (sortBy === 'cost') {
      sorted.sort((a, b) => (a.costAtEd90 ?? a.costPerLiter ?? Infinity) - (b.costAtEd90 ?? b.costPerLiter ?? Infinity));
    } else if (sortBy === 'n') {
      sorted.sort((a, b) => b.n - a.n);
    }
    return sorted;
  }, [portfolio.formulations, quadrantFilter, searchQuery, sortBy]);

  const filteredIngredientEffects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ingredientEffects.ingredients.filter(item => {
      if (roleFilter !== 'all' && item.role !== roleFilter) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [ingredientEffects.ingredients, roleFilter, searchQuery]);

  const selectedBaseRow = useMemo(() => {
    if (!selectedFormulaId) return null;
    return portfolio.formulations.find(f => String(f.formulationId) === String(selectedFormulaId)) || null;
  }, [portfolio.formulations, selectedFormulaId]);

  const livePrediction = useMemo(() => {
    return predictFormulationOutcome({
      draftIngredients,
      formulations,
      trials,
      ingredients: ingredientsList,
      category: activeCategory,
      targetDosage: activeTarget.targetDosage,
      targetUnit: activeTarget.targetUnit,
      portfolio,
      ingredientEffects
    });
  }, [draftIngredients, formulations, trials, ingredientsList, activeCategory, activeTarget, portfolio, ingredientEffects]);

  const loadFormulationIntoWorkbench = (row, autoGenerate = false) => {
    if (!row) {
      setSelectedFormulaId('');
      setDraftName('');
      setDraftCode('');
      setDraftNotes('');
      setDraftIngredients([]);
      setProposalsResult(null);
      return;
    }
    const parsedIngs = Array.isArray(row.ingredients) && row.ingredients.length > 0
      ? row.ingredients
      : safeJsonParse(row.IngredientsJSON, []);
    const clean = (Array.isArray(parsedIngs) ? parsedIngs : []).map(i => ({
      name: String(i.name || i.Name || i.IngredientName || '').trim(),
      quantity: Number(i.quantity ?? i.qty) || 0,
      unit: String(i.unit || 'ml').trim() || 'ml'
    })).filter(i => i.name);

    setSelectedFormulaId(String(row.formulationId));
    setDraftName(`${row.formulationName} (Optimized Draft)`);
    setDraftCode(row.code ? `${row.code}-OPT` : '');
    setDraftNotes(`Optimized from ${row.formulationName} for target ${activeTarget.targetDosage} ${activeTarget.targetUnit}.`);
    setDraftIngredients(clean);
    setActiveTab('workbench');

    if (autoGenerate) {
      const propRes = generateOptimizationProposals({
        formulation: row.formulationName,
        portfolio,
        ingredientEffects,
        trials,
        formulations,
        ingredients: ingredientsList,
        category: activeCategory,
        targetDosage: activeTarget.targetDosage,
        targetUnit: activeTarget.targetUnit
      });
      setProposalsResult(propRes);
    } else {
      setProposalsResult(null);
    }
  };

  const handleAutoSuggest = () => {
    if (!selectedBaseRow) {
      toastService.show({ msg: 'Select a base formulation first to generate proposals.', type: 'info' });
      return;
    }
    const propRes = generateOptimizationProposals({
      formulation: selectedBaseRow.formulationName,
      portfolio,
      ingredientEffects,
      trials,
      formulations,
      ingredients: ingredientsList,
      category: activeCategory,
      targetDosage: activeTarget.targetDosage,
      targetUnit: activeTarget.targetUnit
    });
    setProposalsResult(propRes);
    toastService.show({ msg: `Generated ${propRes.proposals.length} grounded proposals.`, type: 'success' });
  };

  const handleApplyProposal = (proposal) => {
    if (!Array.isArray(proposal?.proposedIngredients)) return;
    setDraftIngredients(proposal.proposedIngredients.map(i => ({ ...i })));
    setDraftNotes(`${proposal.title}: ${proposal.rationale}`);
    toastService.show({ msg: `Applied "${proposal.title}" to workbench.`, type: 'success' });
  };

  const handleAddDraftIngredient = () => {
    const cleanName = newIngName.trim();
    if (!cleanName) return;
    const qty = Math.max(0, parseFloat(newIngQty) || 0);
    setDraftIngredients(prev => [...prev, { name: cleanName, quantity: qty, unit: newIngUnit || 'ml' }]);
    setNewIngName('');
  };

  const handleUpdateDraftIng = (idx, field, val) => {
    setDraftIngredients(prev =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: field === 'quantity' ? Math.max(0, Number(val) || 0) : val } : item))
    );
  };

  const handleRemoveDraftIng = (idx) => {
    setDraftIngredients(prev => prev.filter((_, i) => i !== idx));
  };

  const handleSaveDraftFormulation = async () => {
    if (isViewer) {
      toastService.show({ msg: 'Viewers cannot create new formulations.', type: 'error' });
      return;
    }
    const name = draftName.trim();
    if (!name) {
      toastService.show({ msg: 'Please enter a name for the new draft formulation.', type: 'error' });
      return;
    }
    if (draftIngredients.length === 0) {
      toastService.show({ msg: 'Add at least one ingredient before saving.', type: 'error' });
      return;
    }

    const nowISO = new Date().toISOString();
    const currentUid = user?.uid || user?.ID || user?.id || getAppState()?.auth?.uid || undefined;
    const payload = {
      ID: `OPT_${Date.now()}`,
      Category: activeCategory,
      Name: name,
      Code: draftCode.trim() || `F-${activeCategory.slice(0, 3).toUpperCase()}-OPT`,
      Notes: draftNotes.trim(),
      IngredientsJSON: JSON.stringify(draftIngredients),
      EstimatedCost: livePrediction.costPerLiter || 0,
      ModeOfAction: (livePrediction.moaGroups || []).join(', '),
      CreatedAt: nowISO,
      UpdatedAt: nowISO,
      ...(currentUid ? { CreatedBy: currentUid } : {})
    };

    try {
      await validateCategoryDataOperation('addFormulation', payload, getAppState);
    } catch (validationError) {
      if (validationError?.validationError) {
        const { showCategoryValidationToast } = await import('../components/CategoryValidationAlert.jsx');
        showCategoryValidationToast(validationError);
        return;
      }
    }

    const prevForms = getAppState()?.formulations || formulations || [];
    const nextForms = [payload, ...prevForms];
    setIsSavingDraft(true);
    updateState({ formulations: nextForms });

    try {
      await addFormulation(payload, getAppState);
      toastService.show({ msg: `Saved draft formulation "${name}"`, type: 'success' });
    } catch {
      updateState({ formulations: prevForms });
      toastService.show({ msg: 'Failed to save draft formulation.', type: 'error' });
    } finally {
      setIsSavingDraft(false);
    }
  };

  const costDeltaPerL = selectedBaseRow && livePrediction.costPerLiter > 0
    ? Number((livePrediction.costPerLiter - (selectedBaseRow.costPerLiter || 0)).toFixed(2))
    : null;

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50/70">
      <TopBar onMenuClick={onMenuClick} />

      <div className="flex-1 overflow-y-auto pb-24 md:pb-10">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-5 space-y-5">
        {/* Header */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 shadow-xs"
              style={{ background: catConfig.color.hexLight, color: catConfig.color.hex }}
            >
              <Wand2 className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                  Formulation Intelligence & Cost-Dosage Optimizer
                </h1>
                <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${catConfig.color.badge}`}>
                  {catConfig.name}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                Confounds-weighted cross-trial portfolio scoring, ED90 dosage-gap detection, ingredient attribution, and grounded reformulation lab.
              </p>
            </div>
          </div>

          {/* Target Bar */}
          <div className="flex flex-wrap items-end gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200/70">
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Target Dosage
              </label>
              <input
                type="number"
                min="0.1"
                step="0.5"
                value={activeTarget.targetDosage}
                onChange={(e) => updateTarget({ targetDosage: Math.max(0.1, parseFloat(e.target.value) || 0.1) })}
                className="w-24 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Unit
              </label>
              <select
                value={activeTarget.targetUnit}
                onChange={(e) => updateTarget({ targetUnit: e.target.value })}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-sm font-semibold text-slate-700"
              >
                {UNIT_OPTIONS.map(u => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                {isGrowthCat ? 'Target Gain %' : 'Target Efficacy %'}
              </label>
              <input
                type="number"
                min="1"
                max="200"
                value={activeTarget.targetEfficacy}
                onChange={(e) => updateTarget({ targetEfficacy: Math.max(1, parseFloat(e.target.value) || 85) })}
                className="w-24 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs">
            <div className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1.5">
              <FlaskConical className="w-3.5 h-3.5 text-slate-400" /> Portfolio Size
            </div>
            <div className="text-2xl font-extrabold text-slate-900 mt-1">{portfolio.totalFormulations}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{portfolio.totalTrialsEvaluated} category trials</div>
          </div>
          <div className="bg-white rounded-xl border border-emerald-200 p-3.5 shadow-2xs">
            <div className="text-[11px] font-bold text-emerald-700 uppercase flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5" /> Stars
            </div>
            <div className="text-2xl font-extrabold text-emerald-700 mt-1">{portfolio.quadrantCounts.star}</div>
            <div className="text-[11px] text-emerald-600/80 mt-0.5">Hits target & cost-fit</div>
          </div>
          <div className="bg-white rounded-xl border border-amber-200 p-3.5 shadow-2xs">
            <div className="text-[11px] font-bold text-amber-700 uppercase flex items-center gap-1.5">
              <TrendingDown className="w-3.5 h-3.5" /> Dosage-Gap
            </div>
            <div className="text-2xl font-extrabold text-amber-700 mt-1">{portfolio.quadrantCounts.dosage_gap}</div>
            <div className="text-[11px] text-amber-600/80 mt-0.5">Need ED90 reduction</div>
          </div>
          <div className="bg-white rounded-xl border border-rose-200 p-3.5 shadow-2xs">
            <div className="text-[11px] font-bold text-rose-700 uppercase flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" /> Cost-Heavy
            </div>
            <div className="text-2xl font-extrabold text-rose-700 mt-1">{portfolio.quadrantCounts.cost_heavy}</div>
            <div className="text-[11px] text-rose-600/80 mt-0.5">&gt;1.25× median cost/L</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs col-span-2 sm:col-span-1">
            <div className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1.5">
              <DollarSign className="w-3.5 h-3.5 text-slate-400" /> Avg Cost @ Target
            </div>
            <div className="text-2xl font-extrabold text-slate-900 mt-1">
              ₹{portfolio.avgCostAtTargetDose.toFixed(2)}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              at {activeTarget.targetDosage} {activeTarget.targetUnit}
            </div>
          </div>
        </div>

        {/* Navigation Tabs + Search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('portfolio')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center gap-1.5 transition ${
                activeTab === 'portfolio' ? `${catConfig.color.badge} shadow-2xs` : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Layers className="w-4 h-4" /> Portfolio & Quadrants
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ingredients')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center gap-1.5 transition ${
                activeTab === 'ingredients' ? `${catConfig.color.badge} shadow-2xs` : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <TrendingUp className="w-4 h-4" /> Ingredient Lift ({ingredientEffects.ingredients.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('workbench')}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center gap-1.5 transition ${
                activeTab === 'workbench' ? `${catConfig.color.badge} shadow-2xs` : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Sliders className="w-4 h-4" /> What-If Workbench
            </button>
          </div>

          {activeTab !== 'workbench' && (
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search formulation or ingredient..."
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          )}
        </div>

        {/* TAB 1: PORTFOLIO & QUADRANTS */}
        {activeTab === 'portfolio' && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'all', label: `All (${portfolio.totalFormulations})` },
                  { id: 'star', label: `Stars (${portfolio.quadrantCounts.star})` },
                  { id: 'dosage_gap', label: `Dosage Gap (${portfolio.quadrantCounts.dosage_gap})` },
                  { id: 'cost_heavy', label: `Cost-Heavy (${portfolio.quadrantCounts.cost_heavy})` },
                  { id: 'underperforming', label: `Underperforming (${portfolio.quadrantCounts.underperforming})` }
                ].map(pill => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setQuadrantFilter(pill.id)}
                    className={`px-3 py-1 rounded-full text-xs font-bold border transition ${
                      quadrantFilter === pill.id
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 text-xs">
                <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-slate-50 font-semibold text-slate-700"
                >
                  <option value="quadrant">Sort: Quadrant Priority</option>
                  <option value="efficacy">Sort: Weighted Efficacy</option>
                  <option value="ed90">Sort: Lowest ED90</option>
                  <option value="gap">Sort: Largest Dosage Gap</option>
                  <option value="cost">Sort: Lowest Cost</option>
                  <option value="n">Sort: Sample Size (n)</option>
                </select>
              </div>
            </div>

            {filteredPortfolioRows.length === 0 ? (
              <div className="p-10 text-center text-slate-500 text-sm">
                No formulations matched the active category and filters. Log trials or switch categories above.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/90 text-[11px] font-bold uppercase text-slate-500 border-b border-slate-200">
                      <th className="py-3 px-4">Formulation</th>
                      <th className="py-3 px-3">Quadrant</th>
                      <th className="py-3 px-3">Weighted Eff.</th>
                      <th className="py-3 px-3">ED90</th>
                      <th className="py-3 px-3">Dosage Gap</th>
                      <th className="py-3 px-3">Cost / L</th>
                      <th className="py-3 px-3">Cost @ ED90</th>
                      <th className="py-3 px-3">Sample (n)</th>
                      <th className="py-3 px-3">Confounders</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                    {filteredPortfolioRows.map(row => {
                      const qBadge = QUADRANT_BADGES[row.quadrant] || QUADRANT_BADGES.underperforming;
                      const confBadge = CONFIDENCE_BADGES[row.confidence] || CONFIDENCE_BADGES.Low;
                      return (
                        <tr key={row.formulationId} className="hover:bg-slate-50/70 transition">
                          <td className="py-3 px-4">
                            <div className="font-bold text-slate-900">{row.formulationName}</div>
                            {row.code && <div className="text-[11px] text-slate-400">{row.code}</div>}
                          </td>
                          <td className="py-3 px-3">
                            <span className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${qBadge.cls}`}>
                              {qBadge.label}
                            </span>
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-800">
                            {row.pendingEvaluation ? (
                              <span className="text-xs font-semibold text-sky-700">Pending (0d)</span>
                            ) : (
                              row.weightedEfficacy !== null ? `${row.weightedEfficacy}%` : '—'
                            )}
                          </td>
                          <td className="py-3 px-3 font-semibold text-slate-700">
                            {row.ed90 !== null
                              ? `${row.ed90} ${activeTarget.targetUnit}`
                              : (row.avgTestedDosage != null ? `tested @ ${row.avgTestedDosage} ${activeTarget.targetUnit}` : '—')}
                          </td>
                          <td className="py-3 px-3">
                            {row.dosageGapRatio !== null ? (
                              <span className={`font-bold ${row.dosageGapRatio > 1.15 ? 'text-amber-700' : 'text-emerald-700'}`}>
                                {row.dosageGapRatio.toFixed(2)}×
                              </span>
                            ) : '—'}
                          </td>
                          <td className="py-3 px-3 font-semibold text-slate-700">
                            {row.costPerLiter > 0 ? `₹${row.costPerLiter.toFixed(2)}` : '—'}
                          </td>
                          <td className="py-3 px-3 font-semibold text-slate-700">
                            {row.costAtEd90 !== null ? `₹${row.costAtEd90.toFixed(2)}` : '—'}
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-slate-800">n={row.n}</span>
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${confBadge}`}>
                                {row.confidence}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-3 max-w-[180px]">
                            {row.confounderFlags.length > 0 ? (
                              <span
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 truncate max-w-full"
                                title={row.confounderFlags.join(', ')}
                              >
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                {row.confounderFlags.length} flag(s)
                              </span>
                            ) : (
                              <span className="text-[11px] text-emerald-700 font-semibold">Clean</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => loadFormulationIntoWorkbench(row, true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold transition"
                            >
                              <Wand2 className="w-3.5 h-3.5" /> Optimize
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: INGREDIENT LIFT LEADERBOARD */}
        {activeTab === 'ingredients' && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {['all', 'active', 'surfactant/adjuvant', 'solvent', 'stabilizer', 'nutrient/bio-active'].map(r => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRoleFilter(r)}
                    className={`px-3 py-1 rounded-full text-xs font-bold border capitalize transition ${
                      roleFilter === r
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <span className="text-xs text-slate-400">
                Comparing trials containing each ingredient vs portfolio baseline at {activeTarget.targetDosage} {activeTarget.targetUnit}
              </span>
            </div>

            {filteredIngredientEffects.length === 0 ? (
              <div className="p-10 text-center text-slate-500 text-sm">
                No cross-trial ingredient attribution records yet in {catConfig.name}. Link ingredients inside Formulations first.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/90 text-[11px] font-bold uppercase text-slate-500 border-b border-slate-200">
                      <th className="py-3 px-4">Ingredient</th>
                      <th className="py-3 px-3">Role</th>
                      <th className="py-3 px-3">Avg Eff @ Target</th>
                      <th className="py-3 px-3">Efficacy Lift</th>
                      <th className="py-3 px-3">ED90 Shift</th>
                      <th className="py-3 px-3">Cost Impact / L</th>
                      <th className="py-3 px-3">Sample (n)</th>
                      <th className="py-3 px-4">Signals</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                    {filteredIngredientEffects.map(item => (
                      <tr key={item.ingredientKey} className="hover:bg-slate-50/70 transition">
                        <td className="py-3 px-4 font-bold text-slate-900">{item.name}</td>
                        <td className="py-3 px-3">
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 capitalize">
                            {item.role}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-800">
                          {item.avgEfficacyAtTarget !== null ? `${item.avgEfficacyAtTarget}%` : '—'}
                        </td>
                        <td className="py-3 px-3 font-bold">
                          {item.efficacyLiftAtTarget !== null ? (
                            <span className={item.efficacyLiftAtTarget >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                              {item.efficacyLiftAtTarget >= 0 ? `+${item.efficacyLiftAtTarget}%` : `${item.efficacyLiftAtTarget}%`}
                            </span>
                          ) : '—'}
                        </td>
                        <td className="py-3 px-3 font-bold">
                          {item.ed90Shift !== null ? (
                            <span className={item.ed90Shift <= 0 ? 'text-emerald-700' : 'text-amber-700'}>
                              {item.ed90Shift > 0 ? `+${item.ed90Shift}` : item.ed90Shift} {activeTarget.targetUnit}
                            </span>
                          ) : '—'}
                        </td>
                        <td className="py-3 px-3 text-slate-700 font-semibold">
                          {item.costContributionPerL > 0 ? `₹${item.costContributionPerL.toFixed(2)}` : '—'}
                        </td>
                        <td className="py-3 px-3">
                          <span className="font-bold text-slate-800">n={item.n}</span>{' '}
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${CONFIDENCE_BADGES[item.confidence]}`}>
                            {item.confidence}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          {item.diminishingReturns ? (
                            <span
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200"
                              title={item.diminishingReturnsNote}
                            >
                              <AlertTriangle className="w-3 h-3" /> Over-dosing signal
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">Eff. Score {item.costEfficiencyScore}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: INTERACTIVE "WHAT-IF" OPTIMIZER WORKBENCH */}
        {activeTab === 'workbench' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Column: Recipe Builder & Auto-Proposals */}
            <div className="lg:col-span-7 space-y-5">
              <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex-1">
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Base Formulation
                    </label>
                    <select
                      value={selectedFormulaId}
                      onChange={(e) => {
                        const val = e.target.value;
                        const row = portfolio.formulations.find(f => String(f.formulationId) === val);
                        loadFormulationIntoWorkbench(row || null, false);
                      }}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800"
                    >
                      <option value="">— Start Blank Draft —</option>
                      {portfolio.formulations.map(f => (
                        <option key={f.formulationId} value={f.formulationId}>
                          {f.formulationName} ({QUADRANT_BADGES[f.quadrant]?.label || 'Tracked'}, n={f.n})
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleAutoSuggest}
                    className="sm:mt-5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 shadow-xs transition shrink-0"
                  >
                    <Sparkles className="w-4 h-4 text-amber-300" /> Auto-Suggest Optimizations
                  </button>
                </div>

                {/* Draft Metadata */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Draft Name
                    </label>
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      placeholder="e.g. HerbiGap v2 + Silicone"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Code
                    </label>
                    <input
                      type="text"
                      value={draftCode}
                      onChange={(e) => setDraftCode(e.target.value)}
                      placeholder="e.g. F-HER-OPT1"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800"
                    />
                  </div>
                </div>

                {/* Ingredient Rows */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase text-slate-500">Draft Recipe Ingredients</span>
                    <span className="text-xs text-slate-400">{draftIngredients.length} component(s)</span>
                  </div>

                  {draftIngredients.length === 0 ? (
                    <div className="p-4 bg-slate-50 border border-dashed border-slate-200 rounded-xl text-xs text-slate-500 text-center">
                      Pick a base formulation above or add ingredients from your {catConfig.name} inventory below.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {draftIngredients.map((ing, idx) => (
                        <div key={`${ing.name}_${idx}`} className="flex flex-wrap sm:flex-nowrap items-center gap-2 bg-slate-50 p-2 rounded-xl border border-slate-200">
                          <input
                            type="text"
                            value={ing.name}
                            onChange={(e) => handleUpdateDraftIng(idx, 'name', e.target.value)}
                            list="optimizer-ingredient-options"
                            className="flex-1 min-w-[140px] px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800"
                          />
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={ing.quantity}
                            onChange={(e) => handleUpdateDraftIng(idx, 'quantity', e.target.value)}
                            className="w-20 px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800"
                          />
                          <select
                            value={ing.unit}
                            onChange={(e) => handleUpdateDraftIng(idx, 'unit', e.target.value)}
                            className="w-20 px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700"
                          >
                            {['ml', 'gm', 'g', 'L', 'kg', 'mg'].map(u => <option key={u} value={u}>{u}</option>)}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleRemoveDraftIng(idx)}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition"
                            aria-label="Remove ingredient"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Add Ingredient Row */}
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-2 border-t border-slate-100">
                    <input
                      type="text"
                      value={newIngName}
                      onChange={(e) => setNewIngName(e.target.value)}
                      list="optimizer-ingredient-options"
                      placeholder="Select or type ingredient..."
                      className="flex-1 min-w-[150px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800"
                    />
                    <datalist id="optimizer-ingredient-options">
                      {categoryIngredients.map(i => (
                        <option key={i.ID || i.Name} value={i.Name} />
                      ))}
                    </datalist>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={newIngQty}
                      onChange={(e) => setNewIngQty(e.target.value)}
                      className="w-20 px-2.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                    />
                    <select
                      value={newIngUnit}
                      onChange={(e) => setNewIngUnit(e.target.value)}
                      className="w-20 px-2 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700"
                    >
                      {['ml', 'gm', 'g', 'L', 'kg', 'mg'].map(u => <option key={u} value={u}>{u}</option>)}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddDraftIngredient}
                      className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 transition"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add
                    </button>
                  </div>
                </div>

                <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-100">
                  <input
                    type="text"
                    value={draftNotes}
                    onChange={(e) => setDraftNotes(e.target.value)}
                    placeholder="Optimization notes..."
                    className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700"
                  />
                  <button
                    type="button"
                    disabled={isViewer || isSavingDraft}
                    onClick={handleSaveDraftFormulation}
                    className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition shrink-0 ${
                      isViewer
                        ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                    }`}
                  >
                    <Save className="w-4 h-4" />
                    {isSavingDraft ? 'Saving...' : 'Save as New Draft Formulation'}
                  </button>
                </div>
              </div>

              {/* Auto-Suggested Proposals */}
              {proposalsResult?.proposals?.length > 0 && (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-5 space-y-3">
                  <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-500" />
                    Grounded Optimization Proposals for {proposalsResult.formulationName}
                  </h3>

                  <div className="space-y-3">
                    {proposalsResult.proposals.map(prop => (
                      <div key={prop.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs sm:text-sm font-bold text-slate-900">{prop.title}</span>
                          {prop.proposedIngredients && (
                            <button
                              type="button"
                              onClick={() => handleApplyProposal(prop)}
                              className="px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[11px] font-bold transition"
                            >
                              Apply to Workbench
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">{prop.rationale}</p>

                        {prop.arms && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                            {prop.arms.map(a => (
                              <div key={a.arm} className="text-[11px] bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 flex justify-between">
                                <span className="font-bold text-slate-700">{a.arm}. {a.label}</span>
                                <span className="text-slate-500">{a.dosage}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Live In-Silico Prediction Telemetry */}
            <div className="lg:col-span-5 space-y-5">
              <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <Beaker className="w-4 h-4 text-emerald-600" />
                    In-Silico Outcome Prediction
                  </h3>
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded border ${CONFIDENCE_BADGES[livePrediction.confidence]}`}>
                    {livePrediction.confidence} Confidence (n={livePrediction.n})
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                    <div className="text-[10px] font-bold uppercase text-emerald-700">
                      Predicted @ {activeTarget.targetDosage} {activeTarget.targetUnit}
                    </div>
                    <div className="text-2xl font-extrabold text-emerald-900 mt-1">
                      {livePrediction.predictedEfficacyAtTarget.estimate !== null
                        ? `${livePrediction.predictedEfficacyAtTarget.estimate}%`
                        : '—'}
                    </div>
                    <div className="text-[11px] text-emerald-700 mt-0.5">
                      {livePrediction.predictedEfficacyAtTarget.min !== null
                        ? `Range ${livePrediction.predictedEfficacyAtTarget.min}% – ${livePrediction.predictedEfficacyAtTarget.max}%`
                        : 'Add matching historical ingredients'}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200">
                    <div className="text-[10px] font-bold uppercase text-indigo-700">Predicted ED90</div>
                    <div className="text-2xl font-extrabold text-indigo-900 mt-1">
                      {livePrediction.predictedEd90 !== null
                        ? `${livePrediction.predictedEd90} ${activeTarget.targetUnit}`
                        : '—'}
                    </div>
                    <div className="text-[11px] text-indigo-700 mt-0.5">
                      {livePrediction.predictedEd90 !== null
                        ? `Gap: ${(livePrediction.predictedEd90 / activeTarget.targetDosage).toFixed(2)}×`
                        : 'Requires multi-dose analogs'}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Draft Cost / L</div>
                    <div className="text-xl font-extrabold text-slate-900 mt-1">
                      ₹{livePrediction.costPerLiter.toFixed(2)}
                    </div>
                    {costDeltaPerL !== null && (
                      <div className={`text-[11px] font-bold mt-0.5 ${costDeltaPerL <= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {costDeltaPerL > 0 ? `+₹${costDeltaPerL}` : `-₹${Math.abs(costDeltaPerL)}`} vs base
                      </div>
                    )}
                  </div>

                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Cost @ Target Dose</div>
                    <div className="text-xl font-extrabold text-slate-900 mt-1">
                      ₹{livePrediction.costAtTargetDose.toFixed(2)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {livePrediction.moaGroups.length} MoA group(s) detected
                    </div>
                  </div>
                </div>

                {/* Synergy & Antagonism Alerts */}
                {livePrediction.synergyAndAntagonismAlerts.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <span className="text-[11px] font-bold uppercase text-slate-500">Synergy & Compatibility</span>
                    {livePrediction.synergyAndAntagonismAlerts.map((alert, i) => (
                      <div
                        key={i}
                        className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
                          alert.type === 'antagonism'
                            ? 'bg-rose-50 border-rose-200 text-rose-800'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        }`}
                      >
                        {alert.type === 'antagonism' ? (
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <div className="font-bold">{alert.title}</div>
                          {alert.detail && <div className="text-[11px] opacity-90">{alert.detail}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Closest Historical Proof Trials */}
                <div className="space-y-2 pt-1">
                  <span className="text-[11px] font-bold uppercase text-slate-500">
                    Closest Historical Proof Analogs
                  </span>
                  {livePrediction.supportingAnalogTrials.length === 0 ? (
                    <div className="text-xs text-slate-400 italic">
                      No matching analog formulations found with logged trials in {catConfig.name}.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {livePrediction.supportingAnalogTrials.map(a => (
                        <div key={a.formulationId} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-800">{a.formulationName}</div>
                            <div className="text-[11px] text-slate-500">
                              {a.similarityPct}% recipe match • n={a.n} trials
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="font-bold text-emerald-700">{a.weightedEfficacy}%</div>
                            {a.ed90 !== null && (
                              <div className="text-[10px] text-slate-500">ED90: {a.ed90}</div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
