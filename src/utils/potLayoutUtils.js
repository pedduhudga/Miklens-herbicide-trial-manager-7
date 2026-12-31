import { safeJsonParse } from './helpers.js';

const TREATMENT_PALETTE = [
  'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-700',
  'bg-blue-50 hover:bg-blue-100 border-blue-300 text-blue-700',
  'bg-indigo-50 hover:bg-indigo-100 border-indigo-300 text-indigo-700',
  'bg-pink-50 hover:bg-pink-100 border-pink-300 text-pink-700',
  'bg-teal-50 hover:bg-teal-100 border-teal-300 text-teal-700',
  'bg-orange-50 hover:bg-orange-100 border-orange-300 text-orange-700',
  'bg-rose-50 hover:bg-rose-100 border-rose-300 text-rose-700',
  'bg-cyan-50 hover:bg-cyan-100 border-cyan-300 text-cyan-700',
  'bg-lime-50 hover:bg-lime-100 border-lime-300 text-lime-700',
  'bg-violet-50 hover:bg-violet-100 border-violet-300 text-violet-700',
  'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-700',
  'bg-fuchsia-50 hover:bg-fuchsia-100 border-fuchsia-300 text-fuchsia-700',
];

const CONTROL_STYLE = 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-600';

export function isControlTreatmentName(name) {
  if (!name) return false;
  const lower = String(name).trim().toLowerCase();
  return lower === 'c' || lower.includes('control') || lower.includes('utc');
}

/**
 * Dynamic treatment color helper:
 * - Neutral slate styling ONLY for untreated/control treatments.
 * - No hardcoded 'liquid' / 'powder' / 'synthetic' keyword collisions.
 * - Assigns distinct palette colors dynamically by index across non-control treatments.
 */
export function getDynamicTreatmentColor(name, projectTreatments = []) {
  if (!name) return 'bg-slate-100 border-slate-300 text-slate-400';
  const normalized = String(name).trim().toLowerCase();

  if (isControlTreatmentName(normalized)) {
    return CONTROL_STYLE;
  }

  if (Array.isArray(projectTreatments) && projectTreatments.length > 0) {
    const nonControlList = [];
    const seen = new Set();
    projectTreatments.forEach((t) => {
      if (!t) return;
      const key = String(t).trim().toLowerCase();
      if (!key || isControlTreatmentName(key) || seen.has(key)) return;
      seen.add(key);
      nonControlList.push(key);
    });
    const idx = nonControlList.indexOf(normalized);
    if (idx !== -1) {
      return TREATMENT_PALETTE[idx % TREATMENT_PALETTE.length];
    }
  }

  let hash = 0;
  for (let i = 0; i < normalized.length; i++) {
    hash = normalized.charCodeAt(i) + ((hash << 5) - hash);
  }
  return TREATMENT_PALETTE[Math.abs(hash) % TREATMENT_PALETTE.length];
}

/**
 * Deduplicate existing project trials dynamically by normalized
 * (FormulationID, FormulationName, Dosage, role) without silently hiding
 * any distinct control or differently-named/dosed treatment.
 */
