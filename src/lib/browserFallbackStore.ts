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
} from './dateAge.ts';

interface StoredLocalStaff extends StaffUser {
  passwordHash: string;
}

interface LocalDbState {
  version: number;
  adminClaimed: boolean;
  users: StoredLocalStaff[];
  colonies: Colony[];
  qrCodes: QrCodeRecord[];
  sessions: VaccinationSession[];
  parents: ParentRecord[];
  tokens: DailyTokenRecord[];
  children: ChildRecord[];
  statusLogs: RegistrationStatusLog[];
  consents: ConsentRecord[];
  auditLogs: AuditLogRecord[];
}

const STORAGE_KEY = 'balseva_local_db_v1';

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'id-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
}

function randomHex(len: number): string {
  const bytes = new Uint8Array(len);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashSecret(value: string, salt: string): Promise<string> {
  const input = `${salt}:${value}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', buf);
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    return `${salt}:${hex}`;
  }
  // Fallback deterministic hash for non-secure contexts
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${salt}:${(h >>> 0).toString(16)}`;
}

async function verifySecret(value: string, stored: string): Promise<boolean> {
  const [salt] = stored.split(':');
  if (!salt) return false;
  const computed = await hashSecret(value, salt);
  return computed === stored;
}

function createSeedDb(): LocalDbState {
  const now = new Date().toISOString();
  const col1Id = randomId();
  const col2Id = randomId();
  const col3Id = randomId();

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
      id: randomId(),
      colonyId: col1Id,
      assignedWorkerId: null,
      qrToken: 'qr-shanti-01',
      label: 'Shanti Nagar Primary Gate QR',
      isActive: true,
      scanCount: 0,
      createdAt: now,
    },
    {
      id: randomId(),
      colonyId: col2Id,
      assignedWorkerId: null,
      qrToken: 'qr-gandhi-02',
      label: 'Gandhi Puram Block B Entrance QR',
      isActive: true,
      scanCount: 0,
      createdAt: now,
    },
    {
      id: randomId(),
      colonyId: col3Id,
      assignedWorkerId: null,
      qrToken: 'qr-lakshmi-03',
      label: 'Lakshmi Enclave Child Care Desk QR',
      isActive: true,
      scanCount: 0,
      createdAt: now,
    },
  ];

  return {
    version: 1,
    adminClaimed: false,
    users: [],
    colonies,
    qrCodes,
    sessions: [],
    parents: [],
    tokens: [],
    children: [],
    statusLogs: [],
    consents: [],
    auditLogs: [],
  };
}

class BrowserFallbackBalSevaStore {
  private currentUserId: string | null = null;

