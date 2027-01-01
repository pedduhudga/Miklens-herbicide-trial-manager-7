import { formatPhotoDate } from '../../utils/dateUtils.js';
import { getCategoryConfig, getPrimaryObservationField, getObservationPrimaryValue } from '../../utils/categoryConfig.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { parseNonDeletedJson as safeJsonParse } from '../reportDataBuilder.js';
import { performANOVA, performTukeyHSD, performDunnettTest, getStudentTCritical } from '../../utils/statsUtils.js';
import { logger } from '../../utils/logger.js';
import {
  getReportConfig,
  calculateStatus,
  htmlItalicizeScientificNames,
  getBackupTrials,
  getProjectForTrial,
  getAllTrialDataFields,
  formatSoilProfile,
  getTimelineData,
  toast,
  validateEfficacy,
  fmtDate,
  safeName,
  dlBlob,
  photoSrc,
  calcWCE,
  calculateRootToShoot,
  calculateAUDPC,
  calculateNUE,
} from './trialReportHelpers.js';

export function exportToCSV(trial, category = null) {
  if (!trial) return;
  const activeCat = category || trial.Category || 'herbicide';
  const enrichedTrial = { ...trial, Category: trial.Category || activeCat };
  exportMultipleTrialsToCSV([enrichedTrial], activeCat);
}

// ═════════════════════════════════════════════════════════════════════════════
export function exportMultipleTrialsToCSV(trials, category = null) {
  if (!trials || !trials.length) return;
  
  const validCategories = ['herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant'];
  const activeCategory = (category && validCategories.includes(String(category).toLowerCase())) 
    ? String(category).toLowerCase() 
    : null;

  let preparedTrials = trials.map(t => {
    const trialCat = (t.Category && validCategories.includes(String(t.Category).toLowerCase())) 
      ? String(t.Category).toLowerCase() 
      : (activeCategory || 'herbicide');
    return { ...t, Category: trialCat };
  });

  if (activeCategory) {
    const filtered = preparedTrials.filter(t => t.Category === activeCategory);
    if (filtered.length > 0) {
      preparedTrials = filtered;
    }
  }

  const uniqueCategories = [...new Set(preparedTrials.map(t => t.Category))];

  // If multiple categories are present and no category was forced, export each category cleanly into its own file
  if (uniqueCategories.length > 1 && !activeCategory) {
    uniqueCategories.forEach(cat => {
      exportMultipleTrialsToCSV(preparedTrials.filter(t => t.Category === cat), cat);
    });
    return;
  }

  const mainCatId = activeCategory || uniqueCategories[0] || 'herbicide';
  const mainCatConfig = getCategoryConfig(mainCatId);

  // 1. Identify pot trial usage
  const uniqueDesigns = [...new Set(preparedTrials.map(t => t.TrialDesign || t.Design || 'RCBD'))];
  const hasPotTrial = uniqueDesigns.some(d => d === 'PotTrial' || d === 'rcbd-pot');

  // 2. Identify if optional agricultural metadata exists in this set of trials
  const hasVariety = mainCatId !== 'herbicide' || preparedTrials.some(t => t.Variety && t.Variety !== '—' && t.Variety !== '-');
  const hasPreviousCrop = preparedTrials.some(t => t.PreviousCrop && t.PreviousCrop !== '—' && t.PreviousCrop !== '-');
  const hasIrrigation = preparedTrials.some(t => t.IrrigationMethod && t.IrrigationMethod !== '—' && t.IrrigationMethod !== '-');
  const hasPlantPopulation = preparedTrials.some(t => t.PlantPopulation && t.PlantPopulation !== '—' && t.PlantPopulation !== '-');
  const hasYield = mainCatId === 'nutrition' || mainCatId === 'biostimulant' || preparedTrials.some(t => t.YieldValue || t.Yield);
  const hasSoil = preparedTrials.some(t => {
    const s = safeJsonParse(t.SoilDataJSON, null);
    const hasJsonSoil = s && Object.values(s).some(v => v !== null && v !== undefined && v !== '' && v !== '—' && v !== '-');
    const hasFieldSoil = [t.SoilPH, t.SoilClay, t.SoilSand, t.SoilOC, t.SoilTexture].some(v => v !== null && v !== undefined && v !== '' && v !== '—' && v !== '-');
    return Boolean(hasJsonSoil || hasFieldSoil);
  });

  // 3. Category specific fields from mainCatConfig.specificFields
  const targetKey = mainCatConfig.targetField || (
    mainCatId === 'herbicide' ? 'WeedSpecies' :
    mainCatId === 'fungicide' ? 'DiseaseTarget' :
    mainCatId === 'pesticide' ? 'PestTarget' :
    mainCatId === 'nutrition' ? 'NutrientType' : 'BiostimulantType'
  );

  const categorySpecificFields = (mainCatConfig.specificFields || []).filter(f => {
    if (f.key === targetKey || f.key === 'WeedSpecies' || f.key === 'DiseaseTarget' || f.key === 'PestTarget' || f.key === 'NutrientType' || f.key === 'BiostimulantType') {
      return false; // Handled in dedicated target column
    }
    if (f.key === 'YieldValue' || f.key === 'Yield') {
      return false; // Handled in hasYield
    }
    if (mainCatConfig.observationFields?.some(obsF => obsF.key === f.key)) {
      return false; // Handled in obs fields
    }
    return true;
  });

  // 4. Category observation fields from mainCatConfig.observationFields
  const categoryObsFields = (mainCatConfig.observationFields || []).filter(f => {
    const isWeatherOrNotes = [
      'weatherTempAtObs', 'weatherHumidityAtObs', 'weatherWindAtObs', 'weatherRainAtObs',
      'weatherTemp', 'weatherHumidity', 'weatherWind', 'weatherRain',
      'weedDetails', 'phytotoxicityNotes'
    ].includes(f.key);
    return !isWeatherOrNotes;
  });

  // 5. Build clean, non-duplicated, 100% category-aware header
  const header = [
    'Trial ID',
    'Category',
    'Formulation Name',
    'Investigator',
    'Trial Date',
    'Location',
    'GPS Lat/Lng',
    'Dosage / Rate',
    mainCatId === 'herbicide' ? 'Crop / Site Type' : 'Crop'
  ];

  if (hasVariety) header.push('Variety');
  if (hasPreviousCrop) header.push('Previous Crop');
  if (hasIrrigation) header.push('Irrigation Method');
  if (hasPlantPopulation) header.push('Plant Population');
  if (hasYield) header.push('Yield');

  header.push(
    'Application Timing',
    'Trial Design',
    'Replication / Block ID',
    'Plot #'
  );

  if (hasPotTrial) {
    header.push('Pot Row', 'Pot Column', 'Pot Label', 'Pot Layout');
  }

  header.push('App Temp (°C)', 'App Humidity (%)', 'App Wind (km/h)', 'App Rain (mm)');

  if (hasSoil) {
    header.push('Soil pH', 'Soil Clay %', 'Soil Sand %', 'Soil OC %', 'Soil Texture');
  }

  header.push(mainCatConfig.targetLabel || 'Target');

  categorySpecificFields.forEach(f => {
    header.push(f.label);
  });

  const metricLabel = `${mainCatConfig.primaryMetric?.label || 'Efficacy'} (${mainCatConfig.primaryMetric?.unit || '%'})`;
  header.push(metricLabel, 'Overall Result', 'Finalized Status');

  header.push('DAA (Days)', 'Observation Date');

  categoryObsFields.forEach(f => {
    header.push(f.label);
  });

  if (mainCatId === 'herbicide') {
    header.push('Herbicide Species Detail');
  }

  header.push(
    'Phytotoxicity Notes',
    'Obs Status',
    'Obs Temp (°C)',
    'Obs Humidity (%)',
    'Obs Wind (km/h)',
    'Obs Rain (mm)'
  );
  if (mainCatId === 'herbicide') {
    header.push('Cumul. Rain Since Spray (mm)', 'Rainfastness Risk', 'Regrowth Weather Signal', 'Daily Rain Log');
  }
  header.push('Observation Notes');

  const rows = [];

  preparedTrials.forEach(trial => {
    const trialCat = trial.Category || mainCatId;
    const dataFields = getAllTrialDataFields(trial);
    const proj = getProjectForTrial(trial);
    const efficacy = validateEfficacy(safeJsonParse(trial.EfficacyDataJSON, []));
    const isCompletedStr = (trial.IsCompleted === true || trial.IsCompleted === 'true') ? 'Finalized' : 'Ongoing';

    const gpsStr = (trial.Lat && trial.Lon) ? `${trial.Lat}, ${trial.Lon}` : ((trial.Latitude && trial.Longitude) ? `${trial.Latitude}, ${trial.Longitude}` : (trial.GPS || '—'));
    const weatherApp = safeJsonParse(trial.WeatherDataJSON, {}) || {};
    const appTemp = trial.Temperature || weatherApp.temperature_2m || weatherApp.temp || '';
    const appHum = trial.Humidity || weatherApp.relative_humidity_2m || weatherApp.humidity || '';
    const appWind = trial.Windspeed || weatherApp.wind_speed_10m || weatherApp.wind || '';
    const appRain = trial.Rain || weatherApp.precipitation || weatherApp.rain || '';

    const baseRow = [
      trial.ID,
      trialCat.toUpperCase(),
      trial.FormulationName || '—',
      trial.InvestigatorName || '—',
      trial.Date || '—',
      trial.Location || '—',
      gpsStr,
      trial.Dosage || '—',
      dataFields.crop || '—'
    ];

    if (hasVariety) baseRow.push(dataFields.variety || trial.Variety || '—');
    if (hasPreviousCrop) baseRow.push(dataFields.previousCrop || trial.PreviousCrop || '—');
    if (hasIrrigation) baseRow.push(dataFields.irrigationMethod || trial.IrrigationMethod || '—');
    if (hasPlantPopulation) baseRow.push(dataFields.plantPopulation || trial.PlantPopulation || '—');
    if (hasYield) baseRow.push(dataFields.yieldValue || trial.YieldValue || trial.Yield || '—');

    baseRow.push(
      dataFields.applicationTiming || trial.ApplicationTiming || '—',
      trial.ProjectID ? (trial.TrialDesign || trial.Design || 'RCBD') : 'Individual',
      trial.ProjectID ? (trial.Replication || trial.BlockID || 'R1') : '-',
      trial.PlotNumber || '-'
    );

    if (hasPotTrial) {
      baseRow.push(
        trial.PotRow ?? '-',
        trial.PotCol ?? '-',
        trial.PotLabel ?? '-',
        trial.PotLayout || proj?.PotLayout || '-'
      );
    }

    baseRow.push(appTemp, appHum, appWind, appRain);

    if (hasSoil) {
      baseRow.push(
        dataFields.soil?.ph || trial.SoilPH || '',
        dataFields.soil?.clay || trial.SoilClay || '',
        dataFields.soil?.sand || trial.SoilSand || '',
        dataFields.soil?.organicCarbon || trial.SoilOC || '',
        dataFields.soil?.texture || trial.SoilTexture || ''
      );
    }

    const targetVal = trial[targetKey] || trial.WeedSpecies || trial.DiseaseTarget || trial.PestTarget || trial.NutrientType || trial.BiostimulantType || proj?.[targetKey] || '—';
    baseRow.push(targetVal);

    categorySpecificFields.forEach(f => {
      const val = trial[f.key] ?? proj?.[f.key] ?? '';
      baseRow.push(val !== undefined && val !== null ? val : '');
    });

    const calcEff = getTrialCalculatedEfficacy(trial, trialCat);
    let primaryMetricStr = 'Pending';
    if (calcEff !== null && calcEff !== undefined && !isNaN(calcEff)) {
      const unit = mainCatConfig.primaryMetric?.unit || '%';
      primaryMetricStr = unit ? `${calcEff}${unit}` : `${calcEff}`;
    }

    const metadataRow = [
      primaryMetricStr,
      trial.Result || 'Pending',
      isCompletedStr
    ];

    const fullBaseRow = [...baseRow, ...metadataRow];
    const blankPrefixRow = fullBaseRow.map(() => '');

    let isFirstRowOfTrial = true;
    const getPrefixRow = () => {
      if (isFirstRowOfTrial) {
        isFirstRowOfTrial = false;
        return fullBaseRow;
      }
      return blankPrefixRow;
    };

    if (efficacy.length) {
      const sortedObs = [...efficacy].sort((a, b) => (a.daa ?? 0) - (b.daa ?? 0));
      const baseObs = sortedObs.find(obs => (obs.daa ?? 0) === 0) || sortedObs[0];
      const baseVal = baseObs ? (getObservationPrimaryValue(trialCat, baseObs) ?? 0) : 0;

      sortedObs.forEach((obs, idx) => {
        if (!obs) return;
        const obsDate = obs.date || '';
        const daa = obs.daa ?? idx * 7;
        const pVal = getObservationPrimaryValue(trialCat, obs) ?? 0;
        const prevObs = idx > 0 ? sortedObs[idx - 1] : null;
        const prevVal = prevObs ? getObservationPrimaryValue(trialCat, prevObs) : null;
        const status = calculateStatus(trialCat, pVal, baseVal, prevVal);

        const temp = obs.weatherTempAtObs ?? obs.weatherTemp ?? obs.temperature_2m ?? '';
        const hum = obs.weatherHumidityAtObs ?? obs.weatherHumidity ?? obs.relative_humidity_2m ?? '';
        const wind = obs.weatherWindAtObs ?? obs.weatherWind ?? obs.wind_speed_10m ?? '';
        const rain = obs.weatherRain ?? obs.precipitation ?? '';
        const notes = obs.notes || obs.ObsNotes || '';
        const phytoNotes = obs.phytotoxicityNotes || '';

        const row = [...getPrefixRow(), daa, obsDate];

        categoryObsFields.forEach(f => {
          let val = obs[f.key];
          if (val === undefined || val === null) {
            if (f.key === 'weedCover') val = obs.weedCover ?? obs.controlPct ?? obs.wce;
            else if (f.key === 'diseaseSeverity') val = obs.diseaseSeverity ?? obs.severity;
            else if (f.key === 'diseaseIncidence') val = obs.diseaseIncidence;
            else if (f.key === 'pestCount') val = obs.pestCount ?? obs.count ?? obs.liveInsectCount;
            else if (f.key === 'visualVigor') val = obs.visualVigor ?? obs.vigor ?? obs.overallVigor;
            else if (f.key === 'phytotoxicityPct' || f.key === 'phytotoxicity') val = obs.phytotoxicityPct ?? obs.phytotoxicity;
          }
          row.push((val !== undefined && val !== null) ? val : '');
        });

        if (mainCatId === 'herbicide') {
          const details = obs.weedDetails?.length ? obs.weedDetails : (
            obs.weedCover !== undefined && obs.weedCover !== null
              ? [{ species: targetVal || 'Total', cover: obs.weedCover }]
              : []
          );
          const speciesDetailStr = details.map(wd => `${wd.species || 'Total'}: ${wd.cover ?? ''}%`).join(' | ');
          row.push(speciesDetailStr);
        }

        row.push(phytoNotes, status, temp, hum, wind, rain);
        if (mainCatId === 'herbicide') {
          const cumulRain = obs.cumulativeRainSinceApp ?? '';
          const rainfastRisk = obs.rainfastnessRisk || '';
          const regrowthSig = obs.regrowthDriver || '';
          const dailyRainStr = Array.isArray(obs.dailyRainTimeline)
            ? obs.dailyRainTimeline.filter(d => d.rainMm >= 0.5).map(d => `DAA ${d.daa}: ${d.rainMm}mm`).join(' | ')
            : '';
          row.push(cumulRain, rainfastRisk, regrowthSig, dailyRainStr);
        }
        row.push(notes);
        rows.push(row);
      });
    } else {
      const row = [...getPrefixRow(), '', ''];
      categoryObsFields.forEach(() => row.push(''));
      if (mainCatId === 'herbicide') {
        row.push('');
      }
      row.push('', '', '', '', '', '', '');
      if (mainCatId === 'herbicide') {
        row.push('', '', '', '');
      }
      rows.push(row);
    }
  });

  const csv = [header, ...rows].map(r => r.map(c => {
    let val = String(c ?? '');
    val = val.replace(/[\u2013\u2014]/g, '-');
    return `"${val.replace(/"/g, '""')}"`;
  }).join(',')).join('\n');

  let filename;
  if (preparedTrials.length === 1) {
    const trial = preparedTrials[0];
    filename = `${mainCatId.toUpperCase()}_Trial_${safeName(trial.FormulationName)}_${trial.Date || 'nodate'}.csv`;
  } else {
    filename = `${mainCatId.toUpperCase()}_Trials_Export_${new Date().toISOString().split('T')[0]}.csv`;
  }

  dlBlob(new Blob(["\uFEFF" + csv], { type: 'text/csv;charset=utf-8' }), filename);
  toast(`CSV exported (${preparedTrials.length} trial${preparedTrials.length > 1 ? 's' : ''})`, 'success');
}

