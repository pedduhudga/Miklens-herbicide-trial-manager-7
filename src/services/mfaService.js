/**
 * MFA, New Device Verification, Trusted Devices, and Email OTP Service
 * Reads/writes /security/mfa_<uid> in Firestore and communicates with Apps Script for Email OTPs.
 */

import { doc, getDoc, getDocFromCache, setDoc, serverTimestamp } from 'firebase/firestore';
import { getFirebaseDB, getFirebaseAuth, isFirebaseReady } from './firebase.js';
import { isValidAppsScriptUrl, sanitizeJsonObject } from '../utils/security.js';
import safeStorage from '../utils/safeStorage.js';
import { logger } from '../utils/logger.js';
import { fetchWithTimeout } from '../utils/fetchWithTimeout.js';
import { sha256Hex, normalizeBackupCode, getOrCreateDeviceIdentity } from '../utils/totp.js';
import {
  generateClientChallenge,
  createPasskeyCredential,
  getPasskeyAssertion,
  verifyWebAuthnAssertionLocal,
} from '../utils/webauthn.js';

const TRUST_TTL_DAYS = 15;
const SS_MFA_PASS_KEY = 'miklens_trial_mfa_tab_verified';
const LS_BIOMETRIC_HINT_KEY = 'miklens_biometric_hint';
const LS_MFA_TRUST_CACHE_KEY = 'miklens_mfa_trust_cache_v1';
const FIRESTORE_MFA_TIMEOUT_MS = 4500;

