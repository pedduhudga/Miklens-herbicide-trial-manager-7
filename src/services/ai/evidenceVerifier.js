// src/services/ai/evidenceVerifier.js
// Pre-output Evidence Verification Engine
// Verifies referenced Trial IDs, Formulation links, and observation completeness against live DB records.

import { safeJsonParse } from '../../utils/helpers.js';
import {
  normClaimText as norm,
  extractSameRowWindow,
  extractRecordedObservationEfficacies,
  extractTrialCitations,
  extractFormulaCitations,
} from './claimChecker.js';

/**
 * Verifies claims and record citations in an AI response against the actual category database.
 * Checks:
 *  1. Does every cited Trial ID (`#/trials?focus=<ID>`) exist in the active category?
 *  2. Does the cited formulation match the trial's actual FormulationName/FormulationID?
 *  3. Are missing observations disclosed when a cited trial has no recorded DAA observations?
 */
export function verifyEvidenceBeforeAnswer({
  responseText = '',
  trials = [],
  formulations = [],
  activeCategory = 'herbicide',
} = {}) {
  const cat = norm(activeCategory || 'herbicide');
  const catTrials = (trials || []).filter(t => norm(t.Category || 'herbicide') === cat);
  const catForms = (formulations || []).filter(f => norm(f.Category || 'herbicide') === cat);

  const trialMap = new Map();
  for (const t of catTrials) {
    const tid = String(t.ID || t.id || '').trim();
    if (tid) trialMap.set(tid.toLowerCase(), t);
  }
  const formSet = new Set(catForms.map(f => norm(f.Name || f.FormulationName)).filter(Boolean));
  catTrials.forEach(t => {
    if (t.FormulationName) formSet.add(norm(t.FormulationName));
  });

  const issues = [];
  const checkedTrialIds = [];
  const checkedFormulations = [];

  // 1. Check all Trial focus links: [🔬 Trial: <Form> @ <Dose> (<ID>)](#/trials?focus=<ID>)
  const trialCitations = extractTrialCitations(responseText);
  for (const cite of trialCitations) {
    const citedForm = cite.citedForm;
    const citedId = cite.trialId;
    const tidLower = citedId.toLowerCase();
    checkedTrialIds.push(citedId);

    const actualTrial = trialMap.get(tidLower);
    if (!actualTrial) {
      issues.push({
        type: 'missing_trial_record',
        trialId: citedId,
        message: `Referenced trial ID "${citedId}" was not found in the ${cat} database.`,
      });
      continue;
    }

    const actualForm = norm(actualTrial.FormulationName);
    if (citedForm && actualForm && !actualForm.includes(citedForm) && !citedForm.includes(actualForm)) {
      issues.push({
        type: 'formulation_mismatch',
        trialId: citedId,
        message: `Trial "${citedId}" belongs to "${actualTrial.FormulationName}", not "${cite.citedFormRaw}".`,
      });
    }

    const obs = safeJsonParse(actualTrial.EfficacyDataJSON, []);
    if (!Array.isArray(obs) || obs.length === 0) {
      if (!/missing|no observation|pending|0\s*observation/i.test(String(responseText || ''))) {
        issues.push({
          type: 'undisclosed_missing_observations',
          trialId: citedId,
          message: `Trial "${citedId}" has no recorded DAA observations in the database.`,
        });
      }
    } else {
      // Check numeric efficacy & control duration on the SAME line/row (links & UUIDs stripped)
      const windowStr = extractSameRowWindow(responseText, cite.index, cite.length);
      const effMatch = windowStr.match(/\b(\d{1,3})%(?!\w)/);
      if (effMatch) {
        const claimedEff = Number(effMatch[1]);
        const recordedEffs = extractRecordedObservationEfficacies(actualTrial, cat);
        if (recordedEffs.length > 0 && !recordedEffs.some(r => Math.abs(r - claimedEff) <= 2)) {
          issues.push({
            type: 'numeric_efficacy_mismatch',
            trialId: citedId,
            message: `Claimed ${claimedEff}% near trial "${citedId}" does not match recorded observations (${recordedEffs.join('%, ')}%).`,
          });
        }
      }

      const durMatch = windowStr.match(/\b(\d{1,3})\s*(?:days?|d)\b/i);
      const hasExpDur = actualTrial.FinalControlDuration !== undefined && actualTrial.FinalControlDuration !== null && String(actualTrial.FinalControlDuration).trim() !== '';
      if (durMatch && hasExpDur) {
        const claimedDays = Number(durMatch[1]);
        const recordedDays = Number(actualTrial.FinalControlDuration);
        if (Number.isFinite(recordedDays) && Math.abs(recordedDays - claimedDays) > 1) {
          issues.push({
            type: 'numeric_duration_mismatch',
            trialId: citedId,
            message: `Claimed ${claimedDays} days near trial "${citedId}" does not match recorded ${recordedDays} days.`,
          });
        }
      }
    }
  }

  // 2. Check Formula focus links
  const formulaCitations = extractFormulaCitations(responseText);
  for (const cite of formulaCitations) {
    const citedName = cite.citedName;
    checkedFormulations.push(cite.citedNameRaw);
    if (citedName && !formSet.has(citedName)) {
      const partial = Array.from(formSet).some(f => f.includes(citedName) || citedName.includes(f));
      if (!partial) {
        issues.push({
          type: 'missing_formulation_record',
          formulation: cite.citedNameRaw,
          message: `Referenced formulation "${cite.citedNameRaw}" was not found in the ${cat} database.`,
        });
      }
    }
  }

  // 3. Classify claims into Verified / Inferred / Unverified and detect contradictory trials
  const classification = { verified: [], inferred: [], unverified: [] };
  for (const tid of checkedTrialIds) {
    const hasIssue = issues.some(i => i.trialId === tid);
    if (hasIssue) classification.unverified.push(`Trial ${tid}`);
    else classification.verified.push(`Trial ${tid}`);
  }
  for (const fname of checkedFormulations) {
    const hasIssue = issues.some(i => i.formulation === fname);
    if (hasIssue) classification.unverified.push(`Formula ${fname}`);
    else classification.verified.push(`Formula ${fname}`);
  }
  if (/\b(average|mean|predicted|suggest|trend|inferred|likely|recommend)\b/i.test(String(responseText || ''))) {
    classification.inferred.push('Analytical / aggregated conclusion');
  }
  if (issues.length > 0 && classification.unverified.length === 0) {
    issues.forEach(i => classification.unverified.push(i.message));
  }

  // Detect contradictory records among cited trials of the same formulation
  const citedByForm = new Map();
  for (const tid of checkedTrialIds) {
    const tr = trialMap.get(tid.toLowerCase());
    if (!tr || !tr.FormulationName) continue;
    const fn = norm(tr.FormulationName);
    if (!citedByForm.has(fn)) citedByForm.set(fn, []);
    citedByForm.get(fn).push(tr);
  }
  const contradictions = [];
  for (const [fn, list] of citedByForm.entries()) {
    if (list.length >= 2) {
      const effs = list.map(t => Number(t.FinalEfficacy)).filter(n => !isNaN(n));
      if (effs.length >= 2 && (Math.max(...effs) - Math.min(...effs)) >= 35) {
        contradictions.push(`Formulation "${fn}" shows wide outcome variance across cited trials (${Math.min(...effs)}% vs ${Math.max(...effs)}%).`);
      }
    }
  }

  const verifiedEvidenceCount = classification.verified.length;
  const status = issues.length > 0
    ? 'Unverified'
    : verifiedEvidenceCount > 0
    ? 'Verified'
    : classification.inferred.length > 0
    ? 'Inferred'
    : 'Unverified';

  // Never mark an answer Verified unless at least one verifiable record was checked and no issues exist
  const verified = issues.length === 0 && verifiedEvidenceCount > 0;

  return {
    verified,
    status,
    issues,
    contradictions,
    classificationSummary: {
      verifiedCount: verifiedEvidenceCount,
      inferredCount: classification.inferred.length,
      unverifiedCount: classification.unverified.length,
      classification,
    },
    checkedTrialIds,
    checkedFormulations,
  };
}
