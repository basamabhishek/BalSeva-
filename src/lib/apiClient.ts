import type {
  AuditLogRecord,
  ChildInput,
  Colony,
  DailyTokenRecord,
  DashboardStats,
  Locale,
  PublicColonyDirectoryItem,
  PublicQrContext,
  QrCodeRecord,
  QueueStatus,
  StaffUser,
  TokenReceiptData,
  VaccinationSession,
} from '../types.ts';
import { browserFallbackStore } from './browserFallbackStore.ts';

// Strictly held in JS module memory (never written to localStorage or sessionStorage)
let memoryBearerToken: string | null = null;
// Automatically flips to true only when hosted on a static preview without an Express /api server
let useBrowserFallback = false;

export function setAuthToken(token: string | null): void {
  memoryBearerToken = token;
}

export function getAuthToken(): string | null {
  return memoryBearerToken;
}

class StaticHostNoApiError extends Error {
  constructor() {
    super('STATIC_HOST_NO_API');
  }
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  if (useBrowserFallback) {
    throw new StaticHostNoApiError();
  }

  const headers = new Headers(init.headers);
  if (memoryBearerToken) {
    headers.set('Authorization', `Bearer ${memoryBearerToken}`);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch {
    useBrowserFallback = true;
    throw new StaticHostNoApiError();
  }

  const isBalSevaApi = res.headers.get('X-BalSeva-API') === '1';
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json');

  // If a static preview host (e.g. Shared App URL without Express) returns HTML/text 404 for /api/*
  if (!isBalSevaApi && !isJson && (res.status === 404 || res.status === 405 || res.status === 200)) {
    useBrowserFallback = true;
    throw new StaticHostNoApiError();
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`) as Error & {
      code?: string;
      status?: number;
    };
    err.code = data?.code;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

async function withFallback<T>(apiCall: () => Promise<T>, fallbackCall: () => Promise<T> | T): Promise<T> {
  try {
    return await apiCall();
  } catch (err) {
    if (err instanceof StaticHostNoApiError) {
      return await fallbackCall();
    }
    throw err;
  }
}

export const apiClient = {
  // Public parent endpoints
  getPublicColonies: () =>
    withFallback(
      () =>
        requestJson<{ effectiveDate: string; colonies: PublicColonyDirectoryItem[] }>(
          '/api/public/colonies',
        ),
      () => browserFallbackStore.getPublicColonies(),
    ),

  getQrContext: (qrToken: string) =>
    withFallback(
      () => requestJson<PublicQrContext>(`/api/public/qr/${encodeURIComponent(qrToken)}`),
      () => browserFallbackStore.getQrContext(qrToken),
    ),

  registerFamilyPublic: (payload: {
    qrToken: string;
    fatherName: string;
    motherName: string;
    mobile: string;
    children: ChildInput[];
    consentAccepted: boolean;
    consentText: string;
    locale: Locale;
  }) =>
    withFallback(
      () =>
        requestJson<{ receipt: TokenReceiptData }>('/api/public/register', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => browserFallbackStore.registerFamily(payload),
    ),

  lookupOwnToken: (payload: { mobile: string; referenceCode?: string; qrToken?: string }) =>
    withFallback(
      () =>
        requestJson<{ receipt: TokenReceiptData }>('/api/public/lookup-token', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => browserFallbackStore.lookupOwnToken(payload),
    ),

  // Auth
  getAuthStatus: () =>
    withFallback(
      () =>
        requestJson<{ adminClaimed: boolean; envAdminConfigured: boolean; effectiveDate: string }>(
          '/api/auth/status',
        ),
      () => browserFallbackStore.getAuthStatus(),
    ),

  claimFirstAdmin: async (payload: {
    fullName: string;
    email: string;
    mobile: string;
    password: string;
  }) =>
    withFallback(
      async () => {
        const res = await requestJson<{ token: string; user: StaffUser }>('/api/auth/claim-admin', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setAuthToken(res.token);
        return res.user;
      },
      () => browserFallbackStore.claimFirstAdmin(payload),
    ),

  loginStaff: async (email: string, password: string) =>
    withFallback(
      async () => {
        const res = await requestJson<{ token: string; user: StaffUser }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setAuthToken(res.token);
        return res.user;
      },
      () => browserFallbackStore.loginStaff(email, password),
    ),

  logoutStaff: async () => {
    try {
      await withFallback(
        () => requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
        () => browserFallbackStore.logoutStaff(),
      );
    } finally {
      setAuthToken(null);
    }
  },

  // Staff dashboard & queue actions
  getStaffDashboard: (params: { colonyId?: string; date?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.colonyId) qs.set('colonyId', params.colonyId);
    if (params.date) qs.set('date', params.date);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return withFallback(
      () =>
        requestJson<{
          stats: DashboardStats;
          tokens: DailyTokenRecord[];
          sessions: VaccinationSession[];
          colonies: Colony[];
          effectiveDate: string;
        }>(`/api/staff/dashboard${suffix}`),
      () => browserFallbackStore.getStaffDashboard(params),
    );
  },

  updateTokenStatus: (tokenId: string, status: QueueStatus, note?: string) =>
    withFallback(
      () =>
        requestJson<{ token: DailyTokenRecord }>(
          `/api/staff/tokens/${encodeURIComponent(tokenId)}/status`,
          {
            method: 'PATCH',
            body: JSON.stringify({ status, note }),
          },
        ),
      () => browserFallbackStore.updateTokenStatus(tokenId, status, note),
    ),

  correctRegistration: (
    tokenId: string,
    payload: {
      fatherName: string;
      motherName: string;
      mobile: string;
      children: Array<{ id?: string; fullName: string; dateOfBirth: string; gender: ChildInput['gender'] }>;
      reason: string;
    },
  ) =>
    withFallback(
      () =>
        requestJson<{ token: DailyTokenRecord }>(
          `/api/staff/tokens/${encodeURIComponent(tokenId)}/correct`,
          {
            method: 'PATCH',
            body: JSON.stringify(payload),
          },
        ),
      () => browserFallbackStore.correctRegistration(tokenId, payload),
    ),

  registerWaitlistFamily: (payload: {
    colonyId: string;
    fatherName: string;
    motherName: string;
    mobile: string;
    children: ChildInput[];
    consentAccepted: boolean;
    consentText: string;
    locale: Locale;
  }) =>
    withFallback(
      () =>
        requestJson<{ receipt: TokenReceiptData }>('/api/staff/waitlist-register', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => browserFallbackStore.registerFamily({ ...payload, allowWorkerWaitlist: true }),
    ),

  closeSession: (sessionId: string) =>
    withFallback(
      () =>
        requestJson<{ session: VaccinationSession }>(
          `/api/staff/sessions/${encodeURIComponent(sessionId)}/close`,
          { method: 'POST' },
        ),
      () => browserFallbackStore.closeSession(sessionId),
    ),

  reopenSession: (sessionId: string, reason: string) =>
    withFallback(
      () =>
        requestJson<{ session: VaccinationSession }>(
          `/api/admin/sessions/${encodeURIComponent(sessionId)}/reopen`,
          {
            method: 'POST',
            body: JSON.stringify({ reason }),
          },
        ),
      () => browserFallbackStore.reopenSession(sessionId, reason),
    ),

  // Admin CRUD
  createColony: (payload: {
    code: string;
    name: string;
    nameTelugu?: string;
    vaccinationCentre: string;
    wardNumber?: string;
    district?: string;
    dailyLimit?: number;
    allowWaitlist?: boolean;
  }) =>
    withFallback(
      () =>
        requestJson<{ colony: Colony; qrCode: QrCodeRecord }>('/api/admin/colonies', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => browserFallbackStore.createColony(payload),
    ),

  updateColony: (
    colonyId: string,
    patch: Partial<
      Pick<
        Colony,
        'name' | 'nameTelugu' | 'vaccinationCentre' | 'wardNumber' | 'district' | 'dailyLimit' | 'allowWaitlist' | 'isActive'
      >
    >,
  ) =>
    withFallback(
      () =>
        requestJson<{ colony: Colony }>(`/api/admin/colonies/${encodeURIComponent(colonyId)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }),
      () => browserFallbackStore.updateColony(colonyId, patch),
    ),

