// src/services/rag/ragFaithfulness.js
// Client-Side Zero-Cost Ground-Truth Verification & Hallucination Auditor (Self-RAG 2.1)
// Audits AI-generated agronomic responses against verified retrieved RAG database records.
// Strict entity-scoped verification: never falls back to unrelated records when an entity is named.

export function extractFactualClaims(responseText = '') {
  if (!responseText || typeof responseText !== 'string') return [];

  const claims = [];

  // 1. Efficacy percentage claims
  const effRegex = /\b(\d{1,3})%\s*(?:control|kill|efficacy|desiccation|suppression|reduction)?/gi;
  let match;
  while ((match = effRegex.exec(responseText)) !== null) {
    const val = parseInt(match[1], 10);
    if (val >= 0 && val <= 100) {
      claims.push({
        type: 'efficacy',
        value: val,
        rawText: match[0].trim(),
        label: `${val}% Control`,
        index: match.index
      });
    }
  }

  // 2. Trial ID citations
  const idRegex = /\b(17\d{8,14}|\d{7,15}|[A-Z]{1,4}-\d{2,6})\b/g;
  while ((match = idRegex.exec(responseText)) !== null) {
    claims.push({
      type: 'trial_id',
      value: match[1],
      rawText: match[0],
      label: `Trial #${match[1]}`,
      index: match.index
    });
  }

  // 3. Control duration days / DAA
  const daysRegex = /\b(\d{1,3})\s*(?:d\b|days\b|days\s+control|daa\b)/gi;
  while ((match = daysRegex.exec(responseText)) !== null) {
    claims.push({
      type: 'duration_or_daa',
      value: parseInt(match[1], 10),
      rawText: match[0].trim(),
      label: match[0].trim(),
      index: match.index
    });
  }

  // 4. Cost figures
  const costRegex = /₹\s*(\d+(?:\.\d{1,2})?)/g;
  while ((match = costRegex.exec(responseText)) !== null) {
    claims.push({
      type: 'cost',
      value: parseFloat(match[1]),
      rawText: match[0],
      label: `₹${match[1]}/L`,
      index: match.index
    });
  }

  // 5. Dosage specifications
  const doseRegex = /\b(\d+(?:\.\d+)?)\s*(ml\/L|ml|L\/ha|g\/L|g\/ha|kg\/ha)\b/gi;
  while ((match = doseRegex.exec(responseText)) !== null) {
    claims.push({
      type: 'dosage',
      value: match[0].trim(),
      rawText: match[0].trim(),
      label: `Dosage ${match[0].trim()}`,
      index: match.index
    });
  }

  // 6. Microclimate temperature
  const wxRegex = /\b(\d{1,2})\s*°C\b/gi;
  while ((match = wxRegex.exec(responseText)) !== null) {
    claims.push({
      type: 'temperature',
      value: parseInt(match[1], 10),
      rawText: match[0].trim(),
      label: `${match[1]}°C Temperature`,
      index: match.index
    });
  }

  return claims;
}

/**
 * Verifies a single claim against a chunk's structured metadata first, then text.
 */
