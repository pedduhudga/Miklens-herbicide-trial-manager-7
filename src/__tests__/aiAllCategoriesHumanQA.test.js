import { describe, it, expect } from 'vitest';
import { answerStructuredDatabaseQuery } from '../services/ai/databaseIntelligence.js';

const USERS = [
  { uid: 'u1', DisplayName: 'Pavan Kumar', Email: 'pavan@miklens.com' },
  { uid: 'u2', DisplayName: 'Sandeep R', Email: 'sandeep@miklens.com' },
];

const PROJECTS = [
  { ID: 'proj_h1', Category: 'herbicide', ProjectName: 'Kharif Weed Study' },
  { ID: 'proj_f1', Category: 'fungicide', ProjectName: 'Grape Mildew Program' },
];

const TRIALS = [
  // Herbicide
  { ID: 'h1', Category: 'herbicide', ProjectID: 'proj_h1', FormulationName: 'Herb-A', WeedSpecies: 'Cyperus rotundus', Crop: 'Rice', Location: 'Bengaluru', FinalEfficacy: 91, FinalControlDuration: 24, IsCompleted: true, Date: '2026-06-15', CreatedBy: 'u1', InvestigatorName: 'Pavan Kumar', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 91 }]) },
  { ID: 'h2', Category: 'herbicide', ProjectID: 'proj_h1', FormulationName: 'Herb-B', WeedSpecies: 'Parthenium', Crop: 'Maize', Location: 'Mysuru', FinalEfficacy: 42, FinalControlDuration: 5, IsCompleted: true, Date: '2026-08-10', CreatedBy: 'u2', InvestigatorName: 'Sandeep R', EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 42 }]) },
  { ID: 'h3', Category: 'herbicide', ProjectID: 'proj_h1', FormulationName: 'Herb-C', WeedSpecies: 'Cyperus rotundus', Crop: 'Rice', Location: 'Bengaluru', FinalEfficacy: null, FinalControlDuration: 0, IsCompleted: false, Date: '2026-11-02', CreatedBy: 'u1', InvestigatorName: 'Pavan Kumar', EfficacyDataJSON: '[]' },
  // Fungicide
  { ID: 'f1', Category: 'fungicide', ProjectID: 'proj_f1', FormulationName: 'Fungi-Pro', DiseaseTarget: 'Powdery Mildew', Crop: 'Grape', Location: 'Nashik', FinalEfficacy: 93, FinalControlDuration: 18, IsCompleted: true, Date: '2026-07-08', CreatedBy: 'u1', InvestigatorName: 'Pavan Kumar', EfficacyDataJSON: JSON.stringify([{ daa: 14, controlPct: 93 }]) },
  { ID: 'f2', Category: 'fungicide', ProjectID: 'proj_f1', FormulationName: 'Fungi-Low', DiseaseTarget: 'Powdery Mildew', Crop: 'Grape', Location: 'Nashik', FinalEfficacy: 55, FinalControlDuration: 7, IsCompleted: true, Date: '2026-07-12', CreatedBy: 'u2', InvestigatorName: 'Sandeep R', EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 55 }]) },
  // Pesticide
  { ID: 'p1', Category: 'pesticide', FormulationName: 'Pest-Kill', PestTarget: 'Whitefly', Crop: 'Cotton', Location: 'Guntur', FinalEfficacy: 89, FinalControlDuration: 15, IsCompleted: true, Date: '2026-09-01', CreatedBy: 'u2', InvestigatorName: 'Sandeep R', EfficacyDataJSON: JSON.stringify([{ daa: 10, controlPct: 89 }]) },
  // Nutrition
  { ID: 'n1', Category: 'nutrition', FormulationName: 'Nutri-Boost', NutrientType: 'Chlorosis', Crop: 'Tomato', Location: 'Pune', FinalEfficacy: 28, FinalControlDuration: 21, IsCompleted: true, Date: '2026-05-11', CreatedBy: 'u1', InvestigatorName: 'Pavan Kumar', EfficacyDataJSON: JSON.stringify([{ daa: 14, vigorImprovementPct: 28 }]) },
  // Biostimulant
  { ID: 'b1', Category: 'biostimulant', FormulationName: 'Bio-Vital', BiostimulantType: 'Stress Recovery', Crop: 'Chilli', Location: 'Hubballi', FinalEfficacy: 24, FinalControlDuration: 16, IsCompleted: true, Date: '2026-10-03', CreatedBy: 'u2', InvestigatorName: 'Sandeep R', EfficacyDataJSON: JSON.stringify([{ daa: 14, vigorImprovementPct: 24 }]) },
];

