import { useMemo, useState } from 'react';
import { safeJsonParse } from '../utils/helpers.js';
import { getTrialCalculatedEfficacy } from '../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays, getDetailedControlDaysInfo, isTrialFinalized } from '../utils/trialLifecycle.js';
import { parseCustomDate } from '../utils/dateUtils.js';
import { getUserIdentifiers } from '../utils/permissions.js';

/**
 * Builds the sorted list of unique scientist emails/identifiers from registered users
 * and any record owner metadata (AuthorEmail, OwnerEmail, email-shaped CreatedBy / InvestigatorName).
 */
export function buildOwnerFilterOptions(records = [], registeredUsers = []) {
  const emailSet = new Set();

  (registeredUsers || []).forEach(u => {
    const email = u?.Username || u?.username || u?.email;
    if (email && String(email).includes('@')) {
      emailSet.add(String(email).trim());
    }
  });

  (records || []).forEach(r => {
    if (!r) return;
    const candidates = [
      r.AuthorEmail,
      r.OwnerEmail,
      r.CreatedBy && String(r.CreatedBy).includes('@') ? r.CreatedBy : null,
      r.InvestigatorName && String(r.InvestigatorName).includes('@') ? r.InvestigatorName : null,
    ];
    candidates.forEach(c => {
      if (c && String(c).includes('@')) {
        emailSet.add(String(c).trim());
      }
    });
  });

  return Array.from(emailSet).sort((a, b) => a.localeCompare(b));
}

/**
 * Filters any trial or formulation list by the selected owner/scientist dropdown option:
 * - 'all' (or empty): returns all records
 * - 'mine': returns records owned by the signed-in user (UID, email/username, previousUids, or legacy unowned)
 * - 'others': returns records belonging to other scientists (shared / employee records)
 * - specific email/UID: returns records belonging to that scientist
 */
export function filterRecordsByOwner(records = [], { filterOwner = 'all', user = null, registeredUsers = [] } = {}) {
  if (!Array.isArray(records)) return [];
  if (!filterOwner || filterOwner === 'all') return records;

  const { uid: ownUid, identifiers: ownIds } = getUserIdentifiers(user);
  const ownIdSet = new Set(ownIds.map(id => String(id).toLowerCase().trim()));
  const matchesOwn = (r) => {
    const candidates = [r.CreatedBy, r.AuthorID, r.AuthorEmail, r.OwnerEmail, r.userId, r.UserId]
      .filter(Boolean)
      .map(v => String(v).toLowerCase().trim());
    if (candidates.some(c => ownIdSet.has(c))) return true;
    // Legacy unowned record with no owner metadata
    if (!r.CreatedBy && !r.AuthorID && !r.AuthorEmail && !r.OwnerEmail) return true;
    return false;
  };

  if (filterOwner === 'mine') {
    return records.filter(matchesOwn);
  }
  if (filterOwner === 'others') {
    return records.filter(r => {
      const hasAnyOwner = !!(r.CreatedBy || r.AuthorID || r.AuthorEmail || r.OwnerEmail);
      if (!hasAnyOwner) return false;
      if (ownUid && (r.CreatedBy === ownUid || r.AuthorID === ownUid)) return false;
      return !matchesOwn(r);
    });
  }

  const targetLower = filterOwner.toLowerCase().trim();
  const emailPrefix = targetLower.split('@')[0].split('.')[0];

  const targetUserDoc = (registeredUsers || []).find(u => {
    const uEmail = (u.Username || u.username || u.email || '').toLowerCase().trim();
    return uEmail === targetLower || u.id === filterOwner || u.uid === filterOwner || u.ID === filterOwner;
  });

  const userUids = new Set([filterOwner, targetLower]);
  if (targetUserDoc) {
    [targetUserDoc.id, targetUserDoc.uid, targetUserDoc.ID, targetUserDoc.Username, targetUserDoc.username, targetUserDoc.email]
      .forEach(id => {
        if (id) {
          userUids.add(String(id));
          userUids.add(String(id).toLowerCase().trim());
        }
      });
    const prevUids = targetUserDoc.previousUids || targetUserDoc.PreviousUids;
    if (Array.isArray(prevUids)) {
      prevUids.forEach(p => {
        if (p) {
          userUids.add(String(p));
          userUids.add(String(p).toLowerCase().trim());
        }
      });
    }
  }

  const nameVariations = new Set([targetLower]);
  if (targetUserDoc?.Name) nameVariations.add(targetUserDoc.Name.toLowerCase().trim());
  if (targetUserDoc?.displayName) nameVariations.add(targetUserDoc.displayName.toLowerCase().trim());
  if (emailPrefix) nameVariations.add(emailPrefix);

  return records.filter(r => {
    if (r.CreatedBy && (userUids.has(r.CreatedBy) || userUids.has(String(r.CreatedBy).toLowerCase().trim()))) return true;
    if (r.AuthorID && (userUids.has(r.AuthorID) || userUids.has(String(r.AuthorID).toLowerCase().trim()))) return true;
    if (r.AuthorEmail && userUids.has(r.AuthorEmail.toLowerCase().trim())) return true;
    if (r.OwnerEmail && userUids.has(r.OwnerEmail.toLowerCase().trim())) return true;

    const invLower = (r.InvestigatorName || '').toLowerCase().trim();
    if (!invLower) return false;
    if (invLower === targetLower) return true;
    if (nameVariations.has(invLower)) return true;

    if (emailPrefix && emailPrefix.length >= 3) {
      const firstWord = invLower.split(/\s+/)[0] || '';
      if (
        firstWord === emailPrefix ||
        invLower.includes(emailPrefix) ||
        (firstWord.length >= 3 && emailPrefix.includes(firstWord))
      ) {
        return true;
      }
    }
    return false;
  });
}