function withTimeout(promise, ms, label = 'Operation') {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export function saveMfaTrustCache(uid, cfg) {
  if (!uid || !cfg) return;
  try {
    safeStorage.setJson(`${LS_MFA_TRUST_CACHE_KEY}_${uid}`, {
      uid,
      emailOtpEnabled: Boolean(cfg.emailOtpEnabled),
      totpEnabled: Boolean(cfg.totpEnabled),
      requireOtpEveryLogin: Boolean(cfg.requireOtpEveryLogin),
      trustedDevices: Array.isArray(cfg.trustedDevices) ? cfg.trustedDevices : [],
      cachedAt: Date.now(),
    });
  } catch { /* ignore */ }
}

export function getMfaTrustCache(uid) {
  if (!uid) return null;
  try {
    const raw = safeStorage.getJson(`${LS_MFA_TRUST_CACHE_KEY}_${uid}`, null);
    if (!raw || raw.uid !== uid) return null;
    // Cache valid for 15 days (matching TRUST_TTL_DAYS)
    if (Date.now() - Number(raw.cachedAt || 0) > TRUST_TTL_DAYS * 24 * 60 * 60 * 1000) return null;
    return { ...DEFAULT_MFA_CONFIG, ...raw, _fromLocalCache: true };
  } catch {
    return null;
  }
}

export function saveBiometricLoginHint({ uid, email }) {
  if (!uid || !email) return;
  safeStorage.setJson(LS_BIOMETRIC_HINT_KEY, { uid, email });
}

export function getBiometricLoginHint() {
  const raw = safeStorage.getJson(LS_BIOMETRIC_HINT_KEY, null);
  return raw && raw.uid && raw.email ? raw : null;
}

export function clearBiometricLoginHint() {
  safeStorage.removeItem(LS_BIOMETRIC_HINT_KEY);
}

export function clearMfaTabSession() {
  try { sessionStorage.removeItem(SS_MFA_PASS_KEY); } catch { /* ignore */ }
}

export function hasValidMfaTabSession(uid, deviceId) {
  try {
    const raw = JSON.parse(sessionStorage.getItem(SS_MFA_PASS_KEY) || 'null');
    if (!raw || raw.uid !== uid || raw.deviceId !== deviceId) return false;
    return Date.now() - raw.verifiedAt < 8 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

export function saveMfaTabSession(uid, deviceId) {
  try {
    sessionStorage.setItem(SS_MFA_PASS_KEY, JSON.stringify({ uid, deviceId, verifiedAt: Date.now() }));
  } catch { /* ignore */ }
}

export const DEFAULT_MFA_CONFIG = {
  totpEnabled: false,
  totpSecret: '',
  emailOtpEnabled: false,
  requireOtpEveryLogin: false,
  securityAlertEmail: '',
  trustedDevices: [],
  passkeys: [],
  backupCodeHashes: [],
  securityLogs: [],
};

function resolveUid(explicitUid) {
  try {
    if (isFirebaseReady()) {
      const liveUid = getFirebaseAuth().currentUser?.uid;
      if (liveUid) return liveUid;
    }
  } catch { /* ignore */ }
  return explicitUid || '';
}

function mfaDocRef(uid) {
  const db = getFirebaseDB();
  return doc(db, 'security', `mfa_${uid}`);
}

export async function fsGetMfaConfig(explicitUid = '') {
  if (!isFirebaseReady()) return { ...DEFAULT_MFA_CONFIG };
  const uid = resolveUid(explicitUid);
  if (!uid) return { ...DEFAULT_MFA_CONFIG };
  const ref = mfaDocRef(uid);

  // If offline on mobile PWA, read Firestore local cache or trusted-device cache immediately
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    try {
      const cachedSnap = await withTimeout(getDocFromCache(ref), 2000, 'MFA cache read');
      if (cachedSnap.exists()) {
        const merged = { ...DEFAULT_MFA_CONFIG, ...cachedSnap.data() };
        saveMfaTrustCache(uid, merged);
        return merged;
      }
    } catch { /* fall through to safeStorage cache */ }
    const local = getMfaTrustCache(uid);
    if (local) return local;
  }

  try {
    const snap = await withTimeout(getDoc(ref), FIRESTORE_MFA_TIMEOUT_MS, 'MFA config check');
    if (!snap.exists()) {
      const def = { ...DEFAULT_MFA_CONFIG };
      saveMfaTrustCache(uid, def);
      return def;
    }
    const merged = { ...DEFAULT_MFA_CONFIG, ...snap.data() };
    saveMfaTrustCache(uid, merged);
    return merged;
  } catch (err) {
    // Fallback to Firestore cache or local trust cache on mobile socket stall / timeout
    try {
      const cachedSnap = await withTimeout(getDocFromCache(ref), 1500, 'MFA cache fallback');
      if (cachedSnap.exists()) {
        const merged = { ...DEFAULT_MFA_CONFIG, ...cachedSnap.data() };
        saveMfaTrustCache(uid, merged);
        return merged;
      }
    } catch { /* ignore cache miss */ }
    const local = getMfaTrustCache(uid);
    if (local) {
      logger.warn('[MFA] Network check stalled; using local trusted-device cache:', err?.message || err);
      return local;
    }
    throw err;
  }
}

export async function fsSaveMfaConfig(patch, explicitUid = '') {
  if (!isFirebaseReady()) throw new Error('Firebase not configured');
  const uid = resolveUid(explicitUid);
  if (!uid) throw new Error('User not signed in');
  const clean = sanitizeJsonObject(patch) || {};
  await withTimeout(
    setDoc(mfaDocRef(uid), { ...clean, _updatedAt: serverTimestamp() }, { merge: true }),
    FIRESTORE_MFA_TIMEOUT_MS,
    'MFA config save'
  );
  // Keep local trust cache fresh when trustedDevices or flags update
  const existingCache = getMfaTrustCache(uid);
  if (existingCache || clean.trustedDevices) {
    saveMfaTrustCache(uid, { ...(existingCache || DEFAULT_MFA_CONFIG), ...clean });
  }
}

export function isDeviceTrusted(mfaConfig, deviceId) {
  if (!mfaConfig || !deviceId) return false;
  const devices = Array.isArray(mfaConfig.trustedDevices) ? mfaConfig.trustedDevices : [];
  const now = Date.now();
  return devices.some((d) => d.deviceId === deviceId && (!d.expiresAt || d.expiresAt > now));
}

export async function trustDeviceInMfa(mfaConfig, deviceIdentity, ttlDays = TRUST_TTL_DAYS, explicitUid = '') {
  const now = Date.now();
  const expiresAt = now + ttlDays * 24 * 60 * 60 * 1000;
  const existing = Array.isArray(mfaConfig?.trustedDevices) ? mfaConfig.trustedDevices : [];
  const filtered = existing.filter((d) => d.deviceId !== deviceIdentity.deviceId && (!d.expiresAt || d.expiresAt > now));
  const updated = [
    {
      deviceId: deviceIdentity.deviceId,
      label: deviceIdentity.label,
      browser: deviceIdentity.browser,
      os: deviceIdentity.os,
      trustedAt: now,
      lastUsedAt: now,
      expiresAt,
    },
    ...filtered,
  ].slice(0, 15);
  const resolvedUid = resolveUid(explicitUid);
  if (resolvedUid) {
    saveMfaTrustCache(resolvedUid, { ...DEFAULT_MFA_CONFIG, ...(mfaConfig || {}), trustedDevices: updated });
  }
  await fsSaveMfaConfig({ trustedDevices: updated }, explicitUid);
  return updated;
}

export async function touchTrustedDevice(mfaConfig, deviceIdentity, explicitUid = '') {
  const existing = Array.isArray(mfaConfig?.trustedDevices) ? mfaConfig.trustedDevices : [];
  const idx = existing.findIndex((d) => d.deviceId === deviceIdentity.deviceId);
  if (idx === -1) return existing;
  const updated = existing.map((d, i) =>
    i === idx ? { ...d, lastUsedAt: Date.now(), label: deviceIdentity.label } : d
  );
  const resolvedUid = resolveUid(explicitUid);
  if (resolvedUid) {
    saveMfaTrustCache(resolvedUid, { ...DEFAULT_MFA_CONFIG, ...(mfaConfig || {}), trustedDevices: updated });
  }
  await fsSaveMfaConfig({ trustedDevices: updated }, explicitUid);
  return updated;
}

export async function revokeTrustedDevice(mfaConfig, targetDeviceId, explicitUid = '') {
  const existing = Array.isArray(mfaConfig?.trustedDevices) ? mfaConfig.trustedDevices : [];
  const updated = existing.filter((d) => d.deviceId !== targetDeviceId);
  const resolvedUid = resolveUid(explicitUid);
  if (resolvedUid) {
    saveMfaTrustCache(resolvedUid, { ...DEFAULT_MFA_CONFIG, ...(mfaConfig || {}), trustedDevices: updated });
  }
  await fsSaveMfaConfig({ trustedDevices: updated }, explicitUid);
  return updated;
}

export async function revokeAllTrustedDevices(explicitUid = '') {
  await fsSaveMfaConfig({ trustedDevices: [] }, explicitUid);
  return [];
}

export async function fsRecordSecurityEvent(mfaConfig, event, explicitUid = '') {
  try {
    const existing = Array.isArray(mfaConfig?.securityLogs) ? mfaConfig.securityLogs : [];
    const entry = {
      timestamp: Date.now(),
      type: event.type || 'EVENT',
      deviceId: String(event.deviceId || '').slice(0, 12),
      deviceLabel: event.deviceLabel || 'Unknown',
      detail: event.detail || '',
      status: event.status || 'OK',
    };
    const updated = [entry, ...existing].slice(0, 25);
    await fsSaveMfaConfig({ securityLogs: updated }, explicitUid);
    return updated;
  } catch {
    return mfaConfig?.securityLogs || [];
  }
}

export async function verifyAndConsumeBackupCode(mfaConfig, rawInput, explicitUid = '') {
  const normalized = normalizeBackupCode(rawInput);
  if (!normalized) return { ok: false, remainingHashes: mfaConfig?.backupCodeHashes || [] };
  const inputHash = await sha256Hex(normalized);
  const hashes = Array.isArray(mfaConfig?.backupCodeHashes) ? mfaConfig.backupCodeHashes : [];
  const idx = hashes.indexOf(inputHash);
  if (idx === -1) return { ok: false, remainingHashes: hashes };
  const remainingHashes = hashes.filter((_, i) => i !== idx);
  await fsSaveMfaConfig({ backupCodeHashes: remainingHashes }, explicitUid);
  return { ok: true, remainingHashes };
}

async function postAppsScriptSecurity(scriptUrl, appSecretToken, action, payload = {}) {
  if (!isValidAppsScriptUrl(scriptUrl)) {
    throw new Error('Google Apps Script HTTPS URL is not configured.');
  }
  const auth = isFirebaseReady() ? getFirebaseAuth() : null;
  const user = auth?.currentUser || null;
  const idToken = user ? await user.getIdToken() : '';
  const res = await fetchWithTimeout(scriptUrl.trim(), {
    method: 'POST',
    body: JSON.stringify({
      action,
      appSecretToken: appSecretToken || '',
      idToken,
      authEmail: user?.email || '',
      payload,
    }),
  }, 15000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data || (data.status === 'error' || data.success === false)) {
    throw new Error(data?.message || data?.error || 'Apps Script security check failed');
  }
  return data;
}

export async function gsRequestLoginOtp(scriptUrl, appSecretToken, { alertEmail, deviceId, deviceLabel, reason }) {
  return postAppsScriptSecurity(scriptUrl, appSecretToken, 'requestLoginOtp', {
    alertEmail: alertEmail || '',
    deviceId: deviceId || '',
    deviceLabel: deviceLabel || '',
    reason: reason || 'New Device Verification',
  });
}

export async function gsVerifyLoginOtp(scriptUrl, appSecretToken, { alertEmail, otp, deviceId, deviceLabel }) {
  return postAppsScriptSecurity(scriptUrl, appSecretToken, 'verifyLoginOtp', {
    alertEmail: alertEmail || '',
    otp: String(otp || '').trim(),
    deviceId: deviceId || '',
    deviceLabel: deviceLabel || '',
  });
}

export async function gsSendSecurityAlert(scriptUrl, appSecretToken, { alertEmail, deviceId, deviceLabel, title, method }) {
  return postAppsScriptSecurity(scriptUrl, appSecretToken, 'sendSecurityAlert', {
    alertEmail: alertEmail || '',
    deviceId: deviceId || '',
    deviceLabel: deviceLabel || '',
    title: title || 'New Device Sign-In Alert',
    method: method || 'Verified',
  });
}

// ─── WebAuthn Passkeys / Biometrics (Face Unlock, Fingerprint, Windows Hello) ─

export async function registerPasskeyInMfa({ uid = '', email = '', userName = '' } = {}) {
  const resolvedUid = resolveUid(uid);
  const auth = isFirebaseReady() ? getFirebaseAuth() : null;
  const resolvedEmail = auth?.currentUser?.email || email || '';
  if (!resolvedUid || !resolvedEmail) {
    throw new Error('You must be signed in with Firebase to register a Passkey.');
  }

  const identity = getOrCreateDeviceIdentity();
  const mfaCfg = await fsGetMfaConfig(resolvedUid);
  const existing = Array.isArray(mfaCfg.passkeys) ? mfaCfg.passkeys : [];
  const challengeB64Url = generateClientChallenge();

  const created = await createPasskeyCredential({
    challengeB64Url,
    userId: resolvedUid,
    userEmail: resolvedEmail,
    userName: userName || resolvedEmail,
    excludeCredentialIds: existing.map((p) => p.credentialId),
  });

  const nowIso = new Date().toISOString();
  const passkeyRecord = {
    credentialId: created.credentialId,
    publicKeySpkiB64: created.publicKeySpkiB64,
    alg: created.alg,
    transports: created.transports,
    rpId: created.rpId,
    label: identity.label,
    createdAt: nowIso,
    lastUsedAt: nowIso,
  };

  const updated = [passkeyRecord, ...existing.filter((p) => p.credentialId !== created.credentialId)].slice(0, 10);
  await fsSaveMfaConfig({ passkeys: updated }, resolvedUid);
  saveBiometricLoginHint({ uid: resolvedUid, email: resolvedEmail });
  await fsRecordSecurityEvent(mfaCfg, {
    type: 'PASSKEY_ADDED',
    deviceId: identity.deviceId,
    deviceLabel: identity.label,
    detail: `Registered biometric/passkey (${identity.label})`,
  }, resolvedUid);

  return { passkeys: updated, record: passkeyRecord };
}

export async function removePasskeyInMfa(credentialId, explicitUid = '') {
  const uid = resolveUid(explicitUid);
  if (!uid) return [];
  const identity = getOrCreateDeviceIdentity();
  const mfaCfg = await fsGetMfaConfig(uid);
  const existing = Array.isArray(mfaCfg.passkeys) ? mfaCfg.passkeys : [];
  const updated = existing.filter((p) => p.credentialId !== credentialId);
  await fsSaveMfaConfig({ passkeys: updated }, uid);
  if (updated.length === 0) clearBiometricLoginHint();
  await fsRecordSecurityEvent(mfaCfg, {
    type: 'PASSKEY_REMOVED',
    deviceId: identity.deviceId,
    deviceLabel: identity.label,
    detail: 'Removed a registered Passkey / Biometric',
  }, uid);
  return updated;
}

export async function verifyPasskeyLocallyFor2FA(mfaConfig, explicitUid = '') {
  const passkeys = Array.isArray(mfaConfig?.passkeys) ? mfaConfig.passkeys : [];
  if (passkeys.length === 0) {
    throw new Error('No Passkeys registered on this account.');
  }

  const challengeB64Url = generateClientChallenge();
  const rpId = typeof window !== 'undefined' ? window.location.hostname : '';
  const assertion = await getPasskeyAssertion({
    challengeB64Url,
    allowCredentialIds: passkeys.map((p) => p.credentialId),
    rpId,
  });

  const matched = passkeys.find((p) => p.credentialId === assertion.credentialId);
  if (!matched) {
    throw new Error('This Passkey is not registered to your account.');
  }

  const check = await verifyWebAuthnAssertionLocal({
    publicKeySpkiB64: matched.publicKeySpkiB64,
    alg: matched.alg || -7,
    expectedChallenge: challengeB64Url,
    expectedRpId: matched.rpId || rpId,
    expectedOrigin: typeof window !== 'undefined' ? window.location.origin : '',
    assertion,
  });

  if (!check.ok) {
    throw new Error(check.error || 'Passkey verification failed.');
  }

  const uid = resolveUid(explicitUid);
  if (uid) {
    const updated = passkeys.map((p) =>
      p.credentialId === matched.credentialId ? { ...p, lastUsedAt: new Date().toISOString() } : p
    );
    fsSaveMfaConfig({ passkeys: updated }, uid).catch((err) => logger.warn('[MFA] Failed to update passkey lastUsedAt:', err?.message || err));
  }

  return { ok: true, label: matched.label || 'Biometric Passkey' };
}
