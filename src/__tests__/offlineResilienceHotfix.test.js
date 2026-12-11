import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const rootDir = path.resolve(__dirname, '../..');

describe('Hotfix: Prevent Offline White Screen', () => {
  it('src/main.jsx guards handleStaleCache, triggerSafeAutoReload, and applyDeploymentUpdate on navigator.onLine === false', () => {
    const mainSource = fs.readFileSync(path.join(rootDir, 'src/main.jsx'), 'utf8');

    expect(mainSource).toContain("console.warn('[PWA] Skipping cache purge/reload while offline.');");
    expect(mainSource).toContain("console.warn('[PWA] Skipping auto-reload while offline.');");
    expect(mainSource).toContain('navigator.onLine === false');
  });

  it('src/App.jsx safeLazy guards on navigator.onLine === false before clearing caches or reloading', () => {
    const appSource = fs.readFileSync(path.join(rootDir, 'src/App.jsx'), 'utf8');

    expect(appSource).toContain("console.warn('[safeLazy] Offline while loading chunk; skipping cache purge/reload.');");
    expect(appSource).toContain('This view is not cached for offline use yet.');
  });

  it('public/self-heal.js guards on navigator.onLine === false', () => {
    const selfHealSource = fs.readFileSync(path.join(rootDir, 'public/self-heal.js'), 'utf8');
    expect(selfHealSource).toContain("if (typeof navigator !== 'undefined' && navigator.onLine === false) return;");
  });

  it('public/sw.js handleNavigationRequest uses ignoreSearch: true and caches both ./index.html and ./', () => {
    const swSource = fs.readFileSync(path.join(rootDir, 'public/sw.js'), 'utf8');

    expect(swSource).toContain("staticCache.put('./', networkResponse.clone())");
    expect(swSource).toContain("caches.match(request, { ignoreSearch: true })");
    expect(swSource).toContain("caches.match('./index.html', { ignoreSearch: true })");
    expect(swSource).toContain("caches.match('/index.html', { ignoreSearch: true })");
    expect(swSource).toContain("caches.match('./', { ignoreSearch: true })");
    expect(swSource).toContain("caches.match('/', { ignoreSearch: true })");
    expect(swSource).toContain("'Content-Type': 'text/html; charset=utf-8'");
  });

  it('vercel.json does not use no-store on the catch-all /(.*) route', () => {
    const vercelConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8'));
    const catchAll = vercelConfig.headers.find((h) => h.source === '/(.*)');
    const cacheControl = catchAll?.headers?.find((h) => h.key === 'Cache-Control')?.value || '';

    expect(cacheControl).not.toContain('no-store');
    expect(cacheControl).toContain('no-cache');
  });
});
