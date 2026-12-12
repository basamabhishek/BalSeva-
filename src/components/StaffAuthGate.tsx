import { useEffect, useState } from 'react';
import { AlertCircle, KeyRound, ShieldCheck, UserPlus } from 'lucide-react';
import type { StaffUser } from '../types.ts';
import { apiClient } from '../lib/apiClient.ts';
import { validateIndianMobile } from '../lib/dateAge.ts';

interface StaffAuthGateProps {
  onAuthenticated: (user: StaffUser) => void;
}

export function StaffAuthGate({ onAuthenticated }: StaffAuthGateProps) {
  const [checking, setChecking] = useState(true);
  const [adminClaimed, setAdminClaimed] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Claim first admin form
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    apiClient
      .getAuthStatus()
      .then((res) => {
        setAdminClaimed(res.adminClaimed);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to reach authentication server.');
      })
      .finally(() => setChecking(false));
  }, []);

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (fullName.trim().length < 2) {
      setError('Please enter the Super Administrator full name.');
      return;
    }
    if (!validateIndianMobile(mobile)) {
      setError('Please enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }

    setSubmitting(true);
    try {
      const user = await apiClient.claimFirstAdmin({
        fullName: fullName.trim(),
        email: email.trim(),
        mobile: mobile.trim(),
        password,
      });
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await apiClient.loginStaff(email.trim(), password);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  if (checking) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-8">
        <div className="h-6 w-48 animate-pulse rounded bg-slate-100" />
        <div className="mt-4 h-12 animate-pulse rounded-xl bg-slate-100" />
        <div className="mt-3 h-12 animate-pulse rounded-xl bg-slate-100" />
      </div>
    );
  }

  if (!adminClaimed) {
    return (
      <div className="mx-auto max-w-lg">
        <form
          onSubmit={handleClaimAdmin}
          className="space-y-5 rounded-2xl border border-emerald-200 bg-white p-6 sm:p-8"
        >
          <div className="flex items-start gap-3.5">
            <img
              src="/assets/aistudio/balcare_fa3e2bcf.png"
              alt="BalSeva Logo"
              className="h-12 w-12 shrink-0 rounded-full border border-slate-200 bg-white p-1 object-contain"
            />
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                <span>First-Time Installation Setup</span>
              </div>
              <h1 className="mt-1 font-display text-2xl font-bold text-slate-900">
                Create Super Administrator Account
              </h1>
            </div>
          </div>
          <p className="text-sm leading-relaxed text-slate-600">
            Set up the primary District Super Administrator credentials. This one-time setup locks
            automatically once claimed. Afterwards, you can create ASHA Worker and Supervisor
            accounts inside the Administrator Dashboard.
          </p>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              <p>{error}</p>
            </div>
          )}

          <div>
            <label htmlFor="claim-name" className="block text-sm font-semibold text-slate-800">
              Full Name
            </label>
            <input
              id="claim-name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Dr. Kavitha Reddy"
              className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="claim-email" className="block text-sm font-semibold text-slate-800">
                Official Email
              </label>
              <input
                id="claim-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@balseva.org"
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>

            <div>
              <label htmlFor="claim-mobile" className="block text-sm font-semibold text-slate-800">
                Mobile Number
              </label>
              <input
                id="claim-mobile"
                type="tel"
                required
                maxLength={10}
                value={mobile}
                onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                placeholder="9876543210"
                className="font-mono-tabular mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>
          </div>

          <div>
            <label htmlFor="claim-pass" className="block text-sm font-semibold text-slate-800">
              Administrator Password (min 8 characters)
            </label>
            <input
              id="claim-pass"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Choose a strong password"
              className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 px-5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>{submitting ? 'Creating Account...' : 'Claim Super Admin & Open Dashboard'}</span>
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md">
      <form
        onSubmit={handleLogin}
        className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8"
      >
        <div className="flex items-start gap-3.5">
          <img
            src="/assets/aistudio/balcare_fa3e2bcf.png"
            alt="BalSeva Logo"
            className="h-12 w-12 shrink-0 rounded-full border border-slate-200 bg-white p-1 object-contain"
          />
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>Authorized Healthcare Personnel Only</span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold text-slate-900">
              ASHA &amp; Administrator Sign In
            </h1>
          </div>
        </div>
        <p className="text-sm text-slate-600">
          Sign in with your Super Administrator, Supervisor, or ASHA Worker credentials.
        </p>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <p>{error}</p>
          </div>
        )}

        <div>
          <label htmlFor="staff-email" className="block text-sm font-semibold text-slate-800">
            Email Address
          </label>
          <input
            id="staff-email"
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="worker@balseva.org"
            className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
          />
        </div>

        <div>
          <label htmlFor="staff-password" className="block text-sm font-semibold text-slate-800">
            Password
          </label>
          <input
            id="staff-password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter password"
            className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 px-5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
        >
          <span>{submitting ? 'Signing In...' : 'Sign In to Dashboard'}</span>
        </button>
      </form>
    </div>
  );
}
