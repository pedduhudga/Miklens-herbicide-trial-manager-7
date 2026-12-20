// src/services/ai/evidenceVerifier.js
// Pre-output Evidence Verification Engine
// Verifies referenced Trial IDs, Formulation links, and observation completeness against live DB records.

import { safeJsonParse } from '../../utils/helpers.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { calculateEfficacy, getObservationPrimaryValue } from '../../utils/categoryConfig.js';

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
    } else {
      // Check numeric efficacy & control duration on the SAME line/row as the cited trial link
      // (prevents cross-row bleed into adjacent trials AND strips UUIDs/URLs so e.g. "402d" inside a UUID is never read as "402 days")
      const fullText = String(responseText || '');
      const lineStart = fullText.lastIndexOf('\n', m.index);
      const lineEnd = fullText.indexOf('\n', m.index + m[0].length);
      const rowText = fullText.slice(lineStart === -1 ? 0 : lineStart + 1, lineEnd === -1 ? fullText.length : lineEnd);
      const windowStr = rowText
        .replace(/\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, ' ');
      const effMatch = windowStr.match(/\b(\d{1,3})%(?!\w)/);
      if (effMatch) {
        const claimedEff = Number(effMatch[1]);
        const sortedObs = [...obs].sort((a, b) => Number(a?.daa ?? a?.daysAfterApplication ?? 0) - Number(b?.daa ?? b?.daysAfterApplication ?? 0));
        const baseObs = sortedObs.find(o => o?.isBaseline || Number(o?.daa ?? o?.daysAfterApplication ?? 0) === 0) || sortedObs[0] || null;
        const baseRaw = baseObs ? Number(getObservationPrimaryValue(cat, baseObs)) : NaN;
        const postObs = sortedObs.filter(o => Number(o?.daa ?? o?.daysAfterApplication ?? 0) > 0 && !o?.isBaseline);
        const obsToInspect = postObs.length > 0 ? postObs : sortedObs;

        const recordedSet = new Set();
        const calcEff = getTrialCalculatedEfficacy(actualTrial, cat);
        if (calcEff !== null && Number.isFinite(calcEff)) {
          recordedSet.add(Math.round(calcEff));
        }

        obsToInspect.forEach(o => {
          const rawDirect = o?.controlPct ?? o?.control ?? o?.Control ?? o?.wce ?? o?.efficacy ?? o?.Efficacy ?? o?.percentControl ?? o?.PercentControl ?? o?.mortality ?? o?.Mortality ?? o?.vigorImprovementPct;
          const direct = (rawDirect === null || rawDirect === undefined || rawDirect === '') ? NaN : Number(rawDirect);
          if (Number.isFinite(direct)) {
            recordedSet.add(Math.round(direct));
          } else if (Number.isFinite(baseRaw) && baseRaw > 0) {
            const rawVal = Number(getObservationPrimaryValue(cat, o));
            if (Number.isFinite(rawVal)) {
              const derived = calculateEfficacy(cat, rawVal, baseRaw);
              if (derived !== null && Number.isFinite(derived)) {
                recordedSet.add(Math.round(Math.max(0, Math.min(100, derived))));
              }
            }
          }
        });

        const recordedEffs = Array.from(recordedSet);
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
