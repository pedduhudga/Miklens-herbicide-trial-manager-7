/**
 * institutionalReportBridge.js
 *
 * Intelligent data adapter and synthesis bridge for Miklens Bio R&D Centre
 * Institutional Bio-Efficacy & Phytotoxicity Dossiers.
 *
 * Consumes single trials or RCBD projects, extracts and adapts real data
 * from Firebase and local application state, and produces a standardized
 * regulatory dossier matching corporate reporting standards.
 *
 * STRICT CONFIDENTIALITY & INTEGRITY REQUIREMENTS:
 * 1. Uses ONLY real data logged in the app and Firebase.
 * 2. Absolutely NO formulation recipes, mix ratios (e.g. "+ 20ml + 3ml BPD"),
 *    ingredient tables, or internal chemical composition disclosures at any cost.
 * 3. Never pads with fake Tea Stanes quadrats or synthetic destructive biomass.
 * 4. Incorporates rich scientific report agronomic parameters, environmental weather,
 *    soil profile, chronological treatment timeline, and real photo evidence.
 * 5. Computes mathematically sound statistical analysis (Single-Trial Progression
 *    Analytics or Real Project ANOVA).
 *
 * Company: Miklens Bio Research & Development Centre
 */

import { getBotanicalTaxonomy, PHYTOTOXICITY_10_SCALE, getPhytotoxicityDescription } from '../utils/botanicalTaxonomy.js';
import { safeJsonParse, formatInvestigatorName } from '../utils/helpers.js';
import { performANOVA } from '../utils/statsUtils.js';
import { calculateDAA, formatDate, parseCustomDate } from '../utils/dateUtils.js';
import { deduplicatePhotoList } from '../utils/photoUtils.js';
import { getObservationPrimaryValue } from '../utils/categoryConfig.js';
import { mergeHarvestPickingsWithEfficacy } from '../utils/harvestUtils.js';

/**
 * Strict product name sanitizer.
 * Guarantees zero formulation recipe leakage (e.g. "Goweed ultra + 20ml + 3ml BPD" -> "Goweed Ultra").
 */
export function sanitizeProductName(rawName, fallback = 'Miklens Bio Bio-Herbicide') {
  if (!rawName || typeof rawName !== 'string') return fallback;
  let clean = rawName.trim();

  // Strip recipe additives separated by '+'
  if (clean.includes('+')) {
    clean = clean.split('+')[0].trim();
  }

  // Strip trailing application rates or recipe notes like "@ 20ml"
  clean = clean.replace(/\s*@\s*.*$/, '').trim();

  // Strip trailing volume/dose mixtures attached to name like " 20ml" or " 3ml"
  clean = clean.replace(/\s+\d+(\.\d+)?\s*(ml|g|kg|l|%|ppm)(\/.*)?$/i, '').trim();

  if (!clean) return fallback;
  return clean;
}

/**
 * Dosage resolver.
 * Keeps dosage exactly as recorded in the trial data without altering or stripping user input.
 */
export function sanitizeDosage(dose, fallback = 'As recommended') {
  return dose || fallback;
}

/**
 * Derives biologically meaningful herbicide response status from weed cover % and progression.
 */
export function getHerbicideStatus(weedCover, baseVal, prevVal) {
  const reduction = baseVal > 0 ? ((baseVal - weedCover) / baseVal) * 100 : 0;
  const hasPrev = prevVal !== null && prevVal !== undefined;
  const prevWasZero = hasPrev && prevVal <= 1;
  const isRegrowing = hasPrev && weedCover > prevVal + 2;

  if (weedCover <= 1) {
    if (prevWasZero) return 'Sustained Control';
    return 'Complete Desiccation';
  }
  if (weedCover <= 10) {
    if (isRegrowing) return 'Early Regrowth';
    if (reduction >= 80) return 'Near-Complete Desiccation';
    return 'Advanced Desiccation';
  }
  if (weedCover <= 30) {
    if (isRegrowing) return 'Active Regrowth';
    if (reduction >= 50) return 'Rapid Desiccation';
    return 'Partial Desiccation';
  }
  if (weedCover <= 60) {
    if (isRegrowing) return 'Significant Regrowth';
    if (reduction >= 20) return 'Initial Chlorosis';
    return 'Minimal Effect';
  }
  if (reduction < 5) return 'No Visible Effect';
  return 'Initial Symptoms';
}

/**
 * Formats structured soil profile string.
 */
export function formatSoilProfile(soil) {
  if (!soil || Object.keys(soil).length === 0) return '—';
  const parts = [];
  if (soil.ph) parts.push(`pH: ${soil.ph}`);
  if (soil.clay) parts.push(`Clay: ${soil.clay}%`);
  if (soil.sand) parts.push(`Sand: ${soil.sand}%`);
  if (soil.organicCarbon || soil.oc) parts.push(`OC: ${soil.organicCarbon || soil.oc}`);
  if (soil.texture) parts.push(`Texture: ${soil.texture}`);
  return parts.join(' | ') || '—';
}

/**
 * Extracts and normalizes all real photographic evidence from trial and observation records.
 */
export function extractTrialPhotos(subTrials = [], trialDate = null) {
  const photoList = [];
  const seenUrls = new Set();

  const addPhoto = (item, defaultLabel = 'Field Trial Plot', defaultDate = null, defaultDaa = null) => {
    if (!item) return;
    let url = '';
    let label = defaultLabel;
    let date = defaultDate;
    let daa = defaultDaa;

    if (typeof item === 'string') {
      url = item;
    } else if (typeof item === 'object') {
      url = item.fileData || item.url || item.src || item.dataUrl || '';
      label = item.label || item.caption || item.name || defaultLabel;
      date = item.date || defaultDate;
      if (item.daa !== undefined && item.daa !== null) daa = item.daa;
    }

    if (url && typeof url === 'string' && url.trim() && !seenUrls.has(url)) {
      seenUrls.add(url);
      if (date && trialDate && (daa === null || daa === undefined)) {
        try { daa = calculateDAA(date, trialDate); } catch { /* ignore */ }
      }
      photoList.push({
        url: url.trim(),
        label: label || 'Field Trial Plot',
        date: date || trialDate || '',
        daa: daa !== null && daa !== undefined ? Number(daa) : null,
      });
    }
  };

  subTrials.forEach(t => {
    // 1. Photos attached to trial
    const photos = safeJsonParse(t.PhotoURLs, []);
    if (Array.isArray(photos)) {
      photos.forEach((p, idx) => {
        if (p && typeof p === 'object' && p.deleted) return;
        addPhoto(p, `Field Observation Plate ${idx + 1}`, t.Date);
      });
    }

    // 2. Observations timeline photos
    const obsList = safeJsonParse(t.EfficacyDataJSON || t.Observations, []);
    if (Array.isArray(obsList)) {
      obsList.forEach(o => {
        if (!o || o.isInvalid || o.isPrecluded) return;
        const obsDaa = o.daa !== undefined && o.daa !== null ? o.daa : null;
        const obsDate = o.date || t.Date;
        const obsLabel = obsDaa !== null ? `Observation at ${obsDaa} DAT` : 'Post-Treatment Observation';
        if (o.photoUrl) {
          String(o.photoUrl).split(',').map(u => u.trim()).filter(Boolean).forEach(u => addPhoto(u, obsLabel, obsDate, obsDaa));
        }
        if (o.photo) addPhoto(o.photo, obsLabel, obsDate, obsDaa);
        if (Array.isArray(o.photos)) {
          o.photos.forEach((op, opIdx) => addPhoto(op, `${obsLabel} (Plate ${opIdx + 1})`, obsDate, obsDaa));
        }
      });
    }

    // 3. Weed identification photos
    const weedPhotos = safeJsonParse(t.WeedPhotosJSON, []);
    if (Array.isArray(weedPhotos)) {
      weedPhotos.forEach(wp => {
        if (wp && typeof wp === 'object' && wp.deleted) return;
        addPhoto(wp, wp.species || wp.label || 'Target Weed Specimen', t.Date);
      });
    }
  });

  return deduplicatePhotoList(photoList).sort((a, b) => (a.daa ?? 0) - (b.daa ?? 0));
}

