import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { logger } from './logger.js';

// Abstraction for Camera Capture, detecting if native Capacitor or Web Fallback
export async function takeNativePhoto({ quality = 95, source = CameraSource.Camera } = {}) {
  try {
    const image = await Camera.getPhoto({
      quality,
      allowEditing: false,
      correctOrientation: true,
      resultType: CameraResultType.DataUrl,
      source,
    });
    return image.dataUrl;
  } catch (error) {
    console.warn("Native camera failed, or user canceled.", error);
    throw error;
  }
}

// Abstraction to check native environment (supports Capacitor 4-8 isNativePlatform() and legacy isNative)
export function isNativeApp() {
  if (typeof window === 'undefined' || !window.Capacitor) return false;
  if (typeof window.Capacitor.isNativePlatform === 'function') {
    return Boolean(window.Capacitor.isNativePlatform());
  }
  return Boolean(window.Capacitor.isNative);
}

// Check if app is running in Standalone PWA mode
export function isStandalonePWA() {
  if (typeof window === 'undefined') return false;
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches;
  const isIOSStandalone = window.navigator.standalone === true;
  return isStandalone || isIOSStandalone;
}

/**
 * Trigger tactile mobile haptic feedback
 * @param {'selection'|'light'|'medium'|'heavy'|'success'|'warning'|'error'} type 
 */
export function triggerHaptic(type = 'light') {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      const patterns = {
        selection: [8],
        light: [15],
        medium: [30],
        heavy: [50],
        success: [15, 60, 20],
        warning: [25, 50, 25],
        error: [40, 50, 40, 50, 40]
      };
      navigator.vibrate(patterns[type] || [15]);
    }
  } catch (e) {
    // Graceful fallback if unsupported
  }
}

// Screen Wake Lock State Tracker
let wakeLockSentinel = null;

/**
 * Request Screen Wake Lock (keeps mobile display awake in the field)
 */
export async function requestWakeLock() {
  try {
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      if (wakeLockSentinel !== null && !wakeLockSentinel.released) {
        return true;
      }
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      logger.log('[WakeLock] Screen Wake Lock active (Field Mode)');
      
      wakeLockSentinel.addEventListener('release', () => {
        logger.log('[WakeLock] Screen Wake Lock was released');
        wakeLockSentinel = null;
      });

      // Auto-reacquire on visibility change
      if (typeof document !== 'undefined') {
        const handleVisibilityChange = async () => {
          if (wakeLockSentinel === null && document.visibilityState === 'visible') {
            try {
              wakeLockSentinel = await navigator.wakeLock.request('screen');
            } catch { /* intentional: wakeLock may be rejected when tab is inactive or battery saver is on */ }
          }
        };
        document.addEventListener('visibilitychange', handleVisibilityChange, { once: true });
      }
      return true;
    }
  } catch (err) {
    console.warn('[WakeLock] Could not acquire Screen Wake Lock:', err.message);
  }
  return false;
}

/**
 * Release Screen Wake Lock
 */
export async function releaseWakeLock() {
  if (wakeLockSentinel !== null) {
    try {
      await wakeLockSentinel.release();
    } catch { /* intentional: wakeLock sentinel may already be released by OS */ }
    wakeLockSentinel = null;
    logger.log('[WakeLock] Screen Wake Lock released');
    return true;
  }
  return false;
}

/**
 * Check if Screen Wake Lock is supported
 */
export function isWakeLockSupported() {
  return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
}

/**
 * Check if Screen Wake Lock is currently active
 */
export function isWakeLockActive() {
  return wakeLockSentinel !== null && !wakeLockSentinel.released;
}

/**
 * Native App Badging API (Displays offline pending sync count on home screen icon)
 * @param {number} count 
 */
export async function setAppBadgeCount(count = 0) {
  try {
    if (typeof navigator !== 'undefined') {
      if (count > 0 && 'setAppBadge' in navigator) {
        await navigator.setAppBadge(count);
      } else if (count === 0 && 'clearAppBadge' in navigator) {
        await navigator.clearAppBadge();
      }
    }
  } catch (e) {
    // Unsupported or permission denied in iframe
  }
}

/**
 * Clear App Badge
 */
export async function clearAppBadge() {
  try {
    if (typeof navigator !== 'undefined' && 'clearAppBadge' in navigator) {
      await navigator.clearAppBadge();
    }
  } catch { /* intentional: Badging API is optional across browsers/WebViews */ }
}

export const isStandaloneApp = isStandalonePWA;

