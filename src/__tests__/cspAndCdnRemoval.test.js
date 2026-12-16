import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

function parseCspDirectives(cspString) {
  const map = new Map();
  cspString
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .forEach((part) => {
      const [name, ...tokens] = part.split(/\s+/);
      map.set(name, new Set(tokens));
    });
  return map;
}

function collectFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else if (/\.(js|jsx|ts|tsx|css|html)$/i.test(entry.name) && !full.includes('__tests__')) {
      results.push(full);
    }
  }
  return results;
}

describe('CSP & Local Library Compliance (Item 2)', () => {
  it('contains zero cdnjs.cloudflare.com or cdn.jsdelivr.net references in src/', () => {
    const files = collectFiles(path.resolve(process.cwd(), 'src'));
    const hits = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8');
      if (content.includes('cdnjs.cloudflare.com') || content.includes('cdn.jsdelivr.net')) {
        hits.push(file);
      }
    }
    expect(hits).toEqual([]);
  });

  it('keeps index.html and vercel.json CSP directives in sync with PubChem and ArcGIS allowlists', () => {
    const vercelJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf-8')
    );
    const globalHeaderBlock = vercelJson.headers.find((h) => h.source === '/(.*)');
    const vercelCsp = globalHeaderBlock.headers.find(
      (h) => h.key === 'Content-Security-Policy'
    ).value;

    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
    const metaMatch = indexHtml.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
    expect(metaMatch).not.toBeNull();
    const htmlCsp = metaMatch[1];

    const vercelMap = parseCspDirectives(vercelCsp);
    const htmlMap = parseCspDirectives(htmlCsp);

    // Required allowlists for Ingredients.jsx (PubChem) & mappingService.js (ArcGIS satellite)
    expect(vercelMap.get('img-src').has('https://pubchem.ncbi.nlm.nih.gov')).toBe(true);
    expect(htmlMap.get('img-src').has('https://pubchem.ncbi.nlm.nih.gov')).toBe(true);
    expect(vercelMap.get('img-src').has('https://server.arcgisonline.com')).toBe(true);
    expect(htmlMap.get('img-src').has('https://server.arcgisonline.com')).toBe(true);
    expect(vercelMap.get('connect-src').has('https://server.arcgisonline.com')).toBe(true);
    expect(htmlMap.get('connect-src').has('https://server.arcgisonline.com')).toBe(true);

    // Every directive shared between meta CSP and HTTP header CSP must match exactly
    for (const [directive, tokens] of htmlMap.entries()) {
      expect(vercelMap.has(directive)).toBe(true);
      expect(Array.from(tokens).sort()).toEqual(Array.from(vercelMap.get(directive)).sort());
    }
  });
});
