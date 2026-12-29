/**
 * trialLifecycle.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Core calculation logic for Trial Auto-Finalization and Photo Reminders.
 */

import { safeJsonParse } from './helpers.js';
import { parseCustomDate } from './dateUtils.js';

function parseDateRobust(raw) {
  if (!raw) return null;
  if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw;
  const rawStr = typeof raw === 'string' ? raw.trim() : '';
  const hasExplicitTime = rawStr.includes(':');
  const custom = parseCustomDate(raw);
  if (custom && !isNaN(custom.getTime())) {
    // Date-only strings (no time component) should count from end-of-day (23:59:59)
    // so a trial/photo from 2 days ago isn't prematurely finalized at 48h+1m.
    if (rawStr && !hasExplicitTime) {
      return new Date(custom.getFullYear(), custom.getMonth(), custom.getDate(), 23, 59, 59, 999);
    }
    return custom;
  }
  const std = new Date(raw);
  if (isNaN(std.getTime())) return null;
  if (rawStr && !hasExplicitTime) {
    return new Date(std.getFullYear(), std.getMonth(), std.getDate(), 23, 59, 59, 999);
  }
  return std;
}

/**
 * Returns the Date object of the most recent observation/photo capture for a trial.
 * If no observations exist, falls back to the trial start Date.
 */
export function getTrialLastActivityDate(trial) {
  if (!trial) return new Date();

  let latestDate = null;
  if (trial.Date) {
    const d = parseDateRobust(trial.Date);
    if (d) latestDate = d;
  }

  const observations = safeJsonParse(trial.EfficacyDataJSON || trial.observations, []);
  if (Array.isArray(observations)) {
    for (const obs of observations) {
      const rawDate = obs.date || obs.ObservationDate || obs.timestamp;
      const obsD = parseDateRobust(rawDate);
      if (obsD) {
        if (!latestDate || obsD > latestDate) {
          latestDate = obsD;
        }
      }
    }
  }

  // Also check photo dates in PhotoURLs and WeedPhotosJSON
  const photos = [
    ...safeJsonParse(trial.PhotoURLs, []),
    ...safeJsonParse(trial.WeedPhotosJSON, [])
  ];
  if (Array.isArray(photos)) {
    for (const photo of photos) {
      if (photo && !photo.deleted) {
        const rawDate = photo.date || photo.timestamp || photo.capturedAt || photo.createdAt;
        const photoD = parseDateRobust(rawDate);
        if (photoD) {
          if (!latestDate || photoD > latestDate) {
            latestDate = photoD;
          }
        }
      }
    }
  }

  // Also check CreatedAt & ReactivatedAt so backdated application dates or reactivated trials
  // always receive a full 3-day activity window before auto-finalization
  const createdRaw = trial.CreatedAt || trial.createdAt;
  if (createdRaw) {
    const createdD = parseDateRobust(createdRaw);
    if (createdD && (!latestDate || createdD > latestDate)) {
      latestDate = createdD;
    }
  }

  if (trial.ReactivatedAt) {
    const reactivatedD = parseDateRobust(trial.ReactivatedAt);
    if (reactivatedD && (!latestDate || reactivatedD > latestDate)) {
      latestDate = reactivatedD;
    }
  }

  return latestDate || new Date();
}

/**
 * Returns true if a trial has been finalized/completed (IsCompleted or ControlFinalized).
 */
export function isTrialFinalized(trial) {
  if (!trial) return false;
  return (
    trial.IsCompleted === true ||
    trial.IsCompleted === 'true' ||
    trial.ControlFinalized === true ||
    trial.ControlFinalized === 'true'
  );
}

/**
 * Returns true if a trial is currently finalized, completed, or inactive.
 */
export function isTrialInactiveOrFinalized(trial) {
  if (!trial) return false;
  return (
    isTrialFinalized(trial) ||
    trial.AutoFinalized === true ||
    trial.AutoFinalized === 'true' ||
    String(trial.IsLive) === 'false' ||
    trial.Status === 'Completed'
  );
}

/**
 * Builds the canonical patch object for reactivating a finalized or inactive trial.
 */
