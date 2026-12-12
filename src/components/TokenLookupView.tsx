import { useEffect, useState } from 'react';
import { AlertCircle, Search } from 'lucide-react';
import type { Locale, PublicColonyDirectoryItem, TokenReceiptData } from '../types.ts';
import { apiClient } from '../lib/apiClient.ts';
import { validateIndianMobile } from '../lib/dateAge.ts';
import { t } from '../lib/i18n.ts';
import { TokenReceiptView } from './TokenReceiptView.tsx';

interface TokenLookupViewProps {
  locale: Locale;
  onStartRegistration: () => void;
}

export function TokenLookupView({ locale, onStartRegistration }: TokenLookupViewProps) {
  const copy = t(locale);
  const [mobile, setMobile] = useState('');
  const [referenceCode, setReferenceCode] = useState('');
  const [qrToken, setQrToken] = useState('');
  const [colonies, setColonies] = useState<PublicColonyDirectoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<TokenReceiptData | null>(null);

  useEffect(() => {
    apiClient
      .getPublicColonies()
      .then((res) => {
        setColonies(res.colonies);
        if (res.colonies.length > 0) setQrToken(res.colonies[0].qrToken);
      })
      .catch(() => {});
  }, []);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!validateIndianMobile(mobile)) {
      setError('Please enter your 10-digit registered mobile number.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiClient.lookupOwnToken({
        mobile: mobile.trim(),
        referenceCode: referenceCode.trim() || undefined,
        qrToken: referenceCode.trim() ? undefined : qrToken || undefined,
      });
      setReceipt(res.receipt);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to find your token.');
    } finally {
      setLoading(false);
    }
  };

  if (receipt) {
    return (
      <TokenReceiptView
        receipt={receipt}
        locale={locale}
        onRegisterAnother={() => {
          setReceipt(null);
          onStartRegistration();
        }}
      />
    );
  }

  return (
    <div className="mx-auto max-w-xl">
      <form
        onSubmit={handleLookup}
        className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8"
      >
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">{copy.lookupTitle}</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{copy.lookupDesc}</p>
        </div>

        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <p>{error}</p>
          </div>
        )}

        <div>
          <label htmlFor="lookup-mobile" className="block text-sm font-semibold text-slate-800">
            {copy.parentMobile} <span className="text-rose-600">*</span>
          </label>
          <input
            id="lookup-mobile"
            type="tel"
            inputMode="numeric"
            maxLength={10}
            value={mobile}
            onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
            placeholder="9876543210"
            className="font-mono-tabular mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-4 text-base text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
          />
        </div>

        <div>
          <label htmlFor="lookup-colony" className="block text-sm font-semibold text-slate-800">
            Colony (for today&apos;s token)
          </label>
          <select
            id="lookup-colony"
            value={qrToken}
            onChange={(e) => setQrToken(e.target.value)}
            className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-4 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
          >
            {colonies.map((c) => (
              <option key={c.qrToken} value={c.qrToken}>
                {c.colony.name} ({c.colony.code})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="lookup-ref" className="block text-sm font-semibold text-slate-800">
            Reference Code (optional, for any date)
          </label>
          <input
            id="lookup-ref"
            type="text"
            value={referenceCode}
            onChange={(e) => setReferenceCode(e.target.value.toUpperCase())}
            placeholder="e.g. BSV-20261212-SHANTI-01-001"
            className="font-mono-tabular mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-900 disabled:opacity-60"
        >
          <Search className="h-4 w-4" aria-hidden="true" />
          <span>{loading ? 'Searching...' : copy.lookupBtn}</span>
        </button>
      </form>
    </div>
  );
}
