import { db } from './dexieDB.js';
import { logger } from '../utils/logger.js';
import safeStorage from '../utils/safeStorage.js';
import { fetchWithTimeout } from '../utils/fetchWithTimeout.js';

/**
 * Offline Geocache Helpers
 * Caches ambient weather and soil data indexed by rounded coordinates and date
 * ensuring uninterrupted operation when agronomists collect field trial data offline.
 */
export function getGeoKey(type, lat, lon, date) {
    const latR = Number(lat).toFixed(2);
    const lonR = Number(lon).toFixed(2);
    const dateStr = date || new Date().toISOString().split('T')[0];
    return `${type}_${latR}_${lonR}_${dateStr}`;
}

export async function getCachedGeoData(type, lat, lon, date) {
    const key = getGeoKey(type, lat, lon, date);
    try {
        if (db && db.geoCache) {
            const entry = await db.geoCache.get(key);
            if (entry && entry.data) {
                return { ...entry.data, fromCache: true, offline: (typeof navigator !== 'undefined' ? !navigator.onLine : false) };
            }
        }
    } catch (err) {
        logger.warn('[Weather] Dexie geoCache read failed; falling back to safeStorage:', err?.message || err);
    }
    const parsed = safeStorage.getJson(`geo_${key}`, null);
    if (parsed && parsed.data) {
        return { ...parsed.data, fromCache: true, offline: (typeof navigator !== 'undefined' ? !navigator.onLine : false) };
    }
    return null;
}

export async function setCachedGeoData(type, lat, lon, date, data) {
    if (!data) return;
    const key = getGeoKey(type, lat, lon, date);
    const latR = Number(lat).toFixed(2);
    const lonR = Number(lon).toFixed(2);
    const dateStr = date || new Date().toISOString().split('T')[0];
    const record = {
        key,
        type,
        lat: latR,
        lon: lonR,
        date: dateStr,
        data,
        timestamp: Date.now()
    };
    try {
        if (db && db.geoCache) {
            await db.geoCache.put(record);
        }
    } catch (err) {
        logger.warn('[Weather] Dexie geoCache write failed; falling back to safeStorage:', err?.message || err);
    }
    safeStorage.setJson(`geo_${key}`, record);
}

/**
 * Standard USDA Soil Texture Classification
 * Calculates texture triangle class from percentage clay and sand
 */
export function calculateSoilTexture(clayPct, sandPct) {
    if (clayPct === null || sandPct === null || isNaN(clayPct) || isNaN(sandPct)) return null;
    const siltPct = Math.max(0, 100 - clayPct - sandPct);
    if (clayPct >= 40) {
        if (sandPct >= 45) return 'Sandy Clay';
        if (siltPct >= 40) return 'Silty Clay';
        return 'Clay';
    } else if (clayPct >= 27 && clayPct < 40) {
        if (sandPct >= 45) return 'Sandy Clay Loam';
        if (sandPct <= 20) return 'Silty Clay Loam';
        return 'Clay Loam';
    } else if (clayPct >= 20 && clayPct < 27) {
        if (siltPct >= 50) return 'Silty Clay Loam';
        if (sandPct <= 20) return 'Clay Loam';
        return 'Loam';
    } else {
        if (siltPct >= 80 && clayPct < 12) return 'Silt';
        if (siltPct >= 50) return 'Silt Loam';
        if (sandPct >= 85 && (siltPct + 1.5 * clayPct) < 15) return 'Sand';
        if (sandPct >= 70 && (siltPct + 2 * clayPct) < 30) return 'Loamy Sand';
        if (sandPct >= 50) return 'Sandy Loam';
        return 'Loam';
    }
}

async function fetchWithRetry(url, options = {}, retries = 3, backoff = 1000) {
    try {
        const response = await fetchWithTimeout(url, options, 10000);
        if (!response.ok && retries > 0) {
            throw new Error(`HTTP ${response.status}`);
        }
        return response;
    } catch (error) {
        if (retries > 0) {
            await new Promise(resolve => setTimeout(resolve, backoff));
            return fetchWithRetry(url, options, retries - 1, backoff * 2);
        }
        throw error;
    }
}

