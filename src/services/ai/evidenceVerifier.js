// src/services/ai/evidenceVerifier.js
// Pre-output Evidence Verification Engine
// Verifies referenced Trial IDs, Formulation links, and observation completeness against live DB records.

import { safeJsonParse } from '../../utils/helpers.js';

function norm(s = '') {
  return String(s || '').trim().toLowerCase();
}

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
  const trialLinkRe = /\[[^\]]*Trial:\s*([^@\]]+?)(?:\s*@[^\]]*)?\]\(#\/trials\?focus=([^)#\s]+)\)/gi;
  let m;
  while ((m = trialLinkRe.exec(String(responseText || ''))) !== null) {
    const citedForm = norm(m[1]);
    const citedId = decodeURIComponent(String(m[2] || '')).trim();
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
        message: `Trial "${citedId}" belongs to "${actualTrial.FormulationName}", not "${m[1].trim()}".`,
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
    }
  }

  // 2. Check Formula focus links
  const formLinkRe = /\[[^\]]*Formula:\s*([^\]]+)\]\(#\/formulations\?focus=([^)#\s]+)\)/gi;
  while ((m = formLinkRe.exec(String(responseText || ''))) !== null) {
    const citedName = norm(m[1]);
    checkedFormulations.push(m[1].trim());
    if (citedName && !formSet.has(citedName)) {
      const partial = Array.from(formSet).some(f => f.includes(citedName) || citedName.includes(f));
      if (!partial) {
        issues.push({
          type: 'missing_formulation_record',
          formulation: m[1].trim(),
          message: `Referenced formulation "${m[1].trim()}" was not found in the ${cat} database.`,
        });
      }
    }
  }

  // 3. Classify claims into Verified / Inferred / Unverified and detect contradictory trials
  const classification = { verified: [], inferred: [], unverified: [] };
  if (checkedTrialIds.length > 0 || checkedFormulations.length > 0) {
    for (const tid of checkedTrialIds) {
      const hasIssue = issues.some(i => i.trialId === tid);
      if (hasIssue) classification.unverified.push(`Trial ${tid}`);
      else classification.verified.push(`Trial ${tid}`);
    }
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

  return {
    verified: issues.length === 0,
    issues,
    contradictions,
    classificationSummary: {
      verifiedCount: classification.verified.length,
      inferredCount: classification.inferred.length,
      unverifiedCount: classification.unverified.length,
      classification,
    },
    checkedTrialIds,
    checkedFormulations,
  };
}
