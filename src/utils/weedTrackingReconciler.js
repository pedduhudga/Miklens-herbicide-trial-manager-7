/**
 * Reconciles AI-detected herbicide weed entries with prior observations in the same trial.
 * Handles:
 * 1. Different camera angles / naming drift (canonicalizes scientific/common name variants to match baseline).
 * 2. Later-identified weeds (missed at DAA 0, detected at DAA 3+) — preserved cleanly without false flags.
 * 3. Earlier-identified weeds accidentally omitted by AI in a later photo — carried forward with 0% living cover
 *    and `Not Visible in Frame` status so longitudinal species tracking never breaks.
 */

function extractScientificName(speciesStr) {
  const match = String(speciesStr || '').match(/\(([^)]+)\)/);
  return match ? match[1].trim().toLowerCase() : '';
}

function normalizeToken(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function isPlaceholderSpecies(name) {
  const low = String(name || '').trim().toLowerCase();
  return !low || low === 'unknown' || low === 'no weeds detected' || low.startsWith('healthy crop');
}

function reconcileWithHistoryInternal(normalizedItems, efficacyData, currentDaa, carriedStatus) {
  const inputWeeds = Array.isArray(normalizedItems) ? normalizedItems : [];
  const obsList = Array.isArray(efficacyData) ? efficacyData : [];
  const daaNum = Number(currentDaa ?? 0);

  // Collect all prior species/targets recorded before currentDaa (ordered earliest first)
  const sortedPrior = [...obsList]
    .filter(o => o && typeof o === 'object' && !o.isInvalid && Number(o.daa ?? 0) < daaNum)
    .sort((a, b) => Number(a.daa ?? 0) - Number(b.daa ?? 0));

  const priorByExact = new Map();
  const priorBySci = new Map();
  const priorByToken = new Map();
  const priorOrder = [];

  for (const obs of sortedPrior) {
    const obsDaa = Number(obs.daa ?? 0);
    const list = Array.isArray(obs.weedDetails)
      ? obs.weedDetails
      : (Array.isArray(obs.weeds) ? obs.weeds : (Array.isArray(obs.targets) ? obs.targets : []));
    for (const w of list) {
      const sp = String(w?.species || w?.name || '').trim();
      if (isPlaceholderSpecies(sp)) continue;
      const exactKey = sp.toLowerCase();
      if (!priorByExact.has(exactKey)) {
        const entry = {
          species: sp,
          firstDaa: obsDaa,
          growthStage: String(w.growthStage || '').trim(),
        };
        priorByExact.set(exactKey, entry);
        priorOrder.push(entry);

        const sci = extractScientificName(sp);
        if (sci && !sci.includes('spp') && !sci.includes('unidentified') && !priorBySci.has(sci)) {
          priorBySci.set(sci, entry);
        }
        const tok = normalizeToken(sp);
        if (tok && !priorByToken.has(tok)) {
          priorByToken.set(tok, entry);
        }
      }
    }
  }

  // 1. Canonicalize current AI detections against prior target names
  const matchedPriorExact = new Set();
  const reconciled = [];
  const seenInCurrent = new Set();

  for (const w of inputWeeds) {
    const rawSp = String(w?.species || w?.name || '').trim();
    if (isPlaceholderSpecies(rawSp)) continue;

    const exactKey = rawSp.toLowerCase();
    const sci = extractScientificName(rawSp);
    const tok = normalizeToken(rawSp);

    const priorMatch =
      priorByExact.get(exactKey) ||
      priorBySci.get(exactKey) ||
      (sci ? priorBySci.get(sci) : null) ||
      (tok ? priorByToken.get(tok) : null) ||
      null;

    const canonicalName = priorMatch ? priorMatch.species : rawSp;
    const canonicalKey = canonicalName.toLowerCase();
    if (priorMatch) {
      matchedPriorExact.add(canonicalKey);
    }

    if (seenInCurrent.has(canonicalKey)) {
      const existing = reconciled.find(item => item.species.toLowerCase() === canonicalKey);
      if (existing) {
        const newCover = Number(w.cover || 0);
        existing.cover = Math.min(100, Math.max(Number(existing.cover || 0), newCover));
        if (existing.cover > 0) {
          existing.detectedCount = 1;
          existing.incidence = 100.0;
        }
      }
      continue;
    }

    seenInCurrent.add(canonicalKey);
    reconciled.push({
      ...w,
      species: canonicalName,
    });
  }

  // 2. Carry forward any earlier-identified target accidentally missed by AI in this angle/photo
  for (const prior of priorOrder) {
    const key = prior.species.toLowerCase();
    if (!matchedPriorExact.has(key) && !seenInCurrent.has(key)) {
      seenInCurrent.add(key);
      reconciled.push({
        species: prior.species,
        cover: 0,
        status: carriedStatus,
        growthStage: prior.growthStage || '',
        notes: '',
        confidence: null,
        detectedCount: 0,
        incidence: 0.0,
        autoReconciled: true,
      });
    }
  }

  return reconciled;
}

export function reconcileHerbicideWeedsWithHistory(normalizedWeeds, efficacyData, currentDaa) {
  return reconcileWithHistoryInternal(normalizedWeeds, efficacyData, currentDaa, 'Controlled');
}

export function reconcileNonHerbicideTargetsWithHistory(normalizedTargets, efficacyData, currentDaa, category = 'fungicide') {
  const cat = String(category || 'fungicide').trim().toLowerCase();
  const carriedStatus = cat === 'nutrition' ? 'Sufficient' : (cat === 'biostimulant' ? 'Vigorous' : 'Healthy');
  return reconcileWithHistoryInternal(normalizedTargets, efficacyData, currentDaa, carriedStatus);
}
