import { CATEGORIES, getPrimaryObservationField, getObservationPrimaryValue, computeTrialResultRating } from './categoryConfig.js';
import { computeObservationTotalCover } from './coverUtils.js';
import { reconcileHerbicideWeedsWithHistory, reconcileNonHerbicideTargetsWithHistory } from './weedTrackingReconciler.js';
import { toDatetimeLocal, formatDateTime } from './dateUtils.js';

function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return isFinite(n) ? n : null;
}

export function normalizeObservation(rawObs = {}, categoryId = 'herbicide') {
  if (!rawObs || typeof rawObs !== 'object') return rawObs;
  const obs = { ...rawObs };
  const primaryField = getPrimaryObservationField(categoryId);

  // For herbicide keep weedDetails/weedCover behavior (best-effort)
  if (categoryId === 'herbicide') {
    // ensure numeric daa
    if (obs.daa !== undefined) {
      const d = toNum(obs.daa);
      if (d !== null) obs.daa = d;
    }
    // If weedCover missing but weedDetails present, compute total
    if ((obs[primaryField] === undefined || obs[primaryField] === null || obs[primaryField] === '') && Array.isArray(obs.weedDetails) && obs.weedDetails.length > 0) {
      try {
        const v = computeObservationTotalCover(obs, null);
        if (v !== null && v !== undefined) obs[primaryField] = v;
      } catch {
        // ignore cover computation error on partial observation
      }
    }
    return obs;
  }

  // Non-herbicide: prefer explicit primary field, then legacy cover fields
  if (obs[primaryField] === undefined || obs[primaryField] === null || obs[primaryField] === '') {
    const legacyCandidates = [obs[primaryField], obs.cover, obs.totalCover, obs.weedCover, obs.weedCoverTotal, obs.coverPct, obs.percentCover];
    const found = legacyCandidates.find(v => v !== undefined && v !== null && v !== '');
    const n = toNum(found);
    if (n !== null) obs[primaryField] = n;
  }

  // Preserve Flower & Fruit Yield fields and map legacy totalFruitWeight -> fruitWeight
  const flCnt = toNum(obs.flowerCount);
  const flWt = toNum(obs.flowerWeight);
  const frCnt = toNum(obs.fruitCount);
  const frWt = toNum(obs.fruitWeight !== undefined && obs.fruitWeight !== null && obs.fruitWeight !== '' ? obs.fruitWeight : obs.totalFruitWeight);
  if (flCnt !== null) obs.flowerCount = flCnt;
  if (flWt !== null) obs.flowerWeight = flWt;
  if (frCnt !== null) obs.fruitCount = frCnt;
  if (frWt !== null) obs.fruitWeight = frWt;

  // Remove herbicide-only fields to avoid accidental fallbacks
  if (categoryId !== 'herbicide') {
    if (obs.weedCover !== undefined) delete obs.weedCover;
    if (obs.weedCoverMode !== undefined) delete obs.weedCoverMode;
  }

  return obs;
}

