// src/services/ai/aiChatStore.js
// IndexedDB / Dexie Persistent Store for AI Chat Sessions
// Eliminates the ~5 MB localStorage quota ceiling and enables fast offline full-text search
// across conversation titles AND full message histories.

import { db } from '../dexieDB.js';
import safeStorage from '../../utils/safeStorage.js';
import { logger } from '../../utils/logger.js';

const LEGACY_LS_KEY = 'aiChatSessions';
const MIGRATION_FLAG_KEY = 'ai_chat_sessions_migrated_to_idb_v1';

function isIndexedDBAvailable() {
  return typeof indexedDB !== 'undefined' && Boolean(db?.aiChatSessions);
}

function normalizeSession(s = {}) {
  const id = String(s.id || s.ID || Date.now());
  const now = Date.now();
  return {
    ...s,
    id,
    category: String(s.category || s.Category || 'herbicide').toLowerCase(),
    title: String(s.title || 'New Conversation'),
    messages: Array.isArray(s.messages) ? s.messages : [],
    timestamp: Number(s.timestamp || s.updatedAt || now),
    updatedAt: Number(s.updatedAt || s.timestamp || now),
  };
}

/**
 * One-time migration from legacy localStorage['aiChatSessions'] to Dexie/IndexedDB.
 */
export async function migrateLocalStorageChatSessions() {
  if (!isIndexedDBAvailable()) return 0;
  try {
    if (safeStorage.getItem(MIGRATION_FLAG_KEY) === 'true') return 0;
    const legacy = safeStorage.getJson(LEGACY_LS_KEY, null);
    if (Array.isArray(legacy) && legacy.length > 0) {
      const normalized = legacy.map(normalizeSession);
      await db.aiChatSessions.bulkPut(normalized);
      logger.log(`[aiChatStore] Migrated ${normalized.length} chat session(s) from localStorage to IndexedDB.`);
      // Clear heavy legacy key once safely migrated to reclaim localStorage quota
      safeStorage.removeItem?.(LEGACY_LS_KEY);
      if (typeof localStorage !== 'undefined') {
        try { localStorage.removeItem(LEGACY_LS_KEY); } catch { /* ignore */ }
      }
      safeStorage.setItem(MIGRATION_FLAG_KEY, 'true');
      return normalized.length;
    }
    safeStorage.setItem(MIGRATION_FLAG_KEY, 'true');
    return 0;
  } catch (err) {
    logger.warn('[aiChatStore] localStorage -> IndexedDB migration skipped:', err?.message || err);
    return 0;
  }
}

/**
 * Saves all provided chat sessions into IndexedDB (upserting by id).
 */
export async function saveChatSessionsToIDB(sessions = []) {
  if (!isIndexedDBAvailable() || !Array.isArray(sessions) || sessions.length === 0) return false;
  try {
    const normalized = sessions.map(normalizeSession);
    await db.aiChatSessions.bulkPut(normalized);
    return true;
  } catch (err) {
    logger.warn('[aiChatStore] Failed to save sessions to IndexedDB:', err?.message || err);
    return false;
  }
}

/**
 * Loads chat sessions from IndexedDB (optionally filtered by category), newest first.
 */
export async function loadChatSessionsFromIDB(category = null) {
  if (!isIndexedDBAvailable()) return [];
  try {
    await migrateLocalStorageChatSessions();
    const rows = category
      ? await db.aiChatSessions.where('category').equals(String(category).toLowerCase()).toArray()
      : await db.aiChatSessions.toArray();
    return rows.sort((a, b) => Number(b.updatedAt || b.timestamp || 0) - Number(a.updatedAt || a.timestamp || 0));
  } catch (err) {
    logger.warn('[aiChatStore] Failed to load sessions from IndexedDB:', err?.message || err);
    return [];
  }
}

/**
 * Deletes a single chat session from IndexedDB.
 */
export async function deleteChatSessionFromIDB(sessionId) {
  if (!isIndexedDBAvailable() || !sessionId) return false;
  try {
    await db.aiChatSessions.delete(String(sessionId));
    return true;
  } catch (err) {
    logger.warn('[aiChatStore] Failed to delete session from IndexedDB:', err?.message || err);
    return false;
  }
}

/**
 * Clears chat sessions from IndexedDB (for one category, or all categories if omitted).
 */
export async function clearChatSessionsFromIDB(category = null) {
  if (!isIndexedDBAvailable()) return false;
  try {
    if (category) {
      await db.aiChatSessions.where('category').equals(String(category).toLowerCase()).delete();
    } else {
      await db.aiChatSessions.clear();
    }
    return true;
  } catch (err) {
    logger.warn('[aiChatStore] Failed to clear sessions from IndexedDB:', err?.message || err);
    return false;
  }
}

/**
 * Pure offline full-text search across session titles and all message contents.
 * Returns matching sessions (in relevance order: title match first, then newest)
 * along with an optional `_matchSnippet` preview when matched inside a message body.
 */
export function searchChatSessionsOffline(sessions = [], query = '') {
  const list = Array.isArray(sessions) ? sessions : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;

  const terms = q.split(/\s+/).filter(Boolean);
  const scored = [];

  for (const s of list) {
    const title = String(s?.title || 'New Conversation');
    const titleLower = title.toLowerCase();
    const titleMatchAll = terms.every(t => titleLower.includes(t));
    const messages = Array.isArray(s?.messages) ? s.messages : [];

    // Match terms across the entire session (title + user/assistant messages)
    const matchedTerms = new Set(terms.filter(t => titleLower.includes(t)));
    let bodyMatchCount = 0;
    let snippet = '';

    for (const m of messages) {
      const text = String(m?.content || '');
      const textLower = text.toLowerCase();
      let msgHit = false;
      for (const t of terms) {
        if (textLower.includes(t)) {
          matchedTerms.add(t);
          msgHit = true;
        }
      }
      if (msgHit) {
        bodyMatchCount++;
        if (!snippet) {
          const hitTerm = terms.find(t => textLower.includes(t)) || terms[0];
          const idx = textLower.indexOf(hitTerm);
          const start = Math.max(0, idx - 24);
          const end = Math.min(text.length, idx + 56);
          const clean = text.slice(start, end).replace(/[#*`|\n]+/g, ' ').replace(/\s+/g, ' ').trim();
          snippet = `${start > 0 ? '…' : ''}${clean}${end < text.length ? '…' : ''}`;
        }
      }
    }

    if (matchedTerms.size === terms.length) {
      scored.push({
        session: snippet && !titleMatchAll ? { ...s, _matchSnippet: snippet } : s,
        score: (titleMatchAll ? 100 : 0) + bodyMatchCount * 10,
        ts: Number(s?.updatedAt || s?.timestamp || 0),
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || b.ts - a.ts)
    .map(item => item.session);
}