export function dedupeProjectTreatments(pTrials = []) {
  const result = [];
  const seen = new Set();
  const usedIds = new Set();

  (Array.isArray(pTrials) ? pTrials : []).forEach((t, idx) => {
    if (!t) return;
    const isCtrl = String(t.IsControl).toLowerCase() === 'true' ||
      (t.FormulationName && /^(untreated\s*control|control|utc)$/i.test(String(t.FormulationName).trim()));
    const isStd = !isCtrl && String(t.IsStandardCheck).toLowerCase() === 'true';
    const role = isCtrl ? 'control' : (isStd ? 'standard' : 'experimental');

    const fid = String(t.FormulationID ?? '').trim();
    const rawName = String(t.FormulationName ?? '').trim() || (isCtrl ? 'Untreated Control' : 'Unnamed');
    const dosage = String(t.Dosage ?? '').trim();

    const dedupeKey = [
      fid.toLowerCase(),
      rawName.toLowerCase(),
      dosage.toLowerCase(),
      role,
    ].join('|');

    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    let baseId = fid ? `trt_${fid}` : (isCtrl ? `trt_control_${result.length}` : `trt_${idx}`);
    let uniqueId = baseId;
    let suffix = 1;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${baseId}_${suffix++}`;
    }
    usedIds.add(uniqueId);

    result.push({
      id: uniqueId,
      name: rawName,
      formulationId: fid,
      dosage,
      role,
    });
  });

  return result;
}

function matchTrialToTreatment(trial, treatmentsList = []) {
  if (!trial || !Array.isArray(treatmentsList) || treatmentsList.length === 0) return null;
  const fid = String(trial.FormulationID ?? '').trim();
  const tName = String(trial.FormulationName ?? '').trim().toLowerCase();
  const dosage = String(trial.Dosage ?? '').trim().toLowerCase();
  const isCtrl = String(trial.IsControl).toLowerCase() === 'true';
  const role = isCtrl ? 'control' : (String(trial.IsStandardCheck).toLowerCase() === 'true' ? 'standard' : 'experimental');

  return (
    treatmentsList.find((item) =>
      String(item.formulationId ?? '').trim() === fid &&
      String(item.name ?? '').trim().toLowerCase() === tName &&
      String(item.dosage ?? '').trim().toLowerCase() === dosage &&
      item.role === role
    ) ||
    treatmentsList.find((item) =>
      String(item.name ?? '').trim().toLowerCase() === tName &&
      String(item.dosage ?? '').trim().toLowerCase() === dosage
    ) ||
    treatmentsList.find((item) => fid && String(item.formulationId ?? '').trim() === fid) ||
    treatmentsList.find((item) => tName && String(item.name ?? '').trim().toLowerCase() === tName) ||
    (isCtrl ? treatmentsList.find((item) => item.role === 'control') : null) ||
    null
  );
}

/**
 * Initialize horizontal row order (length = potRowsCount) from saved
 * PotRowAssignments, existing trial PotRow assignments, or balanced
 * distribution across treatmentsList (no hardcoded Row 1 / Row N borders).
 */
export function buildInitialRowOrder({
  potRowsCount,
  treatmentsList = [],
  savedRowAssignments = null,
  existingTrials = [],
}) {
  const count = Math.max(0, parseInt(potRowsCount, 10) || 0);
  if (count === 0 || treatmentsList.length === 0) return [];

  let parsedSaved = [];
  if (Array.isArray(savedRowAssignments)) {
    parsedSaved = savedRowAssignments;
  } else if (typeof savedRowAssignments === 'string' && savedRowAssignments.trim()) {
    const parsed = safeJsonParse(savedRowAssignments, []);
    if (Array.isArray(parsed)) parsedSaved = parsed;
  }

  return Array.from({ length: count }, (_, rIdx) => {
    const stored = parsedSaved[rIdx];
    if (stored) {
      const matchedStored = treatmentsList.find((t) => t.id === stored || t.name === stored);
      if (matchedStored) return matchedStored.id;
    }

    const rowTrial = (existingTrials || []).find((t) => String(t.PotRow) === String(rIdx + 1));
    const matchedRow = matchTrialToTreatment(rowTrial, treatmentsList);
    if (matchedRow) return matchedRow.id;

    return treatmentsList[rIdx % treatmentsList.length].id;
  });
}

/**
 * Compute 1-indexed row-to-treatment map `{ 1: trtId, ..., N: trtId }`
 * reading from `customRowOrder` first, then existing trials, then balanced rotation.
 */
export function getPotRowAssignmentsMap(potRowsCount, treatmentsList = [], customRowOrder = [], existingTrials = []) {
  const count = Math.max(0, parseInt(potRowsCount, 10) || 0);
  const assignments = {};
  if (treatmentsList.length === 0) return assignments;

  const trtIds = new Set(treatmentsList.map((t) => t.id));
  for (let r = 1; r <= count; r++) {
    const customVal = Array.isArray(customRowOrder) ? customRowOrder[r - 1] : null;
    if (customVal) {
      if (trtIds.has(customVal)) {
        assignments[r] = customVal;
        continue;
      }
      const byName = treatmentsList.find((t) => t.name === customVal);
      if (byName) {
        assignments[r] = byName.id;
        continue;
      }
    }

    const rowTrial = (existingTrials || []).find((t) => String(t.PotRow) === String(r));
    const matchedRow = matchTrialToTreatment(rowTrial, treatmentsList);
    if (matchedRow) {
      assignments[r] = matchedRow.id;
      continue;
    }

    assignments[r] = treatmentsList[(r - 1) % treatmentsList.length].id;
  }
  return assignments;
}

/**
 * Returns true if a trial has any recorded observations, photos, or harvest records.
 */
export function trialHasRecordedData(trial) {
  if (!trial || typeof trial !== 'object') return false;

  const eff = safeJsonParse(trial.EfficacyDataJSON, []);
  if (Array.isArray(eff) && eff.length > 0) return true;

  const photos = safeJsonParse(trial.PhotoURLs, []);
  if (Array.isArray(photos) && photos.length > 0) return true;

  const weedPhotos = safeJsonParse(trial.WeedPhotosJSON, []);
  if (Array.isArray(weedPhotos) && weedPhotos.length > 0) return true;

  const harvest = safeJsonParse(trial.HarvestDataJSON, null);
  if (harvest && typeof harvest === 'object') {
    if (Array.isArray(harvest.pickings) && harvest.pickings.length > 0) return true;
    if (Object.keys(harvest).some((k) => {
      const v = harvest[k];
      return v !== null && v !== undefined && v !== '' && v !== 0 && !(Array.isArray(v) && v.length === 0);
    })) {
      return true;
    }
  }

  return false;
}

function getTrialPositionKey(t) {
  if (!t) return null;
  const r = t.PotRow;
  const c = t.PotCol;
  const hasRow = r !== undefined && r !== null && String(r).trim() !== '';
  const hasCol = c !== undefined && c !== null && String(c).trim() !== '';
  if (hasRow && hasCol) return `rc:${Number(r)}_${Number(c)}`;
  if (hasRow) return `r:${Number(r)}`;
  if (hasCol) return `c:${Number(c)}`;
  const hasRep = t.Replication !== undefined && t.Replication !== null && String(t.Replication).trim() !== '';
  const hasPlot = t.PlotNumber !== undefined && t.PlotNumber !== null && String(t.PlotNumber).trim() !== '';
  if (hasRep && hasPlot) return `rp:${String(t.Replication).trim()}_${String(t.PlotNumber).trim()}`;
  if (hasPlot) return `p:${String(t.PlotNumber).trim()}`;
  return null;
}

/**
 * Pure helper to auto-divide a row/column bulk harvest total weight evenly
 * across the exact number of pots in that physical row/column.
 * Returns `{ [trialId]: roundedPerPlantString }`.
 */
export function computeBulkDividedUnitWeights(trials = [], { groupAxis = 'PotRow', totalsByGroup = {} } = {}) {
  const provenance = computeBulkDividedUnitProvenance(trials, { groupAxis, totalsByGroup });
  const result = {};
  Object.entries(provenance).forEach(([id, info]) => {
    result[id] = info.perPlant;
  });
  return result;
}

/**
 * Computes both per-plant divided weights AND additive backward-compatible
 * provenance metadata (`harvestUnit`, `isPooled`, `pooledTotal`, `plantsInUnit`)
 * for each trial inside a physical row/column bulk harvest.
 * Plant counts are derived dynamically per physical group (supports unequal row lengths).
 */
export function computeBulkDividedUnitProvenance(trials = [], { groupAxis = 'PotRow', totalsByGroup = {} } = {}) {
  const result = {};
  const harvestUnit = groupAxis === 'PotCol' ? 'col' : 'row';
  const byGroup = new Map();
  (Array.isArray(trials) ? trials : []).forEach((t) => {
    if (!t || !t.ID) return;
    const rawKey = t[groupAxis] ?? t[groupAxis === 'PotCol' ? 'potCol' : 'potRow'];
    if (rawKey === undefined || rawKey === null || String(rawKey).trim() === '') return;
    const gKey = String(rawKey).trim();
    if (!byGroup.has(gKey)) byGroup.set(gKey, []);
    byGroup.get(gKey).push(t);
  });

  byGroup.forEach((groupTrials, gKey) => {
    const rawTotal = totalsByGroup[gKey];
    if (rawTotal === undefined || rawTotal === null || String(rawTotal).trim() === '') return;
    const totalNum = parseFloat(rawTotal);
    const plantsInUnit = groupTrials.length;
    if (!Number.isFinite(totalNum) || plantsInUnit === 0) return;
    const perPlant = parseFloat((totalNum / plantsInUnit).toFixed(4));
    groupTrials.forEach((t) => {
      result[t.ID] = {
        perPlant: String(perPlant),
        harvestUnit,
        isPooled: true,
        pooledTotal: totalNum,
        plantsInUnit,
      };
    });
  });

  return result;
}

/**
 * Single source of truth for design randomization metadata.
 * Decouples physical grid position (PotRow / PotCol) from statistical Block / Replication
 * WITHOUT mutating any existing saved `Replication` values on historical projects.
 */
export function getLayoutRandomizationMeta(project = {}, trials = []) {
  const firstTrial = Array.isArray(trials) && trials.length > 0 ? trials[0] : {};
  const design = project?.Design || project?.TrialDesign || firstTrial?.TrialDesign || 'RCBD';
  const potLayout = String(project?.PotLayout || firstTrial?.PotLayout || '').toLowerCase();
  const rawDir = String(project?.PotStripeDirection || firstTrial?.PotStripeDirection || '').toLowerCase();
  const stripeDirection = potLayout === 'stripe' || potLayout === 'randomized-row'
    ? (rawDir.includes('vertical') || rawDir.includes('column') ? 'vertical' : 'horizontal')
    : null;
  const isPotTrial = design === 'PotTrial';
  const isNonRandomizedStripe = (isPotTrial || potLayout === 'stripe') && potLayout === 'stripe';
  const isRandomizedBlockDesign = (isPotTrial && potLayout === 'rcbd-pot') || (!isPotTrial && design === 'RCBD');
  const unitAxis = stripeDirection === 'vertical' ? 'PotCol' : stripeDirection === 'horizontal' ? 'PotRow' : null;
  const allowBlockFactor = isRandomizedBlockDesign;

  return {
    design,
    potLayout,
    stripeDirection,
    isPotTrial,
    isNonRandomizedStripe,
    isRandomizedBlockDesign,
    unitAxis,
    allowBlockFactor,
  };
}

/**
 * Plan a safe in-place metadata update when grid dimensions are unchanged.
 * Matches existing trials to generated layout entries by (PotRow, PotCol) or PlotNumber
 * and preserves EfficacyDataJSON, HarvestDataJSON, PhotoURLs, WeedPhotosJSON, Status, Date, Notes.
 * Returns null if the counts or keys do not align 1-to-1.
 */
export function planInPlacePotLayoutUpdate(existingTrials = [], generatedTrials = []) {
  if (!Array.isArray(existingTrials) || !Array.isArray(generatedTrials)) return null;
  if (existingTrials.length === 0 || existingTrials.length !== generatedTrials.length) return null;

  const byPos = new Map();
  const byPlot = new Map();
  existingTrials.forEach((t) => {
    const posKey = getTrialPositionKey(t);
    if (posKey && !byPos.has(posKey)) byPos.set(posKey, t);
    if (t.PlotNumber !== undefined && t.PlotNumber !== null && String(t.PlotNumber).trim() !== '') {
      const pKey = `p:${String(t.PlotNumber).trim()}`;
      if (!byPlot.has(pKey)) byPlot.set(pKey, t);
    }
  });

  const usedExistingIds = new Set();
  const merged = [];

  for (const gen of generatedTrials) {
    const posKey = getTrialPositionKey(gen);
    const pKey = (gen.PlotNumber !== undefined && gen.PlotNumber !== null && String(gen.PlotNumber).trim() !== '')
      ? `p:${String(gen.PlotNumber).trim()}`
      : null;

    let old = posKey ? byPos.get(posKey) : null;
    if (!old && pKey) old = byPlot.get(pKey);
    if (!old || usedExistingIds.has(old.ID)) return null;

    usedExistingIds.add(old.ID);

    // Sync treatment name inside recorded observations & harvest pickings without modifying any measurements
    const nextName = gen.FormulationName;
    let syncedEfficacy = old.EfficacyDataJSON;
    if (old.EfficacyDataJSON && nextName) {
      const effArr = safeJsonParse(old.EfficacyDataJSON, null);
      if (Array.isArray(effArr)) {
        syncedEfficacy = JSON.stringify(effArr.map((obs) => (obs && typeof obs === 'object' ? { ...obs, treatment: nextName } : obs)));
      }
    }

    let syncedHarvest = old.HarvestDataJSON;
    if (old.HarvestDataJSON && nextName) {
      const hObj = safeJsonParse(old.HarvestDataJSON, null);
      if (hObj && typeof hObj === 'object' && Array.isArray(hObj.pickings)) {
        syncedHarvest = JSON.stringify({
          ...hObj,
          pickings: hObj.pickings.map((p) => (p && typeof p === 'object' ? { ...p, treatmentName: nextName } : p)),
        });
      }
    }

    merged.push({
      ...old,
      FormulationID: gen.FormulationID,
      FormulationName: gen.FormulationName,
      Dosage: gen.Dosage,
      IsControl: gen.IsControl,
      IsStandardCheck: gen.IsStandardCheck,
      Replication: gen.Replication,
      RandomizationOrder: gen.RandomizationOrder,
      PotRow: gen.PotRow,
      PotCol: gen.PotCol,
      PotLabel: gen.PotLabel,
      TrialDesign: gen.TrialDesign,
      // Explicitly preserve all recorded scientific data & media (only syncing live treatment name)
      EfficacyDataJSON: syncedEfficacy,
      HarvestDataJSON: syncedHarvest,
      PhotoURLs: old.PhotoURLs,
      WeedPhotosJSON: old.WeedPhotosJSON,
    });
  }

  return merged;
}

// Alias covering both PotTrial and non-Pot field designs (RCBD, CRD, Split-Plot, Strip-Plot, Lattice)
export function planInPlaceLayoutUpdate(existingTrials = [], generatedTrials = []) {
  return planInPlacePotLayoutUpdate(existingTrials, generatedTrials);
}

/**
 * Dynamically resolve Pot Grid metadata (block count, unit count, obs mode label, rep label)
 * without hardcoded 3/12/36 constants.
 */
export function resolvePotGridMeta({
  activeProject = {},
  projectTrials = [],
  projectBlocks = [],
  potRows = 9,
  potCols = 4,
  potObsMode = 'row-wise',
  potStripeDirection = 'Horizontal Rows',
}) {
  const isHorizontal = String(potStripeDirection).toLowerCase().includes('horizontal');
  const uniqueReps = [
    ...new Set(
      (projectTrials || [])
        .map((t) => t?.Replication)
        .filter((v) => v !== undefined && v !== null && String(v).trim() !== '' && parseInt(v, 10) <= 50)
        .map((v) => String(v).trim())
    ),
  ];

  let blocksCount = (projectBlocks || []).length;
  if (blocksCount <= 1) {
    const potBlocksVal = parseInt(activeProject?.PotBlocks, 10) || 0;
    blocksCount = uniqueReps.length || potBlocksVal || (isHorizontal ? potCols : potRows) || 1;
  }

  const rowsPerBlock = Math.max(1, Math.floor(potRows / blocksCount) || 1);
  const unitCount = (projectTrials && projectTrials.length > 0) ? projectTrials.length : (potRows * potCols);

  let obsModeLabel;
  if (potObsMode === 'column-wise') {
    obsModeLabel = `Treatment Column-Wise (${unitCount} Units)`;
  } else if (potObsMode === 'row-wise') {
    obsModeLabel = `Row-Wise (${unitCount} Units)`;
  } else {
    obsModeLabel = `Plant-Wise (${unitCount} Units)`;
  }

  const getRepLabel = (trial, r, c) => {
    const repNum = parseInt(trial?.Replication, 10);
    const validRep = trial?.Replication !== undefined && trial?.Replication !== null && Number.isFinite(repNum) && repNum > 0 && repNum <= 50;
    return validRep ? String(trial.Replication) : String(isHorizontal ? c : r);
  };

  const meta = getLayoutRandomizationMeta(activeProject, projectTrials);
  return {
    isHorizontal,
    blocksCount,
    rowsPerBlock,
    unitCount,
    obsModeLabel,
    getRepLabel,
    isNonRandomizedStripe: meta.isNonRandomizedStripe,
    isRandomizedBlockDesign: meta.isRandomizedBlockDesign,
    allowBlockFactor: meta.allowBlockFactor,
  };
}
