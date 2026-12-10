import { useState, useRef, useCallback } from 'react';

/**
 * usePullToRefresh Hook
 * Enables native mobile pull-down-to-refresh gestures with spring resistance,
 * threshold haptics, and smooth snapping animations.
 *
 * @param {Function} onRefresh - Async callback triggered on refresh release
 * @param {object} options - Configuration options
 */
export function usePullToRefresh(onRefresh, options = {}) {
  const {
    threshold = 65,
    maxPull = 120,
    resistance = 2.4,
    haptic = true,
  } = options;

  const [pullDistance, setPullDistance] = useState(0);
  const [isPulling, setIsPulling] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [canRelease, setCanRelease] = useState(false);

  const startY = useRef(0);
  const isTracking = useRef(false);
  const hasVibrated = useRef(false);

  const getScrollTop = (el, target = null) => {
    const winTop = window.scrollY || document.documentElement.scrollTop || 0;
    const elTop = el && typeof el.scrollTop === 'number' ? el.scrollTop : 0;
    let nestedTop = 0;
    let node = target;
    while (node && node !== el && node !== document.body) {
      if (typeof node.scrollTop === 'number' && node.scrollTop > nestedTop) {
        nestedTop = node.scrollTop;
      }
      node = node.parentElement;
    }
    return Math.max(winTop, elTop, nestedTop);
  };

  const handleTouchStart = useCallback((e) => {
    if (isRefreshing || !onRefresh) return;
    const target = e.target;
    if (target && typeof target.closest === 'function' && target.closest('[role="dialog"], [data-no-pull-refresh="true"]')) {
      return;
    }
    if (getScrollTop(e.currentTarget, target) > 2) return;

    startY.current = e.touches[0].clientY;
    isTracking.current = true;
    hasVibrated.current = false;
  }, [isRefreshing, onRefresh]);

  const handleTouchMove = useCallback((e) => {
    if (!isTracking.current || isRefreshing) return;

    const currentY = e.touches[0].clientY;
    const diffY = currentY - startY.current;

    if (diffY <= 0) {
      setPullDistance(0);
      setIsPulling(false);
      return;
    }

    if (getScrollTop(e.currentTarget, e.target) > 2) {
      isTracking.current = false;
      setPullDistance(0);
      setIsPulling(false);
      return;
    }

    const distance = Math.min(diffY / resistance, maxPull);
    setPullDistance(distance);
    setIsPulling(true);

    const ready = distance >= threshold;
    setCanRelease(ready);

    if (ready && !hasVibrated.current && haptic && typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate(15);
      } catch {
        // Ignore devices with restricted vibration permissions
      }
      hasVibrated.current = true;
    } else if (!ready) {
      hasVibrated.current = false;
    }
  }, [isRefreshing, resistance, maxPull, threshold, haptic]);

  const handleTouchEnd = useCallback(async () => {
    if (!isTracking.current) return;
    isTracking.current = false;

    if (canRelease && !isRefreshing && onRefresh) {
      setIsRefreshing(true);
      setPullDistance(threshold);
      try {
        await Promise.resolve(onRefresh());
      } catch (err) {
        console.error('Pull to refresh failed:', err);
      } finally {
        setIsRefreshing(false);
        setPullDistance(0);
        setIsPulling(false);
        setCanRelease(false);
      }
    } else {
      setPullDistance(0);
      setIsPulling(false);
      setCanRelease(false);
    }
  }, [canRelease, isRefreshing, onRefresh, threshold]);

  const handleTouchCancel = useCallback(() => {
    isTracking.current = false;
    setPullDistance(0);
    setIsPulling(false);
    setCanRelease(false);
  }, []);

  return {
    pullDistance,
    isPulling,
    isRefreshing,
    canRelease,
    pullProgress: Math.min(pullDistance / threshold, 1),
    touchHandlers: {
      onTouchStart: handleTouchStart,
      onTouchMove: handleTouchMove,
      onTouchEnd: handleTouchEnd,
      onTouchCancel: handleTouchCancel,
    },
  };
}

export default usePullToRefresh;
