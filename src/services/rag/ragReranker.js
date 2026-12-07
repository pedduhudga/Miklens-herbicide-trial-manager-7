// src/services/rag/ragReranker.js
// Neural Cross-Encoder / LLM Scoring Reranker Provider with timeout, score validation,
// stable ranking, and zero-failure local fallback.

import { DEFAULT_GEMINI_MODEL } from '../../utils/aiConstants.js';

/**
 * Creates a production neural reranker function `(query, docs) => Promise<number[]>`.
 * Scores query-document pairs via an authenticated backend proxy or Gemini scoring endpoint
 * with bounded timeout and strict numeric validation.
 */
export function createNeuralRerankerProvider({
  apiKey = '',
  proxyUrl = '',
  model = DEFAULT_GEMINI_MODEL,
  timeoutMs = 4500,
  fetchFn = (typeof fetch === 'function' ? fetch : null),
} = {}) {
  if ((!apiKey && !proxyUrl) || !fetchFn) return null;

  return async function scoreQueryDocumentPairs(query, docs = []) {
    if (!Array.isArray(docs) || docs.length === 0) return [];
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const endpoint = proxyUrl
        ? proxyUrl
        : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const prompt = `Score each candidate document from 0.0 to 1.0 for relevance to the query. Return ONLY a JSON array of ${docs.length} numbers.\nQuery: ${query}\n` +
        docs.map((d, i) => `[${i}] ${String(d || '').slice(0, 400)}`).join('\n');

      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller?.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 256 },
        }),
      });
      if (!res.ok) throw new Error(`Reranker HTTP ${res.status}`);
      const json = await res.json();
      const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const arrMatch = raw.match(/\[[\s\S]*?\]/);
      if (!arrMatch) throw new Error('Reranker response missing score array');
      const parsed = JSON.parse(arrMatch[0]);
      if (!Array.isArray(parsed) || parsed.length !== docs.length) {
        throw new Error('Reranker score length mismatch');
      }
      return parsed.map(v => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}
