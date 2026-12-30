// src/hooks/useUnsavedPhotosGuard.js
// Protects unsaved captured photos in desktop browsers & mobile PWAs against:
//   1. Accidental tab refresh / close (`beforeunload`)
//   2. Browser / Android swipe-back button (`popstate`)
//   3. Accidental `Escape` key press

import { useEffect, useRef } from 'react';

export function useUnsavedPhotosGuard(isActive, onAttemptLeave) {
  const onAttemptLeaveRef = useRef(onAttemptLeave);
  const guardPushedRef = useRef(false);
  const ignoringPopRef = useRef(false);

  useEffect(() => {
    onAttemptLeaveRef.current = onAttemptLeave;
  });

  useEffect(() => {
    if (!isActive || typeof window === 'undefined') return;

    // 1. Browser refresh / close tab guard
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
      return '';
    };

    // 2. Escape key guard
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onAttemptLeaveRef.current?.('escape');
      }
    };

    // 3. Browser / Android PWA Back button guard
    const guardState = { miklensPhotoGuard: true, ts: Date.now() };
    try {
      window.history.pushState(guardState, '');
      guardPushedRef.current = true;
    } catch {
      guardPushedRef.current = false;
    }

    const handlePopState = () => {
      if (ignoringPopRef.current) return;
      // Re-push guard immediately so user stays on the photo screen until confirmed
      try {
        window.history.pushState({ miklensPhotoGuard: true, ts: Date.now() }, '');
        guardPushedRef.current = true;
      } catch {
        // ignore restricted history environments
      }
      onAttemptLeaveRef.current?.('back');
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('popstate', handlePopState);
      if (guardPushedRef.current) {
        guardPushedRef.current = false;
        ignoringPopRef.current = true;
        try {
          if (window.history.state?.miklensPhotoGuard) {
            window.history.back();
          }
        } catch {
          // ignore
        } finally {
          setTimeout(() => {
            ignoringPopRef.current = false;
          }, 150);
        }
      }
    };
  }, [isActive]);
}

export default useUnsavedPhotosGuard;
