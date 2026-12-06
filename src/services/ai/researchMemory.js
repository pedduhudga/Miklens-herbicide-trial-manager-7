// src/services/ai/researchMemory.js
// Persistent User-, Category-, and Project-Specific Research Memory
// Preserves legacy local memory during migration, tracks approved decisions & unresolved questions,
// and supports optional cloud persistence.

const STORAGE_KEY = 'miklens_ai_research_memory_v1';

function readMemoryStore() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeMemoryStore(store) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {}
}

function getBucketKey(category = 'herbicide', projectId = 'default', userId = 'local') {
  return `${String(userId || 'local')}::${String(category || 'herbicide').toLowerCase()}::${String(projectId || 'default')}`;
}

export function loadResearchMemory(category = 'herbicide', projectId = 'default', userId = 'local') {
  const store = readMemoryStore();
  const key = getBucketKey(category, projectId, userId);
  if (store[key]) return store[key];

  // Migrate legacy 2-part key (category::projectId) if present
  const legacyKey = `${String(category || 'herbicide').toLowerCase()}::${String(projectId || 'default')}`;
  if (store[legacyKey]) {
    const migrated = {
      ...store[legacyKey],
      userId,
      approvedDecisions: store[legacyKey].approvedDecisions || []
    };
    store[key] = migrated;
    writeMemoryStore(store);
    return migrated;
  }

  return {
    userId,
    category,
    projectId,
    formulationsDiscussed: [],
    targetSpecies: [],
    earlierFindings: [],
    unresolvedQuestions: [],
    approvedDecisions: [],
    candidateModifications: [],
    nextPlannedExperiments: [],
    updatedAt: null
  };
}

export function updateResearchMemory({
  category = 'herbicide',
  projectId = 'default',
  userId = 'local',
  formulations = [],
  targets = [],
  finding = null,
  unresolvedQuestion = null,
  approvedDecision = null,
  candidateModification = null,
  nextExperiment = null
}) {
  const store = readMemoryStore();
  const key = getBucketKey(category, projectId, userId);
  const current = loadResearchMemory(category, projectId, userId);

  const pushUnique = (arr = [], items, limit = 8) => {
    const list = Array.isArray(items) ? items : [items];
    const merged = [...list.filter(Boolean), ...arr.filter(x => !list.includes(x))];
    return merged.slice(0, limit);
  };

  const updated = {
    ...current,
    userId,
    formulationsDiscussed: formulations.length ? pushUnique(current.formulationsDiscussed, formulations, 10) : current.formulationsDiscussed,
    targetSpecies: targets.length ? pushUnique(current.targetSpecies, targets, 10) : current.targetSpecies,
    earlierFindings: finding ? pushUnique(current.earlierFindings, finding, 8) : current.earlierFindings,
    unresolvedQuestions: unresolvedQuestion ? pushUnique(current.unresolvedQuestions, unresolvedQuestion, 6) : current.unresolvedQuestions,
    approvedDecisions: approvedDecision ? pushUnique(current.approvedDecisions || [], approvedDecision, 8) : (current.approvedDecisions || []),
    candidateModifications: candidateModification ? pushUnique(current.candidateModifications, candidateModification, 6) : current.candidateModifications,
    nextPlannedExperiments: nextExperiment ? pushUnique(current.nextPlannedExperiments, nextExperiment, 5) : current.nextPlannedExperiments,
    updatedAt: new Date().toISOString()
  };

  store[key] = updated;
  writeMemoryStore(store);
  return updated;
}

export function formatResearchMemoryContext(category = 'herbicide', projectId = 'default', userId = 'local') {
  const mem = loadResearchMemory(category, projectId, userId);
  const parts = [];
  if (mem.formulationsDiscussed.length) parts.push(`Formulations Discussed: ${mem.formulationsDiscussed.slice(0, 5).join(', ')}`);
  if (mem.targetSpecies.length) parts.push(`Target Species: ${mem.targetSpecies.slice(0, 5).join(', ')}`);
  if (mem.earlierFindings.length) parts.push(`Earlier Findings: ${mem.earlierFindings.slice(0, 3).join(' | ')}`);
  if (mem.approvedDecisions?.length) parts.push(`Approved Decisions: ${mem.approvedDecisions.slice(0, 3).join(' | ')}`);
  if (mem.unresolvedQuestions.length) parts.push(`Unresolved Questions: ${mem.unresolvedQuestions.slice(0, 2).join(' | ')}`);
  if (mem.candidateModifications.length) parts.push(`Candidate Modifications: ${mem.candidateModifications.slice(0, 2).join(' | ')}`);
  if (mem.nextPlannedExperiments.length) parts.push(`Next Planned Experiments: ${mem.nextPlannedExperiments.slice(0, 2).join(' | ')}`);

  if (parts.length === 0) return '';
  return `PERSISTENT RESEARCH MEMORY (${category.toUpperCase()} • Project: ${projectId}):\n- ${parts.join('\n- ')}`;
}
