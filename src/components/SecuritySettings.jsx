import { useState, useEffect } from 'react';
import {
  Shield, Smartphone, Mail, Laptop, Trash2,
  KeyRound, Copy, RefreshCw, CheckCircle, AlertTriangle, Lock, Fingerprint,
} from 'lucide-react';
import { useSettings } from '../hooks/useAppState.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { useConfirm } from './ConfirmDialogProvider.jsx';
import {
  fsGetMfaConfig,
  fsSaveMfaConfig,
  revokeTrustedDevice,
  revokeAllTrustedDevices,
  fsRecordSecurityEvent,
  gsRequestLoginOtp,
  gsVerifyLoginOtp,
  trustDeviceInMfa,
  registerPasskeyInMfa,
  removePasskeyInMfa,
} from '../services/mfaService.js';
import { isWebAuthnSupported } from '../utils/webauthn.js';
import {
  generateTotpSecret,
  getOtpAuthUri,
  verifyTotpCode,
  generateBackupCodes,
  getOrCreateDeviceIdentity,
} from '../utils/totp.js';
import { toastService } from '../services/toastService.js';
import safeStorage from '../utils/safeStorage.js';

export default function SecuritySettings() {
  const settings = useSettings();
  const { user, uid: authUid } = useAuth();
  const { confirm } = useConfirm();
  const fbEnabled = !!settings?.firebaseEnabled;
  const scriptUrl = settings?.scriptUrl || '';
  const appSecretToken = settings?.appSecretToken || '';

  const [mfa, setMfa] = useState(null);
  const [loading, setLoading] = useState(fbEnabled);
  const [device] = useState(() => getOrCreateDeviceIdentity());
  const [banner, setBanner] = useState(null);

  // TOTP setup state
  const [setupSecret, setSetupSecret] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const [backupCodes, setBackupCodes] = useState([]);
  const [disableCode, setDisableCode] = useState('');
  const [showDisablePrompt, setShowDisablePrompt] = useState(false);

  // Email OTP state
  const [alertEmail, setAlertEmail] = useState('');
  const [testOtpSent, setTestOtpSent] = useState(false);
  const [testOtpCode, setTestOtpCode] = useState('');
  const [testingEmailOtp, setTestingEmailOtp] = useState(false);

  // Passkey / Biometric state
  const [addingPasskey, setAddingPasskey] = useState(false);
  const webAuthnReady = isWebAuthnSupported();

  // Configurable inactivity auto-lock timeout (minutes)
  const [idleTimeoutMinutes, setIdleTimeoutMinutes] = useState(() => {
    const saved = parseInt(safeStorage.getItem('security_idle_timeout_minutes') || '15', 10);
    return [15, 30, 60, 120, 240].includes(saved) ? saved : 15;
  });

  const handleIdleTimeoutChange = (minutes) => {
    setIdleTimeoutMinutes(minutes);
    safeStorage.setItem('security_idle_timeout_minutes', String(minutes));
    window.dispatchEvent(new CustomEvent('security:idle-timeout-changed', { detail: { minutes } }));
    const label = minutes >= 60 ? `${minutes / 60} hour${minutes > 60 ? 's' : ''}` : `${minutes} minutes`;
    notify(`Session inactivity lock set to ${label}.`, 'success');
  };

  const uid = authUid || user?.uid || user?.ID || '';
  const userEmail = user?.Username || user?.email || '';

  const notify = (msg, type = 'info') => {
    setBanner({ msg, type });
    toastService.show({ msg, type: type === 'error' ? 'error' : 'success' });
  };

  useEffect(() => {
    let cancelled = false;
    if (!fbEnabled || !uid) {
      return;
    }
    fsGetMfaConfig(uid)
      .then((cfg) => {
        if (cancelled) return;
        setMfa(cfg);
        setAlertEmail(cfg.securityAlertEmail || userEmail);
      })
      .catch((err) => notify('Failed to load security settings: ' + err.message, 'error'))
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [fbEnabled, uid, userEmail]);

  const startTotpSetup = async () => {
    const secret = generateTotpSecret();
    const uri = getOtpAuthUri(secret, userEmail || 'researcher', 'Miklens Trial Manager');
    const { default: QRCode } = await import('qrcode');
    const dataUrl = await QRCode.toDataURL(uri, { width: 180, margin: 2 });
    setSetupSecret(secret);
    setQrDataUrl(dataUrl);
    setSetupCode('');
  };

  const confirmEnableTotp = async () => {
    const ok = await verifyTotpCode(setupSecret, setupCode);
    if (!ok) {
      notify('Invalid 6-digit code from Authenticator app. Check your device clock.', 'error');
      return;
    }
    const { plainCodes, hashedCodes } = await generateBackupCodes(8);
    await fsSaveMfaConfig({
      totpEnabled: true,
      totpSecret: setupSecret,
      backupCodeHashes: hashedCodes,
    }, uid);
    const logs = await fsRecordSecurityEvent(mfa, {
      type: '2FA_ENABLED',
      deviceId: device.deviceId,
      deviceLabel: device.label,
      detail: 'Authenticator App 2FA enabled',
    }, uid);
    setMfa((prev) => ({ ...prev, totpEnabled: true, totpSecret: setupSecret, backupCodeHashes: hashedCodes, securityLogs: logs }));
    setBackupCodes(plainCodes);
    setSetupSecret('');
    setQrDataUrl('');
    setSetupCode('');
    notify('2FA Authenticator enabled! Save your 8 backup codes safely.', 'success');
  };

  const handleDisableTotp = async () => {
    const ok = await verifyTotpCode(mfa?.totpSecret, disableCode);
    if (!ok) {
      notify('Enter a valid 6-digit Authenticator code to disable 2FA.', 'error');
      return;
    }
    await fsSaveMfaConfig({ totpEnabled: false, totpSecret: '', backupCodeHashes: [] }, uid);
    const logs = await fsRecordSecurityEvent(mfa, {
      type: '2FA_DISABLED',
      deviceId: device.deviceId,
      deviceLabel: device.label,
      detail: 'Authenticator App 2FA disabled',
    }, uid);
    setMfa((prev) => ({ ...prev, totpEnabled: false, totpSecret: '', backupCodeHashes: [], securityLogs: logs }));
    setDisableCode('');
    setShowDisablePrompt(false);
    setBackupCodes([]);
    notify('2FA Authenticator disabled.', 'info');
  };

  const handleRegenerateBackupCodes = async () => {
    if (!(await confirm('Generate 8 new backup codes? Your previous unused backup codes will stop working.', { title: 'Regenerate Backup Codes', confirmLabel: 'Generate', variant: 'danger' }))) return;
    const { plainCodes, hashedCodes } = await generateBackupCodes(8);
    await fsSaveMfaConfig({ backupCodeHashes: hashedCodes }, uid);
    setMfa((prev) => ({ ...prev, backupCodeHashes: hashedCodes }));
    setBackupCodes(plainCodes);
    notify('Generated 8 fresh backup recovery codes.', 'success');
  };

  const handleSendTestEmailOtp = async () => {
    if (!scriptUrl) {
      notify('Configure your Google Apps Script URL & App Secret Token first.', 'error');
      return;
    }
    setTestingEmailOtp(true);
    try {
      await gsRequestLoginOtp(scriptUrl, appSecretToken, {
        alertEmail: alertEmail.trim() || userEmail,
        deviceId: device.deviceId,
        deviceLabel: device.label,
        reason: 'Security Settings Verification Test',
      });
      setTestOtpSent(true);
      notify(`Test OTP sent to ${alertEmail.trim() || userEmail}. Check your inbox.`, 'success');
    } catch (err) {
      notify('Email OTP test failed: ' + err.message, 'error');
    } finally {
      setTestingEmailOtp(false);
    }
  };

  const handleVerifyTestOtpAndEnable = async () => {
    setTestingEmailOtp(true);
    try {
      await gsVerifyLoginOtp(scriptUrl, appSecretToken, {
        alertEmail: alertEmail.trim() || userEmail,
        otp: testOtpCode.trim(),
        deviceId: device.deviceId,
        deviceLabel: device.label,
      });
      const updatedDevices = await trustDeviceInMfa(mfa, device, 15, uid);
      await fsSaveMfaConfig({
        emailOtpEnabled: true,
        securityAlertEmail: alertEmail.trim() || userEmail,
      }, uid);
      const logs = await fsRecordSecurityEvent(mfa, {
        type: 'EMAIL_OTP_ENABLED',
        deviceId: device.deviceId,
        deviceLabel: device.label,
        detail: `Verified Email OTP (${alertEmail.trim() || userEmail})`,
      }, uid);
      setMfa((prev) => ({
        ...prev,
        emailOtpEnabled: true,
        securityAlertEmail: alertEmail.trim() || userEmail,
        trustedDevices: updatedDevices,
        securityLogs: logs,
      }));
      setTestOtpSent(false);
      setTestOtpCode('');
      notify('Email OTP & New Device Alerts enabled!', 'success');
    } catch (err) {
      notify('OTP verification failed: ' + err.message, 'error');
    } finally {
      setTestingEmailOtp(false);
    }
  };

  const handleToggleRequireEveryLogin = async () => {
    const next = !mfa?.requireOtpEveryLogin;
    await fsSaveMfaConfig({ requireOtpEveryLogin: next }, uid);
    setMfa((prev) => ({ ...prev, requireOtpEveryLogin: next }));
    notify(next ? 'Email OTP required on every login.' : 'Email OTP required only on new devices.', 'info');
  };

  const handleRevokeDevice = async (targetId) => {
    const updated = await revokeTrustedDevice(mfa, targetId, uid);
    setMfa((prev) => ({ ...prev, trustedDevices: updated }));
    notify('Device trust revoked.', 'info');
  };

  const handleRevokeAll = async () => {
    if (!(await confirm('Revoke trust for ALL devices? Every device will require 2FA/OTP on next sign-in.', { title: 'Revoke All Trusted Devices', confirmLabel: 'Revoke All', variant: 'danger' }))) return;
    await revokeAllTrustedDevices(uid);
    setMfa((prev) => ({ ...prev, trustedDevices: [] }));
    notify('All trusted devices revoked.', 'info');
  };

  const handleAddPasskey = async () => {
    setAddingPasskey(true);
    try {
      const res = await registerPasskeyInMfa({
        uid,
        email: userEmail,
        userName: user?.Name || userEmail,
      });
      setMfa((prev) => ({ ...prev, passkeys: res.passkeys }));
      notify('Passkey / Biometric (Face Unlock / Fingerprint) registered on this device!', 'success');
    } catch (err) {
      notify(err?.message || 'Failed to register Passkey.', 'error');
    } finally {
      setAddingPasskey(false);
    }
  };

  const handleRemovePasskey = async (credentialId) => {
    if (!(await confirm('Remove this Passkey / Biometric from your account?', { title: 'Remove Passkey', confirmLabel: 'Remove', variant: 'danger' }))) return;
    const updated = await removePasskeyInMfa(credentialId, uid);
    setMfa((prev) => ({ ...prev, passkeys: updated }));
    notify('Passkey removed.', 'info');
  };

  if (!fbEnabled || !uid) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <h4 className="font-bold text-sm text-amber-900">Firebase Authentication Required for 2FA</h4>
          <p className="text-xs text-amber-800 mt-1">
            Enable Firebase Authentication and sign in with a Firebase account to configure Authenticator 2FA, backup codes, and trusted device controls.
          </p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-500">
        Loading account security settings...
      </div>
    );
  }

  const devices = Array.isArray(mfa?.trustedDevices) ? mfa.trustedDevices : [];
  const passkeys = Array.isArray(mfa?.passkeys) ? mfa.passkeys : [];
  const logs = Array.isArray(mfa?.securityLogs) ? mfa.securityLogs : [];

  return (
    <div className="space-y-5">
      {banner && (
        <div className={`text-xs px-4 py-2.5 rounded-xl border ${
          banner.type === 'error'
            ? 'bg-red-50 border-red-200 text-red-800'
            : 'bg-emerald-50 border-emerald-200 text-emerald-800'
        }`}>
          {banner.msg}
        </div>
      )}

      {/* 1. Authenticator App 2FA */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
              mfa?.totpEnabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'
            }`}>
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h4 className="font-bold text-slate-800 text-sm">Authenticator App 2FA (TOTP)</h4>
              <p className="text-xs text-slate-500">
                {mfa?.totpEnabled
                  ? `Active (${mfa?.backupCodeHashes?.length || 0} backup codes remaining)`
                  : 'Protect your account with Google Authenticator, Authy, or Microsoft Authenticator'}
              </p>
            </div>
          </div>

          {mfa?.totpEnabled ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRegenerateBackupCodes}
                className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                New Backup Codes
              </button>
              <button
                type="button"
                onClick={() => setShowDisablePrompt((v) => !v)}
                className="px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700"
              >
                Disable 2FA
              </button>
            </div>
          ) : !setupSecret ? (
            <button
              type="button"
              onClick={startTotpSetup}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
            >
              Enable 2FA
            </button>
          ) : null}
        </div>

        {setupSecret && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-col sm:flex-row gap-4 items-center">
              {qrDataUrl && (
                <img src={qrDataUrl} alt="2FA QR Code" className="w-40 h-40 rounded-xl border border-slate-200 bg-white p-1" />
              )}
              <div className="space-y-2 text-xs text-slate-600 flex-1">
                <p className="font-semibold text-slate-800">1. Scan this QR code in your Authenticator app</p>
                <p>Or enter this setup key manually:</p>
                <div className="flex items-center gap-2">
                  <code className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono text-slate-800 select-all">
                    {setupSecret}
                  </code>
                  <button
                    type="button"
                    onClick={() => { navigator.clipboard?.writeText(setupSecret); notify('Secret copied', 'info'); }}
                    className="p-1.5 rounded-lg border border-slate-200 hover:bg-white text-slate-600"
                    title="Copy secret"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="font-semibold text-slate-800 pt-1">2. Enter the 6-digit code to verify:</p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={setupCode}
                    onChange={(e) => setSetupCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-36 px-3 py-1.5 border border-slate-300 rounded-lg font-mono text-center tracking-widest text-sm bg-white"
                  />
                  <button
                    type="button"
                    onClick={confirmEnableTotp}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                  >
                    Verify & Activate
                  </button>
                  <button
                    type="button"
                    onClick={() => { setSetupSecret(''); setQrDataUrl(''); }}
                    className="px-3 py-1.5 rounded-lg text-slate-600 hover:bg-slate-200"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {showDisablePrompt && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
            <Lock className="w-4 h-4 text-red-600" />
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Enter 6-digit 2FA code"
              className="w-44 px-3 py-1.5 border border-red-300 rounded-lg font-mono text-sm bg-white"
            />
            <button
              type="button"
              onClick={handleDisableTotp}
              className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
            >
              Confirm Disable
            </button>
          </div>
        )}

        {backupCodes.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <KeyRound className="w-4 h-4" />
                Save Your 8 Single-Use Backup Recovery Codes
              </span>
              <button
                type="button"
                onClick={() => { navigator.clipboard?.writeText(backupCodes.join('\n')); notify('Backup codes copied', 'info'); }}
                className="text-xs font-semibold text-amber-900 hover:underline inline-flex items-center gap-1"
              >
                <Copy className="w-3.5 h-3.5" /> Copy All
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {backupCodes.map((c) => (
                <code key={c} className="px-2.5 py-1.5 bg-white border border-amber-200 rounded-lg text-center font-mono text-xs text-slate-800">
                  {c}
                </code>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 2. Email OTP & Security Alerts */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
            mfa?.emailOtpEnabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'
          }`}>
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <h4 className="font-bold text-slate-800 text-sm">Email OTP & New Device Alerts</h4>
            <p className="text-xs text-slate-500">
              {mfa?.emailOtpEnabled ? 'Enabled via Google Apps Script' : 'Verify new devices with a 6-digit email OTP'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="email"
            value={alertEmail}
            onChange={(e) => setAlertEmail(e.target.value)}
            placeholder="Security alert email"
            className="flex-1 min-w-[220px] px-3 py-2 text-xs border border-slate-200 rounded-xl"
          />
          <button
            type="button"
            disabled={testingEmailOtp}
            onClick={handleSendTestEmailOtp}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
          >
            {testingEmailOtp ? 'Sending...' : mfa?.emailOtpEnabled ? 'Test Email OTP' : 'Send Verification OTP'}
          </button>
          {mfa?.emailOtpEnabled && (
            <button
              type="button"
              onClick={async () => {
                await fsSaveMfaConfig({ emailOtpEnabled: false }, uid);
                setMfa((prev) => ({ ...prev, emailOtpEnabled: false }));
                notify('Email OTP disabled.', 'info');
              }}
              className="px-3 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold"
            >
              Disable
            </button>
          )}
        </div>

        {testOtpSent && (
          <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={testOtpCode}
              onChange={(e) => setTestOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Enter 6-digit OTP"
              className="w-40 px-3 py-1.5 border border-slate-300 rounded-lg font-mono text-sm bg-white"
            />
            <button
              type="button"
              disabled={testingEmailOtp}
              onClick={handleVerifyTestOtpAndEnable}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1"
            >
              <CheckCircle className="w-3.5 h-3.5" /> Verify & Enable
            </button>
          </div>
        )}

        {mfa?.emailOtpEnabled && (
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={!!mfa?.requireOtpEveryLogin}
              onChange={handleToggleRequireEveryLogin}
              className="rounded border-slate-300 text-emerald-600"
            />
            <span>Require Email OTP / 2FA on every sign-in (disable 15-day device trust)</span>
          </label>
        )}
      </div>

      {/* 3. Passkeys (Face Unlock, Fingerprint & Windows Hello) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
              passkeys.length > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'
            }`}>
              <Fingerprint className="w-5 h-5" />
            </div>
            <div>
              <h4 className="font-bold text-slate-800 text-sm">Passkeys (Face Unlock, Fingerprint &amp; Windows Hello)</h4>
              <p className="text-xs text-slate-500">
                {passkeys.length > 0
                  ? `${passkeys.length} biometric passkey(s) registered for 1-tap 2FA unlock`
                  : 'Use your phone Fingerprint, Face ID / Face Unlock, or Windows Hello PIN for 1-tap verification'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={!webAuthnReady || addingPasskey}
            onClick={handleAddPasskey}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition inline-flex items-center gap-1.5"
          >
            <Fingerprint className="w-4 h-4" />
            {addingPasskey ? 'Waiting for Biometric...' : 'Add Face / Fingerprint Passkey'}
          </button>
        </div>

        {!webAuthnReady && (
          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2">
            WebAuthn Passkeys require HTTPS and a modern browser (Chrome, Edge, Safari, Android).
          </p>
        )}

        {passkeys.length > 0 && (
          <div className="divide-y divide-slate-100">
            {passkeys.map((pk) => (
              <div key={pk.credentialId} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold text-slate-800">{pk.label || 'Biometric Passkey'}</div>
                  <div className="text-slate-400">
                    Added: {pk.createdAt ? new Date(pk.createdAt).toLocaleDateString() : '—'} · Last used: {pk.lastUsedAt ? new Date(pk.lastUsedAt).toLocaleString() : '—'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemovePasskey(pk.credentialId)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                  title="Remove passkey"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4. Trusted Devices */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Laptop className="w-4 h-4 text-slate-600" />
            <h4 className="font-bold text-slate-800 text-sm">Trusted Devices ({devices.length})</h4>
          </div>
          {devices.length > 0 && (
            <button
              type="button"
              onClick={handleRevokeAll}
              className="text-xs font-semibold text-red-600 hover:underline"
            >
              Revoke All
            </button>
          )}
        </div>

        {devices.length === 0 ? (
          <p className="text-xs text-slate-500">No trusted devices recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {devices.map((d) => (
              <div key={d.deviceId} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold text-slate-800 flex items-center gap-2">
                    <span>{d.label || 'Unknown Device'}</span>
                    {d.deviceId === device.deviceId && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-bold">
                        This Device
                      </span>
                    )}
                  </div>
                  <div className="text-slate-400">
                    Last used: {d.lastUsedAt ? new Date(d.lastUsedAt).toLocaleString() : '—'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRevokeDevice(d.deviceId)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                  title="Revoke device"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4. Session Inactivity Auto-Lock */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-emerald-600" />
            <div>
              <h4 className="font-bold text-slate-800 text-sm">Session Inactivity Auto-Lock</h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Automatically lock and sign out after being idle. Choose a longer window for outdoor field work.
              </p>
            </div>
          </div>
          <select
            aria-label="Session inactivity timeout"
            value={idleTimeoutMinutes}
            onChange={(e) => handleIdleTimeoutChange(Number(e.target.value))}
            className="text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 shrink-0"
          >
            <option value={15}>15 minutes (Default)</option>
            <option value={30}>30 minutes</option>
            <option value={60}>1 hour</option>
            <option value={120}>2 hours (Field mode)</option>
            <option value={240}>4 hours (Extended field)</option>
          </select>
        </div>
      </div>

      {/* 5. Recent Security Activity */}
      {logs.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-600" />
            <h4 className="font-bold text-slate-800 text-sm">Recent Security Activity</h4>
          </div>
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {logs.slice(0, 10).map((ev, idx) => (
              <div key={idx} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 last:border-0">
                <div>
                  <span className={`font-semibold ${ev.status === 'FAILED' ? 'text-red-600' : 'text-slate-800'}`}>
                    {ev.type}
                  </span>
                  <span className="text-slate-500 ml-2">{ev.detail}</span>
                </div>
                <span className="text-slate-400 whitespace-nowrap ml-2">
                  {ev.timestamp ? new Date(ev.timestamp).toLocaleString() : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
