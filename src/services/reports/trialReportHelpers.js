import { formatPhotoDate, formatDateTime, calculateDAA, parseCustomDate } from '../../utils/dateUtils.js';
import { getCategoryConfig, getPrimaryObservationField, getObservationPrimaryValue } from '../../utils/categoryConfig.js';
import { getBackupProjects, parseNonDeletedJson as safeJsonParse, filterValidObservations } from '../reportDataBuilder.js';
import { toastService } from '../toastService.js';
import { loadReportImageAsDataUrl } from '../../utils/photoUtils.js';
import safeStorage from '../../utils/safeStorage.js';
import { drawPageNumberFooter } from '../pdfPrimitives.js';
import { normalizeCropName } from './reportStatsHelpers.js';

export const TEAL    = [13, 148, 136];
export const DARK    = [44, 62, 80];
export const AMBER50 = [255, 251, 235];

// ── REPORT CONFIG UTILS ───────────────────────────────────────────────────────
export function getReportConfig(trial) {
  const cat = trial?.Category || 'herbicide';
  const config = getCategoryConfig(cat);
  const proj = getProjectForTrial(trial);
  
  // Custom colors for reports based on category configuration
  let primaryColor = TEAL;
  if (cat === 'fungicide') primaryColor = [79, 70, 229]; // Indigo
  else if (cat === 'pesticide') primaryColor = [220, 38, 38]; // Red
  else if (cat === 'nutrition') primaryColor = [217, 119, 6]; // Amber/Orange
  else if (cat === 'biostimulant') primaryColor = [13, 148, 136]; // Teal
  
  const isStandardTrial = !trial?.Replication || trial.Replication === 'N/A' || trial.Replication === '';
  const targetLabel = config.targetLabel || 'Weed Species';
  const targetValue = trial ? (trial[config.targetField] || trial.WeedSpecies || trial.DiseaseTarget || trial.PestTarget || trial.NutrientType || trial.BiostimulantType || proj?.[config.targetField] || proj?.NutrientType || 'N/A') : 'N/A';
  
  let primaryMetricLabel = config.primaryMetric?.label || 'Weed Control Efficiency';
  let primaryMetricKey = config.primaryMetric?.key || 'WCE';
  if (isStandardTrial) {
    if (cat === 'herbicide') {
      primaryMetricLabel = 'Observed Control';
      primaryMetricKey = 'Observed Control';
    } else if (cat === 'fungicide') {
      primaryMetricLabel = 'Observed Disease Suppression';
      primaryMetricKey = 'Observed Disease Suppression';
    } else if (cat === 'pesticide') {
      primaryMetricLabel = 'Observed Pest Suppression';
      primaryMetricKey = 'Observed Pest Suppression';
    } else if (cat === 'nutrition' || cat === 'biostimulant') {
      primaryMetricLabel = 'Observed Crop Vigor';
      primaryMetricKey = 'Observed Crop Vigor';
    }
  }
  
  const primaryMetricUnit = config.primaryMetric?.unit || '%';
  const primaryField = getPrimaryObservationField(cat);
  
  const primaryObsFieldObj = config.observationFields?.find(f => f.key === primaryField) || config.observationFields?.[0];
  const primaryObsLabel = primaryObsFieldObj?.label || 'Level';
  
  return {
    cat,
    config,
    primaryColor,
    targetLabel,
    targetValue,
    primaryMetricLabel,
    primaryMetricKey,
    primaryMetricUnit,
    primaryField,
    primaryObsLabel,
  };
}

export function calculateStatus(categoryId, pVal, baseVal = 0, prevVal = null) {
  const isPositive = (categoryId === 'nutrition' || categoryId === 'biostimulant');
  const hasPrev = prevVal !== null && prevVal !== undefined;
  
  if (isPositive) {
    const isSPAD = baseVal > 15;
    if (isSPAD) {
      if (pVal > baseVal + 5) return hasPrev && pVal > prevVal ? 'Sustained Greening' : 'Greening Response';
      if (pVal >= baseVal) return 'Nutrient Sufficiency';
      return 'Nutrient Deficiency';
    }
    if (pVal >= 8) return hasPrev && prevVal >= 8 ? 'Peak Vigor (Sustained)' : 'Peak Vigor Reached';
    if (pVal >= 6) return 'Strong Vigor';
    if (pVal >= 4) return 'Moderate Growth';
    return 'Weak Growth';
  } else if (categoryId === 'pesticide') {
    const pctReduction = (baseVal > 0) ? ((baseVal - pVal) / baseVal) * 100 : 0;
    const isIncreasing = hasPrev && pVal > prevVal;
    if (pVal <= 0.1) return hasPrev && prevVal <= 0.1 ? 'Pest-Free (Sustained)' : 'Population Cleared';
    if (pctReduction >= 85) return 'High Suppression';
    if (isIncreasing) return 'Pest Resurgence';
    if (pctReduction >= 50) return 'Population Controlled';
    return 'Minimal Suppression';
  } else if (categoryId === 'fungicide') {
    const pctReduction = (baseVal > 0) ? ((baseVal - pVal) / baseVal) * 100 : 0;
    const isSpreading = hasPrev && pVal > prevVal;
    if (pVal <= 0.1) return hasPrev && prevVal <= 0.1 ? 'Disease-Free (Sustained)' : 'Disease Cleared';
    if (pctReduction >= 85) return 'Complete Inhibition';
    if (isSpreading) return 'Disease Progression';
    if (pctReduction >= 50) return 'Infection Controlled';
    return 'Initial Infection';
  } else {
    // Herbicide — biologically meaningful weed status terms
    return getHerbicideStatus(pVal, baseVal, prevVal);
  }
}

