import { safeJsonParse } from './helpers.js';
import { getTrialCalculatedEfficacy } from './formulationTrialUtils.js';
import { isTrialFinalized, calculateEffectiveControlDays } from './trialLifecycle.js';
import { parseCustomDate } from './dateUtils.js';
import { getCategoryConfig } from './categoryConfig.js';
import { resolvePhotoSrc } from './photoUtils.js';

export const RESULT_COLORS = {
  Excellent: '#10b981', // emerald-500
  Good: '#3b82f6',      // blue-500
  Fair: '#f59e0b',      // amber-500
  Poor: '#ef4444',      // red-500
  '': '#64748b',        // slate-500
};

/**
 * Validates and extracts GPS coordinates from a trial record.
 * Rejects NaN, (0, 0), and out-of-bounds Earth coordinates.
 */
export function parseValidGpsCoords(trial) {
  if (!trial) return null;
  const lat = parseFloat(trial.Lat);
  const lon = parseFloat(trial.Lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat === 0 && lon === 0) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

/**
 * Escapes HTML special characters for safe rendering inside Leaflet popups/divIcons.
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Picks marker color based on selected color mode ('result' | 'efficacy' | 'status').
 */
export function getMarkerColor(trial, { colorMode = 'result', activeCategory = 'herbicide', efficacyOverride = null } = {}) {
  if (colorMode === 'status') {
    return isTrialFinalized(trial) ? '#475569' : '#10b981';
  }
  if (colorMode === 'efficacy') {
    const eff = efficacyOverride !== null && efficacyOverride !== undefined
      ? efficacyOverride
      : getTrialCalculatedEfficacy(trial, activeCategory);
    if (eff === null || eff === undefined || isNaN(eff)) return '#64748b';
    const isPos = activeCategory === 'nutrition' || activeCategory === 'biostimulant';
    if (isPos) {
      if (eff >= 20) return '#10b981';
      if (eff >= 10) return '#3b82f6';
      if (eff > 0) return '#f59e0b';
      return '#ef4444';
    }
    if (eff >= 90) return '#10b981';
    if (eff >= 70) return '#3b82f6';
    if (eff >= 50) return '#f59e0b';
    return '#ef4444';
  }
  return RESULT_COLORS[trial?.Result || ''] || RESULT_COLORS[''];
}

/**
 * Groups trials sharing close GPS coordinates (~100m at precision=3) into Field Sites
 * so stacked trials at the same research station never hide behind a single pin.
 */
export function groupGeoTrialsBySite(geoTrials = [], activeCategory = 'herbicide', precision = 3) {
  const siteMap = new Map();

  geoTrials.forEach((trial) => {
    const coords = parseValidGpsCoords(trial);
    if (!coords) return;
    const siteKey = `${coords.lat.toFixed(precision)},${coords.lon.toFixed(precision)}`;
    let bucket = siteMap.get(siteKey);
    if (!bucket) {
      bucket = {
        siteKey,
        latSum: 0,
        lonSum: 0,
        trials: [],
        activeCount: 0,
        finalizedCount: 0,
        efficacies: [],
        resultCounts: { Excellent: 0, Good: 0, Fair: 0, Poor: 0, Unrated: 0 },
        locationCounts: new Map(),
        latestTs: 0,
      };
      siteMap.set(siteKey, bucket);
    }

    bucket.latSum += coords.lat;
    bucket.lonSum += coords.lon;
    bucket.trials.push(trial);

    if (isTrialFinalized(trial)) bucket.finalizedCount++;
    else bucket.activeCount++;

    const eff = getTrialCalculatedEfficacy(trial, activeCategory);
    if (eff !== null && eff !== undefined && Number.isFinite(eff)) {
      bucket.efficacies.push(eff);
    }

    const r = trial.Result;
    if (r && Object.prototype.hasOwnProperty.call(bucket.resultCounts, r)) {
      bucket.resultCounts[r]++;
    } else {
      bucket.resultCounts.Unrated++;
    }

    const locText = String(trial.Location || '').trim();
    if (locText && !/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(locText)) {
      bucket.locationCounts.set(locText, (bucket.locationCounts.get(locText) || 0) + 1);
    }

    const d = parseCustomDate(trial.Date || trial.CreatedAt);
    if (d && !isNaN(d.getTime()) && d.getTime() > bucket.latestTs) {
      bucket.latestTs = d.getTime();
    }
  });

  return Array.from(siteMap.values())
    .map((b) => {
      const count = b.trials.length;
      const lat = b.latSum / count;
      const lon = b.lonSum / count;
      const avgEfficacy = b.efficacies.length > 0
        ? Math.round(b.efficacies.reduce((sum, v) => sum + v, 0) / b.efficacies.length)
        : null;

      let dominantResult = '';
      let topResCount = 0;
      ['Excellent', 'Good', 'Fair', 'Poor'].forEach((k) => {
        if (b.resultCounts[k] > topResCount) {
          topResCount = b.resultCounts[k];
          dominantResult = k;
        }
      });

      let bestLocName = '';
      let bestLocCount = 0;
      b.locationCounts.forEach((cnt, name) => {
        if (cnt > bestLocCount) {
          bestLocCount = cnt;
          bestLocName = name;
        }
      });

      const fallbackLoc = String(b.trials[0]?.Location || '').trim();
      const locationName = bestLocName || fallbackLoc || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;

      return {
        siteKey: b.siteKey,
        lat,
        lon,
        locationName,
        trials: b.trials,
        count,
        activeCount: b.activeCount,
        finalizedCount: b.finalizedCount,
        avgEfficacy,
        resultCounts: b.resultCounts,
        dominantResult,
        latestTs: b.latestTs,
      };
    })
    .sort((a, b) => b.activeCount - a.activeCount || b.count - a.count || b.latestTs - a.latestTs);
}

/**
 * Applies deterministic golden-angle radial offsets to co-located trials so every plot pin
 * becomes visible and clickable when viewing Individual Plots mode.
 */
export function spreadCoLocatedTrials(geoTrials = []) {
  const coordGroups = new Map();
  geoTrials.forEach((t) => {
    const coords = parseValidGpsCoords(t);
    if (!coords) return;
    const key = `${coords.lat.toFixed(5)},${coords.lon.toFixed(5)}`;
    if (!coordGroups.has(key)) coordGroups.set(key, []);
    coordGroups.get(key).push({ trial: t, lat: coords.lat, lon: coords.lon });
  });

  const result = [];
  const GOLDEN_ANGLE = 2.399963229728653;

  coordGroups.forEach((entries) => {
    if (entries.length === 1) {
      result.push({ ...entries[0], isSpread: false });
      return;
    }
    const cosLat = Math.max(0.2, Math.cos((entries[0].lat * Math.PI) / 180));
    entries.forEach((entry, idx) => {
      if (idx === 0) {
        result.push({ ...entry, isSpread: false });
        return;
      }
      const radiusDeg = 0.00014 * Math.sqrt(idx);
      const angle = idx * GOLDEN_ANGLE;
      result.push({
        trial: entry.trial,
        lat: entry.lat + radiusDeg * Math.sin(angle),
        lon: entry.lon + (radiusDeg * Math.cos(angle)) / cosLat,
        isSpread: true,
      });
    });
  });

  return result;
}

/**
 * Extracts a resolved preview thumbnail URL for a trial's latest valid photo.
 */
export function getTrialLatestPhotoThumb(trial) {
  if (!trial) return null;
  for (const field of ['PhotoURLs', 'WeedPhotosJSON']) {
    const list = safeJsonParse(trial[field], []);
    if (!Array.isArray(list)) continue;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      if (p && !p.deleted) {
        const src = resolvePhotoSrc(p, 320);
        if (src) return src;
      }
    }
  }
  return null;
}

