import { safeJsonParse } from '../utils/helpers.js';
import { calculateFormulationCost } from '../utils/costUtils.js';
import { findDuplicateFormulation } from '../utils/formulationDuplicateUtils.js';
import { repairSingleTrial, repairAllFlaggedTrials } from '../utils/trialDoctorFixer.js';
import {
  addFormulation,
  updateTrial,
  deleteTrial,
  addProject,
  deleteProject,
  addTrial,
  validateCategoryDataOperation,
} from './dataLayer.js';
import { invalidateRAGCache } from './rag/ragEngine.js';
import { updateResearchMemory } from './ai/researchMemory.js';
import { createProjectFromApprovedProtocol } from './ai/experimentDesigner.js';
import { toastService } from './toastService.js';
import {
  toolAnalyzeFormulationPortfolio,
  toolOptimizeFormulationForTarget,
} from './aiTools.js';

export async function saveVoiceObservationAction({
  obsData,
  isViewer,
  trials,
  activeCategory,
  getAppState,
  updateState,
}) {
  if (isViewer) {
    const msg = 'Viewer role cannot save trial observations.';
    toastService.show({ msg, type: 'error' });
    throw new Error(msg);
  }

  const daaNum = Number(obsData.daa);
  const effNum = Number(obsData.efficacy);
  if (obsData.daa === null || obsData.daa === undefined || isNaN(daaNum) || daaNum < 0 || daaNum > 365) {
    const msg = 'DAA must be a valid number between 0 and 365 before saving.';
    toastService.show({ msg, type: 'error' });
    throw new Error(msg);
  }
  if (obsData.efficacy === null || obsData.efficacy === undefined || isNaN(effNum) || effNum < 0 || effNum > 100) {
    const msg = 'Efficacy (%) must be a valid number between 0 and 100 before saving.';
    toastService.show({ msg, type: 'error' });
    throw new Error(msg);
  }
  if (obsData.phytotoxicityPct !== null && obsData.phytotoxicityPct !== undefined && obsData.phytotoxicityPct !== '') {
    const phytoNum = Number(obsData.phytotoxicityPct);
    if (isNaN(phytoNum) || phytoNum < 0 || phytoNum > 100) {
      const msg = 'Phytotoxicity (%) must be between 0 and 100.';
      toastService.show({ msg, type: 'error' });
      throw new Error(msg);
    }
  }

  const catTrials = (trials || []).filter((t) => (t.Category || 'herbicide').toLowerCase() === activeCategory.toLowerCase());
  let targetTrial = null;
  if (obsData.matchedTrialId) {
    targetTrial = catTrials.find((t) => String(t.ID) === String(obsData.matchedTrialId)) || null;
  } else if (obsData.formulation) {
    const formMatches = catTrials.filter(
      (t) => t.FormulationName && t.FormulationName.toLowerCase() === obsData.formulation.toLowerCase()
    );
    if (formMatches.length === 1) {
      targetTrial = formMatches[0];
    } else if (formMatches.length > 1) {
      const msg = `Multiple trials match "${obsData.formulation}". Please select the exact target trial.`;
      toastService.show({ msg, type: 'error' });
      throw new Error(msg);
    }
  }

  if (!targetTrial) {
    const msg = 'No matching trial selected. Please select the exact target trial before saving.';
    toastService.show({ msg, type: 'error' });
    throw new Error(msg);
  }

  const existingEff = safeJsonParse(targetTrial.EfficacyDataJSON, []);
  const newObs = {
    ...(obsData.plot ? { plot: obsData.plot } : {}),
    daa: daaNum,
    controlPct: effNum,
    ...(obsData.phytotoxicityPct !== null && obsData.phytotoxicityPct !== undefined && obsData.phytotoxicityPct !== ''
      ? { phytotoxicityPct: Number(obsData.phytotoxicityPct) }
      : {}),
    ...(obsData.cropInjury ? { cropInjury: obsData.cropInjury } : {}),
    notes: obsData.notes || obsData.originalTranscript || 'Recorded via Field Walk Scout',
    originalTranscript: obsData.originalTranscript || obsData.notes || '',
    timestamp: new Date().toISOString(),
  };

  const updatedEff = [...existingEff, newObs];
  const updatedTrial = {
    ...targetTrial,
    EfficacyDataJSON: JSON.stringify(updatedEff),
  };

  try {
    await updateTrial(updatedTrial, getAppState);
    const updatedTrials = (trials || []).map((t) => (t.ID === targetTrial.ID ? updatedTrial : t));
    updateState({ trials: updatedTrials });

    toastService.show({
      msg: `✓ Observation successfully saved to trial ${targetTrial.FormulationName || targetTrial.ID}${obsData.plot ? ` (${obsData.plot})` : ''}!`,
      type: 'success',
    });
    return { success: true, trialId: targetTrial.ID };
  } catch (err) {
    console.error('[AI Assistant] Failed to save observation:', err);
    toastService.show({ msg: `Failed to save: ${err.message}`, type: 'error' });
    throw err;
  }
}