function makeCtx(activeCategory) {
  return {
    activeCategory,
    trials: TRIALS,
    formulations: [],
    projects: PROJECTS,
    users: USERS,
    nowDate: new Date('2026-12-20'),
  };
}

describe('All-Category Human Question Coverage (5 Categories)', () => {
  it('herbicide: handles investigator counts, year lookup, target best, projects, failed, crops, locations, pending obs', () => {
    const ctx = makeCtx('herbicide');

    expect(answerStructuredDatabaseQuery('How many trials did pavan do?', ctx).data.count).toBe(2);
    expect(answerStructuredDatabaseQuery('How many trials did sandeep do?', ctx).data.count).toBe(1);
    expect(answerStructuredDatabaseQuery('Best trial of 2026', ctx).data.winner.id).toBe('h1');
    expect(answerStructuredDatabaseQuery('Best herbicide for Cyperus', ctx).data.winner.id).toBe('h1');
    expect(answerStructuredDatabaseQuery('List all projects', ctx).data.count).toBe(1);
    expect(answerStructuredDatabaseQuery('Which trials failed?', ctx).data.trials[0].id).toBe('h2');
    expect(answerStructuredDatabaseQuery('Which crop performed best?', ctx).data.rankedCrops[0].crop).toBe('Rice');
    expect(answerStructuredDatabaseQuery('Which location performed best?', ctx).data.rankedLocations[0].location).toBe('Bengaluru');
    expect(answerStructuredDatabaseQuery('Which active trials are missing observations?', ctx).data.trialIds).toEqual(['h3']);
    expect(answerStructuredDatabaseQuery('pavan and sandeep best trial', ctx).data.overallWinner.trial.id).toBe('h1');
  });

  it('fungicide: answers disease-target queries strictly inside fungicide category', () => {
    const res = answerStructuredDatabaseQuery('Best fungicide for Powdery Mildew', makeCtx('fungicide'));
    expect(res.matched).toBe(true);
    expect(res.intent).toBe('TARGET_BEST_TRIAL');
    expect(res.data.winner.id).toBe('f1');
    expect(res.data.count).toBe(2);
  });

  it('pesticide: answers pest-target queries strictly inside pesticide category', () => {
    const res = answerStructuredDatabaseQuery('Best pesticide for Whitefly', makeCtx('pesticide'));
    expect(res.matched).toBe(true);
    expect(res.intent).toBe('TARGET_BEST_TRIAL');
    expect(res.data.winner.id).toBe('p1');
  });

  it('nutrition: answers crop-focused queries with nutrition threshold (>= 15%)', () => {
    const res = answerStructuredDatabaseQuery('Best nutrition trial on Tomato', makeCtx('nutrition'));
    expect(res.matched).toBe(true);
    expect(res.intent).toBe('TARGET_BEST_TRIAL');
    expect(res.data.winner.id).toBe('n1');

    const overview = answerStructuredDatabaseQuery('executive summary', makeCtx('nutrition'));
    expect(overview.data.passingCount).toBe(1); // 28% >= 15%
  });

  it('biostimulant: answers stress-recovery queries with biostimulant threshold', () => {
    const res = answerStructuredDatabaseQuery('Best biostimulant for Stress Recovery', makeCtx('biostimulant'));
    expect(res.matched).toBe(true);
    expect(res.intent).toBe('TARGET_BEST_TRIAL');
    expect(res.data.winner.id).toBe('b1');
  });
});
