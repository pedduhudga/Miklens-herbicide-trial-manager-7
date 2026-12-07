// src/services/ai/databaseIntelligence.js
// Deterministic Complete Database Intelligence Engine (0 API Tokens, 100% Exact Calculations)
// Answers structured counts, aggregations, investigator leaderboards, incomplete-data audits,
// rainfall-impact queries, date-filtered queries, and complete formulation histories directly from DB records.

import { safeJsonParse } from '../../utils/helpers.js';
import { getTrialCalculatedEfficacy } from '../../utils/formulationTrialUtils.js';
import { calculateEffectiveControlDays } from '../../utils/trialLifecycle.js';
import { extractCleanDosage } from '../../utils/trialDoctorFixer.js';
import { findFuzzyEntityInQuery, KNOWN_AGRONOMIC_TARGETS } from '../rag/ragHybridSearch.js';

function norm(s = '') {
  return String(s || '').trim().toLowerCase();
}

function getTrialDays(t) {
  const hasExp = t.FinalControlDuration !== undefined && t.FinalControlDuration !== null && String(t.FinalControlDuration).trim() !== '';
  return hasExp ? Number(t.FinalControlDuration) : Number(calculateEffectiveControlDays(t) || 0);
}

function getTrialTarget(t) {
  return t.WeedSpecies || t.WeedTarget || t.DiseaseTarget || t.PestTarget || t.NutrientType || t.BiostimulantType || t.Target || 'Mixed';
}

function getTrialInvestigator(t) {
  return String(t.InvestigatorName || t.InvestigatorEmail || t.SharedBy || t.CreatedBy || 'Unassigned').trim();
}

function parseTrialDate(t) {
  const raw = t.Date || t.CreatedAt;
  if (!raw) return null;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}

function hasObservations(t) {
  const obs = safeJsonParse(t.EfficacyDataJSON, []);
  return Array.isArray(obs) && obs.length > 0;
}

/**
 * Queries and filters category trials deterministically.
 */
export function searchDatabase({
  trials = [],
  formulations = [],
  projects = [],
  activeCategory = 'herbicide',
  filters = {}
} = {}) {
  const cat = norm(activeCategory || 'herbicide');
  const catTrials = (trials || []).filter(t => norm(t.Category || 'herbicide') === cat);
  const catForms = (formulations || []).filter(f => norm(f.Category || 'herbicide') === cat);
  const catProjects = (projects || []).filter(p => norm(p.Category || 'herbicide') === cat);

  let matchedTrials = catTrials;

  if (filters.sinceDate instanceof Date) {
    matchedTrials = matchedTrials.filter(t => {
      const d = parseTrialDate(t);
      return d && d >= filters.sinceDate;
    });
  }
  if (filters.target) {
    const tgt = norm(filters.target);
    matchedTrials = matchedTrials.filter(t => norm(getTrialTarget(t)).includes(tgt));
  }
  if (filters.investigator) {
    const inv = norm(filters.investigator);
    matchedTrials = matchedTrials.filter(t => norm(getTrialInvestigator(t)).includes(inv));
  }
  if (filters.formulation) {
    const fn = norm(filters.formulation);
    const matchingFormIds = new Set(
      catForms.filter(f => norm(f.Name || f.FormulationName).includes(fn)).map(f => String(f.ID || f.id))
    );
    matchedTrials = matchedTrials.filter(t =>
      norm(t.FormulationName).includes(fn) || matchingFormIds.has(String(t.FormulationID || t.FormulationId || ''))
    );
  }
  if (filters.dosage) {
    const dose = norm(filters.dosage).replace(/\s+/g, '');
    matchedTrials = matchedTrials.filter(t =>
      norm(`${extractCleanDosage(t)} ${t.Dosage || ''}`).replace(/\s+/g, '').includes(dose)
    );
  }
  if (filters.rainAfterSpray) {
    matchedTrials = matchedTrials.filter(t => Number(t.Rainfall || 0) > 0 || /\brain|washoff\b/i.test(String(t.Notes || '')));
  }

  return {
    category: cat,
    trials: matchedTrials,
    totalCategoryTrials: catTrials.length,
    formulations: catForms,
    projects: catProjects
  };
}

/**
 * Returns complete historical timeline for a formulation across all trials.
 */