export async function fetchWeather(lat, lon, date = null, getAppState) {
    let url = '';
    try {
        const latNum = parseFloat(lat);
        const lonNum = parseFloat(lon);
        if (!lat || !lon || isNaN(latNum) || isNaN(lonNum)) {
            console.error("fetchWeather: Invalid coordinates:", lat, lon);
            return null;
        }
        // Validate date format YYYY-MM-DD
        const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
        if (!date || typeof date !== 'string' || !dateRegex.test(date)) {
            console.error("fetchWeather: Invalid date format:", date);
            return null;
        }

        const dateStr = date; // YYYY-MM-DD

        // Offline Fast-Path: If device is offline, retrieve from persistent geocache
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            const offlineCached = await getCachedGeoData('weather', latNum, lonNum, dateStr);
            if (offlineCached) {
                console.info('[Weather] Device offline. Returning geocached weather data for', latNum, lonNum, dateStr);
                return offlineCached;
            }
            console.info('[Weather] Device offline and no cached weather data for', latNum, lonNum, dateStr);
            return null;
        }

        const targetDate = new Date(date);
        if (isNaN(targetDate.getTime())) {
            console.error("fetchWeather: Invalid Date object:", date);
            return null;
        }

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Calculate age of date in days
        const diffTime = today - targetDate;
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        // 1. TRY PREMIUM: OpenWeatherMap (if key provided)
        const appState = typeof getAppState === 'function' ? getAppState() : null;
        if (appState?.settings?.openWeatherMapKey) {
            try {
                const unixTime = Math.floor(targetDate.getTime() / 1000);
                const owmUrl = `https://api.openweathermap.org/data/3.0/onecall/timemachine?lat=${latNum}&lon=${lonNum}&dt=${unixTime}&appid=${appState.settings.openWeatherMapKey}&units=metric`;
                const response = await fetchWithRetry(owmUrl);
                if (response.ok) {
                    const data = await response.json();
                    if (data.data && data.data[0]) {
                        const w = data.data[0];
                        const result = {
                            temp: w.temp,
                            humidity: w.humidity,
                            wind: w.wind_speed,
                            rain: w.rain ? (w.rain['1h'] || 0) : 0,
                            dewPoint: w.dew_point,
                            cloudCover: w.clouds,
                            provider: 'OpenWeatherMap'
                        };
                        await setCachedGeoData('weather', latNum, lonNum, dateStr, result);
                        return result;
                    }
                }
            } catch (e) { console.warn('OpenWeatherMap failed, trying other providers...', e); }
        }

        // 1.5 TRY Visual Crossing (if key provided or selected)
        if (appState?.settings?.visualCrossingKey || (typeof document !== 'undefined' && document.getElementById('settings-soil-provider')?.value === 'visual-crossing')) {
            try {
                const vcKey = appState?.settings?.visualCrossingKey || (typeof document !== 'undefined' ? document.getElementById('settings-vc-key')?.value : null);
                if (vcKey) {
                    const vcUrl = `https://weather.visualcrossing.com/VisualCrossingWebServices/rest/services/timeline/${latNum},${lonNum}/${dateStr}?key=${vcKey}&unitGroup=metric&include=days`;
                    const response = await fetchWithRetry(vcUrl);
                    if (response.ok) {
                        const data = await response.json();
                        if (data.days && data.days.length > 0) {
                            const w = data.days[0];
                            const result = {
                                temp: w.tempmax || w.temp,
                                humidity: w.humidity,
                                wind: w.windspeed,
                                rain: w.precip || 0,
                                dewPoint: w.dew,
                                cloudCover: w.cloudcover,
                                sunlight: w.solarradiation,
                                provider: 'Visual Crossing'
                            };
                            await setCachedGeoData('weather', latNum, lonNum, dateStr, result);
                            return result;
                        }
                    }
                }
            } catch (e) { console.warn('Visual Crossing failed...', e); }
        }

        // 1.7 TRY Tomorrow.io (if key provided or selected)
        if (appState?.settings?.tomorrowKey || (typeof document !== 'undefined' && document.getElementById('settings-soil-provider')?.value === 'tomorrow-io')) {
            try {
                const tmKey = appState?.settings?.tomorrowKey || (typeof document !== 'undefined' ? document.getElementById('settings-tomorrow-key')?.value : null);
                if (tmKey) {
                    const tmUrl = `https://api.tomorrow.io/v4/weather/history/recent?location=${latNum},${lonNum}&apikey=${tmKey}`;
                    const response = await fetchWithRetry(tmUrl);
                    if (response.ok) {
                        const data = await response.json();
                        if (data.timelines && data.timelines.daily && data.timelines.daily.length > 0) {
                            const w = data.timelines.daily[0].values;
                            const result = {
                                temp: w.temperatureMax,
                                humidity: w.humidityAvg,
                                wind: w.windSpeedMax,
                                rain: w.precipitationAccumulation || 0,
                                dewPoint: w.dewPointAvg,
                                cloudCover: w.cloudCoverAvg,
                                sunlight: w.solarRadiationAvg,
                                provider: 'Tomorrow.io'
                            };
                            await setCachedGeoData('weather', latNum, lonNum, dateStr, result);
                            return result;
                        }
                    }
                }
            } catch (e) { console.warn('Tomorrow.io failed...', e); }
        }

        // 2. PRIMARY: Open-Meteo
        const isOldArchive = diffDays > 14;
        if (isOldArchive) {
            url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&start_date=${dateStr}&end_date=${dateStr}&daily=temperature_2m_max,relative_humidity_2m_mean,wind_speed_10m_max,rain_sum,dew_point_2m_mean,cloud_cover_mean,shortwave_radiation_sum&timezone=auto`;
        } else {
            url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max,relative_humidity_2m_mean,wind_speed_10m_max,rain_sum,dew_point_2m_mean,cloud_cover_mean,shortwave_radiation_sum&start_date=${dateStr}&end_date=${dateStr}&timezone=auto`;
        }

        const res = await fetchWithRetry(url);
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            console.error('Weather API Error Detail:', errData);
            throw new Error(`Weather API Error: ${res.status}${errData.reason ? ' - ' + errData.reason : ''}`);
        }
        const data = await res.json();

        if (data.daily && data.daily.time && data.daily.time.length > 0) {
            logger.log('Weather API Response Dates:', data.daily.time, 'Looking for:', dateStr);

            // Find the index that matches our requested date
            const index = data.daily.time.findIndex(t => t === dateStr);
            const safeIndex = index !== -1 ? index : 0;

            if (index === -1) {
                console.warn('Weather date mismatch! API returned:', data.daily.time[0], 'Expected:', dateStr);
            }

            if (index === -1 && data.daily.time[0] !== dateStr) {
                if (Math.abs(new Date(data.daily.time[0]) - targetDate) > 86400000) {
                    console.error('Weather date mismatch too large. Aborting.');
                    return null;
                }
            }

            const result = {
                temp: data.daily.temperature_2m_max[safeIndex],
                humidity: data.daily.relative_humidity_2m_mean[safeIndex],
                wind: data.daily.wind_speed_10m_max[safeIndex],
                rain: data.daily.rain_sum[safeIndex],
                dewPoint: data.daily.dew_point_2m_mean ? data.daily.dew_point_2m_mean[safeIndex] : null,
                cloudCover: data.daily.cloud_cover_mean ? data.daily.cloud_cover_mean[safeIndex] : null,
                sunlight: data.daily.shortwave_radiation_sum ? data.daily.shortwave_radiation_sum[safeIndex] : null,
                provider: 'Open-Meteo'
            };
            await setCachedGeoData('weather', latNum, lonNum, dateStr, result);
            return result;
        }
        return null;
    } catch (e) {
        console.error("Weather fetch failed:", e);
        // Offline Fallback: If network failed or device disconnected in field plot, retrieve from persistent geocache
        const latNum = parseFloat(lat);
        const lonNum = parseFloat(lon);
        if (!isNaN(latNum) && !isNaN(lonNum) && date) {
            const fallbackCached = await getCachedGeoData('weather', latNum, lonNum, date);
            if (fallbackCached) {
                console.info('[Weather] Network error. Serving offline geocached weather data for', latNum, lonNum, date);
                return fallbackCached;
            }
        }
        if (typeof window !== 'undefined' && typeof window.showToast === 'function') {
            window.showToast('Could not fetch weather data.', 'error');
        }
        return null;
    }
}

