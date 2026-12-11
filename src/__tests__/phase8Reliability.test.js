import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const rootDir = path.resolve(__dirname, '../..');

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  // PNG signature (8 bytes) + IHDR length (4 bytes) + "IHDR" (4 bytes) + width (4 bytes BE) + height (4 bytes BE)
  expect(buf.slice(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('Phase 8: Complete Slice-Hook Migration', () => {
  it('has 0 useAppState() calls remaining in src/pages/ and src/hooks/ (except useAppState.jsx)', () => {
    const pagesDir = path.join(rootDir, 'src/pages');
    const pageFiles = fs.readdirSync(pagesDir).filter((f) => f.endsWith('.jsx') || f.endsWith('.js'));

    for (const file of pageFiles) {
      const content = fs.readFileSync(path.join(pagesDir, file), 'utf8');
      expect(content, `${file} should not call useAppState()`).not.toMatch(/\buseAppState\s*\(/);
    }

    const useAuthContent = fs.readFileSync(path.join(rootDir, 'src/hooks/useAuth.js'), 'utf8');
    expect(useAuthContent).not.toMatch(/\buseAppState\s*\(/);
    expect(useAuthContent).toContain('useAuth as useAuthSlice');
  });

  it('exposes useOrganisations and useUsers slice hooks in useAppState.jsx', () => {
    const hookSource = fs.readFileSync(path.join(rootDir, 'src/hooks/useAppState.jsx'), 'utf8');
    expect(hookSource).toContain('export function useOrganisations()');
    expect(hookSource).toContain('export function useUsers()');
  });
});

describe('Phase 8: Core Sync/Data Strict Lint Coverage & Offline Storage Health', () => {
  it('enforces 0-error strict CI lint on dataLayer, firebaseDB, sync, and syncManager', () => {
    const ciLint = fs.readFileSync(path.join(rootDir, 'scripts/check-ci-lint.cjs'), 'utf8');
    expect(ciLint).toContain("'src/services/dataLayer.js'");
    expect(ciLint).toContain("'src/services/firebaseDB.js'");
    expect(ciLint).toContain("'src/services/sync.js'");
    expect(ciLint).toContain("'src/services/syncManager.js'");
  });

  it('wires Offline Storage Health card and safe cleanup actions into Settings.jsx', () => {
    const settingsSource = fs.readFileSync(path.join(rootDir, 'src/pages/Settings.jsx'), 'utf8');
    expect(settingsSource).toContain('Offline Storage Health');
    expect(settingsSource).toContain('getOfflineStorageStats');
    expect(settingsSource).toContain('cleanupOldPhotos(30)');
    expect(settingsSource).toContain('cleanupCompletedSyncItems(14)');
    expect(settingsSource).toContain('navigator.storage?.estimate');
  });
});

describe('Phase 8: PWA Manifest Screenshots', () => {
  it('references wide (1280x720) and narrow (540x960) PNG screenshots matching actual image dimensions', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'public/manifest.json'), 'utf8'));
    const wide = manifest.screenshots.find((s) => s.form_factor === 'wide');
    const narrow = manifest.screenshots.find((s) => s.form_factor === 'narrow');

    expect(wide).toBeDefined();
    expect(wide.src).toBe('./icons/screenshot-wide.png');
    expect(wide.sizes).toBe('1280x720');
    expect(readPngDimensions(path.join(rootDir, 'public/icons/screenshot-wide.png'))).toEqual({ width: 1280, height: 720 });

    expect(narrow).toBeDefined();
    expect(narrow.src).toBe('./icons/screenshot-narrow.png');
    expect(narrow.sizes).toBe('540x960');
    expect(readPngDimensions(path.join(rootDir, 'public/icons/screenshot-narrow.png'))).toEqual({ width: 540, height: 960 });
  });
});
