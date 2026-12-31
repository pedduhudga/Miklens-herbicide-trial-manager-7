import { safeJsonParse } from './helpers.js';
import { calculateHarvestTotals } from './harvestUtils.js';

/**
 * Normalize various date representations (YYYY-MM-DD, DD-MM-YYYY, ISO timestamp)
 * into a canonical YYYY-MM-DD string for reliable equality and sorting.
 */
export function normalizeObsDate(dateVal) {
  if (!dateVal) return '';
  const str = String(dateVal).trim();
  if (!str) return '';

  // Already YYYY-MM-DD (or ISO starting with YYYY-MM-DD)
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  // DD-MM-YYYY or DD/MM/YYYY
  const dmyMatch = str.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
  }

  // Fallback Date parse
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return '';
}

/**
 * Format YYYY-MM-DD into DD-MM-YYYY for display.
 */
export function formatDisplayDate(dateStr) {
  const norm = normalizeObsDate(dateStr);
  if (!norm) return dateStr || '—';
  const [y, m, d] = norm.split('-');
  return `${d}-${m}-${y}`;
}

/**
 * Extract numeric plant height from an observation object across all supported field keys.
 */
export function extractHeightFromObs(obs) {
  if (!obs || typeof obs !== 'object') return null;
  const raw = obs.plantHeight ?? obs['Plant Height'] ?? obs.plant_height;
  if (raw !== undefined && raw !== null && raw !== '') {
    const num = parseFloat(raw);
    if (!isNaN(num)) return num;
  }
  if (Array.isArray(obs.potHeights) && obs.potHeights.length > 0) {
    const nums = obs.potHeights.map(v => parseFloat(v)).filter(v => !isNaN(v));
    if (nums.length > 0) {
      return parseFloat((nums.reduce((s, v) => s + v, 0) / nums.length).toFixed(2));
    }
  }
  return null;
}

/**
 * Strictly find an observation matching the target date.
 * - Priority 1: Exact normalized date match (obs.date === targetDate)
 * - Priority 2: ONLY if an existing observation has NO date field at all, match by DAA.
 * Never returns an observation whose date is a different day.
 */
export function findObservationForDate(efficacyData, targetDate, targetDaa = null) {
  if (!Array.isArray(efficacyData) || efficacyData.length === 0) return null;
  const normTarget = normalizeObsDate(targetDate);

  if (normTarget) {
    const exactMatch = efficacyData.find(o => o && normalizeObsDate(o.date) === normTarget);
    if (exactMatch) return exactMatch;
  }

  // Fallback ONLY for legacy dateless observations
  if (targetDaa !== null && targetDaa !== undefined && targetDaa !== '') {
    const targetDaaNum = Number(targetDaa);
    if (!isNaN(targetDaaNum)) {
      return efficacyData.find(o => {
        if (!o) return false;
        const obsNormDate = normalizeObsDate(o.date);
        return !obsNormDate && Number(o.daa) === targetDaaNum;
      }) || null;
    }
  }

  return null;
}

/**
 * Get the most recent recorded plant height STRICTLY BEFORE currentDate.
 * Never compares a date against itself.
 */
export function getPreviousHeightBeforeDate(efficacyData, currentDate, currentDaa = null) {
  if (!Array.isArray(efficacyData) || efficacyData.length === 0) return null;
  const normCurrent = normalizeObsDate(currentDate);
  const currentDaaNum = currentDaa !== null && currentDaa !== undefined && currentDaa !== '' ? Number(currentDaa) : null;

  const earlierWithHeight = efficacyData
    .map(o => {
      if (!o) return null;
      const val = extractHeightFromObs(o);
      if (val === null) return null;
      const oDate = normalizeObsDate(o.date);
      const oDaa = o.daa !== undefined && o.daa !== null && o.daa !== '' ? Number(o.daa) : null;

      // Exclude current date or any future date
      if (normCurrent && oDate) {
        if (oDate >= normCurrent) return null;
      } else if (currentDaaNum !== null && !isNaN(currentDaaNum) && oDaa !== null && !isNaN(oDaa)) {
        if (oDaa >= currentDaaNum) return null;
      } else if (normCurrent && oDate === normCurrent) {
        return null;
      }

      return { val, daa: oDaa ?? 0, date: oDate };
    })
    .filter(Boolean);

  if (earlierWithHeight.length === 0) return null;

  // Pick the most recent earlier date (or highest earlier DAA)
  earlierWithHeight.sort((a, b) => {
    if (a.date && b.date && a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.daa || 0) - (a.daa || 0);
  });

  return earlierWithHeight[0];
}

