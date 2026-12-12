import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  useAIChat,
  useTrials,
  useProjects,
  useFormulations,
  useIngredients,
  useBlocks,
  useSettings,
  useActiveCategory,
  useHasLoadedInitialData,
  useAuth as useAuthSlice,
  useAppActions,
} from '../hooks/useAppState.jsx';
import { useConfirm } from '../components/ConfirmDialogProvider.jsx';
import TopBar from '../components/TopBar.jsx';
import { 
  Sparkles, SendHorizontal, Trash2, Copy, Check, Paperclip, X, Mic, MicOff, 
  Image as ImageIcon, Search, PlusCircle, MessageSquare, FlaskConical, Target, 
  TrendingUp, Volume2, VolumeX, Sliders, ShieldAlert, Clock, Zap,
  Activity, Stethoscope, CloudSun, ArrowRight, PanelLeftClose,
  PanelLeftOpen, ChevronDown, Layers, Wrench, BarChart2, ShieldCheck,
  Compass, Info, Award, Eye, Share2, Printer, History,
  Square, Pencil, RefreshCw, ArrowDown
} from 'lucide-react';
import { safeJsonParse, safeDecodeURIComponent } from '../utils/helpers.js';
import { sanitizeAiContent } from '../utils/sanitize.js';
import { _callGeminiApiWithRetries, callGeminiApiStream, resetGeminiState } from '../services/ai.js';
import { generateTextWithAI, getAPIKeys } from '../services/multiProviderAI.js';
import { getAiChatSessions, saveAiChatSession, deleteAiChatSession, addFormulation, updateTrial, deleteTrial, addProject, deleteProject, addTrial, validateCategoryDataOperation } from '../services/dataLayer.js';
import { calculateFormulationCost } from '../utils/costUtils.js';
import { getCategoryConfig, getPrimaryObservationField } from '../utils/categoryConfig.js';
import safeStorage from '../utils/safeStorage.js';
import { 
  validateAIAnalysisCategory, 
  createCategoryAwareAIContext, 
  validateAnalysisResults,
  logCategoryIsolationMetrics 
} from '../utils/aiCategoryIsolation.js';
import { buildAIMemoryContext } from '../utils/aiMemory.js';
import { compressAIContext } from '../utils/aiContextCompressor.js';
import { initRAGIndex, retrieveRAGContext, invalidateRAGCache, computeCorpusSignature } from '../services/rag/ragEngine.js';
import { createNeuralRerankerProvider } from '../services/rag/ragReranker.js';
import { auditResponseFaithfulness } from '../services/rag/ragFaithfulness.js';
import { DEFAULT_GEMINI_MODEL } from '../utils/aiConstants.js';
import { findDuplicateFormulation } from '../utils/formulationDuplicateUtils.js';
import { getTrialCalculatedEfficacy, findTrialByFocusParam } from '../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays } from '../utils/trialLifecycle.js';
import { routeAgronomicQuery, RESEARCH_INTENTS } from '../services/ai/queryRouter.js';
import { answerStructuredDatabaseQuery } from '../services/ai/databaseIntelligence.js';
import { verifyEvidenceBeforeAnswer } from '../services/ai/evidenceVerifier.js';
import { formatResearchMemoryContext, updateResearchMemory } from '../services/ai/researchMemory.js';
import { runFormulationIntelligenceWorkflow } from '../services/ai/formulationIntelligence.js';
import { createProjectFromApprovedProtocol } from '../services/ai/experimentDesigner.js';
import { buildComprehensiveSimulationContext } from '../services/ai/outcomeSimulator.js';
import { 
  detectAndExecuteAgronomicTool, 
  toolParseVoiceScout
} from '../services/aiTools.js';
import { analyzeWeedCover } from '../utils/imageAnalysis.js';
import { repairSingleTrial, repairAllFlaggedTrials } from '../utils/trialDoctorFixer.js';
import ChatArtifactRenderer from '../components/ChatArtifactRenderer.jsx';
import TrialQuickPeekModal from '../components/TrialQuickPeekModal.jsx';
import { logger } from '../utils/logger.js';
import { toastService } from '../services/toastService.js';

const THINKING_PHASES = [
  { icon: '⚡', label: 'Running keyword + concept-cluster retrieval...' },
  { icon: '🧬', label: 'Analyzing retrieved formulation chemistry & synergy...' },
  { icon: '📊', label: 'Synthesizing ground-truth field plot benchmarks...' },
  { icon: '✨', label: 'Finalizing context-aware agronomic synthesis...' }
];

// Zero-quota in-memory AI response cache (15 min TTL, isolated by user, category, project, model, prompt, and corpus)
const AI_RESPONSE_CACHE = new Map();
const AI_RESPONSE_CACHE_TTL_MS = 15 * 60 * 1000;
const AI_RESPONSE_CACHE_MAX = 30;

export function buildAIResponseCacheKey({
  promptVersion = 'v4',
  modelName = 'default',
  category = 'herbicide',
  projectId = 'default',
  userId = 'local',
  corpusSig = '',
  query = ''
} = {}) {
  return `${promptVersion}::${modelName}::${String(userId || 'local')}::${String(category || 'herbicide').toLowerCase()}::${String(projectId || 'default')}::${corpusSig}::${String(query || '').toLowerCase().trim()}`;
}

/**
 * Extracts structured follow-up suggestions from model output
 */
