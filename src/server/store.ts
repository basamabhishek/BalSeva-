import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditLogRecord,
  ChildInput,
  ChildRecord,
  Colony,
  ConsentRecord,
  DailyTokenRecord,
  DashboardStats,
  Locale,
  ParentRecord,
  PublicColonyDirectoryItem,
  PublicQrContext,
  QrCodeRecord,
  QueueStatus,
  RegistrationStatusLog,
  SessionSummarySnapshot,
  StaffUser,
  TokenReceiptData,
  VaccinationSession,
} from '../types.ts';
import {
  calculateChildAge,
  getCurrentISTDateString,
  maskMobileNumber,
  validateIndianMobile,
} from '../lib/dateAge.ts';

interface StoredStaffUser extends StaffUser {
  passwordHash: string; // scrypt salt:derivedKey
}

interface PersistedDatabase {
  version: number;
  adminClaimed: boolean;
  users: StoredStaffUser[];
  colonies: Colony[];
  qrCodes: QrCodeRecord[];
  sessions: VaccinationSession[];
  parents: ParentRecord[];
  tokens: DailyTokenRecord[];
  children: ChildRecord[];
  statusLogs: RegistrationStatusLog[];
  consents: ConsentRecord[];
  auditLogs: AuditLogRecord[];
  // Optional date override strictly for Admin verification/testing of IST rollover
  simulatedDateOverride: string | null;
}

const DATA_DIR = path.resolve(process.cwd(), '.balseva-data');
const DATA_FILE = path.join(DATA_DIR, 'store.json');

// Async per-colony mutex queue to serialize simultaneous token allocations atomically
const colonyLocks = new Map<string, Promise<unknown>>();

