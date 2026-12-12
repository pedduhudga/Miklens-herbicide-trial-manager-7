import React, { useState, useEffect, useRef } from 'react';
import { Menu, Sun, SunMedium, Download, LogOut, Key, User, X } from 'lucide-react';
import SyncStatus from './SyncStatus.jsx';
import { triggerHaptic } from '../utils/nativeCapabilities.js';
import { useAuth } from '../hooks/useAuth.js';
import { useActiveCategory, useSyncQueue } from '../hooks/useAppState.jsx';
import { getCategoryConfig } from '../utils/categoryConfig.js';
import { useConfirm } from './ConfirmDialogProvider.jsx';
import safeStorage from '../utils/safeStorage.js';
import { getSyncCounts, subscribeSyncCounts } from '../services/syncTracker.js';

export default function TopBar({ title, onMenuClick }) {
  const { user, logout } = useAuth();
  const activeCategory = useActiveCategory();
  const appSyncQueue = useSyncQueue({ optional: true }) || [];
  const [mobileOnline, setMobileOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [syncCounts, setSyncCounts] = useState(() => getSyncCounts());
  const { confirm } = useConfirm();
  const catConfig = getCategoryConfig(activeCategory || 'herbicide');
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const profileMenuRef = useRef(null);

  const [highContrast, setHighContrast] = useState(() => {
    return typeof document !== 'undefined' && document.body.classList.contains('high-contrast');
  });
  const [canInstall, setCanInstall] = useState(() => typeof window !== 'undefined' && Boolean(window.__pwaCanInstall));

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target)) {
        setShowProfileMenu(false);
      }
    };
    if (showProfileMenu) {
      document.addEventListener('mousedown', handleOutsideClick);
      document.addEventListener('touchstart', handleOutsideClick);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, [showProfileMenu]);

  useEffect(() => {
    const handleCanInstall = () => setCanInstall(true);
    const handleInstalled = () => setCanInstall(false);
    window.addEventListener('pwa:can-install', handleCanInstall);
    window.addEventListener('pwa:installed', handleInstalled);
    return () => {
      window.removeEventListener('pwa:can-install', handleCanInstall);
      window.removeEventListener('pwa:installed', handleInstalled);
    };
  }, []);

  const handleInstallClick = () => {
    triggerHaptic('selection');
    window.dispatchEvent(new CustomEvent('pwa-show-install'));
  };

  const toggleHighContrast = () => {
    triggerHaptic('light');
    if (typeof document !== 'undefined') {
      const isCurrentlyHigh = document.body.classList.contains('high-contrast');
      if (isCurrentlyHigh) {
        document.body.classList.remove('high-contrast');
        safeStorage.removeItem('field_high_contrast');
        setHighContrast(false);
      } else {
        document.body.classList.add('high-contrast');
        safeStorage.setItem('field_high_contrast', 'true');
        setHighContrast(true);
      }
    }
  };

  useEffect(() => {
    const onOnline = () => setMobileOnline(true);
    const onOffline = () => setMobileOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const unsubscribeCounts = subscribeSyncCounts(setSyncCounts);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      unsubscribeCounts();
    };
  }, []);

  const mobilePendingCount =
    (appSyncQueue || []).filter(s => s.status === 'pending' || s.status === 'failed' || s.status === 'uploading' || !s.status).length +
    (syncCounts.pendingWrites || 0);
  const mobileSyncedCount = Math.max(
    (appSyncQueue || []).filter(s => s.status === 'completed').length,
    syncCounts.syncedCount || 0
  );

  useEffect(() => {
    if (typeof document !== 'undefined' && safeStorage.getItem('field_high_contrast') === 'true') {
      document.body.classList.add('high-contrast');
      setHighContrast(true);
    }
  }, []);

  return (
    <header 
      className="bg-white/95 border-b border-slate-200/70 px-4 py-2.5 flex flex-col gap-1.5 flex-shrink-0 shadow-sm sticky top-0 z-20 w-full max-w-full"
      style={{ 
        paddingTop: 'max(10px, env(safe-area-inset-top))',
        paddingLeft: 'max(16px, env(safe-area-inset-left))',
        paddingRight: 'max(16px, env(safe-area-inset-right))'
      }}
    >
      {/* Mobile-only compact top sync counter bar in small font */}
      <div className="md:hidden flex items-center justify-between text-[10px] font-semibold leading-none px-2 py-1 rounded-md bg-slate-100/90 border border-slate-200/80">
        <span className={mobileOnline ? 'text-emerald-700' : 'text-amber-700'}>
          {mobileOnline ? '● Online' : '● Offline'}
        </span>
        <span className="text-slate-700">
          <span className={mobilePendingCount > 0 ? 'text-amber-700 font-bold' : 'text-slate-600'}>
            {mobilePendingCount} to sync
          </span>
          {' · '}
          <span className="text-emerald-700 font-bold">{mobileSyncedCount} synced</span>
        </span>
      </div>

      <div className="flex justify-between items-center w-full min-w-0">
      <button
        onClick={onMenuClick}
        aria-label="Toggle menu"
        className="md:hidden -ml-2 p-2.5 rounded-xl text-slate-600 hover:bg-slate-100 btn-interactive touch-manipulation"
      >
        <Menu className="w-6 h-6" />
      </button>

      <h1 className="text-base sm:text-xl font-bold text-slate-800 tracking-tight truncate flex-1 text-left mx-1 sm:mx-2 min-w-0">
        {title}
      </h1>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {canInstall && (
          <button
            onClick={handleInstallClick}
            className="flex items-center gap-1.5 px-2 sm:px-3 py-1.5 rounded-xl bg-[#154734]/10 text-[#154734] hover:bg-[#154734]/15 border border-[#154734]/20 font-bold text-xs shadow-2xs transition active:scale-95 touch-manipulation"
            title="Install Miklens Trial Manager PWA to home screen"
          >
            <Download className="w-3.5 h-3.5 text-[#154734]" />
            <span className="hidden sm:inline">Install</span>
          </button>
        )}

        <button
          onClick={toggleHighContrast}
          className={`p-2 rounded-xl border transition btn-interactive touch-manipulation ${
            highContrast 
              ? 'bg-amber-100 border-amber-300 text-amber-800 shadow-sm' 
              : 'border-slate-200 text-slate-500 hover:text-slate-700 hover:bg-slate-50'
          }`}
          title={highContrast ? 'Sunlight Mode Active (Click to disable)' : 'Enable Outdoor Sunlight Mode'}
          aria-label="Toggle Sunlight High-Contrast Mode"
        >
          {highContrast ? <SunMedium className="w-4 h-4 text-amber-600 fill-amber-500" /> : <Sun className="w-4 h-4" />}
        </button>

        <SyncStatus />

        {/* Mobile Quick User Profile & Logout Button */}
        {user && (
          <div className="relative md:hidden" ref={profileMenuRef}>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setShowProfileMenu(!showProfileMenu);
              }}
              className="w-8 h-8 rounded-full flex items-center justify-center font-black text-xs uppercase shadow-xs border border-white/80 active:scale-95 transition"
              style={{ background: catConfig?.color?.hexLight || '#e0f2fe', color: catConfig?.color?.hex || '#0284c7' }}
              title="Account & Sign Out"
              aria-label="Account & Sign Out"
            >
              {(user.displayName || user.Name || user.username || user.Username || user.email || 'U')[0]}
            </button>

            {showProfileMenu && (
              <div className="absolute right-0 top-full mt-2 w-56 bg-white border border-slate-200 rounded-2xl shadow-2xl p-3 z-[110] animate-scale-in text-xs space-y-2">
                <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100">
                  <div 
                    className="w-9 h-9 rounded-full flex items-center justify-center font-bold text-sm uppercase shrink-0"
                    style={{ background: catConfig?.color?.hexLight || '#e0f2fe', color: catConfig?.color?.hex || '#0284c7' }}
                  >
                    {(user.displayName || user.Name || user.username || user.Username || user.email || 'U')[0]}
                  </div>
                  <div className="overflow-hidden">
                    <p className="font-bold text-slate-900 truncate">
                      {user.displayName || user.Name || user.username || user.Username || user.email}
                    </p>
                    <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">
                      {user.role || user.Role || 'Researcher'}
                    </p>
                  </div>
                </div>

                {canInstall && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowProfileMenu(false);
                      handleInstallClick();
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 text-emerald-800 font-bold hover:bg-emerald-100 transition active:scale-95"
                  >
                    <Download className="w-4 h-4 text-emerald-600" />
                    <span>Install App</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={async () => {
                    setShowProfileMenu(false);
                    if (await confirm('Log out of this account?', { title: 'Log Out', confirmLabel: 'Log Out', variant: 'danger' })) {
                      logout();
                    }
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-red-600 hover:bg-red-50 font-bold transition active:scale-95"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      </div>
    </header>
  );
}