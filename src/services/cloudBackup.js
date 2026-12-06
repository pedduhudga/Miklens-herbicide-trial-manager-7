/**
 * Cloud Backup Service
 * Handles backup/restore to Google Drive and Dropbox
 */

import { safeJsonParse } from '../utils/helpers.js';
import { apiCall } from './db.js';

export const AUTO_BACKUP_INTERVAL_DAYS = 5;
export const AUTO_BACKUP_INTERVAL_MS = AUTO_BACKUP_INTERVAL_DAYS * 24 * 60 * 60 * 1000;
export const AUTO_BACKUP_FOLDER_NAME = 'Miklens_App_Backups';
export const AUTO_BACKUP_STORAGE_KEYS = {
  lastTs: 'miklens_auto_drive_backup_last_ts',
  lastInfo: 'miklens_auto_drive_backup_last_info',
  history: 'miklens_auto_drive_backup_history',
  enabled: 'miklens_auto_drive_backup_enabled',
  lockTs: 'miklens_auto_drive_backup_lock_ts'
};

let autoBackupInProgress = false;

// Backup providers
export const BACKUP_PROVIDERS = {
  GOOGLE_DRIVE: 'google_drive',
  DROPBOX: 'dropbox',
  LOCAL_FILE: 'local_file'
};

// Backup types
export const BACKUP_TYPES = {
  FULL: 'full',           // Everything
  TRIALS: 'trials',       // Trials + observations
  PROJECTS: 'projects',   // Projects + blocks
  SETTINGS: 'settings'    // App settings only
};

// Google Drive API constants
const GOOGLE_API_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GOOGLE_DISCOVERY_DOCS = ['https://www.googleapis.com/discovery/v1/apis/drive/v3/rest'];

// Dropbox API constants  
const DROPBOX_APP_KEY = 'YOUR_DROPBOX_APP_KEY'; // Replace with actual app key

/**
 * Initialize Google Drive API
 */
export async function initGoogleDrive(clientId) {
  return new Promise((resolve, reject) => {
    if (!window.gapi) {
      reject(new Error('Google API not loaded'));
      return;
    }
    
    window.gapi.load('client:auth2', async () => {
      try {
        await window.gapi.client.init({
          clientId,
          scope: GOOGLE_API_SCOPE,
          discoveryDocs: GOOGLE_DISCOVERY_DOCS
        });
        resolve(window.gapi);
      } catch (err) {
        reject(err);
      }
    });
  });
}

/**
 * Sign in to Google
 */
export async function signInGoogle() {
  if (!window.gapi?.auth2) {
    throw new Error('Google API not initialized');
  }
  
  const auth2 = window.gapi.auth2.getAuthInstance();
  await auth2.signIn();
  return auth2.currentUser.get().getBasicProfile();
}

/**
 * Sign out from Google
 */
export async function signOutGoogle() {
  if (!window.gapi?.auth2) return;
  
  const auth2 = window.gapi.auth2.getAuthInstance();
  await auth2.signOut();
}

/**
 * Check if signed in to Google
 */
export function isSignedInGoogle() {
  if (!window.gapi?.auth2) return false;
  return window.gapi.auth2.getAuthInstance().isSignedIn.get();
}

/**
 * Create backup file and upload to Google Drive
 */
