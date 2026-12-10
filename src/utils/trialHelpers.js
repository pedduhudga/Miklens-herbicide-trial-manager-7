import { getCategoryConfig } from './categoryConfig.js';
import { toDatetimeLocal } from './dateUtils.js';

export const SCIENTIFIC_FOCUS_TAGS = [
  { value: 'Whole Canopy (Standard)', label: 'Whole Canopy (Standard)', hint: 'Hold the camera parallel to the ground to avoid perspective bias for ground cover.' },
  { value: 'Leaf Close-up (Top / Adaxial)', label: 'Leaf Close-up (Top / Adaxial)', hint: 'Ensure leaf is centered and in focus. Avoid casting shadows with your hand or device.' },
  { value: 'Leaf Close-up (Underside / Abaxial)', label: 'Leaf Close-up (Underside / Abaxial)', hint: 'Turn the leaf over and shield it from direct sunlight to capture spores, eggs, or mites clearly.' },
  { value: 'Leaf Close-up (New Growth)', label: 'Leaf Close-up (New Growth)', hint: 'Take a high-detail close-up of young leaves at the top of the plant to detect immobile deficiencies (Iron/Calcium).' },
  { value: 'Leaf Close-up (Old Growth)', label: 'Leaf Close-up (Old Growth)', hint: 'Take a high-detail close-up of mature leaves near the bottom of the plant to detect mobile deficiencies (Nitrogen/Potassium).' },
  { value: 'Stem / Meristem Close-up', label: 'Stem / Meristem Close-up', hint: 'Focus directly on stems, node junctions, or growing tips. Avoid hand shadows.' },
  { value: 'Fruit / Produce Close-up', label: 'Fruit / Produce Close-up', hint: 'Ensure fruits/produce are centered and in focus. Avoid extreme glare.' },
];

export const FOCUS_PREFIX_REGEX = /^(Plant \d+ \(Pot [A-Z]\)|Pot [a-zA-Z0-9_\-\s]+) - /;

export const RESULT_COLORS = {
  Excellent: 'bg-emerald-100 text-emerald-700',
  Good: 'bg-blue-100 text-blue-700',
  Fair: 'bg-amber-100 text-amber-700',
  Poor: 'bg-red-100 text-red-700',
  Control: 'bg-purple-100 text-purple-700',
};

export function getAutomaticPotPrefix(targetTrial, allTrials) {
  if (!targetTrial || !allTrials) return '';
  const treatmentName = targetTrial.FormulationName || targetTrial.FormulationID;
  if (!treatmentName) return '';

  const siblingTrials = allTrials.filter(t =>
    t.ProjectID === targetTrial.ProjectID &&
    (t.FormulationName === treatmentName || t.FormulationID === treatmentName)
  );

  const parseCoords = (label) => {
    if (!label) return { row: 999, col: 999, seq: 9999 };
    const rcMatch = label.match(/R(?:ow)?\s*(\d+)\s*C(?:ol)?\s*(\d+)/i);
    if (rcMatch) {
      return { row: parseInt(rcMatch[1], 10), col: parseInt(rcMatch[2], 10), seq: 9999 };
    }
    const seqMatch = label.match(/(?:P(?:ot)?\s*)?(\d+)/i);
    if (seqMatch) {
      return { row: 999, col: 999, seq: parseInt(seqMatch[1], 10) };
    }
    return { row: 999, col: 999, seq: 9999 };
  };

  const sortedSiblings = [...siblingTrials].sort((a, b) => {
    const aCoords = parseCoords(a.PotLabel);
    const bCoords = parseCoords(b.PotLabel);
    if (aCoords.row !== bCoords.row) return aCoords.row - bCoords.row;
    if (aCoords.col !== bCoords.col) return aCoords.col - bCoords.col;
    return aCoords.seq - bCoords.seq;
  });

  const idx = sortedSiblings.findIndex(t => t.ID === targetTrial.ID);
  if (idx >= 0) {
    const potLetter = String.fromCharCode(65 + idx);
    return `Plant ${idx + 1} (Pot ${potLetter})`;
  }
  return '';
}

export function createEmptyTrialForm(category = 'herbicide') {
  const catConfig = getCategoryConfig(category);
  const base = {
    Category: category,
    TrialName: '',
    ProjectID: '', BlockID: '', FormulationID: '', FormulationName: '', InvestigatorName: '',
    TrialDesign: 'Standard',
    Date: toDatetimeLocal(new Date()), Location: '', Dosage: '',
    Lat: '', Lon: '',
    Result: '', Notes: '', Conclusion: '',
    IsControl: false, IsStandardCheck: false, IsCompleted: false,
    ControlFinalized: false, FinalizationDate: '', FinalControlDuration: '',
    Temperature: '', Humidity: '', Windspeed: '', Rain: '',
    Replication: '', PlotNumber: '',
    BBCHCode: '', GPSLatitude: '', GPSLongitude: '',
    SoilPH: '', SoilClay: '', SoilSand: '', SoilOC: '', SoilTexture: '',
    YieldValue: '', YieldUnit: 'g/pot', YieldNotes: '', GrainMoisture: '', ThousandGrainWeight: '', HarvestDAA: '',
    IsLive: true,
    ApplicationTiming: '',
    Crop: '', Variety: '', SiteType: 'Greenhouse / Polyhouse',
    PreviousCrop: '', IrrigationMethod: '', PlantPopulation: '',
  };
  catConfig.specificFields.forEach(f => {
    if (!(f.key in base)) base[f.key] = '';
  });
  return base;
}

export function fuzzyMatch(text, query) {
  if (!text) return false;
  const hay = String(text).toLowerCase();
  const tokens = String(query || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  return tokens.every(token => {
    if (hay.includes(token)) return true;
    let searchIdx = 0;
    for (let i = 0; i < token.length; i++) {
      searchIdx = hay.indexOf(token[i], searchIdx);
      if (searchIdx === -1) return false;
      searchIdx++;
    }
    return true;
  });
}
