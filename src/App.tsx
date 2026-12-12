import { useEffect, useState } from 'react';
import { LogOut, Shield } from 'lucide-react';
import type { Locale, StaffUser } from './types.ts';
import { apiClient } from './lib/apiClient.ts';
import { t } from './lib/i18n.ts';
import { ParentRegistrationFlow } from './components/ParentRegistrationFlow.tsx';
import { TokenLookupView } from './components/TokenLookupView.tsx';
import { StaffAuthGate } from './components/StaffAuthGate.tsx';
import { AshaQueueDashboard } from './components/AshaQueueDashboard.tsx';
import { AdminModules } from './components/AdminModules.tsx';

type AppRoute = 'register' | 'lookup' | 'staff';
type StaffMode = 'queue' | 'admin';

export default function App() {
  const [route, setRoute] = useState<AppRoute>('register');
  const [locale, setLocale] = useState<Locale>('en');
  const [qrToken, setQrToken] = useState<string | null>(null);
  const [isLockedByUrlQr, setIsLockedByUrlQr] = useState(false);
  const [registerRefreshKey, setRegisterRefreshKey] = useState(0);

  const [staffUser, setStaffUser] = useState<StaffUser | null>(null);
  const [staffMode, setStaffMode] = useState<StaffMode>('queue');

  // Detect scanned QR URL query parameter (`/?qr=...`) on load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const scannedQr = params.get('qr')?.trim();
    if (scannedQr) {
      setQrToken(scannedQr);
      setIsLockedByUrlQr(true);
      setRoute('register');
    }
  }, []);

  const copy = t(locale);

  const handleLogout = async () => {
    await apiClient.logoutStaff();
    setStaffUser(null);
    setStaffMode('queue');
  };

  const handleSelectQrFromDirectory = (nextToken: string | null) => {
    setQrToken(nextToken);
    setIsLockedByUrlQr(false);
    if (nextToken === null) {
      const url = new URL(window.location.href);
      if (url.searchParams.has('qr')) {
        url.searchParams.delete('qr');
        window.history.replaceState({}, '', url.pathname + url.search);
      }
      setRegisterRefreshKey((k) => k + 1);
    }
    setRoute('register');
  };

  const handleOpenRegisterNav = () => {
    if (!isLockedByUrlQr) {
      setQrToken(null);
      setRegisterRefreshKey((k) => k + 1);
    }
    setRoute('register');
  };

  const canAccessAdminPanel =
    staffUser?.role === 'super_admin' || staffUser?.role === 'supervisor';

  return (
    <div className="flex min-h-screen flex-col bg-[#F6F9F7] text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="no-print sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zone 1: Single-line Brand Wordmark with Application Logo */}
          <button
            type="button"
            onClick={handleOpenRegisterNav}
            className="flex items-center gap-2.5 font-display text-lg font-extrabold tracking-tight text-emerald-900 whitespace-nowrap shrink-0"
          >
            <img
              src="/assets/aistudio/balcare_fa3e2bcf.png"
              alt="BalSeva"
              className="h-9 w-9 shrink-0 rounded-full object-contain"
            />
            <span>BalSeva</span>
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-6 text-sm font-semibold text-slate-600 md:flex"
          >
            <button
              type="button"
              onClick={handleOpenRegisterNav}
              className={`transition-colors whitespace-nowrap shrink-0 ${
                route === 'register'
                  ? 'text-emerald-800 underline decoration-2 underline-offset-8'
                  : 'hover:text-slate-900'
              }`}
            >
              {copy.navParent}
            </button>
            <button
              type="button"
              onClick={() => setRoute('lookup')}
              className={`transition-colors whitespace-nowrap shrink-0 ${
                route === 'lookup'
                  ? 'text-emerald-800 underline decoration-2 underline-offset-8'
                  : 'hover:text-slate-900'
              }`}
            >
              {copy.navLookup}
            </button>
            <button
              type="button"
              onClick={() => setRoute('staff')}
              className={`transition-colors whitespace-nowrap shrink-0 ${
                route === 'staff'
                  ? 'text-emerald-800 underline decoration-2 underline-offset-8'
                  : 'hover:text-slate-900'
              }`}
            >
              {copy.navStaff}
            </button>
          </nav>

          {/* Zone 3: Single primary action (Language Toggle) */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setLocale((prev) => (prev === 'en' ? 'te' : 'en'))}
              className="min-h-[40px] rounded-xl bg-emerald-800 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-900 whitespace-nowrap shrink-0"
            >
              {locale === 'en' ? 'తెలుగు' : 'English'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 pb-24 sm:px-6 sm:py-8 md:pb-12">
        {route === 'register' && (
          <ParentRegistrationFlow
            initialQrToken={qrToken}
            isLockedByUrlQr={isLockedByUrlQr}
            refreshKey={registerRefreshKey}
            locale={locale}
            onSelectQrToken={handleSelectQrFromDirectory}
            onGoToLookup={() => setRoute('lookup')}
          />
        )}

        {route === 'lookup' && (
          <TokenLookupView
            locale={locale}
            onStartRegistration={() => setRoute('register')}
          />
        )}

        {route === 'staff' && (
          <>
            {!staffUser ? (
              <StaffAuthGate
                onAuthenticated={(u) => {
                  setStaffUser(u);
                  setStaffMode('queue');
                }}
              />
            ) : (
              <div className="space-y-6">
                {/* Staff Session Workspace Bar */}
                <div className="no-print flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-200/80 bg-white px-5 py-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-900 text-white">
                      <Shield className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="font-display text-sm font-bold text-slate-900">
                        {staffUser.fullName}
                      </p>
                      <p className="text-xs text-slate-500">
                        {staffUser.role.replace('_', ' ')} · {staffUser.email}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
                      <button
                        type="button"
                        onClick={() => setStaffMode('queue')}
                        className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                          staffMode === 'queue'
                            ? 'bg-emerald-800 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        ASHA Queue Desk
                      </button>
                      {canAccessAdminPanel && (
                        <button
                          type="button"
                          onClick={() => setStaffMode('admin')}
                          className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                            staffMode === 'admin'
                              ? 'bg-emerald-800 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Admin &amp; Reports
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleLogout}
                      className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>

                {staffMode === 'queue' ? (
                  <AshaQueueDashboard user={staffUser} />
                ) : (
                  <AdminModules
                    user={staffUser}
                    onOpenQrLink={(token) => {
                      setQrToken(token);
                      setIsLockedByUrlQr(false);
                      setRoute('register');
                    }}
                  />
                )}
              </div>
            )}
          </>
        )}
      </main>

      {/* Compact Mobile Thumb-Zone Bottom Navigation (<= 15% viewport height) */}
      <nav
        aria-label="Mobile navigation"
        className="no-print fixed bottom-0 left-0 right-0 z-30 grid h-14 grid-cols-3 border-t border-slate-200 bg-white/95 backdrop-blur-md md:hidden"
      >
        {[
          { id: 'register' as const, label: 'Register' },
          { id: 'lookup' as const, label: 'My Token' },
          { id: 'staff' as const, label: 'Staff' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => (item.id === 'register' ? handleOpenRegisterNav() : setRoute(item.id))}
            className={`flex items-center justify-center text-xs font-semibold transition-colors ${
              route === item.id ? 'bg-emerald-50 text-emerald-900' : 'text-slate-600'
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {/* Quiet Footer */}
      <footer className="no-print hidden border-t border-slate-200 bg-white py-5 text-xs text-slate-500 md:block">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-6">
          <span className="inline-flex items-center gap-2">
            <img
              src="/assets/aistudio/balcare_fa3e2bcf.png"
              alt="BalSeva"
              className="h-5 w-5 rounded-full object-contain"
            />
            <span>BalSeva – Digital Child Welfare Services · ASHA Smart Vaccination Queue</span>
          </span>
          <span>Indian Standard Time (Asia/Kolkata) · Daily Token Reset at 001</span>
        </div>
      </footer>
    </div>
  );
}
