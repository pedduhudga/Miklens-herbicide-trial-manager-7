import { describe, it, expect } from 'vitest';
import {
  parseValidGpsCoords,
  getMarkerColor,
  groupGeoTrialsBySite,
  spreadCoLocatedTrials,
  buildMappedTrialsCsv,
} from '../utils/fieldMapUtils.js';

describe('fieldMapUtils - modern FieldMap geospatial engine', () => {
  it('validates GPS coordinates and rejects invalid, zero, and out-of-bounds coordinates', () => {
    expect(parseValidGpsCoords({ Lat: '13.0483', Lon: '77.7362' })).toEqual({ lat: 13.0483, lon: 77.7362 });
    expect(parseValidGpsCoords({ Lat: 0, Lon: 0 })).toBeNull();
    expect(parseValidGpsCoords({ Lat: '95.1', Lon: '77.5' })).toBeNull();
    expect(parseValidGpsCoords({ Lat: 'abc', Lon: '77.5' })).toBeNull();
  });

  it('groups co-located plots into site clusters with accurate live/finalized counts', () => {
    const trials = [
      { ID: '1', Lat: 13.0483, Lon: 77.7362, Location: 'Miklens Station', Result: 'Excellent', IsCompleted: false, ControlFinalized: false },
      { ID: '2', Lat: 13.04831, Lon: 77.73621, Location: 'Miklens Station', Result: 'Good', IsCompleted: false, ControlFinalized: true },
      { ID: '3', Lat: 12.9716, Lon: 77.5946, Location: 'Bengaluru South', Result: 'Poor', IsCompleted: true },
    ];

    const sites = groupGeoTrialsBySite(trials, 'herbicide', 3);
    expect(sites).toHaveLength(2);
    expect(sites[0].locationName).toBe('Miklens Station');
    expect(sites[0].count).toBe(2);
    expect(sites[0].activeCount).toBe(1);
    expect(sites[0].finalizedCount).toBe(1);
    expect(sites[1].locationName).toBe('Bengaluru South');
    expect(sites[1].count).toBe(1);
  });

  it('spreads identical GPS coordinates deterministically so every plot pin is clickable', () => {
    const coLocated = [
      { ID: 'a', Lat: 13.0483, Lon: 77.7362 },
      { ID: 'b', Lat: 13.0483, Lon: 77.7362 },
      { ID: 'c', Lat: 13.0483, Lon: 77.7362 },
    ];

    const spread = spreadCoLocatedTrials(coLocated);
    expect(spread).toHaveLength(3);
    const coordKeys = new Set(spread.map(p => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`));
    expect(coordKeys.size).toBe(3);
  });

  it('supports rating, efficacy, and status color modes and exports clean CSV', () => {
    const liveTrial = { ID: '1', FormulationName: 'F-27', Result: 'Excellent', IsCompleted: false, Lat: 13.04, Lon: 77.73 };
    expect(getMarkerColor(liveTrial, { colorMode: 'status' })).toBe('#10b981');
    expect(getMarkerColor(liveTrial, { colorMode: 'result' })).toBe('#10b981');
    expect(getMarkerColor({ ...liveTrial, IsCompleted: true }, { colorMode: 'status' })).toBe('#475569');

    const csv = buildMappedTrialsCsv([liveTrial], 'herbicide');
    expect(csv).toContain('"F-27"');
    expect(csv).toContain('"Live"');
  });
});