export function buildAiObservationPayload(categoryId = 'herbicide', aiData = {}, extra = {}) {
  const primaryField = getPrimaryObservationField(categoryId);
  const obs = (typeof extra === 'object' && extra !== null) ? { ...extra } : { daa: extra };
  // Herbicide: aiData may contain weedDetails or totalWeedCover
  if (categoryId === 'herbicide') {
    if (aiData.weedDetails) obs.weedDetails = aiData.weedDetails;
    if (typeof aiData.totalWeedCover === 'number') obs[primaryField] = aiData.totalWeedCover;
    else if (aiData.weedCoverEstimate && typeof aiData.weedCoverEstimate.cover === 'number') obs[primaryField] = aiData.weedCoverEstimate.cover;
    return normalizeObservation(obs, 'herbicide');
  }

  // Non-herbicide: check invalid image preclusion
  // Only invalidate if explicitly rejected by AI AND has zero positive targets or canopy metrics.
  // Never trigger on generic words like "commercial product" or "packaging", because trials evaluate products named "Commercial Product" or "Commercial Zn c b", and pot trials use nursery pots.
  const explicitlyInvalid = aiData.isValidPlotPhoto === false || aiData.isPlotPhoto === false || aiData.isPrecluded === true;
  const explicitPreclusionPhrase = /(?:evaluation precluded: non-plot|rather than an experimental crop canopy|not an experimental (?:crop|plot|canopy))/i.test(
    `${aiData.notes || ''} ${aiData.overallAssessment || ''} ${aiData.efficacyAssessment || ''} ${aiData.invalidationReason || ''}`
  );
  const hasTargets = Array.isArray(aiData.targets) && aiData.targets.length > 0;
  const hasCanopyMetrics = aiData.metrics && typeof aiData.metrics === 'object' && Object.values(aiData.metrics).some(v => typeof v === 'number' && v > 0);

  const isInvalid = (explicitlyInvalid || explicitPreclusionPhrase) && (!hasTargets && !hasCanopyMetrics);

  if (isInvalid) {
    obs.isInvalid = true;
    obs.invalidReason = aiData.invalidationReason || aiData.preclusionReason || 'Non-plot asset or commercial packaging';
    obs.status = 'Invalid (Non-plot)';
    obs[primaryField] = null;
    const catCfg = CATEGORIES[categoryId];
    if (Array.isArray(catCfg?.observationFields)) {
      catCfg.observationFields.forEach(f => {
        const fieldKey = typeof f === 'string' ? f : f?.key;
        if (fieldKey) obs[fieldKey] = null;
      });
    }
    obs.aiConfidence = 'LOW';
    obs.weedDetails = [];
    obs.notes = `[NON-PLOT IMAGE REJECTED]: ${obs.invalidReason}. Observation precluded from trial efficacy datasets.`;
    return normalizeObservation(obs, categoryId);
  }

  obs.isInvalid = false;

  // Copy all rich secondary and category-specific metrics from aiData.metrics
  if (aiData.metrics && typeof aiData.metrics === 'object') {
    Object.entries(aiData.metrics).forEach(([k, v]) => {
      if (v !== null && v !== undefined && v !== '') {
        const n = toNum(v);
        obs[k] = n !== null ? n : v;
      }
    });
  }

  // Sanitize and clamp numeric metrics to declared category scale bounds
  const catCfg = CATEGORIES[categoryId];
  if (catCfg && Array.isArray(catCfg.observationFields)) {
    catCfg.observationFields.forEach(field => {
      if (field.type === 'number' && obs[field.key] !== undefined && obs[field.key] !== null && obs[field.key] !== '') {
        let n = toNum(obs[field.key]);
        if (n !== null) {
          // If field is on a 0-10 scale and model returned percentage (e.g. 35, 15, 20), convert to 0-10 scale
          if (field.max === 10 && n > 10 && n <= 100) {
            n = parseFloat((n / 10).toFixed(1));
          }
          if (field.min !== undefined && n < field.min) n = field.min;
          if (field.max !== undefined && n > field.max) n = field.max;
          obs[field.key] = n;
        }
      }
    });
  }

  // Ensure primary observation field is set
  if (obs[primaryField] === undefined || obs[primaryField] === null) {
    if (typeof aiData.value === 'number') {
      obs[primaryField] = aiData.value;
    } else if (typeof aiData.primaryEfficacyValue === 'number') {
      obs[primaryField] = aiData.primaryEfficacyValue;
    }
  }

  // Copy targets/details
  if (Array.isArray(aiData.targets)) {
    obs.targets = aiData.targets;
    obs.weedDetails = aiData.targets;
  }

  if (aiData.confidence) obs.aiConfidence = aiData.confidence;
  if (aiData.overallAssessment) obs.aiEfficacyAssessment = aiData.overallAssessment;
  if (aiData.bbchStage) obs.bbchStage = aiData.bbchStage;

  return normalizeObservation(obs, categoryId);
}

export function getPrimaryValue(obs, categoryId = 'herbicide') {
  return getObservationPrimaryValue(categoryId, obs);
}

