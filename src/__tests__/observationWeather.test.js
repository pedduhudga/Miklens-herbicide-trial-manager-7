import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchObservationWeather,
  computeObservationWeatherSummary,
  analyzePostSprayRainfastness,
  analyzeDailyRainPattern,
  calculateGDD,
  clearWeatherCache
} from '../services/weather.js';

describe('Observation Weather & Microclimate Service', () => {
  beforeEach(() => {
    clearWeatherCache();
    vi.restoreAllMocks();
  });

  it('calculates growing degree days (GDD) with base temperature 10°C', () => {
    // Tmean = (28 + 18) / 2 = 23, base 10 -> 13 GDD
    expect(calculateGDD(28, 18, 10)).toBe(13);

    // Below base temp: Tmean = (8 + 4) / 2 = 6 <= 10 -> 0 GDD
    expect(calculateGDD(8, 4, 10)).toBe(0);
  });

  it('computes accurate agronomic impact summaries', () => {
    // Hot and high rain
    const summary1 = computeObservationWeatherSummary(34, 45, 12, 55, 110);
    expect(summary1).toContain('Tropical Heat');
    expect(summary1).toContain('Significant cumulative rainfall');

    // Cool conditions
    const summary2 = computeObservationWeatherSummary(14, 82, 4, 2, 20);
    expect(summary2).toContain('Cool Weather');
  });

  it('fetches observation weather and accumulates rainfall between spray and observation', async () => {
    const mockAppDate = '2026-03-01';
    const mockObsDate = '2026-03-05';

    // Mock global fetch
    global.fetch = vi.fn().mockImplementation((url) => {
      const urlStr = String(url);
      if (urlStr.includes('start_date=2026-03-01&end_date=2026-03-05')) {
        // Interval query across multi-day window
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            daily: {
              time: ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'],
              rain_sum: [4.2, 10.0, 0, 2.5, 0],
              temperature_2m_mean: [24, 23, 25, 23, 23],
              temperature_2m_max: [30, 29, 31, 28, 28.6],
              temperature_2m_min: [18, 17, 19, 18, 17.5]
            }
          })
        });
      }

      if (urlStr.includes('soil_temperature')) {
        // Soil query
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            hourly: {
              soil_temperature_0_to_7cm: [22.0, 23.0],
              soil_moisture_0_to_7cm: [0.27, 0.27]
            }
          })
        });
      }

      // Ambient weather query
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          daily: {
            time: [mockObsDate],
            temperature_2m_max: [28.6],
            relative_humidity_2m_mean: [52],
            wind_speed_10m_max: [11.5],
            rain_sum: [0],
            dew_point_2m_mean: [18],
            cloud_cover_mean: [20],
            shortwave_radiation_sum: [18]
          }
        })
      });
    });

    const result = await fetchObservationWeather(13.0827, 80.2707, mockObsDate, mockAppDate);

    expect(result).not.toBeNull();
    expect(result.temp).toBe(28.6);
    expect(result.humidity).toBe(52);
    expect(result.wind).toBe(11.5);
    // Cumulative rainfall: 4.2 + 10.0 + 0 + 2.5 + 0 = 16.7 mm
    expect(result.cumulativeRainSinceApp).toBe(16.7);
    expect(result.soilMoisture).toBe(27);
    expect(result.gddSinceApp).toBeGreaterThan(0);
    expect(result.intervalSummary).toContain('16.7mm rain');
  });

  it('uses memory cache on consecutive calls for the same coordinates and dates', async () => {
    let fetchCount = 0;
    const today = new Date().toISOString().split('T')[0];

    global.fetch = vi.fn().mockImplementation(() => {
      fetchCount++;
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          daily: {
            time: [today],
            temperature_2m_max: [29.0],
            relative_humidity_2m_mean: [60],
            wind_speed_10m_max: [10],
            rain_sum: [0]
          },
          hourly: {
            soil_temperature_0_to_7cm: [24],
            soil_moisture_0_to_7cm: [0.3]
          }
        })
      });
    });

    const res1 = await fetchObservationWeather(12.9716, 77.5946, today, today);
    const res2 = await fetchObservationWeather(12.9716, 77.5946, today, today);

    expect(res1.temp).toBe(29.0);
    expect(res2.temp).toBe(29.0);
    // 4 network requests for res1 (ambient weather, soil data, SoilGrids pedology, interval), 0 for res2 (100% cache hit)
    expect(fetchCount).toBe(4);
  });

  it('detects HIGH post-spray rainfastness washoff risk when heavy rain occurs 4-5h after spray even if next-day photo is dry', async () => {
    const appDateTime = '2026-03-01T09:00';
    const obsDate = '2026-03-02';

    const times = [];
    const rain = [];
    for (let d = 1; d <= 2; d++) {
      const dayStr = `2026-03-0${d}`;
      for (let h = 0; h < 24; h++) {
        times.push(`${dayStr}T${String(h).padStart(2, '0')}:00`);
        // Dry at 09:00 spray and dry next day; heavy storm 5-6h post-spray (14:00 & 15:00 on Mar 1)
        if (d === 1 && h === 14) rain.push(12.5);
        else if (d === 1 && h === 15) rain.push(4.0);
        else rain.push(0);
      }
    }

    global.fetch = vi.fn().mockImplementation((url) => {
      const urlStr = String(url);
      if (urlStr.includes('start_date=2026-03-01&end_date=2026-03-02')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            daily: {
              time: ['2026-03-01', '2026-03-02'],
              rain_sum: [16.5, 0],
              temperature_2m_mean: [25, 26],
              temperature_2m_max: [30, 31],
              temperature_2m_min: [20, 21]
            },
            hourly: {
              time: times,
              rain
            }
          })
        });
      }

      if (urlStr.includes('soil_temperature')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            hourly: { soil_temperature_0_to_7cm: [23.0], soil_moisture_0_to_7cm: [0.32] }
          })
        });
      }

      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          daily: {
            time: [obsDate],
            temperature_2m_max: [31.0],
            relative_humidity_2m_mean: [55],
            wind_speed_10m_max: [8.0],
            rain_sum: [0]
          }
        })
      });
    });

    const result = await fetchObservationWeather(13.0827, 80.2707, obsDate, appDateTime);

    expect(result).not.toBeNull();
    expect(result.rain).toBe(0); // Observation day itself was dry & sunny
    expect(result.rainfastnessRisk).toBe('HIGH');
    expect(result.rainInFirst6hMm).toBe(12.5);
    expect(result.rainInFirst12hMm).toBe(16.5);
    expect(result.rainInFirst24hMm).toBe(16.5);
    expect(result.peakHourlyRainMm).toBe(12.5);
    expect(result.hoursAfterSprayToPeak).toBe(5);
    expect(result.washoffWarning).toContain('HIGH RAINFASTNESS WASHOFF RISK');
    expect(result.agronomicImpact).toContain('HIGH RAINFASTNESS WASHOFF RISK');
    expect(result.intervalSummary).toContain('HIGH washoff risk');
  });

  it('reports NONE rainfastness risk when post-spray 24h window stays dry', () => {
    const times = Array.from({ length: 24 }, (_, h) => `2026-03-01T${String(h).padStart(2, '0')}:00`);
    const rain = Array(24).fill(0);
    const analysis = analyzePostSprayRainfastness({ time: times, rain }, '2026-03-01', 8);

    expect(analysis).not.toBeNull();
    expect(analysis.rainfastnessRisk).toBe('NONE');
    expect(analysis.rainInFirst6hMm).toBe(0);
    expect(analysis.rainInFirst24hMm).toBe(0);
    expect(analysis.washoffWarning).toBeNull();
  });

  it('captures per-day rain timeline and flags RAIN_FLUSH vs DRY_INTERVAL for weed regrowth attribution', () => {
    const flushDaily = {
      time: ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07'],
      rain_sum: [0, 0, 0, 0, 22.0, 6.5, 0],
      temperature_2m_mean: [26, 27, 28, 27, 24, 25, 26],
      temperature_2m_max: [32, 33, 34, 32, 28, 29, 31],
      temperature_2m_min: [20, 21, 22, 22, 20, 21, 21]
    };

    const flush = analyzeDailyRainPattern(flushDaily, '2026-03-01', '2026-03-07');
    expect(flush).not.toBeNull();
    expect(flush.dailyRainTimeline).toHaveLength(7);
    expect(flush.dailyRainTimeline[4]).toMatchObject({ date: '2026-03-05', daa: 4, rainMm: 22.0 });
    expect(flush.recentRainMm).toBe(28.5);
    expect(flush.peakRainDay).toEqual({ date: '2026-03-05', daa: 4, rainMm: 22.0 });
    expect(flush.regrowthDriver).toBe('RAIN_FLUSH');
    expect(flush.regrowthPatternNote).toContain('Rain-Driven Regrowth/Flush Signal');

    const dryDaily = {
      time: ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'],
      rain_sum: [0, 0.5, 0, 0, 0],
      temperature_2m_mean: [28, 29, 30, 30, 31]
    };

    const dry = analyzeDailyRainPattern(dryDaily, '2026-03-01', '2026-03-05');
    expect(dry.regrowthDriver).toBe('DRY_INTERVAL');
    expect(dry.regrowthPatternNote).toContain('Dry Interval');
  });

  it('excludes herbicide rainfastness and weed regrowth signals when category is non-herbicide', async () => {
    const appDateTime = '2026-03-01T09:00';
    const obsDate = '2026-03-02';
    const times = ['2026-03-01T09:00', '2026-03-01T14:00'];
    const rain = [0, 14.0];

    global.fetch = vi.fn().mockImplementation((url) => {
      const urlStr = String(url);
      if (urlStr.includes('start_date=2026-03-01&end_date=2026-03-02')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            daily: {
              time: ['2026-03-01', '2026-03-02'],
              rain_sum: [14.0, 0],
              temperature_2m_mean: [25, 26],
              temperature_2m_max: [30, 31],
              temperature_2m_min: [20, 21]
            },
            hourly: { time: times, rain }
          })
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          daily: { time: [obsDate], temperature_2m_max: [30], relative_humidity_2m_mean: [55], wind_speed_10m_max: [8], rain_sum: [0] }
        })
      });
    });

    const result = await fetchObservationWeather(13.0827, 80.2707, obsDate, appDateTime, null, { category: 'fungicide' });
    expect(result).not.toBeNull();
    expect(result.rainfastnessRisk).toBeNull();
    expect(result.washoffWarning).toBeNull();
    expect(result.dailyRainTimeline).toBeNull();
    expect(result.regrowthDriver).toBeNull();
    expect(result.regrowthPatternNote).toBeNull();
  });
});
