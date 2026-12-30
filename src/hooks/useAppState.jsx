import { createContext, useContext, useReducer, useEffect, useCallback, useRef, useState, useMemo } from 'react';
import { initFirebase } from '../services/firebase.js';
import { saveOfflineData, loadOfflineData, saveOfflinePhoto, loadOfflinePhoto, saveSyncQueueOffline, upsertSyncQueueItemsOffline, loadSyncQueueOffline, sanitizePersistentSyncQueue, rehydratePersistentSyncQueue, stripQueueForLocalStorage } from '../services/offlineStorage.js';
import { DEFAULT_GEMINI_MODEL } from '../utils/aiConstants.js';
import { logger } from '../utils/logger.js';
import { registerAppStateBridge } from '../services/appStateBridge.js';
import safeStorage from '../utils/safeStorage.js';

function safeJsonParse(val, fallback = []) {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try { return JSON.parse(val); } catch { return fallback; }
}

const initialState = {
  auth: {
    user: null,
    token: null
  },
  currentPage: 'dashboard',
  ingredients: [],
  formulations: [],
  trials: [],
  organisations: [],
  projects: [],
  blocks: [],
  selectedTrials: [],
  photoQueue: [],
  croppedPhotosData: [],
  photoDeletionRequested: false,
  currentTrialIdForCamera: null,
  highlightTrialId: null,
  cameraMode: 'general',
  aiChatHistory: [],
  aiChatSessions: [],
  currentAiChatSessionId: null,
  aiAttachedImage: { fileData: null, mimeType: null },
  settings: {
    apiKeys: [],
    currentApiKeyIndex: 0,
    selectedModel: DEFAULT_GEMINI_MODEL,
    scriptUrl: '',
    sheetId: '',
    folderId: '',
    autoAnalyzePhotos: true,
    backgroundAutoUpdate: true,
    openWeatherMapKey: '',
    agAnalyticsKey: '',
    qrCodeFields: { FormulationName: true, InvestigatorName: true, Date: true, Dosage: true, Location: false, Result: false, WeedSpecies: false, Weather: false },
    qrOnlineFields: { showFormulationName: true, showInvestigator: true, showDate: true, showLocation: true, showDosage: true, showWeedSpecies: true, showResult: true, showReplication: false, showWeather: true, showIngredients: false, showObservations: false, showAISummary: false, showConclusion: true, showPhotos: true },
    // ── Firebase ────────────────────────────────────────────────────────────
    firebaseEnabled: false,
    firebaseConfig: {
      apiKey: '',
      authDomain: '',
      projectId: '',
      storageBucket: '',
      messagingSenderId: '',
      appId: '',
    },
    // ── Google Sheet mirror (Plan B) ─────────────────────────────────────────
    sheetMirrorEnabled: false,
  },
  charts: {},
  efficacyDataForModal: [],
  bulkAnalysisState: {
    isRunning: false,
    isPaused: false,
    lastProcessedIndex: -1,
    trialsToProcess: [],
    totalToProcess: 0
  },
  backgroundQueue: new Map(),
  syncQueue: [],
  aiQueue: [],
  isAiQueueRunning: false,
  filterState: {
    search: '',
    formulationText: '',
    formulation: '',
    startDate: '',
    endDate: '',
    sortBy: 'date'
  },
  userAdminFilters: {
    search: '',
    role: 'all',
    status: 'all',
    sortBy: 'updated-desc'
  },
  userAdminTestResults: {},
  pendingUserBackupImportUserId: null,
  users: [],
  hasLoadedInitialData: false,
  activeCategory: 'herbicide', // Current trial category
};

// ================================================================
// SPLIT CONTEXTS - Each context only re-renders when its value changes
// ================================================================

// Core context for dispatch, updateState, getAppState (rarely changes)
const AppCoreContext = createContext();

// Data contexts - each only re-renders when specific data changes
const AuthContext = createContext();
const TrialsContext = createContext();
const ProjectsContext = createContext();
const FormulationsContext = createContext();
const IngredientsContext = createContext();
const BlocksContext = createContext();
const SettingsContext = createContext();
const SyncQueueContext = createContext();
const FilterStateContext = createContext();
const CategoryContext = createContext();
const PageContext = createContext();
const LoadedContext = createContext();
const AIChatContext = createContext();
const OrganisationsContext = createContext();
const UsersContext = createContext();