export function buildReactivationPatch({ manual = true, now = new Date() } = {}) {
  return {
    IsLive: true,
    IsCompleted: false,
    ControlFinalized: false,
    AutoFinalized: false,
    AutoFinalizedReason: '',
    AutoFinalizedAt: '',
    FinalizationDate: '',
    FinalControlDuration: '',
    Status: 'Ongoing',
    ReactivatedAt: now.toISOString(),
    ...(manual ? { ManuallyReactivated: true } : {}),
  };
}

/**
 * ADVANCED SCIENTIFIC WEED CONTROL EFFICACY ENGINE (EPPO / EWRS Standard)
 * ─────────────────────────────────────────────────────────────────────────────
/**
 * ADVANCED SCIENTIFIC WEED CONTROL EFFICACY ENGINE (EPPO / EWRS Standard)
 * ─────────────────────────────────────────────────────────────────────────────
 * Calculates the exact Effective Days of Control & WCE Metrics.
 * 
 * Advanced Capabilities:
 * 1. Multi-Species Weighted WCE: Evaluates individual weed species breakdown (e.g. Bermuda grass vs Pigweed).
 * 2. Untreated Control Plot Correction (Henderson-Tilton / Abbott Formula):
 *    Adjusts WCE against natural weed population dynamics if control plot data exists.
 * 3. Linear Threshold Interpolation: When WCE drops below 70%, calculates exact interpolated day of breakdown.
 * 4. Regrowth & Perennial Resurgence Detection: Accurately identifies secondary emergence and locks control days.
 */
export function calculateEffectiveControlDays(trial, controlTrial = null) {
  const details = getDetailedControlDaysInfo(trial, controlTrial);
  return details.effectiveDays;
}

/**
 * Computes the FinalControlDuration string for completing a trial.
 * Uses calculateEffectiveControlDays for herbicide trials; keeps elapsed monitoring days
 * for non-herbicide categories (nutrition, biostimulant, fungicide, pesticide).
 */
export function getTrialCompletionDuration(trial, fallbackCategory = 'herbicide', now = new Date()) {
  if (trial?.FinalControlDuration) {
    return String(trial.FinalControlDuration);
  }
  const category = String(trial?.Category || fallbackCategory || 'herbicide').toLowerCase();
  if (category === 'herbicide') {
    return String(calculateEffectiveControlDays(trial));
  }
  const start = trial?.Date ? (parseDateRobust(trial.Date) || new Date(trial.Date)) : now;
  const elapsedDays = Math.max(0, Math.round((now - start) / 86400000));
  return String(elapsedDays);
}

/**
 * Returns a detailed analytical breakdown of sustained control duration.
 */
