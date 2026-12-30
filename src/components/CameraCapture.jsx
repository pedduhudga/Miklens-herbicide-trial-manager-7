import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera, X, ChevronLeft, ChevronRight, Check, Image as ImageIcon,
  Trash2, Layers, ShieldCheck, AlertTriangle, RotateCcw, ArrowRightLeft
} from 'lucide-react';
import { triggerHaptic, isNativeApp, takeNativePhoto } from '../utils/nativeCapabilities.js';
import { useConfirm } from './ConfirmDialogProvider.jsx';
import { toastService } from '../services/toastService.js';
import { useUnsavedPhotosGuard } from '../hooks/useUnsavedPhotosGuard.js';
import { saveCaptureDraft, loadCaptureDraft, clearCaptureDraft } from '../utils/captureDraftStore.js';
import safeStorage from '../utils/safeStorage.js';

/**
 * Photo-Only Native Camera Capture.
 * Zero live video stream inside the WebView — eliminates camera overheating,
 * battery drain, and WebView hangs while delivering FULL native phone camera HDR quality.
 *
 * Features:
 * - Single & Multi-Pot native camera capture (Android/iOS Capacitor or PWA camera intent)
 * - Row-wise / Column-wise plot walkthrough sorting (synced to project default & persisted)
 * - Smart pending-plot tracking (auto-advances to next uncaptured plot; deleted plots become pending & focused)
 * - Per-photo Retake (in-place replacement for that exact plot) & confirmed Delete
 * - Durable IndexedDB auto-save draft + Back/Escape/refresh/backdrop safeguards
 */

const WALK_ORDER_KEY = 'cameraWalkOrder';

const getPotColNum = (t) =>
  t?.PotCol != null && t?.PotCol !== ''
    ? Number(t.PotCol)
    : (parseInt(t?.PotLabel?.match(/C(\d+)/i)?.[1], 10) || 999);

const getPotRowNum = (t) =>
  t?.PotRow != null && t?.PotRow !== ''
    ? Number(t.PotRow)
    : (parseInt(t?.PotLabel?.match(/R(\d+)/i)?.[1], 10) || parseInt(t?.PlotNumber, 10) || 999);

function sortTrialsByWalkOrder(list, walkOrder) {
  if (!Array.isArray(list) || list.length <= 1) return Array.isArray(list) ? list : [];
  return [...list].sort((a, b) => {
    const colA = getPotColNum(a);
    const colB = getPotColNum(b);
    const rowA = getPotRowNum(a);
    const rowB = getPotRowNum(b);
    if (walkOrder === 'row') {
      if (rowA !== rowB) return rowA - rowB;
      return colA - colB;
    }
    if (colA !== colB) return colA - colB;
    return rowA - rowB;
  });
}

