// src/services/ai/aiSessionDiagnostics.js
// Structural diagnostic helper for Firestore AI chat session write failures.

/**
 * Produces a compact structural summary of an AI chat session object
 * (keys, array lengths, nested-array warnings, invalid types) without
 * dumping large message text payloads to the console.
 */
export function describeSessionStructure(val, path = '$', depth = 0) {
  if (depth > 4) return [`${path}:maxDepth(${typeof val})`];
  if (val === null) return [];
  if (val === undefined) return [`${path}:undefined`];
  if (Array.isArray(val)) {
    const entries = [`${path}:array(${val.length})`];
    val.slice(0, 5).forEach((el, idx) => {
      if (Array.isArray(el)) {
        entries.push(`${path}[${idx}]:NESTED_ARRAY(${el.length})`);
      } else if (el && typeof el === 'object') {
        entries.push(...describeSessionStructure(el, `${path}[${idx}]`, depth + 1));
      } else if (el === undefined || typeof el === 'function' || typeof el === 'symbol') {
        entries.push(`${path}[${idx}]:${typeof el}`);
      }
    });
    return entries;
  }
  if (typeof val === 'object') {
    const keys = Object.keys(val);
    const res = [`${path}:object(${keys.join(',')})`];
    if (depth < 4) {
      for (const k of keys) {
        if (k === 'content' || k === 'userPrompt' || k === 'text') continue;
        const child = val[k];
        if (Array.isArray(child) || (child && typeof child === 'object')) {
          res.push(...describeSessionStructure(child, `${path}.${k}`, depth + 1));
        }
      }
    }
    return res;
  }
  return [];
}