  private load(): LocalDbState {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LocalDbState;
        if (parsed && Array.isArray(parsed.colonies)) return parsed;
      }
    } catch {
      // ignore corrupted storage
    }
    const seeded = createSeedDb();
    this.save(seeded);
    return seeded;
  }

  private save(db: LocalDbState): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {
      // ignore quota errors
    }
  }

  private sanitizeUser(u: StoredLocalStaff): StaffUser {
    const { passwordHash: _ignored, ...safe } = u;
    return safe;
  }

  private requireAuth(db: LocalDbState): StaffUser {
    if (!this.currentUserId) throw new Error('Authentication required.');
    const u = db.users.find((x) => x.id === this.currentUserId && x.isActive);
    if (!u) throw new Error('Session expired. Please sign in again.');
    return this.sanitizeUser(u);
  }

  private appendAudit(db: LocalDbState, entry: Omit<AuditLogRecord, 'id' | 'createdAt'>): void {
    db.auditLogs.push({
      id: randomId(),
      createdAt: new Date().toISOString(),
      ...entry,
    });
  }

  private ensureTodaySession(db: LocalDbState, colonyId: string): VaccinationSession {
    const colony = db.colonies.find((c) => c.id === colonyId);
    if (!colony) throw new Error('Selected colony is currently inactive or unavailable.');
    const todayIST = getCurrentISTDateString();
    let changed = false;

    for (const s of db.sessions) {
      if (s.colonyId === colonyId && s.sessionDate < todayIST && s.status === 'open') {
        s.status = 'closed';
        s.closedAt = new Date().toISOString();
        s.closedByName = 'Automatic IST Midnight Archiver';
        s.summarySnapshot = this.computeSnapshot(db, s.id);
        changed = true;
      }
    }

    let session = db.sessions.find((s) => s.colonyId === colonyId && s.sessionDate === todayIST);
    if (!session) {
      session = {
        id: randomId(),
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
      db.sessions.push(session);
      changed = true;
    }

    if (changed) this.save(db);
    return session;
  }

  private computeSnapshot(db: LocalDbState, sessionId: string): SessionSummarySnapshot {
    const toks = db.tokens.filter((t) => t.sessionId === sessionId);
    return {
      totalFamilies: toks.length,
      totalChildren: toks.reduce((sum, t) => sum + t.childrenCount, 0),
      waitingFamilies: toks.filter((t) => t.currentStatus === 'waiting').length,
      calledFamilies: toks.filter((t) => t.currentStatus === 'called').length,
      completedFamilies: toks.filter((t) => t.currentStatus === 'queue_completed').length,
      absentFamilies: toks.filter((t) => t.currentStatus === 'absent').length,
      waitlistedFamilies: toks.filter((t) => t.currentStatus === 'waitlisted').length,
    };
  }

  public getPublicColonies(): { effectiveDate: string; colonies: PublicColonyDirectoryItem[] } {
    const db = this.load();
    const items: PublicColonyDirectoryItem[] = [];
    for (const colony of db.colonies) {
      if (!colony.isActive) continue;
      const qr = db.qrCodes.find((q) => q.colonyId === colony.id && q.isActive);
      if (!qr) continue;
      const session = this.ensureTodaySession(db, colony.id);
      const waitingAhead = db.tokens.filter(
        (t) =>
          t.sessionId === session.id &&
          !t.isWaitlist &&
          (t.currentStatus === 'waiting' || t.currentStatus === 'called'),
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
    return { effectiveDate: getCurrentISTDateString(), colonies: items };
  }

  public getQrContext(qrToken: string): PublicQrContext {
    const db = this.load();
    const qr = db.qrCodes.find((q) => q.qrToken === qrToken && q.isActive);
    if (!qr) {
      throw new Error('This QR code is invalid or currently deactivated. Please check with your ASHA worker.');
    }
    const colony = db.colonies.find((c) => c.id === qr.colonyId && c.isActive);
    if (!colony) throw new Error('Selected colony is currently inactive or unavailable.');
    const session = this.ensureTodaySession(db, colony.id);
    const sessTokens = db.tokens.filter((t) => t.sessionId === session.id);
    const waitingAhead = sessTokens.filter(
      (t) => !t.isWaitlist && (t.currentStatus === 'waiting' || t.currentStatus === 'called'),
    ).length;
    const called = [...sessTokens].reverse().find((t) => t.currentStatus === 'called');
    const done = [...sessTokens].reverse().find((t) => t.currentStatus === 'queue_completed');
    return {
      qrCode: { id: qr.id, qrToken: qr.qrToken, label: qr.label, isActive: qr.isActive },
      colony,
      session: {
        id: session.id,
        sessionDate: session.sessionDate,
        status: session.status,
        dailyLimit: session.dailyLimit,
        issuedCount: session.lastTokenNumber,
        remainingCapacity: Math.max(0, session.dailyLimit - session.lastTokenNumber),
        waitingAhead,
        currentServingToken: called?.tokenDisplay ?? done?.tokenDisplay ?? null,
      },
    };
  }

  public registerFamily(payload: {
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
  }): { receipt: TokenReceiptData } {
    const db = this.load();
    const actor = payload.allowWorkerWaitlist ? this.requireAuth(db) : null;
    const qr = payload.qrToken
      ? db.qrCodes.find((q) => q.qrToken === payload.qrToken && q.isActive)
      : db.qrCodes.find((q) => q.colonyId === payload.colonyId && q.isActive);
    const colony = qr
      ? db.colonies.find((c) => c.id === qr.colonyId && c.isActive)
      : payload.colonyId
        ? db.colonies.find((c) => c.id === payload.colonyId && c.isActive)
        : undefined;
    if (!colony) throw new Error('Selected colony is currently inactive or unavailable.');

    const fatherName = payload.fatherName.trim();
    const motherName = payload.motherName.trim();
    const mobile = payload.mobile.trim();
    if (fatherName.length < 2) throw new Error('Father name must be at least 2 characters.');
    if (motherName.length < 2) throw new Error('Mother name must be at least 2 characters.');
    if (!validateIndianMobile(mobile)) {
      throw new Error('Please enter a valid 10-digit mobile number starting with 6–9.');
    }
    if (!payload.consentAccepted) throw new Error('Parent consent is mandatory before registration.');
    if (!payload.children.length || payload.children.length > 5) {
      throw new Error('You must register between 1 and 5 children.');
    }

    const session = this.ensureTodaySession(db, colony.id);
    if (session.status === 'closed') {
      throw new Error("Today's vaccination registration session is already closed for this colony.");
    }

    const dup = db.tokens.find((tok) => {
      if (tok.sessionId !== session.id) return false;
      const p = db.parents.find((par) => par.id === tok.parentId);
      return p?.mobile === mobile;
    });
    if (dup) {
      const err = new Error(
        `This mobile number is already registered today in this colony (Token ${dup.tokenDisplay}, Ref: ${dup.referenceCode}). Use "Find My Token" to view or download your token.`,
      ) as Error & { code?: string };
      err.code = 'DUPLICATE_REGISTRATION';
      throw err;
    }

    const validatedChildren = payload.children.map((ch, idx) => {
      const age = calculateChildAge(ch.dateOfBirth, session.sessionDate);
      if (age.isFuture) throw new Error(`Child #${idx + 1}: Future date of birth is not allowed.`);
      if (!age.valid) throw new Error(`Child #${idx + 1}: Valid date of birth is required.`);
      return {
        fullName: ch.fullName.trim(),
        dateOfBirth: ch.dateOfBirth,
        gender: ch.gender,
        ageLabel: age.labelEn,
      };
    });

    let isWaitlist = false;
    let nextNum = 0;
    let tokenDisplay = '';
    if (session.lastTokenNumber >= session.dailyLimit) {
      if (payload.allowWorkerWaitlist && colony.allowWaitlist && actor) {
        isWaitlist = true;
        nextNum = session.lastWaitlistNumber + 1;
        tokenDisplay = `WL-${String(nextNum).padStart(2, '0')}`;
        session.lastWaitlistNumber = nextNum;
      } else {
        throw new Error(
          "Today's registration is full. Please contact the ASHA worker for waiting list assistance.",
        );
      }
    } else {
      nextNum = session.lastTokenNumber + 1;
      tokenDisplay = String(nextNum).padStart(3, '0');
      session.lastTokenNumber = nextNum;
    }

    const now = new Date().toISOString();
    const parentId = randomId();
    const tokenId = randomId();
    const referenceCode = `BSV-${session.sessionDate.replaceAll('-', '')}-${colony.code}-${tokenDisplay}`;

    db.parents.push({ id: parentId, colonyId: colony.id, fatherName, motherName, mobile, createdAt: now });
    const initialStatus: QueueStatus = isWaitlist ? 'waitlisted' : 'waiting';
    db.tokens.push({
      id: tokenId,
      sessionId: session.id,
      colonyId: colony.id,
      parentId,
      qrCodeId: qr?.id ?? null,
      tokenNumber: nextNum,
      isWaitlist,
      tokenDisplay,
      referenceCode,
      childrenCount: validatedChildren.length,
      currentStatus: initialStatus,
      queueNote: '',
      registeredVia: payload.allowWorkerWaitlist ? 'asha_worker' : 'qr_parent',
      registeredAt: now,
      updatedAt: now,
    });
    const createdKids: ChildRecord[] = validatedChildren.map((c) => ({
      id: randomId(),
      parentId,
      tokenId,
      fullName: c.fullName,
      dateOfBirth: c.dateOfBirth,
      gender: c.gender,
      ageLabelAtRegistration: c.ageLabel,
      createdAt: now,
    }));
    db.children.push(...createdKids);
    db.statusLogs.push({
      id: randomId(),
      tokenId,
      previousStatus: null,
      newStatus: initialStatus,
      changedByName: actor ? actor.fullName : 'Parent QR Self-Registration',
      note: isWaitlist ? 'Registered on worker-managed waitlist' : 'Initial QR registration completed',
      changedAt: now,
    });
    db.consents.push({
      id: randomId(),
      parentId,
      tokenId,
      consentVersion: 'v1.0-balseva-queue',
      consentText: payload.consentText,
      consented: true,
      consentedAt: now,
      clientLocale: payload.locale,
    });
    if (qr) qr.scanCount += 1;

    this.save(db);
    const waitingAhead = db.tokens.filter(
      (t) =>
        t.sessionId === session.id &&
        !t.isWaitlist &&
        t.id !== tokenId &&
        (t.currentStatus === 'waiting' || t.currentStatus === 'called'),
    ).length;

    return {
      receipt: {
        tokenId,
        tokenNumber: nextNum,
        tokenDisplay,
        isWaitlist,
        referenceCode,
        sessionDate: session.sessionDate,
        colonyId: colony.id,
        colonyName: colony.name,
        colonyNameTelugu: colony.nameTelugu,
        vaccinationCentre: colony.vaccinationCentre,
        fatherName,
        motherName,
        mobileMasked: maskMobileNumber(mobile),
        childrenCount: createdKids.length,
        children: createdKids.map((c) => ({
          fullName: c.fullName,
          dateOfBirth: c.dateOfBirth,
          gender: c.gender,
          ageLabel: c.ageLabelAtRegistration,
        })),
        currentStatus: initialStatus,
        waitingAhead,
        registeredAt: now,
      },
    };
  }

  public lookupOwnToken(payload: {
    mobile: string;
    referenceCode?: string;
    qrToken?: string;
  }): { receipt: TokenReceiptData } {
    const db = this.load();
    const mobile = payload.mobile.trim();
    const todayIST = getCurrentISTDateString();
    let matched: DailyTokenRecord | undefined;

    if (payload.referenceCode?.trim()) {
      const ref = payload.referenceCode.trim().toUpperCase();
      matched = db.tokens.find((tok) => {
        if (tok.referenceCode.toUpperCase() !== ref) return false;
        const p = db.parents.find((x) => x.id === tok.parentId);
        return p?.mobile === mobile;
      });
    } else if (payload.qrToken?.trim()) {
      const qr = db.qrCodes.find((q) => q.qrToken === payload.qrToken?.trim());
      if (qr) {
        const sess = db.sessions.find((s) => s.colonyId === qr.colonyId && s.sessionDate === todayIST);
        if (sess) {
          matched = db.tokens.find((tok) => {
            if (tok.sessionId !== sess.id) return false;
            const p = db.parents.find((x) => x.id === tok.parentId);
            return p?.mobile === mobile;
          });
        }
      }
    }

    if (!matched) {
      throw new Error(
        'No matching registration found. Please verify your 10-digit mobile number and reference code (or colony).',
      );
    }

    const parent = db.parents.find((p) => p.id === matched!.parentId)!;
    const colony = db.colonies.find((c) => c.id === matched!.colonyId)!;
    const session = db.sessions.find((s) => s.id === matched!.sessionId)!;
    const kids = db.children.filter((c) => c.tokenId === matched!.id);
    const waitingAhead = db.tokens.filter(
      (t) =>
        t.sessionId === session.id &&
        !t.isWaitlist &&
        t.tokenNumber < matched!.tokenNumber &&
        (t.currentStatus === 'waiting' || t.currentStatus === 'called'),
    ).length;

    return {
      receipt: {
        tokenId: matched.id,
        tokenNumber: matched.tokenNumber,
        tokenDisplay: matched.tokenDisplay,
        isWaitlist: matched.isWaitlist,
        referenceCode: matched.referenceCode,
        sessionDate: session.sessionDate,
        colonyId: colony.id,
        colonyName: colony.name,
        colonyNameTelugu: colony.nameTelugu,
        vaccinationCentre: colony.vaccinationCentre,
        fatherName: parent.fatherName,
        motherName: parent.motherName,
        mobileMasked: maskMobileNumber(parent.mobile),
        childrenCount: kids.length,
        children: kids.map((c) => ({
          fullName: c.fullName,
          dateOfBirth: c.dateOfBirth,
          gender: c.gender,
          ageLabel: c.ageLabelAtRegistration,
        })),
        currentStatus: matched.currentStatus,
        waitingAhead,
        registeredAt: matched.registeredAt,
      },
    };
  }

  public getAuthStatus() {
    const db = this.load();
    return {
      adminClaimed: db.adminClaimed && db.users.some((u) => u.role === 'super_admin' && u.isActive),
      envAdminConfigured: false,
      effectiveDate: getCurrentISTDateString(),
    };
  }

  public async claimFirstAdmin(payload: {
    fullName: string;
    email: string;
    mobile: string;
    password: string;
  }): Promise<StaffUser> {
    const db = this.load();
    if (db.adminClaimed && db.users.some((u) => u.role === 'super_admin')) {
      throw new Error('Super Administrator account has already been set up.');
    }
    const salt = randomHex(8);
    const admin: StoredLocalStaff = {
      id: randomId(),
      fullName: payload.fullName.trim(),
      email: payload.email.trim().toLowerCase(),
      mobile: payload.mobile.trim(),
      role: 'super_admin',
      workerCode: 'ADM-001',
      assignedColonyIds: db.colonies.map((c) => c.id),
      isActive: true,
      createdAt: new Date().toISOString(),
      passwordHash: await hashSecret(payload.password, salt),
    };
    db.users.push(admin);
    db.adminClaimed = true;
    this.appendAudit(db, {
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'FIRST_RUN_ADMIN_CLAIMED',
      entityType: 'profiles',
      entityId: admin.id,
      colonyId: null,
      reason: 'Initial Super Administrator account created',
      beforeData: null,
      afterData: { email: admin.email, role: admin.role },
    });
    this.save(db);
    this.currentUserId = admin.id;
    return this.sanitizeUser(admin);
  }

  public async loginStaff(email: string, password: string): Promise<StaffUser> {
    const db = this.load();
    const normalized = email.trim().toLowerCase();
    const user = db.users.find((u) => u.email === normalized && u.isActive);
    if (!user || !(await verifySecret(password, user.passwordHash))) {
      throw new Error('Invalid email or password.');
    }
    this.currentUserId = user.id;
    return this.sanitizeUser(user);
  }

  public logoutStaff(): { ok: boolean } {
    this.currentUserId = null;
    return { ok: true };
  }

  private getAllowedColonyIds(db: LocalDbState, user: StaffUser): string[] {
    if (user.role === 'super_admin' || user.role === 'supervisor') {
      return db.colonies.map((c) => c.id);
    }
    return user.assignedColonyIds;
  }

  public getStaffDashboard(params: { colonyId?: string; date?: string } = {}) {
    const db = this.load();
    const user = this.requireAuth(db);
    const allowedIds = this.getAllowedColonyIds(db, user);
    const todayIST = getCurrentISTDateString();
    const effectiveDate = params.date || todayIST;
    const scopedColonies = db.colonies.filter((c) => allowedIds.includes(c.id));
    const targetColonies =
      params.colonyId && params.colonyId !== 'all'
        ? scopedColonies.filter((c) => c.id === params.colonyId)
        : scopedColonies;

    if (effectiveDate === todayIST) {
      for (const col of targetColonies) {
        if (col.isActive) this.ensureTodaySession(db, col.id);
      }
    }

    const targetIds = new Set(targetColonies.map((c) => c.id));
    const sessionsForDate = db.sessions.filter(
      (s) => s.sessionDate === effectiveDate && targetIds.has(s.colonyId),
    );
    const sessionIds = new Set(sessionsForDate.map((s) => s.id));

    const tokens: DailyTokenRecord[] = db.tokens
      .filter((t) => sessionIds.has(t.sessionId))
      .sort((a, b) => (a.isWaitlist !== b.isWaitlist ? (a.isWaitlist ? 1 : -1) : a.tokenNumber - b.tokenNumber))
      .map((tok) => {
        const parent = db.parents.find((p) => p.id === tok.parentId);
        const col = db.colonies.find((c) => c.id === tok.colonyId);
        const children = db.children.filter((c) => c.tokenId === tok.id);
        const statusHistory = db.statusLogs.filter((l) => l.tokenId === tok.id);
        return {
          ...tok,
          parent,
          children,
          colonyName: col?.name ?? '',
          colonyNameTelugu: col?.nameTelugu ?? '',
          vaccinationCentre: col?.vaccinationCentre ?? '',
          sessionDate: effectiveDate,
          statusHistory,
        };
      });

    let totalDailyLimit = 0;
    let remainingCapacity = 0;
    const colonyBreakdown = sessionsForDate.map((sess) => {
      const col = db.colonies.find((c) => c.id === sess.colonyId)!;
      const colTokens = tokens.filter((t) => t.sessionId === sess.id);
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
        totalChildren: colTokens.reduce((s, t) => s + t.childrenCount, 0),
        waitingCount: colTokens.filter((t) => t.currentStatus === 'waiting').length,
        calledCount: colTokens.filter((t) => t.currentStatus === 'called').length,
        completedCount: colTokens.filter((t) => t.currentStatus === 'queue_completed').length,
        absentCount: colTokens.filter((t) => t.currentStatus === 'absent').length,
        waitlistedCount: colTokens.filter((t) => t.currentStatus === 'waitlisted').length,
      };
    });

    const currentCalled = [...tokens].reverse().find((t) => t.currentStatus === 'called');
    const nextWaiting = tokens.find((t) => t.currentStatus === 'waiting');
    const stats: DashboardStats = {
      sessionDate: effectiveDate,
      totalFamilies: tokens.length,
      totalChildren: tokens.reduce((s, t) => s + t.childrenCount, 0),
      currentTokenDisplay:
        currentCalled?.tokenDisplay ??
        nextWaiting?.tokenDisplay ??
        (tokens.length ? tokens[tokens.length - 1].tokenDisplay : '—'),
      pendingFamilies: tokens.filter(
        (t) => t.currentStatus === 'waiting' || t.currentStatus === 'called',
      ).length,
      calledFamilies: tokens.filter((t) => t.currentStatus === 'called').length,
      completedFamilies: tokens.filter((t) => t.currentStatus === 'queue_completed').length,
      absentFamilies: tokens.filter((t) => t.currentStatus === 'absent').length,
      waitlistedFamilies: tokens.filter((t) => t.currentStatus === 'waitlisted').length,
      remainingCapacity,
      totalDailyLimit,
      colonyBreakdown,
    };

    const sessions = db.sessions
      .filter((s) => allowedIds.includes(s.colonyId))
      .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));

    return { stats, tokens, sessions, colonies: scopedColonies, effectiveDate: todayIST };
  }

  public updateTokenStatus(tokenId: string, status: QueueStatus, note = '') {
    const db = this.load();
    const user = this.requireAuth(db);
    if (user.role === 'supervisor') throw new Error('Supervisors have monitoring access only.');
    const token = db.tokens.find((t) => t.id === tokenId);
    if (!token) throw new Error('Token not found.');
    const prev = token.currentStatus;
    const now = new Date().toISOString();
    token.currentStatus = status;
    token.queueNote = note.trim();
    token.updatedAt = now;
    db.statusLogs.push({
      id: randomId(),
      tokenId,
      previousStatus: prev,
      newStatus: status,
      changedByName: user.fullName,
      note: note.trim() || `Queue status updated to ${status}`,
      changedAt: now,
    });
    this.save(db);
    return { token };
  }

  public correctRegistration(
    tokenId: string,
    payload: {
      fatherName: string;
      motherName: string;
      mobile: string;
      children: Array<{ id?: string; fullName: string; dateOfBirth: string; gender: ChildInput['gender'] }>;
      reason: string;
    },
  ) {
    const db = this.load();
    const user = this.requireAuth(db);
    if (user.role === 'supervisor') throw new Error('Supervisors have monitoring access only.');
    const token = db.tokens.find((t) => t.id === tokenId);
    if (!token) throw new Error('Token not found.');
    const parent = db.parents.find((p) => p.id === token.parentId)!;
    const sess = db.sessions.find((s) => s.id === token.sessionId)!;

    parent.fatherName = payload.fatherName.trim();
    parent.motherName = payload.motherName.trim();
    parent.mobile = payload.mobile.trim();

    db.children = db.children.filter((c) => c.tokenId !== tokenId);
    for (const ch of payload.children) {
      const age = calculateChildAge(ch.dateOfBirth, sess.sessionDate);
      if (age.isFuture || !age.valid) throw new Error('Valid non-future Date of Birth required.');
      db.children.push({
        id: ch.id || randomId(),
        parentId: parent.id,
        tokenId,
        fullName: ch.fullName.trim(),
        dateOfBirth: ch.dateOfBirth,
        gender: ch.gender,
        ageLabelAtRegistration: age.labelEn,
        createdAt: new Date().toISOString(),
      });
    }
    token.childrenCount = payload.children.length;
    token.updatedAt = new Date().toISOString();
    this.appendAudit(db, {
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'REGISTRATION_CORRECTED',
      entityType: 'daily_tokens',
      entityId: tokenId,
      colonyId: token.colonyId,
      reason: payload.reason.trim(),
      beforeData: null,
      afterData: { fatherName: parent.fatherName, motherName: parent.motherName },
    });
    this.save(db);
    return { token };
  }

  public closeSession(sessionId: string) {
    const db = this.load();
    const user = this.requireAuth(db);
    const s = db.sessions.find((x) => x.id === sessionId);
    if (!s) throw new Error('Session not found.');
    s.status = 'closed';
    s.closedAt = new Date().toISOString();
    s.closedBy = user.id;
    s.closedByName = user.fullName;
    s.summarySnapshot = this.computeSnapshot(db, s.id);
    this.save(db);
    return { session: s };
  }

  public reopenSession(sessionId: string, reason: string) {
    const db = this.load();
    const user = this.requireAuth(db);
    if (user.role !== 'super_admin') throw new Error('Super Administrator permission required.');
    const s = db.sessions.find((x) => x.id === sessionId);
    if (!s) throw new Error('Session not found.');
    s.status = 'open';
    s.reopenedAt = new Date().toISOString();
    s.reopenedByName = user.fullName;
    s.reopenReason = reason.trim();
    this.save(db);
    return { session: s };
  }

  public createColony(payload: {
    code: string;
    name: string;
    nameTelugu?: string;
    vaccinationCentre: string;
    wardNumber?: string;
    district?: string;
    dailyLimit?: number;
    allowWaitlist?: boolean;
  }) {
    const db = this.load();
    const admin = this.requireAuth(db);
    if (admin.role !== 'super_admin') throw new Error('Super Administrator permission required.');
    const code = payload.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (db.colonies.some((c) => c.code === code)) throw new Error(`Colony code ${code} already exists.`);
    const now = new Date().toISOString();
    const colony: Colony = {
      id: randomId(),
      code,
      name: payload.name.trim(),
      nameTelugu: (payload.nameTelugu || '').trim(),
      vaccinationCentre: payload.vaccinationCentre.trim(),
      wardNumber: (payload.wardNumber || '').trim(),
      district: (payload.district || 'Hyderabad').trim(),
      dailyLimit: Math.min(500, Math.max(1, Number(payload.dailyLimit) || 100)),
      allowWaitlist: payload.allowWaitlist ?? true,
      isActive: true,
      createdAt: now,
    };
    const qrCode: QrCodeRecord = {
      id: randomId(),
      colonyId: colony.id,
      assignedWorkerId: null,
      qrToken: `qr-${code.toLowerCase()}-${randomHex(3)}`,
      label: `${colony.name} Primary QR`,
      isActive: true,
      scanCount: 0,
      createdAt: now,
    };
    db.colonies.push(colony);
    db.qrCodes.push(qrCode);
    for (const u of db.users) {
      if (u.role === 'super_admin') u.assignedColonyIds.push(colony.id);
    }
    this.appendAudit(db, {
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'COLONY_CREATED',
      entityType: 'colonies',
      entityId: colony.id,
      colonyId: colony.id,
      reason: `Created colony ${colony.name} (${code})`,
      beforeData: null,
      afterData: { code, name: colony.name },
    });
    this.save(db);
    return { colony, qrCode };
  }

  public updateColony(colonyId: string, patch: Partial<Colony>) {
    const db = this.load();
    const admin = this.requireAuth(db);
    if (admin.role !== 'super_admin') throw new Error('Super Administrator permission required.');
    const col = db.colonies.find((c) => c.id === colonyId);
    if (!col) throw new Error('Colony not found.');
    if (patch.name !== undefined) col.name = patch.name.trim();
    if (patch.nameTelugu !== undefined) col.nameTelugu = patch.nameTelugu.trim();
    if (patch.vaccinationCentre !== undefined) col.vaccinationCentre = patch.vaccinationCentre.trim();
    if (patch.wardNumber !== undefined) col.wardNumber = patch.wardNumber.trim();
    if (patch.district !== undefined) col.district = patch.district.trim();
    if (patch.dailyLimit !== undefined) {
      col.dailyLimit = Math.min(500, Math.max(1, Number(patch.dailyLimit) || 100));
    }
    if (patch.allowWaitlist !== undefined) col.allowWaitlist = Boolean(patch.allowWaitlist);
    if (patch.isActive !== undefined) col.isActive = Boolean(patch.isActive);
    this.appendAudit(db, {
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'COLONY_UPDATED',
      entityType: 'colonies',
      entityId: col.id,
      colonyId: col.id,
      reason: `Updated colony ${col.name}`,
      beforeData: null,
      afterData: { name: col.name, dailyLimit: col.dailyLimit, isActive: col.isActive },
    });
    this.save(db);
    return { colony: col };
  }

  public deleteColony(colonyId: string) {
    const db = this.load();
    const admin = this.requireAuth(db);
    if (admin.role !== 'super_admin') throw new Error('Super Administrator permission required.');
    const col = db.colonies.find((c) => c.id === colonyId);
    if (!col) throw new Error('Colony not found.');
    const tokenIds = new Set(db.tokens.filter((t) => t.colonyId === colonyId).map((t) => t.id));
    db.colonies = db.colonies.filter((c) => c.id !== colonyId);
    db.qrCodes = db.qrCodes.filter((q) => q.colonyId !== colonyId);
    db.sessions = db.sessions.filter((s) => s.colonyId !== colonyId);
    db.tokens = db.tokens.filter((t) => t.colonyId !== colonyId);
    db.parents = db.parents.filter((p) => p.colonyId !== colonyId);
    db.children = db.children.filter((c) => !tokenIds.has(c.tokenId));
    db.statusLogs = db.statusLogs.filter((l) => !tokenIds.has(l.tokenId));
    db.consents = db.consents.filter((c) => !tokenIds.has(c.tokenId));
    for (const u of db.users) {
      u.assignedColonyIds = u.assignedColonyIds.filter((id) => id !== colonyId);
    }
    this.appendAudit(db, {
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'COLONY_DELETED',
      entityType: 'colonies',
      entityId: colonyId,
      colonyId: null,
      reason: `Deleted colony ${col.name} (${col.code})`,
      beforeData: { name: col.name, code: col.code },
      afterData: { deleted: true },
    });
    this.save(db);
    return { deleted: true, archived: false, colonyName: col.name };
  }

  public listWorkers() {
    const db = this.load();
    this.requireAuth(db);
    return { workers: db.users.map((u) => this.sanitizeUser(u)) };
  }

  public async createWorker(payload: {
    fullName: string;
    email: string;
    mobile: string;
    password: string;
    role: StaffUser['role'];
    workerCode?: string;
    assignedColonyIds: string[];
  }) {
    const db = this.load();
    const admin = this.requireAuth(db);
    if (admin.role !== 'super_admin') throw new Error('Super Administrator permission required.');
    const email = payload.email.trim().toLowerCase();
    if (db.users.some((u) => u.email === email)) throw new Error('Email already exists.');
    const prefix = payload.role === 'asha_worker' ? 'ASHA' : payload.role === 'supervisor' ? 'SUP' : 'ADM';
    const worker: StoredLocalStaff = {
      id: randomId(),
      fullName: payload.fullName.trim(),
      email,
      mobile: payload.mobile.trim(),
      role: payload.role,
      workerCode: (payload.workerCode || `${prefix}-${String(db.users.length + 1).padStart(3, '0')}`)
        .trim()
        .toUpperCase(),
      assignedColonyIds:
        payload.role === 'super_admin' || payload.role === 'supervisor'
          ? db.colonies.map((c) => c.id)
          : payload.assignedColonyIds,
      isActive: true,
      createdAt: new Date().toISOString(),
      passwordHash: await hashSecret(payload.password, randomHex(8)),
    };
    db.users.push(worker);
    this.appendAudit(db, {
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'STAFF_ACCOUNT_CREATED',
      entityType: 'asha_workers',
      entityId: worker.id,
      colonyId: worker.assignedColonyIds[0] ?? null,
      reason: `Added ${worker.role} ${worker.fullName}`,
      beforeData: null,
      afterData: { fullName: worker.fullName, email },
    });
    this.save(db);
    return { worker: this.sanitizeUser(worker) };
  }

  public async updateWorker(
    workerId: string,
    patch: {
      fullName?: string;
      mobile?: string;
      role?: StaffUser['role'];
      assignedColonyIds?: string[];
      isActive?: boolean;
      newPassword?: string;
    },
  ) {
    const db = this.load();
    const admin = this.requireAuth(db);
    if (admin.role !== 'super_admin') throw new Error('Super Administrator permission required.');
    const target = db.users.find((u) => u.id === workerId);
    if (!target) throw new Error('Staff account not found.');
    if (patch.fullName !== undefined) target.fullName = patch.fullName.trim();
    if (patch.mobile !== undefined) target.mobile = patch.mobile.trim();
    if (patch.role !== undefined) target.role = patch.role;
    if (patch.assignedColonyIds !== undefined) target.assignedColonyIds = patch.assignedColonyIds;
    if (patch.isActive !== undefined) target.isActive = Boolean(patch.isActive);
    if (patch.newPassword && patch.newPassword.length >= 6) {
      target.passwordHash = await hashSecret(patch.newPassword, randomHex(8));
    }
    this.save(db);
    return { worker: this.sanitizeUser(target) };
  }

  public listQrCodes() {
    const db = this.load();
    const user = this.requireAuth(db);
    const allowed = new Set(this.getAllowedColonyIds(db, user));
    return {
      qrCodes: db.qrCodes
        .filter((q) => allowed.has(q.colonyId))
        .map((q) => {
          const col = db.colonies.find((c) => c.id === q.colonyId);
          const worker = q.assignedWorkerId
            ? db.users.find((u) => u.id === q.assignedWorkerId)
            : null;
          return {
            ...q,
            colonyName: col?.name ?? '',
            colonyCode: col?.code ?? '',
            vaccinationCentre: col?.vaccinationCentre ?? '',
            assignedWorkerName: worker?.fullName ?? null,
            totalRegistrations: db.tokens.filter((t) => t.colonyId === q.colonyId).length,
          };
        }),
    };
  }

  public createQrCode(payload: { colonyId: string; label: string; assignedWorkerId?: string | null }) {
    const db = this.load();
    const admin = this.requireAuth(db);
    if (admin.role !== 'super_admin') throw new Error('Super Administrator permission required.');
    const col = db.colonies.find((c) => c.id === payload.colonyId);
    if (!col) throw new Error('Colony not found.');
    const qrCode: QrCodeRecord = {
      id: randomId(),
      colonyId: col.id,
      assignedWorkerId: payload.assignedWorkerId || null,
      qrToken: `qr-${col.code.toLowerCase()}-${randomHex(4)}`,
      label: payload.label.trim() || `${col.name} QR`,
      isActive: true,
      scanCount: 0,
      createdAt: new Date().toISOString(),
    };
    db.qrCodes.push(qrCode);
    this.save(db);
    return { qrCode };
  }

  public updateQrCode(qrId: string, patch: { isActive?: boolean; assignedWorkerId?: string | null; label?: string }) {
    const db = this.load();
    const admin = this.requireAuth(db);
    if (admin.role !== 'super_admin') throw new Error('Super Administrator permission required.');
    const qr = db.qrCodes.find((q) => q.id === qrId);
    if (!qr) throw new Error('QR code not found.');
    if (patch.isActive !== undefined) qr.isActive = Boolean(patch.isActive);
    if (patch.assignedWorkerId !== undefined) qr.assignedWorkerId = patch.assignedWorkerId;
    if (patch.label !== undefined) qr.label = patch.label.trim();
    this.save(db);
    return { qrCode: qr };
  }

  public getReports(params: { type: 'daily' | 'colony' | 'monthly'; date?: string; month?: string }) {
    const db = this.load();
    const user = this.requireAuth(db);
    const allowed = new Set(this.getAllowedColonyIds(db, user));
    const effectiveDate = params.date || getCurrentISTDateString();
    const effectiveMonth = params.month || effectiveDate.slice(0, 7);
    const relSessions = db.sessions.filter((s) => {
      if (!allowed.has(s.colonyId)) return false;
      return params.type === 'monthly'
        ? s.sessionDate.startsWith(effectiveMonth)
        : s.sessionDate === effectiveDate;
    });
    const sessMap = new Map(relSessions.map((s) => [s.id, s]));
    const relTokens = db.tokens.filter((t) => sessMap.has(t.sessionId));

    const colonySummary = db.colonies
      .filter((c) => allowed.has(c.id))
      .map((col) => {
        const colToks = relTokens.filter((t) => t.colonyId === col.id);
        return {
          colonyId: col.id,
          colonyCode: col.code,
          colonyName: col.name,
          vaccinationCentre: col.vaccinationCentre,
          totalFamilies: colToks.length,
          totalChildren: colToks.reduce((s, t) => s + t.childrenCount, 0),
          completedFamilies: colToks.filter((t) => t.currentStatus === 'queue_completed').length,
          waitingFamilies: colToks.filter(
            (t) => t.currentStatus === 'waiting' || t.currentStatus === 'called',
          ).length,
          absentFamilies: colToks.filter((t) => t.currentStatus === 'absent').length,
          waitlistedFamilies: colToks.filter((t) => t.currentStatus === 'waitlisted').length,
        };
      });

    const dailyRows = relTokens.map((t) => {
      const p = db.parents.find((x) => x.id === t.parentId);
      const col = db.colonies.find((c) => c.id === t.colonyId);
      const kids = db.children.filter((c) => c.tokenId === t.id);
      return {
        sessionDate: sessMap.get(t.sessionId)?.sessionDate ?? effectiveDate,
        colonyName: col?.name ?? '',
        tokenDisplay: t.tokenDisplay,
        referenceCode: t.referenceCode,
        fatherName: p?.fatherName ?? '',
        motherName: p?.motherName ?? '',
        mobile: p?.mobile ?? '',
        childrenCount: kids.length,
        childrenSummary: kids
          .map((k) => `${k.fullName} (${k.gender}, ${k.ageLabelAtRegistration})`)
          .join('; '),
        queueStatus: t.currentStatus,
        registeredAt: t.registeredAt,
      };
    });

    const byDate = new Map<
      string,
      { date: string; families: number; children: number; completed: number; absent: number; waiting: number }
    >();
    for (const r of dailyRows) {
      const e = byDate.get(r.sessionDate) ?? {
        date: r.sessionDate,
        families: 0,
        children: 0,
        completed: 0,
        absent: 0,
        waiting: 0,
      };
      e.families += 1;
      e.children += r.childrenCount;
      if (r.queueStatus === 'queue_completed') e.completed += 1;
      else if (r.queueStatus === 'absent') e.absent += 1;
      else e.waiting += 1;
      byDate.set(r.sessionDate, e);
    }

    return {
      type: params.type,
      date: effectiveDate,
      month: effectiveMonth,
      totals: {
        totalFamilies: relTokens.length,
        totalChildren: relTokens.reduce((s, t) => s + t.childrenCount, 0),
        completedFamilies: relTokens.filter((t) => t.currentStatus === 'queue_completed').length,
        absentFamilies: relTokens.filter((t) => t.currentStatus === 'absent').length,
        pendingFamilies: relTokens.filter(
          (t) => t.currentStatus === 'waiting' || t.currentStatus === 'called',
        ).length,
        waitlistedFamilies: relTokens.filter((t) => t.currentStatus === 'waitlisted').length,
      },
      colonySummary,
      dailyRows,
      monthlyBreakdown: [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date)),
    };
  }

  public getAuditLogs() {
    const db = this.load();
    this.requireAuth(db);
    return { logs: [...db.auditLogs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 300) };
  }
}

export const browserFallbackStore = new BrowserFallbackBalSevaStore();