export function withColonyLock<T>(colonyId: string, fn: () => Promise<T> | T): Promise<T> {
  const prev = colonyLocks.get(colonyId) ?? Promise.resolve();
  const next = prev.then(
    () => fn(),
    () => fn(),
  );
  colonyLocks.set(colonyId, next.catch(() => {}));
  return next;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function createInitialDatabase(): PersistedDatabase {
  const now = new Date().toISOString();
  const todayIST = getCurrentISTDateString();

  // Compute yesterday's IST date for realistic archived historical session visibility
  const [y, m, d] = todayIST.split('-').map(Number);
  const yesterdayDate = new Date(Date.UTC(y, m - 1, d - 1, 12, 0, 0));
  const yesterdayIST = getCurrentISTDateString(yesterdayDate);

  const col1Id = crypto.randomUUID();
  const col2Id = crypto.randomUUID();
  const col3Id = crypto.randomUUID();

  const colonies: Colony[] = [
    {
      id: col1Id,
      code: 'SHANTI-01',
      name: 'Shanti Nagar Colony',
      nameTelugu: 'శాంతి నగర్ కాలనీ',
      vaccinationCentre: 'PHC Shanti Nagar – Anganwadi Centre 1',
      wardNumber: 'Ward 12',
      district: 'Hyderabad',
      dailyLimit: 100,
      allowWaitlist: true,
      isActive: true,
      createdAt: now,
    },
    {
      id: col2Id,
      code: 'GANDHI-02',
      name: 'Gandhi Puram Block B',
      nameTelugu: 'గాంధీ పురం బ్లాక్ B',
      vaccinationCentre: 'Sub-Centre Gandhi Puram – Room 2',
      wardNumber: 'Ward 18',
      district: 'Hyderabad',
      dailyLimit: 100,
      allowWaitlist: true,
      isActive: true,
      createdAt: now,
    },
    {
      id: col3Id,
      code: 'LAKSHMI-03',
      name: 'Lakshmi Enclave',
      nameTelugu: 'లక్ష్మీ ఎన్‌క్లేవ్',
      vaccinationCentre: 'UPHC Lakshmi Enclave – Child Care Wing',
      wardNumber: 'Ward 24',
      district: 'Rangareddy',
      dailyLimit: 100,
      allowWaitlist: true,
      isActive: true,
      createdAt: now,
    },
  ];

  const qrCodes: QrCodeRecord[] = [
    {
      id: crypto.randomUUID(),
      colonyId: col1Id,
      assignedWorkerId: null,
      qrToken: 'qr-shanti-01',
      label: 'Shanti Nagar Primary Gate QR',
      isActive: true,
      scanCount: 0,
      createdAt: now,
    },
    {
      id: crypto.randomUUID(),
      colonyId: col2Id,
      assignedWorkerId: null,
      qrToken: 'qr-gandhi-02',
      label: 'Gandhi Puram Block B Entrance QR',
      isActive: true,
      scanCount: 0,
      createdAt: now,
    },
    {
      id: crypto.randomUUID(),
      colonyId: col3Id,
      assignedWorkerId: null,
      qrToken: 'qr-lakshmi-03',
      label: 'Lakshmi Enclave Child Care Desk QR',
      isActive: true,
      scanCount: 0,
      createdAt: now,
    },
  ];

  // Create one archived historical session from yesterday to demonstrate archive integrity
  const yesterdaySessionId = crypto.randomUUID();
  const sessions: VaccinationSession[] = [
    {
      id: yesterdaySessionId,
      colonyId: col1Id,
      sessionDate: yesterdayIST,
      dailyLimit: 100,
      lastTokenNumber: 0,
      lastWaitlistNumber: 0,
      status: 'closed',
      openedAt: yesterdayDate.toISOString(),
      closedAt: yesterdayDate.toISOString(),
      closedBy: null,
      closedByName: 'Automatic IST Midnight Archiver',
      reopenedAt: null,
      reopenedByName: null,
      reopenReason: null,
      summarySnapshot: {
        totalFamilies: 0,
        totalChildren: 0,
        waitingFamilies: 0,
        calledFamilies: 0,
        completedFamilies: 0,
        absentFamilies: 0,
        waitlistedFamilies: 0,
      },
    },
  ];

  return {
    version: 1,
    adminClaimed: false,
    users: [],
    colonies,
    qrCodes,
    sessions,
    parents: [],
    tokens: [],
    children: [],
    statusLogs: [],
    consents: [],
    auditLogs: [],
    simulatedDateOverride: null,
  };
}

class BalSevaStore {
  private db: PersistedDatabase;

  constructor() {
    this.db = this.load();
  }

  private load(): PersistedDatabase {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as PersistedDatabase;
        if (parsed && Array.isArray(parsed.colonies)) {
          return parsed;
        }
      }
    } catch (err) {
      console.error('Failed to read persisted BalSeva store, initializing fresh store:', err);
    }
    const fresh = createInitialDatabase();
    this.save(fresh);
    return fresh;
  }

  private save(data: PersistedDatabase = this.db): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmpFile = `${DATA_FILE}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
      fs.renameSync(tmpFile, DATA_FILE);
    } catch (err) {
      console.error('Failed to persist BalSeva store:', err);
    }
  }

  public getEffectiveISTDate(): string {
    return this.db.simulatedDateOverride || getCurrentISTDateString();
  }

  public isAdminClaimed(): boolean {
    const envPass = process.env.BALSEVA_ADMIN_PASSWORD?.trim();
    if (envPass) return true;
    return this.db.adminClaimed && this.db.users.some((u) => u.role === 'super_admin');
  }

  public getEnvAdminConfigured(): boolean {
    return Boolean(process.env.BALSEVA_ADMIN_PASSWORD?.trim());
  }

  public claimFirstAdmin(input: {
    fullName: string;
    email: string;
    mobile: string;
    password: string;
  }): StaffUser {
    if (this.isAdminClaimed()) {
      throw new Error('ADMIN_ALREADY_CLAIMED');
    }
    if (input.fullName.trim().length < 2) throw new Error('Full name is required.');
    if (!input.email.includes('@')) throw new Error('Valid email is required.');
    if (!validateIndianMobile(input.mobile)) throw new Error('Valid 10-digit Indian mobile number is required.');
    if (input.password.length < 8) throw new Error('Password must be at least 8 characters.');

    const now = new Date().toISOString();
    const admin: StoredStaffUser = {
      id: crypto.randomUUID(),
      fullName: input.fullName.trim(),
      email: input.email.trim().toLowerCase(),
      mobile: input.mobile.trim(),
      role: 'super_admin',
      workerCode: 'ADM-001',
      assignedColonyIds: this.db.colonies.map((c) => c.id),
      isActive: true,
      createdAt: now,
      passwordHash: hashPassword(input.password),
    };

    this.db.users.push(admin);
    this.db.adminClaimed = true;
    this.appendAudit({
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'FIRST_RUN_ADMIN_CLAIMED',
      entityType: 'profiles',
      entityId: admin.id,
      colonyId: null,
      reason: 'Initial Super Administrator account configured',
      beforeData: null,
      afterData: { email: admin.email, role: admin.role },
    });
    this.save();
    return this.sanitizeUser(admin);
  }

  public authenticateStaff(email: string, password: string): StaffUser | null {
    const normalizedEmail = email.trim().toLowerCase();
    const envPass = process.env.BALSEVA_ADMIN_PASSWORD?.trim();

    // If env admin password is configured and no admin user exists yet, allow login as Super Admin
    if (envPass) {
      const existingAdmin = this.db.users.find(
        (u) => u.email === normalizedEmail && u.role === 'super_admin' && u.isActive,
      );
      const pwBuf = Buffer.from(password);
      const envBuf = Buffer.from(envPass);
      const envMatch = pwBuf.length === envBuf.length && crypto.timingSafeEqual(pwBuf, envBuf);

      if (envMatch && (existingAdmin || this.db.users.filter((u) => u.role === 'super_admin').length === 0)) {
        if (existingAdmin) return this.sanitizeUser(existingAdmin);
        const now = new Date().toISOString();
        const created: StoredStaffUser = {
          id: crypto.randomUUID(),
          fullName: 'District Super Administrator',
          email: normalizedEmail,
          mobile: '9000000000',
          role: 'super_admin',
          workerCode: 'ADM-001',
          assignedColonyIds: this.db.colonies.map((c) => c.id),
          isActive: true,
          createdAt: now,
          passwordHash: hashPassword(envPass),
        };
        this.db.users.push(created);
        this.db.adminClaimed = true;
        this.save();
        return this.sanitizeUser(created);
      }
    }

    const user = this.db.users.find((u) => u.email === normalizedEmail && u.isActive);
    if (!user) return null;
    if (!verifyPassword(password, user.passwordHash)) return null;
    return this.sanitizeUser(user);
  }

  public getUserById(id: string): StaffUser | null {
    const user = this.db.users.find((u) => u.id === id && u.isActive);
    return user ? this.sanitizeUser(user) : null;
  }

  private sanitizeUser(u: StoredStaffUser): StaffUser {
    const { passwordHash: _ignored, ...safe } = u;
    return safe;
  }

  /**
   * Ensures today's IST vaccination session exists for a colony, and automatically closes
   * any stale open sessions from previous calendar days without deleting historical records.
   */
  public ensureTodaySession(colonyId: string): VaccinationSession {
    const colony = this.db.colonies.find((c) => c.id === colonyId);
    if (!colony) {
      throw new Error('COLONY_NOT_FOUND');
    }

    const todayIST = this.getEffectiveISTDate();
    let changed = false;

    // Auto-close any open sessions from earlier IST calendar dates
    for (const s of this.db.sessions) {
      if (s.colonyId === colonyId && s.sessionDate < todayIST && s.status === 'open') {
        s.status = 'closed';
        s.closedAt = new Date().toISOString();
        s.closedByName = 'Automatic IST Midnight Archiver';
        s.summarySnapshot = this.computeSessionSnapshot(s.id);
        changed = true;
      }
    }

    let session = this.db.sessions.find(
      (s) => s.colonyId === colonyId && s.sessionDate === todayIST,
    );

    if (!session) {
      session = {
        id: crypto.randomUUID(),
        colonyId,
        sessionDate: todayIST,
        dailyLimit: colony.dailyLimit,
        lastTokenNumber: 0,
        lastWaitlistNumber: 0,
        status: 'open',
        openedAt: new Date().toISOString(),
        closedAt: null,
        closedBy: null,
        closedByName: null,
        reopenedAt: null,
        reopenedByName: null,
        reopenReason: null,
        summarySnapshot: null,
      };
      this.db.sessions.push(session);
      changed = true;
    }

    if (changed) {
      this.save();
    }

    return session;
  }

  public computeSessionSnapshot(sessionId: string): SessionSummarySnapshot {
    const tokens = this.db.tokens.filter((t) => t.sessionId === sessionId);
    let totalChildren = 0;
    let waitingFamilies = 0;
    let calledFamilies = 0;
    let completedFamilies = 0;
    let absentFamilies = 0;
    let waitlistedFamilies = 0;

    for (const tok of tokens) {
      totalChildren += tok.childrenCount;
      if (tok.currentStatus === 'waiting') waitingFamilies++;
      else if (tok.currentStatus === 'called') calledFamilies++;
      else if (tok.currentStatus === 'queue_completed') completedFamilies++;
      else if (tok.currentStatus === 'absent') absentFamilies++;
      else if (tok.currentStatus === 'waitlisted') waitlistedFamilies++;
    }

    return {
      totalFamilies: tokens.length,
      totalChildren,
      waitingFamilies,
      calledFamilies,
      completedFamilies,
      absentFamilies,
      waitlistedFamilies,
    };
  }

  public getPublicColonyDirectory(): PublicColonyDirectoryItem[] {
    const items: PublicColonyDirectoryItem[] = [];
    for (const colony of this.db.colonies) {
      if (!colony.isActive) continue;
      const qr = this.db.qrCodes.find((q) => q.colonyId === colony.id && q.isActive);
      if (!qr) continue;
      const session = this.ensureTodaySession(colony.id);
      const sessionTokens = this.db.tokens.filter((t) => t.sessionId === session.id);
      const waitingAhead = sessionTokens.filter(
        (t) => !t.isWaitlist && (t.currentStatus === 'waiting' || t.currentStatus === 'called'),
      ).length;

      items.push({
        colony,
        qrToken: qr.qrToken,
        qrLabel: qr.label,
        sessionDate: session.sessionDate,
        sessionStatus: session.status,
        issuedCount: session.lastTokenNumber,
        remainingCapacity: Math.max(0, session.dailyLimit - session.lastTokenNumber),
        waitingAhead,
      });
    }
    return items;
  }

  public getPublicQrContext(qrToken: string): PublicQrContext | null {
    const qr = this.db.qrCodes.find((q) => q.qrToken === qrToken);
    if (!qr || !qr.isActive) return null;
    const colony = this.db.colonies.find((c) => c.id === qr.colonyId && c.isActive);
    if (!colony) return null;

    const session = this.ensureTodaySession(colony.id);
    const sessionTokens = this.db.tokens.filter((t) => t.sessionId === session.id);
    const waitingAhead = sessionTokens.filter(
      (t) => !t.isWaitlist && (t.currentStatus === 'waiting' || t.currentStatus === 'called'),
    ).length;

    const calledTok = [...sessionTokens]
      .reverse()
      .find((t) => t.currentStatus === 'called');
    const lastCompleted = [...sessionTokens]
      .reverse()
      .find((t) => t.currentStatus === 'queue_completed');

    return {
      qrCode: {
        id: qr.id,
        qrToken: qr.qrToken,
        label: qr.label,
        isActive: qr.isActive,
      },
      colony,
      session: {
        id: session.id,
        sessionDate: session.sessionDate,
        status: session.status,
        dailyLimit: session.dailyLimit,
        issuedCount: session.lastTokenNumber,
        remainingCapacity: Math.max(0, session.dailyLimit - session.lastTokenNumber),
        waitingAhead,
        currentServingToken: calledTok?.tokenDisplay ?? lastCompleted?.tokenDisplay ?? null,
      },
    };
  }

  public async registerFamily(input: {
    qrToken?: string;
    colonyId?: string;
    fatherName: string;
    motherName: string;
    mobile: string;
    children: ChildInput[];
    consentAccepted: boolean;
    consentText: string;
    locale: Locale;
    allowWorkerWaitlist?: boolean;
    actor?: StaffUser | null;
  }): Promise<TokenReceiptData> {
    // Resolve colony via QR token (for parents) or explicit colonyId (for authorized workers)
    let qr: QrCodeRecord | undefined;
    let colony: Colony | undefined;

    if (input.qrToken) {
      qr = this.db.qrCodes.find((q) => q.qrToken === input.qrToken && q.isActive);
      if (!qr) throw new Error('QR_CODE_INVALID_OR_INACTIVE');
      colony = this.db.colonies.find((c) => c.id === qr!.colonyId && c.isActive);
    } else if (input.colonyId && input.actor) {
      colony = this.db.colonies.find((c) => c.id === input.colonyId && c.isActive);
      qr = this.db.qrCodes.find((q) => q.colonyId === input.colonyId && q.isActive);
    }

    if (!colony) throw new Error('COLONY_INACTIVE');

    if (
      input.actor &&
      input.actor.role === 'asha_worker' &&
      !input.actor.assignedColonyIds.includes(colony.id)
    ) {
      throw new Error('FORBIDDEN_COLONY_ACCESS');
    }

    // Validate fields strictly
    const fatherName = input.fatherName.trim();
    const motherName = input.motherName.trim();
    const mobile = input.mobile.trim();

    if (fatherName.length < 2) throw new Error('Father name must be at least 2 characters.');
    if (motherName.length < 2) throw new Error('Mother name must be at least 2 characters.');
    if (!validateIndianMobile(mobile)) {
      throw new Error('Please enter a valid 10-digit mobile number starting with 6–9.');
    }
    if (!input.consentAccepted) {
      throw new Error('Parent consent is mandatory before registration.');
    }
    if (!Array.isArray(input.children) || input.children.length < 1 || input.children.length > 5) {
      throw new Error('You must register between 1 and 5 children.');
    }

    const todayIST = this.getEffectiveISTDate();
    const validatedChildren = input.children.map((ch, idx) => {
      const fullName = (ch.fullName || '').trim();
      if (fullName.length < 2) {
        throw new Error(`Child #${idx + 1} full name is required.`);
      }
      if (!['Male', 'Female', 'Other'].includes(ch.gender)) {
        throw new Error(`Child #${idx + 1} gender is required.`);
      }
      const age = calculateChildAge(ch.dateOfBirth, todayIST);
      if (age.isFuture) {
        throw new Error(`Child #${idx + 1}: Future date of birth is not allowed.`);
      }
      if (!age.valid) {
        throw new Error(`Child #${idx + 1}: Valid date of birth is required.`);
      }
      return {
        fullName,
        dateOfBirth: ch.dateOfBirth,
        gender: ch.gender,
        ageLabel: age.labelEn,
      };
    });

    // Atomically lock this colony's token sequence
    return withColonyLock(colony.id, async () => {
      const session = this.ensureTodaySession(colony!.id);
      if (session.status === 'closed') {
        throw new Error('SESSION_CLOSED_FOR_TODAY');
      }

      // Duplicate detection: same mobile inside the same colony session
      const duplicate = this.db.tokens.find((tok) => {
        if (tok.sessionId !== session.id) return false;
        const p = this.db.parents.find((par) => par.id === tok.parentId);
        return p?.mobile === mobile;
      });
      if (duplicate) {
        const err = new Error(
          `DUPLICATE_REGISTRATION:${duplicate.tokenDisplay}:${duplicate.referenceCode}`,
        );
        throw err;
      }

      let isWaitlist = false;
      let nextTokenNum = 0;
      let tokenDisplay = '';

      if (session.lastTokenNumber >= session.dailyLimit) {
        if (
          input.allowWorkerWaitlist &&
          colony!.allowWaitlist &&
          input.actor &&
          (input.actor.role === 'super_admin' || input.actor.role === 'asha_worker')
        ) {
          isWaitlist = true;
          nextTokenNum = session.lastWaitlistNumber + 1;
          tokenDisplay = `WL-${String(nextTokenNum).padStart(2, '0')}`;
          session.lastWaitlistNumber = nextTokenNum;
        } else {
          throw new Error('DAILY_LIMIT_REACHED');
        }
      } else {
        isWaitlist = false;
        nextTokenNum = session.lastTokenNumber + 1;
        tokenDisplay = String(nextTokenNum).padStart(3, '0');
        session.lastTokenNumber = nextTokenNum;
      }

      const now = new Date().toISOString();
      const parentId = crypto.randomUUID();
      const tokenId = crypto.randomUUID();
      const compactDate = session.sessionDate.replaceAll('-', '');
      const referenceCode = `BSV-${compactDate}-${colony!.code}-${tokenDisplay}`;

      const parent: ParentRecord = {
        id: parentId,
        colonyId: colony!.id,
        fatherName,
        motherName,
        mobile,
        createdAt: now,
      };
      this.db.parents.push(parent);

      const initialStatus: QueueStatus = isWaitlist ? 'waitlisted' : 'waiting';
      const tokenRecord: DailyTokenRecord = {
        id: tokenId,
        sessionId: session.id,
        colonyId: colony!.id,
        parentId,
        qrCodeId: qr?.id ?? null,
        tokenNumber: nextTokenNum,
        isWaitlist,
        tokenDisplay,
        referenceCode,
        childrenCount: validatedChildren.length,
        currentStatus: initialStatus,
        queueNote: '',
        registeredVia: input.allowWorkerWaitlist ? 'asha_worker' : 'qr_parent',
        registeredAt: now,
        updatedAt: now,
      };
      this.db.tokens.push(tokenRecord);

      const createdChildren: ChildRecord[] = validatedChildren.map((ch) => ({
        id: crypto.randomUUID(),
        parentId,
        tokenId,
        fullName: ch.fullName,
        dateOfBirth: ch.dateOfBirth,
        gender: ch.gender,
        ageLabelAtRegistration: ch.ageLabel,
        createdAt: now,
      }));
      this.db.children.push(...createdChildren);

      this.db.statusLogs.push({
        id: crypto.randomUUID(),
        tokenId,
        previousStatus: null,
        newStatus: initialStatus,
        changedByName: input.actor ? input.actor.fullName : 'Parent QR Self-Registration',
        note: isWaitlist ? 'Registered on worker-managed waitlist' : 'Initial QR registration completed',
        changedAt: now,
      });

      this.db.consents.push({
        id: crypto.randomUUID(),
        parentId,
        tokenId,
        consentVersion: 'v1.0-balseva-queue',
        consentText: input.consentText || 'Parent digital consent confirmed',
        consented: true,
        consentedAt: now,
        clientLocale: input.locale || 'en',
      });

      if (qr) {
        qr.scanCount += 1;
      }

      if (input.actor) {
        this.appendAudit({
          actorId: input.actor.id,
          actorName: input.actor.fullName,
          actorRole: input.actor.role,
          action: isWaitlist ? 'WAITLIST_FAMILY_REGISTERED' : 'STAFF_ASSISTED_REGISTRATION',
          entityType: 'daily_tokens',
          entityId: tokenId,
          colonyId: colony!.id,
          reason: isWaitlist ? 'Daily capacity reached; added to waitlist' : 'Assisted parent registration',
          beforeData: null,
          afterData: { tokenDisplay, referenceCode, childrenCount: validatedChildren.length },
        });
      }

      this.save();

      const waitingAhead = this.db.tokens.filter(
        (t) =>
          t.sessionId === session.id &&
          !t.isWaitlist &&
          t.id !== tokenId &&
          (t.currentStatus === 'waiting' || t.currentStatus === 'called'),
      ).length;

      return {
        tokenId,
        tokenNumber: nextTokenNum,
        tokenDisplay,
        isWaitlist,
        referenceCode,
        sessionDate: session.sessionDate,
        colonyId: colony!.id,
        colonyName: colony!.name,
        colonyNameTelugu: colony!.nameTelugu,
        vaccinationCentre: colony!.vaccinationCentre,
        fatherName,
        motherName,
        mobileMasked: maskMobileNumber(mobile),
        childrenCount: validatedChildren.length,
        children: createdChildren.map((c) => ({
          fullName: c.fullName,
          dateOfBirth: c.dateOfBirth,
          gender: c.gender,
          ageLabel: c.ageLabelAtRegistration,
        })),
        currentStatus: initialStatus,
        waitingAhead,
        registeredAt: now,
      };
    });
  }

  /**
   * Parent self-lookup: strictly requires BOTH mobile AND (referenceCode OR qrToken for today).
   * Never returns any other family's data.
   */
  public lookupOwnToken(input: {
    mobile: string;
    referenceCode?: string;
    qrToken?: string;
  }): TokenReceiptData | null {
    const mobile = input.mobile.trim();
    if (!validateIndianMobile(mobile)) return null;

    const todayIST = this.getEffectiveISTDate();
    let matchedToken: DailyTokenRecord | undefined;

    if (input.referenceCode?.trim()) {
      const ref = input.referenceCode.trim().toUpperCase();
      matchedToken = this.db.tokens.find((tok) => {
        if (tok.referenceCode.toUpperCase() !== ref) return false;
        const p = this.db.parents.find((par) => par.id === tok.parentId);
        return p?.mobile === mobile;
      });
    } else if (input.qrToken?.trim()) {
      const qr = this.db.qrCodes.find((q) => q.qrToken === input.qrToken!.trim());
      if (!qr) return null;
      const session = this.db.sessions.find(
        (s) => s.colonyId === qr.colonyId && s.sessionDate === todayIST,
      );
      if (!session) return null;
      matchedToken = this.db.tokens.find((tok) => {
        if (tok.sessionId !== session.id) return false;
        const p = this.db.parents.find((par) => par.id === tok.parentId);
        return p?.mobile === mobile;
      });
    }

    if (!matchedToken) return null;
    const parent = this.db.parents.find((p) => p.id === matchedToken!.parentId);
    const colony = this.db.colonies.find((c) => c.id === matchedToken!.colonyId);
    const session = this.db.sessions.find((s) => s.id === matchedToken!.sessionId);
    const children = this.db.children.filter((c) => c.tokenId === matchedToken!.id);

    if (!parent || !colony || !session) return null;

    const waitingAhead = this.db.tokens.filter(
      (t) =>
        t.sessionId === session.id &&
        !t.isWaitlist &&
        t.tokenNumber < matchedToken!.tokenNumber &&
        (t.currentStatus === 'waiting' || t.currentStatus === 'called'),
    ).length;

    return {
      tokenId: matchedToken.id,
      tokenNumber: matchedToken.tokenNumber,
      tokenDisplay: matchedToken.tokenDisplay,
      isWaitlist: matchedToken.isWaitlist,
      referenceCode: matchedToken.referenceCode,
      sessionDate: session.sessionDate,
      colonyId: colony.id,
      colonyName: colony.name,
      colonyNameTelugu: colony.nameTelugu,
      vaccinationCentre: colony.vaccinationCentre,
      fatherName: parent.fatherName,
      motherName: parent.motherName,
      mobileMasked: maskMobileNumber(parent.mobile),
      childrenCount: children.length,
      children: children.map((c) => ({
        fullName: c.fullName,
        dateOfBirth: c.dateOfBirth,
        gender: c.gender,
        ageLabel: c.ageLabelAtRegistration,
      })),
      currentStatus: matchedToken.currentStatus,
      waitingAhead,
      registeredAt: matchedToken.registeredAt,
    };
  }

  public getAllowedColonyIds(user: StaffUser): string[] {
    if (user.role === 'super_admin' || user.role === 'supervisor') {
      return this.db.colonies.map((c) => c.id);
    }
    return user.assignedColonyIds;
  }

  public getStaffDashboard(
    user: StaffUser,
    options: { colonyId?: string; sessionDate?: string },
  ): {
    stats: DashboardStats;
    tokens: DailyTokenRecord[];
    sessions: VaccinationSession[];
    colonies: Colony[];
    effectiveDate: string;
  } {
    const allowedIds = this.getAllowedColonyIds(user);

    if (options.colonyId && options.colonyId !== 'all' && !allowedIds.includes(options.colonyId)) {
      throw new Error('FORBIDDEN_COLONY_ACCESS');
    }

    const effectiveDate = options.sessionDate || this.getEffectiveISTDate();
    const isToday = effectiveDate === this.getEffectiveISTDate();

    const scopedColonies = this.db.colonies.filter((c) => allowedIds.includes(c.id));
    const targetColonies =
      options.colonyId && options.colonyId !== 'all'
        ? scopedColonies.filter((c) => c.id === options.colonyId)
        : scopedColonies;

    // Ensure today's sessions exist for active scoped colonies when viewing today
    if (isToday) {
      for (const col of targetColonies) {
        if (col.isActive) {
          this.ensureTodaySession(col.id);
        }
      }
    }

    const targetColonyIds = new Set(targetColonies.map((c) => c.id));
    const sessionsForDate = this.db.sessions.filter(
      (s) => s.sessionDate === effectiveDate && targetColonyIds.has(s.colonyId),
    );
    const sessionIds = new Set(sessionsForDate.map((s) => s.id));

    const hydratedTokens: DailyTokenRecord[] = this.db.tokens
      .filter((tok) => sessionIds.has(tok.sessionId))
      .sort((a, b) => {
        if (a.isWaitlist !== b.isWaitlist) return a.isWaitlist ? 1 : -1;
        return a.tokenNumber - b.tokenNumber;
      })
      .map((tok) => {
        const parent = this.db.parents.find((p) => p.id === tok.parentId);
        const colony = this.db.colonies.find((c) => c.id === tok.colonyId);
        const session = this.db.sessions.find((s) => s.id === tok.sessionId);
        const children = this.db.children.filter((c) => c.tokenId === tok.id);
        const statusHistory = this.db.statusLogs.filter((l) => l.tokenId === tok.id);
        return {
          ...tok,
          parent,
          children,
          colonyName: colony?.name ?? '',
          colonyNameTelugu: colony?.nameTelugu ?? '',
          vaccinationCentre: colony?.vaccinationCentre ?? '',
          sessionDate: session?.sessionDate ?? effectiveDate,
          statusHistory,
        };
      });

    let totalChildren = 0;
    let pendingFamilies = 0;
    let calledFamilies = 0;
    let completedFamilies = 0;
    let absentFamilies = 0;
    let waitlistedFamilies = 0;

    for (const tok of hydratedTokens) {
      totalChildren += tok.childrenCount;
      if (tok.currentStatus === 'waiting') pendingFamilies++;
      else if (tok.currentStatus === 'called') calledFamilies++;
      else if (tok.currentStatus === 'queue_completed') completedFamilies++;
      else if (tok.currentStatus === 'absent') absentFamilies++;
      else if (tok.currentStatus === 'waitlisted') waitlistedFamilies++;
    }

    const currentCalled = [...hydratedTokens]
      .reverse()
      .find((t) => t.currentStatus === 'called');
    const nextWaiting = hydratedTokens.find((t) => t.currentStatus === 'waiting');
    const currentTokenDisplay =
      currentCalled?.tokenDisplay ?? nextWaiting?.tokenDisplay ?? (hydratedTokens.length ? hydratedTokens[hydratedTokens.length - 1].tokenDisplay : '—');

    let totalDailyLimit = 0;
    let remainingCapacity = 0;

    const colonyBreakdown = sessionsForDate.map((sess) => {
      const col = this.db.colonies.find((c) => c.id === sess.colonyId)!;
      const colTokens = hydratedTokens.filter((t) => t.sessionId === sess.id);
      const rem = Math.max(0, sess.dailyLimit - sess.lastTokenNumber);
      totalDailyLimit += sess.dailyLimit;
      remainingCapacity += rem;

      return {
        colonyId: col.id,
        colonyCode: col.code,
        colonyName: col.name,
        vaccinationCentre: col.vaccinationCentre,
        sessionId: sess.id,
        sessionStatus: sess.status,
        dailyLimit: sess.dailyLimit,
        issuedCount: sess.lastTokenNumber,
        remainingCapacity: rem,
        totalChildren: colTokens.reduce((sum, t) => sum + t.childrenCount, 0),
        waitingCount: colTokens.filter((t) => t.currentStatus === 'waiting').length,
        calledCount: colTokens.filter((t) => t.currentStatus === 'called').length,
        completedCount: colTokens.filter((t) => t.currentStatus === 'queue_completed').length,
        absentCount: colTokens.filter((t) => t.currentStatus === 'absent').length,
        waitlistedCount: colTokens.filter((t) => t.currentStatus === 'waitlisted').length,
      };
    });

    const historicalSessions = this.db.sessions
      .filter((s) => allowedIds.includes(s.colonyId))
      .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));

    return {
      stats: {
        sessionDate: effectiveDate,
        totalFamilies: hydratedTokens.length,
        totalChildren,
        currentTokenDisplay,
        pendingFamilies: pendingFamilies + calledFamilies,
        calledFamilies,
        completedFamilies,
        absentFamilies,
        waitlistedFamilies,
        remainingCapacity,
        totalDailyLimit,
        colonyBreakdown,
      },
      tokens: hydratedTokens,
      sessions: historicalSessions,
      colonies: scopedColonies,
      effectiveDate: this.getEffectiveISTDate(),
    };
  }

  public updateTokenStatus(
    user: StaffUser,
    tokenId: string,
    newStatus: QueueStatus,
    note = '',
  ): DailyTokenRecord {
    if (user.role === 'supervisor') {
      throw new Error('SUPERVISOR_READ_ONLY');
    }
    const token = this.db.tokens.find((t) => t.id === tokenId);
    if (!token) throw new Error('TOKEN_NOT_FOUND');

    if (user.role === 'asha_worker' && !user.assignedColonyIds.includes(token.colonyId)) {
      throw new Error('FORBIDDEN_COLONY_ACCESS');
    }

    const session = this.db.sessions.find((s) => s.id === token.sessionId);
    if (!session) throw new Error('SESSION_NOT_FOUND');
    if (session.status === 'closed') {
      throw new Error('SESSION_CLOSED_IMMUTABLE');
    }

    const previousStatus = token.currentStatus;
    const now = new Date().toISOString();
    token.currentStatus = newStatus;
    token.queueNote = note.trim();
    token.updatedAt = now;

    this.db.statusLogs.push({
      id: crypto.randomUUID(),
      tokenId: token.id,
      previousStatus,
      newStatus,
      changedByName: user.fullName,
      note: note.trim() || `Queue status updated to ${newStatus}`,
      changedAt: now,
    });

    this.appendAudit({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'TOKEN_QUEUE_STATUS_UPDATED',
      entityType: 'daily_tokens',
      entityId: token.id,
      colonyId: token.colonyId,
      reason: note.trim() || `Status changed from ${previousStatus} to ${newStatus}`,
      beforeData: { currentStatus: previousStatus },
      afterData: { currentStatus: newStatus, tokenDisplay: token.tokenDisplay },
    });

    this.save();
    return token;
  }

  public correctRegistration(
    user: StaffUser,
    tokenId: string,
    payload: {
      fatherName: string;
      motherName: string;
      mobile: string;
      children: Array<{ id?: string; fullName: string; dateOfBirth: string; gender: ChildInput['gender'] }>;
      reason: string;
    },
  ): DailyTokenRecord {
    if (user.role === 'supervisor') {
      throw new Error('SUPERVISOR_READ_ONLY');
    }
    if (!payload.reason || payload.reason.trim().length < 4) {
      throw new Error('Audit reason (minimum 4 characters) is required for registration corrections.');
    }

    const token = this.db.tokens.find((t) => t.id === tokenId);
    if (!token) throw new Error('TOKEN_NOT_FOUND');

    if (user.role === 'asha_worker' && !user.assignedColonyIds.includes(token.colonyId)) {
      throw new Error('FORBIDDEN_COLONY_ACCESS');
    }

    const session = this.db.sessions.find((s) => s.id === token.sessionId);
    if (!session || session.status === 'closed') {
      throw new Error('SESSION_CLOSED_IMMUTABLE');
    }

    const parent = this.db.parents.find((p) => p.id === token.parentId);
    if (!parent) throw new Error('PARENT_NOT_FOUND');

    const mobile = payload.mobile.trim();
    if (!validateIndianMobile(mobile)) {
      throw new Error('Valid 10-digit Indian mobile number is required.');
    }
    if (payload.children.length < 1 || payload.children.length > 5) {
      throw new Error('Children count must be between 1 and 5.');
    }

    const existingChildren = this.db.children.filter((c) => c.tokenId === token.id);
    const beforeData = {
      fatherName: parent.fatherName,
      motherName: parent.motherName,
      mobile: parent.mobile,
      children: existingChildren.map((c) => ({
        fullName: c.fullName,
        dateOfBirth: c.dateOfBirth,
        gender: c.gender,
      })),
    };

    const validatedChildren = payload.children.map((ch, i) => {
      const age = calculateChildAge(ch.dateOfBirth, session.sessionDate);
      if (age.isFuture) throw new Error(`Child #${i + 1}: Future date of birth is not allowed.`);
      if (!age.valid) throw new Error(`Child #${i + 1}: Valid date of birth required.`);
      if (!ch.fullName.trim()) throw new Error(`Child #${i + 1}: Name required.`);
      return {
        id: ch.id || crypto.randomUUID(),
        parentId: parent.id,
        tokenId: token.id,
        fullName: ch.fullName.trim(),
        dateOfBirth: ch.dateOfBirth,
        gender: ch.gender,
        ageLabelAtRegistration: age.labelEn,
        createdAt: new Date().toISOString(),
      };
    });

    parent.fatherName = payload.fatherName.trim();
    parent.motherName = payload.motherName.trim();
    parent.mobile = mobile;

    this.db.children = this.db.children.filter((c) => c.tokenId !== token.id);
    this.db.children.push(...validatedChildren);
    token.childrenCount = validatedChildren.length;
    token.updatedAt = new Date().toISOString();

    this.appendAudit({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'REGISTRATION_CORRECTED',
      entityType: 'daily_tokens',
      entityId: token.id,
      colonyId: token.colonyId,
      reason: payload.reason.trim(),
      beforeData,
      afterData: {
        fatherName: parent.fatherName,
        motherName: parent.motherName,
        mobile: parent.mobile,
        children: validatedChildren.map((c) => ({
          fullName: c.fullName,
          dateOfBirth: c.dateOfBirth,
          gender: c.gender,
        })),
      },
    });

    this.save();
    return token;
  }

  public closeSession(user: StaffUser, sessionId: string): VaccinationSession {
    if (user.role === 'supervisor') throw new Error('SUPERVISOR_READ_ONLY');
    const session = this.db.sessions.find((s) => s.id === sessionId);
    if (!session) throw new Error('SESSION_NOT_FOUND');

    if (user.role === 'asha_worker' && !user.assignedColonyIds.includes(session.colonyId)) {
      throw new Error('FORBIDDEN_COLONY_ACCESS');
    }
    if (session.status === 'closed') {
      return session;
    }

    session.status = 'closed';
    session.closedAt = new Date().toISOString();
    session.closedBy = user.id;
    session.closedByName = user.fullName;
    session.summarySnapshot = this.computeSessionSnapshot(session.id);

    this.appendAudit({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'SESSION_CLOSED_AND_ARCHIVED',
      entityType: 'vaccination_sessions',
      entityId: session.id,
      colonyId: session.colonyId,
      reason: 'End-of-day session closure confirmed by staff',
      beforeData: { status: 'open' },
      afterData: { status: 'closed', summary: session.summarySnapshot },
    });

    this.save();
    return session;
  }

  public reopenSession(user: StaffUser, sessionId: string, reason: string): VaccinationSession {
    if (user.role !== 'super_admin') {
      throw new Error('ONLY_SUPER_ADMIN_CAN_REOPEN');
    }
    if (!reason || reason.trim().length < 4) {
      throw new Error('A documented reason is required to reopen a closed session.');
    }

    const session = this.db.sessions.find((s) => s.id === sessionId);
    if (!session) throw new Error('SESSION_NOT_FOUND');

    session.status = 'open';
    session.reopenedAt = new Date().toISOString();
    session.reopenedByName = user.fullName;
    session.reopenReason = reason.trim();

    this.appendAudit({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'SESSION_REOPENED_BY_ADMIN',
      entityType: 'vaccination_sessions',
      entityId: session.id,
      colonyId: session.colonyId,
      reason: reason.trim(),
      beforeData: { status: 'closed' },
      afterData: { status: 'open' },
    });

    this.save();
    return session;
  }

  // -------------------- Admin Management --------------------

  public listColonies(): Colony[] {
    return this.db.colonies;
  }

  public createColony(
    admin: StaffUser,
    input: {
      code: string;
      name: string;
      nameTelugu?: string;
      vaccinationCentre: string;
      wardNumber?: string;
      district?: string;
      dailyLimit?: number;
      allowWaitlist?: boolean;
    },
  ): { colony: Colony; qrCode: QrCodeRecord } {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (code.length < 3) throw new Error('Colony code must be at least 3 alphanumeric characters.');
    if (this.db.colonies.some((c) => c.code === code)) {
      throw new Error(`Colony code ${code} already exists.`);
    }

    const now = new Date().toISOString();
    const limit = Math.min(500, Math.max(1, Number(input.dailyLimit) || 100));
    const colony: Colony = {
      id: crypto.randomUUID(),
      code,
      name: input.name.trim(),
      nameTelugu: (input.nameTelugu || '').trim(),
      vaccinationCentre: input.vaccinationCentre.trim(),
      wardNumber: (input.wardNumber || '').trim(),
      district: (input.district || 'Hyderabad').trim(),
      dailyLimit: limit,
      allowWaitlist: input.allowWaitlist ?? true,
      isActive: true,
      createdAt: now,
    };
    this.db.colonies.push(colony);

    // Automatically generate an active QR code for the new colony
    const qrCode: QrCodeRecord = {
      id: crypto.randomUUID(),
      colonyId: colony.id,
      assignedWorkerId: null,
      qrToken: `qr-${code.toLowerCase()}-${crypto.randomBytes(3).toString('hex')}`,
      label: `${colony.name} Primary QR`,
      isActive: true,
      scanCount: 0,
      createdAt: now,
    };
    this.db.qrCodes.push(qrCode);

    // Keep super admin assigned list in sync
    for (const u of this.db.users) {
      if (u.role === 'super_admin' && !u.assignedColonyIds.includes(colony.id)) {
        u.assignedColonyIds.push(colony.id);
      }
    }

    this.appendAudit({
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'COLONY_CREATED',
      entityType: 'colonies',
      entityId: colony.id,
      colonyId: colony.id,
      reason: `Created colony ${colony.name} (${colony.code})`,
      beforeData: null,
      afterData: { code: colony.code, dailyLimit: colony.dailyLimit, qrToken: qrCode.qrToken },
    });

    this.save();
    return { colony, qrCode };
  }

  public updateColony(
    admin: StaffUser,
    colonyId: string,
    patch: Partial<Pick<Colony, 'name' | 'nameTelugu' | 'vaccinationCentre' | 'wardNumber' | 'district' | 'dailyLimit' | 'allowWaitlist' | 'isActive'>>,
  ): Colony {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const col = this.db.colonies.find((c) => c.id === colonyId);
    if (!col) throw new Error('COLONY_NOT_FOUND');

    const before = { ...col };
    if (patch.name !== undefined) col.name = patch.name.trim();
    if (patch.nameTelugu !== undefined) col.nameTelugu = patch.nameTelugu.trim();
    if (patch.vaccinationCentre !== undefined) col.vaccinationCentre = patch.vaccinationCentre.trim();
    if (patch.wardNumber !== undefined) col.wardNumber = patch.wardNumber.trim();
    if (patch.district !== undefined) col.district = patch.district.trim();
    if (patch.dailyLimit !== undefined) {
      col.dailyLimit = Math.min(500, Math.max(1, Number(patch.dailyLimit) || 100));
      // Also update today's open session limit if present
      const todaySess = this.db.sessions.find(
        (s) => s.colonyId === col.id && s.sessionDate === this.getEffectiveISTDate() && s.status === 'open',
      );
      if (todaySess) todaySess.dailyLimit = col.dailyLimit;
    }
    if (patch.allowWaitlist !== undefined) col.allowWaitlist = Boolean(patch.allowWaitlist);
    if (patch.isActive !== undefined) col.isActive = Boolean(patch.isActive);

    this.appendAudit({
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'COLONY_UPDATED',
      entityType: 'colonies',
      entityId: col.id,
      colonyId: col.id,
      reason: 'Administrator updated colony configuration',
      beforeData: before as unknown as Record<string, unknown>,
      afterData: col as unknown as Record<string, unknown>,
    });

    this.save();
    return col;
  }

  public deleteColony(
    admin: StaffUser,
    colonyId: string,
  ): { deleted: boolean; archived: boolean; colonyName: string } {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const col = this.db.colonies.find((c) => c.id === colonyId);
    if (!col) throw new Error('COLONY_NOT_FOUND');

    const before = { ...col };
    const tokenIds = new Set(
      this.db.tokens.filter((t) => t.colonyId === colonyId).map((t) => t.id),
    );

    this.db.colonies = this.db.colonies.filter((c) => c.id !== colonyId);
    this.db.qrCodes = this.db.qrCodes.filter((q) => q.colonyId !== colonyId);
    this.db.sessions = this.db.sessions.filter((s) => s.colonyId !== colonyId);
    this.db.tokens = this.db.tokens.filter((t) => t.colonyId !== colonyId);
    this.db.parents = this.db.parents.filter((p) => p.colonyId !== colonyId);
    this.db.children = this.db.children.filter((c) => !tokenIds.has(c.tokenId));
    this.db.statusLogs = this.db.statusLogs.filter((l) => !tokenIds.has(l.tokenId));
    this.db.consents = this.db.consents.filter((c) => !tokenIds.has(c.tokenId));

    for (const u of this.db.users) {
      u.assignedColonyIds = u.assignedColonyIds.filter((id) => id !== colonyId);
    }

    this.appendAudit({
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'COLONY_DELETED',
      entityType: 'colonies',
      entityId: colonyId,
      colonyId: null,
      reason: `Administrator deleted colony ${col.name} (${col.code})`,
      beforeData: before as unknown as Record<string, unknown>,
      afterData: { deleted: true, removedTokens: tokenIds.size },
    });

    this.save();
    return { deleted: true, archived: false, colonyName: col.name };
  }

  public listStaffUsers(requester: StaffUser): StaffUser[] {
    if (requester.role !== 'super_admin' && requester.role !== 'supervisor') {
      throw new Error('FORBIDDEN');
    }
    return this.db.users.map((u) => this.sanitizeUser(u));
  }

  public createStaffUser(
    admin: StaffUser,
    input: {
      fullName: string;
      email: string;
      mobile: string;
      password: string;
      role: Exclude<StaffUser['role'], never>;
      workerCode?: string;
      assignedColonyIds: string[];
    },
  ): StaffUser {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const email = input.email.trim().toLowerCase();
    if (!email.includes('@')) throw new Error('Valid email is required.');
    if (this.db.users.some((u) => u.email === email)) {
      throw new Error('A staff account with this email already exists.');
    }
    if (!validateIndianMobile(input.mobile)) {
      throw new Error('Valid 10-digit Indian mobile number is required.');
    }
    if (!input.password || input.password.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }

    const now = new Date().toISOString();
    const seq = this.db.users.length + 1;
    const prefix = input.role === 'asha_worker' ? 'ASHA' : input.role === 'supervisor' ? 'SUP' : 'ADM';
    const user: StoredStaffUser = {
      id: crypto.randomUUID(),
      fullName: input.fullName.trim(),
      email,
      mobile: input.mobile.trim(),
      role: input.role,
      workerCode: (input.workerCode || `${prefix}-${String(seq).padStart(3, '0')}`).trim().toUpperCase(),
      assignedColonyIds:
        input.role === 'super_admin' || input.role === 'supervisor'
          ? this.db.colonies.map((c) => c.id)
          : input.assignedColonyIds,
      isActive: true,
      createdAt: now,
      passwordHash: hashPassword(input.password),
    };

    this.db.users.push(user);
    this.appendAudit({
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'STAFF_ACCOUNT_CREATED',
      entityType: 'asha_workers',
      entityId: user.id,
      colonyId: user.assignedColonyIds[0] ?? null,
      reason: `Created ${user.role} account for ${user.fullName}`,
      beforeData: null,
      afterData: { email: user.email, role: user.role, assignedColonyIds: user.assignedColonyIds },
    });

    this.save();
    return this.sanitizeUser(user);
  }

  public updateStaffUser(
    admin: StaffUser,
    userId: string,
    patch: {
      fullName?: string;
      mobile?: string;
      role?: StaffUser['role'];
      assignedColonyIds?: string[];
      isActive?: boolean;
      newPassword?: string;
    },
  ): StaffUser {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const target = this.db.users.find((u) => u.id === userId);
    if (!target) throw new Error('STAFF_NOT_FOUND');

    const before = {
      fullName: target.fullName,
      role: target.role,
      assignedColonyIds: target.assignedColonyIds,
      isActive: target.isActive,
    };

    if (patch.fullName !== undefined) target.fullName = patch.fullName.trim();
    if (patch.mobile !== undefined) {
      if (!validateIndianMobile(patch.mobile)) throw new Error('Invalid mobile number.');
      target.mobile = patch.mobile.trim();
    }
    if (patch.role !== undefined) target.role = patch.role;
    if (patch.assignedColonyIds !== undefined) target.assignedColonyIds = patch.assignedColonyIds;
    if (patch.isActive !== undefined) target.isActive = Boolean(patch.isActive);
    if (patch.newPassword && patch.newPassword.length >= 6) {
      target.passwordHash = hashPassword(patch.newPassword);
    }

    this.appendAudit({
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'STAFF_ACCOUNT_UPDATED',
      entityType: 'asha_workers',
      entityId: target.id,
      colonyId: target.assignedColonyIds[0] ?? null,
      reason: 'Administrator updated staff permissions or colony assignments',
      beforeData: before,
      afterData: {
        fullName: target.fullName,
        role: target.role,
        assignedColonyIds: target.assignedColonyIds,
        isActive: target.isActive,
      },
    });

    this.save();
    return this.sanitizeUser(target);
  }

  public listQrCodes(requester: StaffUser): Array<
    QrCodeRecord & {
      colonyName: string;
      colonyCode: string;
      vaccinationCentre: string;
      assignedWorkerName: string | null;
      totalRegistrations: number;
    }
  > {
    const allowedIds = this.getAllowedColonyIds(requester);
    return this.db.qrCodes
      .filter((q) => allowedIds.includes(q.colonyId))
      .map((q) => {
        const col = this.db.colonies.find((c) => c.id === q.colonyId);
        const worker = q.assignedWorkerId
          ? this.db.users.find((u) => u.id === q.assignedWorkerId)
          : null;
        const totalRegistrations = this.db.tokens.filter((t) => t.colonyId === q.colonyId).length;
        return {
          ...q,
          colonyName: col?.name ?? 'Unknown Colony',
          colonyCode: col?.code ?? '',
          vaccinationCentre: col?.vaccinationCentre ?? '',
          assignedWorkerName: worker?.fullName ?? null,
          totalRegistrations,
        };
      });
  }

  public createQrCode(
    admin: StaffUser,
    input: { colonyId: string; label: string; assignedWorkerId?: string | null },
  ): QrCodeRecord {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const col = this.db.colonies.find((c) => c.id === input.colonyId);
    if (!col) throw new Error('COLONY_NOT_FOUND');

    const qr: QrCodeRecord = {
      id: crypto.randomUUID(),
      colonyId: col.id,
      assignedWorkerId: input.assignedWorkerId || null,
      qrToken: `qr-${col.code.toLowerCase()}-${crypto.randomBytes(4).toString('hex')}`,
      label: input.label.trim() || `${col.name} QR Code`,
      isActive: true,
      scanCount: 0,
      createdAt: new Date().toISOString(),
    };
    this.db.qrCodes.push(qr);
    this.appendAudit({
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'QR_CODE_GENERATED',
      entityType: 'qr_codes',
      entityId: qr.id,
      colonyId: col.id,
      reason: `Generated unique QR code (${qr.qrToken}) for ${col.name}`,
      beforeData: null,
      afterData: { qrToken: qr.qrToken, label: qr.label },
    });
    this.save();
    return qr;
  }

  public updateQrCode(
    admin: StaffUser,
    qrId: string,
    patch: { isActive?: boolean; assignedWorkerId?: string | null; label?: string },
  ): QrCodeRecord {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const qr = this.db.qrCodes.find((q) => q.id === qrId);
    if (!qr) throw new Error('QR_NOT_FOUND');

    const before = { isActive: qr.isActive, assignedWorkerId: qr.assignedWorkerId, label: qr.label };
    if (patch.isActive !== undefined) qr.isActive = Boolean(patch.isActive);
    if (patch.assignedWorkerId !== undefined) qr.assignedWorkerId = patch.assignedWorkerId;
    if (patch.label !== undefined) qr.label = patch.label.trim();

    this.appendAudit({
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'QR_CODE_UPDATED',
      entityType: 'qr_codes',
      entityId: qr.id,
      colonyId: qr.colonyId,
      reason: patch.isActive === false ? 'QR code deactivated' : 'QR code updated',
      beforeData: before,
      afterData: { isActive: qr.isActive, assignedWorkerId: qr.assignedWorkerId, label: qr.label },
    });
    this.save();
    return qr;
  }

  public getReports(
    user: StaffUser,
    params: { type: 'daily' | 'colony' | 'monthly'; date?: string; month?: string },
  ) {
    const allowedIds = new Set(this.getAllowedColonyIds(user));
    const effectiveDate = params.date || this.getEffectiveISTDate();
    const effectiveMonth = params.month || effectiveDate.slice(0, 7); // YYYY-MM

    const relevantSessions = this.db.sessions.filter((s) => {
      if (!allowedIds.has(s.colonyId)) return false;
      if (params.type === 'monthly') return s.sessionDate.startsWith(effectiveMonth);
      return s.sessionDate === effectiveDate;
    });

    const sessionMap = new Map(relevantSessions.map((s) => [s.id, s]));
    const relevantTokens = this.db.tokens.filter((t) => sessionMap.has(t.sessionId));

    const colonySummary = this.db.colonies
      .filter((c) => allowedIds.has(c.id))
      .map((col) => {
        const colTokens = relevantTokens.filter((t) => t.colonyId === col.id);
        return {
          colonyId: col.id,
          colonyCode: col.code,
          colonyName: col.name,
          vaccinationCentre: col.vaccinationCentre,
          totalFamilies: colTokens.length,
          totalChildren: colTokens.reduce((sum, t) => sum + t.childrenCount, 0),
          completedFamilies: colTokens.filter((t) => t.currentStatus === 'queue_completed').length,
          waitingFamilies: colTokens.filter((t) => t.currentStatus === 'waiting' || t.currentStatus === 'called').length,
          absentFamilies: colTokens.filter((t) => t.currentStatus === 'absent').length,
          waitlistedFamilies: colTokens.filter((t) => t.currentStatus === 'waitlisted').length,
        };
      });

    const dailyRows = relevantTokens
      .sort((a, b) => a.registeredAt.localeCompare(b.registeredAt))
      .map((tok) => {
        const parent = this.db.parents.find((p) => p.id === tok.parentId);
        const col = this.db.colonies.find((c) => c.id === tok.colonyId);
        const sess = sessionMap.get(tok.sessionId);
        const kids = this.db.children.filter((c) => c.tokenId === tok.id);
        return {
          sessionDate: sess?.sessionDate ?? effectiveDate,
          colonyName: col?.name ?? '',
          tokenDisplay: tok.tokenDisplay,
          referenceCode: tok.referenceCode,
          fatherName: parent?.fatherName ?? '',
          motherName: parent?.motherName ?? '',
          mobile: parent?.mobile ?? '',
          childrenCount: kids.length,
          childrenSummary: kids.map((k) => `${k.fullName} (${k.gender}, ${k.ageLabelAtRegistration})`).join('; '),
          queueStatus: tok.currentStatus,
          registeredAt: tok.registeredAt,
        };
      });

    // Monthly date breakdown
    const byDateMap = new Map<
      string,
      { date: string; families: number; children: number; completed: number; absent: number; waiting: number }
    >();
    for (const row of dailyRows) {
      const entry = byDateMap.get(row.sessionDate) ?? {
        date: row.sessionDate,
        families: 0,
        children: 0,
        completed: 0,
        absent: 0,
        waiting: 0,
      };
      entry.families += 1;
      entry.children += row.childrenCount;
      if (row.queueStatus === 'queue_completed') entry.completed += 1;
      else if (row.queueStatus === 'absent') entry.absent += 1;
      else entry.waiting += 1;
      byDateMap.set(row.sessionDate, entry);
    }

    return {
      type: params.type,
      date: effectiveDate,
      month: effectiveMonth,
      totals: {
        totalFamilies: relevantTokens.length,
        totalChildren: relevantTokens.reduce((s, t) => s + t.childrenCount, 0),
        completedFamilies: relevantTokens.filter((t) => t.currentStatus === 'queue_completed').length,
        absentFamilies: relevantTokens.filter((t) => t.currentStatus === 'absent').length,
        pendingFamilies: relevantTokens.filter(
          (t) => t.currentStatus === 'waiting' || t.currentStatus === 'called',
        ).length,
        waitlistedFamilies: relevantTokens.filter((t) => t.currentStatus === 'waitlisted').length,
      },
      colonySummary,
      dailyRows,
      monthlyBreakdown: [...byDateMap.values()].sort((a, b) => b.date.localeCompare(a.date)),
    };
  }

  public getAuditLogs(user: StaffUser): AuditLogRecord[] {
    if (user.role !== 'super_admin' && user.role !== 'supervisor') {
      throw new Error('FORBIDDEN');
    }
    return [...this.db.auditLogs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 300);
  }

  private appendAudit(entry: Omit<AuditLogRecord, 'id' | 'createdAt'>): void {
    this.db.auditLogs.push({
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...entry,
    });
  }
}

export const balSevaStore = new BalSevaStore();