export function getDetailedControlDaysInfo(trial, controlTrial = null) {
  if (!trial) {
    return { effectiveDays: 0, status: 'no_data', breakdownDaa: null, isInterpolated: false, reason: 'No trial data' };
  }

  // If trial is explicitly finalized by scientist with recorded duration, honor it
  if (trial.ControlFinalized && trial.FinalControlDuration) {
    const parsed = parseInt(trial.FinalControlDuration, 10);
    if (!isNaN(parsed) && parsed >= 0) {
      return { 
        effectiveDays: parsed, 
        status: 'finalized', 
        breakdownDaa: parsed, 
        isInterpolated: false, 
        reason: 'Scientist verified finalized duration' 
      };
    }
  }

  const rawObs = safeJsonParse(trial.EfficacyDataJSON || trial.observations, []);
  const observations = Array.isArray(rawObs) ? rawObs : (rawObs && Array.isArray(rawObs.observations) ? rawObs.observations : []);
  if (!Array.isArray(observations) || observations.length === 0) {
    if (trial.FinalControlDuration) {
      const parsed = parseInt(trial.FinalControlDuration, 10);
      if (!isNaN(parsed) && parsed >= 0) {
        return { effectiveDays: parsed, status: 'manual_duration', breakdownDaa: parsed, isInterpolated: false, reason: 'Manual duration field' };
      }
    }
    return { effectiveDays: 0, status: 'no_observations', breakdownDaa: null, isInterpolated: false, reason: 'No efficacy observations recorded' };
  }

  // Filter out invalid observations (non-plot / packaging / precluded AI data)
  const validObservations = observations.filter(o => {
    if (!o || typeof o !== 'object') return false;
    if (o.isInvalid === true || o.isValidPlotPhoto === false || o.isPlotPhoto === false) return false;
    const textBlob = `${o.notes || ''} ${o.aiEfficacyAssessment || ''} ${o.validationNotes || ''} ${o.invalidReason || ''}`.toLowerCase();
    const hasTargets = Array.isArray(o.targets) && o.targets.length > 0;
    const hasWeedDetails = Array.isArray(o.weedDetails) && o.weedDetails.length > 0;
    if (/(?:evaluation precluded: non-plot|rather than an experimental crop canopy|not an experimental (?:crop|plot|canopy))/i.test(textBlob) && !hasTargets && !hasWeedDetails) {
      return false;
    }
    return (o.weedCover !== null && o.weedCover !== undefined) ||
           (o.controlPct !== null && o.controlPct !== undefined) ||
           (o.wce !== null && o.wce !== undefined) ||
           (o.weedPressurePct !== null && o.weedPressurePct !== undefined) ||
           (o.diseaseSeverity !== null && o.diseaseSeverity !== undefined) ||
           (o.pestCount !== null && o.pestCount !== undefined);
  });

  if (validObservations.length === 0) {
    return { effectiveDays: 0, status: 'no_valid_observations', breakdownDaa: null, isInterpolated: false, reason: 'No valid plot observations recorded' };
  }

  // Sort valid observations chronologically by DAA
  const sortedObs = [...validObservations].sort((a, b) => {
    const daaA = parseFloat(a.daa ?? a.day ?? a.DAA ?? 0);
    const daaB = parseFloat(b.daa ?? b.day ?? b.DAA ?? 0);
    return daaA - daaB;
  });

  // If only baseline exists (DAA 0), treatment efficacy has not been demonstrated yet
  if (sortedObs.length === 1 || (sortedObs.length > 0 && Number(sortedObs[sortedObs.length - 1].daa) === 0)) {
    return {
      effectiveDays: 0,
      status: 'baseline_only',
      breakdownDaa: null,
      isInterpolated: false,
      reason: 'Baseline recorded — awaiting post-application evaluations'
    };
  }

  // Untreated Control observations lookup map (by DAA)
  const controlObsMap = {};
  if (controlTrial) {
    const cObs = safeJsonParse(controlTrial.EfficacyDataJSON || controlTrial.observations, []);
    if (Array.isArray(cObs)) {
      cObs.forEach(co => {
        const daaKey = parseInt(co.daa ?? co.day ?? co.DAA ?? 0, 10);
        controlObsMap[daaKey] = parseFloat(co.weedCover ?? co.value ?? 0);
      });
    }
  }

  const baselineObs = sortedObs.find(o => Number(o.daa ?? 0) === 0) || sortedObs[0];
  const baselineCover = parseFloat(baselineObs?.weedCover ?? 0) || 0;
  const baselineSeverity = parseFloat(baselineObs?.diseaseSeverity ?? 0) || 0;
  const baselinePestCount = parseFloat(baselineObs?.pestCount ?? 0) || 0;
  
  let maxDAAFound = 0;
  let prevDaa = 0;
  let prevWce = null;
  let peakWce = null;
  let effectiveControlDays = 0;
  let breakdownOccurred = false;
  let breakdownDaa = null;
  let isInterpolated = false;
  let earlyRegrowthDetected = false;
  let regrowthDaa = null;
  let maxWceDropFromPeak = 0;
  let reason = 'Active sustained control';

  for (let i = 0; i < sortedObs.length; i++) {
    const obs = sortedObs[i];
    const daa = Math.max(0, parseInt(obs.daa ?? obs.day ?? obs.DAA ?? 0, 10));
    if (daa > maxDAAFound) maxDAAFound = daa;

    let computedWCE = null;

    // 1. Species-level breakdown calculation (if weedDetails array exists)
    if (Array.isArray(obs.weedDetails) && obs.weedDetails.length > 0) {
      let totalSpeciesWCE = 0;
      let validSpeciesCount = 0;
      obs.weedDetails.forEach(wd => {
        const speciesCover = parseFloat(wd.cover ?? 0);
        const speciesWCE = wd.wce !== undefined && wd.wce !== null && wd.wce !== '' 
          ? parseFloat(wd.wce) 
          : (100 - speciesCover);
        if (!isNaN(speciesWCE)) {
          totalSpeciesWCE += speciesWCE;
          validSpeciesCount++;
        }
      });
      if (validSpeciesCount > 0) {
        computedWCE = totalSpeciesWCE / validSpeciesCount;
      }
    }

    // 2. Untreated Control Plot Correction (Henderson-Tilton / Abbott Formula)
    if (computedWCE === null && controlObsMap[daa] !== undefined && baselineCover > 0) {
      const treatedCover = parseFloat(obs.weedCover ?? 0);
      const untreatedCover = controlObsMap[daa];
      const controlBaseline = controlObsMap[0] || untreatedCover || 100;
      
      if (untreatedCover > 0 && controlBaseline > 0) {
        // Henderson-Tilton: Corrected % Control = (1 - (Ta * Cb) / (Tb * Ca)) * 100
        const corrected = (1 - (treatedCover * controlBaseline) / (baselineCover * untreatedCover)) * 100;
        computedWCE = Math.max(0, Math.min(100, corrected));
      }
    }

    // 3. Direct WCE / Control % / Weed Cover calculation
    if (computedWCE === null) {
      if (obs.wce !== undefined && obs.wce !== null && obs.wce !== '') {
        computedWCE = parseFloat(obs.wce);
      } else if (obs.controlPct !== undefined && obs.controlPct !== null && obs.controlPct !== '') {
        computedWCE = parseFloat(obs.controlPct);
      } else if (obs.weedCover !== undefined && obs.weedCover !== null && obs.weedCover !== '') {
        const cover = parseFloat(obs.weedCover);
        if (baselineCover > 0) {
          computedWCE = Math.max(0, Math.min(100, ((baselineCover - cover) / baselineCover) * 100));
        } else {
          computedWCE = Math.max(0, 100 - cover);
        }
      } else if (obs.diseaseSeverity !== undefined && obs.diseaseSeverity !== null && obs.diseaseSeverity !== '') {
        const sev = parseFloat(obs.diseaseSeverity);
        if (baselineSeverity > 0) {
          computedWCE = Math.max(0, Math.min(100, ((baselineSeverity - sev) / baselineSeverity) * 100));
        } else {
          computedWCE = Math.max(0, 100 - sev);
        }
      } else if (obs.pestCount !== undefined && obs.pestCount !== null && obs.pestCount !== '') {
        const cnt = parseFloat(obs.pestCount);
        if (baselinePestCount > 0) {
          computedWCE = Math.max(0, Math.min(100, ((baselinePestCount - cnt) / baselinePestCount) * 100));
        } else {
          computedWCE = cnt === 0 ? 100 : 0;
        }
      }
    }

    if (daa === 0) {
      prevDaa = 0;
      continue;
    }

    // Track peak WCE & early regrowth signals (significant WCE drop >= 12% or explicit regrowth flag)
    if (computedWCE !== null) {
      if (peakWce === null || computedWCE > peakWce) {
        peakWce = computedWCE;
      } else if (peakWce - computedWCE >= 12) {
        maxWceDropFromPeak = Math.max(maxWceDropFromPeak, Math.round(peakWce - computedWCE));
        if (!earlyRegrowthDetected) {
          earlyRegrowthDetected = true;
          regrowthDaa = daa;
        }
      }
    }
    const hasExplicitRegrowth = obs.regrowthDetected === true ||
      (Array.isArray(obs.weedDetails) && obs.weedDetails.some(wd => /regrowth|re-?emerg/i.test(String(wd?.status || ''))));
    if (hasExplicitRegrowth && !earlyRegrowthDetected) {
      earlyRegrowthDetected = true;
      regrowthDaa = daa;
    }

    // Scientific Threshold: Effective control requires WCE >= 70%
    if (computedWCE !== null && computedWCE >= 70) {
      if (!breakdownOccurred) {
        effectiveControlDays = Math.max(effectiveControlDays, daa);
        prevDaa = daa;
        prevWce = computedWCE;
      }
    } else {
      // Regrowth breakdown detected (< 70% control)!
      if (!breakdownOccurred) {
        breakdownOccurred = true;
        // Linear Interpolation: Calculate exact threshold crossing day (WCE = 70%)
        if (prevWce !== null && prevWce > computedWCE && prevWce >= 70) {
          const interpolated = prevDaa + (daa - prevDaa) * ((prevWce - 70) / (prevWce - computedWCE));
          breakdownDaa = Math.max(prevDaa, Math.min(daa, Math.round(interpolated * 10) / 10));
          effectiveControlDays = Math.round(breakdownDaa);
          isInterpolated = true;
          reason = `Regrowth breakdown occurred at DAA ${breakdownDaa} (WCE dropped to ${Math.round(computedWCE)}%)`;
        } else {
          // If already below 70% from first observation, control is ineffective
          breakdownDaa = 0;
          effectiveControlDays = 0;
          reason = `Initial control below 70% standard threshold (${Math.round(computedWCE ?? 0)}%)`;
        }
      }
    }
  }

  // If no breakdown occurred throughout all observations, sustained until max DAA
  if (!breakdownOccurred && maxDAAFound > 0) {
    effectiveControlDays = maxDAAFound;
    reason = `Sustained control across full observation window (${maxDAAFound} DAA)`;
  }

  // If trial has explicit FinalControlDuration that was manually entered, respect manual overrides directly;
  // otherwise only use it as a floor if no regrowth breakdown occurred.
  if (trial.FinalControlDuration && !isNaN(parseInt(trial.FinalControlDuration, 10))) {
    const manualDays = parseInt(trial.FinalControlDuration, 10);
    const isManualOverride = trial.ControlDaysManualOverride === true || trial.ControlDaysManualOverride === 'true';
    if (isManualOverride) {
      effectiveControlDays = manualDays;
      reason = `Manually set to ${manualDays} days`;
    } else if (manualDays > effectiveControlDays && !breakdownOccurred) {
      effectiveControlDays = manualDays;
    }
  }

  return {
    effectiveDays: effectiveControlDays,
    status: breakdownOccurred ? 'breakdown_regrowth' : (effectiveControlDays > 0 ? 'active_sustained' : 'ineffective'),
    breakdownDaa: breakdownDaa !== null ? breakdownDaa : effectiveControlDays,
    isInterpolated,
    regrowthDetected: breakdownOccurred || earlyRegrowthDetected,
    regrowthDaa: regrowthDaa ?? (breakdownOccurred ? breakdownDaa : null),
    wceDropFromPeak: maxWceDropFromPeak,
    reason
  };
}

