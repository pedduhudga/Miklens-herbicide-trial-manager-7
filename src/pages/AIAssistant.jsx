import { useState, useRef, useEffect, useCallback, useMemo, lazy, Suspense } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  useAIChat,
  useTrials,
  useProjects,
  useFormulations,
  useIngredients,
  useBlocks,
  useOrganisations,
  useUsers,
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
  Compass, Award, Share2, Printer, History,
  Square, Pencil, RefreshCw, ArrowDown
} from 'lucide-react';
import { safeDecodeURIComponent } from '../utils/helpers.js';
import { sanitizeAiContent } from '../utils/sanitize.js';
import { _callGeminiApiWithRetries, callGeminiApiStream, resetGeminiState } from '../services/ai.js';
import { generateTextWithAI, getAPIKeys } from '../services/multiProviderAI.js';
import { getAiChatSessions, saveAiChatSession, deleteAiChatSession } from '../services/dataLayer.js';
import { getCategoryConfig } from '../utils/categoryConfig.js';
import safeStorage from '../utils/safeStorage.js';
import { 
  validateAIAnalysisCategory, 
  createCategoryAwareAIContext, 
  validateAnalysisResults,
  logCategoryIsolationMetrics 
} from '../utils/aiCategoryIsolation.js';
import { buildAIMemoryContext } from '../utils/aiMemory.js';
import { compressAIContext } from '../utils/aiContextCompressor.js';
import { initRAGIndex, retrieveRAGContext, computeCorpusSignature, filterTrialsByTemporalWindow } from '../services/rag/ragEngine.js';
import { createNeuralRerankerProvider } from '../services/rag/ragReranker.js';
import { auditResponseFaithfulness } from '../services/rag/ragFaithfulness.js';
import { DEFAULT_GEMINI_MODEL } from '../utils/aiConstants.js';
import { getTrialCalculatedEfficacy, findTrialByFocusParam } from '../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays } from '../utils/trialLifecycle.js';
import { routeAgronomicQuery, RESEARCH_INTENTS } from '../services/ai/queryRouter.js';
import { answerStructuredDatabaseQuery } from '../services/ai/databaseIntelligence.js';
import { verifyEvidenceBeforeAnswer } from '../services/ai/evidenceVerifier.js';
import {
  THINKING_PHASES,
  extractSuggestions,
  getCategoryAiLabels,
  buildConversationalFastPathReply,
  isGenericChatTitle,
  isSubstantiveChatTitle,
  isDatabaseResearchQuery
} from '../services/ai/chatFastPath.js';
import { formatResearchMemoryContext, updateResearchMemory } from '../services/ai/researchMemory.js';
import { runFormulationIntelligenceWorkflow } from '../services/ai/formulationIntelligence.js';
import { buildComprehensiveSimulationContext } from '../services/ai/outcomeSimulator.js';
import { 
  detectAndExecuteAgronomicTool, 
  toolParseVoiceScout
} from '../services/aiTools.js';
import { analyzeWeedCover } from '../utils/imageAnalysis.js';
import ChatArtifactRenderer from '../components/ChatArtifactRenderer.jsx';
import TrialQuickPeekModal from '../components/TrialQuickPeekModal.jsx';
import { logger } from '../utils/logger.js';
import { toastService } from '../services/toastService.js';

// Zero-quota in-memory AI response cache (15 min TTL, isolated by user, category, project, model, prompt, and corpus)
const AI_RESPONSE_CACHE = new Map();
const AI_RESPONSE_CACHE_TTL_MS = 15 * 60 * 1000;
const AI_RESPONSE_CACHE_MAX = 30;