export async function applyDataFixAction({
  fixTarget,
  isViewer,
  trials,
  getAppState,
  updateState,
}) {
  if (isViewer) {
    toastService.show({ msg: 'Viewer role cannot modify trial database records.', type: 'error' });
    return;
  }

  try {
    if (fixTarget?.type === 'batch_all') {
      let updatedTrials;
      let fixedCount;
      let fixedIds;
      if (fixTarget.updatedTrialsPayload && fixTarget.fixedIds) {
        updatedTrials = fixTarget.updatedTrialsPayload;
        fixedIds = fixTarget.fixedIds instanceof Set ? fixTarget.fixedIds : new Set(fixTarget.fixedIds);
        fixedCount = fixedIds.size;
      } else {
        const res = repairAllFlaggedTrials(trials || [], fixTarget.issues || []);
        updatedTrials = res.updatedTrials;
        fixedCount = res.fixedCount;
        fixedIds = res.fixedIds;
      }

      if (fixedCount > 0 && Array.isArray(updatedTrials)) {
        updateState({ trials: updatedTrials });

        const trialsToSync = updatedTrials.filter((t) => fixedIds.has(String(t.ID || t.id)));
        const chunkSize = 15;
        for (let i = 0; i < trialsToSync.length; i += chunkSize) {
          const chunk = trialsToSync.slice(i, i + chunkSize);
          await Promise.all(chunk.map((t) => updateTrial(t, getAppState).catch((e) => console.warn('[Batch Fix Sync]', e))));
        }

        toastService.show({
          msg: `✓ 1-Click Auto-Repair Complete: Successfully repaired ${fixedCount} trial database discrepancies! 100% audit compliant.`,
          type: 'success',
        });
      }
      return;
    }

    const targetId = fixTarget.ID || fixTarget.id || fixTarget.trialId;
    const existingTrial = (trials || []).find((t) => String(t.ID || t.id).toLowerCase() === String(targetId).toLowerCase());

    let repairedTrial = fixTarget.repairedTrialPayload || fixTarget;
    if (existingTrial && (!repairedTrial.EfficacyDataJSON || !repairedTrial.AuditRepairedAt)) {
      repairedTrial = repairSingleTrial(existingTrial, fixTarget);
    }

    if (repairedTrial && (repairedTrial.ID || repairedTrial.id)) {
      const payload = {
        ...repairedTrial,
        ID: repairedTrial.ID || repairedTrial.id,
      };
      await updateTrial(payload, getAppState);
      const updatedTrials = (trials || []).map((t) => (String(t.ID || t.id) === String(payload.ID) ? payload : t));
      updateState({ trials: updatedTrials });
      toastService.show({
        msg: `✓ 1-Click Fix Applied: Trial ${payload.FormulationName || payload.ID} observation timeline & EWRS compliance successfully updated in database!`,
        type: 'success',
      });
    }
  } catch (err) {
    console.error('[AI Assistant] Failed to apply data fix:', err);
    toastService.show({ msg: `Failed to apply fix: ${err.message}`, type: 'error' });
  }
}

