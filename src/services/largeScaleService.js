// src/services/largeScaleService.js
// Firestore operations for Large Scale Field Trials stored as a flat observations list inside Project documents

import {
  doc,
  getDoc,
  updateDoc,
  serverTimestamp
} from 'firebase/firestore';
import { getFirebaseDB, getCategoryCollection } from './firebase.js';

function cleanForFirestore(obj) {
  if (!obj || typeof obj !== "object") return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    out[k] = v;
  }
  return out;
}

async function getProjectDoc(projectId, category = 'herbicide') {
  const db = getFirebaseDB();
  const collectionName = getCategoryCollection(category, 'projects');
  const snap = await getDoc(doc(db, collectionName, projectId));
  if (!snap.exists()) throw new Error('Project not found');
  return snap.data();
}

async function updateProjectDoc(projectId, data, category = 'herbicide') {
  const db = getFirebaseDB();
  const collectionName = getCategoryCollection(category, 'projects');
  await updateDoc(doc(db, collectionName, projectId), {
    ...data,
    _updatedAt: serverTimestamp()
  });
}

// Add a single unified observation
export async function fbAddObservation(projectId, obsData, userId, category = 'herbicide') {
  const proj = await getProjectDoc(projectId, category);
  const observations = proj.observations || [];
  const obsId = obsData.ID || obsData.id || crypto.randomUUID();
  const record = cleanForFirestore({
    ...obsData,
    ID: obsId,
    id: obsId,
    CreatedBy: userId || '',
    _createdAt: new Date().toISOString()
  });
  
  // If editing, replace existing
  const idx = observations.findIndex(o => o.ID === obsId);
  if (idx !== -1) {
    observations[idx] = record;
  } else {
    observations.push(record);
  }
  
  await updateProjectDoc(projectId, { observations }, category);
  return record;
}

// Delete an observation
export async function fbDeleteObservation(projectId, obsId, category = 'herbicide') {
  const proj = await getProjectDoc(projectId, category);
  const observations = (proj.observations || []).filter(o => o.ID !== obsId);
  await updateProjectDoc(projectId, { observations }, category);
  return { success: true, ID: obsId };
}

// Bulk fetch compatibility layer (translates flat observations into structured map for map/charts)
export async function fbGetLargeScaleData(projectId, category = 'herbicide') {
  const proj = await getProjectDoc(projectId, category);
  const observations = proj.observations || [];

  // Compute sectors dynamically
  const sectorsMap = {};
  observations.forEach(o => {
    if (!o.SectorCode) return;
    sectorsMap[o.SectorCode] = {
      ID: o.SectorCode,
      Name: o.SectorName || o.SectorCode,
      Code: o.SectorCode,
      Dosage: o.Dosage,
      ApplicationTiming: o.ApplicationTiming
    };
  });
  const sectors = Object.values(sectorsMap);

  // Compute quadrants and visits maps dynamically
  const quadrantsMap = {};
  const visitsMap = {};
  
  observations.forEach(o => {
    const qId = `${o.SectorCode || 'SEC'}-${o.QuadrantCode || 'Q01'}`;
    
    if (!quadrantsMap[qId]) {
      quadrantsMap[qId] = {
        ID: qId,
        Code: o.QuadrantCode,
        sectorId: o.SectorCode,
        Lat: o.Lat,
        Lon: o.Lon,
        Replication: o.Replication,
        PlotNumber: o.PlotNumber,
        SoilPH: o.SoilPH,
        SoilClay: o.SoilClay,
        SoilSand: o.SoilSand,
        SoilOC: o.SoilOC,
        SoilTexture: o.SoilTexture,
        Notes: o.notes
      };
    }
    
    if (!visitsMap[qId]) {
      visitsMap[qId] = [];
    }
    
    visitsMap[qId].push({
      ID: o.ID,
      daa: Number(o.daa),
      date: o.date,
      weatherTemp: o.weatherTemp,
      weatherHumidity: o.weatherHumidity,
      weatherWind: o.weatherWind,
      weatherRain: o.weatherRain,
      cropPhytotoxicity: Number(o.cropPhytotoxicity || 0),
      weedObservations: o.weedObservations || [],
      photos: o.photos || [],
      weedGrowthStage: o.weedGrowthStage,
      overallWeedGrowthStage: o.overallWeedGrowthStage,
      yieldValue: o.yieldValue,
      conclusion: o.conclusion,
      notes: o.notes
    });
  });

  // Nest visits in quadrant objects for structured responses
  const quadrantsList = Object.values(quadrantsMap);
  const finalQuadrantsMap = {};
  
  sectors.forEach(sector => {
    const sectorQuads = quadrantsList.filter(q => q.sectorId === sector.ID);
    const quadsWithVisits = sectorQuads.map(quad => {
      const quadVisits = (visitsMap[quad.ID] || []).sort((a, b) => a.daa - b.daa);
      return { ...quad, visits: quadVisits };
    });
    finalQuadrantsMap[sector.ID] = quadsWithVisits;
  });

  return {
    sectors,
    quadrantsMap: finalQuadrantsMap,
    observations
  };
}

// Backward compatibility exports
export async function fbGetSectors(projectId, category = 'herbicide') {
  const data = await fbGetLargeScaleData(projectId, category);
  return data.sectors;
}
export async function fbAddSector() {
  return { success: true };
}
export async function fbDeleteSector() {
  return { success: true };
}
export async function fbGetQuadrants(projectId, sectorId, category = 'herbicide') {
  const data = await fbGetLargeScaleData(projectId, category);
  return data.quadrantsMap[sectorId] || [];
}
export async function fbAddQuadrant() {
  return { success: true };
}
export async function fbDeleteQuadrant() {
  return { success: true };
}
export async function fbGetVisits() {
  return [];
}
export async function fbAddVisit() {
  return { success: true };
}
export async function fbDeleteVisit() {
  return { success: true };
}