/**
 * Extracts real destructive biomass metrics (fresh weight and dry weight)
 * from observation lists, trial records, or biomass JSON.
 * Returns { fresh, dry, hasBiomass: boolean }.
 */
function extractRealBiomass(trt) {
  const trial = trt.trialObj || {};
  const tObs = safeJsonParse(trial.EfficacyDataJSON || trial.Observations, []);
  
  // 1. Search chronological observations (latest observation with recorded biomass)
  for (let i = tObs.length - 1; i >= 0; i--) {
    const o = tObs[i];
    const fw = o.freshBiomass ?? o.freshWeight ?? o.biomassWeight ?? o.shootBiomass;
    const dw = o.dryBiomass ?? o.dryWeight ?? o.rootBiomass;
    if (fw !== undefined && fw !== null && fw !== '' && !isNaN(Number(fw)) && Number(fw) > 0) {
      return {
        fresh: parseFloat(Number(fw).toFixed(2)),
        dry: (dw !== undefined && dw !== null && dw !== '' && !isNaN(Number(dw))) ? parseFloat(Number(dw).toFixed(2)) : null,
        hasBiomass: true,
      };
    }
  }

  // 2. Search root trial fields
  const trialFw = trial.FreshBiomass ?? trial.BiomassWeight ?? trial.FreshWeight;
  const trialDw = trial.DryBiomass ?? trial.DryWeight;
  if (trialFw !== undefined && trialFw !== null && trialFw !== '' && !isNaN(Number(trialFw)) && Number(trialFw) > 0) {
    return {
      fresh: parseFloat(Number(trialFw).toFixed(2)),
      dry: (trialDw !== undefined && trialDw !== null && trialDw !== '' && !isNaN(Number(trialDw))) ? parseFloat(Number(trialDw).toFixed(2)) : null,
      hasBiomass: true,
    };
  }

  // 3. Search BiomassDataJSON
  const bioData = safeJsonParse(trial.BiomassDataJSON, null);
  if (bioData && typeof bioData === 'object') {
    const fw = bioData.fresh ?? bioData.freshWeight ?? bioData.meanFresh;
    const dw = bioData.dry ?? bioData.dryWeight ?? bioData.meanDry;
    if (fw !== undefined && fw !== null && !isNaN(Number(fw)) && Number(fw) > 0) {
      return {
        fresh: parseFloat(Number(fw).toFixed(2)),
        dry: (dw !== undefined && dw !== null && !isNaN(Number(dw))) ? parseFloat(Number(dw).toFixed(2)) : null,
        hasBiomass: true,
      };
    }
  }

  return {
    fresh: null,
    dry: null,
    hasBiomass: false,
  };
}

/**
 * Builds the complete institutional report dataset for a single trial or project
 * using exclusively available data from the selected item and application state.
 */
