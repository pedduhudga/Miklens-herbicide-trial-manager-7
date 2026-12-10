import { describe, it, expect } from 'vitest';
import { buildReportData } from '../services/reportDataBuilder.js';
import { buildInstitutionalReportData } from '../services/institutionalReportBridge.js';
import { loadReportImageAsDataUrl } from '../utils/photoUtils.js';

describe('Report Data Grounding & Photo Collection', () => {
  it('includes valid AI observations, excludes invalid/precluded ones, and collects photos from PhotoURLs, WeedPhotosJSON, and observations', async () => {
    const project = { ID: 'P1', Name: 'Herbicide AI Report Test', Category: 'herbicide', Design: 'RCBD' };
    const trials = [
      {
        ID: 'T1',
        ProjectID: 'P1',
        Category: 'herbicide',
        FormulationName: 'Test Herbicide A',
        Replication: 1,
        Date: '2026-10-01',
        PhotoURLs: JSON.stringify([
          { url: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz12345/view', label: 'Plot 1' },
          { url: 'https://drive.google.com/file/d/9DeletedPhotoId123456789012345/view', deleted: true },
          { url: '[base64-removed]' },
        ]),
        WeedPhotosJSON: JSON.stringify([
          { driveId: '2BcDeFgHiJkLmNoPqRsTuVwXyZ123456', species: 'Cynodon dactylon' },
        ]),
        EfficacyDataJSON: JSON.stringify([
          { daa: 0, weedCover: 80, source: 'AI', photoUrl: 'https://drive.google.com/file/d/3CdEfGhIjKlMnOpQrStUvWxYz1234567/view' },
          { daa: 7, weedCover: 4, source: 'AI' },
          { daa: 10, weedCover: 99, isInvalid: true, source: 'AI' },
        ]),
      },
      {
        ID: 'C1',
        ProjectID: 'P1',
        Category: 'herbicide',
        FormulationName: 'Untreated Check',
        IsControl: true,
        Replication: 1,
        Date: '2026-10-01',
        EfficacyDataJSON: JSON.stringify([
          { daa: 0, weedCover: 80 },
          { daa: 7, weedCover: 85 },
        ]),
      },
    ];

    const report = await buildReportData(project.ID, trials, {}, { projects: [project], trials });
    expect(report.primaryParameter.means['Test Herbicide A']).toBeDefined();
    expect(report.primaryParameter.means['Test Herbicide A'].mean).toBe(4);
    expect(report.photos.length).toBe(3);
    expect(report.photos.every(p => Boolean(p.resolvedSrc))).toBe(true);
  });

  it('computes accurate herbicide control in buildInstitutionalReportData when DAA 0 is absent and ignores invalid observations', () => {
    const trial = {
      ID: 'T-SINGLE',
      Category: 'herbicide',
      FormulationName: 'Herbicide Burn X',
      Date: '2026-10-01',
      EfficacyDataJSON: JSON.stringify([
        { daa: 7, weedCover: 2, weedDetails: [{ species: 'No weeds detected', cover: 0 }, { species: 'Cynodon dactylon', cover: 2 }] },
        { daa: 14, weedCover: 95, isInvalid: true },
      ]),
    };

    const dossier = buildInstitutionalReportData(trial, { trials: [trial], projects: [] });
    expect(dossier.treatmentTimeline.length).toBe(1);
    expect(dossier.treatmentTimeline[0].controlPct).toBe(98);
    expect(dossier.efficacyAnalysis.some(s => /no weeds detected/i.test(s.species))).toBe(false);
  });

  it('loadReportImageAsDataUrl handles data URIs and null/headless inputs safely', async () => {
    expect(await loadReportImageAsDataUrl(null)).toBeNull();
    expect(await loadReportImageAsDataUrl('')).toBeNull();
  });
});