/**
 * Merge all recorded observation dates across both trial cards (EfficacyDataJSON)
 * and the dedicated Firebase `massObservations` collection.
 * Returns an array sorted newest date first.
 */
export function buildRecordedDatesHistory(trialsList = [], firebaseMassObsList = [], primaryField = 'visualVigor') {
  const dateMap = new Map();

  const ensureDateBucket = (normDate, daa = null) => {
    if (!dateMap.has(normDate)) {
      dateMap.set(normDate, {
        date: normDate,
        daa: daa !== null && daa !== undefined && !isNaN(Number(daa)) ? Number(daa) : null,
        bbchStage: '',
        generalNotes: '',
        fromFirebaseCollection: false,
        entriesByTrialId: {},
      });
    }
    const bucket = dateMap.get(normDate);
    if (bucket.daa === null && daa !== null && daa !== undefined && !isNaN(Number(daa))) {
      bucket.daa = Number(daa);
    }
    return bucket;
  };

  // 1. Hydrate from each trial's EfficacyDataJSON (always available offline/legacy)
  trialsList.forEach(trial => {
    const eff = safeJsonParse(trial.EfficacyDataJSON, []);
    if (!Array.isArray(eff)) return;
    eff.forEach(obs => {
      if (!obs) return;
      const normDate = normalizeObsDate(obs.date);
      if (!normDate) return;

      const hVal = extractHeightFromObs(obs);
      const rawMetric = obs[primaryField];
      const mVal = rawMetric !== undefined && rawMetric !== null && rawMetric !== '' && !isNaN(parseFloat(rawMetric))
        ? parseFloat(rawMetric)
        : null;
      const parseYield = (v) => (v !== undefined && v !== null && v !== '' && !isNaN(parseFloat(v)) ? parseFloat(v) : null);
      const flCnt = parseYield(obs.flowerCount);
      const flWt = parseYield(obs.flowerWeight);
      const frCnt = parseYield(obs.fruitCount);
      const frWt = parseYield(obs.fruitWeight !== undefined && obs.fruitWeight !== null && obs.fruitWeight !== '' ? obs.fruitWeight : obs.totalFruitWeight);

      // Only include dates that actually have a height, metric, yield, note, or rating recorded
      if (hVal === null && mVal === null && flCnt === null && flWt === null && frCnt === null && frWt === null && !obs.notes && !obs.bbchStage && !obs.rating) return;

      const bucket = ensureDateBucket(normDate, obs.daa);
      if (obs.bbchStage && !bucket.bbchStage) bucket.bbchStage = obs.bbchStage;

      bucket.entriesByTrialId[trial.ID] = {
        plantHeight: hVal,
        metricValue: mVal,
        flowerCount: flCnt,
        flowerWeight: flWt,
        fruitCount: frCnt,
        fruitWeight: frWt,
        rating: obs.rating || '',
        notes: obs.notes && obs.notes !== 'Mass observation entry' ? obs.notes : '',
        daa: obs.daa,
        ...(obs.isPooled ? {
          isPooled: true,
          ...(obs.harvestUnit ? { harvestUnit: obs.harvestUnit } : {}),
          ...(obs.pooledTotal !== undefined && obs.pooledTotal !== null ? { pooledTotal: obs.pooledTotal } : {}),
          ...(obs.plantsInUnit !== undefined && obs.plantsInUnit !== null ? { plantsInUnit: obs.plantsInUnit } : {}),
          ...(obs.pooledTotalsByField ? { pooledTotalsByField: obs.pooledTotalsByField } : {}),
        } : {}),
      };
    });
  });

  // 2. Merge structured Firebase `massObservations` documents (enriches generalNotes, bbchStage, entries)
  (firebaseMassObsList || []).forEach(batch => {
    if (!batch) return;
    const normDate = normalizeObsDate(batch.Date || batch.date);
    if (!normDate) return;

    const bucket = ensureDateBucket(normDate, batch.DAA ?? batch.daa);
    bucket.fromFirebaseCollection = true;
    if (batch.BBCHStage) bucket.bbchStage = batch.BBCHStage;
    if (batch.GeneralNotes) bucket.generalNotes = batch.GeneralNotes;

    const entries = batch.Entries || {};
    Object.entries(entries).forEach(([trialId, e]) => {
      if (!e) return;
      const existing = bucket.entriesByTrialId[trialId] || {};
      const parseYield = (v, fallback) => (v !== undefined && v !== null && v !== '' && !isNaN(parseFloat(v)) ? parseFloat(v) : (fallback ?? null));
      const hVal = parseYield(e.plantHeight, existing.plantHeight);
      const mVal = parseYield(e.metricValue, existing.metricValue);
      const flCnt = parseYield(e.flowerCount, existing.flowerCount);
      const flWt = parseYield(e.flowerWeight, existing.flowerWeight);
      const frCnt = parseYield(e.fruitCount, existing.fruitCount);
      const frWt = parseYield(
        e.fruitWeight !== undefined && e.fruitWeight !== null && e.fruitWeight !== '' ? e.fruitWeight : e.totalFruitWeight,
        existing.fruitWeight
      );

      bucket.entriesByTrialId[trialId] = {
        plantHeight: hVal,
        metricValue: mVal,
        flowerCount: flCnt,
        flowerWeight: flWt,
        fruitCount: frCnt,
        fruitWeight: frWt,
        rating: e.rating || existing.rating || '',
        notes: e.notes || existing.notes || '',
        daa: bucket.daa,
      };
    });
  });

  // 3. Compute summary stats per date & sort newest first
  return Array.from(dateMap.values())
    .map(bucket => {
      const entryValues = Object.values(bucket.entriesByTrialId);
      const heights = entryValues.map(e => e.plantHeight).filter(v => v !== null && !isNaN(v));
      const metrics = entryValues.map(e => e.metricValue).filter(v => v !== null && !isNaN(v));
      const flowerWeights = entryValues.map(e => e.flowerWeight).filter(v => v !== null && !isNaN(v));
      const fruitWeights = entryValues.map(e => e.fruitWeight).filter(v => v !== null && !isNaN(v));
      const yieldEntries = entryValues.filter(e =>
        (e.flowerCount !== null && !isNaN(e.flowerCount)) ||
        (e.flowerWeight !== null && !isNaN(e.flowerWeight)) ||
        (e.fruitCount !== null && !isNaN(e.fruitCount)) ||
        (e.fruitWeight !== null && !isNaN(e.fruitWeight))
      );
      return {
        ...bucket,
        plotCount: entryValues.length,
        heightCount: heights.length,
        avgHeight: heights.length > 0 ? (heights.reduce((s, v) => s + v, 0) / heights.length).toFixed(1) : null,
        minHeight: heights.length > 0 ? Math.min(...heights).toFixed(1) : null,
        maxHeight: heights.length > 0 ? Math.max(...heights).toFixed(1) : null,
        metricCount: metrics.length,
        avgMetric: metrics.length > 0 ? (metrics.reduce((s, v) => s + v, 0) / metrics.length).toFixed(1) : null,
        yieldCount: yieldEntries.length,
        avgFlowerWeight: flowerWeights.length > 0 ? (flowerWeights.reduce((s, v) => s + v, 0) / flowerWeights.length).toFixed(1) : null,
        avgFruitWeight: fruitWeights.length > 0 ? (fruitWeights.reduce((s, v) => s + v, 0) / fruitWeights.length).toFixed(1) : null,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Merge a single plot's mass observation entry into its EfficacyDataJSON array
 * strictly keyed by normalized date (never overwriting a different date's observation).
 */
export function mergePlotObservationForDate({
  trial,
  efficacyData,
  date,
  daa,
  heightVal,
  numVal,
  flowerCount = null,
  flowerWeight = null,
  fruitCount = null,
  fruitWeight = null,
  harvestUnit = null,
  isPooled = false,
  pooledTotal = null,
  plantsInUnit = null,
  pooledTotalsByField = null,
  rating,
  entryNotes,
  generalNotes,
  bbchStage,
  primaryField,
  trialCat,
}) {
  const normDate = normalizeObsDate(date) || new Date().toISOString().split('T')[0];
  const resolvedDaa = Number(daa) || 0;
  const hasPlantHeight = heightVal !== null && heightVal !== undefined && !isNaN(heightVal);
  const hasValue = numVal !== null && numVal !== undefined && !isNaN(numVal);
  const hasFlowerCount = flowerCount !== null && flowerCount !== undefined && !isNaN(flowerCount);
  const hasFlowerWeight = flowerWeight !== null && flowerWeight !== undefined && !isNaN(flowerWeight);
  const hasFruitCount = fruitCount !== null && fruitCount !== undefined && !isNaN(fruitCount);
  const hasFruitWeight = fruitWeight !== null && fruitWeight !== undefined && !isNaN(fruitWeight);

  const cleanEntryNote = (entryNotes || '').trim();
  const cleanGeneralNote = (generalNotes || '').trim();
  const noteText = [cleanGeneralNote, cleanEntryNote]
    .filter(Boolean)
    .filter((v, idx, arr) => arr.indexOf(v) === idx)
    .join(' | ');

  const nextData = Array.isArray(efficacyData) ? efficacyData.map(o => ({ ...o })) : [];
  let obs = findObservationForDate(nextData, normDate, resolvedDaa);

  if (obs) {
    obs.date = normDate;
    obs.daa = resolvedDaa;
    if (hasValue) obs[primaryField] = numVal;
    if (hasPlantHeight) {
      obs['Plant Height'] = heightVal;
      obs.plantHeight = heightVal;
      obs.plant_height = heightVal;
      obs.potHeights = [heightVal];
    }
    if (hasFlowerCount) obs.flowerCount = flowerCount;
    if (hasFlowerWeight) obs.flowerWeight = flowerWeight;
    if (hasFruitCount) obs.fruitCount = fruitCount;
    if (hasFruitWeight) {
      obs.fruitWeight = fruitWeight;
      obs.totalFruitWeight = fruitWeight;
    }
    if (isPooled === true) {
      obs.isPooled = true;
      if (harvestUnit) obs.harvestUnit = harvestUnit;
      if (pooledTotal !== null && pooledTotal !== undefined && Number.isFinite(Number(pooledTotal))) {
        obs.pooledTotal = Number(pooledTotal);
      }
      if (plantsInUnit !== null && plantsInUnit !== undefined && Number.isFinite(Number(plantsInUnit))) {
        obs.plantsInUnit = Number(plantsInUnit);
      }
      if (pooledTotalsByField && typeof pooledTotalsByField === 'object') {
        obs.pooledTotalsByField = { ...(obs.pooledTotalsByField || {}), ...pooledTotalsByField };
      }
    }
    if (trialCat === 'herbicide' && hasValue) {
      obs.weedCover = numVal;
      if (!obs.weedDetails || obs.weedDetails.length === 0) {
        obs.weedDetails = [{ species: 'Total', cover: numVal, status: '', notes: noteText }];
      } else {
        obs.weedDetails = obs.weedDetails.map(w => ({ ...w, cover: numVal }));
      }
    }
    if (noteText) {
      // Avoid duplicating identical notes when re-editing the same date
      if (!obs.notes || obs.notes === 'Mass observation entry' || obs.notes === noteText || obs.notes.includes(noteText)) {
        obs.notes = noteText;
      } else if (noteText.includes(obs.notes)) {
        obs.notes = noteText;
      } else {
        obs.notes = `${obs.notes} | ${noteText}`;
      }
    }
    if (bbchStage) obs.bbchStage = bbchStage;
    if (rating) obs.rating = rating;
    obs.source = obs.source || 'mass-observation';
    obs.updatedAt = new Date().toISOString();
  } else {
    obs = {
      daa: resolvedDaa,
      date: normDate,
      treatment: trial.FormulationName || (trial.IsControl ? 'Untreated Control' : 'Treated'),
      plot: trial.PlotNumber || trial.PotLabel || '1',
      rep: trial.Replication || 1,
      notes: noteText || '',
      bbchStage: bbchStage || '',
      source: 'mass-observation',
      recordedAt: new Date().toISOString(),
      ...(rating ? { rating } : {}),
      ...(hasPlantHeight ? {
        'Plant Height': heightVal,
        plantHeight: heightVal,
        plant_height: heightVal,
        potHeights: [heightVal],
      } : {}),
      ...(hasFlowerCount ? { flowerCount } : {}),
      ...(hasFlowerWeight ? { flowerWeight } : {}),
      ...(hasFruitCount ? { fruitCount } : {}),
      ...(hasFruitWeight ? { fruitWeight, totalFruitWeight: fruitWeight } : {}),
      ...(isPooled === true ? {
        isPooled: true,
        ...(harvestUnit ? { harvestUnit } : {}),
        ...(pooledTotal !== null && pooledTotal !== undefined && Number.isFinite(Number(pooledTotal)) ? { pooledTotal: Number(pooledTotal) } : {}),
        ...(plantsInUnit !== null && plantsInUnit !== undefined && Number.isFinite(Number(plantsInUnit)) ? { plantsInUnit: Number(plantsInUnit) } : {}),
        ...(pooledTotalsByField && typeof pooledTotalsByField === 'object' ? { pooledTotalsByField: { ...pooledTotalsByField } } : {}),
      } : {}),
      ...(hasValue ? { [primaryField]: numVal } : {}),
      ...(trialCat === 'herbicide' && hasValue ? {
        weedCover: numVal,
        weedDetails: [{ species: 'Total', cover: numVal, status: '', notes: noteText }],
      } : {}),
    };
    nextData.push(obs);
  }

  nextData.sort((a, b) => {
    const dA = normalizeObsDate(a.date);
    const dB = normalizeObsDate(b.date);
    if (dA && dB && dA !== dB) return dA.localeCompare(dB);
    return (Number(a.daa) || 0) - (Number(b.daa) || 0);
  });

  return nextData;
}

/**
 * Build a clean Firestore `massObservations` document payload from a saved batch.
 */
export function buildMassObservationPayload({
  project,
  trialsList = [],
  date,
  daa,
  generalNotes,
  bbchStage,
  plotEntries,
  primaryField,
  mode,
  activeCategory,
}) {
  const normDate = normalizeObsDate(date) || new Date().toISOString().split('T')[0];
  const entries = {};
  const heights = [];
  const metrics = [];
  const flowerCounts = [];
  const flowerWeights = [];
  const fruitCounts = [];
  const fruitWeights = [];

  const parseOptNum = (v) => (v !== '' && v != null && !isNaN(parseFloat(v)) ? parseFloat(v) : null);

  Object.entries(plotEntries || {}).forEach(([trialId, entry]) => {
    if (!entry) return;
    const hVal = parseOptNum(entry.plantHeight);
    const mVal = parseOptNum(entry.metricValue);
    const flCnt = parseOptNum(entry.flowerCount);
    const flWt = parseOptNum(entry.flowerWeight);
    const frCnt = parseOptNum(entry.fruitCount);
    const frWt = parseOptNum(entry.fruitWeight);
    const hasRating = !!entry.rating;
    const hasNotes = !!(entry.notes && entry.notes.trim());

    if (hVal === null && mVal === null && flCnt === null && flWt === null && frCnt === null && frWt === null && !hasRating && !hasNotes) return;

    const trial = trialsList.find(t => String(t.ID) === String(trialId));
    if (hVal !== null) heights.push(hVal);
    if (mVal !== null) metrics.push(mVal);
    if (flCnt !== null) flowerCounts.push(flCnt);
    if (flWt !== null) flowerWeights.push(flWt);
    if (frCnt !== null) fruitCounts.push(frCnt);
    if (frWt !== null) fruitWeights.push(frWt);

    entries[trialId] = {
      trialId,
      plotLabel: trial?.PotLabel || trial?.PlotNumber || '',
      treatmentName: trial?.FormulationName || '',
      isControl: trial?.IsControl === true || trial?.IsControl === 'true',
      plantHeight: hVal,
      metricValue: mVal,
      flowerCount: flCnt,
      flowerWeight: flWt,
      fruitCount: frCnt,
      fruitWeight: frWt,
      rating: entry.rating || '',
      notes: (entry.notes || '').trim(),
      ...(entry.isPooled === true ? {
        isPooled: true,
        ...(entry.harvestUnit ? { harvestUnit: entry.harvestUnit } : {}),
        ...(entry.pooledTotal !== undefined && entry.pooledTotal !== null ? { pooledTotal: Number(entry.pooledTotal) } : {}),
        ...(entry.plantsInUnit !== undefined && entry.plantsInUnit !== null ? { plantsInUnit: Number(entry.plantsInUnit) } : {}),
        ...(entry.pooledTotalsByField ? { pooledTotalsByField: { ...entry.pooledTotalsByField } } : {}),
      } : {}),
    };
  });

  const avgOf = (arr) => (arr.length ? parseFloat((arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(2)) : null);

  const projectId = String(project?.ID || trialsList[0]?.ProjectID || '');
  return {
    ProjectID: projectId,
    ProjectName: project?.Name || '',
    Category: project?.Category || activeCategory || 'herbicide',
    Date: normDate,
    DAA: Number(daa) || 0,
    Mode: mode || 'plantHeight',
    PrimaryField: primaryField || '',
    BBCHStage: (bbchStage || '').trim(),
    GeneralNotes: (generalNotes || '').trim(),
    PlotCount: Object.keys(entries).length,
    SummaryStats: {
      heightCount: heights.length,
      avgHeight: avgOf(heights),
      minHeight: heights.length ? Math.min(...heights) : null,
      maxHeight: heights.length ? Math.max(...heights) : null,
      metricCount: metrics.length,
      avgMetric: avgOf(metrics),
      minMetric: metrics.length ? Math.min(...metrics) : null,
      maxMetric: metrics.length ? Math.max(...metrics) : null,
      avgFlowerCount: avgOf(flowerCounts),
      avgFlowerWeight: avgOf(flowerWeights),
      avgFruitCount: avgOf(fruitCounts),
      avgFruitWeight: avgOf(fruitWeights),
    },
    Entries: entries,
    SharedWith: Array.isArray(project?.SharedWith) ? project.SharedWith : [],
  };
}

/**
 * Upserts a date-keyed flower/fruit yield entry from Mass Observation into HarvestDataJSON
 * so the Harvest tab, project harvest aggregator, and all reports stay automatically in sync.
 */
export function syncYieldObsToHarvestData(
  existingHarvestData,
  {
    date,
    daa = null,
    flowerCount = null,
    flowerWeight = null,
    fruitCount = null,
    fruitWeight = null,
    harvestUnit = null,
    isPooled = false,
    pooledTotal = null,
    plantsInUnit = null,
    pooledTotalsByField = null,
    notes = '',
  } = {}
) {
  const parsed = (existingHarvestData && typeof existingHarvestData === 'object')
    ? existingHarvestData
    : (safeJsonParse(existingHarvestData, {}) || {});
  const flCnt = flowerCount !== null && flowerCount !== undefined && flowerCount !== '' && !isNaN(parseFloat(flowerCount)) ? parseFloat(flowerCount) : 0;
  const flWt = flowerWeight !== null && flowerWeight !== undefined && flowerWeight !== '' && !isNaN(parseFloat(flowerWeight)) ? parseFloat(flowerWeight) : 0;
  const frCnt = fruitCount !== null && fruitCount !== undefined && fruitCount !== '' && !isNaN(parseFloat(fruitCount)) ? parseFloat(fruitCount) : 0;
  const frWt = fruitWeight !== null && fruitWeight !== undefined && fruitWeight !== '' && !isNaN(parseFloat(fruitWeight)) ? parseFloat(fruitWeight) : 0;

  if (!(flWt > 0 || frWt > 0 || flCnt > 0 || frCnt > 0)) {
    return parsed;
  }

  const normDate = normalizeObsDate(date) || new Date().toISOString().split('T')[0];
  const existingPickings = Array.isArray(parsed.pickings) ? parsed.pickings.map(p => ({ ...p })) : [];
  const totalWeight = parseFloat((frWt + flWt).toFixed(2));
  const totalCount = (frCnt || 0) + (flCnt || 0);

  const matchIdx = existingPickings.findIndex(p => normalizeObsDate(p.harvestDate || p.date) === normDate);
  const newPicking = {
    id: matchIdx >= 0 ? (existingPickings[matchIdx].id || `mo_${normDate}`) : `mo_${normDate}`,
    pickingNumber: 1,
    harvestDate: normDate,
    ...(daa !== null && daa !== undefined && !isNaN(Number(daa)) ? { daa: Number(daa) } : {}),
    yieldUnit: 'g/pot',
    actualMarketableWeight: totalWeight,
    actualUnmarketableWeight: matchIdx >= 0 && existingPickings[matchIdx].actualUnmarketableWeight !== undefined && existingPickings[matchIdx].actualUnmarketableWeight !== ''
      ? existingPickings[matchIdx].actualUnmarketableWeight
      : null,
    actualFruitCount: totalCount > 0 ? totalCount : '',
    flowerCount: flCnt > 0 ? flCnt : (flowerCount === 0 ? 0 : null),
    flowerWeight: flWt > 0 ? flWt : (flowerWeight === 0 ? 0 : null),
    fruitCount: frCnt > 0 ? frCnt : (fruitCount === 0 ? 0 : null),
    fruitWeight: frWt > 0 ? frWt : (fruitWeight === 0 ? 0 : null),
    source: 'mass-observation',
    ...(isPooled === true ? {
      isPooled: true,
      ...(harvestUnit ? { harvestUnit } : {}),
      ...(pooledTotal !== null && pooledTotal !== undefined && Number.isFinite(Number(pooledTotal)) ? { pooledTotal: Number(pooledTotal) } : {}),
      ...(plantsInUnit !== null && plantsInUnit !== undefined && Number.isFinite(Number(plantsInUnit)) ? { plantsInUnit: Number(plantsInUnit) } : {}),
      ...(pooledTotalsByField && typeof pooledTotalsByField === 'object' ? { pooledTotalsByField: { ...pooledTotalsByField } } : {}),
    } : {}),
    notes: (notes || (matchIdx >= 0 ? existingPickings[matchIdx].notes : '') || 'Synced from Mass Obs & Height').trim(),
    photos: matchIdx >= 0 && Array.isArray(existingPickings[matchIdx].photos) ? existingPickings[matchIdx].photos : [],
  };

  if (matchIdx >= 0) {
    existingPickings[matchIdx] = { ...existingPickings[matchIdx], ...newPicking };
  } else {
    existingPickings.push(newPicking);
  }

  existingPickings.sort((a, b) => normalizeObsDate(a.harvestDate || a.date).localeCompare(normalizeObsDate(b.harvestDate || b.date)));
  const reindexed = existingPickings.map((p, idx) => ({ ...p, pickingNumber: idx + 1 }));
  const totals = calculateHarvestTotals(reindexed, parsed.plotAreaM2 || null);

  return {
    ...parsed,
    ...totals,
    yieldUnit: parsed.yieldUnit || 'g/pot',
    pickings: reindexed,
  };
}
