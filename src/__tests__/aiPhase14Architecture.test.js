import { describe, it, expect } from 'vitest';
import { searchChatSessionsOffline } from '../services/ai/aiChatStore.js';
import {
  stripLinksAndUuids,
  extractSameRowWindow,
  extractRecordedObservationEfficacies,
  isNonEfficacyPercentageContext,
  extractTrialCitations,
  extractFormulaCitations,
} from '../services/ai/claimChecker.js';
import { verifyEvidenceBeforeAnswer } from '../services/ai/evidenceVerifier.js';
import { auditResponseFaithfulness } from '../services/rag/ragFaithfulness.js';
import { sanitizeAiChatSessionForFirestore } from '../services/firebaseDB.js';

describe('Phase 14 Architecture: IndexedDB Offline Search & Unified Claim Checker', () => {
  describe('aiChatStore offline full-text search', () => {
    const sessions = [
      {
        id: 's1',
        title: 'General Weed Control',
        updatedAt: 1000,
        messages: [
          { role: 'user', content: 'How did Alpha-X perform on Cyperus?' },
          { role: 'assistant', content: 'Alpha-X achieved 92% control for 21 days in Bengaluru.' },
        ],
      },
      {
        id: 's2',
        title: 'Alpha-X Optimization Notes',
        updatedAt: 500,
        messages: [
          { role: 'user', content: 'Reduce dosage from 10ml/L to 5ml/L' },
        ],
      },
      {
        id: 's3',
        title: 'Fungicide Mildew Plan',
        updatedAt: 2000,
        messages: [
          { role: 'assistant', content: 'Powdery mildew trial scheduled in Nashik.' },
        ],
      },
    ];

    it('returns all sessions when query is empty', () => {
      expect(searchChatSessionsOffline(sessions, '')).toHaveLength(3);
    });

    it('ranks title matches ahead of message-body matches and includes body snippets', () => {
      const res = searchChatSessionsOffline(sessions, 'alpha-x');
      expect(res.map(s => s.id)).toEqual(['s2', 's1']);
      expect(res[1]._matchSnippet).toContain('Alpha-X');
    });

    it('supports multi-term offline search inside message bodies', () => {
      const res = searchChatSessionsOffline(sessions, 'cyperus bengaluru');
      expect(res.map(s => s.id)).toEqual(['s1']);
      expect(res[0]._matchSnippet).toBeTruthy();
    });

    it('returns empty array when no session matches', () => {
      expect(searchChatSessionsOffline(sessions, 'nonexistent_token_xyz')).toEqual([]);
    });
  });

  describe('unified claimChecker core', () => {
    it('strips markdown links and UUIDs so hex fragments like 402d are never read as days', () => {
      const row = '| [🔬 Trial: Foo @ 5ml/L (4c99f80b-0bd0-402d-a018-b07f1b135f73)](#/trials?focus=4c99f80b-0bd0-402d-a018-b07f1b135f73) | 85% | 17d |';
      const cleaned = stripLinksAndUuids(row);
      expect(cleaned).not.toContain('402d');
      expect(cleaned).toContain('85%');
      expect(cleaned).toContain('17d');
    });

    it('scopes extractSameRowWindow to a single table row', () => {
      const doc = 'Row1 90% 21d\nRow2 75% 10d';
      const idx = doc.indexOf('Row2');
      const win = extractSameRowWindow(doc, idx, 4);
      expect(win).toContain('75%');
      expect(win).not.toContain('90%');
      expect(win).not.toContain('21d');
    });

    it('extracts recorded efficacies while ignoring null and empty string entries', () => {
      const trial = {
        FinalEfficacy: null,
        EfficacyDataJSON: JSON.stringify([
          { daa: 0, controlPct: 0 },
          { daa: 7, controlPct: null },
          { daa: 14, controlPct: '' },
          { daa: 21, wce: 88.4 },
        ]),
      };
      expect(extractRecordedObservationEfficacies(trial, 'herbicide')).toEqual([88]);
    });

    it('classifies non-efficacy percentages consistently across both verifiers', () => {
      expect(isNonEfficacyPercentageContext('95% confidence interval with 12% CV')).toBe(true);
      expect(isNonEfficacyPercentageContext('65% RH humidity')).toBe(true);
      expect(isNonEfficacyPercentageContext('88% control efficacy on weeds')).toBe(false);

      const chunks = [{
        id: 'c1',
        entityId: 't1',
        title: 'Trial Alpha (t1)',
        text: 'Alpha achieved 88% control at 21 days.',
        metadata: { trialId: 't1', formulation: 'Alpha', efficacy: 88, controlDays: 21 },
      }];
      const text = 'Alpha achieved 88% control at 21 days (95% confidence, 60% RH).';
      expect(auditResponseFaithfulness(text, chunks).isFaithful).toBe(true);
    });

    it('extracts trial and formula markdown citations accurately', () => {
      const md = 'See [🔬 Trial: Alpha-X @ 5ml/L (t-1)](#/trials?focus=t-1) and [🧪 Formula: Alpha-X](#/formulations?focus=f-1).';
      const tCites = extractTrialCitations(md);
      const fCites = extractFormulaCitations(md);
      expect(tCites).toHaveLength(1);
      expect(tCites[0].trialId).toBe('t-1');
      expect(fCites).toHaveLength(1);
      expect(fCites[0].citedNameRaw).toBe('Alpha-X');

      const verifyRes = verifyEvidenceBeforeAnswer({
        responseText: md,
        trials: [{ ID: 't-1', Category: 'herbicide', FormulationName: 'Alpha-X', EfficacyDataJSON: JSON.stringify([{ daa: 7, controlPct: 88 }]) }],
        formulations: [{ ID: 'f-1', Name: 'Alpha-X', Category: 'herbicide' }],
        activeCategory: 'herbicide',
      });
      expect(verifyRes.verified).toBe(true);
      expect(verifyRes.issues).toEqual([]);
    });
  });

  describe('Firestore portfolio artifact slimming', () => {
    it('caps a 225-item deeply nested formulation_portfolio artifact at <= 25 compact scalar rows', () => {
      const formulations = Array.from({ length: 225 }, (_, i) => ({
        name: `Formula-${i + 1}`,
        quadrant: i < 4 ? 'star' : 'dosage_gap',
        avgEfficacy: 90 - (i % 40),
        trialCount: 3,
        confidence: 'High',
        deepNested: { a: { b: { c: { d: { e: ['nested'] } } } } },
        supportingTrials: [{ id: `t-${i}`, obs: [{ daa: 7, pct: 80 }] }],
      }));
      const session = {
        id: 'sess-1',
        title: 'Portfolio test',
        messages: [
          {
            role: 'assistant',
            content: 'Summary',
            artifact: {
              artifactType: 'formulation_portfolio',
              category: 'herbicide',
              formulations,
            },
          },
        ],
      };

      const sanitized = sanitizeAiChatSessionForFirestore(session);
      const outForms = sanitized.messages[0].artifact.formulations;
      expect(outForms.length).toBeLessThanOrEqual(25);
      expect(outForms[0].name).toBe('Formula-1');
      expect(outForms[0].avgEfficacy).toBe(90);
      expect(outForms[0].deepNested).toBeUndefined();
      expect(outForms[0].supportingTrials).toBeUndefined();
      // Original in-memory session (used by React state & Dexie) stays completely untouched
      expect(session.messages[0].artifact.formulations).toHaveLength(225);
    });
  });
});
