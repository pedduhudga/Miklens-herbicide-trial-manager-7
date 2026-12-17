/**
 * Cloud Backup Service
 * Handles backup/restore to Google Drive and Dropbox
 */

import { safeJsonParse } from '../utils/helpers.js';
import { apiCall } from './db.js';
import { toastService } from './toastService.js';
import safeStorage from '../utils/safeStorage.js';
import { logger } from '../utils/logger.js';
import { fetchWithTimeout } from '../utils/fetchWithTimeout.js';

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
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';

let _gisLoadPromise = null;
let _gisClientId = null;
let _tokenClient = null;
let _accessToken = null;
let _tokenExpiresAt = 0;
let _pendingAuthResolve = null;
let _pendingAuthReject = null;

// Dropbox API constants  
const DROPBOX_APP_KEY = 'YOUR_DROPBOX_APP_KEY'; // Replace with actual app key

function settlePendingAuth(err, result) {
  const resolve = _pendingAuthResolve;
  const reject = _pendingAuthReject;
  _pendingAuthResolve = null;
  _pendingAuthReject = null;
  if (err) {
    if (reject) reject(err);
  } else if (resolve) {
    resolve(result);
  }
}

function loadGisScript() {
  if (typeof window !== 'undefined' && window.google?.accounts?.oauth2) {
    return Promise.resolve(window.google.accounts.oauth2);
  }
  if (_gisLoadPromise) return _gisLoadPromise;

  _gisLoadPromise = new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      _gisLoadPromise = null;
      reject(new Error('Google Identity Services requires a browser environment'));
      return;
    }

    const existing = document.querySelector(`script[src="${GIS_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => {
        if (window.google?.accounts?.oauth2) resolve(window.google.accounts.oauth2);
        else {
          _gisLoadPromise = null;
          reject(new Error('Google Identity Services failed to initialize'));
        }
      }, { once: true });
      existing.addEventListener('error', () => {
        _gisLoadPromise = null;
        reject(new Error('Failed to load Google Identity Services script'));
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.google?.accounts?.oauth2) {
        resolve(window.google.accounts.oauth2);
      } else {
        _gisLoadPromise = null;
        reject(new Error('Google Identity Services loaded without oauth2 API'));
      }
    };
    script.onerror = () => {
      _gisLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services script'));
    };
    document.head.appendChild(script);
  });

  return _gisLoadPromise;
}

/**
 * Initialize Google Drive API via Google Identity Services (GIS)
 */
export async function initGoogleDrive(clientId) {
  if (!clientId) {
    throw new Error('Google OAuth Client ID is required');
  }
  const oauth2 = await loadGisScript();
  if (!_tokenClient || _gisClientId !== clientId) {
    _gisClientId = clientId;
    _tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_API_SCOPE,
      callback: (resp) => {
        if (!resp || resp.error || !resp.access_token) {
          const msg = resp?.error_description || resp?.error || 'Google sign-in failed';
          settlePendingAuth(new Error(msg));
          return;
        }
        const expiresInSec = Number(resp.expires_in) || 3600;
        _accessToken = resp.access_token;
        // Refresh 60s early to avoid boundary failures mid-upload
        _tokenExpiresAt = Date.now() + Math.max(0, expiresInSec - 60) * 1000;
        settlePendingAuth(null, {
          accessToken: _accessToken,
          expiresIn: expiresInSec,
          scope: resp.scope || GOOGLE_API_SCOPE,
        });
      },
      error_callback: (err) => {
        const msg = err?.message || err?.type || 'Google sign-in popup closed or blocked';
        settlePendingAuth(new Error(msg));
      },
    });
  }
  return _tokenClient;
}

/**
 * Sign in to Google via GIS token popup
 */
export async function signInGoogle() {
  if (!_tokenClient) {
    throw new Error('Google API not initialized');
  }
  if (_pendingAuthReject) {
    settlePendingAuth(new Error('Superseded by a newer Google sign-in request'));
  }

  return new Promise((resolve, reject) => {
    _pendingAuthResolve = resolve;
    _pendingAuthReject = reject;
    try {
      _tokenClient.requestAccessToken({ prompt: _accessToken ? '' : 'consent' });
    } catch (err) {
      settlePendingAuth(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

/**
 * Sign out from Google and revoke GIS access token
 */
export async function signOutGoogle() {
  const tokenToRevoke = _accessToken;
  _accessToken = null;
  _tokenExpiresAt = 0;

  if (tokenToRevoke && typeof window !== 'undefined' && window.google?.accounts?.oauth2?.revoke) {
    await new Promise((resolve) => {
      try {
        window.google.accounts.oauth2.revoke(tokenToRevoke, () => resolve());
      } catch {
        /* intentional: best-effort OAuth token revocation */
        resolve();
      }
    });
  }
}

/**
 * Check if signed in to Google with a non-expired access token
 */
export function isSignedInGoogle() {
  return Boolean(_accessToken && Date.now() < _tokenExpiresAt);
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
  
  const response = await fetchWithTimeout('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${_accessToken}`
    },
    body: form
  }, 120000);
  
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

  const params = new URLSearchParams({
    q: "appProperties has { key='backupType' and value='herbicide_trial_manager' }",
    orderBy: 'createdTime desc',
    fields: 'files(id, name, createdTime, size, appProperties)',
  });
  const response = await fetchWithTimeout(`${DRIVE_FILES_API}?${params.toString()}`, {
    headers: {
      'Authorization': `Bearer ${_accessToken}`,
    },
  }, 15000);
  if (!response.ok) {
    throw new Error(`List backups failed: ${response.statusText}`);
  }
  const result = await response.json();
  return result.files || [];
}