function safeLocalStorageSet(key, value) {
  const stringVal = typeof value === 'string' ? value : JSON.stringify(value);
  const ok = safeStorage.setItem(key, stringVal);
  if (!ok) {
    console.warn(`[Storage] Failed to persist ${key} to localStorage (quota exceeded or restricted).`);
  }
}

function appReducer(state, action) {
  switch (action.type) {
    case 'SET_STATE': {
      const nextState = { ...state, ...action.payload };
      if (action.payload && Object.prototype.hasOwnProperty.call(action.payload, 'syncQueue') && Array.isArray(action.payload.syncQueue)) {
        const persisted = sanitizePersistentSyncQueue(action.payload.syncQueue);
        saveSyncQueueOffline(persisted);
        safeLocalStorageSet('syncQueue', stripQueueForLocalStorage(persisted));
      }
      return nextState;
    }
    case 'UPDATE_SETTINGS': {
      const newSettings = { ...state.settings, ...action.payload };
      safeLocalStorageSet('appSettings', newSettings);
      return { ...state, settings: newSettings };
    }
    case 'RESET_SETTINGS': {
      safeStorage.removeItem('appSettings');
      safeStorage.removeItem('appAuth');
      const emptySettings = {
        scriptUrl: '',
        sheetId: '',
        folderId: '',
        firebaseEnabled: false,
        firebaseConfig: {
          apiKey: '',
          authDomain: '',
          projectId: '',
          storageBucket: '',
          messagingSenderId: '',
          appId: '',
        },
        sheetMirrorEnabled: false,
      };
      return {
        ...state,
        settings: emptySettings,
        auth: { user: null, token: null },
        hasLoadedInitialData: false
      };
    }
    case 'SET_AUTH': {
      const todayKey = new Date().toLocaleDateString('en-CA');
      const authState = { ...state.auth, ...action.payload, authDate: todayKey };
      delete authState.password;
      delete authState.Password;
      if (authState.user && typeof authState.user === 'object') {
        authState.user = { ...authState.user };
        delete authState.user.password;
        delete authState.user.Password;
      }
      safeLocalStorageSet('appAuth', authState);
      return { ...state, auth: authState };
    }
    case 'LOGOUT':
      try {
        sessionStorage.removeItem('appAuth');
      } catch {
        // Ignore sessionStorage restrictions
      }
      safeStorage.removeItem('appAuth');
      return { ...state, auth: { user: null, token: null }, hasLoadedInitialData: false };
    case 'SET_CATEGORY': {
      safeLocalStorageSet('activeCategory', action.payload);
      return { ...state, activeCategory: action.payload };
    }
    case 'SET_SYNC_QUEUE': {
      const persisted = sanitizePersistentSyncQueue(action.payload);
      saveSyncQueueOffline(persisted);
      safeLocalStorageSet('syncQueue', stripQueueForLocalStorage(persisted));
      return { ...state, syncQueue: Array.isArray(action.payload) ? action.payload : [] };
    }
    case 'ADD_SYNC_ITEM': {
      const item = action.payload;
      if (!item) return state;
      const itemId = String(item.id ?? item.ID ?? '');
      const alreadyExists = itemId && state.syncQueue.some(q => String(q?.id ?? q?.ID ?? '') === itemId);
      const newQueue = alreadyExists
        ? state.syncQueue.map(q => (String(q?.id ?? q?.ID ?? '') === itemId ? item : q))
        : [...state.syncQueue, item];
      const persisted = sanitizePersistentSyncQueue(newQueue);
      upsertSyncQueueItemsOffline(item);
      safeLocalStorageSet('syncQueue', stripQueueForLocalStorage(persisted));
      return { ...state, syncQueue: newQueue };
    }
    case 'ADD_SYNC_ITEMS': {
      const incoming = Array.isArray(action.payload) ? action.payload.filter(Boolean) : [];
      if (incoming.length === 0) return state;
      const byId = new Map();
      state.syncQueue.forEach(q => {
        const key = String(q?.id ?? q?.ID ?? '');
        if (key) byId.set(key, q);
      });
      incoming.forEach(it => {
        const key = String(it?.id ?? it?.ID ?? '');
        if (key) byId.set(key, it);
      });
      const newQueue = Array.from(byId.values());
      const persisted = sanitizePersistentSyncQueue(newQueue);
      upsertSyncQueueItemsOffline(incoming);
      safeLocalStorageSet('syncQueue', stripQueueForLocalStorage(persisted));
      return { ...state, syncQueue: newQueue };
    }
    case 'REMOVE_SYNC_ITEM': {
      const idsToRemove = new Set(
        (Array.isArray(action.payload) ? action.payload : [action.payload])
          .filter(Boolean)
          .map(String)
      );
      if (idsToRemove.size === 0) return state;
      const newQueue = state.syncQueue.filter(q => !idsToRemove.has(String(q?.id ?? q?.ID ?? '')));
      const persisted = sanitizePersistentSyncQueue(newQueue);
      saveSyncQueueOffline(persisted);
      safeLocalStorageSet('syncQueue', stripQueueForLocalStorage(persisted));
      return { ...state, syncQueue: newQueue };
    }
    default:
      return state;
  }
}

