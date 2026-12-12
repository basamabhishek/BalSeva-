import type { Locale } from '../types.ts';

/**
 * Returns today's calendar date in Indian Standard Time (Asia/Kolkata) as YYYY-MM-DD.
 */
export function getCurrentISTDateString(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

/**
 * Returns formatted IST date (e.g., 12 Dec 2026)
 */
export function formatISTDate(dateStr: string): string {
  if (!dateStr) return '—';
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

/**
 * Returns formatted IST date and time (e.g., 12 Dec 2026, 04:19 PM IST)
 */
export function formatISTDateTime(isoStr: string): string {
  if (!isoStr) return '—';
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return isoStr;
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date) + ' IST'
  );
}

export interface AgeCalculationResult {
  valid: boolean;
  isFuture: boolean;
  years: number;
  months: number;
  days: number;
  totalDays: number;
  labelEn: string;
  labelTe: string;
}

/**
 * Calculates child's exact age against current IST date (or provided YYYY-MM-DD reference).
 * Rules:
 * - Never allows a future date of birth.
 * - Below 1 month: display age in days.
 * - Below 1 year: display age in months.
 * - 1 year and above: display years and months (e.g., "2 years and 6 months").
 */
export function calculateChildAge(
  dobStr: string,
  referenceDateStr: string = getCurrentISTDateString(),
): AgeCalculationResult {
  const empty: AgeCalculationResult = {
    valid: false,
    isFuture: false,
    years: 0,
    months: 0,
    days: 0,
    totalDays: 0,
    labelEn: '',
    labelTe: '',
  };

  if (!dobStr || !/^\d{4}-\d{2}-\d{2}$/.test(dobStr)) {
    return empty;
  }

  const [dobY, dobM, dobD] = dobStr.split('-').map(Number);
  const [refY, refM, refD] = referenceDateStr.split('-').map(Number);

  const dobUtc = Date.UTC(dobY, dobM - 1, dobD);
  const refUtc = Date.UTC(refY, refM - 1, refD);

  if (Number.isNaN(dobUtc) || Number.isNaN(refUtc)) {
    return empty;
  }

  if (dobUtc > refUtc) {
    return { ...empty, isFuture: true };
  }

  const totalDays = Math.floor((refUtc - dobUtc) / 86400000);

  let years = refY - dobY;
  let months = refM - dobM;
  let days = refD - dobD;

  if (days < 0) {
    months -= 1;
    // Days in previous month of refDate
    const daysInPrevMonth = new Date(Date.UTC(refY, refM - 1, 0)).getUTCDate();
    days += daysInPrevMonth;
  }

  if (months < 0) {
    years -= 1;
    months += 12;
  }

  let labelEn = '';
  let labelTe = '';

  if (years === 0 && months === 0) {
    if (totalDays === 0) {
      labelEn = '0 days (Newborn)';
      labelTe = '0 రోజులు (నవజాత శిశువు)';
    } else {
      labelEn = `${totalDays} ${totalDays === 1 ? 'day' : 'days'}`;
      labelTe = `${totalDays} ${totalDays === 1 ? 'రోజు' : 'రోజులు'}`;
    }
  } else if (years === 0) {
    labelEn = `${months} ${months === 1 ? 'month' : 'months'}`;
    labelTe = `${months} ${months === 1 ? 'నెల' : 'నెలలు'}`;
  } else if (months === 0) {
    labelEn = `${years} ${years === 1 ? 'year' : 'years'}`;
    labelTe = `${years} ${years === 1 ? 'సంవత్సరం' : 'సంవత్సరాలు'}`;
  } else {
    labelEn = `${years} ${years === 1 ? 'year' : 'years'} and ${months} ${months === 1 ? 'month' : 'months'}`;
    labelTe = `${years} ${years === 1 ? 'సంవత్సరం' : 'సంవత్సరాలు'} ${months} ${months === 1 ? 'నెల' : 'నెలలు'}`;
  }

  return {
    valid: true,
    isFuture: false,
    years,
    months,
    days,
    totalDays,
    labelEn,
    labelTe,
  };
}

export function getAgeLabelForLocale(dobStr: string, locale: Locale, refDate?: string): string {
  const res = calculateChildAge(dobStr, refDate);
  if (!res.valid) return '';
  return locale === 'te' ? res.labelTe : res.labelEn;
}

export function maskMobileNumber(mobile: string): string {
  if (!mobile || mobile.length < 4) return '******';
  return `${mobile.slice(0, 2)}••••${mobile.slice(-4)}`;
}

export function validateIndianMobile(mobile: string): boolean {
  return /^[6-9]\d{9}$/.test(mobile.trim());
}