/**
 * Download backup from Google Drive
 */
export async function downloadFromGoogleDrive(fileId) {
  if (!isSignedInGoogle()) {
    throw new Error('Not signed in to Google Drive');
  }

  const response = await fetchWithTimeout(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`, {
    headers: {
      'Authorization': `Bearer ${_accessToken}`,
    },
  }, 30000);
  if (!response.ok) {
    throw new Error(`Download failed: ${response.statusText}`);
  }
  return await response.json();
}

/**
 * Delete backup from Google Drive
 */
export async function deleteFromGoogleDrive(fileId) {
  if (!isSignedInGoogle()) {
    throw new Error('Not signed in to Google Drive');
  }

  const response = await fetchWithTimeout(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${_accessToken}`,
    },
  }, 15000);
  if (!response.ok) {
    throw new Error(`Delete failed: ${response.statusText}`);
  }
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
    safeStorage.setItem('dropbox_token', accessToken.access_token);
    return accessToken.access_token;
  }
  
  return null;
}

/**
 * Get stored Dropbox token
 */
export function getDropboxToken() {
  return safeStorage.getItem('dropbox_token');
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
  safeStorage.removeItem('dropbox_token');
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
      } catch {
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
  const enabledRaw = safeStorage.getItem(AUTO_BACKUP_STORAGE_KEYS.enabled);
  const enabled = enabledRaw !== 'false';
  const lastTsRaw = safeStorage.getItem(AUTO_BACKUP_STORAGE_KEYS.lastTs);
  const lastTs = lastTsRaw ? Number(lastTsRaw) : null;
  const lastInfo = safeStorage.getJson(AUTO_BACKUP_STORAGE_KEYS.lastInfo, null);
  const history = safeStorage.getJson(AUTO_BACKUP_STORAGE_KEYS.history, []);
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
  safeStorage.setItem(AUTO_BACKUP_STORAGE_KEYS.enabled, enabled ? 'true' : 'false');
}

function recordBackupHistory(entry) {
  try {
    safeStorage.setItem(AUTO_BACKUP_STORAGE_KEYS.lastTs, String(entry.timestamp));
    safeStorage.setJson(AUTO_BACKUP_STORAGE_KEYS.lastInfo, entry);
    const prev = safeStorage.getJson(AUTO_BACKUP_STORAGE_KEYS.history, []);
    const next = [entry, ...(Array.isArray(prev) ? prev : [])].slice(0, 10);
    safeStorage.setJson(AUTO_BACKUP_STORAGE_KEYS.history, next);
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
      folderPath: [AUTO_BACKUP_FOLDER_NAME],
      _timeoutMs: 120000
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
  if (!force) {
    const lockTs = Number(safeStorage.getItem(AUTO_BACKUP_STORAGE_KEYS.lockTs) || 0);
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
    if (!status.lastTs || status.lastTs < effectiveLastTs) {
      safeStorage.setItem(AUTO_BACKUP_STORAGE_KEYS.lastTs, String(effectiveLastTs));
    }
    return { triggered: false, reason: 'not_due', nextDueTs: effectiveLastTs + AUTO_BACKUP_INTERVAL_MS };
  }

  autoBackupInProgress = true;
  safeStorage.setItem(AUTO_BACKUP_STORAGE_KEYS.lockTs, String(now));
  try {
    const data = prepareBackupData(state, BACKUP_TYPES.FULL);
    const filename = generateBackupFilename(BACKUP_TYPES.FULL, { auto: !force });
    const entry = await backupToConfiguredDrive(data, filename, getAppState);

    // Sync timestamp to cloud settings (Admin) so other browsers/devices don't duplicate today's backup
    const role = state?.auth?.user?.Role || state?.auth?.Role || '';
    if (role === 'Admin' && state?.settings) {
      apiCall('saveSettings', {
        settings: { ...state.settings, lastAutoDriveBackupTs: entry.timestamp }
      }, false, getAppState).catch((err) => logger.warn('[CloudBackup] Failed to sync backup timestamp to settings:', err?.message || err));
    }

    if (typeof window !== 'undefined') {
      toastService.show({
          msg: `☁️ Auto-backup saved to Google Drive (${AUTO_BACKUP_FOLDER_NAME}/${entry.filename})`,
          type: 'success'
        });
    }
    return { triggered: true, ...entry };
  } catch (err) {
    console.warn('[AutoDriveBackup] Failed:', err?.message || err);
    return { triggered: false, reason: 'error', error: err?.message || String(err) };
  } finally {
    autoBackupInProgress = false;
    safeStorage.removeItem(AUTO_BACKUP_STORAGE_KEYS.lockTs);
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