import {
  buildAIResponseCacheKey,
  getContextualFollowUps,
  parseMessageContent,
  CATEGORY_PROMPTS,
} from '../utils/aiChatHelpers.js';
import { GroundTruthSourcesView, CandidateFormulaCard } from '../components/ai/AiMessageSubViews.jsx';
const AiOutcomeLabView = lazy(() => import('../components/ai/AiOutcomeLabView.jsx'));
export default function AIAssistant({ onMenuClick }) {
  const aiChat = useAIChat();
  const rawTrials = useTrials();
  const rawProjects = useProjects();
  const rawFormulations = useFormulations();
  const rawIngredients = useIngredients();
  const rawBlocks = useBlocks();
  const rawOrganisations = useOrganisations();
  const rawUsers = useUsers();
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
      organisations: rawOrganisations,
      users: rawUsers,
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
    rawOrganisations,
    rawUsers,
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
  const lazyLogsCacheRef = useRef({ sprayLogs: null, sprayTs: 0, analysisLogs: null, analysisTs: 0 });
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [generationStage, setGenerationStage] = useState('');
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const recognitionRef = useRef(null);

  const activeCategory = state.activeCategory || 'herbicide';
  const config = getCategoryConfig(activeCategory);
  const suggestedPrompts = CATEGORY_PROMPTS[activeCategory] || CATEGORY_PROMPTS.herbicide;
  const isViewer = state.auth?.user?.role === 'viewer';

  const categoryFormulations = (state.formulations || []).filter(f => (f.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase());
  const categoryTrials = (state.trials || []).filter(t => (t.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase());
  const uniqueTargets = Array.from(new Set(categoryTrials.map(t => t[config.targetField] || t.WeedTarget || t.DiseaseTarget || t.PestTarget || t.NutrientType || t.BiostimulantType || t.Target || t.Crop || '').filter(Boolean))).slice(0, 15);

  const isFieldWalkModeRef = useRef(false);
  // Stop any active speech synthesis on unmount or tab switch
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const allSessions = useMemo(() => state.aiChatSessions || [], [state.aiChatSessions]);
  const sessions = useMemo(
    () => [...allSessions]
      .filter(s => (s.category || 'herbicide') === activeCategory)
      .sort((a, b) => Number(b.timestamp || b.id || 0) - Number(a.timestamp || a.id || 0)),
    [allSessions, activeCategory]
  );
  const currentSessionId = state.currentAiChatSessionId;
  const currentSession = sessions.find(s => s.id === currentSessionId) || null;
  const history = useMemo(() => currentSession?.messages || [], [currentSession]);

  const filteredHistory = history.filter(msg => {
    if (!searchQuery.trim()) return true;
    return String(msg?.content || '').toLowerCase().includes(searchQuery.toLowerCase());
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
      const match = (state.aiChatSessions || []).find(
        s => s.id === lastSessionId && (s.category || 'herbicide') === activeCategory
      );
      if (match) {
        updateState({ currentAiChatSessionId: lastSessionId });
        return;
      }
    }

    // If state.currentAiChatSessionId is already valid in active category sessions, keep it!
    if (state.currentAiChatSessionId) {
      const exists = (state.aiChatSessions || []).some(
        s => s.id === state.currentAiChatSessionId && (s.category || 'herbicide') === activeCategory
      );
      if (exists) return;
    }

    // If no active session is selected in this category, load the most recent session in this category if available
    const categorySessions = (state.aiChatSessions || []).filter(s => (s.category || 'herbicide') === activeCategory);
    if (categorySessions.length > 0) {
      updateState({ currentAiChatSessionId: categorySessions[0].id });
    } else if (state.currentAiChatSessionId) {
      updateState({ currentAiChatSessionId: null });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Efficient, quota-safe chat sessions persistence (Prevents runaway Firebase writes)
  const lastSavedSessionHashRef = useRef({});
  useEffect(() => {
    let mounted = true;
    if (!state.hasLoadedInitialData || !sessions || sessions.length === 0) return;

    // 1. Immediately persist slimmed multi-category sessions to localStorage (prevents 5MB quota errors from bulky artifacts)
    const slimForLocal = (list) => (Array.isArray(list) ? list.slice(0, 30) : []).map(s => ({
      ...s,
      messages: (Array.isArray(s.messages) ? s.messages.slice(-40) : []).map(m => (
        m && typeof m === 'object'
          ? {
              ...m,
              artifact: undefined,
              pendingDataFix: undefined,
              content: typeof m.content === 'string' && m.content.length > 12000
                ? `${m.content.slice(0, 12000)}\n\n…*(truncated in local cache; full message stored in cloud)*`
                : m.content,
            }
          : m
      )),
    }));
    safeStorage.setJson('aiChatSessions', slimForLocal(allSessions));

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
        const describeSessionStructure = (val, path = '$', depth = 0) => {
          if (depth > 4) return [`${path}:maxDepth(${typeof val})`];
          if (val === null) return [];
          if (val === undefined) return [`${path}:undefined`];
          if (Array.isArray(val)) {
            const entries = [`${path}:array(${val.length})`];
            val.slice(0, 5).forEach((el, idx) => {
              if (Array.isArray(el)) {
                entries.push(`${path}[${idx}]:NESTED_ARRAY(${el.length})`);
              } else if (el && typeof el === 'object') {
                entries.push(...describeSessionStructure(el, `${path}[${idx}]`, depth + 1));
              } else if (el === undefined || typeof el === 'function' || typeof el === 'symbol') {
                entries.push(`${path}[${idx}]:${typeof el}`);
              }
            });
            return entries;
          }
          if (typeof val === 'object') {
            const keys = Object.keys(val);
            const res = [`${path}:object(${keys.join(',')})`];
            if (depth < 4) {
              for (const k of keys) {
                if (k === 'content' || k === 'userPrompt' || k === 'text') continue;
                const child = val[k];
                if (Array.isArray(child) || (child && typeof child === 'object')) {
                  res.push(...describeSessionStructure(child, `${path}.${k}`, depth + 1));
                }
              }
            }
            return res;
          }
          return [];
        };
        console.warn(
          'Background save active session to Firebase failed:',
          err?.code || err?.message || err,
          describeSessionStructure(activeSession)
        );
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
    if (!isLoading) return undefined;
    const start = Date.now();
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - start) / 1000);
      setElapsedSeconds(elapsed);
      if (elapsed < 2) setThinkingPhase(0);
      else if (elapsed < 5) setThinkingPhase(1);
      else if (elapsed < 10) setThinkingPhase(2);
      else setThinkingPhase(3);
    }, 500);
    return () => clearInterval(timer);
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

    if (isFieldWalkModeRef.current) {
      isFieldWalkModeRef.current = false;
      setIsFieldWalkMode(false);
      recognitionRef.current?.stop();
      toastService.show({ msg: 'Field Walk Mode paused', type: 'info' });
      return;
    }

    isFieldWalkModeRef.current = true;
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

      const liveState = getAppState();
      const scoutData = toolParseVoiceScout({ transcript }, { trials: liveState?.trials || [] });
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

        const freshSessions = liveState?.aiChatSessions || [];
        const freshSessionId = liveState?.currentAiChatSessionId;
        const currentSession = freshSessions.find(s => s.id === freshSessionId);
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

        let sId = freshSessionId || Date.now().toString();
        let updatedSessions = [...freshSessions];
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
        isFieldWalkModeRef.current = false;
        setIsFieldWalkMode(false);
      }
    };

    recognition.onend = () => {
      if (recognitionRef.current && isFieldWalkModeRef.current) {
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
    return await applyDataFixAction({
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

  const sendMessageRef = useRef(null);
  const sendMessage = async (text, { bypassCache = false } = {}) => {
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
    setElapsedSeconds(0);
    setThinkingPhase(0);
    setIsLoading(true);

    const displayContent = img ? `📎 [Image: ${img.name}]\n${userMsg}` : userMsg;
    const newHistory = [...history, { role: 'user', content: displayContent }];

    let activeSessionId = currentSession ? currentSession.id : null;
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
        newSessions[sessionIndex] = {
          ...newSessions[sessionIndex],
          title: (isGenericChatTitle(existingTitle) && isSubstantiveChatTitle(userMsg))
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
      if (!img) {
        const catTrialsCount = (state.trials || []).filter(t => (t.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase()).length;
        const catFormsCount = (state.formulations || []).filter(f => (f.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase()).length;
        const casualMsgObj = buildConversationalFastPathReply({
          userMsg,
          activeCategory,
          categoryName: config.name,
          trialsCount: catTrialsCount,
          formulationsCount: catFormsCount,
          responseMode
        });
        if (casualMsgObj) {
          const updatedSessions = newSessions.map(s =>
            s.id === activeSessionId
              ? { ...s, messages: [...newHistory, casualMsgObj], timestamp: Date.now(), updatedAt: Date.now() }
              : s
          );
          updateState({ aiChatSessions: updatedSessions, currentAiChatSessionId: activeSessionId });
          setIsLoading(false);
          setStreamingMessage('');
          return;
        }
      }

      // === AGENTIC AGRONOMIC TOOL EXECUTION LAYER ===
      // Lazy-load sprayLogs / analysisLogs from Firestore ONLY when explicitly asked (5-min session cache)
      const LOG_CACHE_TTL_MS = 5 * 60 * 1000;
      const nowMs = Date.now();
      const cache = lazyLogsCacheRef.current;
      let liveSprayLogs = (state.sprayLogs?.length ? state.sprayLogs : (cache.sprayLogs && (nowMs - cache.sprayTs) < LOG_CACHE_TTL_MS ? cache.sprayLogs : [])) || [];
      let liveAnalysisLogs = (state.analysisLogs?.length ? state.analysisLogs : (cache.analysisLogs && (nowMs - cache.analysisTs) < LOG_CACHE_TTL_MS ? cache.analysisLogs : [])) || [];
      const wantsSprayLogs = /\bspray\s*logs?\b/i.test(userMsg);
      const wantsAnalysisLogs = /\banalysis\s*logs?\b/i.test(userMsg);
      if ((wantsSprayLogs || wantsAnalysisLogs) && state.settings?.firebaseEnabled && !isOffline) {
        try {
          const { fbGetSprayLogs, fbGetAnalysisLogs } = await import('../services/firebaseDB.js');
          const uid = state.auth?.user?.uid || state.auth?.user?.id || null;
          if (wantsSprayLogs && liveSprayLogs.length === 0 && (!cache.sprayLogs || (nowMs - cache.sprayTs) >= LOG_CACHE_TTL_MS)) {
            const fetchedSpray = await fbGetSprayLogs(uid);
            if (Array.isArray(fetchedSpray)) {
              liveSprayLogs = fetchedSpray;
              cache.sprayLogs = fetchedSpray;
              cache.sprayTs = Date.now();
            }
          }
          if (wantsAnalysisLogs && liveAnalysisLogs.length === 0 && (!cache.analysisLogs || (nowMs - cache.analysisTs) >= LOG_CACHE_TTL_MS)) {
            const fetchedAnalysis = await fbGetAnalysisLogs(uid);
            if (Array.isArray(fetchedAnalysis)) {
              liveAnalysisLogs = fetchedAnalysis;
              cache.analysisLogs = fetchedAnalysis;
              cache.analysisTs = Date.now();
            }
          }
        } catch (lazyErr) {
          logger.warn('[AI Assistant] Lazy log fetch skipped:', lazyErr?.message || lazyErr);
        }
      }

      const toolContext = {
        trials: state.trials || [],
        formulations: state.formulations || [],
        projects: state.projects || [],
        ingredients: state.ingredients || [],
        blocks: state.blocks || [],
        organisations: state.organisations || [],
        users: state.users || [],
        sprayLogs: liveSprayLogs,
        analysisLogs: liveAnalysisLogs,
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
      // Keep the last 10 messages (5 recent turns) with preserved structure for strong multi-turn reasoning
      const rawPast = newHistory.slice(-11, -1);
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

      const updatedSessions = newSessions.map(s =>
        s.id === activeSessionId
          ? {
              ...s,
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
              ],
              updatedAt: Date.now()
            }
          : s
      );
      updateState({ aiChatSessions: updatedSessions, currentAiChatSessionId: activeSessionId });
          setIsLoading(false);
          setStreamingMessage('');
          return;
        }
        AI_RESPONSE_CACHE.delete(respCacheKey);
      }

      // === KEYWORD + CONCEPT-CLUSTER RETRIEVAL ===
      // Classify whether this query actually needs database RAG retrieval or is a general agronomy question
      const hasToolGroundTruth = Boolean(executedTool && executedTool.result?.success);
      const isFastDeterministicTool = Boolean(
        executedTool?.result?.success && (
          executedTool.toolName === 'analyze_formulation_portfolio' ||
          executedTool.toolName === 'optimize_formulation_for_target' ||
          (executedTool.toolName === 'multi_tool_bundle' && executedTool.result?.data?.steps?.some(
            s => s.toolName === 'analyze_formulation_portfolio' || s.toolName === 'optimize_formulation_for_target'
          ))
        )
      );
      const isRecipeDesignIntent = !isFastDeterministicTool && (
        routedQuery.intent === RESEARCH_INTENTS.FORMULATION_INTELLIGENCE ||
        /\b(new formula|novel formula|novel recipe|create formula|build formula|design a formula|design formula|suggest a (?:new |novel )?(?:formula|formulation|recipe|candidate)|formulate|optimize formula|improve formula)\b/i.test(userMsg)
      );
      const isFeasibilityIntent = /\b(will .* work|feasibility|feasible|predict|spectrum|susceptible|tolerant)\b/i.test(userMsg);
      const isDatabaseQuery = isDatabaseResearchQuery({
        userMsg,
        hasToolGroundTruth,
        dbIntelMatched: dbIntelResult?.matched,
        responseMode,
        routedEntities: routedQuery?.entities,
        isRecipeDesignIntent,
        isFeasibilityIntent,
        isFollowUp
      });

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

      // Enrich short/referential follow-up queries with BOTH the prior user turn AND entities from the last assistant turn
      const prevUserTurn = isFollowUp ? (rawPast.filter(m => m.role === 'user').slice(-1)[0]?.content || '') : '';
      const prevAssistantTurn = isFollowUp ? (rawPast.filter(m => m.role === 'assistant').slice(-1)[0]?.content || '') : '';
      const isShortOrReferential = userMsg.split(/\s+/).length <= 8 || /\b(it|them|those|that|this|these|why|how|second|first|third|both|above|previous|earlier|winner|more|details|dosage|compare)\b/i.test(userMsg);
      const prevAssistantEntities = [];
      if (isFollowUp && isShortOrReferential && prevAssistantTurn) {
        const fMatches = [...prevAssistantTurn.matchAll(/Formula:\s*([^\]\n)]+)/gi)].map(m => m[1].trim()).filter(Boolean);
        const tMatches = [...prevAssistantTurn.matchAll(/focus=([^)#\s]+)/gi)].map(m => decodeURIComponent(m[1]).trim()).filter(Boolean);
        for (const e of [...new Set([...fMatches, ...tMatches])].slice(0, 6)) {
          prevAssistantEntities.push(e);
        }
      }
      const effectiveRagQuery = (isFollowUp && isShortOrReferential && (prevUserTurn || prevAssistantEntities.length > 0))
        ? [prevUserTurn, prevAssistantEntities.length ? `Referenced: ${prevAssistantEntities.join(', ')}` : '', userMsg].filter(Boolean).join(' — ')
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

      const isCompactPrompt = responseMode === 'concise' || responseMode === 'strict_db';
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
3. COMPACT & CLEAN BENCHMARK TABLES (WHEN COMPARING OR RANKING):
   - Avoid oversized, wide spreadsheets. Keep comparison tables compact and sleek (max 4 columns) so they fit comfortably on mobile and desktop:
     | Formulation | ${config.targetLabel || 'Target'} | Max ${config.primaryMetric?.key || 'Efficacy'} & Duration | Field Plot Trial Link |
4. CRITICAL ANTI-REPETITION (CONVERSATION TURN: ${turnCount}):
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
            parts: [{ text: (hMsg.content || '').slice(0, 800) }]
          });
        } else if (hMsg.role === 'assistant') {
          const stripped = (hMsg.content || '')
            .replace(/```(?:artifact(?::[a-z_]+)?|suggestions?|followups?)[\s\S]*?```/gi, '')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
          let cleanHistoryText = stripped.slice(0, 2200);
          // Preserve Trial/Formula references from truncated tail so follow-ups still resolve exact IDs
          if (stripped.length > 2200) {
            const tail = stripped.slice(2200);
            const tailLinks = [...tail.matchAll(/\[(?:🔬 Trial|🧪 Formula):[^\]]+\]\([^)]+\)/g)].map(m => m[0]).slice(0, 6);
            if (tailLinks.length > 0) {
              cleanHistoryText += `\n[Additional cited records: ${tailLinks.join(', ')}]`;
            }
          }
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
      const catAiLabels = getCategoryAiLabels(activeCategory);
      const currentParts = [{ text: userMsg }];
      if (img) {
        currentParts.push({ inlineData: { data: img.base64, mimeType: img.mimeType } });
        if (img.pixelSensor) {
          currentParts.push({
            text: `OBJECTIVE PIXEL SENSOR GROUND TRUTH (IN-BROWSER SENSOR MEASUREMENTS):
- ${catAiLabels.sensorGreenLabel}: ${img.pixelSensor.greenRatio}%
- ${catAiLabels.sensorStressLabel}: ${img.pixelSensor.deadRatio}%
- VARI Vegetation Index: ${img.pixelSensor.vari}
- Sensor Ground Truth Verdict: "${img.pixelSensor.verdict}"
${catAiLabels.sensorDirective}`
          });
        }
      }

      if (sanitizedTurns.length > 0 && sanitizedTurns[sanitizedTurns.length - 1].role === 'user') {
        sanitizedTurns[sanitizedTurns.length - 1].parts.push(...currentParts);
      } else {
        sanitizedTurns.push({ role: 'user', parts: currentParts });
      }

      let reply = '';
      let actualResponderModel = activeModelName;
      setStreamingMessage('');

      // === ZERO-API DETERMINISTIC FAST-PATH (Database Intelligence, Instant Local Mode, Strict-DB Graph Match, or Deterministic Phase 13 Tools) ===
      let responseProvenance = executedTool?.result?.success
        ? 'Scientific Tool'
        : (ragResult?.chunkCount ? 'Gemini + Database' : 'Gemini AI');
      // Only short-circuit dbIntelResult when the query is purely factual/lookup (not asking "why", "explain", "recommend", "compare", etc.)
      const hasAnalyticalFollowOn = /\b(why|explain|reason|cause|improve|recommend|should we|compare|versus|\bvs\b|trend|pattern|insight|risk|suggest|what next|action plan)\b/i.test(userMsg);
      const isDirectDbIntent =
        dbIntelResult?.intent === 'INVESTIGATOR_BEST_TRIAL' ||
        dbIntelResult?.intent === 'TEMPORAL_BEST_TRIAL' ||
        dbIntelResult?.intent === 'TARGET_BEST_TRIAL' ||
        dbIntelResult?.intent === 'PROJECTS_SUMMARY';
      const hasDeepWhy = /\b(why|explain|reason|cause|root cause)\b/i.test(userMsg);
      const canFastPathDbIntel = Boolean(dbIntelResult?.matched) && (
        (isDirectDbIntent && !hasDeepWhy) ||
        !hasAnalyticalFollowOn ||
        instantLocalMode ||
        isOffline ||
        responseMode === 'strict_db'
      );
      if ((canFastPathDbIntel || instantLocalMode || isOffline || isFastDeterministicTool || (responseMode === 'strict_db' && ragResult?.localGraphAnswer)) && !img && !isRecipeDesignIntent) {
        if (canFastPathDbIntel) {
          reply = `### 🗄️ Database Intelligence (${activeCategory.toUpperCase()} • 0 API Tokens)\n\n${dbIntelResult.summary}`;
          responseProvenance = 'Database Intelligence';
          actualResponderModel = 'Local DB Engine (0 tokens)';
        } else if (responseMode === 'strict_db' && ragResult?.localGraphAnswer && !instantLocalMode && !isFastDeterministicTool) {
          reply = `### 🛡️ Strict DB Verified Answer (0 API Tokens • GraphRAG)\n\n${ragResult.localGraphAnswer}`;
          responseProvenance = 'Database Intelligence';
          actualResponderModel = 'Local GraphRAG (0 tokens)';
        } else if (executedTool && executedTool.result?.success) {
          const data = executedTool.result.data || {};
          const rankings = data.formulationRankings || [];
          const topRows = data.topRows || [];
          const headline = isFastDeterministicTool ? 'Scientific Intelligence & Optimizer' : `Instant Local Analysis (${activeCategory.toUpperCase()} • 0 API Quota)`;
          let md = `### ⚡ ${headline}\n\n`;
          if (Array.isArray(data.steps) && data.steps.length > 0) {
            if (data.querySummary) md += `${data.querySummary}\n\n`;
            else if (data.summary && !data.steps.some(s => String(data.summary).includes(s.summary))) md += `${data.summary}\n\n`;
            md += data.steps.map(s => `- **Step ${s.stepNumber} — ${s.label}:** ${s.summary}`).join('\n');
          } else {
            if (data.querySummary) md += `${data.querySummary}\n\n`;
            else if (data.summary) md += `${data.summary}\n\n`;
            if (Array.isArray(data.series) && data.series.length > 0) {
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
                md += `| [🧪 Formula: ${r.formulation}](#/formulations?focus=${encodeURIComponent(r.formulation)}) | ${r.plots} | ${r.avgEfficacy}% / ${r.maxEfficacy}% | ${effDays > 0 ? `${effDays}d` : '0d (single-day)'} | [🔬 Trial: ${r.formulation} @ ${r.bestDosage || 'Std'} (${r.bestTrialId})](#/trials?focus=${encodeURIComponent(r.bestTrialId)}) |\n`;
              });
            } else if (topRows.length > 0) {
              md += `| Trial | Target | Dosage | Efficacy | Duration |\n| --- | --- | --- | --- | --- |\n`;
              topRows.slice(0, 10).forEach(r => {
                md += `| [🔬 Trial: ${r.treatment} @ ${r.dosage} (${r.trialId})](#/trials?focus=${encodeURIComponent(r.trialId)}) | ${r.target} | ${r.dosage} | ${r.efficacy}% | ${r.duration > 0 ? `${r.duration}d` : '0d'} |\n`;
              });
            } else if (executedTool.result.artifact) {
              const artType = String(executedTool.result.artifact.artifactType || 'analysis').replace(/_/g, ' ');
              md += `Completed **${artType}** locally using verified ${activeCategory} database records. Inspect the interactive Scientific Intelligence card for full breakdown, proposals, and supporting proof trials.`;
            } else {
              md += `No matching records found in ${activeCategory.toUpperCase()}.`;
            }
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
              md += `| [🔬 Trial: ${fname} @ ${dose} (${tid})](#/trials?focus=${encodeURIComponent(tid)}) | ${fname} | ${m.target || 'Mixed'} | ${effStr} | ${daysStr} |\n`;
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
        let streamTimedOut = false;
        let streamTimerId = null;
        const shouldAbortStream = () => streamTimedOut || cancelGenerationRef.current;
        const streamedReply = await Promise.race([
          callGeminiApiStream({
            contents: sanitizedTurns,
            config: {
              systemInstruction: fullSystemCtx
            },
            onChunk: (chunkText, fullAccumulated) => {
              if (!shouldAbortStream()) {
                setStreamingMessage(fullAccumulated);
              }
            },
            getAppState,
            shouldAbort: shouldAbortStream
          }),
          new Promise((_, reject) => {
            streamTimerId = setTimeout(() => {
              streamTimedOut = true;
              reject(new Error('Streaming AI request timed out after 15s'));
            }, 15000);
          })
        ]).finally(() => {
          if (streamTimerId) clearTimeout(streamTimerId);
        });
        if (!streamedReply || !String(streamedReply).trim()) {
          throw new Error('Streaming AI returned empty response');
        }
        reply = streamedReply;
        actualResponderModel = (typeof window !== 'undefined' && window._activeApiModelOverride) || activeModelName;
      } catch (streamErr) {
        console.warn('[AI Assistant] Streaming call failed:', streamErr.message);
        const isQuotaOrRateLimit = /\b(429|quota|rate.?limit|resource_exhausted|exhausted|api key|no gemini)\b/i.test(streamErr.message || '');

        const buildLocalFallbackReply = (errMsg) => {
          if (executedTool && executedTool.result?.success) {
            const art = executedTool.result.artifact;
            const title = art.artifactType === 'anova' ? '📊 One-Way ANOVA Statistical Analysis'
              : art.artifactType === 'spray_window' ? catAiLabels.windowAdvisorTitle
              : art.artifactType === 'trial_doctor' ? '🩺 Trial Doctor Diagnostic Audit'
              : art.artifactType === 'comparison' ? '⚔️ Head-to-Head Benchmark Battle'
              : art.artifactType === 'data_table' || art.artifactType === 'database_query' ? '🔍 Full-Database Agronomic Query Results'
              : art.artifactType === 'dose_response' ? '📈 4-Parameter Dose-Response Simulation'
              : art.artifactType === 'efficacy_decay_curve' ? catAiLabels.curveAdvisorTitle
              : art.artifactType === 'photo_visual_diff' ? '📸 Side-by-Side Visual Plot Comparison'
              : art.artifactType === 'formulation_portfolio' ? '📊 Formulation Portfolio & Cost-Dosage Intelligence'
              : art.artifactType === 'formulation_optimization' ? '🧪 Formulation Cost-Dosage Optimizer'
              : art.artifactType === 'experiment_protocol' ? '🧬 Experiment Protocol Designer'
              : art.artifactType === 'root_cause_diagnosis' ? '🔬 Root-Cause Variance Diagnosis'
              : art.artifactType === 'cross_trial_intelligence' ? '🧠 Cross-Trial Agronomic Intelligence'
              : art.artifactType === 'multi_tool_bundle' ? '⚡ Multi-Step Local Research Plan'
              : '🧪 Agronomic Tool Analysis';
            const fallbackSummary = executedTool.result.data?.summary || executedTool.result.data?.querySummary || 'Analysis executed directly against verified database records (Local Zero-Quota Fallback).';
            return `### ${title}\n\n${fallbackSummary}\n\n\`\`\`artifact\n${JSON.stringify(art)}\n\`\`\``;
          }
          const temporalCheck = filterTrialsByTemporalWindow(liveCatTrials, userMsg);
          if (temporalCheck.matched) {
            if (temporalCheck.windowTrials.length === 0) {
              return `### 📅 ${activeCategory.toUpperCase()} Records (${temporalCheck.label})\n\nNo recorded ${activeCategory} trials have dates matching **${temporalCheck.label}** across ${liveCatTrials.length} category records.`;
            }
            const rowsMd = temporalCheck.windowTrials.slice(0, 12).map(t => {
              const tid = String(t.ID || t.id || '');
              const fname = t.FormulationName || 'Unknown';
              const dateStr = String(t.ApplicationDate || t.Date || t.StartDate || t.CreatedAt || '—').slice(0, 10);
              const eff = getTrialCalculatedEfficacy(t, activeCategory);
              const effStr = eff !== null && !isNaN(eff) ? `${Math.round(eff)}%` : 'Pending';
              const wx = [t.Temperature ? `${t.Temperature}°C` : null, t.Rainfall ? `${t.Rainfall}mm rain` : null].filter(Boolean).join(', ') || '—';
              return `| [🔬 Trial: ${fname} (${tid})](#/trials?focus=${encodeURIComponent(tid)}) | ${dateStr} | ${effStr} | ${wx} |`;
            }).join('\n');
            return `### 📅 ${activeCategory.toUpperCase()} Trials (${temporalCheck.label} • ${temporalCheck.windowTrials.length} found)\n\n| Trial | Date | Efficacy | Weather |\n| --- | --- | --- | --- |\n${rowsMd}`;
          }
          if (ragResult?.localGraphAnswer) {
            return `### ⚡ Local Ground-Truth Summary (${activeCategory.toUpperCase()})\n\n${ragResult.localGraphAnswer}`;
          }
          if (ragResult && (ragResult.retrievedChunks?.length > 0 || ragResult.contextText)) {
            const topSources = (ragResult.sources || []).slice(0, 6).map((s, idx) =>
              `${idx + 1}. **${s.title}** — ${s.preview}`
            ).join('\n');
            return `### ⚡ Local Ground-Truth Summary (${activeCategory.toUpperCase()})\n\n${isQuotaOrRateLimit ? 'API quota limit reached' : 'Live AI response timed out'}; here are the verified matching records directly from your local keyword + concept-cluster database:\n\n${topSources || ragResult.contextText.slice(0, 2500)}`;
          }
          return `⚠️ Live AI response could not complete (${errMsg || 'timeout'}). Please rephrase with a specific formulation, target, or date range.`;
        };

        if (isQuotaOrRateLimit) {
          reply = buildLocalFallbackReply(streamErr.message);
          actualResponderModel = 'Local RAG Fallback';
        } else {
          const withTimeout = (promise, ms) => {
            let tid = null;
            return Promise.race([
              promise,
              new Promise((_, reject) => {
                tid = setTimeout(() => reject(new Error(`Fallback AI request timed out after ${Math.round(ms / 1000)}s`)), ms);
              })
            ]).finally(() => {
              if (tid) clearTimeout(tid);
            });
          };

          const fallbackModelName = /3\.6|3\.8|pro/i.test(activeModelName)
            ? 'gemini-3.5-flash-lite'
            : activeModelName;

          const geminiFallbackCall = async (genAI) => {
            const response = await genAI.models.generateContent({
              model: fallbackModelName,
              contents: sanitizedTurns,
              config: {
                systemInstruction: fullSystemCtx
              }
            });
            return response?.candidates?.[0]?.content?.parts?.[0]?.text
              || (typeof response?.text === 'function' ? response.text() : response?.text)
              || '';
          };

          let fb1 = '';
          let fb1Err = '';
          try {
            fb1 = await withTimeout(_callGeminiApiWithRetries(geminiFallbackCall, getAppState), 8000);
          } catch (geminiErr) {
            fb1Err = geminiErr.message;
            console.warn('[AI Assistant] Non-streaming Gemini fallback failed:', geminiErr.message);
          }

          if (fb1 && String(fb1).trim()) {
            reply = fb1;
            actualResponderModel = (typeof window !== 'undefined' && window._activeApiModelOverride) || fallbackModelName;
          } else {
            let fb2 = '';
            let fb2Err = '';
            try {
              const fallbackPrompt = `${fullSystemCtx}\n\nUser: ${userMsg}`;
              fb2 = await withTimeout(generateTextWithAI(fallbackPrompt, fullSystemCtx), 8000);
            } catch (fallbackErr) {
              fb2Err = fallbackErr.message;
            }
            if (fb2 && String(fb2).trim()) {
              reply = fb2;
              actualResponderModel = 'Fallback Provider';
            } else {
              reply = buildLocalFallbackReply([fb1Err, fb2Err].filter(Boolean).join(' / ') || 'Empty AI response');
              actualResponderModel = 'Local RAG Fallback';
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
      const { cleanContent: extractedContent, suggestions: rawSuggestions } = extractSuggestions(reply);
      let cleanContent = String(extractedContent || '').trim();
      if (!cleanContent) {
        if (ragResult?.localGraphAnswer) {
          cleanContent = `### ⚡ Local Ground-Truth Summary (${activeCategory.toUpperCase()})\n\n${ragResult.localGraphAnswer}`;
        } else if (ragResult?.sources?.length > 0) {
          const topSources = ragResult.sources.slice(0, 5).map((s, idx) => `${idx + 1}. **${s.title}** — ${s.preview}`).join('\n');
          cleanContent = `### ⚡ Verified Database Summary (${activeCategory.toUpperCase()})\n\n${topSources}`;
        } else {
          cleanContent = `⚠️ The AI model returned an empty response. Please try again or rephrase with a formulation, target, or date range.`;
        }
      }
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
      const narrativeOnlyForAudit = cleanContent
        .replace(/```(?:formula|json|artifact(?::\w+)?|chart|doseresponse|launch_trial|anova|spray_window|trial_doctor|trial_timeline_fix|timeline_fix|database_reconciliation|batch_repair|voice_scout)?\s*[\s\S]*?```/gi, '')
        .trim();
      const isDeterministicToolOutput =
        responseProvenance === 'Scientific Tool' ||
        responseProvenance === 'Database Intelligence' ||
        Boolean(executedTool?.result?.success);
      const faithfulness = (!isDeterministicToolOutput && isDatabaseQuery && allVerificationChunks.length > 0 && narrativeOnlyForAudit)
        ? auditResponseFaithfulness(narrativeOnlyForAudit, allVerificationChunks)
        : null;
      const evidenceVerification = (isDatabaseQuery && narrativeOnlyForAudit)
        ? verifyEvidenceBeforeAnswer({
            responseText: narrativeOnlyForAudit,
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
          model: actualResponderModel,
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

      const updatedSessions = newSessions.map(s =>
        s.id === activeSessionId
          ? {
              ...s,
              messages: [
                ...newHistory,
                assistantMessageObj
              ],
              updatedAt: Date.now()
            }
          : s
      );
      updateState({ aiChatSessions: updatedSessions, currentAiChatSessionId: activeSessionId });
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

      const updatedSessions = newSessions.map(s =>
        s.id === activeSessionId
          ? {
              ...s,
              messages: [
                ...newHistory,
                {
                  role: 'assistant',
                  content: `⚠️ ${err.message}`,
                  meta: { duration, timestamp: new Date().toLocaleTimeString() }
                }
              ],
              updatedAt: Date.now()
            }
          : s
      );
      updateState({ aiChatSessions: updatedSessions, currentAiChatSessionId: activeSessionId });
    } finally {
      setIsLoading(false);
      setStreamingMessage('');
      setElapsedSeconds(0);
      setThinkingPhase(0);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  };
  useEffect(() => {
    sendMessageRef.current = sendMessage;
  });

  // Handle prefilled prompt passed via route state (e.g. from Formulations tab or Linked Trials modal)
  useEffect(() => {
    if (location.state?.prefilledPrompt && !isLoading) {
      const prompt = location.state.prefilledPrompt;
      const autoSend = location.state.autoSend !== false;
      const timer = setTimeout(() => {
        setActiveTab('chat');
        navigate(location.pathname, { replace: true, state: {} });
        if (autoSend) {
          sendMessageRef.current?.(prompt);
        } else {
          setInput(prompt);
          setTimeout(() => inputRef.current?.focus(), 80);
        }
      }, 0);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [location.state, isLoading, navigate, location.pathname]);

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
      // Slimmed local backup to avoid 5MB localStorage quota pressure
      safeStorage.setJson('aiChatSessions', remaining.slice(0, 30).map(s => ({
        ...s,
        messages: (Array.isArray(s.messages) ? s.messages.slice(-40) : []).map(m => (
          m && typeof m === 'object' ? { ...m, artifact: undefined, pendingDataFix: undefined } : m
        )),
      })));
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
      safeStorage.setJson('aiChatSessions', remainingSessions.slice(0, 30).map(s => ({
        ...s,
        messages: (Array.isArray(s.messages) ? s.messages.slice(-40) : []).map(m => (
          m && typeof m === 'object' ? { ...m, artifact: undefined, pendingDataFix: undefined } : m
        )),
      })));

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
  const hasKey = (
    (state.settings?.apiKeys || []).length > 0 ||
    !!state.settings?.geminiApiKey ||
    (state.settings?.geminiApiKeys || []).length > 0 ||
    getAPIKeys('gemini').length > 0 ||
    getAPIKeys('groq').length > 0 ||
    getAPIKeys('mistral').length > 0
  );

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
                            <span>{getCategoryAiLabels(activeCategory).checkWindowBtn}</span>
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
                                        const fixRes = await handleApplyDataFix(msg.pendingDataFix.type === 'batch_all' ? msg.pendingDataFix : msg.pendingDataFix.repairedTrialPayload);
                                        if (fixRes && fixRes.success === false) return;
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
                              {(() => {
                                const ev = msg.meta?.evidenceVerification;
                                const validIssues = (ev?.issues || []).filter(
                                  iss => iss && typeof iss.message === 'string' && iss.message.trim().length > 0
                                );
                                if (!ev || ev.verified || validIssues.length === 0) return null;
                                return (
                                  <div className="mt-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1 not-prose">
                                    <div className="font-bold">⚠️ Evidence Verification Alert:</div>
                                    {validIssues.slice(0, 3).map((iss, idx) => (
                                      <div key={idx} className="text-[11px]">• {iss.message}</div>
                                    ))}
                                  </div>
                                );
                              })()}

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
                                    const catTrials = (state.trials || []).filter(t => (t.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase());
                                    const foundTrial = catTrials.find(t => {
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
                              sendMessage(getCategoryAiLabels(activeCategory).curvePrompt);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <Activity className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">{getCategoryAiLabels(activeCategory).curveTitle}</span>
                              <span className="block text-[10px] text-[#64748B] truncate">{getCategoryAiLabels(activeCategory).curveSub}</span>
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
                              sendMessage(getCategoryAiLabels(activeCategory).synergyPrompt);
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
                              sendMessage(`Check live application weather window and Delta-T conditions for our field trial location today and tomorrow. What are the optimal application hours with minimal drift and evaporation risk?`);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#F1F5F9] text-left transition flex items-center gap-2 cursor-pointer"
                          >
                            <CloudSun className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-[#0F172A]">{getCategoryAiLabels(activeCategory).windowTitle}</span>
                              <span className="block text-[10px] text-[#64748B] truncate">Delta-T & weather safety</span>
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

                      <div className="flex items-center gap-2 shrink-0">
                        {isLoading && generationStage ? (
                          <span className="hidden xl:inline whitespace-nowrap text-[11px] text-emerald-700 font-medium animate-pulse">
                            {generationStage} ({elapsedSeconds}s)
                          </span>
                        ) : (
                          <span className="hidden 2xl:inline whitespace-nowrap text-[11px] text-[#64748B]">
                            Enter to send • Shift+Enter for new line
                          </span>
                        )}
                        {isLoading ? (
                          <button
                            type="button"
                            onClick={handleStopGenerating}
                            className="shrink-0 whitespace-nowrap px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                            title="Stop generating response"
                          >
                            <Square className="w-3 h-3 fill-current" />
                            <span>Stop</span>
                          </button>
                        ) : (
                          <button
                            type="submit"
                            disabled={!input.trim()}
                            className="shrink-0 whitespace-nowrap px-3.5 py-1.5 rounded-lg bg-[#059669] hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs flex items-center gap-1.5 transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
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
            <Suspense fallback={null}>
              <AiOutcomeLabView
                config={config}
                categoryFormulations={categoryFormulations}
                simFormId={simFormId}
                setSimFormId={setSimFormId}
                simCustomForm={simCustomForm}
                setSimCustomForm={setSimCustomForm}
                simTarget={simTarget}
                setSimTarget={setSimTarget}
                uniqueTargets={uniqueTargets}
                simDosage={simDosage}
                setSimDosage={setSimDosage}
                simCrop={simCrop}
                setSimCrop={setSimCrop}
                simTemp={simTemp}
                setSimTemp={setSimTemp}
                simRain={simRain}
                setSimRain={setSimRain}
                isSimulating={isSimulating}
                handleRunSimulation={handleRunSimulation}
                simResult={simResult}
                sendMessage={sendMessage}
                setActiveTab={setActiveTab}
                navigate={navigate}
              />
            </Suspense>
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