export async function fetchSoilData(lat, lon, date = null) {
    try {
        const latNum = parseFloat(lat);
        const lonNum = parseFloat(lon);
        if (isNaN(latNum) || isNaN(lonNum)) return null;

        const todayStr = new Date().toISOString().split('T')[0];
        const targetDateStr = date || todayStr;

        // Offline Fast-Path: Check offline geocache first if disconnected in the field
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            const offlineCached = await getCachedGeoData('soil', latNum, lonNum, targetDateStr);
            if (offlineCached) {
                console.info('[Soil] Device offline. Returning geocached soil profile for', latNum, lonNum, targetDateStr);
                return offlineCached;
            }
            console.info('[Soil] Device offline and no cached soil profile for', latNum, lonNum, targetDateStr);
            return null;
        }

        let temp = null;
        let moisture = null;

        const isPast = targetDateStr < todayStr;
        const baseUrl = isPast 
            ? `https://archive-api.open-meteo.com/v1/archive?latitude=${latNum}&longitude=${lonNum}&start_date=${targetDateStr}&end_date=${targetDateStr}&hourly=soil_temperature_0_to_7cm,soil_moisture_0_to_7cm&timezone=auto`
            : `https://api.open-meteo.com/v1/forecast?latitude=${latNum}&longitude=${lonNum}&hourly=soil_temperature_6cm,soil_moisture_3_9cm&start_date=${targetDateStr}&end_date=${targetDateStr}&timezone=auto`;

        try {
            const response = await fetchWithTimeout(baseUrl, {}, 10000);
            if (response.ok) {
                const data = await response.json();
                if (data.hourly) {
                    const tempKey = isPast ? 'soil_temperature_0_to_7cm' : 'soil_temperature_6cm';
                    const moistKey = isPast ? 'soil_moisture_0_to_7cm' : 'soil_moisture_3_9cm';
                    
                    const temps = data.hourly[tempKey] || [];
                    const moists = data.hourly[moistKey] || [];
                    
                    if (temps.length > 0) {
                        const validTemps = temps.filter(v => v !== null && !isNaN(v));
                        if (validTemps.length > 0) {
                            temp = validTemps.reduce((a, b) => a + b, 0) / validTemps.length;
                        }
                    }
                    if (moists.length > 0) {
                        const validMoists = moists.filter(v => v !== null && !isNaN(v));
                        if (validMoists.length > 0) {
                            moisture = (validMoists.reduce((a, b) => a + b, 0) / validMoists.length) * 100; // convert to percentage
                        }
                    }
                }
            }
        } catch (e) {
            console.warn("Open-Meteo soil fetch failed:", e);
        }

        // SoilGrids (ISRIC Global Soil Information) integration for real pedological data
        let soilPH = null;
        let soilClay = null;
        let soilSand = null;
        let soilOC = null;

        try {
            const soilGridsUrl = `https://rest.isric.org/soilgrids/v2.0/properties/query?lon=${lonNum}&lat=${latNum}&property=phh2o&property=clay&property=sand&property=soc&depth=0-5cm`;
            const sgRes = await fetchWithRetry(soilGridsUrl, {}, 1, 800);
            if (sgRes.ok) {
                const sgData = await sgRes.json();
                const layers = sgData?.properties?.layers || [];
                layers.forEach(layer => {
                    const meanVal = layer?.depths?.[0]?.values?.mean;
                    if (meanVal !== undefined && meanVal !== null) {
                        if (layer.name === 'phh2o') soilPH = parseFloat((meanVal / 10).toFixed(1));
                        if (layer.name === 'clay') soilClay = parseFloat((meanVal / 10).toFixed(1));
                        if (layer.name === 'sand') soilSand = parseFloat((meanVal / 10).toFixed(1));
                        // ISRIC SoilGrids 'soc' is in dg/kg (100 dg/kg = 10 g/kg = 1.0% organic carbon)
                        if (layer.name === 'soc') soilOC = parseFloat((meanVal / 100).toFixed(2));
                    }
                });
            }
        } catch (sgErr) {
            console.warn("SoilGrids fetch failed (falling back to cached/ambient):", sgErr);
        }

        const soilTexture = calculateSoilTexture(soilClay, soilSand);

        const soilResult = {
            soilTemp: temp !== null ? parseFloat(temp.toFixed(1)) : null,
            soilMoisture: moisture !== null ? parseFloat(moisture.toFixed(1)) : null,
            soilPH,
            soilClay,
            soilSand,
            soilOC,
            soilTexture,
            provider: soilPH !== null ? 'Open-Meteo + SoilGrids' : 'Open-Meteo'
        };

        // Persist to offline geocache
        await setCachedGeoData('soil', latNum, lonNum, targetDateStr, soilResult);

        return soilResult;
    } catch (e) {
        console.error("fetchSoilData failed:", e);
        // Fallback to offline geocache if network exception occurred
        const latNum = parseFloat(lat);
        const lonNum = parseFloat(lon);
        if (!isNaN(latNum) && !isNaN(lonNum)) {
            const todayStr = new Date().toISOString().split('T')[0];
            const targetDateStr = date || todayStr;
            const fallbackSoil = await getCachedGeoData('soil', latNum, lonNum, targetDateStr);
            if (fallbackSoil) {
                console.info('[Soil] Network error. Serving offline geocached soil profile for', latNum, lonNum, targetDateStr);
                return fallbackSoil;
            }
        }
        return null;
    }
}