// Helper component that re-renders only when specific state slices change
function StateProvider({ children, state }) {
  // Memoize each context value - only creates new object when that specific slice changes
  const coreValue = useMemo(() => ({
    dispatch: state._dispatch,
    updateState: state._updateState,
    updateSettings: state._updateSettings,
    getAppState: state._getAppState
  }), [state._dispatch, state._updateState, state._updateSettings, state._getAppState]);

  const authValue = useMemo(() => state.auth, [state.auth]);
  const trialsValue = useMemo(() => state.trials, [state.trials]);
  const projectsValue = useMemo(() => state.projects, [state.projects]);
  const formulationsValue = useMemo(() => state.formulations, [state.formulations]);
  const ingredientsValue = useMemo(() => state.ingredients, [state.ingredients]);
  const blocksValue = useMemo(() => state.blocks, [state.blocks]);
  const settingsValue = useMemo(() => state.settings, [state.settings]);
  const syncQueueValue = useMemo(() => state.syncQueue, [state.syncQueue]);
  const filterStateValue = useMemo(() => state.filterState, [state.filterState]);
  const categoryValue = useMemo(() => state.activeCategory, [state.activeCategory]);
  const pageValue = useMemo(() => state.currentPage, [state.currentPage]);
  const loadedValue = useMemo(() => state.hasLoadedInitialData, [state.hasLoadedInitialData]);
  const aiChatValue = useMemo(() => ({
    sessions: state.aiChatSessions || [],
    currentSessionId: state.currentAiChatSessionId ?? null
  }), [state.aiChatSessions, state.currentAiChatSessionId]);
  const organisationsValue = useMemo(() => state.organisations || [], [state.organisations]);
  const usersValue = useMemo(() => state.users || [], [state.users]);

  return (
    <AppCoreContext.Provider value={coreValue}>
      <AIChatContext.Provider value={aiChatValue}>
        <AuthContext.Provider value={authValue}>
          <TrialsContext.Provider value={trialsValue}>
            <ProjectsContext.Provider value={projectsValue}>
              <FormulationsContext.Provider value={formulationsValue}>
                <IngredientsContext.Provider value={ingredientsValue}>
                  <BlocksContext.Provider value={blocksValue}>
                    <OrganisationsContext.Provider value={organisationsValue}>
                      <UsersContext.Provider value={usersValue}>
                        <SettingsContext.Provider value={settingsValue}>
                          <SyncQueueContext.Provider value={syncQueueValue}>
                            <FilterStateContext.Provider value={filterStateValue}>
                              <CategoryContext.Provider value={categoryValue}>
                                <PageContext.Provider value={pageValue}>
                                  <LoadedContext.Provider value={loadedValue}>
                                    {children}
                                  </LoadedContext.Provider>
                                </PageContext.Provider>
                              </CategoryContext.Provider>
                            </FilterStateContext.Provider>
                          </SyncQueueContext.Provider>
                        </SettingsContext.Provider>
                      </UsersContext.Provider>
                    </OrganisationsContext.Provider>
                  </BlocksContext.Provider>
                </IngredientsContext.Provider>
              </FormulationsContext.Provider>
            </ProjectsContext.Provider>
          </TrialsContext.Provider>
        </AuthContext.Provider>
      </AIChatContext.Provider>
    </AppCoreContext.Provider>
  );
}

