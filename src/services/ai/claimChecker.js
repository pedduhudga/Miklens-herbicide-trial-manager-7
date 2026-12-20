// src/services/ai/claimChecker.js
// Canonical Unified Claim & Evidence Verification Core
// Shared single source of truth used by both evidenceVerifier.js (DB record audit)
// and ragFaithfulness.js (RAG chunk faithfulness audit) so badges and alerts never contradict.

import { safeJsonParse } from '../../utils/helpers.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { calculateEfficacy, getObservationPrimaryValue } from '../../utils/categoryConfig.js';

export const NON_EFFICACY_PERCENT_TERMS_RE = /\b(w\/v|v\/v|concentration|concentrate|adjuvant|in water|solution|surfactant|emulsifier|confidence|humidity|rh|chance|probability|rain|precip|cv|variance|similarity|match|moisture|slope|r2|discount|margin|error|threshold|share|quota)\b|%w/i;
export const EFFICACY_CONTEXT_TERMS_RE = /\b(efficacy|control|kill|suppression|desiccation|reduction|wce|mortality)\b/i;

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const MARKDOWN_LINK_RE = /\[[^\]]*\]\([^)]*\)/g;

export function normClaimText(s = '') {
  return String(s || '').trim().toLowerCase();
}

/**
 * Strips markdown links and UUIDs from a line/snippet so hex fragments
 * like "402d" inside a UUID are never misread as "402 days".
 */
export function stripLinksAndUuids(text = '') {
  return String(text || '')
    .replace(MARKDOWN_LINK_RE, ' ')
    .replace(UUID_RE, ' ');
}

/**
 * Returns the exact single line/table row containing `index` with links and UUIDs stripped.
 */
export function extractSameRowWindow(fullText = '', index = 0, matchLength = 0) {
  const s = String(fullText || '');
  const lineStart = s.lastIndexOf('\n', index);
  const lineEnd = s.indexOf('\n', index + matchLength);
  const rowText = s.slice(lineStart === -1 ? 0 : lineStart + 1, lineEnd === -1 ? s.length : lineEnd);
  return stripLinksAndUuids(rowText);
}

/**
 * Extracts all recorded efficacy percentages for a trial across calculated summary
 * and individual post-treatment DAA observations (safely ignoring null/empty values).
 */
export function extractRecordedObservationEfficacies(trial, category = 'herbicide') {
  const cat = normClaimText(category || 'herbicide');
  const obs = safeJsonParse(trial?.EfficacyDataJSON, []);
  if (!Array.isArray(obs) || obs.length === 0) return [];

  const sortedObs = [...obs].sort(
    (a, b) => Number(a?.daa ?? a?.daysAfterApplication ?? 0) - Number(b?.daa ?? b?.daysAfterApplication ?? 0)
  );
  const baseObs = sortedObs.find(o => o?.isBaseline || Number(o?.daa ?? o?.daysAfterApplication ?? 0) === 0) || sortedObs[0] || null;
  const baseRaw = baseObs ? Number(getObservationPrimaryValue(cat, baseObs)) : NaN;
  const postObs = sortedObs.filter(o => Number(o?.daa ?? o?.daysAfterApplication ?? 0) > 0 && !o?.isBaseline);
  const obsToInspect = postObs.length > 0 ? postObs : sortedObs;

  const recordedSet = new Set();
  const calcEff = getTrialCalculatedEfficacy(trial, cat);
  if (calcEff !== null && Number.isFinite(calcEff)) {
    recordedSet.add(Math.round(calcEff));
  }

  obsToInspect.forEach(o => {
    const rawDirect =
      o?.controlPct ?? o?.control ?? o?.Control ?? o?.wce ??
      o?.efficacy ?? o?.Efficacy ?? o?.percentControl ?? o?.PercentControl ??
      o?.mortality ?? o?.Mortality ?? o?.vigorImprovementPct;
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

  return Array.from(recordedSet);
}

/**
 * Checks whether a percentage occurrence in `nearbyText` represents a non-efficacy metric
 * (such as confidence %, RH %, CV %, rain probability %, or concentration % w/v).
 * Optional `afterPctText` checks the immediate phrase right after `%` so an earlier "control"
 * in the same sentence cannot override e.g. "(95% confidence, 60% RH)".
 */
export function isNonEfficacyPercentageContext(nearbyText = '', afterPctText = '') {
  if (afterPctText) {
    const immediate = String(afterPctText).trim().toLowerCase().slice(0, 28);
    if (NON_EFFICACY_PERCENT_TERMS_RE.test(immediate)) {
      return true;
    }
  }
  const lower = String(nearbyText || '').toLowerCase();
  return NON_EFFICACY_PERCENT_TERMS_RE.test(lower) && !EFFICACY_CONTEXT_TERMS_RE.test(lower);
}

/**
 * Extracts trial focus links `[🔬 Trial: <Form> @ <Dose> (<ID>)](#/trials?focus=<ID>)`.
 */
export function extractTrialCitations(responseText = '') {
  const text = String(responseText || '');
  const re = /\[[^\]]*Trial:\s*([^@\]]+?)(?:\s*@[^\]]*)?\]\(#\/trials\?focus=([^)#\s]+)\)/gi;
  const out = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    out.push({
      citedFormRaw: m[1].trim(),
      citedForm: normClaimText(m[1]),
      trialId: decodeURIComponent(String(m[2] || '')).trim(),
      index: m.index,
      length: m[0].length,
    });
  }
  return out;
}

/**
 * Extracts formula focus links `[🧪 Formula: <Name>](#/formulations?focus=<ID_OR_NAME>)`.
 */
export function extractFormulaCitations(responseText = '') {
  const text = String(responseText || '');
  const re = /\[[^\]]*Formula:\s*([^\]]+)\]\(#\/formulations\?focus=([^)#\s]+)\)/gi;
  const out = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    out.push({
      citedNameRaw: m[1].trim(),
      citedName: normClaimText(m[1]),
      focusTarget: decodeURIComponent(String(m[2] || '')).trim(),
      index: m.index,
      length: m[0].length,
    });
  }
  return out;
}
