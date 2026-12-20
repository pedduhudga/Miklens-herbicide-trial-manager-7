// src/services/rag/ragFaithfulness.js
// Client-Side Zero-Cost Ground-Truth Verification & Hallucination Auditor (Self-RAG 2.1)
// Audits AI-generated agronomic responses against verified retrieved RAG database records.
// Strict entity-scoped verification: never falls back to unrelated records when an entity is named.

export function extractFactualClaims(responseText = '') {
  if (!responseText || typeof responseText !== 'string') return [];

  const claims = [];

  // 1. Efficacy percentage claims (exclude formulation concentration % like "5% adjuvant", "w/v", "v/v", "solution")
  const effRegex = /\b(\d{1,3})%\s*(?:w\/v|v\/v|w|control|kill|efficacy|desiccation|suppression|reduction)?/gi;
  let match;
  while ((match = effRegex.exec(responseText)) !== null) {
    const val = parseInt(match[1], 10);
    if (val >= 0 && val <= 100) {
      const windowStart = Math.max(0, match.index - 45);
      const windowEnd = Math.min(responseText.length, match.index + match[0].length + 45);
      const nearby = responseText.slice(windowStart, windowEnd).toLowerCase();
      const isNonEfficacyPercent = /\b(w\/v|v\/v|concentration|concentrate|adjuvant|in water|solution|surfactant|emulsifier|confidence|humidity|rh|chance|probability|rain|precip|cv|variance|similarity|match|moisture|slope|r2|discount|margin|error|threshold|share|quota)\b|%w/i.test(nearby);
      const isEfficacy = /\b(efficacy|control|kill|suppression|desiccation|reduction|wce|mortality)\b/i.test(nearby);
      if (isNonEfficacyPercent && !isEfficacy) {
        continue;
      }
      claims.push({
        type: 'efficacy',
        value: val,
        rawText: match[0].trim(),
        label: `${val}% Control`,
        index: match.index
      });
    }
  }

  // 2. Trial ID citations (numeric, prefixed, and UUIDs)
  const idRegex = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|17\d{8,14}|\d{7,15}|[A-Z]{1,4}-\d{2,6})\b/gi;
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
    if (tid) {
      return tid === String(claim.value).toLowerCase();
    }
    return cText.includes(String(claim.value).toLowerCase());
  }

  if (claim.type === 'efficacy') {
    const clause = String(claim.localClause || claim.localSentence || '');
    const daaMatch =
      clause.match(/\b(\d{1,3})\s*(?:days?\s*after\s*application|daa)\b/i) ||
      clause.match(/\bdaa\s*(\d{1,3})\b/i);

    if (daaMatch && Array.isArray(m.observations) && m.observations.length > 0) {
      const targetDaa = parseInt(daaMatch[1], 10);
      const obsAtDaa = m.observations.filter(o => o && o.daa != null && Number(o.daa) === targetDaa);
      if (obsAtDaa.length === 0) return false;
      return obsAtDaa.some(o => o.efficacy != null && Math.abs(Math.round(Number(o.efficacy)) - claim.value) <= 1);
    }

    const hasStructuredEfficacy =
      (m.efficacy != null && !isNaN(Number(m.efficacy))) ||
      (m.meanEfficacy != null && !isNaN(Number(m.meanEfficacy))) ||
      (m.avgEfficacy != null && !isNaN(parseInt(String(m.avgEfficacy), 10))) ||
      (Array.isArray(m.observations) && m.observations.length > 0);

    if (hasStructuredEfficacy) {
      if (m.efficacy != null && !isNaN(Number(m.efficacy)) && Math.abs(Math.round(Number(m.efficacy)) - claim.value) <= 1) return true;
      if (m.meanEfficacy != null && !isNaN(Number(m.meanEfficacy)) && Math.abs(Math.round(Number(m.meanEfficacy)) - claim.value) <= 1) return true;
      if (m.avgEfficacy != null && !isNaN(parseInt(String(m.avgEfficacy), 10)) && parseInt(String(m.avgEfficacy), 10) === claim.value) return true;
      if (Array.isArray(m.observations) && m.observations.some(o => o && o.efficacy != null && Math.abs(Math.round(Number(o.efficacy)) - claim.value) <= 1)) {
        return true;
      }
      return false;
    }

    return cText.includes(`${claim.value}%`) || cText.includes(`${claim.value - 1}%`) || cText.includes(`${claim.value + 1}%`);
  }

  if (claim.type === 'duration_or_daa') {
    if (Array.isArray(m.observations) && m.observations.some(o => o && o.daa != null && Number(o.daa) === claim.value)) {
      return true;
    }
    const hasStructuredDuration =
      (m.controlDays != null && !isNaN(Number(m.controlDays))) ||
      (m.avgDuration != null && !isNaN(Number(m.avgDuration)));

    if (hasStructuredDuration) {
      if (m.controlDays != null && !isNaN(Number(m.controlDays)) && Number(m.controlDays) === claim.value) return true;
      if (m.avgDuration != null && !isNaN(Number(m.avgDuration)) && Number(m.avgDuration) === claim.value) return true;
      return false;
    }

    return (
      cText.includes(`${claim.value} days`) ||
      cText.includes(`${claim.value}d`) ||
      cText.includes(`daa ${claim.value}`) ||
      cText.includes(`${claim.value} daa`)
    );
  }

  if (claim.type === 'cost') {
    const hasStructuredCost =
      (m.costPerL != null && !isNaN(Number(m.costPerL))) ||
      (m.cost != null && !isNaN(Number(m.cost)));
    if (hasStructuredCost) {
      if (m.costPerL != null && Math.abs(Number(m.costPerL) - claim.value) < 0.05) return true;
      if (m.cost != null && Math.abs(Number(m.cost) - claim.value) < 0.05) return true;
      return false;
    }
    return cText.includes(`${claim.value}`);
  }

  if (claim.type === 'dosage') {
    const norm = claim.value.toLowerCase();
    const compact = norm.replace(/\s+/g, '');
    if (m.dosage != null && String(m.dosage).trim() !== '' && String(m.dosage).toLowerCase() !== 'standard') {
      const mDosageCompact = String(m.dosage).toLowerCase().replace(/\s+/g, '');
      return mDosageCompact === compact;
    }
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
      faithfulnessScore: null,
      numericAccuracyPct: null,
      sourceCoverageCount: retrievedChunks.length,
      isFaithful: true,
      verifiedClaimsCount: 0,
      unverifiedClaimsCount: 0,
      unsupportedClaimsCount: 0,
      totalClaims: 0,
      claims: [],
      auditBadge: 'No numeric claims to check',
      verifiedRecordCount: retrievedChunks.length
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
    const explicitIdsInSentence = localSentence.match(/\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|17\d{8,14}|\d{7,15}|[A-Z]{1,4}-\d{2,6})\b/gi) || [];
    const formulaLinkMatch = localSentence.match(/Formula:\s*([^\]\n)]+)/gi) || [];
    const camelCaseEntities = localSentence.match(/\b[A-Z][a-z0-9]+[A-Z][a-zA-Z0-9-]*\b/g) || [];
    const codeEntities = (localSentence.match(/\b[A-Z]{2,}[A-Z0-9-]*\b/g) || [])
      .filter(w => !new Set(['WCE', 'DAA', 'ANOVA', 'ED50', 'ED90', 'RCBD', 'CRD', 'RAG', 'AI', 'ML', 'PH', 'EC', 'SC', 'WG', 'SL', 'IPA']).has(w));

    // Only treat as an explicit entity citation when a Trial ID, Formula: X link, CamelCase name, or product code is present
    // (avoids false "Unsupported" on ordinary TitleCase sentence starters like "Maximum", "Complete", "Sustained")
    const hasExplicitEntity =
      explicitIdsInSentence.length > 0 ||
      formulaLinkMatch.length > 0 ||
      camelCaseEntities.length > 0 ||
      codeEntities.length > 0;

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
      const relIdx = Math.max(0, claim.index - startBound);
      const beforeText = localSentence.slice(0, relIdx);
      const afterText = localSentence.slice(relIdx);
      const clauseStart = Math.max(beforeText.lastIndexOf(','), beforeText.lastIndexOf(';'), beforeText.search(/\band\b(?![\s\S]*\band\b)/i));
      const clauseEndMatch = afterText.search(/,|;|\band\b/i);
      const localClause = localSentence.slice(
        clauseStart !== -1 ? clauseStart : 0,
        clauseEndMatch !== -1 ? relIdx + clauseEndMatch : localSentence.length
      );
      for (const chunk of targetChunks) {
        if (verifyClaimAgainstChunk({ ...claim, localSentence, localClause }, chunk)) {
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
  const faithfulnessScore = total > 0 ? Math.round((verifiedCount / total) * 100) : null;
  const isFaithful = (faithfulnessScore === null || faithfulnessScore >= 75) && unsupportedCount === 0;
  const matchedSources = new Set(auditedClaims.map(c => c.groundTruthSourceId).filter(Boolean));

  let auditBadge = `Numeric claim check: ${verifiedCount}/${total} matched records`;
  if ((faithfulnessScore !== null && faithfulnessScore < 70) || unsupportedCount > 0) {
    auditBadge = `Numeric claim check: ${verifiedCount}/${total} matched (${unsupportedCount} unverified)`;
  }

  return {
    faithfulnessScore,
    numericAccuracyPct: faithfulnessScore,
    sourceCoverageCount: matchedSources.size,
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
