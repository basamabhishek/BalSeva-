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

// Strictly held in JS module memory (never written to localStorage or sessionStorage)
let memoryBearerToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryBearerToken = token;
}

export function getAuthToken(): string | null {
  return memoryBearerToken;
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (memoryBearerToken) {
    headers.set('Authorization', `Bearer ${memoryBearerToken}`);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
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

export const apiClient = {
  // Public parent endpoints
  getPublicColonies: () =>
    requestJson<{ effectiveDate: string; colonies: PublicColonyDirectoryItem[] }>('/api/public/colonies'),

  getQrContext: (qrToken: string) =>
    requestJson<PublicQrContext>(`/api/public/qr/${encodeURIComponent(qrToken)}`),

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
    requestJson<{ receipt: TokenReceiptData }>('/api/public/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  lookupOwnToken: (payload: { mobile: string; referenceCode?: string; qrToken?: string }) =>
    requestJson<{ receipt: TokenReceiptData }>('/api/public/lookup-token', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Auth
  getAuthStatus: () =>
    requestJson<{ adminClaimed: boolean; envAdminConfigured: boolean; effectiveDate: string }>(
      '/api/auth/status',
    ),

  claimFirstAdmin: async (payload: {
    fullName: string;
    email: string;
    mobile: string;
    password: string;
  }) => {
    const res = await requestJson<{ token: string; user: StaffUser }>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setAuthToken(res.token);
    return res.user;
  },

  loginStaff: async (email: string, password: string) => {
    const res = await requestJson<{ token: string; user: StaffUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    return res.user;
  },

  logoutStaff: async () => {
    try {
      await requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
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
    return requestJson<{
      stats: DashboardStats;
      tokens: DailyTokenRecord[];
      sessions: VaccinationSession[];
      colonies: Colony[];
      effectiveDate: string;
    }>(`/api/staff/dashboard${suffix}`);
  },

  updateTokenStatus: (tokenId: string, status: QueueStatus, note?: string) =>
    requestJson<{ token: DailyTokenRecord }>(`/api/staff/tokens/${encodeURIComponent(tokenId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, note }),
    }),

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
    requestJson<{ token: DailyTokenRecord }>(`/api/staff/tokens/${encodeURIComponent(tokenId)}/correct`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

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
    requestJson<{ receipt: TokenReceiptData }>('/api/staff/waitlist-register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  closeSession: (sessionId: string) =>
    requestJson<{ session: VaccinationSession }>(`/api/staff/sessions/${encodeURIComponent(sessionId)}/close`, {
      method: 'POST',
    }),

  reopenSession: (sessionId: string, reason: string) =>
    requestJson<{ session: VaccinationSession }>(`/api/admin/sessions/${encodeURIComponent(sessionId)}/reopen`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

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
    requestJson<{ colony: Colony; qrCode: QrCodeRecord }>('/api/admin/colonies', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateColony: (
    colonyId: string,
    patch: Partial<Pick<Colony, 'name' | 'nameTelugu' | 'vaccinationCentre' | 'wardNumber' | 'district' | 'dailyLimit' | 'allowWaitlist' | 'isActive'>>,
  ) =>
    requestJson<{ colony: Colony }>(`/api/admin/colonies/${encodeURIComponent(colonyId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteColony: (colonyId: string) =>
    requestJson<{ deleted: boolean; archived: boolean; colonyName: string }>(
      `/api/admin/colonies/${encodeURIComponent(colonyId)}`,
      { method: 'DELETE' },
    ),

  listWorkers: () => requestJson<{ workers: StaffUser[] }>('/api/admin/workers'),

  createWorker: (payload: {
    fullName: string;
    email: string;
    mobile: string;
    password: string;
    role: StaffUser['role'];
    workerCode?: string;
    assignedColonyIds: string[];
  }) =>
    requestJson<{ worker: StaffUser }>('/api/admin/workers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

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
    requestJson<{ worker: StaffUser }>(`/api/admin/workers/${encodeURIComponent(workerId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  listQrCodes: () =>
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

  createQrCode: (payload: { colonyId: string; label: string; assignedWorkerId?: string | null }) =>
    requestJson<{ qrCode: QrCodeRecord }>('/api/admin/qr-codes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateQrCode: (
    qrId: string,
    patch: { isActive?: boolean; assignedWorkerId?: string | null; label?: string },
  ) =>
    requestJson<{ qrCode: QrCodeRecord }>(`/api/admin/qr-codes/${encodeURIComponent(qrId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  getReports: (params: { type: 'daily' | 'colony' | 'monthly'; date?: string; month?: string }) => {
    const qs = new URLSearchParams({ type: params.type });
    if (params.date) qs.set('date', params.date);
    if (params.month) qs.set('month', params.month);
    return requestJson<{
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
    }>(`/api/staff/reports?${qs.toString()}`);
  },

  getAuditLogs: () => requestJson<{ logs: AuditLogRecord[] }>('/api/admin/audit-logs'),
};
