import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(process.cwd());

describe('Phase 6: useSync.js Fix, Slice-Hook Migrations & Pending-Uploads Drawer', () => {
  it('migrates useSync.js off useAppState() and uses toastService', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/hooks/useSync.js'), 'utf8');
    expect(src).not.toContain('useAppState()');
    expect(src).toContain('useSyncQueue');
    expect(src).toContain('useAppActions');
    expect(src).toContain('toastService.show');
    expect(src).not.toContain('state.platformAdapter?.showToast');

    const lintScript = fs.readFileSync(path.join(ROOT, 'scripts/check-ci-lint.cjs'), 'utf8');
    expect(lintScript).toContain('src/hooks/useSync.js');
  });

  it('migrates all 9 target pages off whole-context useAppState()', () => {
    const migratedPages = [
      'src/pages/Trials.jsx',
      'src/pages/Projects.jsx',
      'src/pages/Reports.jsx',
      'src/pages/DataManagement.jsx',
      'src/pages/Settings.jsx',
      'src/pages/PlotScanner.jsx',
      'src/pages/ResistanceTracker.jsx',
      'src/pages/SmartSearch.jsx',
      'src/pages/Setup.jsx',
    ];

    for (const rel of migratedPages) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(src).not.toContain('useAppState()');
    }
  });

  it('enhances SyncStatus.jsx with size/status/error details, Retry Now, and confirmDialog Discard Item', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/components/SyncStatus.jsx'), 'utf8');
    expect(src).toContain('formatQueueItemSize');
    expect(src).toContain('Retry Now');
    expect(src).toContain('confirmDialog');
    expect(src).toContain('saveSyncQueueOffline');
    expect(src).toContain('setAppBadgeCount');
    expect(src).toContain('item.lastError');
  });
});
