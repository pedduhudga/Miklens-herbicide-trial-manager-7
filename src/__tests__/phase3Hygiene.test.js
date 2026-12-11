import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { APP_VERSION } from '../utils/version.js';
import * as offlineStorage from '../services/offlineStorage.js';

const ROOT = path.resolve(process.cwd());

describe('Phase 3: ESLint Guardrails, Offline Storage Consolidation, Build Hygiene & CI Gate', () => {
  it('configures eslint.config.js to ignore public/vendor/** and drops legacy window globals', () => {
    const eslintCfg = fs.readFileSync(path.join(ROOT, 'eslint.config.js'), 'utf8');
    expect(eslintCfg).toContain("'public/vendor/**'");
    expect(eslintCfg).toContain("'public/sw.js'");
    expect(eslintCfg).toContain("'public/self-heal.js'");
    expect(eslintCfg).toContain('__APP_VERSION__');
    expect(eslintCfg).not.toMatch(/\bstate:\s*['"]/);
    expect(eslintCfg).not.toMatch(/\bshowToast:\s*['"]/);
    expect(eslintCfg).not.toMatch(/\bapiCall:\s*['"]/);
    expect(eslintCfg).not.toMatch(/\brefreshRelevantUI:\s*['"]/);
  });

  it('consolidates offlineDB.js into offlineStorage.js and removes offlineDB.js', () => {
    expect(fs.existsSync(path.join(ROOT, 'src/services/offlineDB.js'))).toBe(false);
    const expectedExports = [
      'getDBStats',
      'clearAllStores',
      'queueForSync',
      'getPendingSyncItems',
      'updateSyncStatus',
      'removeFromSyncQueue',
      'createConflict',
      'getUnresolvedConflicts',
      'resolveConflict',
      'saveToStore',
      'getFromStore',
    ];
    for (const fn of expectedExports) {
      expect(typeof offlineStorage[fn]).toBe('function');
    }
  });

  it('unifies package.json version with APP_VERSION and preserves Capacitor appId', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.name).toBe('miklens-agronomic-trial-manager');
    expect(pkg.version).toBe('7.5.0');
    expect(APP_VERSION).toBe(`v${pkg.version}`);

    const cap = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
    expect(cap.appId).toBe('com.agresearch.herbicidemanager');
    expect(cap.appName).toBe('Miklens Agronomic Trial Manager');
  });

  it('configures Vite console stripping, __APP_VERSION__, and manifest.version stamping, and removes clutter', () => {
    const viteCfg = fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8');
    expect(viteCfg).toContain('__APP_VERSION__');
    expect(viteCfg).toContain('manifest.version = pkg.version');
    expect(viteCfg).toContain("manualPureFunctions: ['console.log', 'console.debug']");

    for (const clutter of [
      'scripts/fix_app_nav.cjs',
      'scripts/fix_app_router.cjs',
      'scripts/fix_index_pwa.cjs',
      'generate-icons.html',
    ]) {
      expect(fs.existsSync(path.join(ROOT, clutter))).toBe(false);
    }
  });

  it('includes free GitHub Actions CI quality gate workflow', () => {
    const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
    expect(ci).toContain('npm ci');
    expect(ci).toContain('npm test');
    expect(ci).toContain('npm run lint:ci');
    expect(ci).toContain('npm run build');
  });
});