/**
 * Native Web Share API with clipboard fallback
 * @param {{ title: string, text?: string, url?: string }} data 
 */
export async function nativeShare({ title, text, url }) {
  triggerHaptic('selection');
  const shareUrl = url || (typeof window !== 'undefined' ? window.location?.href : '');
  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      await navigator.share({
        title: title || 'Miklens Trial Manager',
        text: text || '',
        url: shareUrl
      });
      triggerHaptic('success');
      return { success: true, shared: true, method: 'share' };
    } catch (error) {
      if (error.name === 'AbortError') {
        return { success: false, shared: false, method: 'cancelled' };
      }
    }
  }

  // Fallback to clipboard
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(`${title ? title + ' - ' : ''}${shareUrl}`);
      triggerHaptic('success');
      return { success: true, shared: true, method: 'clipboard' };
    }
  } catch { /* intentional: clipboard write may be blocked without user gesture */ }
  
  return { success: false, shared: false, method: 'unsupported' };
}

/**
 * Get device network connection quality
 */
export function getNetworkQuality() {
  if (typeof navigator === 'undefined') return { online: true, isOnline: true, isSlow: false, type: 'unknown' };
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const effectiveType = conn?.effectiveType || '4g';
  const isOnline = Boolean(navigator.onLine);
  return {
    online: isOnline,
    isOnline,
    effectiveType,
    isSlow: effectiveType === 'slow-2g' || effectiveType === '2g',
    downlink: conn?.downlink ?? 10,
    saveData: Boolean(conn?.saveData),
    rtt: conn?.rtt ?? 50
  };
}

/**
 * Subscribe to network connectivity changes.
 * Uses @capacitor/network in native Capacitor builds and falls back to
 * window online/offline events in web/PWA environments.
 *
 * @param {(status: { connected: boolean, connectionType: string }) => void} callback
 * @returns {() => void} Unsubscribe function
 */
export function subscribeNetworkStatus(callback) {
  if (typeof callback !== 'function') return () => {};

  let disposed = false;
  let nativeHandle = null;

  const emitBrowserStatus = () => {
    if (disposed) return;
    const connected = typeof navigator === 'undefined' ? true : Boolean(navigator.onLine);
    const conn = typeof navigator !== 'undefined'
      ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection)
      : null;
    callback({
      connected,
      connectionType: conn?.effectiveType || 'unknown',
    });
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', emitBrowserStatus);
    window.addEventListener('offline', emitBrowserStatus);
  }

  if (isNativeApp()) {
    import('@capacitor/network')
      .then(async ({ Network }) => {
        if (disposed || !Network) return;
        if (typeof Network.addListener === 'function') {
          nativeHandle = await Network.addListener('networkStatusChange', (status) => {
            if (disposed) return;
            callback({
              connected: Boolean(status?.connected),
              connectionType: status?.connectionType || 'unknown',
            });
          });
        }
      })
      .catch((err) => {
        logger.warn('[NativeCapabilities] @capacitor/network unavailable, using web fallback:', err?.message || err);
      });
  }

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', emitBrowserStatus);
      window.removeEventListener('offline', emitBrowserStatus);
    }
    if (nativeHandle && typeof nativeHandle.remove === 'function') {
      Promise.resolve(nativeHandle.remove()).catch(() => {});
    }
  };
}

/**
 * Subscribe to app foreground/resume events.
 * Uses @capacitor/app in native Capacitor builds and falls back to
 * document visibilitychange in web/PWA environments.
 *
 * @param {() => void} callback
 * @returns {() => void} Unsubscribe function
 */
export function subscribeAppResume(callback) {
  if (typeof callback !== 'function') return () => {};

  let disposed = false;
  let nativeHandle = null;

  const handleVisibility = () => {
    if (!disposed && typeof document !== 'undefined' && document.visibilityState === 'visible') {
      callback();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }

  if (isNativeApp()) {
    import('@capacitor/app')
      .then(async ({ App }) => {
        if (disposed || !App) return;
        if (typeof App.addListener === 'function') {
          nativeHandle = await App.addListener('appStateChange', ({ isActive }) => {
            if (!disposed && isActive) {
              callback();
            }
          });
        }
      })
      .catch((err) => {
        logger.warn('[NativeCapabilities] @capacitor/app unavailable, using web fallback:', err?.message || err);
      });
  }

  return () => {
    disposed = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility);
    }
    if (nativeHandle && typeof nativeHandle.remove === 'function') {
      Promise.resolve(nativeHandle.remove()).catch(() => {});
    }
  };
}
