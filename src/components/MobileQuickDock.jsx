import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Zap, FlaskConical, FolderKanban, QrCode, RefreshCw, Search,
  Bot, MapPin, FileBarChart, Sprout, X, EyeOff, Wand2
} from 'lucide-react';
import { triggerHaptic } from '../utils/nativeCapabilities.js';

export function MobileQuickDock({ onRefreshData }) {
  const [isOpen, setIsOpen] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);
  const [isHidden, setIsHidden] = useState(() => {
    if (typeof document === 'undefined') return false;
    return document.body.classList.contains('camera-active') || document.body.classList.contains('hide-bottom-nav');
  });
  const navigate = useNavigate();

  useEffect(() => {
    try {
      if (sessionStorage.getItem('pwa-quick-dock-dismissed')) {
        setIsDismissed(true);
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    const checkVisibility = () => {
      const hidden = document.body.classList.contains('camera-active') || document.body.classList.contains('hide-bottom-nav');
      setIsHidden(hidden);
      if (hidden) setIsOpen(false);
    };
    checkVisibility();
    const observer = new MutationObserver(checkVisibility);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('camera:toggle', checkVisibility);
    return () => {
      observer.disconnect();
      window.removeEventListener('camera:toggle', checkVisibility);
    };
  }, []);

  const handleDismiss = () => {
    triggerHaptic('medium');
    try {
      sessionStorage.setItem('pwa-quick-dock-dismissed', 'true');
    } catch { /* ignore */ }
    setIsDismissed(true);
    setIsOpen(false);
  };

  const actions = [
    {
      label: 'Sync Fresh Data',
      desc: 'Re-fetch latest trials & projects from server',
      icon: RefreshCw,
      color: 'bg-emerald-600 text-white',
      onClick: () => {
        if (onRefreshData) onRefreshData();
      },
    },
    {
      label: 'Plot QR Scanner',
      desc: 'Scan field plot QR code for instant logging',
      icon: QrCode,
      color: 'bg-teal-600 text-white',
      path: '/scanner',
    },
    {
      label: 'Field Trials',
      desc: 'View, log & monitor active trials',
      icon: Sprout,
      color: 'bg-emerald-500 text-white',
      path: '/trials',
    },
    {
      label: 'Projects (Grouped)',
      desc: 'Batch observations & project dashboards',
      icon: FolderKanban,
      color: 'bg-indigo-500 text-white',
      path: '/projects',
    },
    {
      label: 'Formulations',
      desc: 'Recipes, dosages & active ingredients',
      icon: FlaskConical,
      color: 'bg-violet-500 text-white',
      path: '/formulations',
    },
    {
      label: 'Formulation Lab',
      desc: 'Cost-dosage optimizer & what-if workbench',
      icon: Wand2,
      color: 'bg-fuchsia-600 text-white',
      path: '/optimizer',
    },
    {
      label: 'AI Agronomist',
      desc: 'Ask AI about trial efficacy & weeds',
      icon: Bot,
      color: 'bg-cyan-600 text-white',
      path: '/ai-assistant',
    },
    {
      label: 'Field Map',
      desc: 'GPS plot locations & spatial view',
      icon: MapPin,
      color: 'bg-amber-500 text-white',
      path: '/map',
    },
    {
      label: 'Reports & Cards',
      desc: 'Generate PDF, Excel, DOCX & PPTX reports',
      icon: FileBarChart,
      color: 'bg-blue-600 text-white',
      path: '/reports',
    },
    {
      label: 'Smart Search',
      desc: 'Search across trials, formulations & projects',
      icon: Search,
      color: 'bg-slate-700 text-white',
      path: '/search',
    },
  ];

  const handleActionClick = (action) => {
    triggerHaptic('medium');
    setIsOpen(false);
    if (action.onClick) {
      action.onClick();
    } else if (action.path) {
      navigate(action.path);
    }
  };

  if (isDismissed || isHidden) return null;

  return (
    <>
      {/* Floating Action Button for Mobile */}
      <div
        className="md:hidden fixed right-3.5 z-[45]"
        style={{ bottom: 'calc(5rem + env(safe-area-inset-bottom, 0px))' }}
      >
        <button
          type="button"
          onClick={() => { triggerHaptic('light'); setIsOpen(!isOpen); }}
          className={`w-11 h-11 rounded-2xl shadow-lg flex items-center justify-center transition-all duration-200 ${
            isOpen
              ? 'bg-slate-900 text-white rotate-90 scale-105 ring-2 ring-slate-900/20'
              : 'bg-emerald-700 hover:bg-emerald-800 text-white active:scale-95 shadow-emerald-900/25 border border-emerald-500/40'
          }`}
          aria-label="Quick Actions Dock"
        >
          {isOpen ? <X size={20} /> : <Zap size={20} />}
        </button>
      </div>

      {/* Mobile Action Drawer Sheet */}
      {isOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex flex-col justify-end bg-slate-950/60 backdrop-blur-xs">
          <div className="flex-1" onClick={() => setIsOpen(false)} />

          <div className="bg-white rounded-t-3xl border-t border-slate-200 px-5 pt-3 pb-20 space-y-4 max-h-[82dvh] overflow-y-auto shadow-2xl">
            <div className="w-10 h-1 bg-slate-300 rounded-full mx-auto" />
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                  <Zap size={16} />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">Quick Actions</h3>
                  <p className="text-[11px] text-slate-500">One-tap shortcuts for field operations</p>
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleDismiss}
                  className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-semibold rounded-lg flex items-center gap-1 transition-colors"
                  title="Hide quick button for this session"
                >
                  <EyeOff size={14} />
                  <span>Hide</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="p-1.5 rounded-full hover:bg-slate-100 text-slate-400"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              {actions.map((action, idx) => {
                const Icon = action.icon;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleActionClick(action)}
                    className="flex items-center gap-3.5 p-3 rounded-2xl border border-slate-100 hover:border-emerald-200 hover:bg-emerald-50/50 active:scale-[0.98] transition-all text-left group min-h-[52px]"
                  >
                    <div className={`w-10 h-10 rounded-xl ${action.color} flex items-center justify-center shrink-0 shadow-md`}>
                      <Icon size={20} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-slate-800 group-hover:text-emerald-700">{action.label}</p>
                      <p className="text-[11px] text-slate-400 truncate">{action.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default MobileQuickDock;
