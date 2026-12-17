import React, { useState, useRef, useEffect, useMemo } from "react";
import TopBar from "../components/TopBar.jsx";
import { useSettings, useAuth as useAuthSlice, useAppActions } from "../hooks/useAppState.jsx";
import { useConfirm } from "../components/ConfirmDialogProvider.jsx";
import { useAuth } from "../hooks/useAuth.js";
import { fetchWithTimeout } from "../utils/fetchWithTimeout.js";
import { initFirebase, isFirebaseReady, getFirebaseDB } from "../services/firebase.js";
import {
  getDBStats,
  clearAllStores,
  getOfflineStorageStats,
  cleanupOldPhotos,
  cleanupCompletedSyncItems,
} from "../services/offlineStorage.js";
import {
  fbSaveUserSettings,
  fbSaveGlobalQRSettings,
} from "../services/firebaseDB.js";
import { DEFAULT_GEMINI_MODEL, AVAILABLE_GEMINI_MODELS } from "../utils/aiConstants.js";
import safeStorage from "../utils/safeStorage.js";

import {
  Link,
  Key,
  CloudLightning,
  Trash2,
  CheckCircle,
  Plus,
  LogOut,
  Cpu,
  Info,
  Image,
  QrCode,
  Wrench,
  Save,
  LayoutGrid,
  Search,
  Flame,
  Database,
  ToggleLeft,
  ToggleRight,
  AlertTriangle,
  FileSearch,
  Zap,
  FolderSync,
} from "lucide-react";
import { toastService } from '../services/toastService.js';
const LegacyDataMigrationModal = React.lazy(() => import("../components/LegacyDataMigrationModal.jsx"));
const DriveMigrationModal = React.lazy(() => import("../components/DriveMigrationModal.jsx"));
import { quickMigrationAnalysis } from "../utils/legacyDataMigration.js";

const QR_FIELDS = [
  "FormulationName",
  "Dosage",
  "WeedSpecies",
  "Location",
  "Date",
  "Result",
  "InvestigatorName",
  "Replication",
  "Notes",
  "Temperature",
  "Humidity",
];
const ONLINE_QR_FIELDS = [
  { key: "showFormulationName", label: "Formulation Name (Product)" },
  { key: "showInvestigator", label: "Investigator" },
  { key: "showDate", label: "Date" },
  { key: "showLocation", label: "Location" },
  { key: "showDosage", label: "Dosage" },
  { key: "showWeedSpecies", label: "Weed Species" },
  { key: "showResult", label: "Result" },
  { key: "showReplication", label: "Replication" },
  { key: "showWeather", label: "Weather" },
  { key: "showIngredients", label: "Ingredients" },
  { key: "showObservations", label: "Observations (Timeline)" },
  { key: "showAISummary", label: "AI Narrative Summary" },
  { key: "showConclusion", label: "Conclusion & Notes" },
  { key: "showPhotos", label: "Photos" },
];
const DEFAULT_ONLINE_QR_SETTINGS = {
  showFormulationName: true,
  showInvestigator: true,
  showDate: true,
  showLocation: true,
  showDosage: true,
  showWeedSpecies: true,
  showResult: true,
  showReplication: false,
  showWeather: true,
  showIngredients: false,
  showObservations: false,
  showAISummary: false,
  showConclusion: true,
  showPhotos: true,
};