// Custom hooks for each context slice - components can import only what they need
export function useAIChat() {
  const context = useContext(AIChatContext);
  if (context === undefined) {
    throw new Error('useAIChat must be used within AppStateProvider');
  }
  return context;
}
export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within AppStateProvider');
  }
  return context;
}

export function useTrials() {
  const context = useContext(TrialsContext);
  if (context === undefined) {
    throw new Error('useTrials must be used within AppStateProvider');
  }
  return context;
}

export function useProjects() {
  const context = useContext(ProjectsContext);
  if (context === undefined) {
    throw new Error('useProjects must be used within AppStateProvider');
  }
  return context;
}

export function useFormulations() {
  const context = useContext(FormulationsContext);
  if (context === undefined) {
    throw new Error('useFormulations must be used within AppStateProvider');
  }
  return context;
}

export function useIngredients() {
  const context = useContext(IngredientsContext);
  if (context === undefined) {
    throw new Error('useIngredients must be used within AppStateProvider');
  }
  return context;
}

export function useBlocks() {
  const context = useContext(BlocksContext);
  if (context === undefined) {
    throw new Error('useBlocks must be used within AppStateProvider');
  }
  return context;
}

export function useSettings() {
  const context = useContext(SettingsContext);
  if (context === undefined) {
    throw new Error('useSettings must be used within AppStateProvider');
  }
  return context;
}

export function useOrganisations() {
  const context = useContext(OrganisationsContext);
  if (context === undefined) {
    throw new Error('useOrganisations must be used within AppStateProvider');
  }
  return context;
}

export function useUsers() {
  const context = useContext(UsersContext);
  if (context === undefined) {
    throw new Error('useUsers must be used within AppStateProvider');
  }
  return context;
}

export function useSyncQueue({ optional = false } = {}) {
  const context = useContext(SyncQueueContext);
  if (context === undefined) {
    if (optional) return [];
    throw new Error('useSyncQueue must be used within AppStateProvider');
  }
  return context;
}

export function useFilterState() {
  const context = useContext(FilterStateContext);
  if (context === undefined) {
    throw new Error('useFilterState must be used within AppStateProvider');
  }
  return context;
}

export function useActiveCategory() {
  const context = useContext(CategoryContext);
  if (context === undefined) {
    throw new Error('useActiveCategory must be used within AppStateProvider');
  }
  return context;
}

export function useCurrentPage() {
  const context = useContext(PageContext);
  if (context === undefined) {
    throw new Error('useCurrentPage must be used within AppStateProvider');
  }
  return context;
}

export function useHasLoadedInitialData() {
  const context = useContext(LoadedContext);
  if (context === undefined) {
    throw new Error('useHasLoadedInitialData must be used within AppStateProvider');
  }
  return context;
}

// Core app methods (dispatch, etc)
export function useAppCore({ optional = false } = {}) {
  const context = useContext(AppCoreContext);
  if (context === undefined) {
    if (optional) return null;
    throw new Error('useAppCore must be used within AppStateProvider');
  }
  return context;
}

// Stable action methods (never triggers re-renders on data or UI state changes)
export function useAppActions({ optional = false } = {}) {
  return useAppCore({ optional });
}

// High-frequency UI / filter / navigation / sync status state (isolated from heavy domain datasets)
export function useAppUI() {
  const filterState = useContext(FilterStateContext);
  const activeCategory = useContext(CategoryContext);
  const currentPage = useContext(PageContext);
  const hasLoadedInitialData = useContext(LoadedContext);
  const syncQueue = useContext(SyncQueueContext);
  const aiChat = useContext(AIChatContext);
  const core = useContext(AppCoreContext);

  if (core === undefined) {
    throw new Error('useAppUI must be used within AppStateProvider');
  }

  return useMemo(() => ({
    filterState,
    activeCategory,
    currentPage,
    hasLoadedInitialData,
    syncQueue,
    aiChatSessions: aiChat ? aiChat.sessions : [],
    currentAiChatSessionId: aiChat ? aiChat.currentSessionId : null,
  }), [filterState, activeCategory, currentPage, hasLoadedInitialData, syncQueue, aiChat]);
}