export async function backupToGoogleDrive(data, filename) {
  if (!isSignedInGoogle()) {
    throw new Error('Not signed in to Google Drive');
  }
  
  const content = JSON.stringify(data, null, 2);
  const blob = new Blob([content], { type: 'application/json' });
  
  // Create metadata
  const metadata = {
    name: filename,
    mimeType: 'application/json',
    appProperties: {
      backupType: 'herbicide_trial_manager',
      createdAt: new Date().toISOString()
    }
  };
  
  // Create multipart request
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', blob);
  
  const accessToken = window.gapi.auth2.getAuthInstance().currentUser.get().getAuthResponse().access_token;
  
  const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`
    },
    body: form
  });
  
  if (!response.ok) {
    throw new Error(`Upload failed: ${response.statusText}`);
  }
  
  return await response.json();
}

/**
 * List backups from Google Drive
 */
export async function listGoogleDriveBackups() {
  if (!isSignedInGoogle()) {
    throw new Error('Not signed in to Google Drive');
  }
  
  const response = await window.gapi.client.drive.files.list({
    q: "appProperties has { key='backupType' and value='herbicide_trial_manager' }",
    orderBy: 'createdTime desc',
    fields: 'files(id, name, createdTime, size, appProperties)'
  });
  
  return response.result.files || [];
}

/**
 * Download backup from Google Drive
 */
export async function downloadFromGoogleDrive(fileId) {
  if (!isSignedInGoogle()) {
    throw new Error('Not signed in to Google Drive');
  }
  
  const response = await window.gapi.client.drive.files.get({
    fileId,
    alt: 'media'
  });
  
  return response.result;
}

/**
 * Delete backup from Google Drive
 */
export async function deleteFromGoogleDrive(fileId) {
  if (!isSignedInGoogle()) {
    throw new Error('Not signed in to Google Drive');
  }
  
  await window.gapi.client.drive.files.delete({ fileId });
}

/**
 * Initialize Dropbox
 */
export function initDropbox() {
  if (!window.Dropbox) {
    throw new Error('Dropbox SDK not loaded');
  }
  
  return new window.Dropbox.Dropbox({ clientId: DROPBOX_APP_KEY });
}

/**
 * Get Dropbox auth URL
 */
export function getDropboxAuthUrl(redirectUri) {
  const dbx = initDropbox();
  return dbx.auth.getAuthenticationUrl(redirectUri);
}

/**
 * Set Dropbox access token from URL hash
 */
export function setDropboxTokenFromUrl() {
  const dbx = initDropbox();
  const accessToken = dbx.auth.parseQueryString(window.location.hash);
  
  if (accessToken.access_token) {
    localStorage.setItem('dropbox_token', accessToken.access_token);
    return accessToken.access_token;
  }
  
  return null;
}

/**
 * Get stored Dropbox token
 */
export function getDropboxToken() {
  return localStorage.getItem('dropbox_token');
}

/**
 * Check if Dropbox is authenticated
 */
export function isDropboxAuthenticated() {
  return !!getDropboxToken();
}

/**
 * Sign out from Dropbox
 */
export function signOutDropbox() {
  localStorage.removeItem('dropbox_token');
}

/**
 * Backup to Dropbox
 */
export async function backupToDropbox(data, filename) {
  const token = getDropboxToken();
  if (!token) {
    throw new Error('Not authenticated with Dropbox');
  }
  
  const dbx = new window.Dropbox.Dropbox({ accessToken: token });
  const content = JSON.stringify(data, null, 2);
  
  const response = await dbx.filesUpload({
    path: `/HerbicideTrialManager/${filename}`,
    contents: content,
    mode: { '.tag': 'overwrite' },
    autorename: true
  });
  
  return response.result;
}

/**
 * List backups from Dropbox
 */
export async function listDropboxBackups() {
  const token = getDropboxToken();
  if (!token) {
    throw new Error('Not authenticated with Dropbox');
  }
  
  const dbx = new window.Dropbox.Dropbox({ accessToken: token });
  
  try {
    const response = await dbx.filesListFolder({
      path: '/HerbicideTrialManager',
      recursive: false
    });
    
    return response.result.entries.filter(entry => entry['.tag'] === 'file');
  } catch (err) {
    if (err.error?.error?.path?.['.tag'] === 'not_found') {
      // Folder doesn't exist yet
      return [];
    }
    throw err;
  }
}

/**
 * Download backup from Dropbox
 */
export async function downloadFromDropbox(path) {
  const token = getDropboxToken();
  if (!token) {
    throw new Error('Not authenticated with Dropbox');
  }
  
  const dbx = new window.Dropbox.Dropbox({ accessToken: token });
  
  const response = await dbx.filesDownload({ path });
  const blob = response.result.fileBlob;
  
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        resolve(safeJsonParse(reader.result, {}));
      } catch (err) {
        reject(new Error('Invalid backup file'));
      }
    };
    reader.onerror = reject;
    reader.readAsText(blob);
  });
}

/**
 * Delete backup from Dropbox
 */
export async function deleteFromDropbox(path) {
  const token = getDropboxToken();
  if (!token) {
    throw new Error('Not authenticated with Dropbox');
  }
  
  const dbx = new window.Dropbox.Dropbox({ accessToken: token });
  await dbx.filesDeleteV2({ path });
}

/**
 * Prepare backup data from app state
 */
export function prepareBackupData(state, type = BACKUP_TYPES.FULL) {
  const timestamp = new Date().toISOString();
  const version = '1.0';
  
  let backupData = {
    _meta: {
      version,
      timestamp,
      type,
      app: 'Miklens Trial Manager'
    }
  };
  
  switch (type) {
    case BACKUP_TYPES.FULL:
      backupData = {
        ...backupData,
        trials: state.trials || [],
        projects: state.projects || [],
        formulations: state.formulations || [],
        ingredients: state.ingredients || [],
        blocks: state.blocks || [],
        organisations: state.organisations || [],
        sprayLogs: state.sprayLogs || [],
        settings: state.settings || {}
      };
      break;
      
    case BACKUP_TYPES.TRIALS:
      backupData = {
        ...backupData,
        trials: state.trials || [],
        blocks: state.blocks || []
      };
      break;
      
    case BACKUP_TYPES.PROJECTS:
      backupData = {
        ...backupData,
        projects: state.projects || [],
        blocks: state.blocks || []
      };
      break;
      
    case BACKUP_TYPES.SETTINGS:
      backupData = {
        ...backupData,
        settings: state.settings || {}
      };
      break;
  }
  
  return backupData;
}

/**
 * Generate backup filename
 */
export function generateBackupFilename(type = BACKUP_TYPES.FULL, { auto = false } = {}) {
  const date = new Date();
  const dateStr = date.toISOString().split('T')[0];
  const timeStr = date.toTimeString().slice(0, 5).replace(':', '-');
  const prefix = auto ? 'miklens-auto-backup' : 'miklens-backup';
  return `${prefix}-${type}-${dateStr}_${timeStr}.json`;
}

/**
 * Safely encodes a JSON object to UTF-8 Base64 string.
 */
function encodeJsonToBase64(data) {
  const jsonStr = JSON.stringify(data, null, 2);
  if (typeof TextEncoder !== 'undefined') {
    const bytes = new TextEncoder().encode(jsonStr);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }
  return btoa(unescape(encodeURIComponent(jsonStr)));
}

export function isConfiguredDriveAvailable(state) {
  const url = state?.settings?.scriptUrl;
  return Boolean(url && String(url).trim().startsWith('http'));
}

export function getAutoBackupStatus() {
  if (typeof localStorage === 'undefined') {
    return { enabled: true, lastTs: null, lastInfo: null, history: [], nextDueTs: null };
  }
  const enabledRaw = localStorage.getItem(AUTO_BACKUP_STORAGE_KEYS.enabled);
  const enabled = enabledRaw !== 'false';
  const lastTsRaw = localStorage.getItem(AUTO_BACKUP_STORAGE_KEYS.lastTs);
  const lastTs = lastTsRaw ? Number(lastTsRaw) : null;
  const lastInfo = safeJsonParse(localStorage.getItem(AUTO_BACKUP_STORAGE_KEYS.lastInfo), null);
  const history = safeJsonParse(localStorage.getItem(AUTO_BACKUP_STORAGE_KEYS.history), []);
  const nextDueTs = lastTs ? lastTs + AUTO_BACKUP_INTERVAL_MS : null;
  return {
    enabled,
    lastTs: Number.isFinite(lastTs) ? lastTs : null,
    lastInfo,
    history: Array.isArray(history) ? history : [],
    nextDueTs
  };
}

export function setAutoBackupEnabled(enabled) {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(AUTO_BACKUP_STORAGE_KEYS.enabled, enabled ? 'true' : 'false');
  }
}

function recordBackupHistory(entry) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(AUTO_BACKUP_STORAGE_KEYS.lastTs, String(entry.timestamp));
    localStorage.setItem(AUTO_BACKUP_STORAGE_KEYS.lastInfo, JSON.stringify(entry));
    const prev = safeJsonParse(localStorage.getItem(AUTO_BACKUP_STORAGE_KEYS.history), []);
    const next = [entry, ...(Array.isArray(prev) ? prev : [])].slice(0, 10);
    localStorage.setItem(AUTO_BACKUP_STORAGE_KEYS.history, JSON.stringify(next));
  } catch (e) {
    console.warn('[CloudBackup] Failed to persist backup history:', e.message);
  }
}

/**
 * Uploads complete backup JSON directly to the dedicated `Miklens_App_Backups` folder
 * inside the user's configured Google Drive folder via the Apps Script Web App URL.
 */
export async function backupToConfiguredDrive(data, filename, getAppState) {
  const state = typeof getAppState === 'function' ? getAppState() : null;
  if (!isConfiguredDriveAvailable(state)) {
    throw new Error('Google Apps Script Drive URL is not configured in Settings');
  }

  const base64Data = encodeJsonToBase64(data);
  const res = await apiCall(
    'uploadPhoto',
    {
      fileData: base64Data,
      fileName: filename,
      mimeType: 'application/json',
      folderPath: [AUTO_BACKUP_FOLDER_NAME]
    },
    false,
    getAppState
  );

  if (!res || res._errType || res.error || !res.id) {
    throw new Error(res?.message || res?.error || 'Google Drive upload via Apps Script failed');
  }

  const entry = {
    timestamp: Date.now(),
    dateIso: new Date().toISOString(),
    filename: res.name || filename,
    folderName: res.folderName || AUTO_BACKUP_FOLDER_NAME,
    fileId: res.id,
    url: res.url || `https://drive.google.com/file/d/${res.id}/view`,
    counts: {
      trials: data.trials?.length || 0,
      projects: data.projects?.length || 0,
      formulations: data.formulations?.length || 0
    }
  };
  recordBackupHistory(entry);
  return entry;
}

