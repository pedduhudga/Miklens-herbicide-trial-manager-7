import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import * as dataLayer from '../services/dataLayer.js';
import { CategoryValidationError } from '../utils/categoryValidation.js';

const ROOT = path.resolve(process.cwd());

describe('Phase 1: Critical Bug Fixes, SW Sync & Free-Tier Security Hardening', () => {
  describe('Task 1: index.html & public/self-heal.js', () => {
    it('closes #root before main.jsx and uses relative ./self-heal.js', () => {
      const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
      const rootCloseIdx = html.indexOf('</div>\n    <script type="module" src="/src/main.jsx"></script>');
      const rootCloseIdxCRLF = html.indexOf('</div>\r\n    <script type="module" src="/src/main.jsx"></script>');
      expect(Math.max(rootCloseIdx, rootCloseIdxCRLF)).toBeGreaterThan(-1);
      expect(html).toMatch(/<script\b[^>]*\bsrc="\.\/self-heal\.js"[^>]*><\/script>/);
      expect(html).not.toContain('src="/self-heal.js"');
    });

    it('awaits SW unregister and cache delete via Promise.allSettled before reload', () => {
      const js = fs.readFileSync(path.join(ROOT, 'public/self-heal.js'), 'utf8');
      expect(js).toContain('Promise.allSettled(cleanupPromises).finally(');
      expect(js).toContain('window.location.reload()');
    });
  });

  describe('Task 2: public/sw.js background sync', () => {
    const sw = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');

    it('includes Dexie version 3 geoCache store matching dexieDB.js', () => {
      expect(sw).toContain("db.version(3).stores({");
      expect(sw).toContain("geoCache: 'key, type, lat, lon, date, timestamp'");
    });

    it('uses text/plain;charset=utf-8 for Apps Script POST to avoid CORS preflight', () => {
      expect(sw).toContain("'Content-Type': 'text/plain;charset=utf-8'");
      expect(sw).not.toContain("'Content-Type': 'application/json'");
    });

    it('has a single message listener and no unpkg.com CDN fallback', () => {
      const msgMatches = sw.match(/self\.addEventListener\('message'/g) || [];
      expect(msgMatches.length).toBe(1);
      expect(sw).not.toContain('unpkg.com/dexie');
    });
  });

  describe('Task 3: multiProviderAI.js appStateBridge usage', () => {
    it('imports and uses getBridgedAppState instead of window.__getAppState', () => {
      const ai = fs.readFileSync(path.join(ROOT, 'src/services/multiProviderAI.js'), 'utf8');
      expect(ai).toContain("import { getBridgedAppState } from './appStateBridge.js'");
      expect(ai).toContain('getBridgedAppState()');
      expect(ai).not.toContain('window.__getAppState');
    });
  });

  describe('Task 4: dataLayer.js capital ProjectID cross-category validation', () => {
    it('throws CategoryValidationError when addTrial uses capital ProjectID from another category', async () => {
      const getAppState = () => ({
        activeCategory: 'herbicide',
        settings: { firebaseEnabled: false, sheetMirrorEnabled: false },
        auth: { uid: 'u1', user: { ID: 'u1', Role: 'scientist' } },
        projects: [{ ID: 'proj-fungi-1', Name: 'Fungi Project', Category: 'fungicide' }],
        trials: [],
        formulations: [],
        ingredients: [],
      });

      await expect(
        dataLayer.addTrial(
          { ID: 't-cross-1', ProjectID: 'proj-fungi-1', FormulationName: 'Test Plot' },
          getAppState
        )
      ).rejects.toThrow(CategoryValidationError);
    });

    it('throws CategoryValidationError when updateTrial uses capital ProjectID from another category', async () => {
      const getAppState = () => ({
        activeCategory: 'herbicide',
        settings: { firebaseEnabled: false, sheetMirrorEnabled: false },
        auth: { uid: 'u1', user: { ID: 'u1', Role: 'scientist' } },
        projects: [{ ID: 'proj-pest-1', Name: 'Pest Project', Category: 'pesticide' }],
        trials: [{ ID: 't-1', Category: 'herbicide', CreatedBy: 'u1' }],
        formulations: [],
        ingredients: [],
      });

      await expect(
        dataLayer.updateTrial(
          { ID: 't-1', ProjectID: 'proj-pest-1' },
          getAppState
        )
      ).rejects.toThrow(CategoryValidationError);
    });
  });

  describe('Task 5: firebase.js multi-project re-initialization', () => {
    let initializeAppMock;
    let getAppsMock;
    let appsRegistry;

    beforeEach(() => {
      vi.resetModules();
      appsRegistry = [];
      initializeAppMock = vi.fn((cfg, name) => {
        const app = { name: name || '[DEFAULT]', options: cfg };
        appsRegistry.push(app);
        return app;
      });
      getAppsMock = vi.fn(() => appsRegistry);

      vi.doMock('firebase/app', () => ({
        initializeApp: initializeAppMock,
        getApps: getAppsMock,
      }));
      vi.doMock('firebase/firestore', () => ({
        initializeFirestore: vi.fn(() => ({})),
        getFirestore: vi.fn(() => ({})),
        persistentLocalCache: vi.fn(() => ({})),
        persistentMultipleTabManager: vi.fn(() => ({})),
      }));
      vi.doMock('firebase/auth', () => ({
        getAuth: vi.fn(() => ({})),
      }));
      vi.doMock('../services/toastService.js', () => ({
        toastService: { show: vi.fn() },
      }));
    });

    it('initializes a named app when projectId changes instead of reusing mismatched [DEFAULT]', async () => {
      const { initFirebase } = await import('../services/firebase.js');
      const res1 = initFirebase({ apiKey: 'k1', projectId: 'proj-a' });
      expect(res1.app.options.projectId).toBe('proj-a');
      expect(initializeAppMock).toHaveBeenCalledWith({ apiKey: 'k1', projectId: 'proj-a' });

      const res2 = initFirebase({ apiKey: 'k2', projectId: 'proj-b' });
      expect(res2.app.options.projectId).toBe('proj-b');
      expect(res2.app.name).toBe('proj-b');
      expect(initializeAppMock).toHaveBeenCalledWith({ apiKey: 'k2', projectId: 'proj-b' }, 'proj-b');

      // Calling again with proj-b reuses it without calling initializeApp a 3rd time
      const res3 = initFirebase({ apiKey: 'k2', projectId: 'proj-b' });
      expect(res3.app).toBe(res2.app);
      expect(initializeAppMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('Task 6: Free-tier security hardening', () => {
    it('hardens firestore.rules without breaking adminKeys or globalQR', () => {
      const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
      expect(rules).toContain("allow read, write: if isAuthorized() && docId == ('mfa_' + request.auth.uid);");
      expect(rules).toContain("settingId == 'globalQR'");
      expect(rules).toContain("(settingId == 'adminKeys' && isAuthorized())");
      for (const col of ['analysisLog', 'syncConflicts', 'sprayLogs', 'massObservations', 'embeddingsAll']) {
        const blockRegex = new RegExp(`match /${col}/\\{[^}]+\\}\\s*\\{\\s*allow read: if isAuthorized\\(\\);\\s*allow write: if isNotViewer\\(\\);`);
        expect(rules).toMatch(blockRegex);
      }
      // aiChatSessions is strictly owner-or-admin scoped
      expect(rules).toMatch(/match \/aiChatSessions\/\{[^}]+\}\s*\{\s*allow read: if isAdmin\(\) \|\| isOwner\(resource\.data\);\s*allow create: if isNotViewer\(\) && \(isAdmin\(\) \|\| isOwner\(request\.resource\.data\)\);\s*allow update: if isNotViewer\(\) && \(isAdmin\(\) \|\| \(isOwner\(resource\.data\) && isOwner\(request\.resource\.data\)\)\);\s*allow delete: if isNotViewer\(\) && \(isAdmin\(\) \|\| isOwner\(resource\.data\)\);/);
    });

    it('escapes HTML in formulationDossier print output', async () => {
      let writtenHtml = '';
      const mockIframe = {
        style: {},
        setAttribute: vi.fn(),
        set srcdoc(val) { writtenHtml = val; },
        get srcdoc() { return writtenHtml; },
      };
      vi.stubGlobal('document', {
        createElement: vi.fn(() => mockIframe),
        body: {
          appendChild: vi.fn(() => {
            mockIframe.contentWindow = { print: vi.fn(), focus: vi.fn() };
            mockIframe.onload?.();
          }),
          removeChild: vi.fn(),
        },
      });

      const { exportFormulationDossier } = await import('../services/formulationDossier.js');
      exportFormulationDossier(
        {
          ID: 'F1',
          Name: '<script>alert(1)</script>',
          Code: 'C<1>',
          Notes: '<img src=x onerror=alert(2)>',
          IngredientsJSON: JSON.stringify([{ name: '<b>Ing</b>', quantity: 10, unit: 'ml' }]),
        },
        [],
        [],
        'herbicide',
        []
      );

      expect(writtenHtml).not.toContain('<script>alert(1)</script>');
      expect(writtenHtml).not.toContain('<img src=x onerror=alert(2)>');
      expect(writtenHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      vi.unstubAllGlobals();
    });

    it('gates __testQuotaExceededPopup behind import.meta.env.DEV', () => {
      const qm = fs.readFileSync(path.join(ROOT, 'src/utils/quotaManager.js'), 'utf8');
      expect(qm).toContain('if (import.meta.env.DEV)');
    });

    it('uses SHA-256 + UUID OTP generation and active user recipient validation in Apps Script', () => {
      const gas = fs.readFileSync(path.join(ROOT, 'Google sheet webapp script.txt'), 'utf8');
      expect(gas).toContain("sha256Hex_(Utilities.getUuid() + '|' + Date.now() + '|' + toEmail)");
      expect(gas).not.toContain('Math.floor(100000 + Math.random() * 900000)');
      expect(gas).toContain('Security recipient email is not an active authorized user.');
    });
  });
});