export const filterTrialsByOwner = filterRecordsByOwner;

// Ultra-fast Levenshtein distance for fuzzy typo tolerance
function getLevenshteinDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 2) return 99;

  const d = [];
  for (let i = 0; i <= a.length; i++) d[i] = [i];
  for (let j = 0; j <= b.length; j++) d[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + cost
      );
    }
  }
  return d[a.length][b.length];
}

/**
 * Calculates an advanced search relevance score for an agronomy trial.
 * Returns 0 if trial does not strictly match all query tokens.
 */
function scoreTrialSearch(trial, query) {
  if (!query || !query.trim()) return 0;
  const rawQuery = query.toLowerCase().trim();
  const tokens = rawQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return 0;

  const trialName = String(trial.TrialName || '').toLowerCase().trim();
  const formName = String(trial.FormulationName || '').toLowerCase().trim();
  const projName = String(trial.ProjectName || '').toLowerCase().trim();
  const target = String(trial.WeedSpecies || trial.DiseaseTarget || trial.PestTarget || trial.CropTarget || trial.Target || '').toLowerCase().trim();
  const crop = String(trial.Crop || trial.CropCrop || '').toLowerCase().trim();
  const variety = String(trial.Variety || '').toLowerCase().trim();
  const inv = String(trial.InvestigatorName || '').toLowerCase().trim();
  const loc = String(trial.Location || '').toLowerCase().trim();
  const notes = String(trial.Notes || '').toLowerCase().trim();
  const conclusion = String(trial.Conclusion || '').toLowerCase().trim();
  const trialId = String(trial.ID || '').toLowerCase().trim();
  const repStr = trial.Replication !== undefined && trial.Replication !== null ? String(trial.Replication).trim() : '';
  const plotStr = trial.PlotNumber !== undefined && trial.PlotNumber !== null ? String(trial.PlotNumber).trim() : '';
  const dosage = String(trial.Dosage || '').toLowerCase().trim();

  let score = 0;

  // Exact phrase match bonus
  if (trialName === rawQuery) {
    score += 5000;
  } else if (trialName.startsWith(rawQuery)) {
    score += 3000;
  } else if (trialName.includes(rawQuery)) {
    score += 2000;
  } else if (formName === rawQuery) {
    score += 2500;
  } else if (formName.includes(rawQuery)) {
    score += 1800;
  } else if (projName.includes(rawQuery)) {
    score += 1200;
  } else if (target.includes(rawQuery)) {
    score += 1000;
  }

  const tokenize = (s) => s.split(/[\s,;.()\-_/]+/).filter(Boolean);
  const trialWords = tokenize(trialName);
  const formWords = tokenize(formName);
  const projWords = tokenize(projName);
  const targetWords = tokenize(target);
  const otherWords = [...tokenize(crop), ...tokenize(variety), ...tokenize(inv), ...tokenize(loc)];

  // Conjunction: EVERY token must be matched in the trial
  for (const token of tokens) {
    let tokenScore = 0;
    const isNum = /^\d+$/.test(token);

    if (isNum) {
      if (trialWords.includes(token)) {
        tokenScore += 500;
      } else if (formWords.includes(token)) {
        tokenScore += 400;
      } else if (repStr === token || repStr === `rep ${token}` || repStr === `r${token}`) {
        tokenScore += 300;
      } else if (plotStr === token || plotStr === `plot ${token}` || plotStr === `p${token}`) {
        tokenScore += 300;
      } else if (trialId === token || trialId.endsWith(`_${token}`) || trialId.endsWith(`-${token}`)) {
        tokenScore += 200;
      } else if (dosage.split(/[\s,;/]+/).includes(token)) {
        tokenScore += 150;
      } else {
        return 0; // Number not matched as discrete entity
      }
    } else {
      if (trialWords.includes(token)) {
        tokenScore += 600;
      } else if (formWords.includes(token)) {
        tokenScore += 500;
      } else if (trialWords.some(w => w.startsWith(token))) {
        tokenScore += 350;
      } else if (formWords.some(w => w.startsWith(token))) {
        tokenScore += 300;
      } else if (projWords.includes(token) || projWords.some(w => w.startsWith(token))) {
        tokenScore += 250;
      } else if (targetWords.includes(token) || targetWords.some(w => w.startsWith(token))) {
        tokenScore += 250;
      } else if (otherWords.includes(token) || otherWords.some(w => w.startsWith(token))) {
        tokenScore += 150;
      } else if (trialName.includes(token)) {
        tokenScore += 200;
      } else if (formName.includes(token)) {
        tokenScore += 180;
      } else if (target.includes(token)) {
        tokenScore += 120;
      } else if (notes.includes(token) || conclusion.includes(token)) {
        tokenScore += 50;
      } else {
        const maxDist = token.length >= 7 ? 2 : token.length >= 4 ? 1 : 0;
        if (maxDist > 0) {
          const allKeyWords = [...trialWords, ...formWords, ...targetWords, ...projWords];
          const hasFuzzy = allKeyWords.some(w => getLevenshteinDistance(w, token) <= maxDist);
          if (hasFuzzy) {
            tokenScore += 100;
          }
        }
      }

      if (tokenScore === 0) {
        return 0; // Text token not matched
      }
    }

    score += tokenScore;
  }

  return score;
}