// Core domain datasets (isolated from high-frequency UI/filter state)
export function useAppData() {
  const auth = useContext(AuthContext);
  const trials = useContext(TrialsContext);
  const projects = useContext(ProjectsContext);
  const formulations = useContext(FormulationsContext);
  const ingredients = useContext(IngredientsContext);
  const blocks = useContext(BlocksContext);
  const settings = useContext(SettingsContext);
  const core = useContext(AppCoreContext);

  if (core === undefined) {
    throw new Error('useAppData must be used within AppStateProvider');
  }

  return useMemo(() => ({
    auth,
    trials,
    projects,
    formulations,
    ingredients,
    blocks,
    settings,
  }), [auth, trials, projects, formulations, ingredients, blocks, settings]);
}

// Legacy hook - provides full state and methods (for backward compatibility)
// NOTE: Components using this will re-render on ANY state change
// Prefer using individual hooks above for better performance
export function useAppState() {
  const core = useContext(AppCoreContext);
  const auth = useContext(AuthContext);
  const trials = useContext(TrialsContext);
  const projects = useContext(ProjectsContext);
  const formulations = useContext(FormulationsContext);
  const ingredients = useContext(IngredientsContext);
  const blocks = useContext(BlocksContext);
  const settings = useContext(SettingsContext);
  const syncQueue = useContext(SyncQueueContext);
  const filterState = useContext(FilterStateContext);
  const activeCategory = useContext(CategoryContext);
  const currentPage = useContext(PageContext);
  const hasLoadedInitialData = useContext(LoadedContext);
  const aiChat = useContext(AIChatContext);

  if (core === undefined) {
    throw new Error('useAppState must be used within an AppStateProvider');
  }

  // Get full state ref to fill in remaining less-frequently changing fields
  const fullState = core.getAppState ? core.getAppState() : {};

  return {
    state: {
      ...fullState,
      auth,
      trials,
      projects,
      formulations,
      ingredients,
      blocks,
      settings,
      syncQueue,
      filterState,
      activeCategory,
      currentPage,
      hasLoadedInitialData,
      aiChatSessions: aiChat ? aiChat.sessions : (fullState.aiChatSessions || []),
      currentAiChatSessionId: aiChat ? aiChat.currentSessionId : (fullState.currentAiChatSessionId ?? null)
    },
    ...core
  };
}

