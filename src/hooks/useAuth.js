import { useCallback } from 'react';
import { useAuth as useAuthSlice, useActiveCategory, useAppActions } from './useAppState.jsx';
import { loginUser } from '../services/db.js';
import { fbLogin, fbLogout } from '../services/firebaseAuth.js';
import { initFirebase, isFirebaseReady } from '../services/firebase.js';
import { hasAccess } from '../utils/categoryConfig.js';
import { purgeAllSensitiveBrowserCaches } from '../utils/security.js';
import { clearMfaTabSession } from '../services/mfaService.js';

export function useAuth() {
  const authSlice = useAuthSlice();
  const activeCategorySlice = useActiveCategory();
  const { dispatch, getAppState } = useAppActions();

  const login = useCallback(async (username, password) => {
    const settings = getAppState().settings;
    const useFirebase = settings?.firebaseEnabled;

    if (useFirebase) {
      // Ensure Firebase is initialized
      if (!isFirebaseReady()) {
        try {
          initFirebase(settings.firebaseConfig);
        } catch (err) {
          return { success: false, message: 'Firebase not configured properly: ' + err.message };
        }
      }

      const result = await fbLogin(username, password);
      if (result.success) {
        const user = result.user;
        const role = String(user?.Role || user?.role || 'user').toLowerCase();
        dispatch({
          type: 'SET_AUTH',
          payload: {
            user: { ...user, uid: result.uid, role },
            token: result.token,
            uid: result.uid,
            username,
            authProvider: 'firebase',
          }
        });
        return { success: true, user };
      }
      return result;
    }

    // ── Legacy Google Sheet auth ──────────────────────────────────────────────
    try {
      const response = await loginUser({ username, password }, getAppState);
      const userDataRaw = response?.user || response;
      const userData = userDataRaw ? { ...userDataRaw } : null;
      if (userData) {
        delete userData.Password;
        delete userData.password;
      }
      const tokenValue = response?.token || response?.Token || response?.user?.token || response?.user?.Token || username;

      if (userData && (userData.ID || userData.Username || userData.username)) {
        // SECURITY: Don't store password in localStorage - only keep in memory for session
        dispatch({
          type: 'SET_AUTH',
          payload: { user: userData, token: tokenValue, username, authProvider: 'sheet' }
        });
        return { success: true, user: userData };
      }
      return { success: false, message: response?.message || 'Login failed' };
    } catch (error) {
      return { success: false, message: error.message };
    }
  }, [dispatch, getAppState]);

  const logout = useCallback(async () => {
    const authProvider = getAppState()?.auth?.authProvider;
    if (authProvider === 'firebase') {
      try { await fbLogout(); } catch (_) {}
    }
    clearMfaTabSession();
    await purgeAllSensitiveBrowserCaches();
    dispatch({ type: 'LOGOUT' });
  }, [dispatch, getAppState]);

  const user = authSlice?.user;
  const roleRaw = String(user?.Role || user?.role || '').toLowerCase();
  const isAdmin = roleRaw === 'admin';
  const isDeveloper = roleRaw === 'developer';
  const activeCategory = activeCategorySlice || 'herbicide';
  const isViewer = roleRaw === 'viewer' || (!isAdmin && !isDeveloper && !hasAccess(user, activeCategory, 'write'));
  const isAuthenticated = !!user && !!authSlice?.token;

  const hasCategoryAccess = useCallback((categoryId, action = 'read') => {
    return hasAccess(user, categoryId, action);
  }, [user]);

  return {
    user,
    uid: authSlice?.uid || user?.uid || '',
    token: authSlice?.token,
    isAuthenticated,
    isAdmin,
    isDeveloper,
    isViewer,
    login,
    logout,
    hasCategoryAccess
  };
}
