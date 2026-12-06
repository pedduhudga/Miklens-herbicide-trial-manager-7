// src/services/ai/experimentDesigner.js
// Intelligent Agronomic Experiment & Trial Protocol Designer
// Generates structured, reviewable field/pot protocols with treatments, controls, replications,
// RCBD/CRD design, observation schedules, statistical plans, and data collection templates.

import { getCategoryConfig } from '../../utils/categoryConfig.js';

/**
 * Generates a structured experimental protocol for researcher review & approval
 */
export function designExperimentProtocol({
  query = '',
  formulations = [],
  target = null,
  dosage = null,
  activeCategory = 'herbicide',
  replications = 3,
  design = 'RCBD'
}) {
  const cat = (activeCategory || 'herbicide').toLowerCase();
  const config = getCategoryConfig(cat);

  // Extract candidate formulations mentioned in the query, or pick top 3 category formulations
  const qLower = String(query || '').toLowerCase();
  const catForms = (formulations || []).filter(f => (f.Category || 'herbicide').toLowerCase() === cat);
  const matched = catForms.filter(f => f.Name && qLower.includes(f.Name.toLowerCase()));

  // Check if user asked for "three" / "3" formulations without naming all of them
  const requestedCount = /\b(four|4)\b/i.test(qLower) ? 4 : /\b(two|2)\b/i.test(qLower) ? 2 : 3;
  const selectedFormulations = matched.length >= 2
    ? matched.slice(0, 4).map(f => f.Name)
    : catForms.slice(0, requestedCount).map(f => f.Name);

  while (selectedFormulations.length < requestedCount) {
    selectedFormulations.push(`Candidate Formulation ${String.fromCharCode(65 + selectedFormulations.length)}`);
  }

  const targetLabel = target || (cat === 'herbicide' ? 'Bermuda Grass (Cynodon dactylon)' : cat === 'fungicide' ? 'Powdery Mildew' : cat === 'pesticide' ? 'Thrips / Sucking Pests' : 'Target Crop');
  const doseLabel = dosage || (cat === 'herbicide' ? '25 ml/L (400 L/ha spray volume)' : cat === 'fungicide' ? '2 ml/L (500 L/ha)' : 'Standard Label Rate');

  const treatments = [
    ...selectedFormulations.map((name, idx) => ({
      code: `T${idx + 1}`,
      name,
      role: 'Test Treatment',
      dosage: doseLabel
    })),
    {
      code: `T${selectedFormulations.length + 1}`,
      name: `Standard Commercial Reference (${config.name})`,
      role: 'Positive Reference Check',
      dosage: 'Recommended Label Rate'
    },
    {
      code: `T${selectedFormulations.length + 2}`,
      name: 'Untreated Check (UTC — Water Spray)',
      role: 'Untreated Control',
      dosage: '0 ml/L (Water only)'
    }
  ];

  const isPot = /\b(pot|greenhouse|inhouse)\b/i.test(qLower);
  const chosenDesign = isPot ? 'CRD (Completely Randomized Design)' : `${design} (Randomized Complete Block Design)`;
  const totalPlots = treatments.length * replications;

  const observationSchedule = cat === 'herbicide'
    ? ['0 DAA (Pre-spray baseline)', '1 DAA (Contact knockdown)', '3 DAA', '7 DAA', '14 DAA', '21 DAA', '28 DAA (Regrowth & persistence)']
    : ['0 DAA (Pre-spray baseline)', '3 DAA', '7 DAA', '14 DAA', '21 DAA'];

  const protocol = {
    protocolTitle: `${config.name} Efficacy & Residual Trial: ${selectedFormulations.join(' vs ')} on ${targetLabel}`,
    category: cat,
    status: 'PENDING_RESEARCHER_APPROVAL',
    objective: `Evaluate comparative efficacy, speed of action, residual persistence, and crop safety of ${selectedFormulations.join(', ')} against ${targetLabel} relative to Untreated Control (UTC) and Standard Reference.`,
    hypothesis: `At least one test formulation will achieve >=${cat === 'nutrition' || cat === 'biostimulant' ? '15%' : '70%'} ${config.primaryMetric?.label || 'efficacy'} with sustained persistence and statistically significant separation from UTC (p < 0.05).`,
    target: targetLabel,
    design: chosenDesign,
    replications,
    totalPlots,
    sprayVolume: cat === 'herbicide' ? '400 L/ha (Flat-fan nozzle, 2.5–3.0 bar)' : '500 L/ha (Hollow-cone / flat-fan nozzle)',
    treatments,
    observationSchedule,
    assessments: {
      primaryMetric: `${config.primaryMetric?.label || 'Visual Control'} (0–100% vs paired UTC)`,
      cropPhytotoxicity: 'EWRS / 0–10% visual crop injury, chlorosis, necrosis, and stunting at 3, 7, 14 DAA',
      environmentalLogging: 'Record Temp (°C), RH (%), Wind (km/h), Delta-T, and 24h post-spray rainfall for rainfastness attribution'
    },
    statisticalPlan: `One-way ANOVA across ${treatments.length} treatments × ${replications} replications (${totalPlots} plots; dfTreatment = ${treatments.length - 1}, dfError = ${(treatments.length - 1) * (replications - 1)}) with Tukey HSD post-hoc comparison at alpha = 0.05 and effect size (eta-squared).`,
    dataCollectionTemplate: ['Plot_ID', 'Block_Rep', 'Treatment_Code', 'Formulation', 'Dosage', 'DAA', 'Efficacy_Pct', 'Crop_Injury_Pct', 'Temp_C', 'RH_Pct', 'Rain_24h_mm', 'Notes']
  };

  return {
    success: true,
    data: protocol,
    artifact: {
      artifactType: 'experiment_protocol',
      ...protocol
    }
  };
}