export function AppStateProvider({ children }) {
  const [state, dispatch] = useReducer(appReducer, initialState);
  const [isHydrated, setIsHydrated] = useState(false);
  const stateRef = useRef(state);
  // Keep stateRef synchronously in sync during render so child useEffects calling getAppState()
  // immediately after SET_CATEGORY or SET_STATE always see the updated activeCategory/state.
  stateRef.current = state;

  // Wrap dispatch to include in state for providers
  const wrappedDispatch = useCallback((action) => {
    dispatch(action);
  }, []);

  const wrappedUpdateState = useCallback((payload) => {
    dispatch({ type: 'SET_STATE', payload });
  }, []);

  const wrappedUpdateSettings = useCallback((payload) => {
    dispatch({ type: 'UPDATE_SETTINGS', payload });
  }, []);

  const wrappedGetAppState = useCallback(() => stateRef.current, []);

  // Pre-process state for providers
  const processedState = useMemo(() => ({
    _dispatch: wrappedDispatch,
    _updateState: wrappedUpdateState,
    _updateSettings: wrappedUpdateSettings,
    _getAppState: wrappedGetAppState,
    auth: state.auth,
    trials: state.trials,
    projects: state.projects,
    formulations: state.formulations,
    ingredients: state.ingredients,
    blocks: state.blocks,
    organisations: state.organisations,
    users: state.users,
    settings: state.settings,
    syncQueue: state.syncQueue,
    filterState: state.filterState,
    activeCategory: state.activeCategory,
    currentPage: state.currentPage,
    hasLoadedInitialData: state.hasLoadedInitialData,
    aiChatSessions: state.aiChatSessions,
    currentAiChatSessionId: state.currentAiChatSessionId
  }), [wrappedDispatch, wrappedUpdateState, wrappedUpdateSettings, wrappedGetAppState, 
      state.auth, state.trials, state.projects, state.formulations, state.ingredients, 
      state.blocks, state.organisations, state.users, state.settings, state.syncQueue, state.filterState, 
      state.activeCategory, state.currentPage, state.hasLoadedInitialData,
      state.aiChatSessions, state.currentAiChatSessionId]);

  useEffect(() => {
    try {
      const parsed = safeStorage.getJson('appSettings', null);
      if (parsed) {
        // One-time migration: move saved defaults / overloaded gemini-3.6-flash to gemini-3.5-flash-lite
        if (!parsed.modelDefaultMigratedTo35FlashLite) {
          const nextSettings = {
            ...parsed,
            selectedModel: (!parsed.selectedModel || parsed.selectedModel === 'gemini-3.6-flash') ? DEFAULT_GEMINI_MODEL : parsed.selectedModel,
            apiModel: (!parsed.apiModel || parsed.apiModel === 'gemini-3.6-flash') ? DEFAULT_GEMINI_MODEL : parsed.apiModel,
            modelDefaultMigratedTo35FlashLite: true,
          };
          safeStorage.setJson('appSettings', nextSettings);
          dispatch({ type: 'SET_STATE', payload: { settings: nextSettings } });
        } else {
          dispatch({ type: 'SET_STATE', payload: { settings: parsed } });
        }
        // Auto-initialize Firebase if config is saved and enabled
        if (parsed.firebaseEnabled && parsed.firebaseConfig?.apiKey && parsed.firebaseConfig?.projectId) {
          try {
            initFirebase(parsed.firebaseConfig);
            logger.log('[Firebase] Auto-initialized from saved settings.');
          } catch (fbErr) {
            console.error('[Firebase] Auto-init failed:', fbErr.message);
          }
        }
      } else {
        // NO LOCAL SETTINGS: Auto-initialize using environment variables if present
        const envApiKey = import.meta.env.VITE_FIREBASE_API_KEY;
        const envProjectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
        if (envApiKey && envProjectId) {
          const defaultSettings = {
            ...initialState.settings,
            firebaseEnabled: true,
            firebaseConfig: {
              apiKey: envApiKey,
              authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || `${envProjectId}.firebaseapp.com`,
              projectId: envProjectId,
              storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || `${envProjectId}.appspot.com`,
              messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
              appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
            },
            folderId: '14UTh_QWhCRoaQ0JvfKeg7LZvOGZRF_rT',
            sheetMirrorEnabled: true
          };
          safeStorage.setJson('appSettings', defaultSettings);
          dispatch({ type: 'SET_STATE', payload: { settings: defaultSettings } });
          try {
            initFirebase(defaultSettings.firebaseConfig);
            logger.log('[Firebase] Auto-initialized from Environment Variables.');
          } catch (fbErr) {
            console.error('[Firebase] Auto-init from Env failed:', fbErr.message);
          }
        }
      }

      loadSyncQueueOffline().then(savedSyncQueue => {
        const rawLS = safeStorage.getJson('syncQueue', null);
        // Never let a stripped localStorage metadata mirror overwrite full IndexedDB photo blobs.
        const hasIdb = Array.isArray(savedSyncQueue) && savedSyncQueue.length > 0;
        const sourceQueue = hasIdb
          ? savedSyncQueue
          : (Array.isArray(rawLS) ? rawLS : []);
        const cleanedQueue = rehydratePersistentSyncQueue(sourceQueue);
        if (hasIdb && cleanedQueue.length !== sourceQueue.length) {
          saveSyncQueueOffline(cleanedQueue);
        }
        safeLocalStorageSet('syncQueue', stripQueueForLocalStorage(cleanedQueue));
        if (cleanedQueue.length > 0) {
          dispatch({ type: 'SET_STATE', payload: { syncQueue: cleanedQueue } });
        }
      }).catch(err => console.error('Failed to load sync queue from IndexedDB:', err));

      // Daily auth lock: stays unlocked for the current calendar day, requires Password or Fingerprint/Face on a new day
      const todayKey = new Date().toLocaleDateString('en-CA');
      const parsedAuth = safeStorage.getJson('appAuth', null);
      if (parsedAuth && parsedAuth.authDate === todayKey) {
        dispatch({ type: 'SET_STATE', payload: { auth: parsedAuth } });
      } else if (safeStorage.getItem('appAuth')) {
        safeStorage.removeItem('appAuth');
      }

      const savedCategory = safeStorage.getItem('activeCategory');
      if (savedCategory) {
        dispatch({ type: 'SET_STATE', payload: { activeCategory: savedCategory } });
      }

      // Load cached datasets from IndexedDB
      Promise.all([
        loadOfflineData('trials'),
        loadOfflineData('projects'),
        loadOfflineData('formulations'),
        loadOfflineData('ingredients'),
        loadOfflineData('blocks')
      ]).then(async ([trials, projects, formulations, ingredients, blocks]) => {
        const payload = {};
        if (trials?.length) {
          // Rehydrate trials with cached photos
          const rehydratedTrials = await Promise.all(trials.map(async t => {
            if (t.PhotoURLs) {
              const photos = safeJsonParse(t.PhotoURLs, []);
              const rehydratedPhotos = await Promise.all(photos.map(async (p) => {
                const src = typeof p === 'string' ? p : (p.fileData || p.url || p.src);
                if (src && src.startsWith('local-photo-id:')) {
                  const photoKey = src.substring('local-photo-id:'.length);
                  const cachedBase64 = await loadOfflinePhoto(photoKey);
                  if (cachedBase64) {
                    if (typeof p === 'string') return cachedBase64;
                    if (p.fileData) return { ...p, fileData: cachedBase64 };
                    if (p.url) return { ...p, url: cachedBase64 };
                    return { ...p, src: cachedBase64 };
                  }
                }
                return p;
              }));
              return { ...t, PhotoURLs: JSON.stringify(rehydratedPhotos) };
            }
            return t;
          }));
          payload.trials = rehydratedTrials;
        }
        if (projects?.length) payload.projects = projects;
        if (formulations?.length) payload.formulations = formulations;
        if (ingredients?.length) payload.ingredients = ingredients;
        if (blocks?.length) payload.blocks = blocks;
        if (Object.keys(payload).length > 0) {
          dispatch({ type: 'SET_STATE', payload });
        }
        setIsHydrated(true);
      }).catch(err => {
        console.warn('Offline cache load failed:', err);
        setIsHydrated(true);
      });
    } catch (e) {
      console.error('Failed to parse local storage data', e);
    }
  }, []);

  // Cache saved offline photo signatures & last persisted trials reference so multi-photo saves
  // and rapid state edits don't rewrite every unchanged base64 photo to IndexedDB on every render.
  const savedPhotoSigsRef = useRef(new Map());
  const offlineTrialsTimerRef = useRef(null);

  // Auto-persist datasets to IndexedDB when they change in state (debounced + incremental)
  useEffect(() => {
    if (!isHydrated) return;
    if (!state.trials) return;

    if (offlineTrialsTimerRef.current) {
      clearTimeout(offlineTrialsTimerRef.current);
    }

    const trialsSnapshot = state.trials;
    offlineTrialsTimerRef.current = setTimeout(() => {
      offlineTrialsTimerRef.current = null;
      const processAndSaveTrialsOffline = async () => {
        const sigCache = savedPhotoSigsRef.current;
        const cleanTrials = await Promise.all(trialsSnapshot.map(async t => {
          if (!t.PhotoURLs) return t;
          // Fast skip when PhotoURLs has no embedded base64 images
          if (typeof t.PhotoURLs === 'string' && !t.PhotoURLs.includes('data:image/')) {
            return t;
          }
          const photos = safeJsonParse(t.PhotoURLs, []);
          let changed = false;
          const processedPhotos = await Promise.all(photos.map(async (p, idx) => {
            const src = typeof p === 'string' ? p : (p.fileData || p.url || p.src);
            if (src && src.startsWith('data:image/')) {
              // Use immutable photo identity when available so deleting/reordering never overwrites another photo
              const stableId = typeof p === 'object' ? (p.tempId || p.id || p.fileName) : null;
              const photoKey = stableId ? `${t.ID}_${String(stableId).replace(/[^a-zA-Z0-9_-]/g, '_')}` : `${t.ID}_${idx}_${src.length}`;
              const sig = `${src.length}:${src.slice(0, 64)}:${src.slice(-32)}`;
              if (sigCache.get(photoKey) !== sig) {
                const ok = await saveOfflinePhoto(photoKey, src);
                if (ok) sigCache.set(photoKey, sig);
              }
              changed = true;
              const refString = `local-photo-id:${photoKey}`;
              if (typeof p === 'string') return refString;
              if (p.fileData) return { ...p, fileData: refString };
              if (p.url) return { ...p, url: refString };
              return { ...p, src: refString };
            }
            return p;
          }));
          return changed ? { ...t, PhotoURLs: JSON.stringify(processedPhotos) } : t;
        }));
        await saveOfflineData('trials', cleanTrials);
      };
      processAndSaveTrialsOffline().catch(err => console.error('Failed to save trials offline:', err));
    }, 1200);

    return () => {
      if (offlineTrialsTimerRef.current) {
        clearTimeout(offlineTrialsTimerRef.current);
        offlineTrialsTimerRef.current = null;
      }
    };
  }, [isHydrated, state.trials]);

  useEffect(() => {
    if (!isHydrated) return;
    saveOfflineData('projects', state.projects || []);
  }, [isHydrated, state.projects]);

  useEffect(() => {
    if (!isHydrated) return;
    saveOfflineData('formulations', state.formulations || []);
  }, [isHydrated, state.formulations]);

  useEffect(() => {
    if (!isHydrated) return;
    saveOfflineData('ingredients', state.ingredients || []);
  }, [isHydrated, state.ingredients]);

  useEffect(() => {
    if (!isHydrated) return;
    saveOfflineData('blocks', state.blocks || []);
  }, [isHydrated, state.blocks]);

  // Persist settings and auth to Dexie settings store for Service Worker background access
  useEffect(() => {
    if (!isHydrated) return;
    import('../services/dexieDB.js').then(({ db }) => {
      db.settings.put({
        ID: 'appSettings',
        settings: state.settings || {},
        auth: state.auth || {}
      }).catch(err => console.error('[useAppState] Failed to save settings to Dexie:', err));
    }).catch(err => console.error('[useAppState] Failed to import Dexie:', err));
  }, [isHydrated, state.settings, state.auth]);

  // Fetch user settings and API keys from Firebase when authenticated (handles new devices/browsers seamlessly)
  useEffect(() => {
    const uid = state.auth?.uid || state.auth?.user?.uid || state.auth?.user?.ID;
    if (uid && state.auth?.authProvider === 'firebase') {
      let active = true;
      (async () => {
        try {
          const { fbGetUserSettings } = await import('../services/firebaseDB.js');
          const fbSettings = await fbGetUserSettings(uid);
          if (fbSettings && active) {
            const savedSettings = safeStorage.getJson('appSettings', null);
            
            dispatch({ 
              type: 'UPDATE_SETTINGS', 
              payload: {
                ...fbSettings,
                firebaseEnabled: true,
                firebaseConfig: state.auth?.firebaseConfig || savedSettings?.firebaseConfig || state.settings?.firebaseConfig
              } 
            });
            logger.log('[Firestore] User settings synchronized successfully.');
          }
        } catch (err) {
          console.warn('[Firestore] Failed to synchronize settings:', err.message);
        }
      })();
      return () => { active = false; };
    }
  }, [state.auth?.uid, state.auth?.authProvider]);

  useEffect(() => {
    return registerAppStateBridge({
      getAppState: wrappedGetAppState,
      updateState: wrappedUpdateState,
    });
  }, [wrappedGetAppState, wrappedUpdateState]);

  return (
    <StateProvider state={processedState}>
      {children}
    </StateProvider>
  );
}