function verifyClaimAgainstChunk(claim, chunk) {
  const m = chunk.metadata || {};
  const cText = `${chunk.title || ''} ${chunk.text || ''}`.toLowerCase();
  const cCompact = cText.replace(/\s+/g, '');

  if (claim.type === 'trial_id') {
    const tid = String(m.trialId || chunk.entityId || '').toLowerCase();
    return tid === String(claim.value).toLowerCase() || cText.includes(String(claim.value).toLowerCase());
  }

  if (claim.type === 'efficacy') {
    if (m.efficacy != null && Math.abs(Math.round(Number(m.efficacy)) - claim.value) <= 1) return true;
    if (m.meanEfficacy != null && Math.abs(Math.round(Number(m.meanEfficacy)) - claim.value) <= 1) return true;
    if (m.avgEfficacy != null && parseInt(String(m.avgEfficacy), 10) === claim.value) return true;
    return cText.includes(`${claim.value}%`) || cText.includes(`${claim.value - 1}%`) || cText.includes(`${claim.value + 1}%`);
  }

  if (claim.type === 'duration_or_daa') {
    if (m.controlDays != null && !isNaN(Number(m.controlDays)) && Number(m.controlDays) === claim.value) return true;
    if (m.avgDuration != null && !isNaN(Number(m.avgDuration)) && Number(m.avgDuration) === claim.value) return true;
    return (
      cText.includes(`${claim.value} days`) ||
      cText.includes(`${claim.value}d`) ||
      cText.includes(`daa ${claim.value}`) ||
      cText.includes(`${claim.value} daa`)
    );
  }

  if (claim.type === 'cost') {
    if (m.costPerL != null && Math.abs(Number(m.costPerL) - claim.value) < 0.05) return true;
    if (m.cost != null && Math.abs(Number(m.cost) - claim.value) < 0.05) return true;
    return cText.includes(`${claim.value}`);
  }

  if (claim.type === 'dosage') {
    const norm = claim.value.toLowerCase();
    const compact = norm.replace(/\s+/g, '');
    if (m.dosage && String(m.dosage).toLowerCase().replace(/\s+/g, '') === compact) return true;
    return cText.includes(norm) || cCompact.includes(compact);
  }

  if (claim.type === 'temperature') {
    return cText.includes(`${claim.value}°c`) || cText.includes(`${claim.value} °c`);
  }

  return false;
}

/**
 * Audits extracted claims against retrieved ground-truth chunks.
 * Strictly prohibits falling back to unrelated chunks when an entity is named in the sentence.
 */