// ═════════════════════════════════════════════════════════════════════════════
//  EXPORT 5 — exportAllTrialsCSV  (all trials summary)
// ═════════════════════════════════════════════════════════════════════════════
export function exportAllTrialsCSV(trials, projects = [], category = null) {
  if (!trials || !trials.length) return;
  
  const validCategories = ['herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant'];
  const activeCatId = (category && validCategories.includes(String(category).toLowerCase())) 
    ? String(category).toLowerCase() 
    : null;

  let preparedTrials = trials.map(t => ({
    ...t,
    Category: (t.Category && validCategories.includes(String(t.Category).toLowerCase())) 
      ? String(t.Category).toLowerCase() 
      : (activeCatId || 'herbicide')
  }));

  if (activeCatId) {
    const filtered = preparedTrials.filter(t => t.Category === activeCatId);
    if (filtered.length > 0) {
      preparedTrials = filtered;
    }
  }

  const uniqueCategories = [...new Set(preparedTrials.map(t => t.Category))];

  // If multiple categories and none specified, split into category CSVs
  if (uniqueCategories.length > 1 && !activeCatId) {
    uniqueCategories.forEach(cat => {
      exportAllTrialsCSV(preparedTrials.filter(t => t.Category === cat), projects, cat);
    });
    return;
  }

  const mainCatId = activeCatId || uniqueCategories[0] || 'herbicide';
  const mainCatConfig = getCategoryConfig(mainCatId);

  const hasVariety = mainCatId !== 'herbicide' || preparedTrials.some(t => t.Variety && t.Variety !== '—' && t.Variety !== '-');
  const hasYield = mainCatId === 'nutrition' || mainCatId === 'biostimulant' || preparedTrials.some(t => t.YieldValue || t.Yield);

  const targetKey = mainCatConfig.targetField || (
    mainCatId === 'herbicide' ? 'WeedSpecies' :
    mainCatId === 'fungicide' ? 'DiseaseTarget' :
    mainCatId === 'pesticide' ? 'PestTarget' :
    mainCatId === 'nutrition' ? 'NutrientType' : 'BiostimulantType'
  );

  const categorySpecificFields = (mainCatConfig.specificFields || []).filter(f => {
    if (f.key === targetKey || f.key === 'WeedSpecies' || f.key === 'DiseaseTarget' || f.key === 'PestTarget' || f.key === 'NutrientType' || f.key === 'BiostimulantType') {
      return false;
    }
    if (f.key === 'YieldValue' || f.key === 'Yield') {
      return false;
    }
    return true;
  });

  const targetLabel = mainCatConfig.targetLabel || 'Target';
  const metricLabel = `${mainCatConfig.primaryMetric?.label || 'Efficacy'} (${mainCatConfig.primaryMetric?.unit || '%'})`;

  const header = [
    'Trial ID', 'Category', 'Formulation Name', 'Investigator', 'Trial Date', 'Location', 'Dosage',
    mainCatId === 'herbicide' ? 'Crop / Site Type' : 'Crop'
  ];

  if (hasVariety) header.push('Variety');
  if (hasYield) header.push('Yield');

  header.push(
    'Application Timing', 'Trial Design', 'Replication', 'Plot #',
    targetLabel
  );

  categorySpecificFields.forEach(f => {
    header.push(f.label);
  });

  header.push(
    metricLabel, 'Result', 'Status', 'Project Name',
    'Temp (°C)', 'Humidity (%)', 'Wind (km/h)', 'Rain (mm)',
    'Observation Count', 'Photo Count'
  );

  const rows = preparedTrials.map(t => {
    const proj = projects.find(p => p.ID === t.ProjectID) || getProjectForTrial(t, { projects });
    const dataFields = getAllTrialDataFields(t, { projects });
    const efficacy = validateEfficacy(safeJsonParse(t.EfficacyDataJSON, []));
    
    const calcEff = getTrialCalculatedEfficacy(t, mainCatId);
    let metricStr = 'Pending';
    if (calcEff !== null && calcEff !== undefined && !isNaN(calcEff)) {
      const unit = mainCatConfig.primaryMetric?.unit || '%';
      metricStr = unit ? `${calcEff}${unit}` : `${calcEff}`;
    }

    const row = [
      t.ID, t.Category.toUpperCase(), t.FormulationName || '—', t.InvestigatorName || '—', t.Date || '—', t.Location || '—', t.Dosage || '—',
      dataFields.crop || '—'
    ];

    if (hasVariety) row.push(dataFields.variety || t.Variety || '—');
    if (hasYield) row.push(dataFields.yieldValue || t.YieldValue || t.Yield || '—');

    const targetVal = t[targetKey] || t.WeedSpecies || t.DiseaseTarget || t.PestTarget || t.NutrientType || t.BiostimulantType || proj?.[targetKey] || '—';

    row.push(
      dataFields.applicationTiming || t.ApplicationTiming || '—',
      t.ProjectID ? (t.TrialDesign || t.Design || 'RCBD') : 'Individual',
      t.Replication || t.BlockID || '',
      t.PlotNumber || '',
      targetVal
    );

    categorySpecificFields.forEach(f => {
      const val = t[f.key] ?? proj?.[f.key] ?? '';
      row.push(val !== undefined && val !== null ? val : '');
    });

    row.push(
      metricStr,
      t.Result || 'Pending',
      (t.IsCompleted === true || t.IsCompleted === 'true') ? 'Finalized' : 'Ongoing',
      proj?.Name || '',
      t.Temperature || '', t.Humidity || '', t.Windspeed || '', t.Rain || '',
      efficacy.length,
      safeJsonParse(t.PhotoURLs, []).length
    );

    return row;
  });

  const csv = [header, ...rows].map(r => r.map(c => {
    let val = String(c ?? '');
    val = val.replace(/[\u2013\u2014]/g, '-');
    return `"${val.replace(/"/g, '""')}"`;
  }).join(',')).join('\n');

  const catName = mainCatId ? mainCatId.toUpperCase() : 'ALL';
  dlBlob(new Blob(["\uFEFF" + csv], { type: 'text/csv;charset=utf-8' }), `${catName}_Trials_Summary_${new Date().toISOString().split('T')[0]}.csv`);
  toast(`Exported ${preparedTrials.length} trials to CSV`, 'success');
}