/**
 * Evaluates spray application weather suitability and chemical rainfastness risk.
 *
 * @param {Object} params
 * @param {Object|string} params.weather - Weather data or conditions { temp, wind, rain, humidity }
 * @param {Object|string} params.formulation - Formulation object or name
 * @param {string} [params.activeCategory='herbicide'] - Category
 * @returns {Object} Risk analysis { status, severity, rainfastHours, chemistryType, risks, recommendations, isOptimal }
 */
export function evaluateSprayWeatherRisk({ weather = {}, formulation = null, activeCategory = 'herbicide' }) {
    const temp = typeof weather?.temp === 'number' ? weather.temp : parseFloat(weather?.temp || weather?.Temperature || 25);
    const wind = typeof weather?.wind === 'number' ? weather.wind : parseFloat(weather?.wind || weather?.Windspeed || weather?.wind_speed || 8);
    const humidity = typeof weather?.humidity === 'number' ? weather.humidity : parseFloat(weather?.humidity || weather?.Humidity || 60);
    const rainDesc = String(weather?.rain || weather?.Rain || '').toLowerCase();

    // Determine rainfastness requirement (in hours) based on chemistry
    let rainfastHours = 2.0;
    let chemistryType = 'Standard Systemic';

    const formText = (
        (typeof formulation === 'string' ? formulation : '') + ' ' +
        (formulation?.Name || '') + ' ' +
        (formulation?.Notes || '') + ' ' +
        (formulation?.IngredientsJSON || '')
    ).toLowerCase();

    if (
        formText.includes('glufosinate') ||
        formText.includes('paraquat') ||
        formText.includes('diquat') ||
        formText.includes('carfentrazone') ||
        formText.includes('oxyfluorfen')
    ) {
        rainfastHours = 0.5;
        chemistryType = 'Rapid Contact Knockdown (0.5h Rainfast)';
    } else if (
        formText.includes('glyphosate') ||
        formText.includes('glycyl') ||
        formText.includes('goweed')
    ) {
        rainfastHours = formText.includes('surfactant') || formText.includes('ams') ? 2.0 : 3.5;
        chemistryType = 'Deep Systemic Translocation (2-4h Rainfast)';
    } else if (
        formText.includes('2,4-d') ||
        formText.includes('dicamba') ||
        formText.includes('mcpa') ||
        formText.includes('triclopyr')
    ) {
        rainfastHours = 2.5;
        chemistryType = 'Synthetic Auxin Systemic (2.5h Rainfast)';
    } else if (
        formText.includes('clethodim') ||
        formText.includes('haloxyfop') ||
        formText.includes('quizalofop')
    ) {
        rainfastHours = 1.5;
        chemistryType = 'ACCase Foliar Graminicide (1.5h Rainfast)';
    }

    const risks = [];
    const recommendations = [];

    // 1. Evaluate Wind & Drift Hazard
    if (wind > 20) {
        risks.push({
            type: 'drift',
            severity: 'high',
            title: `High Wind Drift Risk (${wind} km/h)`,
            message: 'Wind speed exceeds 20 km/h. Severe risk of off-target herbicide drift and plot cross-contamination.'
        });
        recommendations.push('Do NOT apply under wind > 20 km/h. Postpone spray until early morning or calm evening window.');
    } else if (wind > 14) {
        risks.push({
            type: 'drift',
            severity: 'moderate',
            title: `Moderate Drift Risk (${wind} km/h)`,
            message: 'Elevated droplet drift hazard. Fine spray droplets will drift outside the target microplot boundary.'
        });
        recommendations.push('Lower boom height and switch to coarse air-induction nozzles to suppress fine driftable droplets.');
    } else if (wind < 3) {
        risks.push({
            type: 'inversion',
            severity: 'moderate',
            title: 'Dead Calm / Temperature Inversion Risk',
            message: 'Extremely calm wind (< 3 km/h) often correlates with surface temperature inversions, suspending small droplets in fog layers.'
        });
        recommendations.push('Verify vertical air mixing; avoid spraying if smoke or mist hangs horizontally near the soil.');
    }

    // 2. Evaluate Rain & Wash-off Risk
    const isRainingNow = rainDesc.includes('rain') || rainDesc.includes('wet') || rainDesc.includes('shower') || rainDesc.includes('storm');
    if (isRainingNow) {
        risks.push({
            type: 'washoff',
            severity: 'high',
            title: 'High Wash-Off Risk (Precipitation Active)',
            message: `Active precipitation will strip unabsorbed herbicide before the required ${rainfastHours}h rainfast duration.`
        });
        recommendations.push(`Halt application immediately. Foliar active requires at least ${rainfastHours}h dry canopy post-spray.`);
    } else if (rainDesc.includes('cloudy') || rainDesc.includes('overcast') || humidity > 85) {
        risks.push({
            type: 'washoff',
            severity: 'moderate',
            title: `High Humidity / Wash-Off Caution (${humidity}%)`,
            message: `Overcast high-humidity conditions slow droplet drying and increase wash-off risk if rain arrives within ${rainfastHours} hours.`
        });
        recommendations.push(`Add rain-adhering sticker adjuvant to shorten required rainfast duration.`);
    }

    // 3. Evaluate Temperature & Volatilization
    if (temp > 32) {
        risks.push({
            type: 'volatilization',
            severity: 'high',
            title: `High Heat Volatilization (${temp}°C)`,
            message: 'Air temperature exceeds 32°C. Droplets rapidly evaporate before leaf absorption, and auxin herbicides may vaporize.'
        });
        recommendations.push('Schedule application before 9:00 AM or after 5:00 PM when temperatures are below 28°C.');
    } else if (temp < 12) {
        risks.push({
            type: 'cold',
            severity: 'moderate',
            title: `Low Temperature Translocation Slowdown (${temp}°C)`,
            message: 'Cold ambient temperature slows down plant vascular transport, significantly delaying visual symptom onset.'
        });
        recommendations.push('Expect delayed herbicide knockdown (3–5 extra days to reach peak efficacy).');
    }

    const hasHigh = risks.some(r => r.severity === 'high');
    const hasModerate = risks.some(r => r.severity === 'moderate');

    let status = 'Optimal Application Conditions';
    let severity = 'optimal';
    if (hasHigh) {
        status = 'High Spray Hazard';
        severity = 'high';
    } else if (hasModerate) {
        status = 'Moderate Spray Caution';
        severity = 'moderate';
    }

    if (risks.length === 0) {
        recommendations.push(`Conditions optimal: ${temp}°C, ${wind} km/h wind, dry foliage. Optimal for ${chemistryType}.`);
    }

    return {
        status,
        severity,
        rainfastHours,
        chemistryType,
        temp,
        wind,
        humidity,
        risks,
        recommendations,
        isOptimal: severity === 'optimal'
    };
}