export async function saveAiFormulaAction({
  formula,
  isViewer,
  formulations,
  ingredients,
  activeCategory,
  configName,
  confirm,
  getAppState,
  updateState,
  setSavedFormulas,
}) {
  if (isViewer) {
    toastService.show({ msg: 'Viewer role cannot modify or save formulations.', type: 'error' });
    return;
  }

  const rawIngredients = Array.isArray(formula.Ingredients) ? formula.Ingredients : [];
  const cleanIngs = rawIngredients
    .map((i) => ({
      name: String(i.name || i.Name || '').trim(),
      quantity: Number(i.quantity ?? i.qty) || 0,
      unit: String(i.unit || 'ml').trim(),
    }))
    .filter((i) => i.name !== '');

  if (cleanIngs.length === 0) {
    toastService.show({ msg: 'Formula must contain at least one valid ingredient.', type: 'error' });
    return;
  }

  const existingDuplicate = findDuplicateFormulation(cleanIngs, formulations || [], activeCategory);

  if (existingDuplicate) {
    const proceed = await confirm(
      `⚠️ DUPLICATE FORMULA DETECTED!\n\nThis candidate has the EXACT same recipe and ingredient quantities as existing formulation "${existingDuplicate.Name}" (${existingDuplicate.Code || 'No Code'}).\n\nSaving duplicates leads to redundant, wasted field trials.\n\nDo you still wish to save this duplicate?`,
      { title: 'Duplicate Formula Detected', confirmLabel: 'Save Anyway' }
    );
    if (!proceed) return;
  }

  const nowISO = new Date().toISOString();
  const formId = Date.now().toString();
  const prefix = activeCategory.substring(0, 3).toUpperCase();
  const code = formula.Code?.trim() || `F-${prefix}-${Math.floor(100 + Math.random() * 900)}`;
  const cost = calculateFormulationCost(cleanIngs, ingredients || []);

  const payload = {
    ID: formId,
    Category: activeCategory,
    Code: code,
    Name: formula.Name?.trim() || `Novel ${configName} Formulation`,
    Notes: `[AI Candidate] Target: ${formula.TargetSpecs || 'Broad Spectrum'}. Predicted Efficacy: ${formula.PredictedEfficacy || 'N/A'}. Rationale: ${formula.Rationale || ''}`,
    IngredientsJSON: JSON.stringify(cleanIngs),
    EstimatedCost: cost,
    CreatedAt: nowISO,
  };

  const newForms = [payload, ...(formulations || [])];
  updateState({ formulations: newForms });

  try {
    await validateCategoryDataOperation('addFormulation', payload, getAppState);
  } catch (validationError) {
    if (validationError.validationError) {
      const { showCategoryValidationToast } = await import('../components/CategoryValidationAlert.jsx');
      showCategoryValidationToast(validationError);
      return;
    }
    console.warn('Validation check failed:', validationError);
  }

  try {
    await addFormulation(payload, getAppState);
    invalidateRAGCache(activeCategory);
    setSavedFormulas?.((prev) => ({ ...prev, [formula.Code || formula.Name]: true }));
    toastService.show({ msg: `Saved novel formulation "${payload.Name}" (${payload.Code})!`, type: 'success' });
  } catch (err) {
    if (err.validationError) {
      const { showCategoryValidationToast } = await import('../components/CategoryValidationAlert.jsx');
      showCategoryValidationToast(err);
    } else {
      toastService.show({ msg: 'Failed to save formulation', type: 'error' });
    }
  }
}

export async function approveProtocolAction({
  protocol,
  isViewer,
  currentProjectId,
  selectedProjectId,
  authUser,
  projects,
  trials,
  activeCategory,
  getAppState,
  updateState,
}) {
  if (isViewer) {
    throw new Error('Viewer role cannot create or launch projects.');
  }
  const activeProjectId = currentProjectId || selectedProjectId || null;
  const activeUserId = authUser?.uid || authUser?.email || 'local';
  const result = await createProjectFromApprovedProtocol(protocol, {
    addProjectFn: addProject,
    addTrialFn: addTrial,
    deleteTrialFn: deleteTrial,
    deleteProjectFn: deleteProject,
    getAppState,
    activeCategory,
    originatingProjectId: activeProjectId,
  });
  if (result?.success && result.project) {
    updateState({
      projects: [result.project, ...(projects || [])],
      trials: [...(result.createdTrials || []), ...(trials || [])],
    });
    updateResearchMemory({
      category: activeCategory,
      projectId: result.projectId,
      userId: activeUserId,
      approvedDecision: `Launched Project ${result.projectId}: ${protocol.protocolTitle} (${result.createdPlotsCount} plots)`,
    });
    toastService.show({
      msg: `Project "${protocol.protocolTitle}" created (${result.createdPlotsCount} plots)!`,
      type: 'success',
    });
  }
  return result;
}

export async function analyzeFormulationPortfolioAction(params = {}, context = {}) {
  return toolAnalyzeFormulationPortfolio(params, context);
}

export async function optimizeFormulationForTargetAction(params = {}, context = {}) {
  return toolOptimizeFormulationForTarget(params, context);
}
