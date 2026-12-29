import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Sparkles, FlaskConical, PlusCircle, Check, Loader2, DollarSign, Target, ShieldCheck, Zap, Layers, Leaf, Trash2, RefreshCw, AlertTriangle, Plus, Rocket } from 'lucide-react';
import { getCategoryConfig } from '../utils/categoryConfig.js';
import { calculateFormulationCost } from '../utils/costUtils.js';
import { _callGeminiApiWithRetries } from '../services/ai.js';
import { DEFAULT_GEMINI_MODEL } from '../utils/aiConstants.js';
import { useAuth, useTrials, useFormulations, useAppActions } from '../hooks/useAppState.jsx';
import { useConfirm } from './ConfirmDialogProvider.jsx';
import { addFormulation, validateCategoryDataOperation } from '../services/dataLayer.js';
import { findDuplicateFormulation } from '../utils/formulationDuplicateUtils.js';
import { analyzeFormulationSynergy } from '../utils/hracSynergy.js';
import {
  buildFormulaStudioContext,
  generateLocalScientificCandidates,
  suggestReplacementIngredients,
  computeCandidateMetrics,
  autoOptimizeCandidate
} from '../services/ai/formulaOptimizer.js';
import { toastService } from '../services/toastService.js';

const FORMULATION_CLASSES = [
  { id: 'all', label: 'All Classes (Chem + Org + Hybrid)', desc: 'Generate 3 distinct recipes: Chemical, Organic, and Hybrid' },
  { id: 'chemical', label: 'Chemical (Synthetic)', desc: 'High-potency synthetic active ingredients & adjuvants' },
  { id: 'organic', label: 'Organic / Bio-Rational', desc: 'Botanical, microbial, or natural low-residue actives' },
  { id: 'hybrid', label: 'Hybrid (Chem + Bio)', desc: 'Reduced chemical load boosted with bio-penetrants' },
  { id: 'improve_best', label: 'Improve Best Formula', desc: 'Upgrade your top historical trial winner with inventory ingredients' }
];

const STRATEGY_OPTIONS = [
  { id: 'max_efficacy', label: 'Maximum Efficacy & Knockdown', icon: Zap, desc: 'High-potency synergistic blend for resistant or heavy infestations' },
  { id: 'low_cost', label: 'Economic / Low Cost Formulation', icon: DollarSign, desc: 'Optimized commercial ratio minimizing ₹/L cost while meeting efficacy thresholds' },
  { id: 'long_residual', label: 'Long Residual / Systemic Control', icon: ShieldCheck, desc: 'Extended control days with slow-release or systemic translocation' },
  { id: 'bio_organic', label: 'Organic / Bio-Rational Blend', icon: Leaf, desc: 'Natural, botanical, or biological active agents with low eco-toxicity' }
];