/**
 * Calculates days elapsed between a given date and now (in full days).
 */
export function getDaysSinceDate(dateObj, now = new Date()) {
  if (!dateObj || isNaN(dateObj.getTime())) return 0;
  const diffMs = now.getTime() - dateObj.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

function hasWeekendBetween(startDate, endDate) {
  if (!startDate || !endDate || isNaN(startDate.getTime()) || isNaN(endDate.getTime())) return false;
  const cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  while (cur < end) {
    cur.setDate(cur.getDate() + 1);
    const d = cur.getDay();
    if (d === 0 || d === 6) return true;
  }
  return false;
}

function getMondayAfternoonFinalizeMinute(trialId, now) {
  const seed = `${trialId || 'trial'}-${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }
  // Random minute between 14:00 (2:00 PM) and 14:59 (2:59 PM)
  return 14 * 60 + (Math.abs(hash) % 60);
}

/**
 * Determines trial health & lifecycle status:
 * - 'finalized'
 * - 'healthy' (last photo <= 1 day)
 * - 'reminder' (no photo for 2 days, or weekend / Monday morning grace before 2 PM)
 * - 'auto_finalize_due' (no photo for 3+ days -> auto-finalize)
 * - 'stale_bulk' (no photo for 7+ days -> bulk cleanup candidate)
 */
export function getTrialLifecycleStatus(trial, now = new Date()) {
  const isCompleted = trial.IsCompleted === true || trial.IsCompleted === 'true' || trial.ControlFinalized === true || trial.ControlFinalized === 'true';
  if (isCompleted) {
    return { status: 'finalized', daysSince: 0, lastActivityDate: getTrialLastActivityDate(trial) };
  }

  const category = (trial.Category || 'herbicide').toLowerCase();
  const isHerbicide = category === 'herbicide';

  const lastActivityDate = getTrialLastActivityDate(trial);
  const daysSince = getDaysSinceDate(lastActivityDate, now);

  // Respect explicit scientist reactivation so auto-finalization does not immediately re-lock the trial
  if (trial.ManuallyReactivated === true || trial.ManuallyReactivated === 'true') {
    return { status: 'healthy', daysSince, lastActivityDate };
  }

  // Photo-inactivity auto-finalization (3+ days, 7+ days) and 2-day reminders apply ONLY to herbicide trials.
  // Nutrition, fungicide, pesticide, and biostimulant trials have distinct crop cycles and must never auto-finalize.
  if (!isHerbicide) {
    return { status: 'healthy', daysSince, lastActivityDate };
  }

  const dayOfWeek = now.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  const weekendInBetween = hasWeekendBetween(lastActivityDate, now);

  // Weekend grace: never auto-finalize on Saturday or Sunday; send reminder both days
  if (isWeekend && daysSince >= 2) {
    return { status: 'reminder', daysSince, lastActivityDate, isWeekendGrace: true };
  }

  // Monday grace: if a Saturday/Sunday fell in between, send Monday morning reminder
  // and wait until a random afternoon time after 2:00 PM (14:00) before finalizing.
  if (dayOfWeek === 1 && weekendInBetween && daysSince >= 3) {
    const finalizeMinute = getMondayAfternoonFinalizeMinute(trial.ID, now);
    const minutesNow = now.getHours() * 60 + now.getMinutes();
    if (minutesNow < finalizeMinute) {
      return {
        status: 'reminder',
        daysSince,
        lastActivityDate,
        isMondayMorningGrace: true,
        mondayFinalizeAtMinute: finalizeMinute
      };
    }
  }

  if (daysSince >= 7) {
    return { status: 'stale_bulk', daysSince, lastActivityDate };
  } else if (daysSince >= 3) {
    return { status: 'auto_finalize_due', daysSince, lastActivityDate };
  } else if (daysSince === 2) {
    return { status: 'reminder', daysSince, lastActivityDate };
  }

  return { status: 'healthy', daysSince, lastActivityDate };
}

/**
 * Scans active trials and returns partitioned lifecycle buckets.
 */
export function partitionTrialsByLifecycle(trials, userEmail = null, isAdmin = false, now = new Date()) {
  const healthy = [];
  const reminders = [];
  const autoFinalize = [];
  const bulkStale = [];

  const list = Array.isArray(trials) ? trials : [];

  for (const trial of list) {
    // Strictly skip non-herbicide trials: photo inactivity auto-finalization is exclusive to herbicide
    const category = (trial.Category || 'herbicide').toLowerCase();
    if (category !== 'herbicide') {
      continue;
    }

    const isCompleted = trial.IsCompleted === true || trial.IsCompleted === 'true' || trial.ControlFinalized === true || trial.ControlFinalized === 'true';
    if (isCompleted) continue;

    if (trial.ManuallyReactivated === true || trial.ManuallyReactivated === 'true') {
      healthy.push({ trial, status: 'healthy', daysSince: 0, lastActivityDate: getTrialLastActivityDate(trial) });
      continue;
    }

    // Filter by ownership if userEmail is provided and user is not admin
    if (userEmail && !isAdmin) {
      const ownerEmail = (trial.AuthorEmail || trial.InvestigatorName || trial.CreatedBy || '').toLowerCase();
      const currentEmail = userEmail.toLowerCase();
      if (ownerEmail && !ownerEmail.includes(currentEmail) && !currentEmail.includes(ownerEmail)) {
        continue; // Skip trials belonging to other scientists for standard non-admin auto-actions
      }
    }

    const info = getTrialLifecycleStatus(trial, now);
    if (info.status === 'healthy') {
      healthy.push({ trial, ...info });
    } else if (info.status === 'reminder') {
      reminders.push({ trial, ...info });
    } else if (info.status === 'auto_finalize_due') {
      autoFinalize.push({ trial, ...info });
    } else if (info.status === 'stale_bulk') {
      bulkStale.push({ trial, ...info });
    }
  }

  return { healthy, reminders, autoFinalize, bulkStale };
}
