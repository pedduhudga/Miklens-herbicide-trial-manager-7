// src/utils/captureDraftStore.js
// Durable IndexedDB draft persistence for staged multi-shot camera captures & batch review.
// Uses the existing `trialPhotos` Dexie table (no schema migration required) so unsaved
// photos survive mobile PWA tab reloads, OS memory kills during native camera launch,
// or accidental browser refreshes on desktop.

import { db } from '../services/dexieDB.js';
import { initOfflineDB } from '../services/offlineStorage.js';

const CAPTURE_DRAFT_KEY = '__capture_session_draft__';
const BATCH_REVIEW_DRAFT_KEY = '__pending_batch_review_draft__';

function sanitizeTrialSummary(trial) {
  if (!trial || typeof trial !== 'object') return null;
  // Store lightweight reference metadata (avoid duplicating huge PhotoURLs arrays inside the draft)
  return {
    ID: trial.ID,
    id: trial.id,
    ProjectID: trial.ProjectID,
    Category: trial.Category,
    FormulationName: trial.FormulationName,
    TrialName: trial.TrialName,
    TrialDesign: trial.TrialDesign,
    PotLabel: trial.PotLabel,
    PotRow: trial.PotRow,
    PotCol: trial.PotCol,
    PlotNumber: trial.PlotNumber,
    Block: trial.Block,
    Replication: trial.Replication,
    PotObsMode: trial.PotObsMode,
    Date: trial.Date,
    Lat: trial.Lat,
    Lon: trial.Lon,
    Dosage: trial.Dosage,
    InvestigatorName: trial.InvestigatorName,
  };
}

function normalizeDraftItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item) => item && typeof item.dataUrl === 'string' && item.dataUrl.startsWith('data:image/'))
    .map((item) => ({
      id: item.id,
      dataUrl: item.dataUrl,
      trialId: item.trialId || item.targetTrial?.ID || null,
      targetTrial: sanitizeTrialSummary(item.targetTrial),
      potLabel: item.potLabel || '',
      plotNumber: item.plotNumber || null,
      treatmentName: item.treatmentName || '',
      count: item.count || 0,
      timestamp: item.timestamp || new Date().toISOString(),
      date: item.date || null,
      tag: item.tag || null,
    }));
}

async function saveDraft(key, items) {
  if (typeof indexedDB === 'undefined') return false;
  try {
    const normalized = normalizeDraftItems(items);
    await initOfflineDB();
    if (normalized.length === 0) {
      await db.trialPhotos.delete(key);
      return true;
    }
    await db.trialPhotos.put({
      ID: key,
      items: normalized,
      updatedAt: Date.now(),
    });
    return true;
  } catch (err) {
    console.warn(`[CaptureDraftStore] Failed to save draft ${key}:`, err?.message || err);
    return false;
  }
}

async function loadDraft(key) {
  if (typeof indexedDB === 'undefined') return null;
  try {
    await initOfflineDB();
    const row = await db.trialPhotos.get(key);
    if (!row || !Array.isArray(row.items) || row.items.length === 0) return null;
    // Drop very stale drafts older than 7 days to keep storage clean
    if (row.updatedAt && Date.now() - row.updatedAt > 7 * 24 * 60 * 60 * 1000) {
      await db.trialPhotos.delete(key).catch(() => {});
      return null;
    }
    return row.items;
  } catch (err) {
    console.warn(`[CaptureDraftStore] Failed to load draft ${key}:`, err?.message || err);
    return null;
  }
}

async function clearDraft(key) {
  if (typeof indexedDB === 'undefined') return false;
  try {
    await initOfflineDB();
    await db.trialPhotos.delete(key);
    return true;
  } catch (err) {
    console.warn(`[CaptureDraftStore] Failed to clear draft ${key}:`, err?.message || err);
    return false;
  }
}

export const saveCaptureDraft = (items) => saveDraft(CAPTURE_DRAFT_KEY, items);
export const loadCaptureDraft = () => loadDraft(CAPTURE_DRAFT_KEY);
export const clearCaptureDraft = () => clearDraft(CAPTURE_DRAFT_KEY);

export const savePendingBatchDraft = (items) => saveDraft(BATCH_REVIEW_DRAFT_KEY, items);
export const loadPendingBatchDraft = () => loadDraft(BATCH_REVIEW_DRAFT_KEY);
export const clearPendingBatchDraft = () => clearDraft(BATCH_REVIEW_DRAFT_KEY);
