import React, { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  Camera,
  Sprout,
  Image,
  FileText,
  X,
  ScanLine,
  CheckCircle2,
  AlertTriangle,
  Repeat2,
  FlipHorizontal2,
  Loader2,
  QrCode,
  ChevronRight,
  Clock,
  MapPin,
  FlaskConical,
  User,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import QRScanner from "../components/QRScanner.jsx";
import TopBar from "../components/TopBar.jsx";
import { useTrials, useProjects, useActiveCategory, useAppActions } from "../hooks/useAppState.jsx";
import { reconcileHerbicideWeedsWithHistory, reconcileNonHerbicideTargetsWithHistory } from "../utils/weedTrackingReconciler.js";
import { buildAndMergeAiObservation } from "../utils/categoryObservationUtils.js";
import CameraCapture from "../components/CameraCapture.jsx";
import CropperModal from "../components/CropperModal.jsx";
import {
  uploadPhoto as uploadPhotoToDrive,
  updateTrial,
} from "../services/dataLayer.js";
import { getCategoryConfig, getPrimaryObservationField, getObservationPrimaryValue, computeTrialResultRating } from "../utils/categoryConfig.js";
import { compressImage } from "../utils/imageCompression.js";
import { toDatetimeLocal, formatDateTime, calculateDAA } from "../utils/dateUtils.js";
import { safeJsonParse } from "../utils/helpers.js";
import { resolvePhotoSrc, getDriveFileId } from "../utils/photoUtils.js";
import { validateEfficacyData } from "../utils/analysisUtils.js";
import { analyzePhoto, generateTextWithAI } from "../services/multiProviderAI.js";
import { requestWakeLock, releaseWakeLock, triggerHaptic } from "../utils/nativeCapabilities.js";
import { fetchObservationWeather } from "../services/weather.js";
import { saveSyncQueueOffline } from "../services/offlineStorage.js";
import { logger } from '../utils/logger.js';
import { toastService } from '../services/toastService.js';

const getAutomaticPotPrefix = (targetTrial, allTrials) => {
  if (!targetTrial || !allTrials) return '';
  const treatmentName = targetTrial.FormulationName || targetTrial.FormulationID;
  if (!treatmentName) return '';
  
  const siblingTrials = allTrials.filter(t => 
    t.ProjectID === targetTrial.ProjectID && 
    (t.FormulationName === treatmentName || t.FormulationID === treatmentName)
  );

  const parseCoords = (label) => {
    if (!label) return { row: 999, col: 999, seq: 9999 };
    const rcMatch = label.match(/R(?:ow)?\s*(\d+)\s*C(?:ol)?\s*(\d+)/i);
    if (rcMatch) {
      return { row: parseInt(rcMatch[1], 10), col: parseInt(rcMatch[2], 10), seq: 9999 };
    }
    const seqMatch = label.match(/(?:P(?:ot)?\s*)?(\d+)/i);
    if (seqMatch) {
      return { row: 999, col: 999, seq: parseInt(seqMatch[1], 10) };
    }
    return { row: 999, col: 999, seq: 9999 };
  };

  const sortedSiblings = [...siblingTrials].sort((a, b) => {
    const aCoords = parseCoords(a.PotLabel);
    const bCoords = parseCoords(b.PotLabel);
    if (aCoords.row !== bCoords.row) return aCoords.row - bCoords.row;
    if (aCoords.col !== bCoords.col) return aCoords.col - bCoords.col;
    return aCoords.seq - bCoords.seq;
  });

  const idx = sortedSiblings.findIndex(t => t.ID === targetTrial.ID);
  if (idx >= 0) {
    const potLetter = String.fromCharCode(65 + idx);
    return `Plant ${idx + 1} (Pot ${potLetter})`;
  }
  return '';
};

function parseQrData(raw) {
  if (!raw) return null;
  const str = raw.trim();
  // Try JSON first (structured QR)
  try {
    const obj = JSON.parse(str);
    return { type: "json", data: obj };
  } catch {
    /* not json */
  }

  // Check if it's a URL (App URL or Google Apps Script URL)
  if (str.startsWith('http://') || str.startsWith('https://')) {
    try {
      // Handle Google Apps Script URL format: scriptUrl?trialId=ID&spreadsheetId=ID
      if (str.includes('trialId=')) {
        const urlObj = new URL(str);
        const trialId = urlObj.searchParams.get('trialId');
        if (trialId) {
          return { type: "id", data: trialId };
        }
      }
      // Handle route-based URL format: https://domain.app/#/live/ID or https://domain.app/#live/ID or /live/ID
      const liveMatch = str.match(/live\/([a-zA-Z0-9_-]+)/);
      if (liveMatch) {
        return { type: "id", data: liveMatch[1] };
      }
    } catch (e) {
      console.warn("Failed to parse QR URL:", e);
    }
  }

  // Handle offline plain-text trial QR
  if (str.includes('MIKLENS-TRIAL') || str.includes('ID:')) {
    const match = str.match(/ID:([^\s\n]+)/);
    if (match && match[1]) {
      return { type: "id", data: match[1].trim() };
    }
  }

  // Plain trial ID
  return { type: "id", data: str };
}

function resolveTrialFromQr(parsed, trials) {
  if (!parsed || !trials?.length) return null;
  if (parsed.type === "json") {
    const d = parsed.data;
    // match by ID, or fall back to FormulationName+Date
    return (
      trials.find(
        (t) =>
          (d.ID && String(t.ID) === String(d.ID)) ||
          (d.id && String(t.ID) === String(d.id)) ||
          (d.FormulationName &&
            t.FormulationName === d.FormulationName &&
            d.Date &&
            t.Date === d.Date),
      ) || null
    );
  }
  // plain id (coerce to string to prevent numeric/string type mismatches)
  return trials.find((t) => String(t.ID) === String(parsed.data)) || null;
}

function formatDate(str) {
  if (!str) return "—";
  try {
    return new Date(str).toLocaleDateString(undefined, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return str;
  }
}

// ─── Quick-Action Modal ────────────────────────────────────────────────────────

function QuickActionModal({ trial, rawQr, onClose, onAction, activeCategory = 'herbicide' }) {
  if (!trial && !rawQr) return null;

  const categoryId = trial?.Category || activeCategory;
  const catConfig = getCategoryConfig(categoryId);
  const targetField = catConfig.targetField || 'WeedSpecies';
  const targetVal = trial ? (trial[targetField] || trial.WeedSpecies || trial.DiseaseTarget || trial.PestTarget || trial.NutrientType || trial.BiostimulantType) : '';

  const actions = [
    {
      id: "camera",
      label: "Add Photo",
      sub: "Capture general trial image",
      icon: <Camera className="w-6 h-6" />,
      bg: "bg-blue-50 hover:bg-blue-100 border-blue-200",
      iconBg: "bg-blue-500",
    },
    {
      id: "weed",
      label: categoryId === 'herbicide' ? "Identify Weeds" : categoryId === 'fungicide' ? "Identify Diseases" : categoryId === 'pesticide' ? "Identify Pests" : "Analyze Health & Vigor",
      sub: `AI ${catConfig.name} Analysis`,
      icon: <Sprout className="w-6 h-6" />,
      bg: "bg-emerald-50 hover:bg-emerald-100 border-emerald-200",
      iconBg: "bg-emerald-500",
    },
    {
      id: "gallery",
      label: "Upload from Gallery",
      sub: "Pick from device",
      icon: <Image className="w-6 h-6" />,
      bg: "bg-purple-50 hover:bg-purple-100 border-purple-200",
      iconBg: "bg-purple-500",
    },
    {
      id: "details",
      label: "View Details",
      sub: "Full trial data & history",
      icon: <FileText className="w-6 h-6" />,
      bg: "bg-slate-50 hover:bg-slate-100 border-slate-200",
      iconBg: "bg-slate-500",
    },
  ];

  return (
    <div className="fixed inset-0 bg-black/80 z-[9999] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm max-h-[90dvh] overflow-y-auto flex flex-col animate-in fade-in zoom-in duration-200">
        {/* Header */}
        <div className="px-5 py-4 border-b bg-emerald-50">
          <h3 className="font-bold text-lg text-emerald-800">
            {trial ? "Trial Found" : "QR Scanned"}
          </h3>
          <p className="text-xs text-emerald-600 mt-0.5">
            {trial
              ? "Select an action for this plot"
              : "No matching trial — raw data shown"}
          </p>
        </div>

        {/* Trial info */}
        {trial ? (
          <div className="px-5 py-3 bg-white border-b text-sm space-y-1.5">
            <div className="font-semibold text-slate-800 truncate flex items-center gap-1.5">
              <FlaskConical className="w-4 h-4 text-emerald-500 shrink-0" />
              {trial.FormulationName || "Unknown Treatment"}
            </div>
            <div className="flex gap-4 text-slate-500 flex-wrap">
              {trial.InvestigatorName && (
                <span className="flex items-center gap-1">
                  <User className="w-3.5 h-3.5" /> {trial.InvestigatorName}
                </span>
              )}
              {trial.Date && (
                <span className="flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> {formatDate(trial.Date)}
                </span>
              )}
              {trial.Location && (
                <span className="flex items-center gap-1 truncate max-w-[160px]">
                  <MapPin className="w-3.5 h-3.5" /> {trial.Location}
                </span>
              )}
            </div>
            <div className="flex gap-2 flex-wrap text-xs pt-0.5">
              {trial.Dosage && (
                <span className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">
                  {trial.Dosage}
                </span>
              )}
              {targetVal && (
                <span className="bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full truncate max-w-[180px]">
                  {targetVal}
                </span>
              )}
              <span
                className={`px-2 py-0.5 rounded-full ${trial.IsCompleted ? "bg-slate-100 text-slate-500" : "bg-amber-100 text-amber-700"}`}
              >
                {trial.IsCompleted ? "Completed" : "Ongoing"}
              </span>
            </div>
          </div>
        ) : (
          <div className="px-5 py-3 bg-amber-50 border-b text-xs text-amber-800 font-mono break-all">
            {rawQr}
          </div>
        )}

        {/* Action buttons */}
        <div className="p-4 grid grid-cols-1 gap-3">
          {actions.map((a) => (
            <button
              key={a.id}
              onClick={() => onAction(a.id, trial)}
              disabled={!trial && a.id !== "details"}
              className={`flex items-center gap-4 p-4 border rounded-xl transition group disabled:opacity-40 disabled:cursor-not-allowed ${a.bg}`}
            >
              <div
                className={`${a.iconBg} text-white p-2.5 rounded-full shadow-md group-hover:scale-110 transition-transform shrink-0`}
              >
                {a.icon}
              </div>
              <div className="text-left">
                <span className="block font-bold text-gray-800">{a.label}</span>
                <span className="block text-xs text-gray-500">{a.sub}</span>
              </div>
              <ChevronRight className="w-4 h-4 text-gray-400 ml-auto shrink-0" />
            </button>
          ))}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t bg-slate-50 flex justify-center">
          <button
            onClick={onClose}
            className="text-slate-500 hover:text-slate-700 text-sm font-medium px-4 py-2"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

// CameraModal removed in favor of standard CameraCapture component

// ─── Scan History Item ─────────────────────────────────────────────────────────

function ScanHistoryItem({ item, onRescan }) {
  return (
    <div className="flex items-start gap-3 p-3 bg-white rounded-xl border border-slate-100 shadow-sm">
      <div
        className={`mt-0.5 w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${item.matched ? "bg-emerald-100 text-emerald-600" : "bg-amber-100 text-amber-600"}`}
      >
        {item.matched ? (
          <CheckCircle2 className="w-4 h-4" />
        ) : (
          <AlertTriangle className="w-4 h-4" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-slate-800 text-sm truncate">
          {item.trialName || item.raw}
        </p>
        <p className="text-xs text-slate-400 mt-0.5">{item.time}</p>
        {item.action && (
          <span className="inline-block mt-1 text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
            {item.action}
          </span>
        )}
      </div>
      <button
        onClick={() => onRescan(item)}
        className="text-slate-400 hover:text-emerald-600 p-1"
      >
        <Repeat2 className="w-4 h-4" />
      </button>
    </div>
  );
}

// ─── Main PlotScanner Page ─────────────────────────────────────────────────────

export default function PlotScanner({ onMenuClick }) {
  const rawTrials = useTrials();
  const rawProjects = useProjects();
  const rawActiveCategory = useActiveCategory();
  const { getAppState, updateState } = useAppActions();
  const state = useMemo(
    () => ({ trials: rawTrials, projects: rawProjects, activeCategory: rawActiveCategory }),
    [rawTrials, rawProjects, rawActiveCategory]
  );
  const navigate = useNavigate();
  const galleryInputRef = useRef(null);

  const activeCategory = state.activeCategory || 'herbicide';
  const catConfig = getCategoryConfig(activeCategory);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [quickModal, setQuickModal] = useState(null); // { trial, raw }
  const [cameraModal, setCameraModal] = useState(null); // { mode, trialId }
  const [history, setHistory] = useState([]);
  const [uploadStatus, setUploadStatus] = useState(null); // { msg, type }
  const [pendingPhotoSetup, setPendingPhotoSetup] = useState(null); // { dataUrl, mimeType, trialId, mode, date, tag, label }
  const pendingGalleryTrialRef = useRef(null);
  const pendingGalleryModeRef = useRef("general");

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.classList.toggle("hide-bottom-nav", Boolean(pendingPhotoSetup || quickModal));
    return () => {
      document.body.classList.remove("hide-bottom-nav");
    };
  }, [pendingPhotoSetup, quickModal]);

  // Cropper modal state variables
  const [cropperOpen, setCropperOpen] = useState(false);
  // Screen Wake Lock: Keep display awake when scanning or taking photos in the field
  React.useEffect(() => {
    if (scannerOpen || cameraModal) {
      requestWakeLock();
    } else {
      releaseWakeLock();
    }
    return () => {
      releaseWakeLock();
    };
  }, [scannerOpen, cameraModal]);

  // ── AUTOMATIC DRIVE PHOTO RECONCILER (Fail-safe for scanner photos) ──
  const reconcileUnuploadedPhotos = useCallback(() => {
    const trials = getAppState().trials || [];
    const currentQueue = getAppState().syncQueue || [];
    const queuedTempIds = new Set(
      currentQueue.map(q => q.photo?.tempId || q.id).filter(Boolean)
    );

    const newQueueItems = [];

    trials.forEach(trial => {
      ['PhotoURLs', 'WeedPhotosJSON'].forEach(field => {
        const photos = safeJsonParse(trial[field], []);
        photos.forEach(pObj => {
          if (!pObj) return;
          const urlStr = String(pObj.url || pObj.src || '');
          const hasDriveUrl = Boolean(
            pObj.driveId ||
            urlStr.includes('drive.google.com') ||
            urlStr.includes('googleusercontent.com') ||
            (urlStr.startsWith('http') && !urlStr.includes('localhost'))
          );
          const hasLocalData = (pObj.fileData && pObj.fileData.length > 50) || (urlStr.startsWith('data:image'));

          if (!hasDriveUrl && hasLocalData) {
            const tempId = pObj.tempId || `heal_scan_${trial.ID}_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
            if (!queuedTempIds.has(tempId) && !queuedTempIds.has(`sync_${tempId}`)) {
              queuedTempIds.add(tempId);
              queuedTempIds.add(`sync_${tempId}`);
              const syncItem = {
                id: `sync_${tempId}`,
                type: field === 'WeedPhotosJSON' ? 'weed_upload' : 'general_upload',
                status: 'pending',
                trialId: trial.ID,
                timestamp: Date.now(),
                photo: {
                  tempId: tempId,
                  fileData: pObj.fileData || pObj.url,
                  mimeType: 'image/jpeg',
                  fileName: `reconciled_scan_${trial.ID}_${Date.now()}.jpg`,
                  date: pObj.date || trial.Date || new Date().toISOString().split('T')[0],
                  label: pObj.label || 'Recovered Field Photo'
                },
                attempts: 0
              };
              newQueueItems.push(syncItem);
            }
          }
        });
      });
    });

    if (newQueueItems.length > 0) {
      logger.log(`[DriveReconciler-PlotScanner] Auto-healed ${newQueueItems.length} photo(s) missing Drive URLs. Queuing for upload...`);
      const updatedQueue = [...currentQueue, ...newQueueItems];
      updateState({ syncQueue: updatedQueue });
      saveSyncQueueOffline(updatedQueue).catch(console.error);
      if (typeof window !== 'undefined' && typeof window.processSyncQueue === 'function') {
        setTimeout(() => window.processSyncQueue(), 500);
      }
    }
  }, [getAppState, updateState]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      reconcileUnuploadedPhotos();
    }, 2000);

    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && (document.hidden || document.body?.classList?.contains('camera-active'))) {
        return;
      }
      if (navigator.onLine) {
        reconcileUnuploadedPhotos();
      }
    }, 60000); // Check every 60 seconds when visible

    const handleOnline = () => {
      setTimeout(() => reconcileUnuploadedPhotos(), 1000);
    };

    window.addEventListener('online', handleOnline);

    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
    };
  }, [reconcileUnuploadedPhotos]);

  const [cropSource, setCropSource] = useState(null);
  const cropCallbackRef = useRef(null);

  const openCropperFor = (dataUrl, callback) => {
    setCropSource(dataUrl);
    cropCallbackRef.current = callback;
    setCropperOpen(true);
  };

  const handleCropComplete = async (croppedUrl) => {
    setCropperOpen(false);
    setCropSource(null);
    if (cropCallbackRef.current) {
      const cb = cropCallbackRef.current;
      cropCallbackRef.current = null;
      let finalUrl = croppedUrl;
      try {
        // Preserves full 0.95 quality; skips re-encoding if already JPEG <= 1920px
        finalUrl = await compressImage(croppedUrl, 1920, 0.95);
      } catch (err) {
        console.warn('[PlotScanner] Crop compression failed:', err);
      }
      cb(finalUrl);
    }
  };

  // ── Scan result handler ───────────────────────────────────────────────────
  const handleScan = useCallback(
    async (raw) => {
      setScannerOpen(false);
      const parsed = parseQrData(raw);
      let trial = resolveTrialFromQr(parsed, state.trials);

      // Perform offline cache lookup in Dexie DB if not found in memory
      if (!trial && parsed?.data) {
        try {
          const { db } = await import('../services/dexieDB.js');
          const offlineTrial = await db.trials.get(String(parsed.data));
          if (offlineTrial && (offlineTrial.Category || 'herbicide').toLowerCase() === (activeCategory || 'herbicide').toLowerCase()) {
            trial = offlineTrial;
          }
        } catch (err) {
          console.warn('Failed offline Dexie DB lookup:', err);
        }
      }

      if (trial) {
        // Haptic feedback vibration
        if ('vibrate' in navigator) {
          navigator.vibrate(200);
        }
        // Synth confirmation beep using Web Audio API
        try {
          const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.type = 'sine';
          osc.frequency.setValueAtTime(880, audioCtx.currentTime); // A5 note
          gain.gain.setValueAtTime(0.1, audioCtx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.15);
          osc.start();
          osc.stop(audioCtx.currentTime + 0.15);
        } catch (err) {
          console.warn('Web Audio beep failed:', err);
        }
      }

      const now = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });

      setHistory((prev) => [
        {
          raw,
          trialName: trial?.FormulationName || null,
          matched: !!trial,
          time: now,
          action: null,
          trialId: trial?.ID || null,
        },
        ...prev.slice(0, 9),
      ]);

      setQuickModal({ trial, raw });
    },
    [state.trials],
  );

  // ── Quick action handler ──────────────────────────────────────────────────
  const handleAction = useCallback(
    (actionId, trial) => {
      setQuickModal(null);

      if (actionId === "details") {
        if (trial) {
          navigate(`/trials?focus=${encodeURIComponent(trial.ID)}`);
        }
        return;
      }

      if (!trial) return;

      if (actionId === "camera") {
        setCameraModal({ mode: "general", trialId: trial.ID });
        return;
      }
      if (actionId === "weed") {
        setCameraModal({ mode: "weed", trialId: trial.ID });
        return;
      }
      if (actionId === "gallery") {
        pendingGalleryTrialRef.current = trial.ID;
        pendingGalleryModeRef.current = "general";
        galleryInputRef.current?.click();
        return;
      }
    },
    [navigate],
  );

  const updatePhotoAiStatus = useCallback(async (trialId, photoSrc, status, errorMsg = '', aiData = null, photoKey = 'PhotoURLs') => {
    const currentTrials = getAppState().trials || [];
    const trial = currentTrials.find(t => t.ID === trialId);
    if (!trial) return;
    const photos = safeJsonParse(trial[photoKey], []);
    const updatedPhotos = photos.map(p => {
      const src = resolvePhotoSrc(p);
      if (src === photoSrc || p.tempId === photoSrc) {
        const updated = { ...p, aiStatus: status, aiError: errorMsg };
        if (aiData) {
          updated.aiData = aiData;
        }
        return updated;
      }
      return p;
    });
    const patch = { ID: trial.ID, [photoKey]: JSON.stringify(updatedPhotos) };
    const updatedTrial = { ...trial, ...patch };
    updateState({ trials: currentTrials.map(t => t.ID === trialId ? updatedTrial : t) });
    try {
      await updateTrial(patch, getAppState);
    } catch (e) {
      console.error('Failed to update photo AI status:', e);
    }
  }, [getAppState, updateState]);

  const createObservationFromAI = async (trial, daa, aiData, obsDate = null, photoUrl = null, weatherData = null) => {
    const latestTrial = getAppState().trials.find(t => t.ID === trial.ID) || trial;
    const trialCat = latestTrial.Category || activeCategory;
    const catConfig = getCategoryConfig(trialCat);
    const isHerbicide = trialCat === 'herbicide';
    const existingEfficacyData = validateEfficacyData(safeJsonParse(latestTrial.EfficacyDataJSON, []), trialCat);

    const {
      efficacyData,
      isInvalidImage,
      skippedInvalidMerge,
      resultRating,
      targetsString,
    } = buildAndMergeAiObservation({
      trial: latestTrial,
      daa,
      aiData,
      obsDate,
      photoUrl,
      weatherData,
      existingEfficacyData,
      categoryId: trialCat,
      allTrials: getAppState().trials || [],
    });

    if (isInvalidImage) {
      toastService.show({
        msg: '⚠️ Non-plot image detected (commercial product/packaging). Observation precluded from efficacy metrics.',
        type: 'warning',
      });
    }
    if (skippedInvalidMerge) {
      console.warn('Skipping non-plot photo merge into existing valid observation at DAA', daa);
      return;
    }

    const targetField = catConfig.targetField || 'WeedSpecies';

    const updated = {
      ...latestTrial,
      EfficacyDataJSON: JSON.stringify(efficacyData),
      Result: resultRating,
      [targetField]: targetsString,
      ...(isHerbicide ? { WeedSpecies: targetsString } : {}),
      ...(Number(daa) === 0 ? {
        ApplicationTiming: latestTrial.ApplicationTiming || aiData.applicationTiming || '',
        WeedGrowthStage: latestTrial.WeedGrowthStage || aiData.overallWeedGrowthStage || ''
      } : {})
    };

    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });

    const patch = {
      ID: latestTrial.ID,
      EfficacyDataJSON: updated.EfficacyDataJSON,
      Result: updated.Result,
      [targetField]: updated[targetField],
      ...(isHerbicide ? { WeedSpecies: updated.WeedSpecies } : {}),
      ...(Number(daa) === 0 ? {
        ApplicationTiming: updated.ApplicationTiming,
        WeedGrowthStage: updated.WeedGrowthStage
      } : {})
    };

    try {
      await updateTrial(patch, getAppState);
    } catch (e) {
      console.error('Failed to save AI observation:', e);
    }
  };

  // ── Photo upload (add to trial state + queue sync) ────────────────────────
  const handlePhotoUpload = useCallback(
    async (dataUrl, mimeType, trialId, mode, customDate, customTag, customLabel) => {
      setUploadStatus({ msg: "Saving photo…", type: "info" });
      
      let finalDataUrl = dataUrl;
      let finalMimeType = mimeType;
      try {
        finalDataUrl = await compressImage(dataUrl, 1920, 0.95);
        finalMimeType = 'image/jpeg';
      } catch (err) {
        console.warn("Failed to compress image, using original", err);
      }

      const appState = getAppState();
      const trial = appState.trials?.find((t) => t.ID === trialId) || (quickModal?.trial?.ID === trialId ? quickModal.trial : null);
      if (!trial) {
        setUploadStatus({ msg: "Trial not found.", type: "error" });
        setTimeout(() => setUploadStatus(null), 3000);
        return;
      }

      const isWeed = mode === "weed";
      // YYYY-MM-DD date format
      const photoDate = customDate ? customDate.split("T")[0] : new Date().toISOString().split("T")[0];
      const photoLabel = customLabel || (isWeed ? "Weed Photo" : "Field Observation");
      const photoTagValue = customTag || (isWeed ? "Weed Photo" : "Whole Canopy");
      const photoKey = isWeed ? "WeedPhotosJSON" : "PhotoURLs";
      const existing = (() => {
        try {
          return JSON.parse(trial[photoKey] || "[]");
        } catch {
          return [];
        }
      })();
      const tempId = `scan_${Date.now()}`;
      const optimisticEntry = {
        tempId,
        fileData: finalDataUrl,
        mimeType: finalMimeType,
        date: photoDate,
        label: photoLabel,
        tag: photoTagValue,
        aiStatus: 'pending'
      };

      const optimisticList = [...existing, optimisticEntry];
      const optimisticTrial = {
        ...trial,
        [photoKey]: JSON.stringify(optimisticList),
      };
      updateState({
        trials: (appState.trials || []).map((t) =>
          t.ID === trialId ? optimisticTrial : t,
        ),
      });

      // Construct folderPath for Google Drive hierarchical routing
      const project = appState.projects?.find((p) => p.ID === trial.ProjectID);
      const projectName = project ? project.Name : 'Ungrouped Projects';
      const dosageSuffix = trial.Dosage ? ` (${trial.Dosage})` : '';
      const idSuffix = trial.ID ? ` - ${String(trial.ID).slice(-5)}` : '';
      const trialNameWithDate = `${trial.FormulationName || 'Unknown Formulation'}${dosageSuffix} (${trial.Date ? trial.Date.split('T')[0] : photoDate})${idSuffix}`.trim();
      
      const rawCategory = trial.Category || project?.Category || appState?.activeCategory || 'herbicide';
      const categoryLower = String(rawCategory).trim().toLowerCase();
      const categoryName = categoryLower === 'herbicide' ? 'Herbicide' :
                           categoryLower === 'fungicide' ? 'Fungicide' :
                           categoryLower === 'pesticide' ? 'Pesticide' :
                           categoryLower === 'nutrition' ? 'Nutrition' :
                           categoryLower === 'biostimulant' ? 'Biostimulant' :
                           categoryLower.charAt(0).toUpperCase() + categoryLower.slice(1);

      const userName = String(
        appState?.auth?.user?.Name || 
        appState?.auth?.user?.Username || 
        appState?.auth?.Name || 
        appState?.auth?.Username || 
        trial.InvestigatorName || 
        'Default User'
      ).trim() || 'Default User';

      const folderPath = [categoryName, userName, projectName, trialNameWithDate];
      let driveUrl = null;

      try {
        const driveResult = await uploadPhotoToDrive(
          {
            trialId,
            fileData: finalDataUrl,
            mimeType: finalMimeType,
            fileName: `scan_${trialId}_${Date.now()}.jpg`,
            isWeed,
            label: photoLabel,
            date: photoDate,
            tag: photoTagValue,
            folderPath,
          },
          getAppState,
        );

        driveUrl = driveResult?.url || driveResult?.fileUrl || null;
        let driveFileId = driveResult?.id || (driveUrl ? getDriveFileId(driveUrl) : null);

        if (driveResult?._errType) {
          console.warn(`[PlotScanner] Direct photo upload encountered ${driveResult._errType}: ${driveResult.message}. Auto-queuing into persistent background sync queue...`);
          const fallbackSyncItem = {
            id: `sync_${tempId}`,
            type: isWeed ? 'weed_upload' : 'general_upload',
            status: 'pending',
            trialId,
            timestamp: Date.now(),
            photo: {
              tempId,
              fileData: finalDataUrl,
              mimeType: finalMimeType,
              fileName: `scan_${trialId}_${Date.now()}.jpg`,
              date: photoDate,
              label: photoLabel
            },
            attempts: 0
          };
          const currentQueue = getAppState().syncQueue || [];
          const nextQueue = [...currentQueue.filter(i => i.id !== fallbackSyncItem.id), fallbackSyncItem];
          updateState({ syncQueue: nextQueue });
          saveSyncQueueOffline(nextQueue).catch(console.error);

          if (typeof window !== 'undefined' && typeof window.processSyncQueue === 'function') {
            setTimeout(() => window.processSyncQueue(), 500);
          }
        }

        const finalEntry = driveUrl
          ? { url: driveUrl, driveId: driveFileId, date: photoDate, label: photoLabel, tag: photoTagValue, identifications: [], aiStatus: 'pending' }
          : { tempId, fileData: finalDataUrl, mimeType: finalMimeType, date: photoDate, label: photoLabel, tag: photoTagValue, identifications: [], aiStatus: 'pending' };
        
        // Fetch fresh trial from state to avoid overwriting photos added concurrently, and strip optimistic placeholder
        const latestTrial = (getAppState().trials || []).find((t) => t.ID === trialId) || trial;
        const currentList = safeJsonParse(latestTrial[photoKey], []).filter(p => p.tempId !== tempId);
        const isDup = currentList.some(p => 
          (driveUrl && p.url === driveUrl) ||
          (driveFileId && (p.driveId === driveFileId || p.fileId === driveFileId))
        );
        if (!isDup) {
          currentList.push(finalEntry);
        }
        const persistedTrial = {
          ...latestTrial,
          [photoKey]: JSON.stringify(currentList),
        };

        updateState({
          trials: (getAppState().trials || []).map((t) =>
            t.ID === trialId ? persistedTrial : t,
          ),
        });
        await updateTrial(
          { ID: trialId, [photoKey]: persistedTrial[photoKey] },
          getAppState,
        );

        setUploadStatus({
          msg: `Photo saved. Starting AI analysis...`,
          type: "info",
        });

        // Calculate Days After Application (DAA)
        const daa = calculateDAA(photoDate, trial.Date);

        // Fetch scientific observation microclimate + cumulative interval metrics
        let weatherInfo = null;
        const targetLat = trial.Lat;
        const targetLon = trial.Lon;
        if (targetLat && targetLon) {
          weatherInfo = await fetchObservationWeather(targetLat, targetLon, photoDate, trial.Date, getAppState).catch(() => null);
        } else if (typeof navigator !== 'undefined' && navigator.geolocation) {
          weatherInfo = await new Promise((resolve) => {
            navigator.geolocation.getCurrentPosition(
              async (pos) => {
                const res = await fetchObservationWeather(pos.coords.latitude.toFixed(8), pos.coords.longitude.toFixed(8), photoDate, trial.Date, getAppState).catch(() => null);
                resolve(res);
              },
              () => {
                console.warn('Geolocation denied — weather not fetched');
                resolve(null);
              },
              {
                enableHighAccuracy: true,
                timeout: 8000,
                maximumAge: 60000
              }
            );
          });
        }

        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          await updatePhotoAiStatus(trial.ID, driveUrl || finalDataUrl, 'pending', 'Queued for AI analysis when online', null, photoKey);
          setUploadStatus({
            msg: 'Saved offline! AI analysis will run automatically when online.',
            type: 'info',
          });
          setTimeout(() => setUploadStatus(null), 5000);
          return;
        }

        // Run Gemini AI analysis
        await updatePhotoAiStatus(trial.ID, driveUrl || finalDataUrl, 'processing', '', null, photoKey);
        const analyzePromise = analyzePhoto(finalDataUrl, {
          treatment: trial.FormulationName,
          daa,
          rep: trial.Replication || 1,
          category: trial.Category || activeCategory,
          photoTag: photoTagValue,
          trial
        }, (msg) => {
          setUploadStatus({ msg, type: "info" });
        });
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('AI analysis timed out after 60s')), 60000)
        );
        const result = await Promise.race([analyzePromise, timeoutPromise]);

        if (result.success) {
          await createObservationFromAI(trial, daa, result.data, photoDate, driveUrl || finalDataUrl, weatherInfo);
          await updatePhotoAiStatus(trial.ID, driveUrl || finalDataUrl, 'completed', '', result.data, photoKey);
          
          setUploadStatus({
            msg: `AI complete! Logged observation at DAA ${daa}`,
            type: "success",
          });
          setHistory((prev) =>
            prev.map((h, i) =>
              i === 0
                ? { ...h, action: `AI observation logged (DAA ${daa})` }
                : h,
            ),
          );
        } else {
          await updatePhotoAiStatus(trial.ID, driveUrl || finalDataUrl, 'failed', result.error || 'AI analysis skipped', null, photoKey);
          setUploadStatus({
            msg: `Photo saved, but AI analysis skipped: ${result.error}`,
            type: "warning",
          });
        }
      } catch (err) {
        console.error("Photo upload/analysis error:", err);
        await updatePhotoAiStatus(trial.ID, driveUrl || finalDataUrl, 'failed', err?.message || 'Photo analysis failed', null, photoKey).catch(() => {});
        setUploadStatus({
          msg: `Error saving or analyzing photo: ${err.message}`,
          type: "error",
        });
      }
      setTimeout(() => setUploadStatus(null), 5000);
    },
    [getAppState, updateState, activeCategory, updatePhotoAiStatus, createObservationFromAI],
  );

  // ── Camera capture callback ───────────────────────────────────────────────
  const handleCapture = useCallback(
    async (dataUrl, mode) => {
      const { trialId } = cameraModal || {};
      setCameraModal(null);
      if (!trialId) return;

      const defaultLabel = mode === 'weed' ? 'Weed Photo' : 'Field Observation';
      openCropperFor(dataUrl, (croppedUrl) => {
        setPendingPhotoSetup({
          dataUrl: croppedUrl,
          mimeType: "image/jpeg",
          trialId,
          mode,
          date: toDatetimeLocal(new Date()),
          tag: "",
          label: defaultLabel
        });
      });
    },
    [cameraModal],
  );

  // ── Gallery selection ─────────────────────────────────────────────────────
  const handleGalleryChange = useCallback(
    async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = "";
      const trialId = pendingGalleryTrialRef.current;
      const mode = pendingGalleryModeRef.current || "general";
      if (!trialId) return;

      const reader = new FileReader();
      reader.onload = async (ev) => {
        const defaultLabel = mode === 'weed' ? 'Weed Photo' : 'Field Observation';
        openCropperFor(ev.target.result, (croppedUrl) => {
          setPendingPhotoSetup({
            dataUrl: croppedUrl,
            mimeType: "image/jpeg",
            trialId,
            mode,
            date: toDatetimeLocal(new Date()),
            tag: "",
            label: defaultLabel
          });
        });
      };
      reader.readAsDataURL(file);
    },
    [],
  );

  const handleRescan = useCallback(
    (item) => {
      if (item.trialId) {
        const trial = state.trials.find(
          (t) => t.ID === item.trialId && ((t.Category || 'herbicide').toLowerCase() === (activeCategory || 'herbicide').toLowerCase())
        );
        setQuickModal({ trial: trial || null, raw: item.raw });
      } else {
        setScannerOpen(true);
      }
    },
    [state.trials, activeCategory],
  );

  const recentCount = history.filter((h) => h.matched).length;

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden">
      <TopBar title="Plot Scanner" onMenuClick={onMenuClick} />

      <div className="flex-1 overflow-y-auto bg-slate-50">
        {/* Upload status toast */}
        {uploadStatus && (
          <div
            className={`mx-4 mt-3 px-4 py-3 rounded-xl text-sm font-medium flex items-center gap-2 shadow
            ${
              uploadStatus.type === "success"
                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                : uploadStatus.type === "warning"
                  ? "bg-amber-50 text-amber-800 border border-amber-200"
                  : uploadStatus.type === "error"
                    ? "bg-red-50 text-red-800 border border-red-200"
                    : "bg-blue-50 text-blue-800 border border-blue-200"
            }`}
          >
            {uploadStatus.type === "success" && (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            {uploadStatus.type === "info" && (
              <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
            )}
            {uploadStatus.type === "warning" && (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            {uploadStatus.msg}
          </div>
        )}

        {/* Hero scan card */}
        <div className="p-4">
          <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-6 flex flex-col items-center text-center">
            <div className="w-20 h-20 bg-gradient-to-br from-emerald-400 to-teal-500 rounded-2xl flex items-center justify-center mb-4 shadow-lg">
              <QrCode className="w-10 h-10 text-white" />
            </div>
            <h2 className="text-xl font-bold text-slate-800 mb-1">
              Plot Scanner
            </h2>
            <p className="text-sm text-slate-500 mb-6 max-w-xs">
              Scan QR codes on field plots to instantly add photos, identify
              weeds, or view trial data.
            </p>

            <button
              onClick={() => setScannerOpen(true)}
              className="w-full max-w-xs py-4 rounded-xl font-bold text-white text-base flex items-center justify-center gap-2 shadow-lg bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 active:scale-95 transition-all"
            >
              <ScanLine className="w-5 h-5" />
              Open Camera Scanner
            </button>

            {recentCount > 0 && (
              <p className="mt-3 text-xs text-slate-400">
                {recentCount} trial{recentCount !== 1 ? "s" : ""} scanned this
                session
              </p>
            )}
          </div>
        </div>

        {/* Quick-tip info cards */}
        <div className="px-4 grid grid-cols-2 gap-3 mb-4">
          {[
            {
              icon: <Camera className="w-5 h-5 text-blue-500" />,
              bg: "bg-blue-50",
              title: "Add Photo",
              desc: "Capture trial images instantly after scanning",
            },
            {
              icon: <Sprout className="w-5 h-5 text-emerald-500" />,
              bg: "bg-emerald-50",
              title: (state.activeCategory || 'herbicide') === 'herbicide' ? "Weed ID" : (state.activeCategory || 'herbicide') === 'fungicide' ? "Disease ID" : (state.activeCategory || 'herbicide') === 'pesticide' ? "Pest ID" : "Plant Health",
              desc: (state.activeCategory || 'herbicide') === 'herbicide' ? "AI-powered weed identification from photo" : (state.activeCategory || 'herbicide') === 'fungicide' ? "AI-powered disease identification from photo" : (state.activeCategory || 'herbicide') === 'pesticide' ? "AI-powered pest identification from photo" : "AI-powered plant health and vigor analysis",
            },
            {
              icon: <Image className="w-5 h-5 text-purple-500" />,
              bg: "bg-purple-50",
              title: "Gallery",
              desc: "Upload existing photos from your device",
            },
            {
              icon: <FileText className="w-5 h-5 text-slate-500" />,
              bg: "bg-slate-50",
              title: "View Details",
              desc: "Open full trial data and history",
            },
          ].map((c, i) => (
            <div
              key={i}
              className={`${c.bg} rounded-xl p-3 border border-slate-100`}
            >
              <div className="mb-1">{c.icon}</div>
              <p className="font-semibold text-slate-700 text-sm">{c.title}</p>
              <p className="text-xs text-slate-500 mt-0.5 leading-snug">
                {c.desc}
              </p>
            </div>
          ))}
        </div>

        {/* Scan history */}
        {history.length > 0 && (
          <div className="px-4 mb-6">
            <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wide mb-3">
              Recent Scans
            </h3>
            <div className="space-y-2">
              {history.map((item, i) => (
                <ScanHistoryItem key={i} item={item} onRescan={handleRescan} />
              ))}
            </div>
          </div>
        )}

        {/* Empty history placeholder */}
        {history.length === 0 && (
          <div className="px-4 mb-6">
            <div className="bg-white rounded-2xl border border-dashed border-slate-200 p-8 text-center">
              <FlipHorizontal2 className="w-10 h-10 text-slate-300 mx-auto mb-3" />
              <p className="text-slate-400 text-sm">
                No scans yet this session
              </p>
              <p className="text-slate-400 text-xs mt-1">
                Tap the button above to scan your first plot
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Hidden gallery file input */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleGalleryChange}
      />

      {/* QR Scanner overlay */}
      <QRScanner
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={handleScan}
        continuous={false}
      />

      {/* Quick Action Modal */}
      {quickModal && (
        <QuickActionModal
          trial={state.trials?.find(t => String(t.ID) === String(quickModal.trial?.ID)) || quickModal.trial}
          rawQr={quickModal.raw}
          onClose={() => setQuickModal(null)}
          onAction={handleAction}
          activeCategory={state.activeCategory || 'herbicide'}
        />
      )}

      {/* Camera Modal for photo capture with Field Burst Mode */}
      {cameraModal && (
        <CameraCapture
          onCapture={(dataUrl) => handleCapture(dataUrl, cameraModal.mode)}
          onClose={() => setCameraModal(null)}
          initialAspectRatio="3:4"
          allowBurst={true}
          onBurstCapture={async (burstDataUrl, count) => {
            const { trialId, mode } = cameraModal;
            if (!trialId) return;
            toastService.show({ msg: `Burst #${count} captured & queued!`, type: 'info' });
            // Quick background upload with auto-tagged sequential timestamp
            const now = new Date().toISOString();
            handlePhotoUpload(
              burstDataUrl, 
              'image/jpeg', 
              trialId, 
              mode, 
              now, 
              `Burst Plot Plant ${count}`, 
              `Burst Shot ${count}`
            );
          }}
        />
      )}

      {/* Cropper Modal */}
      <CropperModal
        isOpen={cropperOpen}
        imageSrc={cropSource}
        onClose={() => {
          setCropperOpen(false);
          setCropSource(null);
          cropCallbackRef.current = null;
        }}
        onCropComplete={handleCropComplete}
      />

      {/* Photo Details Setup Modal */}
      {pendingPhotoSetup && (() => {
        const targetTrial = state.trials?.find(t => t.ID === pendingPhotoSetup.trialId);
        const proj = state.projects?.find(p => String(p.ID) === String(targetTrial?.ProjectID));
        const isPotTrial = (targetTrial?.TrialDesign === 'PotTrial' || targetTrial?.TrialDesign === 'rcbd-pot' || !!targetTrial?.PotLabel) || (proj?.Design === 'PotTrial' || proj?.Design === 'rcbd-pot');
        
        const SCIENTIFIC_FOCUS_TAGS = [
          { value: 'Whole Canopy (Standard)', label: 'Whole Canopy (Standard)', hint: 'Hold the camera parallel to the ground to avoid perspective bias for ground cover.' },
          { value: 'Leaf Close-up (Top / Adaxial)', label: 'Leaf Close-up (Top / Adaxial)', hint: 'Ensure leaf is centered and in focus. Avoid casting shadows.' },
          { value: 'Leaf Close-up (Underside / Abaxial)', label: 'Leaf Close-up (Underside / Abaxial)', hint: 'Turn the leaf over to check for rust, spores, eggs, or pests.' },
          { value: 'Leaf Close-up (New Growth)', label: 'Leaf Close-up (New Growth)', hint: 'Capture young leaves at the top of the plant to detect immobile deficiencies.' },
          { value: 'Leaf Close-up (Old Growth)', label: 'Leaf Close-up (Old Growth)', hint: 'Capture mature leaves near the bottom to detect mobile deficiencies.' },
          { value: 'Stem / Meristem Close-up', label: 'Stem / Meristem Close-up', hint: 'Focus directly on stems or node junctions.' },
          { value: 'Fruit / Produce Close-up', label: 'Fruit / Produce Close-up', hint: 'Focus closely on fruit/produce.' }
        ];

        const PREFIX_REGEX = /^(Plant \d+ \(Pot [A-Z]\)|Pot [a-zA-Z0-9_\-\s]+) - /;
        const potObsMode = proj?.PotObsMode || targetTrial?.PotObsMode || 'row-wise';
        const autoPotPrefix = isPotTrial ? getAutomaticPotPrefix(targetTrial, state.trials) : '';
        const defaultTag = isPotTrial 
          ? (autoPotPrefix 
              ? `${autoPotPrefix} - Whole Canopy (Standard)` 
              : (potObsMode === 'pot-wise' 
                  ? `Pot ${targetTrial?.PotLabel || 'Single Pot'} - Whole Canopy (Standard)`
                  : 'Plant 1 (Pot A) - Whole Canopy (Standard)'))
          : 'Whole Canopy (Standard)';
        const currentTag = pendingPhotoSetup.tag || defaultTag;

        const setupModal = (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-3 sm:p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto animate-in fade-in zoom-in duration-200">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-slate-800 flex items-center gap-2">
                  Photo details & setup
                </h3>
                <button onClick={() => setPendingPhotoSetup(null)} className="p-1.5 hover:bg-slate-100 rounded-lg"><X className="w-4 h-4" /></button>
              </div>
              
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Photo Date</label>
                <input 
                  type="datetime-local"
                  value={pendingPhotoSetup.date}
                  onChange={e => setPendingPhotoSetup(p => ({ ...p, date: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" 
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Description / Title</label>
                <input 
                  type="text"
                  value={pendingPhotoSetup.label}
                  onChange={e => setPendingPhotoSetup(p => ({ ...p, label: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" 
                />
              </div>

              {isPotTrial && potObsMode !== 'pot-wise' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Target Pot</label>
                  <select
                    value={(() => {
                      const potMatch = currentTag.match(/Plant \d+ \(Pot [A-Z]\)/);
                      return potMatch ? potMatch[0] : 'General';
                    })()}
                    onChange={e => {
                      const selectedPot = e.target.value;
                      const potMatch = currentTag.match(/Plant \d+ \(Pot [A-Z]\)/);
                      const currentFocus = potMatch ? currentTag.replace(`${potMatch[0]} - `, '') : currentTag;
                      const newTag = selectedPot === 'General' ? currentFocus : `${selectedPot} - ${currentFocus}`;
                      setPendingPhotoSetup(p => ({ ...p, tag: newTag }));
                    }}
                    className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white text-slate-800 font-medium"
                  >
                    <option value="General">General / All Pots</option>
                    {(() => {
                      let potCount = null;
                      if (targetTrial?.PotLabel) {
                        const m = targetTrial.PotLabel.match(/(\d+)\s*Pots?/i);
                        if (m) potCount = parseInt(m[1], 10);
                      }
                      if (!potCount || isNaN(potCount)) {
                        if (potObsMode === 'column-wise' && proj) {
                          const blocksCount = parseInt(proj.PotBlocks) || 3;
                          potCount = Math.floor((parseInt(proj.PotRows) || 9) / blocksCount);
                        } else if (potObsMode === 'row-wise' && proj) {
                          potCount = parseInt(proj.PotCols) || 4;
                        }
                      }
                      if (!potCount || isNaN(potCount) || potCount < 1) {
                        potCount = 3;
                      }
                      const options = [];
                      for (let idx = 0; idx < potCount; idx++) {
                        const potLetter = String.fromCharCode(65 + idx);
                        const val = `Plant ${idx + 1} (Pot ${potLetter})`;
                        options.push(
                          <option key={val} value={val}>Plant {idx + 1} (Pot {potLetter})</option>
                        );
                      }
                      return options;
                    })()}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Photo Tag / Focus Type</label>
                <select
                  value={currentTag.replace(PREFIX_REGEX, '')}
                  onChange={e => {
                    const selectedFocus = e.target.value;
                    const prefixMatch = currentTag.match(PREFIX_REGEX);
                    const prefix = prefixMatch ? prefixMatch[0] : '';
                    setPendingPhotoSetup(p => ({ ...p, tag: `${prefix}${selectedFocus}` }));
                  }}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white text-slate-800 font-medium"
                >
                  {SCIENTIFIC_FOCUS_TAGS.map(f => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>
              </div>

              {targetTrial?.Date && pendingPhotoSetup.date ? (
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-800">
                  DAA: <strong>{Math.max(0, Math.round((new Date(pendingPhotoSetup.date) - new Date(targetTrial.Date)) / 86400000))}</strong> days after application
                </div>
              ) : null}

              <div className="flex justify-end gap-3 pt-2 border-t sticky bottom-0 bg-white pb-1">
                <button onClick={() => setPendingPhotoSetup(null)} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">Cancel</button>
                <button
                  onClick={() => {
                    const { dataUrl, mimeType, trialId, mode, date, tag, label } = pendingPhotoSetup;
                    setPendingPhotoSetup(null);
                    handlePhotoUpload(dataUrl, mimeType, trialId, mode, date, tag || defaultTag, label);
                  }}
                  className="px-5 py-2 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-2"
                >
                  Save & Upload
                </button>
              </div>
            </div>
          </div>
        );
        return typeof document !== 'undefined' ? createPortal(setupModal, document.body) : setupModal;
      })()}
    </div>
  );
}
