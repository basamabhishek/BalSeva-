export type UserRole = 'super_admin' | 'supervisor' | 'asha_worker' | 'parent';
export type ChildGender = 'Male' | 'Female' | 'Other';
export type QueueStatus = 'waiting' | 'called' | 'queue_completed' | 'absent' | 'waitlisted';
export type SessionStatus = 'open' | 'closed';
export type Locale = 'en' | 'te';

export interface StaffUser {
  id: string;
  fullName: string;
  email: string;
  mobile: string;
  role: Exclude<UserRole, 'parent'>;
  workerCode?: string;
  assignedColonyIds: string[];
  isActive: boolean;
  createdAt: string;
}

export interface Colony {
  id: string;
  code: string;
  name: string;
  nameTelugu: string;
  vaccinationCentre: string;
  wardNumber: string;
  district: string;
  dailyLimit: number;
  allowWaitlist: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface QrCodeRecord {
  id: string;
  colonyId: string;
  assignedWorkerId: string | null;
  qrToken: string;
  label: string;
  isActive: boolean;
  scanCount: number;
  createdAt: string;
}

export interface SessionSummarySnapshot {
  totalFamilies: number;
  totalChildren: number;
  waitingFamilies: number;
  calledFamilies: number;
  completedFamilies: number;
  absentFamilies: number;
  waitlistedFamilies: number;
}

export interface VaccinationSession {
  id: string;
  colonyId: string;
  sessionDate: string; // YYYY-MM-DD in Asia/Kolkata IST
  dailyLimit: number;
  lastTokenNumber: number;
  lastWaitlistNumber: number;
  status: SessionStatus;
  openedAt: string;
  closedAt: string | null;
  closedBy: string | null;
  closedByName: string | null;
  reopenedAt: string | null;
  reopenedByName: string | null;
  reopenReason: string | null;
  summarySnapshot: SessionSummarySnapshot | null;
}

export interface ChildInput {
  fullName: string;
  dateOfBirth: string; // YYYY-MM-DD
  gender: ChildGender;
}

export interface ChildRecord extends ChildInput {
  id: string;
  parentId: string;
  tokenId: string;
  ageLabelAtRegistration: string;
  createdAt: string;
}

export interface ParentRecord {
  id: string;
  colonyId: string;
  fatherName: string;
  motherName: string;
  mobile: string;
  createdAt: string;
}

export interface RegistrationStatusLog {
  id: string;
  tokenId: string;
  previousStatus: QueueStatus | null;
  newStatus: QueueStatus;
  changedByName: string;
  note: string;
  changedAt: string;
}

export interface ConsentRecord {
  id: string;
  parentId: string;
  tokenId: string;
  consentVersion: string;
  consentText: string;
  consented: boolean;
  consentedAt: string;
  clientLocale: Locale;
}

export interface DailyTokenRecord {
  id: string;
  sessionId: string;
  colonyId: string;
  parentId: string;
  qrCodeId: string | null;
  tokenNumber: number;
  isWaitlist: boolean;
  tokenDisplay: string; // '001'..'100' or 'WL-01'
  referenceCode: string;
  childrenCount: number;
  currentStatus: QueueStatus;
  queueNote: string;
  registeredVia: 'qr_parent' | 'asha_worker';
  registeredAt: string;
  updatedAt: string;
  // Hydrated fields for authorized staff / own receipt
  parent?: ParentRecord;
  children?: ChildRecord[];
  colonyName?: string;
  colonyNameTelugu?: string;
  vaccinationCentre?: string;
  sessionDate?: string;
  statusHistory?: RegistrationStatusLog[];
}

export interface AuditLogRecord {
  id: string;
  actorId: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  colonyId: string | null;
  reason: string;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  createdAt: string;
}

export interface PublicColonyDirectoryItem {
  colony: Colony;
  qrToken: string;
  qrLabel: string;
  sessionDate: string;
  sessionStatus: SessionStatus;
  issuedCount: number;
  remainingCapacity: number;
  waitingAhead: number;
}

export interface PublicQrContext {
  qrCode: {
    id: string;
    qrToken: string;
    label: string;
    isActive: boolean;
  };
  colony: Colony;
  session: {
    id: string;
    sessionDate: string;
    status: SessionStatus;
    dailyLimit: number;
    issuedCount: number;
    remainingCapacity: number;
    waitingAhead: number;
    currentServingToken: string | null;
  };
}

export interface TokenReceiptData {
  tokenId: string;
  tokenNumber: number;
  tokenDisplay: string;
  isWaitlist: boolean;
  referenceCode: string;
  sessionDate: string;
  colonyId: string;
  colonyName: string;
  colonyNameTelugu: string;
  vaccinationCentre: string;
  fatherName: string;
  motherName: string;
  mobileMasked: string;
  childrenCount: number;
  children: Array<{
    fullName: string;
    dateOfBirth: string;
    gender: ChildGender;
    ageLabel: string;
  }>;
  currentStatus: QueueStatus;
  waitingAhead: number;
  registeredAt: string;
}

export interface DashboardStats {
  sessionDate: string;
  totalFamilies: number;
  totalChildren: number;
  currentTokenDisplay: string;
  pendingFamilies: number;
  calledFamilies: number;
  completedFamilies: number;
  absentFamilies: number;
  waitlistedFamilies: number;
  remainingCapacity: number;
  totalDailyLimit: number;
  colonyBreakdown: Array<{
    colonyId: string;
    colonyCode: string;
    colonyName: string;
    vaccinationCentre: string;
    sessionId: string;
    sessionStatus: SessionStatus;
    dailyLimit: number;
    issuedCount: number;
    remainingCapacity: number;
    totalChildren: number;
    waitingCount: number;
    calledCount: number;
    completedCount: number;
    absentCount: number;
    waitlistedCount: number;
  }>;
}

export interface SqlMigrationArtifact {
  filename: string;
  title: string;
  description: string;
  content: string;
}
