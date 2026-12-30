import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera, X, ChevronLeft, ChevronRight, Check, Image as ImageIcon, Trash2, Layers, Sparkles, ShieldCheck, AlertTriangle
} from 'lucide-react';
import { triggerHaptic, isNativeApp, takeNativePhoto } from '../utils/nativeCapabilities.js';
import { useConfirm } from './ConfirmDialogProvider.jsx';
import { toastService } from '../services/toastService.js';
import { useUnsavedPhotosGuard } from '../hooks/useUnsavedPhotosGuard.js';
import { saveCaptureDraft, loadCaptureDraft, clearCaptureDraft } from '../utils/captureDraftStore.js';

/**
 * Photo-Only Native Camera Capture.
 * Zero live video stream inside the WebView — eliminates camera overheating,
 * battery drain, and WebView hangs while delivering FULL native phone camera HDR quality.
 *
 * - Native Capacitor (Android/iOS): uses @capacitor/camera (quality: 95, correctOrientation: true)
 * - Web / Mobile PWA: uses native camera intent via <input type="file" accept="image/*" capture="environment">
 * - Gallery picker: supports single or multi-select photo import at original resolution
 * - Preserves Single & Multi-Pot walkthrough staging, Done review handoff, and auto-advance.
 */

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
}) {
  const supportsMulti = Boolean(onMultiCaptureDone || onBurstCapture);
  const { confirm } = useConfirm();
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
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
  const isConfirmingRef = useRef(false);
  const draftSaveTimerRef = useRef(null);
  const didMountWithInitialRef = useRef(Boolean(initialCaptures && initialCaptures.length > 0));

  const nativeCapable = useMemo(() => isNativeApp(), []);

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
    if (sessionCaptures.length === 0) {
      return;
    }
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

  // Hide mobile bottom nav & pause background sync/animations while capture sheet is open
  useEffect(() => {
    document.body.classList.add('camera-active');
    window.dispatchEvent(new Event('camera:toggle'));
    return () => {
      document.body.classList.remove('camera-active');
      window.dispatchEvent(new Event('camera:toggle'));
    };
  }, []);

  // Pot Trial Walkthrough Navigation State
  const [currentTrialIdx, setCurrentTrialIdx] = useState(() => {
    if (trial && trials && trials.length > 0) {
      const idx = trials.findIndex((t) => t.ID === trial.ID);
      return idx >= 0 ? idx : 0;
    }
    return 0;
  });

  const [prevTrialId, setPrevTrialId] = useState(trial?.ID);
  if (trial?.ID !== prevTrialId) {
    setPrevTrialId(trial?.ID);
    if (trial && trials && trials.length > 0) {
      const idx = trials.findIndex((t) => t.ID === trial.ID);
      if (idx >= 0 && idx !== currentTrialIdx) {
        setCurrentTrialIdx(idx);
      }
    }
  }

  const activeTrial = useMemo(() => {
    if (trials && trials.length > 0 && currentTrialIdx >= 0 && currentTrialIdx < trials.length) {
      return trials[currentTrialIdx];
    }
    return trial;
  }, [trials, currentTrialIdx, trial]);

  const handleNextPot = useCallback(() => {
    if (!trials || trials.length === 0) return;
    triggerHaptic('light');
    const nextIdx = (currentTrialIdx + 1) % trials.length;
    setCurrentTrialIdx(nextIdx);
    if (onSelectTrial) onSelectTrial(trials[nextIdx]);
  }, [currentTrialIdx, trials, onSelectTrial]);

  const handlePrevPot = useCallback(() => {
    if (!trials || trials.length === 0) return;
    triggerHaptic('light');
    const prevIdx = (currentTrialIdx - 1 + trials.length) % trials.length;
    setCurrentTrialIdx(prevIdx);
    if (onSelectTrial) onSelectTrial(trials[prevIdx]);
  }, [currentTrialIdx, trials, onSelectTrial]);

  // Process one or more captured/selected full-quality data URLs
  const commitCapturedDataUrls = useCallback(
    (dataUrls = []) => {
      const validUrls = dataUrls.filter((u) => typeof u === 'string' && u.startsWith('data:image/'));
      if (validUrls.length === 0) return;

      triggerHaptic('medium');

      // Standard Single Shot Mode: hand off directly to Cropper/Review & close sheet
      if (captureMode === 'single' && sessionCaptures.length === 0 && validUrls.length === 1) {
        onCapture?.(validUrls[0]);
        onCloseRef.current?.();
        return;
      }

      // Multi-Pot / Multi-Photo Mode: stage captures locally without saving prematurely
      const now = new Date().toISOString();
      const targetList = trials && trials.length > 0 ? trials : [];
      const baseLen = sessionCaptures.length;

      const added = validUrls.map((dataUrl, i) => {
        const itemTrial =
          targetList.length > 0
            ? targetList[(currentTrialIdx + (autoAdvancePot ? i : 0)) % targetList.length]
            : activeTrial;
        const count = baseLen + i + 1;
        return {
          id: `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 8)}`,
          dataUrl,
          targetTrial: itemTrial,
          trialId: itemTrial?.ID,
          potLabel: itemTrial?.PotLabel || itemTrial?.PlotNumber || `Pot #${count}`,
          plotNumber: itemTrial?.PlotNumber,
          treatmentName: itemTrial?.FormulationName || 'Untreated Control',
          count,
          timestamp: now,
        };
      });

      setSessionCaptures((prev) => [...prev, ...added]);

      const label =
        added.length === 1
          ? `📸 ${added[0].potLabel} added! (${baseLen + 1})`
          : `📸 ${added.length} photos added! (${baseLen + added.length})`;
      toastService.show({ msg: label, type: 'info', duration: 1800 });

      if (autoAdvancePot && targetList.length > 1) {
        const nextIdx = (currentTrialIdx + validUrls.length) % targetList.length;
        setCurrentTrialIdx(nextIdx);
        if (onSelectTrial) onSelectTrial(targetList[nextIdx]);
      }

      if (captureMode === 'single') {
        setCaptureMode('multi');
      }
    },
    [captureMode, sessionCaptures.length, onCapture, trials, currentTrialIdx, autoAdvancePot, activeTrial, onSelectTrial]
  );

  // Launch Native Camera (Capacitor Camera plugin on Android/iOS, native file-capture intent on Web/PWA)
  const handleTakePhoto = useCallback(async () => {
    if (isCapturing) return;
    triggerHaptic('light');

    if (nativeCapable) {
      setIsCapturing(true);
      try {
        const dataUrl = await takeNativePhoto({ quality: 95 });
        if (dataUrl) {
          commitCapturedDataUrls([dataUrl]);
        }
      } catch (err) {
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

    // Web / Mobile PWA: open phone's real native camera app (zero in-app video stream)
    if (cameraInputRef.current) {
      cameraInputRef.current.value = '';
      cameraInputRef.current.click();
    }
  }, [isCapturing, nativeCapable, commitCapturedDataUrls]);

  const handleOpenGallery = useCallback(() => {
    if (isCapturing) return;
    triggerHaptic('light');
    if (galleryInputRef.current) {
      galleryInputRef.current.value = '';
      galleryInputRef.current.click();
    }
  }, [isCapturing]);

  const handleFilesSelected = useCallback(
    async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      if (files.length === 0) return;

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
          toastService.show({ msg: 'No valid image selected.', type: 'warning' });
        }
      } finally {
        setIsCapturing(false);
      }
    },
    [commitCapturedDataUrls]
  );

  const handleRemoveCapture = useCallback(
    async (item) => {
      if (isConfirmingRef.current) return;
      isConfirmingRef.current = true;
      try {
        const ok = await confirm(
          `Remove captured photo for ${item.potLabel || 'this plot'}?`,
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
      } finally {
        isConfirmingRef.current = false;
      }
    },
    [confirm]
  );

  const handleRecoverDraft = useCallback(() => {
    if (!recoverableDraft || recoverableDraft.length === 0) return;
    triggerHaptic('success');
    setSessionCaptures(recoverableDraft);
    setCaptureMode('multi');
    setRecoverableDraft(null);
    toastService.show({ msg: `Recovered ${recoverableDraft.length} unsaved photo(s)!`, type: 'success' });
  }, [recoverableDraft]);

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
    // Hand off safely to review modal / caller and clear the capture-stage draft
    clearCaptureDraft();
    if (onMultiCaptureDone) {
      onMultiCaptureDone(sessionCaptures);
      return;
    }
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

  // Safeguard against accidental browser refresh, tab close, Escape key, or Android/browser Back button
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

  const potBadge =
    activeTrial?.PotLabel ||
    (activeTrial?.PotRow && activeTrial?.PotCol ? `R${activeTrial.PotRow}C${activeTrial.PotCol}` : '') ||
    (activeTrial?.PlotNumber ? `Plot #${activeTrial.PlotNumber}` : '');

  const captureModalContent = (
    <div
      className="fullscreen-overlay fixed inset-0 bg-slate-950/92 z-[10000] flex flex-col justify-end sm:justify-center items-center p-0 sm:p-4 animate-fade-in select-none"
      onClick={handleBackdropClick}
    >
      {/* Hidden native photo-only inputs (no live video stream) */}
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
        className="camera-shell relative w-full sm:max-w-[520px] max-h-[92dvh] rounded-t-3xl sm:rounded-3xl overflow-hidden bg-[#0b1220] border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.65)] flex flex-col text-white pt-4 pb-[max(env(safe-area-inset-bottom),18px)] px-4 sm:px-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header: Mode switcher + Done + Close */}
        <div className="flex items-center justify-between gap-2 pb-4 border-b border-white/10 shrink-0">
          {supportsMulti ? (
            <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-full border border-white/15 text-xs">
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
                className={`px-3 py-1 font-bold rounded-full flex items-center gap-1.5 transition-colors ${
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

          <div className="flex items-center gap-2 shrink-0">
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

        {/* Body */}
        <div className="flex-1 overflow-y-auto py-5 space-y-5">
          {/* Unsaved Draft Recovery Banner (survives mobile PWA tab reload during native camera launch) */}
          {recoverableDraft && recoverableDraft.length > 0 && sessionCaptures.length === 0 && (
            <div className="bg-amber-500/15 border border-amber-400/40 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-amber-200">
                    {recoverableDraft.length} unsaved photo{recoverableDraft.length === 1 ? '' : 's'} found
                  </p>
                  <p className="text-[11px] text-amber-100/80">
                    Saved automatically from your previous session.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleRecoverDraft}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs active:scale-95 transition"
                >
                  Recover
                </button>
                <button
                  type="button"
                  onClick={handleDiscardDraft}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900/70 hover:bg-red-500/30 text-amber-200 font-bold text-xs border border-white/10 active:scale-95 transition"
                >
                  Discard
                </button>
              </div>
            </div>
          )}

          {/* Active Pot / Trial Walkthrough Selector */}
          {activeTrial && (
            <div className="flex items-center justify-between gap-2 bg-slate-900 border border-emerald-500/30 rounded-2xl px-3 py-2.5">
              {trials && trials.length > 1 ? (
                <button
                  type="button"
                  onClick={handlePrevPot}
                  aria-label="Previous plot"
                  className="w-8 h-8 rounded-full hover:bg-white/10 text-emerald-300 flex items-center justify-center active:scale-90 transition shrink-0"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              ) : (
                <div className="w-2 shrink-0" />
              )}

              <div className="min-w-0 flex-1 text-center">
                {potBadge && (
                  <span className="inline-block text-[10px] uppercase font-black px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 mr-1.5">
                    {potBadge}
                  </span>
                )}
                <p className="text-sm font-bold text-slate-100 truncate mt-1">
                  {activeTrial.FormulationName || 'Untreated Control'}
                </p>
                {trials && trials.length > 1 && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Plot {currentTrialIdx + 1} of {trials.length}
                  </p>
                )}
              </div>

              {trials && trials.length > 1 ? (
                <button
                  type="button"
                  onClick={handleNextPot}
                  aria-label="Next plot"
                  className="w-8 h-8 rounded-full hover:bg-white/10 text-emerald-300 flex items-center justify-center active:scale-90 transition shrink-0"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              ) : (
                <div className="w-2 shrink-0" />
              )}
            </div>
          )}

          {/* Hero Photo-Only Native Camera Launch Area */}
          <div className="text-center space-y-2 py-2">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Camera className="w-8 h-8" />
            </div>
            <h3 className="text-base font-extrabold text-white tracking-tight">
              {captureMode === 'multi' ? 'Multi-Photo Native Capture' : 'Full-Quality Photo Capture'}
            </h3>
            <p className="text-xs text-slate-400 max-w-xs mx-auto flex items-center justify-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Uses your phone&apos;s native HDR camera (no live video stream — stays cool &amp; fast).</span>
            </p>
          </div>

          {/* Primary Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleTakePhoto}
              disabled={isCapturing}
              className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-60 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg transition"
            >
              <Camera className="w-5 h-5" />
              <span>{isCapturing ? 'Opening Camera…' : 'Take Photo'}</span>
            </button>

            <button
              type="button"
              onClick={handleOpenGallery}
              disabled={isCapturing}
              className="w-full py-3.5 px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 active:scale-[0.98] disabled:opacity-60 text-slate-100 border border-white/15 font-bold text-sm flex items-center justify-center gap-2 transition"
            >
              <ImageIcon className="w-5 h-5 text-emerald-300" />
              <span>{captureMode === 'multi' ? 'Pick Photos' : 'From Gallery'}</span>
            </button>
          </div>

          {/* Multi-Pot Auto-Advance Toggle */}
          {captureMode === 'multi' && trials && trials.length > 1 && (
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-xs">
              <span className="text-slate-300 font-semibold">Auto-advance to next plot after each photo</span>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setAutoAdvancePot((v) => !v);
                }}
                className={`px-2.5 py-1 rounded-full font-black text-[10px] border transition ${
                  autoAdvancePot
                    ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-300'
                    : 'bg-slate-800 border-white/15 text-slate-400'
                }`}
              >
                {autoAdvancePot ? 'ON' : 'OFF'}
              </button>
            </div>
          )}

          {/* Staged Multi-Photo Strip */}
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
                    className="relative w-20 h-20 rounded-xl overflow-hidden border border-white/20 bg-slate-900 shrink-0"
                  >
                    <img
                      src={item.dataUrl}
                      alt={item.potLabel || 'Captured photo'}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-0 inset-x-0 bg-black/75 text-[9px] font-bold text-white px-1 py-0.5 truncate text-center">
                      {item.potLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveCapture(item)}
                      aria-label={`Remove ${item.potLabel}`}
                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/80 text-rose-300 hover:text-white flex items-center justify-center"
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
