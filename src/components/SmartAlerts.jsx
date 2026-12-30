/**
 * Smart Alerts Dashboard Component
 * Displays AI-generated alerts for regrowth, efficacy decline, and rescue recommendations
 */

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useTrials, useProjects, useActiveCategory, useAppActions } from '../hooks/useAppState.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { generateAllAlerts, getAlertCounts, ALERT_TYPES } from '../services/alertsService.js';
import { 
  AlertTriangle, AlertCircle, CheckCircle, Info,
  TrendingDown, Sprout, Clock, MapPin, ChevronRight,
  X, Bell, BellRing, Filter, Sparkles, RefreshCw
} from 'lucide-react';
import { toastService } from '../services/toastService.js';
import {
  isNotificationSupported,
  getNotificationPermission,
  requestNotificationPermission,
  sendPwaNotification,
  syncAllReminderNotifications
} from '../services/pwaNotificationService.js';

export default function SmartAlerts({ onViewTrial, compact = false }) {
  const trials = useTrials();
  const projects = useProjects();
  const activeCategory = useActiveCategory();
  const { getAppState } = useAppActions();
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all'); // all, critical, rescue, observation
  const [dismissed, setDismissed] = useState(new Set());
  const [analyzingTrialId, setAnalyzingTrialId] = useState(null);
  const [retryingAll, setRetryingAll] = useState(false);
  const [notifPermission, setNotifPermission] = useState(() => getNotificationPermission());

  const loadAlerts = useCallback(() => {
    setLoading(true);
    const currentState = getAppState();
    const allAlerts = generateAllAlerts(currentState);
    setAlerts(allAlerts);
    setLoading(false);

    // Send PWA notifications for photo issues, photo reminders, and auto-finalized trials
    if (getNotificationPermission() === 'granted') {
      const photoAlerts = allAlerts.filter(a =>
        a.type === ALERT_TYPES.PHOTO_ANALYSIS_INTERRUPTED || a.type === ALERT_TYPES.BROKEN_PHOTO
      );
      if (photoAlerts.length > 0) {
        const totalPhotos = photoAlerts.reduce((sum, a) => sum + (a.details?.totalUnanalyzed || a.details?.brokenCount || 1), 0);
        sendPwaNotification({
          title: 'Photo Issue / Observation Alert',
          body: `${totalPhotos} photo(s) across ${photoAlerts.length} trial(s) have issues or need AI analysis.`,
          tag: `photo-analysis-alert-${photoAlerts.map(a => a.trialId).join('-')}`,
          url: './index.html#/alerts'
        });
      }

      const reminderAlerts = allAlerts.filter(a => a.type === ALERT_TYPES.PHOTO_REMINDER);
      if (reminderAlerts.length > 0) {
        sendPwaNotification({
          title: 'Photo Observation Reminder',
          body: reminderAlerts.length === 1
            ? reminderAlerts[0].message
            : `${reminderAlerts.length} trials need a photo today to prevent auto-finalization.`,
          tag: `photo-reminder-smart-${new Date().toISOString().split('T')[0]}`,
          url: './index.html#/alerts',
          cooldownMs: 12 * 60 * 60 * 1000
        });
      }

      const autoFinalizedAlerts = allAlerts.filter(a => a.type === ALERT_TYPES.AUTO_FINALIZED);
      if (autoFinalizedAlerts.length > 0) {
        sendPwaNotification({
          title: 'Trial Auto-Finalized',
          body: autoFinalizedAlerts.length === 1
            ? autoFinalizedAlerts[0].message
            : `${autoFinalizedAlerts.length} trials were automatically finalized due to inactivity.`,
          tag: `auto-finalized-smart-${new Date().toISOString().split('T')[0]}`,
          url: './index.html#/alerts',
          cooldownMs: 12 * 60 * 60 * 1000
        });
      }

      const obsDueAlerts = allAlerts.filter(a => a.type === ALERT_TYPES.OBSERVATION_DUE);
      if (obsDueAlerts.length > 0) {
        sendPwaNotification({
          title: 'Observation Reminder Due',
          body: obsDueAlerts.length === 1
            ? obsDueAlerts[0].message
            : `${obsDueAlerts.length} trials have scheduled observations due.`,
          tag: `obs-due-smart-${new Date().toISOString().split('T')[0]}`,
          url: './index.html#/alerts',
          cooldownMs: 12 * 60 * 60 * 1000
        });
      }
    }
  }, [getAppState]);

  // Load alerts (deferred via microtask/timeout to avoid synchronous setState in effect)
  useEffect(() => {
    const initTimer = setTimeout(loadAlerts, 0);

    // Refresh every 5 minutes (only when visible & camera inactive) or when a broken photo is detected
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && (document.hidden || document.body?.classList?.contains('camera-active'))) {
        return;
      }
      loadAlerts();
    }, 5 * 60 * 1000);
    const handleBrokenPhoto = () => loadAlerts();
    window.addEventListener('miklens:broken-photo-detected', handleBrokenPhoto);
    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
      window.removeEventListener('miklens:broken-photo-detected', handleBrokenPhoto);
    };
  }, [trials, projects, activeCategory, loadAlerts]);

  // Get alert counts
  const counts = useMemo(() => getAlertCounts(alerts), [alerts]);

  // Filter alerts
  const filteredAlerts = useMemo(() => {
    let filtered = alerts.filter(a => !dismissed.has(a.id));
    
    switch (filter) {
      case 'critical':
        filtered = filtered.filter(a => a.severity.level >= 3);
        break;
      case 'rescue':
        filtered = filtered.filter(a => a.type === ALERT_TYPES.RESCUE_RECOMMENDED);
        break;
      case 'observation':
        filtered = filtered.filter(a => a.type === ALERT_TYPES.OBSERVATION_DUE || a.type === ALERT_TYPES.PHOTO_REMINDER);
        break;
      case 'regrowth':
        filtered = filtered.filter(a => a.type === ALERT_TYPES.REGROWTH_DETECTED);
        break;
      case 'stagnant':
        filtered = filtered.filter(a => a.type === 'stagnant');
        break;
      case 'anomaly':
        filtered = filtered.filter(a => a.type === 'anomaly');
        break;
      case 'photo_ai':
        filtered = filtered.filter(a => a.type === ALERT_TYPES.PHOTO_ANALYSIS_INTERRUPTED || a.type === ALERT_TYPES.BROKEN_PHOTO);
        break;
    }
    
    return filtered;
  }, [alerts, filter, dismissed]);

  const { isViewer } = useAuth();

  // Dismiss alert
  const handleDismiss = useCallback((alertId) => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot dismiss smart alerts.', type: 'error' });
      return;
    }
    setDismissed(prev => new Set([...prev, alertId]));
  }, [isViewer]);

  const handleEnableNotifications = useCallback(async () => {
    const perm = await requestNotificationPermission();
    setNotifPermission(perm);
    if (perm === 'granted') {
      toastService.show({ msg: 'PWA notifications enabled for Smart Alerts!', type: 'success' });
      syncAllReminderNotifications({ trials });
      const photoAlerts = alerts.filter(a => a.type === ALERT_TYPES.PHOTO_ANALYSIS_INTERRUPTED);
      if (photoAlerts.length > 0) {
        const totalPhotos = photoAlerts.reduce((sum, a) => sum + (a.details?.totalUnanalyzed || 1), 0);
        sendPwaNotification({
          title: 'Photo Observation Alert',
          body: `${totalPhotos} photo(s) across ${photoAlerts.length} trial(s) need AI analysis to capture observations.`,
          tag: `photo-analysis-alert-${photoAlerts.map(a => a.trialId).join('-')}`,
          url: './index.html#/alerts',
          force: true
        });
      }
      const reminderAlerts = alerts.filter(a => a.type === ALERT_TYPES.PHOTO_REMINDER);
      if (reminderAlerts.length > 0) {
        sendPwaNotification({
          title: 'Photo Observation Reminder',
          body: reminderAlerts.length === 1
            ? reminderAlerts[0].message
            : `${reminderAlerts.length} trials need a photo today to prevent auto-finalization.`,
          tag: `photo-reminder-smart-${new Date().toISOString().split('T')[0]}`,
          url: './index.html#/alerts',
          force: true
        });
      }
      const autoFinalizedAlerts = alerts.filter(a => a.type === ALERT_TYPES.AUTO_FINALIZED);
      if (autoFinalizedAlerts.length > 0) {
        sendPwaNotification({
          title: 'Trial Auto-Finalized',
          body: autoFinalizedAlerts.length === 1
            ? autoFinalizedAlerts[0].message
            : `${autoFinalizedAlerts.length} trials were automatically finalized due to inactivity.`,
          tag: `auto-finalized-smart-${new Date().toISOString().split('T')[0]}`,
          url: './index.html#/alerts',
          force: true
        });
      }
    } else if (perm === 'denied') {
      toastService.show({ msg: 'Notifications are blocked in browser settings.', type: 'error' });
    }
  }, [alerts, trials]);

  const handleDirectAnalyze = useCallback(async (alert) => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot run AI photo analysis.', type: 'error' });
      return;
    }
    if (typeof window.analyzeTrialPhotosById === 'function') {
      setAnalyzingTrialId(alert.trialId);
      try {
        const res = await window.analyzeTrialPhotosById(alert.trialId);
        if (res?.completed > 0) {
          toastService.show({ msg: `✓ Captured observations for ${res.completed} photo(s)!`, type: 'success' });
        } else if (res?.error) {
          toastService.show({ msg: `AI analysis failed: ${res.error}`, type: 'error' });
        } else {
          toastService.show({ msg: 'No pending/interrupted photos left to analyze.', type: 'info' });
        }
        loadAlerts();
      } catch (err) {
        toastService.show({ msg: `Analysis error: ${err?.message || 'Unknown error'}`, type: 'error' });
      } finally {
        setAnalyzingTrialId(null);
      }
    } else {
      try {
        sessionStorage.setItem('miklens_auto_analyze_trial_id', String(alert.trialId));
      } catch {
        // ignore storage errors
      }
      window.dispatchEvent(new CustomEvent('app:navigate_to_trial', { detail: { trialId: alert.trialId, autoAnalyze: true } }));
      if (onViewTrial) onViewTrial(alert.trialId);
      else window.location.hash = '#/trials';
    }
  }, [isViewer, loadAlerts, onViewTrial]);

  const handleRetryAllPhotos = useCallback(async () => {
    if (isViewer) {
      toastService.show({ msg: 'Viewer role cannot run AI photo analysis.', type: 'error' });
      return;
    }
    if (typeof window.autoHealTrialPhotos === 'function') {
      setRetryingAll(true);
      try {
        await window.autoHealTrialPhotos();
        loadAlerts();
      } catch (err) {
        toastService.show({ msg: `Retry failed: ${err?.message || 'Unknown error'}`, type: 'error' });
      } finally {
        setRetryingAll(false);
      }
    } else {
      try {
        sessionStorage.setItem('miklens_auto_heal_all', '1');
      } catch {
        // ignore storage errors
      }
      window.location.hash = '#/trials';
    }
  }, [isViewer, loadAlerts]);

  // Get alert icon
  const getAlertIcon = (type, severity) => {
    const iconClass = `w-5 h-5 ${severity.color === 'red' ? 'text-red-500' : severity.color === 'orange' ? 'text-orange-500' : severity.color === 'amber' ? 'text-amber-500' : 'text-blue-500'}`;
    
    switch (type) {
      case ALERT_TYPES.REGROWTH_DETECTED:
        return <Sprout className={iconClass} />;
      case ALERT_TYPES.EFFICACY_DECLINE:
        return <TrendingDown className={iconClass} />;
      case ALERT_TYPES.RESCUE_RECOMMENDED:
        return <AlertTriangle className={iconClass} />;
      case ALERT_TYPES.PHOTO_ANALYSIS_INTERRUPTED:
        return <Sparkles className={iconClass} />;
      case ALERT_TYPES.BROKEN_PHOTO:
        return <AlertTriangle className={iconClass} />;
      case ALERT_TYPES.OBSERVATION_DUE:
      case 'stagnant':
        return <Clock className={iconClass} />;
      case 'anomaly':
        return <AlertCircle className={iconClass} />;
      default:
        return <Info className={iconClass} />;
    }
  };

  // Get severity badge
  const getSeverityBadge = (severity) => {
    const colors = {
      red: 'bg-red-100 text-red-700 border-red-200',
      orange: 'bg-orange-100 text-orange-700 border-orange-200',
      amber: 'bg-amber-100 text-amber-700 border-amber-200',
      blue: 'bg-blue-100 text-blue-700 border-blue-200'
    };
    
    return (
      <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${colors[severity.color]}`}>
        {severity.label}
      </span>
    );
  };

  // Compact view
  if (compact) {
    const criticalCount = counts.critical + counts.high;
    
    if (alerts.length === 0) {
      return (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center gap-3">
          <CheckCircle className="w-6 h-6 text-emerald-600" />
          <div>
            <p className="font-semibold text-emerald-800">All Clear</p>
            <p className="text-xs text-emerald-600">No alerts requiring attention</p>
          </div>
        </div>
      );
    }

    return (
      <div className={`${criticalCount > 0 ? 'bg-red-50 border-red-200' : 'bg-amber-50 border-amber-200'} border rounded-xl p-4`}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-full flex items-center justify-center ${criticalCount > 0 ? 'bg-red-100' : 'bg-amber-100'}`}>
              <Bell className={`w-5 h-5 ${criticalCount > 0 ? 'text-red-600' : 'text-amber-600'}`} />
            </div>
            <div>
              <p className={`font-bold ${criticalCount > 0 ? 'text-red-800' : 'text-amber-800'}`}>
                {alerts.length} Alert{alerts.length !== 1 ? 's' : ''}
              </p>
              <p className="text-xs text-slate-600">
                {counts.critical > 0 && `${counts.critical} critical • `}
                {counts.high > 0 && `${counts.high} high priority • `}
                {filteredAlerts.length} requiring attention
              </p>
            </div>
          </div>
          <button 
            onClick={() => window.location.href = '#/alerts'}
            className="text-sm font-medium text-emerald-600 hover:text-emerald-700 flex items-center gap-1"
          >
            View <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
      {/* Header */}
      <div className="bg-gradient-to-r from-amber-500 to-orange-500 p-4 text-white">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="w-6 h-6" />
            <h3 className="font-bold text-lg">Smart Alerts</h3>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {!isViewer && alerts.some(a => a.type === ALERT_TYPES.PHOTO_ANALYSIS_INTERRUPTED && !dismissed.has(a.id)) && (
              <button
                onClick={handleRetryAllPhotos}
                disabled={retryingAll}
                className="bg-purple-700 hover:bg-purple-800 disabled:opacity-60 px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-sm"
                title="Retry AI analysis for all interrupted, failed, and pending photos"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retryingAll ? 'animate-spin' : ''}`} />
                {retryingAll ? 'Retrying All...' : `Retry All (${alerts.filter(a => a.type === ALERT_TYPES.PHOTO_ANALYSIS_INTERRUPTED && !dismissed.has(a.id)).length})`}
              </button>
            )}
            {isNotificationSupported() && notifPermission !== 'granted' && (
              <button
                onClick={handleEnableNotifications}
                className="bg-white/20 hover:bg-white/30 px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
                title="Enable PWA push notifications for Smart Alerts"
              >
                <BellRing className="w-3.5 h-3.5" /> Enable Notifications
              </button>
            )}
            {isNotificationSupported() && notifPermission === 'granted' && (
              <span className="bg-emerald-500/30 px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1">
                <BellRing className="w-3.5 h-3.5" /> Notifications On
              </span>
            )}
            {alerts.length > 0 && (
              <span className="bg-white/20 px-3 py-1 rounded-full text-sm font-semibold">
                {alerts.length} active
              </span>
            )}
          </div>
        </div>
        <p className="text-amber-100 text-sm mt-1">
          Automated scientific monitoring for weed regrowth, trial lifecycle reminders, and observation checks
        </p>
      </div>

      {/* Filter Tabs */}
      <div className="flex border-b border-slate-200 overflow-x-auto">
        {[
          { id: 'all', label: 'All', count: alerts.length - dismissed.size },
          { id: 'photo_ai', label: 'Photo AI', count: alerts.filter(a => (a.type === ALERT_TYPES.PHOTO_ANALYSIS_INTERRUPTED || a.type === ALERT_TYPES.BROKEN_PHOTO) && !dismissed.has(a.id)).length },
          { id: 'critical', label: 'High Priority', count: counts.critical + counts.high },
          { id: 'observation', label: 'Observation Due', count: alerts.filter(a => (a.type === ALERT_TYPES.OBSERVATION_DUE || a.type === ALERT_TYPES.PHOTO_REMINDER) && !dismissed.has(a.id)).length },
          { id: 'regrowth', label: 'Regrowth', count: alerts.filter(a => a.type === ALERT_TYPES.REGROWTH_DETECTED && !dismissed.has(a.id)).length },
          { id: 'stagnant', label: 'Stagnant', count: alerts.filter(a => a.type === 'stagnant' && !dismissed.has(a.id)).length },
          { id: 'anomaly', label: 'Anomalies', count: alerts.filter(a => a.type === 'anomaly' && !dismissed.has(a.id)).length }
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setFilter(tab.id)}
            className={`px-4 py-3 text-sm font-medium whitespace-nowrap transition ${
              filter === tab.id
                ? 'text-amber-600 border-b-2 border-amber-600 bg-amber-50/50'
                : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'
            }`}
          >
            {tab.label}
            {tab.count > 0 && (
              <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-xs ${
                filter === tab.id ? 'bg-amber-200 text-amber-800' : 'bg-slate-200 text-slate-700'
              }`}>
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Alert List */}
      <div className="p-4">
        {loading ? (
          <div className="py-8 text-center">
            <div className="w-8 h-8 border-4 border-amber-200 border-t-amber-600 rounded-full animate-spin mx-auto mb-3" />
            <p className="text-slate-500 text-sm">Analyzing trials...</p>
          </div>
        ) : filteredAlerts.length === 0 ? (
          <div className="text-center py-12">
            {alerts.length === 0 ? (
              <>
                <CheckCircle className="w-12 h-12 text-emerald-300 mx-auto mb-3" />
                <p className="font-semibold text-slate-700">All Trials Looking Good</p>
                <p className="text-sm text-slate-500 mt-1">No alerts detected at this time</p>
              </>
            ) : (
              <>
                <Filter className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                <p className="font-semibold text-slate-700">No {filter !== 'all' ? filter : ''} alerts</p>
                <p className="text-sm text-slate-500 mt-1">Try changing the filter</p>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {filteredAlerts.map(alert => (
              <div 
                key={alert.id}
                className={`p-4 rounded-xl border-2 transition hover:shadow-md ${
                  alert.severity.color === 'red' ? 'bg-red-50 border-red-200' :
                  alert.severity.color === 'orange' ? 'bg-orange-50 border-orange-200' :
                  alert.severity.color === 'amber' ? 'bg-amber-50 border-amber-200' :
                  'bg-blue-50 border-blue-200'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-start gap-3">
                    <div className={`p-2 rounded-lg ${
                      alert.severity.color === 'red' ? 'bg-red-100' :
                      alert.severity.color === 'orange' ? 'bg-orange-100' :
                      alert.severity.color === 'amber' ? 'bg-amber-100' :
                      'bg-blue-100'
                    }`}>
                      {getAlertIcon(alert.type, alert.severity)}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <h4 className="font-bold text-slate-800">{alert.title}</h4>
                        {getSeverityBadge(alert.severity)}
                      </div>
                      <p className="text-sm text-slate-600">{alert.message}</p>
                      <p className="text-xs text-slate-500 mt-1 flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> {alert.trialName}
                      </p>
                      
                      {/* Actionable details */}
                      {alert.details && (
                        <div className="mt-2 text-xs text-slate-600 bg-white/50 p-2 rounded">
                          {Array.isArray(alert.details.errorReasons) && alert.details.errorReasons.length > 0 && (
                            <div>
                              <strong>Issue:</strong> {alert.details.errorReasons.join(' • ')}
                            </div>
                          )}
                          {alert.type === ALERT_TYPES.REGROWTH_DETECTED && (
                            <>
                              Weed cover increased from {alert.details.minCover?.toFixed(1)}% to {alert.details.currentCover?.toFixed(1)}% over {alert.details.daysSinceMin} days
                            </>
                          )}
                          {alert.type === ALERT_TYPES.RESCUE_RECOMMENDED && (
                            <>
                              <strong>Reason:</strong> {alert.details.reason}
                              <br />
                              <strong>Recommended window:</strong> {alert.details.recommendedWindow}
                            </>
                          )}
                          {alert.type === ALERT_TYPES.OBSERVATION_DUE && (
                            <>
                              Last observation: {alert.details.lastDAA} DAA
                              <br />
                              Target: {alert.details.recommendedDAA} DAA
                              {alert.details.overdue && (
                                <span className="text-red-600 font-semibold"> • {alert.details.daysOverdue} days overdue</span>
                              )}
                            </>
                          )}
                        </div>
                      )}
                      
                      {/* Action buttons */}
                      {alert.actionable && (
                        <div className="flex flex-wrap gap-2 mt-3">
                          {alert.canDirectAnalyze && !isViewer && (
                            <button
                              onClick={() => handleDirectAnalyze(alert)}
                              disabled={analyzingTrialId === alert.trialId}
                              className="px-3 py-1.5 bg-purple-600 text-white rounded-lg text-sm font-medium hover:bg-purple-700 disabled:opacity-60 transition cursor-pointer flex items-center gap-1.5"
                            >
                              {analyzingTrialId === alert.trialId ? (
                                <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Analyzing...</>
                              ) : (
                                <><Sparkles className="w-3.5 h-3.5" /> Analyze Now</>
                              )}
                            </button>
                          )}
                          <button
                            onClick={() => {
                              window.dispatchEvent(new CustomEvent('app:navigate_to_trial', { detail: { trialId: alert.trialId } }));
                              if (onViewTrial) onViewTrial(alert.trialId);
                            }}
                            className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-sm font-medium hover:bg-amber-700 transition cursor-pointer"
                          >
                            {alert.actionLabel || 'View Trial'} →
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  
                  <button
                    onClick={() => handleDismiss(alert.id)}
                    className="p-1.5 hover:bg-black/5 rounded-lg text-slate-400 hover:text-slate-600 transition"
                    title="Dismiss"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Summary Footer */}
      {!loading && alerts.length > 0 && (
        <div className="bg-slate-50 px-4 py-3 border-t border-slate-200">
          <div className="flex flex-wrap gap-4 text-xs text-slate-600">
            {counts.critical > 0 && (
              <span className="flex items-center gap-1 text-red-600 font-semibold">
                <AlertCircle className="w-3.5 h-3.5" /> {counts.critical} Critical
              </span>
            )}
            {counts.high > 0 && (
              <span className="flex items-center gap-1 text-orange-600 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5" /> {counts.high} High
              </span>
            )}
            {counts.medium > 0 && (
              <span className="flex items-center gap-1 text-amber-600">
                <Info className="w-3.5 h-3.5" /> {counts.medium} Medium
              </span>
            )}
            <span className="ml-auto text-slate-400">
              Last updated: {new Date().toLocaleTimeString()}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