  deleteColony: (colonyId: string) =>
    withFallback(
      () =>
        requestJson<{ deleted: boolean; archived: boolean; colonyName: string }>(
          `/api/admin/colonies/${encodeURIComponent(colonyId)}`,
          { method: 'DELETE' },
        ),
      () => browserFallbackStore.deleteColony(colonyId),
    ),

  listWorkers: () =>
    withFallback(
      () => requestJson<{ workers: StaffUser[] }>('/api/admin/workers'),
      () => browserFallbackStore.listWorkers(),
    ),

  createWorker: (payload: {
    fullName: string;
    email: string;
    mobile: string;
    password: string;
    role: StaffUser['role'];
    workerCode?: string;
    assignedColonyIds: string[];
  }) =>
    withFallback(
      () =>
        requestJson<{ worker: StaffUser }>('/api/admin/workers', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => browserFallbackStore.createWorker(payload),
    ),

  updateWorker: (
    workerId: string,
    patch: {
      fullName?: string;
      mobile?: string;
      role?: StaffUser['role'];
      assignedColonyIds?: string[];
      isActive?: boolean;
      newPassword?: string;
    },
  ) =>
    withFallback(
      () =>
        requestJson<{ worker: StaffUser }>(`/api/admin/workers/${encodeURIComponent(workerId)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }),
      () => browserFallbackStore.updateWorker(workerId, patch),
    ),

  listQrCodes: () =>
    withFallback(
      () =>
        requestJson<{
          qrCodes: Array<
            QrCodeRecord & {
              colonyName: string;
              colonyCode: string;
              vaccinationCentre: string;
              assignedWorkerName: string | null;
              totalRegistrations: number;
            }
          >;
        }>('/api/staff/qr-codes'),
      () => browserFallbackStore.listQrCodes(),
    ),

  createQrCode: (payload: { colonyId: string; label: string; assignedWorkerId?: string | null }) =>
    withFallback(
      () =>
        requestJson<{ qrCode: QrCodeRecord }>('/api/admin/qr-codes', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => browserFallbackStore.createQrCode(payload),
    ),

  updateQrCode: (
    qrId: string,
    patch: { isActive?: boolean; assignedWorkerId?: string | null; label?: string },
  ) =>
    withFallback(
      () =>
        requestJson<{ qrCode: QrCodeRecord }>(`/api/admin/qr-codes/${encodeURIComponent(qrId)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }),
      () => browserFallbackStore.updateQrCode(qrId, patch),
    ),

  getReports: (params: { type: 'daily' | 'colony' | 'monthly'; date?: string; month?: string }) => {
    const qs = new URLSearchParams({ type: params.type });
    if (params.date) qs.set('date', params.date);
    if (params.month) qs.set('month', params.month);
    return withFallback(
      () =>
        requestJson<{
          type: 'daily' | 'colony' | 'monthly';
          date: string;
          month: string;
          totals: {
            totalFamilies: number;
            totalChildren: number;
            completedFamilies: number;
            absentFamilies: number;
            pendingFamilies: number;
            waitlistedFamilies: number;
          };
          colonySummary: Array<{
            colonyId: string;
            colonyCode: string;
            colonyName: string;
            vaccinationCentre: string;
            totalFamilies: number;
            totalChildren: number;
            completedFamilies: number;
            waitingFamilies: number;
            absentFamilies: number;
            waitlistedFamilies: number;
          }>;
          dailyRows: Array<{
            sessionDate: string;
            colonyName: string;
            tokenDisplay: string;
            referenceCode: string;
            fatherName: string;
            motherName: string;
            mobile: string;
            childrenCount: number;
            childrenSummary: string;
            queueStatus: QueueStatus;
            registeredAt: string;
          }>;
          monthlyBreakdown: Array<{
            date: string;
            families: number;
            children: number;
            completed: number;
            absent: number;
            waiting: number;
          }>;
        }>(`/api/staff/reports?${qs.toString()}`),
      () => browserFallbackStore.getReports(params),
    );
  },

  getAuditLogs: () =>
    withFallback(
      () => requestJson<{ logs: AuditLogRecord[] }>('/api/admin/audit-logs'),
      () => browserFallbackStore.getAuditLogs(),
    ),
};