// ═════════════════════════════════════════════════════════════════════════════
//  EXPORT 6 — exportJson  (raw JSON backup)
// ═════════════════════════════════════════════════════════════════════════════
export function exportJson(trial) {
  const categoryLabel = trial.Category ? (trial.Category.charAt(0).toUpperCase() + trial.Category.slice(1)) : 'Herbicide';
  const data = { ...trial, _exportedAt: new Date().toISOString(), _app: `Miklens ${categoryLabel} Trial Manager` };
  dlBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    `Trial_${safeName(trial.FormulationName)}_${trial.Date || 'nodate'}.json`);
  toast('JSON exported', 'success');
}

// ═════════════════════════════════════════════════════════════════════════════
//  EXPORT 7 — exportFieldReportTxt  (plain text field report)
// ═════════════════════════════════════════════════════════════════════════════
export function exportFieldReportTxt(trial, projectName = '') {
  const repConfig = getReportConfig(trial);
  const categoryId = repConfig.cat;
  
  const efficacy = validateEfficacy(safeJsonParse(trial.EfficacyDataJSON, []));
  const wce = calcWCE(efficacy, categoryId, trial);
  const dataFields = getAllTrialDataFields(trial);
  const sep  = '─'.repeat(60);
  const lines = [
    '═'.repeat(60),
    `  ${repConfig.config.name.toUpperCase()} TRIAL — FIELD REPORT`,
    '═'.repeat(60),
    `Trial ID:       ${trial.ID || '—'}`,
    `Formulation:    ${trial.FormulationName || '—'}`,
    `Investigator:   ${trial.InvestigatorName || '—'}`,
    `Date:           ${fmtDate(trial.Date)}`,
    `Location:       ${trial.Location || '—'}`,
    `Dosage:         ${trial.Dosage || '—'}`,
    `Crop:           ${dataFields.crop}`,
    `Variety:        ${dataFields.variety}`,
    `Previous Crop:  ${dataFields.previousCrop}`,
    `Irrigation:     ${dataFields.irrigationMethod}`,
    `Plant Pop.:     ${dataFields.plantPopulation}`,
    `Yield:          ${dataFields.yieldValue}`,
    `App Timing:     ${dataFields.applicationTiming}`,
    `Growth Stage:   ${dataFields.cropStage}`,
    `BBCH Code:      ${dataFields.bbchCode}`,
    `App Method:     ${dataFields.applicationMethod}`,
    `Spray Volume:   ${dataFields.sprayVolume}`,
    `Nozzle:         ${dataFields.nozzle}`,
    `${(repConfig.targetLabel + ':').padEnd(16)}${repConfig.targetValue}`,
    `Result:         ${trial.Result || 'Pending'}`,
    `Status:         ${(trial.IsCompleted === true || trial.IsCompleted === 'true') ? 'Finalized' : 'Ongoing'}`,
    projectName ? `Project:        ${projectName}` : null,
    trial.Replication ? `Replication:    ${trial.Replication}` : null,
    sep,
    'WEATHER ON APPLICATION DAY',
    sep,
    `Temperature:    ${trial.Temperature || '—'}°C`,
    `Humidity:       ${trial.Humidity || '—'}%`,
    `Wind Speed:     ${trial.Windspeed || '—'} km/h`,
    `Rain:           ${trial.Rain || '—'} mm`,
  ];
  const slText = formatSoilProfile(dataFields.soil);
  if (dataFields.soil && slText && slText !== '—') {
    lines.push(sep, 'SOIL PROFILE (0-30 cm)', sep, slText);
  }
  if (efficacy.length) {
    lines.push(sep, 'EFFICACY OBSERVATIONS', sep);
    const timelineData = getTimelineData(efficacy, categoryId, trial);
    efficacy.forEach((o, oIdx) => {
      const row = timelineData.rows[oIdx];
      const obsParts = [];
      timelineData.headers.forEach((h, hIdx) => {
        if (h !== 'Notes' && h !== 'Status') {
          obsParts.push(`${h}: ${row[hIdx]}`);
        }
      });
      lines.push(`DAA ${o.daa ?? '—'} | ${obsParts.join(' | ')} | Status: ${row[timelineData.headers.indexOf('Status')]} | Notes: ${o.notes || '—'}`);
    });
  }
  if (wce.length) {
    lines.push(sep, `${repConfig.primaryMetricLabel.toUpperCase()} (${repConfig.primaryMetricKey})`, sep);
    wce.forEach(w => lines.push(`  ${w.species}: ${w.wce.toFixed(1)}% (${w.initialCover.toFixed(1)} → ${w.finalCover.toFixed(1)})`));
  }



  // --- Statistical Summary Section ---
  const allTrials = getBackupTrials();
  const projectTrials = allTrials.filter(t => t.ProjectID && trial.ProjectID && String(t.ProjectID) === String(trial.ProjectID));
  const replicationsCount = Math.max(...projectTrials.map(t => parseInt(t.Replication) || 1), projectTrials.length);

  if (replicationsCount >= 3) {
    lines.push(sep, 'STATISTICAL ANALYSIS & DESCRIPTIVE STATISTICS', sep);
    const primaryField = getPrimaryObservationField(categoryId);

    // Group by treatment
    const treatments = {};
    projectTrials.forEach(t => {
      const trt = t.FormulationName || 'Untreated Check';
      if (!treatments[trt]) treatments[trt] = [];
      const stEff = validateEfficacy(safeJsonParse(t.EfficacyDataJSON, []));
      if (stEff.length) {
        const lastVal = getObservationPrimaryValue(categoryId, stEff[stEff.length - 1]);
        if (lastVal !== null && lastVal !== undefined && !isNaN(lastVal)) {
          treatments[trt].push(lastVal);
        }
      }
    });

    lines.push('Descriptive Statistics:');
    const descRows = [];
    Object.entries(treatments).forEach(([trt, vals]) => {
      const n = vals.length;
      if (n === 0) return;
      const mean = vals.reduce((a, b) => a + b, 0) / n;
      let sd = 0, se = 0;
      if (n > 1) {
        const squaredDiffs = vals.map(v => Math.pow(v - mean, 2));
        const variance = squaredDiffs.reduce((a, b) => a + b, 0) / (n - 1);
        sd = Math.sqrt(variance);
        se = sd / Math.sqrt(n);
      }
      descRows.push({ treatment: trt, mean, sd, se, n });
      lines.push(`  * ${trt}: Mean = ${mean.toFixed(2)} ± ${se.toFixed(2)}, SD = ${sd.toFixed(2)}, N = ${n}`);
    });

    // Run ANOVA
    const trialDesign = trial.TrialDesign || trial.Design || 'RCBD';
    const design = /CRD/i.test(trialDesign) ? 'CRD' : 'RCBD';
    const anova = performANOVA(projectTrials, { metric: primaryField, design });

    if (anova && !anova.error && anova.anovaTable) {
      lines.push('\nANOVA Table:');
      anova.anovaTable.source.forEach((src, i) => {
        const dfVal = anova.anovaTable.df[i] ?? '—';
        const ssVal = anova.anovaTable.ss[i]?.toFixed(2) ?? '—';
        const msVal = anova.anovaTable.ms[i]?.toFixed(2) ?? '—';
        const fVal = anova.anovaTable.f[i]?.toFixed(2) ?? '—';
        const pVal = anova.anovaTable.p[i] !== null && anova.anovaTable.p[i] !== undefined ? anova.anovaTable.p[i].toFixed(4) : '—';
        const sig = anova.anovaTable.p[i] !== null && anova.anovaTable.p[i] !== undefined ? (anova.anovaTable.p[i] < 0.01 ? '**' : anova.anovaTable.p[i] < 0.05 ? '*' : 'ns') : '';
        lines.push(`  * ${src.padEnd(12)} | DF: ${dfVal} | SS: ${ssVal} | MS: ${msVal} | F: ${fVal} | P: ${pVal} [${sig}]`);
      });

      // Post-hoc (Tukey HSD)
      const hasSignificantEffect = anova.isTwoWay ? (anova.factorA?.p < 0.05 || anova.factorB?.p < 0.05 || anova.interaction?.p < 0.05) : (anova.pValue < 0.05);
      if (hasSignificantEffect) {
        const tukey = performTukeyHSD(projectTrials, { metric: primaryField, anova });
        if (tukey && tukey.groups) {
          lines.push('\nTukey HSD Letter Groupings:');
          Object.entries(tukey.groups)
            .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
            .forEach(([trt, letter]) => {
              lines.push(`  * ${trt}: ${letter}`);
            });
        }
      }
    }

    // Secondary Yield ANOVA
    if (categoryId === 'nutrition' || categoryId === 'biostimulant') {
      const hasYield = projectTrials.some(t => t.YieldValue || t.Yield);
      if (hasYield) {
        const yieldTreatments = {};
        projectTrials.forEach(t => {
          const trt = t.FormulationName || 'Untreated Check';
          if (!yieldTreatments[trt]) yieldTreatments[trt] = [];
          const yVal = parseFloat(t.YieldValue || t.Yield);
          if (!isNaN(yVal)) yieldTreatments[trt].push(yVal);
        });

        lines.push('\nYield Descriptive Statistics:');
        Object.entries(yieldTreatments).forEach(([trt, vals]) => {
          const n = vals.length;
          if (n === 0) return;
          const mean = vals.reduce((a, b) => a + b, 0) / n;
          let sd = 0, se = 0;
          if (n > 1) {
            const squaredDiffs = vals.map(v => Math.pow(v - mean, 2));
            const variance = squaredDiffs.reduce((a, b) => a + b, 0) / (n - 1);
            sd = Math.sqrt(variance);
            se = sd / Math.sqrt(n);
          }
          lines.push(`  * ${trt}: Yield Mean = ${mean.toFixed(2)} ± ${se.toFixed(2)}, SD = ${sd.toFixed(2)}, N = ${n}`);
        });

        const mockTrials = projectTrials.map(t => {
          const yieldVal = parseFloat(t.YieldValue || t.Yield || 0);
          return {
            ...t,
            EfficacyDataJSON: JSON.stringify([{ daa: 999, yield: yieldVal }])
          };
        });
        const yieldAnova = performANOVA(mockTrials, { metric: 'yield', daa: 999, design });
        if (yieldAnova && !yieldAnova.error && yieldAnova.anovaTable) {
          lines.push('\nYield ANOVA Table:');
          yieldAnova.anovaTable.source.forEach((src, i) => {
            const dfVal = yieldAnova.anovaTable.df[i] ?? '—';
            const ssVal = yieldAnova.anovaTable.ss[i]?.toFixed(2) ?? '—';
            const msVal = yieldAnova.anovaTable.ms[i]?.toFixed(2) ?? '—';
            const fVal = yieldAnova.anovaTable.f[i]?.toFixed(2) ?? '—';
            const pVal = yieldAnova.anovaTable.p[i] !== null && yieldAnova.anovaTable.p[i] !== undefined ? yieldAnova.anovaTable.p[i].toFixed(4) : '—';
            const sig = yieldAnova.anovaTable.p[i] !== null && yieldAnova.anovaTable.p[i] !== undefined ? (yieldAnova.anovaTable.p[i] < 0.01 ? '**' : yieldAnova.anovaTable.p[i] < 0.05 ? '*' : 'ns') : '';
            lines.push(`  * ${src.padEnd(12)} | DF: ${dfVal} | SS: ${ssVal} | MS: ${msVal} | F: ${fVal} | P: ${pVal} [${sig}]`);
          });
        }
      }
    }
  }

  if (trial.Conclusion) lines.push(sep, 'CONCLUSION', sep, trial.Conclusion);
  if (trial.Notes)      lines.push(sep, 'NOTES', sep, trial.Notes);
  lines.push(sep, `Generated: ${new Date().toLocaleString()}`, '═'.repeat(60));

  const text = lines.filter(l => l !== null).join('\n');
  dlBlob(new Blob([text], { type: 'text/plain' }),
    `${repConfig.config.name}_Field_Report_${safeName(trial.FormulationName)}_${trial.Date || 'nodate'}.txt`);
  toast(`${repConfig.config.name} Field report downloaded`, 'success');
}