export function useTrialsFilter(trials, {
  activeTab,
  deferredSearch,
  filterFormulation,
  filterResult,
  filterProject,
  filterSpecies = '',
  filterDesign = '',
  filterDateStart,
  filterDateEnd,
  sortBy,
  user,
  filterOwner,
  registeredUsers = [],
  activeCategory = 'herbicide',
  performanceFilter = 'all'
}) {
  const [nowMs] = useState(() => Date.now());
  return useMemo(() => {
    let list = [...trials];
    
    // Tab filters
    if (activeTab === 'active') {
      list = list.filter(t => !isTrialFinalized(t));
    } else if (activeTab === 'standard') {
      list = list.filter(t => !t.ProjectID);
    } else if (activeTab === 'rcbd') {
      list = list.filter(t => !!t.ProjectID);
    } else if (activeTab === 'control') {
      list = list.filter(t => (t.IsControl === true || t.IsControl === 'true') && !t.ProjectID);
    } else if (activeTab === 'finalized') {
      list = list.filter(t => isTrialFinalized(t));
    }

    // Owner / Scientist filters
    list = filterTrialsByOwner(list, { filterOwner, user, registeredUsers });

    // Advanced Relevance-Scored Search
    if (deferredSearch && deferredSearch.trim()) {
      list = list.reduce((acc, t) => {
        const score = scoreTrialSearch(t, deferredSearch);
        if (score > 0) {
          acc.push({ ...t, _searchScore: score });
        }
        return acc;
      }, []);
    }

    // Dropdown filters
    if (filterFormulation) list = list.filter(t => t.FormulationID === filterFormulation || t.FormulationName === filterFormulation);
    if (filterResult) list = list.filter(t => (t.Result || '') === filterResult);
    if (filterProject) list = list.filter(t => t.ProjectID === filterProject);
    if (filterSpecies) {
      const spLower = filterSpecies.toLowerCase().trim();
      list = list.filter(t => {
        const target = String(t.WeedSpecies || t.DiseaseTarget || t.PestTarget || t.CropTarget || t.Target || '').toLowerCase();
        return target.includes(spLower);
      });
    }
    if (filterDesign) {
      const designLower = filterDesign.toLowerCase().trim();
      list = list.filter(t => String(t.TrialDesign || 'Standard').toLowerCase().trim() === designLower);
    }

    // Per-run memoization caches so JSON.parse / date parsing / efficacy math happen ONCE per trial
    // instead of O(N log N) times during sort comparisons.
    const dateMsCache = new Map();
    const effDataCache = new Map();
    const controlDaysCache = new Map();
    const efficacyCache = new Map();
    const lastObsCache = new Map();
    const obsCountCache = new Map();

    // Helper to safely extract timestamp from any date string (cached)
    const getTimeFromDate = (d) => {
      if (!d) return 0;
      const cached = dateMsCache.get(d);
      if (cached !== undefined) return cached;
      const parsed = parseCustomDate(d);
      let ms = 0;
      if (parsed && !isNaN(parsed.getTime())) {
        ms = parsed.getTime();
      } else {
        const std = new Date(d);
        ms = isNaN(std.getTime()) ? 0 : std.getTime();
      }
      dateMsCache.set(d, ms);
      return ms;
    };

    const getParsedEffData = (t) => {
      if (effDataCache.has(t)) return effDataCache.get(t);
      const rawObs = safeJsonParse(t.EfficacyDataJSON || t.observations, []);
      const arr = Array.isArray(rawObs) ? rawObs : [];
      effDataCache.set(t, arr);
      return arr;
    };

    const getCachedEfficacy = (t) => {
      if (efficacyCache.has(t)) return efficacyCache.get(t);
      const val = getTrialCalculatedEfficacy(t, activeCategory);
      efficacyCache.set(t, val);
      return val;
    };

    // Date range filters (handles both DD-MM-YYYY and YYYY-MM-DD formats accurately)
    if (filterDateStart) {
      const startDate = new Date(`${filterDateStart}T00:00:00`);
      const startMs = isNaN(startDate.getTime()) ? 0 : startDate.getTime();
      if (startMs > 0) {
        list = list.filter(t => {
          const tMs = getTimeFromDate(t.Date);
          return tMs > 0 && tMs >= startMs;
        });
      }
    }
    if (filterDateEnd) {
      const endDate = new Date(`${filterDateEnd}T23:59:59.999`);
      const endMs = isNaN(endDate.getTime()) ? 0 : endDate.getTime();
      if (endMs > 0) {
        list = list.filter(t => {
          const tMs = getTimeFromDate(t.Date);
          return tMs > 0 && tMs <= endMs;
        });
      }
    }

    // Helper to extract control days / monitoring duration from trial (cached)
    const getTrialControlDays = (t) => {
      if (controlDaysCache.has(t)) return controlDaysCache.get(t);
      let days = 0;
      if (activeCategory === 'nutrition' || activeCategory === 'biostimulant') {
        if (t.FinalControlDuration && !isNaN(parseInt(t.FinalControlDuration, 10))) {
          days = parseInt(t.FinalControlDuration, 10);
        } else {
          const tMs = getTimeFromDate(t.Date);
          if (tMs > 0) {
            days = Math.max(0, Math.round((nowMs - tMs) / 86400000));
          }
        }
      } else {
        const effDays = calculateEffectiveControlDays(t);
        if (effDays > 0) {
          days = effDays;
        } else if (t.FinalControlDuration && !isNaN(parseInt(t.FinalControlDuration, 10))) {
          const parsed = parseInt(t.FinalControlDuration, 10);
          if (parsed > 0) days = parsed;
        }
      }
      controlDaysCache.set(t, days);
      return days;
    };

    // Helper to get timestamp of the most recent observation (cached; 0 if no observations)
    const getLastObsTime = (t) => {
      if (lastObsCache.has(t)) return lastObsCache.get(t);
      const obs = getParsedEffData(t);
      let lastTime = 0;
      for (let i = 0; i < obs.length; i++) {
        const o = obs[i];
        const d = o?.date || o?.ObservationDate || o?.timestamp;
        if (d) {
          const tMs = getTimeFromDate(d);
          if (tMs > lastTime) lastTime = tMs;
        }
      }
      lastObsCache.set(t, lastTime);
      return lastTime;
    };

    // Quick Performance Filter Chips
    if (performanceFilter === 'high-kill') {
      const minThreshold = (activeCategory === 'nutrition' || activeCategory === 'biostimulant') ? 15 : 70;
      list = list.filter(t => {
        const eff = getCachedEfficacy(t);
        return eff !== null && eff !== undefined && eff >= minThreshold;
      });
    } else if (performanceFilter === 'long-control') {
      list = list.filter(t => getTrialControlDays(t) >= 15);
    } else if (performanceFilter === 'needs-obs') {
      const now = nowMs;
      const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
      list = list.filter(t => {
        if (isTrialFinalized(t)) return false;
        const lastTime = getLastObsTime(t);
        if (lastTime === 0) return true;
        return (now - lastTime) >= SEVEN_DAYS_MS;
      });
    } else if (performanceFilter === 'regrowth') {
      list = list.filter(t => Boolean(getDetailedControlDaysInfo(t)?.regrowthDetected));
    } else if (performanceFilter === 'has-photos') {
      list = list.filter(t => {
        const p1 = safeJsonParse(t.PhotoURLs, []);
        const p2 = safeJsonParse(t.WeedPhotosJSON, []);
        const photos = [...(Array.isArray(p1) ? p1 : []), ...(Array.isArray(p2) ? p2 : [])];
        return photos.some(p => p && !p.deleted && (p.url || p.dataUrl || p.driveId || p.thumbnailUrl || (typeof p === 'string' && p.length > 0)));
      });
    }

    // Pot Trial Comparison helper
    const comparePots = (x, y) => {
      const xIsPot = x.TrialDesign === 'PotTrial' || x.PotLabel;
      const yIsPot = y.TrialDesign === 'PotTrial' || y.PotLabel;
      if (xIsPot && yIsPot) {
        const xRep = parseInt(x.Replication) || 0;
        const yRep = parseInt(y.Replication) || 0;
        if (xRep !== yRep) return xRep - yRep;

        const xRow = parseInt(x.PotRow) || 0;
        const yRow = parseInt(y.PotRow) || 0;
        if (xRow !== yRow) return xRow - yRow;

        const xCol = parseInt(x.PotCol) || 0;
        const yCol = parseInt(y.PotCol) || 0;
        return xCol - yCol;
      }
      return 0;
    };

    // Helper to safely count observations (cached)
    const getObsCount = (t) => {
      if (obsCountCache.has(t)) return obsCountCache.get(t);
      const count = getParsedEffData(t).length;
      obsCountCache.set(t, count);
      return count;
    };

    // Sort order mapping
    list.sort((a, b) => {
      // When searching, trials with the highest relevance score appear first
      if (deferredSearch && deferredSearch.trim()) {
        const scoreDiff = (b._searchScore || 0) - (a._searchScore || 0);
        if (scoreDiff !== 0) return scoreDiff;
      }
      if (sortBy === 'best') {
        const effA = getCachedEfficacy(a) ?? 0;
        const effB = getCachedEfficacy(b) ?? 0;
        const daysA = getTrialControlDays(a);
        const daysB = getTrialControlDays(b);
        const scoreA = effA * 0.5 + Math.min(100, (daysA / 30) * 100) * 0.5;
        const scoreB = effB * 0.5 + Math.min(100, (daysB / 30) * 100) * 0.5;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return getTimeFromDate(b.Date) - getTimeFromDate(a.Date);
      }
      if (sortBy === 'kill-rate') {
        const effA = getCachedEfficacy(a) ?? -1;
        const effB = getCachedEfficacy(b) ?? -1;
        if (effB !== effA) return effB - effA;
        const daysA = getTrialControlDays(a);
        const daysB = getTrialControlDays(b);
        if (daysB !== daysA) return daysB - daysA;
        return getTimeFromDate(b.Date) - getTimeFromDate(a.Date);
      }
      if (sortBy === 'control-days') {
        const daysA = getTrialControlDays(a);
        const daysB = getTrialControlDays(b);
        if (daysB !== daysA) return daysB - daysA;
        const effA = getCachedEfficacy(a) ?? -1;
        const effB = getCachedEfficacy(b) ?? -1;
        if (effB !== effA) return effB - effA;
        return getTimeFromDate(b.Date) - getTimeFromDate(a.Date);
      }
      if (sortBy === 'overdue') {
        const lastA = getLastObsTime(a);
        const lastB = getLastObsTime(b);
        if (lastA !== lastB) return lastA - lastB; // 0 (no obs) and oldest obs first
        return getTimeFromDate(a.Date) - getTimeFromDate(b.Date);
      }
      if (sortBy === 'date-desc') {
        const dateDiff = getTimeFromDate(b.Date) - getTimeFromDate(a.Date);
        if (dateDiff !== 0) return dateDiff;

        const potSort = comparePots(a, b);
        if (potSort !== 0) return potSort;

        const aTime = new Date(a.DateUpdatedAt || a.CreatedAt || a._createdAt?.toDate?.() || 0).getTime();
        const bTime = new Date(b.DateUpdatedAt || b.CreatedAt || b._createdAt?.toDate?.() || 0).getTime();
        if (bTime !== aTime) return bTime - aTime;
        return new Date(b.CreatedAt || 0) - new Date(a.CreatedAt || 0);
      }
      if (sortBy === 'date-asc') {
        const dateDiff = getTimeFromDate(a.Date) - getTimeFromDate(b.Date);
        if (dateDiff !== 0) return dateDiff;

        const potSort = comparePots(a, b);
        if (potSort !== 0) return potSort;

        const aTime = new Date(a.DateUpdatedAt || a.CreatedAt || a._createdAt?.toDate?.() || 0).getTime();
        const bTime = new Date(b.DateUpdatedAt || b.CreatedAt || b._createdAt?.toDate?.() || 0).getTime();
        if (aTime !== bTime) return aTime - bTime;
        return new Date(a.CreatedAt || 0) - new Date(b.CreatedAt || 0);
      }
      if (sortBy === 'name') {
        const nameDiff = String(a.FormulationName || '').localeCompare(String(b.FormulationName || ''));
        if (nameDiff !== 0) return nameDiff;
        return getTimeFromDate(b.Date) - getTimeFromDate(a.Date);
      }
      if (sortBy === 'obs') {
        const obsDiff = getObsCount(b) - getObsCount(a);
        if (obsDiff !== 0) return obsDiff;
        return getTimeFromDate(b.Date) - getTimeFromDate(a.Date);
      }
      if (sortBy === 'shared') {
        const ownUid = user?.uid || user?.ID || user?.id;
        const aShared = a.AuthorID && a.AuthorID !== ownUid;
        const bShared = b.AuthorID && b.AuthorID !== ownUid;
        if (aShared && !bShared) return 1;
        if (!aShared && bShared) return -1;
        return getTimeFromDate(b.Date) - getTimeFromDate(a.Date);
      }
      return 0;
    });

    return list;
  }, [
    trials,
    activeTab,
    deferredSearch,
    filterFormulation,
    filterResult,
    filterProject,
    filterSpecies,
    filterDesign,
    filterDateStart,
    filterDateEnd,
    sortBy,
    user,
    filterOwner,
    registeredUsers,
    activeCategory,
    performanceFilter,
    nowMs
  ]);
}