export function getFormulationHistory(formulationName, { trials = [], formulations = [], activeCategory = 'herbicide' } = {}) {
  const res = searchDatabase({
    trials,
    formulations,
    activeCategory,
    filters: { formulation: formulationName }
  });
  const sorted = [...res.trials].sort((a, b) => {
    const da = parseTrialDate(a)?.getTime() || 0;
    const db = parseTrialDate(b)?.getTime() || 0;
    return db - da;
  });
  return {
    formulationName,
    trialCount: sorted.length,
    trials: sorted.map(t => ({
      id: String(t.ID || t.id),
      formulation: t.FormulationName || formulationName,
      dosage: extractCleanDosage(t),
      target: getTrialTarget(t),
      date: t.Date || t.CreatedAt || 'N/A',
      efficacy: getTrialCalculatedEfficacy(t, res.category),
      controlDays: getTrialDays(t),
      finalized: Boolean(t.IsCompleted || t.ControlFinalized),
      investigator: getTrialInvestigator(t)
    }))
  };
}

/**
 * Detects and deterministically solves structured database questions (counts, since-month,
 * investigator rankings, uncompleted formulations, rainfall drops, incomplete projects, formulation history).
 */
export function answerStructuredDatabaseQuery(query = '', context = {}) {
  const q = String(query || '').trim();
  const qLower = q.toLowerCase();
  const activeCategory = norm(context.activeCategory || 'herbicide');
  const trials = Array.isArray(context.trials) ? context.trials : [];
  const formulations = Array.isArray(context.formulations) ? context.formulations : [];
  const projects = Array.isArray(context.projects) ? context.projects : [];

  const catTrials = trials.filter(t => norm(t.Category || 'herbicide') === activeCategory);
  const catForms = formulations.filter(f => norm(f.Category || 'herbicide') === activeCategory);
  const catProjects = projects.filter(p => norm(p.Category || 'herbicide') === activeCategory);
  const effThreshold = (activeCategory === 'nutrition' || activeCategory === 'biostimulant') ? 15 : 70;

  // 1. "How many trials since <Month>?" or "How many trials do we have?"
  const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const sinceMonthMatch = qLower.match(/\bsince\s+(january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+(\d{4}))?\b/i);
  if (sinceMonthMatch || /\bhow many\b.*\btrials\b/i.test(qLower)) {
    let sinceDate = null;
    let sinceLabel = '';
    if (sinceMonthMatch) {
      const mIdx = monthNames.indexOf(sinceMonthMatch[1].toLowerCase());
      const now = new Date();
      let yr = sinceMonthMatch[2] ? parseInt(sinceMonthMatch[2], 10) : now.getFullYear();
      if (!sinceMonthMatch[2] && mIdx > now.getMonth()) yr -= 1;
      sinceDate = new Date(yr, mIdx, 1);
      sinceLabel = `since ${sinceMonthMatch[1][0].toUpperCase()}${sinceMonthMatch[1].slice(1)} ${yr}`;
    }
    const res = searchDatabase({ trials, formulations, projects, activeCategory, filters: { sinceDate } });
    const finalized = res.trials.filter(t => t.IsCompleted || t.ControlFinalized).length;
    const active = res.trials.length - finalized;
    const md = sinceDate
      ? `There are **${res.trials.length} ${activeCategory} Field Plot Trial(s)** recorded ${sinceLabel} (${active} active, ${finalized} finalized, out of ${res.totalCategoryTrials} total ${activeCategory} trials).`
      : `There are **${res.totalCategoryTrials} total ${activeCategory} Field Plot Trial(s)** (${active} active, ${finalized} finalized) across **${catForms.length} registered formulations**.`;
    return {
      matched: true,
      intent: 'DATABASE_COUNT',
      provenance: 'Database Intelligence',
      summary: md,
      data: { count: res.trials.length, total: res.totalCategoryTrials, active, finalized }
    };
  }

  // 2. "Which investigator conducted the most successful trials?"
  if (/\b(which|top|best)\b.*\binvestigator/i.test(qLower)) {
    const byInv = new Map();
    for (const t of catTrials) {
      const inv = getTrialInvestigator(t);
      if (!byInv.has(inv)) byInv.set(inv, { investigator: inv, total: 0, successful: 0, effSum: 0, effCount: 0 });
      const row = byInv.get(inv);
      row.total++;
      const eff = getTrialCalculatedEfficacy(t, activeCategory);
      if (eff !== null && !isNaN(eff)) {
        row.effSum += eff;
        row.effCount++;
        if (eff >= effThreshold) row.successful++;
      }
    }
    const ranked = Array.from(byInv.values()).sort((a, b) => (b.successful - a.successful) || (b.total - a.total));
    if (ranked.length === 0) {
      return {
        matched: true,
        intent: 'INVESTIGATOR_AGGREGATION',
        provenance: 'Database Intelligence',
        summary: `No ${activeCategory} trials with investigator attribution found in the database.`,
        data: { ranked: [] }
      };
    }
    const top = ranked[0];
    let md = `**${top.investigator}** conducted the most successful ${activeCategory} trials (**${top.successful}** successful out of **${top.total}** total plots, >= ${effThreshold}% threshold).\n\n| Investigator | Successful Plots | Total Plots | Mean Efficacy |\n| --- | --- | --- | --- |\n`;
    ranked.slice(0, 8).forEach(r => {
      const mean = r.effCount > 0 ? `${Math.round(r.effSum / r.effCount)}%` : 'N/A';
      md += `| ${r.investigator} | ${r.successful} | ${r.total} | ${mean} |\n`;
    });
    return { matched: true, intent: 'INVESTIGATOR_AGGREGATION', provenance: 'Database Intelligence', summary: md, data: { ranked } };
  }

  // 3. "Which formulations have no completed observations?"
  if (/\bformulations?\b.*\b(no completed|no observation|untested|without observation|incomplete)\b/i.test(qLower)) {
    const incompleteForms = catForms.filter(f => {
      const fid = String(f.ID || f.id || '');
      const fname = norm(f.Name || f.FormulationName);
      const linked = catTrials.filter(t => norm(t.FormulationName) === fname || String(t.FormulationID || '') === fid);
      if (linked.length === 0) return true;
      return !linked.some(t => (t.IsCompleted || t.ControlFinalized) && hasObservations(t));
    });
    const md = incompleteForms.length === 0
      ? `All **${catForms.length}** ${activeCategory} formulations have at least one completed trial with observations.`
      : `Found **${incompleteForms.length}** of **${catForms.length}** ${activeCategory} formulation(s) with no completed observations:\n\n${incompleteForms.slice(0, 20).map(f => `• [🧪 Formula: ${f.Name}](#/formulations?focus=${encodeURIComponent(f.Name)})`).join('\n')}`;
    return {
      matched: true,
      intent: 'UNCOMPLETED_FORMULATIONS',
      provenance: 'Database Intelligence',
      summary: md,
      data: { count: incompleteForms.length, formulations: incompleteForms.map(f => f.Name) }
    };
  }

  // 4. "Which projects have incomplete data?"
  if (/\bprojects?\b.*\bincomplete\b/i.test(qLower)) {
    const incompleteProjs = catProjects.filter(p => {
      const pid = String(p.ID || p.id || '');
      const pTrials = catTrials.filter(t => String(t.ProjectID || t.ProjectId || '') === pid);
      if (pTrials.length === 0) return true;
      return pTrials.some(t => !hasObservations(t) || getTrialCalculatedEfficacy(t, activeCategory) === null);
    });
    const md = incompleteProjs.length === 0
      ? `All **${catProjects.length}** ${activeCategory} projects have complete trial observations.`
      : `Found **${incompleteProjs.length}** of **${catProjects.length}** ${activeCategory} project(s) with missing or incomplete trial observations:\n\n${incompleteProjs.slice(0, 15).map(p => `• **${p.ProjectName || p.Name || p.ID}**`).join('\n')}`;
    return {
      matched: true,
      intent: 'INCOMPLETE_PROJECTS',
      provenance: 'Database Intelligence',
      summary: md,
      data: { count: incompleteProjs.length }
    };
  }

  // 5. "Find all trials where efficacy decreased after rainfall"
  if (/\b(efficacy|control)\b.*\b(decreased|dropped|reduced|fell)\b.*\b(rain|rainfall)\b/i.test(qLower) || /\brainfall\b.*\b(decreased|dropped|washoff)\b/i.test(qLower)) {
    const rainDropTrials = catTrials.filter(t => {
      const hadRain = Number(t.Rainfall || 0) > 0 || /\brain|washoff|rain_flush\b/i.test(String(t.Notes || ''));
      if (!hadRain) return false;
      const obs = safeJsonParse(t.EfficacyDataJSON, [])
        .map(o => ({ daa: Number(o.daa ?? o.day ?? 0), eff: Number(o.controlPct ?? o.control ?? o.efficacy) }))
        .filter(o => Number.isFinite(o.eff))
        .sort((a, b) => a.daa - b.daa);
      for (let i = 1; i < obs.length; i++) {
        if (obs[i].eff < obs[i - 1].eff) return true;
      }
      return Number(t.Rainfall || 0) > 0 && (getTrialCalculatedEfficacy(t, activeCategory) ?? 100) < effThreshold;
    });
    const md = rainDropTrials.length === 0
      ? `No ${activeCategory} trials in the database recorded both rainfall and an efficacy drop.`
      : `Found **${rainDropTrials.length} ${activeCategory} trial(s)** with recorded rainfall and an efficacy drop:\n\n| Field Plot Trial Link | Target | Rainfall | Efficacy | Control |\n| --- | --- | --- | --- | --- |\n${rainDropTrials.slice(0, 12).map(t => {
        const eff = getTrialCalculatedEfficacy(t, activeCategory);
        const days = getTrialDays(t);
        return `| [🔬 Trial: ${t.FormulationName || 'Unknown'} @ ${extractCleanDosage(t)} (${t.ID})](#/trials?focus=${t.ID}) | ${getTrialTarget(t)} | ${t.Rainfall || 'Logged'} mm | ${eff !== null ? `${Math.round(eff)}%` : 'N/A'} | ${days}d |`;
      }).join('\n')}`;
    return {
      matched: true,
      intent: 'RAINFALL_IMPACT_QUERY',
      provenance: 'Database Intelligence',
      summary: md,
      data: { count: rainDropTrials.length }
    };
  }

  // 6. "Show the complete history of <formulation>"
  if (/\bcomplete history\b|\bfull history\b|\btrial history\b/i.test(qLower)) {
    const formNames = Array.from(new Set([...catForms.map(f => f.Name), ...catTrials.map(t => t.FormulationName)].filter(Boolean)));
    const matchedForm = findFuzzyEntityInQuery(qLower, formNames);
    if (matchedForm) {
      const hist = getFormulationHistory(matchedForm, { trials, formulations, activeCategory });
      const md = hist.trialCount === 0
        ? `[🧪 Formula: ${matchedForm}](#/formulations?focus=${encodeURIComponent(matchedForm)}) has **0 recorded trials** in ${activeCategory}.`
        : `Complete trial history for [🧪 Formula: ${matchedForm}](#/formulations?focus=${encodeURIComponent(matchedForm)}) (**${hist.trialCount} trial(s)**):\n\n| Field Plot Trial Link | Target | Date | Efficacy | Control | Status |\n| --- | --- | --- | --- | --- | --- |\n${hist.trials.slice(0, 15).map(t => `| [🔬 Trial: ${t.formulation} @ ${t.dosage} (${t.id})](#/trials?focus=${t.id}) | ${t.target} | ${t.date} | ${t.efficacy !== null ? `${Math.round(t.efficacy)}%` : 'Pending'} | ${t.controlDays}d | ${t.finalized ? 'Finalized' : 'Active'} |`).join('\n')}`;
      return {
        matched: true,
        intent: 'FORMULATION_HISTORY',
        provenance: 'Database Intelligence',
        summary: md,
        data: hist
      };
    }
  }

  // 7. "Show all formulations tested against <target>"
  if (/\ball formulations?\b.*\bagainst\b/i.test(qLower)) {
    const target = findFuzzyEntityInQuery(qLower, KNOWN_AGRONOMIC_TARGETS);
    if (target) {
      const res = searchDatabase({ trials, formulations, projects, activeCategory, filters: { target } });
      const uniqueForms = Array.from(new Set(res.trials.map(t => t.FormulationName).filter(Boolean)));
      const md = uniqueForms.length === 0
        ? `No formulations found tested against **${target}** in ${activeCategory}.`
        : `Found **${uniqueForms.length} formulation(s)** tested against **${target}** across **${res.trials.length} plot(s)**:\n\n${uniqueForms.slice(0, 20).map(fn => `• [🧪 Formula: ${fn}](#/formulations?focus=${encodeURIComponent(fn)})`).join('\n')}`;
      return {
        matched: true,
        intent: 'TARGET_FORMULATIONS',
        provenance: 'Database Intelligence',
        summary: md,
        data: { target, formulations: uniqueForms, trialCount: res.trials.length }
      };
    }
  }

  return null;
}
