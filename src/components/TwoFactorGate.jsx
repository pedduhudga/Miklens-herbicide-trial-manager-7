import { useState, useEffect, useCallback, useRef } from 'react';
import { ShieldAlert, ShieldCheck, Smartphone, Mail, KeyRound, RefreshCw, LogOut, Lock, Fingerprint } from 'lucide-react';
import { logger } from '../utils/logger.js';
import {
  fsGetMfaConfig,
  fsSaveMfaConfig,
  isDeviceTrusted,
  trustDeviceInMfa,
  touchTrustedDevice,
  fsRecordSecurityEvent,
  verifyAndConsumeBackupCode,
  verifyPasskeyLocallyFor2FA,
  gsRequestLoginOtp,
  gsVerifyLoginOtp,
  gsSendSecurityAlert,
  hasValidMfaTabSession,
  saveMfaTabSession,
  getMfaTrustCache,
} from '../services/mfaService.js';
import { isWebAuthnSupported, isPlatformAuthenticatorAvailable } from '../utils/webauthn.js';
import { getOrCreateDeviceIdentity, verifyTotpCode } from '../utils/totp.js';
import { isFirebaseReady, getFirebaseAuth } from '../services/firebase.js';

export default function TwoFactorGate({ authUser, settings, onVerified, onSignOut }) {
  const [phase, setPhase] = useState('checking'); // checking | challenge | locked
  const [mfaConfig, setMfaConfig] = useState(null);
  const [device] = useState(() => getOrCreateDeviceIdentity());
  const [isNewDevice, setIsNewDevice] = useState(false);

  const [needEmailOtp, setNeedEmailOtp] = useState(false);
  const [needTotp, setNeedTotp] = useState(false);
  const [emailOtpDone, setEmailOtpDone] = useState(false);
  const [totpDone, setTotpDone] = useState(false);

  const [otpInput, setOtpInput] = useState('');
  const [otpSentTo, setOtpSentTo] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [sendingOtp, setSendingOtp] = useState(false);

  const [totpInput, setTotpInput] = useState('');
  const [totpMode, setTotpMode] = useState('totp'); // 'totp' | 'backup' | 'recovery'
  const [recoveryOtpInput, setRecoveryOtpInput] = useState('');
  const [disableLostTotp, setDisableLostTotp] = useState(true);
  const [trustDevice, setTrustDevice] = useState(true);

  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState('');
  const [failCount, setFailCount] = useState(0);
  const [lockSecs, setLockSecs] = useState(0);
  const [hasPlatformBiometric, setHasPlatformBiometric] = useState(false);
  const [checkingSlow, setCheckingSlow] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const onVerifiedRef = useRef(onVerified);
  const onSignOutRef = useRef(onSignOut);
  useEffect(() => { onVerifiedRef.current = onVerified; }, [onVerified]);
  useEffect(() => { onSignOutRef.current = onSignOut; }, [onSignOut]);

  useEffect(() => {
    let mounted = true;
    isPlatformAuthenticatorAvailable().then((ok) => {
      if (mounted) setHasPlatformBiometric(Boolean(ok));
    }).catch((err) => logger.warn('[2FA] Platform biometric check failed:', err?.message || err));
    return () => { mounted = false; };
  }, []);

  const liveFbUid = isFirebaseReady() ? (getFirebaseAuth().currentUser?.uid || '') : '';
  const uid = liveFbUid || authUser?.uid || authUser?.ID || '';
  const userEmail = authUser?.Username || authUser?.email || '';
  const scriptUrl = settings?.scriptUrl || '';
  const appSecretToken = settings?.appSecretToken || '';

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = setInterval(() => setOtpCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [otpCooldown]);

  useEffect(() => {
    if (lockSecs <= 0) return;
    const t = setInterval(() => {
      setLockSecs((s) => {
        if (s <= 1) {
          setPhase('challenge');
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [lockSecs]);

  const sendEmailOtp = useCallback(async (cfg, newDev) => {
    if (!scriptUrl) {
      setError('Google Apps Script URL not configured for Email OTP.');
      return;
    }
    setSendingOtp(true);
    setError('');
    try {
      const res = await gsRequestLoginOtp(scriptUrl, appSecretToken, {
        alertEmail: cfg.securityAlertEmail || userEmail,
        deviceId: device.deviceId,
        deviceLabel: device.label,
        reason: newDev ? 'New Device Sign-In Verification' : 'Email 2FA Login Verification',
      });
      setOtpSentTo(res.sentTo || cfg.securityAlertEmail || userEmail || 'your email');
      setOtpCooldown(60);
    } catch (err) {
      setError(err.message || 'Failed to send Email OTP.');
    } finally {
      setSendingOtp(false);
    }
  }, [scriptUrl, appSecretToken, device.deviceId, device.label, userEmail]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setCheckingSlow(false);
    });
    const slowTimer = setTimeout(() => {
      if (!cancelled) setCheckingSlow(true);
    }, 3500);

    // Hard watchdog: never allow the Checking screen to spin forever on mobile PWA resume
    const watchdogTimer = setTimeout(() => {
      if (cancelled) return;
      const cached = getMfaTrustCache(uid);
      if (cached && isDeviceTrusted(cached, device.deviceId) && !cached.requireOtpEveryLogin) {
        saveMfaTabSession(uid, device.deviceId);
        onVerifiedRef.current?.();
      } else {
        setMfaConfig(cached || {});
        setError('Device verification timed out on mobile network. Please retry or verify below.');
        setPhase('challenge');
      }
    }, 8500);

    async function evaluateSecurity() {
      // Only enforce Firestore MFA when Firebase Auth UID is present
      if (!uid || authUser?.authProvider === 'sheet') {
        onVerifiedRef.current?.();
        return;
      }

      if (hasValidMfaTabSession(uid, device.deviceId)) {
        onVerifiedRef.current?.();
        return;
      }

      // Fast trusted-device cold-start path (stale-while-revalidate):
      // Never block returning mobile users on a slow Firestore WebChannel handshake.
      const localCached = getMfaTrustCache(uid);
      if (localCached && isDeviceTrusted(localCached, device.deviceId) && !localCached.requireOtpEveryLogin) {
        saveMfaTabSession(uid, device.deviceId);
        onVerifiedRef.current?.();
        fsGetMfaConfig(uid)
          .then((freshCfg) => {
            if (isDeviceTrusted(freshCfg, device.deviceId)) {
              touchTrustedDevice(freshCfg, device, uid).catch((err) =>
                logger.warn('[2FA] Background trusted device touch skipped:', err?.message || err)
              );
            }
          })
          .catch((err) => logger.warn('[2FA] Background MFA config refresh skipped:', err?.message || err));
        return;
      }

      // Fast offline / PWA cold-start path for already-trusted devices
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const cached = getMfaTrustCache(uid);
        if (cached && isDeviceTrusted(cached, device.deviceId) && !cached.requireOtpEveryLogin) {
          saveMfaTabSession(uid, device.deviceId);
          onVerifiedRef.current?.();
          return;
        }
      }

      try {
        if (isFirebaseReady()) {
          const fbAuth = getFirebaseAuth();
          let authReadyResolved = false;
          if (typeof fbAuth.authStateReady === 'function') {
            await Promise.race([
              fbAuth.authStateReady().then(() => { authReadyResolved = true; }),
              new Promise((resolve) => setTimeout(resolve, 4500)),
            ]);
          } else {
            authReadyResolved = true;
          }
          if (cancelled) return;
          if (!fbAuth.currentUser) {
            if (authReadyResolved && typeof onSignOutRef.current === 'function') {
              onSignOutRef.current();
              return;
            }
            if (!authReadyResolved) {
              logger.warn('[2FA] authStateReady timed out on mobile; continuing with cached/fallback check without signing out.');
            } else {
              throw new Error('Firebase session expired. Please sign in again.');
            }
          }
        }
        const cfg = await fsGetMfaConfig(uid);
        if (cancelled) return;

        const trusted = isDeviceTrusted(cfg, device.deviceId);
        const newDev = !trusted;
        const trustActive = trusted && !cfg.requireOtpEveryLogin;
        const hadPriorDevices = Array.isArray(cfg.trustedDevices) && cfg.trustedDevices.length > 0;
        const reqEmail = Boolean(scriptUrl && ((cfg.emailOtpEnabled && (!trustActive || cfg.requireOtpEveryLogin)) || (newDev && hadPriorDevices)));
        const reqTotp = Boolean(cfg.totpEnabled && cfg.totpSecret && !trustActive);

        setMfaConfig(cfg);
        setIsNewDevice(newDev);
        setNeedEmailOtp(reqEmail);
        setNeedTotp(reqTotp);
        setTrustDevice(!cfg.requireOtpEveryLogin);

        if (trustActive || (!reqEmail && !reqTotp)) {
          // Never block app entry on non-critical Firestore device-timestamp/log writes
          if (newDev) {
            trustDeviceInMfa(cfg, device, 15, uid)
              .then(() => fsRecordSecurityEvent(cfg, {
                type: hadPriorDevices ? 'NEW_DEVICE_LOGIN' : 'DEVICE_REGISTERED',
                deviceId: device.deviceId,
                deviceLabel: device.label,
                detail: hadPriorDevices ? `New device signed in (${userEmail})` : `Initial device registered (${userEmail})`,
              }, uid))
              .catch((err) => logger.warn('[2FA] Background device trust save skipped:', err?.message || err));
            if (hadPriorDevices && scriptUrl) {
              gsSendSecurityAlert(scriptUrl, appSecretToken, {
                alertEmail: cfg.securityAlertEmail || userEmail,
                deviceId: device.deviceId,
                deviceLabel: device.label,
                title: 'New Device Signed Into Trial Manager',
                method: 'Password Only (Enable 2FA / Email OTP in Settings)',
              }).catch((err) => logger.warn('[2FA] Security alert email failed:', err?.message || err));
            }
          } else {
            touchTrustedDevice(cfg, device, uid)
              .catch((err) => logger.warn('[2FA] Background trusted device touch skipped:', err?.message || err));
          }
          saveMfaTabSession(uid, device.deviceId);
          onVerifiedRef.current?.();
          return;
        }

        setPhase('challenge');
      } catch (err) {
        if (!cancelled) {
          const cached = getMfaTrustCache(uid);
          if (cached && isDeviceTrusted(cached, device.deviceId) && !cached.requireOtpEveryLogin) {
            saveMfaTabSession(uid, device.deviceId);
            onVerifiedRef.current?.();
            return;
          }
          setMfaConfig(cached || {});
          setError('Security check failed: ' + (err.message || 'Please retry.'));
          setPhase('challenge');
        }
      }
    }

    evaluateSecurity();
    return () => {
      cancelled = true;
      clearTimeout(slowTimer);
      clearTimeout(watchdogTimer);
    };
  }, [uid, authUser?.authProvider, userEmail, device, scriptUrl, appSecretToken, retryTick]);

  const registerFailure = async (reason) => {
    const nextFail = failCount + 1;
    setFailCount(nextFail);
    if (mfaConfig && uid) {
      await fsRecordSecurityEvent(mfaConfig, {
        type: 'MFA_FAILED',
        deviceId: device.deviceId,
        deviceLabel: device.label,
        detail: reason,
        status: 'FAILED',
      }, uid);
    }
    if (nextFail >= 5) {
      setLockSecs(60);
      setPhase('locked');
      if (scriptUrl && mfaConfig) {
        gsSendSecurityAlert(scriptUrl, appSecretToken, {
          alertEmail: mfaConfig.securityAlertEmail || userEmail,
          deviceId: device.deviceId,
          deviceLabel: device.label,
          title: 'Multiple Failed 2FA Verification Attempts',
          method: 'Blocked for 60s',
        }).catch((err) => logger.warn('[2FA] Lockout alert email failed:', err?.message || err));
      }
    }
  };

  const finishVerification = async (methodsUsed) => {
    let latestCfg = mfaConfig;
    if (isNewDevice && trustDevice && !mfaConfig?.requireOtpEveryLogin) {
      const trustedDevices = await trustDeviceInMfa(mfaConfig, device, 15, uid);
      latestCfg = { ...mfaConfig, trustedDevices };
    } else if (!isNewDevice) {
      const trustedDevices = await touchTrustedDevice(mfaConfig, device, uid);
      latestCfg = { ...mfaConfig, trustedDevices };
    }

    await fsRecordSecurityEvent(latestCfg, {
      type: isNewDevice ? 'NEW_DEVICE_VERIFIED' : 'LOGIN_VERIFIED',
      deviceId: device.deviceId,
      deviceLabel: device.label,
      detail: `${methodsUsed.join(' + ')} (${userEmail})`,
    }, uid);

    if (isNewDevice && scriptUrl) {
      gsSendSecurityAlert(scriptUrl, appSecretToken, {
        alertEmail: mfaConfig?.securityAlertEmail || userEmail,
        deviceId: device.deviceId,
        deviceLabel: device.label,
        title: 'New Device Verified & Signed In',
        method: methodsUsed.join(' + '),
      }).catch((err) => logger.warn('[2FA] New device alert email failed:', err?.message || err));
    }

    saveMfaTabSession(uid, device.deviceId);
    onVerified();
  };

  const handleVerifySubmit = async (e) => {
    e.preventDefault();
    if (phase === 'locked') return;
    setError('');
    setVerifying(true);

    try {
      const methodsUsed = [];

      if (needEmailOtp && !emailOtpDone) {
        if (!/^\d{6}$/.test(otpInput.trim())) {
          setError('Enter the 6-digit Email OTP code.');
          setVerifying(false);
          return;
        }
        await gsVerifyLoginOtp(scriptUrl, appSecretToken, {
          alertEmail: mfaConfig.securityAlertEmail || userEmail,
          otp: otpInput.trim(),
          deviceId: device.deviceId,
          deviceLabel: device.label,
        });
        setEmailOtpDone(true);
        methodsUsed.push('Email OTP');
      } else if (emailOtpDone) {
        methodsUsed.push('Email OTP');
      }

      if (needTotp && !totpDone) {
        if (totpMode === 'recovery') {
          if (!scriptUrl) {
            setError('Google Apps Script URL is not configured for Email OTP recovery. Use a Backup Code or Passkey, or contact your Admin.');
            setVerifying(false);
            return;
          }
          if (!/^\d{6}$/.test(recoveryOtpInput.trim())) {
            setError('Enter the 6-digit Email OTP recovery code.');
            setVerifying(false);
            return;
          }
          await gsVerifyLoginOtp(scriptUrl, appSecretToken, {
            alertEmail: mfaConfig.securityAlertEmail || userEmail,
            otp: recoveryOtpInput.trim(),
            deviceId: device.deviceId,
            deviceLabel: device.label,
          });
          if (disableLostTotp && uid) {
            await fsSaveMfaConfig({ totpEnabled: false, totpSecret: '', backupCodeHashes: [] }, uid);
            setMfaConfig((prev) => ({ ...prev, totpEnabled: false, totpSecret: '', backupCodeHashes: [] }));
          }
          setTotpDone(true);
          methodsUsed.push('Email Recovery OTP');
        } else if (totpMode === 'backup') {
          const res = await verifyAndConsumeBackupCode(mfaConfig, totpInput, uid);
          if (!res.ok) {
            await registerFailure('Invalid 2FA backup code');
            setError('Invalid or already-used backup recovery code.');
            setVerifying(false);
            return;
          }
          setMfaConfig((prev) => ({ ...prev, backupCodeHashes: res.remainingHashes }));
          setTotpDone(true);
          methodsUsed.push('2FA Backup Code');
        } else {
          const ok = await verifyTotpCode(mfaConfig.totpSecret, totpInput);
          if (!ok) {
            await registerFailure('Invalid Authenticator TOTP code');
            setError('Invalid 6-digit Authenticator code. Check your device time and try again.');
            setVerifying(false);
            return;
          }
          setTotpDone(true);
          methodsUsed.push('Authenticator 2FA');
        }
      } else if (totpDone) {
        methodsUsed.push('Authenticator 2FA');
      }

      await finishVerification(methodsUsed);
    } catch (err) {
      await registerFailure(err.message || 'Verification error');
      setError(err.message || 'Verification failed. Please check the code and retry.');
    } finally {
      setVerifying(false);
    }
  };

  const handlePasskeyUnlock = async () => {
    if (phase === 'locked' || verifying) return;
    setError('');
    setVerifying(true);
    try {
      const res = await verifyPasskeyLocallyFor2FA(mfaConfig, uid);
      await finishVerification([`Passkey (${res.label})`]);
    } catch (err) {
      await registerFailure(err?.message || 'Passkey verification failed');
      setError(err?.message || 'Biometric / Passkey verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  if (phase === 'checking') {
    return (
      <div className="fixed inset-0 bg-[#020617] flex items-center justify-center p-4 z-[20000] text-slate-100">
        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-8 max-w-sm w-full text-center shadow-2xl">
          <div className="w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto mb-4">
            <ShieldCheck className="w-6 h-6 text-emerald-400 animate-pulse" />
          </div>
          <h2 className="text-lg font-bold text-white">Verifying Device & Security</h2>
          <p className="text-xs text-slate-400 mt-1.5">Checking 2FA and trusted device status...</p>
          {checkingSlow && (
            <div className="mt-5 pt-4 border-t border-slate-800 space-y-3">
              <p className="text-[11px] text-amber-300/90">
                Network is taking longer than usual on mobile.
              </p>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCheckingSlow(false);
                    setError('');
                    setPhase('checking');
                    setRetryTick((t) => t + 1);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Retry
                </button>
                {typeof onSignOut === 'function' && (
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition"
                  >
                    <LogOut className="w-3.5 h-3.5" /> Sign Out
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-[#020617] flex items-center justify-center p-4 z-[20000] text-slate-100 overflow-y-auto">
      <div className="bg-slate-900/95 border border-slate-800 rounded-2xl p-6 sm:p-8 max-w-md w-full shadow-2xl">
        <div className="flex items-center gap-3 mb-4">
          <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${
            phase === 'locked'
              ? 'bg-red-500/15 border border-red-500/30 text-red-400'
              : 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-400'
          }`}>
            {phase === 'locked' ? <Lock className="w-5 h-5" /> : <ShieldAlert className="w-5 h-5" />}
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">
              {phase === 'locked' ? 'Verification Temporarily Locked' : isNewDevice ? 'New Device Verification' : 'Two-Factor Verification'}
            </h2>
            <p className="text-xs text-slate-400">{userEmail || 'Miklens Trial Manager'}</p>
          </div>
        </div>

        <div className="text-xs bg-slate-800/70 border border-slate-700/70 rounded-xl px-3.5 py-2.5 mb-5 text-slate-300">
          <span className="font-semibold text-slate-200">Device:</span> {device.label}
        </div>

        {phase === 'locked' ? (
          <div className="text-center py-6 space-y-4">
            <p className="text-sm text-red-300">
              Too many failed verification attempts. Please wait <strong>{lockSecs}s</strong> before trying again.
            </p>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        ) : (
          <form onSubmit={handleVerifySubmit} className="space-y-4">
            {hasPlatformBiometric && isWebAuthnSupported() && Array.isArray(mfaConfig?.passkeys) && mfaConfig.passkeys.length > 0 && (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={handlePasskeyUnlock}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-semibold text-xs sm:text-sm transition inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Fingerprint className="w-4 h-4" />
                  1-Tap Unlock with Face / Fingerprint / Passkey
                </button>
                <div className="text-center text-[11px] text-slate-500">or verify with code below</div>
              </div>
            )}

            {isNewDevice && !hasPlatformBiometric && (needEmailOtp || needTotp) && (
              <div className="text-[11px] text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded-xl px-3 py-2">
                New device detected without fingerprint/biometrics — verify using {needEmailOtp ? 'Email OTP' : 'Authenticator / Backup Code'} below to sign in and trust this device.
              </div>
            )}

            {needEmailOtp && !emailOtpDone && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-emerald-400" />
                    Email OTP {otpSentTo ? `(${otpSentTo})` : ''}
                  </label>
                  <button
                    type="button"
                    disabled={otpCooldown > 0 || sendingOtp}
                    onClick={() => sendEmailOtp(mfaConfig, isNewDevice)}
                    className="text-xs text-emerald-400 hover:text-emerald-300 disabled:text-slate-500 inline-flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${sendingOtp ? 'animate-spin' : ''}`} />
                    {otpCooldown > 0 ? `Resend in ${otpCooldown}s` : 'Send OTP'}
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Enter 6-digit Email OTP"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-center tracking-[0.35em] font-mono text-base focus:outline-none focus:border-emerald-500"
                />
              </div>
            )}

            {needTotp && !totpDone && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                    {totpMode === 'backup' ? (
                      <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                    ) : totpMode === 'recovery' ? (
                      <Mail className="w-3.5 h-3.5 text-sky-400" />
                    ) : (
                      <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                    {totpMode === 'backup'
                      ? 'Backup Recovery Code'
                      : totpMode === 'recovery'
                        ? 'Lost Authenticator Recovery'
                        : 'Authenticator App Code'}
                  </label>
                  <div className="flex items-center gap-2.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setTotpMode((m) => (m === 'backup' ? 'totp' : 'backup'));
                        setTotpInput('');
                        setError('');
                      }}
                      className="text-emerald-400 hover:text-emerald-300"
                    >
                      {totpMode === 'backup' ? 'Use App Code' : 'Use Backup Code'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTotpMode((m) => (m === 'recovery' ? 'totp' : 'recovery'));
                        setError('');
                      }}
                      className="text-sky-400 hover:text-sky-300"
                    >
                      {totpMode === 'recovery' ? 'Back to App Code' : 'Lost Authenticator?'}
                    </button>
                  </div>
                </div>

                {totpMode === 'recovery' ? (
                  <div className="bg-sky-500/10 border border-sky-500/30 rounded-xl p-3 space-y-2.5">
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      Lost your phone or backup codes? Request a 6-digit recovery OTP to your security email ({mfaConfig?.securityAlertEmail || userEmail}).
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={recoveryOtpInput}
                        onChange={(e) => setRecoveryOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="6-digit Recovery OTP"
                        className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white text-center tracking-[0.25em] font-mono text-sm focus:outline-none focus:border-sky-500"
                      />
                      <button
                        type="button"
                        disabled={otpCooldown > 0 || sendingOtp || !scriptUrl}
                        onClick={() => sendEmailOtp(mfaConfig, true)}
                        className="px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                      >
                        {sendingOtp ? 'Sending...' : otpCooldown > 0 ? `${otpCooldown}s` : 'Send OTP'}
                      </button>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={disableLostTotp}
                        onChange={(e) => setDisableLostTotp(e.target.checked)}
                        className="rounded border-slate-600 bg-slate-950 text-sky-500"
                      />
                      <span>Reset lost Authenticator app after verification</span>
                    </label>
                  </div>
                ) : (
                  <input
                    type="text"
                    inputMode={totpMode === 'backup' ? 'text' : 'numeric'}
                    maxLength={totpMode === 'backup' ? 12 : 6}
                    value={totpInput}
                    onChange={(e) => setTotpInput(totpMode === 'backup' ? e.target.value.toUpperCase() : e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder={totpMode === 'backup' ? 'XXXX-XXXX' : '000000'}
                    autoFocus
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-center tracking-[0.3em] font-mono text-base focus:outline-none focus:border-emerald-500"
                  />
                )}
              </div>
            )}

            {isNewDevice && !mfaConfig?.requireOtpEveryLogin && (
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={trustDevice}
                  onChange={(e) => setTrustDevice(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950 text-emerald-500 focus:ring-emerald-500"
                />
                <span>Trust this device for 15 days</span>
              </label>
            )}

            {error && (
              <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-xl px-3.5 py-2.5">
                {error}
              </div>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={verifying}
                className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-sm transition"
              >
                {verifying ? 'Verifying...' : 'Verify & Continue'}
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-medium transition inline-flex items-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                Exit
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