// ═════════════════════════════════════════════════════════════════════════════

//  EXPORT 8 — exportHtmlReport  (standalone printable HTML, same as legacy)
// ═════════════════════════════════════════════════════════════════════════════
export function exportHtmlReport(trial, projectName = '') {
  const repConfig = getReportConfig(trial);
  const categoryId = repConfig.cat;
  const primaryHex = repConfig.config.color?.hex || '#0d9488';
  const isVigor = (categoryId === 'nutrition' || categoryId === 'biostimulant');
  const hasYield = parseFloat(trial.YieldValue || trial.Yield || 0) > 0;
  let sectionMetricLabel = `${repConfig.primaryMetricLabel} (${repConfig.primaryMetricUnit})`;
  let metricColHeader = `${repConfig.primaryMetricLabel} (${repConfig.primaryMetricUnit})`;
  if (isVigor) {
    if (hasYield) {
      sectionMetricLabel = 'Comparative Yield Improvement (%)';
      metricColHeader = 'Yield Improvement (%)';
    } else {
      sectionMetricLabel = 'Comparative Vigor Improvement (%)';
      metricColHeader = 'Visual Vigor Rating (0–10)';
    }
  }

  toast(`Generating HTML report…`, 'info');

  const efficacy = validateEfficacy(safeJsonParse(trial.EfficacyDataJSON, []));
  const photos   = safeJsonParse(trial.PhotoURLs, []);
  const weedPhotos = safeJsonParse(trial.WeedPhotosJSON, []);
  const wce      = calcWCE(efficacy, categoryId, trial);
  const isFinalized = trial.IsCompleted === true || trial.IsCompleted === 'true';
  const dataFields = getAllTrialDataFields(trial);

  const badgeColor = { Excellent: '#10b981', Good: '#3b82f6', Fair: '#f59e0b', Poor: '#ef4444', Control: '#8b5cf6' }[trial.Result] || '#6b7280';

  const photoHtml = photos.map((p, i) => {
    const src = photoSrc(p); if (!src) return '';
    const label = p.label || `Photo ${i + 1}`;
    const date  = p.date ? formatPhotoDate(p.date) : '';
    return `<div style="break-inside:avoid;display:inline-block;margin:6px;vertical-align:top;width:180px;">
      <img src="${src}" style="width:180px;height:135px;object-fit:cover;border-radius:8px;border:1px solid #e2e8f0;" onerror="this.style.display='none'" />
      <p style="font-size:11px;color:#475569;margin:4px 0 0;">${label}</p>
      ${date ? `<p style="font-size:10px;color:#94a3b8;margin:2px 0 0;">${date}</p>` : ''}
    </div>`;
  }).join('');

  const weedPhotoHtml = weedPhotos.map((p) => {
    const src = photoSrc(p); if (!src) return '';
    const best = p.identifications?.[0];
    return `<div style="display:flex;gap:16px;align-items:flex-start;margin-bottom:16px;padding:12px;background:#f8fafc;border-radius:8px;">
      <img src="${src}" style="width:100px;height:100px;object-fit:cover;border-radius:8px;" onerror="this.style.display='none'" />
      <div>
         <p style="font-weight:700;font-size:14px;margin:0;">${best?.name || 'Unknown Species'}</p>
         <p style="font-size:12px;color:#64748b;margin:4px 0;">Common: ${best?.commonNames?.[0] || '—'}</p>
         <p style="font-size:12px;color:#64748b;margin:0;">Confidence: ${best?.confidence ? (best.confidence * 100).toFixed(1) + '%' : 'N/A'}</p>
      </div>
    </div>`;
  }).join('');

  const timelineData = getTimelineData(efficacy, categoryId, trial);
  const obsHeadersHtml = timelineData.headers.map(h => `<th>${h}</th>`).join('');
  const obsRowsHtml = timelineData.rows.map(row => `
    <tr>
      ${row.map((val, idx) => {
        if (timelineData.headers[idx] === 'Status') {
          const sc = { Excellent: '#10b981', Good: '#3b82f6', Fair: '#f59e0b', Poor: '#ef4444' }[val] || '#6b7280';
          return `<td style="color:${sc};font-weight:600;">${val}</td>`;
        }
        return `<td>${val}</td>`;
      }).join('')}
    </tr>
  `).join('');

  const wceRows = wce.map(w => {
    const obsUnit = isVigor ? '/10' : repConfig.primaryMetricUnit;
    const valueUnit = (isVigor && !hasYield) ? '' : '%';
    return `<tr>
    <td>${w.species}</td><td>${w.initialCover.toFixed(1)}${obsUnit}</td>
    <td>${w.finalCover.toFixed(1)}${obsUnit}</td>
    <td style="font-weight:700;color:${w.wce >= 80 ? '#10b981' : w.wce >= 60 ? '#3b82f6' : w.wce >= 40 ? '#f59e0b' : '#ef4444'};">${w.wce.toFixed(1)}${valueUnit}</td>
  </tr>`;
  }).join('');

  const slHtml = formatSoilProfile(dataFields.soil);
  const soilHtml = (dataFields.soil && slHtml && slHtml !== '—') ? `
    <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:14px;margin-bottom:16px;">
      <p style="font-weight:700;color:#92400e;margin:0 0 6px;">Soil Profile (0-30 cm)</p>
      <p style="margin:0;font-size:13px;">${slHtml}</p>
    </div>` : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Trial Report — ${trial.FormulationName}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; padding: 0; color: #1e293b; background: #f8fafc; }
    .cover { background: linear-gradient(135deg, ${primaryHex}, ${primaryHex}dd); color: #fff; padding: 48px 40px; }
    .cover h1 { font-size: 32px; margin: 0 0 8px; }
    .cover p { font-size: 16px; margin: 4px 0; opacity: 0.9; }
    .badge { display: inline-block; padding: 4px 14px; border-radius: 999px; font-weight: 700; font-size: 14px; color: #fff; background: ${badgeColor}; margin-top: 12px; }
    .content { max-width: 900px; margin: 0 auto; padding: 32px 24px; }
    .section { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; margin-bottom: 20px; }
    .section h2 { font-size: 16px; color: ${primaryHex}; margin: 0 0 14px; border-bottom: 2px solid ${primaryHex}; padding-bottom: 6px; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 24px; }
    .meta-item { font-size: 13px; } .meta-item strong { color: #475569; display: block; font-size: 11px; text-transform: uppercase; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { background: ${primaryHex}; color: #fff; padding: 8px 10px; text-align: left; }
    td { padding: 7px 10px; border-bottom: 1px solid #f1f5f9; }
    tr:nth-child(even) td { background: #f8fafc; }
    .weather { background: #f1f5f9; border-radius: 8px; padding: 12px; display: flex; gap: 20px; flex-wrap: wrap; font-size: 13px; }
    .weather span { display: flex; align-items: center; gap: 6px; }
    @media print {
      body { background: #fff; }
      .no-print { display: none; }
      .section { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="cover">
    <h1>${trial.FormulationName || `${repConfig.config.name} Trial Report`}</h1>
    <p>Investigator: ${trial.InvestigatorName || '—'} &nbsp;|&nbsp; Date: ${fmtDate(trial.Date)} &nbsp;|&nbsp; Location: ${trial.Location || '—'}</p>
    ${projectName ? `<p>Project: ${projectName}</p>` : ''}
    <div class="badge">${trial.Result || 'Pending'}</div>
    ${isFinalized ? '<div class="badge" style="background:#8b5cf6;margin-left:6px;">Finalized</div>' : ''}
  </div>
  <div class="content">
    <div class="section">
      <h2>Trial Details</h2>
      <div class="meta-grid">
        <div class="meta-item"><strong>Trial ID</strong>${trial.ID || '—'}</div>
        <div class="meta-item"><strong>Formulation</strong>${trial.FormulationName || '—'}</div>
        <div class="meta-item"><strong>Investigator</strong>${trial.InvestigatorName || '—'}</div>
        <div class="meta-item"><strong>Application Date</strong>${fmtDate(trial.Date)}</div>
        <div class="meta-item"><strong>Location</strong>${trial.Location || '—'}</div>
        <div class="meta-item"><strong>Dosage</strong>${trial.Dosage || '—'}</div>
        <div class="meta-item"><strong>${dataFields.cropLabel}</strong>${dataFields.crop}</div>
        <div class="meta-item"><strong>Yield</strong>${dataFields.yieldValue}</div>
        <div class="meta-item"><strong>App Timing</strong>${dataFields.applicationTiming}</div>
        <div class="meta-item"><strong>Growth Stage</strong>${dataFields.cropStage}</div>
        <div class="meta-item"><strong>BBCH Code</strong>${dataFields.bbchCode}</div>
        <div class="meta-item"><strong>App Method</strong>${dataFields.applicationMethod}</div>
        <div class="meta-item"><strong>Spray Volume</strong>${dataFields.sprayVolume}</div>
        <div class="meta-item"><strong>Nozzle</strong>${dataFields.nozzle}</div>
        <div class="meta-item"><strong>Target ${repConfig.targetLabel}</strong>${repConfig.targetValue || '—'}</div>
        <div class="meta-item"><strong>Result</strong>${trial.Result || 'Pending'}</div>
        <div class="meta-item"><strong>Replication</strong>${trial.Replication || '—'}</div>
        <div class="meta-item"><strong>Plot #</strong>${trial.PlotNumber || '—'}</div>
      </div>
    </div>

    ${trial.Temperature ? `
    <div class="section">
      <h2>Weather on Application Day</h2>
      <div class="weather">
        <span>🌡️ Temp: <strong>${trial.Temperature}°C</strong></span>
        <span>💧 Humidity: <strong>${trial.Humidity || '—'}%</strong></span>
        <span>💨 Wind: <strong>${trial.Windspeed || '—'} km/h</strong></span>
        <span>🌧️ Rain: <strong>${trial.Rain || '—'} mm</strong></span>
        ${trial.DewPoint ? `<span>💧 Dew Point: <strong>${trial.DewPoint}°C</strong></span>` : ''}
        ${trial.CloudCover ? `<span>☁️ Cloud Cover: <strong>${trial.CloudCover}%</strong></span>` : ''}
        ${trial.Sunlight ? `<span>☀️ Solar Radiation: <strong>${trial.Sunlight} W/m²</strong></span>` : ''}
      </div>
    </div>` : ''}

    ${soilHtml ? `<div class="section"><h2>Soil Profile</h2>${soilHtml}</div>` : ''}

    ${efficacy.length ? `
    <div class="section">
      <h2>Efficacy Observations</h2>
      <table>
        <thead>
          <tr>${obsHeadersHtml}</tr>
        </thead>
        <tbody>${obsRowsHtml}</tbody>
      </table>
    </div>` : ''}

    ${wce.length ? `
    <div class="section">
      <h2>${sectionMetricLabel}</h2>
      <table><thead><tr><th>${repConfig.targetLabel}</th><th>Initial ${repConfig.primaryObsLabel}</th><th>Final ${repConfig.primaryObsLabel}</th><th>${metricColHeader}</th></tr></thead>
      <tbody>${wceRows}</tbody></table>
      ${categoryId === 'herbicide' ? `<p style="font-size:11px;font-style:italic;color:#64748b;margin-top:8px;">*Note: Total cover represents estimated canopy cover of the plot, not the mathematical sum of individual species covers.</p>` : ''}
    </div>` : ''}



    ${(() => {
      const allTrials = getBackupTrials();
      const projectTrials = allTrials.filter(t => t.ProjectID && trial.ProjectID && String(t.ProjectID) === String(trial.ProjectID));
      const replicationsCount = Math.max(...projectTrials.map(t => parseInt(t.Replication) || 1), projectTrials.length);

      if (replicationsCount < 3) return '';

      const primaryField = getPrimaryObservationField(categoryId);
      const metricLabel = repConfig.primaryMetricKey;

      // Group by treatment
      const treatments = {};
      projectTrials.forEach(t => {
        const trt = t.FormulationName || 'Untreated Check';
        if (!treatments[trt]) treatments[trt] = [];
        const stEff = validateEfficacy(safeJsonParse(t.EfficacyDataJSON, []));
        if (stEff.length) {
          const lastVal = getObservationPrimaryValue(categoryId, stEff[stEff.length - 1]);
          if (lastVal !== null && lastVal !== undefined && !isNaN(lastVal)) {
            treatments[trt].push(lastVal);
          }
        }
      });

      const descRows = [];
      Object.entries(treatments).forEach(([trt, vals]) => {
        const n = vals.length;
        if (n === 0) return;
        const mean = vals.reduce((a, b) => a + b, 0) / n;
        let sd = 0, se = 0, cv = 0;
        if (n > 1) {
          const squaredDiffs = vals.map(v => Math.pow(v - mean, 2));
          const variance = squaredDiffs.reduce((a, b) => a + b, 0) / (n - 1);
          sd = Math.sqrt(variance);
          cv = mean > 0 ? (sd / mean) * 100 : 0;
          se = sd / Math.sqrt(n);
        }
        const tCrit = n > 1 ? getStudentTCritical(0.05, n - 1) : 0;
        const ci_lower = mean - (tCrit * se);
        const ci_upper = mean + (tCrit * se);
        descRows.push({
          treatment: trt,
          meanSE: `${mean.toFixed(2)} ± ${se.toFixed(2)}`,
          sd: sd.toFixed(2),
          cv: cv.toFixed(1) + '%',
          ciRange: `${ci_lower.toFixed(2)}–${ci_upper.toFixed(2)}`,
          n,
          meanVal: mean
        });
      });

      const descHtmlRows = descRows.map(r => `
        <tr>
          <td><b>${r.treatment}</b></td>
          <td>${r.meanSE}</td>
          <td>${r.sd}</td>
          <td>${r.cv}</td>
          <td>${r.ciRange}</td>
          <td>${r.n}</td>
        </tr>
      `).join('');

      const trialDesign = trial.TrialDesign || trial.Design || 'RCBD';
      const design = /CRD/i.test(trialDesign) ? 'CRD' : 'RCBD';
      const anova = performANOVA(projectTrials, { metric: primaryField, design });

      let anovaHtml = '';
      let tukeyHtml = '';

      if (anova && !anova.error && anova.anovaTable) {
        const anovaRows = anova.anovaTable.source.map((src, i) => {
          const pVal = anova.anovaTable.p[i];
          const sig = pVal !== null && pVal !== undefined ? (pVal < 0.01 ? '**' : pVal < 0.05 ? '*' : 'ns') : '';
          return `
            <tr>
              <td>${src}</td>
              <td>${anova.anovaTable.df[i] ?? '—'}</td>
              <td>${anova.anovaTable.ss[i]?.toFixed(2) ?? '—'}</td>
              <td>${anova.anovaTable.ms[i]?.toFixed(2) ?? '—'}</td>
              <td>${anova.anovaTable.f[i]?.toFixed(2) ?? '—'}</td>
              <td>${pVal !== null && pVal !== undefined ? pVal.toFixed(4) : '—'}</td>
              <td style="font-weight:bold;color:${sig === 'ns' ? '#6b7280' : '#b91c1c'};">${sig}</td>
            </tr>
          `;
        }).join('');

        anovaHtml = `
          <h3 style="font-size:14px;color:#475569;margin-top:20px;margin-bottom:8px;">ANOVA (Analysis of Variance) Table</h3>
          <table>
            <thead>
              <tr><th>Source of Variation</th><th>DF</th><th>SS</th><th>MS</th><th>F-Value</th><th>P-Value</th><th>Sig.</th></tr>
            </thead>
            <tbody>${anovaRows}</tbody>
          </table>
        `;

        const hasSignificantEffect = anova.isTwoWay ? (anova.factorA?.p < 0.05 || anova.factorB?.p < 0.05 || anova.interaction?.p < 0.05) : (anova.pValue < 0.05);
        if (hasSignificantEffect) {
          const tukey = performTukeyHSD(projectTrials, { metric: primaryField, anova });
          if (tukey && tukey.groups) {
            const tukeyRows = descRows.map(r => {
              const letter = tukey.groups[r.treatment] || 'a';
              return `
                <tr>
                  <td><b>${r.treatment}</b></td>
                  <td>${r.meanVal.toFixed(2)}</td>
                  <td style="font-weight:bold;color:${primaryHex};">${letter}</td>
                </tr>
              `;
            }).join('');

            tukeyHtml = `
              <h3 style="font-size:14px;color:#475569;margin-top:20px;margin-bottom:8px;">Tukey HSD Multiple Comparisons (Letter Grouping)</h3>
              <table>
                <thead>
                  <tr><th>Treatment</th><th>Mean Efficacy</th><th>Tukey Significance Letter</th></tr>
                </thead>
                <tbody>${tukeyRows}</tbody>
              </table>
            `;
          }
        } else {
          tukeyHtml = `<p style="font-size:12px;color:#64748b;font-style:italic;margin-top:12px;">Tukey HSD post-hoc groupings skipped because ANOVA treatment factor is not statistically significant (p >= 0.05).</p>`;
        }
      }

      // Secondary Yield ANOVA
      let yieldHtml = '';
      if (categoryId === 'nutrition' || categoryId === 'biostimulant') {
        const hasYield = projectTrials.some(t => t.YieldValue || t.Yield);
        if (hasYield) {
          const yieldTreatments = {};
          projectTrials.forEach(t => {
            const trt = t.FormulationName || 'Untreated Check';
            if (!yieldTreatments[trt]) yieldTreatments[trt] = [];
            const yVal = parseFloat(t.YieldValue || t.Yield);
            if (!isNaN(yVal)) yieldTreatments[trt].push(yVal);
          });

          const yieldDescRows = [];
          Object.entries(yieldTreatments).forEach(([trt, vals]) => {
            const n = vals.length;
            if (n === 0) return;
            const mean = vals.reduce((a, b) => a + b, 0) / n;
            let sd = 0, se = 0, cv = 0;
            if (n > 1) {
              const squaredDiffs = vals.map(v => Math.pow(v - mean, 2));
              const variance = squaredDiffs.reduce((a, b) => a + b, 0) / (n - 1);
              sd = Math.sqrt(variance);
              cv = mean > 0 ? (sd / mean) * 100 : 0;
              se = sd / Math.sqrt(n);
            }
            const tCritY = n > 1 ? getStudentTCritical(0.05, n - 1) : 0;
            const ci_lower = mean - (tCritY * se);
            const ci_upper = mean + (tCritY * se);
            yieldDescRows.push({
              treatment: trt,
              meanSE: `${mean.toFixed(2)} ± ${se.toFixed(2)}`,
              sd: sd.toFixed(2),
              cv: cv.toFixed(1) + '%',
              ciRange: `${ci_lower.toFixed(2)}–${ci_upper.toFixed(2)}`,
              n
            });
          });

          const yieldDescHtml = yieldDescRows.map(r => `
            <tr>
              <td><b>${r.treatment}</b></td>
              <td>${r.meanSE}</td>
              <td>${r.sd}</td>
              <td>${r.cv}</td>
              <td>${r.ciRange}</td>
              <td>${r.n}</td>
            </tr>
          `).join('');

          const mockTrials = projectTrials.map(t => {
            const yieldVal = parseFloat(t.YieldValue || t.Yield || 0);
            return {
              ...t,
              EfficacyDataJSON: JSON.stringify([{ daa: 999, yield: yieldVal }])
            };
          });

          const yieldAnova = performANOVA(mockTrials, { metric: 'yield', daa: 999, design });
          let yieldAnovaHtml = '';
          if (yieldAnova && !yieldAnova.error && yieldAnova.anovaTable) {
            const yieldAnovaRows = yieldAnova.anovaTable.source.map((src, i) => {
              const pVal = yieldAnova.anovaTable.p[i];
              const sig = pVal !== null && pVal !== undefined ? (pVal < 0.01 ? '**' : pVal < 0.05 ? '*' : 'ns') : '';
              return `
                <tr>
                  <td>${src}</td>
                  <td>${yieldAnova.anovaTable.df[i] ?? '—'}</td>
                  <td>${yieldAnova.anovaTable.ss[i]?.toFixed(2) ?? '—'}</td>
                  <td>${yieldAnova.anovaTable.ms[i]?.toFixed(2) ?? '—'}</td>
                  <td>${yieldAnova.anovaTable.f[i]?.toFixed(2) ?? '—'}</td>
                  <td>${pVal !== null && pVal !== undefined ? pVal.toFixed(4) : '—'}</td>
                  <td style="font-weight:bold;color:${sig === 'ns' ? '#6b7280' : '#b91c1c'};">${sig}</td>
                </tr>
              `;
            }).join('');

            yieldAnovaHtml = `
              <h3 style="font-size:14px;color:#475569;margin-top:20px;margin-bottom:8px;">Crop Yield ANOVA Table</h3>
              <table>
                <thead>
                  <tr><th>Source of Variation</th><th>DF</th><th>SS</th><th>MS</th><th>F-Value</th><th>P-Value</th><th>Sig.</th></tr>
                </thead>
                <tbody>${yieldAnovaRows}</tbody>
              </table>
            `;
          }

          yieldHtml = `
            <hr style="border:0;border-top:1px solid #e2e8f0;margin:24px 0;" />
            <h3 style="font-size:15px;color:${primaryHex};margin-bottom:8px;">Crop Yield Descriptive Statistics</h3>
            <table>
              <thead>
                <tr><th>Treatment / Formulation</th><th>Yield Mean ± SE</th><th>SD</th><th>CV%</th><th>95% Confidence Interval</th><th>Replications</th></tr>
              </thead>
              <tbody>${yieldDescHtml}</tbody>
            </table>
            ${yieldAnovaHtml}
          `;
        }
      }

      return `
      <div class="section">
        <h2>Descriptive Statistics & ANOVA (${metricLabel})</h2>
        <table>
          <thead>
            <tr><th>Treatment / Formulation</th><th>Efficacy Mean ± SE</th><th>SD</th><th>CV%</th><th>95% Confidence Interval</th><th>Replications</th></tr>
          </thead>
          <tbody>${descHtmlRows}</tbody>
        </table>
        ${anovaHtml}
        ${tukeyHtml}
        ${yieldHtml}
      </div>`;
    })()}

    ${trial.Conclusion ? `<div class="section"><h2>Conclusion</h2><p style="margin:0;line-height:1.7;">${trial.Conclusion}</p></div>` : ''}
    ${trial.Notes      ? `<div class="section"><h2>Notes</h2><p style="margin:0;line-height:1.7;">${trial.Notes}</p></div>` : ''}

    ${photos.length ? `<div class="section"><h2>Field Photos (${photos.length})</h2><div>${photoHtml}</div></div>` : ''}
    ${weedPhotos.length ? `<div class="section"><h2>${
      categoryId === 'herbicide' ? 'Weed Identification Record' :
      categoryId === 'fungicide' ? 'Disease Identification Record' :
      categoryId === 'pesticide' ? 'Pest Identification Record' :
      'Target Identification Record'
    }</h2>${weedPhotoHtml}</div>` : ''}

    <p style="text-align:center;color:#94a3b8;font-size:12px;margin-top:24px;">Generated ${new Date().toLocaleString()} — ${repConfig.config.name} Trial Manager</p>
  </div>
  <script>window.onload = () => { const b = document.createElement('button'); b.textContent = '🖨️ Print / Save PDF'; b.className = 'no-print'; b.style = 'position:fixed;bottom:20px;right:20px;background:${primaryHex};color:#fff;border:none;padding:12px 20px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,0.2);z-index:9999;'; b.onclick = () => window.print(); document.body.appendChild(b); };</script>
</body>
</html>`;

  dlBlob(new Blob([html], { type: 'text/html' }),
    `Trial_HTML_${safeName(trial.FormulationName)}_${trial.Date || 'nodate'}.html`);
  toast(`${repConfig.config.name} HTML report downloaded`, 'success');
}


//  EXPORT 9 — shareTrial  (Web Share API or clipboard)
// ═════════════════════════════════════════════════════════════════════════════
export function shareTrial(trial) {
  const categoryId = trial.Category || 'herbicide';
  const repConfig = getReportConfig(trial);
  
  const efficacy = validateEfficacy(safeJsonParse(trial.EfficacyDataJSON, []));
  const wce = calcWCE(efficacy, categoryId, trial);
  const metricLabel = repConfig.primaryMetricKey;
  
  let metricText = '';
  if (wce.length) {
    metricText = `\n${metricLabel}: ` + wce.map(w => `${w.species} ${w.wce.toFixed(1)}%`).join(', ');
  }
  
  const text = `${repConfig.config.name} Trial: ${trial.FormulationName}
Date: ${fmtDate(trial.Date)}
Location: ${trial.Location || '—'}
Dosage: ${trial.Dosage || '—'}
Target ${repConfig.targetLabel}: ${repConfig.targetValue || '—'}
Result: ${trial.Result || 'Pending'}${metricText}
${trial.Conclusion ? '\nConclusion: ' + trial.Conclusion : ''}`.trim();

  if (navigator.share) {
    navigator.share({ title: `Trial: ${trial.FormulationName}`, text }).catch((err) => logger.warn('[TrialReports] Share dismissed or failed:', err?.message || err));
  } else {
    navigator.clipboard?.writeText(text)
      .then(() => toast('Trial details copied to clipboard', 'success'))
      .catch(() => toast('Copy failed', 'error'));
  }
}


//  EXPORT 10 — exportTrialDocx  (Word .docx — matches legacy DOC No Ing. / DOC w/ Ing.)
// ═════════════════════════════════════════════════════════════════════════════

export function exportMasterCSV(project, subTrials) {
  const categoryId = project.Category || (subTrials[0]?.Category) || 'herbicide';
  const repConfig = getReportConfig({ Category: categoryId });

  // Gather active observation fields for these categories
  const obsFields = [];
  const config = getCategoryConfig(categoryId);
  config.observationFields?.forEach(f => {
    if (f.key !== 'weedDetails' && !obsFields.some(x => x.key === f.key)) {
      obsFields.push(f);
    }
  });

  const specificFields = [];
  config.specificFields?.forEach(f => {
    const isSharedOrTarget = [
      'WeedSpecies', 'DiseaseTarget', 'PestTarget', 'NutrientType', 'BiostimulantType',
      'YieldValue', 'Yield', 'ApplicationMethod', 'CropStageAtApplication', 'CropStage'
    ].includes(f.key);
    if (!isSharedOrTarget && !specificFields.some(x => x.key === f.key)) {
      specificFields.push(f);
    }
  });

  // Perform ANOVA & Tukey HSD to get grouping letters
  const trialDesign = project.TrialDesign || project.Design || 'RCBD';
  const design = /CRD/i.test(trialDesign) ? 'CRD' : 'RCBD';
  const primaryField = getPrimaryObservationField(categoryId);
  const anova = performANOVA(subTrials, { metric: primaryField, design });
  const tukey = (anova && !anova.error) ? performTukeyHSD(subTrials, { metric: primaryField, anova }) : null;
  const tukeyGroups = tukey?.groups || {};

  // For NUE comparison
  const treatments = {};
  subTrials.forEach(t => {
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
  let controlMean = 0;
  if (controlName) {
    const cVals = treatments[controlName] || [];
    controlMean = cVals.length ? cVals.reduce((a,b)=>a+b, 0)/cVals.length : 0;
  }

  // Gather active design parameters
  const designFields = [];
  if (trialDesign === 'PotTrial' || trialDesign === 'rcbd-pot') {
    designFields.push(
      { key: 'PotRow', label: 'Pot Row' },
      { key: 'PotCol', label: 'Pot Column' },
      { key: 'PotLabel', label: 'Pot Label' },
      { key: 'PotLayout', label: 'Pot Layout' },
      { key: 'PotObsMode', label: 'Pot Observation Mode' }
    );
  }
  if (trialDesign === 'Split-Plot' || trialDesign === 'Strip-Plot') {
    designFields.push(
      { key: 'MainFactor', label: 'Main Factor' },
      { key: 'SubFactor', label: 'Sub Factor' }
    );
  }
  if (trialDesign === 'Lattice') {
    designFields.push(
      { key: 'SubBlockID', label: 'Sub-Block ID' }
    );
  }

  const header = [
    'Master Project', 'Sub-Trial ID', 'Category', 'Formulation', 'Replication', 'Plot #', 
    'Location', 'Dosage', 'Crop', 'Yield', 'Application Timing', 'Growth Stage', 'BBCH Code', 'App Method', 'Spray Vol (L/ha)', 'Nozzle',
    'Soil pH', 'Soil Clay %', 'Soil Sand %', 'Soil OC', 'Soil Texture', 'Soil N (ppm)', 'Soil P (ppm)', 'Soil K (ppm)', 'Soil CEC', 'Soil Moisture %',
    'Trial Design'
  ];

  // Add design specific fields to header
  designFields.forEach(f => {
    header.push(f.label);
  });

  header.push(
    repConfig.targetLabel, 'Overall Result', 'Trial Status'
  );

  // Add category specific fields to header
  specificFields.forEach(f => {
    header.push(f.label);
  });

  header.push(
    'Tukey Grouping', 'AUDPC', 'Root-to-Shoot Ratio', 'NUE',
    'DAA', 'Obs Date'
  );

  // Dynamic observation fields
  obsFields.forEach(f => {
    header.push(f.label);
  });

  if (categoryId === 'herbicide') {
    header.push('Herbicide Species Detail', 'Herbicide Species Cover %');
  }

  header.push('Obs Status', 'Temp (°C)', 'Humidity (%)', 'Wind (km/h)', 'Rain (mm)', 'Notes');

  const rows = [];
  subTrials.forEach(st => {
    const dataFields = getAllTrialDataFields(st, { projects: [project] });
    const trialConfig = getReportConfig(st);
    const efficacy = validateEfficacy(safeJsonParse(st.EfficacyDataJSON, []));
    const isCompletedStr = (st.IsCompleted === true || st.IsCompleted === 'true') ? 'Finalized' : 'Ongoing';

    // Calculate sub-trial level indices
    const audpcVal = categoryId === 'fungicide' ? calculateAUDPC(efficacy, 'diseaseSeverity') : '';
    
    let nueVal = '';
    if (categoryId === 'nutrition' && controlName && st.FormulationName !== controlName) {
      const tVals = treatments[st.FormulationName] || [];
      const tMean = tVals.length ? tVals.reduce((a,b)=>a+b, 0)/tVals.length : 0;
      const dosage = parseFloat(st.Dosage || 1);
      nueVal = calculateNUE(tMean, controlMean, dosage) ?? '';
    }

    const tGrouping = tukeyGroups[st.FormulationName || 'Untreated Check'] || 'a';

    const baseRow = [
      project.Name, st.ID, st.Category || 'herbicide', st.FormulationName, st.Replication || 'R1', st.PlotNumber || '',
      st.Location || '', st.Dosage || '', dataFields.crop, dataFields.yieldValue, dataFields.applicationTiming, dataFields.cropStage, dataFields.bbchCode,
      dataFields.applicationMethod, dataFields.sprayVolume, dataFields.nozzle,
      dataFields.soil?.ph || '', dataFields.soil?.clay || '', dataFields.soil?.sand || '', dataFields.soil?.organicCarbon || '', dataFields.soil?.texture || '',
      dataFields.soil?.nitrogen || '', dataFields.soil?.phosphorus || '', dataFields.soil?.potassium || '', dataFields.soil?.cec || '', dataFields.soil?.moisture || '',
      st.TrialDesign || st.Design || 'RCBD'
    ];

    // Push design fields values
    designFields.forEach(f => {
      if (f.key === 'PotLayout') {
        baseRow.push(st.PotLayout || project?.PotLayout || '-');
      } else if (f.key === 'PotObsMode') {
        baseRow.push(st.PotObsMode || project?.PotObsMode || '-');
      } else {
        baseRow.push(st[f.key] !== undefined && st[f.key] !== null ? st[f.key] : '-');
      }
    });

    baseRow.push(
      trialConfig.targetValue, st.Result || 'Pending', isCompletedStr
    );

    // Push specific fields values
    specificFields.forEach(f => {
      baseRow.push(st[f.key] !== undefined && st[f.key] !== null ? st[f.key] : '');
    });

    baseRow.push(
      tGrouping, audpcVal, '', nueVal // placeholder for Root-to-Shoot which is observation-specific
    );

    if (efficacy.length) {
      const sortedObs = [...efficacy].sort((a, b) => (a.daa ?? 0) - (b.daa ?? 0));
      const baseObs = sortedObs.find(obs => (obs.daa ?? 0) === 0) || sortedObs[0];
      const baseVal = baseObs ? (getObservationPrimaryValue(trialConfig.cat, baseObs) ?? 0) : 0;

      efficacy.forEach(obs => {
        const obsDate = obs.date || '';
        const daa = obs.daa ?? '';

        // Calculate observation-specific indices
        const r2sVal = categoryId === 'biostimulant' ? (calculateRootToShoot(obs) ?? '') : '';

        // Let's determine rating / status
        const pVal = getObservationPrimaryValue(trialConfig.cat, obs) ?? 0;
        const status = calculateStatus(trialConfig.cat, pVal, baseVal);

        const temp = obs.weatherTemp ?? obs.temperature_2m ?? '';
        const hum = obs.weatherHumidity ?? obs.relative_humidity_2m ?? '';
        const wind = obs.weatherWind ?? obs.wind_speed_10m ?? '';
        const rain = obs.weatherRain ?? '';
        const notes = obs.notes || '';

        // Copy base row and fill Root-to-Shoot Ratio specifically
        const rowWithObsIndex = [...baseRow];
        rowWithObsIndex[header.indexOf('Root-to-Shoot Ratio')] = r2sVal;

        if (categoryId === 'herbicide') {
          const details = obs.weedDetails?.length ? obs.weedDetails : [{ species: 'Total', cover: getObservationPrimaryValue(trialConfig.cat, obs) ?? '' }];
          details.forEach(wd => {
            const row = [...rowWithObsIndex, daa, obsDate];
            obsFields.forEach(f => {
              if (f.key === 'weedCover') {
                row.push(getObservationPrimaryValue(trialConfig.cat, obs) ?? '');
              } else {
                const val = obs[f.key];
                row.push((val !== undefined && val !== null) ? val : '');
              }
            });
            row.push(wd.species || 'Total', wd.cover ?? '', status, temp, hum, wind, rain, notes);
            rows.push(row);
          });
        } else {
          const row = [...rowWithObsIndex, daa, obsDate];
          obsFields.forEach(f => {
            const val = obs[f.key];
            row.push((val !== undefined && val !== null) ? val : '');
          });
          row.push(status, temp, hum, wind, rain, notes);
          rows.push(row);
        }
      });
    } else {
      const row = [...baseRow, '', ''];
      obsFields.forEach(() => row.push(''));
      if (categoryId === 'herbicide') {
        row.push('', '');
      }
      row.push('', '', '', '', '', '');
      rows.push(row);
    }
  });

  const csv = [header, ...rows].map(r => r.map(c => {
    let val = String(c ?? '');
    val = val.replace(/[\u2013\u2014]/g, '-');
    return `"${val.replace(/"/g, '""')}"`;
  }).join(',')).join('\n');
  dlBlob(new Blob(["\uFEFF" + csv], { type: 'text/csv;charset=utf-8' }), `Master_Study_Export_${safeName(project.Name)}.csv`);
  toast('Master CSV exported!', 'success');
}

export function exportMasterHtml(project, subTrials, options = {}) {
  const { aiSummary = '', analysis = null } = options;
  const categoryId = project.Category || (subTrials[0]?.Category) || 'herbicide';
  const repConfig = getReportConfig({ Category: categoryId });
  const primaryHex = repConfig.config.color?.hex || '#0d9488';

  const analysisHtml = analysis && analysis.anova ? (() => {
    const anova = analysis.anova;
    
    // ANOVA table rows
    let anovaRows = '';
    if (anova.anovaTable) {
      anovaRows = anova.anovaTable.source.map((src, i) => {
        const dfVal = anova.anovaTable.df[i] ?? '—';
        const ssVal = anova.anovaTable.ss[i]?.toFixed(2) ?? '—';
        const msVal = anova.anovaTable.ms[i]?.toFixed(2) ?? '—';
        const fVal = anova.anovaTable.f[i]?.toFixed(2) ?? '—';
        const pVal = anova.anovaTable.p[i] !== null && anova.anovaTable.p[i] !== undefined ? anova.anovaTable.p[i].toFixed(4) : '—';
        const sig = anova.anovaTable.p[i] !== null && anova.anovaTable.p[i] !== undefined ? (anova.anovaTable.p[i] < 0.01 ? '**' : anova.anovaTable.p[i] < 0.05 ? '*' : 'ns') : '';
        return `
          <tr>
            <td>${src}</td>
            <td>${dfVal}</td>
            <td>${ssVal}</td>
            <td>${msVal}</td>
            <td>${fVal}</td>
            <td>${pVal}</td>
            <td style="font-weight:bold;color:${sig === 'ns' ? '#6b7280' : '#b91c1c'};">${sig}</td>
          </tr>
        `;
      }).join('');
    }

    // Tukey post-hoc table rows (sorted descending by mean)
    let postHocHtml = '';
    if (analysis.postHoc?.groups) {
      const sortedTukey = Object.entries(anova.treatmentMeans || {})
        .map(([trt, val]) => ({
          trt,
          val,
          letter: analysis.postHoc.groups[trt] || 'a'
        }))
        .sort((a, b) => b.val - a.val);

      const tukeyRows = sortedTukey.map(r => `
        <tr>
          <td><b>${r.trt}</b></td>
          <td>${r.val.toFixed(2)}</td>
          <td style="font-weight:bold;color:${primaryHex};">${r.letter}</td>
        </tr>
      `).join('');

      postHocHtml = `
        <h3 style="font-size:14px;color:#475569;margin-top:20px;margin-bottom:8px;">Tukey HSD Multiple Comparisons (Letter Grouping)</h3>
        <table>
          <thead>
            <tr>
              <th>Treatment</th>
              <th>Mean Efficacy</th>
              <th>Tukey Significance Letter</th>
            </tr>
          </thead>
          <tbody>${tukeyRows}</tbody>
        </table>
      `;
    }

    // Dunnett's test table rows
    let dunnettHtml = '';
    const controlName = Object.keys(anova.treatmentMeans || {}).find(f => 
      f?.toLowerCase().includes('control') || 
      f?.toLowerCase().includes('untreated') ||
      f?.toLowerCase().includes('check') ||
      f?.toLowerCase().includes('utc')
    );
    if (controlName && anova.significant) {
      const primaryField = getPrimaryObservationField(categoryId);
      const dunnett = performDunnettTest(subTrials, controlName, { metric: primaryField });
      if (dunnett && dunnett.comparisons && !dunnett.error) {
        const dunnettRows = dunnett.comparisons.map(c => `
          <tr>
            <td><b>${c.treatment}</b></td>
            <td>${c.treatmentMean.toFixed(2)}</td>
            <td>${c.controlMean.toFixed(2)}</td>
            <td>${c.difference.toFixed(2)}</td>
            <td>${c.tStatistic.toFixed(2)}</td>
            <td style="font-weight:bold;color:${c.significant ? '#b91c1c' : '#6b7280'};">${c.significant ? 'Significant (*)' : 'ns'}</td>
          </tr>
        `).join('');
        
        dunnettHtml = `
          <h3 style="font-size:14px;color:#475569;margin-top:20px;margin-bottom:8px;">Dunnett's Test vs. Control (${controlName})</h3>
          <table>
            <thead>
              <tr>
                <th>Treatment</th>
                <th>Mean</th>
                <th>Control Mean</th>
                <th>Difference</th>
                <th>t-Stat</th>
                <th>Significance (α=0.05)</th>
              </tr>
            </thead>
            <tbody>${dunnettRows}</tbody>
          </table>
        `;
      }
    }

    const getCvRating = (c) => {
      if (c < 10) return 'Excellent Precision';
      if (c <= 20) return 'Good Precision';
      if (c <= 30) return 'Acceptable Precision';
      return 'Poor Precision (High Variation)';
    };

    const cvVal = anova.cv ?? 0;
    const semVal = anova.semGlobal ?? 0;
    const cd5Val = anova.cd5 ?? 0;
    const cd1Val = anova.cd1 ?? 0;
    const balanceStatus = anova.balanceWarning ? 'Unbalanced Layout' : 'Balanced Layout';
    const outlierCount = anova.detectedOutliers?.length || 0;
    const outlierHandling = anova.detectedOutliers ? 'Flagged/Kept' : 'None';

    const qualityHtml = `
      <h3 style="font-size:14px;color:#475569;margin-top:20px;margin-bottom:8px;">Experimental Precision & Quality Certification</h3>
      <table style="width:100%;border-collapse:collapse;margin-bottom:12px;font-size:10pt;">
        <tr>
          <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;background:#f8fafc;width:25%;">Coefficient of Variation (CV%)</td>
          <td style="border:1px solid #cbd5e1;padding:6px;width:25%;">${cvVal.toFixed(2)}% (${getCvRating(cvVal)})</td>
          <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;background:#f8fafc;width:25%;">Design Balance Status</td>
          <td style="border:1px solid #cbd5e1;padding:6px;width:25%;">${balanceStatus}</td>
        </tr>
        <tr>
          <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;background:#f8fafc;">Global Standard Error (SEm±)</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">± ${semVal.toFixed(4)}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;background:#f8fafc;">Layout Configuration</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">${anova.treatments?.length || 0} Treatments × ${Math.max(1, Math.round(subTrials.length / (anova.treatments?.length || 1)))} Reps</td>
        </tr>
        <tr>
          <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;background:#f8fafc;">CD / LSD (5% Level)</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">${cd5Val.toFixed(4)}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;background:#f8fafc;">Outliers Detected</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">${outlierCount} plot(s)</td>
        </tr>
        <tr>
          <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;background:#f8fafc;">CD / LSD (1% Level)</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">${cd1Val.toFixed(4)}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;background:#f8fafc;">Outliers Status</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">${outlierHandling}</td>
        </tr>
      </table>
    `;

    let outlierLogHtml = '';
    if (anova.detectedOutliers && anova.detectedOutliers.length > 0) {
      outlierLogHtml = `
        <h3 style="font-size:12px;color:#475569;margin-top:12px;margin-bottom:6px;">Flagged Outliers Log</h3>
        <ul style="font-size:9.5pt;margin-bottom:12px;">
          ${anova.detectedOutliers.map(out => `<li>Treatment: <b>${out.treatment}</b> | Rep/Block: <b>${out.block}</b> | Observed Value: <b>${out.value}</b> | Residual Z-score: <b>${out.zScore.toFixed(2)}</b></li>`).join('')}
        </ul>
      `;
    }

    return `
      <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">Statistical Analysis Summary</h2>
      <p><strong>Analysis method:</strong> ${analysis.analysisMethod || 'ANOVA'}</p>
      <p><strong>Design:</strong> ${analysis.design || (anova.design || 'RCBD')}</p>
      <p><strong>ANOVA result:</strong> F = ${anova.fStatistic?.toFixed(2) || 'N/A'}, p = ${anova.pValue?.toFixed(4) || 'N/A'} (${anova.significant ? 'significant' : 'not significant'})</p>
      ${analysis.balanceWarning ? `<p style="color:#9a3412"><strong>Warning:</strong> ${analysis.balanceWarning}</p>` : ''}
      ${analysis.missingFinalWarning ? `<p style="color:#9a3412"><strong>Note:</strong> ${analysis.missingFinalWarning}</p>` : ''}
      
      <h3 style="font-size:14px;color:#475569;margin-top:20px;margin-bottom:8px;">ANOVA (Analysis of Variance) Table</h3>
      <table>
        <thead>
          <tr>
            <th>Source of Variation</th>
            <th>DF</th>
            <th>SS</th>
            <th>MS</th>
            <th>F-Value</th>
            <th>P-Value</th>
            <th>Sig.</th>
          </tr>
        </thead>
        <tbody>${anovaRows}</tbody>
      </table>
      ${qualityHtml}
      ${outlierLogHtml}
      ${postHocHtml}
      ${dunnettHtml}
    `;
  })() : '';

  const aiSummaryHtml = aiSummary ? `
    <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">AI Narrative Summary</h2>
    <div style="background:#f8fafc;border:1px solid #cbd5e1;padding:12px;margin-bottom:16px;white-space:pre-wrap;line-height:1.45;">${htmlItalicizeScientificNames(aiSummary.replace(/</g, '&lt;').replace(/>/g, '&gt;'))}</div>
  ` : '';

  const hasSoilInAnySubTrial = subTrials.some(st => {
    const stFields = getAllTrialDataFields(st, { projects: [project] });
    const s = formatSoilProfile(stFields.soil);
    return s && s !== '—';
  });

  const subTrialRowsHtml = subTrials.map(st => {
    const eff = validateEfficacy(safeJsonParse(st.EfficacyDataJSON, []));
    const wces = calcWCE(eff, categoryId, st);
    const wceList = wces.map(w => `${w.species}: ${w.wce.toFixed(0)}%`).join(', ') || 'N/A';
    const stFields = getAllTrialDataFields(st, { projects: [project] });

    return `<tr>
      <td style="border:1px solid #cbd5e1;padding:6px;"><b>${st.FormulationName || 'Untreated Check'}</b></td>
      <td style="border:1px solid #cbd5e1;padding:6px;">${st.Dosage || 'N/A'}</td>
      <td style="border:1px solid #cbd5e1;padding:6px;">${st.Replication || 'R1'}</td>
      <td style="border:1px solid #cbd5e1;padding:6px;">${st.Location || 'N/A'}</td>
      <td style="border:1px solid #cbd5e1;padding:6px;">${stFields.crop}</td>
      <td style="border:1px solid #cbd5e1;padding:6px;">${stFields.yieldValue}</td>
      <td style="border:1px solid #cbd5e1;padding:6px;">${stFields.applicationTiming} / ${stFields.cropStage}</td>
      ${hasSoilInAnySubTrial ? `<td style="border:1px solid #cbd5e1;padding:6px;">${formatSoilProfile(stFields.soil)}</td>` : ''}
      <td style="border:1px solid #cbd5e1;padding:6px;">${st.Result || 'Pending'}</td>
      <td style="border:1px solid #cbd5e1;padding:6px;">${wceList}</td>
    </tr>`;
  }).join('');

  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"/>
    <style>
      body { font-family: 'Segoe UI', Arial, sans-serif; color: #1e293b; margin: 40px; }
      h1 { font-size: 22pt; color: ${primaryHex}; margin-bottom: 4px; }
      p { margin: 4px 0; }
      table { border-collapse: collapse; width: 100%; margin-top: 12px; font-size: 10pt; }
      th { background-color: ${primaryHex}; color: white; border: 1px solid #cbd5e1; padding: 8px; text-align: left; }
      td { border: 1px solid #cbd5e1; padding: 8px; }
    </style>
  </head><body>
    <h1>Master Study Report: ${project.Name}</h1>
    <p style="font-size:11pt;color:#475569;">Crop: ${String(project.Crop || 'N/A').replace(/\s+/g, ' ').trim()} &nbsp;|&nbsp; Location: ${project.Location || 'N/A'} &nbsp;|&nbsp; Investigator: ${project.Investigator || 'N/A'}</p>

    <h2 style="color:${primaryHex};font-size:14pt;border-bottom:2px solid ${primaryHex};padding-bottom:4px;margin-top:24px;">Sub-Trials Overview</h2>
    <table>
      <thead>
        <tr>
          <th>Sub-Trial Spot</th>
          <th>Dosage</th>
          <th>Rep</th>
          <th>Location</th>
          <th>Crop</th>
          <th>Yield</th>
          <th>Timing / Stage</th>
          ${hasSoilInAnySubTrial ? '<th>Soil Profile</th>' : ''}
          <th>Result</th>
          <th>${repConfig.primaryMetricLabel} (${repConfig.primaryMetricKey})</th>
        </tr>
      </thead>
      <tbody>
        ${subTrialRowsHtml}
      </tbody>
    </table>
    ${aiSummaryHtml}
    ${analysisHtml}
    <p style="text-align:center;color:#94a3b8;font-size:9pt;margin-top:40px;">Generated ${new Date().toLocaleString()} — ${repConfig.config.name} Trial Manager</p>
  </body></html>`;

  dlBlob(new Blob([html], { type: 'text/html' }), `Master_Report_${safeName(project.Name)}.html`);
  toast('Master HTML Report downloaded!', 'success');
}