/**
 * Calculate Growing Degree Days (GDD) for a single day
 * Formula: max(0, ((Tmax + Tmin) / 2) - Tbase)
 */
export function calculateGDD(tMax, tMin, baseTemp = 10) {
    if (typeof tMax !== 'number' || typeof tMin !== 'number' || isNaN(tMax) || isNaN(tMin)) return 0;
    const dayMean = (tMax + tMin) / 2;
    return dayMean > baseTemp ? Math.round((dayMean - baseTemp) * 10) / 10 : 0;
}

/**
 * Computes an agronomic synthesis of ambient microclimate and cumulative weather
 */
export function computeObservationWeatherSummary(temp, humidity, wind, rain, cumulativeRain = null) {
    const parts = [];
    if (temp != null) {
        if (temp >= 32) parts.push(`Tropical Heat (${temp}°C) accelerates cellular desiccation`);
        else if (temp < 15) parts.push(`Cool Weather (${temp}°C) slowing systemic phloem translocation`);
        else parts.push(`Moderate Temperature (${temp}°C)`);
    }
    if (humidity != null) {
        if (humidity >= 75) parts.push(`High Humidity (${humidity}%) promoting cuticle hydration`);
        else if (humidity < 40) parts.push(`Low Humidity (${humidity}%) accelerating droplet drying`);
    }
    if (cumulativeRain != null && cumulativeRain > 0) {
        if (cumulativeRain >= 25) parts.push(`Significant cumulative rainfall (${cumulativeRain}mm) providing ample root-zone moisture`);
        else parts.push(`Cumulative rainfall: ${cumulativeRain}mm`);
    }
    return parts.join(' | ') || 'Standard ambient field microclimate';
}

/**
 * Extracts local spray hour (0-23) from a date/datetime input; defaults to 8 (08:00) when date-only.
 */
function extractSprayHour(d) {
    if (!d) return { hour: 8, assumed: true };
    if (typeof d === 'string') {
        const m = d.match(/[T ](\d{2}):(\d{2})/);
        if (m) {
            const h = parseInt(m[1], 10);
            if (!isNaN(h) && h >= 0 && h <= 23) return { hour: h, assumed: false };
        }
        return { hour: 8, assumed: true };
    }
    if (d instanceof Date && !isNaN(d.getTime())) {
        return { hour: d.getHours(), assumed: false };
    }
    return { hour: 8, assumed: true };
}

/**
 * Evaluates hourly post-spray rainfall across the 0-6h, 0-12h, and 0-24h rainfastness windows.
 * Detects evening/overnight rain between spray and next-day observation that daily totals or obs-day weather miss.
 */
