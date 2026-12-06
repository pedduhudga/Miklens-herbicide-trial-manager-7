import React from 'react';
import { Shield } from 'lucide-react';
import TopBar from '../components/TopBar.jsx';
import SecuritySettings from '../components/SecuritySettings.jsx';

export default function Security({ onMenuClick }) {
  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50">
      <TopBar title="Account Security" onMenuClick={onMenuClick} />

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-4xl mx-auto space-y-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 flex items-start gap-3.5 shadow-2xs">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-800">Account Security &amp; 2FA</h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Manage Authenticator App 2FA (TOTP), single-use backup recovery codes, Email OTP alerts for new devices, and trusted device sessions. Sessions automatically lock after 15 minutes of inactivity.
              </p>
            </div>
          </div>

          <SecuritySettings />
        </div>
      </div>
    </div>
  );
}
