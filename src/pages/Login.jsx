import React, { useState, useEffect } from 'react';
import { useAuth } from '../hooks/useAuth.js';
import { useSettings, useAppActions } from '../hooks/useAppState.jsx';
import { useConfirm } from '../components/ConfirmDialogProvider.jsx';
import { Lock, User, Key, Eye, EyeOff, AlertCircle, ShieldCheck, Mail, X, Sprout, ArrowRight, HelpCircle, Fingerprint } from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { getFirebaseAuth, isFirebaseReady } from '../services/firebase.js';
import { fbResetPassword, fbGetUserProfile } from '../services/firebaseAuth.js';
import {
  fsGetMfaConfig,
  verifyPasskeyLocallyFor2FA,
  saveMfaTabSession,
  getBiometricLoginHint,
} from '../services/mfaService.js';
import { getOrCreateDeviceIdentity } from '../utils/totp.js';
import { isWebAuthnSupported, isPlatformAuthenticatorAvailable } from '../utils/webauthn.js';

export default function Login() {
  const { login } = useAuth();
  const settings = useSettings();
  const { dispatch } = useAppActions();
  const { confirm } = useConfirm();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  // Forgot Password modal state
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState('');

  // Biometric / Passkey quick unlock state (when Firebase session exists on device)
  const [biometricCandidate, setBiometricCandidate] = useState(null);
  const [biometricLoading, setBiometricLoading] = useState(false);

  const firebaseEnabled = !!settings?.firebaseEnabled;

  useEffect(() => {
    if (!firebaseEnabled || !isFirebaseReady() || !isWebAuthnSupported()) return;
    let cancelled = false;
    const auth = getFirebaseAuth();
    const hint = getBiometricLoginHint();

    const checkUser = async (fbUser) => {
      if (!fbUser || cancelled) return;
      try {
        const hasBiometricHardware = await isPlatformAuthenticatorAvailable();
        if (!hasBiometricHardware || cancelled) return;
        const mfaCfg = await fsGetMfaConfig(fbUser.uid);
        if (!cancelled && Array.isArray(mfaCfg?.passkeys) && mfaCfg.passkeys.length > 0) {
          setBiometricCandidate({
            uid: fbUser.uid,
            email: fbUser.email || hint?.email || '',
            mfaCfg,
            fbUser,
          });
        }
      } catch { /* ignore */ }
    };

    if (auth.currentUser) {
      checkUser(auth.currentUser);
    }
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (fbUser) checkUser(fbUser);
      else if (!cancelled) setBiometricCandidate(null);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [firebaseEnabled]);

  const handleBiometricLogin = async () => {
    if (!biometricCandidate || biometricLoading) return;
    setError('');
    setBiometricLoading(true);
    try {
      const { fbUser, mfaCfg, uid, email } = biometricCandidate;
      await verifyPasskeyLocallyFor2FA(mfaCfg, uid);
      const token = await fbUser.getIdToken(true);
      const profile = await fbGetUserProfile(uid);
      if (profile && profile.IsActive === false) {
        throw new Error('Account is disabled. Contact administrator.');
      }
      const role = String(profile?.Role || profile?.role || 'user').toLowerCase();
      const device = getOrCreateDeviceIdentity();
      saveMfaTabSession(uid, device.deviceId);
      dispatch({
        type: 'SET_AUTH',
        payload: {
          user: { ...(profile || { Username: email }), uid, role },
          token,
          uid,
          username: email,
          authProvider: 'firebase',
        },
      });
    } catch (err) {
      setError(err?.message || 'Fingerprint / Face unlock failed. Please sign in with your password.');
    } finally {
      setBiometricLoading(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    if (isLoading) return;
    setError('');
    setIsLoading(true);

    try {
      const loginPromise = login(username.trim(), password);
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Sign-in is taking too long. Please check your internet connection and try again.')), 20000)
      );
      const result = await Promise.race([loginPromise, timeoutPromise]);

      if (!result?.success) {
        setError(result?.message || 'Login failed. Please check your credentials.');
        setIsLoading(false);
      }
    } catch (err) {
      setError(err?.message || 'Login failed. Please try again.');
      setIsLoading(false);
    }
  };

  const handleResetSettings = async () => {
    if (await confirm('Reset server connection settings? This will log you out.', { title: 'Reset Settings', confirmLabel: 'Reset', variant: 'danger' })) {
      dispatch({ type: 'RESET_SETTINGS' });
    }
  };

  const handleForgotPasswordSubmit = async (e) => {
    e.preventDefault();
    if (!forgotEmail.trim()) {
      setForgotError('Please enter your email address.');
      return;
    }
    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(forgotEmail.trim())) {
      setForgotError('Please enter a valid email address.');
      return;
    }
    setForgotError('');
    setForgotSuccess('');
    setForgotLoading(true);

    try {
      const res = await fbResetPassword(forgotEmail.trim());
      if (res.success) {
        setForgotSuccess('Password reset link sent! Please check your email inbox.');
        setForgotEmail('');
      } else {
        setForgotError(res.message || 'Failed to send reset email.');
      }
    } catch (err) {
      setForgotError(err.message || 'An error occurred. Please try again.');
    } finally {
      setForgotLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-[#020617] flex z-[20000] overflow-hidden text-slate-100 font-sans">
      
      {/* Top right "Need Help" badge */}
      <div className="absolute right-4 sm:right-6 z-30" style={{ top: 'max(1rem, env(safe-area-inset-top))' }}>
        <a 
          href="mailto:pvnbdvt13@gmail.com" 
          className="flex items-center gap-2 px-4 py-2 rounded-full bg-white/5 border border-white/10 hover:bg-white/10 transition text-xs font-semibold text-slate-300"
        >
          <HelpCircle className="w-4 h-4 text-emerald-400" />
          <span>Need help?</span>
        </a>
      </div>

      {/* Left Section - Graphic & Highlights (Hidden on Mobile) */}
      <div className="hidden lg:flex w-1/2 relative overflow-hidden flex-col justify-between p-16">
        {/* Background Image */}
        <img
          src="./field_banner.jpg"
          alt="Herbicide Trial Field"
          className="absolute inset-0 w-full h-full object-cover opacity-25"
        />

        {/* Ambient Gradient Overlay */}
        <div className="absolute inset-0 bg-gradient-to-r from-[#020617] via-[#020617]/90 to-transparent"></div>

        {/* Top Branding Logo */}
        <div className="relative z-10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
            <Sprout className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <h2 className="font-bold text-lg leading-tight tracking-wide">Miklens</h2>
            <p className="text-[10px] text-emerald-400 font-semibold uppercase tracking-wider">Bio Pvt. Ltd.</p>
          </div>
        </div>

        {/* Main Title & Features */}
        <div className="relative z-10 my-auto max-w-lg">
          <span className="text-xs font-bold text-emerald-400 uppercase tracking-widest bg-emerald-500/10 border border-emerald-500/20 px-3 py-1 rounded-full">
            Advancing Agricultural Research
          </span>
          <h1 className="text-5xl font-extrabold leading-tight text-white mt-6">
            Miklens <br />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-cyan-400">
              Trial Manager
            </span>
          </h1>

          <p className="mt-4 text-slate-400 text-lg leading-relaxed">
            Smart Trial Management. Accurate Results. Better Tomorrow.
          </p>

          <div className="mt-10 space-y-6">
            <FeatureItem 
              title="Field Trial Management" 
              description="Plan, execute and monitor trials seamlessly" 
            />
            <FeatureItem 
              title="Real-time Analytics" 
              description="Get real-time insights and advanced reports" 
            />
            <FeatureItem 
              title="Secure & Reliable" 
              description="Enterprise-grade security for your data" 
            />
          </div>
        </div>

        {/* Bottom Banner */}
        <div className="relative z-10 flex items-center gap-2 text-xs text-slate-500 bg-white/5 border border-white/5 px-4 py-2.5 rounded-xl w-fit">
          <ShieldCheck className="w-4 h-4 text-emerald-500" />
          <span>Trusted by Researchers. Powered by Innovation.</span>
        </div>
      </div>

      {/* Right Section - Login Card Container */}
      <div className="flex-1 flex flex-col justify-between items-center p-4 pt-14 sm:p-6 lg:p-10 relative overflow-y-auto overflow-x-hidden min-h-full">
        
        {/* Background Ambient Glows */}
        <div className="absolute top-20 left-20 w-96 h-96 bg-emerald-500/10 blur-[150px] rounded-full pointer-events-none"></div>
        <div className="absolute bottom-20 right-20 w-96 h-96 bg-cyan-500/10 blur-[150px] rounded-full pointer-events-none"></div>

        {/* Empty spacer for alignment */}
        <div className="hidden lg:block h-4"></div>

        {/* Main Login Card */}
        <div className="w-full max-w-lg backdrop-blur-xl bg-white/[0.03] border border-white/10 rounded-[28px] shadow-[0_0_50px_rgba(16,185,129,0.08)] p-6 sm:p-8 relative z-10 my-auto">
          
          {/* Animated Transparent MiklensBio Brand Logo */}
          <div className="flex justify-center mb-4 pt-2">
            <div className="flex flex-col items-center select-none animate-float group">
              <svg
                viewBox="0 0 120 100"
                className="w-24 h-20 sm:w-28 sm:h-24 overflow-visible drop-shadow-[0_6px_20px_rgba(115,197,170,0.35)] transition-transform duration-300 group-hover:scale-105"
                aria-label="MiklensBio Emblem"
              >
                <defs>
                  <clipPath id="miklens-leaf-circle-clip">
                    <circle cx="70" cy="38" r="28" />
                  </clipPath>
                </defs>
                {/* Blue Leaf Base */}
                <path
                  d="M16 20 H84 V86 H64 C37.5 86 16 64.5 16 38 Z"
                  fill="#1d5f94"
                />
                {/* Mint Circle */}
                <circle cx="70" cy="38" r="28" fill="#73c5aa" />
                {/* White Leaf Veins inside Mint Circle */}
                <g clipPath="url(#miklens-leaf-circle-clip)" fill="none" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round">
                  <path d="M42 12 C62 24 72 42 72 68" />
                  <path d="M70 46 C72 35 80 29 97 28" />
                  <path d="M70 8 V66" strokeWidth="2.8" />
                </g>
              </svg>
              <div className="text-center -mt-1">
                <div className="text-2xl sm:text-[28px] font-normal tracking-tight text-white leading-none drop-shadow-[0_2px_10px_rgba(255,255,255,0.2)]">
                  Miklens<span className="font-medium text-emerald-300">Bio</span>
                </div>
                <div className="text-[11px] sm:text-xs font-medium tracking-[0.18em] text-cyan-200/90 mt-1">
                  A New Hope
                </div>
              </div>
            </div>
          </div>

          <h2 className="text-center text-white text-3xl sm:text-4xl font-bold tracking-tight">
            Welcome Back
          </h2>

          <p className="text-center text-slate-400 mt-1.5 text-sm">
            Sign in to manage your trials.
          </p>

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            {biometricCandidate && (
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={biometricLoading}
                  onClick={handleBiometricLogin}
                  className="w-full py-3.5 px-4 rounded-2xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-300 font-semibold text-sm transition flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-50"
                >
                  <Fingerprint className="w-5 h-5" />
                  <span>
                    {biometricLoading
                      ? 'Verifying Biometric...'
                      : `Unlock with Fingerprint / Face (${biometricCandidate.email})`}
                  </span>
                </button>
                <div className="flex items-center gap-3 text-[11px] text-slate-500">
                  <div className="flex-1 h-px bg-white/10" />
                  <span>or sign in with password</span>
                  <div className="flex-1 h-px bg-white/10" />
                </div>
              </div>
            )}

            {error && (
              <div className="flex items-center gap-3 p-4 bg-red-950/40 border border-red-800/50 rounded-2xl">
                <AlertCircle className="w-5 h-5 text-red-400 flex-shrink-0" />
                <p className="text-sm text-red-300 font-medium">{error}</p>
              </div>
            )}

            {/* Email/Username field */}
            <div className="space-y-1.5">
              <label htmlFor="login-email" className="text-xs font-semibold text-slate-400 uppercase tracking-wider ml-1">Email Address</label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-4 flex items-center text-slate-500">
                  <User className="w-5 h-5" />
                </span>
                <input
                  id="login-email"
                  name="email"
                  type="text"
                  inputMode="email"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  className="w-full h-12 pl-12 pr-5 rounded-2xl bg-white/5 border border-white/10 text-white placeholder:text-slate-500 focus:border-emerald-400 focus:ring-4 focus:ring-emerald-500/10 outline-none transition-all"
                  placeholder="Enter your email address"
                />
              </div>
            </div>

            {/* Password field */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center px-1">
                <label htmlFor="login-password" className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Password</label>
                {firebaseEnabled && (
                  <button
                    type="button"
                    onClick={() => {
                      setForgotError('');
                      setForgotSuccess('');
                      setShowForgotModal(true);
                    }}
                    className="text-xs text-emerald-400 hover:text-emerald-300 font-semibold focus:outline-none transition-colors"
                  >
                    Forgot Password?
                  </button>
                )}
              </div>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-4 flex items-center text-slate-500">
                  <Lock className="w-5 h-5" />
                </span>
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="w-full h-12 pl-12 pr-12 rounded-2xl bg-white/5 border border-white/10 text-white placeholder:text-slate-500 focus:border-emerald-400 focus:ring-4 focus:ring-emerald-500/10 outline-none transition-all"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-4 flex items-center text-slate-500 hover:text-slate-300 transition-colors"
                  tabIndex="-1"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            {/* Login button */}
            <button
              type="submit"
              disabled={isLoading}
              className="w-full h-12 mt-2 rounded-2xl text-base font-semibold text-[#020617] bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 hover:scale-[1.01] active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <span>{isLoading ? 'Signing In...' : 'Sign In'}</span>
              <ArrowRight className="w-5 h-5" />
            </button>
          </form>

          {/* Reset Server connection settings button */}
          <div className="mt-6 pt-5 border-t border-white/5 flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={handleResetSettings}
              className="text-xs font-semibold text-slate-400 hover:text-emerald-400 transition-colors"
            >
              Reset Server Connection Settings
            </button>
            <div className="flex items-center gap-2 text-[10px] text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500/60" />
              <span>Secure Multi-User Authentication Active</span>
            </div>
          </div>
        </div>

        {/* Bottom copyright footer */}
        <div className="text-center text-xs text-slate-500 mt-6 relative z-10 w-full flex flex-col sm:flex-row justify-between items-center gap-2 px-6">
          <span>Version 3.0.0</span>
          <span>© 2026 Miklens Bio Pvt. Ltd. All rights reserved.</span>
        </div>
      </div>

      {/* Forgot Password Modal */}
      {showForgotModal && (
        <div className="fixed inset-0 z-[21000] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-[fadeIn_0.2s_ease-out]">
          <div className="bg-[#0b1329] border border-white/10 rounded-[32px] shadow-2xl w-full max-w-md p-6 space-y-4 relative animate-[modalPopIn_0.3s_ease-out]">
            <button
              onClick={() => setShowForgotModal(false)}
              className="absolute right-4 top-4 p-1.5 hover:bg-white/5 rounded-xl text-slate-400 hover:text-slate-200 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
            
            <div className="text-center pb-2">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-emerald-950/50 text-emerald-400 border border-emerald-800/30 mb-3 animate-[pulse_2s_infinite]">
                <Mail className="w-6 h-6" />
              </div>
              <h3 className="font-bold text-lg text-slate-100">Forgot Password</h3>
              <p className="text-xs text-slate-400 mt-1">Enter your registered email address below, and we'll send you a password reset link.</p>
            </div>

            <form onSubmit={handleForgotPasswordSubmit} className="space-y-4">
              {forgotError && (
                <div className="flex items-center gap-2.5 p-3 bg-red-950/40 border border-red-800/50 rounded-xl">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <p className="text-xs text-red-300 font-medium">{forgotError}</p>
                </div>
              )}
              {forgotSuccess && (
                <div className="flex items-center gap-2.5 p-3 bg-emerald-950/40 border border-emerald-800/50 rounded-xl">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <p className="text-xs text-emerald-300 font-medium">{forgotSuccess}</p>
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="forgot-password-email" className="block text-xs font-semibold text-slate-400 uppercase tracking-wider ml-1">Email Address</label>
                <input
                  id="forgot-password-email"
                  name="forgotEmail"
                  type="email"
                  autoComplete="email"
                  required
                  value={forgotEmail}
                  onChange={e => setForgotEmail(e.target.value)}
                  className="w-full px-4 py-2.5 bg-white/5 border border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-100 placeholder:text-slate-600 text-sm transition-all focus:bg-slate-950"
                  placeholder="e.g. user@example.com"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowForgotModal(false)}
                  className="px-4 py-2 text-sm font-semibold text-slate-400 hover:text-slate-200 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={forgotLoading}
                  className="px-5 py-2.5 bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-[#020617] font-bold rounded-xl text-sm disabled:opacity-50 transition-all cursor-pointer"
                >
                  {forgotLoading ? 'Sending...' : 'Send Reset Link'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// Subcomponents
function FeatureItem({ title, description }) {
  return (
    <div className="flex items-start gap-4">
      <div className="w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
        <Sprout className="w-5 h-5 text-emerald-400" />
      </div>
      <div>
        <h3 className="font-semibold text-white text-base leading-snug">{title}</h3>
        <p className="text-xs text-slate-400 mt-0.5">{description}</p>
      </div>
    </div>
  );
}


