import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { X, AlertTriangle, RefreshCw } from 'lucide-react';
import { toastService } from '../services/toastService.js';

export default function QRScanner({ isOpen, onClose, onScan, continuous = false }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const [isContinuous, setIsContinuous] = useState(continuous);
  const [cameraError, setCameraError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const isContinuousRef = useRef(isContinuous);
  const onCloseRef = useRef(onClose);
  const onScanRef = useRef(onScan);
  useEffect(() => {
    isContinuousRef.current = isContinuous;
  }, [isContinuous]);
  useEffect(() => {
    onCloseRef.current = onClose;
    onScanRef.current = onScan;
  }, [onClose, onScan]);
  const requestRef = useRef();

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('camera-active', Boolean(isOpen));
    window.dispatchEvent(new CustomEvent('camera:toggle'));
    return () => {
      document.body.classList.remove('camera-active');
      window.dispatchEvent(new CustomEvent('camera:toggle'));
    };
  }, [isOpen]);

  useEffect(() => {
    let stream = null;
    let isCancelled = false;
    let scanDelayTimer = null;
    let lastScanTime = 0;
    const SCAN_INTERVAL_MS = 120; // ~8fps scan rate: instant QR detection with >85% less CPU/battery heat
    const MAX_SCAN_EDGE = 480;

    const tick = (now = 0) => {
      if (isCancelled || !videoRef.current || !canvasRef.current) return;

      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (video.readyState === video.HAVE_ENOUGH_DATA && now - lastScanTime >= SCAN_INTERVAL_MS) {
        lastScanTime = now;
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (vw > 0 && vh > 0) {
          const scale = Math.min(1, MAX_SCAN_EDGE / Math.max(vw, vh));
          const sw = Math.max(1, Math.round(vw * scale));
          const sh = Math.max(1, Math.round(vh * scale));
          if (canvas.width !== sw || canvas.height !== sh) {
            canvas.width = sw;
            canvas.height = sh;
          }
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, sw, sh);
            const imageData = ctx.getImageData(0, 0, sw, sh);
            const code = jsQR(imageData.data, imageData.width, imageData.height, {
              inversionAttempts: "dontInvert",
            });

            if (code && code.data) {
              onScanRef.current?.(code.data);
              if (!isContinuousRef.current) {
                onCloseRef.current?.();
                return;
              } else {
                scanDelayTimer = setTimeout(() => {
                  if (!isCancelled) {
                    requestRef.current = requestAnimationFrame(tick);
                  }
                }, 1500);
                return;
              }
            }
          }
        }
      }
      requestRef.current = requestAnimationFrame(tick);
    };

    const stopCamera = () => {
      if (scanDelayTimer) {
        clearTimeout(scanDelayTimer);
        scanDelayTimer = null;
      }
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
      if (stream) {
        stream.getTracks().forEach(track => track.stop());
        stream = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };

    const startCamera = async () => {
      if (!isOpen) return;
      setCameraError('');

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        const msg = 'Camera API is unavailable. Ensure you are on HTTPS or localhost.';
        setCameraError(msg);
        toastService.show({ msg, type: 'error' });
        return;
      }

      try {
        const acquired = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' }
        });

        if (isCancelled || !videoRef.current) {
          acquired.getTracks().forEach(track => track.stop());
          return;
        }

        stream = acquired;
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute('playsinline', true);
        await videoRef.current.play().catch(() => {});
        if (!isCancelled) {
          requestRef.current = requestAnimationFrame(tick);
        }
      } catch (err) {
        if (isCancelled) return;
        console.error("Camera error:", err);
        const msg = err?.name === 'NotAllowedError'
          ? 'Camera permission denied. Please allow camera access in browser settings.'
          : 'Camera access denied or unavailable on this device.';
        setCameraError(msg);
        toastService.show({ msg, type: 'error' });
      }
    };

    if (isOpen) {
      startCamera();
    } else {
      stopCamera();
    }

    return () => {
      isCancelled = true;
      stopCamera();
    };
  }, [isOpen, retrySeq]);

  if (!isOpen) return null;

  return (
    <div className="fullscreen-overlay fixed inset-0 bg-black z-[10000] flex flex-col justify-center items-center overflow-hidden">
      <button
        onClick={onClose}
        aria-label="Close scanner"
        className="absolute right-4 w-11 h-11 rounded-full bg-slate-950/85 flex items-center justify-center z-[10002] text-white border border-white/20"
        style={{ top: 'max(1rem, env(safe-area-inset-top))' }}
      >
        <X className="w-6 h-6" />
      </button>

      <video ref={videoRef} className="w-full h-full object-cover" />
      <canvas ref={canvasRef} className="hidden" />

      {cameraError ? (
        <div className="absolute inset-0 z-[10001] flex items-center justify-center p-6 bg-slate-950/90">
          <div className="max-w-sm w-full bg-slate-900 border border-red-500/40 rounded-2xl p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-red-500/15 flex items-center justify-center mx-auto text-red-400">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-white">Camera Unavailable</h3>
            <p className="text-xs text-slate-300 leading-relaxed">{cameraError}</p>
            <div className="flex gap-2.5 justify-center pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => setRetrySeq(s => s + 1)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(88vw,460px)] h-[min(88vw,460px)] border-2 border-white/50 rounded-3xl shadow-[0_0_0_9999px_rgba(0,0,0,0.6)] z-[10001]">
            <div className="absolute top-[-2px] left-[-2px] w-[30px] h-[30px] border-t-4 border-l-4 border-emerald-500 rounded-tl-xl"></div>
            <div className="absolute top-[-2px] right-[-2px] w-[30px] h-[30px] border-t-4 border-r-4 border-emerald-500 rounded-tr-xl"></div>
            <div className="absolute bottom-[-2px] left-[-2px] w-[30px] h-[30px] border-b-4 border-l-4 border-emerald-500 rounded-bl-xl"></div>
            <div className="absolute bottom-[-2px] right-[-2px] w-[30px] h-[30px] border-b-4 border-r-4 border-emerald-500 rounded-br-xl"></div>
            <div className="absolute top-0 left-0 w-full h-[4px] bg-gradient-to-b from-transparent to-emerald-500 shadow-[0_0_15px_#10b981] animate-[scanLoop_2.5s_ease-in-out_infinite] rounded-sm"></div>
          </div>

          <div
            className="absolute left-0 right-0 flex flex-col items-center gap-3 px-6 z-[10001]"
            style={{ bottom: 'max(2.25rem, calc(1.25rem + env(safe-area-inset-bottom)))' }}
          >
            <div className="bg-black/50 backdrop-blur-md px-4 py-2 rounded-full text-sm border border-white/20 text-white">
              Align QR code within the frame
            </div>
            <label className="flex items-center gap-2 bg-black/50 backdrop-blur-md px-4 py-2 rounded-full text-sm border border-white/20 cursor-pointer text-white">
              <input
                type="checkbox"
                checked={isContinuous}
                onChange={(e) => setIsContinuous(e.target.checked)}
                className="h-4 w-4 text-emerald-500 rounded border-white/30 bg-transparent"
              />
              Continuous Scan Mode
            </label>
          </div>
        </>
      )}
    </div>
  );
}