export function auditResponseFaithfulness(responseText = '', retrievedChunks = []) {
  if (!responseText) {
    return {
      faithfulnessScore: 100,
      isFaithful: true,
      verifiedClaimsCount: 0,
      unverifiedClaimsCount: 0,
      unsupportedClaimsCount: 0,
      claims: [],
      auditBadge: 'No Claims To Verify'
    };
  }

  if (!retrievedChunks || retrievedChunks.length === 0) {
    return {
      faithfulnessScore: 0,
      isFaithful: false,
      verifiedClaimsCount: 0,
      unverifiedClaimsCount: 0,
      unsupportedClaimsCount: 0,
      claims: [],
      auditBadge: 'Unverified (0 Ground-Truth Records)'
    };
  }

  const claims = extractFactualClaims(responseText);
  if (claims.length === 0) {
    return {
      faithfulnessScore: 100,
      isFaithful: true,
      verifiedClaimsCount: 0,
      unverifiedClaimsCount: 0,
      unsupportedClaimsCount: 0,
      claims: [],
      auditBadge: '100% Concept Grounded'
    };
  }

  let verifiedCount = 0;
  let unverifiedCount = 0;
  let unsupportedCount = 0;

  const auditedClaims = claims.map(claim => {
    const prevNl = responseText.lastIndexOf('\n', claim.index);
    const prevDot = responseText.lastIndexOf('. ', claim.index);
    const startBound = Math.max(0, prevNl !== -1 ? prevNl + 1 : 0, prevDot !== -1 ? prevDot + 2 : 0);
    const nextNl = responseText.indexOf('\n', claim.index);
    const nextDot = responseText.indexOf('. ', claim.index);
    const endBound = Math.min(
      responseText.length,
      nextNl !== -1 ? nextNl : responseText.length,
      nextDot !== -1 ? nextDot : responseText.length
    );
    const localSentence = responseText.slice(startBound, endBound);
    const localLower = localSentence.toLowerCase();

    // Detect if the sentence explicitly names a Trial ID or Formulation/Title entity
    const explicitIdsInSentence = localSentence.match(/\b(17\d{8,14}|\d{7,15}|[A-Z]{1,4}-\d{2,6})\b/g) || [];
    const explicitFormulaPhrases = [];
    const formulaLinkMatch = localSentence.match(/Formula:\s*([^\]\n)]+)/gi) || [];
    formulaLinkMatch.forEach(m => explicitFormulaPhrases.push(m.replace(/Formula:\s*/i, '').trim().toLowerCase()));
    const namedEntityMatch = localSentence.match(/\b([A-Z][a-zA-Z0-9-]{2,})\b/g) || [];
    const nonEntityWords = new Set(['trial', 'trials', 'formula', 'formulation', 'control', 'efficacy', 'daa', 'days', 'dosage', 'table', 'mean', 'peak', 'average', 'achieved', 'demonstrated', 'showed', 'observed', 'the', 'and', 'for']);
    namedEntityMatch.forEach(w => {
      const wl = w.toLowerCase();
      if (!nonEntityWords.has(wl)) explicitFormulaPhrases.push(wl);
    });

    const hasExplicitEntity = explicitIdsInSentence.length > 0 || explicitFormulaPhrases.length > 0;

    // Match chunks to explicitly named entities in the sentence
    const scopedChunks = retrievedChunks.filter(c => {
      const m = c.metadata || {};
      const tid = String(m.trialId || c.entityId || '').toLowerCase();
      const fname = String(m.formulation || m.formulationName || '').toLowerCase();
      const cHeader = `${c.id || ''} ${c.title || ''}`.toLowerCase();
      if (explicitIdsInSentence.some(id => {
        const idL = id.toLowerCase();
        return idL === tid || (tid && localLower.includes(tid)) || cHeader.includes(idL);
      })) {
        return true;
      }
      if (fname.length >= 2 && localLower.includes(fname)) {
        return true;
      }
      return false;
    });

    let verified = false;
    let status = 'unverified';
    let groundTruthSource = null;
    let groundTruthSourceId = null;

    if (hasExplicitEntity && scopedChunks.length === 0) {
      // STRICT RULE: Explicitly named entity has NO matching chunk -> NEVER fall back to unrelated chunks!
      verified = false;
      status = 'unsupported';
    } else {
      const targetChunks = scopedChunks.length > 0 ? scopedChunks : retrievedChunks;
      for (const chunk of targetChunks) {
        if (verifyClaimAgainstChunk(claim, chunk)) {
          verified = true;
          status = 'verified';
          groundTruthSource = chunk.title;
          groundTruthSourceId = chunk.id;
          break;
        }
      }
      if (!verified && scopedChunks.length > 0) {
        status = 'unsupported';
      }
    }

    if (verified) {
      verifiedCount++;
    } else if (status === 'unsupported') {
      unsupportedCount++;
      unverifiedCount++;
    } else {
      unverifiedCount++;
    }

    return {
      ...claim,
      verified,
      status,
      groundTruthSource,
      groundTruthSourceId
    };
  });

  const total = verifiedCount + unverifiedCount;
  const faithfulnessScore = total > 0 ? Math.round((verifiedCount / total) * 100) : 0;
  const isFaithful = faithfulnessScore >= 75 && unsupportedCount === 0;

  let auditBadge = '100% Ground-Truth Verified';
  if (faithfulnessScore < 70 || unsupportedCount > 0) {
    auditBadge = `Caution: ${faithfulnessScore}% Verified (${unsupportedCount} Unsupported)`;
  } else if (faithfulnessScore < 95) {
    auditBadge = `${faithfulnessScore}% Grounded (${verifiedCount}/${total} Claims)`;
  }

  return {
    faithfulnessScore,
    isFaithful,
    verifiedClaimsCount: verifiedCount,
    unverifiedClaimsCount: unverifiedCount,
    unsupportedClaimsCount: unsupportedCount,
    totalClaims: total,
    claims: auditedClaims,
    auditBadge,
    verifiedRecordCount: retrievedChunks.length
  };
}