function extractSuggestions(content) {
  if (!content) return { cleanContent: '', suggestions: [] };
  const sugRegex = /```(?:suggestions?|followups?)\s*(\[[\s\S]*?\])\s*```/i;
  const match = content.match(sugRegex);
  if (!match) {
    return { cleanContent: content, suggestions: [] };
  }
  let suggestions = [];
  try {
    const parsed = JSON.parse(match[1]);
    if (Array.isArray(parsed)) {
      suggestions = parsed.map(s => String(s).trim()).filter(Boolean).slice(0, 3);
    }
  } catch (e) {
    const items = match[1].replace(/[\[\]"]/g, '').split(/,|\n/).map(s => s.trim().replace(/^[-*•\d.]+\s*/, '')).filter(Boolean);
    suggestions = items.slice(0, 3);
  }
  const cleanContent = content.replace(sugRegex, '').trim();
  return { cleanContent, suggestions };
}

/**
 * Ensures intelligent follow-up suggestions are always available
 */
function getContextualFollowUps(query, replyText, activeCategory, parsedSuggestions = []) {
  if (parsedSuggestions && parsedSuggestions.length > 0) {
    return parsedSuggestions;
  }
  const q = String(query || '').toLowerCase();
  const targetWord = activeCategory === 'fungicide' ? 'diseases' : activeCategory === 'pesticide' ? 'pests' : activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? 'crop vigor & yield' : 'weeds';

  if (q.includes('among these') || q.includes('which is the best') || q.includes('which one is best') || q.includes('between these')) {
    return [
      `Show the exact recipe ingredients and estimated cost of the #1 winner`,
      `How does the top ${activeCategory} formula perform across different ${targetWord}?`,
      `Show tested field application dosages and water volumes for this winner`
    ];
  }

  if (q.includes('benchmark') || q.includes('top') || q.includes('best') || q.includes('leaderboard')) {
    return [
      `Compare top 2 ${activeCategory} formulas head-to-head`,
      activeCategory === 'nutrition' || activeCategory === 'biostimulant'
        ? `Which formula delivers the highest sustained vigor and yield boost?`
        : `Which formula delivers the longest control duration without breakdown?`,
      `Show me field trials conducted under challenging weather conditions`
    ];
  }
  if (q.includes('suggest') || q.includes('novel') || q.includes('recipe') || q.includes('synergy')) {
    return [
      `How can we reduce the recipe cost of this candidate?`,
      `Predict crop safety and phytotoxicity risk on sensitive cultivars`,
      `Generate an interactive dose-response curve for this recipe`
    ];
  }
  if (q.includes('weed') || q.includes('disease') || q.includes('pest') || q.includes('target') || String(replyText || '').toLowerCase().includes('target')) {
    return [
      `Which ${activeCategory} formulation achieves highest efficacy on this target?`,
      `What is the recommended dosage rate based on our trial results?`,
      `Are there any large-scale field trial validations for this?`
    ];
  }
  return [
    `Benchmark our top performing ${activeCategory} formulations`,
    `Suggest 2 novel candidate formulas based on our ingredient inventory`,
    `Analyze weather, rainfall, and temperature impact on trial efficacy`
  ];
}

/**
 * Parses message text to separate regular text from novel candidate formula and rich visual artifact blocks
 */
function parseMessageContent(content) {
  if (!content) return [{ type: 'text', text: '' }];

  // Clean away any suggestions code block so it doesn't show up in text
  const cleanText = content.replace(/```(?:suggestions?|followups?)\s*\[[\s\S]*?\]\s*```/gi, '').trim();

  const blockRegex = /```(?:formula|json|artifact(?::\w+)?|chart|doseresponse|launch_trial|anova|spray_window|trial_doctor|trial_timeline_fix|timeline_fix|database_reconciliation|batch_repair|voice_scout)?\s*(\{[\s\S]*?\})\s*```/gi;
  const parts = [];
  let lastIndex = 0;
  let match;

  while ((match = blockRegex.exec(cleanText)) !== null) {
    const jsonStr = match[1];
    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      parsed = null;
    }

    if (!parsed) continue;

    // 1. Check for Interactive Visual Artifact blocks
    const isChartArtifact = parsed.artifactType === 'chart' || parsed.chartType || (Array.isArray(parsed.datasets) && Array.isArray(parsed.labels));
    const isDoseResponseArtifact = parsed.artifactType === 'doseresponse' || parsed.artifactType === 'dose_response' || (parsed.ed50 !== undefined && parsed.formula);
    const isLaunchTrialArtifact = parsed.artifactType === 'launch_trial' || parsed.artifactType === 'launchtrial' || parsed.launchTrial;
    const isFeasibilityArtifact = parsed.artifactType === 'feasibility' || parsed.artifactType === 'formula_feasibility' || (parsed.predictedEfficacyAvg !== undefined && Array.isArray(parsed.susceptibleWeeds));
    const isAnovaArtifact = parsed.artifactType === 'anova' || (parsed.fStatistic !== undefined && Array.isArray(parsed.treatments));
    const isSprayWindowArtifact = parsed.artifactType === 'spray_window' || (parsed.currentScore !== undefined && Array.isArray(parsed.topWindows));
    const isTrialDoctorArtifact = parsed.artifactType === 'trial_doctor' || (parsed.healthScore !== undefined && Array.isArray(parsed.issues));
    const isTimelineFixArtifact = parsed.artifactType === 'trial_timeline_fix' || parsed.artifactType === 'timeline_fix' || parsed.artifactType === 'data_fix' || (parsed.proposedTimeline && parsed.trialId);
    const isReconciliationArtifact = parsed.artifactType === 'database_reconciliation' || parsed.artifactType === 'batch_repair' || (parsed.fixedCount !== undefined && parsed.categoryCounts);
    const isVoiceScoutArtifact = parsed.artifactType === 'voice_scout' || (parsed.plot && parsed.efficacy !== undefined && parsed.formulation);

    const isComparisonArtifact = parsed.artifactType === 'comparison' || parsed.artifactType === 'head_to_head' || (parsed.formulaA && parsed.formulaB);
    const isDataTableArtifact = parsed.artifactType === 'data_table' || parsed.artifactType === 'database_query' || (Array.isArray(parsed.rows) && (parsed.title || parsed.totalCount !== undefined));

    if (isChartArtifact || isDoseResponseArtifact || isLaunchTrialArtifact || isFeasibilityArtifact || isAnovaArtifact || isSprayWindowArtifact || isTrialDoctorArtifact || isTimelineFixArtifact || isReconciliationArtifact || isVoiceScoutArtifact || isComparisonArtifact || isDataTableArtifact) {
      const textBefore = cleanText.substring(lastIndex, match.index);
      if (textBefore.trim()) {
        parts.push({ type: 'text', text: textBefore });
      }
      const artifactType = isChartArtifact ? 'chart' :
        isDoseResponseArtifact ? 'doseresponse' :
        isFeasibilityArtifact ? 'feasibility' :
        isAnovaArtifact ? 'anova' :
        isSprayWindowArtifact ? 'spray_window' :
        isTrialDoctorArtifact ? 'trial_doctor' :
        isTimelineFixArtifact ? 'trial_timeline_fix' :
        isReconciliationArtifact ? 'database_reconciliation' :
        isVoiceScoutArtifact ? 'voice_scout' :
        isComparisonArtifact ? 'comparison' :
        isDataTableArtifact ? 'data_table' :
        'launch_trial';
      parts.push({
        type: 'artifact',
        artifactType,
        data: parsed
      });
      lastIndex = blockRegex.lastIndex;
      continue;
    }

    // 2. Check for Candidate Formula blocks
    const hasName = parsed && (parsed.Name || parsed.name || parsed.formulaName);
    const hasIngredients = parsed && Array.isArray(parsed.Ingredients || parsed.ingredients);

    if (hasName && hasIngredients) {
      const textBefore = cleanText.substring(lastIndex, match.index);
      if (textBefore.trim()) {
        parts.push({ type: 'text', text: textBefore });
      }
      parts.push({
        type: 'formula',
        data: {
          Name: parsed.Name || parsed.name || parsed.formulaName,
          Code: parsed.Code || parsed.code || '',
          TargetSpecs: parsed.TargetSpecs || parsed.targetSpecs || parsed.Target || parsed.target || '',
          PredictedEfficacy: parsed.PredictedEfficacy || parsed.predictedEfficacy || '',
          Rationale: parsed.Rationale || parsed.rationale || '',
          Ingredients: parsed.Ingredients || parsed.ingredients || []
        }
      });
      lastIndex = blockRegex.lastIndex;
    }
  }

  const textAfter = cleanText.substring(lastIndex);
  if (textAfter.trim() || parts.length === 0) {
    parts.push({ type: 'text', text: textAfter || cleanText });
  }

  return parts;
}

/**
 * Interactive Ground-Truth Sources Drawer & Self-RAG Faithfulness Inspector (RAG 2.0)
 */
function GroundTruthSourcesView({ sources = [], faithfulness = null, onAskPrompt, navigate, onOpenTrialQuickPeek }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState(null);
  const [showClaims, setShowClaims] = useState(false);

  const handleCopyCitation = (src) => {
    const citation = `[Ground-Truth Source: ${src.title}] ${src.preview}`;
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(citation).then(() => {
        setCopiedId(src.id);
        setTimeout(() => setCopiedId(null), 2000);
      });
    }
  };

  const filteredSources = sources.filter(s => {
    if (filter === 'trials' && !['trial_summary', 'trial_observations'].includes(s.chunkType)) return false;
    if (filter === 'formulas' && !['formulation_recipe', 'formulation_synergy', 'formulation_aggregate'].includes(s.chunkType)) return false;
    if (filter === 'matrices' && !['weed_efficacy_matrix', 'benchmark_leaderboard', 'crop_safety_matrix', 'weather_resilience_matrix'].includes(s.chunkType)) return false;
    if (filter === 'ingredients' && !['ingredient_profile', 'ingredient_inventory'].includes(s.chunkType)) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (s.title || '').toLowerCase().includes(q) || (s.preview || '').toLowerCase().includes(q);
    }
    return true;
  });

  const getBadgeInfo = (chunkType) => {
    switch (chunkType) {
      case 'weed_efficacy_matrix': return { label: '📊 Target Matrix', color: 'bg-emerald-900/60 text-emerald-300 border-emerald-500/30' };
      case 'formulation_aggregate': return { label: '📈 Meta-Analysis', color: 'bg-indigo-900/60 text-indigo-300 border-indigo-500/30' };
      case 'crop_safety_matrix': return { label: '🌾 Crop Safety', color: 'bg-amber-900/60 text-amber-300 border-amber-500/30' };
      case 'weather_resilience_matrix': return { label: '🌦️ Microclimate', color: 'bg-sky-900/60 text-sky-300 border-sky-500/30' };
      case 'trial_summary': return { label: '🔬 Plot Trial', color: 'bg-emerald-900/60 text-emerald-300 border-emerald-500/30' };
      case 'trial_observations': return { label: '📅 Timeline', color: 'bg-blue-900/60 text-blue-300 border-blue-500/30' };
      case 'formulation_recipe': return { label: '🧪 Recipe', color: 'bg-purple-900/60 text-purple-300 border-purple-500/30' };
      case 'formulation_synergy': return { label: '⚡ Synergy', color: 'bg-yellow-900/60 text-yellow-300 border-yellow-500/30' };
      case 'ingredient_profile': return { label: '🌿 Ingredient', color: 'bg-teal-900/60 text-teal-300 border-teal-500/30' };
      case 'benchmark_leaderboard': return { label: '🏆 Leaderboard', color: 'bg-amber-900/60 text-amber-300 border-amber-500/30' };
      default: return { label: '📄 Ground Truth', color: 'bg-slate-800 text-slate-300 border-slate-700' };
    }
  };

  return (
    <div className="mt-3 p-3.5 sm:p-4 rounded-2xl bg-slate-950 text-slate-200 border border-emerald-500/30 shadow-xl text-xs not-prose space-y-3">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div>
            <span className="font-extrabold text-white text-xs tracking-wide">
              Verified Ground-Truth Sources
            </span>
            <span className="ml-2 text-[10px] text-emerald-400 font-mono bg-emerald-950/80 px-2 py-0.5 rounded-full border border-emerald-500/30">
              {sources.length} Records Retrieved
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {faithfulness && (
            <button
              type="button"
              onClick={() => setShowClaims(prev => !prev)}
              className="text-[10px] font-bold text-emerald-300 font-mono bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-500/40 px-2.5 py-1 rounded-lg flex items-center gap-1.5 transition cursor-pointer"
              title="Click to view verified factual claims directly audited against database records"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Numeric claim check: {faithfulness.verifiedClaimsCount || 0}/{faithfulness.totalClaims || 0}</span>
              <ChevronDown className={`w-3 h-3 transition-transform ${showClaims ? 'rotate-180' : ''}`} />
            </button>
          )}
          <span className="text-[10px] text-slate-400 font-mono hidden sm:inline">Local IndexedDB Cache</span>
        </div>
      </div>

      {/* Self-RAG Verified Claims Inspector (Collapsible) */}
      {showClaims && faithfulness?.claims && (
        <div className="p-3 bg-slate-900/90 rounded-xl border border-emerald-500/30 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-bold text-emerald-400">
            <span>Audited Claims & Provenance Grounding:</span>
            <span>{faithfulness.verifiedClaimsCount || 0} / {faithfulness.totalClaims || faithfulness.claims.length} Claims Verified</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {faithfulness.claims.map((claim, cIdx) => (
              <span
                key={cIdx}
                className={`text-[10px] px-2 py-0.5 rounded-md font-mono flex items-center gap-1 border ${
                  claim.verified 
                    ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/30' 
                    : 'bg-amber-950/80 text-amber-300 border-amber-500/30'
                }`}
                title={claim.groundTruthSource ? `Verified in: ${claim.groundTruthSource}` : 'Unverified claim'}
              >
                {claim.verified ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <Info className="w-2.5 h-2.5 text-amber-400" />}
                <span>{claim.label || claim.rawText}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Filter Tabs & Quick Search */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {[
            { id: 'all', label: `All (${sources.length})` },
            { id: 'trials', label: '🔬 Trials' },
            { id: 'formulas', label: '🧪 Formulas & Recipes' },
            { id: 'matrices', label: '📊 Matrices & Benchmarks' },
            { id: 'ingredients', label: '🌿 Ingredients' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`text-[10px] px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                filter === tab.id
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold'
                  : 'text-slate-400 hover:text-white hover:bg-slate-900 border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[140px] flex-1 sm:flex-initial">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search retrieved sources..."
            className="w-full text-[11px] bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1 text-slate-200 placeholder-slate-500 outline-none focus:border-emerald-500/50"
          />
        </div>
      </div>

      {/* Sources List */}
      <div className="space-y-2 max-h-72 overflow-y-auto pr-1 custom-scrollbar">
        {filteredSources.map((src, sIdx) => {
          const badge = getBadgeInfo(src.chunkType);

          return (
            <div 
              key={sIdx} 
              className="p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-emerald-500/40 transition group space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-bold text-white text-[11px] truncate">
                    {src.title}
                  </span>
                </div>
                <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${badge.color}`}>
                  {badge.label}
                </span>
              </div>

              <p className="text-[11px] text-slate-300 leading-relaxed font-sans line-clamp-3">
                {src.preview}
              </p>

              {/* Action Toolbar */}
              <div className="flex items-center justify-between pt-1 border-t border-slate-800/80 text-[10px]">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onAskPrompt && onAskPrompt(`Explain scientific details for: ${src.title}`)}
                    className="flex items-center gap-1 text-emerald-400 hover:text-emerald-300 bg-emerald-950/60 hover:bg-emerald-900/60 border border-emerald-500/30 px-2 py-0.5 rounded-md font-semibold cursor-pointer transition active:scale-95"
                    title="Ask AI to analyze this source"
                  >
                    <ArrowRight className="w-2.5 h-2.5" />
                    <span>Inquire About This</span>
                  </button>

                  {src.entityType === 'trial' && src.entityId && (
                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenTrialQuickPeek) {
                          onOpenTrialQuickPeek(src.entityId);
                        } else if (navigate) {
                          navigate(`/trials?focus=${src.entityId}`);
                        }
                      }}
                      className="text-emerald-400 hover:text-emerald-300 hover:bg-slate-800 px-2 py-0.5 rounded-md transition cursor-pointer font-semibold flex items-center gap-1"
                      title="Inspect trial quick preview with photos"
                    >
                      <span>Quick Peek</span>
                      <Eye className="w-2.5 h-2.5" />
                    </button>
                  )}

                  {src.entityType === 'formulation' && (
                    <button
                      type="button"
                      onClick={() => navigate && navigate(`/formulations?focus=${encodeURIComponent(src.entityId || src.title)}`)}
                      className="text-slate-400 hover:text-white hover:bg-slate-800 px-2 py-0.5 rounded-md transition cursor-pointer"
                      title="Inspect formulation dossier"
                    >
                      View Formula ↗
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleCopyCitation(src)}
                  className="flex items-center gap-1 text-slate-400 hover:text-slate-200 transition cursor-pointer"
                  title="Copy citation to clipboard"
                >
                  {copiedId === src.id ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      <span className="text-emerald-400 font-bold">Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Cite</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}

        {filteredSources.length === 0 && (
          <div className="text-center py-6 text-slate-500 text-xs">
            No ground-truth sources match "{search}"
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Interactive Candidate Formula Card with 1-click Save to Formulations
 */
function CandidateFormulaCard({ formula, onSave, isSaved, isViewer, onRefinePrompt }) {
  return (
    <div className="my-4 p-4 sm:p-5 bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950 text-white border border-emerald-500/30 rounded-2xl shadow-lg not-prose relative overflow-hidden">
      {/* Subtle background glow */}
      <div className="absolute -top-12 -right-12 w-36 h-36 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none" />

      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-3 relative z-10">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 rounded-full flex items-center gap-1">
              <FlaskConical className="w-3 h-3 text-emerald-400" /> Novel Candidate Formula
            </span>
            {formula.PredictedEfficacy && (
              <span className="text-[10px] font-bold px-2 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-full flex items-center gap-1">
                ⭐ Predicted Efficacy: {formula.PredictedEfficacy}
              </span>
            )}
          </div>
          <h4 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
            {formula.Name}
            {formula.Code && (
              <span className="font-mono text-xs font-semibold px-2 py-0.5 bg-slate-800/80 text-emerald-300 border border-slate-700 rounded-md">
                {formula.Code}
              </span>
            )}
          </h4>
          {formula.TargetSpecs && (
            <p className="text-xs text-slate-300 mt-1 flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span><strong className="text-white">Target Spectrum:</strong> {formula.TargetSpecs}</span>
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => onSave(formula)}
          disabled={isSaved || isViewer}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-md shrink-0 cursor-pointer ${
            isSaved
              ? 'bg-emerald-600 text-white cursor-default'
              : isViewer
              ? 'bg-slate-700 text-slate-400 cursor-not-allowed'
              : 'bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-extrabold active:scale-95'
          }`}
        >
          {isSaved ? (
            <>
              <Check className="w-4 h-4 text-white" /> Saved to Formulations
            </>
          ) : (
            <>
              <PlusCircle className="w-4 h-4" /> Save to Formulations
            </>
          )}
        </button>
      </div>

      {/* Ingredients Recipe Table */}
      {Array.isArray(formula.Ingredients) && formula.Ingredients.length > 0 && (
        <div className="bg-slate-900/80 rounded-xl border border-slate-700/80 overflow-hidden mb-3 relative z-10">
          <div className="px-3 py-1.5 bg-slate-800/80 text-[11px] font-bold text-emerald-300 flex justify-between items-center border-b border-slate-700/50">
            <span className="flex items-center gap-1">
              <Layers className="w-3 h-3 text-emerald-400" /> Proposed Recipe Ingredients
            </span>
            <span className="text-[10px] text-slate-400">{formula.Ingredients.length} Active Components</span>
          </div>
          <div className="divide-y divide-slate-800 text-xs">
            {formula.Ingredients.map((ing, i) => (
              <div key={i} className="px-3 py-2 flex justify-between items-center hover:bg-slate-800/40 transition">
                <span className="font-medium text-slate-200">{ing.name || ing.Name}</span>
                <span className="font-mono font-semibold text-emerald-300 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-500/30">
                  {ing.quantity ?? ing.qty ?? 0} {ing.unit || 'ml'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {formula.Rationale && (
        <div className="text-xs text-slate-300 bg-slate-900/60 p-3 rounded-xl border border-slate-700/60 leading-relaxed mb-3 relative z-10">
          <span className="font-bold text-emerald-400">Scientific Rationale: </span>
          {formula.Rationale}
        </div>
      )}

      {/* 1-Click Multi-Turn Refinement Action Pills */}
      {onRefinePrompt && (
        <div className="pt-2.5 border-t border-slate-700/60 flex flex-wrap items-center gap-1.5 relative z-10">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-emerald-400" /> Refine Recipe:
          </span>
          <button
            type="button"
            onClick={() => onRefinePrompt(`For candidate formula "${formula.Name}", please formulate a lower-cost commercial version reducing ₹/L cost while retaining high efficacy. Provide exact recipe in \`\`\`formula ... \`\`\`.`)}
            className="text-[11px] px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold rounded-lg border border-slate-700 transition cursor-pointer active:scale-95"
          >
            💸 Lower Cost
          </button>
          <button
            type="button"
            onClick={() => onRefinePrompt(`For candidate formula "${formula.Name}", please propose an organic / bio-rational equivalent using natural botanical or biological extracts. Provide exact recipe in \`\`\`formula ... \`\`\`.`)}
            className="text-[11px] px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold rounded-lg border border-slate-700 transition cursor-pointer active:scale-95"
          >
            🌿 Bio / Organic
          </button>
          <button
            type="button"
            onClick={() => onRefinePrompt(`For candidate formula "${formula.Name}", optimize the ingredients to maximize fast initial knockdown within 24-48 hours. Provide exact recipe in \`\`\`formula ... \`\`\`.`)}
            className="text-[11px] px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold rounded-lg border border-slate-700 transition cursor-pointer active:scale-95"
          >
            ⚡ Boost Knockdown
          </button>
          <button
            type="button"
            onClick={() => onRefinePrompt(`For candidate formula "${formula.Name}", adjust the recipe to improve crop safety, reduce phytotoxicity risk, and broaden target selectivity. Provide exact recipe in \`\`\`formula ... \`\`\`.`)}
            className="text-[11px] px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold rounded-lg border border-slate-700 transition cursor-pointer active:scale-95"
          >
            🛡️ Crop Safety
          </button>
        </div>
      )}
    </div>
  );
}

const CATEGORY_PROMPTS = {
  herbicide: [
    'Which formula is best based on highest kill rate, longest control days, and broad-spectrum weed control?',
    'Rank all formulas by longest control days and complete kill rate across weed species.',
    'Rank the top 5 formulas for Bermuda Grass — show average efficacy and control days for each.',
    'Why did the same formula show different results on different dates? Compare weather conditions.',
    'Which weed species is the hardest to control? Show all formulas tried and their outcomes.',
  ],
  fungicide: [
    'Which fungicide formula has the highest average disease control across all trials?',
    'Compare preventive vs curative application timing outcomes for each disease target.',
    'Which disease target is hardest to control? Rank the top formulas tried on it.',
    'Why did the same fungicide fail on different dates? Analyze weather at application.',
    'Show trials by each investigator and average control achieved.',
  ],
  pesticide: [
    'Which pesticide formula achieved the highest pest mortality across all trials?',
    'Compare dosage rates — which dosage gives the best results for each pest species?',
    'Which pest species showed resistance or low response across all formulas tried?',
    'Why did the same formula show different results on different dates?',
    'Show me the top 3 formulas for each target pest species with their success rates.',
  ],
  nutrition: [
    'Which fertilizer formulation produced the highest yield improvement?',
    'Compare basal vs top dressing application — which gives better SPAD and yield?',
    'Which NPK composition resulted in the tallest plants and best leaf area?',
    'Show me all trials by each investigator and their average crop yield results.',
    'Which locations showed the best response to nutrition treatments?',
  ],
  biostimulant: [
    'Which biostimulant achieved the highest growth enhancement index?',
    'Compare seed coating vs foliar spray methods — which performs better?',
    'Which active biological agent (e.g. Trichoderma, seaweed) showed the best results?',
    'Why did the same biostimulant show different results in different trials?',
    'Rank the top formulas by root/shoot biomass improvement across all trials.',
  ]
};

export default function AIAssistant({ onMenuClick }) {
  const aiChat = useAIChat();
  const rawTrials = useTrials();
  const rawProjects = useProjects();
  const rawFormulations = useFormulations();
  const rawIngredients = useIngredients();
  const rawBlocks = useBlocks();
  const rawSettings = useSettings();
  const rawActiveCategory = useActiveCategory();
  const hasLoadedInitialData = useHasLoadedInitialData();
  const authSlice = useAuthSlice();
  const { updateState, getAppState } = useAppActions();
  const state = useMemo(() => {
    const full = getAppState ? (getAppState() || {}) : {};
    return {
      ...full,
      auth: authSlice,
      trials: rawTrials,
      projects: rawProjects,
      formulations: rawFormulations,
      ingredients: rawIngredients,
      blocks: rawBlocks,
      settings: rawSettings,
      activeCategory: rawActiveCategory,
      hasLoadedInitialData,
      aiChatSessions: aiChat ? aiChat.sessions : (full.aiChatSessions || []),
      currentAiChatSessionId: aiChat ? aiChat.currentSessionId : (full.currentAiChatSessionId ?? null),
    };
  }, [
    getAppState,
    authSlice,
    rawTrials,
    rawProjects,
    rawFormulations,
    rawIngredients,
    rawBlocks,
    rawSettings,
    rawActiveCategory,
    hasLoadedInitialData,
    aiChat,
  ]);
  const { confirm } = useConfirm();
  const location = useLocation();
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [streamingMessage, setStreamingMessage] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [thinkingPhase, setThinkingPhase] = useState(0);
  const [copied, setCopied] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [attachedImage, setAttachedImage] = useState(null); // { base64, mimeType, name, pixelSensor }
  const [isListening, setIsListening] = useState(false);
  const [isFieldWalkMode, setIsFieldWalkMode] = useState(false);
  const [savedFormulas, setSavedFormulas] = useState({});
  const [speakingMsgIdx, setSpeakingMsgIdx] = useState(null);
  const [activeTab, setActiveTab] = useState('chat'); // 'chat' | 'simulator'
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [instantLocalMode, setInstantLocalMode] = useState(() => (
    safeStorage.getItem('ai_instant_local_mode') === 'true'
  ));
  const toggleInstantLocalMode = useCallback(() => {
    setInstantLocalMode(prev => {
      const next = !prev;
      safeStorage.setItem('ai_instant_local_mode', String(next));
      return next;
    });
  }, []);
  const [responseMode, setResponseMode] = useState(() => (
    safeStorage.getItem('ai_response_mode') || 'deep'
  ));
  const handleChangeResponseMode = useCallback((mode) => {
    setResponseMode(mode);
    safeStorage.setItem('ai_response_mode', mode);
  }, []);
  const [isToolsDrawerOpen, setIsToolsDrawerOpen] = useState(false);
  const [composerPalette, setComposerPalette] = useState(null); // null | { type: 'slash' | 'mention', query: string }
  const [sidebarSearchQuery, setSidebarSearchQuery] = useState('');
  const toolsPopoverRef = useRef(null);

  useEffect(() => {
    if (!isToolsDrawerOpen) return;
    const handleClickOutside = (e) => {
      if (toolsPopoverRef.current && !toolsPopoverRef.current.contains(e.target)) {
        setIsToolsDrawerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isToolsDrawerOpen]);
  const [quickPeekTrial, setQuickPeekTrial] = useState(null);
  const [expandedSourcesIdx, setExpandedSourcesIdx] = useState(null);
  const [simFormId, setSimFormId] = useState('');
  const [simCustomForm, setSimCustomForm] = useState('');
  const [simTarget, setSimTarget] = useState('');
  const [simCrop, setSimCrop] = useState('');
  const [simDosage, setSimDosage] = useState('2.5 ml/L');
  const [simTemp, setSimTemp] = useState('28°C');
  const [simRain, setSimRain] = useState('No Rain (Dry 24h)');
  const [isSimulating, setIsSimulating] = useState(false);
  const [simResult, setSimResult] = useState(null);
  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const isUserNearBottomRef = useRef(true);
  const cancelGenerationRef = useRef(false);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [generationStage, setGenerationStage] = useState('');
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const recognitionRef = useRef(null);

  const activeCategory = state.activeCategory || 'herbicide';
  const config = getCategoryConfig(activeCategory);
  const primaryObsField = getPrimaryObservationField(activeCategory);
  const suggestedPrompts = CATEGORY_PROMPTS[activeCategory] || CATEGORY_PROMPTS.herbicide;
  const isViewer = state.auth?.user?.role === 'viewer';

  const categoryFormulations = (state.formulations || []).filter(f => (f.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase());
  const categoryTrials = (state.trials || []).filter(t => (t.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase());
  const uniqueTargets = Array.from(new Set(categoryTrials.map(t => t[config.targetField] || t.WeedTarget || t.DiseaseTarget || t.PestTarget || t.NutrientType || t.BiostimulantType || t.Target || t.Crop || '').filter(Boolean))).slice(0, 15);

  // Consume incoming prefilledPrompt from Formulations / LinkedTrialsModal ("AI Optimize")
  useEffect(() => {
    if (location.state?.prefilledPrompt) {
      setInput(location.state.prefilledPrompt);
      setActiveTab('chat');
      navigate(location.pathname, { replace: true, state: {} });
      setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [location.state, location.pathname, navigate]);

  // Stop any active speech synthesis on unmount or tab switch
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const allSessions = state.aiChatSessions || [];
  const sessions = [...allSessions]
    .filter(s => (s.category || 'herbicide') === activeCategory)
    .sort((a, b) => Number(b.timestamp || b.id || 0) - Number(a.timestamp || a.id || 0));
  const currentSessionId = state.currentAiChatSessionId;
  const currentSession = sessions.find(s => s.id === currentSessionId) || { id: null, messages: [] };
  const history = currentSession.messages;

  const filteredHistory = history.filter(msg => {
    if (!searchQuery.trim()) return true;
    return msg.content.toLowerCase().includes(searchQuery.toLowerCase());
  });

  // Migrate legacy chat history on mount
  useEffect(() => {
    if ((!state.aiChatSessions || state.aiChatSessions.length === 0) && state.aiChatHistory && state.aiChatHistory.length > 0) {
      const legacySession = {
        id: Date.now().toString(),
        title: 'Legacy Chat',
        messages: state.aiChatHistory,
        timestamp: Date.now()
      };
      updateState({ aiChatSessions: [legacySession], aiChatHistory: [] });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clear stale Gemini quota/block cache every time the AI assistant is opened
  useEffect(() => {
    resetGeminiState();
  }, []);

  // Seamless session preservation: restore previous active session on mount
  useEffect(() => {
    const returnToAi = sessionStorage.getItem('return_to_ai_assistant');
    const lastSessionId = sessionStorage.getItem('last_ai_session_id');
    sessionStorage.removeItem('return_to_ai_assistant');

    if (returnToAi && lastSessionId) {
      const match = (state.aiChatSessions || []).find(s => s.id === lastSessionId);
      if (match) {
        updateState({ currentAiChatSessionId: lastSessionId });
        return;
      }
    }

    // If state.currentAiChatSessionId is already valid in active category sessions, keep it!
    if (state.currentAiChatSessionId) {
      const exists = (state.aiChatSessions || []).some(s => s.id === state.currentAiChatSessionId);
      if (exists) return;
    }

    // If no active session is selected, load the most recent session in this category if available
    const categorySessions = (state.aiChatSessions || []).filter(s => (s.category || 'herbicide') === activeCategory);
    if (categorySessions.length > 0 && !state.currentAiChatSessionId) {
      updateState({ currentAiChatSessionId: categorySessions[0].id });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Efficient, quota-safe chat sessions persistence (Prevents runaway Firebase writes)
  const lastSavedSessionHashRef = useRef({});
  useEffect(() => {
    let mounted = true;
    if (!state.hasLoadedInitialData || !sessions || sessions.length === 0) return;

    // 1. Immediately persist full sessions to local storage (0 Firebase quota, offline-safe)
    safeStorage.setJson('aiChatSessions', sessions);

    // 2. Debounce and save ONLY the currently active/modified session to Firebase
    const activeSession = sessions.find(s => s.id === (currentSessionId || sessions[0]?.id));
    if (!activeSession) return;

    const sessionContentHash = `${activeSession.id}_${activeSession.messages?.length || 0}_${activeSession.updatedAt || activeSession.timestamp || 0}`;
    if (lastSavedSessionHashRef.current[activeSession.id] === sessionContentHash) {
      return;
    }

    const timer = setTimeout(async () => {
      try {
        if (!mounted) return;
        lastSavedSessionHashRef.current[activeSession.id] = sessionContentHash;
        await saveAiChatSession(activeSession, getAppState);
      } catch (err) {
        console.warn('Background save active session to Firebase failed:', err);
      }
    }, 1200);

    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, currentSessionId, state.hasLoadedInitialData]);

  // Non-blocking background warm-up of Next-Gen RAG Index (Zero Firebase reads/writes, cached in IndexedDB)
  useEffect(() => {
    if (state.hasLoadedInitialData && state.trials?.length) {
      initRAGIndex({
        trials: state.trials || [],
        formulations: state.formulations || [],
        projects: state.projects || [],
        ingredients: state.ingredients || [],
        activeCategory
      }).catch(err => {
        console.warn('[AIAssistant] Background RAG warm-up warning:', err);
      });
    }
  }, [state.hasLoadedInitialData, state.trials, state.formulations, state.projects, state.ingredients, activeCategory]);

  // Load initial sessions
  useEffect(() => {
    let mounted = true;
    const fetchSessions = async () => {
      try {
         const remoteSessions = await getAiChatSessions({}, getAppState);
         if (mounted && remoteSessions && remoteSessions.length > 0) {
            updateState({ aiChatSessions: remoteSessions });
         } else if (mounted) {
            const parsed = safeStorage.getJson('aiChatSessions', []);
            if (Array.isArray(parsed) && parsed.length > 0) {
               updateState({ aiChatSessions: parsed });
            }
         }
      } catch (err) {
         console.error('Failed to load chat sessions:', err);
      }
    };
    if (state.hasLoadedInitialData) {
       fetchSessions();
    }
    return () => { mounted = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.hasLoadedInitialData]);

  // Dynamic thinking phase & latency timer
  useEffect(() => {
    let timer = null;
    if (isLoading) {
      setElapsedSeconds(0);
      setThinkingPhase(0);
      const start = Date.now();
      timer = setInterval(() => {
        const elapsed = Math.floor((Date.now() - start) / 1000);
        setElapsedSeconds(elapsed);
        if (elapsed < 2) setThinkingPhase(0);
        else if (elapsed < 5) setThinkingPhase(1);
        else if (elapsed < 10) setThinkingPhase(2);
        else setThinkingPhase(3);
      }, 500);
    } else {
      setElapsedSeconds(0);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [isLoading]);

  // High-performance smooth scroll on new messages, instant stick scroll on stream chunks
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!isUserNearBottomRef.current) return;
    if (streamingMessage) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [history.length, isLoading, streamingMessage]);

  const scrollToBottom = useCallback(() => {
    isUserNearBottomRef.current = true;
    setShowScrollDown(false);
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  const handleAttachImage = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const dataUrl = ev.target.result;
      const [header, base64] = dataUrl.split(',');
      const mimeType = header.match(/:(.*?);/)?.[1] || 'image/jpeg';

      // Immediately run in-browser pixel vegetation sensor (Herbicide plot cover only)
      let pixelSensor = null;
      if (activeCategory === 'herbicide') {
        try {
          const pix = await analyzeWeedCover(dataUrl, true);
          pixelSensor = {
            greenRatio: Math.round((pix.greenRatio || 0) * 100),
            deadRatio: Math.round((pix.deadRatio || 0) * 100),
            vari: pix.vari !== undefined ? Number(pix.vari).toFixed(3) : null,
            verdict: pix.pixelVerdict || ''
          };
        } catch (err) {
          console.warn('[AI Assistant] In-browser pixel sensor failed:', err);
        }
      }

      setAttachedImage({ base64, mimeType, name: file.name, pixelSensor });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleVoiceInput = () => {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      toastService.show({ msg: 'Voice input not supported in this browser', type: 'error' });
      return;
    }
    if (isListening) {
      recognitionRef.current?.stop();
      return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new SR();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognitionRef.current = recognition;
    const original = input;
    recognition.onresult = (ev) => {
      let interim = '', final = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) final += ev.results[i][0].transcript;
        else interim += ev.results[i][0].transcript;
      }
      setInput((original ? original + ' ' : '') + final + interim);
    };
    recognition.onend = () => setIsListening(false);
    recognition.onerror = () => setIsListening(false);
    recognition.start();
    setIsListening(true);
  };

  const toggleFieldWalkMode = () => {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      toastService.show({ msg: 'Voice recognition not supported in this browser', type: 'error' });
      return;
    }

    if (isFieldWalkMode) {
      setIsFieldWalkMode(false);
      recognitionRef.current?.stop();
      toastService.show({ msg: 'Field Walk Mode paused', type: 'info' });
      return;
    }

    setIsFieldWalkMode(true);
    toastService.show({ msg: '🎙️ Field Walk Mode Active: Speak plot observations hands-free', type: 'success' });

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = 'en-US';
    recognitionRef.current = recognition;

    recognition.onresult = async (ev) => {
      const lastResultIndex = ev.results.length - 1;
      const transcript = ev.results[lastResultIndex][0]?.transcript?.trim();
      if (!transcript) return;

      logger.log('[Field Walk] Captured voice scout utterance:', transcript);

      const scoutData = toolParseVoiceScout({ transcript }, { trials: state.trials || [] });
      if (scoutData && scoutData.success) {
        const obs = scoutData.data;

        if ('speechSynthesis' in window) {
          try {
            window.speechSynthesis.cancel();
            const speakText = `Observation logged for ${obs.plot}. ${obs.efficacy} percent control with ${obs.formulation}.`;
            const utterance = new SpeechSynthesisUtterance(speakText);
            utterance.rate = 1.05;
            window.speechSynthesis.speak(utterance);
          } catch (speakErr) {
            console.warn('[Field Walk] Speech synthesis failed:', speakErr);
          }
        }

        const assistantMsg = `🎙️ **Field Walk Scout Note Captured**\n\nSpoken observation: *"${transcript}"*\n\n\`\`\`artifact\n${JSON.stringify(scoutData.artifact)}\n\`\`\``;

        const currentSession = (state.aiChatSessions || []).find(s => s.id === state.currentAiChatSessionId);
        const currentTurns = currentSession?.messages || [];
        const updatedTurns = [
          ...currentTurns,
          { role: 'user', content: `🎙️ [Field Scout Voice]: "${transcript}"` },
          {
            role: 'assistant',
            content: assistantMsg,
            meta: { timestamp: new Date().toLocaleTimeString(), model: 'Field Walk Scout Engine' }
          }
        ];

        let sId = state.currentAiChatSessionId || Date.now().toString();
        let updatedSessions = [...(state.aiChatSessions || [])];
        const sIdx = updatedSessions.findIndex(s => s.id === sId);
        if (sIdx !== -1) {
          updatedSessions[sIdx] = { ...updatedSessions[sIdx], messages: updatedTurns };
        } else {
          updatedSessions.unshift({
            id: sId,
            title: `Field Walk: ${obs.plot}`,
            messages: updatedTurns,
            timestamp: Date.now(),
            category: activeCategory
          });
        }
        updateState({ aiChatSessions: updatedSessions, currentAiChatSessionId: sId });
      }
    };

    recognition.onerror = (e) => {
      console.warn('[Field Walk] Voice recognition error:', e);
      if (e.error !== 'no-speech') {
        setIsFieldWalkMode(false);
      }
    };

    recognition.onend = () => {
      if (recognitionRef.current && isFieldWalkMode) {
        try {
          recognitionRef.current.start();
        } catch { /* ignore recognition restart errors */ }
      }
    };

    try {
      recognition.start();
    } catch (e) {
      console.warn('Recognition start failed:', e);
    }
  };

  const handleSaveVoiceObservation = async (obsData) => {
    const { saveVoiceObservationAction } = await import('../services/aiActionHandlers.js');
    return saveVoiceObservationAction({
      obsData,
      isViewer,
      trials: state.trials,
      activeCategory,
      getAppState,
      updateState,
    });
  };

  /**
   * 1-Click Autonomous Trial Doctor Database Repair Handler
   * Applies validated EWRS milestones and baseline updates directly to trials and Firestore.
   */
  const handleApplyDataFix = async (fixTarget) => {
    const { applyDataFixAction } = await import('../services/aiActionHandlers.js');
    await applyDataFixAction({
      fixTarget,
      isViewer,
      trials: state.trials,
      getAppState,
      updateState,
    });
  };

  const handleStopGenerating = useCallback(() => {
    cancelGenerationRef.current = true;
    const partial = streamingMessage?.trim();
    if (partial && currentSessionId) {
      const updatedSessions = allSessions.map(s => {
        if (s.id !== currentSessionId) return s;
        return {
          ...s,
          messages: [
            ...(s.messages || []),
            {
              role: 'assistant',
              content: `${partial}\n\n*(Generation stopped by user)*`,
              meta: {
                duration: `${elapsedSeconds}s (Stopped)`,
                model: 'Partial',
                responseMode,
                provenance: 'Stopped',
                timestamp: new Date().toLocaleTimeString()
              }
            }
          ],
          timestamp: Date.now()
        };
      });
      updateState({ aiChatSessions: updatedSessions });
    }
    setIsLoading(false);
    setStreamingMessage('');
    setGenerationStage('');
  }, [streamingMessage, currentSessionId, allSessions, elapsedSeconds, responseMode, updateState]);

  const sendMessage = useCallback(async (text, { bypassCache = false } = {}) => {
    const userMsg = text.trim();
    if (!userMsg || isLoading) return;
    cancelGenerationRef.current = false;
    setGenerationStage('Analyzing request...');

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    
    // Check viewer permissions first
    const isViewer = state.auth?.user?.role === 'viewer';
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot send messages to AI Assistant.', type: 'error' });
      return;
    }
    
    // Validate category for AI analysis isolation
    validateAIAnalysisCategory(activeCategory, 'AI Assistant analysis');
    
    // Validate user has access to this category
    const userCategoryAccess = state.auth?.user?.categoryAccess || [];
    if (userCategoryAccess.length > 0 && !userCategoryAccess.includes(activeCategory)) {
      toastService.show({ 
          msg: `Access denied: You do not have permission to use AI analysis for ${activeCategory} category.`, 
          type: 'error' 
        });
      return;
    }
    
    setInput('');
    setComposerPalette(null);
    const img = attachedImage;
    setAttachedImage(null);
    setIsLoading(true);

    const displayContent = img ? `📎 [Image: ${img.name}]\n${userMsg}` : userMsg;
    const newHistory = [...history, { role: 'user', content: displayContent }];

    let activeSessionId = currentSessionId;
    let newSessions = [...allSessions];

    if (!activeSessionId) {
      activeSessionId = Date.now().toString();
      const newSession = {
        id: activeSessionId,
        title: userMsg.substring(0, 30) + (userMsg.length > 30 ? '...' : ''),
        messages: newHistory,
        timestamp: Date.now(),
        category: activeCategory
      };
      newSessions = [newSession, ...newSessions];
    } else {
      const sessionIndex = newSessions.findIndex(s => s.id === activeSessionId);
      if (sessionIndex !== -1) {
        const existingTitle = String(newSessions[sessionIndex].title || '').trim();
        const isGenericTitle = !existingTitle || /^(new conversation|hi+|hello+|hey+|thanks|thank you|help|ok|okay)$/i.test(existingTitle);
        const isSubstantive = !/^(hi+|hello+|hey+|thanks|thank you|help|ok|okay)[!?.~]*$/i.test(userMsg.trim());
        newSessions[sessionIndex] = {
          ...newSessions[sessionIndex],
          title: (isGenericTitle && isSubstantive)
            ? (userMsg.substring(0, 36) + (userMsg.length > 36 ? '...' : ''))
            : existingTitle,
          messages: newHistory,
          timestamp: Date.now(),
          category: newSessions[sessionIndex].category || activeCategory
        };
      }
    }

    updateState({ aiChatSessions: newSessions, currentAiChatSessionId: activeSessionId });
    try {
      sessionStorage.setItem('last_ai_session_id', activeSessionId);
    } catch { /* ignore sessionStorage errors */ }

    const startTime = Date.now();
    try {
      // === 0-MS CONVERSATIONAL & GREETING FAST-PATH (No unnecessary RAG/LLM dump) ===
      const normalizedCasual = userMsg.toLowerCase().replace(/[!?.~,]+/g, '').trim();
      const isGreeting = /^(hi+|hello+|hey+|hola|namaste|good\s*(morning|afternoon|evening)|yo|sup)(\s+(there|ai|assistant|bot|team))?$/i.test(normalizedCasual);
      const isThanksOrAck = /^(thanks|thank\s*you|thx|ty|ok|okay|got\s*it|cool|nice|great|awesome|perfect|sounds\s*good|bye|goodbye)$/i.test(normalizedCasual);
      const isHelpOrMeta = /^(who\s+are\s+you|what\s+can\s+you\s+do|help|how\s+to\s+use|commands?|features?)$/i.test(normalizedCasual);

      if (!img && (isGreeting || isThanksOrAck || isHelpOrMeta)) {
        const catTrialsCount = (state.trials || []).filter(t => (t.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase()).length;
        const catFormsCount = (state.formulations || []).filter(f => (f.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase()).length;
        let casualReply = '';
        let casualSuggestions = [];

        if (isGreeting) {
          casualReply = `Hi! I'm your **Miklens ${config.name} AI Assistant** — connected to **${catTrialsCount} ${activeCategory} trials** and **${catFormsCount} formulations**.\n\nWhat would you like to check or analyze today?`;
          casualSuggestions = [
            `Which ${activeCategory} formulation is performing best so far?`,
            `Run a Trial Doctor audit on recent active trials`,
            `Compare top formulations by efficacy and control duration`
          ];
        } else if (isThanksOrAck) {
          casualReply = `You're welcome! Let me know whenever you want to inspect a trial, compare formulations, run ANOVA/ED50 stats, or design a new recipe.`;
          casualSuggestions = [
            `Show top-performing ${activeCategory} trials`,
            `Check spray weather risks for active trials`
          ];
        } else {
          casualReply = `I can help you with your **${config.name}** research (**${catTrialsCount} trials**, **${catFormsCount} formulations**):\n\n- **Search & Rank:** Find best formulations, control duration, and target-specific winners\n- **Diagnostics & Stats:** Run **Trial Doctor** audits, **One-Way ANOVA**, **Colby synergy**, or **ED50** dose-response\n- **Formulation Design:** Suggest new recipes with cost & compatibility checks (avoiding duplicates)\n- **Field Photos & Weather:** Analyze plot photos or check spray rainfastness windows\n\nType \`/\` for quick commands or \`@\` to pin a specific formulation.`;
          casualSuggestions = [
            `Rank top 5 ${activeCategory} formulations`,
            `Run Trial Doctor diagnostic check`,
            `Design a new ${activeCategory} candidate formulation`
          ];
        }

        const casualMsgObj = {
          role: 'assistant',
          content: casualReply,
          suggestions: casualSuggestions,
          meta: {
            duration: '0.0s (Instant)',
            model: 'Local Assistant',
            responseMode,
            provenance: 'Instant Assistant',
            timestamp: new Date().toLocaleTimeString()
          }
        };

        const sIdx = newSessions.findIndex(s => s.id === activeSessionId);
        if (sIdx !== -1) {
          newSessions[sIdx] = {
            ...newSessions[sIdx],
            messages: [...newHistory, casualMsgObj],
            timestamp: Date.now()
          };
          updateState({ aiChatSessions: newSessions });
        }
        setIsLoading(false);
        setStreamingMessage('');
        return;
      }

      // === AGENTIC AGRONOMIC TOOL EXECUTION LAYER ===
      const toolContext = {
        trials: state.trials || [],
        formulations: state.formulations || [],
        projects: state.projects || [],
        ingredients: state.ingredients || [],
        blocks: state.blocks || [],
        organisations: state.organisations || [],
        sprayLogs: state.sprayLogs || [],
        analysisLogs: state.analysisLogs || [],
        userRole: state.auth?.user?.role || 'scientist',
        activeCategory
      };

      const routedQuery = routeAgronomicQuery(userMsg, toolContext);
      const dbIntelResult = !img ? answerStructuredDatabaseQuery(userMsg, toolContext) : null;
      const activeProjectId = state.currentProjectId || state.selectedProjectId || 'default';
      const activeUserId = state.auth?.user?.uid || state.auth?.user?.email || 'local';
      const researchMemContext = formatResearchMemoryContext(activeCategory, activeProjectId, activeUserId);

      let executedTool = null;
      let pendingDataFix = null;
      try {
        executedTool = await detectAndExecuteAgronomicTool(userMsg, toolContext);
        if (executedTool?.result?.artifact?.repairedTrialPayload && executedTool?.result?.artifact?.requiresConfirmation !== false) {
          // Never silently mutate database records: stage as a proposed fix requiring explicit user confirmation
          pendingDataFix = {
            type: 'single',
            trialName: executedTool.result.artifact.trialName,
            trialId: executedTool.result.artifact.trialId,
            currentIssue: executedTool.result.artifact.currentIssue,
            proposedEfficacy: executedTool.result.artifact.finalEfficacy,
            proposedDuration: executedTool.result.artifact.controlDuration,
            repairedTrialPayload: executedTool.result.artifact.repairedTrialPayload,
            status: 'pending'
          };
        }
        if (executedTool?.result?.data?.updatedTrialsPayload && executedTool?.result?.data?.fixedIds) {
          // Never silently batch-mutate database records: require explicit before/after user approval
          const fixedIdsArr = Array.from(executedTool.result.data.fixedIds);
          pendingDataFix = {
            type: 'batch_all',
            fixedCount: fixedIdsArr.length,
            highlights: executedTool.result.data.highlights || [],
            updatedTrialsPayload: executedTool.result.data.updatedTrialsPayload,
            fixedIds: fixedIdsArr,
            status: 'pending'
          };
        }
      } catch (toolErr) {
        console.warn('[AI Assistant] Tool intent execution error:', toolErr);
      }

      // === MULTI-TURN CONVERSATION MEMORY ASSEMBLY ===
      // Keep only the last 6 messages (3 recent turns) to prevent unbounded token growth across long sessions
      const rawPast = newHistory.slice(-7, -1);
      const isFollowUp = rawPast.length > 0;
      const turnCount = Math.floor(rawPast.length / 2) + 1;

      // === ZERO-QUOTA SEMANTIC RESPONSE CACHE CHECK ===
      const activeCatLower = (activeCategory || 'herbicide').toLowerCase();
      const cacheModelName = (typeof window !== 'undefined' && window._activeApiModelOverride)
        || getAppState()?.settings?.apiModel
        || getAppState()?.settings?.selectedModel
        || DEFAULT_GEMINI_MODEL;
      const PROMPT_VERSION = `v5_${responseMode}`;
      const corpusSig = computeCorpusSignature({
        trials: state.trials || [],
        formulations: state.formulations || [],
        projects: state.projects || [],
        ingredients: state.ingredients || [],
        cat: activeCatLower
      });
      const respCacheKey = buildAIResponseCacheKey({
        promptVersion: PROMPT_VERSION,
        modelName: instantLocalMode ? 'local' : cacheModelName,
        category: activeCatLower,
        projectId: activeProjectId,
        userId: activeUserId,
        corpusSig,
        query: userMsg
      });
      if (!bypassCache && !img && !isFollowUp && AI_RESPONSE_CACHE.has(respCacheKey)) {
        const cachedEntry = AI_RESPONSE_CACHE.get(respCacheKey);
        if (cachedEntry && (Date.now() - cachedEntry.ts) < AI_RESPONSE_CACHE_TTL_MS) {
          logger.log(`[AI Quota Saver] Zero-token cache hit for "${userMsg.slice(0, 40)}"`);
          // Persist user/project/category research memory for intelligent multi-session continuity
      updateResearchMemory({
        category: activeCategory,
        projectId: state.currentProjectId || state.selectedProjectId || 'default',
        userId: state.auth?.user?.uid || state.auth?.user?.email || 'local',
        formulations: [],
        targets: [],
        finding: null,
        nextExperiment: null
      });

      const sessionIndex = newSessions.findIndex(s => s.id === activeSessionId);
          if (sessionIndex !== -1) {
            newSessions[sessionIndex] = {
              ...newSessions[sessionIndex],
              messages: [
                ...newHistory,
                {
                  ...cachedEntry.message,
                  meta: {
                    ...cachedEntry.message.meta,
                    duration: '0.0s (Cached • 0 API Quota)',
                    timestamp: new Date().toLocaleTimeString()
                  }
                }
              ]
            };
            updateState({ aiChatSessions: newSessions });
          }
          setIsLoading(false);
          setStreamingMessage('');
          return;
        }
        AI_RESPONSE_CACHE.delete(respCacheKey);
      }

      // === KEYWORD + CONCEPT-CLUSTER RETRIEVAL ===
      // Classify whether this query actually needs database RAG retrieval or is a general agronomy question
      const hasToolGroundTruth = Boolean(executedTool && executedTool.result?.success);
      const isRecipeDesignIntent = routedQuery.intent === RESEARCH_INTENTS.FORMULATION_INTELLIGENCE || /\b(suggest|design|new formula|novel|create formula|build formula|formulate|optimize|recipe|candidate|improve formula|mix)\b/i.test(userMsg);
      const isFeasibilityIntent = /\b(will .* work|feasibility|feasible|predict|spectrum|susceptible|tolerant)\b/i.test(userMsg);
      const isDatabaseQuery = Boolean(
        hasToolGroundTruth ||
        dbIntelResult?.matched ||
        responseMode === 'strict_db' ||
        routedQuery?.entities?.formulation ||
        routedQuery?.entities?.target ||
        routedQuery?.entities?.trialId ||
        isRecipeDesignIntent ||
        isFeasibilityIntent ||
        /\b(trial|trials|plot|plots|formulation|formulations|formula|recipe|ingredient|compare|rank|top|best|worst|efficacy|wce|control|days|daa|dosage|dose|rain|weather|anova|ed50|doctor|audit|data|record|project|our|my|database|db|weed|disease|pest|crop)\b/i.test(userMsg) ||
        isFollowUp
      );

      let ragResult = null;
      let ragContextText = '';
      const activeModelName = (typeof window !== 'undefined' && window._activeApiModelOverride)
        || getAppState()?.settings?.apiModel
        || getAppState()?.settings?.selectedModel
        || DEFAULT_GEMINI_MODEL;

      const geminiKeys = getAPIKeys('gemini');
      const geminiKey = (Array.isArray(geminiKeys) ? geminiKeys[0] : '') || state.settings?.geminiApiKey || '';
      const embeddingConfig = (state.settings?.enableSemanticEmbeddings && geminiKey && !isOffline)
        ? { enabled: true, apiKey: geminiKey, model: 'gemini-embedding-001' }
        : null;
      const rerankerFn = (state.settings?.enableNeuralReranker && geminiKey && !isOffline)
        ? createNeuralRerankerProvider({ apiKey: geminiKey, model: activeModelName })
        : null;

      // Enrich short/referential follow-up queries with the prior user turn so RAG retrieves the right trials
      const prevUserTurn = isFollowUp ? (rawPast.filter(m => m.role === 'user').slice(-1)[0]?.content || '') : '';
      const isShortOrReferential = userMsg.split(/\s+/).length <= 7 || /\b(it|them|those|that|this|these|why|how|second|first|both|more|details|dosage)\b/i.test(userMsg);
      const effectiveRagQuery = (isFollowUp && prevUserTurn && isShortOrReferential)
        ? `${prevUserTurn} — ${userMsg}`
        : userMsg;

      if (isDatabaseQuery) {
        setGenerationStage('Searching trial database (RAG)...');
        try {
          ragResult = await retrieveRAGContext({
            query: effectiveRagQuery,
            conversationHistory: rawPast,
            trials: state.trials || [],
            formulations: state.formulations || [],
            projects: state.projects || [],
            ingredients: state.ingredients || [],
            activeCategory,
            topK: hasToolGroundTruth ? 6 : 14,
            includeFullScan: !hasToolGroundTruth,
            maxContextChars: hasToolGroundTruth ? 5500 : 11000,
            embeddingConfig,
            rerankerFn
          });
          if (ragResult && ragResult.contextText) {
            ragContextText = ragResult.contextText;
            logger.log(`[Next-Gen RAG] Retrieved ${ragResult.chunkCount} chunks in ${ragResult.retrievalDuration}ms for "${effectiveRagQuery.slice(0, 40)}" (0 Firebase reads)`);
          }
        } catch (ragErr) {
          console.warn('[Next-Gen RAG] Hybrid retrieval fallback:', ragErr);
        }
      }

      // Fallback context compression if RAG produced no text (only for database queries)
      let compressedContext = ragContextText;
      let compressionRatio = 0;
      if (isDatabaseQuery && !compressedContext) {
        const { contextString: memoryContext } = buildAIMemoryContext(
          state.trials,
          state.formulations,
          state.projects,
          state.ingredients,
          activeCategory
        );
        const comp = compressAIContext(memoryContext, effectiveRagQuery);
        compressedContext = comp.compressedContext;
        compressionRatio = comp.compressionRatio;
      }

      // Category isolation metrics
      const aiContext = createCategoryAwareAIContext(
        activeCategory,
        state.trials,
        state.projects,
        state.formulations,
        state.auth?.user
      );
      logCategoryIsolationMetrics('AI Assistant Chat', activeCategory, aiContext.isolationMetrics);

      // === LIVE REAL-TIME DATABASE TELEMETRY & SYNOPSIS ===
      const liveCatTrials = (state.trials || []).filter(t => (t.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase());
      const liveCatForms = (state.formulations || []).filter(f => (f.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase());
      const liveFinalizedTrials = liveCatTrials.filter(t => t.IsCompleted === true || t.IsCompleted === 'true' || t.ControlFinalized === true || t.ControlFinalized === 'true' || ['completed', 'finalized'].includes((t.Status || '').toLowerCase())).length;
      const liveActiveTrials = Math.max(0, liveCatTrials.length - liveFinalizedTrials);
      const liveTargets = [...new Set(liveCatTrials.map(t => t[config.targetField] || t.WeedTarget || t.DiseaseTarget || t.PestTarget || t.NutrientType || t.BiostimulantType || t.Target || t.Crop).filter(Boolean))];
      
      const formStats = {};
      for (const t of liveCatTrials) {
        const name = t.Formulation || t.formulation || t.FormulationName || 'Unknown';
        if (!formStats[name]) formStats[name] = { count: 0, sustainedCount: 0, maxEff: 0, maxDays: 0, bestComposite: 0 };
        formStats[name].count++;
        const effVal = getTrialCalculatedEfficacy(t, activeCategory);
        const effNum = (effVal !== null && !isNaN(effVal)) ? Math.round(effVal) : 0;
        const hasExplicitDur = t.FinalControlDuration !== undefined && t.FinalControlDuration !== null && String(t.FinalControlDuration).trim() !== '';
        const daysNum = hasExplicitDur ? Number(t.FinalControlDuration) : Number(calculateEffectiveControlDays(t) || 0);
        if (daysNum > 0) formStats[name].sustainedCount++;
        if (effNum > formStats[name].maxEff) formStats[name].maxEff = effNum;
        if (daysNum > formStats[name].maxDays) formStats[name].maxDays = daysNum;
        const composite = (daysNum >= 7 ? 200 : daysNum > 0 ? 100 : 0) + effNum * 0.65 + Math.min(daysNum, 60) * 0.6;
        if (composite > formStats[name].bestComposite) formStats[name].bestComposite = composite;
      }
      const topRankedForms = Object.entries(formStats)
        .sort((a, b) => b[1].bestComposite - a[1].bestComposite || b[1].maxDays - a[1].maxDays || b[1].maxEff - a[1].maxEff)
        .slice(0, 20)
        .map(([name, s]) => `${name} (${s.count} plots, peak ${activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? '+' : ''}${s.maxEff}%, max ${s.maxDays > 0 ? `${s.maxDays}d sustained` : '0d single-day only'})`);

      const liveDbTelemetry = `
CURRENT LIVE DATABASE TELEMETRY FOR ${activeCategory.toUpperCase()}:
- Total Field Plot Trials: ${liveCatTrials.length} plots (${liveActiveTrials} active, ${liveFinalizedTrials} finalized)
- Registered Formulations in Organization: ${liveCatForms.length} distinct formulations
- Top Benchmarked Formulations in Trials: ${topRankedForms.join(', ') || 'None recorded yet'}
- Target Species Tested: ${liveTargets.slice(0, 8).join(', ') || 'General target species'}
- Available Raw Materials Inventory: ${(state.ingredients || []).length} registered chemical/organic raw materials
Directly leverage these verified numbers and trial metrics whenever answering. When a \`FULL-DATABASE EXACT FILTER SCAN\` or \`REAL-TIME VERIFIED AGRONOMIC TOOL EXECUTION RESULT\` is present in context, treat it as the exhaustive ranking across ALL ${liveCatTrials.length} trials (not just recent trials).`;

      const toolGrounding = executedTool && executedTool.result?.success
        ? `\n\nREAL-TIME VERIFIED AGRONOMIC TOOL EXECUTION RESULT:
Tool Name: ${executedTool.toolName}
Calculated Ground Truth: ${JSON.stringify(executedTool.result.data)}
NOTE: Do NOT echo or output raw \`\`\`artifact JSON blocks — the interactive data table/chart widget is attached automatically by the system. Directly cite and synthesize these verified calculations in a crisp, genuine scientific explanation.`
        : '';

      const formIntelWorkflow = isRecipeDesignIntent
        ? runFormulationIntelligenceWorkflow({
            trials: state.trials || [],
            formulations: state.formulations || [],
            ingredients: state.ingredients || [],
            activeCategory,
            target: routedQuery.entities.target || ''
          })
        : null;

      const feasibilityDirective = isFeasibilityIntent ? `
FEASIBILITY & SPECTRUM PREDICTIONS ("WILL MY NEW FORMULA WORK?"):
- Provide predicted efficacy percentage based on synergy and real trial records (explicitly labeled as PREDICTED, not field-validated).
- Categorize targets into Susceptible (85-100%), Moderate, and Tolerant.
- Output a structured \`\`\`artifact:feasibility ... \`\`\` JSON block when evaluating candidate recipes.` : '';

      const novelRecipeDirective = isRecipeDesignIntent ? `
FORMULA DUPLICATION AVOIDANCE:
- Check if proposed formula recipes (ingredients and quantities) match existing database formulations. If identical, flag immediately: "⚠️ Duplicate Formula: This exact recipe already exists as [🧪 Formula: Name](#/formulations?focus=ID). To avoid redundant trials, test a variant or use existing trial records."

7-STAGE FORMULATION RESEARCH WORKFLOW (VERIFIED DATA):
${JSON.stringify(formIntelWorkflow)}
CRITICAL: Any predicted efficacy for a novel candidate MUST be clearly labeled as "Predicted (Theoretical — requires RCBD field validation)" and NEVER presented as field-validated performance.
1. FULL HISTORICAL BENCHMARK GROUNDING:
   - Cite ONLY verified top-performing ${activeCategory} formulas actually present in the database above (${topRankedForms.slice(0, 3).join('; ') || 'as retrieved from context'}). Never invent or cite formulas from another category.
2. MOA COMPLEMENTARITY, COMPATIBILITY & COST:
   - Pair complementary Modes of Action from our verified INGREDIENT INVENTORY, flag antagonism/pH/solubility uncertainties, and calculate theoretical batch cost.
3. EXACT INGREDIENT RECIPES & EXPERIMENT DESIGN:
   - Provide exact ml/g quantities per liter (or 400 L/ha), Susceptible/Moderate/Tolerant breakdown, and recommended RCBD validation controls/replications.
4. MANDATORY 1-CLICK SAVEABLE \`\`\`formula CODE BLOCKS:
   - Output EACH candidate formulation in a separate \`\`\`formula code block with keys: name, code, category ("${activeCategory}"), dosage, targetSpecs, predictedEfficacy, rationale, ingredients ([{name, quantity, unit}]).` : '';

      const responseModeDirective = responseMode === 'strict_db'
        ? `\nRESPONSE MODE: STRICT DATABASE-ONLY VERIFICATION MODE
- State ONLY verified facts, ingredients, dosages, Trial IDs, Efficacy %, and Control Days present in the retrieved database context below.
- Do NOT extrapolate, estimate, or cite external textbook claims. If a field is missing in the database, state "Not recorded in database".`
        : responseMode === 'concise'
        ? `\nRESPONSE MODE: CONCISE EXECUTIVE SUMMARY
- Keep the answer ultra-crisp (headline verdict + compact table or 3–5 bullet points). Skip long explanations unless asked.`
        : `\nRESPONSE MODE: DEEP RESEARCH SYNTHESIS
- Provide complete scientific synthesis across all retrieved trials, weather/rainfastness interactions, formulation chemistry, and concrete next experimental steps.`;

      const isCompactPrompt = isFollowUp || responseMode === 'concise' || responseMode === 'strict_db';
      const compactTelemetry = isCompactPrompt
        ? `CATEGORY: ${activeCategory.toUpperCase()} (${liveCatTrials.length} trials, ${liveCatForms.length} formulations)`
        : liveDbTelemetry;

      const dbIntelGrounding = dbIntelResult?.matched
        ? `\n\nVERIFIED DATABASE INTELLIGENCE RESULT (${dbIntelResult.intent}):\n${dbIntelResult.summary}`
        : '';

      const systemCtx = !isDatabaseQuery
        ? `You are Miklens Bio's helpful, knowledgeable ${config.name} Agronomist AI Assistant.
Answer the user's question directly, naturally, and concisely like an expert scientific assistant.
- Do NOT dump a database status report or list random trials unless the user asks about their trials or formulations.
- Use clear formatting (short paragraphs or bullet points) matched to the complexity of the question.`
        : isCompactPrompt
        ? `You are Miklens Bio's Principal ${config.name} Agronomist AI.
${compactTelemetry}
${responseModeDirective}
STRICT RULES:
- Use ONLY verified ${activeCategory.toUpperCase()} database records below. Never invent or borrow efficacy %, control days, or Trial IDs across formulations. If a trial records 0d, state 0 days honestly.
- Trial links: [🔬 Trial: {Formulation} @ {Dosage} ({ID})](#/trials?focus={ID}) (never use "@ N/A", use "@ Standard Dose" if missing).
- Formulation links: [🧪 Formula: {Name}](#/formulations?focus={Name}).
- Turn ${turnCount}: Answer directly without greetings or boilerplate.
${researchMemContext ? `\n${researchMemContext}\n` : ''}${feasibilityDirective}${novelRecipeDirective}${toolGrounding}${dbIntelGrounding}`
        : `You are the Chief Scientific Officer & Senior Principal ${config.name} Agronomist at Miklens Bio, serving as the organization's definitive expert AI research and trial intelligence engine with direct access to this organization's complete verified ${config.name} database.

${liveDbTelemetry}
${responseModeDirective}`;

      const fullSystemCtx = !isDatabaseQuery
        ? systemCtx
        : isCompactPrompt
        ? `${systemCtx}\n\n${compressedContext}`
        : `${systemCtx}

YOUR MISSION: Deliver authoritative, PhD-level agronomic evaluations of field plot trials, formulation chemistry, ${config.targetLabel || 'target'} performance, weather interactions, control/protection longevity, and trial histories using ONLY the verified ${activeCategory.toUpperCase()} database provided below.
ZERO HALLUCINATION POLICY: Every fact, number, trial ID, dosage, and efficacy percentage MUST come directly from the real database. Never invent data or assume trials that do not exist.
STRICT ENTITY-SCOPED TRUTH RULE (ANTI-LIE GUARDRAIL):
- When answering about a specific formulation or trial (including follow-ups like "how many days of control" or "check properly"), report ONLY the exact Trial IDs, Efficacy %, Control Duration days, and Status listed for THAT specific formulation in \`LINKED FIELD PLOT TRIALS FOR THIS FORMULATION\` or \`FULL-DATABASE EXACT FILTER SCAN\`.
- NEVER borrow, blend, or copy efficacy %, control days, or Trial IDs from a different formulation!
- If a trial records \`0 Days\` (single-day / baseline only), state \`0 days\` honestly — NEVER upgrade it to 14 days or another trial's duration.

ADVANCED SCIENTIFIC & AGRONOMIC SYNTHESIS STANDARD:
1. DECISIVE EXECUTIVE VERDICT (OPENING SENTENCE):
   - Always lead with a clear, definitive scientific conclusion in the very first sentence. Never begin with robotic introductions ("Hello!", "As your Senior Principal...").
   - Explicitly identify the top-performing treatment, its demonstrated longevity, and ${config.targetLabel || 'target'} spectrum.
2. DIRECT RELEVANCE & CONCISENESS (DO NOT DUMP UNREQUESTED BOILERPLATE):
   - Answer STRICTLY what the user asks. If the user asks about trial data, diagnostics, audits, or trial performance, focus 100% on the factual data, numbers, observations, and links.
   - DO NOT output unrequested textbook lectures on Biochemical Mode of Action (MoA), carrier volume, droplet spectrum, or Delta-T windows UNLESS the user explicitly asks for spraying instructions or mode of action.
   - When a Trial Doctor audit or data inquiry is processed: provide a clean, concise audit summary explaining data consistency and real trial facts without repeating generic spraying protocols.
4. COMPACT & CLEAN BENCHMARK TABLES (WHEN COMPARING OR RANKING):
   - Avoid oversized, wide spreadsheets. Keep comparison tables compact and sleek (max 4 columns) so they fit comfortably on mobile and desktop:
     | Formulation | ${config.targetLabel || 'Target'} | Max ${config.primaryMetric?.key || 'Efficacy'} & Duration | Field Plot Trial Link |
5. CRITICAL ANTI-REPETITION (CONVERSATION TURN: ${turnCount}):
   ${isFollowUp ? `- ZERO REPETITIVE GREETINGS OR REDUNDANT TABLES: This is an ACTIVE CONTINUING DIALOGUE (Turn ${turnCount}). A leaderboard was already presented. Focus purely on drill-down comparison, ratios, or field decision-making.
   - When asked "Among these which is best?": Announce the undisputed #1 overall winner immediately in line 1, contrast alternatives, and finish with a crisp 2-line field recommendation.` : `- Begin directly with the core scientific answer. Avoid generic introductions.`}

CRITICAL RULES:
1. You are analyzing ${activeCategory.toUpperCase()} category data ONLY. Do NOT reference data from other categories (${['herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant'].filter(c => c !== activeCategory).join(', ')}).
2. If something is truly not found in the database, state exactly what data is missing in the ${activeCategory} database and suggest which new field plot trial to run to collect it.
3. FOR EVERY TRIAL YOU MENTION: You MUST wrap it in a clickable markdown link using this EXACT format:
   [🔬 Trial: {Formulation} @ {Dosage} ({ID})](#/trials?focus={ID})
   - NEVER invent slugified trial URLs like \`#/trials?focus=formula-name\`. For \`[🔬 Trial: ...](#/trials?focus={ID})\`, ONLY use an exact Trial ID from the retrieved records (e.g. \`1783319817942\` or \`046b2bf0-...\`). If summarizing a formulation without a single trial ID, use \`[🧪 Formula: {Name}](#/formulations?focus={Name})\` instead.
   - NEVER rank a \`0d\` (0-day) control trial as the overall "Best" formulation when sustained multi-day trials (\`>= 7d\`) exist. Always rank overall winners by BOTH high efficacy AND sustained control duration (days), and explicitly flag any \`0d\` record as single-day / baseline-only with unverified residual longevity.
   - GENUINE EFFICACY HONESTY & BEST AVAILABLE BETS: A formula ONLY "worked" if it achieved effective control (${activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? '>= 15% positive response' : '>= 70% efficacy'}). NEVER present a 0% or <50% failed plot as a proven winner. If NO trial in the matching subset reached that threshold (or exact dosage is missing), state what data is missing and show a ranked table of the **Top Available Candidates ("Best Available Bets")** from the database with their actual % efficacy, control days, dosages, and clickable links, clearly flagged as \`Below threshold\`. Do not invent dosage boosts or chemical advice when data is missing; any optional next-step idea must be explicitly labelled \`suggestion, not from trial data\` and limited to suggesting a new trial to run.
   CRITICAL: NEVER output "@ N/A" in a trial link. If dosage is unspecified or missing, write "@ Standard Dose" or extract it from trial notes/details.
4. FOR EVERY FORMULATION YOU MENTION: You MUST wrap its name in a clickable markdown link using this EXACT format:
   [🧪 Formula: {Name}](#/formulations?focus={FORM_ID_OR_NAME})
5. IN INITIAL BENCHMARK TABLES (WHEN FIRST REQUESTED):
   | Trial Link | Formulation | ${config.targetLabel || 'Target'} | Max ${config.primaryMetric?.key || 'Efficacy'} | Duration | Status |

CONTROL DURATION & TRIAL STATUS — SCIENTIFIC LOGIC:
- SCIENTIFIC BASIS: ${activeCategory === 'herbicide'
  ? 'Control duration is calculated based on EFFICACY and WEED REGROWTH (the standard EWRS threshold of sustained >= 70% control before regrowth breakdown occurs).'
  : activeCategory === 'fungicide'
  ? 'Protection duration reflects sustained disease severity suppression (DCE) before pathogen progression.'
  : activeCategory === 'pesticide'
  ? 'Suppression duration reflects pest knockdown and mortality efficacy over the evaluation window.'
  : 'Monitoring duration reflects sustained vegetative vigor, chlorophyll/Brix enhancement, and yield improvement over baseline.'}
- VERIFIED TRIAL CONTROL DAYS: If a trial records a finalized or demonstrated duration, it achieved proven performance! NEVER claim a trial with recorded control days has "0% final control" or is "Poor" when it delivered sustained suppression.
- DO NOT rely on photo dates alone to determine control duration.
- ACTIVE TRIALS: Report demonstrated duration achieved to date (labeled as "Xd-DEMONSTRATED(active)").
- COMPLETED / FINALIZED TRIALS: Report finalized duration (labeled as "Xd-FINALIZED").
${activeCategory === 'herbicide' ? `- POST-SPRAY RAINFASTNESS & REGROWTH ATTRIBUTION: Check observation microclimate for "Rainfastness Risk" (post-spray rain within 0-24h of spray) and "Daily Rain / Regrowth Attribution" (RAIN_FLUSH vs DRY_INTERVAL). If heavy rain fell within 4-12h post-spray, explicitly warn that contact herbicide washoff occurred rather than formulation failure; if a RAIN_FLUSH occurred after initial burndown, note moisture-triggered germination/regrowth.` : ''}

ANALYSIS & TERMINOLOGY GUIDELINES:
- Trial Terminology: Refer to trials as "Field Plot Trials".
- Primary Metric: ${config.primaryMetric?.label || 'Efficacy'} (${config.primaryMetric?.unit || '%'})
- Target Field: ${config.targetLabel || 'Target'}
- When analyzing failures: cite weather conditions (temp, humidity, rain${activeCategory === 'herbicide' ? ', post-spray rainfastness washoff, and daily rain flush' : ''}) at application and observation time.
- DAA = Days After Application. Baseline is DAA=0, post-treatment is DAA>0.
${researchMemContext ? `\n${researchMemContext}\n` : ''}${feasibilityDirective}
${novelRecipeDirective}

${toolGrounding}${dbIntelGrounding}

${compressedContext}`;

      const conversationTurns = [];

      for (const hMsg of rawPast) {
        if (hMsg.role === 'user') {
          conversationTurns.push({
            role: 'user',
            parts: [{ text: (hMsg.content || '').slice(0, 600) }]
          });
        } else if (hMsg.role === 'assistant') {
          const cleanHistoryText = (hMsg.content || '')
            .replace(/```(?:artifact(?::[a-z_]+)?|suggestions?|followups?)[\s\S]*?```/gi, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 1200);
          if (cleanHistoryText) {
            conversationTurns.push({
              role: 'model',
              parts: [{ text: cleanHistoryText }]
            });
          }
        }
      }

      // Enforce strict alternating user/model turns for Gemini API compliance
      const sanitizedTurns = [];
      for (const turn of conversationTurns) {
        if (sanitizedTurns.length > 0 && sanitizedTurns[sanitizedTurns.length - 1].role === turn.role) {
          sanitizedTurns[sanitizedTurns.length - 1].parts.push(...turn.parts);
        } else {
          sanitizedTurns.push(turn);
        }
      }

      // Add current user prompt with objective pixel sensor grounding if image attached
      const currentParts = [{ text: userMsg }];
      if (img) {
        currentParts.push({ inlineData: { data: img.base64, mimeType: img.mimeType } });
        if (img.pixelSensor) {
          currentParts.push({
            text: `OBJECTIVE PIXEL SENSOR GROUND TRUTH (IN-BROWSER SENSOR MEASUREMENTS):
- Green living weed tissue ratio: ${img.pixelSensor.greenRatio}%
- Necrotic/dead desiccation tissue ratio: ${img.pixelSensor.deadRatio}%
- VARI Vegetation Index: ${img.pixelSensor.vari}
- Sensor Ground Truth Verdict: "${img.pixelSensor.verdict}"
Anchor your weed species diagnosis, burn rate, and living cover estimates strictly to these physical sensor measurements.`
          });
        }
      }

      if (sanitizedTurns.length > 0 && sanitizedTurns[sanitizedTurns.length - 1].role === 'user') {
        sanitizedTurns[sanitizedTurns.length - 1].parts.push(...currentParts);
      } else {
        sanitizedTurns.push({ role: 'user', parts: currentParts });
      }

      let reply = '';
      setStreamingMessage('');

      // === ZERO-API DETERMINISTIC FAST-PATH (Database Intelligence, Instant Local Mode, or Strict-DB Exact Graph Match) ===
      let responseProvenance = executedTool?.result?.success
        ? 'Scientific Tool'
        : (ragResult?.chunkCount ? 'Gemini + Database' : 'Gemini AI');
      if ((dbIntelResult?.matched || instantLocalMode || isOffline || (responseMode === 'strict_db' && ragResult?.localGraphAnswer)) && !img && !isRecipeDesignIntent) {
        if (dbIntelResult?.matched) {
          reply = `### 🗄️ Database Intelligence (${activeCategory.toUpperCase()} • 0 API Tokens)\n\n${dbIntelResult.summary}`;
          responseProvenance = 'Database Intelligence';
        } else if (responseMode === 'strict_db' && ragResult?.localGraphAnswer && !instantLocalMode) {
          reply = `### 🛡️ Strict DB Verified Answer (0 API Tokens • GraphRAG)\n\n${ragResult.localGraphAnswer}`;
          responseProvenance = 'Database Intelligence';
        } else if (executedTool && executedTool.result?.success) {
          const data = executedTool.result.data || {};
          const rankings = data.formulationRankings || [];
          const topRows = data.topRows || [];
          let md = `### ⚡ Instant Local Analysis (${activeCategory.toUpperCase()} • 0 API Quota)\n\n`;
          if (data.querySummary) md += `${data.querySummary}\n\n`;
          if (Array.isArray(data.steps) && data.steps.length > 0) {
            md += data.steps.map(s => `- **Step ${s.stepNumber} — ${s.label}:** ${s.summary}`).join('\n');
          } else if (Array.isArray(data.series) && data.series.length > 0) {
            md += `| Formulation | Trials | Peak | Survival / Time-to-Failure | Washoff Events |\n| --- | --- | --- | --- | --- |\n`;
            data.series.forEach(s => {
              md += `| ${s.formulation} | ${s.trialCount} | ${s.peakEfficacy}% | ${s.survivalStatus} | ${s.rainWashoffEvents} |\n`;
            });
          } else if (data.leftTrialId || data.rightTrialId) {
            md += `Loaded visual field comparison (${data.leftPhotoCount || 0} + ${data.rightPhotoCount || 0} photos). Inspect the side-by-side cards below.`;
          } else if (rankings.length > 0) {
            md += `| Formulation | Plots | Avg / Peak | Effective Control | Best Plot |\n| --- | --- | --- | --- | --- |\n`;
            rankings.slice(0, 8).forEach(r => {
              const effDays = r.effectiveControlDays ?? r.maxControlDays ?? 0;
              md += `| [🧪 Formula: ${r.formulation}](#/formulations?focus=${encodeURIComponent(r.formulation)}) | ${r.plots} | ${r.avgEfficacy}% / ${r.maxEfficacy}% | ${effDays > 0 ? `${effDays}d` : '0d (single-day)'} | [🔬 Trial: ${r.formulation} @ ${r.bestDosage || 'Std'} (${r.bestTrialId})](#/trials?focus=${r.bestTrialId}) |\n`;
            });
          } else if (topRows.length > 0) {
            md += `| Trial | Target | Dosage | Efficacy | Duration |\n| --- | --- | --- | --- | --- |\n`;
            topRows.slice(0, 10).forEach(r => {
              md += `| [🔬 Trial: ${r.treatment} @ ${r.dosage} (${r.trialId})](#/trials?focus=${r.trialId}) | ${r.target} | ${r.dosage} | ${r.efficacy}% | ${r.duration > 0 ? `${r.duration}d` : '0d'} |\n`;
            });
          } else if (executedTool.result.artifact) {
            const artType = String(executedTool.result.artifact.artifactType || 'analysis').replace(/_/g, ' ');
            md += `Completed **${artType}** locally using verified ${activeCategory} database records. Inspect the interactive card above for full details.`;
          } else {
            md += `No matching records found in ${activeCategory.toUpperCase()}.`;
          }
          reply = md;
        } else if (ragResult?.localGraphAnswer) {
          reply = `### ⚡ Instant Local GraphRAG Answer (${activeCategory.toUpperCase()} • 0 API Quota)\n\n${ragResult.localGraphAnswer}`;
        } else if (ragResult && (ragResult.retrievedChunks?.length > 0 || ragResult.contextText)) {
          const lockBanner = ragResult.resolvedEntities?.formulation
            ? `**Entity Scope Locked:** [🧪 Formula: ${ragResult.resolvedEntities.formulation}](#/formulations?focus=${encodeURIComponent(ragResult.resolvedEntities.formulation)})\n\n`
            : '';
          const trialChunks = (ragResult.retrievedChunks || []).filter(c => c.entityType === 'trial');
          const formChunks = (ragResult.retrievedChunks || []).filter(c => c.entityType === 'formulation');
          let md = `### ⚡ Instant Local RAG Synthesis (${activeCategory.toUpperCase()} • 0 API Quota)\n\n${lockBanner}`;
          if (formChunks.length > 0) {
            md += formChunks.slice(0, 2).map(fc => fc.text).join('\n\n---\n\n') + '\n\n';
          }
          if (trialChunks.length > 0) {
            md += `| Trial | Formulation | Target | Efficacy | Control Duration |\n| --- | --- | --- | --- | --- |\n`;
            trialChunks.slice(0, 10).forEach(tc => {
              const m = tc.metadata || {};
              const tid = m.trialId || tc.entityId;
              const fname = m.formulation || 'Unknown';
              const dose = m.dosage || 'Std';
              const effStr = m.efficacy != null ? `${Math.round(Number(m.efficacy))}%` : 'Pending';
              const daysStr = m.controlDays === 0 ? '0d (single-day / baseline)' : `${m.controlDays}d`;
              md += `| [🔬 Trial: ${fname} @ ${dose} (${tid})](#/trials?focus=${tid}) | ${fname} | ${m.target || 'Mixed'} | ${effStr} | ${daysStr} |\n`;
            });
          } else if (formChunks.length === 0) {
            const topSources = (ragResult.sources || []).slice(0, 6).map((s, idx) =>
              `${idx + 1}. **${s.title}** — ${s.preview}`
            ).join('\n');
            md += topSources || ragResult.contextText.slice(0, 2500);
          }
          reply = md;
        } else {
          reply = `No matching trial or formulation data found in the ${activeCategory} database.`;
        }
      } else {
      // === PHASE 1: REAL-TIME STREAMING CALL ===
      if (cancelGenerationRef.current) return;
      setGenerationStage('Streaming AI response...');
      try {
        reply = await Promise.race([
          callGeminiApiStream({
            contents: sanitizedTurns,
            config: {
              systemInstruction: fullSystemCtx
            },
            onChunk: (chunkText, fullAccumulated) => {
              if (!cancelGenerationRef.current) {
                setStreamingMessage(fullAccumulated);
              }
            },
            getAppState
          }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Streaming AI request timed out after 20s')), 20000))
        ]);
      } catch (streamErr) {
        console.warn('[AI Assistant] Streaming call failed:', streamErr.message);
        const isQuotaOrRateLimit = /\b(429|quota|rate.?limit|resource_exhausted|exhausted|api key|no gemini)\b/i.test(streamErr.message || '');

        const buildLocalFallbackReply = (errMsg) => {
          if (executedTool && executedTool.result?.success) {
            const art = executedTool.result.artifact;
            const title = art.artifactType === 'anova' ? '📊 One-Way ANOVA Statistical Analysis'
              : art.artifactType === 'spray_window' ? '🌦️ Spray Weather Window Advisor'
              : art.artifactType === 'trial_doctor' ? '🩺 Trial Doctor Diagnostic Audit'
              : art.artifactType === 'comparison' ? '⚔️ Head-to-Head Benchmark Battle'
              : art.artifactType === 'data_table' || art.artifactType === 'database_query' ? '🔍 Full-Database Agronomic Query Results'
              : art.artifactType === 'dose_response' ? '📈 4-Parameter Dose-Response Simulation'
              : art.artifactType === 'efficacy_decay_curve' ? '📉 Regrowth & Rainfastness Survival Curves'
              : art.artifactType === 'photo_visual_diff' ? '📸 Side-by-Side Visual Plot Comparison'
              : art.artifactType === 'multi_tool_bundle' ? '⚡ Multi-Step Local Research Plan'
              : '🧪 Agronomic Tool Analysis';
            return `### ${title}\n\n${executedTool.result.data?.querySummary || 'Analysis executed directly against verified database records (Local Zero-Quota Fallback).'}\n\n\`\`\`artifact\n${JSON.stringify(art)}\n\`\`\``;
          }
          if (ragResult && (ragResult.retrievedChunks?.length > 0 || ragResult.contextText)) {
            const topSources = (ragResult.sources || []).slice(0, 6).map((s, idx) =>
              `${idx + 1}. **${s.title}** — ${s.preview}`
            ).join('\n');
            return `### ⚡ Local Ground-Truth Summary (${activeCategory.toUpperCase()})\n\n${isQuotaOrRateLimit ? 'API quota limit reached' : 'Live AI response timed out'}; here are the verified matching records directly from your local keyword + concept-cluster database:\n\n${topSources || ragResult.contextText.slice(0, 2500)}`;
          }
          throw new Error(`AI analysis error: ${errMsg}`, { cause: streamErr });
        };

        if (isQuotaOrRateLimit) {
          // Quota/rate-limit hit: skip slow multi-retry cascades and serve verified local output in 0ms
          reply = buildLocalFallbackReply(streamErr.message);
        } else {
          // Bounded 12s fallback for transient stream hiccups (never hang 30-60s)
          const withTimeout = (promise, ms) => Promise.race([
            promise,
            new Promise((_, reject) => setTimeout(() => reject(new Error('Fallback AI request timed out after 12s')), ms))
          ]);

          const geminiFallbackCall = async (genAI) => {
            const response = await genAI.models.generateContent({
              model: activeModelName,
              contents: sanitizedTurns,
              config: {
                systemInstruction: fullSystemCtx
              }
            });
            return response?.candidates?.[0]?.content?.parts?.[0]?.text
              || (typeof response?.text === 'function' ? response.text() : response?.text)
              || '';
          };

          try {
            reply = await withTimeout(_callGeminiApiWithRetries(geminiFallbackCall, getAppState), 12000);
          } catch (geminiErr) {
            console.warn('[AI Assistant] Non-streaming Gemini fallback failed:', geminiErr.message);
            try {
              const fallbackPrompt = `${fullSystemCtx}\n\nUser: ${userMsg}`;
              reply = await withTimeout(generateTextWithAI(fallbackPrompt, fullSystemCtx), 10000);
            } catch (fallbackErr) {
              reply = buildLocalFallbackReply(`${geminiErr.message} / ${fallbackErr.message}`);
            }
          }
        }
      }
      }

      if (cancelGenerationRef.current) return;
      // Ensure artifact block is included if tool was executed
      if (executedTool && executedTool.result?.artifact) {
        const art = executedTool.result.artifact;
        const hasArtifactInContent = parseMessageContent(reply).some(p => p.type === 'artifact');
        if (!hasArtifactInContent) {
          reply = `\`\`\`artifact\n${JSON.stringify(art)}\n\`\`\`\n\n${reply.trim()}`;
        }
      }

      // Validate that AI results respect category boundaries
      validateAnalysisResults(reply, activeCategory, 'AI Assistant Chat');

      const duration = ((Date.now() - startTime) / 1000).toFixed(1) + 's';
      const { cleanContent, suggestions: rawSuggestions } = extractSuggestions(reply);
      const suggestions = getContextualFollowUps(userMsg, cleanContent, activeCategory, rawSuggestions);

      // Self-RAG Ground-Truth Faithfulness Audit: include both retrieved RAG chunks AND executedTool verified rows
      const toolVerificationChunks = [];
      if (executedTool?.result?.success) {
        const td = executedTool.result.data || {};
        (td.topRows || []).slice(0, 30).forEach(r => {
          toolVerificationChunks.push({
            id: `tool_trial_${r.trialId}`,
            entityId: String(r.trialId || ''),
            title: `Trial ${r.treatment} (${r.trialId})`,
            text: `Trial ${r.trialId} Formulation ${r.treatment} Dosage ${r.dosage} Target ${r.target} Efficacy ${r.efficacy}% Control ${r.duration} days`,
            metadata: { trialId: String(r.trialId || ''), formulation: r.treatment, dosage: r.dosage, efficacy: r.efficacy, controlDays: r.duration }
          });
        });
        (td.formulationRankings || []).slice(0, 20).forEach(r => {
          toolVerificationChunks.push({
            id: `tool_form_${r.formulation}`,
            entityId: String(r.bestTrialId || r.formulation || ''),
            title: `Formulation ${r.formulation}`,
            text: `Formulation ${r.formulation} avg ${r.avgEfficacy}% peak ${r.maxEfficacy}% effective control ${r.effectiveControlDays ?? r.maxControlDays} days trial ${r.bestTrialId}`,
            metadata: { trialId: String(r.bestTrialId || ''), formulation: r.formulation, dosage: r.bestDosage, efficacy: r.maxEfficacy, meanEfficacy: r.avgEfficacy, controlDays: r.effectiveControlDays ?? r.maxControlDays }
          });
        });
        (td.series || []).forEach(s => {
          toolVerificationChunks.push({
            id: `tool_decay_${s.formulation}`,
            entityId: s.formulation,
            title: `Decay ${s.formulation}`,
            text: `Formulation ${s.formulation} peak ${s.peakEfficacy}% ${s.survivalStatus}`,
            metadata: { formulation: s.formulation, efficacy: s.peakEfficacy, controlDays: s.timeToFailureDaa ?? s.maxObservedDaa }
          });
        });
      }
      const telemetryVerificationChunk = isDatabaseQuery ? [{
        id: 'live_db_telemetry',
        entityId: activeCategory,
        title: `${activeCategory} telemetry`,
        text: `Total Field Plot Trials ${liveCatTrials.length} active ${liveActiveTrials} finalized ${liveFinalizedTrials} Formulations ${liveCatForms.length} Raw Materials ${(state.ingredients || []).length}`,
        metadata: {}
      }] : [];
      const allVerificationChunks = [...(ragResult?.retrievedChunks || []), ...toolVerificationChunks, ...telemetryVerificationChunk];
      const faithfulness = (isDatabaseQuery && allVerificationChunks.length > 0)
        ? auditResponseFaithfulness(cleanContent, allVerificationChunks)
        : null;
      const evidenceVerification = isDatabaseQuery
        ? verifyEvidenceBeforeAnswer({
            responseText: cleanContent,
            trials: state.trials || [],
            formulations: state.formulations || [],
            activeCategory
          })
        : null;

      const assistantMessageObj = {
        role: 'assistant',
        content: cleanContent,
        artifact: executedTool?.result?.artifact || null,
        pendingDataFix,
        suggestions,
        meta: {
          duration,
          model: activeModelName,
          responseMode,
          provenance: responseProvenance,
          evidenceVerification,
          userPrompt: userMsg,
          compressionRatio: ragResult?.chunkCount ? undefined : compressionRatio,
          rag: ragResult ? {
            chunkCount: ragResult.chunkCount,
            retrievalDuration: ragResult.retrievalDuration,
            sources: ragResult.sources || [],
            resolvedEntities: ragResult.resolvedEntities || null,
            graphStats: ragResult.graphStats || null,
            tokenMetrics: ragResult.tokenMetrics || null,
            faithfulness
          } : null,
          timestamp: new Date().toLocaleTimeString()
        }
      };

      // Store in Zero-Quota Response Cache for non-image single/fresh queries
      if (!img && !isFollowUp && cleanContent && !cleanContent.startsWith('⚠️')) {
        if (AI_RESPONSE_CACHE.size >= AI_RESPONSE_CACHE_MAX) {
          const oldestKey = AI_RESPONSE_CACHE.keys().next().value;
          AI_RESPONSE_CACHE.delete(oldestKey);
        }
        AI_RESPONSE_CACHE.set(respCacheKey, { ts: Date.now(), message: assistantMessageObj });
      }

      // Persist user/project/category research memory for intelligent multi-session continuity
      updateResearchMemory({
        category: activeCategory,
        projectId: activeProjectId,
        userId: activeUserId,
        formulations: routedQuery.entities.formulation ? [routedQuery.entities.formulation] : [],
        targets: routedQuery.entities.target ? [routedQuery.entities.target] : [],
        finding: executedTool?.result?.data?.querySummary || null,
        nextExperiment: executedTool?.result?.data?.nextExperiment || executedTool?.result?.data?.protocolTitle || null
      });

      const sessionIndex = newSessions.findIndex(s => s.id === activeSessionId);
      if (sessionIndex !== -1) {
        newSessions[sessionIndex] = {
          ...newSessions[sessionIndex],
          messages: [
            ...newHistory,
            assistantMessageObj
          ]
        };
        updateState({ aiChatSessions: newSessions });
      }
    } catch (err) {
      const duration = ((Date.now() - startTime) / 1000).toFixed(1) + 's';
      // Persist user/project/category research memory for intelligent multi-session continuity
      updateResearchMemory({
        category: activeCategory,
        projectId: state.currentProjectId || state.selectedProjectId || 'default',
        userId: state.auth?.user?.uid || state.auth?.user?.email || 'local',
        formulations: [],
        targets: [],
        finding: null,
        nextExperiment: null
      });

      const sessionIndex = newSessions.findIndex(s => s.id === activeSessionId);
      if (sessionIndex !== -1) {
        newSessions[sessionIndex] = {
          ...newSessions[sessionIndex],
          messages: [
            ...newHistory,
            {
              role: 'assistant',
              content: `⚠️ ${err.message}`,
              meta: { duration, timestamp: new Date().toLocaleTimeString() }
            }
          ]
        };
        updateState({ aiChatSessions: newSessions });
      }
    } finally {
      setIsLoading(false);
      setStreamingMessage('');
      setThinkingPhase(0);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isLoading, instantLocalMode, attachedImage, history, currentSessionId, allSessions, activeCategory, responseMode, state.trials, state.projects, state.formulations, state.ingredients, state.auth?.user, state.currentProjectId, state.selectedProjectId, state.analysisLogs, state.blocks, state.organisations, state.sprayLogs, state.settings?.enableNeuralReranker, state.settings?.enableSemanticEmbeddings, state.settings?.geminiApiKey, config, updateState, getAppState]);

  // Handle prefilled prompt passed via route state (e.g. from Formulations tab or Linked Trials modal)
  useEffect(() => {
    if (location.state?.prefilledPrompt && !isLoading) {
      const prompt = location.state.prefilledPrompt;
      navigate(location.pathname, { replace: true, state: {} });
      sendMessage(prompt);
    }
  }, [location.state, isLoading, sendMessage, navigate, location.pathname]);

  // Direct 1-click formulation creation from AI candidate suggestion
  const handleSaveAiFormula = async (formula) => {
    const { saveAiFormulaAction } = await import('../services/aiActionHandlers.js');
    await saveAiFormulaAction({
      formula,
      isViewer,
      formulations: state.formulations,
      ingredients: state.ingredients,
      activeCategory,
      configName: config.name,
      confirm,
      getAppState,
      updateState,
      setSavedFormulas,
    });
  };

  const handleToggleSpeak = (text, idx) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      toastService.show({ msg: 'Audio voice playback is not supported in this browser.', type: 'info' });
      return;
    }

    if (speakingMsgIdx === idx) {
      window.speechSynthesis.cancel();
      setSpeakingMsgIdx(null);
      return;
    }

    window.speechSynthesis.cancel();
    const cleanText = text
      .replace(/```[\s\S]*?```/g, 'Formula or code block omitted.')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
      .replace(/[*#_~]/g, '')
      .replace(/https?:\/\/\S+/g, '')
      .trim();

    if (!cleanText) return;

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
    utterance.onend = () => setSpeakingMsgIdx(null);
    utterance.onerror = () => setSpeakingMsgIdx(null);

    setSpeakingMsgIdx(idx);
    window.speechSynthesis.speak(utterance);
  };

  const handleRunSimulation = async () => {
    const selectedForm = categoryFormulations.find(f => String(f.ID || f.id) === String(simFormId));
    const formName = selectedForm ? selectedForm.Name : simCustomForm.trim();
    if (!formName) {
      toastService.show({ msg: 'Please select or enter a formulation to simulate.', type: 'error' });
      return;
    }
    if (!simTarget.trim()) {
      toastService.show({ msg: 'Please specify a target pest, weed, or disease.', type: 'error' });
      return;
    }

    setIsSimulating(true);
    setSimResult(null);

    const formDetails = selectedForm 
      ? `Name: ${selectedForm.Name}, Code: ${selectedForm.Code || 'N/A'}, Ingredients: ${selectedForm.IngredientsJSON || '[]'}, Notes: ${selectedForm.Notes || ''}`
      : `Custom Recipe: ${simCustomForm}`;

    const simCtx = buildComprehensiveSimulationContext({
      trials: state.trials || [],
      formulations: state.formulations || [],
      ingredients: state.ingredients || [],
      activeCategory,
      selectedForm,
      customFormName: simCustomForm,
      target: simTarget,
      crop: simCrop,
      dosage: simDosage,
      temperature: simTemp,
      rainWindow: simRain
    });

    const attachRichSimulationFields = (base) => ({
      ...base,
      evidenceSummary: {
        totalDatabaseTrials: simCtx.totalDatabaseTrials,
        totalFormulationsScanned: simCtx.totalFormulationsScanned,
        directTrials: simCtx.directStats.count,
        formulaTrials: simCtx.formStats.count,
        targetTrials: simCtx.targetStats.count,
        costPerL: simCtx.selectedCostPerL ? `₹${simCtx.selectedCostPerL.toFixed(2)}/L` : 'N/A'
      },
      topBenchmarks: simCtx.topBenchmarks,
      formulaImprovements: Array.isArray(base.formulaImprovements) && base.formulaImprovements.length > 0
        ? base.formulaImprovements
        : simCtx.formulaImprovements,
      newFormulaSuggestions: Array.isArray(base.newFormulaSuggestions) && base.newFormulaSuggestions.length > 0
        ? base.newFormulaSuggestions
        : simCtx.newFormulaSuggestions,
      simulatedAt: new Date().toLocaleTimeString(),
      formulationName: formName,
      formulationId: selectedForm?.ID || null,
      target: simTarget,
      crop: simCrop,
      dosage: simDosage
    });

    if (instantLocalMode) {
      setSimResult(attachRichSimulationFields(simCtx.empiricalPrediction));
      setIsSimulating(false);
      return;
    }

    const simPrompt = `You are a Senior ${config.name} Agronomist and Research Chemist. Predict and simulate the agronomic outcome using ALL historical trial & formulation evidence below:
Category: ${activeCategory.toUpperCase()}
Formulation: ${formDetails}
Target: ${simTarget}
Dosage Rate: ${simDosage}
Host Crop: ${simCrop || 'Standard crop'}
Temperature: ${simTemp}
Moisture / Rain: ${simRain}

${simCtx.promptContextText}

Simulate the outcome and return ONLY a valid JSON object in \`\`\`json ... \`\`\` with this exact schema:
{
  "predictedEfficacy": number (0 to 100),
  "residualDays": number (expected active control duration in days),
  "cropSafetyScore": number (1 to 10, where 10 is zero phytotoxicity),
  "phytotoxicityRisk": "Low" | "Moderate" | "High",
  "knockdownSpeed": "Fast (24-48h)" | "Moderate (3-5d)" | "Slow (7-14d)",
  "rainfastness": "High (1h)" | "Moderate (3-4h)" | "Low (Requires >6h dry)",
  "scientificSummary": "2-3 concise sentences detailing chemical mode of action, historical trial alignment, and predicted physiological response.",
  "keyRiskFactors": ["Short risk 1", "Short risk 2"],
  "agronomicRecommendations": ["Actionable advice 1", "Actionable advice 2"],
  "formulaImprovements": ["Specific improvement to this formula based on database benchmarks/ingredients"]
}`;

    try {
      const geminiCall = async (genAI) => {
        const modelName = (typeof window !== 'undefined' && window._activeApiModelOverride)
          || getAppState()?.settings?.apiModel
          || getAppState()?.settings?.selectedModel
          || DEFAULT_GEMINI_MODEL;
        const response = await genAI.models.generateContent({
          model: modelName,
          contents: [{ parts: [{ text: simPrompt }] }]
        });
        return response?.candidates?.[0]?.content?.parts?.[0]?.text
          || (typeof response?.text === 'function' ? response.text() : response?.text)
          || '';
      };

      const raw = await Promise.race([
        _callGeminiApiWithRetries(geminiCall, getAppState),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Simulation timed out after 15s')), 15000))
      ]);
      const match = raw.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/) || [null, raw];
      let parsed;
      try {
        parsed = JSON.parse(match[1]);
      } catch {
        parsed = simCtx.empiricalPrediction;
      }

      setSimResult(attachRichSimulationFields(parsed));
    } catch (err) {
      console.warn('Simulation AI call failed, using full-database empirical model:', err);
      setSimResult(attachRichSimulationFields(simCtx.empiricalPrediction));
    } finally {
      setIsSimulating(false);
    }
  };

  const handleTextareaInput = (e) => {
    const val = e.target.value;
    setInput(val);
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;

    // Detect leading "/" slash command or trailing "@entity" mention
    if (val.startsWith('/') && !val.includes(' ')) {
      setComposerPalette({ type: 'slash', query: val.slice(1).toLowerCase() });
    } else {
      const atMatch = val.match(/@([^\s@]*)$/);
      if (atMatch) {
        setComposerPalette({ type: 'mention', query: atMatch[1].toLowerCase() });
      } else {
        setComposerPalette(null);
      }
    }
  };

  const SLASH_COMMANDS = useMemo(() => [
    { cmd: '/compare', label: 'Head-to-Head Compare', desc: 'Compare top formulas side by side', prompt: `Compare our top 2 ${config.name.toLowerCase()} formulations head-to-head on efficacy, control duration, and cost.` },
    { cmd: '/formula', label: 'Optimize / Suggest Recipe', desc: 'Suggest & improve recipes from inventory', prompt: `Based on all historical ${config.name.toLowerCase()} trials and ingredient inventory, suggest 2 improved candidate formulations.` },
    { cmd: '/diagnose', label: 'Failure Root Cause', desc: 'Analyze poor plots & weather wash-off', prompt: `Diagnose why underperforming ${config.name.toLowerCase()} trials failed or had short control days (check rainfastness & dosage).` },
    { cmd: '/audit', label: 'Database Integrity Audit', desc: 'Run Trial Doctor anomaly check', prompt: `Run Trial Doctor audit on our ${config.name.toLowerCase()} trials and list any anomalies.` },
    { cmd: '/design', label: 'RCBD Trial Protocol', desc: 'Design statistical field layout', prompt: `Design an RCBD trial to compare our top ${config.name.toLowerCase()} formulations with 3 replications.` },
    { cmd: '/strict', label: 'Switch to Strict DB Mode', desc: 'Zero-extrapolation database facts only', action: () => handleChangeResponseMode('strict_db') },
    { cmd: '/local', label: 'Toggle 0-API Local Mode', desc: 'Run 100% locally via GraphRAG', action: () => toggleInstantLocalMode() },
  ], [config.name, handleChangeResponseMode, toggleInstantLocalMode]);

  const handleSubmit = (e) => { 
    e.preventDefault(); 
    if (inputRef.current) {
      inputRef.current.style.height = 'auto';
    }
    sendMessage(input); 
  };

  const handleDeleteSession = async (e, sessionId) => {
    e.stopPropagation();
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot delete chat sessions.', type: 'error' });
      return;
    }
    const sessionToDelete = allSessions.find(s => s.id === sessionId);
    if (!sessionToDelete) return;
    const remaining = allSessions.filter(s => s.id !== sessionId);
    updateState({
      aiChatSessions: remaining,
      currentAiChatSessionId: currentSessionId === sessionId ? null : currentSessionId
    });
    try {
      safeStorage.setJson('aiChatSessions', remaining.filter(s => (s.category || 'herbicide') === activeCategory));
      await deleteAiChatSession({ id: sessionId }, getAppState);
      toastService.show({ msg: 'Chat session deleted', type: 'info' });
    } catch (err) {
      console.warn('Failed to delete session:', err);
    }
  };

  const handleCopy = (text, idx) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(idx);
      setTimeout(() => setCopied(null), 2000);
    });
  };

  const handleClear = async () => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot clear chat sessions.', type: 'error' });
      return;
    }
    if (await confirm(`Clear all ${activeCategory} chat sessions?`, { title: 'Clear Chat Sessions', confirmLabel: 'Clear All', variant: 'danger' })) {
      const sessionsToDelete = [...sessions];
      const remainingSessions = allSessions.filter(s => (s.category || 'herbicide') !== activeCategory);
      updateState({ aiChatSessions: remainingSessions, currentAiChatSessionId: null });
      safeStorage.setJson('aiChatSessions', remainingSessions);

      try {
          for (const session of sessionsToDelete) {
             await deleteAiChatSession({ id: session.id }, getAppState);
          }
      } catch (e) {
          console.warn('Failed to delete sessions from Firebase', e);
      }
    }
  };

  const handleDeleteMessage = async (idx) => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot delete messages.', type: 'error' });
      return;
    }
    if (await confirm('Delete this message?', { title: 'Delete Message', confirmLabel: 'Delete', variant: 'danger' })) {
      const newHistory = [...history];
      newHistory.splice(idx, 1);

      const newSessions = [...allSessions];
      const sessionIndex = newSessions.findIndex(s => s.id === currentSessionId);
      if (sessionIndex !== -1) {
        newSessions[sessionIndex] = { ...newSessions[sessionIndex], messages: newHistory };
        updateState({ aiChatSessions: newSessions });
      }
    }
  };

  const handleNewChat = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgIdx(null);
    setExpandedSourcesIdx(null);
    setInput('');
    if (inputRef.current) {
      inputRef.current.style.height = 'auto';
    }
    setAttachedImage(null);
    setStreamingMessage('');
    setIsLoading(false);
    setSearchQuery('');
    setIsSearchOpen(false);
    setSimResult(null);
    setIsToolsDrawerOpen(false);
    setActiveTab('chat');
    updateState({ currentAiChatSessionId: null });
    try {
      sessionStorage.removeItem('last_ai_session_id');
    } catch { /* ignore sessionStorage errors */ }
    setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
  }, [updateState]);

  const modelName = state.settings?.selectedModel || DEFAULT_GEMINI_MODEL;
  const hasKey = (state.settings?.apiKeys || []).length > 0;

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const handleShareWhatsApp = useCallback(async (msgContent, userQuestion = '') => {
    const { shareBriefToWhatsApp } = await import('../services/aiChatExportService.js');
    shareBriefToWhatsApp(msgContent, userQuestion, config.name);
  }, [config.name]);

  const handleApproveProtocol = useCallback(async (protocol) => {
    const { approveProtocolAction } = await import('../services/aiActionHandlers.js');
    return approveProtocolAction({
      protocol,
      isViewer,
      currentProjectId: state.currentProjectId,
      selectedProjectId: state.selectedProjectId,
      authUser: state.auth?.user,
      projects: state.projects,
      trials: state.trials,
      activeCategory,
      getAppState,
      updateState,
    });
  }, [isViewer, state.currentProjectId, state.selectedProjectId, state.auth?.user, state.projects, state.trials, getAppState, activeCategory, updateState]);

  const handleExportMessagePDF = useCallback(async (msgContent, userQuestion = '') => {
    const { exportAiMessagePdf } = await import('../services/aiChatExportService.js');
    exportAiMessagePdf(msgContent, userQuestion, config.name);
  }, [config.name]);

  const filteredSessions = sessions.filter(s => {
    if (!sidebarSearchQuery.trim()) return true;
    const q = sidebarSearchQuery.toLowerCase();
    return (s.title || 'New Conversation').toLowerCase().includes(q) ||
      (s.messages || []).some(m => (m.content || '').toLowerCase().includes(q));
  });

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[#F1F5F9]">
      <TopBar title="AI Assistant" onMenuClick={onMenuClick} />

      {!isOnline && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-amber-800 text-xs font-medium flex items-center justify-center gap-2 shrink-0">
          <span>Offline — AI chat requires internet. Your past chat history is still readable below.</span>
        </div>
      )}

      <div className="flex-1 flex min-h-0 w-full overflow-hidden relative">

        {/* Mobile Backdrop for Conversation Sidebar */}
        {isSidebarOpen && (
          <div
            className="fixed inset-0 z-30 bg-[#0F172A]/40 backdrop-blur-xs md:hidden transition-opacity"
            onClick={() => setIsSidebarOpen(false)}
          />
        )}

        {/* ─── A. Left Conversation Sidebar (Collapsible & Responsive) ─── */}
        <aside
          aria-label="AI Conversations"
          className={`
            ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'}
            md:translate-x-0
            fixed md:relative z-40 md:z-20
            h-full bg-white text-[#0F172A] border-r border-[#E2E8F0]
            flex flex-col transition-all duration-200 ease-out shrink-0
            ${isSidebarCollapsed ? 'md:w-0 md:border-r-0 md:overflow-hidden md:opacity-0 md:pointer-events-none' : 'w-72 md:w-64 lg:w-72 md:opacity-100'}
          `}
        >
          {/* Sidebar Header + New Conversation */}
          <div className="p-3 border-b border-[#E2E8F0] space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-[#059669]/10 text-[#059669] flex items-center justify-center shrink-0">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-xs text-[#0F172A] truncate">
                    Conversations
                  </h3>
                  <p className="text-[11px] text-[#64748B] truncate">
                    {config.name} • {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsSidebarOpen(false)}
                className="md:hidden p-1.5 text-[#64748B] hover:text-[#0F172A] rounded-lg hover:bg-[#F1F5F9]"
                title="Close sidebar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => { handleNewChat(); setIsSidebarOpen(false); }}
              className="w-full flex items-center justify-center gap-2 bg-[#059669] hover:bg-emerald-700 text-white px-3 py-2 rounded-lg font-semibold text-xs shadow-xs transition-colors cursor-pointer"
              title="Start a new chat session"
            >
              <PlusCircle className="w-4 h-4 shrink-0" />
              <span>New Conversation</span>
            </button>

            {/* Conversation Search Filter */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={sidebarSearchQuery}
                onChange={(e) => setSidebarSearchQuery(e.target.value)}
                placeholder="Filter conversations..."
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder-[#64748B] outline-none focus:bg-white focus:border-[#059669]"
              />
              {sidebarSearchQuery && (
                <button
                  type="button"
                  onClick={() => setSidebarSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  title="Clear filter"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Sessions List */}
          <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1 custom-scrollbar">
            {filteredSessions.map(session => {
              const isActive = currentSessionId === session.id;
              const msgCount = session.messages?.length || 0;
              return (
                <div
                  key={session.id}
                  className={`group relative rounded-lg transition-colors flex items-center ${
                    isActive
                      ? 'bg-[#059669]/10 text-[#0F172A] border border-[#059669]/25'
                      : 'text-[#0F172A] hover:bg-[#F1F5F9] border border-transparent'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                        window.speechSynthesis.cancel();
                      }
                      setSpeakingMsgIdx(null);
                      setExpandedSourcesIdx(null);
                      setStreamingMessage('');
                      setIsLoading(false);
                      setSearchQuery('');
                      setIsSearchOpen(false);
                      setActiveTab('chat');
                      updateState({ currentAiChatSessionId: session.id });
                      try {
                        sessionStorage.setItem('last_ai_session_id', session.id);
                      } catch { /* ignore sessionStorage errors */ }
                      setIsSidebarOpen(false);
                    }}
                    className="flex-1 flex items-start gap-2 text-left px-2.5 py-2 text-xs min-w-0 cursor-pointer"
                  >
                    <MessageSquare className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${isActive ? 'text-[#059669]' : 'text-[#64748B]'}`} />
                    <div className="truncate flex-1">
                      <span className={`block truncate ${isActive ? 'font-semibold text-[#0F172A]' : 'font-medium text-[#0F172A]'}`}>
                        {session.title || 'New Conversation'}
                      </span>
                      <span className="block text-[10px] text-[#64748B] mt-0.5">
                        {msgCount} {msgCount === 1 ? 'message' : 'messages'}
                      </span>
                    </div>
                  </button>

                  {/* Individual Session Delete Button */}
                  <button
                    type="button"
                    onClick={(e) => handleDeleteSession(e, session.id)}
                    title="Delete session"
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 mr-1.5 text-[#64748B] hover:text-red-600 hover:bg-red-50 rounded-md transition-all shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}

            {filteredSessions.length === 0 && (
              <div className="text-center py-8 px-3 text-xs text-[#64748B]">
                <MessageSquare className="w-5 h-5 mx-auto mb-2 opacity-40" />
                <p>
                  {sidebarSearchQuery
                    ? `No sessions match "${sidebarSearchQuery}"`
                    : `No previous conversations in ${config.name}.`}
                </p>
              </div>
            )}
          </div>

          {/* Sidebar Footer */}
          <div className="p-2.5 border-t border-[#E2E8F0] bg-[#F1F5F9]/60 flex flex-col gap-1.5 shrink-0">
            {sessions.length > 0 && (
              <button
                type="button"
                onClick={handleClear}
                className="w-full flex items-center justify-center gap-1.5 text-xs text-[#64748B] hover:text-red-600 transition-colors py-1.5 rounded-lg hover:bg-red-50 cursor-pointer font-medium"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear All Sessions</span>
              </button>
            )}
            <div className="text-[10px] text-[#64748B] text-center font-mono truncate">
              Model: <span className="text-[#0F172A] font-semibold">{modelName}</span>
            </div>
          </div>
        </aside>

        {/* ─── B. Main Chat Workspace ─── */}
        <div className="flex-1 flex flex-col min-h-0 h-full overflow-hidden relative bg-[#F1F5F9]">

          {/* Workspace Header */}
          <header className="h-14 border-b border-[#E2E8F0] bg-white px-3 sm:px-5 flex items-center justify-between shrink-0 gap-2 z-10">
            <div className="flex items-center gap-2 min-w-0">
              {/* Mobile Sidebar Trigger */}
              <button
                type="button"
                onClick={() => setIsSidebarOpen(prev => !prev)}
                className="md:hidden flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-[#0F172A] rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] transition cursor-pointer shrink-0"
                title={isSidebarOpen ? 'Hide chat history' : 'View chat history'}
              >
                <History className="w-3.5 h-3.5 text-[#64748B]" />
                <span>History</span>
              </button>

              {/* Desktop Sidebar Collapse Toggle */}
              <button
                type="button"
                onClick={() => setIsSidebarCollapsed(prev => !prev)}
                className="hidden md:flex items-center gap-1.5 p-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A] rounded-lg hover:bg-[#F1F5F9] transition cursor-pointer shrink-0"
                title={isSidebarCollapsed ? 'Show conversations sidebar' : 'Collapse conversations sidebar'}
              >
                {isSidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
              </button>

              {/* Workspace Title & Active Category */}
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-[#059669]/10 text-[#059669] flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="hidden sm:flex items-center gap-2 min-w-0">
                  <h1 className="font-semibold text-sm text-[#0F172A] truncate">
                    AI Research Assistant
                  </h1>
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[#0F172A] border border-[#E2E8F0] shrink-0">
                    {config.name}
                  </span>
                </div>
              </div>
            </div>

            {/* Segmented Mode Switcher: AI Consultant vs Outcome Lab */}
            <div className="flex items-center bg-[#F1F5F9] p-0.5 rounded-lg border border-[#E2E8F0] shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('chat')}
                className={`px-2.5 sm:px-3 py-1 rounded-md text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                  activeTab === 'chat'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5 text-[#059669]" />
                <span className="hidden sm:inline">AI Consultant</span>
                <span className="sm:hidden">Chat</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('simulator')}
                className={`px-2.5 sm:px-3 py-1 rounded-md text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                  activeTab === 'simulator'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                <Sliders className="w-3.5 h-3.5 text-[#059669]" />
                <span className="hidden sm:inline">Outcome Lab</span>
                <span className="sm:hidden">Lab</span>
              </button>
            </div>

            {/* Right Controls: Gemini+RAG Status, Field Scout, Search, New Chat */}
            <div className="flex items-center gap-1.5 shrink-0">
              {/* Gemini + RAG / Zero-API Local Mode Toggle */}
              <button
                type="button"
                onClick={toggleInstantLocalMode}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition cursor-pointer ${
                  instantLocalMode
                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                    : 'bg-white hover:bg-[#F1F5F9] border-[#E2E8F0] text-[#0F172A]'
                }`}
                title={instantLocalMode ? 'Instant Local Mode ON: 0 API Quota used (runs locally on RAG + Tools)' : 'Gemini + RAG active (click to switch to Zero-API Local Mode)'}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${instantLocalMode ? 'bg-amber-500' : 'bg-[#059669]'}`} />
                <span className="hidden md:inline">{instantLocalMode ? 'Local (0 API)' : 'Gemini + RAG'}</span>
              </button>

              {/* Field Scout Voice Mode Action */}
              <button
                type="button"
                onClick={toggleFieldWalkMode}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition cursor-pointer ${
                  isFieldWalkMode
                    ? 'bg-[#059669] text-white border-[#059669]'
                    : 'bg-white hover:bg-[#F1F5F9] border-[#E2E8F0] text-[#0F172A]'
                }`}
                title="Continuous hands-free voice scouting in the field"
              >
                <Mic className={`w-3.5 h-3.5 ${isFieldWalkMode ? 'text-white' : 'text-[#059669]'}`} />
                <span className="hidden lg:inline">{isFieldWalkMode ? 'Field Scout ON' : 'Field Scout'}</span>
              </button>

              {/* In-chat Search Bar Toggle */}
              {isSearchOpen ? (
                <div className="flex items-center bg-white border border-[#E2E8F0] rounded-lg overflow-hidden h-8 px-2 focus-within:border-[#059669]">
                  <Search className="w-3.5 h-3.5 text-[#64748B] mr-1.5 shrink-0" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Search chat..."
                    className="text-xs outline-none bg-transparent w-24 sm:w-32 text-[#0F172A]"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => { setIsSearchOpen(false); setSearchQuery(''); }}
                    className="text-[#64748B] hover:text-[#0F172A] p-0.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsSearchOpen(true)}
                    title="Search conversation"
                    className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg border border-transparent hover:border-[#E2E8F0] transition cursor-pointer"
                  >
                    <Search className="w-4 h-4" />
                  </button>
                )
              )}

              {/* New Chat Action */}
              <button
                type="button"
                onClick={handleNewChat}
                className="p-1.5 text-[#059669] hover:bg-[#059669]/10 rounded-lg border border-[#E2E8F0] bg-white transition cursor-pointer"
                title="Start new conversation"
              >
                <PlusCircle className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Active Field Walk Mode Status Banner */}
          {isFieldWalkMode && (
            <div className="px-4 py-2 bg-[#0F172A] text-white flex items-center justify-between text-xs font-medium border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-[#059669] shrink-0" />
                <span className="truncate">Field Scout Voice Mode Active: Speak plot observations hands-free (e.g., "Plot 4, Glycyl 10ml, 90% weed kill").</span>
              </div>
              <button
                type="button"
                onClick={toggleFieldWalkMode}
                className="px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-md text-[11px] font-semibold cursor-pointer shrink-0 ml-2"
              >
                Pause Scout
              </button>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════════════════
              TAB 1: AI CONSULTANT (CHAT WORKSPACE)
          ═══════════════════════════════════════════════════════════════════════ */}
          {activeTab === 'chat' && (
            <div className="flex-1 flex flex-col min-h-0 h-full overflow-hidden relative">

              {/* Conversation Messages View */}
              <div 
                ref={messagesContainerRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                  const nearBottom = distFromBottom < 80;
                  isUserNearBottomRef.current = nearBottom;
                  setShowScrollDown(!nearBottom && history.length > 0);
                }}
                className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-6 min-h-0 custom-scrollbar relative"
                onClick={(e) => {
                  const link = e.target.closest('a');
                  if (!link) return;
                  const href = link.getAttribute('href') || '';
                  const dataFormulaId = link.getAttribute('data-formula-id');
                  const dataTrialId = link.getAttribute('data-trial-id');

                  // 1. Direct Formulation Link Redirection
                  const isFormulaLink = !!dataFormulaId || href.includes('/formulations') || href.startsWith('formula:') || link.classList.contains('formula-redirect-link');
                  if (isFormulaLink) {
                    e.preventDefault();
                    e.stopPropagation();
                    const rawId = dataFormulaId || href.match(/focus=([^&#\s]+)/i)?.[1] || '';
                    const cleanId = safeDecodeURIComponent(rawId).trim();
                    if (cleanId) {
                      sessionStorage.setItem('return_to_ai_assistant', 'true');
                      if (currentSessionId) sessionStorage.setItem('last_ai_session_id', currentSessionId);
                      navigate(`/formulations?focus=${encodeURIComponent(cleanId)}&from=ai-assistant`, {
                        state: { focusFormula: cleanId, from: 'ai-assistant', returnSessionId: currentSessionId }
                      });
                      window.dispatchEvent(new CustomEvent('app:navigate_to_formulation', {
                        detail: { formulaId: cleanId }
                      }));
                    } else {
                      sessionStorage.setItem('return_to_ai_assistant', 'true');
                      if (currentSessionId) sessionStorage.setItem('last_ai_session_id', currentSessionId);
                      navigate('/formulations?from=ai-assistant', {
                        state: { from: 'ai-assistant', returnSessionId: currentSessionId }
                      });
                    }
                    return;
                  }

                  // 2. Direct Trial Link Redirection & Instant In-Chat Quick-Peek
                  const isTrialLink = !!dataTrialId || href.includes('/trials') || href.startsWith('trial:') || link.classList.contains('trial-redirect-link');
                  if (isTrialLink) {
                    e.preventDefault();
                    e.stopPropagation();
                    const rawId = dataTrialId || href.match(/focus=([^&#\s]+)/i)?.[1] || '';
                    const cleanId = safeDecodeURIComponent(rawId).trim();
                    if (cleanId) {
                      const foundTrial = findTrialByFocusParam(state.trials || [], cleanId, activeCategory);

                      if (foundTrial) {
                        // Instant 0ms Preview without unloading chat session
                        setQuickPeekTrial(foundTrial);
                        return;
                      }

                      // If not in memory yet, navigate quickly to full workspace with session tracking
                      sessionStorage.setItem('return_to_ai_assistant', 'true');
                      if (currentSessionId) sessionStorage.setItem('last_ai_session_id', currentSessionId);
                      navigate(`/trials?focus=${encodeURIComponent(cleanId)}&from=ai-assistant`, {
                        state: { focusTrial: cleanId, from: 'ai-assistant', returnSessionId: currentSessionId }
                      });
                      window.dispatchEvent(new CustomEvent('app:navigate_to_trial', {
                        detail: { trialId: cleanId }
                      }));
                    } else {
                      sessionStorage.setItem('return_to_ai_assistant', 'true');
                      navigate('/trials?from=ai-assistant', { state: { from: 'ai-assistant' } });
                    }
                    return;
                  }

                  // 3. Fallback: Any other internal link containing focus=
                  if (href.includes('focus=')) {
                    e.preventDefault();
                    e.stopPropagation();
                    const matched = href.match(/focus=([^&#\s]+)/i)?.[1];
                    if (matched) {
                      const clean = safeDecodeURIComponent(matched).trim();
                      const foundTrial = findTrialByFocusParam(state.trials || [], clean, activeCategory);
                      if (foundTrial) {
                        setQuickPeekTrial(foundTrial);
                        return;
                      } else {
                        sessionStorage.setItem('return_to_ai_assistant', 'true');
                        if (currentSessionId) sessionStorage.setItem('last_ai_session_id', currentSessionId);
                        navigate(`/formulations?focus=${encodeURIComponent(clean)}&from=ai-assistant`, { 
                          state: { focusFormula: clean, from: 'ai-assistant', returnSessionId: currentSessionId } 
                        });
                        window.dispatchEvent(new CustomEvent('app:navigate_to_formulation', { detail: { formulaId: clean } }));
                      }
                    }
                  }
                }}
              >
                {/* ─── Clean Welcome State ─── */}
                {history.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-8 sm:py-12 max-w-4xl mx-auto">
                    <div className="w-11 h-11 rounded-xl bg-[#059669] text-white flex items-center justify-center shadow-xs mb-3">
                      <Sparkles className="w-5 h-5" />
                    </div>

                    <h2 className="text-lg sm:text-xl font-bold text-[#0F172A] text-center">
                      Miklens {config.name} AI Research Assistant
                    </h2>
                    <p className="text-xs sm:text-sm text-[#64748B] text-center max-w-lg mt-1 mb-6">
                      Grounded in {categoryTrials.length} {config.name.toLowerCase()} trials and {categoryFormulations.length} formulations via keyword + concept-cluster retrieval.
                    </p>

                    {/* ─── 4 Compact Capability Cards ─── */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 w-full mb-6">
                      {/* 1. Trial Analytics */}
                      <div className="p-3.5 bg-white border border-[#E2E8F0] rounded-xl shadow-xs hover:border-[#059669]/40 transition flex flex-col justify-between">
                        <div>
                          <div className="flex items-center gap-2 mb-1.5">
                            <div className="w-7 h-7 rounded-lg bg-[#059669]/10 text-[#059669] flex items-center justify-center shrink-0">
                              <BarChart2 className="w-4 h-4" />
                            </div>
                            <h4 className="font-semibold text-xs text-[#0F172A]">
                              Trial Analytics
                            </h4>
                          </div>
                          <p className="text-[11px] text-[#64748B] leading-relaxed mb-2.5">
                            Query high-performing plots and compare top formulations head-to-head.
                          </p>
                        </div>
                        <div className="flex flex-col gap-1 pt-2 border-t border-[#E2E8F0]/70">
                          <button
                            type="button"
                            onClick={() => sendMessage(
                              activeCategory === 'nutrition' || activeCategory === 'biostimulant'
                                ? `Query database: show all plot trials with vigor > 15%, listing formulation, target crop, dosage, and monitoring duration.`
                                : activeCategory === 'fungicide'
                                ? `Query database: show all plot trials with disease control > 85%, listing formulation, target disease, dosage, and protection duration.`
                                : activeCategory === 'pesticide'
                                ? `Query database: show all plot trials with mortality > 85%, listing formulation, target pest, dosage, and suppression duration.`
                                : `Query database: show all plot trials with efficacy > 85%, listing formulation, target weed, dosage, and control days.`
                            )}
                            className="w-full text-left text-[11px] font-medium text-[#059669] hover:text-emerald-800 py-1 px-1.5 rounded-md hover:bg-[#059669]/5 transition flex items-center justify-between cursor-pointer"
                          >
                            <span>Query Trials ({activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? '>15%' : '>85%'})</span>
                            <ArrowRight className="w-3 h-3 shrink-0" />
                          </button>
                          <button
                            type="button"
                            onClick={() => sendMessage(`Compare top 2 ${config.name.toLowerCase()} formulations head-to-head in our field trials. Provide statistical win rates, peak efficacy, control duration, and cost per liter.`)}
                            className="w-full text-left text-[11px] font-medium text-[#0F172A] hover:text-[#059669] py-1 px-1.5 rounded-md hover:bg-[#F1F5F9] transition flex items-center justify-between cursor-pointer"
                          >
                            <span>Head-to-Head Benchmark</span>
                            <ArrowRight className="w-3 h-3 shrink-0" />
                          </button>
                        </div>
                      </div>

                      {/* 2. Formulation Intelligence */}
                      <div className="p-3.5 bg-white border border-[#E2E8F0] rounded-xl shadow-xs hover:border-[#059669]/40 transition flex flex-col justify-between">
                        <div>
                          <div className="flex items-center gap-2 mb-1.5">
                            <div className="w-7 h-7 rounded-lg bg-[#059669]/10 text-[#059669] flex items-center justify-center shrink-0">
                              <FlaskConical className="w-4 h-4" />
                            </div>
                            <h4 className="font-semibold text-xs text-[#0F172A]">
                              Formulation Intelligence
                            </h4>
                          </div>
                          <p className="text-[11px] text-[#64748B] leading-relaxed mb-2.5">
                            Rank formulation win rates, Colby tank-mix synergy, and novel recipes.
                          </p>
                        </div>
                        <div className="flex flex-col gap-1 pt-2 border-t border-[#E2E8F0]/70">
                          <button
                            type="button"
                            onClick={() => sendMessage(`Benchmark our top performing ${config.name.toLowerCase()} formulations across all trials. Which ones deliver the highest efficacy and win rate? Provide a performance leaderboard.`)}
                            className="w-full text-left text-[11px] font-medium text-[#059669] hover:text-emerald-800 py-1 px-1.5 rounded-md hover:bg-[#059669]/5 transition flex items-center justify-between cursor-pointer"
                          >
                            <span>Leaderboard Rank</span>
                            <ArrowRight className="w-3 h-3 shrink-0" />
                          </button>
                          <button
                            type="button"
                            onClick={() => sendMessage(`Based on historical ${config.name.toLowerCase()} trial results and ingredient synergy from our inventory, suggest 2 novel high-potential candidate formulations to test with exact recipe quantities.`)}
                            className="w-full text-left text-[11px] font-medium text-[#0F172A] hover:text-[#059669] py-1 px-1.5 rounded-md hover:bg-[#F1F5F9] transition flex items-center justify-between cursor-pointer"
                          >
                            <span>Suggest Novel Recipes</span>
                            <ArrowRight className="w-3 h-3 shrink-0" />
                          </button>
                        </div>
                      </div>

                      {/* 3. Root Cause Analysis */}
                      <div className="p-3.5 bg-white border border-[#E2E8F0] rounded-xl shadow-xs hover:border-[#059669]/40 transition flex flex-col justify-between">
                        <div>
                          <div className="flex items-center gap-2 mb-1.5">
                            <div className="w-7 h-7 rounded-lg bg-[#059669]/10 text-[#059669] flex items-center justify-center shrink-0">
                              <Stethoscope className="w-4 h-4" />
                            </div>
                            <h4 className="font-semibold text-xs text-[#0F172A]">
                              Root Cause Analysis
                            </h4>
                          </div>
                          <p className="text-[11px] text-[#64748B] leading-relaxed mb-2.5">
                            Audit trial anomalies, run one-way ANOVA tests, and diagnose variance.
                          </p>
                        </div>
                        <div className="flex flex-col gap-1 pt-2 border-t border-[#E2E8F0]/70">
                          <button
                            type="button"
                            onClick={() => sendMessage(`Run a comprehensive Trial Doctor diagnostic audit across all ${config.name.toLowerCase()} trials in the database. Identify data inconsistencies, abnormal efficacy spikes, and evaluate dataset integrity.`)}
                            className="w-full text-left text-[11px] font-medium text-[#059669] hover:text-emerald-800 py-1 px-1.5 rounded-md hover:bg-[#059669]/5 transition flex items-center justify-between cursor-pointer"
                          >
                            <span>Run Trial Doctor Audit</span>
                            <ArrowRight className="w-3 h-3 shrink-0" />
                          </button>
                          <button
                            type="button"
                            onClick={() => sendMessage(`Run a one-way ANOVA statistical variance test comparing our top formulations for ${uniqueTargets[0] || 'dominant target'}. Calculate F-statistic, p-value, and treatment means.`)}
                            className="w-full text-left text-[11px] font-medium text-[#0F172A] hover:text-[#059669] py-1 px-1.5 rounded-md hover:bg-[#F1F5F9] transition flex items-center justify-between cursor-pointer"
                          >
                            <span>ANOVA Statistical Test</span>
                            <ArrowRight className="w-3 h-3 shrink-0" />
                          </button>
                        </div>
                      </div>

                      {/* 4. Experiment Design */}
                      <div className="p-3.5 bg-white border border-[#E2E8F0] rounded-xl shadow-xs hover:border-[#059669]/40 transition flex flex-col justify-between">
                        <div>
                          <div className="flex items-center gap-2 mb-1.5">
                            <div className="w-7 h-7 rounded-lg bg-[#059669]/10 text-[#059669] flex items-center justify-center shrink-0">
                              <Layers className="w-4 h-4" />
                            </div>
                            <h4 className="font-semibold text-xs text-[#0F172A]">
                              Experiment Design
                            </h4>
                          </div>
                          <p className="text-[11px] text-[#64748B] leading-relaxed mb-2.5">
                            Generate RCBD field protocols, dosage curves, and spray window checks.
                          </p>
                        </div>
                        <div className="flex flex-col gap-1 pt-2 border-t border-[#E2E8F0]/70">
                          <button
                            type="button"
                            onClick={() => sendMessage(`Design an RCBD trial to compare our top ${config.name.toLowerCase()} formulations on ${uniqueTargets[0] || 'target'} at 25 ml/L in 400 L/ha with 3 replications.`)}
                            className="w-full text-left text-[11px] font-medium text-[#059669] hover:text-emerald-800 py-1 px-1.5 rounded-md hover:bg-[#059669]/5 transition flex items-center justify-between cursor-pointer"
                          >
                            <span>Design RCBD Protocol</span>
                            <ArrowRight className="w-3 h-3 shrink-0" />
                          </button>
                          <button
                            type="button"
                            onClick={() => sendMessage(`Check live spray weather window and Delta-T conditions for our field trial location today and tomorrow. What are the optimal application hours?`)}
                            className="w-full text-left text-[11px] font-medium text-[#0F172A] hover:text-[#059669] py-1 px-1.5 rounded-md hover:bg-[#F1F5F9] transition flex items-center justify-between cursor-pointer"
                          >
                            <span>Check Spray Window</span>
                            <ArrowRight className="w-3 h-3 shrink-0" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Contextual Suggested Questions */}
                    <div className="w-full">
                      <p className="font-semibold text-[11px] text-[#64748B] uppercase tracking-wider mb-2 text-center">
                        Suggested Questions
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {suggestedPrompts.slice(0, 4).map((p, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => sendMessage(p)}
                            className="text-xs px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F1F5F9] hover:border-[#059669]/40 transition text-[#0F172A] font-medium cursor-pointer text-left flex items-center justify-between gap-2"
                          >
                            <span className="line-clamp-1">{p}</span>
                            <ArrowRight className="w-3 h-3 text-[#64748B] shrink-0" />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : filteredHistory.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-slate-400">
                    <Search className="w-10 h-10 text-slate-300 mb-3" />
                    <p className="font-bold text-slate-600 text-sm">No messages match "{searchQuery}"</p>
                    <button 
                      onClick={() => setSearchQuery('')}
                      className="mt-2 text-xs text-indigo-600 font-semibold underline cursor-pointer"
                    >
                      Clear search
                    </button>
                  </div>
                ) : (
                  /* ─── Render Conversation Turn by Turn ─── */
                  filteredHistory.map((msg, idx) => {
                    const originalIndex = history.indexOf(msg) !== -1 ? history.indexOf(msg) : idx;
                    let parsedParts = msg.role === 'assistant' 
                      ? parseMessageContent(msg.content) 
                      : [{ type: 'text', text: msg.content }];

                    if (msg.role === 'assistant' && msg.artifact && !parsedParts.some(p => p.type === 'artifact')) {
                      parsedParts.unshift({
                        type: 'artifact',
                        artifactType: msg.artifact.artifactType || 'trial_doctor',
                        data: msg.artifact
                      });
                    }
                    const isSourcesExpanded = expandedSourcesIdx === originalIndex;

                    return (
                      <div key={originalIndex} className="group/msg w-full max-w-4xl mx-auto min-w-0">
                        {/* USER MESSAGE */}
                        {msg.role === 'user' ? (
                          <div className="flex justify-end items-start gap-2 mb-4 min-w-0">
                            {!isLoading && (
                              <button
                                type="button"
                                onClick={() => {
                                  const raw = String(msg.content || '').replace(/^📎 \[Image: [^\]]+\]\n/, '');
                                  setInput(raw);
                                  inputRef.current?.focus();
                                }}
                                title="Edit & resend prompt"
                                className="opacity-0 group-hover/msg:opacity-100 focus:opacity-100 mt-1.5 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition cursor-pointer shrink-0"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <div className="max-w-[85%] sm:max-w-[75%] min-w-0 rounded-xl rounded-tr-xs px-4 py-2.5 bg-[#0F172A] text-white shadow-xs text-sm leading-relaxed">
                              <div className="whitespace-pre-wrap break-words font-medium">{msg.content}</div>
                            </div>
                          </div>
                        ) : (
                          /* ASSISTANT MESSAGE */
                          <div className="flex justify-start mb-6 min-w-0">
                            <div className="w-full min-w-0 rounded-xl rounded-tl-xs p-4 sm:p-5 bg-white border border-[#E2E8F0] shadow-xs text-[#0F172A] text-sm">
                              {/* Message Header Bar (Cleanly Docked with Zero Collision!) */}
                              <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-[#E2E8F0]/80">
                                <div className="flex items-center gap-2">
                                  <div className="w-6 h-6 rounded-lg bg-[#059669]/10 text-[#059669] flex items-center justify-center font-bold text-xs">
                                    <Sparkles className="w-3.5 h-3.5" />
                                  </div>
                                  <span className="font-semibold text-xs text-[#0F172A]">
                                    Miklens Agronomic AI
                                  </span>
                                  <span className="text-[10px] px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[#64748B] font-mono border border-[#E2E8F0]">
                                    {msg.meta?.model || modelName}
                                  </span>
                                </div>

                                {/* Integrated Actions: Speak, Copy, WhatsApp, Export PDF, Delete */}
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleToggleSpeak(msg.content, originalIndex)}
                                    title={speakingMsgIdx === originalIndex ? "Stop speech" : "Read aloud"}
                                    className={`p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-slate-50 transition cursor-pointer ${
                                      speakingMsgIdx === originalIndex ? 'text-indigo-600 bg-indigo-50 animate-pulse' : ''
                                    }`}
                                  >
                                    {speakingMsgIdx === originalIndex ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(msg.content, originalIndex)}
                                    title="Copy response"
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-slate-50 transition cursor-pointer"
                                  >
                                    {copied === originalIndex ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const prevUser = originalIndex > 0 && history[originalIndex - 1]?.role === 'user' ? history[originalIndex - 1].content : '';
                                      handleShareWhatsApp(msg.content, prevUser);
                                    }}
                                    title="Share WhatsApp Summary"
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-green-600 hover:bg-green-50 transition cursor-pointer"
                                  >
                                    <Share2 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const prevUser = originalIndex > 0 && history[originalIndex - 1]?.role === 'user' ? history[originalIndex - 1].content : '';
                                      handleExportMessagePDF(msg.content, prevUser);
                                    }}
                                    title="Export Answer to PDF"
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition cursor-pointer"
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const prevUser = originalIndex > 0 && history[originalIndex - 1]?.role === 'user'
                                        ? String(history[originalIndex - 1].content || '').replace(/^📎 \[Image: [^\]]+\]\n/, '')
                                        : '';
                                      if (prevUser) sendMessage(prevUser, { bypassCache: true });
                                    }}
                                    disabled={isLoading || !(originalIndex > 0 && history[originalIndex - 1]?.role === 'user')}
                                    title="Regenerate response"
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-slate-50 transition cursor-pointer disabled:opacity-30"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMessage(originalIndex)}
                                    title="Delete message"
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 transition cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              {/* Message Parsed Parts (Text, Candidate Formula, Artifacts) */}
                              <div className="space-y-3 leading-relaxed">
                                {parsedParts.map((part, pIdx) => {
                                  if (part.type === 'formula') {
                                    return (
                                      <CandidateFormulaCard
                                        key={pIdx}
                                        formula={part.data}
                                        config={config}
                                        onSave={handleSaveAiFormula}
                                        onRefinePrompt={(refineText) => sendMessage(refineText)}
                                        isSaved={!!savedFormulas[part.data.Code || part.data.Name]}
                                        isViewer={isViewer}
                                      />
                                    );
                                  }
                                  if (part.type === 'artifact') {
                                    return (
                                      <ChatArtifactRenderer
                                        key={pIdx}
                                        artifactType={part.artifactType}
                                        data={part.data}
                                        onPromptClick={(p) => sendMessage(p)}
                                        onSaveObservation={handleSaveVoiceObservation}
                                        onApplyDataFix={handleApplyDataFix}
                                        onApproveProtocol={handleApproveProtocol}
                                        availableTrials={(state.trials || []).filter(t => (t.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase())}
                                      />
                                    );
                                  }
                                  return (
                                    <div 
                                      key={pIdx} 
                                      className="prose prose-sm max-w-full text-slate-800 overflow-hidden leading-relaxed"
                                      dangerouslySetInnerHTML={{ __html: sanitizeAiContent(part.text, {
                                        linkClass: 'font-semibold underline text-emerald-700 hover:text-emerald-900',
                                        linkStyle: `color: ${config.color.hex}`
                                      }) }} 
                                    />
                                  );
                                })}
                              </div>

                              {/* Proposed Database Repair Confirmation Gate (Never auto-mutates without approval) */}
                              {msg.pendingDataFix && msg.pendingDataFix.status === 'pending' && (
                                <div className="mt-3 p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-2 not-prose">
                                  <div className="font-bold flex items-center justify-between gap-2">
                                    <span>🛡️ Proposed Database Fix Requires Confirmation</span>
                                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-amber-100 border border-amber-300">
                                      {msg.pendingDataFix.type === 'batch_all' ? `${msg.pendingDataFix.fixedCount} trial(s)` : `Trial ${msg.pendingDataFix.trialId || ''}`}
                                    </span>
                                  </div>
                                  {msg.pendingDataFix.currentIssue && (
                                    <p className="text-[11px] text-amber-900">
                                      <strong>Before:</strong> {msg.pendingDataFix.currentIssue} → <strong>Proposed:</strong> Efficacy {msg.pendingDataFix.proposedEfficacy}%, Control {msg.pendingDataFix.proposedDuration}d.
                                    </p>
                                  )}
                                  {Array.isArray(msg.pendingDataFix.highlights) && msg.pendingDataFix.highlights.length > 0 && (
                                    <div className="text-[11px] text-amber-900 space-y-0.5">
                                      {msg.pendingDataFix.highlights.slice(0, 4).map((h, hIdx) => (
                                        <div key={hIdx}>• <strong>{h.name}</strong> ({h.dosage}): → {h.efficacy}% / {h.duration}d ({h.status})</div>
                                      ))}
                                    </div>
                                  )}
                                  <div className="flex items-center gap-2 pt-1">
                                    <button
                                      type="button"
                                      disabled={isViewer}
                                      onClick={async () => {
                                        await handleApplyDataFix(msg.pendingDataFix.type === 'batch_all' ? msg.pendingDataFix : msg.pendingDataFix.repairedTrialPayload);
                                        const nextSessions = [...allSessions];
                                        const sIdx = nextSessions.findIndex(s => s.id === currentSessionId);
                                        if (sIdx !== -1 && nextSessions[sIdx].messages[originalIndex]) {
                                          const msgsCopy = [...nextSessions[sIdx].messages];
                                          msgsCopy[originalIndex] = {
                                            ...msgsCopy[originalIndex],
                                            pendingDataFix: { ...msgsCopy[originalIndex].pendingDataFix, status: 'applied' }
                                          };
                                          nextSessions[sIdx] = { ...nextSessions[sIdx], messages: msgsCopy };
                                          updateState({ aiChatSessions: nextSessions });
                                        }
                                      }}
                                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] transition cursor-pointer disabled:opacity-50"
                                    >
                                      Approve & Apply Fixes
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const nextSessions = [...allSessions];
                                        const sIdx = nextSessions.findIndex(s => s.id === currentSessionId);
                                        if (sIdx !== -1 && nextSessions[sIdx].messages[originalIndex]) {
                                          const msgsCopy = [...nextSessions[sIdx].messages];
                                          msgsCopy[originalIndex] = {
                                            ...msgsCopy[originalIndex],
                                            pendingDataFix: { ...msgsCopy[originalIndex].pendingDataFix, status: 'discarded' }
                                          };
                                          nextSessions[sIdx] = { ...nextSessions[sIdx], messages: msgsCopy };
                                          updateState({ aiChatSessions: nextSessions });
                                        }
                                      }}
                                      className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-semibold text-[11px] transition cursor-pointer"
                                    >
                                      Discard
                                    </button>
                                  </div>
                                </div>
                              )}
                              {msg.pendingDataFix?.status === 'applied' && (
                                <div className="mt-2 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 font-semibold not-prose">
                                  ✓ Approved & saved to database.
                                </div>
                              )}
                              {msg.pendingDataFix?.status === 'discarded' && (
                                <div className="mt-2 px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] text-slate-600 not-prose">
                                  Proposed database changes were discarded. No records modified.
                                </div>
                              )}

                              {/* Follow-up Suggestions Chips */}
                              {msg.suggestions && msg.suggestions.length > 0 && (
                                <div className="mt-4 pt-3 border-t border-slate-100 not-prose">
                                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1">
                                    <Sparkles className="w-3 h-3 text-emerald-500" /> Suggested Next Inquiries:
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {msg.suggestions.map((sug, sIdx) => (
                                      <button
                                        key={sIdx}
                                        type="button"
                                        onClick={() => sendMessage(sug)}
                                        disabled={isLoading}
                                        className="text-xs px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-emerald-50 hover:border-emerald-300 text-slate-700 hover:text-emerald-950 border border-slate-200/80 font-medium transition shadow-2xs hover:shadow-xs text-left cursor-pointer active:scale-95 flex items-center gap-1.5 group"
                                      >
                                        <ArrowRight className="w-3 h-3 text-emerald-500 group-hover:translate-x-0.5 transition-transform shrink-0" />
                                        <span>{sug}</span>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {/* Evidence Verifier Alert when cited records/formulations fail DB verification */}
                              {msg.meta?.evidenceVerification && !msg.meta.evidenceVerification.verified && (
                                <div className="mt-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1 not-prose">
                                  <div className="font-bold">⚠️ Evidence Verification Alert:</div>
                                  {msg.meta.evidenceVerification.issues.slice(0, 3).map((iss, idx) => (
                                    <div key={idx} className="text-[11px]">• {iss.message}</div>
                                  ))}
                                </div>
                              )}

                              {/* Numeric Claim Check Alert when unverified claims are detected */}
                              {msg.meta?.rag?.faithfulness && (msg.meta.rag.faithfulness.unsupportedClaimsCount > 0 || (msg.meta.rag.faithfulness.faithfulnessScore != null && msg.meta.rag.faithfulness.faithfulnessScore < 70)) && (
                                <div className="mt-3 p-2.5 rounded-xl bg-amber-50 border border-amber-200/90 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2 not-prose">
                                  <div className="min-w-0">
                                    <span className="font-bold">⚠️ Numeric Claim Check Notice:</span>{' '}
                                    <span>
                                      {msg.meta.rag.faithfulness.unsupportedClaimsCount > 0
                                        ? `${msg.meta.rag.faithfulness.unsupportedClaimsCount} claim(s) could not be matched verbatim to retrieved records.`
                                        : `Only ${msg.meta.rag.faithfulness.faithfulnessScore}% of numeric claims matched retrieved chunks.`}
                                    </span>
                                  </div>
                                  {msg.meta.userPrompt && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        handleChangeResponseMode('strict_db');
                                        sendMessage(`Re-verify strictly from database records only (no assumptions): ${msg.meta.userPrompt}`);
                                      }}
                                      disabled={isLoading}
                                      className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-[11px] transition cursor-pointer disabled:opacity-50"
                                    >
                                      Re-Verify in Strict DB Mode
                                    </button>
                                  )}
                                </div>
                              )}

                              {/* Telemetry Footer */}
                              {msg.meta && (
                                <div className="mt-3 pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2 text-[10px] text-slate-400 font-mono not-prose">
                                  {msg.meta.duration && (
                                    <span className="flex items-center gap-1 bg-slate-50 px-2 py-0.5 rounded-md border border-slate-200/50">
                                      <Clock className="w-3 h-3 text-slate-400" /> {msg.meta.duration}
                                    </span>
                                  )}
                                  {msg.meta.provenance && (
                                    <span className="flex items-center gap-1 bg-teal-50 text-teal-800 border border-teal-200/70 px-2 py-0.5 rounded-md font-semibold">
                                      Source: {msg.meta.provenance}
                                    </span>
                                  )}
                                  {msg.meta.rag?.resolvedEntities?.formulation && (
                                    <span className="flex items-center gap-1 bg-indigo-50 text-indigo-700 border border-indigo-200/70 px-2 py-0.5 rounded-md font-semibold">
                                      Locked: {msg.meta.rag.resolvedEntities.formulation}
                                    </span>
                                  )}
                                  {msg.meta.rag?.graphStats && msg.meta.rag.graphStats.edgesTraversed > 0 && (
                                    <span className="flex items-center gap-1 bg-purple-50 text-purple-700 border border-purple-200/70 px-2 py-0.5 rounded-md font-semibold" title="Client-side Knowledge Graph multi-hop traversal (0 API tokens)">
                                      GraphRAG: {msg.meta.rag.graphStats.edgesTraversed} hops
                                    </span>
                                  )}
                                  {msg.meta.rag?.tokenMetrics && (
                                    <span className="flex items-center gap-1 bg-slate-50 text-slate-600 border border-slate-200/70 px-2 py-0.5 rounded-md" title="Estimated context tokens after pruning unused chunks">
                                      ~{msg.meta.rag.tokenMetrics.tokenEstimate} tok{msg.meta.rag.tokenMetrics.tokensSaved > 0 && msg.meta.rag.tokenMetrics.savingsPct > 5 ? ` (-${msg.meta.rag.tokenMetrics.savingsPct}% vs unpruned)` : ''}
                                    </span>
                                  )}
                                  {msg.meta.rag && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => setExpandedSourcesIdx(isSourcesExpanded ? null : originalIndex)}
                                        className="flex items-center gap-1 text-emerald-700 bg-emerald-50 hover:bg-emerald-100/80 border border-emerald-200/70 px-2 py-0.5 rounded-md font-semibold cursor-pointer transition active:scale-95"
                                        title="Click to inspect verified ground-truth sources retrieved for this answer"
                                      >
                                        <Sparkles className="w-2.5 h-2.5 text-emerald-500" />
                                        <span>Keyword + Concept Retrieval ({msg.meta.rag.chunkCount} docs • {msg.meta.rag.retrievalDuration}ms)</span>
                                        <ChevronDown className={`w-3 h-3 text-emerald-600 transition-transform ${isSourcesExpanded ? 'rotate-180' : ''}`} />
                                      </button>
                                      {msg.meta.rag.faithfulness && (
                                        <span 
                                          className={`flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold text-[10px] ${
                                            msg.meta.rag.faithfulness.isFaithful 
                                              ? 'text-emerald-700 bg-emerald-50 border border-emerald-200/80' 
                                              : 'text-amber-700 bg-amber-50 border border-amber-200/80'
                                          }`}
                                          title={`Numeric claim check: ${msg.meta.rag.faithfulness.verifiedClaimsCount}/${msg.meta.rag.faithfulness.totalClaims || 0} numeric claims matched database records (${msg.meta.rag.faithfulness.faithfulnessScore}%).`}
                                        >
                                          <ShieldCheck className="w-3 h-3 text-emerald-600" />
                                          <span>{msg.meta.rag.faithfulness.auditBadge}</span>
                                        </span>
                                      )}
                                    </>
                                  )}
                                  {msg.meta.compressionRatio > 0 && (
                                    <span className="flex items-center gap-1 text-blue-700 bg-blue-50 border border-blue-200/60 px-2 py-0.5 rounded-md font-semibold">
                                      <Zap className="w-2.5 h-2.5 text-blue-500" /> Context -{msg.meta.compressionRatio}%
                                    </span>
                                  )}
                                </div>
                              )}

                              {/* Interactive Ground-Truth Sources Drawer 2.0 */}
                              {isSourcesExpanded && msg.meta?.rag?.sources?.length > 0 && (
                                <GroundTruthSourcesView
                                  sources={msg.meta.rag.sources}
                                  faithfulness={msg.meta.rag.faithfulness}
                                  onAskPrompt={(p) => sendMessage(p)}
                                  navigate={navigate}
                                  onOpenTrialQuickPeek={(trialId) => {
                                    const cleanId = String(trialId).trim().toLowerCase();
                                    const foundTrial = (state.trials || []).find(t => {
                                      const tid = String(t.ID || t.id || '').trim().toLowerCase();
                                      const tCode = String(t.TrialID || '').trim().toLowerCase();
                                      return tid === cleanId || tCode === cleanId || tid.includes(cleanId);
                                    });
                                    if (foundTrial) {
                                      setQuickPeekTrial(foundTrial);
                                    } else if (navigate) {
                                      navigate(`/trials?focus=${encodeURIComponent(trialId)}&from=ai-assistant`, {
                                        state: { focusTrial: trialId, from: 'ai-assistant', returnSessionId: currentSessionId }
                                      });
                                    }
                                  }}
                                />
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}

                {/* ─── Streaming Live Bubble ─── */}
                {isLoading && streamingMessage && (
                  <div className="flex justify-start mb-6 max-w-4xl mx-auto w-full">
                    <div className="w-full rounded-xl rounded-tl-xs p-4 sm:p-5 bg-white border border-[#059669]/40 shadow-xs text-[#0F172A] text-sm">
                      <div className="flex items-center gap-2 pb-2 mb-3 border-b border-slate-100">
                        <div 
                          className="w-6 h-6 rounded-lg flex items-center justify-center font-bold text-xs animate-pulse" 
                          style={{ backgroundColor: config.color.hexLight, color: config.color.hex }}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                        </div>
                        <span className="font-bold text-xs text-slate-800">
                          Miklens Agronomic AI
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-mono font-bold animate-pulse">
                          Streaming Live ({elapsedSeconds}s)
                        </span>
                      </div>
                      <div 
                        className="text-sm leading-relaxed max-w-full overflow-hidden"
                        dangerouslySetInnerHTML={{ __html: sanitizeAiContent(streamingMessage, {
                          linkClass: 'font-semibold underline',
                          linkStyle: `color: ${config.color.hex}`
                        }) }}
                      />
                      <span className="inline-block w-2 h-4 bg-emerald-500 animate-pulse ml-1 align-middle rounded-xs" />
                    </div>
                  </div>
                )}

                {/* ─── Intelligent Thinking Card ─── */}
                {isLoading && !streamingMessage && (
                  <div className="flex justify-start items-start gap-3 my-4 max-w-4xl mx-auto w-full">
                    <div className="w-8 h-8 rounded-lg bg-[#059669]/10 text-[#059669] flex items-center justify-center shrink-0">
                      <Sparkles className="w-4 h-4 animate-spin" style={{ animationDuration: '3s' }} />
                    </div>
                    <div className="bg-white border border-[#E2E8F0] rounded-xl rounded-tl-xs px-4 py-3 shadow-xs max-w-md">
                      <div className="flex items-center gap-2 mb-1.5">
                        <span className="text-base">{THINKING_PHASES[thinkingPhase]?.icon || '🔍'}</span>
                        <span className="text-xs font-bold text-slate-800 animate-pulse">
                          {THINKING_PHASES[thinkingPhase]?.label || 'Analyzing...'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4 text-[10px] text-slate-400 font-mono">
                        <span className="flex items-center gap-1 text-emerald-600 font-medium">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                          {instantLocalMode ? 'Instant Local RAG (0 API)' : 'Gemini + Keyword/Concept RAG'}
                        </span>
                        <span>{elapsedSeconds}s elapsed</span>
                      </div>
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {/* Floating Scroll-to-Latest Pill */}
              {showScrollDown && (
                <button
                  type="button"
                  onClick={scrollToBottom}
                  title="Jump to latest message"
                  className="absolute right-5 bottom-28 md:bottom-24 z-30 w-9 h-9 rounded-full bg-white border border-slate-200 shadow-lg text-slate-600 hover:text-emerald-700 hover:border-emerald-300 flex items-center justify-center transition active:scale-95 cursor-pointer"
                >
                  <ArrowDown className="w-4 h-4" />
                </button>
              )}

              {/* ─── C. Message Composer (Fixed to bottom of chat workspace) ─── */}
              <div className="px-3 sm:px-6 pt-2 pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] md:pb-4 bg-[#F1F5F9] border-t border-[#E2E8F0] shrink-0 relative z-20">
                <div className="max-w-4xl mx-auto w-full relative" ref={toolsPopoverRef}>
                  {/* Categorized Tools Popover */}
                  {isToolsDrawerOpen && (
                    <div className="absolute bottom-full left-0 mb-2 w-full sm:w-[540px] max-w-full bg-white border border-[#E2E8F0] rounded-xl shadow-lg p-3.5 z-30">
                      <div className="flex items-center justify-between pb-2 mb-3 border-b border-[#E2E8F0]">
                        <span className="text-xs font-semibold text-[#0F172A] flex items-center gap-1.5">
                          <Wrench className="w-3.5 h-3.5 text-[#059669]" />
                          Agronomic Research Tools
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsToolsDrawerOpen(false)}
                          className="text-[#64748B] hover:text-[#0F172A] p-1 rounded-md hover:bg-[#F1F5F9] cursor-pointer"
                          title="Close tools menu"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[60vh] overflow-y-auto custom-scrollbar pr-0.5">
                        {/* RESEARCH */}
                        <div className="space-y-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] px-1.5">
                            Research
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(
                                activeCategory === 'nutrition' || activeCategory === 'biostimulant'
                                  ? `Query database: show all plot trials with vigor > 15%, listing formulation, target crop, dosage, and monitoring duration.`
                                  : activeCategory === 'fungicide'
                                  ? `Query database: show all plot trials with disease control > 85%, listing formulation, target disease, dosage, and protection duration.`
                                  : activeCategory === 'pesticide'
                                  ? `Query database: show all plot trials with mortality > 85%, listing formulation, target pest, dosage, and suppression duration.`
                                  : `Query database: show all plot trials with efficacy > 85%, listing formulation, target weed, dosage, and control days.`
                              );
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <Search className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Trial Query ({activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? '>15%' : '>85%'})</span>
                              <span className="block text-[10px] text-[#64748B] truncate">Filter trials by threshold</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Compare top 2 ${config.name.toLowerCase()} formulations head-to-head in our field trials. Provide statistical win rates, peak efficacy, control duration, and cost per liter.`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <Target className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Head-to-Head Benchmark</span>
                              <span className="block text-[10px] text-[#64748B] truncate">Compare top 2 formulations</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Benchmark our top performing ${config.name.toLowerCase()} formulations across all trials. Which ones deliver the highest efficacy and win rate? Provide an executive summary and a compact comparison leaderboard.`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <Award className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Leaderboard</span>
                              <span className="block text-[10px] text-[#64748B] truncate">Top formula win rates</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Compare photos side-by-side for our top ${config.name.toLowerCase()} treatment vs untreated control.`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <ImageIcon className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Photo Visual Diff</span>
                              <span className="block text-[10px] text-[#64748B] truncate">Side-by-side plot photos</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Analyze category gaps and weaknesses for ${config.name.toLowerCase()}: which targets, crop conditions, or locations have underperforming control? What formulation modifications or ingredient combinations would solve these gaps?`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <Compass className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Category Gaps</span>
                              <span className="block text-[10px] text-[#64748B] truncate">Weakness & resistance</span>
                            </div>
                          </button>
                        </div>

                        {/* STATISTICS */}
                        <div className="space-y-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] px-1.5">
                            Statistics
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Run a one-way ANOVA statistical variance test comparing our top formulations for ${uniqueTargets[0] || 'dominant weed'}. Calculate the F-statistic, p-value (p < 0.05 significance), and treatment means table.`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <BarChart2 className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">ANOVA Stats</span>
                              <span className="block text-[10px] text-[#64748B] truncate">F-statistic & p-value variance</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Simulate 4-parameter dose-response curve and calculate ED50 for our top formulation across trial dosages.`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <TrendingUp className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Dose-Response & ED50</span>
                              <span className="block text-[10px] text-[#64748B] truncate">4PL curve & optimal rate</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Show regrowth and rainfastness survival decay curves across our top ${config.name.toLowerCase()} formulations.`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <Activity className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Decay & Rainfastness</span>
                              <span className="block text-[10px] text-[#64748B] truncate">Survival & regrowth curves</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Run a comprehensive Trial Doctor diagnostic audit across all ${config.name.toLowerCase()} trials in the database. Identify data inconsistencies, abnormal efficacy spikes, and evaluate dataset integrity.`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <Stethoscope className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Trial Doctor</span>
                              <span className="block text-[10px] text-[#64748B] truncate">Audit trial anomalies</span>
                            </div>
                          </button>
                        </div>

                        {/* FORMULATION */}
                        <div className="space-y-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] px-1.5">
                            Formulation
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Design an RCBD trial to compare our top ${config.name.toLowerCase()} formulations on ${uniqueTargets[0] || 'target'} at 25 ml/L in 400 L/ha with 3 replications.`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <Layers className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Experiment Design</span>
                              <span className="block text-[10px] text-[#64748B] truncate">Generate RCBD field protocol</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Based on all historical ${config.name.toLowerCase()} trial results and ingredient synergy analysis from our inventory, suggest 2 novel, high-potential candidate formulations to test. Include exact ingredient recipes, predicted efficacy %, target spectrum, and scientific rationale.`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <FlaskConical className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Novel Recipe Suggestions</span>
                              <span className="block text-[10px] text-[#64748B] truncate">Generate candidate recipes</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Evaluate Colby synergy and ingredient batch cost (₹/L) for combining our top systemic formulation with a bio-penetrant adjuvant. Provide predicted weed sensitivity spectrum and check for chemical antagonism.`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <Activity className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Colby Synergy</span>
                              <span className="block text-[10px] text-[#64748B] truncate">2-way mix synergy & cost</span>
                            </div>
                          </button>
                        </div>

                        {/* FIELD OPERATIONS */}
                        <div className="space-y-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] px-1.5">
                            Field Operations
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              sendMessage(`Check live spray weather window and Delta-T conditions for our field trial location today and tomorrow. What are the optimal application hours with minimal drift and evaporation risk?`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <CloudSun className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">Spray Window</span>
                              <span className="block text-[10px] text-[#64748B] truncate">Delta-T & drift safety</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsDrawerOpen(false);
                              toggleFieldWalkMode();
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <Mic className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">
                                {isFieldWalkMode ? 'Pause Field Scout' : 'Field Scout'}
                              </span>
                              <span className="block text-[10px] text-[#64748B] truncate">Hands-free voice plot logging</span>
                            </div>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {!hasKey && (
                    <p className="text-xs text-amber-800 bg-amber-50 px-3 py-1.5 rounded-lg mb-2 border border-amber-200 flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>No Gemini API key detected — configure in Settings → AI Keys.</span>
                    </p>
                  )}

                  {/* Attached Image Preview Tag */}
                  {attachedImage && (
                    <div className="flex items-center justify-between gap-2 mb-2 px-3 py-2 bg-[#0F172A] text-white rounded-lg text-xs shadow-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <ImageIcon className="w-4 h-4 text-[#059669] shrink-0" />
                        <span className="font-medium truncate max-w-[200px] text-slate-200">{attachedImage.name}</span>
                        {attachedImage.pixelSensor && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-emerald-950 text-emerald-300 border border-emerald-500/40">
                            Green: {attachedImage.pixelSensor.greenRatio}% | Necrotic: {attachedImage.pixelSensor.deadRatio}% | VARI: {attachedImage.pixelSensor.vari}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setAttachedImage(null)}
                        className="text-slate-400 hover:text-red-400 p-1 rounded-md cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Slash Commands (/) & @Mention Autocomplete Palette */}
                  {composerPalette && (
                    <div className="mb-2 bg-white border border-[#E2E8F0] rounded-xl shadow-lg p-1.5 max-h-56 overflow-y-auto z-30">
                      {composerPalette.type === 'slash' ? (
                        <>
                          <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                            Slash Commands
                          </div>
                          {SLASH_COMMANDS.filter(c =>
                            c.cmd.includes(composerPalette.query) || c.label.toLowerCase().includes(composerPalette.query)
                          ).map(c => (
                            <button
                              key={c.cmd}
                              type="button"
                              onClick={() => {
                                setComposerPalette(null);
                                if (c.action) {
                                  c.action();
                                  setInput('');
                                } else if (c.prompt) {
                                  setInput(c.prompt);
                                  inputRef.current?.focus();
                                }
                              }}
                              className="w-full px-2.5 py-2 rounded-lg hover:bg-[#F1F5F9] text-left flex items-center justify-between gap-3 transition cursor-pointer"
                            >
                              <div className="min-w-0">
                                <span className="font-mono text-xs font-bold text-[#059669] mr-2">{c.cmd}</span>
                                <span className="text-xs font-semibold text-[#0F172A]">{c.label}</span>
                              </div>
                              <span className="text-[11px] text-[#64748B] truncate">{c.desc}</span>
                            </button>
                          ))}
                        </>
                      ) : (
                        <>
                          <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                            Pin Formulation or Trial (@mention)
                          </div>
                          {categoryFormulations
                            .filter(f => !composerPalette.query || String(f.Name || '').toLowerCase().includes(composerPalette.query) || String(f.Code || '').toLowerCase().includes(composerPalette.query))
                            .slice(0, 6)
                            .map(f => (
                              <button
                                key={f.ID || f.Name}
                                type="button"
                                onClick={() => {
                                  const nextVal = input.replace(/@[^\s@]*$/, `${f.Name} `);
                                  setInput(nextVal);
                                  setComposerPalette(null);
                                  inputRef.current?.focus();
                                }}
                                className="w-full px-2.5 py-2 rounded-lg hover:bg-emerald-50 text-left flex items-center justify-between gap-2 transition cursor-pointer"
                              >
                                <span className="text-xs font-semibold text-[#0F172A] truncate">🧪 {f.Name}</span>
                                <span className="text-[10px] font-mono text-[#64748B] shrink-0">{f.Code || 'Formula'}</span>
                              </button>
                            ))}
                          {categoryTrials
                            .filter(t => {
                              if (!composerPalette.query) return true;
                              const hay = `${t.FormulationName || ''} ${t.Dosage || ''} ${t.ID || ''} ${t.WeedSpecies || t.Target || ''}`.toLowerCase();
                              return hay.includes(composerPalette.query);
                            })
                            .slice(0, 5)
                            .map(t => (
                              <button
                                key={t.ID || t.id}
                                type="button"
                                onClick={() => {
                                  const nextVal = input.replace(/@[^\s@]*$/, `${t.FormulationName || 'Trial'} (${t.ID || t.id}) `);
                                  setInput(nextVal);
                                  setComposerPalette(null);
                                  inputRef.current?.focus();
                                }}
                                className="w-full px-2.5 py-2 rounded-lg hover:bg-indigo-50 text-left flex items-center justify-between gap-2 transition cursor-pointer"
                              >
                                <span className="text-xs font-medium text-[#0F172A] truncate">🔬 {t.FormulationName || 'Trial'} @ {t.Dosage || 'Std'}</span>
                                <span className="text-[10px] font-mono text-indigo-600 shrink-0 truncate max-w-[110px]">{String(t.ID || t.id).slice(0, 10)}</span>
                              </button>
                            ))}
                        </>
                      )}
                    </div>
                  )}

                  {/* Input Card */}
                  <form
                    onSubmit={handleSubmit}
                    className="bg-white border border-[#E2E8F0] rounded-xl shadow-xs p-2 sm:p-2.5 focus-within:ring-2 focus-within:ring-[#059669]/20 focus-within:border-[#059669] transition"
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleAttachImage}
                    />

                    {/* Multiline auto-expanding textarea */}
                    <textarea
                      ref={inputRef}
                      rows={1}
                      value={input}
                      onChange={handleTextareaInput}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSubmit(e);
                        }
                      }}
                      placeholder={`Ask about ${config.name.toLowerCase()} trials... (type / for commands, @ to pin a formula)`}
                      disabled={isLoading}
                      className="w-full px-2.5 py-1.5 bg-transparent text-sm text-[#0F172A] placeholder-[#64748B] outline-none resize-none max-h-36 custom-scrollbar leading-relaxed disabled:opacity-60"
                    />

                    {/* Input Controls Bar */}
                    <div className="flex items-center justify-between pt-1.5 border-t border-[#E2E8F0]/80 mt-1">
                      <div className="flex items-center gap-1">
                        {/* Categorized Tools Popover Trigger */}
                        <button
                          type="button"
                          onClick={() => setIsToolsDrawerOpen(prev => !prev)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                            isToolsDrawerOpen
                              ? 'bg-[#059669]/10 text-[#059669]'
                              : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]'
                          }`}
                          title="Open specialized agronomic tools"
                        >
                          <Wrench className="w-3.5 h-3.5 text-[#059669]" />
                          <span>Tools</span>
                          <ChevronDown className={`w-3 h-3 transition-transform ${isToolsDrawerOpen ? 'rotate-180' : ''}`} />
                        </button>

                        {/* Attach Image */}
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={isLoading}
                          title="Attach leaf/plot image for vegetation analysis"
                          className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition cursor-pointer disabled:opacity-40"
                        >
                          <Paperclip className="w-4 h-4" />
                        </button>

                        {/* Voice Input */}
                        <button
                          type="button"
                          onClick={handleVoiceInput}
                          disabled={isLoading}
                          title={isListening ? 'Stop listening' : 'Voice input'}
                          className={`p-1.5 rounded-lg transition cursor-pointer disabled:opacity-40 ${
                            isListening
                              ? 'bg-red-50 text-red-600'
                              : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]'
                          }`}
                        >
                          {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                        </button>

                        {/* LLM Reasoning & Grounding Mode Selector */}
                        <div className="hidden sm:flex items-center bg-[#F1F5F9] p-0.5 rounded-lg border border-[#E2E8F0] ml-1" title="Choose AI reasoning depth & database strictness">
                          {[
                            { id: 'deep', label: 'Deep' },
                            { id: 'concise', label: 'Concise' },
                            { id: 'strict_db', label: 'Strict DB' }
                          ].map(m => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => handleChangeResponseMode(m.id)}
                              className={`px-2 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                                responseMode === m.id
                                  ? 'bg-white text-[#059669] shadow-2xs'
                                  : 'text-[#64748B] hover:text-[#0F172A]'
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5">
                        {isLoading && generationStage ? (
                          <span className="hidden md:inline text-[11px] text-emerald-700 font-medium animate-pulse">
                            {generationStage} ({elapsedSeconds}s)
                          </span>
                        ) : (
                          <span className="hidden md:inline text-[11px] text-[#64748B]">
                            Enter to send • Shift+Enter for new line
                          </span>
                        )}
                        {isLoading ? (
                          <button
                            type="button"
                            onClick={handleStopGenerating}
                            className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                            title="Stop generating response"
                          >
                            <Square className="w-3 h-3 fill-current" />
                            <span>Stop</span>
                          </button>
                        ) : (
                          <button
                            type="submit"
                            disabled={!input.trim()}
                            className="px-3.5 py-1.5 rounded-lg bg-[#059669] hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs flex items-center gap-1.5 transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            <span>Send</span>
                            <SendHorizontal className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </form>
                </div>
              </div>

            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════════════════
              TAB 2: OUTCOME LAB (FULL-SCREEN SIMULATION LABORATORY)
          ═══════════════════════════════════════════════════════════════════════ */}
          {activeTab === 'simulator' && (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar pb-24 md:pb-6">
              <div className="max-w-5xl mx-auto space-y-6">

                {/* Lab Banner */}
                <div className="bg-white text-[#0F172A] p-5 rounded-xl shadow-xs border border-[#E2E8F0]">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-[#059669]/10 text-[#059669] flex items-center justify-center shrink-0">
                      <Sliders className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-[#0F172A]">
                        Agronomic Trial Outcome Simulator
                      </h3>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        Predict field efficacy, control duration, and crop safety using chemical mode-of-action models and historical {config.name} trial benchmarks.
                      </p>
                    </div>
                  </div>
                </div>

                {/* 2-Column Responsive Lab Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

                  {/* Left Column: Experimental Setup Card (5 cols) */}
                  <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl shadow-xs p-5 space-y-4">
                    <h4 className="font-bold text-xs uppercase tracking-wider text-slate-700 pb-2 border-b border-slate-100 flex items-center gap-2">
                      <FlaskConical className="w-4 h-4 text-indigo-600" /> Scenario Parameters
                    </h4>

                    {/* Formulation */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Formulation Candidate
                      </label>
                      <select
                        value={simFormId}
                        onChange={(e) => {
                          setSimFormId(e.target.value);
                          if (e.target.value !== 'custom') setSimCustomForm('');
                        }}
                        className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
                      >
                        <option value="">Select Formulation from Database...</option>
                        {categoryFormulations.map(f => (
                          <option key={f.ID || f.id} value={f.ID || f.id}>
                            {f.Code ? `[${f.Code}] ` : ''}{f.Name}
                          </option>
                        ))}
                        <option value="custom">✏️ Enter Custom Formulation Recipe...</option>
                      </select>
                      {simFormId === 'custom' && (
                        <input
                          type="text"
                          placeholder="e.g. Glyphosate 41% + Organosilicone 0.1%"
                          value={simCustomForm}
                          onChange={(e) => setSimCustomForm(e.target.value)}
                          className="w-full mt-2 text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-medium"
                        />
                      )}
                    </div>

                    {/* Target Problem */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Target {config.targetLabel || 'Weed / Pest / Disease'}
                      </label>
                      <input
                        type="text"
                        list="sim-target-list-tab"
                        placeholder={`e.g. ${uniqueTargets[0] || 'Target flora'}`}
                        value={simTarget}
                        onChange={(e) => setSimTarget(e.target.value)}
                        className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
                      />
                      <datalist id="sim-target-list-tab">
                        {uniqueTargets.map((t, idx) => (
                          <option key={idx} value={t} />
                        ))}
                      </datalist>

                      {/* Quick target tags */}
                      <div className="flex flex-wrap gap-1 mt-2">
                        {uniqueTargets.slice(0, 4).map((t, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setSimTarget(t)}
                            className="text-[10px] px-2 py-0.5 rounded-md bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 transition cursor-pointer"
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Dosage & Crop */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          Dosage Rate
                        </label>
                        <input
                          type="text"
                          value={simDosage}
                          onChange={(e) => setSimDosage(e.target.value)}
                          placeholder="2.5 ml/L"
                          className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          Host Crop
                        </label>
                        <input
                          type="text"
                          value={simCrop}
                          onChange={(e) => setSimCrop(e.target.value)}
                          placeholder="e.g. Soybean"
                          className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                    </div>

                    {/* Microclimate */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          Temperature
                        </label>
                        <select
                          value={simTemp}
                          onChange={(e) => setSimTemp(e.target.value)}
                          className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                        >
                          <option value="20°C">20°C (Mild)</option>
                          <option value="28°C">28°C (Optimal)</option>
                          <option value="35°C">35°C (High Heat)</option>
                          <option value="40°C">40°C (Extreme)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          Rain Window
                        </label>
                        <select
                          value={simRain}
                          onChange={(e) => setSimRain(e.target.value)}
                          className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                        >
                          <option value="No Rain (Dry 24h)">Dry (24h+)</option>
                          <option value="Rain in 2h (<5mm)">Rain in 2h</option>
                          <option value="Heavy Rain (>20mm)">Heavy Rain</option>
                        </select>
                      </div>
                    </div>

                    {/* Run Simulation CTA */}
                    <button
                      type="button"
                      onClick={handleRunSimulation}
                      disabled={isSimulating}
                      className="w-full py-3 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white font-bold text-xs rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
                    >
                      {isSimulating ? (
                        <>
                          <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          <span>Simulating Agronomic Model...</span>
                        </>
                      ) : (
                        <>
                          <Sliders className="w-4 h-4" />
                          <span>Run AI Agronomic Simulation</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Right Column: Telemetry & Results (7 cols) */}
                  <div className="lg:col-span-7 space-y-4">
                    {simResult ? (
                      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-5 space-y-4">
                        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                          <div>
                            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                              Simulation Verified
                            </span>
                            <h4 className="font-bold text-sm text-slate-900 mt-1">
                              {simResult.formulationName} vs {simResult.target}
                            </h4>
                          </div>
                          <span className="text-[10px] text-slate-400 font-mono">
                            {simResult.simulatedAt}
                          </span>
                        </div>

                        {/* 5 KPI Metric Cards */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                          <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 text-center">
                            <span className="text-[10px] font-bold uppercase text-emerald-800 block">Predicted Efficacy</span>
                            <span className="text-2xl font-black text-emerald-700">{simResult.predictedEfficacy}%</span>
                          </div>
                          <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3 text-center">
                            <span className="text-[10px] font-bold uppercase text-blue-800 block">Residual Duration</span>
                            <span className="text-2xl font-black text-blue-700">{simResult.residualDays}d</span>
                          </div>
                          <div className="bg-purple-50/70 border border-purple-200 rounded-xl p-3 text-center">
                            <span className="text-[10px] font-bold uppercase text-purple-800 block">Crop Safety</span>
                            <span className="text-2xl font-black text-purple-700">{simResult.cropSafetyScore}/10</span>
                          </div>
                          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 text-center">
                            <span className="text-[10px] font-bold uppercase text-amber-800 block">Phytotoxicity Risk</span>
                            <span className="text-xs font-bold text-amber-900 block mt-1.5 uppercase">{simResult.phytotoxicityRisk}</span>
                          </div>
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-center sm:col-span-2">
                            <span className="text-[10px] font-bold uppercase text-slate-700 block">Knockdown Speed</span>
                            <span className="text-xs font-bold text-slate-900 block mt-1.5">{simResult.knockdownSpeed}</span>
                          </div>
                        </div>

                        {/* Scientific Mode-of-Action Summary */}
                        {simResult.scientificSummary && (
                          <div className="text-xs text-slate-700 bg-slate-50 p-3 rounded-xl border border-slate-200 leading-relaxed">
                            <span className="font-bold text-slate-900">Mode-of-Action Analysis: </span>
                            {simResult.scientificSummary}
                          </div>
                        )}

                        {/* Agronomic Risks & Recommendations */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                          {simResult.keyRiskFactors?.length > 0 && (
                            <div className="bg-amber-50/60 border border-amber-200 p-3 rounded-xl">
                              <span className="font-bold text-amber-900 flex items-center gap-1 mb-1">
                                <ShieldAlert className="w-3.5 h-3.5 text-amber-600" /> Agronomic Risks
                              </span>
                              <ul className="list-disc list-inside space-y-0.5 text-[11px] text-amber-800">
                                {simResult.keyRiskFactors.map((r, i) => <li key={i}>{r}</li>)}
                              </ul>
                            </div>
                          )}

                          {simResult.agronomicRecommendations?.length > 0 && (
                            <div className="bg-emerald-50/60 border border-emerald-200 p-3 rounded-xl">
                              <span className="font-bold text-emerald-900 flex items-center gap-1 mb-1">
                                <Sparkles className="w-3.5 h-3.5 text-emerald-600" /> Advice
                              </span>
                              <ul className="list-disc list-inside space-y-0.5 text-[11px] text-emerald-800">
                                {simResult.agronomicRecommendations.map((r, i) => <li key={i}>{r}</li>)}
                              </ul>
                            </div>
                          )}
                        </div>

                        {/* Full-Database Evidence Coverage */}
                        {simResult.evidenceSummary && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] bg-[#F1F5F9] px-3 py-2 rounded-lg border border-[#E2E8F0] text-[#0F172A]">
                            <span className="font-semibold text-[#059669]">Database Scanned:</span>
                            <span>{simResult.evidenceSummary.totalDatabaseTrials} trials &amp; {simResult.evidenceSummary.totalFormulationsScanned} formulations</span>
                            <span className="text-[#64748B]">•</span>
                            <span>{simResult.evidenceSummary.directTrials} direct ({simResult.formulationName} + {simResult.target})</span>
                            <span className="text-[#64748B]">•</span>
                            <span>{simResult.evidenceSummary.formulaTrials} formula total</span>
                            <span className="text-[#64748B]">•</span>
                            <span>Est. Cost: <strong>{simResult.evidenceSummary.costPerL}</strong></span>
                          </div>
                        )}

                        {/* Formula Improvement Suggestions */}
                        {simResult.formulaImprovements?.length > 0 && (
                          <div className="bg-blue-50/60 border border-blue-200 p-3 rounded-xl">
                            <span className="font-bold text-xs text-blue-950 flex items-center gap-1.5 mb-1.5">
                              <Wrench className="w-3.5 h-3.5 text-blue-600" /> Product &amp; Formula Improvement Suggestions
                            </span>
                            <ul className="list-disc list-inside space-y-1 text-[11px] text-blue-900">
                              {simResult.formulaImprovements.map((imp, i) => <li key={i}>{imp}</li>)}
                            </ul>
                          </div>
                        )}

                        {/* New / Upgraded Formula Suggestions */}
                        {simResult.newFormulaSuggestions?.length > 0 && (
                          <div className="space-y-2">
                            <span className="font-bold text-xs text-[#0F172A] flex items-center gap-1.5">
                              <FlaskConical className="w-3.5 h-3.5 text-[#059669]" /> Suggested New / Upgraded Formulas (From Your Winners &amp; Inventory)
                            </span>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {simResult.newFormulaSuggestions.map((nf, idx) => (
                                <div key={idx} className="p-3 bg-[#F1F5F9]/70 border border-[#E2E8F0] rounded-xl flex flex-col justify-between space-y-2">
                                  <div>
                                    <div className="flex items-start justify-between gap-2">
                                      <h5 className="font-bold text-xs text-[#0F172A]">{nf.name}</h5>
                                      <span className="text-[10px] font-mono font-bold text-[#059669] bg-[#059669]/10 px-1.5 py-0.5 rounded shrink-0">
                                        {nf.predictedEfficacy}% • {nf.predictedDays}d
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-[#64748B] mt-1 leading-snug">{nf.rationale}</p>
                                    {nf.ingredients?.length > 0 && (
                                      <div className="flex flex-wrap gap-1 mt-1.5">
                                        {nf.ingredients.map((ing, j) => (
                                          <span key={j} className="text-[10px] px-1.5 py-0.5 bg-white border border-[#E2E8F0] rounded text-[#0F172A]">
                                            {ing.name} ({ing.quantity}{ing.unit})
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                  <div className="flex items-center justify-between pt-1.5 border-t border-[#E2E8F0] text-[10px]">
                                    <span className="text-[#64748B] font-mono">Est: {nf.estimatedCostPerL}</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setActiveTab('chat');
                                        sendMessage(`Evaluate and refine the candidate recipe "${nf.name}" (${(nf.ingredients || []).map(x => `${x.name} ${x.quantity}${x.unit}`).join(' + ')}) for ${simResult.target}. Check Colby synergy, cost, and design an RCBD trial.`);
                                      }}
                                      className="font-semibold text-[#059669] hover:underline cursor-pointer"
                                    >
                                      Test in AI Chat →
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Top Historical Benchmarks on Target */}
                        {simResult.topBenchmarks?.length > 0 && (
                          <div className="border border-[#E2E8F0] rounded-xl overflow-hidden">
                            <div className="px-3 py-2 bg-[#F1F5F9] border-b border-[#E2E8F0] text-[11px] font-bold text-[#0F172A]">
                              Top Historical Formulas on {simResult.target || config.name} (From Your Trials)
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-[11px] border-collapse">
                                <thead className="bg-white text-[#64748B] border-b border-[#E2E8F0]">
                                  <tr>
                                    <th className="py-1.5 px-2.5 font-semibold">Formulation</th>
                                    <th className="py-1.5 px-2.5 font-semibold">Trials</th>
                                    <th className="py-1.5 px-2.5 font-semibold">Avg / Peak</th>
                                    <th className="py-1.5 px-2.5 font-semibold">Max Control</th>
                                    <th className="py-1.5 px-2.5 font-semibold">Best Rate</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#E2E8F0]">
                                  {simResult.topBenchmarks.map((b, idx) => (
                                    <tr key={idx} className="hover:bg-[#F1F5F9]/50">
                                      <td className="py-1.5 px-2.5 font-semibold text-[#0F172A]">{b.formulation}</td>
                                      <td className="py-1.5 px-2.5 font-mono text-[#64748B]">{b.trials}</td>
                                      <td className="py-1.5 px-2.5 font-mono font-bold text-[#059669]">{b.avgEfficacy}% / {b.peakEfficacy}%</td>
                                      <td className="py-1.5 px-2.5 font-mono text-[#0F172A]">{b.maxControlDays}d</td>
                                      <td className="py-1.5 px-2.5 font-mono text-[#64748B]">{b.bestDosage}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}

                        {/* Action Buttons */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => navigate('/trials', {
                                state: {
                                  newTrialWithFormulation: {
                                    formId: simResult.formulationId,
                                    formName: simResult.formulationName,
                                    target: simResult.target,
                                    crop: simResult.crop,
                                    dosage: simResult.dosage
                                  }
                                }
                              })}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                            >
                              <span>🌿</span> Launch Microplot
                            </button>
                            <button
                              type="button"
                              onClick={() => navigate('/large-scale-trials', {
                                state: {
                                  newTrialWithFormulation: {
                                    formId: simResult.formulationId,
                                    formName: simResult.formulationName,
                                    target: simResult.target,
                                    crop: simResult.crop,
                                    dosage: simResult.dosage
                                  }
                                }
                              })}
                              className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                            >
                              <span>🚜</span> Launch Field Study
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('chat');
                              sendMessage(`Based on the simulation for "${simResult.formulationName}" on "${simResult.target}" (predicted efficacy: ${simResult.predictedEfficacy}%, residual: ${simResult.residualDays} days), what adjuvants or application timing tweaks can elevate its performance even further?`);
                            }}
                            className="text-xs text-indigo-700 hover:text-indigo-900 font-bold underline flex items-center gap-1 cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" /> Discuss in AI Chat
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-8 text-center flex flex-col items-center justify-center min-h-[360px]">
                        <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3">
                          <Sliders className="w-7 h-7" />
                        </div>
                        <h4 className="font-bold text-slate-800 text-sm mb-1">
                          Simulator Ready
                        </h4>
                        <p className="text-xs text-slate-500 max-w-sm mb-4">
                          Configure a candidate recipe and environmental window on the left, then click "Run AI Agronomic Simulation" to generate instant efficacy and safety projections.
                        </p>
                      </div>
                    )}
                  </div>

                </div>

              </div>
            </div>
          )}

        </div>
      </div>

      {/* Instant In-Chat Trial Quick-Peek Modal */}
      {quickPeekTrial && (
        <TrialQuickPeekModal
          isOpen={!!quickPeekTrial}
          onClose={() => setQuickPeekTrial(null)}
          trial={quickPeekTrial}
          activeCategory={activeCategory}
          onOpenFullTrial={(trialId) => {
            const targetId = trialId || quickPeekTrial.ID || quickPeekTrial.id;
            setQuickPeekTrial(null);
            sessionStorage.setItem('return_to_ai_assistant', 'true');
            if (currentSessionId) sessionStorage.setItem('last_ai_session_id', currentSessionId);
            navigate(`/trials?focus=${encodeURIComponent(targetId)}&from=ai-assistant`, {
              state: { 
                focusTrial: targetId, 
                from: 'ai-assistant', 
                returnSessionId: currentSessionId 
              }
            });
          }}
        />
      )}
    </div>
  );
}
