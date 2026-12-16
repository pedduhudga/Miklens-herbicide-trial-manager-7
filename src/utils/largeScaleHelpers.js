import { safeJsonParse } from './helpers.js';
import { getObservationPrimaryValue } from './categoryConfig.js';
import { validateEfficacyData } from './analysisUtils.js';
import { toDatetimeLocal } from './dateUtils.js';

export function computeSummaryStats(values) {
  const n = values.length;
  if (n === 0) return { mean: 0, variance: 0, stdDev: 0, min: 0, max: 0, n: 0 };
  const mean = values.reduce((sum, v) => sum + v, 0) / n;
  if (n === 1) return { mean, variance: 0, stdDev: 0, min: mean, max: mean, n };
  const squaredDiffs = values.map(v => Math.pow(v - mean, 2));
  const variance = squaredDiffs.reduce((sum, v) => sum + v, 0) / (n - 1);
  const stdDev = Math.sqrt(variance);
  return { mean, variance, stdDev, min: Math.min(...values), max: Math.max(...values), n };
}

export function getSubTrialTreatmentLabel(trial) {
  const treatment = trial.FormulationName || 'Untreated Check';
  const dosageLabel = trial.Dosage ? ` @ ${trial.Dosage}` : '';
  return `${treatment}${dosageLabel}`;
}

export function getFinalObservationValue(trial, categoryId) {
  const efficacy = validateEfficacyData(safeJsonParse(trial.EfficacyDataJSON, []));
  if (!efficacy.length) return null;
  const sorted = efficacy.slice().sort((a, b) => (a.daa ?? 0) - (b.daa ?? 0));
  const latest = sorted[sorted.length - 1];
  const value = getObservationPrimaryValue(categoryId, latest);
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function buildAnalysisTrials(trials) {
  return trials.map(trial => ({
    ...trial,
    FormulationName: getSubTrialTreatmentLabel(trial)
  }));
}

export function summarizeSubTrialsByTreatment(subTrials, primaryField) {
  const groups = {};
  subTrials.forEach(trial => {
    const label = getSubTrialTreatmentLabel(trial);
    const value = getFinalObservationValue(trial, primaryField);
    if (value === null) return;
    if (!groups[label]) {
      groups[label] = { label, treatment: trial.FormulationName || 'Untreated Check', dosage: trial.Dosage || '', values: [], trials: [] };
    }
    groups[label].values.push(value);
    groups[label].trials.push(trial);
  });

  return Object.values(groups).map(group => {
    const stats = computeSummaryStats(group.values);
    return {
      treatment: group.treatment,
      dosage: group.dosage,
      label: group.label,
      values: group.values,
      n: stats.n,
      mean: stats.mean,
      sd: stats.stdDev,
      cv: stats.mean !== 0 ? Math.abs(stats.stdDev / stats.mean) * 100 : 0,
      entries: group.trials
    };
  });
}

export const emptySubTrialForm = () => ({
  FormulationName: '',
  InvestigatorName: '',
  Date: toDatetimeLocal(new Date()),
  Location: '',
  Dosage: '',
  Lat: '',
  Lon: '',
  WeedSpecies: '',
  Result: 'Pending',
  Notes: '',
  Conclusion: '',
  IsControl: false,
  IsStandardCheck: false,
  IsCompleted: false,
  Replication: '',
  PlotNumber: '',
  Temperature: '',
  Humidity: '',
  Windspeed: '',
  Rain: '',
  SoilPH: '',
  SoilClay: '',
  SoilSand: '',
  SoilOC: '',
  SoilTexture: '',
  ApplicationTiming: 'POST',
  WeedGrowthStage: 'Vegetative',
  EfficacyDataJSON: '[]',
  PhotoURLs: '[]',
  WeedPhotosJSON: '[]',
  AISummariesJSON: '{}'
});

export const emptyVisitForm = () => ({
  daa: '',
  date: new Date().toISOString().split('T')[0],
  weedCover: '',
  notes: '',
  weatherTemp: '',
  weatherHumidity: '',
  weatherWind: '',
  weatherRain: '',
  photoUrl: '',
  weedDetails: []
});