export function createObservationFromForm(form = {}, categoryId = 'herbicide') {
  const obs = { ...form };
  // Ensure numeric fields where reasonably expected
  if (obs.daa !== undefined) obs.daa = toNum(obs.daa);
  const primaryField = getPrimaryObservationField(categoryId);
  if (obs[primaryField] !== undefined) obs[primaryField] = toNum(obs[primaryField]);

  const catCfg = CATEGORIES[categoryId];
  if (catCfg && Array.isArray(catCfg.observationFields)) {
    catCfg.observationFields.forEach(field => {
      if (field.type === 'number' && obs[field.key] !== undefined && obs[field.key] !== null && obs[field.key] !== '') {
        let n = toNum(obs[field.key]);
        if (n !== null) {
          if (field.max === 10 && n > 10 && n <= 100) {
            n = parseFloat((n / 10).toFixed(1));
          }
          if (field.min !== undefined && n < field.min) n = field.min;
          if (field.max !== undefined && n > field.max) n = field.max;
          obs[field.key] = n;
        }
      }
    });
  }

  return normalizeObservation(obs, categoryId);
}

/**
 * Shared AI observation builder & timeline merger used by Trials, LargeScaleTrials, and PlotScanner.
 * Normalizes species/targets, filters invalid non-plot images, reconciles with historical observations,
 * merges into the trial's efficacyData timeline (replacing same-photo rescans/auto placeholders),
 * and computes the updated Result rating.
 */