export default function AiFormulaGeneratorModal({
  isOpen,
  onClose,
  activeCategory = 'herbicide',
  libraryIngredients = [],
  allTrials = []
}) {
  const auth = useAuth();
  const trials = useTrials();
  const formulations = useFormulations();
  const { updateState, getAppState } = useAppActions();
  const { confirm } = useConfirm();
  const navigate = useNavigate();
  const config = getCategoryConfig(activeCategory);
  const isViewer = auth?.user?.role === 'viewer';

  const [targetProblem, setTargetProblem] = useState('');
  const [targetCrop, setTargetCrop] = useState('');
  const [selectedStrategy, setSelectedStrategy] = useState('max_efficacy');
  const [formulationClass, setFormulationClass] = useState('all');
  const [baseFormulaId, setBaseFormulaId] = useState('');
  const [costCeiling, setCostCeiling] = useState('');
  const [useInventoryOnly, setUseInventoryOnly] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedCandidates, setGeneratedCandidates] = useState([]);
  const [savedFormulas, setSavedFormulas] = useState({});
  const [swapTarget, setSwapTarget] = useState(null); // { candIdx, ingIdx }

  const effectiveTrials = allTrials && allTrials.length > 0 ? allTrials : (trials || []);

  const studioContext = useMemo(() => buildFormulaStudioContext({
    trials: effectiveTrials,
    formulations: formulations || [],
    ingredients: libraryIngredients,
    activeCategory,
    targetProblem
  }), [effectiveTrials, formulations, libraryIngredients, activeCategory, targetProblem]);

  // Common target recommendations per category
  const commonTargets = useMemo(() => {
    switch (activeCategory) {
      case 'herbicide':
        return ['Bermuda Grass (Cynodon dactylon)', 'Parthenium hysterophorus', 'Echinochloa crus-galli', 'Cyperus rotundus', 'Amaranthus viridis'];
      case 'fungicide':
        return ['Powdery Mildew (Erysiphe)', 'Sheath Blight (Rhizoctonia)', 'Early Blight (Alternaria)', 'Downy Mildew', 'Anthracnose'];
      case 'pesticide':
        return ['Brown Plant Hopper (Nilaparvata)', 'Fall Armyworm (Spodoptera)', 'Whitefly (Bemisia tabaci)', 'Aphids', 'Helicoverpa armigera'];
      case 'nutrition':
        return ['Nitrogen Deficiency & Low Chlorophyll', 'Zinc / Micronutrient Chlorosis', 'Phosphorus Deficiency', 'Post-Flowering Fruit Drop'];
      case 'biostimulant':
        return ['Drought & Moisture Stress', 'Early Root Initiation & Vigor', 'High Temperature Heat Shock', 'Vegetative Shoot Density'];
      default:
        return ['Broad Spectrum Control'];
    }
  }, [activeCategory]);

  const handleGenerate = async () => {
    if (isGenerating) return;
    setIsGenerating(true);
    setGeneratedCandidates([]);
    setSwapTarget(null);

    try {
      const catIngs = libraryIngredients.filter(i => !i.Category || String(i.Category).toLowerCase() === activeCategory.toLowerCase());
      const inventoryContext = catIngs
        .slice(0, 60)
        .map(i => `- ${i.Name} (${i.Unit || 'L'}, ₹${i.Cost || i.CostPerUnit || '0'}/unit)`)
        .join('\n');

      const strategyMeta = STRATEGY_OPTIONS.find(s => s.id === selectedStrategy);
      const classMeta = FORMULATION_CLASSES.find(c => c.id === formulationClass) || FORMULATION_CLASSES[0];
      const baseFormula = baseFormulaId
        ? studioContext.topFormulas.find(f => String(f.ID) === String(baseFormulaId))
        : studioContext.topFormulas.find(f => f.trials > 0) || studioContext.topFormulas[0];

      const classInstruction = formulationClass === 'all'
        ? 'Design 3 distinct candidate formulations: (1) one Chemical synthetic recipe, (2) one Organic / Bio-Rational recipe, and (3) one Hybrid (Chemical + Organic/Bio-Adjuvant) recipe.'
        : formulationClass === 'improve_best' && baseFormula
        ? `Improve and upgrade existing formulation "${baseFormula.Name}" (${baseFormula.avgEfficacy}% avg efficacy, ${baseFormula.maxControlDays}d control across ${baseFormula.trials} trials; current recipe: ${baseFormula.ingredients.map(i => `${i.name} ${i.quantity}${i.unit}`).join(' + ')}) using existing inventory ingredients to boost efficacy, persistence, or cost-efficiency. Also output 1 alternative improved variant.`
        : `Design 2 distinct "${classMeta.label}" candidate formulations (${classMeta.desc}).`;

      const prompt = `You are a Principal Agrochemical Formulation Scientist specializing in ${config.name.toUpperCase()} chemistry.
${classInstruction}

USER REQUIREMENTS:
- Category: ${config.name}
- Target Species / Problem: ${targetProblem || 'Broad Spectrum ' + config.name}
- Target Crop: ${targetCrop || 'General Crop Field'}
- Design Strategy: ${strategyMeta.label} (${strategyMeta.desc})
${costCeiling ? `- Cost Ceiling: Under ₹${costCeiling} per Liter` : ''}
${useInventoryOnly ? `- Prioritize existing inventory ingredients:\n${inventoryContext || 'Standard agrochemical actives'}` : `- Inventory reference:\n${inventoryContext || 'Standard agrochemical actives'}`}

${studioContext.scientificPromptContext}

CRITICAL RULES:
1. Base every recommendation on the historical trial performance and winning ingredients above.
2. Provide realistic active ingredient and adjuvant concentrations (ml or gm per 1 L/Kg batch).
3. For each formulation, output an exact JSON block wrapped in \`\`\`formula ... \`\`\` with this structure:
\`\`\`formula
{
  "Name": "Scientific Formulation Name",
  "Code": "F-${activeCategory.substring(0, 3).toUpperCase()}-XXX",
  "Class": "Chemical" | "Organic" | "Hybrid",
  "TargetSpecs": "Target spectrum summary",
  "PredictedEfficacy": "88-94%",
  "Rationale": "Scientific mechanism of action, compatibility, and trial-data justification",
  "Ingredients": [
    {"name": "Exact Ingredient Name", "quantity": 150, "unit": "ml"},
    {"name": "Exact Ingredient Name 2", "quantity": 50, "unit": "gm"}
  ]
}
\`\`\``;

      const geminiCall = async (genAI) => {
        const response = await genAI.models.generateContent({
          model: DEFAULT_GEMINI_MODEL,
          contents: [{ parts: [{ text: prompt }] }]
        });
        return response?.candidates?.[0]?.content?.parts?.[0]?.text
          || (typeof response?.text === 'function' ? response.text() : response?.text)
          || '';
      };

      const resultText = await Promise.race([
        _callGeminiApiWithRetries(geminiCall, getAppState),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Gemini timeout after 15s')), 15000))
      ]);

      const blockRegex = /```(?:formula|json)?\s*(\{[\s\S]*?\})\s*```/gi;
      const candidates = [];
      let match;
      while ((match = blockRegex.exec(resultText)) !== null) {
        try {
          const parsed = JSON.parse(match[1]);
          if ((parsed.Name || parsed.name) && Array.isArray(parsed.Ingredients || parsed.ingredients)) {
            const cleanIngs = (parsed.Ingredients || parsed.ingredients).map(i => ({
              name: String(i.name || i.Name || '').trim(),
              quantity: Number(i.quantity ?? i.qty) || 0,
              unit: String(i.unit || 'ml').trim()
            })).filter(i => i.name !== '');

            const cost = calculateFormulationCost(cleanIngs, libraryIngredients);

            candidates.push({
              Name: parsed.Name || parsed.name,
              Code: parsed.Code || parsed.code || `F-${activeCategory.substring(0, 3).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`,
              Class: parsed.Class || parsed.class || (formulationClass === 'organic' ? 'Organic' : formulationClass === 'hybrid' ? 'Hybrid' : 'Chemical'),
              TargetSpecs: parsed.TargetSpecs || parsed.targetSpecs || targetProblem || 'Broad Spectrum',
              PredictedEfficacy: parsed.PredictedEfficacy || parsed.predictedEfficacy || '85-92%',
              Rationale: parsed.Rationale || parsed.rationale || '',
              Ingredients: cleanIngs,
              cost
            });
          }
        } catch (e) {
          console.warn('Failed to parse candidate JSON:', e);
        }
      }

      if (candidates.length === 0) {
        const localFallback = generateLocalScientificCandidates({
          studioContext,
          formulationClass,
          strategy: selectedStrategy,
          targetProblem,
          targetCrop,
          baseFormulaId,
          libraryIngredients,
          activeCategory
        });
        setGeneratedCandidates(localFallback);
      } else {
        setGeneratedCandidates(candidates);
      }
    } catch (err) {
      console.warn('[FormulaStudio] Using local trial-grounded synthesis fallback:', err.message);
      const localFallback = generateLocalScientificCandidates({
        studioContext,
        formulationClass,
        strategy: selectedStrategy,
        targetProblem,
        targetCrop,
        baseFormulaId,
        libraryIngredients,
        activeCategory
      });
      setGeneratedCandidates(localFallback);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDeleteIngredient = (candIdx, ingIdx) => {
    setGeneratedCandidates(prev => prev.map((c, idx) => {
      if (idx !== candIdx) return c;
      const nextIngs = c.Ingredients.filter((_, j) => j !== ingIdx);
      return { ...c, Ingredients: nextIngs, cost: calculateFormulationCost(nextIngs, libraryIngredients) };
    }));
    setSwapTarget(null);
  };

  const handleReplaceIngredient = (candIdx, ingIdx, replacement) => {
    setGeneratedCandidates(prev => prev.map((c, idx) => {
      if (idx !== candIdx) return c;
      const nextIngs = c.Ingredients.map((ing, j) => {
        if (j !== ingIdx) return ing;
        return {
          name: replacement.name,
          quantity: ing.quantity || 50,
          unit: replacement.unit && /^(ml|gm|g|kg)$/i.test(replacement.unit) ? replacement.unit : (ing.unit || 'ml')
        };
      });
      return { ...c, Ingredients: nextIngs, cost: calculateFormulationCost(nextIngs, libraryIngredients) };
    }));
    setSwapTarget(null);
  };

  const handleUpdateIngredientQty = (candIdx, ingIdx, newQty) => {
    const qty = Math.max(0, Number(newQty) || 0);
    setGeneratedCandidates(prev => prev.map((c, idx) => {
      if (idx !== candIdx) return c;
      const nextIngs = c.Ingredients.map((ing, j) => (j === ingIdx ? { ...ing, quantity: qty } : ing));
      return { ...c, Ingredients: nextIngs, cost: calculateFormulationCost(nextIngs, libraryIngredients) };
    }));
  };

  const handleAddIngredientToCandidate = (candIdx, ingName) => {
    if (!ingName) return;
    const invItem = libraryIngredients.find(i => i.Name === ingName);
    setGeneratedCandidates(prev => prev.map((c, idx) => {
      if (idx !== candIdx) return c;
      if (c.Ingredients.some(i => i.name.toLowerCase() === ingName.toLowerCase())) return c;
      const nextIngs = [...c.Ingredients, {
        name: ingName,
        quantity: 25,
        unit: invItem?.Unit && /^(ml|gm|g)$/i.test(invItem.Unit) ? invItem.Unit : 'ml'
      }];
      return { ...c, Ingredients: nextIngs, cost: calculateFormulationCost(nextIngs, libraryIngredients) };
    }));
  };

  const handleAutoOptimize = (candIdx, mode) => {
    setGeneratedCandidates(prev => prev.map((c, idx) => {
      if (idx !== candIdx) return c;
      return autoOptimizeCandidate({
        candidate: c,
        mode,
        studioContext,
        libraryIngredients,
        activeCategory
      });
    }));
  };

  const handleLaunchTrialProtocol = (cand) => {
    const ingStr = cand.Ingredients.map(i => `${i.name} (${i.quantity}${i.unit})`).join(' + ');
    onClose?.();
    navigate('/ai-assistant', {
      state: {
        prefilledPrompt: `Design an RCBD trial for "${cand.Name}" (${ingStr}) on ${cand.TargetSpecs || targetProblem || config.name} in ${targetCrop || 'Standard Crop'} at 25 ml/L in 400 L/ha with 3 replications.`
      }
    });
  };

  const handleSaveCandidate = async (candidate) => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot save formulations.', type: 'error' });
      return;
    }

    // Check if identical formula already exists
    const duplicate = findDuplicateFormulation(
      candidate.Ingredients,
      formulations || [],
      activeCategory
    );
    if (duplicate) {
      const proceed = await confirm(
        `⚠️ DUPLICATE RECIPE WARNING!\n\nThis candidate has the EXACT same ingredients and quantities as existing formulation "${duplicate.Name}" (${duplicate.Code || 'No Code'}).\n\nSaving duplicates will lead to redundant field trials.\n\nDo you still want to save this candidate as a new formulation?`,
        { title: 'Duplicate Recipe Warning', confirmLabel: 'Save Anyway' }
      );
      if (!proceed) return;
    }

    const nowISO = new Date().toISOString();
    const formId = Date.now().toString();
    const currentUid = auth?.uid || auth?.user?.uid || auth?.user?.ID || auth?.user?.id || getAppState()?.auth?.uid || undefined;
    const payload = {
      ID: formId,
      Category: activeCategory,
      Code: candidate.Code,
      Name: candidate.Name,
      Notes: `[AI Generator Wizard] Strategy: ${selectedStrategy}. Target: ${candidate.TargetSpecs}. Predicted: ${candidate.PredictedEfficacy}. Rationale: ${candidate.Rationale}`,
      IngredientsJSON: JSON.stringify(candidate.Ingredients),
      EstimatedCost: candidate.cost,
      CreatedAt: nowISO,
      UpdatedAt: nowISO,
      ...(currentUid ? { CreatedBy: currentUid } : {})
    };

    try {
      await validateCategoryDataOperation('addFormulation', payload, getAppState);
    } catch (vErr) {
      if (vErr.validationError) {
        const { showCategoryValidationToast } = await import('./CategoryValidationAlert.jsx');
        showCategoryValidationToast(vErr);
        return;
      }
      toastService.show({ msg: 'Failed to validate formulation', type: 'error' });
      return;
    }

    try {
      await addFormulation(payload, getAppState);
      const newForms = [payload, ...(formulations || [])];
      updateState({ formulations: newForms });
      setSavedFormulas(prev => ({ ...prev, [candidate.Code]: true }));
      toastService.show({ msg: `Saved novel formulation "${payload.Name}" (${payload.Code})!`, type: 'success' });
    } catch {
      toastService.show({ msg: 'Failed to save formulation', type: 'error' });
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/70 backdrop-blur-sm animate-fade-in overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl my-auto flex flex-col max-h-[92vh] overflow-hidden">
        
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-emerald-800 via-teal-900 to-slate-900 text-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center text-emerald-300 shadow-inner">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold">
                AI Formulation Generator & Optimizer Studio
              </h2>
              <p className="text-xs text-emerald-200/80">
                Target-driven recipe synthesis with Gemini 3 agrochemical intelligence
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar bg-slate-50/50">
          
          {/* Full-Trial Grounding Banner */}
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
            <div>
              <span className="font-bold">Trial-Data Grounded:</span>{' '}
              <span>{studioContext.totalTrials} {config.name} trials • {studioContext.totalFormulations} formulas • {studioContext.totalIngredients} inventory ingredients</span>
            </div>
            {studioContext.topFormulas.filter(f => f.trials > 0).slice(0, 2).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {studioContext.topFormulas.filter(f => f.trials > 0).slice(0, 2).map((tf, i) => (
                  <span key={i} className="text-[10px] font-mono bg-white border border-emerald-200 px-2 py-0.5 rounded-md">
                    #{i + 1} {tf.Name}: {tf.avgEfficacy}% ({tf.maxControlDays}d)
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Step 1: Target Problem & Crop */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Target className="w-4 h-4 text-rose-500" />
              1. Target Problem & Crop Specifications
            </h3>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Target Weed / Disease / Pest Species or Deficiency
              </label>
              <input
                type="text"
                value={targetProblem}
                onChange={e => setTargetProblem(e.target.value)}
                placeholder="e.g. Bermuda Grass, Parthenium, Powdery Mildew, Nitrogen Deficiency..."
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:ring-2 focus:ring-emerald-500 outline-none transition"
              />
              
              {/* Quick suggestions pills */}
              <div className="flex flex-wrap gap-1.5 mt-2">
                {commonTargets.map((t, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setTargetProblem(t)}
                    className="text-[11px] px-2.5 py-1 bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 border border-slate-200/70 rounded-lg text-slate-600 font-medium transition"
                  >
                    + {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Target Crop</label>
                <input
                  type="text"
                  value={targetCrop}
                  onChange={e => setTargetCrop(e.target.value)}
                  placeholder="e.g. Cotton, Rice, Soybean, Tomato, Wheat"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:ring-2 focus:ring-emerald-500 outline-none transition"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Max Cost Limit (₹ / L, Optional)</label>
                <input
                  type="number"
                  value={costCeiling}
                  onChange={e => setCostCeiling(e.target.value)}
                  placeholder="e.g. 500"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:ring-2 focus:ring-emerald-500 outline-none transition"
                />
              </div>
            </div>
          </div>

          {/* Step 2: Formulation Class & Strategy */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-emerald-600" />
                2. Formulation Class &amp; Optimization Mode
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {FORMULATION_CLASSES.map(fc => {
                  const active = formulationClass === fc.id;
                  return (
                    <button
                      key={fc.id}
                      type="button"
                      onClick={() => setFormulationClass(fc.id)}
                      className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                        active
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-950 ring-1 ring-emerald-500'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                      title={fc.desc}
                    >
                      <span className="block text-[11px] font-bold leading-tight">{fc.label}</span>
                    </button>
                  );
                })}
              </div>

              {formulationClass === 'improve_best' && studioContext.topFormulas.length > 0 && (
                <div className="mt-3 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Select Existing Formula to Improve (Sorted by Trial Performance)
                  </label>
                  <select
                    value={baseFormulaId}
                    onChange={e => setBaseFormulaId(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 outline-none focus:border-emerald-500"
                  >
                    <option value="">Auto-Pick #1 Best Historical Formula ({studioContext.topFormulas[0]?.Name})</option>
                    {studioContext.topFormulas.map(f => (
                      <option key={f.ID} value={f.ID}>
                        {f.Name} — {f.trials > 0 ? `${f.avgEfficacy}% avg, ${f.maxControlDays}d (${f.trials} trials)` : 'No trials yet'}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5 flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-amber-500" />
                3. Chemical &amp; Agronomic Strategy
              </h3>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {STRATEGY_OPTIONS.map(strat => {
                const Icon = strat.icon;
                const isSel = selectedStrategy === strat.id;
                return (
                  <button
                    key={strat.id}
                    type="button"
                    onClick={() => setSelectedStrategy(strat.id)}
                    className={`p-3 rounded-xl border text-left transition flex items-start gap-3 ${
                      isSel
                        ? 'border-emerald-500 bg-emerald-50/50 shadow-xs ring-1 ring-emerald-400'
                        : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className={`p-2 rounded-lg shrink-0 ${isSel ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500'}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div>
                      <div className={`text-xs font-bold ${isSel ? 'text-emerald-900' : 'text-slate-800'}`}>
                        {strat.label}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 leading-tight">
                        {strat.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={useInventoryOnly}
                  onChange={e => setUseInventoryOnly(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                Prioritize ingredients already in our stock inventory ({libraryIngredients.length} ingredients)
              </label>

              <button
                type="button"
                onClick={handleGenerate}
                disabled={isGenerating}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition flex items-center gap-2 shadow-sm shrink-0"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" /> Synthesizing Recipes...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" /> Generate Candidate Formulations
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Generated Candidates Output */}
          {generatedCandidates.length > 0 && (
            <div className="space-y-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <FlaskConical className="w-4 h-4 text-emerald-600" />
                Synthesized Candidate Formulations ({generatedCandidates.length})
              </h3>

              {/* Side-by-Side Comparison Matrix when >= 2 candidates exist */}
              {generatedCandidates.length >= 2 && (
                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                  <div className="px-3.5 py-2 bg-slate-100/80 border-b border-slate-200 text-[11px] font-bold text-slate-700">
                    Side-by-Side R&amp;D Comparison Matrix
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px] border-collapse">
                      <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-1.5 px-3 font-semibold">Candidate</th>
                          <th className="py-1.5 px-3 font-semibold">Class</th>
                          <th className="py-1.5 px-3 font-semibold">Predicted</th>
                          <th className="py-1.5 px-3 font-semibold">Est. Control</th>
                          <th className="py-1.5 px-3 font-semibold">Resistance Guard</th>
                          <th className="py-1.5 px-3 font-semibold">Cost / L</th>
                          <th className="py-1.5 px-3 font-semibold">₹ / Day</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {generatedCandidates.map((c, cIdx) => {
                          const m = computeCandidateMetrics({
                            candidate: c,
                            studioContext,
                            libraryIngredients,
                            trials: effectiveTrials,
                            activeCategory,
                            costCeiling
                          });
                          return (
                            <tr key={cIdx} className="hover:bg-slate-50/70">
                              <td className="py-1.5 px-3 font-bold text-slate-900">{c.Name}</td>
                              <td className="py-1.5 px-3 text-blue-700 font-semibold">{c.Class || 'Chemical'}</td>
                              <td className="py-1.5 px-3 font-mono font-bold text-emerald-700">{c.PredictedEfficacy}</td>
                              <td className="py-1.5 px-3 font-mono text-slate-700">{m.predictedControlDays}d</td>
                              <td className="py-1.5 px-3">
                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${m.moaCount >= 2 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                                  {m.resistanceRisk}
                                </span>
                              </td>
                              <td className={`py-1.5 px-3 font-mono font-bold ${m.withinBudget ? 'text-slate-800' : 'text-red-600'}`}>
                                ₹{m.costPerL.toFixed(2)}
                              </td>
                              <td className="py-1.5 px-3 font-mono text-slate-600">
                                {m.costPerControlDay > 0 ? `₹${m.costPerControlDay.toFixed(2)}` : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {generatedCandidates.map((cand, idx) => {
                const isSaved = !!savedFormulas[cand.Code];
                const metrics = computeCandidateMetrics({
                  candidate: cand,
                  studioContext,
                  libraryIngredients,
                  trials: effectiveTrials,
                  activeCategory,
                  costCeiling
                });
                return (
                  <div key={idx} className="bg-white rounded-2xl border border-emerald-200 p-5 shadow-xs">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span className="font-mono text-xs font-bold px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-md">
                            {cand.Code}
                          </span>
                          {cand.Class && (
                            <span className="text-[11px] font-bold px-2 py-0.5 bg-blue-50 text-blue-800 rounded-md border border-blue-200">
                              {cand.Class}
                            </span>
                          )}
                          <span className="text-xs font-bold px-2 py-0.5 bg-amber-100 text-amber-800 rounded-md border border-amber-200">
                            ⭐ Predicted: {cand.PredictedEfficacy} • ~{metrics.predictedControlDays}d
                          </span>
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-md border ${metrics.withinBudget ? 'bg-slate-100 text-slate-700 border-slate-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
                            ₹{cand.cost.toFixed(2)}/L {metrics.costPerControlDay > 0 ? `(₹${metrics.costPerControlDay.toFixed(1)}/d)` : ''}
                            {metrics.hasCeiling && !metrics.withinBudget ? ' • Over Budget' : ''}
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${metrics.moaCount >= 2 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                            {metrics.resistanceRisk}
                          </span>
                        </div>
                        <h4 className="text-base font-bold text-slate-900">{cand.Name}</h4>
                        <p className="text-xs text-slate-600 mt-0.5">
                          <span className="font-semibold">Target Spectrum:</span> {cand.TargetSpecs}
                          {' • '}
                          <span className="text-[11px] text-slate-500">
                            Mix: {metrics.compositionPct.chemical}% Chem / {metrics.compositionPct.organic}% Org / {metrics.compositionPct.adjuvant}% Adj
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleLaunchTrialProtocol(cand)}
                          className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white transition flex items-center gap-1.5 shadow-xs cursor-pointer"
                          title="Design & launch an RCBD field protocol for this candidate in AI Assistant"
                        >
                          <Rocket className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Launch RCBD</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveCandidate(cand)}
                          disabled={isSaved || isViewer}
                          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer ${
                            isSaved
                              ? 'bg-emerald-700 text-white cursor-default'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95'
                          }`}
                        >
                          {isSaved ? (
                            <>
                              <Check className="w-4 h-4 text-emerald-200" /> Saved
                            </>
                          ) : (
                            <>
                              <PlusCircle className="w-4 h-4" /> Save Formula
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* 1-Click Auto-Optimization Toolbar */}
                    <div className="flex flex-wrap items-center gap-2 mb-3">
                      <button
                        type="button"
                        onClick={() => handleAutoOptimize(idx, 'synergy')}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center gap-1 cursor-pointer transition"
                      >
                        <Sparkles className="w-3 h-3" /> 1-Click Boost Synergy
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAutoOptimize(idx, 'cost')}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 flex items-center gap-1 cursor-pointer transition"
                      >
                        <DollarSign className="w-3 h-3" /> 1-Click Optimize Cost
                      </button>
                      {metrics.moaList.length > 0 && (
                        <span className="text-[10px] font-mono text-slate-500">
                          MoAs: {metrics.moaList.join(' + ')}
                        </span>
                      )}
                    </div>

                    {/* Interactive Ingredients Recipe Workbench (Edit Qty, Replace, Delete, Add) */}
                    <div className="bg-slate-50/80 rounded-xl border border-slate-200/80 overflow-hidden mb-3">
                      <div className="px-3 py-1.5 bg-slate-100/80 text-[11px] font-bold text-slate-600 flex justify-between items-center">
                        <span>Interactive Recipe Components (Delete / Replace / Tune)</span>
                        <span>{cand.Ingredients.length} Ingredients</span>
                      </div>
                      <div className="divide-y divide-slate-100 text-xs">
                        {cand.Ingredients.map((ing, iIdx) => {
                          const isSwapping = swapTarget?.candIdx === idx && swapTarget?.ingIdx === iIdx;
                          const replacements = isSwapping ? suggestReplacementIngredients({
                            currentIngredients: cand.Ingredients,
                            replaceIndex: iIdx,
                            libraryIngredients,
                            studioContext,
                            activeCategory
                          }) : [];

                          return (
                            <div key={iIdx} className="bg-white">
                              <div className="px-3 py-2 flex flex-wrap justify-between items-center gap-2">
                                <span className="font-semibold text-slate-800 flex-1 min-w-[140px]">{ing.name}</span>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    value={ing.quantity}
                                    onChange={(e) => handleUpdateIngredientQty(idx, iIdx, e.target.value)}
                                    className="w-16 px-2 py-1 text-right font-mono font-bold text-emerald-800 bg-emerald-50 rounded border border-emerald-200 outline-none focus:border-emerald-500"
                                  />
                                  <span className="text-[11px] font-mono text-slate-500 w-7">{ing.unit}</span>
                                  <button
                                    type="button"
                                    onClick={() => setSwapTarget(isSwapping ? null : { candIdx: idx, ingIdx: iIdx })}
                                    title="Replace with different ingredient from inventory"
                                    className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 border transition cursor-pointer ${
                                      isSwapping
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-slate-50 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border-slate-200'
                                    }`}
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                    <span>Replace</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteIngredient(idx, iIdx)}
                                    disabled={cand.Ingredients.length <= 1}
                                    title="Delete ingredient from recipe"
                                    className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-30 transition cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              {/* Smart Replacement Picker */}
                              {isSwapping && (
                                <div className="px-3 py-2.5 bg-indigo-50/70 border-t border-indigo-100 space-y-1.5">
                                  <div className="flex items-center justify-between text-[11px] font-bold text-indigo-950">
                                    <span>Select Replacement Ingredient for "{ing.name}":</span>
                                    <button type="button" onClick={() => setSwapTarget(null)} className="text-indigo-600 hover:underline cursor-pointer">Close</button>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
                                    {replacements.map((rep, rIdx) => (
                                      <button
                                        key={rIdx}
                                        type="button"
                                        onClick={() => handleReplaceIngredient(idx, iIdx, rep)}
                                        className="p-2 bg-white hover:bg-emerald-50 border border-indigo-200/80 hover:border-emerald-400 rounded-lg text-left transition flex items-center justify-between gap-2 cursor-pointer"
                                      >
                                        <div className="min-w-0">
                                          <span className="block font-semibold text-[11px] text-slate-900 truncate">{rep.name}</span>
                                          <span className="block text-[10px] text-slate-500">
                                            {rep.role.toUpperCase()} {rep.wins > 0 ? `• ${rep.wins} wins` : ''} {rep.hasAntagonism ? '• ⚠️ Antagonism' : ''}
                                          </span>
                                        </div>
                                        <span className="text-[10px] font-mono text-emerald-700 shrink-0">
                                          {rep.cost > 0 ? `₹${rep.cost}` : 'Swap →'}
                                        </span>
                                      </button>
                                    ))}
                                    {replacements.length === 0 && (
                                      <span className="text-[11px] text-slate-500">No alternative ingredients available in {config.name} inventory.</span>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Add Extra Ingredient from Inventory */}
                      <div className="px-3 py-2 bg-slate-50 border-t border-slate-200/70 flex items-center gap-2">
                        <Plus className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <select
                          value=""
                          onChange={(e) => handleAddIngredientToCandidate(idx, e.target.value)}
                          className="flex-1 bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-700 outline-none focus:border-emerald-500"
                        >
                          <option value="">+ Add another ingredient from inventory...</option>
                          {libraryIngredients
                            .filter(i => (!i.Category || String(i.Category).toLowerCase() === activeCategory.toLowerCase()) && !cand.Ingredients.some(ci => ci.name.toLowerCase() === i.Name?.toLowerCase()))
                            .map((i, k) => (
                              <option key={k} value={i.Name}>{i.Name}</option>
                            ))}
                        </select>
                      </div>
                    </div>

                    {/* Live Synergy / Compatibility Check */}
                    {(() => {
                      const syn = cand.Ingredients.length >= 2 ? analyzeFormulationSynergy(cand.Ingredients, activeCategory) : null;
                      if (!syn?.hasAntagonism) return null;
                      return (
                        <div className="mb-3 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <div>
                            <strong>Compatibility Warning:</strong> {syn.antagonismAlerts?.map(a => a.title || a).join('; ')}
                          </div>
                        </div>
                      );
                    })()}

                    {cand.Rationale && (
                      <div className="text-xs text-slate-600 bg-emerald-50/50 p-3 rounded-xl border border-emerald-100 leading-relaxed">
                        <span className="font-bold text-emerald-900">Scientific Mode of Action: </span>
                        {cand.Rationale}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-slate-100 bg-white flex items-center justify-end shrink-0">
          <button
            onClick={onClose}
            className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold transition"
          >
            Done
          </button>
        </div>

      </div>
    </div>
  );
}