/**
 * Builds CSV content for mapped field trials so users can export GPS trial coordinates cleanly.
 */
export function buildMappedTrialsCsv(geoTrials = [], activeCategory = 'herbicide') {
  const catConfig = getCategoryConfig(activeCategory);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = [
    'Trial ID',
    'Formulation',
    'Dosage',
    'Status',
    'Result',
    catConfig.primaryMetric?.label || 'Efficacy %',
    'Control Days',
    catConfig.targetLabel || 'Target',
    'Location',
    'Latitude',
    'Longitude',
    'Application Date',
    'Investigator',
  ];

  const rows = geoTrials.map((t) => {
    const eff = getTrialCalculatedEfficacy(t, activeCategory);
    const days = calculateEffectiveControlDays(t);
    return [
      t.ID || '',
      t.FormulationName || '',
      t.Dosage || '',
      isTrialFinalized(t) ? 'Finalized' : 'Live',
      t.Result || 'Unrated',
      eff !== null && eff !== undefined && !isNaN(eff) ? Math.round(eff) : '',
      days > 0 ? days : '',
      t[catConfig.targetField] || t.WeedSpecies || t.Target || '',
      t.Location || '',
      t.Lat || '',
      t.Lon || '',
      t.Date || '',
      t.InvestigatorName || t.AuthorEmail || '',
    ].map(esc).join(',');
  });

  return [headers.map(esc).join(','), ...rows].join('\n');
}