export default function Settings({ onMenuClick }) {
  const rawSettings = useSettings();
  const authSlice = useAuthSlice();
  const { updateSettings, updateState, getAppState } = useAppActions();
  const state = useMemo(() => ({ settings: rawSettings, auth: authSlice }), [rawSettings, authSlice]);
  const { confirm } = useConfirm();
  const { logout, user, isViewer } = useAuth();
  const [newKey, setNewKey] = useState("");
  const [testingKey, setTestingKey] = useState(null);
  const [keyTestResult, setKeyTestResult] = useState({});
  const logoInputRef = useRef(null);
  const originalTokenRef = useRef(null);
  useEffect(() => {
    if (originalTokenRef.current === null && state.settings?.appSecretToken) {
      originalTokenRef.current = state.settings.appSecretToken;
    }
  }, [state.settings?.appSecretToken]);

  // Database Diagnostics state
  const [dbStats, setDbStats] = useState({
    TRIALS: 0,
    PROJECTS: 0,
    FORMULATIONS: 0,
    INGREDIENTS: 0,
    SYNC_QUEUE: 0,
    CONFLICTS: 0,
    PHOTOS: 0,
  });
  const [storageHealth, setStorageHealth] = useState({
    usedBytes: 0,
    quotaBytes: 0,
    percent: 0,
    supported: false,
  });
  const [cleaningStorage, setCleaningStorage] = useState(false);

  const refreshStorageStats = async () => {
    const [stats, quotaStats] = await Promise.all([
      getDBStats(),
      getOfflineStorageStats().catch(() => null),
    ]);
    setDbStats(stats);

    let usedBytes = quotaStats?.indexedDB?.used || 0;
    let quotaBytes = quotaStats?.indexedDB?.quota || 0;
    let supported = quotaBytes > 0;

    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        if (est && typeof est.usage === "number" && typeof est.quota === "number" && est.quota > 0) {
          usedBytes = est.usage;
          quotaBytes = est.quota;
          supported = true;
        }
      } catch {
        // Fallback to quotaStats
      }
    }

    const percent = quotaBytes > 0 ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : 0;
    setStorageHealth({ usedBytes, quotaBytes, percent, supported });
    return stats;
  };

  // Legacy Data Migration state
  const [migrationModalOpen, setMigrationModalOpen] = useState(false);
  const [migrationAnalysis, setMigrationAnalysis] = useState(null);
  const [loadingMigrationAnalysis, setLoadingMigrationAnalysis] = useState(false);
  const [driveMigrationOpen, setDriveMigrationOpen] = useState(false);

  const s = state.settings || {};
  const isAdminUser =
    String(user?.Role || user?.role || "").toLowerCase() === "admin";

  useEffect(() => {
    let active = true;
    async function loadStats() {
      try {
        await refreshStorageStats();
      } catch (err) {
        console.error("Failed to load offline DB stats:", err);
      }
    }
    loadStats();
    
    // Load migration analysis
    async function loadMigrationAnalysis() {
      if (!isAdminUser) return; // Only admins can see migration analysis
      
      try {
        setLoadingMigrationAnalysis(true);
        const analysis = await quickMigrationAnalysis(getAppState);
        if (active) {
          setMigrationAnalysis(analysis);
        }
      } catch (err) {
        console.error("Failed to load migration analysis:", err);
      } finally {
        if (active) {
          setLoadingMigrationAnalysis(false);
        }
      }
    }
    loadMigrationAnalysis();
    
    return () => {
      active = false;
    };
  }, [isAdminUser, getAppState]);

  // Derived state for aiKeys from settings with localStorage fallbacks
  const aiKeys = {
    gemini: s.geminiApiKey || safeStorage.getItem("AI_KEY_GEMINI") || "",
    mistral: s.mistralApiKey || safeStorage.getItem("AI_KEY_MISTRAL") || safeStorage.getItem("AI_KEY_PIXTRAL") || "",
    pixtral: s.mistralApiKey || safeStorage.getItem("AI_KEY_MISTRAL") || safeStorage.getItem("AI_KEY_PIXTRAL") || "",
  };

  const saveAiKey = (provider, key) => {
    if (isViewer) {
      toast("Viewer role cannot modify API settings", "error");
      return;
    }
    const trimmed = typeof key === "string" ? key.trim() : "";
    if (provider === "gemini") {
      updateSettings({ geminiApiKey: trimmed });
      safeStorage.setItem("AI_KEY_GEMINI", trimmed);
      import("../services/ai.js").then(({ resetGeminiState }) => resetGeminiState()).catch(() => {});
    } else if (provider === "mistral" || provider === "pixtral") {
      updateSettings({ mistralApiKey: trimmed });
      safeStorage.setItem("AI_KEY_MISTRAL", trimmed);
    }
  };

  const groqKeysList = (() => {
    if (s.groqApiKeys && Array.isArray(s.groqApiKeys)) {
      return s.groqApiKeys.map((k, idx) => ({ id: `slot_${idx}`, key: k }));
    }
    const keys = [];
    const mainKey = safeStorage.getItem("AI_KEY_GROQ");
    if (mainKey) keys.push({ id: "main", key: mainKey });
    for (let i = 1; i <= 5; i++) {
      const val = safeStorage.getItem(`AI_KEY_GROQ_${i}`);
      if (val) keys.push({ id: `slot_${i}`, key: val });
    }
    return keys;
  })();

  const [newGroqKey, setNewGroqKey] = useState("");

  const handleAddGroqKey = () => {
    if (isViewer) return;
    const cleanKey = newGroqKey.trim();
    if (!cleanKey) return;

    const currentKeys = s.groqApiKeys && Array.isArray(s.groqApiKeys)
      ? s.groqApiKeys
      : groqKeysList.map(item => item.key);

    if (currentKeys.length >= 6) {
      toast("Maximum of 6 Groq API keys reached.", "error");
      return;
    }

    updateSettings({ groqApiKeys: [...currentKeys, cleanKey] });
    setNewGroqKey("");
    toast("Groq API Key added");
  };

  const handleRemoveGroqKey = async (id, keyVal) => {
    if (isViewer) return;
    if (!(await confirm("Remove this Groq API key?", { title: 'Remove Groq API Key', confirmLabel: 'Remove', variant: 'danger' }))) return;

    const currentKeys = s.groqApiKeys && Array.isArray(s.groqApiKeys)
      ? s.groqApiKeys
      : groqKeysList.map(item => item.key);

    const updatedKeys = currentKeys.filter(k => k !== keyVal);
    updateSettings({ groqApiKeys: updatedKeys });

    // Clean legacy local storage
    safeStorage.removeItem("AI_KEY_GROQ");
    for (let i = 1; i <= 5; i++) {
      safeStorage.removeItem(`AI_KEY_GROQ_${i}`);
    }

    toast("Groq API Key removed");
  };

  const toast = (msg, type = "success") =>
    toastService.show({ msg, type });

  // isAdminUser and s are declared above (before useEffect that depends on them)

  // ── API Keys ──────────────────────────────────────────────────────────────
  const handleAddKey = () => {
    if (isViewer) return;
    if (!newKey.trim()) return;
    updateSettings({ apiKeys: [...(s.apiKeys || []), newKey.trim()] });
    setNewKey("");
    toast("API Key Added");
  };

  const handleRemoveKey = async (index) => {
    if (isViewer) return;
    if (!(await confirm("Remove this API key?", { title: 'Remove API Key', confirmLabel: 'Remove', variant: 'danger' }))) return;
    const updatedKeys = [...(s.apiKeys || [])];
    updatedKeys.splice(index, 1);
    let newIndex = s.currentApiKeyIndex || 0;
    if (newIndex >= updatedKeys.length)
      newIndex = Math.max(0, updatedKeys.length - 1);
    updateSettings({ apiKeys: updatedKeys, currentApiKeyIndex: newIndex });
    setKeyTestResult((prev) => {
      const n = { ...prev };
      delete n[index];
      return n;
    });
    toast("API Key Removed");
  };

  const handleTestKey = async (key, index) => {
    const rawKey = typeof key === "object" ? key.key : key;
    setTestingKey(index);
    setKeyTestResult((prev) => ({ ...prev, [index]: null }));
    try {
      const model = s.selectedModel || DEFAULT_GEMINI_MODEL;
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${rawKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'Say "OK" in one word.' }] }],
          }),
        },
        15000,
      );
      if (res.ok) {
        setKeyTestResult((prev) => ({ ...prev, [index]: "ok" }));
        toast("API Key is valid ✓");
      } else {
        const err = await res.json().catch(() => ({}));
        setKeyTestResult((prev) => ({ ...prev, [index]: "fail" }));
        toast(err?.error?.message || "Key invalid or quota exceeded", "error");
      }
    } catch {
      setKeyTestResult((prev) => ({ ...prev, [index]: "fail" }));
      toast("Network error testing key", "error");
    } finally {
      setTestingKey(null);
    }
  };

  const handleTestAllKeys = async () => {
    const keys = s.apiKeys || [];
    if (!keys.length) {
      toast("No keys to test", "info");
      return;
    }
    for (let i = 0; i < keys.length; i++) await handleTestKey(keys[i], i);
  };

  // ── Logo ──────────────────────────────────────────────────────────────────
  const handleLogoChange = (e) => {
    if (isViewer) return;
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => updateSettings({ logoBase64: ev.target.result });
    reader.readAsDataURL(file);
  };

  // ── Weather provider conditional ─────────────────────────────────────────
  const weatherProvider = s.weatherProvider || "open-meteo";

  // ── QR field toggles ─────────────────────────────────────────────────────
  const parseArr = (val, def) =>
    Array.isArray(val)
      ? val
      : typeof val === "string"
        ? (() => {
            try {
              const p = JSON.parse(val);
              return Array.isArray(p) ? p : def;
            } catch {
              return def;
            }
          })()
        : def;
  const parseOnlineQrSettings = (val) => {
    if (Array.isArray(val)) {
      return {
        ...DEFAULT_ONLINE_QR_SETTINGS,
        showFormulationName: val.includes("FormulationName"),
        showInvestigator: val.includes("InvestigatorName"),
        showDate: val.includes("Date"),
        showLocation: val.includes("Location"),
        showDosage: val.includes("Dosage"),
        showWeedSpecies: val.includes("WeedSpecies"),
        showResult: val.includes("Result"),
        showReplication: val.includes("Replication"),
        showWeather:
          val.includes("Temperature") ||
          val.includes("Humidity") ||
          val.includes("Weather"),
        showObservations: val.includes("Observations") || val.includes("Efficacy"),
        showAISummary: val.includes("AISummary") || val.includes("AI"),
        showConclusion: val.includes("Notes") || val.includes("Conclusion"),
        showPhotos: val.includes("Photos"),
      };
    }
    if (typeof val === "string") {
      try {
        const parsed = JSON.parse(val);
        if (Array.isArray(parsed)) return parseOnlineQrSettings(parsed);
        if (parsed && typeof parsed === "object")
          return { ...DEFAULT_ONLINE_QR_SETTINGS, ...parsed };
      } catch {
        return { ...DEFAULT_ONLINE_QR_SETTINGS };
      }
    }
    if (val && typeof val === "object")
      return { ...DEFAULT_ONLINE_QR_SETTINGS, ...val };
    return { ...DEFAULT_ONLINE_QR_SETTINGS };
  };
  const qrOfflineFields = parseArr(s.qrOfflineFields, [
    "FormulationName",
    "Dosage",
    "WeedSpecies",
    "Date",
  ]);
  const qrOnlineFields = parseOnlineQrSettings(s.qrOnlineFields);

  const toggleQrField = (mode, field) => {
    if (isViewer) return;
    if (mode === "offline") {
      const updated = qrOfflineFields.includes(field)
        ? qrOfflineFields.filter((f) => f !== field)
        : [...qrOfflineFields, field];
      updateSettings({ qrOfflineFields: updated });
      return;
    }
    updateSettings({
      qrOnlineFields: { ...qrOnlineFields, [field]: !qrOnlineFields[field] },
    });
  };

  // ── Save / Logout ─────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (isViewer) {
      toast("Viewers cannot save settings", "error");
      return;
    }
    const settingsToPersist = {
      ...s,
      qrOnlineFields,
    };

    try {
      // Firebase mode should never call the legacy Apps Script settings endpoint.
      // That endpoint expects a Google Sheets session user (auth.ID) and will reject
      // Firebase-only users with "Invalid session user".
      if (s.firebaseEnabled) {
        try {
          if (
            !isFirebaseReady() &&
            s.firebaseConfig?.apiKey &&
            s.firebaseConfig?.projectId
          ) {
            initFirebase(s.firebaseConfig);
          }

          const uid = state.auth?.uid || user?.uid;
          if (uid && isFirebaseReady()) {
            await fbSaveUserSettings(uid, settingsToPersist, isAdminUser);
          }
          // Save global QR settings to Firestore so that LiveTrialPage
          // can read them on any device without localStorage access.
          if (isFirebaseReady()) {
            await fbSaveGlobalQRSettings(qrOnlineFields);
          }
        } catch (firebaseErr) {
          console.warn("Firebase settings sync failed:", firebaseErr);
        }

        // Also sync settings to Google Sheets if user is an admin and scriptUrl is set
        if (isAdminUser && s.scriptUrl) {
          try {
            const { apiCall: apiCallFn1 } = await import("../services/dataLayer.js");
            await apiCallFn1(
              "saveAllSettings",
              { 
                settings: settingsToPersist,
                handshakeTokenOverride: originalTokenRef.current || s.appSecretToken
              },
              false,
              getAppState,
            );
            originalTokenRef.current = s.appSecretToken;
          } catch (e) {
            console.warn("Sheet settings sync failed:", e);
          }
        }

        toast("Settings saved");
        return;
      }

      // Legacy Google Sheets mode: mirror the old HTML app behavior.
      // - Admins can save all global settings.
      // - Non-admin users only sync their personal config.
      if (isAdminUser) {
        const { apiCall: apiCallFn2 } = await import("../services/dataLayer.js");
        const result = await apiCallFn2(
          "saveAllSettings",
          { 
            settings: settingsToPersist,
            handshakeTokenOverride: originalTokenRef.current || s.appSecretToken
          },
          false,
          getAppState,
        );
        if (result?._errType) {
          toast(
            `Local settings saved, but script sync failed: ${result.message}`,
            "warning",
          );
        } else {
          originalTokenRef.current = s.appSecretToken;
          toast("Settings saved");
        }
        return;
      }

      const apiKeys = Array.isArray(s.apiKeys)
        ? s.apiKeys
            .map((key) => (typeof key === "object" ? key.key : key))
            .filter(Boolean)
        : [];

      const { apiCall: apiCallFn3 } = await import("../services/dataLayer.js");
      const userConfig = await apiCallFn3(
        "updateMyUserConfig",
        {
          DriveFolderId: s.folderId || "",
          ApiKeysJSON: JSON.stringify(apiKeys),
        },
        false,
        getAppState,
      );

      if (userConfig?._errType) {
        toast(
          `Local settings saved, but user sync failed: ${userConfig.message}`,
          "warning",
        );
        return;
      }

      if (userConfig && state.auth) {
        updateState({
          auth: {
            ...state.auth,
            user: {
              ...state.auth.user,
              ...userConfig,
            },
          },
        });
      }

      toast("Settings saved");
    } catch (err) {
      toast(`Local settings saved, but sync failed: ${err.message}`, "warning");
    }
  };
  const handleLogout = async () => {
    if (await confirm("Log out of this account?", { title: 'Log Out', confirmLabel: 'Log Out', variant: 'danger' })) logout();
  };
  const handleClearCacheReload = async () => {
    if (!(await confirm("Clear all cached data and reload the app?", { title: 'Clear Cache & Reload', confirmLabel: 'Clear & Reload', variant: 'danger' }))) return;
    if ("caches" in window)
      caches.keys().then((names) => names.forEach((n) => caches.delete(n)));
    window.location.reload(true);
  };

  // ── Firebase ────────────────────────────────────────────────────────────────
  const [fbTestResult, setFbTestResult] = useState(null);
  const [fbTesting, setFbTesting] = useState(false);

  const fbCfg = s.firebaseConfig || {};
  const updateFbConfig = (key, val) => {
    if (isViewer) {
      toast("Viewer role cannot update Firebase config", "error");
      return;
    }
    updateSettings({ firebaseConfig: { ...fbCfg, [key]: val } });
  };

  const handleTestFirebase = async () => {
    setFbTesting(true);
    setFbTestResult(null);
    try {
      initFirebase(s.firebaseConfig || {});
      // Simple connectivity check: try to access Firestore
      // getFirebaseDB is statically imported at the top
      getFirebaseDB();
      setFbTestResult({ ok: true, msg: "Firebase connected successfully!" });
      toast("Firebase connected ✓");
    } catch (err) {
      setFbTestResult({ ok: false, msg: err.message });
      toast("Firebase connection failed: " + err.message, "error");
    } finally {
      setFbTesting(false);
    }
  };

  const handleEnableFirebase = (enabled) => {
    updateSettings({ firebaseEnabled: enabled });
    if (enabled && s.firebaseConfig?.apiKey && s.firebaseConfig?.projectId) {
      try {
        initFirebase(s.firebaseConfig);
        toast("Firebase activated");
      } catch (err) {
        toast("Firebase init error: " + err.message, "error");
      }
    }
  };

  // ── Legacy Data Migration ────────────────────────────────────────────────
  const handleOpenMigrationModal = () => {
    setMigrationModalOpen(true);
  };

  const handleMigrationApplied = async () => {
    // Refresh migration analysis after applying changes
    try {
      setLoadingMigrationAnalysis(true);
      const analysis = await quickMigrationAnalysis(getAppState);
      setMigrationAnalysis(analysis);
    } catch (err) {
      console.error("Failed to refresh migration analysis:", err);
    } finally {
      setLoadingMigrationAnalysis(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50">
      <TopBar title="Settings" onMenuClick={onMenuClick} />

      <div className="flex-1 overflow-y-auto p-4 max-w-4xl mx-auto w-full space-y-6">
        {/* ── AI Integration ── */}
        <div className="bg-white p-6 rounded-lg shadow space-y-6">
          <div>
            <h2 className="text-xl font-semibold text-gray-700 mb-1">
              AI Integration (Gemini)
            </h2>
            <p className="text-sm text-gray-600">
              Add one or more Google Gemini API keys. The app will automatically
              rotate to the next key if one exceeds its free quota.
            </p>
          </div>

          {/* Model + Weather Provider */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-gray-700 text-sm font-bold mb-2 flex items-center gap-1">
                <Cpu className="w-4 h-4 text-indigo-500" /> Gemini API Model
              </label>
              <select
                value={s.selectedModel || s.apiModel || DEFAULT_GEMINI_MODEL}
                onChange={(e) => {
                  const nextModel = e.target.value;
                  updateSettings({ selectedModel: nextModel, apiModel: nextModel });
                  import('../services/ai.js').then(({ resetGeminiState }) => resetGeminiState()).catch(() => {});
                }}
                className="w-full border rounded-md shadow-sm p-2 bg-white text-sm font-medium"
              >
                <optgroup label="Active Gemini Models (Google AI Studio Free Tier)">
                  {AVAILABLE_GEMINI_MODELS.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name} — {model.description}
                    </option>
                  ))}
                </optgroup>
              </select>
              <p className="text-xs text-gray-500 mt-1">
                Recommended for heavy usage &amp; 100+ batch photos: <b>Gemini 3.5 Flash-Lite</b> or <b>Gemini 3.1 Flash-Lite</b> (1,000 RPD free). For balanced reporting: <b>Gemini 3.5 Flash</b> (500 RPD).
              </p>
            </div>
            <div>
              <label className="block text-gray-700 text-sm font-bold mb-2 flex items-center gap-1">
                <CloudLightning className="w-4 h-4 text-blue-500" /> Weather
                &amp; Soil Provider
              </label>
              <select
                value={weatherProvider}
                onChange={(e) =>
                  updateSettings({ weatherProvider: e.target.value })
                }
                className="w-full border rounded-md shadow-sm p-2 bg-white text-sm"
              >
                <option value="open-meteo">Open-Meteo (Default, No Key)</option>
                <option value="tomorrow-io">
                  Tomorrow.io (Reliable, Key Required)
                </option>
                <option value="visual-crossing">
                  Visual Crossing (Fallback, Key Required)
                </option>
              </select>
            </div>
          </div>

          {/* Tomorrow.io key */}
          {weatherProvider === "tomorrow-io" && (
            <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg">
              <label className="block text-blue-800 text-sm font-bold mb-2">
                Tomorrow.io API Key
              </label>
              <input
                type="password"
                value={s.tomorrowKey || s.tomorrowIoKey || ""}
                onChange={(e) =>
                  updateSettings({ tomorrowKey: e.target.value, tomorrowIoKey: e.target.value })
                }
                placeholder="Enter Tomorrow.io key"
                className="w-full border border-blue-300 rounded-md shadow-sm p-2 bg-white text-sm"
              />
              <p className="text-xs text-blue-600 mt-1">
                Required for higher accuracy weather &amp; soil moisture.
              </p>
            </div>
          )}

          {/* Visual Crossing key */}
          {weatherProvider === "visual-crossing" && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <label className="block text-slate-800 text-sm font-bold mb-2">
                Visual Crossing API Key
              </label>
              <input
                type="password"
                value={s.visualCrossingKey || ""}
                onChange={(e) =>
                  updateSettings({ visualCrossingKey: e.target.value })
                }
                placeholder="Enter Visual Crossing key"
                className="w-full border border-slate-300 rounded-md shadow-sm p-2 bg-white text-sm"
              />
            </div>
          )}

          {/* API Keys list */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-gray-700 text-sm font-bold flex items-center gap-1">
                <Key className="w-4 h-4 text-purple-500" /> API Keys
              </label>
              <span className="text-xs font-semibold bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full">
                Active: #{s.currentApiKeyIndex || 0}
              </span>
            </div>
            <p className="text-xs text-gray-500 mb-3">
              Multiple keys rotate automatically on quota limits.
            </p>
            <div className="space-y-2 mb-3">
              {(s.apiKeys || []).length === 0 && (
                <p className="text-sm text-amber-600 bg-amber-50 p-3 rounded-lg border border-amber-100">
                  No API keys configured. AI features will be disabled.
                </p>
              )}
              {(s.apiKeys || []).map((key, index) => {
                const rawKey = typeof key === "object" ? key.key : key;
                const displayKey = isAdminUser ? rawKey : "••••••••••••••••••••";
                const result = keyTestResult[index];
                return (
                  <div key={index} className="flex gap-2 items-center">
                    <div className="flex-1 relative">
                      <input
                        type="password"
                        value={displayKey}
                        readOnly
                        className="w-full px-3 py-2 text-sm border bg-slate-50 text-slate-500 rounded-lg outline-none pr-8"
                      />
                      {result === "ok" && (
                        <CheckCircle className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-emerald-500" />
                      )}
                      {result === "fail" && (
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-red-500 text-xs font-bold">
                          ✗
                        </span>
                      )}
                    </div>
                    {isAdminUser && (
                      <>
                        <button
                          onClick={() => handleTestKey(key, index)}
                          disabled={testingKey === index}
                          className="px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-xs font-bold transition disabled:opacity-50 whitespace-nowrap"
                        >
                          {testingKey === index ? "…" : "Test"}
                        </button>
                        <button
                          onClick={() => handleRemoveKey(index)}
                          className="p-2 bg-red-50 hover:bg-red-100 text-red-500 rounded-lg transition"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            {isAdminUser && (
              <div className="flex gap-2 mb-3">
                <input
                  type="text"
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleAddKey()}
                  placeholder="Paste new Gemini API key…"
                  className="flex-1 px-3 py-2 text-sm border rounded-lg outline-none focus:ring-2 focus:ring-purple-400"
                />
                <button
                  onClick={handleAddKey}
                  className="px-4 py-2 bg-purple-600 text-white text-sm font-bold rounded-lg hover:bg-purple-700 transition flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Add
                </button>
              </div>
            )}
            {isAdminUser && (
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  onClick={handleTestAllKeys}
                  className="text-sm bg-indigo-100 text-indigo-700 border border-indigo-200 px-3 py-1 rounded-md hover:bg-indigo-200 font-semibold"
                >
                  Test All Keys
                </button>
              </div>
            )}
          </div>

          {/* API Quota Saver & RAG 2.0 Intelligence */}
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg space-y-3">
            <h4 className="text-sm font-semibold text-amber-800 mb-2">
              API Quota Saver &amp; RAG Intelligence
            </h4>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={!!s.autoAnalyzePhotos}
                onChange={(e) =>
                  updateSettings({ autoAnalyzePhotos: e.target.checked })
                }
                className="h-5 w-5 rounded border-gray-300 text-emerald-600"
              />
              <div>
                <span className="text-sm font-medium text-gray-800">
                  Auto-Analyze Photos for Efficacy
                </span>
                <p className="text-xs text-gray-500">
                  When enabled, each photo upload uses 1 API call. Disable to
                  save quota.
                </p>
              </div>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={!!s.enableSemanticEmbeddings}
                onChange={(e) =>
                  updateSettings({ enableSemanticEmbeddings: e.target.checked })
                }
                className="h-5 w-5 rounded border-gray-300 text-emerald-600"
              />
              <div>
                <span className="text-sm font-medium text-gray-800">
                  Cloud Semantic Embeddings (<code>gemini-embedding-001</code>)
                </span>
                <p className="text-xs text-gray-500">
                  Enhances AI Assistant semantic recall and caches vectors in IndexedDB.
                </p>
              </div>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={!!s.enableNeuralReranker}
                onChange={(e) =>
                  updateSettings({ enableNeuralReranker: e.target.checked })
                }
                className="h-5 w-5 rounded border-gray-300 text-emerald-600"
              />
              <div>
                <span className="text-sm font-medium text-gray-800">
                  Neural Reranker (LLM Precision Re-ranking)
                </span>
                <p className="text-xs text-gray-500">
                  Re-ranks top RAG evidence with Gemini for higher-precision answers.
                </p>
              </div>
            </label>
          </div>

          {/* Real-Time Background PWA Updates */}
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="text-sm font-semibold text-emerald-900">
                Real-Time Background App Updates (PWA)
              </h4>
              <button
                type="button"
                onClick={async () => {
                  if (typeof window.checkNowForAppUpdate === "function") {
                    toast("Checking for app updates...", "info");
                    await window.checkNowForAppUpdate();
                  } else {
                    window.location.reload();
                  }
                }}
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition cursor-pointer"
              >
                Check for Update Now
              </button>
            </div>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={s.backgroundAutoUpdate !== false}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  updateSettings({ backgroundAutoUpdate: enabled });
                  try {
                    safeStorage.setItem("miklens_bg_auto_update", String(enabled));
                    window.dispatchEvent(new CustomEvent("miklens:bg-auto-update-changed"));
                  } catch {
                    // ignore storage errors
                  }
                  toast(
                    enabled
                      ? "Background real-time PWA updates enabled"
                      : "Background PWA updates paused",
                    "success"
                  );
                }}
                className="h-5 w-5 rounded border-gray-300 text-emerald-600"
              />
              <div>
                <span className="text-sm font-medium text-gray-800">
                  Auto-Update Even When PWA Is Closed
                </span>
                <p className="text-xs text-gray-500">
                  Uses Periodic Background Sync &amp; instant resume checks so new deployments download in the background and activate immediately when you open the app.
                </p>
              </div>
            </label>
          </div>
        </div>

        {/* ── Multi-Provider AI Keys ── */}
        <div className="bg-white p-6 rounded-lg shadow space-y-4">
          {/* Hidden inputs to capture browser autofill and prevent overriding API key fields */}
          <input type="text" name="prevent_autofill_username" style={{ display: "none" }} autoComplete="username" />
          <input type="password" name="prevent_autofill_password" style={{ display: "none" }} autoComplete="current-password" />
          
          <div>
            <h2 className="text-xl font-semibold text-gray-700 mb-1">
              AI Photo Analysis Keys
            </h2>
            <p className="text-sm text-gray-600">
              Add API keys for multi-provider AI weed analysis. The app
              auto-rotates providers if one fails.
            </p>
          </div>

          {/* Groq API Keys List */}
          <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-3">
            <label className="block text-sm font-medium text-gray-700 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-orange-500"></span>
                Groq API Keys (Qwen 3.8 Vision)
              </span>
              <span className="text-xs text-gray-500">
                · 500 calls/day free per key
              </span>
            </label>

            {/* Existing Keys */}
            <div className="space-y-2">
              {groqKeysList.length === 0 && (
                <p className="text-xs text-orange-600 bg-orange-50 p-2.5 rounded-lg border border-orange-100">
                  No Groq API keys configured. Groq provider will be disabled.
                </p>
              )}
              {groqKeysList.map((item) => (
                <div key={item.id} className="flex gap-2 items-center">
                  <input
                    type="password"
                    value={isAdminUser ? item.key : "••••••••••••••••••••"}
                    readOnly
                    className="flex-1 px-3 py-1.5 text-sm border bg-slate-100 text-slate-500 rounded-lg outline-none pr-8"
                  />
                  {isAdminUser && (
                    <button
                      onClick={() => handleRemoveGroqKey(item.id, item.key)}
                      className="p-1.5 bg-red-50 hover:bg-red-100 text-red-500 rounded-lg transition"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {/* Add New Key */}
            {isAdminUser && groqKeysList.length < 6 && (
              <div className="flex gap-2">
                <input
                  type="text"
                  name="groq_new_api_key_field"
                  autoComplete="new-password"
                  value={newGroqKey}
                  onChange={(e) => setNewGroqKey(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleAddGroqKey()}
                  placeholder="Paste new Groq API key (gsk_...)"
                  className="flex-1 px-3 py-1.5 text-sm border rounded-lg outline-none focus:ring-2 focus:ring-orange-400"
                />
                <button
                  onClick={handleAddGroqKey}
                  className="px-4 py-1.5 bg-orange-600 text-white text-sm font-bold rounded-lg hover:bg-orange-700 transition flex items-center gap-1"
                >
                  <Plus className="w-4 h-4" /> Add
                </button>
              </div>
            )}
            <p className="text-xs text-gray-500">
              Get free keys at{" "}
              <a
                href="https://console.groq.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 hover:underline"
              >
                console.groq.com
              </a>
            </p>
          </div>

          {/* Gemini API Key */}
          <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
            <label className="block text-sm font-medium text-gray-700 mb-2 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-blue-500"></span>
              Gemini API Key (Flash-Lite / Flash)
              <span className="text-xs text-gray-500">
                · Free Tier (up to 1000 calls/day)
              </span>
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                name="gemini_photo_api_key_field"
                autoComplete="new-password"
                value={isAdminUser ? aiKeys.gemini : (aiKeys.gemini ? "••••••••••••••••••••" : "")}
                onChange={(e) => isAdminUser && saveAiKey("gemini", e.target.value)}
                disabled={!isAdminUser}
                placeholder={aiKeys.gemini ? "••••••••••••" : "Not Configured"}
                className="flex-1 px-3 py-2 text-sm border rounded-lg outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>
            <p className="text-xs text-gray-500 mt-1">
              Get free key at{" "}
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 hover:underline"
              >
                aistudio.google.com
              </a>
            </p>
          </div>

          {/* Mistral API Key */}
          <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
            <label className="block text-sm font-medium text-gray-700 mb-2 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-purple-500"></span>
              Mistral AI API Key (Mistral Medium 3.5)
              <span className="text-xs text-gray-500">
                · Multimodal Vision model
              </span>
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                name="mistral_photo_api_key_field"
                autoComplete="new-password"
                value={isAdminUser ? aiKeys.mistral : (aiKeys.mistral ? "••••••••••••••••••••" : "")}
                onChange={(e) => isAdminUser && saveAiKey("mistral", e.target.value)}
                disabled={!isAdminUser}
                placeholder={aiKeys.mistral ? "••••••••••••" : "Not Configured"}
                className="flex-1 px-3 py-2 text-sm border rounded-lg outline-none focus:ring-2 focus:ring-purple-400 disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>
            <p className="text-xs text-gray-500 mt-1">
              Get key at{" "}
              <a
                href="https://console.mistral.ai"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 hover:underline"
              >
                console.mistral.ai
              </a>
            </p>
          </div>

          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
            <p className="text-xs text-amber-800">
              <strong>Priority &amp; Quota Order:</strong> Gemini 3.5 Flash-Lite (1000 RPD) → Gemini 3.1 Flash-Lite (1000 RPD) → Gemini Flash Latest → Gemini 3.5 Flash → Gemini 3.6 Flash → Gemini 3.8 Flash → Groq (Qwen 3.8 Vision) → Mistral (Medium 3.5). The app automatically rotates models and providers if one hits rate limits.
            </p>
          </div>
        </div>

        {/* ── Precision Agriculture ── */}
        <div className="bg-white p-6 rounded-lg shadow">
          <h2 className="text-xl font-semibold text-gray-700 mb-1">
            Precision Agriculture
          </h2>
          <p className="text-sm text-gray-600 mb-4">
            Enhanced features for climate auditing and spatial mapping.
          </p>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            OpenWeather API Key
          </label>
          <input
            type="password"
            value={s.openWeatherMapKey || s.openWeatherApiKey || ""}
            onChange={(e) =>
              updateSettings({ openWeatherMapKey: e.target.value, openWeatherApiKey: e.target.value })
            }
            placeholder="Enter your OpenWeather API Key"
            className="w-full border rounded-md shadow-sm p-2 text-sm form-input"
          />
          <p className="text-xs text-gray-500 mt-1">
            Required for <b>Autonomous Weather Audit</b>. Get a free key at{" "}
            <a
              href="https://openweathermap.org/api"
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 hover:underline"
            >
              openweathermap.org
            </a>
          </p>
        </div>

        {/* ── Report Customization ── */}
        <div className="bg-white p-6 rounded-lg shadow">
          <h2 className="text-xl font-semibold text-gray-700 mb-1 flex items-center gap-2">
            <Image className="w-5 h-5 text-gray-500" /> Report Customization
          </h2>
          <p className="text-sm text-gray-600 mb-4">
            Configure how your trial cards and reports look.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Logo
              </label>
              <div className="flex items-center gap-4">
                {s.logoBase64 && (
                  <img
                    src={s.logoBase64}
                    alt="Logo"
                    className="h-12 w-auto object-contain border p-1 rounded"
                  />
                )}
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleLogoChange}
                />
                <button
                  onClick={() => logoInputRef.current?.click()}
                  className="text-sm px-3 py-1.5 bg-slate-100 border rounded-lg hover:bg-slate-200 font-medium"
                >
                  Choose Logo
                </button>
                {s.logoBase64 && (
                  <button
                    onClick={() => updateSettings({ logoBase64: "" })}
                    className="text-red-500 text-sm font-medium hover:underline"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Card Print Size
              </label>
              <select
                value={s.cardSize || "A6"}
                onChange={(e) => updateSettings({ cardSize: e.target.value })}
                className="w-full border rounded-md shadow-sm p-2 bg-white text-sm"
              >
                <option value="ID">ID Card (Compact)</option>
                <option value="A6">A6 (4 per page)</option>
                <option value="A4">A4 (2 per page)</option>
              </select>
            </div>
          </div>
        </div>

        {/* ── Firebase Configuration ── */}
        <div className="bg-white p-6 rounded-lg shadow space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold text-gray-700 flex items-center gap-2">
                <Flame className="w-5 h-5 text-orange-500" /> Firebase (Primary
                Database)
              </h2>
              <p className="text-sm text-gray-600 mt-0.5">
                Use Firestore as the main database. Google Sheets becomes a
                backup mirror.
              </p>
            </div>
            <button
              onClick={() => handleEnableFirebase(!s.firebaseEnabled)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-semibold text-sm transition ${
                s.firebaseEnabled
                  ? "bg-orange-100 text-orange-700 border border-orange-200"
                  : "bg-gray-100 text-gray-600 border border-gray-200"
              }`}
            >
              {s.firebaseEnabled ? (
                <ToggleRight className="w-5 h-5" />
              ) : (
                <ToggleLeft className="w-5 h-5" />
              )}
              {s.firebaseEnabled ? "Enabled" : "Disabled"}
            </button>
          </div>

          {s.firebaseEnabled && (
            <div
              className="p-3 rounded-lg flex items-center gap-2 text-sm font-medium "
              style={{
                background: isFirebaseReady() ? "#f0fdf4" : "#fef9c3",
                border: isFirebaseReady()
                  ? "1px solid #86efac"
                  : "1px solid #fde047",
              }}
            >
              {isFirebaseReady() ? (
                <>
                  <CheckCircle className="w-4 h-4 text-emerald-500" />
                  <span className="text-emerald-700">
                    Firebase is initialized and ready.
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4 text-yellow-600" />
                  <span className="text-yellow-700">
                    Firebase not yet initialized — save config and reload.
                  </span>
                </>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              { label: "API Key", key: "apiKey", placeholder: "AIza..." },
              {
                label: "Auth Domain",
                key: "authDomain",
                placeholder: "your-app.firebaseapp.com",
              },
              {
                label: "Project ID",
                key: "projectId",
                placeholder: "your-firebase-project-id",
              },
              {
                label: "Storage Bucket",
                key: "storageBucket",
                placeholder: "your-app.appspot.com",
              },
              {
                label: "Messaging Sender ID",
                key: "messagingSenderId",
                placeholder: "1234567890",
              },
              {
                label: "App ID",
                key: "appId",
                placeholder: "1:123:web:abc...",
              },
            ].map(({ label, key, placeholder }) => (
              <div key={key}>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  {label}
                </label>
                <input
                  type={key === "apiKey" ? "password" : "text"}
                  value={fbCfg[key] || ""}
                  onChange={(e) => updateFbConfig(key, e.target.value)}
                  placeholder={placeholder}
                  className="w-full border rounded-md p-2 text-sm focus:ring-2 focus:ring-orange-300"
                />
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={handleTestFirebase}
              disabled={fbTesting || !fbCfg.apiKey}
              className="px-4 py-2 bg-orange-600 text-white text-sm font-bold rounded-lg hover:bg-orange-700 disabled:opacity-40 transition flex items-center gap-2"
            >
              {fbTesting ? (
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin inline-block" />
              ) : (
                <Database className="w-4 h-4" />
              )}
              {fbTesting ? "Testing…" : "Test Firebase Connection"}
            </button>
            {fbTestResult && (
              <span
                className={`text-sm font-medium ${fbTestResult.ok ? "text-emerald-600" : "text-red-600"}`}
              >
                {fbTestResult.ok ? "✓" : "✗"} {fbTestResult.msg}
              </span>
            )}
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 space-y-1">
            <p className="font-semibold text-slate-700">
              How to get your Firebase config:
            </p>
            <p>
              1. Go to <strong>console.firebase.google.com</strong> → Your
              project → Project settings
            </p>
            <p>2. Under "Your apps" click "Web app" (or add one)</p>
            <p>
              3. Copy the <code>firebaseConfig</code> object values into the
              fields above
            </p>
            <p>
              4. In Firebase Console: enable <strong>Firestore Database</strong>{" "}
              and <strong>Authentication → Email/Password</strong>
            </p>
          </div>
        </div>

        {/* ── Sheet Mirror (Plan B) ── */}
        <div className="bg-white p-6 rounded-lg shadow space-y-4">
          <h2 className="text-xl font-semibold text-gray-700 flex items-center gap-2">
            <Database className="w-5 h-5 text-slate-500" /> Google Sheet Mirror
            (Plan B)
          </h2>
          <p className="text-sm text-gray-600">
            When enabled, every write to Firebase is <em>also</em> silently
            queued and sent to Google Sheets in the background. Reads{" "}
            <strong>never</strong> come from Sheets (Admin-only migration tool
            excepted).
          </p>
          <label className="flex items-center gap-3 cursor-pointer select-none">
            <button
              onClick={() =>
                updateSettings({ sheetMirrorEnabled: !s.sheetMirrorEnabled })
              }
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-semibold text-sm transition ${
                s.sheetMirrorEnabled
                  ? "bg-emerald-100 text-emerald-700 border border-emerald-200"
                  : "bg-gray-100 text-gray-600 border border-gray-200"
              }`}
            >
              {s.sheetMirrorEnabled ? (
                <ToggleRight className="w-5 h-5" />
              ) : (
                <ToggleLeft className="w-5 h-5" />
              )}
              {s.sheetMirrorEnabled ? "Sheet Mirror ON" : "Sheet Mirror OFF"}
            </button>
            <span className="text-sm text-gray-600">
              {s.sheetMirrorEnabled
                ? "All writes are being mirrored to Google Sheets."
                : "Writes go to Firebase only."}
            </span>
          </label>
        </div>

        {/* ── Data Source Settings ── */}
        <div className="bg-white p-6 rounded-lg shadow">
          <h2 className="text-xl font-semibold text-gray-700 mb-1 flex items-center gap-2">
            <Link className="w-5 h-5 text-gray-500" /> Data Source Settings
            (Google Sheets)
          </h2>
          <p className="text-sm text-gray-600 mb-2">
            The Apps Script URL is{" "}
            <strong>required for photo uploads to Google Drive</strong> — this
            applies in both Firebase and Sheet modes. The Sheet ID is only
            needed when using Sheet mirror/backup.
          </p>
          {!s.scriptUrl && (
            <div className="flex items-start gap-2 p-3 mb-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>
                <strong>Script URL missing</strong> — photos cannot be uploaded
                to Google Drive until this is set.
              </span>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              {
                label: "Script URL",
                key: "scriptUrl",
                placeholder: "https://script.google.com/macros/s/...",
              },
              {
                label: "Google Sheet URL",
                key: "sheetId",
                placeholder: "https://docs.google.com/spreadsheets/d/...",
              },
              {
                label: "Security Handshake Token",
                key: "appSecretToken",
                placeholder: "Enter custom secret token (do not use default)...",
                type: "password",
              },
            ].map(({ label, key, placeholder, type }) => {
              const displayVal = isAdminUser ? (s[key] || "") : (s[key] ? "••••••••••••••••••••" : "");
              return (
                <div key={key}>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {label}
                  </label>
                  <input
                    type={type || "text"}
                    value={displayVal}
                    onChange={(e) => isAdminUser && updateSettings({ [key]: e.target.value })}
                    disabled={!isAdminUser}
                    placeholder={displayVal ? "••••••••••••" : placeholder}
                    className="w-full border rounded-md shadow-sm p-2 text-sm disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>
              );
            })}
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Drive Photo Folder URL
              </label>
              <input
                type="text"
                value={isAdminUser ? (s.folderId || "") : (s.folderId ? "••••••••••••••••••••" : "")}
                onChange={(e) => isAdminUser && updateSettings({ folderId: e.target.value })}
                disabled={!isAdminUser}
                placeholder={s.folderId ? "••••••••••••" : "https://drive.google.com/drive/folders/..."}
                className="w-full border rounded-md shadow-sm p-2 text-sm disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>
          </div>

          {isAdminUser && (
            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between gap-4">
                <div>
                  <h4 className="text-sm font-semibold text-emerald-800">
                    Drive Cleanup Utility
                  </h4>
                  <p className="text-xs text-emerald-700 mt-1">
                    Automatically organize all existing trial photos into "Project
                    &gt; Trial" subfolders.
                  </p>
                </div>
                <button
                  onClick={() =>
                    toast("Requires Google Apps Script environment", "info")
                  }
                  className="whitespace-nowrap bg-emerald-600 text-white px-4 py-2 rounded-lg hover:bg-emerald-700 font-medium text-sm flex items-center gap-2"
                >
                  <LayoutGrid className="w-4 h-4" /> Organize Drive Photos
                </button>
              </div>
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-4">
                <div>
                  <h4 className="text-sm font-semibold text-slate-800">
                    Photo Consistency Check
                  </h4>
                  <p className="text-xs text-slate-700 mt-1">
                    Scan Drive and trials to find photos not linked to any Trial
                    record.
                  </p>
                </div>
                <button
                  onClick={() =>
                    toast("Requires Google Apps Script environment", "info")
                  }
                  className="whitespace-nowrap bg-slate-700 text-white px-4 py-2 rounded-lg hover:bg-slate-800 font-medium text-sm flex items-center gap-2"
                >
                  <Search className="w-4 h-4" /> Scan Photos
                </button>
              </div>
              <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-lg flex items-center justify-between gap-4">
                <div>
                  <h4 className="text-sm font-semibold text-indigo-800">
                    Migrate Google Drive
                  </h4>
                  <p className="text-xs text-indigo-700 mt-1">
                    Move all photos to a new Drive folder/account without losing any data.
                    Rewrites all photo links automatically.
                  </p>
                </div>
                <button
                  onClick={() => setDriveMigrationOpen(true)}
                  className="whitespace-nowrap bg-indigo-600 text-white px-4 py-2 rounded-lg hover:bg-indigo-700 font-medium text-sm flex items-center gap-2"
                >
                  <FolderSync className="w-4 h-4" /> Migrate Drive
                </button>
              </div>
            </div>
          )}
        </div>

        {/* ── QR Code Content — Offline ── */}
        <div className="bg-white p-6 rounded-lg shadow">
          <h2 className="text-xl font-semibold text-gray-700 mb-1 flex items-center gap-2">
            <QrCode className="w-5 h-5 text-gray-500" /> QR Code Content
            (Offline Mode)
          </h2>
          <p className="text-sm text-amber-700 bg-amber-50 p-2 rounded-md mb-4">
            <strong>Warning:</strong> For stability, please select only
            essential fields (4–5) for offline QR codes.
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            {QR_FIELDS.map((f) => (
              <label key={f} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={qrOfflineFields.includes(f)}
                  onChange={() => toggleQrField("offline", f)}
                  className="h-4 w-4 rounded border-gray-300 text-emerald-600"
                />
                {f}
              </label>
            ))}
          </div>
        </div>

        {/* ── QR Code Content — Online ── */}
        <div className="bg-white p-6 rounded-lg shadow">
          <h2 className="text-xl font-semibold text-gray-700 mb-1 flex items-center gap-2">
            <QrCode className="w-5 h-5 text-gray-500" /> Global QR Content
            (Online Mode)
          </h2>
          <p className="text-sm text-gray-600 mb-4">
            Default settings for what shows up when a QR code is scanned in
            online mode through the Google Apps Script web app.
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            {ONLINE_QR_FIELDS.map(({ key, label }) => (
              <label
                key={key}
                className="flex items-center gap-2 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={!!qrOnlineFields[key]}
                  onChange={() => toggleQrField("online", key)}
                  className="h-4 w-4 rounded border-gray-300 text-emerald-600"
                />
                {label}
              </label>
            ))}
          </div>
        </div>

        {/* ── Save + Reset ── */}
        <div className="bg-white p-6 rounded-lg shadow flex flex-col gap-4">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <button
              onClick={handleSave}
              disabled={isViewer}
              className={`text-white px-6 py-2 rounded-lg font-bold shadow-md flex items-center gap-2 ${
                isViewer ? "bg-slate-300 cursor-not-allowed opacity-60" : "btn-primary"
              }`}
            >
              <Save className="w-4 h-4" /> Save All Settings
            </button>
            <button
              onClick={handleLogout}
              className="text-sm font-bold text-red-600 hover:underline flex items-center gap-1"
            >
              <LogOut className="w-4 h-4" /> Reset Connection &amp; Logout
            </button>
          </div>
        </div>

        {/* ── Account ── */}
        {/* ── Database Diagnostics ── */}
        <div className="bg-white p-6 rounded-lg shadow space-y-4">
          <h2 className="text-xl font-semibold text-gray-700 mb-1 flex items-center gap-2">
            <Database className="w-5 h-5 text-gray-500" /> Database Diagnostics
          </h2>
          <p className="text-sm text-gray-600">
            View statistics for your offline database (IndexedDB) and pending synchronizations.
          </p>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
            <div className="p-3 bg-slate-50 border rounded-lg">
              <span className="block text-gray-500 text-xs font-semibold uppercase">Trials</span>
              <span className="text-lg font-bold text-gray-800">{dbStats.TRIALS || 0}</span>
            </div>
            <div className="p-3 bg-slate-50 border rounded-lg">
              <span className="block text-gray-500 text-xs font-semibold uppercase">Projects</span>
              <span className="text-lg font-bold text-gray-800">{dbStats.PROJECTS || 0}</span>
            </div>
            <div className="p-3 bg-slate-50 border rounded-lg">
              <span className="block text-gray-500 text-xs font-semibold uppercase">Formulations</span>
              <span className="text-lg font-bold text-gray-800">{dbStats.FORMULATIONS || 0}</span>
            </div>
            <div className="p-3 bg-slate-50 border rounded-lg">
              <span className="block text-gray-500 text-xs font-semibold uppercase">Ingredients</span>
              <span className="text-lg font-bold text-gray-800">{dbStats.INGREDIENTS || 0}</span>
            </div>
            <div className="p-3 bg-slate-50 border rounded-lg">
              <span className="block text-gray-500 text-xs font-semibold uppercase">Pending Sync Queue</span>
              <span className={`text-lg font-bold ${dbStats.SYNC_QUEUE > 0 ? "text-amber-600" : "text-emerald-600"}`}>
                {dbStats.SYNC_QUEUE || 0}
              </span>
            </div>
            <div className="p-3 bg-slate-50 border rounded-lg">
              <span className="block text-gray-500 text-xs font-semibold uppercase">Conflicts</span>
              <span className={`text-lg font-bold ${dbStats.CONFLICTS > 0 ? "text-red-600" : "text-gray-800"}`}>
                {dbStats.CONFLICTS || 0}
              </span>
            </div>
          </div>

          {/* ── Offline Storage Health ── */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-gray-800">Offline Storage Health</h3>
                <p className="text-xs text-gray-500">
                  {storageHealth.supported
                    ? `${(storageHealth.usedBytes / (1024 * 1024)).toFixed(1)} MB used of ${(storageHealth.quotaBytes / (1024 * 1024)).toFixed(0)} MB (${storageHealth.percent}%)`
                    : "Browser quota estimate unavailable on this device"}
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs font-medium text-gray-600">
                <span>Cached Photos: <strong className="text-gray-800">{dbStats.PHOTOS || 0}</strong></span>
                <span>Pending Sync: <strong className={dbStats.SYNC_QUEUE > 0 ? "text-amber-600" : "text-emerald-600"}>{dbStats.SYNC_QUEUE || 0}</strong></span>
              </div>
            </div>

            <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  storageHealth.percent > 85
                    ? "bg-red-500"
                    : storageHealth.percent >= 70
                    ? "bg-amber-500"
                    : "bg-emerald-500"
                }`}
                style={{ width: `${Math.max(storageHealth.supported ? 2 : 0, storageHealth.percent)}%` }}
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={cleaningStorage}
                onClick={async () => {
                  if (!(await confirm("Remove locally cached trial photos older than 30 days? Pending uploads and cloud photos in Google Drive are never deleted.", { title: "Clean Old Cached Photos", confirmLabel: "Clean Photos" }))) return;
                  setCleaningStorage(true);
                  try {
                    const removed = await cleanupOldPhotos(30);
                    await refreshStorageStats();
                    toast(`Cleaned ${removed} old cached photo(s) (30+ days)`, "success");
                  } catch (err) {
                    toast("Failed to clean cached photos: " + err.message, "error");
                  } finally {
                    setCleaningStorage(false);
                  }
                }}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg transition disabled:opacity-50"
              >
                Clean Old Cached Photos (30+ days)
              </button>
              <button
                type="button"
                disabled={cleaningStorage}
                onClick={async () => {
                  if (!(await confirm("Prune completed sync history older than 14 days? Unsynced or failed items will be preserved.", { title: "Prune Completed Sync History", confirmLabel: "Prune History" }))) return;
                  setCleaningStorage(true);
                  try {
                    const removed = await cleanupCompletedSyncItems(14);
                    await refreshStorageStats();
                    toast(`Pruned ${removed} completed sync record(s)`, "success");
                  } catch (err) {
                    toast("Failed to prune sync history: " + err.message, "error");
                  } finally {
                    setCleaningStorage(false);
                  }
                }}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg transition disabled:opacity-50"
              >
                Prune Completed Sync History
              </button>
            </div>
          </div>

          <div className="flex gap-3 mt-2 flex-wrap">
            <button
              onClick={async () => {
                try {
                  await refreshStorageStats();
                  toast("Database statistics refreshed");
                } catch (err) {
                  toast("Failed to refresh database stats: " + err.message, "error");
                }
              }}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-lg transition"
            >
              Refresh Statistics
            </button>
            <button
              onClick={async () => {
                if (!(await confirm("CRITICAL WARNING: This will clear all locally saved trials, projects, and formulations from this browser. Any unsynced changes in the queue will be lost. Proceed?", { title: 'Clear Local Database', confirmLabel: 'Clear All', variant: 'danger' }))) return;
                try {
                  await clearAllStores();
                  toast("IndexedDB database reset successful", "success");
                  const stats = await getDBStats();
                  setDbStats(stats);
                } catch (err) {
                  toast("Failed to clear database: " + err.message, "error");
                }
              }}
              className="px-4 py-2 bg-red-50 hover:bg-red-100 border border-red-200 text-red-600 text-sm font-semibold rounded-lg transition flex items-center gap-1.5"
            >
              <Trash2 className="w-4 h-4" /> Clear/Reset Cache Safeguard
            </button>
          </div>
        </div>

        {/* ── Legacy Data Migration ── */}
        {isAdminUser && (
          <div className="bg-white p-6 rounded-lg shadow space-y-4">
            <h2 className="text-xl font-semibold text-gray-700 mb-1 flex items-center gap-2">
              <FileSearch className="w-5 h-5 text-blue-500" /> Legacy Data Migration
            </h2>
            <p className="text-sm text-gray-600">
              Analyze and migrate legacy records that lack proper category assignments. 
              Prevents all uncategorized data from defaulting to 'herbicide' category.
            </p>

            {loadingMigrationAnalysis ? (
              <div className="flex items-center gap-3 p-4 bg-gray-50 rounded-lg">
                <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600"></div>
                <span className="text-sm text-gray-600">Analyzing legacy data...</span>
              </div>
            ) : migrationAnalysis?.hasLegacyData ? (
              <div className="space-y-4">
                {/* Migration Status Cards */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg">
                    <span className="block text-red-500 text-xs font-semibold uppercase">Legacy Records</span>
                    <span className="text-lg font-bold text-red-600">{migrationAnalysis.legacyRecordCount}</span>
                  </div>
                  <div className="p-3 bg-green-50 border border-green-200 rounded-lg">
                    <span className="block text-green-600 text-xs font-semibold uppercase">High Confidence</span>
                    <span className="text-lg font-bold text-green-600">{migrationAnalysis.highConfidenceCount}</span>
                  </div>
                  <div className="p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
                    <span className="block text-yellow-600 text-xs font-semibold uppercase">Needs Review</span>
                    <span className="text-lg font-bold text-yellow-600">{migrationAnalysis.needsReviewCount}</span>
                  </div>
                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg">
                    <span className="block text-blue-600 text-xs font-semibold uppercase">Collections</span>
                    <span className="text-lg font-bold text-blue-600">{migrationAnalysis.collectionsAffected.length}</span>
                  </div>
                </div>

                {/* Migration Actions */}
                <div className="flex gap-3 flex-wrap">
                  <button
                    onClick={handleOpenMigrationModal}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg transition flex items-center gap-2"
                  >
                    <FileSearch className="w-4 h-4" />
                    Open Migration Tool
                  </button>
                  
                  {migrationAnalysis.highConfidenceCount > 0 && (
                    <button
                      onClick={async () => {
                        if (!(await confirm(`Auto-migrate ${migrationAnalysis.highConfidenceCount} high-confidence records?`, { title: 'Auto-Migrate Records', confirmLabel: 'Migrate' }))) return;
                        
                        try {
                          const { LegacyMigrationService } = await import('../services/legacyMigrationService.js');
                          const result = await LegacyMigrationService.performAutoMigration(getAppState, 'high');
                          
                          if (result.success) {
                            toast(`Successfully migrated ${result.applied} records`, 'success');
                            handleMigrationApplied([]);
                          } else {
                            toast(`Migration failed: ${result.error}`, 'error');
                          }
                        } catch (error) {
                          toast(`Migration error: ${error.message}`, 'error');
                        }
                      }}
                      className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white text-sm font-semibold rounded-lg transition flex items-center gap-2"
                    >
                      <Zap className="w-4 h-4" />
                      Auto-Migrate ({migrationAnalysis.highConfidenceCount})
                    </button>
                  )}
                </div>

                {/* Affected Collections */}
                {migrationAnalysis.collectionsAffected.length > 0 && (
                  <div className="p-4 bg-gray-50 rounded-lg">
                    <span className="text-sm font-medium text-gray-700">Affected Collections: </span>
                    <span className="text-sm text-gray-600">
                      {migrationAnalysis.collectionsAffected.join(', ')}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-3 p-4 bg-green-50 border border-green-200 rounded-lg">
                <CheckCircle className="w-5 h-5 text-green-600" />
                <div className="text-sm">
                  <span className="font-medium text-green-800">No legacy data found.</span>
                  <span className="text-green-700"> All records have proper category assignments.</span>
                </div>
              </div>
            )}

            {migrationAnalysis?.error && (
              <div className="p-4 bg-red-50 border border-red-200 rounded-lg">
                <div className="flex items-center gap-2 text-red-600">
                  <AlertTriangle className="w-5 h-5" />
                  <span className="font-medium">Analysis Error</span>
                </div>
                <p className="text-red-700 mt-1 text-sm">{migrationAnalysis.error}</p>
              </div>
            )}
          </div>
        )}

        <div className="bg-white p-5 rounded-xl shadow-sm border border-slate-100">
          <h3 className="font-bold text-slate-800 mb-3 flex items-center gap-2">
            <Info className="w-4 h-4 text-slate-500" /> Account
          </h3>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold text-slate-700">
                {(() => {
                  const raw = user?.Name || user?.Username || user?.username || "Unknown User";
                  const clean = raw.includes('@') ? raw.split('@')[0] : raw;
                  return clean.charAt(0).toUpperCase() + clean.slice(1);
                })()}
              </p>
              <p className="text-xs text-slate-400">
                {user?.Role || user?.role || "Researcher"} ·{" "}
                {(() => {
                  const raw = state.auth?.username || "";
                  const clean = raw.includes('@') ? raw.split('@')[0] : raw;
                  return clean.charAt(0).toUpperCase() + clean.slice(1);
                })()}
              </p>
            </div>
            <button
              onClick={handleLogout}
              className="flex items-center gap-2 px-4 py-2 bg-red-50 text-red-600 border border-red-100 rounded-lg text-sm font-semibold hover:bg-red-100 transition"
            >
              <LogOut className="w-4 h-4" /> Log Out
            </button>
          </div>
        </div>

        {/* ── Troubleshooting ── */}
        <div className="bg-white p-6 rounded-lg shadow">
          <h2 className="text-xl font-semibold text-gray-700 mb-1 flex items-center gap-2">
            <Wrench className="w-5 h-5 text-gray-500" /> Troubleshooting
          </h2>
          <p className="text-sm text-gray-600 mb-4">
            If you are experiencing issues, clear the application cache and
            perform a hard reload.
          </p>
          <button
            onClick={handleClearCacheReload}
            className="bg-red-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-red-700 transition"
          >
            Clear Cache &amp; Reload App
          </button>
        </div>

        <div className="text-center py-2 text-xs text-slate-300">
          Miklens Trial Manager · React v{React.version} · Build{" "}
          {new Date().getFullYear()}
        </div>
      </div>

      {/* Legacy Data Migration Modal */}
      {migrationModalOpen && (
        <React.Suspense fallback={null}>
          <LegacyDataMigrationModal
            isOpen={migrationModalOpen}
            onClose={() => setMigrationModalOpen(false)}
            onApplyMigration={handleMigrationApplied}
            state={getAppState() || state}
            updateState={updateState}
          />
        </React.Suspense>
      )}

      {/* Drive Migration Modal */}
      {driveMigrationOpen && (
        <React.Suspense fallback={null}>
          <DriveMigrationModal
            isOpen={driveMigrationOpen}
            onClose={() => setDriveMigrationOpen(false)}
            state={state}
            updateSettings={updateSettings}
            getAppState={getAppState}
            toast={toast}
          />
        </React.Suspense>
      )}
    </div>
  );
}