function getPlotBadge(t) {
  if (!t) return '';
  if (t.PotLabel) return t.PotLabel;
  if (t.PotRow && t.PotCol) return `R${t.PotRow}C${t.PotCol}`;
  if (t.PlotNumber) return `Plot ${t.PlotNumber}`;
  return '';
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => reject(reader.error || new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

function isUserCancelError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return msg.includes('cancel') || msg.includes('dismissed') || msg.includes('no image picked');
}

export default function CameraCapture({
  onClose,
  onCapture,
  onMultiCaptureDone = null,
  onBurstCapture = null,
  initialCaptures = [],
  trial = null,
  trials = [],
  onSelectTrial = null,
  initialWalkOrder = null,
}) {
  const supportsMulti = Boolean(onMultiCaptureDone || onBurstCapture);
  const { confirm } = useConfirm();
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const retakingItemIdRef = useRef(null); // When set, next captured photo replaces that exact item in place

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Walk order: 'column' | 'row' (remembers user choice in safeStorage, defaults to project mode or 'column')
  const [walkOrder, setWalkOrder] = useState(() => {
    const saved = safeStorage.getItem(WALK_ORDER_KEY);
    if (saved === 'row' || saved === 'column') return saved;
    if (initialWalkOrder === 'row' || initialWalkOrder === 'column') return initialWalkOrder;
    return 'column';
  });

  // Mount-only initialization so parent re-renders NEVER wipe active sessionCaptures
  const [captureMode, setCaptureMode] = useState(() =>
    initialCaptures && initialCaptures.length > 0 ? 'multi' : 'single'
  );
  const [sessionCaptures, setSessionCaptures] = useState(() =>
    Array.isArray(initialCaptures) ? initialCaptures : []
  );
  const [isCapturing, setIsCapturing] = useState(false);
  const [autoAdvancePot, setAutoAdvancePot] = useState(true);
  const [recoverableDraft, setRecoverableDraft] = useState(null);
  const [retakingItemId, setRetakingItemId] = useState(null);
  const isConfirmingRef = useRef(false);
  const draftSaveTimerRef = useRef(null);
  const didMountWithInitialRef = useRef(Boolean(initialCaptures && initialCaptures.length > 0));

  const nativeCapable = useMemo(() => isNativeApp(), []);

  // Dynamically sort project trials by chosen Column-wise / Row-wise order
  const sortedTrials = useMemo(() => sortTrialsByWalkOrder(trials, walkOrder), [trials, walkOrder]);

  // Track active plot by ID (never drifts when switching Row-wise ↔ Column-wise!)
  const [activeTrialId, setActiveTrialId] = useState(() => trial?.ID ?? sortedTrials[0]?.ID ?? null);

  const [prevTrialPropId, setPrevTrialPropId] = useState(trial?.ID);
  if (trial?.ID !== prevTrialPropId) {
    setPrevTrialPropId(trial?.ID);
    if (trial?.ID != null) {
      setActiveTrialId(trial.ID);
    }
  }

  // Set of trial IDs already captured in this session (for smart pending tracking)
  const capturedTrialIdSet = useMemo(() => {
    const set = new Set();
    sessionCaptures.forEach((c) => {
      const id = c?.trialId ?? c?.targetTrial?.ID;
      if (id != null && id !== '') set.add(String(id));
    });
    return set;
  }, [sessionCaptures]);

  const pendingTrials = useMemo(
    () => sortedTrials.filter((t) => !capturedTrialIdSet.has(String(t.ID))),
    [sortedTrials, capturedTrialIdSet]
  );

  const currentTrialIdx = useMemo(() => {
    if (sortedTrials.length === 0) return -1;
    const idx = sortedTrials.findIndex((t) => String(t.ID) === String(activeTrialId));
    return idx >= 0 ? idx : 0;
  }, [sortedTrials, activeTrialId]);

  const activeTrial = useMemo(() => {
    if (sortedTrials.length > 0 && currentTrialIdx >= 0) {
      return sortedTrials[currentTrialIdx];
    }
    return trial;
  }, [sortedTrials, currentTrialIdx, trial]);

  const selectTrial = useCallback(
    (nextTrial) => {
      if (!nextTrial) return;
      setActiveTrialId(nextTrial.ID);
      if (onSelectTrial) onSelectTrial(nextTrial);
    },
    [onSelectTrial]
  );

  // Switch between Column-wise and Row-wise sorting, jumping to first pending plot in that order
  const handleChangeWalkOrder = useCallback(
    (nextOrder) => {
      if (nextOrder === walkOrder) return;
      triggerHaptic('light');
      setWalkOrder(nextOrder);
      safeStorage.setItem(WALK_ORDER_KEY, nextOrder);

      const reSorted = sortTrialsByWalkOrder(trials, nextOrder);
      const nextPending = reSorted.find((t) => !capturedTrialIdSet.has(String(t.ID)));
      if (nextPending) {
        selectTrial(nextPending);
      }
      toastService.show({
        msg: nextOrder === 'row' ? 'Order: Row-wise (R1C1 → R1C2…)' : 'Order: Column-wise (R1C1 → R2C1…)',
        type: 'info',
        duration: 1600,
      });
    },
    [walkOrder, trials, capturedTrialIdSet, selectTrial]
  );

  // Find the next uncaptured plot starting right after `fromIdx` (wrapping around), or fallback to next plot
  const findNextPendingTrial = useCallback(
    (list, fromIdx, excludeIdsSet) => {
      if (!Array.isArray(list) || list.length === 0) return null;
      for (let step = 1; step <= list.length; step++) {
        const candidate = list[(fromIdx + step) % list.length];
        if (!excludeIdsSet.has(String(candidate.ID))) {
          return candidate;
        }
      }
      return list[(fromIdx + 1) % list.length];
    },
    []
  );

  // Hide mobile bottom nav & pause background sync/animations while capture sheet is open
  useEffect(() => {
    document.body.classList.add('camera-active');
    window.dispatchEvent(new Event('camera:toggle'));
    return () => {
      document.body.classList.remove('camera-active');
      window.dispatchEvent(new Event('camera:toggle'));
    };
  }, []);

  // Load any unsaved draft left over from a mobile PWA tab reload / OS kill during native camera use
  useEffect(() => {
    if (!supportsMulti || didMountWithInitialRef.current) return;
    let active = true;
    loadCaptureDraft().then((draft) => {
      if (active && Array.isArray(draft) && draft.length > 0) {
        setRecoverableDraft(draft);
      }
    });
    return () => {
      active = false;
    };
  }, [supportsMulti]);

  // Auto-save staged multi-shot captures to IndexedDB so reloads/OS kills never lose them
  useEffect(() => {
    if (!supportsMulti) return;
    if (draftSaveTimerRef.current) {
      clearTimeout(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
    }
    if (sessionCaptures.length === 0) return;
    draftSaveTimerRef.current = setTimeout(() => {
      draftSaveTimerRef.current = null;
      saveCaptureDraft(sessionCaptures);
    }, 250);
    return () => {
      if (draftSaveTimerRef.current) {
        clearTimeout(draftSaveTimerRef.current);
        draftSaveTimerRef.current = null;
      }
    };
  }, [sessionCaptures, supportsMulti]);

  const handleNextPot = useCallback(() => {
    if (sortedTrials.length === 0) return;
    triggerHaptic('light');
    const nextIdx = (currentTrialIdx + 1) % sortedTrials.length;
    selectTrial(sortedTrials[nextIdx]);
  }, [sortedTrials, currentTrialIdx, selectTrial]);

  const handlePrevPot = useCallback(() => {
    if (sortedTrials.length === 0) return;
    triggerHaptic('light');
    const prevIdx = (currentTrialIdx - 1 + sortedTrials.length) % sortedTrials.length;
    selectTrial(sortedTrials[prevIdx]);
  }, [sortedTrials, currentTrialIdx, selectTrial]);

  // Process one or more captured/selected full-quality data URLs
  const commitCapturedDataUrls = useCallback(
    (dataUrls = []) => {
      const validUrls = dataUrls.filter((u) => typeof u === 'string' && u.startsWith('data:image/'));
      if (validUrls.length === 0) return;

      triggerHaptic('medium');

      // 1. In-place Retake for a specific captured thumbnail
      if (retakingItemIdRef.current) {
        const targetItemId = retakingItemIdRef.current;
        retakingItemIdRef.current = null;
        setRetakingItemId(null);

        const replaced = sessionCaptures.find((c) => c.id === targetItemId);
        const now = new Date().toISOString();
        setSessionCaptures((prev) =>
          prev.map((c) =>
            c.id === targetItemId ? { ...c, dataUrl: validUrls[0], timestamp: now } : c
          )
        );
        toastService.show({
          msg: `Retook ${replaced?.potLabel || 'photo'} ✓`,
          type: 'success',
          duration: 1800,
        });

        // After retaking, point back to the first pending plot (if any) so user can continue seamlessly
        if (pendingTrials.length > 0) {
          selectTrial(pendingTrials[0]);
        }
        return;
      }

      // 2. Standard Single Shot Mode: hand off directly to Cropper/Review & close sheet
      if (captureMode === 'single' && sessionCaptures.length === 0 && validUrls.length === 1) {
        onCapture?.(validUrls[0]);
        onCloseRef.current?.();
        return;
      }

      // 3. Multi-Pot / Multi-Photo Mode: assign to active plot + subsequent pending plots in chosen order
      const now = new Date().toISOString();
      const baseLen = sessionCaptures.length;
      const usedIds = new Set(capturedTrialIdSet);

      const added = validUrls.map((dataUrl, i) => {
        let itemTrial = activeTrial;
        if (sortedTrials.length > 0) {
          if (i === 0) {
            itemTrial = activeTrial || sortedTrials[0];
          } else {
            itemTrial = findNextPendingTrial(sortedTrials, Math.max(0, currentTrialIdx), usedIds) || activeTrial;
          }
        }
        if (itemTrial?.ID != null) usedIds.add(String(itemTrial.ID));
        const count = baseLen + i + 1;
        return {
          id: `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 8)}`,
          dataUrl,
          targetTrial: itemTrial,
          trialId: itemTrial?.ID,
          potLabel: getPlotBadge(itemTrial) || `Pot #${count}`,
          plotNumber: itemTrial?.PlotNumber,
          treatmentName: itemTrial?.FormulationName || 'Untreated Control',
          count,
          timestamp: now,
        };
      });

      setSessionCaptures((prev) => [...prev, ...added]);

      const remainingAfter = sortedTrials.filter((t) => !usedIds.has(String(t.ID))).length;
      const statusTail = sortedTrials.length > 1 ? ` · ${remainingAfter} pending` : '';
      const label =
        added.length === 1
          ? `📸 ${added[0].potLabel} saved${statusTail}`
          : `📸 ${added.length} photos added${statusTail}`;
      toastService.show({ msg: label, type: 'info', duration: 1800 });

      if (autoAdvancePot && sortedTrials.length > 1) {
        const nextPending = findNextPendingTrial(sortedTrials, Math.max(0, currentTrialIdx), usedIds);
        if (nextPending) {
          selectTrial(nextPending);
        }
      }

      if (captureMode === 'single') {
        setCaptureMode('multi');
      }
    },
    [
      captureMode,
      sessionCaptures,
      onCapture,
      sortedTrials,
      currentTrialIdx,
      autoAdvancePot,
      activeTrial,
      capturedTrialIdSet,
      pendingTrials,
      findNextPendingTrial,
      selectTrial,
    ]
  );

  // Launch phone's native camera directly (zero intermediate chooser inside the app)
  const triggerNativeCamera = useCallback(async () => {
    if (isCapturing) return;
    triggerHaptic('light');

    if (nativeCapable) {
      setIsCapturing(true);
      try {
        const dataUrl = await takeNativePhoto({ quality: 95 });
        if (dataUrl) {
          commitCapturedDataUrls([dataUrl]);
        } else {
          retakingItemIdRef.current = null;
          setRetakingItemId(null);
        }
      } catch (err) {
        retakingItemIdRef.current = null;
        setRetakingItemId(null);
        if (!isUserCancelError(err)) {
          toastService.show({
            msg: 'Unable to open camera. Please check camera permission or use Gallery.',
            type: 'error',
          });
        }
      } finally {
        setIsCapturing(false);
      }
      return;
    }

    // Web / Mobile PWA: open phone's real native camera app directly via capture="environment"
    if (cameraInputRef.current) {
      cameraInputRef.current.value = '';
      cameraInputRef.current.click();
    }
  }, [isCapturing, nativeCapable, commitCapturedDataUrls]);

  // Clear pending retake target if user cancels out of OS camera without picking a photo
  useEffect(() => {
    const input = cameraInputRef.current;
    if (!input) return;
    const handleCancel = () => {
      if (retakingItemIdRef.current) {
        retakingItemIdRef.current = null;
        setRetakingItemId(null);
      }
    };
    input.addEventListener('cancel', handleCancel);
    return () => input.removeEventListener('cancel', handleCancel);
  }, []);

  const handleOpenGallery = useCallback(() => {
    if (isCapturing) return;
    retakingItemIdRef.current = null;
    setRetakingItemId(null);
    triggerHaptic('light');
    if (galleryInputRef.current) {
      galleryInputRef.current.value = '';
      galleryInputRef.current.click();
    }
  }, [isCapturing]);

  // Per-photo Retake: focus that plot and launch native camera immediately (in-place replacement)
  const handleRetakeCapture = useCallback(
    (item) => {
      if (isCapturing || !item) return;
      retakingItemIdRef.current = item.id;
      setRetakingItemId(item.id);
      if (item.targetTrial) {
        selectTrial(item.targetTrial);
      } else if (item.trialId != null) {
        const match = sortedTrials.find((t) => String(t.ID) === String(item.trialId));
        if (match) selectTrial(match);
      }
      triggerNativeCamera();
    },
    [isCapturing, sortedTrials, selectTrial, triggerNativeCamera]
  );

  const handleFilesSelected = useCallback(
    async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      if (files.length === 0) {
        retakingItemIdRef.current = null;
        setRetakingItemId(null);
        return;
      }

      setIsCapturing(true);
      try {
        const results = [];
        for (const file of files) {
          if (!file.type || file.type.startsWith('image/')) {
            try {
              const dataUrl = await readFileAsDataUrl(file);
              if (dataUrl) results.push(dataUrl);
            } catch {
              // Skip unreadable individual files
            }
          }
        }
        if (results.length > 0) {
          commitCapturedDataUrls(results);
        } else {
          retakingItemIdRef.current = null;
          setRetakingItemId(null);
          toastService.show({ msg: 'No valid image selected.', type: 'warning' });
        }
      } finally {
        setIsCapturing(false);
      }
    },
    [commitCapturedDataUrls]
  );

  // Delete single capture -> immediately mark that plot Pending & jump straight to it!
  const handleRemoveCapture = useCallback(
    async (item) => {
      if (isConfirmingRef.current) return;
      isConfirmingRef.current = true;
      try {
        const ok = await confirm(
          `Remove photo for ${item.potLabel || 'this plot'}? It will be marked Pending so you can re-capture it.`,
          { title: 'Remove Photo', confirmLabel: 'Remove', cancelLabel: 'Keep Photo', variant: 'danger' }
        );
        if (!ok) return;
        triggerHaptic('light');
        setSessionCaptures((prev) => {
          const next = prev.filter((c) => c.id !== item.id);
          if (next.length === 0) {
            clearCaptureDraft();
          }
          return next;
        });

        // Immediately focus the deleted plot so the next tap re-captures that exact plot
        const targetId = item.trialId ?? item.targetTrial?.ID;
        const matched = targetId != null
          ? sortedTrials.find((t) => String(t.ID) === String(targetId))
          : null;
        if (matched) {
          selectTrial(matched);
        } else if (item.targetTrial) {
          selectTrial(item.targetTrial);
        }
        toastService.show({
          msg: `${item.potLabel || 'Plot'} is now pending — ready to re-capture.`,
          type: 'info',
          duration: 2200,
        });
      } finally {
        isConfirmingRef.current = false;
      }
    },
    [confirm, sortedTrials, selectTrial]
  );

  const handleRecoverDraft = useCallback(() => {
    if (!recoverableDraft || recoverableDraft.length === 0) return;
    triggerHaptic('success');
    setSessionCaptures(recoverableDraft);
    setCaptureMode('multi');
    setRecoverableDraft(null);
    // Focus first uncaptured plot after recovering
    const savedIds = new Set(recoverableDraft.map((c) => String(c.trialId ?? c.targetTrial?.ID ?? '')));
    const firstPending = sortedTrials.find((t) => !savedIds.has(String(t.ID)));
    if (firstPending) selectTrial(firstPending);
    toastService.show({ msg: `Recovered ${recoverableDraft.length} unsaved photo(s)!`, type: 'success' });
  }, [recoverableDraft, sortedTrials, selectTrial]);

  const handleDiscardDraft = useCallback(async () => {
    if (!recoverableDraft || recoverableDraft.length === 0 || isConfirmingRef.current) return;
    isConfirmingRef.current = true;
    try {
      const ok = await confirm(
        `Permanently discard ${recoverableDraft.length} recovered unsaved photo(s)?`,
        { title: 'Discard Saved Draft', confirmLabel: 'Discard', cancelLabel: 'Keep Draft', variant: 'danger' }
      );
      if (!ok) return;
      await clearCaptureDraft();
      setRecoverableDraft(null);
    } finally {
      isConfirmingRef.current = false;
    }
  }, [recoverableDraft, confirm]);

  const handleDoneCapturing = useCallback(() => {
    if (draftSaveTimerRef.current) {
      clearTimeout(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
    }
    if (sessionCaptures.length === 0) {
      onCloseRef.current?.();
      return;
    }
    if (onMultiCaptureDone) {
      // Keep the capture draft intact until Trials.jsx durably persists the batch review draft
      onMultiCaptureDone(sessionCaptures);
      return;
    }
    clearCaptureDraft();
    if (onBurstCapture) {
      sessionCaptures.forEach((item, idx) => {
        onBurstCapture(item.dataUrl, idx + 1, item.targetTrial);
      });
      onCloseRef.current?.();
      return;
    }
    if (onCapture) {
      sessionCaptures.forEach((item) => onCapture(item.dataUrl));
    }
    onCloseRef.current?.();
  }, [onMultiCaptureDone, onBurstCapture, onCapture, sessionCaptures]);

  const handleClose = useCallback(async () => {
    if (isConfirmingRef.current) return;
    if (sessionCaptures.length > 0) {
      isConfirmingRef.current = true;
      try {
        const ok = await confirm(
          `You have ${sessionCaptures.length} unsaved photo${sessionCaptures.length === 1 ? '' : 's'}. Discard them and close camera?`,
          { title: 'Unsaved Photos', confirmLabel: 'Discard All', cancelLabel: 'Keep Capturing', variant: 'danger' }
        );
        if (!ok) return;
        if (draftSaveTimerRef.current) {
          clearTimeout(draftSaveTimerRef.current);
          draftSaveTimerRef.current = null;
        }
        await clearCaptureDraft();
        setSessionCaptures([]);
      } finally {
        isConfirmingRef.current = false;
      }
    }
    onCloseRef.current?.();
  }, [sessionCaptures.length, confirm]);

  useUnsavedPhotosGuard(sessionCaptures.length > 0, handleClose);

  const handleBackdropClick = useCallback(() => {
    if (sessionCaptures.length > 0) {
      toastService.show({
        msg: `Protected: ${sessionCaptures.length} photo(s) kept safe. Tap "Done" to review & save, or "×" to discard.`,
        type: 'info',
        duration: 2400,
      });
    }
  }, [sessionCaptures.length]);

  const potBadge = getPlotBadge(activeTrial);
  const isActiveAlreadyCaptured = activeTrial ? capturedTrialIdSet.has(String(activeTrial.ID)) : false;
  const primaryButtonLabel = isCapturing
    ? 'Opening Camera…'
    : retakingItemId
      ? `Retake ${potBadge || 'Photo'}`
      : potBadge
        ? `Capture ${potBadge}`
        : 'Take Photo';

  const captureModalContent = (
    <div
      className="fullscreen-overlay fixed inset-0 bg-slate-950/92 z-[10000] flex flex-col justify-end sm:justify-center items-center p-0 sm:p-4 animate-fade-in select-none"
      onClick={handleBackdropClick}
    >
      {/* Direct native camera input (no `multiple` so mobile OS opens camera immediately) */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFilesSelected}
        className="hidden"
        aria-label="Take photo with native camera"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple={captureMode === 'multi'}
        onChange={handleFilesSelected}
        className="hidden"
        aria-label="Select photo from gallery"
      />

      <div
        className="camera-shell relative w-full sm:max-w-[520px] max-h-[94dvh] rounded-t-3xl sm:rounded-3xl overflow-hidden bg-[#0b1220] border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.65)] flex flex-col text-white pt-3.5 pb-[max(env(safe-area-inset-bottom),14px)] px-3.5 sm:px-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── HEADER (Pinned, never clips): Mode switcher + Done + Close ── */}
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10 shrink-0">
          {supportsMulti ? (
            <div className="flex items-center gap-0.5 bg-slate-900 p-0.5 rounded-full border border-white/15 text-xs">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setCaptureMode('single');
                }}
                className={`px-3 py-1 font-bold rounded-full transition-colors ${
                  captureMode === 'single' ? 'bg-white text-slate-900' : 'text-slate-300 hover:text-white'
                }`}
              >
                Single
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setCaptureMode('multi');
                }}
                className={`px-3 py-1 font-bold rounded-full flex items-center gap-1 transition-colors ${
                  captureMode === 'multi' ? 'bg-emerald-500 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Multi</span>
                {sessionCaptures.length > 0 && (
                  <span className="min-w-[16px] h-4 px-1 rounded-full bg-white text-emerald-800 text-[10px] font-black flex items-center justify-center">
                    {sessionCaptures.length}
                  </span>
                )}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-sm font-extrabold text-white">
              <Camera className="w-4 h-4 text-emerald-400" />
              <span>Photo Capture</span>
            </div>
          )}

          <div className="flex items-center gap-1.5 shrink-0">
            {sessionCaptures.length > 0 && (
              <button
                type="button"
                onClick={handleDoneCapturing}
                className="px-3 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs flex items-center gap-1 shadow-md active:scale-95 transition"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Done ({sessionCaptures.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close camera"
              className="w-8 h-8 rounded-full bg-slate-900 border border-white/15 flex items-center justify-center text-slate-300 hover:bg-red-500/40 hover:text-white active:scale-95 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* ── BODY (Compact so whole sheet fits mobile screen cleanly with zero clipped badges) ── */}
        <div className="flex-1 overflow-y-auto pt-3 pb-1 space-y-3">
          {/* Unsaved Draft Recovery Banner */}
          {recoverableDraft && recoverableDraft.length > 0 && sessionCaptures.length === 0 && (
            <div className="bg-amber-500/15 border border-amber-400/40 rounded-2xl p-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                <p className="text-xs font-bold text-amber-200 truncate">
                  {recoverableDraft.length} unsaved photo{recoverableDraft.length === 1 ? '' : 's'} found
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleRecoverDraft}
                  className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-[11px] active:scale-95 transition"
                >
                  Recover
                </button>
                <button
                  type="button"
                  onClick={handleDiscardDraft}
                  className="px-2 py-1 rounded-lg bg-slate-900/70 hover:bg-red-500/30 text-amber-200 font-bold text-[11px] border border-white/10"
                >
                  Discard
                </button>
              </div>
            </div>
          )}

          {/* Walk Order Selector: Column-wise vs Row-wise */}
          {sortedTrials.length > 1 && (
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-400 font-bold flex items-center gap-1 shrink-0">
                <ArrowRightLeft className="w-3.5 h-3.5 text-emerald-400" />
                Walk Order:
              </span>
              <div className="flex items-center bg-slate-900 border border-white/15 rounded-full p-0.5 gap-0.5">
                <button
                  type="button"
                  onClick={() => handleChangeWalkOrder('column')}
                  className={`px-2.5 py-0.5 rounded-full font-bold transition-colors ${
                    walkOrder === 'column' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Column-wise
                </button>
                <button
                  type="button"
                  onClick={() => handleChangeWalkOrder('row')}
                  className={`px-2.5 py-0.5 rounded-full font-bold transition-colors ${
                    walkOrder === 'row' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Row-wise
                </button>
              </div>
            </div>
          )}

          {/* Active Pot / Trial Card (Never clips!) */}
          {activeTrial && (
            <div
              className={`flex items-center justify-between gap-2 rounded-2xl px-2.5 py-2.5 border ${
                isActiveAlreadyCaptured
                  ? 'bg-emerald-950/40 border-emerald-500/40'
                  : 'bg-slate-900 border-amber-400/40'
              }`}
            >
              {sortedTrials.length > 1 ? (
                <button
                  type="button"
                  onClick={handlePrevPot}
                  aria-label="Previous plot"
                  className="w-8 h-8 rounded-full hover:bg-white/10 text-emerald-300 flex items-center justify-center active:scale-90 transition shrink-0"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              ) : (
                <div className="w-1 shrink-0" />
              )}

              <div className="min-w-0 flex-1 text-center">
                <div className="flex items-center justify-center gap-1.5 flex-wrap">
                  {potBadge && (
                    <span className="inline-block text-[11px] uppercase font-black px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/35">
                      {potBadge}
                    </span>
                  )}
                  {supportsMulti && sortedTrials.length > 0 && (
                    <span
                      className={`text-[9px] uppercase font-black px-1.5 py-0.5 rounded-full ${
                        isActiveAlreadyCaptured
                          ? 'bg-emerald-500/25 text-emerald-300'
                          : 'bg-amber-500/25 text-amber-300'
                      }`}
                    >
                      {isActiveAlreadyCaptured ? '✓ Captured' : 'Pending'}
                    </span>
                  )}
                </div>
                <p className="text-sm font-bold text-slate-100 truncate mt-1">
                  {activeTrial.FormulationName || 'Untreated Control'}
                </p>
                {sortedTrials.length > 1 && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Plot {currentTrialIdx + 1} of {sortedTrials.length}
                    {supportsMulti ? ` · ${pendingTrials.length} left` : ''}
                  </p>
                )}
              </div>

              {sortedTrials.length > 1 ? (
                <button
                  type="button"
                  onClick={handleNextPot}
                  aria-label="Next plot"
                  className="w-8 h-8 rounded-full hover:bg-white/10 text-emerald-300 flex items-center justify-center active:scale-90 transition shrink-0"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              ) : (
                <div className="w-1 shrink-0" />
              )}
            </div>
          )}

          {/* Single Primary Native Camera Action (No confusing Take vs Pick chooser!) */}
          <button
            type="button"
            onClick={triggerNativeCamera}
            disabled={isCapturing}
            className="w-full py-4 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-60 text-white font-extrabold text-base flex items-center justify-center gap-2.5 shadow-lg transition"
          >
            <Camera className="w-6 h-6" />
            <span>{primaryButtonLabel}</span>
          </button>

          {/* Compact Secondary Row: Auto-advance toggle + subtle Gallery link */}
          <div className="flex items-center justify-between gap-2 text-xs px-1">
            {captureMode === 'multi' && sortedTrials.length > 1 ? (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setAutoAdvancePot((v) => !v);
                }}
                className="flex items-center gap-1.5 text-slate-300 font-semibold"
              >
                <span>Auto-next pending:</span>
                <span
                  className={`px-2 py-0.5 rounded-full font-black text-[10px] border transition ${
                    autoAdvancePot
                      ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-300'
                      : 'bg-slate-800 border-white/15 text-slate-400'
                  }`}
                >
                  {autoAdvancePot ? 'ON' : 'OFF'}
                </span>
              </button>
            ) : (
              <span className="text-[11px] text-slate-400">
                Full HDR native camera · No video lag
              </span>
            )}

            <button
              type="button"
              onClick={handleOpenGallery}
              disabled={isCapturing}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-300 hover:text-white underline underline-offset-2 shrink-0"
            >
              <ImageIcon className="w-3.5 h-3.5 text-emerald-300" />
              <span>{captureMode === 'multi' ? 'From gallery' : 'Gallery'}</span>
            </button>
          </div>

          {/* Pending Plots Quick-Jump Bar (shows immediately which plots still need a photo, incl. deleted ones!) */}
          {captureMode === 'multi' && sortedTrials.length > 1 && sessionCaptures.length > 0 && (
            <div className="bg-slate-900/80 border border-white/10 rounded-xl px-2.5 py-2 space-y-1.5">
              {pendingTrials.length === 0 ? (
                <p className="text-xs font-extrabold text-emerald-300 flex items-center justify-center gap-1.5">
                  <Check className="w-4 h-4" /> All {sortedTrials.length} plots captured! Tap Done to review &amp; save.
                </p>
              ) : (
                <>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                    Pending ({pendingTrials.length}) — tap to capture:
                  </p>
                  <div className="flex gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                    {pendingTrials.slice(0, 24).map((pt) => {
                      const badge = getPlotBadge(pt) || `#${pt.ID}`;
                      const isCurrent = String(pt.ID) === String(activeTrial?.ID);
                      return (
                        <button
                          key={pt.ID}
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            selectTrial(pt);
                          }}
                          className={`px-2 py-1 rounded-lg text-[10px] font-extrabold whitespace-nowrap border transition shrink-0 ${
                            isCurrent
                              ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-xs'
                              : 'bg-slate-800 text-amber-200 border-amber-500/30 hover:bg-slate-700'
                          }`}
                        >
                          {badge}
                        </button>
                      );
                    })}
                    {pendingTrials.length > 24 && (
                      <span className="text-[10px] text-slate-400 self-center shrink-0 pr-1">
                        +{pendingTrials.length - 24} more
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Staged Multi-Photo Strip with Retake + Delete on every photo */}
          {sessionCaptures.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-white/10">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-300 flex items-center gap-1.5">
                  <span>Captured ({sessionCaptures.length})</span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-400/30 px-1.5 py-0.5 rounded-full">
                    <ShieldCheck className="w-3 h-3" /> Auto-saved
                  </span>
                </span>
                <button
                  type="button"
                  onClick={handleDoneCapturing}
                  className="text-emerald-400 hover:text-emerald-300 font-bold"
                >
                  Review &amp; Save →
                </button>
              </div>

              <div className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar">
                {sessionCaptures.map((item) => (
                  <div
                    key={item.id}
                    className={`relative w-[84px] h-[84px] rounded-xl overflow-hidden border bg-slate-900 shrink-0 ${
                      retakingItemId === item.id ? 'border-sky-400 ring-2 ring-sky-400/60' : 'border-white/20'
                    }`}
                  >
                    <img
                      src={item.dataUrl}
                      alt={item.potLabel || 'Captured photo'}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-0 inset-x-0 bg-black/80 text-[9px] font-bold text-white px-1 py-0.5 truncate text-center">
                      {item.potLabel}
                    </span>
                    {/* Retake button (top-left) */}
                    <button
                      type="button"
                      onClick={() => handleRetakeCapture(item)}
                      title={`Retake ${item.potLabel}`}
                      aria-label={`Retake ${item.potLabel}`}
                      className="absolute top-1 left-1 w-6 h-6 rounded-full bg-sky-600/95 hover:bg-sky-500 text-white flex items-center justify-center shadow active:scale-90 transition"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                    {/* Delete button (top-right) */}
                    <button
                      type="button"
                      onClick={() => handleRemoveCapture(item)}
                      title={`Remove ${item.potLabel}`}
                      aria-label={`Remove ${item.potLabel}`}
                      className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/80 hover:bg-rose-600 text-rose-300 hover:text-white flex items-center justify-center shadow active:scale-90 transition"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(captureModalContent, document.body)
    : captureModalContent;
}