/**
 * Runs an automatic complete-app backup to Google Drive once every 5 days.
 */
export async function runAutoDriveBackupIfDue(getAppState, { force = false } = {}) {
  if (autoBackupInProgress) return { triggered: false, reason: 'in_progress' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { triggered: false, reason: 'offline' };
  }

  // Cross-tab lock (prevents two tabs / PWA + browser from triggering simultaneously)
  const now = Date.now();
  if (!force && typeof localStorage !== 'undefined') {
    const lockTs = Number(localStorage.getItem(AUTO_BACKUP_STORAGE_KEYS.lockTs) || 0);
    if (lockTs && (now - lockTs) < 2 * 60 * 1000) {
      return { triggered: false, reason: 'in_progress' };
    }
  }

  const status = getAutoBackupStatus();
  if (!force && !status.enabled) {
    return { triggered: false, reason: 'disabled' };
  }

  const state = typeof getAppState === 'function' ? getAppState() : null;
  if (!isConfiguredDriveAvailable(state)) {
    return { triggered: false, reason: 'not_configured' };
  }

  const hasData = (state?.trials?.length || 0) > 0 || (state?.projects?.length || 0) > 0 || (state?.formulations?.length || 0) > 0;
  if (!hasData) {
    return { triggered: false, reason: 'empty_state' };
  }

  // Check both localStorage AND synced cloud settings timestamp (prevents duplicate backups across Chrome/PWA/mobile)
  const cloudLastTs = Number(state?.settings?.lastAutoDriveBackupTs || 0);
  const effectiveLastTs = Math.max(status.lastTs || 0, Number.isFinite(cloudLastTs) ? cloudLastTs : 0);

  if (!force && effectiveLastTs && (now - effectiveLastTs) < AUTO_BACKUP_INTERVAL_MS) {
    if (typeof localStorage !== 'undefined' && (!status.lastTs || status.lastTs < effectiveLastTs)) {
      localStorage.setItem(AUTO_BACKUP_STORAGE_KEYS.lastTs, String(effectiveLastTs));
    }
    return { triggered: false, reason: 'not_due', nextDueTs: effectiveLastTs + AUTO_BACKUP_INTERVAL_MS };
  }

  autoBackupInProgress = true;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(AUTO_BACKUP_STORAGE_KEYS.lockTs, String(now));
  }
  try {
    const data = prepareBackupData(state, BACKUP_TYPES.FULL);
    const filename = generateBackupFilename(BACKUP_TYPES.FULL, { auto: !force });
    const entry = await backupToConfiguredDrive(data, filename, getAppState);

    // Sync timestamp to cloud settings (Admin) so other browsers/devices don't duplicate today's backup
    const role = state?.auth?.user?.Role || state?.auth?.Role || '';
    if (role === 'Admin' && state?.settings) {
      apiCall('saveSettings', {
        settings: { ...state.settings, lastAutoDriveBackupTs: entry.timestamp }
      }, false, getAppState).catch(() => {});
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('app:toast', {
        detail: {
          msg: `☁️ Auto-backup saved to Google Drive (${AUTO_BACKUP_FOLDER_NAME}/${entry.filename})`,
          type: 'success'
        }
      }));
    }
    return { triggered: true, ...entry };
  } catch (err) {
    console.warn('[AutoDriveBackup] Failed:', err?.message || err);
    return { triggered: false, reason: 'error', error: err?.message || String(err) };
  } finally {
    autoBackupInProgress = false;
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(AUTO_BACKUP_STORAGE_KEYS.lockTs);
    }
  }
}