export function analyzePostSprayRainfastness(hourly, appDate, sprayHour = 8) {
    const times = hourly?.time;
    const rainSeries = Array.isArray(hourly?.rain) ? hourly.rain : hourly?.precipitation;
    if (!Array.isArray(times) || !Array.isArray(rainSeries) || !appDate || times.length === 0) {
        return null;
    }

    const padHour = String(Math.max(0, Math.min(23, sprayHour))).padStart(2, '0');
    const targetPrefix = `${appDate}T${padHour}`;
    let startIdx = times.findIndex(t => typeof t === 'string' && t.startsWith(targetPrefix));
    if (startIdx === -1) {
        startIdx = times.findIndex(t => typeof t === 'string' && t >= `${appDate}T00:00`);
    }
    if (startIdx === -1) return null;

    const round1 = (v) => Math.round(v * 10) / 10;
    const windowVal = (offset) => {
        const idx = startIdx + offset;
        if (idx < 0 || idx >= rainSeries.length) return 0;
        const v = Number(rainSeries[idx]);
        return isNaN(v) || v < 0 ? 0 : v;
    };

    let rainInFirst6hMm = 0;
    let rainInFirst12hMm = 0;
    let rainInFirst24hMm = 0;
    let peakHourlyRainMm = 0;
    let peakOffset = -1;

    const maxHours = Math.min(24, rainSeries.length - startIdx);
    for (let h = 0; h < maxHours; h++) {
        const mm = windowVal(h);
        if (h < 6) rainInFirst6hMm += mm;
        if (h < 12) rainInFirst12hMm += mm;
        rainInFirst24hMm += mm;
        if (mm > peakHourlyRainMm) {
            peakHourlyRainMm = mm;
            peakOffset = h;
        }
    }

    rainInFirst6hMm = round1(rainInFirst6hMm);
    rainInFirst12hMm = round1(rainInFirst12hMm);
    rainInFirst24hMm = round1(rainInFirst24hMm);
    peakHourlyRainMm = round1(peakHourlyRainMm);

    const peakRainTime = peakOffset >= 0 ? times[startIdx + peakOffset] : null;
    const hoursAfterSprayToPeak = peakOffset >= 0 ? peakOffset : null;

    let rainfastnessRisk = 'NONE';
    if (rainInFirst6hMm >= 2.0 || (peakOffset >= 0 && peakOffset < 12 && peakHourlyRainMm >= 2.0) || rainInFirst12hMm >= 5.0) {
        rainfastnessRisk = 'HIGH';
    } else if (rainInFirst6hMm >= 0.5 || rainInFirst12hMm >= 1.5 || rainInFirst24hMm >= 5.0) {
        rainfastnessRisk = 'MODERATE';
    }

    let washoffWarning = null;
    const timingLabel = peakRainTime ? peakRainTime.replace('T', ' ') : `${appDate}`;
    const offsetLabel = hoursAfterSprayToPeak != null ? `~${hoursAfterSprayToPeak}h post-spray` : 'post-spray';

    if (rainfastnessRisk === 'HIGH') {
        washoffWarning = `⚠️ HIGH RAINFASTNESS WASHOFF RISK: ${peakHourlyRainMm}mm/hr peak (${rainInFirst12hMm}mm within 12h, ${rainInFirst24hMm}mm within 24h) fell ${offsetLabel} (${timingLabel}). Contact herbicide foliar uptake may be severely reduced — do not misattribute rain washoff to formulation failure.`;
    } else if (rainfastnessRisk === 'MODERATE') {
        washoffWarning = `⚠️ MODERATE POST-SPRAY RAINFALL: ${rainInFirst12hMm}mm within 12h (${rainInFirst24hMm}mm within 24h, peak ${peakHourlyRainMm}mm/hr ${offsetLabel} at ${timingLabel}). Possible partial foliar dilution depending on rainfastness window.`;
    }

    return {
        rainfastnessRisk,
        rainInFirst6hMm,
        rainInFirst12hMm,
        rainInFirst24hMm,
        peakHourlyRainMm,
        peakRainTime,
        hoursAfterSprayToPeak,
        washoffWarning
    };
}

/**
 * Builds a day-by-day rainfall timeline from application date to observation date
 * and classifies whether weed regrowth / persistence is likely rain-flush driven or dry-interval efficacy related.
 */
export function analyzeDailyRainPattern(daily, appDate, obsDate) {
    const times = daily?.time;
    if (!Array.isArray(times) || times.length === 0) return null;

    const rainArr = daily.rain_sum || daily.precipitation_sum || [];
    const tMeanArr = daily.temperature_2m_mean || [];
    const tMaxArr = daily.temperature_2m_max || [];
    const tMinArr = daily.temperature_2m_min || [];
    const round1 = (v) => (typeof v === 'number' && !isNaN(v) ? Math.round(v * 10) / 10 : null);

    const dailyRainTimeline = times.map((date, idx) => {
        const rawRain = Number(rainArr[idx]);
        const rainMm = !isNaN(rawRain) && rawRain >= 0 ? Math.round(rawRain * 10) / 10 : 0;
        return {
            date,
            daa: idx,
            rainMm,
            tMean: round1(tMeanArr[idx]),
            tMax: round1(tMaxArr[idx]),
            tMin: round1(tMinArr[idx])
        };
    });

    const totalRain = Math.round(dailyRainTimeline.reduce((s, d) => s + d.rainMm, 0) * 10) / 10;
    const recentSlice = dailyRainTimeline.slice(Math.max(0, dailyRainTimeline.length - 5));
    const recentRainMm = Math.round(recentSlice.reduce((s, d) => s + d.rainMm, 0) * 10) / 10;

    let peakRainDay = null;
    for (const entry of dailyRainTimeline) {
        if (entry.rainMm > 0 && (!peakRainDay || entry.rainMm > peakRainDay.rainMm)) {
            peakRainDay = { date: entry.date, daa: entry.daa, rainMm: entry.rainMm };
        }
    }

    let regrowthDriver = 'MODERATE_MOISTURE';
    let regrowthPatternNote = null;

    if (recentRainMm >= 15.0 || (peakRainDay && peakRainDay.rainMm >= 15.0 && peakRainDay.daa >= 2)) {
        regrowthDriver = 'RAIN_FLUSH';
        const peakInfo = peakRainDay ? `peak ${peakRainDay.rainMm}mm on DAA ${peakRainDay.daa} (${peakRainDay.date})` : `${recentRainMm}mm recently`;
        regrowthPatternNote = `🌧️ Rain-Driven Regrowth/Flush Signal: ${recentRainMm}mm rain in last 5 days (${peakInfo}). New weed emergence or regrowth after initial burndown is likely moisture-triggered rather than product failure.`;
    } else if (totalRain < 3.0 && dailyRainTimeline.length > 1) {
        regrowthDriver = 'DRY_INTERVAL';
        regrowthPatternNote = `☀️ Dry Interval (${totalRain}mm total rain across ${dailyRainTimeline.length}d): Low moisture flush — if weeds persist or regrow without early rain washoff, evaluate product efficacy, rate, or resistance.`;
    }

    return {
        dailyRainTimeline,
        recentRainMm,
        peakRainDay,
        regrowthDriver,
        regrowthPatternNote
    };
}

// In-memory cache for observation weather (key: lat_lon_obsDate_appDate)
const obsWeatherCache = new Map();

