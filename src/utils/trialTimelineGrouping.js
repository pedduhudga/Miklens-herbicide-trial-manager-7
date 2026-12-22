import { parseCustomDate } from './dateUtils.js';
import { getTrialCalculatedEfficacy } from './formulationTrialUtils.js';
import { calculateEffectiveControlDays } from './trialLifecycle.js';

function getNutritionMonitoringDays(t) {
  if (t.FinalControlDuration) return parseInt(t.FinalControlDuration, 10) || 0;
  const parsedD = t.Date ? (parseCustomDate(t.Date) || new Date(t.Date)) : null;
  if (parsedD && !isNaN(parsedD.getTime())) {
    return Math.max(0, Math.round((new Date() - parsedD) / 86400000));
  }
  return 0;
}

function getTrialDateGroupKey(trialDateStr) {
  if (!trialDateStr) return 'No Date Set';
  const d = parseCustomDate(trialDateStr);
  if (!d || isNaN(d.getTime())) return 'No Date Set';

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  const trialDate = new Date(d.getFullYear(), d.getMonth(), d.getDate());

  if (trialDate.getTime() === today.getTime()) return 'Today';
  if (trialDate.getTime() === yesterday.getTime()) return 'Yesterday';
  return trialDate.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * Groups already-filtered/sorted trials for Timeline / Tiered view.
 * Preserves exact sort order for search, overdue, obs, name, and shared modes;
 * groups into meaningful tiers for control-days, kill-rate, and best modes;
 * groups by date only for date-desc and date-asc.
 */
export function buildGroupedTimelineTrials(filteredTrials, {
  activeTab,
  sortBy,
  activeCategory,
  deferredSearch,
} = {}) {
  if (activeTab === 'rcbd') return [];
  if (!Array.isArray(filteredTrials) || filteredTrials.length === 0) return [];

  if (deferredSearch && deferredSearch.trim().length > 0) {
    return [{
      key: `Search Results for "${deferredSearch.trim()}" (${filteredTrials.length} ${filteredTrials.length === 1 ? 'match' : 'matches'})`,
      isSearchGroup: true,
      trials: filteredTrials,
    }];
  }

  if (sortBy === 'overdue') {
    return [{
      key: `⚠️ Prioritized by Most Overdue Observation (${filteredTrials.length} ${filteredTrials.length === 1 ? 'trial' : 'trials'})`,
      isSearchGroup: true,
      trials: filteredTrials,
    }];
  }

  if (sortBy === 'obs' || sortBy === 'name' || sortBy === 'shared') {
    const groupTitle = sortBy === 'obs'
      ? `📊 Sorted by Most Observations (${filteredTrials.length})`
      : sortBy === 'name'
      ? `🧪 Sorted by Formulation A–Z (${filteredTrials.length})`
      : `👥 Sorted by Shared Status (${filteredTrials.length})`;
    return [{
      key: groupTitle,
      isSearchGroup: true,
      trials: filteredTrials,
    }];
  }

  const isNutrition = activeCategory === 'nutrition' || activeCategory === 'biostimulant';

  if (sortBy === 'control-days') {
    const isFungicide = activeCategory === 'fungicide';
    const isPesticide = activeCategory === 'pesticide';
    const suffix = isNutrition ? 'Days Monitored' : isFungicide ? 'Days Protection' : isPesticide ? 'Days Suppression' : 'Days Control';
    const tiers = [
      { key: `🏆 30+ ${suffix}`, min: 30, max: Infinity, trials: [] },
      { key: `⭐ 20–29 ${suffix}`, min: 20, max: 29.99, trials: [] },
      { key: `🌿 10–19 ${suffix}`, min: 10, max: 19.99, trials: [] },
      { key: `🌱 1–9 ${suffix}`, min: 1, max: 9.99, trials: [] },
      { key: `⚠️ 0 ${suffix} / Low`, min: -Infinity, max: 0.99, trials: [] },
    ];
    filteredTrials.forEach(t => {
      const days = isNutrition
        ? getNutritionMonitoringDays(t)
        : (calculateEffectiveControlDays(t) || (parseInt(t.FinalControlDuration, 10) || 0));
      const tier = tiers.find(tr => days >= tr.min && days <= tr.max) || tiers[tiers.length - 1];
      tier.trials.push(t);
    });
    return tiers.filter(tr => tr.trials.length > 0);
  }

  if (sortBy === 'kill-rate') {
    const tiers = isNutrition ? [
      { key: '🏆 Exceptional Vigor & Yield (≥ 20%)', min: 20, max: Infinity, trials: [] },
      { key: '⭐ Strong Growth Boost (10% – 19%)', min: 10, max: 19.99, trials: [] },
      { key: '🌿 Moderate Vigor (5% – 9%)', min: 5, max: 9.99, trials: [] },
      { key: '⚠️ Low Vigor (< 5%)', min: -Infinity, max: 4.99, trials: [] },
    ] : activeCategory === 'fungicide' ? [
      { key: '🏆 High Disease Control (≥ 85%)', min: 85, max: Infinity, trials: [] },
      { key: '⭐ Good Disease Control (70% – 84%)', min: 70, max: 84.99, trials: [] },
      { key: '🌿 Moderate Control (50% – 69%)', min: 50, max: 69.99, trials: [] },
      { key: '⚠️ Low Disease Control (< 50%)', min: -Infinity, max: 49.99, trials: [] },
    ] : activeCategory === 'pesticide' ? [
      { key: '🏆 High Pest Mortality (≥ 85%)', min: 85, max: Infinity, trials: [] },
      { key: '⭐ Good Knockdown (70% – 84%)', min: 70, max: 84.99, trials: [] },
      { key: '🌿 Moderate Suppression (50% – 69%)', min: 50, max: 69.99, trials: [] },
      { key: '⚠️ Low Mortality (< 50%)', min: -Infinity, max: 49.99, trials: [] },
    ] : [
      { key: '🏆 Excellent Kill Rate (≥ 70%)', min: 70, max: Infinity, trials: [] },
      { key: '⭐ Good Kill Rate (55% – 69%)', min: 55, max: 69.99, trials: [] },
      { key: '🌿 Fair Kill Rate (40% – 54%)', min: 40, max: 54.99, trials: [] },
      { key: '⚠️ Low Kill Rate (< 40%)', min: -Infinity, max: 39.99, trials: [] },
    ];
    filteredTrials.forEach(t => {
      const eff = getTrialCalculatedEfficacy(t, activeCategory) ?? 0;
      const tier = tiers.find(tr => eff >= tr.min && eff <= tr.max) || tiers[tiers.length - 1];
      tier.trials.push(t);
    });
    return tiers.filter(tr => tr.trials.length > 0);
  }

  if (sortBy === 'best') {
    const tiers = [
      {
        key: isNutrition
          ? '🏆 Top Tier: Peak Vigor & Extended Monitoring'
          : activeCategory === 'fungicide'
          ? '🏆 Top Tier: High Control & Extended Protection'
          : activeCategory === 'pesticide'
          ? '🏆 Top Tier: Rapid Knockdown & Sustained Suppression'
          : '🏆 Top Tier: High Kill & Extended Control',
        minScore: 65,
        trials: [],
      },
      { key: '⭐ Strong Performance', minScore: 45, trials: [] },
      { key: '🌿 Moderate Performance', minScore: 25, trials: [] },
      { key: isNutrition ? '⚠️ Developing / Low Vigor' : '⚠️ Developing / Low Control', minScore: -Infinity, trials: [] },
    ];
    filteredTrials.forEach(t => {
      const eff = getTrialCalculatedEfficacy(t, activeCategory) ?? 0;
      const days = isNutrition
        ? getNutritionMonitoringDays(t)
        : (calculateEffectiveControlDays(t) || (parseInt(t.FinalControlDuration, 10) || 0));
      const score = eff * 0.5 + Math.min(100, (days / 30) * 100) * 0.5;
      const tier = tiers.find(tr => score >= tr.minScore) || tiers[tiers.length - 1];
      tier.trials.push(t);
    });
    return tiers.filter(tr => tr.trials.length > 0);
  }

  const grouped = [];
  const groupMap = {};
  filteredTrials.forEach(t => {
    const key = getTrialDateGroupKey(t.Date);
    if (!groupMap[key]) {
      const groupObj = { key, trials: [] };
      groupMap[key] = groupObj;
      grouped.push(groupObj);
    }
    groupMap[key].trials.push(t);
  });
  return grouped;
}