export function getHerbicideStatus(weedCover, baseVal, prevVal) {
  // weedCover = current weed cover %; baseVal = initial weed cover %; prevVal = previous observation weed cover %
  const reduction = baseVal > 0 ? ((baseVal - weedCover) / baseVal) * 100 : 0;
  const hasPrev = prevVal !== null && prevVal !== undefined;
  const prevWasZero = hasPrev && prevVal <= 1;
  const isRegrowing = hasPrev && weedCover > prevVal + 2;

  if (weedCover <= 1) {
    // ~0% weed cover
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

export function cleanReportText(text, targetDaa = null, isNonCrop = false) {
  if (!text || text === '—') return text;
  let clean = String(text);
  if (targetDaa !== null && Number(targetDaa) > 0) {
    // "at DAA 0", "on Day 0", etc.
    const rxPrepDaa = new RegExp('\\b(at|on|for|from|during)\\s+(daa|day)\\s*0\\b', 'gi');
    clean = clean.replace(rxPrepDaa, `$1 $2 ${targetDaa}`);
    // standalone "DAA 0" or "Day 0"
    clean = clean.replace(/\b(DAA|Day)\s*0\b/gi, `$1 ${targetDaa}`);
  }
  // Remove double periods
  clean = clean.replace(/\.{2,}/g, '.').replace(/\.\s+\./g, '.');

  if (isNonCrop) {
    clean = clean.replace(/\bcrop\s+injury\b/gi, 'weed injury');
    clean = clean.replace(/\bcrop\s+population\b/gi, 'weed population');
    clean = clean.replace(/\bcrop\s+vigor\b/gi, 'weed growth vigor');
    clean = clean.replace(/\b(the\s+)?crop\b/gi, 'the weed population');
  }
  return wrapScientificNames(clean);
}

export function getCleanNarrative(text, isNonCrop = false) {
  if (!text) return '';
  let clean = String(text);
  if (isNonCrop) {
    clean = clean.replace(/\bcrop\s+injury\b/gi, 'weed injury');
    clean = clean.replace(/\bcrop\s+population\b/gi, 'weed population');
    clean = clean.replace(/\bcrop\s+vigor\b/gi, 'weed growth vigor');
    clean = clean.replace(/\b(the\s+)?crop\b/gi, 'the weed population');
  }
  return wrapScientificNames(clean);
}

export function wrapScientificNames(text) {
  if (!text) return '';
  let wrapped = String(text);
  wrapped = wrapped.replace(/\*Dactyloctenium aegyptium\*/gi, 'Dactyloctenium aegyptium');
  wrapped = wrapped.replace(/\*Cynodon dactylon\*/gi, 'Cynodon dactylon');
  wrapped = wrapped.replace(/\*Poaceae spp\.\*/gi, 'Poaceae spp.');
  wrapped = wrapped.replace(/\*Poaceae\*/gi, 'Poaceae');
  
  wrapped = wrapped.replace(/Dactyloctenium aegyptium/gi, '*Dactyloctenium aegyptium*');
  wrapped = wrapped.replace(/Cynodon dactylon/gi, '*Cynodon dactylon*');
  wrapped = wrapped.replace(/Poaceae spp\./gi, '*Poaceae spp.*');
  wrapped = wrapped.replace(/Poaceae(?! spp\.)/gi, '*Poaceae*');
  return wrapped;
}

export function htmlItalicizeScientificNames(text) {
  if (!text) return '';
  let html = String(text);
  html = html.replace(/Dactyloctenium aegyptium/gi, '<em>Dactyloctenium aegyptium</em>');
  html = html.replace(/Cynodon dactylon/gi, '<em>Cynodon dactylon</em>');
  html = html.replace(/Poaceae spp\./gi, '<em>Poaceae spp.</em>');
  html = html.replace(/Poaceae(?! spp\.)/gi, '<em>Poaceae</em>');
  html = html.replace(/Cyperus rotundus/gi, '<em>Cyperus rotundus</em>');
  html = html.replace(/Echinochloa colona/gi, '<em>Echinochloa colona</em>');
  html = html.replace(/Digitaria sanguinalis/gi, '<em>Digitaria sanguinalis</em>');
  return html;
}

export const SCIENTIFIC_NAME_PATTERNS = [
  /Dactyloctenium\s+aegyptium/i,
  /Cynodon\s+dactylon/i,
  /Poaceae\s+spp/i,
  /Poaceae/i,
  /Cyperus\s+rotundus/i,
  /Echinochloa\s+colona/i,
  /Digitaria\s+sanguinalis/i,
  /Eleusine\s+indica/i,
  /Amaranthus\s+viridis/i,
  /Parthenium\s+hysterophorus/i,
];

export function containsScientificName(text) {
  if (!text) return false;
  const str = String(text);
  return SCIENTIFIC_NAME_PATTERNS.some(rx => rx.test(str));
}

export function italicCellHook(data) {
  if (data.section === 'body' && data.cell && containsScientificName(data.cell.raw)) {
    data.cell.styles.fontStyle = 'italic';
  }
}

export function getBackupTrials() {
  try {
    const backupRaw = safeStorage.getItem('backupState');
    if (backupRaw) {
      const state = JSON.parse(backupRaw);
      return state.trials || [];
    }
  } catch (e) {
    console.warn('Failed to parse backupState from localStorage', e);
  }
  return [];
}


export function getProjectForTrial(trial, options = {}) {
  if (!trial?.ProjectID) return null;
  const projects = options.projects || getBackupProjects();
  return projects.find(p => String(p.ID) === String(trial.ProjectID)) || null;
}

export function getAllTrialDataFields(trial, options = {}) {
  const proj = getProjectForTrial(trial, options);
  const repConfig = getReportConfig(trial);
  const categoryId = repConfig.cat;

  const isNonCrop = categoryId === 'herbicide' && (!trial.Crop || trial.Crop === '—' || trial.Crop === 'N/A' || trial.Crop.toLowerCase().includes('non-crop') || trial.Crop.toLowerCase().includes('non crop') || trial.Crop === 'Non-Crop');
  const cropLabel = isNonCrop ? 'Site Type' : 'Crop';
  const cropValue = isNonCrop
    ? (trial.SiteType || proj?.SiteType || trial.Site || 'Open field')
    : (normalizeCropName(trial.Crop || proj?.Crop || '') || '—');
  
  const data = {
    crop: cropValue,
    cropLabel: cropLabel,
    cropValue: cropValue,
    variety: trial.Variety || proj?.Variety || '—',
    previousCrop: trial.PreviousCrop || '—',
    irrigationMethod: trial.IrrigationMethod || '—',
    plantPopulation: trial.PlantPopulation ? `${trial.PlantPopulation} plants/ha` : '—',
    yieldValue: trial.YieldValue || trial.Yield || '—',
    applicationTiming: trial.ApplicationTiming || proj?.ApplicationTiming || '—',
    cropStage: trial.CropStage || trial.cropStage || trial.CropStageAtApplication || '—',
    bbchCode: trial.BBCHCode || trial.GrowthStageCode || '—',
    applicationMethod: trial.ApplicationMethod || trial.method || '—',
    sprayVolume: trial.SprayVolume || trial.sprayVol || proj?.SprayVolume || '—',
    nozzle: trial.Nozzle || '—',
    soil: safeJsonParse(trial.SoilDataJSON, null) || {},
  };

  // Add soil details from root trial if not nested
  if (trial.SoilPH) data.soil.ph = trial.SoilPH;
  if (trial.SoilClay) data.soil.clay = trial.SoilClay;
  if (trial.SoilSand) data.soil.sand = trial.SoilSand;
  if (trial.SoilOC) data.soil.organicCarbon = trial.SoilOC;
  if (trial.SoilTexture) data.soil.texture = trial.SoilTexture;
  
  // Format yield unit appropriately based on Category
  if (data.yieldValue !== '—') {
    const unit = trial.YieldUnit || trial.yieldUnit || (categoryId === 'herbicide' ? 't/ha' : 'kg/ha');
    if (!String(data.yieldValue).toLowerCase().includes('ha') && !String(data.yieldValue).toLowerCase().includes('kg') && !String(data.yieldValue).toLowerCase().includes('t')) {
      data.yieldValue = `${data.yieldValue} ${unit}`;
    }
  }
  
  return data;
}

export function formatSoilProfile(soil) {
  if (!soil || Object.keys(soil).length === 0) return '—';
  const parts = [];
  if (soil.ph) parts.push(`pH: ${soil.ph}`);
  if (soil.clay) parts.push(`Clay: ${soil.clay}%`);
  if (soil.sand) parts.push(`Sand: ${soil.sand}%`);
  if (soil.organicCarbon) parts.push(`OC: ${soil.organicCarbon}`);
  if (soil.texture) parts.push(`Texture: ${soil.texture}`);
  
  // NPK & extended fields
  if (soil.nitrogen) parts.push(`N: ${soil.nitrogen} ppm`);
  if (soil.phosphorus) parts.push(`P: ${soil.phosphorus} ppm`);
  if (soil.potassium) parts.push(`K: ${soil.potassium} ppm`);
  if (soil.cec) parts.push(`CEC: ${soil.cec} meq/100g`);
  if (soil.moisture) parts.push(`Moisture: ${soil.moisture}%`);
  
  return parts.join(' | ') || '—';
}

export function getTimelineData(efficacy, categoryId = 'herbicide', trial = null) {
  const config = getCategoryConfig(categoryId);
  const primaryField = getPrimaryObservationField(categoryId);
  const trialDate = trial?.Date || '';
  const isNonCrop = categoryId === 'herbicide' && (
    trial?.SiteType ? (trial.SiteType !== 'Crop' && trial.SiteType !== '') :
    (!trial?.Crop || trial.Crop === '—' || trial.Crop === 'N/A' || trial.Crop.toLowerCase().includes('non-crop') || trial.Crop.toLowerCase().includes('non crop') || trial.Crop === 'Non-Crop')
  );

  const getDaaVal = (o) => {
    if (o.daa !== undefined && o.daa !== null && o.daa !== '' && o.daa !== '—') {
      const parsed = Number(o.daa);
      if (!isNaN(parsed)) return parsed;
    }
    return calculateDAA(o.date, trialDate);
  };

  // Sort efficacy chronologically before processing
  const sortedEfficacy = [...efficacy].sort((a, b) => getDaaVal(a) - getDaaVal(b));

  // Find all observation fields that have at least one non-empty value in sortedEfficacy list
  // excluding primaryField and 'weedDetails' which are handled specially
  const activeFields = [];
  if (categoryId !== 'herbicide') {
    config.observationFields?.forEach(f => {
      if (f.key !== primaryField && f.key !== 'weedDetails') {
        const hasVal = sortedEfficacy.some(o => o[f.key] !== undefined && o[f.key] !== null && o[f.key] !== '');
        if (hasVal) {
          activeFields.push(f);
        }
      }
    });
  }

  // Build headers
  const headers = ['DAA'];
  const isVigor = (categoryId === 'nutrition' || categoryId === 'biostimulant');
  if (isVigor) {
    headers.push('Overall Crop Vigor (0–10)');
  } else if (categoryId === 'herbicide') {
    headers.push('Overall Plot Weed Cover (%)');
  } else if (categoryId === 'fungicide') {
    headers.push('Overall Disease Severity (%)');
  } else if (categoryId === 'pesticide') {
    headers.push('Overall Pest Density');
  } else {
    headers.push(`${config.primaryMetric?.label || 'Efficacy'} (${config.primaryMetric?.unit || '%'})`);
  }
  activeFields.forEach(f => {
    headers.push(f.label);
  });
  
  headers.push('Status');
  
  // Add weather columns if any row has weather data!
  const isHerbicideCat = categoryId === 'herbicide';
  const hasWeather = sortedEfficacy.some(o => o.weatherTemp || o.relative_humidity_2m || o.weatherHumidity || o.weatherWind || o.weatherRain || (isHerbicideCat && (o.cumulativeRainSinceApp != null || o.rainfastnessRisk || o.regrowthDriver)));
  if (hasWeather) {
    headers.push('Temp (°C)', 'Humidity (%)', 'Wind (km/h)', 'Rain (mm)');
    if (isHerbicideCat) {
      headers.push('Cumul. Rain (mm)', 'Rainfastness / Regrowth');
    }
  }
  
  headers.push('Notes');

  // Find base value from DAA 0 or the first chronological observation
  const baseObs = sortedEfficacy.find(obs => getDaaVal(obs) === 0) || sortedEfficacy[0];
  const baseVal = baseObs ? (getObservationPrimaryValue(categoryId, baseObs) ?? 0) : 0;

  // Build rows
  let prevPVal = null;
  const rows = sortedEfficacy.map((o) => {
    const row = [];
    // 1. DAA
    row.push(String(getDaaVal(o)));
    
    // 2. Primary Metric Value
    const pVal = getObservationPrimaryValue(categoryId, o) ?? 0;
    if (categoryId === 'herbicide') {
      row.push(`${pVal.toFixed(1)}%`);
    } else if (categoryId === 'fungicide') {
      row.push(`${pVal.toFixed(1)}%`);
    } else if (categoryId === 'pesticide') {
      row.push(`${pVal.toFixed(1)}`);
    } else {
      row.push(`${pVal.toFixed(1)}/10`);
    }
    
    // 4. Secondary fields
    activeFields.forEach(f => {
      const val = o[f.key];
      row.push((val !== undefined && val !== null && val !== '') ? String(val) : '—');
    });
    
    // 5. Status — biologically meaningful
    const status = getDaaVal(o) === 0 ? 'Baseline' : calculateStatus(categoryId, pVal, baseVal, prevPVal);
    row.push(status);
    prevPVal = pVal;
    
    // 6. Weather columns
    if (hasWeather) {
      const temp = o.weatherTemp ?? o.temperature_2m ?? '—';
      const hum = o.weatherHumidity ?? o.relative_humidity_2m ?? '—';
      const wind = o.weatherWind ?? o.wind_speed_10m ?? '—';
      const rain = o.weatherRain ?? '—';
      row.push(String(temp), String(hum), String(wind), String(rain));
      if (isHerbicideCat) {
        const cumulRain = o.cumulativeRainSinceApp ?? '—';
        const signalParts = [];
        if (o.rainfastnessRisk === 'HIGH' || o.rainfastnessRisk === 'MODERATE') {
          signalParts.push(`${o.rainfastnessRisk} Washoff${o.rainInFirst24hMm != null ? ` (${o.rainInFirst24hMm}mm/24h)` : ''}`);
        }
        if (o.regrowthDriver === 'RAIN_FLUSH') signalParts.push('Rain Flush');
        else if (o.regrowthDriver === 'DRY_INTERVAL') signalParts.push('Dry Interval');
        row.push(String(cumulRain), signalParts.join(' · ') || '—');
      }
    }
    
    // 7. Notes
    let cleanNotes = o.notes || '—';
    const obsDaa = getDaaVal(o);
    cleanNotes = cleanReportText(cleanNotes, obsDaa, isNonCrop);
    row.push(cleanNotes);
    
    return row;
  });

  return { headers, rows };
}

// ── UTILS ─────────────────────────────────────────────────────────────────────
export function toast(msg, type = 'success') {
  toastService.show({ msg, type });
}
export function validateEfficacy(data, categoryId = null) {
  if (!Array.isArray(data)) return [];
  if (categoryId) {
    return filterValidObservations(data, categoryId, true);
  }
  const cleanData = data.filter(o => o && !o.isInvalid && !o.isPrecluded);
  return cleanData.filter(o => (
    o.daa !== undefined || 
    o.weedCover !== undefined || 
    o.diseaseSeverity !== undefined || 
    o.pestCount !== undefined || 
    o.plantHeight !== undefined ||
    o.visualVigor !== undefined ||
    o.overallVigor !== undefined ||
    o.diseaseIncidence !== undefined ||
    o.damageRating !== undefined
  ));
}
export function fmtDate(d) {
  if (!d) return 'N/A';
  return formatDateTime(d);
}
export function safeName(s) { return (s || 'trial').replace(/[^a-z0-9_-]/gi, '_'); }


export function safeFormatDate(d) {
  if (!d) return 'N/A';
  try {
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return 'N/A';
    const day = String(dt.getDate()).padStart(2, '0');
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const year = dt.getFullYear();
    return `${day}-${month}-${year}`;
  } catch { return 'N/A'; }
}
export function getCleanPhotoLabel(photo, index, trialDaa) {
  const isDefaultLabel = !photo.label || 
    /^photo_[a-f0-9]/i.test(photo.label) || 
    /\.[a-z]{3,4}$/i.test(photo.label) || 
    /field\s*observation/i.test(photo.label);

  if (!isDefaultLabel) {
    return photo.label;
  }
  if (trialDaa !== undefined && trialDaa !== null) {
    const daaNum = Number(trialDaa);
    if (daaNum === 0) {
      return '0 DAA (Before Application)';
    }
    return `${trialDaa} DAA`;
  }
  return `Observation #${index + 1}`;
}
export function dlBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export async function toBase64(src, maxPx = 400) {
  return loadReportImageAsDataUrl(src, maxPx);
}
export function photoSrc(p) {
  if (!p) return null;
  if (typeof p === 'string') return p;
  return p.fileData || p.url || p.src || null;
}
export function addImgSafe(doc, data, x, y, w, h) {
  if (!data || !w || !h) return false;
  try { doc.addImage(data, data.startsWith('data:image/png') ? 'PNG' : 'JPEG', x, y, w, h); return true; }
  catch { try { doc.addImage(data, 'JPEG', x, y, w, h); return true; } catch { return false; } }
}
export async function createDoc() {
  const { default: jsPDF } = await import('jspdf');
  return new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
}
export function calcWCE(efficacy, categoryId = 'herbicide', trial = null) {
  const config = getCategoryConfig(categoryId);
  const isPositiveMetric = (categoryId === 'nutrition' || categoryId === 'biostimulant');
  const sp = {};

  const getValue = (obs) => Number(getObservationPrimaryValue(categoryId, obs) ?? 0);
  
  const targetName = trial ? (trial[config.targetField] || trial.DiseaseTarget || trial.PestTarget || trial.NutrientType || trial.BiostimulantType || trial.WeedSpecies || 'Total') : 'Total';

  const PLACEHOLDER_SPECIES_RE = /^(no weeds detected|healthy crop.*|n\/a|none detected)$/i;

  efficacy.forEach(obs => {
    if (!obs || obs.isInvalid || obs.isPrecluded) return;
    if (categoryId === 'herbicide' && obs.weedDetails && obs.weedDetails.length > 0) {
      obs.weedDetails.forEach(wd => {
        const k = (wd.species || 'Total').trim();
        if (!k || PLACEHOLDER_SPECIES_RE.test(k)) return;
        if (!sp[k]) sp[k] = [];
        sp[k].push({ daa: obs.daa, value: wd.cover ?? getObservationPrimaryValue(categoryId, obs) ?? 0 });
      });
    } else {
      const k = targetName;
      if (!sp[k]) sp[k] = [];
      const val = getValue(obs);
      sp[k].push({ daa: obs.daa, value: val });
    }
  });

  return Object.entries(sp).map(([species, pts]) => {
    const sorted = pts.sort((a, b) => (parseFloat(a.daa) || 0) - (parseFloat(b.daa) || 0));
    const hasPreSpray = sorted.some(p => (parseFloat(p.daa) || 0) <= 0);
    const first = hasPreSpray
      ? (sorted[0]?.value ?? 0)
      : (isPositiveMetric ? (sorted[0]?.value ?? 0) : 100);
    const last  = sorted[sorted.length - 1]?.value ?? 0;
    
    let val;
    if (isPositiveMetric) {
      val = first > 0 ? ((last - first) / first) * 100 : (last - first);
    } else {
      val = first > 0 ? ((first - last) / first) * 100 : (first - last);
    }
    return {
      species: species,
      initialCover: first,
      finalCover: last,
      wce: Math.max(0, val)
    };
  });
}
export function coverSummary(efficacy, trial) {
  const categoryId = trial?.Category || 'herbicide';
  const config = getCategoryConfig(categoryId);
  const isPositiveMetric = (categoryId === 'nutrition' || categoryId === 'biostimulant');
  const metricUnit = isPositiveMetric ? '/10' : (config.primaryMetric?.unit || '%');

  const dataFields = getAllTrialDataFields(trial);
  const cropStr = dataFields.crop && dataFields.crop !== '—' ? ` on ${dataFields.crop}` : '';
  const yieldStr = dataFields.yieldValue && dataFields.yieldValue !== '—' ? `, resulting in an ultimate yield of ${dataFields.yieldValue}` : '';

  const s = [...efficacy].sort((a, b) => (a.daa ?? 0) - (b.daa ?? 0));
  if (s.length < 2) {
    const text = (trial.Conclusion || 'Insufficient observations for trajectory analysis.') + yieldStr;
    return cleanReportText(text);
  }
  
  const first = Number(getObservationPrimaryValue(categoryId, s[0]) ?? 0);
  const last  = Number(getObservationPrimaryValue(categoryId, s[s.length - 1]) ?? 0);
  const valList = s.map(o => Number(getObservationPrimaryValue(categoryId, o) ?? 0));
  
  let resText;
  if (isPositiveMetric) {
    const max = Math.max(...valList);
    const maxD = s.find(o => Number(getObservationPrimaryValue(categoryId, o) ?? 0) === max)?.daa ?? 0;
    const dur = (s[s.length - 1].daa ?? 0) - (s[0].daa ?? 0);
    resText = `Aggregate growth/metric measured ${first}${metricUnit} at baseline to a maximum of ${max}${metricUnit} at DAA ${maxD}, and measured ${last}${metricUnit} at DAA ${s[s.length - 1].daa ?? 0}${cropStr}${yieldStr}. The ${dur}-day observation window indicates ${last >= max - 5 ? 'sustained enhancement' : 'early growth stimulus with stabilization'} following application.`;
  } else {
    const min = Math.min(...valList.length ? valList : [100]);
    const minD = s.find(o => Number(getObservationPrimaryValue(categoryId, o) ?? 100) === min)?.daa ?? 0;
    const dur = (s[s.length - 1].daa ?? 0) - (s[0].daa ?? 0);
    let noun = 'disease/pest severity';
    if (categoryId === 'herbicide') noun = 'weed cover';
    else if (categoryId === 'fungicide') noun = 'disease severity';
    else if (categoryId === 'pesticide') noun = 'pest population';
    resText = `Aggregate ${noun} declined from ${first}${metricUnit} at baseline to a minimum of ${min}${metricUnit} at DAA ${minD}, and measured ${last}${metricUnit} at DAA ${s[s.length - 1].daa ?? 0}${cropStr}${yieldStr}. The ${dur}-day observation window indicates ${last <= min + 5 ? 'sustained suppression' : 'early knockdown with partial recovery'} following application.`;
  }
  return cleanReportText(resText);
}
export function methodologySentence(trial, trialDate) {
  const p = [];
  const categoryId = trial?.Category || 'herbicide';
  const config = getCategoryConfig(categoryId);
  const targetValue = trial[config.targetField] || trial.WeedSpecies;

  if (trial.FormulationName) p.push(trial.FormulationName);
  if (trial.Dosage) p.push(`at ${trial.Dosage}`);
  if (trialDate) p.push(`was applied on ${trialDate}`);
  if (trial.Location) p.push(`at ${trial.Location}`);
  if (targetValue) p.push(`targeting ${targetValue}`);
  return p.join(' ') + (p.length ? '.' : '');
}
export function timelineRows(efficacy, categoryId = 'herbicide', trial = null) {
  const config = getCategoryConfig(categoryId);
  const primaryField = getPrimaryObservationField(categoryId);
  const targetValue = trial ? (trial[config.targetField] || trial.WeedSpecies || 'Total') : 'Total';
  const trialDate = trial?.Date || '';

  const getDaaVal = (o) => {
    if (o.daa !== undefined && o.daa !== null && o.daa !== '' && o.daa !== '—') {
      const parsed = Number(o.daa);
      if (!isNaN(parsed)) return parsed;
    }
    return calculateDAA(o.date, trialDate);
  };

  const sortedObs = [...efficacy].sort((a, b) => getDaaVal(a) - getDaaVal(b));
  const baseObs = sortedObs.find(obs => getDaaVal(obs) === 0) || sortedObs[0];
  const baseVal = baseObs ? (getObservationPrimaryValue(categoryId, baseObs) ?? 0) : 0;

  return sortedObs.map(o => {
    const daaVal = getDaaVal(o);
    if (categoryId === 'herbicide') {
      const c = getObservationPrimaryValue(categoryId, o) ?? 0;
      const status = calculateStatus(categoryId, c, baseVal);
      const species = (o.weedDetails || []).map(w => w.species).filter(Boolean).join(', ') || 'Total';
      let cleanNotes = o.notes || '—';
      cleanNotes = cleanReportText(cleanNotes, daaVal);
      return [String(daaVal), species, `${c}%`, status, cleanNotes];
    } else {
      const val = Number(getObservationPrimaryValue(categoryId, o) ?? 0);
      const status = calculateStatus(categoryId, val, baseVal);
      
      // Let's dynamically include other non-empty fields that have values in this observation
      const extraDetails = [];
      config.observationFields.forEach(f => {
        if (f.key !== primaryField && f.key !== 'weedDetails' && o[f.key] !== undefined && o[f.key] !== null && o[f.key] !== '') {
          extraDetails.push(`${f.label}: ${o[f.key]}`);
        }
      });
      const detailsStr = extraDetails.length > 0 ? ` [${extraDetails.join(', ')}]` : '';

      let cleanNotes = o.notes || '—';
      cleanNotes = cleanReportText(cleanNotes, daaVal);

      const isVigor = (categoryId === 'nutrition' || categoryId === 'biostimulant');
      const obsUnit = isVigor ? '/10' : (config.primaryMetric?.unit || '');

      return [String(daaVal), targetValue, `${val}${obsUnit}`, status, `${cleanNotes}${detailsStr}`];
    }
  });
}
export function pdfAddFooter(doc, label) {
  drawPageNumberFooter(doc, { label, align: 'center', color: [150, 150, 150] });
}
export function pdfHeader(doc, title, subtitle, color = TEAL) {
  const pw = doc.internal.pageSize.getWidth();
  doc.setFillColor(...color); doc.rect(0, 0, pw, 40, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(22); doc.setFont(undefined, 'bold');
  doc.text(title, pw / 2, 22, { align: 'center' });
  if (subtitle) { doc.setFontSize(12); doc.setFont(undefined, 'normal'); doc.text(subtitle, pw / 2, 32, { align: 'center' }); }
  doc.setTextColor(0, 0, 0);
}
export function secHeading(doc, text, y, ph, fs = 14, color = TEAL) {
  if (y + 16 > ph - 20) { doc.addPage(); y = 20; }
  const pw = doc.internal.pageSize.getWidth();
  doc.setFontSize(fs); doc.setFont(undefined, 'bold'); doc.setTextColor(...color);
  doc.text(text, 14, y);
  doc.setDrawColor(...color); doc.setLineWidth(0.4);
  doc.line(14, y + 2, pw - 14, y + 2);
  doc.setTextColor(0, 0, 0); doc.setFont(undefined, 'normal'); doc.setFontSize(10);
  return y + 10;
}
export async function addPhotoGrid(doc, photos, y, ph, maxSize = 50, showDates = true, trialDate = null) {
  const pw = doc.internal.pageSize.getWidth();
  let xOff = 14;
  const sortedPhotos = [...photos].sort((a, b) => {
    const getPhotoDateStr = (p) => {
      if (!p) return null;
      if (typeof p === 'string') return p;
      return p.date || p.label || p.name || null;
    };
    const dateStrA = getPhotoDateStr(a);
    const dateStrB = getPhotoDateStr(b);
    const dateA = dateStrA ? parseCustomDate(dateStrA) : null;
    const dateB = dateStrB ? parseCustomDate(dateStrB) : null;
    const timeA = dateA ? dateA.getTime() : 0;
    const timeB = dateB ? dateB.getTime() : 0;
    return timeA - timeB;
  });
  for (let i = 0; i < sortedPhotos.length; i++) {
    const p = sortedPhotos[i]; const src = photoSrc(p); if (!src) continue;
    try {
      const imgData = await toBase64(src, 400); if (!imgData) continue;
      const img = new Image(); img.src = imgData;
      await new Promise(r => { img.onload = r; img.onerror = r; });
      const ar = img.width > 0 ? img.width / img.height : 1;
      const iw = ar >= 1 ? maxSize : maxSize * ar;
      const ih = ar >= 1 ? maxSize / ar : maxSize;
      if (xOff + iw > pw - 14) { xOff = 14; y += maxSize + 14; }
      if (y + ih + 14 > ph - 20) { doc.addPage(); y = 20; xOff = 14; }
      addImgSafe(doc, imgData, xOff, y, iw, ih);
      doc.setFontSize(7);
      
      let photoDaa = null;
      if (trialDate && p.date) {
        photoDaa = calculateDAA(p.date, trialDate);
      }
      const label = getCleanPhotoLabel(p, i, photoDaa) || (p.date ? `Photo: ${formatPhotoDate(p.date)}` : `Photo ${i + 1}`);
      doc.text(label, xOff, y + ih + 4, { maxWidth: iw + 8 });
      if (showDates && p.date && p.label) doc.text(formatPhotoDate(p.date), xOff, y + ih + 8, { maxWidth: iw + 8 });
      xOff += iw + 12;
    } catch { /* skip */ }
  }
  return y + maxSize + 16;
}

export function conclusionNotes(doc, trial, y, ph) {
  const pw = doc.internal.pageSize.getWidth();
  ['Conclusion', 'Notes'].forEach(field => {
    if (!trial[field]) return;
    if (y + 20 > ph - 20) { doc.addPage(); y = 20; }
    doc.setFont(undefined, 'bold'); doc.text(`${field}:`, 14, y); y += 6;
    doc.setFont(undefined, 'normal');
    const ls = doc.splitTextToSize(trial[field], pw - 28);
    if (y + ls.length * 5 > ph - 20) { doc.addPage(); y = 20; }
    doc.text(ls, 14, y); y += ls.length * 5 + 8;
  });
  return y;
}

export function addScientificInterpretation(doc, trial, efficacy, categoryId, y) {
  // AI Scientific Interpretation removed by request
  return y;
}

// Local helper: Root-to-Shoot Ratio
export function calculateRootToShoot(obs) {
  const root = parseFloat(obs.rootBiomass);
  const shoot = parseFloat(obs.shootBiomass);
  if (!isNaN(root) && !isNaN(shoot) && shoot > 0) {
    return parseFloat((root / shoot).toFixed(3));
  }
  return null;
}

// Local helper: AUDPC (Area Under Disease Progress Curve)
export function calculateAUDPC(plotObservations, severityKey) {
  const sorted = [...plotObservations].sort((a, b) => (parseFloat(a.daa || 0)) - (parseFloat(b.daa || 0)));
  let audpc = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    const y1 = parseFloat(sorted[i][severityKey] ?? sorted[i].diseaseSeverity ?? sorted[i].diseaseSeverityPct ?? sorted[i].severity ?? 0);
    const y2 = parseFloat(sorted[i+1][severityKey] ?? sorted[i+1].diseaseSeverity ?? sorted[i+1].diseaseSeverityPct ?? sorted[i+1].severity ?? 0);
    const t1 = parseFloat(sorted[i].daa || 0);
    const t2 = parseFloat(sorted[i+1].daa || 0);
    if (!isNaN(y1) && !isNaN(y2)) {
      audpc += ((y1 + y2) / 2) * (t2 - t1);
    }
  }
  return parseFloat(audpc.toFixed(2));
}

// Local helper: Nutrient Use Efficiency (NUE)
export function calculateNUE(tMean, cMean, rate) {
  const r = parseFloat(rate);
  if (!isNaN(r) && r > 0) {
    return parseFloat(((tMean - cMean) / r).toFixed(3));
  }
  return null;
}

export function getAdvancedIndicesTableData(trial, efficacy, categoryId) {
  const data = [];
  const trialDate = trial?.Date || '';
  const getDaaVal = (o) => {
    if (o.daa !== undefined && o.daa !== null && o.daa !== '' && o.daa !== '—') {
      const parsed = Number(o.daa);
      if (!isNaN(parsed)) return parsed;
    }
    return calculateDAA(o.date, trialDate);
  };

  if (categoryId === 'fungicide') {
    // Group observations by plot/rep and calculate AUDPC
    const plots = [...new Set(efficacy.map(o => o.plotNumber || o.plot || 1))];
    plots.forEach(plotNum => {
      const plotObs = efficacy.filter(o => (o.plotNumber || o.plot || 1) === plotNum);
      const audpc = calculateAUDPC(plotObs, 'diseaseSeverity');
      const rep = plotObs[0]?.replication || plotObs[0]?.rep || 1;
      const trt = plotObs[0]?.treatmentNumber || plotObs[0]?.treatment || 1;
      data.push([`Plot ${plotNum} (Rep ${rep}, Trt ${trt})`, `AUDPC`, String(audpc)]);
    });
  } else if (categoryId === 'pesticide') {
    const sorted = [...efficacy].sort((a,b) => getDaaVal(a) - getDaaVal(b));
    const baseline = sorted[0];
    const baseCount = baseline ? (getObservationPrimaryValue(categoryId, baseline) ?? 0) : 0;
    sorted.forEach((obs) => {
      const daa = getDaaVal(obs);
      const count = getObservationPrimaryValue(categoryId, obs) ?? 0;
      const reduction = baseCount > 0 ? Math.max(0, ((baseCount - count) / baseCount) * 100) : 0;
      const plot = obs.plotNumber || obs.plot || 1;
      const rep = obs.replication || obs.rep || 1;
      data.push([`Plot ${plot} (Rep ${rep}, DAA ${daa})`, 'Pest Population (count/sample)', `${Number(count).toFixed(1)}`]);
      if (daa > 0 && baseCount > 0) {
        data.push([`Plot ${plot} (Rep ${rep}, DAA ${daa})`, 'Pest Suppression over Baseline (%)', `${reduction.toFixed(1)}%`]);
      }
    });
  } else if (categoryId === 'biostimulant') {
    efficacy.forEach((obs, idx) => {
      const r2s = calculateRootToShoot(obs);
      if (r2s !== null) {
        const plot = obs.plotNumber || obs.plot || (idx + 1);
        const rep = obs.replication || obs.rep || 1;
        data.push([`Plot ${plot} (Rep ${rep}, DAA ${getDaaVal(obs)})`, `Root-to-Shoot Ratio`, String(r2s)]);
      }
    });
  } else if (categoryId === 'nutrition') {
    // NUE is a treatment level metric comparing Treated vs Control
    const allTrials = getBackupTrials();
    const projectTrials = allTrials.filter(t => t.ProjectID && trial.ProjectID && String(t.ProjectID) === String(trial.ProjectID));
    const treatments = {};
    projectTrials.forEach(t => {
      const trt = t.FormulationName || 'Untreated Check';
      if (!treatments[trt]) treatments[trt] = [];
      const yieldVal = parseFloat(t.YieldValue || t.Yield || 0);
      if (!isNaN(yieldVal) && yieldVal > 0) {
        treatments[trt].push(yieldVal);
      }
    });
    const controlName = Object.keys(treatments).find(f => 
      f?.toLowerCase().includes('control') || 
      f?.toLowerCase().includes('untreated') ||
      f?.toLowerCase().includes('check') ||
      f?.toLowerCase().includes('utc')
    ) || Object.keys(treatments)[0];
    if (controlName) {
      const cVals = treatments[controlName] || [];
      const cMean = cVals.length ? cVals.reduce((a,b)=>a+b, 0)/cVals.length : 0;
      Object.entries(treatments).forEach(([trt, vals]) => {
        if (trt !== controlName) {
          const tMean = vals.length ? vals.reduce((a,b)=>a+b, 0)/vals.length : 0;
          const dosage = parseFloat(trial.Dosage || 1);
          const nue = calculateNUE(tMean, cMean, dosage);
          if (nue !== null) {
            data.push([trt, `Nutrient Use Efficiency (NUE)`, `${nue} (Yield gain/applied rate)`]);
          }
        }
      });
    }
  } else if (categoryId === 'herbicide') {
    const sorted = [...efficacy].sort((a,b) => getDaaVal(a) - getDaaVal(b));
    const baseline = sorted[0];
    const baseCover = baseline ? (getObservationPrimaryValue(categoryId, baseline) ?? 0) : 0;
    
    sorted.forEach((obs, idx) => {
      const daa = getDaaVal(obs);
      const ct = getObservationPrimaryValue(categoryId, obs) ?? 0;
      const wceVal = baseCover > 0 ? Math.max(0, ((baseCover - ct) / baseCover) * 100) : 0;
      
      const greenness = Math.max(0, Math.min(100, ct * (1 - wceVal / 100)));
      const necrosis = baseCover > 0 ? Math.max(0, Math.min(100, ((baseCover - greenness) / baseCover) * 100)) : 0;
      const density = Math.max(0, Math.round(ct * 1.5));
      const uniformity = Math.max(50, Math.min(100, Math.round(50 + 50 * Math.pow(Math.abs(50 - ct) / 50, 2))));
      
      let regrowth = 0;
      if (idx > 0) {
        const minPrior = Math.min(...sorted.slice(0, idx).map(o => getObservationPrimaryValue(categoryId, o) ?? 0));
        if (ct > minPrior && baseCover > 0) {
          regrowth = Math.max(0, Math.min(100, Math.round(((ct - minPrior) / baseCover) * 100)));
        }
      }
      
      const injury = Math.max(0, Math.min(9, Math.round(wceVal / 11.1)));
      const plot = obs.plotNumber || obs.plot || 1;
      
      data.push([`DAA ${daa} (Plot ${plot})`, `Canopy Coverage (%)`, `${ct.toFixed(1)}%`]);
      data.push([`DAA ${daa} (Plot ${plot})`, `Greenness Score (%)`, `${greenness.toFixed(1)}%`]);
      data.push([`DAA ${daa} (Plot ${plot})`, `Necrosis (%)`, `${necrosis.toFixed(1)}%`]);
      data.push([`DAA ${daa} (Plot ${plot})`, `Weed Density (est. plants/m²)`, `${density}`]);
      data.push([`DAA ${daa} (Plot ${plot})`, `Uniformity Score (%)`, `${uniformity}%`]);
      data.push([`DAA ${daa} (Plot ${plot})`, `Regrowth Index (%)`, `${regrowth}%`]);
      data.push([`DAA ${daa} (Plot ${plot})`, `Herbicidal Injury Score (0-9)`, `${injury}`]);
    });
  }
  return data;
}