/**
 * Agronomic Observation Weather & Interval Tracker
 * Fetches ambient microclimate on observation day PLUS cumulative interval metrics since trial application.
 *
 * @param {number|string} lat - Latitude
 * @param {number|string} lon - Longitude
 * @param {string|Date} obsDateStr - Date/time of observation/photo
 * @param {string|Date} [appDateStr=null] - Date of trial creation / application (Day 0)
 * @param {Function} [getAppState=null] - App state getter
 * @returns {Promise<Object|null>} Weather snapshot + interval agronomic metrics
 */
export async function fetchObservationWeather(lat, lon, obsDateStr, appDateStr = null, getAppState = null, options = {}) {
    try {
        const latNum = parseFloat(lat);
        const lonNum = parseFloat(lon);
        if (isNaN(latNum) || isNaN(lonNum)) return null;

        // Normalize dates to YYYY-MM-DD
        const extractDateStr = (d) => {
            if (!d) return null;
            if (typeof d === 'string') {
                const m = d.match(/^\d{4}-\d{2}-\d{2}/);
                return m ? m[0] : null;
            }
            if (d instanceof Date && !isNaN(d.getTime())) {
                return d.toISOString().split('T')[0];
            }
            return null;
        };

        const todayStr = new Date().toISOString().split('T')[0];
        const obsDate = extractDateStr(obsDateStr) || todayStr;
        const appDate = extractDateStr(appDateStr);
        const { hour: sprayHour } = extractSprayHour(appDateStr);

        const targetCategory = options?.category || null;
        const isHerbicideCategory = !targetCategory || targetCategory === 'herbicide';
        const cacheKey = `${latNum.toFixed(4)}_${lonNum.toFixed(4)}_${obsDate}_${appDate || 'none'}_${sprayHour}_${isHerbicideCategory ? 'herb' : targetCategory}`;
        if (obsWeatherCache.has(cacheKey)) {
            return obsWeatherCache.get(cacheKey);
        }

        // 1. Fetch ambient observation day weather
        const [ambientWeather, soilData] = await Promise.all([
            fetchWeather(latNum, lonNum, obsDate, getAppState).catch(() => null),
            fetchSoilData(latNum, lonNum, obsDate).catch(() => null)
        ]);

        if (typeof navigator !== 'undefined' && navigator.onLine === false && !ambientWeather && !soilData) {
            console.info('[Weather] Device offline and no cached observation weather for', latNum, lonNum, obsDate);
            return null;
        }

        let cumulativeRainSinceApp = null;
        let rainEventsCount = 0;
        let meanTempSinceApp = null;
        let maxTempSinceApp = null;
        let minTempSinceApp = null;
        let gddSinceApp = null;
        let intervalSummary = null;
        let postSprayRainfastness = null;
        let dailyRainPattern = null;

        // 2. Fetch interval weather if application date is valid and <= obsDate
        if (appDate && appDate <= obsDate) {
            try {
                const isArchive = obsDate < todayStr;
                const intervalUrl = isArchive
                    ? `https://archive-api.open-meteo.com/v1/archive?latitude=${latNum}&longitude=${lonNum}&start_date=${appDate}&end_date=${obsDate}&daily=temperature_2m_max,temperature_2m_min,temperature_2m_mean,rain_sum&hourly=rain,precipitation&timezone=auto`
                    : `https://api.open-meteo.com/v1/forecast?latitude=${latNum}&longitude=${lonNum}&daily=temperature_2m_max,temperature_2m_min,temperature_2m_mean,rain_sum&hourly=rain,precipitation&start_date=${appDate}&end_date=${obsDate}&timezone=auto`;

                const intervalRes = await fetchWithRetry(intervalUrl, {}, 2, 800);
                if (intervalRes && intervalRes.ok) {
                    const intData = await intervalRes.json();
                    if (intData.daily && Array.isArray(intData.daily.time)) {
                        const rainArr = intData.daily.rain_sum || intData.daily.precipitation_sum || [];
                        const tMeanArr = intData.daily.temperature_2m_mean || [];
                        const tMaxArr = intData.daily.temperature_2m_max || [];
                        const tMinArr = intData.daily.temperature_2m_min || [];

                        const totalRain = rainArr.reduce((acc, r) => acc + (typeof r === 'number' && !isNaN(r) ? r : 0), 0);
                        cumulativeRainSinceApp = Math.round(totalRain * 10) / 10;
                        rainEventsCount = rainArr.filter(r => typeof r === 'number' && r >= 1.0).length;

                        const validMeans = tMeanArr.filter(t => typeof t === 'number' && !isNaN(t));
                        if (validMeans.length > 0) {
                            meanTempSinceApp = Math.round((validMeans.reduce((a, b) => a + b, 0) / validMeans.length) * 10) / 10;
                        }

                        const validMax = tMaxArr.filter(t => typeof t === 'number' && !isNaN(t));
                        if (validMax.length > 0) maxTempSinceApp = Math.max(...validMax);

                        const validMin = tMinArr.filter(t => typeof t === 'number' && !isNaN(t));
                        if (validMin.length > 0) minTempSinceApp = Math.min(...validMin);

                        // Compute Growing Degree Days (Base 10°C standard for agricultural weed/crop metabolism)
                        let gddSum = 0;
                        const baseTemp = 10;
                        for (let i = 0; i < intData.daily.time.length; i++) {
                            const max = tMaxArr[i];
                            const min = tMinArr[i];
                            if (typeof max === 'number' && typeof min === 'number') {
                                const dayMean = (max + min) / 2;
                                if (dayMean > baseTemp) {
                                    gddSum += (dayMean - baseTemp);
                                }
                            }
                        }
                        gddSinceApp = Math.round(gddSum);
                        const intervalDays = Math.max(1, intData.daily.time.length);
                        if (gddSinceApp > 25 * intervalDays) {
                            console.warn(`[Observation Weather] Unrealistically high GDD (${gddSinceApp} over ${intervalDays} day(s) for ${appDate} -> ${obsDate}). Verify base temperature (10°C) and daily temperature data.`);
                        }

                        intervalSummary = `${cumulativeRainSinceApp}mm rain (${rainEventsCount} rain events) · Mean ${meanTempSinceApp ?? '—'}°C · ${gddSinceApp} GDD (base 10°C) since spray`;
                        if (isHerbicideCategory) {
                            dailyRainPattern = analyzeDailyRainPattern(intData.daily, appDate, obsDate);
                        }
                    }
                    if (isHerbicideCategory && intData?.hourly) {
                        postSprayRainfastness = analyzePostSprayRainfastness(intData.hourly, appDate, sprayHour);
                        if (postSprayRainfastness && (postSprayRainfastness.rainfastnessRisk === 'HIGH' || postSprayRainfastness.rainfastnessRisk === 'MODERATE')) {
                            const washoffTag = `⚠️ ${postSprayRainfastness.rainfastnessRisk} washoff risk (${postSprayRainfastness.peakHourlyRainMm}mm/hr @ ${postSprayRainfastness.hoursAfterSprayToPeak ?? '?'}h post-spray)`;
                            intervalSummary = intervalSummary ? `${intervalSummary} · ${washoffTag}` : washoffTag;
                        }
                    }
                }
            } catch (intErr) {
                console.warn('[Observation Weather] Interval weather query failed:', intErr.message);
            }
        }

        // 3. Synthesize agronomic weather impact
        const currentTemp = ambientWeather?.temp !== undefined ? ambientWeather.temp : null;
        const currentHumidity = ambientWeather?.humidity !== undefined ? ambientWeather.humidity : null;
        const currentWind = ambientWeather?.wind !== undefined ? ambientWeather.wind : null;
        const currentRain = ambientWeather?.rain !== undefined ? ambientWeather.rain : 0;

        let agronomicImpact = '';
        if (cumulativeRainSinceApp !== null) {
            if (cumulativeRainSinceApp >= 15) {
                agronomicImpact = `High soil moisture activation (${cumulativeRainSinceApp}mm rain since spray); favorable for residual barrier formation and active weed uptake.`;
            } else if (cumulativeRainSinceApp < 3 && appDate && appDate !== obsDate) {
                agronomicImpact = `Dry soil interval (<3mm rain); pre-emergence residual activation may be moisture-limited.`;
            } else {
                agronomicImpact = `Moderate precipitation (${cumulativeRainSinceApp}mm); stable canopy conditions.`;
            }
        }
        if (currentTemp !== null) {
            if (currentTemp > 32) {
                agronomicImpact += (agronomicImpact ? ' ' : '') + `High heat on observation day (${currentTemp}°C) accelerates visual foliar desiccation.`;
            } else if (currentTemp < 14) {
                agronomicImpact += (agronomicImpact ? ' ' : '') + `Cool ambient temperatures (${currentTemp}°C) slow vascular transport and visual symptom onset.`;
            } else if (currentHumidity !== null && currentHumidity >= 55) {
                agronomicImpact += (agronomicImpact ? ' ' : '') + `Optimal temperature & humidity (${currentTemp}°C, ${currentHumidity}% RH) for active plant metabolism.`;
            }
        }

        if (postSprayRainfastness?.washoffWarning) {
            agronomicImpact = postSprayRainfastness.washoffWarning + (agronomicImpact ? ' ' + agronomicImpact : '');
        }

        const result = {
            temp: currentTemp !== null ? Math.round(currentTemp * 10) / 10 : null,
            humidity: currentHumidity !== null ? Math.round(currentHumidity) : null,
            wind: currentWind !== null ? Math.round(currentWind * 10) / 10 : null,
            rain: currentRain !== null ? Math.round(currentRain * 10) / 10 : 0,
            dewPoint: ambientWeather?.dewPoint ?? null,
            soilTemp: soilData?.soilTemp ?? null,
            soilMoisture: soilData?.soilMoisture ?? null,
            cumulativeRainSinceApp,
            rainEventsCount,
            meanTempSinceApp,
            maxTempSinceApp,
            minTempSinceApp,
            gddSinceApp,
            intervalSummary,
            rainfastnessRisk: postSprayRainfastness?.rainfastnessRisk ?? null,
            rainInFirst6hMm: postSprayRainfastness?.rainInFirst6hMm ?? null,
            rainInFirst12hMm: postSprayRainfastness?.rainInFirst12hMm ?? null,
            rainInFirst24hMm: postSprayRainfastness?.rainInFirst24hMm ?? null,
            peakHourlyRainMm: postSprayRainfastness?.peakHourlyRainMm ?? null,
            peakRainTime: postSprayRainfastness?.peakRainTime ?? null,
            hoursAfterSprayToPeak: postSprayRainfastness?.hoursAfterSprayToPeak ?? null,
            washoffWarning: postSprayRainfastness?.washoffWarning ?? null,
            dailyRainTimeline: dailyRainPattern?.dailyRainTimeline ?? null,
            recentRainMm: dailyRainPattern?.recentRainMm ?? null,
            peakRainDay: dailyRainPattern?.peakRainDay ?? null,
            regrowthDriver: dailyRainPattern?.regrowthDriver ?? null,
            regrowthPatternNote: dailyRainPattern?.regrowthPatternNote ?? null,
            agronomicImpact: agronomicImpact.trim() || null,
            condition: currentRain > 0 ? 'Precipitation' : (currentHumidity > 75 ? 'High Humidity' : (currentTemp > 30 ? 'Warm & Dry' : 'Moderate')),
            provider: ambientWeather?.provider || 'Open-Meteo',
            weatherFetchedForDate: obsDate,
            obsDate,
            appDate
        };

        obsWeatherCache.set(cacheKey, result);
        return result;
    } catch (err) {
        console.error('fetchObservationWeather failed:', err);
        return null;
    }
}

/**
 * Invalidate in-memory observation weather cache
 */
export function clearWeatherCache() {
    obsWeatherCache.clear();
}