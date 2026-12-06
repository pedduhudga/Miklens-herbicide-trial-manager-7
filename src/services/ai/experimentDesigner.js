// src/services/ai/experimentDesigner.js
// Intelligent Agronomic Experiment & Trial Protocol Designer
// Strictly input-driven: never assumes replications, never invents treatments/dosages/targets,
// marks proposed designs explicitly, and blocks approval until all required inputs are provided.

import { getCategoryConfig } from '../../utils/categoryConfig.js';

const VALID_DOSAGE_UNIT_REGEX = /\b\d+(?:\.\d+)?\s*(?:ml\/l|ml|l\/ha|g\/l|g\/ha|kg\/ha|%)\b/i;

/**
 * Generates an input-driven experimental protocol for researcher review, approval, or clarification.
 */
export function designExperimentProtocol({
  query = '',
  formulations = [],
  target = null,
  crop = null,
  growthStage = null,
  dosage = null,
  treatmentDosages = null,
  sprayVolume = null,
  applicationMethod = null,
  referenceProduct = null,
  referenceDosage = null,
  activeCategory = 'herbicide',
  replications = null,
  design = null
}) {
  const cat = (activeCategory || 'herbicide').toLowerCase();
  const config = getCategoryConfig(cat);
  const qLower = String(query || '').toLowerCase();

  // Extract explicitly named formulations from query
  const catForms = (formulations || []).filter(f => (f.Category || 'herbicide').toLowerCase() === cat);
  const matched = catForms.filter(f => f.Name && qLower.includes(f.Name.toLowerCase()));

  // Check if user specified a count (e.g. "three herbicide formulations")
  const requestedCount = /\b(four|4)\b/i.test(qLower) ? 4 : /\b(three|3)\b/i.test(qLower) ? 3 : /\b(two|2)\b/i.test(qLower) ? 2 : matched.length;
  const selectedFormulations = matched.map(f => f.Name);

  // Extract spray volume if mentioned in query
  const volMatch = qLower.match(/\b(\d+(?:\.\d+)?)\s*(l\/ha|l\/acre)\b/i);
  const resolvedSprayVolume = sprayVolume || (volMatch ? `${volMatch[1]} ${volMatch[2]}` : null);

  // Extract replications ONLY if explicitly provided in arguments or query (never silently assume 3!)
  const repMatch = qLower.match(/\b(\d{1,2})\s*(?:reps|replications|replicates|blocks)\b/i);
  const resolvedReplications = replications !== null && replications !== undefined
    ? Number(replications)
    : (repMatch ? parseInt(repMatch[1], 10) : null);

  // Helper to resolve treatment-specific dosage (supports per-treatment map or shared dosage)
  const getTreatmentDosage = (formName) => {
    if (treatmentDosages && typeof treatmentDosages === 'object') {
      const exact = treatmentDosages[formName];
      if (exact) return exact;
      const lowerKey = Object.keys(treatmentDosages).find(k => k.toLowerCase() === String(formName).toLowerCase());
      if (lowerKey) return treatmentDosages[lowerKey];
    }
    return dosage || null;
  };

  // Validate dosage units if dosage or treatmentDosages supplied
  const hasAnyTreatmentDosage = selectedFormulations.length > 0 && selectedFormulations.every(n => Boolean(getTreatmentDosage(n)));
  const dosageValid = hasAnyTreatmentDosage
    ? selectedFormulations.every(n => VALID_DOSAGE_UNIT_REGEX.test(String(getTreatmentDosage(n))))
    : (dosage ? VALID_DOSAGE_UNIT_REGEX.test(String(dosage)) : false);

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
  if (!target) missingInputs.push(`Specify target ${config.targetLabel || 'species/condition'}.`);
  if ((cat === 'herbicide' || cat === 'fungicide' || cat === 'pesticide') && !growthStage) {
    missingInputs.push('Specify target growth stage (e.g. BBCH stage / seedling vs vegetative) or crop stage.');
  }
  if (!dosage && !hasAnyTreatmentDosage) {
    missingInputs.push('Specify application dosage rate(s) with units (e.g. ml/L, g/L, or L/ha).');
  } else if (!dosageValid) {
    missingInputs.push(`Dosage rate is missing a standard unit (ml/L, g/L, L/ha, kg/ha, g/ha, or %).`);
  }
  if (!resolvedSprayVolume) missingInputs.push('Specify spray volume (e.g. 400 L/ha or 500 L/ha).');
  if (resolvedReplications === null || isNaN(resolvedReplications) || resolvedReplications < 2) {
    missingInputs.push('Specify number of replications (>= 2 required for valid statistical inference; not silently assumed).');
  }
  if (!referenceProduct || !referenceDosage) {
    missingInputs.push('Specify the positive standard reference product and its application rate.');
  }

  // Experimental design: if not explicitly specified, mark explicitly as Proposed
  const isPot = /\b(pot|greenhouse|inhouse|crd)\b/i.test(qLower);
  const designExplicitlySpecified = Boolean(design) || /\b(rcbd|crd|randomized complete block|completely randomized)\b/i.test(qLower);
  const designCode = design
    ? (String(design).toUpperCase().includes('CRD') ? 'CRD' : 'RCBD')
    : (isPot ? 'CRD' : 'RCBD');
  const designLabel = designCode === 'RCBD'
    ? (designExplicitlySpecified ? 'RCBD (Randomized Complete Block Design)' : 'RCBD (Proposed Design — confirm or switch to CRD)')
    : (designExplicitlySpecified ? 'CRD (Completely Randomized Design)' : 'CRD (Proposed Design — confirm or switch to RCBD)');

  const treatments = [
    ...(selectedFormulations.length > 0
      ? selectedFormulations.map((name, idx) => ({
          code: `T${idx + 1}`,
          name,
          role: 'Test Treatment',
          dosage: getTreatmentDosage(name) || 'REQUIRED: Specify dosage'
        }))
      : Array.from({ length: Math.max(1, requestedCount || 2) }, (_, idx) => ({
          code: `T${idx + 1}`,
          name: `[REQUIRED: Specify Formulation ${idx + 1}]`,
          role: 'Test Treatment',
          dosage: dosage || 'REQUIRED: Specify dosage'
        }))),
    {
      code: `T${(selectedFormulations.length || Math.max(1, requestedCount || 2)) + 1}`,
      name: referenceProduct || '[REQUIRED: Specify Standard Reference Product]',
      role: 'Positive Reference Check',
      dosage: referenceDosage || 'REQUIRED: Specify reference rate'
    },
    {
      code: `T${(selectedFormulations.length || Math.max(1, requestedCount || 2)) + 2}`,
      name: 'Untreated Check (UTC — Water Spray)',
      role: 'Untreated Control',
      dosage: '0 (Water only)'
    }
  ];

  const tCount = treatments.length;
  const rCount = resolvedReplications;
  const totalPlots = rCount ? tCount * rCount : null;

  // Design-specific degrees of freedom and ANOVA model (null when replications missing)
  const dfTreatment = tCount - 1;
  const dfBlock = (designCode === 'RCBD' && rCount) ? (rCount - 1) : null;
  const dfError = rCount
    ? (designCode === 'RCBD' ? (tCount - 1) * (rCount - 1) : tCount * (rCount - 1))
    : null;

  const statisticalPlan = !rCount
    ? `Pending replication count: ${designCode === 'RCBD' ? 'Two-way ANOVA (RCBD: Treatment + Block)' : 'One-way ANOVA (CRD)'} across ${tCount} treatments (dfTreatment = ${dfTreatment}; dfError requires replications).`
    : designCode === 'RCBD'
    ? `Two-way ANOVA for RCBD (Treatment + Block effects) across ${tCount} treatments × ${rCount} blocks (${totalPlots} plots; dfTreatment = ${dfTreatment}, dfBlock = ${dfBlock}, dfError = ${dfError}) with Tukey HSD post-hoc test (alpha = 0.05) and partial eta-squared effect size.`
    : `One-way ANOVA for CRD across ${tCount} treatments × ${rCount} replicates (${totalPlots} experimental units; dfTreatment = ${dfTreatment}, dfError = ${dfError}) with Tukey HSD post-hoc test (alpha = 0.05) and eta-squared effect size.`;

  const observationSchedule = cat === 'herbicide'
    ? ['0 DAA (Pre-spray baseline)', '1 DAA (Contact knockdown)', '3 DAA', '7 DAA', '14 DAA', '21 DAA', '28 DAA (Regrowth & persistence)']
    : ['0 DAA (Pre-spray baseline)', '3 DAA', '7 DAA', '14 DAA', '21 DAA'];

  const isEligibleForApproval = missingInputs.length === 0;

  const protocol = {
    protocolTitle: `${config.name} Trial Protocol: ${selectedFormulations.length ? selectedFormulations.join(' vs ') : 'Formulation Comparison'} on ${target || '[Target Required]'}`,
    category: cat,
    status: isEligibleForApproval ? 'PENDING_RESEARCHER_APPROVAL' : 'NEEDS_INPUT',
    isEligibleForApproval,
    missingInputs,
    objective: `Evaluate comparative ${config.primaryMetric?.label || 'efficacy'}, persistence, and crop safety on ${target || '[target required]'} relative to Untreated Control (UTC) and Standard Reference.`,
    hypothesis: `At least one test treatment will demonstrate >=${cat === 'nutrition' || cat === 'biostimulant' ? '15%' : '70%'} ${config.primaryMetric?.label || 'efficacy'} and statistically significant separation from UTC (p < 0.05).`,
    target: target || 'REQUIRED',
    crop: crop || '',
    growthStage: growthStage || 'REQUIRED',
    dosage: dosage || (hasAnyTreatmentDosage ? 'Treatment-specific' : 'REQUIRED'),
    applicationMethod: applicationMethod || 'Foliar Spray',
    design: designLabel,
    designCode,
    designProposed: !designExplicitlySpecified,
    replications: rCount ?? 'REQUIRED',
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

const IN_FLIGHT_PROTOCOLS = new Set();
const LAUNCHED_PROTOCOL_KEYS = new Map();

/**
 * Persists an approved experiment protocol to the database as a real Project + linked Treatment/Control Plot Trials.
 * Transaction-safe: requires confirmed persistent project ID, requires addTrialFn, prevents duplicate clicks,
 * and rolls back created records if any plot creation fails.
 */
export async function createProjectFromApprovedProtocol(protocol, {
  addProjectFn,
  addTrialFn,
  deleteTrialFn = null,
  deleteProjectFn = null,
  getAppState,
  activeCategory = 'herbicide',
  originatingProjectId = null
} = {}) {
  if (!protocol) {
    throw new Error('Cannot launch project: protocol payload is missing.');
  }
  if (protocol.isEligibleForApproval === false || (Array.isArray(protocol.missingInputs) && protocol.missingInputs.length > 0)) {
    throw new Error(`Cannot approve protocol with missing required inputs: ${(protocol.missingInputs || []).join('; ')}`);
  }
  if (typeof addProjectFn !== 'function') {
    throw new Error('Database project creation service (addProject) is unavailable.');
  }
  if (typeof addTrialFn !== 'function') {
    throw new Error('Database trial/plot creation service (addTrial) is required to launch an experiment.');
  }

  const cat = (protocol.category || activeCategory || 'herbicide').toLowerCase();
  const dedupKey = `${cat}::${protocol.protocolTitle}::${JSON.stringify(protocol.treatments || [])}::${protocol.replications}`;
  if (IN_FLIGHT_PROTOCOLS.has(dedupKey)) {
    throw new Error('Project creation is already in progress for this protocol.');
  }
  if (LAUNCHED_PROTOCOL_KEYS.has(dedupKey)) {
    return LAUNCHED_PROTOCOL_KEYS.get(dedupKey);
  }

  IN_FLIGHT_PROTOCOLS.add(dedupKey);
  const createdTrials = [];
  let persistentProjectId = null;

  try {
    const approvedProtocol = {
      ...protocol,
      status: 'APPROVED',
      approvedAt: new Date().toISOString(),
      originatingProjectId: originatingProjectId || null
    };

    const projectPayload = {
      ProjectName: protocol.protocolTitle,
      Name: protocol.protocolTitle,
      Category: cat,
      Design: protocol.designCode || 'RCBD',
      Target: protocol.target,
      Crop: protocol.crop || '',
      GrowthStage: protocol.growthStage || '',
      SprayVolume: protocol.sprayVolume || '',
      Replications: Number(protocol.replications) || 2,
      OriginatingProjectID: originatingProjectId || null,
      ProtocolJSON: JSON.stringify(approvedProtocol),
      Description: `${protocol.objective} | ${protocol.statisticalPlan}`,
      Status: 'Active',
      CreatedAt: new Date().toISOString()
    };

    const createdProject = await addProjectFn(projectPayload, getAppState);
    // Strictly require a confirmed project ID returned by persistence layer — NO local fallback!
    persistentProjectId = createdProject?.ID || createdProject?.id || null;
    if (!persistentProjectId) {
      throw new Error('Persistence layer did not return a confirmed project ID.');
    }

    const reps = Math.max(1, Number(protocol.replications) || 1);
    const treatments = Array.isArray(protocol.treatments) ? protocol.treatments : [];
    if (treatments.length === 0) {
      throw new Error('Protocol has no treatments to create plot trials.');
    }

    for (let r = 1; r <= reps; r++) {
      for (const trt of treatments) {
        const isControl = trt.role === 'Untreated Control';
        const trialPayload = {
          ID: `tr_${persistentProjectId}_R${r}_${trt.code}_${Date.now()}_${createdTrials.length}`,
          ProjectID: persistentProjectId,
          Category: cat,
          FormulationName: trt.name,
          Dosage: trt.dosage,
          WeedSpecies: cat === 'herbicide' ? protocol.target : '',
          DiseaseTarget: cat === 'fungicide' ? protocol.target : '',
          PestTarget: cat === 'pesticide' ? protocol.target : '',
          Target: protocol.target,
          Crop: protocol.crop || '',
          WeedGrowthStage: cat === 'herbicide' ? (protocol.growthStage || '') : '',
          GrowthStage: protocol.growthStage || '',
          SprayVolume: protocol.sprayVolume || '',
          ApplicationMethod: protocol.applicationMethod || 'Foliar Spray',
          Design: protocol.designCode || 'RCBD',
          Replication: r,
          BlockID: `Block ${r}`,
          TreatmentCode: trt.code,
          IsControl: isControl,
          ControlType: isControl ? 'Untreated Check (UTC)' : (trt.role === 'Positive Reference Check' ? 'Standard Reference' : ''),
          EfficacyDataJSON: '[]',
          Notes: `Protocol Plot ${trt.code} (Rep ${r}) | Stage: ${protocol.growthStage || 'N/A'} | Spray Vol: ${protocol.sprayVolume || 'N/A'}`
        };
        const createdTrial = await addTrialFn(trialPayload, getAppState);
        createdTrials.push(createdTrial || trialPayload);
      }
    }

    try {
      if (typeof localStorage !== 'undefined') {
        const key = 'miklens_approved_protocols_v1';
        const existing = JSON.parse(localStorage.getItem(key) || '[]');
        existing.unshift({ ...approvedProtocol, linkedProjectId: persistentProjectId, status: 'LAUNCHED' });
        localStorage.setItem(key, JSON.stringify(existing.slice(0, 50)));
      }
    } catch {}

    const result = {
      success: true,
      projectId: persistentProjectId,
      project: createdProject,
      createdPlotsCount: createdTrials.length,
      createdTrials
    };
    LAUNCHED_PROTOCOL_KEYS.set(dedupKey, result);
    return result;
  } catch (err) {
    // Attempt rollback of any partially created trials & project
    const rollbackErrors = [];
    if (typeof deleteTrialFn === 'function') {
      for (const ct of createdTrials) {
        try {
          await deleteTrialFn(ct.ID || ct.id, getAppState);
        } catch (rbErr) {
          rollbackErrors.push(rbErr.message);
        }
      }
    }
    if (persistentProjectId && typeof deleteProjectFn === 'function') {
      try {
        await deleteProjectFn(persistentProjectId, getAppState);
      } catch (rbErr) {
        rollbackErrors.push(rbErr.message);
      }
    }
    const partialInfo = persistentProjectId
      ? ` (Partial state: project=${persistentProjectId}, plotsCreated=${createdTrials.length}${rollbackErrors.length ? ', rollbackErrors=' + rollbackErrors.join('; ') : ''})`
      : '';
    throw new Error(`${err.message}${partialInfo}`, { cause: err });
  } finally {
    IN_FLIGHT_PROTOCOLS.delete(dedupKey);
  }
}
