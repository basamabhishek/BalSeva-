import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AuditLogRecord,
  ChildInput,
  ChildRecord,
  Colony,
  DailyTokenRecord,
  DashboardStats,
  Locale,
  ParentRecord,
  PublicColonyDirectoryItem,
  PublicQrContext,
  QrCodeRecord,
  QueueStatus,
  RegistrationStatusLog,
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

function getSupabaseServerUrl(): string {
  return (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  ).trim();
}

function getSupabaseServiceKey(): string {
  return (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim();
}

function getSupabaseAnonKey(): string {
  return (
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
}

export function isSupabaseServerEnabled(): boolean {
  const url = getSupabaseServerUrl();
  const serviceKey = getSupabaseServiceKey();
  return Boolean(url.startsWith('https://') && serviceKey.length > 20);
}

let adminClient: SupabaseClient | null = null;
let authClient: SupabaseClient | null = null;

function getAdminClient(): SupabaseClient {
  if (!adminClient) {
    adminClient = createClient(getSupabaseServerUrl(), getSupabaseServiceKey(), {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return adminClient;
}

function getAuthClient(): SupabaseClient {
  if (!authClient) {
    const key = getSupabaseAnonKey() || getSupabaseServiceKey();
    authClient = createClient(getSupabaseServerUrl(), key, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return authClient;
}

function mapColony(row: Record<string, unknown>): Colony {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    nameTelugu: String(row.name_telugu ?? ''),
    vaccinationCentre: String(row.vaccination_centre),
    wardNumber: String(row.ward_number ?? ''),
    district: String(row.district ?? 'Hyderabad'),
    dailyLimit: Number(row.daily_limit ?? 100),
    allowWaitlist: Boolean(row.allow_waitlist ?? true),
    isActive: Boolean(row.is_active ?? true),
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

function mapQr(row: Record<string, unknown>): QrCodeRecord {
  return {
    id: String(row.id),
    colonyId: String(row.colony_id),
    assignedWorkerId: row.assigned_worker_id ? String(row.assigned_worker_id) : null,
    qrToken: String(row.qr_token),
    label: String(row.label),
    isActive: Boolean(row.is_active ?? true),
    scanCount: Number(row.scan_count ?? 0),
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

function mapSession(row: Record<string, unknown>): VaccinationSession {
  return {
    id: String(row.id),
    colonyId: String(row.colony_id),
    sessionDate: String(row.session_date),
    dailyLimit: Number(row.daily_limit ?? 100),
    lastTokenNumber: Number(row.last_token_number ?? 0),
    lastWaitlistNumber: Number(row.last_waitlist_number ?? 0),
    status: row.status === 'closed' ? 'closed' : 'open',
    openedAt: String(row.opened_at ?? new Date().toISOString()),
    closedAt: row.closed_at ? String(row.closed_at) : null,
    closedBy: row.closed_by ? String(row.closed_by) : null,
    closedByName: null,
    reopenedAt: row.reopened_at ? String(row.reopened_at) : null,
    reopenedByName: null,
    reopenReason: row.reopen_reason ? String(row.reopen_reason) : null,
    summarySnapshot: (row.summary_snapshot as VaccinationSession['summarySnapshot']) ?? null,
  };
}

function checkMigrationError(err: { message?: string; code?: string } | null): void {
  if (!err) return;
  if (err.code === '42P01' || err.message?.includes('Could not find the table')) {
    throw new Error(
      'SUPABASE_SCHEMA_NOT_APPLIED: Please run the BalSeva SQL schema script in your Supabase SQL Editor first.',
    );
  }
  throw new Error(err.message || 'Supabase database request failed.');
}

class SupabaseBalSevaBackend {
  public getEffectiveISTDate(): string {
    return getCurrentISTDateString();
  }

  public async isAdminClaimed(): Promise<boolean> {
    const sb = getAdminClient();
    const { count, error } = await sb
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'super_admin')
      .eq('is_active', true);
    checkMigrationError(error);
    return (count ?? 0) > 0;
  }

  public getEnvAdminConfigured(): boolean {
    return false;
  }

  private async hydrateStaffUser(profileRow: Record<string, unknown>): Promise<StaffUser> {
    const sb = getAdminClient();
    const profileId = String(profileRow.id);
    const role = String(profileRow.role) as StaffUser['role'];

    let workerCode: string | undefined;
    let assignedColonyIds: string[] = [];

    if (role === 'super_admin' || role === 'supervisor') {
      const { data: cols } = await sb.from('colonies').select('id');
      assignedColonyIds = (cols ?? []).map((c) => String(c.id));
    } else {
      const { data: worker } = await sb
        .from('asha_workers')
        .select('id, worker_code')
        .eq('profile_id', profileId)
        .maybeSingle();

      if (worker) {
        workerCode = String(worker.worker_code);
        const { data: assigns } = await sb
          .from('colony_assignments')
          .select('colony_id')
          .eq('worker_id', worker.id)
          .eq('is_active', true);
        assignedColonyIds = (assigns ?? []).map((a) => String(a.colony_id));
      }
    }

    return {
      id: profileId,
      fullName: String(profileRow.full_name),
      email: String(profileRow.email),
      mobile: String(profileRow.mobile ?? ''),
      role,
      workerCode,
      assignedColonyIds,
      isActive: Boolean(profileRow.is_active ?? true),
      createdAt: String(profileRow.created_at ?? new Date().toISOString()),
    };
  }

  public async claimFirstAdmin(input: {
    fullName: string;
    email: string;
    mobile: string;
    password: string;
  }): Promise<StaffUser> {
    if (await this.isAdminClaimed()) throw new Error('ADMIN_ALREADY_CLAIMED');
    if (input.fullName.trim().length < 2) throw new Error('Full name is required.');
    if (!input.email.includes('@')) throw new Error('Valid email is required.');
    if (!validateIndianMobile(input.mobile)) {
      throw new Error('Valid 10-digit Indian mobile number is required.');
    }
    if (input.password.length < 8) throw new Error('Password must be at least 8 characters.');

    const sb = getAdminClient();
    const email = input.email.trim().toLowerCase();
    const { data: createdAuth, error: authErr } = await sb.auth.admin.createUser({
      email,
      password: input.password,
      email_confirm: true,
      user_metadata: { full_name: input.fullName.trim(), role: 'super_admin' },
    });
    if (authErr || !createdAuth.user) {
      throw new Error(authErr?.message || 'Unable to create Super Admin in Supabase Auth.');
    }

    const { data: profile, error: profErr } = await sb
      .from('profiles')
      .upsert({
        id: createdAuth.user.id,
        full_name: input.fullName.trim(),
        email,
        mobile: input.mobile.trim(),
        role: 'super_admin',
        is_active: true,
      })
      .select('*')
      .single();
    checkMigrationError(profErr);

    await this.appendAudit({
      actorId: createdAuth.user.id,
      actorName: input.fullName.trim(),
      actorRole: 'super_admin',
      action: 'FIRST_RUN_ADMIN_CLAIMED',
      entityType: 'profiles',
      entityId: createdAuth.user.id,
      colonyId: null,
      reason: 'Initial Super Administrator account created in Supabase Auth',
      beforeData: null,
      afterData: { email, role: 'super_admin' },
    });

    return this.hydrateStaffUser(profile as Record<string, unknown>);
  }

  public async authenticateStaff(email: string, password: string): Promise<StaffUser | null> {
    const authSb = getAuthClient();
    const { data, error } = await authSb.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error || !data.user) return null;

    const sb = getAdminClient();
    const { data: profile } = await sb
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .eq('is_active', true)
      .maybeSingle();

    if (!profile) return null;
    return this.hydrateStaffUser(profile as Record<string, unknown>);
  }

  public async getUserById(id: string): Promise<StaffUser | null> {
    const sb = getAdminClient();
    const { data: profile } = await sb
      .from('profiles')
      .select('*')
      .eq('id', id)
      .eq('is_active', true)
      .maybeSingle();
    if (!profile) return null;
    return this.hydrateStaffUser(profile as Record<string, unknown>);
  }

  private async ensureTodaySession(colonyId: string): Promise<VaccinationSession> {
    const sb = getAdminClient();
    const { data, error } = await sb.rpc('ensure_today_session', { p_colony_id: colonyId });
    checkMigrationError(error);
    return mapSession(data as Record<string, unknown>);
  }

  public async getPublicColonyDirectory(): Promise<PublicColonyDirectoryItem[]> {
    const sb = getAdminClient();
    const { data: cols, error: colErr } = await sb
      .from('colonies')
      .select('*')
      .eq('is_active', true)
      .order('name');
    checkMigrationError(colErr);

    const { data: qrs, error: qrErr } = await sb
      .from('qr_codes')
      .select('*')
      .eq('is_active', true);
    checkMigrationError(qrErr);

    const items: PublicColonyDirectoryItem[] = [];
    for (const row of cols ?? []) {
      const colony = mapColony(row as Record<string, unknown>);
      const qrRow = (qrs ?? []).find((q) => String(q.colony_id) === colony.id);
      if (!qrRow) continue;
      const session = await this.ensureTodaySession(colony.id);
      const { count } = await sb
        .from('daily_tokens')
        .select('id', { count: 'exact', head: true })
        .eq('session_id', session.id)
        .eq('is_waitlist', false)
        .in('current_status', ['waiting', 'called']);

      items.push({
        colony,
        qrToken: String(qrRow.qr_token),
        qrLabel: String(qrRow.label),
        sessionDate: session.sessionDate,
        sessionStatus: session.status,
        issuedCount: session.lastTokenNumber,
        remainingCapacity: Math.max(0, session.dailyLimit - session.lastTokenNumber),
        waitingAhead: count ?? 0,
      });
    }
    return items;
  }

  public async getPublicQrContext(qrToken: string): Promise<PublicQrContext | null> {
    const sb = getAdminClient();
    const { data: qrRow, error: qrErr } = await sb
      .from('qr_codes')
      .select('*')
      .eq('qr_token', qrToken)
      .eq('is_active', true)
      .maybeSingle();
    checkMigrationError(qrErr);
    if (!qrRow) return null;

    const { data: colRow } = await sb
      .from('colonies')
      .select('*')
      .eq('id', qrRow.colony_id)
      .eq('is_active', true)
      .maybeSingle();
    if (!colRow) return null;

    const colony = mapColony(colRow as Record<string, unknown>);
    const session = await this.ensureTodaySession(colony.id);

    const { data: sessTokens } = await sb
      .from('daily_tokens')
      .select('token_display, current_status, is_waitlist')
      .eq('session_id', session.id)
      .order('token_number', { ascending: true });

    const waitingAhead = (sessTokens ?? []).filter(
      (t) => !t.is_waitlist && (t.current_status === 'waiting' || t.current_status === 'called'),
    ).length;
    const called = [...(sessTokens ?? [])].reverse().find((t) => t.current_status === 'called');
    const completed = [...(sessTokens ?? [])]
      .reverse()
      .find((t) => t.current_status === 'queue_completed');

    return {
      qrCode: {
        id: String(qrRow.id),
        qrToken: String(qrRow.qr_token),
        label: String(qrRow.label),
        isActive: Boolean(qrRow.is_active),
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
        currentServingToken: called?.token_display ?? completed?.token_display ?? null,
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
    const sb = getAdminClient();
    let qrToken = input.qrToken;

    if (!qrToken && input.colonyId && input.actor) {
      if (
        input.actor.role === 'asha_worker' &&
        !input.actor.assignedColonyIds.includes(input.colonyId)
      ) {
        throw new Error('FORBIDDEN_COLONY_ACCESS');
      }
      const { data: qr } = await sb
        .from('qr_codes')
        .select('qr_token')
        .eq('colony_id', input.colonyId)
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();
      if (!qr) throw new Error('QR_CODE_INVALID_OR_INACTIVE');
      qrToken = String(qr.qr_token);
    }

    if (!qrToken) throw new Error('QR_CODE_INVALID_OR_INACTIVE');
    if (!input.consentAccepted) throw new Error('Parent consent is mandatory before registration.');

    const todayIST = this.getEffectiveISTDate();
    const preparedChildren = input.children.map((ch, idx) => {
      const age = calculateChildAge(ch.dateOfBirth, todayIST);
      if (age.isFuture) throw new Error(`Child #${idx + 1}: Future date of birth is not allowed.`);
      if (!age.valid) throw new Error(`Child #${idx + 1}: Valid date of birth is required.`);
      return {
        full_name: ch.fullName.trim(),
        date_of_birth: ch.dateOfBirth,
        gender: ch.gender,
        age_label: age.labelEn,
      };
    });

    const { data: rpcRes, error } = await sb.rpc('register_family_and_issue_token', {
      p_qr_token: qrToken,
      p_father_name: input.fatherName.trim(),
      p_mother_name: input.motherName.trim(),
      p_mobile: input.mobile.trim(),
      p_children: preparedChildren,
      p_consent_text: input.consentText || 'Parent digital consent confirmed',
      p_locale: input.locale || 'en',
      p_allow_worker_waitlist: Boolean(input.allowWorkerWaitlist),
    });

    if (error) {
      const msg = error.message || '';
      if (msg.includes('DUPLICATE_REGISTRATION:')) {
        const tokenPart = msg.split('DUPLICATE_REGISTRATION:')[1]?.trim() || '';
        throw new Error(`DUPLICATE_REGISTRATION:${tokenPart}:TODAY`);
      }
      if (msg.includes('DAILY_LIMIT_REACHED')) throw new Error('DAILY_LIMIT_REACHED');
      if (msg.includes('SESSION_CLOSED_FOR_TODAY')) throw new Error('SESSION_CLOSED_FOR_TODAY');
      if (msg.includes('QR_CODE_INVALID_OR_INACTIVE')) throw new Error('QR_CODE_INVALID_OR_INACTIVE');
      checkMigrationError(error);
    }

    const r = rpcRes as Record<string, unknown>;
    const tokenId = String(r.token_id);

    const { data: colRow } = await sb
      .from('daily_tokens')
      .select('colony_id, registered_at, colonies(name_telugu)')
      .eq('id', tokenId)
      .single();

    const colonyNested = (colRow?.colonies as unknown as { name_telugu?: string } | null) ?? null;

    if (input.actor) {
      await this.appendAudit({
        actorId: input.actor.id,
        actorName: input.actor.fullName,
        actorRole: input.actor.role,
        action: r.is_waitlist ? 'WAITLIST_FAMILY_REGISTERED' : 'STAFF_ASSISTED_REGISTRATION',
        entityType: 'daily_tokens',
        entityId: tokenId,
        colonyId: colRow ? String(colRow.colony_id) : null,
        reason: r.is_waitlist ? 'Daily capacity reached; added to waitlist' : 'Assisted registration',
        beforeData: null,
        afterData: { tokenDisplay: r.token_display, referenceCode: r.reference_code },
      });
    }

    return {
      tokenId,
      tokenNumber: Number(r.token_number),
      tokenDisplay: String(r.token_display),
      isWaitlist: Boolean(r.is_waitlist),
      referenceCode: String(r.reference_code),
      sessionDate: String(r.session_date),
      colonyId: colRow ? String(colRow.colony_id) : '',
      colonyName: String(r.colony_name),
      colonyNameTelugu: String(colonyNested?.name_telugu ?? ''),
      vaccinationCentre: String(r.vaccination_centre),
      fatherName: input.fatherName.trim(),
      motherName: input.motherName.trim(),
      mobileMasked: maskMobileNumber(input.mobile.trim()),
      childrenCount: preparedChildren.length,
      children: preparedChildren.map((c) => ({
        fullName: c.full_name,
        dateOfBirth: c.date_of_birth,
        gender: c.gender,
        ageLabel: c.age_label,
      })),
      currentStatus: r.is_waitlist ? 'waitlisted' : 'waiting',
      waitingAhead: Number(r.waiting_ahead ?? 0),
      registeredAt: String(colRow?.registered_at ?? new Date().toISOString()),
    };
  }

  public async lookupOwnToken(input: {
    mobile: string;
    referenceCode?: string;
    qrToken?: string;
  }): Promise<TokenReceiptData | null> {
    const mobile = input.mobile.trim();
    if (!validateIndianMobile(mobile)) return null;
    const sb = getAdminClient();

    let query = sb
      .from('daily_tokens')
      .select('*, parents(*), colonies(*), vaccination_sessions(*), children(*)')
      .eq('parent_mobile_snapshot', mobile);

    if (input.referenceCode?.trim()) {
      query = query.eq('reference_code', input.referenceCode.trim().toUpperCase());
    } else if (input.qrToken?.trim()) {
      const { data: qr } = await sb
        .from('qr_codes')
        .select('colony_id')
        .eq('qr_token', input.qrToken.trim())
        .maybeSingle();
      if (!qr) return null;
      const { data: sess } = await sb
        .from('vaccination_sessions')
        .select('id')
        .eq('colony_id', qr.colony_id)
        .eq('session_date', this.getEffectiveISTDate())
        .maybeSingle();
      if (!sess) return null;
      query = query.eq('session_id', sess.id);
    } else {
      return null;
    }

    const { data: tok } = await query.maybeSingle();
    if (!tok) return null;

    const parent = tok.parents as unknown as Record<string, unknown>;
    const colony = tok.colonies as unknown as Record<string, unknown>;
    const session = tok.vaccination_sessions as unknown as Record<string, unknown>;
    const kids = (tok.children as unknown as Array<Record<string, unknown>>) ?? [];

    const { count: waitingAhead } = await sb
      .from('daily_tokens')
      .select('id', { count: 'exact', head: true })
      .eq('session_id', tok.session_id)
      .eq('is_waitlist', false)
      .lt('token_number', tok.token_number)
      .in('current_status', ['waiting', 'called']);

    return {
      tokenId: String(tok.id),
      tokenNumber: Number(tok.token_number),
      tokenDisplay: String(tok.token_display),
      isWaitlist: Boolean(tok.is_waitlist),
      referenceCode: String(tok.reference_code),
      sessionDate: String(session.session_date),
      colonyId: String(colony.id),
      colonyName: String(colony.name),
      colonyNameTelugu: String(colony.name_telugu ?? ''),
      vaccinationCentre: String(colony.vaccination_centre),
      fatherName: String(parent.father_name),
      motherName: String(parent.mother_name),
      mobileMasked: maskMobileNumber(String(parent.mobile)),
      childrenCount: kids.length,
      children: kids.map((c) => ({
        fullName: String(c.full_name),
        dateOfBirth: String(c.date_of_birth),
        gender: String(c.gender) as ChildInput['gender'],
        ageLabel: String(c.age_label_at_registration),
      })),
      currentStatus: String(tok.current_status) as QueueStatus,
      waitingAhead: waitingAhead ?? 0,
      registeredAt: String(tok.registered_at),
    };
  }

  public async getStaffDashboard(
    user: StaffUser,
    options: { colonyId?: string; sessionDate?: string },
  ): Promise<{
    stats: DashboardStats;
    tokens: DailyTokenRecord[];
    sessions: VaccinationSession[];
    colonies: Colony[];
    effectiveDate: string;
  }> {
    const sb = getAdminClient();
    const { data: allColRows, error: colErr } = await sb.from('colonies').select('*').order('name');
    checkMigrationError(colErr);

    const allColonies = (allColRows ?? []).map((r) => mapColony(r as Record<string, unknown>));
    const allowedSet = new Set(
      user.role === 'super_admin' || user.role === 'supervisor'
        ? allColonies.map((c) => c.id)
        : user.assignedColonyIds,
    );

    if (options.colonyId && options.colonyId !== 'all' && !allowedSet.has(options.colonyId)) {
      throw new Error('FORBIDDEN_COLONY_ACCESS');
    }

    const scopedColonies = allColonies.filter((c) => allowedSet.has(c.id));
    const targetColonies =
      options.colonyId && options.colonyId !== 'all'
        ? scopedColonies.filter((c) => c.id === options.colonyId)
        : scopedColonies;

    const todayIST = this.getEffectiveISTDate();
    const effectiveDate = options.sessionDate || todayIST;

    if (effectiveDate === todayIST) {
      for (const col of targetColonies) {
        if (col.isActive) {
          await this.ensureTodaySession(col.id);
        }
      }
    }

    const allowedIds = scopedColonies.map((c) => c.id);
    if (allowedIds.length === 0) {
      return {
        stats: {
          sessionDate: effectiveDate,
          totalFamilies: 0,
          totalChildren: 0,
          currentTokenDisplay: '—',
          pendingFamilies: 0,
          calledFamilies: 0,
          completedFamilies: 0,
          absentFamilies: 0,
          waitlistedFamilies: 0,
          remainingCapacity: 0,
          totalDailyLimit: 0,
          colonyBreakdown: [],
        },
        tokens: [],
        sessions: [],
        colonies: [],
        effectiveDate: todayIST,
      };
    }

    const { data: histSessRows } = await sb
      .from('vaccination_sessions')
      .select('*')
      .in('colony_id', allowedIds)
      .order('session_date', { ascending: false });
    const historicalSessions = (histSessRows ?? []).map((r) =>
      mapSession(r as Record<string, unknown>),
    );

    const targetIds = new Set(targetColonies.map((c) => c.id));
    const sessionsForDate = historicalSessions.filter(
      (s) => s.sessionDate === effectiveDate && targetIds.has(s.colonyId),
    );
    const sessionIds = sessionsForDate.map((s) => s.id);

    let hydratedTokens: DailyTokenRecord[] = [];
    if (sessionIds.length > 0) {
      const { data: tokRows } = await sb
        .from('daily_tokens')
        .select('*, parents(*), children(*), colonies(*), registration_status(*)')
        .in('session_id', sessionIds)
        .order('is_waitlist', { ascending: true })
        .order('token_number', { ascending: true });

      hydratedTokens = (tokRows ?? []).map((row) => {
        const p = row.parents as unknown as Record<string, unknown>;
        const col = row.colonies as unknown as Record<string, unknown>;
        const kids = (row.children as unknown as Array<Record<string, unknown>>) ?? [];
        const logs = (row.registration_status as unknown as Array<Record<string, unknown>>) ?? [];

        const parent: ParentRecord | undefined = p
          ? {
              id: String(p.id),
              colonyId: String(p.colony_id),
              fatherName: String(p.father_name),
              motherName: String(p.mother_name),
              mobile: String(p.mobile),
              createdAt: String(p.created_at),
            }
          : undefined;

        const children: ChildRecord[] = kids.map((c) => ({
          id: String(c.id),
          parentId: String(c.parent_id),
          tokenId: String(c.token_id),
          fullName: String(c.full_name),
          dateOfBirth: String(c.date_of_birth),
          gender: String(c.gender) as ChildInput['gender'],
          ageLabelAtRegistration: String(c.age_label_at_registration),
          createdAt: String(c.created_at),
        }));

        const statusHistory: RegistrationStatusLog[] = logs.map((l) => ({
          id: String(l.id),
          tokenId: String(l.token_id),
          previousStatus: l.previous_status ? (String(l.previous_status) as QueueStatus) : null,
          newStatus: String(l.new_status) as QueueStatus,
          changedByName: l.changed_by ? 'Staff Member' : 'System / Parent',
          note: String(l.note ?? ''),
          changedAt: String(l.changed_at),
        }));

        return {
          id: String(row.id),
          sessionId: String(row.session_id),
          colonyId: String(row.colony_id),
          parentId: String(row.parent_id),
          qrCodeId: row.qr_code_id ? String(row.qr_code_id) : null,
          tokenNumber: Number(row.token_number),
          isWaitlist: Boolean(row.is_waitlist),
          tokenDisplay: String(row.token_display),
          referenceCode: String(row.reference_code),
          childrenCount: Number(row.children_count),
          currentStatus: String(row.current_status) as QueueStatus,
          queueNote: String(row.queue_note ?? ''),
          registeredVia: row.registered_via === 'asha_worker' ? 'asha_worker' : 'qr_parent',
          registeredAt: String(row.registered_at),
          updatedAt: String(row.updated_at),
          parent,
          children,
          colonyName: col ? String(col.name) : '',
          colonyNameTelugu: col ? String(col.name_telugu ?? '') : '',
          vaccinationCentre: col ? String(col.vaccination_centre) : '',
          sessionDate: effectiveDate,
          statusHistory,
        };
      });
    }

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

    const currentCalled = [...hydratedTokens].reverse().find((t) => t.currentStatus === 'called');
    const nextWaiting = hydratedTokens.find((t) => t.currentStatus === 'waiting');
    const currentTokenDisplay =
      currentCalled?.tokenDisplay ??
      nextWaiting?.tokenDisplay ??
      (hydratedTokens.length ? hydratedTokens[hydratedTokens.length - 1].tokenDisplay : '—');

    let totalDailyLimit = 0;
    let remainingCapacity = 0;

    const colonyBreakdown = sessionsForDate.map((sess) => {
      const col = scopedColonies.find((c) => c.id === sess.colonyId)!;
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
      effectiveDate: todayIST,
    };
  }

  public async updateTokenStatus(
    user: StaffUser,
    tokenId: string,
    newStatus: QueueStatus,
    note = '',
  ): Promise<DailyTokenRecord> {
    if (user.role === 'supervisor') throw new Error('SUPERVISOR_READ_ONLY');
    const sb = getAdminClient();
    const { data: tok } = await sb
      .from('daily_tokens')
      .select('*, vaccination_sessions(status)')
      .eq('id', tokenId)
      .maybeSingle();
    if (!tok) throw new Error('TOKEN_NOT_FOUND');

    if (user.role === 'asha_worker' && !user.assignedColonyIds.includes(String(tok.colony_id))) {
      throw new Error('FORBIDDEN_COLONY_ACCESS');
    }
    const sessStatus = (tok.vaccination_sessions as unknown as { status: string } | null)?.status;
    if (sessStatus === 'closed') throw new Error('SESSION_CLOSED_IMMUTABLE');

    const prevStatus = String(tok.current_status) as QueueStatus;
    const { data: updated, error } = await sb
      .from('daily_tokens')
      .update({ current_status: newStatus, queue_note: note.trim(), updated_at: new Date().toISOString() })
      .eq('id', tokenId)
      .select('*')
      .single();
    checkMigrationError(error);

    await sb.from('registration_status').insert({
      token_id: tokenId,
      previous_status: prevStatus,
      new_status: newStatus,
      changed_by: user.id,
      note: note.trim() || `Queue status updated to ${newStatus}`,
    });

    await this.appendAudit({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'TOKEN_QUEUE_STATUS_UPDATED',
      entityType: 'daily_tokens',
      entityId: tokenId,
      colonyId: String(tok.colony_id),
      reason: note.trim() || `Status changed from ${prevStatus} to ${newStatus}`,
      beforeData: { currentStatus: prevStatus },
      afterData: { currentStatus: newStatus, tokenDisplay: tok.token_display },
    });

    return {
      id: String(updated.id),
      sessionId: String(updated.session_id),
      colonyId: String(updated.colony_id),
      parentId: String(updated.parent_id),
      qrCodeId: updated.qr_code_id ? String(updated.qr_code_id) : null,
      tokenNumber: Number(updated.token_number),
      isWaitlist: Boolean(updated.is_waitlist),
      tokenDisplay: String(updated.token_display),
      referenceCode: String(updated.reference_code),
      childrenCount: Number(updated.children_count),
      currentStatus: String(updated.current_status) as QueueStatus,
      queueNote: String(updated.queue_note ?? ''),
      registeredVia: updated.registered_via === 'asha_worker' ? 'asha_worker' : 'qr_parent',
      registeredAt: String(updated.registered_at),
      updatedAt: String(updated.updated_at),
    };
  }

  public async correctRegistration(
    user: StaffUser,
    tokenId: string,
    payload: {
      fatherName: string;
      motherName: string;
      mobile: string;
      children: Array<{ id?: string; fullName: string; dateOfBirth: string; gender: ChildInput['gender'] }>;
      reason: string;
    },
  ): Promise<DailyTokenRecord> {
    if (user.role === 'supervisor') throw new Error('SUPERVISOR_READ_ONLY');
    if (!payload.reason || payload.reason.trim().length < 4) {
      throw new Error('Audit reason (minimum 4 characters) is required for registration corrections.');
    }
    const sb = getAdminClient();
    const { data: tok } = await sb
      .from('daily_tokens')
      .select('*, vaccination_sessions(status, session_date), parents(*), children(*)')
      .eq('id', tokenId)
      .maybeSingle();
    if (!tok) throw new Error('TOKEN_NOT_FOUND');

    if (user.role === 'asha_worker' && !user.assignedColonyIds.includes(String(tok.colony_id))) {
      throw new Error('FORBIDDEN_COLONY_ACCESS');
    }
    const sess = tok.vaccination_sessions as unknown as { status: string; session_date: string };
    if (sess.status === 'closed') throw new Error('SESSION_CLOSED_IMMUTABLE');

    const mobile = payload.mobile.trim();
    if (!validateIndianMobile(mobile)) {
      throw new Error('Valid 10-digit Indian mobile number is required.');
    }

    const beforeData = {
      parent: tok.parents,
      children: tok.children,
    };

    await sb
      .from('parents')
      .update({
        father_name: payload.fatherName.trim(),
        mother_name: payload.motherName.trim(),
        mobile,
        updated_at: new Date().toISOString(),
      })
      .eq('id', tok.parent_id);

    for (const ch of payload.children) {
      const age = calculateChildAge(ch.dateOfBirth, sess.session_date);
      if (age.isFuture) throw new Error('Future date of birth is not allowed.');
      if (!age.valid) throw new Error('Valid date of birth required.');

      if (ch.id) {
        await sb
          .from('children')
          .update({
            full_name: ch.fullName.trim(),
            date_of_birth: ch.dateOfBirth,
            gender: ch.gender,
            age_label_at_registration: age.labelEn,
            updated_at: new Date().toISOString(),
          })
          .eq('id', ch.id)
          .eq('token_id', tokenId);
      } else {
        await sb.from('children').insert({
          parent_id: tok.parent_id,
          token_id: tokenId,
          full_name: ch.fullName.trim(),
          date_of_birth: ch.dateOfBirth,
          gender: ch.gender,
          age_label_at_registration: age.labelEn,
        });
      }
    }

    const { data: updated, error } = await sb
      .from('daily_tokens')
      .update({
        parent_mobile_snapshot: mobile,
        children_count: payload.children.length,
        updated_at: new Date().toISOString(),
      })
      .eq('id', tokenId)
      .select('*')
      .single();
    checkMigrationError(error);

    await this.appendAudit({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'REGISTRATION_CORRECTED',
      entityType: 'daily_tokens',
      entityId: tokenId,
      colonyId: String(tok.colony_id),
      reason: payload.reason.trim(),
      beforeData: beforeData as unknown as Record<string, unknown>,
      afterData: {
        fatherName: payload.fatherName.trim(),
        motherName: payload.motherName.trim(),
        mobile,
        children: payload.children,
      },
    });

    return {
      id: String(updated.id),
      sessionId: String(updated.session_id),
      colonyId: String(updated.colony_id),
      parentId: String(updated.parent_id),
      qrCodeId: updated.qr_code_id ? String(updated.qr_code_id) : null,
      tokenNumber: Number(updated.token_number),
      isWaitlist: Boolean(updated.is_waitlist),
      tokenDisplay: String(updated.token_display),
      referenceCode: String(updated.reference_code),
      childrenCount: Number(updated.children_count),
      currentStatus: String(updated.current_status) as QueueStatus,
      queueNote: String(updated.queue_note ?? ''),
      registeredVia: updated.registered_via === 'asha_worker' ? 'asha_worker' : 'qr_parent',
      registeredAt: String(updated.registered_at),
      updatedAt: String(updated.updated_at),
    };
  }

  public async closeSession(user: StaffUser, sessionId: string): Promise<VaccinationSession> {
    if (user.role === 'supervisor') throw new Error('SUPERVISOR_READ_ONLY');
    const sb = getAdminClient();
    const { data: sess } = await sb
      .from('vaccination_sessions')
      .select('*')
      .eq('id', sessionId)
      .maybeSingle();
    if (!sess) throw new Error('SESSION_NOT_FOUND');

    if (user.role === 'asha_worker' && !user.assignedColonyIds.includes(String(sess.colony_id))) {
      throw new Error('FORBIDDEN_COLONY_ACCESS');
    }

    const { data: toks } = await sb
      .from('daily_tokens')
      .select('children_count, current_status')
      .eq('session_id', sessionId);
    const list = toks ?? [];
    const snapshot = {
      totalFamilies: list.length,
      totalChildren: list.reduce((s, r) => s + Number(r.children_count ?? 0), 0),
      waitingFamilies: list.filter((r) => r.current_status === 'waiting').length,
      calledFamilies: list.filter((r) => r.current_status === 'called').length,
      completedFamilies: list.filter((r) => r.current_status === 'queue_completed').length,
      absentFamilies: list.filter((r) => r.current_status === 'absent').length,
      waitlistedFamilies: list.filter((r) => r.current_status === 'waitlisted').length,
    };

    const { data: updated, error } = await sb
      .from('vaccination_sessions')
      .update({
        status: 'closed',
        closed_at: new Date().toISOString(),
        closed_by: user.id,
        summary_snapshot: snapshot,
      })
      .eq('id', sessionId)
      .select('*')
      .single();
    checkMigrationError(error);

    await this.appendAudit({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'SESSION_CLOSED_AND_ARCHIVED',
      entityType: 'vaccination_sessions',
      entityId: sessionId,
      colonyId: String(sess.colony_id),
      reason: 'End-of-day session closure confirmed by staff',
      beforeData: { status: 'open' },
      afterData: { status: 'closed', summary: snapshot },
    });

    return mapSession(updated as Record<string, unknown>);
  }

  public async reopenSession(
    user: StaffUser,
    sessionId: string,
    reason: string,
  ): Promise<VaccinationSession> {
    if (user.role !== 'super_admin') throw new Error('ONLY_SUPER_ADMIN_CAN_REOPEN');
    if (!reason || reason.trim().length < 4) {
      throw new Error('A documented reason is required to reopen a closed session.');
    }
    const sb = getAdminClient();
    const { data: updated, error } = await sb
      .from('vaccination_sessions')
      .update({
        status: 'open',
        reopened_at: new Date().toISOString(),
        reopened_by: user.id,
        reopen_reason: reason.trim(),
      })
      .eq('id', sessionId)
      .select('*')
      .single();
    checkMigrationError(error);

    await this.appendAudit({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'SESSION_REOPENED_BY_ADMIN',
      entityType: 'vaccination_sessions',
      entityId: sessionId,
      colonyId: String(updated.colony_id),
      reason: reason.trim(),
      beforeData: { status: 'closed' },
      afterData: { status: 'open' },
    });

    return mapSession(updated as Record<string, unknown>);
  }

  public async listColonies(user: StaffUser): Promise<Colony[]> {
    const sb = getAdminClient();
    const { data, error } = await sb.from('colonies').select('*').order('name');
    checkMigrationError(error);
    const cols = (data ?? []).map((r) => mapColony(r as Record<string, unknown>));
    if (user.role === 'super_admin' || user.role === 'supervisor') return cols;
    const allowed = new Set(user.assignedColonyIds);
    return cols.filter((c) => allowed.has(c.id));
  }

  public async createColony(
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
  ): Promise<{ colony: Colony; qrCode: QrCodeRecord }> {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const sb = getAdminClient();
    const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const limit = Math.min(500, Math.max(1, Number(input.dailyLimit) || 100));

    const { data: colRow, error: colErr } = await sb
      .from('colonies')
      .insert({
        code,
        name: input.name.trim(),
        name_telugu: (input.nameTelugu || '').trim(),
        vaccination_centre: input.vaccinationCentre.trim(),
        ward_number: (input.wardNumber || '').trim(),
        district: (input.district || 'Hyderabad').trim(),
        daily_limit: limit,
        allow_waitlist: input.allowWaitlist ?? true,
        is_active: true,
        created_by: admin.id,
      })
      .select('*')
      .single();
    checkMigrationError(colErr);

    const qrToken = `qr-${code.toLowerCase()}-${crypto.randomBytes(3).toString('hex')}`;
    const { data: qrRow, error: qrErr } = await sb
      .from('qr_codes')
      .insert({
        colony_id: colRow.id,
        qr_token: qrToken,
        label: `${colRow.name} Primary QR`,
        is_active: true,
        created_by: admin.id,
      })
      .select('*')
      .single();
    checkMigrationError(qrErr);

    await this.appendAudit({
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'COLONY_CREATED',
      entityType: 'colonies',
      entityId: String(colRow.id),
      colonyId: String(colRow.id),
      reason: `Created colony ${colRow.name} (${code})`,
      beforeData: null,
      afterData: { code, dailyLimit: limit, qrToken },
    });

    return {
      colony: mapColony(colRow as Record<string, unknown>),
      qrCode: mapQr(qrRow as Record<string, unknown>),
    };
  }

  public async updateColony(
    admin: StaffUser,
    colonyId: string,
    patch: Partial<
      Pick<
        Colony,
        'name' | 'nameTelugu' | 'vaccinationCentre' | 'wardNumber' | 'district' | 'dailyLimit' | 'allowWaitlist' | 'isActive'
      >
    >,
  ): Promise<Colony> {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const sb = getAdminClient();
    const updateObj: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) updateObj.name = patch.name.trim();
    if (patch.nameTelugu !== undefined) updateObj.name_telugu = patch.nameTelugu.trim();
    if (patch.vaccinationCentre !== undefined) updateObj.vaccination_centre = patch.vaccinationCentre.trim();
    if (patch.wardNumber !== undefined) updateObj.ward_number = patch.wardNumber.trim();
    if (patch.district !== undefined) updateObj.district = patch.district.trim();
    if (patch.dailyLimit !== undefined) {
      updateObj.daily_limit = Math.min(500, Math.max(1, Number(patch.dailyLimit) || 100));
    }
    if (patch.allowWaitlist !== undefined) updateObj.allow_waitlist = Boolean(patch.allowWaitlist);
    if (patch.isActive !== undefined) updateObj.is_active = Boolean(patch.isActive);

    const { data, error } = await sb
      .from('colonies')
      .update(updateObj)
      .eq('id', colonyId)
      .select('*')
      .single();
    checkMigrationError(error);

    if (patch.dailyLimit !== undefined) {
      await sb
        .from('vaccination_sessions')
        .update({ daily_limit: updateObj.daily_limit })
        .eq('colony_id', colonyId)
        .eq('session_date', this.getEffectiveISTDate())
        .eq('status', 'open');
    }

    return mapColony(data as Record<string, unknown>);
  }

  public async deleteColony(
    admin: StaffUser,
    colonyId: string,
  ): Promise<{ deleted: boolean; archived: boolean; colonyName: string }> {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const sb = getAdminClient();

    const { data: colRow, error: fetchErr } = await sb
      .from('colonies')
      .select('*')
      .eq('id', colonyId)
      .maybeSingle();
    checkMigrationError(fetchErr);
    if (!colRow) throw new Error('COLONY_NOT_FOUND');

    const colonyName = String(colRow.name);

    // Prefer delete_or_archive_colony RPC (cleanly removes empty sessions if 0 tokens exist)
    const { data: rpcRes, error: rpcErr } = await sb.rpc('delete_or_archive_colony', {
      p_colony_id: colonyId,
    });
    if (!rpcErr && rpcRes) {
      const r = rpcRes as Record<string, unknown>;
      const archived = Boolean(r.archived);
      await this.appendAudit({
        actorId: admin.id,
        actorName: admin.fullName,
        actorRole: admin.role,
        action: archived ? 'COLONY_ARCHIVED_ON_DELETE' : 'COLONY_DELETED',
        entityType: 'colonies',
        entityId: colonyId,
        colonyId: archived ? colonyId : null,
        reason: archived
          ? `Colony ${colonyName} archived (deactivated) because historical registrations exist`
          : `Administrator deleted colony ${colonyName}`,
        beforeData: colRow as Record<string, unknown>,
        afterData: { deleted: !archived, archived },
      });
      return { deleted: !archived, archived, colonyName };
    }

    // Fallback: direct deletion (cascades qr_codes and colony_assignments)
    const { error: delErr } = await sb.from('colonies').delete().eq('id', colonyId);

    if (!delErr) {
      await this.appendAudit({
        actorId: admin.id,
        actorName: admin.fullName,
        actorRole: admin.role,
        action: 'COLONY_DELETED',
        entityType: 'colonies',
        entityId: colonyId,
        colonyId: null,
        reason: `Administrator deleted colony ${colonyName}`,
        beforeData: colRow as Record<string, unknown>,
        afterData: { deleted: true },
      });
      return { deleted: true, archived: false, colonyName };
    }

    // If PostgreSQL retention / foreign-key constraint protects existing sessions or tokens,
    // archive the colony and deactivate its QR codes & worker assignments cleanly.
    if (delErr.code === '23503') {
      const nowIso = new Date().toISOString();
      await sb.from('colonies').update({ is_active: false, updated_at: nowIso }).eq('id', colonyId);
      await sb.from('qr_codes').update({ is_active: false, updated_at: nowIso }).eq('colony_id', colonyId);
      await sb.from('colony_assignments').delete().eq('colony_id', colonyId);

      await this.appendAudit({
        actorId: admin.id,
        actorName: admin.fullName,
        actorRole: admin.role,
        action: 'COLONY_ARCHIVED_ON_DELETE',
        entityType: 'colonies',
        entityId: colonyId,
        colonyId,
        reason: `Colony ${colonyName} archived (deactivated) because historical session records exist`,
        beforeData: colRow as Record<string, unknown>,
        afterData: { is_active: false, archived: true },
      });
      return { deleted: false, archived: true, colonyName };
    }

    checkMigrationError(delErr);
    return { deleted: true, archived: false, colonyName };
  }

  public async listStaffUsers(requester: StaffUser): Promise<StaffUser[]> {
    if (requester.role !== 'super_admin' && requester.role !== 'supervisor') {
      throw new Error('FORBIDDEN');
    }
    const sb = getAdminClient();
    const { data: profiles, error } = await sb
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: false });
    checkMigrationError(error);

    const results: StaffUser[] = [];
    for (const p of profiles ?? []) {
      results.push(await this.hydrateStaffUser(p as Record<string, unknown>));
    }
    return results;
  }

  public async createStaffUser(
    admin: StaffUser,
    input: {
      fullName: string;
      email: string;
      mobile: string;
      password: string;
      role: StaffUser['role'];
      workerCode?: string;
      assignedColonyIds: string[];
    },
  ): Promise<StaffUser> {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    if (!validateIndianMobile(input.mobile)) {
      throw new Error('Valid 10-digit Indian mobile number is required.');
    }
    const sb = getAdminClient();
    const email = input.email.trim().toLowerCase();

    const { data: createdAuth, error: authErr } = await sb.auth.admin.createUser({
      email,
      password: input.password,
      email_confirm: true,
      user_metadata: { full_name: input.fullName.trim(), role: input.role },
    });
    if (authErr || !createdAuth.user) {
      throw new Error(authErr?.message || 'Unable to create staff login.');
    }

    const { data: profile, error: profErr } = await sb
      .from('profiles')
      .insert({
        id: createdAuth.user.id,
        full_name: input.fullName.trim(),
        email,
        mobile: input.mobile.trim(),
        role: input.role,
        is_active: true,
      })
      .select('*')
      .single();
    checkMigrationError(profErr);

    if (input.role === 'asha_worker') {
      const workerCode = (
        input.workerCode || `ASHA-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
      ).trim();
      const { data: workerRow, error: wErr } = await sb
        .from('asha_workers')
        .insert({
          profile_id: createdAuth.user.id,
          worker_code: workerCode,
          full_name: input.fullName.trim(),
          mobile: input.mobile.trim(),
          email,
          is_active: true,
        })
        .select('*')
        .single();
      checkMigrationError(wErr);

      if (input.assignedColonyIds.length > 0) {
        await sb.from('colony_assignments').insert(
          input.assignedColonyIds.map((colonyId) => ({
            worker_id: workerRow.id,
            colony_id: colonyId,
            assigned_by: admin.id,
            is_active: true,
          })),
        );
      }
    }

    await this.appendAudit({
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'STAFF_ACCOUNT_CREATED',
      entityType: 'asha_workers',
      entityId: createdAuth.user.id,
      colonyId: input.assignedColonyIds[0] ?? null,
      reason: `Created ${input.role} account for ${input.fullName.trim()}`,
      beforeData: null,
      afterData: { email, role: input.role, assignedColonyIds: input.assignedColonyIds },
    });

    return this.hydrateStaffUser(profile as Record<string, unknown>);
  }

  public async updateStaffUser(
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
  ): Promise<StaffUser> {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    if (patch.fullName !== undefined && patch.fullName.trim().length < 2) {
      throw new Error('Full name must be at least 2 characters.');
    }
    if (patch.mobile !== undefined && !validateIndianMobile(patch.mobile)) {
      throw new Error('Valid 10-digit Indian mobile number is required.');
    }
    const sb = getAdminClient();
    const nowIso = new Date().toISOString();

    const { data: prevProfile } = await sb
      .from('profiles')
      .select('full_name, mobile, role, is_active')
      .eq('id', userId)
      .maybeSingle();

    const profUpdate: Record<string, unknown> = { updated_at: nowIso };
    if (patch.fullName !== undefined) profUpdate.full_name = patch.fullName.trim();
    if (patch.mobile !== undefined) profUpdate.mobile = patch.mobile.trim();
    if (patch.role !== undefined) profUpdate.role = patch.role;
    if (patch.isActive !== undefined) profUpdate.is_active = Boolean(patch.isActive);

    const { data: profile, error } = await sb
      .from('profiles')
      .update(profUpdate)
      .eq('id', userId)
      .select('*')
      .single();
    checkMigrationError(error);

    // Sync ASHA worker record (full_name, mobile, is_active) so QR/colony listings show updated worker name
    const workerUpdate: Record<string, unknown> = { updated_at: nowIso };
    if (patch.fullName !== undefined) workerUpdate.full_name = patch.fullName.trim();
    if (patch.mobile !== undefined) workerUpdate.mobile = patch.mobile.trim();
    if (patch.isActive !== undefined) workerUpdate.is_active = Boolean(patch.isActive);
    if (Object.keys(workerUpdate).length > 1) {
      await sb.from('asha_workers').update(workerUpdate).eq('profile_id', userId);
    }

    const authUpdate: { password?: string; user_metadata?: Record<string, unknown> } = {};
    if (patch.newPassword && patch.newPassword.length >= 6) {
      authUpdate.password = patch.newPassword;
    }
    if (patch.fullName !== undefined) {
      authUpdate.user_metadata = { full_name: patch.fullName.trim(), role: profile.role };
    }
    if (authUpdate.password || authUpdate.user_metadata) {
      await sb.auth.admin.updateUserById(userId, authUpdate);
    }

    if (patch.assignedColonyIds !== undefined) {
      const { data: worker } = await sb
        .from('asha_workers')
        .select('id')
        .eq('profile_id', userId)
        .maybeSingle();

      if (worker) {
        await sb.from('colony_assignments').delete().eq('worker_id', worker.id);
        if (patch.assignedColonyIds.length > 0) {
          await sb.from('colony_assignments').insert(
            patch.assignedColonyIds.map((colonyId) => ({
              worker_id: worker.id,
              colony_id: colonyId,
              assigned_by: admin.id,
              is_active: true,
            })),
          );
        }
      }
    }

    await this.appendAudit({
      actorId: admin.id,
      actorName: admin.fullName,
      actorRole: admin.role,
      action: 'STAFF_ACCOUNT_UPDATED',
      entityType: 'asha_workers',
      entityId: userId,
      colonyId: patch.assignedColonyIds?.[0] ?? null,
      reason: 'Administrator updated staff profile or colony assignments',
      beforeData: (prevProfile as Record<string, unknown> | null) ?? null,
      afterData: {
        fullName: profile.full_name,
        mobile: profile.mobile,
        role: profile.role,
        isActive: profile.is_active,
        assignedColonyIds: patch.assignedColonyIds,
      },
    });

    return this.hydrateStaffUser(profile as Record<string, unknown>);
  }

  public async listQrCodes(requester: StaffUser) {
    const sb = getAdminClient();
    const { data: qrs, error } = await sb
      .from('qr_codes')
      .select('*, colonies(name, code, vaccination_centre), asha_workers(full_name)')
      .order('created_at', { ascending: false });
    checkMigrationError(error);

    const allowed = new Set(
      requester.role === 'super_admin' || requester.role === 'supervisor'
        ? (qrs ?? []).map((q) => String(q.colony_id))
        : requester.assignedColonyIds,
    );

    const results = [];
    for (const q of qrs ?? []) {
      const colonyId = String(q.colony_id);
      if (!allowed.has(colonyId)) continue;
      const col = q.colonies as unknown as Record<string, unknown> | null;
      const worker = q.asha_workers as unknown as Record<string, unknown> | null;
      const { count } = await sb
        .from('daily_tokens')
        .select('id', { count: 'exact', head: true })
        .eq('colony_id', colonyId);

      results.push({
        ...mapQr(q as Record<string, unknown>),
        colonyName: col ? String(col.name) : 'Unknown Colony',
        colonyCode: col ? String(col.code) : '',
        vaccinationCentre: col ? String(col.vaccination_centre) : '',
        assignedWorkerName: worker ? String(worker.full_name) : null,
        totalRegistrations: count ?? 0,
      });
    }
    return results;
  }

  public async createQrCode(
    admin: StaffUser,
    input: { colonyId: string; label: string; assignedWorkerId?: string | null },
  ): Promise<QrCodeRecord> {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const sb = getAdminClient();
    const { data: col } = await sb
      .from('colonies')
      .select('id, code, name')
      .eq('id', input.colonyId)
      .single();
    if (!col) throw new Error('COLONY_NOT_FOUND');

    let workerDbId: string | null = null;
    if (input.assignedWorkerId) {
      const { data: w } = await sb
        .from('asha_workers')
        .select('id')
        .eq('profile_id', input.assignedWorkerId)
        .maybeSingle();
      workerDbId = w ? String(w.id) : null;
    }

    const qrToken = `qr-${String(col.code).toLowerCase()}-${crypto.randomBytes(4).toString('hex')}`;
    const { data, error } = await sb
      .from('qr_codes')
      .insert({
        colony_id: col.id,
        assigned_worker_id: workerDbId,
        qr_token: qrToken,
        label: input.label.trim() || `${col.name} QR Code`,
        is_active: true,
        created_by: admin.id,
      })
      .select('*')
      .single();
    checkMigrationError(error);
    return mapQr(data as Record<string, unknown>);
  }

  public async updateQrCode(
    admin: StaffUser,
    qrId: string,
    patch: { isActive?: boolean; assignedWorkerId?: string | null; label?: string },
  ): Promise<QrCodeRecord> {
    if (admin.role !== 'super_admin') throw new Error('ADMIN_REQUIRED');
    const sb = getAdminClient();
    const upd: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.isActive !== undefined) upd.is_active = Boolean(patch.isActive);
    if (patch.label !== undefined) upd.label = patch.label.trim();

    const { data, error } = await sb
      .from('qr_codes')
      .update(upd)
      .eq('id', qrId)
      .select('*')
      .single();
    checkMigrationError(error);
    return mapQr(data as Record<string, unknown>);
  }

  public async getReports(
    user: StaffUser,
    params: { type: 'daily' | 'colony' | 'monthly'; date?: string; month?: string },
  ) {
    const sb = getAdminClient();
    const colonies = await this.listColonies(user);
    const allowedIds = colonies.map((c) => c.id);
    const effectiveDate = params.date || this.getEffectiveISTDate();
    const effectiveMonth = params.month || effectiveDate.slice(0, 7);

    if (allowedIds.length === 0) {
      return {
        type: params.type,
        date: effectiveDate,
        month: effectiveMonth,
        totals: {
          totalFamilies: 0,
          totalChildren: 0,
          completedFamilies: 0,
          absentFamilies: 0,
          pendingFamilies: 0,
          waitlistedFamilies: 0,
        },
        colonySummary: [],
        dailyRows: [],
        monthlyBreakdown: [],
      };
    }

    let sessQuery = sb.from('vaccination_sessions').select('*').in('colony_id', allowedIds);
    if (params.type === 'monthly') {
      sessQuery = sessQuery
        .gte('session_date', `${effectiveMonth}-01`)
        .lte('session_date', `${effectiveMonth}-31`);
    } else {
      sessQuery = sessQuery.eq('session_date', effectiveDate);
    }

    const { data: sessRows } = await sessQuery;
    const sessionIds = (sessRows ?? []).map((s) => String(s.id));
    const sessionDateMap = new Map((sessRows ?? []).map((s) => [String(s.id), String(s.session_date)]));

    let tokRows: Array<Record<string, unknown>> = [];
    if (sessionIds.length > 0) {
      const { data } = await sb
        .from('daily_tokens')
        .select('*, parents(*), children(*), colonies(name, code, vaccination_centre)')
        .in('session_id', sessionIds)
        .order('registered_at', { ascending: true });
      tokRows = (data ?? []) as Array<Record<string, unknown>>;
    }

    const colonySummary = colonies.map((col) => {
      const colToks = tokRows.filter((t) => String(t.colony_id) === col.id);
      return {
        colonyId: col.id,
        colonyCode: col.code,
        colonyName: col.name,
        vaccinationCentre: col.vaccinationCentre,
        totalFamilies: colToks.length,
        totalChildren: colToks.reduce((sum, t) => sum + Number(t.children_count ?? 0), 0),
        completedFamilies: colToks.filter((t) => t.current_status === 'queue_completed').length,
        waitingFamilies: colToks.filter(
          (t) => t.current_status === 'waiting' || t.current_status === 'called',
        ).length,
        absentFamilies: colToks.filter((t) => t.current_status === 'absent').length,
        waitlistedFamilies: colToks.filter((t) => t.current_status === 'waitlisted').length,
      };
    });

    const dailyRows = tokRows.map((t) => {
      const p = t.parents as unknown as Record<string, unknown> | null;
      const col = t.colonies as unknown as Record<string, unknown> | null;
      const kids = (t.children as unknown as Array<Record<string, unknown>>) ?? [];
      return {
        sessionDate: sessionDateMap.get(String(t.session_id)) ?? effectiveDate,
        colonyName: col ? String(col.name) : '',
        tokenDisplay: String(t.token_display),
        referenceCode: String(t.reference_code),
        fatherName: p ? String(p.father_name) : '',
        motherName: p ? String(p.mother_name) : '',
        mobile: p ? String(p.mobile) : '',
        childrenCount: kids.length,
        childrenSummary: kids
          .map((k) => `${k.full_name} (${k.gender}, ${k.age_label_at_registration})`)
          .join('; '),
        queueStatus: String(t.current_status) as QueueStatus,
        registeredAt: String(t.registered_at),
      };
    });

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
        totalFamilies: tokRows.length,
        totalChildren: tokRows.reduce((s, t) => s + Number(t.children_count ?? 0), 0),
        completedFamilies: tokRows.filter((t) => t.current_status === 'queue_completed').length,
        absentFamilies: tokRows.filter((t) => t.current_status === 'absent').length,
        pendingFamilies: tokRows.filter(
          (t) => t.current_status === 'waiting' || t.current_status === 'called',
        ).length,
        waitlistedFamilies: tokRows.filter((t) => t.current_status === 'waitlisted').length,
      },
      colonySummary,
      dailyRows,
      monthlyBreakdown: [...byDateMap.values()].sort((a, b) => b.date.localeCompare(a.date)),
    };
  }

  public async getAuditLogs(user: StaffUser): Promise<AuditLogRecord[]> {
    if (user.role !== 'super_admin' && user.role !== 'supervisor') {
      throw new Error('FORBIDDEN');
    }
    const sb = getAdminClient();
    const { data, error } = await sb
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(300);
    checkMigrationError(error);

    return (data ?? []).map((row) => ({
      id: String(row.id),
      actorId: row.actor_id ? String(row.actor_id) : null,
      actorName: String(row.actor_name),
      actorRole: String(row.actor_role),
      action: String(row.action),
      entityType: String(row.entity_type),
      entityId: row.entity_id ? String(row.entity_id) : null,
      colonyId: row.colony_id ? String(row.colony_id) : null,
      reason: String(row.reason ?? ''),
      beforeData: (row.before_data as Record<string, unknown> | null) ?? null,
      afterData: (row.after_data as Record<string, unknown> | null) ?? null,
      createdAt: String(row.created_at),
    }));
  }

  private async appendAudit(entry: Omit<AuditLogRecord, 'id' | 'createdAt'>): Promise<void> {
    const sb = getAdminClient();
    await sb.from('audit_logs').insert({
      actor_id: entry.actorId,
      actor_name: entry.actorName,
      actor_role: entry.actorRole,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId,
      colony_id: entry.colonyId,
      reason: entry.reason,
      before_data: entry.beforeData,
      after_data: entry.afterData,
    });
  }
}

export const supabaseBackend = new SupabaseBalSevaBackend();
