import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Baby,
  Check,
  Lock,
  MapPin,
  QrCode,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type {
  ChildGender,
  ChildInput,
  Locale,
  PublicColonyDirectoryItem,
  PublicQrContext,
  TokenReceiptData,
} from '../types.ts';
import { apiClient } from '../lib/apiClient.ts';
import {
  calculateChildAge,
  formatISTDate,
  getCurrentISTDateString,
  validateIndianMobile,
} from '../lib/dateAge.ts';
import { t } from '../lib/i18n.ts';
import { buildColonyQrUrl, generateQrDataUrl } from '../lib/exportUtils.ts';
import { TokenReceiptView } from './TokenReceiptView.tsx';

interface ParentRegistrationFlowProps {
  initialQrToken: string | null;
  isLockedByUrlQr: boolean;
  refreshKey?: number;
  locale: Locale;
  onSelectQrToken: (qrToken: string | null) => void;
  onGoToLookup: () => void;
}

const EMPTY_CHILD = (): ChildInput => ({
  fullName: '',
  dateOfBirth: '',
  gender: 'Female',
});

export function ParentRegistrationFlow({
  initialQrToken,
  isLockedByUrlQr,
  refreshKey = 0,
  locale,
  onSelectQrToken,
  onGoToLookup,
}: ParentRegistrationFlowProps) {
  const copy = t(locale);
  const [directory, setDirectory] = useState<PublicColonyDirectoryItem[]>([]);
  const [directoryQrImages, setDirectoryQrImages] = useState<Record<string, string>>({});
  const [qrContext, setQrContext] = useState<PublicQrContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  // Registration steps: 1 = Parent Info, 2 = Children Info, 3 = Review & Consent
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [fatherName, setFatherName] = useState('');
  const [motherName, setMotherName] = useState('');
  const [mobile, setMobile] = useState('');
  const [numChildren, setNumChildren] = useState<number>(1);
  const [children, setChildren] = useState<ChildInput[]>([EMPTY_CHILD()]);
  const [consentAccepted, setConsentAccepted] = useState(false);

  const [formError, setFormError] = useState<string | null>(null);
  const [duplicateAlert, setDuplicateAlert] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [issuedReceipt, setIssuedReceipt] = useState<TokenReceiptData | null>(null);

  const todayIST = qrContext?.session.sessionDate || getCurrentISTDateString();

  // Load colony directory when no QR token selected, or load locked QR context
  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);

    const loadData = async (attempt = 0) => {
      try {
        if (initialQrToken) {
          const ctx = await apiClient.getQrContext(initialQrToken);
          if (!active) return;
          setQrContext(ctx);
          setLoading(false);
        } else {
          setQrContext(null);
          const res = await apiClient.getPublicColonies();
          if (!active) return;
          setDirectory(res.colonies);
          setLoading(false);
          const qrMap: Record<string, string> = {};
          for (const item of res.colonies) {
            try {
              qrMap[item.qrToken] = await generateQrDataUrl(buildColonyQrUrl(item.qrToken), 160);
            } catch {
              // ignore individual QR preview failure
            }
          }
          if (active) setDirectoryQrImages(qrMap);
        }
      } catch (err) {
        if (!active) return;
        const status = (err as Error & { status?: number }).status;
        // Retry once automatically on transient restart/network errors
        if (attempt === 0 && (!status || status >= 500 || (!initialQrToken && status === 404))) {
          setTimeout(() => {
            if (active) void loadData(1);
          }, 900);
          return;
        }
        setQrContext(null);
        setLoadError(
          err instanceof Error
            ? err.message
            : initialQrToken
              ? 'Unable to load QR registration centre.'
              : 'Unable to load vaccination centres.',
        );
        setLoading(false);
      }
    };

    void loadData(0);

    return () => {
      active = false;
    };
  }, [initialQrToken, refreshKey, retryTick]);

  const handleNumChildrenChange = (count: number) => {
    const clamped = Math.min(5, Math.max(1, count));
    setNumChildren(clamped);
    setChildren((prev) => {
      if (prev.length === clamped) return prev;
      if (prev.length < clamped) {
        return [...prev, ...Array.from({ length: clamped - prev.length }, () => EMPTY_CHILD())];
      }
      return prev.slice(0, clamped);
    });
  };

  const updateChild = (index: number, patch: Partial<ChildInput>) => {
    setChildren((prev) => prev.map((c, idx) => (idx === index ? { ...c, ...patch } : c)));
  };

  const validateParentStep = (): boolean => {
    setFormError(null);
    if (fatherName.trim().length < 2) {
      setFormError(locale === 'te' ? 'తండ్రి పూర్తి పేరు నమోదు చేయండి.' : "Please enter Father's Full Name (at least 2 characters).");
      return false;
    }
    if (motherName.trim().length < 2) {
      setFormError(locale === 'te' ? 'తల్లి పూర్తి పేరు నమోదు చేయండి.' : "Please enter Mother's Full Name (at least 2 characters).");
      return false;
    }
    if (!validateIndianMobile(mobile)) {
      setFormError(
        locale === 'te'
          ? 'సరైన 10 అంకెల మొబైల్ నంబర్ నమోదు చేయండి (6-9తో ప్రారంభం).'
          : 'Please enter a valid 10-digit mobile number starting with 6, 7, 8, or 9.',
      );
      return false;
    }
    if (numChildren < 1 || numChildren > 5) {
      setFormError('Please select between 1 and 5 children.');
      return false;
    }
    return true;
  };

  const validateChildrenStep = (): boolean => {
    setFormError(null);
    for (let i = 0; i < children.length; i++) {
      const ch = children[i];
      if (ch.fullName.trim().length < 2) {
        setFormError(`Child #${i + 1}: Please enter the child's full name.`);
        return false;
      }
      if (!ch.dateOfBirth) {
        setFormError(`Child #${i + 1}: Please enter Date of Birth.`);
        return false;
      }
      const age = calculateChildAge(ch.dateOfBirth, todayIST);
      if (age.isFuture) {
        setFormError(`Child #${i + 1}: ${copy.futureDobError}`);
        return false;
      }
      if (!age.valid) {
        setFormError(`Child #${i + 1}: Please enter a valid Date of Birth.`);
        return false;
      }
    }
    return true;
  };

  const handleSubmit = async () => {
    setFormError(null);
    setDuplicateAlert(null);
    if (!qrContext) return;
    if (!consentAccepted) {
      setFormError(copy.consentRequired);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiClient.registerFamilyPublic({
        qrToken: qrContext.qrCode.qrToken,
        fatherName: fatherName.trim(),
        motherName: motherName.trim(),
        mobile: mobile.trim(),
        children: children.map((c) => ({
          fullName: c.fullName.trim(),
          dateOfBirth: c.dateOfBirth,
          gender: c.gender,
        })),
        consentAccepted: true,
        consentText: copy.consentText,
        locale,
      });
      setIssuedReceipt(res.receipt);
    } catch (err) {
      const typed = err as Error & { code?: string };
      if (typed.code === 'DUPLICATE_REGISTRATION') {
        setDuplicateAlert(typed.message);
      } else {
        setFormError(typed.message || 'Registration failed. Please check your details and try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const resetFormForAnotherFamily = () => {
    setIssuedReceipt(null);
    setStep(1);
    setFatherName('');
    setMotherName('');
    setMobile('');
    setNumChildren(1);
    setChildren([EMPTY_CHILD()]);
    setConsentAccepted(false);
    setFormError(null);
    setDuplicateAlert(null);
    // Refresh session capacity silently
    if (initialQrToken) {
      apiClient
        .getQrContext(initialQrToken)
        .then(setQrContext)
        .catch(() => {});
    }
  };

  if (issuedReceipt) {
    return (
      <TokenReceiptView
        receipt={issuedReceipt}
        locale={locale}
        autoDownloadImage={true}
        onRegisterAnother={resetFormForAnotherFamily}
      />
    );
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white" />
        <div className="grid gap-4 md:grid-cols-3">
          <div className="h-44 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          <div className="h-44 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          <div className="h-44 animate-pulse rounded-2xl border border-slate-200 bg-white" />
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
        <AlertCircle className="mx-auto h-10 w-10 text-rose-600" aria-hidden="true" />
        <h2 className="mt-3 font-display text-lg font-bold text-slate-900">
          {initialQrToken ? 'QR Code Unavailable' : 'Unable to Load Vaccination Centres'}
        </h2>
        <p className="mt-1.5 text-sm text-slate-600">{loadError}</p>
        <button
          type="button"
          onClick={() => {
            if (initialQrToken) {
              onSelectQrToken(null);
            } else {
              setRetryTick((n) => n + 1);
            }
          }}
          className="mt-5 min-h-[44px] rounded-xl bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900"
        >
          {initialQrToken ? 'View Active Centres' : 'Reload Active Centres'}
        </button>
      </div>
    );
  }

  // Step 1/2 Entry: If no QR code has been scanned yet, show active colony QR centres
  if (!qrContext) {
    return (
      <div className="space-y-8">
        <section className="rounded-2xl border border-emerald-200/80 bg-white p-6 sm:p-8">
          <div className="max-w-3xl">
            <p className="text-xs font-semibold tracking-wide text-emerald-800">
              {copy.brandName} · {copy.brandSubtitle}
            </p>
            <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
              {copy.heroTitle}
            </h1>
            <p className="mt-3 text-base leading-relaxed text-slate-600">{copy.heroDesc}</p>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
              <span>{copy.todaySession}: <strong className="font-mono-tabular text-slate-800">{formatISTDate(todayIST)}</strong></span>
              <span aria-hidden="true">·</span>
              <span>Daily Tokens: <strong className="font-mono-tabular text-slate-800">001 – 100</strong></span>
              <span aria-hidden="true">·</span>
              <span>Zero Aadhaar Required</span>
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                {copy.selectColonyTitle}
              </h2>
              <p className="mt-1 text-sm text-slate-600">{copy.selectColonyHint}</p>
            </div>
          </div>

          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {directory.map((item) => {
              const isFull = item.remainingCapacity <= 0;
              const isClosed = item.sessionStatus === 'closed';
              return (
                <article
                  key={item.colony.id}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 transition-colors hover:border-emerald-300"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-mono-tabular text-xs font-medium text-emerald-800">
                          {item.colony.code} · {item.colony.wardNumber || item.colony.district}
                        </p>
                        <h3 className="mt-1 font-display text-lg font-bold text-slate-900">
                          {locale === 'te' && item.colony.nameTelugu
                            ? item.colony.nameTelugu
                            : item.colony.name}
                        </h3>
                        <p className="mt-1 text-xs text-slate-600">
                          {item.colony.vaccinationCentre}
                        </p>
                      </div>
                      {directoryQrImages[item.qrToken] ? (
                        <img
                          src={directoryQrImages[item.qrToken]}
                          alt={`QR code for ${item.colony.name}`}
                          className="h-16 w-16 shrink-0 rounded-lg border border-slate-200 p-1"
                        />
                      ) : (
                        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50">
                          <QrCode className="h-7 w-7 text-emerald-800" aria-hidden="true" />
                        </div>
                      )}
                    </div>

                    <div className="mt-4 grid grid-cols-2 divide-x divide-slate-100 rounded-xl bg-slate-50 py-2.5 text-center">
                      <div>
                        <p className="text-[11px] text-slate-500">{copy.remainingTokens}</p>
                        <p className="font-mono-tabular mt-0.5 text-base font-bold text-slate-900">
                          {item.remainingCapacity} / {item.colony.dailyLimit}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500">Queue Status</p>
                        <p
                          className={`mt-0.5 text-sm font-semibold ${
                            isClosed
                              ? 'text-slate-600'
                              : isFull
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {isClosed ? 'Closed Today' : isFull ? 'Limit Reached' : 'Open Now'}
                        </p>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onSelectQrToken(item.qrToken)}
                    className="mt-5 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-900"
                  >
                    <QrCode className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Open Colony Registration</span>
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  // Colony is selected/locked via QR code
  const sessionClosed = qrContext.session.status === 'closed';
  const limitReached = qrContext.session.remainingCapacity <= 0;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Locked Colony Context Header */}
      <section className="rounded-2xl border border-emerald-200 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-800">
              <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{qrContext.colony.vaccinationCentre}</span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-extrabold text-slate-900">
              {locale === 'te' && qrContext.colony.nameTelugu
                ? qrContext.colony.nameTelugu
                : qrContext.colony.name}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1 text-emerald-900">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                {copy.colonyLockedNote}
              </span>
            </div>
          </div>

          <div className="flex flex-col items-end text-right">
            <span className="text-xs text-slate-500">{copy.todaySession}</span>
            <span className="font-mono-tabular text-sm font-bold text-slate-900">
              {formatISTDate(qrContext.session.sessionDate)}
            </span>
            <span className="font-mono-tabular mt-1 text-xs font-semibold text-emerald-800">
              {copy.remainingTokens}: {qrContext.session.remainingCapacity} /{' '}
              {qrContext.session.dailyLimit}
            </span>
          </div>
        </div>

        {!isLockedByUrlQr && (
          <div className="mt-4 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => onSelectQrToken(null)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-emerald-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Switch demo colony QR</span>
            </button>
          </div>
        )}
      </section>

      {/* Blocked states: Session Closed or Daily Limit 100 Reached */}
      {sessionClosed ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <AlertCircle className="mx-auto h-10 w-10 text-slate-500" aria-hidden="true" />
          <h2 className="mt-3 font-display text-xl font-bold text-slate-900">
            {copy.sessionClosedTitle}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600">
            {copy.sessionClosedDesc}
          </p>
        </div>
      ) : limitReached ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-8 text-center">
          <AlertCircle className="mx-auto h-10 w-10 text-amber-700" aria-hidden="true" />
          <h2 className="mt-3 font-display text-xl font-bold text-amber-950">
            {copy.dailyLimitReachedTitle}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-amber-900/90">
            {copy.dailyLimitReachedDesc}
          </p>
        </div>
      ) : (
        <>
          {/* Progress Stepper */}
          <nav aria-label="Registration steps" className="grid grid-cols-3 gap-2">
            {[
              { id: 1 as const, label: copy.stepParent },
              { id: 2 as const, label: copy.stepChildren },
              { id: 3 as const, label: copy.stepReview },
            ].map((item) => {
              const active = step === item.id;
              const completed = step > item.id;
              return (
                <div
                  key={item.id}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-3 text-xs font-semibold transition-colors sm:px-4 sm:text-sm ${
                    active
                      ? 'border-emerald-700 bg-emerald-800 text-white'
                      : completed
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-white text-slate-500'
                  }`}
                >
                  <span
                    className={`font-mono-tabular flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      active
                        ? 'bg-white text-emerald-900'
                        : completed
                          ? 'bg-emerald-700 text-white'
                          : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {completed ? <Check className="h-3.5 w-3.5" /> : item.id}
                  </span>
                  <span className="truncate">{item.label}</span>
                </div>
              );
            })}
          </nav>

          {/* Validation & Duplicate Alerts */}
          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900"
            >
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
              <p>{formError}</p>
            </div>
          )}

          {duplicateAlert && (
            <div
              role="alert"
              className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
                <p className="font-medium">{duplicateAlert}</p>
              </div>
              <button
                type="button"
                onClick={onGoToLookup}
                className="min-h-[44px] rounded-lg bg-amber-800 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-900"
              >
                {copy.lookupBtn}
              </button>
            </div>
          )}

          {/* STEP 1: Parent Details */}
          {step === 1 && (
            <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-4">
                <Users className="h-5 w-5 text-emerald-800" aria-hidden="true" />
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {copy.stepParent}
                </h2>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label htmlFor="father-name" className="block text-sm font-semibold text-slate-800">
                    {copy.fatherName} <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="father-name"
                    type="text"
                    autoComplete="name"
                    value={fatherName}
                    onChange={(e) => setFatherName(e.target.value)}
                    placeholder="e.g. Ramesh Kumar"
                    className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-4 text-base text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                  />
                </div>

                <div>
                  <label htmlFor="mother-name" className="block text-sm font-semibold text-slate-800">
                    {copy.motherName} <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="mother-name"
                    type="text"
                    value={motherName}
                    onChange={(e) => setMotherName(e.target.value)}
                    placeholder="e.g. Sunitha Devi"
                    className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-4 text-base text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="parent-mobile" className="block text-sm font-semibold text-slate-800">
                  {copy.parentMobile} <span className="text-rose-600">*</span>
                </label>
                <div className="mt-1.5 flex items-center">
                  <span className="font-mono-tabular flex min-h-[48px] items-center rounded-l-xl border border-r-0 border-slate-300 bg-slate-50 px-3.5 text-sm font-semibold text-slate-600">
                    +91
                  </span>
                  <input
                    id="parent-mobile"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder={copy.mobilePlaceholder}
                    className="font-mono-tabular min-h-[48px] w-full rounded-r-xl border border-slate-300 bg-white px-4 text-base text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                  />
                </div>
              </div>

              <div>
                <span className="block text-sm font-semibold text-slate-800">
                  {copy.numChildren} (1–5) <span className="text-rose-600">*</span>
                </span>
                <div className="mt-2 grid grid-cols-5 gap-2.5">
                  {[1, 2, 3, 4, 5].map((count) => {
                    const selected = numChildren === count;
                    return (
                      <button
                        key={count}
                        type="button"
                        onClick={() => handleNumChildrenChange(count)}
                        className={`font-mono-tabular min-h-[52px] rounded-xl border text-lg font-bold transition-colors ${
                          selected
                            ? 'border-emerald-800 bg-emerald-800 text-white'
                            : 'border-slate-300 bg-white text-slate-800 hover:border-emerald-400 hover:bg-emerald-50/40'
                        }`}
                      >
                        {count}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    if (validateParentStep()) setStep(2);
                  }}
                  className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 px-6 py-3 text-base font-semibold text-white transition-colors hover:bg-emerald-900"
                >
                  <span>
                    {copy.continue}: {copy.stepChildren}
                  </span>
                  <ArrowRight className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: Children Details */}
          {step === 2 && (
            <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <Baby className="h-5 w-5 text-emerald-800" aria-hidden="true" />
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    {copy.stepChildren} ({children.length})
                  </h2>
                </div>
                <span className="text-xs text-slate-500">Today: {formatISTDate(todayIST)}</span>
              </div>

              <div className="space-y-6 divide-y divide-slate-200">
                {children.map((child, idx) => {
                  const age = calculateChildAge(child.dateOfBirth, todayIST);
                  return (
                    <div key={idx} className={idx > 0 ? 'pt-6' : ''}>
                      <h3 className="font-display text-base font-bold text-emerald-900">
                        {copy.childHeading} {idx + 1}
                      </h3>

                      <div className="mt-3 grid gap-4 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                          <label
                            htmlFor={`child-name-${idx}`}
                            className="block text-sm font-semibold text-slate-800"
                          >
                            {copy.childFullName} <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id={`child-name-${idx}`}
                            type="text"
                            value={child.fullName}
                            onChange={(e) => updateChild(idx, { fullName: e.target.value })}
                            placeholder="e.g. Aarav Kumar"
                            className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-4 text-base text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`child-dob-${idx}`}
                            className="block text-sm font-semibold text-slate-800"
                          >
                            {copy.childDob} <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id={`child-dob-${idx}`}
                            type="date"
                            max={todayIST}
                            value={child.dateOfBirth}
                            onChange={(e) => updateChild(idx, { dateOfBirth: e.target.value })}
                            className="font-mono-tabular mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-4 text-base text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                          />
                          {child.dateOfBirth && (
                            <p
                              className={`mt-1.5 text-sm font-semibold ${
                                age.isFuture ? 'text-rose-600' : 'text-emerald-800'
                              }`}
                            >
                              {age.isFuture
                                ? copy.futureDobError
                                : `${copy.calculatedAge}: ${locale === 'te' ? age.labelTe : age.labelEn}`}
                            </p>
                          )}
                        </div>

                        <div>
                          <span className="block text-sm font-semibold text-slate-800">
                            {copy.childGender} <span className="text-rose-600">*</span>
                          </span>
                          <div className="mt-1.5 grid grid-cols-3 gap-2">
                            {(
                              [
                                { value: 'Male', label: copy.male },
                                { value: 'Female', label: copy.female },
                                { value: 'Other', label: copy.other },
                              ] as Array<{ value: ChildGender; label: string }>
                            ).map((g) => (
                              <button
                                key={g.value}
                                type="button"
                                onClick={() => updateChild(idx, { gender: g.value })}
                                className={`min-h-[48px] rounded-xl border px-2 text-xs font-semibold transition-colors sm:text-sm ${
                                  child.gender === g.value
                                    ? 'border-emerald-800 bg-emerald-800 text-white'
                                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                {g.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setFormError(null);
                    setStep(1);
                  }}
                  className="flex min-h-[50px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>{copy.back}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (validateChildrenStep()) setStep(3);
                  }}
                  className="flex min-h-[50px] items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900"
                >
                  <span>{copy.stepReview}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: Review & Submit with Mandatory Consent */}
          {step === 3 && (
            <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
              <div className="border-b border-slate-100 pb-4">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {copy.reviewTitle}
                </h2>
                <p className="mt-1 text-sm text-slate-600">{copy.reviewSubtitle}</p>
              </div>

              {/* Parent Summary */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">{copy.stepParent}</h3>
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="text-xs font-semibold text-emerald-800 underline underline-offset-2 hover:text-emerald-950"
                  >
                    {copy.edit}
                  </button>
                </div>
                <div className="grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-3">
                  <div>
                    <p className="text-xs text-slate-500">{copy.fatherName}</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{fatherName}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{copy.motherName}</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{motherName}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Mobile Number</p>
                    <p className="font-mono-tabular mt-0.5 font-semibold text-slate-900">
                      +91 {mobile}
                    </p>
                  </div>
                </div>
              </div>

              {/* Children Summary */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">
                    {copy.stepChildren} ({children.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="text-xs font-semibold text-emerald-800 underline underline-offset-2 hover:text-emerald-950"
                  >
                    {copy.edit}
                  </button>
                </div>
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                  {children.map((ch, idx) => {
                    const age = calculateChildAge(ch.dateOfBirth, todayIST);
                    return (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                      >
                        <div>
                          <p className="font-semibold text-slate-900">
                            {idx + 1}. {ch.fullName}
                          </p>
                          <p className="text-xs text-slate-500">
                            {ch.gender} · DOB {formatISTDate(ch.dateOfBirth)}
                          </p>
                        </div>
                        <span className="font-semibold text-emerald-800">
                          {locale === 'te' ? age.labelTe : age.labelEn}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Mandatory Parent Consent Checkbox */}
              <label className="flex cursor-pointer items-start gap-3.5 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(e) => setConsentAccepted(e.target.checked)}
                  className="mt-1 h-5 w-5 shrink-0 rounded border-emerald-600 text-emerald-800 focus:ring-emerald-700"
                />
                <span className="text-sm leading-relaxed text-slate-800">
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-950">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    Parent Consent Required:
                  </span>{' '}
                  {copy.consentText}
                </span>
              </label>

              <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  disabled={submitting}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>{copy.back}</span>
                </button>
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={submitting}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-emerald-800 px-6 text-base font-semibold text-white transition-colors hover:bg-emerald-900 disabled:opacity-60 sm:col-span-2"
                >
                  <span>{submitting ? copy.submitting : copy.submitRegistration}</span>
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
