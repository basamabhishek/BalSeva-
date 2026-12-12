import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, ImageDown, Printer, RotateCcw, ShieldCheck } from 'lucide-react';
import type { Locale, TokenReceiptData } from '../types.ts';
import { formatISTDate, formatISTDateTime } from '../lib/dateAge.ts';
import { t } from '../lib/i18n.ts';
import {
  APP_LOGO_PATH,
  buildBabyTokenImageFilename,
  downloadTokenReceiptImage,
  downloadTokenReceiptPdf,
  generateQrDataUrl,
} from '../lib/exportUtils.ts';

interface TokenReceiptViewProps {
  receipt: TokenReceiptData;
  locale: Locale;
  autoDownloadImage?: boolean;
  onRegisterAnother: () => void;
}

export function TokenReceiptView({
  receipt,
  locale,
  autoDownloadImage = false,
  onRegisterAnother,
}: TokenReceiptViewProps) {
  const copy = t(locale);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [downloadingImage, setDownloadingImage] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [savedFilename, setSavedFilename] = useState<string | null>(null);
  const autoDownloadedRef = useRef<string | null>(null);

  const expectedFilename = buildBabyTokenImageFilename(receipt, 'png');

  useEffect(() => {
    let active = true;
    const payload = JSON.stringify({
      ref: receipt.referenceCode,
      token: receipt.tokenDisplay,
      date: receipt.sessionDate,
      colony: receipt.colonyName,
    });
    generateQrDataUrl(payload, 240)
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [receipt]);

  // Automatically download the token receipt as a PNG image named after the baby name(s)
  useEffect(() => {
    if (!autoDownloadImage) return;
    if (autoDownloadedRef.current === receipt.tokenId) return;
    autoDownloadedRef.current = receipt.tokenId;

    downloadTokenReceiptImage(receipt)
      .then((name) => setSavedFilename(name))
      .catch(() => {});
  }, [autoDownloadImage, receipt]);

  const handleDownloadImage = async () => {
    setDownloadingImage(true);
    try {
      const name = await downloadTokenReceiptImage(receipt);
      setSavedFilename(name);
    } finally {
      setDownloadingImage(false);
    }
  };

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      await downloadTokenReceiptPdf(receipt);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      {/* Success Header Banner */}
      <div className="no-print flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 sm:p-5">
        <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700" aria-hidden="true" />
        <div className="min-w-0">
          <h1 className="font-display text-lg font-bold text-emerald-950 sm:text-xl">
            {copy.tokenSuccessBanner}
          </h1>
          <p className="mt-1 text-sm text-emerald-900/85">
            {savedFilename
              ? locale === 'te'
                ? `మీ టోకెన్ చిత్రం స్వయంచాలకంగా డౌన్‌లోడ్ చేయబడింది: ${savedFilename}`
                : `Your token image has been automatically downloaded as ${savedFilename}.`
              : locale === 'te'
                ? 'ఈ టోకెన్‌ను చిత్రంగా డౌన్‌లోడ్ చేసి ఆశా కార్యకర్తకు చూపించండి.'
                : `Download or show this token (${expectedFilename}) to the ASHA worker when called.`}
          </p>
        </div>
      </div>

      {/* Printable Token Receipt Card */}
      <section
        aria-label="Daily Vaccination Token Receipt"
        className="print-card overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
      >
        {/* Top Healthcare Header with BalSeva Logo */}
        <div className="bg-emerald-900 px-6 py-5 text-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <img
                src={APP_LOGO_PATH}
                alt="BalSeva Logo"
                className="h-12 w-12 shrink-0 rounded-full bg-white p-1 object-contain"
              />
              <div className="min-w-0">
                <p className="text-xs font-medium text-emerald-200">
                  BalSeva · {copy.vaccinationCentre}
                </p>
                <h2 className="mt-0.5 font-display text-lg font-bold leading-snug sm:text-xl">
                  {receipt.vaccinationCentre}
                </h2>
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs text-emerald-200">{copy.dateLabel}</p>
              <p className="font-mono-tabular text-sm font-semibold">
                {formatISTDate(receipt.sessionDate)}
              </p>
            </div>
          </div>
        </div>

        {/* Hero Token Number Block */}
        <div className="border-b border-slate-100 bg-emerald-50/40 px-6 py-7">
          <div className="flex flex-col items-center justify-between gap-6 sm:flex-row">
            <div className="text-center sm:text-left">
              <p className="text-sm font-semibold text-emerald-900">
                {receipt.isWaitlist ? copy.waitlistTokenLabel : copy.yourDailyToken}
              </p>
              <div
                data-testid="issued-token-number"
                className="font-mono-tabular mt-1 text-6xl font-bold tracking-tight text-emerald-900 sm:text-7xl"
              >
                {receipt.tokenDisplay}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-600 sm:justify-start">
                <span>
                  {copy.colonyLabel}: <strong className="text-slate-900">{receipt.colonyName}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {copy.totalChildrenLabel}:{' '}
                  <strong className="font-mono-tabular text-slate-900">
                    {receipt.childrenCount}
                  </strong>
                </span>
              </div>
            </div>

            {qrDataUrl && (
              <div className="flex flex-col items-center">
                <img
                  src={qrDataUrl}
                  alt={`Token verification QR code for ${receipt.referenceCode}`}
                  className="h-28 w-28 rounded-xl border border-slate-200 bg-white p-1.5"
                />
                <span className="font-mono-tabular mt-1.5 text-[11px] font-medium text-slate-500">
                  {receipt.referenceCode}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Queue Status & Estimated Position Strip */}
        <div className="grid grid-cols-2 divide-x divide-slate-100 border-b border-slate-100 bg-white">
          <div className="px-6 py-4">
            <p className="text-xs text-slate-500">{copy.estimatedPosition}</p>
            <p className="font-mono-tabular mt-1 text-2xl font-bold text-slate-900">
              {receipt.waitingAhead}
            </p>
          </div>
          <div className="px-6 py-4">
            <p className="text-xs text-slate-500">Queue Status</p>
            <p className="mt-1 text-base font-semibold text-emerald-800">
              {copy.statusLabels[receipt.currentStatus] || receipt.currentStatus}
            </p>
          </div>
        </div>

        {/* Family & Children Information */}
        <div className="space-y-5 p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-xs text-slate-500">{copy.fatherName}</p>
              <p className="mt-0.5 text-base font-semibold text-slate-900">{receipt.fatherName}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">{copy.motherName}</p>
              <p className="mt-0.5 text-base font-semibold text-slate-900">{receipt.motherName}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Mobile (Protected)</p>
              <p className="font-mono-tabular mt-0.5 text-sm font-medium text-slate-800">
                {receipt.mobileMasked}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">{copy.referenceNumber}</p>
              <p className="font-mono-tabular mt-0.5 text-sm font-medium text-slate-800">
                {receipt.referenceCode}
              </p>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900">
                {copy.stepChildren} ({receipt.childrenCount})
              </h3>
              <span className="text-xs text-slate-500">
                Registered {formatISTDateTime(receipt.registeredAt)}
              </span>
            </div>

            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {receipt.children.map((child, idx) => (
                <div
                  key={`${child.fullName}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {idx + 1}. {child.fullName}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {child.gender} · DOB: {formatISTDate(child.dateOfBirth)}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-sm font-medium text-emerald-800">{child.ageLabel}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
            <p>{copy.privacyNote}</p>
          </div>
        </div>
      </section>

      {/* Primary Action Buttons */}
      <div className="no-print grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={handleDownloadImage}
          disabled={downloadingImage}
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-3 text-xs font-semibold text-white transition-colors hover:bg-emerald-900 disabled:opacity-60 whitespace-nowrap sm:col-span-2 lg:col-span-2"
        >
          <ImageDown className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{downloadingImage ? 'Saving Image...' : copy.downloadTokenImage}</span>
        </button>

        <button
          type="button"
          onClick={handleDownloadPdf}
          disabled={downloadingPdf}
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
        >
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{downloadingPdf ? 'PDF...' : copy.downloadToken}</span>
        </button>

        <button
          type="button"
          onClick={handlePrint}
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-50 whitespace-nowrap"
        >
          <Printer className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{copy.printToken}</span>
        </button>

        <button
          type="button"
          onClick={onRegisterAnother}
          className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100 whitespace-nowrap sm:col-span-2 lg:col-span-4"
        >
          <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{copy.registerAnother}</span>
        </button>
      </div>
    </div>
  );
}
