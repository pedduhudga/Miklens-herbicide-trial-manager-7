import { useState, useRef, useCallback } from 'react';

/**
 * Zero-Rerender Pull-to-Refresh Hook.
 * Updates pull transforms directly via DOM refs inside requestAnimationFrame so
 * touching/scrolling/dragging NEVER re-renders the wrapped page tree at 60-120fps.
 */
export function usePullToRefresh(onRefresh, options = {}) {
  const {
    threshold = 65,
    maxPull = 120,
    resistance = 2.4,
    haptic = true,
  } = options;

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [canRelease, setCanRelease] = useState(false);

  const indicatorRef = useRef(null);
  const arrowRef = useRef(null);
  const contentRef = useRef(null);

  const startY = useRef(0);
  const isTracking = useRef(false);
  const hasVibrated = useRef(false);
  const lastDistance = useRef(0);
  const lastCanRelease = useRef(false);
  const rafId = useRef(null);
  const isPullingRef = useRef(false);

  const applyVisuals = useCallback((distance, pulling, refreshing = false) => {
    const ind = indicatorRef.current;
    const content = contentRef.current;
    const arrow = arrowRef.current;

    if (ind) {
      ind.style.transition = pulling
        ? 'none'
        : 'transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s';
      const y = distance > 0 || refreshing ? Math.min(distance, 75) : -80;
      ind.style.transform = `translate3d(-50%, ${y}px, 0)`;
      ind.style.opacity = distance > 10 || refreshing ? '1' : '0';
    }

    if (arrow && !refreshing) {
      const progress = Math.min(distance / threshold, 1);
      const deg = distance >= threshold ? 180 : progress * 140;
      arrow.style.transform = `rotate(${deg}deg)`;
    }

    if (content) {
      content.style.transition = pulling
        ? 'none'
        : 'transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)';
      content.style.transform =
        pulling || refreshing
          ? `translate3d(0, ${Math.min(distance * 0.45, 40)}px, 0)`
          : 'none';
    }
  }, [threshold]);

  const scheduleVisuals = useCallback((distance, pulling, refreshing = false) => {
    if (rafId.current) return;
    rafId.current = requestAnimationFrame(() => {
      rafId.current = null;
      applyVisuals(distance, pulling, refreshing);
    });
  }, [applyVisuals]);

  const resetVisuals = useCallback(() => {
    if (rafId.current) {
      cancelAnimationFrame(rafId.current);
      rafId.current = null;
    }
    lastDistance.current = 0;
    isPullingRef.current = false;
    if (lastCanRelease.current) {
      lastCanRelease.current = false;
      setCanRelease(false);
    }
    applyVisuals(0, false, false);
  }, [applyVisuals]);

  const getScrollTop = (el, target = null) => {
    const winTop = window.scrollY || document.documentElement.scrollTop || 0;
    if (winTop > 2) return winTop;
    const elTop = el && typeof el.scrollTop === 'number' ? el.scrollTop : 0;
    if (elTop > 2) return elTop;
    let node = target;
    let depth = 0;
    while (node && node !== el && node !== document.body && depth < 12) {
      if (typeof node.scrollTop === 'number' && node.scrollTop > 2) {
        return node.scrollTop;
      }
      node = node.parentElement;
      depth++;
    }
    return 0;
  };

  const handleTouchStart = useCallback((e) => {
    if (isRefreshing || !onRefresh || !e.touches?.[0]) return;
    const target = e.target;
    if (target && typeof target.closest === 'function' && target.closest('[role="dialog"], [data-no-pull-refresh="true"]')) {
      return;
    }
    if (getScrollTop(e.currentTarget, target) > 2) return;

    startY.current = e.touches[0].clientY;
    isTracking.current = true;
    hasVibrated.current = false;
    lastDistance.current = 0;
  }, [isRefreshing, onRefresh]);

  const handleTouchMove = useCallback((e) => {
    if (!isTracking.current || isRefreshing || !e.touches?.[0]) return;

    const currentY = e.touches[0].clientY;
    const diffY = currentY - startY.current;

    if (diffY <= 0) {
      // Fast bail — zero DOM writes or state updates during normal upward scrolling!
      if (isPullingRef.current || lastDistance.current > 0) {
        resetVisuals();
      }
      return;
    }

    if (getScrollTop(e.currentTarget, e.target) > 2) {
      isTracking.current = false;
      if (isPullingRef.current || lastDistance.current > 0) {
        resetVisuals();
      }
      return;
    }

    const distance = Math.min(diffY / resistance, maxPull);
    lastDistance.current = distance;
    isPullingRef.current = true;
    scheduleVisuals(distance, true, false);

    const ready = distance >= threshold;
    if (ready !== lastCanRelease.current) {
      lastCanRelease.current = ready;
      setCanRelease(ready);
    }

    if (ready && !hasVibrated.current && haptic && typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate(15);
      } catch {
        // Ignore restricted vibration permissions
      }
      hasVibrated.current = true;
    } else if (!ready) {
      hasVibrated.current = false;
    }
  }, [isRefreshing, resistance, maxPull, threshold, haptic, scheduleVisuals, resetVisuals]);

  const handleTouchEnd = useCallback(async () => {
    if (!isTracking.current) return;
    isTracking.current = false;

    if (lastCanRelease.current && !isRefreshing && onRefresh) {
      setIsRefreshing(true);
      isPullingRef.current = false;
      applyVisuals(threshold, false, true);
      try {
        await Promise.resolve(onRefresh());
      } catch (err) {
        console.error('Pull to refresh failed:', err);
      } finally {
        setIsRefreshing(false);
        resetVisuals();
      }
    } else {
      resetVisuals();
    }
  }, [isRefreshing, onRefresh, threshold, applyVisuals, resetVisuals]);

  const handleTouchCancel = useCallback(() => {
    isTracking.current = false;
    resetVisuals();
  }, [resetVisuals]);

  return {
    isRefreshing,
    canRelease,
    indicatorRef,
    arrowRef,
    contentRef,
    touchHandlers: {
      onTouchStart: handleTouchStart,
      onTouchMove: handleTouchMove,
      onTouchEnd: handleTouchEnd,
      onTouchCancel: handleTouchCancel,
    },
  };
}

export default usePullToRefresh;