/**
 * Download backup as local file
 */
export function downloadLocalBackup(data, filename) {
  const content = JSON.stringify(data, null, 2);
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Restore from backup data
 */
export function restoreFromBackup(backupData, currentState) {
  if (!backupData._meta) {
    throw new Error('Invalid backup file');
  }
  
  const restoredState = { ...currentState };
  
  // Merge data based on type
  if (backupData.trials) {
    restoredState.trials = mergeArrays(currentState.trials || [], backupData.trials, 'ID');
  }
  
  if (backupData.projects) {
    restoredState.projects = mergeArrays(currentState.projects || [], backupData.projects, 'ID');
  }
  
  if (backupData.formulations) {
    restoredState.formulations = mergeArrays(currentState.formulations || [], backupData.formulations, 'ID');
  }
  
  if (backupData.ingredients) {
    restoredState.ingredients = mergeArrays(currentState.ingredients || [], backupData.ingredients, 'ID');
  }
  
  if (backupData.blocks) {
    restoredState.blocks = mergeArrays(currentState.blocks || [], backupData.blocks, 'ID');
  }

  if (backupData.organisations) {
    restoredState.organisations = mergeArrays(currentState.organisations || [], backupData.organisations, 'ID');
  }

  if (backupData.sprayLogs) {
    restoredState.sprayLogs = mergeArrays(currentState.sprayLogs || [], backupData.sprayLogs, 'ID');
  }
  
  if (backupData.settings) {
    restoredState.settings = { ...currentState.settings, ...backupData.settings };
  }
  
  return restoredState;
}

/**
 * Merge arrays by ID, preferring newer LastModified
 */
function mergeArrays(current, backup, idField) {
  const merged = [...current];
  const idMap = new Map(merged.map(item => [item[idField], item]));
  
  backup.forEach(item => {
    const existing = idMap.get(item[idField]);
    
    if (!existing) {
      // New item from backup
      merged.push(item);
    } else {
      // Compare timestamps
      const existingTime = new Date(existing.LastModified || 0);
      const backupTime = new Date(item.LastModified || 0);
      
      if (backupTime > existingTime) {
        // Backup is newer, replace
        const index = merged.findIndex(i => i[idField] === item[idField]);
        merged[index] = item;
      }
    }
  });
  
  return merged;
}

/**
 * Auto-backup (can be called periodically)
 */
export async function autoBackup(state, provider, onProgress = null) {
  try {
    onProgress?.('Preparing backup...');
    
    const data = prepareBackupData(state, BACKUP_TYPES.FULL);
    const filename = generateBackupFilename(BACKUP_TYPES.FULL);
    
    onProgress?.('Uploading...');
    
    switch (provider) {
      case BACKUP_PROVIDERS.GOOGLE_DRIVE:
        if (!isSignedInGoogle()) {
          throw new Error('Not signed in to Google Drive');
        }
        return await backupToGoogleDrive(data, filename);
        
      case BACKUP_PROVIDERS.DROPBOX:
        if (!isDropboxAuthenticated()) {
          throw new Error('Not authenticated with Dropbox');
        }
        return await backupToDropbox(data, filename);
        
      case BACKUP_PROVIDERS.LOCAL_FILE:
        downloadLocalBackup(data, filename);
        return { local: true, filename };
        
      default:
        throw new Error('Unknown backup provider');
    }
  } catch (err) {
    onProgress?.(`Error: ${err.message}`);
    throw err;
  }
}

// Window exports
if (typeof window !== 'undefined') {
  window.cloudBackup = {
    BACKUP_PROVIDERS,
    BACKUP_TYPES,
    initGoogleDrive,
    signInGoogle,
    signOutGoogle,
    isSignedInGoogle,
    backupToGoogleDrive,
    listGoogleDriveBackups,
    downloadFromGoogleDrive,
    deleteFromGoogleDrive,
    initDropbox,
    getDropboxAuthUrl,
    setDropboxTokenFromUrl,
    isDropboxAuthenticated,
    signOutDropbox,
    backupToDropbox,
    listDropboxBackups,
    downloadFromDropbox,
    deleteFromDropbox,
    prepareBackupData,
    generateBackupFilename,
    downloadLocalBackup,
    restoreFromBackup,
    autoBackup
  };
}

export default {
  BACKUP_PROVIDERS,
  BACKUP_TYPES,
  initGoogleDrive,
  signInGoogle,
  signOutGoogle,
  isSignedInGoogle,
  backupToGoogleDrive,
  listGoogleDriveBackups,
  downloadFromGoogleDrive,
  deleteFromGoogleDrive,
  initDropbox,
    getDropboxAuthUrl,
  setDropboxTokenFromUrl,
  isDropboxAuthenticated,
  signOutDropbox,
  backupToDropbox,
  listDropboxBackups,
  downloadFromDropbox,
  deleteFromDropbox,
  prepareBackupData,
  generateBackupFilename,
  downloadLocalBackup,
  restoreFromBackup,
  autoBackup
};
