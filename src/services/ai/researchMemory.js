// src/services/ai/researchMemory.js
// Persistent Project-Specific & Category-Specific Research Memory
// Tracks formulations discussed, target species, earlier experimental findings,
// unresolved questions, candidate modifications, and next planned experiments.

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

function getBucketKey(category = 'herbicide', projectId = 'default') {
  return `${String(category || 'herbicide').toLowerCase()}::${String(projectId || 'default')}`;
}

export function loadResearchMemory(category = 'herbicide', projectId = 'default') {
  const store = readMemoryStore();
  const key = getBucketKey(category, projectId);
  return store[key] || {
    category,
    projectId,
    formulationsDiscussed: [],
    targetSpecies: [],
    earlierFindings: [],
    unresolvedQuestions: [],
    candidateModifications: [],
    nextPlannedExperiments: [],
    updatedAt: null
  };
}

export function updateResearchMemory({
  category = 'herbicide',
  projectId = 'default',
  formulations = [],
  targets = [],
  finding = null,
  unresolvedQuestion = null,
  candidateModification = null,
  nextExperiment = null
}) {
  const store = readMemoryStore();
  const key = getBucketKey(category, projectId);
  const current = loadResearchMemory(category, projectId);

  const pushUnique = (arr, items, limit = 8) => {
    const list = Array.isArray(items) ? items : [items];
    const merged = [...list.filter(Boolean), ...arr.filter(x => !list.includes(x))];
    return merged.slice(0, limit);
  };

  const updated = {
    ...current,
    formulationsDiscussed: formulations.length ? pushUnique(current.formulationsDiscussed, formulations, 10) : current.formulationsDiscussed,
    targetSpecies: targets.length ? pushUnique(current.targetSpecies, targets, 10) : current.targetSpecies,
    earlierFindings: finding ? pushUnique(current.earlierFindings, finding, 8) : current.earlierFindings,
    unresolvedQuestions: unresolvedQuestion ? pushUnique(current.unresolvedQuestions, unresolvedQuestion, 6) : current.unresolvedQuestions,
    candidateModifications: candidateModification ? pushUnique(current.candidateModifications, candidateModification, 6) : current.candidateModifications,
    nextPlannedExperiments: nextExperiment ? pushUnique(current.nextPlannedExperiments, nextExperiment, 5) : current.nextPlannedExperiments,
    updatedAt: new Date().toISOString()
  };

  store[key] = updated;
  writeMemoryStore(store);
  return updated;
}

export function formatResearchMemoryContext(category = 'herbicide', projectId = 'default') {
  const mem = loadResearchMemory(category, projectId);
  const parts = [];
  if (mem.formulationsDiscussed.length) parts.push(`Formulations Discussed: ${mem.formulationsDiscussed.slice(0, 5).join(', ')}`);
  if (mem.targetSpecies.length) parts.push(`Target Species: ${mem.targetSpecies.slice(0, 5).join(', ')}`);
  if (mem.earlierFindings.length) parts.push(`Earlier Findings: ${mem.earlierFindings.slice(0, 3).join(' | ')}`);
  if (mem.unresolvedQuestions.length) parts.push(`Unresolved Questions: ${mem.unresolvedQuestions.slice(0, 2).join(' | ')}`);
  if (mem.candidateModifications.length) parts.push(`Candidate Modifications: ${mem.candidateModifications.slice(0, 2).join(' | ')}`);
  if (mem.nextPlannedExperiments.length) parts.push(`Next Planned Experiments: ${mem.nextPlannedExperiments.slice(0, 2).join(' | ')}`);

  if (parts.length === 0) return '';
  return `PERSISTENT RESEARCH MEMORY (${category.toUpperCase()}):\n- ${parts.join('\n- ')}`;
}
