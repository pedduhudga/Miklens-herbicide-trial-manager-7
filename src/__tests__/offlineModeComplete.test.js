import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';

const rootDir = path.resolve(__dirname, '../..');

describe('Phase 9: Complete Offline-First Hardening', () => {
  const originalNavigator = globalThis.navigator;

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true,
    });
  });

  it('ErrorBoundary.jsx guards reload when navigator.onLine === false and shows friendly offline notice', () => {
    const source = fs.readFileSync(path.join(rootDir, 'src/components/ErrorBoundary.jsx'), 'utf8');
    expect(source).toContain('navigator.onLine !== false');
    expect(source).toContain('This feature needs an internet connection once');
    expect(source).toContain('Back to Dashboard');
    expect(source).toContain('Retry');
  });

  it('inject-assets-sw.cjs keeps vendor-maps and page route chunks in STATIC_ASSETS precache', () => {
    const injectSource = fs.readFileSync(path.join(rootDir, 'inject-assets-sw.cjs'), 'utf8');
    expect(injectSource).not.toContain("'vendor-maps'");
    expect(injectSource).toContain("'vendor-pdf'");
    expect(injectSource).toContain("'vendor-excel'");
  });

  it('dataLayer.js getAllData falls back to Dexie offline data when offline', async () => {
    vi.resetModules();
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
    });

    vi.doMock('../services/offlineStorage.js', () => ({
      loadOfflineData: vi.fn(async (store) => {
        if (store === 'trials') return [{ ID: 'T-OFF-1', FormulationName: 'Offline Herbicide', Category: 'herbicide' }];
        if (store === 'projects') return [{ ID: 'P-OFF-1', Name: 'Offline Project', Category: 'herbicide' }];
        return [];
      }),
    }));

    vi.doMock('../services/db.js', () => ({
      getAllData: vi.fn(async () => {
        throw new Error('Network should not be called while offline');
      }),
    }));

    const { getAllData } = await import('../services/dataLayer.js');
    const result = await getAllData({}, () => ({
      activeCategory: 'herbicide',
      settings: { firebaseEnabled: false, scriptUrl: 'https://example.com/exec' },
      auth: { user: { role: 'admin' } },
    }));

    expect(result._offlineFallback).toBe(true);
    expect(result.trials).toHaveLength(1);
    expect(result.trials[0].ID).toBe('T-OFF-1');
    expect(result.projects).toHaveLength(1);
  });

  it('weather.js returns null cleanly without calling fetch when offline and uncached', async () => {
    vi.resetModules();
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
    });
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;

    const { fetchWeather, fetchSoilData } = await import('../services/weather.js');
    const wx = await fetchWeather(12.97, 77.59, '2026-12-11');
    const soil = await fetchSoilData(12.97, 77.59, '2026-12-11');

    expect(wx).toBeNull();
    expect(soil).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('AIAssistant.jsx and report export handlers include offline guards', () => {
    const aiSource = fs.readFileSync(path.join(rootDir, 'src/pages/AIAssistant.jsx'), 'utf8');
    const reportsSource = fs.readFileSync(path.join(rootDir, 'src/pages/Reports.jsx'), 'utf8');
    const appSource = fs.readFileSync(path.join(rootDir, 'src/App.jsx'), 'utf8');

    expect(aiSource).toContain('Offline — AI chat requires internet. Your past chat history is still readable below.');
    expect(reportsSource).toContain('Offline: connect to the internet once to cache report export tools.');
    expect(appSource).toContain('Offline mode: showing saved local data');
  });

  it('SW update handlers do not wipe newly precached STATIC_CACHE and sw.js uses ignoreSearch on asset caches', () => {
    const mainSource = fs.readFileSync(path.join(rootDir, 'src/main.jsx'), 'utf8');
    const pwaStatusSource = fs.readFileSync(path.join(rootDir, 'src/components/PWAStatus.jsx'), 'utf8');
    const swSource = fs.readFileSync(path.join(rootDir, 'public/sw.js'), 'utf8');

    const applyUpdateBlock = mainSource.slice(
      mainSource.indexOf('async function applyDeploymentUpdate'),
      mainSource.indexOf('function waitForSwActivation')
    );
    expect(applyUpdateBlock).not.toContain('caches.delete');

    const handleUpdateClickBlock = pwaStatusSource.slice(
      pwaStatusSource.indexOf('const handleUpdateClick ='),
      pwaStatusSource.indexOf('const toggleWakeLock =')
    );
    expect(handleUpdateClickBlock).not.toContain('caches.delete');

    expect(swSource).toContain('caches.match(request, { ignoreSearch: true })');
  });

  it('syncTracker tracks offline writes and updates synced count when flushed online', async () => {
    vi.resetModules();
    const {
      getSyncCounts,
      recordOfflineWrite,
      markOfflineWritesSynced,
      recordSynced,
    } = await import('../services/syncTracker.js');

    const initial = getSyncCounts();
    recordOfflineWrite(1);
    expect(getSyncCounts().pendingWrites).toBe(initial.pendingWrites + 1);

    markOfflineWritesSynced(1);
    expect(getSyncCounts().pendingWrites).toBe(initial.pendingWrites);
    expect(getSyncCounts().syncedCount).toBe(initial.syncedCount + 1);

    recordSynced(2);
    expect(getSyncCounts().syncedCount).toBe(initial.syncedCount + 3);
  });
});