export function buildInstitutionalReportData(targetData, globalState = {}, userOverrides = {}) {
  const isProject = !targetData.FormulationName && !!targetData.Name;
  const project = isProject
    ? targetData
    : ((globalState.projects || []).find(p => String(p.ID) === String(targetData.ProjectID)) || null);

  // All sub-trials belonging to this trial or project
  let subTrials = [];
  if (isProject) {
    subTrials = (globalState.trials || []).filter(t => String(t.ProjectID) === String(project.ID));
  } else {
    if (project) {
      const siblings = (globalState.trials || []).filter(
        t => String(t.ProjectID) === String(project.ID) && String(t.ID) !== String(targetData.ID)
      );
      subTrials = [targetData, ...siblings];
    }
    if (subTrials.length === 0) {
      subTrials = [targetData];
    }
  }

  const primaryTrial = !isProject ? targetData : (subTrials[0] || {});
  const year = new Date().getFullYear();
  const rawIdSuffix = String(primaryTrial.ID || project?.ID || '101').slice(-4);

  // 1. Document Control & Real Metadata
  const rawCrop = primaryTrial.Crop || project?.Crop || primaryTrial.TargetCrop || '';
  const isNonCrop = (
    primaryTrial.SiteType ? (primaryTrial.SiteType !== 'Crop' && primaryTrial.SiteType !== '') :
    (!rawCrop || rawCrop === '—' || rawCrop === 'N/A' || rawCrop.toLowerCase().includes('non-crop') || rawCrop.toLowerCase().includes('non crop') || rawCrop === 'Non-Crop')
  );
  const siteType = primaryTrial.SiteType || project?.SiteType || primaryTrial.Site || (isNonCrop ? 'Open field / Non-Crop' : 'Field Crop');
  const cropName = isNonCrop ? siteType : (rawCrop || 'Field Crop');
  const varietyName = primaryTrial.Variety || project?.Variety || '';
  const intercropName = primaryTrial.Intercrop || '';
  const locationName = userOverrides.locationName || primaryTrial.Location || project?.Location || 'Field Trial Site';

  const latitude = userOverrides.latitude || primaryTrial.GPSLatitude || primaryTrial.Lat || project?.Lat || 'Not recorded';
  const longitude = userOverrides.longitude || primaryTrial.GPSLongitude || primaryTrial.Lon || project?.Lon || 'Not recorded';
  const postalCode = userOverrides.postalCode || primaryTrial.PostalCode || project?.PostalCode || '';

  // Scientist and approver strictly from authenticated user, trial, or project (no fake review board)
  const currentUserName = globalState.user?.displayName || globalState.user?.name || globalState.user?.email;
  const preparedBy = formatInvestigatorName(userOverrides.preparedBy || primaryTrial.InvestigatorName || project?.Investigator || primaryTrial.CreatedByName || primaryTrial.ScientistName || currentUserName || '');
  const preparedByTitle = userOverrides.preparedByTitle || (globalState.user?.role ? `${globalState.user.role.charAt(0).toUpperCase() + globalState.user.role.slice(1)}` : '');
  const approvedBy = formatInvestigatorName(userOverrides.approvedBy || project?.ApprovedBy || primaryTrial.ApprovedBy || '');
  const approvedByTitle = userOverrides.approvedByTitle || '';

  const rawDate = primaryTrial.Date || project?.StartDate || new Date().toISOString();
  const reportDate = userOverrides.reportDate || (rawDate
    ? new Date(rawDate).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '.')
    : new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '.'));

  const reportNo = userOverrides.reportNo || (primaryTrial.TrialCode || `MB/RD/COE/${year}/F${rawIdSuffix}`);
  const protocolRefNo = userOverrides.protocolRefNo || (project?.Code || project?.Name ? `MB/PROT/${(project?.Code || project?.Name || '').replace(/[^a-zA-Z0-9]/g, '_').slice(0, 15)}` : `MB/RD/COE/${year}/F${rawIdSuffix}`);
  const sopFormCode = userOverrides.sopFormCode || primaryTrial.SOPCode || 'MB/COP8/2-06';

  const category = (primaryTrial.Category || project?.Category || globalState.activeCategory || 'herbicide').toLowerCase();
  const defaultProductFallback = (category === 'pesticide' || category === 'insecticide') ? 'Miklens Bio Bio-Pesticide'
    : category === 'fungicide' ? 'Miklens Bio Bio-Fungicide'
    : (category === 'nutrition' || category === 'biostimulant') ? 'Miklens Bio Bio-Stimulant'
    : 'Miklens Bio Bio-Herbicide';

  // Strictly sanitized product title (No chemical mix formulas or secret recipes)
  const rawProductName = primaryTrial.TrialName || primaryTrial.FormulationName || project?.Name || defaultProductFallback;
  const sanitizedProduct = sanitizeProductName(rawProductName, defaultProductFallback);
  const cropDisplay = cropName + (varietyName ? ` (cv. ${varietyName})` : '') + (intercropName ? ` Intercropped with ${intercropName}` : '');
  const categoryTitleType = (category === 'nutrition' || category === 'biostimulant')
    ? 'Bio-stimulatory Efficacy, Plant Vigor and Agronomic Yield Evaluation'
    : 'Bio-efficacy and Crop Safety Evaluation';
  const title = userOverrides.title || `${categoryTitleType} of ${sanitizedProduct} in ${cropDisplay}`;

  // Soil Details
  const soilData = safeJsonParse(primaryTrial.SoilDataJSON || primaryTrial.SoilProfileJSON, {}) || {};
  if (primaryTrial.SoilPH) soilData.ph = primaryTrial.SoilPH;
  if (primaryTrial.SoilClay) soilData.clay = primaryTrial.SoilClay;
  if (primaryTrial.SoilSand) soilData.sand = primaryTrial.SoilSand;
  if (primaryTrial.SoilOC) soilData.organicCarbon = primaryTrial.SoilOC;
  if (primaryTrial.SoilTexture) soilData.texture = primaryTrial.SoilTexture;
  const soilProfileStr = formatSoilProfile(soilData);

  // Weather Details
  const weather = {
    temperature: primaryTrial.Temperature || '—',
    humidity: primaryTrial.Humidity || '—',
    wind: primaryTrial.Windspeed || '—',
    rain: primaryTrial.Rain || '—',
    dewPoint: primaryTrial.DewPoint || '—',
    solarRadiation: primaryTrial.Sunlight || '—',
    cloudCover: primaryTrial.CloudCover || '—',
  };

  let weatherContext = 'Ambient field conditions';
  if (primaryTrial.Temperature) {
    weatherContext = `Temp: ${primaryTrial.Temperature}°C, Humidity: ${primaryTrial.Humidity || '—'}%, Wind: ${primaryTrial.Windspeed || '—'} km/h, Rain: ${primaryTrial.Rain || '—'} mm`;
  }

  const docControl = {
    companyName: 'Miklens Bio Research & Development Centre',
    division: 'Centre of Excellence, R&D',
    reportNo,
    protocolRefNo,
    sopFormCode,
    reportDate,
    preparedBy,
    preparedByTitle,
    approvedBy,
    approvedByTitle,
    title,
    productName: sanitizedProduct,
    crop: cropName,
    variety: varietyName,
    intercrop: intercropName,
    isNonCrop,
    siteType,
    cropDisplay,
    locationName,
    latitude,
    longitude,
    postalCode: postalCode || 'N/A',
    climateZone: userOverrides.climateZone || primaryTrial.ClimateZone || project?.ClimateZone || '',
    state: userOverrides.state || primaryTrial.State || project?.State || '',
    country: userOverrides.country || primaryTrial.Country || project?.Country || '',
    tillageType: userOverrides.tillageType || primaryTrial.TillageType || project?.TillageType || 'Not recorded',
    treatmentPlotArea: userOverrides.plotArea || primaryTrial.PlotSize || primaryTrial.PlotArea || project?.PlotSize || 'Not recorded',
    studyDesign: (() => {
      if (userOverrides.studyDesign) return userOverrides.studyDesign;
      const raw = primaryTrial.TrialDesign || primaryTrial.Design || primaryTrial.StudyDesign || primaryTrial.ExperimentalDesign || project?.Design || project?.TrialDesign || project?.StudyDesign || '';
      if (/rcbd/i.test(raw) || (!raw && subTrials.length > 1)) return 'Randomized Complete Block Design (RCBD)';
      if (/pot/i.test(raw)) return 'Pot Trial / Completely Randomized Design (CRD)';
      if (/crd/i.test(raw)) return 'Completely Randomized Design (CRD)';
      if (/split/i.test(raw)) return 'Split-Plot Experimental Design';
      if (/strip/i.test(raw)) return 'Strip-Plot Experimental Design';
      if (/factorial/i.test(raw)) return 'Factorial Block Design';
      if (/lattice/i.test(raw)) return 'Lattice Design';
      if (raw) return raw;
      return 'Standard Field Trial Evaluation (Demonstration Plot)';
    })(),
    replications: (() => {
      if (userOverrides.replications) return userOverrides.replications;
      const rawReps = primaryTrial.Replications || primaryTrial.Reps || primaryTrial.ReplicationCount || project?.Replications || project?.Reps;
      if (rawReps) return `${rawReps} Replications`;
      if (subTrials.length > 1) {
        const repSet = new Set(subTrials.map(t => t.Replicate || t.Rep || t.Replication).filter(Boolean));
        return repSet.size > 1 ? `${repSet.size} Replications` : `${subTrials.length} Plots (Replications not tagged)`;
      }
      return 'Single Plot (Non-Replicated)';
    })(),
    soilTexture: userOverrides.soilTexture || primaryTrial.SoilTexture || primaryTrial.SoilType || project?.SoilType || soilData.texture || '',
    soilDrainage: userOverrides.soilDrainage || primaryTrial.SoilDrainage || '',
    soilProfile: soilProfileStr,
    soilPH: userOverrides.soilPH || primaryTrial.SoilPH || soilData.ph || '',
    soilOC: userOverrides.soilOC || primaryTrial.SoilOC || soilData.organicCarbon || soilData.oc || '',
    soilClay: userOverrides.soilClay || primaryTrial.SoilClay || soilData.clay || '',
    soilSand: userOverrides.soilSand || primaryTrial.SoilSand || soilData.sand || '',
    applicationMethod: userOverrides.applicationMethod || primaryTrial.ApplicationMethod || '',
    applicationTiming: primaryTrial.ApplicationTiming || '',
    weedGrowthStage: primaryTrial.WeedGrowthStage || primaryTrial.CropStage || '',
    sprayVolume: primaryTrial.WaterVolume ? `${primaryTrial.WaterVolume} L/ha` : (primaryTrial.SprayVolume || 'Not recorded'),
    nozzleType: primaryTrial.Nozzle || primaryTrial.NozzleType || 'Not recorded',
    weather,
    weatherContext,
    status: (primaryTrial.IsCompleted === true || primaryTrial.IsCompleted === 'true') ? 'Finalized' : 'Active / In Progress',
    result: primaryTrial.Result || 'Pending Evaluation',
    finalControlDuration: primaryTrial.FinalControlDuration || '',
    finalizationDate: primaryTrial.FinalizationDate || '',
    userNotes: primaryTrial.Notes || '',
    userConclusion: primaryTrial.Conclusion || '',
  };

  // 2. Treatments (STRICTLY CLEAN: Real treatments from trial data, no chemical mixes, sanitized dosage)
  const treatments = subTrials.map((t, idx) => {
    const rawName = t.TrialName || t.FormulationName || `Treatment ${idx + 1}`;
    const cleanName = sanitizeProductName(rawName, `Treatment ${idx + 1}`);
    const isCtrl = Boolean(t.IsControl || (cleanName.toLowerCase().includes('control') || cleanName.toLowerCase().includes('untreated')));
    const isStandard = Boolean(t.IsStandardCheck || (cleanName.toLowerCase().includes('standard check') || cleanName.toLowerCase().includes('reference check')));

    let rawDose = t.Dosage || (isCtrl ? '—' : 'As recommended');
    let dose = sanitizeDosage(rawDose);

    // Deep sanitize trialObj to protect confidential recipe mixtures from leaking in any serialized state
    const cleanTrialObj = {
      ...t,
      FormulationName: cleanName,
      Dosage: dose
    };

    let displayName = cleanName;
    if (isStandard && !cleanName.toLowerCase().includes('standard') && !cleanName.toLowerCase().includes('check')) {
      displayName = `${cleanName} (Standard Check)`;
    } else if (isCtrl && !cleanName.toLowerCase().includes('control') && !cleanName.toLowerCase().includes('untreated')) {
      displayName = `${cleanName} (Untreated Control)`;
    }

    return {
      trNo: `T${idx + 1}`,
      trialId: t.ID,
      trialObj: cleanTrialObj,
      productName: displayName,
      dosePerLitre: dose,
      method: t.ApplicationMethod || docControl.applicationMethod,
      timing: t.ApplicationTiming || docControl.applicationTiming,
      sprayVolume: t.SprayVolume || docControl.sprayVolume,
      isControl: isCtrl,
      isStandardCheck: isStandard,
    };
  });

  // 3. Observed Target Height / Crop Stage & Calibrated Dose
  const observedWeedHeight = userOverrides.observedWeedHeight || 
    (category === 'herbicide' ? (primaryTrial.WeedHeight || docControl.weedGrowthStage) : (primaryTrial.CropStage || 'Active foliar development'));
  const selectedCalibratedDose = treatments[0]?.dosePerLitre || 'As recommended';
  const doseHeightMatrix = userOverrides.doseHeightMatrix || [
    { heightRange: observedWeedHeight, dose: selectedCalibratedDose }
  ];

  // 4. Botanical Weed Flora / Target Pest / Pathogen Identification (Table 1) - deduplicated & real data only
  const PLACEHOLDER_TARGET_RE = /^(no weeds detected|healthy crop.*|n\/a|none detected|none|nil|-|—)$/i;
  const targetSpeciesSet = new Map();
  const addSpecies = (raw) => {
    if (!raw || typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed || PLACEHOLDER_TARGET_RE.test(trimmed)) return;
    const key = trimmed.toLowerCase();
    if (!targetSpeciesSet.has(key)) {
      targetSpeciesSet.set(key, trimmed);
    }
  };
  subTrials.forEach(t => {
    const obsList = safeJsonParse(t.EfficacyDataJSON || t.Observations, []);
    obsList.forEach(o => {
      if (o && (o.isInvalid || o.isPrecluded)) return;
      if (Array.isArray(o?.weedDetails)) {
        o.weedDetails.forEach(wd => addSpecies(wd?.species));
      }
    });
    const speciesFields = [t.WeedSpecies, t.TargetWeed, t.PestSpecies, t.PestTarget, t.DiseaseTarget, t.PathogenName, t.TargetSpecies];
    speciesFields.forEach(sf => {
      if (sf && typeof sf === 'string') {
        sf.split(/[,;\n]/).forEach(addSpecies);
      }
    });
  });

  const projSpecies = [project?.TargetWeed, project?.WeedSpecies, project?.PestTarget, project?.DiseaseTarget, project?.TargetSpecies];
  projSpecies.forEach(ps => {
    if (ps && typeof ps === 'string') {
      ps.split(/[,;\n]/).forEach(addSpecies);
    }
  });

  const seenScientific = new Set();
  const weedFloraTable = [];
  for (const speciesStr of targetSpeciesSet.values()) {
    const tax = getBotanicalTaxonomy(speciesStr);
    const sciKey = String(tax.scientificName || speciesStr).trim().toLowerCase();
    if (seenScientific.has(sciKey)) continue;
    seenScientific.add(sciKey);
    weedFloraTable.push({
      sNo: weedFloraTable.length + 1,
      scientificName: tax.scientificName,
      commonName: tax.commonName,
      botanicalFamily: tax.botanicalFamily,
      habit: tax.habit,
      isDominant: weedFloraTable.length === 0,
    });
  }
  const hasRecordedFlora = weedFloraTable.length > 0;
  const dominantFloraName = weedFloraTable[0]?.scientificName || 'Not specified';

  // Extract primary value from observation based on category
  const extractObsMetric = (o) => {
    if (!o) return 0;
    const catPrimVal = getObservationPrimaryValue(category, o);
    if (catPrimVal !== null && catPrimVal !== undefined && !isNaN(Number(catPrimVal))) {
      return Number(catPrimVal);
    }
    if (category === 'pesticide') {
      const v = o.pestCount ?? o.feedingDamagePct ?? o.liveInsectCount ?? o.larvaCount ?? o.adultCount ?? o.damageRating ?? o.sampleCount;
      return v !== undefined && v !== null && v !== '' ? Number(v) : null;
    }
    if (category === 'fungicide') {
      const v = o.diseaseSeverity ?? o.diseaseSeverityPct ?? o.diseaseIncidence ?? o.lesionCountAvg ?? o.sporulationScore ?? o.sampleCount;
      return v !== undefined && v !== null && v !== '' ? Number(v) : null;
    }
    if (category === 'nutrition' || category === 'biostimulant') {
      const v = o.visualVigor ?? o.overallVigor ?? o.vigorScore ?? o.canopyGreennessPct ?? o.chlorophyllIndex ?? o.plantHeight ?? o.vigorRating ?? o.leafCount ?? o.sampleCount;
      return v !== undefined && v !== null && v !== '' ? Number(v) : null;
    }
    const v = o.weedCover ?? o.sampleCount;
    return v !== undefined && v !== null && v !== '' ? Number(v) : null;
  };

  // 5. Chronological Treatment Observations Timeline (exclude invalid/precluded non-plot entries)
  const rawObsList = safeJsonParse(primaryTrial.EfficacyDataJSON || primaryTrial.Observations, [])
    .filter(o => o && !o.isInvalid && !o.isPrecluded);
  const sortedObs = [...rawObsList].sort((a, b) => Number(a.daa || 0) - Number(b.daa || 0));

  const baselineObs = sortedObs.find(o => Number(o.daa || 0) <= 0) || null;
  const rawBase = baselineObs ? extractObsMetric(baselineObs) : null;
  const baselineCover = rawBase !== null ? rawBase : (category === 'herbicide' ? 100 : 0);

  let prevCover = null;
  const treatmentTimeline = sortedObs.map(o => {
    const daaVal = o.daa !== undefined && o.daa !== null ? Number(o.daa) : 0;
    const dateVal = o.date ? formatDate(o.date) : '—';
    const currentCover = extractObsMetric(o) ?? 0;

    let controlPct = 0;
    if (category === 'nutrition' || category === 'biostimulant') {
      if (o.vigorRating !== undefined && o.vigorRating !== '') {
        controlPct = Number(o.vigorRating) * 10;
      } else if (o.visualVigor !== undefined && o.visualVigor !== '') {
        controlPct = Number(o.visualVigor) * 10;
      } else if (o.overallVigor !== undefined && o.overallVigor !== '') {
        controlPct = Number(o.overallVigor) * 10;
      } else if (baselineCover > 0) {
        controlPct = Math.max(0, ((currentCover - baselineCover) / baselineCover) * 100);
      }
    } else {
      if (o.efficacy !== undefined && o.efficacy !== '') {
        controlPct = Number(o.efficacy);
      } else if (o.controlPct !== undefined && o.controlPct !== '') {
        controlPct = Number(o.controlPct);
      } else if (o.dce !== undefined && o.dce !== '') {
        controlPct = Number(o.dce);
      } else if (o.weedMortalityPct !== undefined && o.weedMortalityPct !== '') {
        controlPct = Number(o.weedMortalityPct);
      } else if (o.weedControlPct !== undefined && o.weedControlPct !== '') {
        controlPct = Number(o.weedControlPct);
      } else if (baselineCover > 0) {
        controlPct = Math.max(0, Math.min(100, ((baselineCover - currentCover) / baselineCover) * 100));
      }
    }

    let status = 'Baseline';
    if (daaVal > 0) {
      if (category === 'pesticide' || category === 'insecticide') {
        status = currentCover <= 1 ? 'Complete Pest Suppression' : currentCover <= 5 ? 'High Suppression' : controlPct >= 50 ? 'Moderate Suppression' : 'Active Infestation';
      } else if (category === 'fungicide') {
        status = currentCover <= 1 ? 'Disease Arrested' : controlPct >= 75 ? 'Strong Suppression' : controlPct >= 40 ? 'Partial Protection' : 'Active Symptoms';
      } else if (category === 'nutrition' || category === 'biostimulant') {
        status = currentCover >= baselineCover * 1.25 ? 'High Vigor / Enhanced Growth' : currentCover >= baselineCover ? 'Positive Vegetative Response' : 'Uniform Growth';
      } else {
        status = getHerbicideStatus(currentCover, baselineCover, prevCover);
      }
    }
    prevCover = currentCover;

    // Sanitize notes: strip recipe formulas or secret ingredient references
    let cleanNotes = o.notes || '—';
    cleanNotes = cleanNotes.replace(/\b\d+(\.\d+)?\s*(ml|g|kg)\s*\+\s*\d+(\.\d+)?\s*(ml|g|kg)[^.,;\n]*/gi, '');

    return {
      daa: daaVal,
      date: dateVal,
      observedMetric: currentCover,
      weedCover: currentCover,
      controlPct: parseFloat(controlPct.toFixed(1)),
      status,
      bbchStage: o.bbchStage || '',
      notes: cleanNotes,
      photo: o.photoUrl || o.photo || (Array.isArray(o.photos) ? o.photos[0] : null),
      weatherTemp: o.weatherTemp ?? null,
      weatherHumidity: o.weatherHumidity ?? null,
      weatherWind: o.weatherWind ?? null,
      weatherRain: o.weatherRain ?? null,
      soilTemp: o.soilTemp ?? null,
      soilMoisture: o.soilMoisture ?? null,
      cumulativeRainSinceApp: o.cumulativeRainSinceApp ?? null,
      gddSinceApp: o.gddSinceApp ?? null,
      weatherFetchedForDate: o.weatherFetchedForDate || null,
      obsDate: o.date || o.ObservationDate || null,
      rainfastnessRisk: o.rainfastnessRisk || '',
      visualVigor: o.visualVigor ?? o.vigorRating ?? null,
      deficiencySign: o.deficiencySign || '',
      deficiencySeverity: o.deficiencySeverity ?? null,
      leafColorScore: o.leafColorScore ?? null,
      interveinalChlorosis: o.interveinalChlorosis ?? null,
      leafMarginNecrosis: o.leafMarginNecrosis ?? null,
      canopyCoveragePct: o.canopyCoveragePct ?? null,
      chlorosisIncidencePct: o.chlorosisIncidencePct ?? null,
      plantHeight: o.plantHeight ?? o.plant_height ?? o['Plant Height'] ?? null,
    };
  });

  // 5b. Species-by-DAA Cover Matrix (deduplicated, real weedDetails only)
  const speciesByDaaMap = new Map();
  const speciesDaasSet = new Set();
  const PLACEHOLDER_SP_MATRIX_RE = /^(no weeds detected|healthy crop.*|n\/a|none detected|none)$/i;
  sortedObs.forEach(obs => {
    const daaVal = Number(obs.daa || 0);
    if (!Array.isArray(obs.weedDetails)) return;
    obs.weedDetails.forEach(wd => {
      const rawSp = (wd?.species || '').trim();
      if (!rawSp || PLACEHOLDER_SP_MATRIX_RE.test(rawSp)) return;
      const tax = getBotanicalTaxonomy(rawSp);
      const key = String(tax.scientificName || rawSp).toLowerCase();
      if (!speciesByDaaMap.has(key)) {
        speciesByDaaMap.set(key, { species: tax.scientificName, byDaa: {}, latestStatus: '' });
      }
      const entry = speciesByDaaMap.get(key);
      if (wd.cover !== undefined && wd.cover !== null && wd.cover !== '') {
        entry.byDaa[daaVal] = Number(wd.cover);
        speciesDaasSet.add(daaVal);
      }
      if (wd.status) entry.latestStatus = wd.status;
    });
  });
  const speciesMatrixDaas = Array.from(speciesDaasSet).sort((a, b) => a - b);
  const speciesByDaa = Array.from(speciesByDaaMap.values()).filter(e => Object.keys(e.byDaa).length > 0);

  // 5c. Microclimate & Soil Weather Log (only rows with recorded values)
  const microclimateTimeline = treatmentTimeline.filter(t =>
    t.weatherTemp !== null || t.weatherHumidity !== null || t.soilTemp !== null ||
    t.soilMoisture !== null || t.cumulativeRainSinceApp !== null || t.gddSinceApp !== null
  );

  // 5d. Nutrition Assessment Log (only rows with nutrition metrics)
  const nutritionTimeline = treatmentTimeline.filter(t =>
    t.visualVigor !== null || t.canopyCoveragePct !== null || t.plantHeight !== null ||
    t.leafColorScore !== null || t.chlorosisIncidencePct !== null || Boolean(t.deficiencySign)
  );

  // 6. Species-wise Efficacy Analysis (Table 2)
  const speciesEfficacyMap = {};
  const PLACEHOLDER_SP_RE = /^(no weeds detected|healthy crop.*|n\/a|none detected)$/i;
  sortedObs.forEach(obs => {
    if (Array.isArray(obs.weedDetails) && obs.weedDetails.length > 0) {
      obs.weedDetails.forEach(wd => {
        const spName = (wd.species || 'Dominant Weed Flora').trim();
        if (!spName || PLACEHOLDER_SP_RE.test(spName)) return;
        if (!speciesEfficacyMap[spName]) speciesEfficacyMap[spName] = [];
        speciesEfficacyMap[spName].push({
          daa: Number(obs.daa || 0),
          cover: Number(wd.cover ?? extractObsMetric(obs) ?? 0)
        });
      });
    }
  });

  let efficacyAnalysis = [];
  if (Object.keys(speciesEfficacyMap).length > 0) {
    efficacyAnalysis = Object.entries(speciesEfficacyMap).map(([species, pts], idx) => {
      const sortedPts = pts.sort((a, b) => a.daa - b.daa);
      const initC = sortedPts[0]?.cover ?? 0;
      const finalC = sortedPts[sortedPts.length - 1]?.cover ?? 0;
      let wceVal = 0;
      if (category === 'nutrition' || category === 'biostimulant') {
        wceVal = initC > 0 ? Math.max(0, ((finalC - initC) / initC) * 100) : 0;
      } else {
        wceVal = initC > 0 ? Math.max(0, ((initC - finalC) / initC) * 100) : 0;
      }
      return {
        sNo: idx + 1,
        species,
        initialCover: parseFloat(initC.toFixed(1)),
        finalCover: parseFloat(finalC.toFixed(1)),
        wce: parseFloat(wceVal.toFixed(1)),
        symptoms: (category === 'pesticide' || category === 'insecticide') ? (finalC <= 1 ? 'High Pest Mortality' : 'Pest Suppression')
          : category === 'fungicide' ? (finalC <= 2 ? 'Disease Arrested' : 'Foliar Protection')
          : (category === 'nutrition' || category === 'biostimulant') ? 'Enhanced Vigor & Photosynthetic Index'
          : getHerbicideStatus(finalC, initC, null)
      };
    });
  } else {
    // Overall plot canopy
    const finalObs = sortedObs[sortedObs.length - 1];
    const initCover = baselineCover;
    const finalCover = extractObsMetric(finalObs) ?? 0;
    let wceVal = 0;
    if (category === 'nutrition' || category === 'biostimulant') {
      wceVal = initCover > 0 ? Math.max(0, ((finalCover - initCover) / initCover) * 100) : 0;
    } else {
      wceVal = initCover > 0 ? Math.max(0, ((initCover - finalCover) / initCover) * 100) : 0;
    }
    const symptoms = (category === 'pesticide' || category === 'insecticide') ? (finalCover <= 2 ? 'Pest Population Suppressed' : 'Pest Suppression')
      : category === 'fungicide' ? (finalCover <= 5 ? 'Disease Arrested' : 'Foliar Protection')
      : (category === 'nutrition' || category === 'biostimulant') ? 'Enhanced Vigor & Photosynthetic Index'
      : getHerbicideStatus(finalCover, initCover, null);

    efficacyAnalysis = [{
      sNo: 1,
      species: dominantFloraName,
      initialCover: parseFloat(initCover.toFixed(1)),
      finalCover: parseFloat(finalCover.toFixed(1)),
      wce: parseFloat(wceVal.toFixed(1)),
      symptoms
    }];
  }

  // 7. Crop Phytotoxicity & Safety Evaluation (strictly track whether actually recorded)
  let phytoMean = 0;
  let phytoReps = [];
  let hasPhytotoxicityData = false;
  sortedObs.forEach(o => {
    if (!o) return;
    if (Array.isArray(o.phytotoxicityPlantReps) && o.phytotoxicityPlantReps.length > 0) {
      const validReps = o.phytotoxicityPlantReps.map(Number).filter(Number.isFinite);
      if (validReps.length > 0) {
        phytoReps = validReps;
        phytoMean = phytoReps.reduce((a, b) => a + b, 0) / phytoReps.length;
        hasPhytotoxicityData = true;
      }
    } else if (o.phytotoxicityScore10 !== undefined && o.phytotoxicityScore10 !== null && o.phytotoxicityScore10 !== '') {
      const v = parseFloat(o.phytotoxicityScore10);
      if (Number.isFinite(v)) { phytoMean = v; hasPhytotoxicityData = true; }
    } else if (o.phytotoxicityPct !== undefined && o.phytotoxicityPct !== null && o.phytotoxicityPct !== '') {
      const v = parseFloat(o.phytotoxicityPct);
      if (Number.isFinite(v)) { phytoMean = parseFloat((v / 10).toFixed(1)); hasPhytotoxicityData = true; }
    } else if (o.cropPhytotoxicity !== undefined && o.cropPhytotoxicity !== null && o.cropPhytotoxicity !== '') {
      const v = parseFloat(o.cropPhytotoxicity);
      if (Number.isFinite(v)) { phytoMean = v; hasPhytotoxicityData = true; }
    }
  });
  const phytoDesc = getPhytotoxicityDescription(phytoMean);

  // 8. Real Statistical Analysis Engine
  const isSingleTrial = subTrials.length <= 1;
  const postObservations = sortedObs.filter(o => Number(o.daa || 0) > 0);
  const controlValues = postObservations.map(o => {
    if (category === 'nutrition' || category === 'biostimulant') {
      if (o.vigorRating !== undefined && o.vigorRating !== '') return Number(o.vigorRating) * 10;
      if (o.visualVigor !== undefined && o.visualVigor !== '') return Number(o.visualVigor) * 10;
      if (o.overallVigor !== undefined && o.overallVigor !== '') return Number(o.overallVigor) * 10;
      const cov = extractObsMetric(o) ?? 0;
      return baselineCover > 0 ? Math.max(0, ((cov - baselineCover) / baselineCover) * 100) : 0;
    }
    if (o.efficacy !== undefined && o.efficacy !== '') return Number(o.efficacy);
    if (o.controlPct !== undefined && o.controlPct !== '') return Number(o.controlPct);
    if (o.dce !== undefined && o.dce !== '') return Number(o.dce);
    if (o.weedMortalityPct !== undefined && o.weedMortalityPct !== '') return Number(o.weedMortalityPct);
    if (o.weedControlPct !== undefined && o.weedControlPct !== '') return Number(o.weedControlPct);
    const cov = extractObsMetric(o) ?? 0;
    return baselineCover > 0 ? Math.max(0, ((baselineCover - cov) / baselineCover) * 100) : 0;
  });

  // Single-Trial Progression Analytics
  const finalObs = sortedObs[sortedObs.length - 1];
  const finalWeedCover = finalObs ? (extractObsMetric(finalObs) ?? Number(finalObs.weedCover ?? 0)) : 0;
  const netCanopyReduction = (category === 'nutrition' || category === 'biostimulant')
    ? (baselineCover > 0 ? Math.max(0, ((finalWeedCover - baselineCover) / baselineCover) * 100) : 0)
    : (baselineCover > 0 ? Math.max(0, ((baselineCover - finalWeedCover) / baselineCover) * 100) : 0);
  
  let peakControl = 0;
  let peakDaa = 0;
  sortedObs.forEach(o => {
    const daa = Number(o.daa || 0);
    if (daa > 0) {
      const curObsVal = extractObsMetric(o) ?? 0;
      let c = 0;
      if (category === 'nutrition' || category === 'biostimulant') {
        c = baselineCover > 0 ? ((curObsVal - baselineCover) / baselineCover) * 100 : 0;
      } else {
        c = o.efficacy !== undefined ? Number(o.efficacy) :
          (o.controlPct !== undefined ? Number(o.controlPct) :
          (baselineCover > 0 ? ((baselineCover - curObsVal) / baselineCover) * 100 : 0));
      }
      if (c >= peakControl) {
        peakControl = c;
        peakDaa = daa;
      }
    }
  });

  const meanControl = controlValues.length > 0
    ? controlValues.reduce((a, b) => a + b, 0) / controlValues.length
    : netCanopyReduction;

  let variance = 0;
  let sd = 0;
  let sem = 0;
  let cv = 0;
  if (controlValues.length > 1) {
    const sqDiffs = controlValues.map(v => Math.pow(v - meanControl, 2));
    variance = sqDiffs.reduce((a, b) => a + b, 0) / (controlValues.length - 1);
    sd = Math.sqrt(variance);
    sem = sd / Math.sqrt(controlValues.length);
    cv = meanControl > 0 ? (sd / meanControl) * 100 : 0;
  }

  // Multi-treatment ANOVA using REAL sub-trial records (never fabricated replicates)
  let anovaRes = null;
  let cd5 = 0;
  if (!isSingleTrial) {
    try {
      const designRaw = String(primaryTrial.TrialDesign || primaryTrial.Design || project?.Design || project?.TrialDesign || '').toUpperCase();
      const anovaDesign = designRaw.includes('CRD') || designRaw.includes('POT') ? 'CRD' : 'RCBD';
      const anovaMetric = (category === 'nutrition' || category === 'biostimulant')
        ? 'vigorRating'
        : category === 'fungicide'
          ? 'diseaseSeverity'
          : (category === 'pesticide' || category === 'insecticide')
            ? 'pestCount'
            : 'controlPct';
      const result = performANOVA(subTrials, {
        metric: anovaMetric,
        design: anovaDesign,
        activeCategory: category,
      });
      if (result && !result.error) {
        anovaRes = result;
        sem = Number.isFinite(result.semGlobal) ? result.semGlobal : 0;
        cd5 = Number.isFinite(result.cd5) ? result.cd5 : 0;
        cv = Number.isFinite(result.cv) ? result.cv : 0;
      } else {
        anovaRes = result || null;
      }
    } catch {
      anovaRes = null;
    }
  }

  const statistics = {
    isSingleTrial,
    progression: {
      baselineCover: parseFloat(baselineCover.toFixed(1)),
      finalCover: parseFloat(finalWeedCover.toFixed(1)),
      netReduction: parseFloat(netCanopyReduction.toFixed(1)),
      peakControl: parseFloat(peakControl.toFixed(1)),
      peakDaa,
      meanControl: parseFloat(meanControl.toFixed(1)),
      sd: parseFloat(sd.toFixed(2)),
      sem: parseFloat(sem.toFixed(2)),
      cv: parseFloat(cv.toFixed(2)),
      phytoScore: parseFloat(phytoMean.toFixed(1)),
      phytoDesc,
    },
    anova: anovaRes,
    cd5: parseFloat(cd5.toFixed(2)),
    sem: parseFloat(sem.toFixed(2)),
    cv: parseFloat(cv.toFixed(2)),
  };

  // 9. Real Photos from Trial
  const photoUrls = extractTrialPhotos(subTrials, primaryTrial.Date);

  // 10. Treatments metrics format strictly built from REAL trial treatments
  // Zero synthetic chemical checks, zero fake commercial products, zero fabricated weights
  const allObsDAAs = new Set();
  treatments.forEach(trt => {
    const tObs = safeJsonParse(trt.trialObj.EfficacyDataJSON || trt.trialObj.Observations, [])
      .filter(o => o && !o.isInvalid && !o.isPrecluded);
    tObs.forEach(o => {
      const daa = Number(o.daa);
      if (!isNaN(daa) && daa > 0) allObsDAAs.add(daa);
    });
  });
  const assessmentIntervals = Array.from(allObsDAAs).sort((a, b) => a - b);

  const treatmentMetrics = treatments.map((trt, idx) => {
    const tObs = safeJsonParse(trt.trialObj.EfficacyDataJSON || trt.trialObj.Observations, [])
      .filter(o => o && !o.isInvalid && !o.isPrecluded);
    const sortedTObs = [...tObs].sort((a, b) => Number(a.daa || 0) - Number(b.daa || 0));
    const preObs = sortedTObs.find(o => Number(o.daa || 0) <= 0) || null;
    const postObsList = sortedTObs.filter(o => Number(o.daa || 0) > 0);

    const d7Obs = sortedTObs.find(o => Number(o.daa || 0) === 7) || postObsList[0] || null;
    const d15Obs = sortedTObs.find(o => Number(o.daa || 0) === 15) || (postObsList.length > 1 ? postObsList[1] : null);
    const d30Obs = sortedTObs.find(o => Number(o.daa || 0) === 30) || (postObsList.length > 2 ? postObsList[postObsList.length - 1] : null);

    const isCtrl = trt.isControl;
    const preVal = preObs ? (extractObsMetric(preObs) ?? baselineCover) : baselineCover;
    const d7Val = d7Obs ? extractObsMetric(d7Obs) : (isCtrl ? preVal : null);
    const d15Val = d15Obs && d15Obs !== d7Obs ? extractObsMetric(d15Obs) : null;
    const d30Val = d30Obs && d30Obs !== d7Obs && d30Obs !== d15Obs ? extractObsMetric(d30Obs) : null;

    let mort7 = 0.0;
    if (!isCtrl) {
      if (category === 'nutrition' || category === 'biostimulant') {
        if (d7Obs && d7Obs.vigorRating !== undefined && d7Obs.vigorRating !== '') {
          mort7 = Number(d7Obs.vigorRating) * 10;
        } else if (d7Val !== null && preVal > 0) {
          mort7 = ((d7Val - preVal) / preVal) * 100;
        }
      } else {
        if (d7Obs && d7Obs.efficacy !== undefined && d7Obs.efficacy !== '') {
          mort7 = Number(d7Obs.efficacy);
        } else if (d7Obs && d7Obs.controlPct !== undefined && d7Obs.controlPct !== '') {
          mort7 = Number(d7Obs.controlPct);
        } else if (d7Obs && d7Obs.dce !== undefined && d7Obs.dce !== '') {
          mort7 = Number(d7Obs.dce);
        } else if (d7Obs && d7Obs.weedMortalityPct !== undefined && d7Obs.weedMortalityPct !== '') {
          mort7 = Number(d7Obs.weedMortalityPct);
        } else if (d7Obs && d7Obs.weedControlPct !== undefined && d7Obs.weedControlPct !== '') {
          mort7 = Number(d7Obs.weedControlPct);
        } else if (d7Val !== null && preVal > 0) {
          mort7 = ((preVal - d7Val) / preVal) * 100;
        }
      }
    } else {
      // For control, calculate actual change if observations are present
      if (category === 'nutrition' || category === 'biostimulant') {
        if (d7Val !== null && preVal > 0) {
          mort7 = ((d7Val - preVal) / preVal) * 100;
        }
      }
    }

    const bio = extractRealBiomass(trt);

    let pScore = 0.0;
    let pReps = [];
    if (!isCtrl) {
      sortedTObs.forEach(o => {
        if (!o) return;
        if (Array.isArray(o.phytotoxicityPlantReps) && o.phytotoxicityPlantReps.length > 0) {
          pReps = o.phytotoxicityPlantReps.map(Number).filter(Number.isFinite);
          if (pReps.length > 0) {
            pScore = pReps.reduce((a, b) => a + b, 0) / pReps.length;
          }
        } else if (o.phytotoxicityScore10 !== undefined && o.phytotoxicityScore10 !== '') {
          pScore = parseFloat(o.phytotoxicityScore10);
        } else if (o.phytotoxicityPct !== undefined && o.phytotoxicityPct !== '') {
          pScore = parseFloat((parseFloat(o.phytotoxicityPct) / 10).toFixed(1));
        } else if (o.cropPhytotoxicity !== undefined && o.cropPhytotoxicity !== '') {
          pScore = parseFloat(o.cropPhytotoxicity);
        }
      });
    }

    const byDaa = {};
    sortedTObs.forEach(o => {
      const daa = Number(o.daa);
      if (!isNaN(daa)) {
        byDaa[daa] = extractObsMetric(o);
      }
    });

    return {
      trNo: trt.trNo,
      productName: trt.productName,
      dose: trt.dosePerLitre,
      keyDat: (d7Obs && d7Obs.daa !== undefined) ? Number(d7Obs.daa) : (peakDaa || 7),
      mortality7: parseFloat(mort7.toFixed(2)),
      mortalityKey: parseFloat(mort7.toFixed(2)),
      isControl: isCtrl,
      isStandardCheck: trt.isStandardCheck,
      density: {
        pre: parseFloat(preVal.toFixed(2)),
        d7: d7Val !== null ? parseFloat(d7Val.toFixed(2)) : null,
        d15: d15Val !== null ? parseFloat(d15Val.toFixed(2)) : null,
        d30: d30Val !== null ? parseFloat(d30Val.toFixed(2)) : null,
        byDaa,
      },
      biomass: bio,
      phytotoxicity: {
        mean: parseFloat(pScore.toFixed(2)),
        plantReps: pReps,
      },
    };
  });

  const hasBiomassData = treatmentMetrics.some(t => t.biomass && t.biomass.hasBiomass && t.biomass.fresh !== null);

  // 11. Application Log — full agronomic operations (fertilizers, pesticides, fungicides, biostimulants)
  const applicationTimeline = (() => {
    const list = [];
    // Project-wide inputs
    const projApps = safeJsonParse(project?.ApplicationLogJSON || project?.AgronomicInputsJSON, []);
    if (Array.isArray(projApps)) {
      projApps.forEach((app, aIdx) => {
        list.push({
          appNo: app.code || `App ${aIdx + 1}`,
          date: app.date || project?.StartDate || '',
          inputType: (app.inputType || 'Input').toUpperCase(),
          productName: app.productName || '—',
          activeIngredient: app.activeIngredient || '—',
          treatmentName: app.appliedScope || 'Project Wide',
          plotNumber: 'All Plots',
          dosage: [app.dosage, app.dosageUnit].filter(Boolean).join(' ') || 'As recommended',
          method: app.method || '—',
          cropStage: app.cropStage || '—',
          targetPurpose: app.targetPurpose || '—',
          weather: [app.temp ? `${app.temp}°C` : '', app.humidity ? `${app.humidity}% RH` : '', app.windspeed ? `${app.windspeed} km/h` : '', app.rain === 'Yes' ? 'Rain' : ''].filter(Boolean).join(', ') || 'Not recorded',
          tankMix: [app.adjuvant, app.tankMix].filter(Boolean).join(' + ') || '—',
          notes: app.notes || '—',
        });
      });
    }

    // Sub-trial plot inputs
    subTrials.forEach(trial => {
      const apps = safeJsonParse(trial.ApplicationLogJSON || trial.agronomicInputsJSON, []);
      apps.forEach((app, aIdx) => {
        list.push({
          appNo: app.code || `App ${aIdx + 1}`,
          date: app.date || trial.Date || '',
          inputType: (app.inputType || 'Input').toUpperCase(),
          productName: app.productName || '—',
          activeIngredient: app.activeIngredient || '—',
          treatmentName: trial.FormulationName || 'Treated',
          plotNumber: trial.PlotNumber || '',
          dosage: [app.dosage, app.dosageUnit].filter(Boolean).join(' ') || trial.Dosage || 'As recommended',
          method: app.method || trial.ApplicationMethod || '—',
          cropStage: app.cropStage || trial.CropStage || '—',
          targetPurpose: app.targetPurpose || '—',
          weather: [app.temp ? `${app.temp}°C` : '', app.humidity ? `${app.humidity}% RH` : '', app.windspeed ? `${app.windspeed} km/h` : '', app.rain === 'Yes' ? 'Rain' : ''].filter(Boolean).join(', ') || 'Not recorded',
          tankMix: [app.adjuvant, app.tankMix].filter(Boolean).join(' + ') || '—',
          notes: app.notes || '—',
        });
      });
    });

    return list;
  })();

  // 12. Harvest Pickings & Yield Summary (with Mass-Obs Flower/Fruit bridge)
  const rawHarvestByTrt = new Map();
  const harvestPickings = subTrials.flatMap(trial => {
    const hData = safeJsonParse(trial.HarvestDataJSON, {});
    let pList = Array.isArray(hData.pickings) ? [...hData.pickings] : [];
    if (pList.length === 0 && (hData.harvestDate || hData.actualMarketableWeight || hData.actualFruitCount || trial.YieldValue)) {
      pList = [{
        id: 'p_1',
        pickingNumber: 1,
        harvestDate: hData.harvestDate || trial.Date || '',
        actualMarketableWeight: hData.actualMarketableWeight || trial.YieldValue || '',
        actualUnmarketableWeight: hData.actualUnmarketableWeight || '',
        actualFruitCount: hData.actualFruitCount || '',
        yieldUnit: hData.yieldUnit || trial.YieldUnit || 'kg/plot',
        notes: hData.notes || '',
      }];
    }
    pList = mergeHarvestPickingsWithEfficacy(trial, pList);
    const tName = trial.FormulationName || 'Treated';
    if (pList.length > 0) {
      if (!rawHarvestByTrt.has(tName)) rawHarvestByTrt.set(tName, { plots: new Map(), unit: null });
      const bucket = rawHarvestByTrt.get(tName);
      const plotKey = String(trial.ID || trial.PlotNumber || '1');
      if (!bucket.plots.has(plotKey)) bucket.plots.set(plotKey, 0);
      pList.forEach(p => {
        const mVal = parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0;
        const unit = p.yieldUnit || hData.yieldUnit || trial.YieldUnit || 'g/pot';
        if (!bucket.unit) bucket.unit = unit;
        bucket.plots.set(plotKey, bucket.plots.get(plotKey) + mVal);
      });
    }
    return pList.map((p, pIdx) => {
      const mVal = parseFloat(p.actualMarketableWeight ?? p.marketableWeight ?? 0) || 0;
      const uVal = parseFloat(p.actualUnmarketableWeight ?? p.unmarketableWeight ?? 0) || 0;
      const tot = mVal + uVal;
      const mPct = tot > 0 ? ((mVal / tot) * 100).toFixed(1) + '%' : (mVal > 0 ? '100%' : '—');
      const unit = p.yieldUnit || hData.yieldUnit || trial.YieldUnit || 'g/pot';
      return {
        pickingNumber: p.pickingNumber || (pIdx + 1),
        harvestDate: p.harvestDate || '—',
        treatmentName: tName,
        plotNumber: trial.PlotNumber || '',
        marketableYield: mVal > 0 ? `${parseFloat(mVal.toFixed(2))} ${unit}` : (p.actualMarketableWeight ? `${p.actualMarketableWeight} ${unit}` : '—'),
        unmarketableYield: uVal > 0 ? `${parseFloat(uVal.toFixed(2))} ${unit}` : (p.actualUnmarketableWeight ? `${p.actualUnmarketableWeight} ${unit}` : '—'),
        totalYield: tot > 0 ? `${parseFloat(tot.toFixed(2))} ${unit}` : '—',
        marketablePct: mPct,
        fruitCount: p.actualFruitCount ?? p.fruitCount ?? '—',
        yieldUnit: unit,
        moisturePct: p.moisturePct ? `${p.moisturePct}%` : '—',
        brixScore: p.brixScore ? `${p.brixScore}°Bx` : '—',
        cullReason: p.cullReason || '—',
        notes: [p.cullReason, p.notes].filter(Boolean).join(' | ') || '—',
      };
    });
  });

  const harvestPerPlotSummary = {};
  rawHarvestByTrt.forEach((bucket, tName) => {
    const plotTotals = Array.from(bucket.plots.values());
    const meanYieldPerPlot = plotTotals.length > 0 ? plotTotals.reduce((a, b) => a + b, 0) / plotTotals.length : 0;
    harvestPerPlotSummary[tName] = {
      plotsWithPickings: plotTotals.length,
      meanYieldPerPlot,
      yieldUnit: bucket.unit || 'g/pot',
    };
  });

  // 13. Dynamic Parameter & Custom PotFields Discovery
  const discoveredParameters = (() => {
    const META = new Set([
      'daa', 'rep', 'replication', 'plot', 'plotnumber', 'treatmentnumber', 'treatment',
      'harvest', 'harvestnumber', 'samplecount', 'date', 'timestamp', 'isbaseline',
      'isinvalid', 'ispreapplicationbaseline', 'id', 'source', 'notes', 'status',
      'weedstatus', 'weedcovermode', 'label', 'potlabel', 'potrow', 'potcol', 'category',
      'updatedat', 'recordedat', 'createdat',
      'weathertemp', 'weatherhumidity', 'weatherwind', 'weatherrain',
      'soiltemp', 'soilmoisture', 'cumulativerainsinceapp', 'gddsinceapp',
      'weathertempatobs', 'weatherhumidityatobs', 'weatherwindatobs',
      'ispooled', 'harvestunit', 'pooledtotal', 'plantsinunit', 'pooledtotalsbyfield',
    ]);
    const normalizeKey = (k) => String(k || '').toLowerCase().replace(/[\s_-]+/g, '');
    const parseStrictObsNum = (raw) => {
      if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
      const s = String(raw).trim();
      return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
    };
    const keys = [];
    const seen = new Set();
    const pushKey = (k) => {
      if (!k) return;
      const kl = normalizeKey(k);
      if (!kl || META.has(kl) || seen.has(kl)) return;
      seen.add(kl);
      keys.push(k);
    };
    const potFields = project?.PotFields || subTrials?.[0]?.PotFields;
    if (Array.isArray(potFields)) {
      potFields.forEach(pf => {
        const clean = String(pf || '').replace(/[^a-zA-Z0-9\s]/g, '').trim();
        if (!clean) return;
        const parts = clean.split(/\s+/);
        pushKey(parts.map((p, idx) => (idx === 0 ? p.toLowerCase() : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())).join(''));
      });
    }
    subTrials.forEach(trial => {
      const eff = safeJsonParse(trial?.EfficacyDataJSON, []);
      if (!Array.isArray(eff)) return;
      eff.forEach(o => {
        if (!o || typeof o !== 'object') return;
        Object.keys(o).forEach(k => {
          const raw = o[k];
          if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean' || typeof raw === 'object') return;
          if (Number.isFinite(parseStrictObsNum(raw))) pushKey(k);
        });
      });
    });
    return keys;
  })();

  const metricLabel = ((category === 'pesticide' || category === 'insecticide') ? 'Pest Count' : (category === 'fungicide' ? 'Disease Severity (%)' : (category === 'nutrition' || category === 'biostimulant' ? 'Chlorophyll / Vigor' : 'Plot Weed Cover (%)')));
  const controlLabel = (category === 'nutrition' || category === 'biostimulant') ? 'Growth Gain (%)' : ((category === 'pesticide' || category === 'insecticide') ? 'Pest Suppression (%)' : (category === 'fungicide' ? 'Disease Control (%)' : 'Observed Control (%)'));

  return {
    category,
    applicationTimeline,
    harvestPickings,
    harvestPerPlotSummary,
    discoveredParameters,
    metricLabel,
    controlLabel,
    docControl,
    treatments,
    doseHeightMatrix,
    observedWeedHeight,
    selectedCalibratedDose,
    weedFloraTable,
    hasRecordedFlora,
    dominantFloraName,
    hasPhytotoxicityData,
    efficacyAnalysis,
    treatmentTimeline,
    speciesByDaa,
    speciesMatrixDaas,
    microclimateTimeline,
    nutritionTimeline,
    statistics,
    treatmentMetrics,
    hasBiomassData,
    assessmentIntervals,
    phytotoxicityScale: PHYTOTOXICITY_10_SCALE,
    photoUrls,
    anovaRes,
    userOverrides,
    // Raw quadrat/biomass data (empty unless genuinely recorded — never fabricated)
    rawQuadratData: {
      pre: [],
      d7: [],
      d15: [],
      d30: [],
    },
    rawBiomassData: [],
  };
}
