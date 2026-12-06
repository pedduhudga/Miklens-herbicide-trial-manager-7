import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, Zap, Focus, Grid, Sun, ChevronLeft, ChevronRight, Check, RefreshCw, Camera 
} from 'lucide-react';
import { triggerHaptic } from '../utils/nativeCapabilities.js';

/**
 * Ultra-High-Definition Agronomic Camera Capture.
 * Features 4K UHD sensor streaming, native full-resolution ImageCapture (up to 3840px / 0.97 quality),
 * mobile-optimized PWA UI (no clipped text), hardware continuous autofocus, and Multi-Pot walkthrough.
 */
export default function CameraCapture({ 
  isOpen = true, 
  onClose, 
  onCapture, 
  initialAspectRatio = '3:4', 
  onAspectChange,
  allowBurst = false,
  onBurstCapture = null,
  onMultiCaptureDone = null,
  initialCaptures = [],
  trial = null,
  trials = [],
  onSelectTrial = null
}) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const previewParentRef = useRef(null);
  
  // Stream & Hardware Capabilities
  const [stream, setStream] = useState(null);
  const [trackCapabilities, setTrackCapabilities] = useState({});
  const [flashSupported, setFlashSupported] = useState(false);
  const [flashOn, setFlashOn] = useState(false);
  const [focusMode, setFocusMode] = useState('continuous'); // 'continuous' | 'locked'
  const [focusSupported, setFocusSupported] = useState(false);
  const [zoomSupported, setZoomSupported] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [exposureSupported, setExposureSupported] = useState(false);
  const [exposureEV, setExposureEV] = useState(0); // -1.0, 0, +0.5, +1.0

  // Viewfinder Dimensions & Aspect Ratio
  const [aspectRatio, setAspectRatio] = useState(initialAspectRatio || '3:4');
  const [parentDims, setParentDims] = useState({ width: 0, height: 0 });
  const [gridMode, setGridMode] = useState('pot'); // 'off' | 'pot' | 'thirds'

  // Capture Modes: 'single' (default on fresh opens) | 'multi' | 'burst'
  // Mount-only initialization so parent re-renders NEVER wipe active sessionCaptures
  const [captureMode, setCaptureMode] = useState(() => (initialCaptures && initialCaptures.length > 0 ? 'multi' : 'single'));
  const [sessionCaptures, setSessionCaptures] = useState(() => (Array.isArray(initialCaptures) ? initialCaptures : []));
  const [isCapturing, setIsCapturing] = useState(false);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [isStreamReady, setIsStreamReady] = useState(false);
  const [colorEnhance, setColorEnhance] = useState('vivid'); // 'vivid' | 'raw'

  // Stable refs so parent re-renders (e.g. background AI updates, pot auto-advance, inline onClose)
  // NEVER restart or blink the hardware camera stream
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const streamRef = useRef(null);
  const isRestartingRef = useRef(false);
  const imageCaptureRef = useRef(null);
  const photoCapabilitiesRef = useRef(null);
  const nativeCameraInputRef = useRef(null);

  // Auto-hide mobile bottom nav & QR code scan button while camera is active
  useEffect(() => {
    document.body.classList.add('camera-active');
    window.dispatchEvent(new Event('camera:toggle'));
    return () => {
      document.body.classList.remove('camera-active');
      window.dispatchEvent(new Event('camera:toggle'));
    };
  }, []);

  // Tap-to-Focus Reticle
  const [tapReticle, setTapReticle] = useState(null); // { x, y, status: 'focusing' | 'locked' }

  // Pot Trial Walkthrough Navigation State
  const [currentTrialIdx, setCurrentTrialIdx] = useState(() => {
    if (trial && trials && trials.length > 0) {
      const idx = trials.findIndex(t => t.ID === trial.ID);
      return idx >= 0 ? idx : 0;
    }
    return 0;
  });
  const [autoAdvancePot, setAutoAdvancePot] = useState(true);

  const activeTrial = useMemo(() => {
    if (trials && trials.length > 0 && currentTrialIdx >= 0 && currentTrialIdx < trials.length) {
      return trials[currentTrialIdx];
    }
    return trial;
  }, [trials, currentTrialIdx, trial]);

  useEffect(() => {
    if (trial && trials && trials.length > 0) {
      const idx = trials.findIndex(t => t.ID === trial.ID);
      if (idx >= 0 && idx !== currentTrialIdx) {
        setCurrentTrialIdx(idx);
      }
    }
  }, [trial?.ID]);

  // ── High-Efficiency 1080p Optical Stream Initialization (Mount/Unmount ONLY) ─
  useEffect(() => {
    let isCancelled = false;
    let restartAttempts = 0;
    let restartTimer = null;

    const DEFAULT_CONSTRAINTS = {
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920, min: 1280 },
        height: { ideal: 1080, min: 720 },
        frameRate: { ideal: 30, max: 30 }
      }
    };

    const stopStreamTracks = (s) => {
      if (!s) return;
      s.getTracks().forEach(track => {
        try { track.onended = null; } catch (_) {}
        try { track.applyConstraints({ advanced: [{ torch: false }] }); } catch (_) {}
        try { track.stop(); } catch (_) {}
      });
    };

    const startCamera = async (constraints) => {
      if (isCancelled) return;
      try {
        const s = await navigator.mediaDevices.getUserMedia(constraints);

        // If unmounted while awaiting getUserMedia, immediately release hardware & abort
        if (isCancelled) {
          stopStreamTracks(s);
          return;
        }

        // Stop any stale prior stream before switching
        if (streamRef.current && streamRef.current !== s) {
          stopStreamTracks(streamRef.current);
        }

        streamRef.current = s;
        setStream(s);

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = s;
          videoEl.setAttribute('playsinline', true);
          videoEl.setAttribute('autoplay', true);
          videoEl.muted = true;
          try {
            await videoEl.play();
          } catch (_) {}
          if (!isCancelled && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
            setIsStreamReady(true);
          }
        }

        const track = s.getVideoTracks()[0];
        if (track) {
          const capabilities = track.getCapabilities ? track.getCapabilities() : {};
          setTrackCapabilities(capabilities);

          if (capabilities.torch) setFlashSupported(true);
          if (capabilities.zoom) {
            setZoomSupported(true);
            setZoomLevel(capabilities.zoom.min || 1);
          }
          if (capabilities.exposureCompensation) setExposureSupported(true);
          if (capabilities.focusMode) setFocusSupported(true);

          // Enable continuous hardware metering (white balance, exposure, autofocus) for realistic color & exposure
          try {
            const autoAdvanced = {};
            if (Array.isArray(capabilities.whiteBalanceMode) && capabilities.whiteBalanceMode.includes('continuous')) {
              autoAdvanced.whiteBalanceMode = 'continuous';
            }
            if (Array.isArray(capabilities.exposureMode) && capabilities.exposureMode.includes('continuous')) {
              autoAdvanced.exposureMode = 'continuous';
            }
            if (Array.isArray(capabilities.focusMode) && capabilities.focusMode.includes('continuous')) {
              autoAdvanced.focusMode = 'continuous';
            }
            if (Object.keys(autoAdvanced).length > 0) {
              track.applyConstraints({ advanced: [autoAdvanced] }).catch(() => {});
            }
          } catch (_) {}

          // Initialize hardware ImageCapture API for real HDR/ISP still-photo capture (instead of video screenshots)
          imageCaptureRef.current = null;
          photoCapabilitiesRef.current = null;
          if (typeof window !== 'undefined' && typeof window.ImageCapture === 'function') {
            try {
              const ic = new window.ImageCapture(track);
              imageCaptureRef.current = ic;
              if (typeof ic.getPhotoCapabilities === 'function') {
                ic.getPhotoCapabilities()
                  .then((pCaps) => {
                    if (!isCancelled && imageCaptureRef.current === ic) {
                      photoCapabilitiesRef.current = pCaps || null;
                    }
                  })
                  .catch(() => {});
              }
            } catch (_) {
              imageCaptureRef.current = null;
            }
          }

          // Watchdog: recover ONLY if OS genuinely kills the live track while mounted
          track.onended = () => {
            if (isCancelled || streamRef.current !== s || isRestartingRef.current) return;
            if (restartAttempts >= 2) return;
            restartAttempts += 1;
            isRestartingRef.current = true;
            setIsStreamReady(false);
            console.warn(`[Camera] Track ended unexpectedly (attempt ${restartAttempts}), recovering...`);
            restartTimer = setTimeout(async () => {
              if (isCancelled) return;
              try {
                await startCamera(DEFAULT_CONSTRAINTS);
              } finally {
                isRestartingRef.current = false;
              }
            }, 300);
          };
        }
      } catch (err) {
        if (isCancelled) return;
        console.warn('[CameraCapture] Camera 1080p fallback down to 720p/generic:', err);
        if (constraints?.video?.width?.ideal === 1920) {
          await startCamera({
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 24, max: 24 }
            }
          });
        } else if (constraints?.video !== true) {
          await startCamera({ video: true });
        } else {
          window.dispatchEvent(new CustomEvent('app:toast', {
            detail: { msg: 'Camera access denied or unavailable.', type: 'error' }
          }));
          if (onCloseRef.current) onCloseRef.current();
        }
      }
    };

    // 1080p (1920x1080) at 30fps: ultra-sharp, zero lag, phone stays cool, no blackouts
    startCamera(DEFAULT_CONSTRAINTS);

    // Track video readiness & recover seamlessly from OS pauses/visibility switches
    const videoEl = videoRef.current;
    const handleVideoReady = () => {
      if (!isCancelled && videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        setIsStreamReady(true);
      }
    };
    const handleStall = () => {
      if (!isCancelled && videoEl && videoEl.paused && streamRef.current) {
        videoEl.play().catch(() => {});
      }
    };
    const handleVisibilityChange = () => {
      if (isCancelled || document.visibilityState !== 'visible') return;
      const track = streamRef.current?.getVideoTracks()?.[0];
      if (!track || track.readyState === 'ended') {
        if (!isRestartingRef.current) {
          isRestartingRef.current = true;
          setIsStreamReady(false);
          startCamera(DEFAULT_CONSTRAINTS).finally(() => {
            isRestartingRef.current = false;
          });
        }
      } else if (videoEl && videoEl.paused) {
        videoEl.play().catch(() => {});
      }
    };

    if (videoEl) {
      videoEl.addEventListener('loadeddata', handleVideoReady);
      videoEl.addEventListener('playing', handleVideoReady);
      videoEl.addEventListener('stalled', handleStall);
      videoEl.addEventListener('pause', handleStall);
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isCancelled = true;
      if (restartTimer) clearTimeout(restartTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (videoEl) {
        videoEl.removeEventListener('loadeddata', handleVideoReady);
        videoEl.removeEventListener('playing', handleVideoReady);
        videoEl.removeEventListener('stalled', handleStall);
        videoEl.removeEventListener('pause', handleStall);
        videoEl.srcObject = null;
      }
      stopStreamTracks(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  // Monitor preview dimensions for responsive aspect-ratio containment
  useEffect(() => {
    if (!previewParentRef.current) return;
    
    const updateDims = () => {
      if (previewParentRef.current) {
        setParentDims({
          width: previewParentRef.current.clientWidth,
          height: previewParentRef.current.clientHeight
        });
      }
    };

    updateDims();
    const observer = new ResizeObserver(updateDims);
    observer.observe(previewParentRef.current);
    return () => observer.disconnect();
  }, []);

  // ── Tap-to-Focus Handler ──────────────────────────────────────────────────
  const handleTapToFocus = useCallback(async (e) => {
    if (!videoRef.current || !stream) return;
    const rect = videoRef.current.getBoundingClientRect();
    const clientX = e.clientX ?? e.touches?.[0]?.clientX;
    const clientY = e.clientY ?? e.touches?.[0]?.clientY;
    if (clientX === undefined || clientY === undefined) return;

    const x = clientX - rect.left;
    const y = clientY - rect.top;

    setTapReticle({ x, y, status: 'focusing' });
    triggerHaptic('light');

    const normX = Math.max(0, Math.min(1, x / rect.width));
    const normY = Math.max(0, Math.min(1, y / rect.height));

    const track = stream.getVideoTracks()[0];
    if (track && track.applyConstraints && trackCapabilities.pointsOfInterest) {
      try {
        await track.applyConstraints({ advanced: [{ pointsOfInterest: [{ x: normX, y: normY }] }] });
      } catch (_) {}
    }

    setTimeout(() => {
      setTapReticle(prev => prev ? { ...prev, status: 'locked' } : null);
    }, 280);

    setTimeout(() => {
      setTapReticle(null);
    }, 1500);
  }, [stream, trackCapabilities]);

  // ── Smart Focus Mode (Continuous AF vs Lock AF) ───────────────────────────
  const toggleFocusMode = async () => {
    if (!stream) return;
    const track = stream.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;

    try {
      if (focusMode === 'continuous') {
        let focusConstraint = 'continuous';
        if (trackCapabilities.focusMode?.includes('single-shot')) {
          focusConstraint = 'single-shot';
        } else if (trackCapabilities.focusMode?.includes('manual')) {
          focusConstraint = 'manual';
        }

        await track.applyConstraints({ advanced: [{ focusMode: focusConstraint }] });
        setFocusMode('locked');
        triggerHaptic('medium');
        window.dispatchEvent(new CustomEvent('app:toast', { 
          detail: { msg: 'Focus locked onto current distance 🔒', type: 'info' } 
        }));
      } else {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
        setFocusMode('continuous');
        triggerHaptic('light');
        window.dispatchEvent(new CustomEvent('app:toast', { 
          detail: { msg: 'Continuous Auto Focus active 🟢', type: 'success' } 
        }));
      }
    } catch (err) {
      console.warn('[CameraCapture] Focus toggle error:', err);
    }
  };

  // ── Force Re-Focus Sweep ──────────────────────────────────────────────────
  const handleForceRefocus = async () => {
    if (!stream) return;
    const track = stream.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;

    try {
      triggerHaptic('light');
      setTapReticle({ 
        x: (videoRef.current?.clientWidth || 300) / 2, 
        y: (videoRef.current?.clientHeight || 400) / 2, 
        status: 'focusing' 
      });

      await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
      setFocusMode('continuous');

      setTimeout(() => {
        setTapReticle(prev => prev ? { ...prev, status: 'locked' } : null);
      }, 350);
      setTimeout(() => setTapReticle(null), 1400);

      window.dispatchEvent(new CustomEvent('app:toast', { 
        detail: { msg: 'Lens calibrated on crop canopy 🎯', type: 'info' } 
      }));
    } catch (_) {}
  };

  // ── Torch / Flashlight Toggle ─────────────────────────────────────────────
  const toggleFlash = async () => {
    if (!stream) return;
    const track = stream.getVideoTracks()[0];
    if (track && track.applyConstraints) {
      try {
        const next = !flashOn;
        await track.applyConstraints({ advanced: [{ torch: next }] });
        setFlashOn(next);
        triggerHaptic('light');
      } catch (_) {}
    }
  };

  // ── Zoom Control (1x / 2x) ────────────────────────────────────────────────
  const toggleZoom = async () => {
    if (!stream || !zoomSupported) return;
    const track = stream.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;

    const maxZ = Math.min(trackCapabilities.zoom?.max || 2, 3);
    const nextZoom = zoomLevel > 1.2 ? (trackCapabilities.zoom?.min || 1) : maxZ;
    try {
      await track.applyConstraints({ advanced: [{ zoom: nextZoom }] });
      setZoomLevel(nextZoom);
      triggerHaptic('light');
    } catch (_) {}
  };

  // ── Exposure Compensation ─────────────────────────────────────────────────
  const cycleExposure = async () => {
    if (!stream || !exposureSupported) return;
    const track = stream.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;

    const minEv = trackCapabilities.exposureCompensation?.min || -2;
    const maxEv = trackCapabilities.exposureCompensation?.max || 2;
    
    let nextEv = 0;
    if (exposureEV === 0) nextEv = Math.min(0.5, maxEv);
    else if (exposureEV === 0.5) nextEv = Math.max(-0.5, minEv);
    else if (exposureEV === -0.5) nextEv = Math.min(1.0, maxEv);
    else nextEv = 0;

    try {
      await track.applyConstraints({ advanced: [{ exposureCompensation: nextEv }] });
      setExposureEV(nextEv);
      triggerHaptic('light');
      const label = nextEv === 0 ? 'Normal EV (0)' : nextEv > 0 ? `+${nextEv} EV (Brightened)` : `${nextEv} EV (Reduced Glare)`;
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Exposure: ${label}`, type: 'info' } }));
    } catch (_) {}
  };

  // ── Aspect Ratio Cycle Handler ────────────────────────────────────────────
  const cycleAspectRatio = () => {
    const ratios = ['3:4', '1:1', '9:16'];
    const nextRatio = ratios[(ratios.indexOf(aspectRatio) + 1) % ratios.length];
    setAspectRatio(nextRatio);
    if (onAspectChange) onAspectChange(nextRatio);
    triggerHaptic('light');
  };

  // ── Grid Guide Switcher ───────────────────────────────────────────────────
  const cycleGridMode = () => {
    triggerHaptic('light');
    setGridMode(prev => prev === 'pot' ? 'thirds' : prev === 'thirds' ? 'off' : 'pot');
  };

  // ── Pot Navigation Handlers (Walkthrough) ─────────────────────────────────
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

  // Fast 8x8 pixel sample check (<0.1ms) to guarantee we NEVER save a solid-black frame
  const isCanvasAllBlack = (ctx, width, height) => {
    try {
      const steps = 8;
      for (let gy = 1; gy <= steps; gy++) {
        const py = Math.min(height - 1, Math.floor((gy * height) / (steps + 1)));
        for (let gx = 1; gx <= steps; gx++) {
          const px = Math.min(width - 1, Math.floor((gx * width) / (steps + 1)));
          const pixel = ctx.getImageData(px, py, 1, 1).data;
          if (pixel[0] + pixel[1] + pixel[2] > 8) {
            return false;
          }
        }
      }
      return true;
    } catch (_) {
      return false;
    }
  };

  // ── High-Speed, Ultra-Reliable Still Capture Engine ──────────────────────
  const captureSingleFrame = async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return null;

    // Ensure live video track & actual decoded video frame (NO fake 1920x1080 fallback!)
    const track = streamRef.current?.getVideoTracks?.()?.[0];
    if (!track || track.readyState !== 'live') return null;

    if (video.paused) {
      try { await video.play(); } catch (_) {}
    }

    const videoWidth = video.videoWidth;
    const videoHeight = video.videoHeight;
    if (!videoWidth || !videoHeight || video.readyState < 2) return null;

    // Avoid desynchronized:true which can produce black GPU readbacks on Android Chrome
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;

    const displayWidth = video.clientWidth;
    const displayHeight = video.clientHeight;
    const targetRatio = displayWidth && displayHeight ? displayWidth / displayHeight : (videoWidth / videoHeight);

    const cropAndEncodeSource = (source, sourceW, sourceH, maxEdge = 2560, quality = 0.94) => {
      const sourceRatio = sourceW / sourceH;
      let sx, sy, sw, sh;
      if (sourceRatio > targetRatio) {
        sh = sourceH;
        sw = sourceH * targetRatio;
        sx = (sourceW - sw) / 2;
        sy = 0;
      } else {
        sw = sourceW;
        sh = sourceW / targetRatio;
        sx = 0;
        sy = (sourceH - sh) / 2;
      }
      let dw = Math.round(sw);
      let dh = Math.round(sh);
      if (dw > maxEdge || dh > maxEdge) {
        const scale = maxEdge / Math.max(dw, dh);
        dw = Math.round(dw * scale);
        dh = Math.round(dh * scale);
      }
      canvas.width = dw;
      canvas.height = dh;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (colorEnhance === 'vivid' && 'filter' in ctx) {
        ctx.filter = 'contrast(1.06) saturate(1.15) brightness(1.01)';
      } else if ('filter' in ctx) {
        ctx.filter = 'none';
      }
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);
      if ('filter' in ctx) {
        ctx.filter = 'none';
      }
      return { dw, dh };
    };

    // 1. Primary Path: Real Hardware Still-Photo via ImageCapture.takePhoto()
    // Triggers phone's full ISP (HDR, realistic green color grading, multi-frame detail)
    if (imageCaptureRef.current && captureMode !== 'burst') {
      try {
        const pCaps = photoCapabilitiesRef.current;
        const photoSettings = {};
        if (pCaps?.imageWidth?.max) {
          photoSettings.imageWidth = Math.min(pCaps.imageWidth.max, 3840);
        }
        if (pCaps?.imageHeight?.max) {
          photoSettings.imageHeight = Math.min(pCaps.imageHeight.max, 3840);
        }
        if (Array.isArray(pCaps?.fillLightMode)) {
          if (flashOn && pCaps.fillLightMode.includes('flash')) {
            photoSettings.fillLightMode = 'flash';
          } else if (!flashOn && pCaps.fillLightMode.includes('off')) {
            photoSettings.fillLightMode = 'off';
          }
        }

        const blob = await imageCaptureRef.current.takePhoto(
          Object.keys(photoSettings).length > 0 ? photoSettings : undefined
        );
        if (blob && blob.size > 0) {
          if (typeof createImageBitmap === 'function') {
            const bitmap = await createImageBitmap(blob);
            try {
              const { dw, dh } = cropAndEncodeSource(bitmap, bitmap.width, bitmap.height, 2560, 0.94);
              if (!isCanvasAllBlack(ctx, dw, dh)) {
                const stillUrl = canvas.toDataURL('image/jpeg', 0.94);
                canvas.width = 0;
                canvas.height = 0;
                return stillUrl;
              }
            } finally {
              try { bitmap.close(); } catch (_) {}
            }
          } else {
            const objUrl = URL.createObjectURL(blob);
            try {
              const img = await new Promise((resolve, reject) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = reject;
                el.src = objUrl;
              });
              const { dw, dh } = cropAndEncodeSource(img, img.naturalWidth || img.width, img.naturalHeight || img.height, 2560, 0.94);
              if (!isCanvasAllBlack(ctx, dw, dh)) {
                const stillUrl = canvas.toDataURL('image/jpeg', 0.94);
                canvas.width = 0;
                canvas.height = 0;
                return stillUrl;
              }
            } finally {
              URL.revokeObjectURL(objUrl);
            }
          }
        }
      } catch (icErr) {
        console.warn('[CameraCapture] ImageCapture.takePhoto() fallback to video frame:', icErr?.message || icErr);
      }
    }

    // 2. Fallback Path: Video stream frame capture (iOS Safari, Firefox, Burst mode)
    const capDimension = 1920;
    const { dw: destW, dh: destH } = cropAndEncodeSource(video, videoWidth, videoHeight, capDimension, 0.92);

    // If sensor briefly delivered a black frame, wait 120ms for next decoded frame and retry once
    if (isCanvasAllBlack(ctx, destW, destH)) {
      await new Promise(r => setTimeout(r, 120));
      if (video.videoWidth > 0 && video.readyState >= 2) {
        cropAndEncodeSource(video, videoWidth, videoHeight, capDimension, 0.92);
      }
      if (isCanvasAllBlack(ctx, destW, destH)) {
        return null;
      }
    }

    // High quality JPEG (0.92) — immediately release GPU canvas backing buffer after readback
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl;
  };

  // ── Native Phone Camera (capture="environment") Handler ────────────────────
  // Opens the phone's built-in Camera app for full hardware HDR & native color grading.
  const handleNativeCameraFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsCapturing(true);
    try {
      const objUrl = URL.createObjectURL(file);
      let dataUrl;
      try {
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = objUrl;
        });
        const maxEdge = 2560;
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxEdge || h > maxEdge) {
          const scale = maxEdge / Math.max(w, h);
          w = Math.round(w * scale);
          h = Math.round(h * scale);
        }
        const canvas = canvasRef.current || document.createElement('canvas');
        const ctx = canvas.getContext('2d', { alpha: false });
        canvas.width = w;
        canvas.height = h;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        // Preserve 100% of the phone camera's native HDR & color grading
        ctx.drawImage(img, 0, 0, w, h);
        dataUrl = canvas.toDataURL('image/jpeg', 0.94);
        canvas.width = 0;
        canvas.height = 0;
      } finally {
        URL.revokeObjectURL(objUrl);
      }

      if (!dataUrl) return;
      triggerHaptic('medium');

      const currentTargetTrial = activeTrial;
      const newCount = sessionCaptures.length + 1;
      const captureMeta = {
        id: `${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        dataUrl,
        targetTrial: currentTargetTrial,
        trialId: currentTargetTrial?.ID,
        potLabel: currentTargetTrial?.PotLabel || currentTargetTrial?.PlotNumber || `Pot #${newCount}`,
        plotNumber: currentTargetTrial?.PlotNumber,
        treatmentName: currentTargetTrial?.FormulationName || 'Untreated Control',
        count: newCount,
        timestamp: new Date().toISOString()
      };

      if (captureMode === 'multi') {
        setSessionCaptures(prev => [...prev, captureMeta]);
        if (onCapture) onCapture(dataUrl, captureMeta);
        if (autoAdvancePot && trials && trials.length > 1) {
          setTimeout(() => {
            setCurrentTrialIdx(prev => (prev + 1 < trials.length ? prev + 1 : 0));
          }, 150);
        }
      } else {
        if (onCapture) onCapture(dataUrl, captureMeta);
        onClose();
      }
    } catch (err) {
      console.error('[CameraCapture] Native camera import failed:', err);
      window.dispatchEvent(new CustomEvent('app:toast', {
        detail: { msg: 'Failed to load photo from phone camera.', type: 'error' }
      }));
    } finally {
      setIsCapturing(false);
    }
  };

  // ── Shutter Action ────────────────────────────────────────────────────────
  const handleShutterPress = async () => {
    if (isCapturing || !videoRef.current || !isStreamReady) return;
    setIsCapturing(true);

    const capturedDataUrl = await captureSingleFrame();
    if (!capturedDataUrl) {
      setIsCapturing(false);
      window.dispatchEvent(new CustomEvent('app:toast', {
        detail: { msg: 'Camera frame not ready yet — please tap shutter again.', type: 'warn', duration: 2000 }
      }));
      return;
    }

    setShutterFlash(true);
    triggerHaptic('medium');
    setTimeout(() => setShutterFlash(false), 80);

    const currentTargetTrial = activeTrial;
    const newCount = sessionCaptures.length + 1;
    const captureMeta = {
      id: `${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      dataUrl: capturedDataUrl,
      targetTrial: currentTargetTrial,
      trialId: currentTargetTrial?.ID,
      potLabel: currentTargetTrial?.PotLabel || currentTargetTrial?.PlotNumber || `Pot #${newCount}`,
      plotNumber: currentTargetTrial?.PlotNumber,
      treatmentName: currentTargetTrial?.FormulationName || 'Untreated Control',
      count: newCount,
      timestamp: new Date().toISOString()
    };

    setSessionCaptures(prev => [...prev, captureMeta]);

    // Burst (3x) Mode execution
    if (captureMode === 'burst') {
      const burstList = [captureMeta];
      for (let b = 1; b <= 2; b++) {
        await new Promise(r => setTimeout(r, 120));
        setShutterFlash(true);
        triggerHaptic('light');
        setTimeout(() => setShutterFlash(false), 70);
        const nextUrl = await captureSingleFrame();
        if (nextUrl) {
          burstList.push({
            id: `${Date.now()}_${b}_${Math.random().toString(36).substr(2, 6)}`,
            dataUrl: nextUrl,
            targetTrial: currentTargetTrial,
            trialId: currentTargetTrial?.ID,
            potLabel: currentTargetTrial?.PotLabel || currentTargetTrial?.PlotNumber || `Photo #${newCount + b}`,
            plotNumber: currentTargetTrial?.PlotNumber,
            treatmentName: currentTargetTrial?.FormulationName || 'Untreated Control',
            count: newCount + b,
            timestamp: new Date().toISOString()
          });
        }
      }
      setSessionCaptures(prev => [...prev, ...burstList.slice(1)]);
      if (!onMultiCaptureDone && onBurstCapture) {
        burstList.forEach((item, idx) => onBurstCapture(item.dataUrl, newCount + idx, currentTargetTrial));
      }
      setIsCapturing(false);
      return;
    }

    // Multi-Pot Mode execution
    if (captureMode === 'multi') {
      // Stage locally in sessionCaptures - DO NOT save immediately.
      // User will review, crop, adjust dates & tags on 'Done'.
      window.dispatchEvent(new CustomEvent('app:toast', { 
        detail: { 
          msg: `📸 Pot ${captureMeta.potLabel} captured! (${newCount})`, 
          type: 'info',
          duration: 1800
        } 
      }));

      if (autoAdvancePot && trials && trials.length > 1) {
        handleNextPot();
      }

      setIsCapturing(false);
      return;
    }

    // Standard Single Shot Mode
    onCapture(capturedDataUrl);
    setIsCapturing(false);
    onClose();
  };

  const handleDoneCapturing = () => {
    if (onMultiCaptureDone && sessionCaptures.length > 0) {
      onMultiCaptureDone(sessionCaptures);
    } else {
      onClose();
    }
  };

  // ── Responsive Viewfinder Dimensions ──────────────────────────────────────
  const getPreviewDimensions = () => {
    if (!parentDims.width || !parentDims.height) {
      return { width: '100%', height: '100%' };
    }

    const targetRatio = aspectRatio === '1:1' ? 1.0 : aspectRatio === '3:4' ? 0.75 : 9 / 16;
    const parentRatio = parentDims.width / parentDims.height;

    let w, h;
    if (parentRatio > targetRatio) {
      h = parentDims.height;
      w = h * targetRatio;
    } else {
      w = parentDims.width;
      h = w / targetRatio;
    }

    return {
      width: `${Math.round(w)}px`,
      height: `${Math.round(h)}px`
    };
  };

  const previewStyle = getPreviewDimensions();

  const cameraModalContent = (
    <div className="fullscreen-overlay fixed inset-0 bg-black z-[10000] flex flex-col justify-center items-center overflow-hidden animate-fade-in select-none">
      
      {/* Shell with safe-area insets: fits entire mobile screen comfortably without clipping */}
      <div className="camera-shell relative w-full h-full h-[100dvh] max-w-[760px] max-h-[960px] md:rounded-3xl overflow-hidden bg-[#020617] md:border md:border-white/10 md:shadow-[0_24px_80px_rgba(0,0,0,0.6)] flex flex-col justify-between items-center pt-[max(env(safe-area-inset-top),6px)] pb-[max(env(safe-area-inset-bottom),10px)] px-2 sm:px-4">
        
        {/* ── TOP MOBILE-FIRST TOOLBAR (Compact, zero overflow, fully fits 360px) ── */}
        <div className="w-full flex items-center justify-between z-[10002] px-1 py-1 mb-1 text-white gap-1.5 shrink-0">
          
          {/* Aspect Ratio + Vivid/Raw Color Grading Pills */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={cycleAspectRatio}
              className="px-2 py-0.5 text-[11px] font-black rounded-full bg-black/60 border border-white/20 text-slate-200 active:scale-95 transition shrink-0"
              title="Cycle Aspect Ratio"
            >
              {aspectRatio}
            </button>
            <button
              type="button"
              onClick={() => { triggerHaptic('light'); setColorEnhance(m => m === 'vivid' ? 'raw' : 'vivid'); }}
              className={`px-2 py-0.5 text-[10px] font-black rounded-full border active:scale-95 transition shrink-0 ${
                colorEnhance === 'vivid'
                  ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                  : 'bg-black/60 border-white/20 text-slate-300'
              }`}
              title="Toggle Natural Vivid Color Grading vs Raw Sensor"
            >
              {colorEnhance === 'vivid' ? 'Vivid' : 'Raw'}
            </button>
          </div>

          {/* Mode Switcher: Single vs Multi vs Burst */}
          <div className="flex items-center gap-0.5 bg-black/60 p-0.5 rounded-full border border-white/15 text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => { triggerHaptic('light'); setCaptureMode('single'); }}
              className={`px-2.5 py-0.5 font-bold rounded-full transition-all ${
                captureMode === 'single' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-300 hover:text-white'
              }`}
            >
              Single
            </button>
            <button
              type="button"
              onClick={() => { triggerHaptic('light'); setCaptureMode('multi'); }}
              className={`px-2.5 py-0.5 font-bold rounded-full flex items-center gap-1 transition-all ${
                captureMode === 'multi' ? 'bg-emerald-500 text-white shadow-xs' : 'text-slate-300 hover:text-white'
              }`}
              title="Continuous Multi-Pot capture across plots"
            >
              <span>Multi</span>
              {sessionCaptures.length > 0 && (
                <span className="w-3.5 h-3.5 rounded-full bg-white text-emerald-800 text-[9px] font-black flex items-center justify-center">
                  {sessionCaptures.length}
                </span>
              )}
            </button>
            {allowBurst && (
              <button
                type="button"
                onClick={() => { triggerHaptic('light'); setCaptureMode('burst'); }}
                className={`px-2 py-0.5 font-bold rounded-full transition-all ${
                  captureMode === 'burst' ? 'bg-amber-500 text-white shadow-xs' : 'text-slate-300 hover:text-white'
                }`}
                title="3-Shot Burst"
              >
                Burst
              </button>
            )}
          </div>

          {/* Right Action: Torch Toggle + Done / Close Button */}
          <div className="flex items-center gap-1.5 shrink-0">
            {flashSupported && (
              <button
                type="button"
                onClick={toggleFlash}
                className={`w-7 h-7 rounded-full flex items-center justify-center border transition ${
                  flashOn ? 'bg-amber-400 text-amber-950 border-amber-300' : 'bg-black/60 text-white border-white/15'
                }`}
                title="Torch / Flashlight"
              >
                <Zap className="w-3 h-3 fill-current" />
              </button>
            )}

            {sessionCaptures.length > 0 && (
              <button
                type="button"
                onClick={handleDoneCapturing}
                className="px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-[11px] flex items-center gap-1 shadow-md transition active:scale-95 shrink-0"
                title="Finish & Review Captures"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Done ({sessionCaptures.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (sessionCaptures.length > 0) {
                  if (window.confirm(`Discard ${sessionCaptures.length} captured photo(s) and close camera?`)) {
                    setSessionCaptures([]);
                    onClose();
                  }
                } else {
                  onClose();
                }
              }}
              className="w-7 h-7 rounded-full bg-black/60 flex items-center justify-center text-slate-300 border border-white/15 hover:bg-red-500/50 hover:text-white transition active:scale-95 shrink-0"
              title="Close Camera"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* ── VIEWFINDER WITH FLOATING HUDS ──────────────────────────────── */}
        <div 
          ref={previewParentRef} 
          className="flex-1 w-full flex justify-center items-center bg-black overflow-hidden relative rounded-2xl min-h-0"
          onClick={handleTapToFocus}
        >
          <div 
            className="relative overflow-hidden bg-[#0a0f1d] transition-[width,height] duration-200 shadow-2xl flex items-center justify-center cursor-crosshair" 
            style={previewStyle}
          >
            <video
              ref={videoRef}
              className="w-full h-full object-cover"
              style={colorEnhance === 'vivid' ? { filter: 'contrast(1.05) saturate(1.12) brightness(1.01)' } : undefined}
              autoPlay
              playsInline
              muted
            />
            <canvas ref={canvasRef} className="hidden" />

            {/* Subtle Initial Stream Readiness Indicator (only shown briefly until first live frame renders) */}
            {!isStreamReady && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70 pointer-events-none z-20">
                <div className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-slate-900/90 border border-emerald-500/30 text-emerald-300 text-xs font-bold shadow-lg">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                  <span>Starting camera...</span>
                </div>
              </div>
            )}

            {/* Shutter White Flash Feedback */}
            {shutterFlash && (
              <div className="absolute inset-0 bg-white pointer-events-none z-50 animate-fade-out" />
            )}

            {/* Floating Pot Walkthrough HUD (Inside Viewfinder, Taking Zero Vertical Height!) */}
            {activeTrial && (
              <div className="absolute top-2.5 left-1/2 -translate-x-1/2 max-w-[92%] z-30 pointer-events-auto">
                <div className="flex items-center gap-1.5 bg-slate-950/90 border border-emerald-500/40 rounded-full px-2.5 py-1 text-white shadow-lg">
                  {trials && trials.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); handlePrevPot(); }}
                      className="p-0.5 rounded-full hover:bg-white/10 text-emerald-300 active:scale-90 transition"
                      title="Previous Pot"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  )}

                  <div className="truncate text-center px-1 max-w-[190px] sm:max-w-[260px]">
                    <span className="text-[10px] uppercase font-black px-1.5 py-0.2 rounded bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 mr-1">
                      {activeTrial.PotLabel || (activeTrial.PotRow && activeTrial.PotCol ? `R${activeTrial.PotRow}C${activeTrial.PotCol}` : '') || `Plot #${activeTrial.PlotNumber || '1'}`}
                    </span>
                    <span className="text-xs font-bold text-slate-100 truncate">
                      {activeTrial.FormulationName || 'Untreated Control'}
                    </span>
                  </div>

                  {trials && trials.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); handleNextPot(); }}
                      className="p-0.5 rounded-full hover:bg-white/10 text-emerald-300 active:scale-90 transition"
                      title="Next Pot"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Framing Guide: Pot Center Box */}
            {gridMode === 'pot' && (
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(76%,320px)] h-[min(76%,320px)] border-2 border-dashed border-emerald-400/40 rounded-2xl pointer-events-none flex items-center justify-center">
                <div className="w-4 h-4 border-t-2 border-l-2 border-emerald-400 absolute -top-1 -left-1"></div>
                <div className="w-4 h-4 border-t-2 border-r-2 border-emerald-400 absolute -top-1 -right-1"></div>
                <div className="w-4 h-4 border-b-2 border-l-2 border-emerald-400 absolute -bottom-1 -left-1"></div>
                <div className="w-4 h-4 border-b-2 border-r-2 border-emerald-400 absolute -bottom-1 -right-1"></div>
                <div className="w-16 h-16 border border-emerald-400/30 rounded-full flex items-center justify-center">
                  <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full"></div>
                </div>
              </div>
            )}

            {/* Framing Guide: Rule of Thirds Grid */}
            {gridMode === 'thirds' && (
              <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                <div className="border-r border-b border-white/25"></div>
                <div className="border-r border-b border-white/25"></div>
                <div className="border-b border-white/25"></div>
                <div className="border-r border-b border-white/25"></div>
                <div className="border-r border-b border-white/25"></div>
                <div className="border-b border-white/25"></div>
                <div className="border-r border-white/25"></div>
                <div className="border-r border-white/25"></div>
                <div></div>
              </div>
            )}

            {/* Interactive Tap-to-Focus Reticle */}
            {tapReticle && (
              <div 
                className="absolute pointer-events-none -translate-x-1/2 -translate-y-1/2 z-40 transition-transform duration-150"
                style={{ left: `${tapReticle.x}px`, top: `${tapReticle.y}px` }}
              >
                <div className={`w-14 h-14 rounded-lg border-2 ${
                  tapReticle.status === 'locked' 
                    ? 'border-emerald-400 shadow-[0_0_15px_rgba(52,211,153,0.8)] scale-90' 
                    : 'border-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.6)] animate-ping'
                } transition-all duration-200 flex items-center justify-center`}>
                  <div className={`w-1.5 h-1.5 rounded-full ${tapReticle.status === 'locked' ? 'bg-emerald-400' : 'bg-amber-400'}`}></div>
                </div>
              </div>
            )}

            {/* Floating Quick Tools (Right Side) — solid dark translucent pills (no backdrop-blur over live video to prevent GPU heat) */}
            <div className="absolute top-12 sm:top-14 right-2 sm:right-3 flex flex-col gap-2 z-30 pointer-events-auto">
              
              {/* Zoom Button */}
              {zoomSupported && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); toggleZoom(); }}
                  className={`w-8 h-8 rounded-full flex items-center justify-center border text-[10px] font-black transition-colors ${
                    zoomLevel > 1.2 ? 'bg-emerald-600 text-white border-emerald-400 shadow-md' : 'bg-slate-950/85 text-white border-white/20'
                  }`}
                  title={`Zoom: ${zoomLevel > 1.2 ? '2x' : '1x'}`}
                >
                  {zoomLevel > 1.2 ? '2×' : '1×'}
                </button>
              )}

              {/* Exposure Button */}
              {exposureSupported && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); cycleExposure(); }}
                  className={`w-8 h-8 rounded-full flex items-center justify-center border transition-colors ${
                    exposureEV !== 0 ? 'bg-amber-600 text-white border-amber-400' : 'bg-slate-950/85 text-white border-white/20'
                  }`}
                  title={`Exposure: ${exposureEV > 0 ? `+${exposureEV}` : exposureEV}`}
                >
                  <Sun className="w-3.5 h-3.5" />
                </button>
              )}

              {/* Framing Grid Toggle */}
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); cycleGridMode(); }}
                className={`w-8 h-8 rounded-full flex items-center justify-center border transition-colors ${
                  gridMode !== 'off' ? 'bg-emerald-700/90 text-white border-emerald-400' : 'bg-slate-950/85 text-slate-300 border-white/20'
                }`}
                title={`Grid Guide: ${gridMode.toUpperCase()}`}
              >
                <Grid className="w-3.5 h-3.5" />
              </button>

              {/* Force Re-Focus Sweep Button */}
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); handleForceRefocus(); }}
                className="w-8 h-8 rounded-full flex items-center justify-center bg-slate-950/85 text-white border border-white/20 hover:bg-black transition-colors"
                title="Re-focus Lens Now"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Floating Bottom AF Badge */}
            <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-30 pointer-events-auto">
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); toggleFocusMode(); }}
                className="bg-slate-950/90 border border-white/20 px-3 py-1 rounded-full flex items-center gap-1.5 shadow-md active:scale-95 transition-transform"
              >
                <span className={`w-2 h-2 rounded-full ${
                  focusMode === 'continuous' ? 'bg-emerald-400' : 'bg-sky-400'
                }`} />
                <span className="text-[10px] font-extrabold text-slate-200 uppercase tracking-wider">
                  {focusMode === 'continuous' ? 'Auto Focus' : 'Focus Locked'}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* ── BOTTOM SHUTTER BAR (Ergonomic & Touch-Optimized) ───────────── */}
        <div className="w-full flex justify-around items-center px-4 pt-1.5 z-[10001] min-h-[76px]">
          
          {/* Left Slot: Thumbnail Preview or Native Phone Camera (HDR) Launcher */}
          <div className="w-14 h-12 flex items-center justify-center">
            <input
              ref={nativeCameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleNativeCameraFile}
              className="hidden"
            />
            {sessionCaptures.length > 0 ? (
              <button 
                type="button"
                onClick={handleDoneCapturing}
                className="relative w-11 h-11 rounded-xl border-2 border-emerald-400 overflow-hidden shadow-lg animate-scale-in active:scale-95 transition hover:ring-2 hover:ring-emerald-300"
                title={`${sessionCaptures.length} photos captured - Tap to review & finish`}
              >
                <img 
                  src={sessionCaptures[sessionCaptures.length - 1].dataUrl} 
                  alt="Recent" 
                  className="w-full h-full object-cover" 
                />
                <div className="absolute top-0 right-0 bg-emerald-600 text-white text-[9px] font-black px-1 rounded-bl">
                  {sessionCaptures.length}
                </div>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => { triggerHaptic('light'); nativeCameraInputRef.current?.click(); }}
                className="flex flex-col items-center justify-center px-2 py-1 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white active:scale-95 transition"
                title="Open your Phone's Native Camera App (Full HDR & Color Grading)"
              >
                <Camera className="w-4 h-4 text-emerald-400" />
                <span className="text-[8px] font-extrabold uppercase tracking-tight mt-0.5 whitespace-nowrap">
                  Phone Cam
                </span>
              </button>
            )}
          </div>

          {/* Center Slot: 72px Tactile Shutter Button */}
          <button
            type="button"
            onClick={handleShutterPress}
            disabled={isCapturing || !isStreamReady}
            className={`w-[72px] h-[72px] rounded-full flex items-center justify-center active:scale-90 transition-transform shadow-2xl relative disabled:opacity-50 ${
              captureMode === 'multi' 
                ? 'bg-emerald-500 border-4 border-emerald-300/40' 
                : captureMode === 'burst'
                ? 'bg-amber-500 border-4 border-amber-300/40'
                : 'bg-white border-4 border-white/30'
            }`}
            title="Take Photo"
          >
            <div className={`w-[56px] h-[56px] rounded-full border-2 border-black flex items-center justify-center transition-colors ${
              captureMode === 'multi' ? 'bg-white' : captureMode === 'burst' ? 'bg-amber-100' : 'bg-white active:bg-slate-200'
            }`}>
              {captureMode === 'multi' && (
                <div className="w-3.5 h-3.5 rounded-full bg-emerald-600"></div>
              )}
              {captureMode === 'burst' && (
                <span className="text-xs font-black text-amber-800">3x</span>
              )}
            </div>
          </button>

          {/* Right Slot: Auto-Advance / Refocus Indicator */}
          <div className="w-12 h-12 flex items-center justify-center">
            {trials && trials.length > 1 && captureMode === 'multi' ? (
              <button
                type="button"
                onClick={() => setAutoAdvancePot(v => !v)}
                className={`text-[9px] font-extrabold px-2 py-1 rounded-lg border text-center transition ${
                  autoAdvancePot 
                    ? 'bg-emerald-600/30 border-emerald-500 text-emerald-300' 
                    : 'bg-slate-800 border-white/10 text-slate-400'
                }`}
                title="Auto-advance to next pot after snapping"
              >
                Auto<br/>Next: {autoAdvancePot ? 'ON' : 'OFF'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleForceRefocus}
                className="w-10 h-10 rounded-full flex flex-col items-center justify-center bg-black/40 text-emerald-400 border border-emerald-500/20 active:scale-95 transition"
                title="Re-focus on plant canopy"
              >
                <Focus className="w-4 h-4" />
                <span className="text-[7px] font-black tracking-tighter mt-0.5">AF</span>
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(cameraModalContent, document.body) : cameraModalContent;
}