export function buildAndMergeAiObservation({
  trial = {},
  daa = 0,
  aiData = {},
  obsDate = null,
  photoUrl = null,
  weatherData = null,
  obsForm = null,
  existingEfficacyData = [],
  categoryId = 'herbicide',
  allTrials = [],
}) {
  const trialCat = trial?.Category || categoryId || 'herbicide';
  const isHerbicide = trialCat === 'herbicide';
  const efficacyData = Array.isArray(existingEfficacyData) ? [...existingEfficacyData] : [];

  const getNormalizedTargetName = (name) => {
    if (!name) return 'Unknown';
    const clean = name.trim().toLowerCase();
    if (clean.includes('leafminer') || clean.includes('leaf miner') || clean.includes('leaf mining')) return 'Leafminer Damage';
    if (clean.includes('plant vigor') || clean.includes('general vigor') || clean.includes('visual vigor')) return 'General Plant Vigor';
    if (clean.includes('plant health') || clean.includes('general plant health')) return 'General Plant Health';
    if (clean.includes('leaf health') || clean.includes('general leaf health')) return 'General Leaf Health';
    if (clean.includes('foliage') || clean.includes('general foliage')) return 'General Foliage';
    if (clean.includes('vegetative development') || clean.includes('vegetative growth')) return 'General Vegetative Development';
    return name.replace(/\b\w/g, c => c.toUpperCase());
  };

  let aiTargetsList = isHerbicide ? (aiData.weeds || aiData.weedDetails || []) : (aiData.targets || []);
  if (!isHerbicide && (!aiTargetsList || aiTargetsList.length === 0) && aiData.details) {
    const conf = aiData.details.confidence === 'High' ? 90 : aiData.details.confidence === 'Medium' ? 70 : 50;
    if (Array.isArray(aiData.details.identifiedDiseases) && aiData.details.identifiedDiseases.length > 0) {
      aiTargetsList = aiData.details.identifiedDiseases.map(d => ({
        name: d,
        value: aiData.metrics?.diseaseSeverity ?? 0,
        status: (aiData.metrics?.diseaseSeverity ?? 0) > 0 ? 'Symptomatic' : 'Healthy',
        confidence: conf,
        notes: Array.isArray(aiData.details.symptoms) ? aiData.details.symptoms.join(', ') : (aiData.details.notes || ''),
      }));
    } else if (Array.isArray(aiData.details.identifiedPests) && aiData.details.identifiedPests.length > 0) {
      aiTargetsList = aiData.details.identifiedPests.map(p => ({
        name: p,
        value: aiData.metrics?.pestCount ?? 0,
        status: (aiData.metrics?.pestCount ?? 0) > 0 ? 'Symptomatic' : 'Healthy',
        confidence: conf,
        notes: Array.isArray(aiData.details.damageTypes) ? aiData.details.damageTypes.join(', ') : (aiData.details.notes || ''),
      }));
    } else if (Array.isArray(aiData.details.deficiencySymptoms) && aiData.details.deficiencySymptoms.length > 0) {
      aiTargetsList = aiData.details.deficiencySymptoms.map(s => ({
        name: typeof s === 'string' ? s : (s.name || 'Deficiency'),
        value: aiData.metrics?.deficiencySeverity ?? 0,
        status: (aiData.metrics?.deficiencySeverity ?? 0) > 0 ? 'Deficient' : 'Sufficient',
        confidence: 85,
        notes: aiData.details.notes || '',
      }));
    }
  }

  const isDetectedVal = (coverVal, statusStr) => {
    const s = String(statusStr || '').toLowerCase();
    return s !== 'not detected' && s !== 'absent' && parseFloat(coverVal || 0) > 0;
  };

  const normalizedWeedsRaw = aiTargetsList.map(w => {
    let rawStatus = String(w.status || '').trim();
    if (!isHerbicide && (rawStatus === 'Unaffected' || !rawStatus)) rawStatus = 'Healthy';
    const rawSpecies = w.species || w.name || 'Unknown';
    const cleanSpecies = isHerbicide ? rawSpecies : getNormalizedTargetName(rawSpecies);

    const isReproductiveMetric = ['fruit count', 'marketable yield', 'unmarketable yield'].includes(cleanSpecies.toLowerCase());
    let isEarlyStage = false;
    const m = String(aiData.bbchStage || '').match(/BBCH\s*(\d+)/i);
    const bbchNum = m ? parseInt(m[1], 10) : null;
    if (bbchNum !== null) {
      if (bbchNum < 60) isEarlyStage = true;
    } else if (Number(daa) < 30) {
      isEarlyStage = true;
    }

    if (!isHerbicide && isReproductiveMetric && isEarlyStage) {
      return {
        species: cleanSpecies,
        cover: 0,
        status: 'N/A',
        growthStage: '',
        notes: 'Not applicable at early growth stage',
        confidence: null,
        detectedCount: 0,
        incidence: 0.0,
      };
    }

    const rawNum = typeof w.cover === 'number'
      ? w.cover
      : (typeof w.value === 'number' ? w.value : parseFloat(w.cover ?? w.value ?? 0));
    const coverVal = Number.isFinite(rawNum) ? rawNum : 0;
    const det = isDetectedVal(coverVal, rawStatus) ? 1 : 0;
    return {
      species: cleanSpecies,
      cover: coverVal,
      status: rawStatus,
      growthStage: String(w.growthStage || '').trim(),
      notes: String(w.notes || '').trim(),
      confidence: w.confidence !== undefined ? parseInt(w.confidence, 10) : null,
      detectedCount: det,
      incidence: det ? 100.0 : 0.0,
    };
  });

  const explicitlyInvalid = aiData.isValidPlotPhoto === false || aiData.isPlotPhoto === false || aiData.isPrecluded === true;
  const explicitPreclusionPhrase = /(?:evaluation precluded: non-plot|rather than an experimental crop canopy|not an experimental (?:crop|plot|canopy))/i.test(
    `${aiData.notes || ''} ${aiData.efficacyAssessment || ''} ${aiData.overallAssessment || ''} ${aiData.invalidationReason || ''}`
  );
  const hasTargetsOrWeeds = (Array.isArray(aiData.targets) && aiData.targets.length > 0) ||
                            (Array.isArray(aiData.weeds) && aiData.weeds.length > 0);
  const hasCanopyMetrics = aiData.metrics && typeof aiData.metrics === 'object' && Object.values(aiData.metrics).some(v => typeof v === 'number' && v > 0);
  const isInvalidImage = (explicitlyInvalid || explicitPreclusionPhrase) && (!hasTargetsOrWeeds && !hasCanopyMetrics);

  const normalizedWeeds = !isInvalidImage
    ? (isHerbicide
        ? reconcileHerbicideWeedsWithHistory(normalizedWeedsRaw, efficacyData, daa)
        : reconcileNonHerbicideTargetsWithHistory(normalizedWeedsRaw, efficacyData, daa, trialCat))
    : normalizedWeedsRaw;

  const primaryObsField = getPrimaryObservationField(trialCat);
  let primaryValue;
  if (isInvalidImage) {
    primaryValue = null;
  } else if (isHerbicide) {
    primaryValue = typeof aiData.totalWeedCover === 'number'
      ? aiData.totalWeedCover
      : normalizedWeeds.reduce((sum, w) => sum + (w.cover || 0), 0);
  } else if (aiData.metrics && typeof aiData.metrics[primaryObsField] === 'number') {
    primaryValue = aiData.metrics[primaryObsField];
  } else if (aiData.metrics && aiData.metrics[primaryObsField] !== undefined) {
    primaryValue = parseFloat(aiData.metrics[primaryObsField] || 0);
  } else {
    primaryValue = normalizedWeeds.reduce((sum, w) => sum + (w.cover || 0), 0);
  }

  const deduplicateText = (existingText, newText) => {
    if (!existingText) return newText || '';
    if (!newText) return existingText || '';
    const splitSentences = (txt) => txt.split(/[.|;\n]/).map(s => s.trim()).filter(s => s.length > 5);
    const getWordSet = (str) => new Set(str.toLowerCase().replace(/[.,/#!$%^&*;:{}=\-_`~()]/g, '').split(/\s+/).filter(Boolean));
    const getSimilarity = (s1, s2) => {
      const set1 = getWordSet(s1);
      const set2 = getWordSet(s2);
      if (set1.size === 0 || set2.size === 0) return 0;
      const intersection = new Set([...set1].filter(x => set2.has(x)));
      return intersection.size / Math.min(set1.size, set2.size);
    };
    const combined = [...splitSentences(existingText)];
    splitSentences(newText).forEach(part => {
      const words = part.split(/\s+/).filter(Boolean).length;
      const threshold = words < 10 || part.length < 50 ? 0.75 : 0.65;
      if (!combined.some(ex => getSimilarity(ex, part) > threshold)) combined.push(part);
    });
    return combined.join('. ') + (combined.length > 0 && !combined[combined.length - 1].endsWith('.') ? '.' : '');
  };

  const aiNotes = [];
  if (aiData.efficacyAssessment || aiData.overallAssessment) aiNotes.push(aiData.efficacyAssessment || aiData.overallAssessment);
  if (aiData.notes) aiNotes.push(aiData.notes);

  let cleanNotes = aiNotes.length > 0 ? deduplicateText('', aiNotes.join('. ')) : `AI-analyzed on ${formatDateTime(new Date())}`;
  let cleanEfficacy = aiData.efficacyAssessment || aiData.overallAssessment || '';
  if (Number(daa) > 0) {
    const rxDaa = /\b(at|on|for|from|during)\s+daa\s*0\b/gi;
    const rxDay = /\b(at|on|for|from|during)\s+day\s*0\b/gi;
    cleanNotes = cleanNotes.replace(rxDaa, `$1 DAA ${daa}`).replace(rxDay, `$1 Day ${daa}`).replace(/\bDAA\s*0\b/g, `DAA ${daa}`).replace(/\bDay\s*0\b/g, `Day ${daa}`);
    cleanEfficacy = cleanEfficacy.replace(rxDaa, `$1 DAA ${daa}`).replace(rxDay, `$1 Day ${daa}`).replace(/\bDAA\s*0\b/g, `DAA ${daa}`).replace(/\bDay\s*0\b/g, `Day ${daa}`);
  }

  const newObs = {
    date: obsDate || toDatetimeLocal(new Date()),
    daa: Number(daa),
    isInvalid: Boolean(isInvalidImage),
    invalidReason: isInvalidImage ? (aiData.preclusionReason || cleanNotes || 'Non-plot image (commercial product / flyer / packaging)') : null,
    [primaryObsField]: isInvalidImage ? null : primaryValue,
    weedCover: isHerbicide ? (isInvalidImage ? null : primaryValue) : null,
    weedDetails: isInvalidImage ? [] : (normalizedWeeds.length > 0 ? normalizedWeeds : [{ species: isHerbicide ? 'No weeds detected' : 'Healthy Crop (No Symptoms)', cover: 0, status: isHerbicide ? '' : 'Healthy', notes: aiData.notes || 'AI-analyzed: No symptoms detected', confidence: 95, detectedCount: 0, incidence: 0.0 }]),
    notes: cleanNotes,
    aiConfidence: isInvalidImage ? 'LOW' : (aiData.confidence || 'MEDIUM'),
    aiEfficacyAssessment: cleanEfficacy,
    competitionLevel: isInvalidImage ? '' : (aiData.competitionLevel || ''),
    status: isInvalidImage ? 'Invalid (Non-plot)' : 'Analyzed',
    source: 'AI',
    photoUrl: photoUrl || '',
    bbchStage: isInvalidImage ? '' : (aiData.bbchStage || ''),
    weatherTemp: (weatherData?.temp !== undefined && weatherData?.temp !== null) ? weatherData.temp : (obsForm?.weatherTemp || ''),
    weatherHumidity: (weatherData?.humidity !== undefined && weatherData?.humidity !== null) ? weatherData.humidity : (obsForm?.weatherHumidity || ''),
    weatherWind: (weatherData?.wind !== undefined && weatherData?.wind !== null) ? weatherData.wind : (obsForm?.weatherWind || ''),
    weatherRain: (weatherData?.rain !== undefined && weatherData?.rain !== null) ? weatherData.rain : (obsForm?.weatherRain || ''),
    soilTemp: weatherData?.soilTemp ?? null,
    soilMoisture: weatherData?.soilMoisture ?? null,
    cumulativeRainSinceApp: weatherData?.cumulativeRainSinceApp ?? null,
    gddSinceApp: weatherData?.gddSinceApp ?? null,
    agronomicWeatherImpact: weatherData?.agronomicImpact || null,
    rainfastnessRisk: weatherData?.rainfastnessRisk || null,
    rainInFirst6hMm: weatherData?.rainInFirst6hMm ?? null,
    rainInFirst24hMm: weatherData?.rainInFirst24hMm ?? null,
    washoffWarning: weatherData?.washoffWarning || null,
    dailyRainTimeline: weatherData?.dailyRainTimeline || null,
    recentRainMm: weatherData?.recentRainMm ?? null,
    regrowthDriver: weatherData?.regrowthDriver || null,
    regrowthPatternNote: weatherData?.regrowthPatternNote || null,
    weatherSource: weatherData?.provider || (weatherData ? 'Auto-Weather' : null),
  };

  if (aiData.metrics && typeof aiData.metrics === 'object' && !isInvalidImage) {
    Object.entries(aiData.metrics).forEach(([k, v]) => {
      if (v === null || v === undefined || v === '') return;
      const num = parseFloat(v);
      if (!isNaN(num)) newObs[k] = num;
      else if (typeof v === 'string') newObs[k] = v;
    });
  }

  let skippedInvalidMerge = false;
  const existingIdx = efficacyData.findIndex(o => Number(o.daa) === Number(daa));
  if (existingIdx >= 0) {
    const existing = efficacyData[existingIdx];
    if (isInvalidImage && !existing.isInvalid && existing[primaryObsField] !== null) {
      skippedInvalidMerge = true;
    } else {
      const existingUrls = existing.photoUrl ? existing.photoUrl.split(',').map(u => u.trim()).filter(Boolean) : [];
      const isSamePhotoRescan = Boolean(photoUrl && existingUrls.includes(photoUrl));
      const isReplacingAutoPlaceholder = existing.weedCoverMode === 'auto' && existing.source !== 'AI';

      if ((isSamePhotoRescan && Number(existing.sampleCount || 1) <= 1) || isReplacingAutoPlaceholder) {
        efficacyData[existingIdx] = { ...newObs, sampleCount: 1 };
      } else {
        const count = Number(existing.sampleCount || 1);
        const existingPrimaryValue = parseFloat(existing[primaryObsField] ?? 0) || 0;
        const mergedPrimaryValue = isInvalidImage ? null : parseFloat(((existingPrimaryValue * count) + (primaryValue || 0)) / (count + 1));

        const mergedObs = {
          ...existing,
          sampleCount: count + 1,
          [primaryObsField]: mergedPrimaryValue !== null ? Number(mergedPrimaryValue.toFixed(2)) : null,
          weatherTemp: (weatherData?.temp !== undefined && weatherData?.temp !== null) ? weatherData.temp : existing.weatherTemp,
          weatherHumidity: (weatherData?.humidity !== undefined && weatherData?.humidity !== null) ? weatherData.humidity : existing.weatherHumidity,
          weatherWind: (weatherData?.wind !== undefined && weatherData?.wind !== null) ? weatherData.wind : existing.weatherWind,
          weatherRain: (weatherData?.rain !== undefined && weatherData?.rain !== null) ? weatherData.rain : existing.weatherRain,
          soilTemp: (weatherData?.soilTemp !== undefined && weatherData?.soilTemp !== null) ? weatherData.soilTemp : existing.soilTemp,
          soilMoisture: (weatherData?.soilMoisture !== undefined && weatherData?.soilMoisture !== null) ? weatherData.soilMoisture : existing.soilMoisture,
          cumulativeRainSinceApp: (weatherData?.cumulativeRainSinceApp !== undefined && weatherData?.cumulativeRainSinceApp !== null) ? weatherData.cumulativeRainSinceApp : existing.cumulativeRainSinceApp,
          gddSinceApp: (weatherData?.gddSinceApp !== undefined && weatherData?.gddSinceApp !== null) ? weatherData.gddSinceApp : existing.gddSinceApp,
          agronomicWeatherImpact: weatherData?.agronomicImpact || existing.agronomicWeatherImpact,
          rainfastnessRisk: weatherData?.rainfastnessRisk || existing.rainfastnessRisk,
          rainInFirst6hMm: (weatherData?.rainInFirst6hMm !== undefined && weatherData?.rainInFirst6hMm !== null) ? weatherData.rainInFirst6hMm : existing.rainInFirst6hMm,
          rainInFirst24hMm: (weatherData?.rainInFirst24hMm !== undefined && weatherData?.rainInFirst24hMm !== null) ? weatherData.rainInFirst24hMm : existing.rainInFirst24hMm,
          washoffWarning: weatherData?.washoffWarning || existing.washoffWarning,
          dailyRainTimeline: weatherData?.dailyRainTimeline || existing.dailyRainTimeline,
          recentRainMm: (weatherData?.recentRainMm !== undefined && weatherData?.recentRainMm !== null) ? weatherData.recentRainMm : existing.recentRainMm,
          regrowthDriver: weatherData?.regrowthDriver || existing.regrowthDriver,
          regrowthPatternNote: weatherData?.regrowthPatternNote || existing.regrowthPatternNote,
        };
        mergedObs.weedCover = primaryObsField === 'weedCover'
          ? (mergedPrimaryValue !== null ? Number(mergedPrimaryValue.toFixed(2)) : null)
          : (existing.weedCover ?? null);

        if (aiData.metrics && typeof aiData.metrics === 'object') {
          Object.entries(aiData.metrics).forEach(([k, v]) => {
            if (v === null || v === undefined || v === '') return;
            const num = parseFloat(v);
            if (!isNaN(num)) {
              const oldVal = parseFloat(existing[k]);
              mergedObs[k] = !isNaN(oldVal) ? Number((((oldVal * count) + num) / (count + 1)).toFixed(2)) : num;
            } else if (typeof v === 'string') {
              mergedObs[k] = v;
            }
          });
        }

        if (newObs.notes || existing.notes) mergedObs.notes = deduplicateText(existing.notes, newObs.notes);
        if (newObs.aiEfficacyAssessment || existing.aiEfficacyAssessment) mergedObs.aiEfficacyAssessment = deduplicateText(existing.aiEfficacyAssessment, newObs.aiEfficacyAssessment);

        if (photoUrl) {
          const urls = existing.photoUrl ? existing.photoUrl.split(',').map(u => u.trim()).filter(Boolean) : [];
          if (!urls.includes(photoUrl)) urls.push(photoUrl);
          mergedObs.photoUrl = urls.join(', ');
        }

        const mergedWeedDetails = [...(existing.weedDetails || [])];
        normalizedWeeds.forEach(newW => {
          const matchIdx = mergedWeedDetails.findIndex(w =>
            getNormalizedTargetName(w.species || w.name).toLowerCase() === getNormalizedTargetName(newW.species || newW.name).toLowerCase()
          );
          if (matchIdx >= 0) {
            const oldW = mergedWeedDetails[matchIdx];
            const oldConf = oldW.confidence !== undefined && oldW.confidence !== null ? parseFloat(oldW.confidence) : null;
            const newConf = newW.confidence !== undefined && newW.confidence !== null ? parseFloat(newW.confidence) : null;
            const mergedConf = (oldConf !== null && newConf !== null)
              ? Math.round(((oldConf * count) + newConf) / (count + 1))
              : (newConf !== null ? newConf : oldConf);
            const oldDetCount = oldW.detectedCount !== undefined ? parseInt(oldW.detectedCount, 10) : (isDetectedVal(oldW.cover || 0, oldW.status) ? count : 0);
            const mergedDetCount = oldDetCount + (isDetectedVal(newW.cover, newW.status) ? 1 : 0);
            mergedWeedDetails[matchIdx] = {
              ...oldW,
              species: getNormalizedTargetName(oldW.species || oldW.name),
              status: newW.status === 'N/A' || oldW.status === 'N/A' ? 'N/A' : (newW.status || oldW.status),
              cover: newW.status === 'N/A' || oldW.status === 'N/A' ? 0 : Number((((parseFloat(oldW.cover || 0) * count) + newW.cover) / (count + 1)).toFixed(2)),
              confidence: newW.status === 'N/A' || oldW.status === 'N/A' ? null : mergedConf,
              detectedCount: mergedDetCount,
              incidence: parseFloat((mergedDetCount / (count + 1) * 100).toFixed(1)),
              notes: deduplicateText(oldW.notes, newW.notes),
            };
          } else {
            const det = isDetectedVal(newW.cover, newW.status) ? 1 : 0;
            mergedWeedDetails.push({
              ...newW,
              species: getNormalizedTargetName(newW.species || newW.name),
              detectedCount: det,
              incidence: parseFloat((det / (count + 1) * 100).toFixed(1)),
            });
          }
        });
        mergedObs.weedDetails = mergedWeedDetails;
        efficacyData[existingIdx] = mergedObs;
      }
    }
  } else {
    newObs.sampleCount = 1;
    efficacyData.push(newObs);
  }

  efficacyData.sort((a, b) => a.daa - b.daa);

  const resultRating = computeTrialResultRating(
    efficacyData,
    trial?.IsControl === true || trial?.IsControl === 'true',
    trialCat,
    trial,
    allTrials
  );
  const targetsString = normalizedWeeds.length > 0 ? normalizedWeeds.map(w => w.species).join(', ') : 'None detected';

  return {
    efficacyData,
    newObs,
    isInvalidImage,
    skippedInvalidMerge,
    resultRating,
    targetsString,
  };
}

export default { normalizeObservation, buildAiObservationPayload, getPrimaryValue, createObservationFromForm, buildAndMergeAiObservation };
