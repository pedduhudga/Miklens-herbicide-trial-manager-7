// src/services/ai/experimentDesigner.js
// Intelligent Agronomic Experiment & Trial Protocol Designer
// Strictly input-driven: flags missing experimental details instead of inventing defaults,
// and computes design-specific statistical plans & degrees of freedom (RCBD vs CRD).

import { getCategoryConfig } from '../../utils/categoryConfig.js';

/**
 * Generates an input-driven experimental protocol for researcher review, approval, or clarification.
 */
export function designExperimentProtocol({
  query = '',
  formulations = [],
  target = null,
  dosage = null,
  sprayVolume = null,
  activeCategory = 'herbicide',
  replications = 3,
  design = null
}) {
  const cat = (activeCategory || 'herbicide').toLowerCase();
  const config = getCategoryConfig(cat);
  const qLower = String(query || '').toLowerCase();

  // Extract explicitly named formulations from query
  const catForms = (formulations || []).filter(f => (f.Category || 'herbicide').toLowerCase() === cat);
  const matched = catForms.filter(f => f.Name && qLower.includes(f.Name.toLowerCase()));

  // Also check if user specified a count (e.g. "three herbicide formulations")
  const requestedCount = /\b(four|4)\b/i.test(qLower) ? 4 : /\b(three|3)\b/i.test(qLower) ? 3 : /\b(two|2)\b/i.test(qLower) ? 2 : matched.length;
  const selectedFormulations = matched.map(f => f.Name);

  // Extract spray volume if mentioned in query (e.g. "400 L/ha" or "500 l/ha")
  const volMatch = qLower.match(/\b(\d+(?:\.\d+)?)\s*(l\/ha|l\/acre)\b/i);
  const resolvedSprayVolume = sprayVolume || (volMatch ? `${volMatch[1]} ${volMatch[2]}` : null);

  // Identify missing required experimental inputs — NEVER silently invent them
  const missingInputs = [];
  if (selectedFormulations.length === 0) {
    missingInputs.push(
      requestedCount > 0
        ? `Specify the ${requestedCount} exact formulation names to test (none were named in the request).`
        : 'Specify which formulation(s) to evaluate.'
    );
  } else if (requestedCount > selectedFormulations.length) {
    missingInputs.push(`Named ${selectedFormulations.length} formulation(s) (${selectedFormulations.join(', ')}), but ${requestedCount} were requested — specify the remaining ${requestedCount - selectedFormulations.length}.`);
  }
  if (!target) missingInputs.push(`Specify target ${config.targetLabel || 'species/condition'} (and growth stage if applicable).`);
  if (!dosage) missingInputs.push('Specify application dosage rate(s) (e.g. ml/L or g/ha).');
  if (!resolvedSprayVolume) missingInputs.push('Specify spray volume (e.g. 400 L/ha or 500 L/ha).');

  // Determine experimental design (CRD vs RCBD)
  const isPot = /\b(pot|greenhouse|inhouse|crd)\b/i.test(qLower);
  const designCode = design
    ? (String(design).toUpperCase().includes('CRD') ? 'CRD' : 'RCBD')
    : (isPot ? 'CRD' : 'RCBD');

  const treatments = [
    ...(selectedFormulations.length > 0
      ? selectedFormulations.map((name, idx) => ({
          code: `T${idx + 1}`,
          name,
          role: 'Test Treatment',
          dosage: dosage || 'REQUIRED: Specify dosage'
        }))
      : Array.from({ length: Math.max(1, requestedCount || 2) }, (_, idx) => ({
          code: `T${idx + 1}`,
          name: `[REQUIRED: Specify Formulation ${idx + 1}]`,
          role: 'Test Treatment',
          dosage: dosage || 'REQUIRED: Specify dosage'
        }))),
    {
      code: `T${(selectedFormulations.length || Math.max(1, requestedCount || 2)) + 1}`,
      name: `Standard Commercial Reference (${config.name})`,
      role: 'Positive Reference Check',
      dosage: 'Label / Standard Rate (specify product)'
    },
    {
      code: `T${(selectedFormulations.length || Math.max(1, requestedCount || 2)) + 2}`,
      name: 'Untreated Check (UTC — Water Spray)',
      role: 'Untreated Control',
      dosage: '0 (Water only)'
    }
  ];

  const tCount = treatments.length;
  const rCount = Math.max(2, Number(replications) || 3);
  const totalPlots = tCount * rCount;

  // Design-specific degrees of freedom and ANOVA model
  const dfTreatment = tCount - 1;
  const dfBlock = designCode === 'RCBD' ? (rCount - 1) : 0;
  const dfError = designCode === 'RCBD'
    ? (tCount - 1) * (rCount - 1)
    : tCount * (rCount - 1); // CRD error df = t(r - 1) = N - t

  const statisticalPlan = designCode === 'RCBD'
    ? `Two-way ANOVA for RCBD (Treatment + Block effects) across ${tCount} treatments × ${rCount} blocks (${totalPlots} plots; dfTreatment = ${dfTreatment}, dfBlock = ${dfBlock}, dfError = ${dfError}) with Tukey HSD post-hoc test (alpha = 0.05) and partial eta-squared effect size.`
    : `One-way ANOVA for CRD across ${tCount} treatments × ${rCount} replicates (${totalPlots} experimental units; dfTreatment = ${dfTreatment}, dfError = ${dfError}) with Tukey HSD post-hoc test (alpha = 0.05) and eta-squared effect size.`;

  const observationSchedule = cat === 'herbicide'
    ? ['0 DAA (Pre-spray baseline)', '1 DAA (Contact knockdown)', '3 DAA', '7 DAA', '14 DAA', '21 DAA', '28 DAA (Regrowth & persistence)']
    : ['0 DAA (Pre-spray baseline)', '3 DAA', '7 DAA', '14 DAA', '21 DAA'];

  const protocol = {
    protocolTitle: `${config.name} Trial Protocol: ${selectedFormulations.length ? selectedFormulations.join(' vs ') : 'Formulation Comparison'} on ${target || '[Target Required]'}`,
    category: cat,
    status: missingInputs.length > 0 ? 'NEEDS_INPUT' : 'PENDING_RESEARCHER_APPROVAL',
    missingInputs,
    objective: `Evaluate comparative ${config.primaryMetric?.label || 'efficacy'}, persistence, and crop safety on ${target || '[target required]'} relative to Untreated Control (UTC) and Standard Reference.`,
    hypothesis: `At least one test treatment will demonstrate >=${cat === 'nutrition' || cat === 'biostimulant' ? '15%' : '70%'} ${config.primaryMetric?.label || 'efficacy'} and statistically significant separation from UTC (p < 0.05).`,
    target: target || 'REQUIRED',
    dosage: dosage || 'REQUIRED',
    design: designCode === 'RCBD' ? 'RCBD (Randomized Complete Block Design)' : 'CRD (Completely Randomized Design)',
    designCode,
    replications: rCount,
    totalPlots,
    dfTreatment,
    dfBlock,
    dfError,
    sprayVolume: resolvedSprayVolume || 'REQUIRED',
    treatments,
    observationSchedule,
    assessments: {
      primaryMetric: `${config.primaryMetric?.label || 'Visual Control'} (0–100% vs paired UTC)`,
      cropPhytotoxicity: 'EWRS / 0–10% visual crop injury, chlorosis, necrosis, and stunting at 3, 7, 14 DAA',
      environmentalLogging: 'Record Temp (°C), RH (%), Wind (km/h), Delta-T, and exact spray-to-rain interval (h)'
    },
    statisticalPlan,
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
