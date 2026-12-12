import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { balSevaStore } from './src/server/store.ts';
import type { QueueStatus, SqlMigrationArtifact, StaffUser } from './src/types.ts';

interface SessionEntry {
  userId: string;
  expiresAt: number;
}

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const activeSessions = new Map<string, SessionEntry>();

// Sliding-window rate limiter for public endpoints & auth
const rateBuckets = new Map<string, number[]>();

function createRateLimiter(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.path}:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    const now = Date.now();
    const history = (rateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (history.length >= maxRequests) {
      res.status(429).json({
        error: 'Too many requests. Please wait a moment before trying again.',
      });
      return;
    }
    history.push(now);
    rateBuckets.set(key, history);
    next();
  };
}

interface AuthedRequest extends Request {
  staffUser?: StaffUser;
  bearerToken?: string;
}

function requireStaffAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const sess = activeSessions.get(token);
  if (!sess || sess.expiresAt < Date.now()) {
    activeSessions.delete(token);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }
  const user = balSevaStore.getUserById(sess.userId);
  if (!user) {
    activeSessions.delete(token);
    res.status(401).json({ error: 'Account inactive or not found.' });
    return;
  }
  sess.expiresAt = Date.now() + SESSION_TTL_MS;
  req.staffUser = user;
  req.bearerToken = token;
  next();
}

function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.staffUser || req.staffUser.role !== 'super_admin') {
    res.status(403).json({ error: 'Super Administrator permission required.' });
    return;
  }
  next();
}

function mapDomainError(err: unknown): { status: number; code: string; message: string } {
  const msg = err instanceof Error ? err.message : 'Unexpected server error';
  if (msg.startsWith('DUPLICATE_REGISTRATION:')) {
    const [, tokenDisplay, refCode] = msg.split(':');
    return {
      status: 409,
      code: 'DUPLICATE_REGISTRATION',
      message: `This mobile number is already registered today in this colony (Token ${tokenDisplay}, Ref: ${refCode}). Use "Find My Token" to view or print your token.`,
    };
  }
  switch (msg) {
    case 'QR_CODE_INVALID_OR_INACTIVE':
      return { status: 404, code: msg, message: 'This QR code is inactive or invalid. Please contact the ASHA worker at the centre.' };
    case 'COLONY_INACTIVE':
    case 'COLONY_NOT_FOUND':
      return { status: 404, code: msg, message: 'Selected colony is currently inactive or unavailable.' };
    case 'SESSION_CLOSED_FOR_TODAY':
      return { status: 409, code: msg, message: "Today's vaccination registration session is already closed for this colony." };
    case 'DAILY_LIMIT_REACHED':
      return { status: 409, code: msg, message: "Today's registration is full. Please contact the ASHA worker for waiting list assistance." };
    case 'FORBIDDEN_COLONY_ACCESS':
      return { status: 403, code: msg, message: 'Access denied: You are only permitted to manage your assigned colonies.' };
    case 'SESSION_CLOSED_IMMUTABLE':
      return { status: 409, code: msg, message: 'This vaccination session is closed and archived. Only a Super Administrator can reopen it.' };
    case 'ONLY_SUPER_ADMIN_CAN_REOPEN':
    case 'ADMIN_REQUIRED':
    case 'FORBIDDEN':
      return { status: 403, code: msg, message: 'You do not have permission to perform this action.' };
    case 'SUPERVISOR_READ_ONLY':
      return { status: 403, code: msg, message: 'Supervisors have monitoring and reporting access only.' };
    case 'ADMIN_ALREADY_CLAIMED':
      return { status: 409, code: msg, message: 'Super Administrator account has already been set up.' };
    case 'TOKEN_NOT_FOUND':
    case 'SESSION_NOT_FOUND':
    case 'QR_NOT_FOUND':
    case 'STAFF_NOT_FOUND':
      return { status: 404, code: msg, message: 'Requested record could not be found.' };
    default:
      return { status: 400, code: 'VALIDATION_ERROR', message: msg };
  }
}

const ALLOWED_SQL_FILES: Array<{ relPath: string; filename: string; title: string; description: string }> = [
  {
    relPath: 'supabase/migrations/001_initial_schema.sql',
    filename: '001_initial_schema.sql',
    title: '001 — Core Relational Schema (12 Tables + Indexes + Retention)',
    description: 'Creates profiles, colonies, asha_workers, colony_assignments, qr_codes, vaccination_sessions, parents, daily_tokens, children, registration_status, consent_records, and audit_logs with UUID keys and hard-delete protection.',
  },
  {
    relPath: 'supabase/migrations/002_rls_and_transactions.sql',
    filename: '002_rls_and_transactions.sql',
    title: '002 — Row Level Security (RLS) & Transactional IST Token RPC',
    description: 'Enables strict RLS isolation (parents cannot view other families, ASHA workers are restricted to assigned colonies) plus atomic FOR UPDATE token generation in Asia/Kolkata IST.',
  },
  {
    relPath: 'supabase/migrations/003_seed_sample_data.sql',
    filename: '003_seed_sample_data.sql',
    title: '003 — Initial Colonies & QR Codes Seed',
    description: 'Idempotent seed script for starter colonies, Telugu names, vaccination centres, and active QR codes.',
  },
  {
    relPath: 'docs/DEPLOYMENT.md',
    filename: 'DEPLOYMENT.md',
    title: 'Supabase, GitHub, Vercel & Mandatory Testing Guide',
    description: 'Step-by-step instructions to apply migrations in Supabase, configure environment variables, deploy to Vercel, and run all mandatory verification checks.',
  },
];

function readSqlArtifacts(): SqlMigrationArtifact[] {
  const rootDir = process.cwd();
  return ALLOWED_SQL_FILES.map((item) => {
    const resolved = path.resolve(rootDir, item.relPath);
    if (!resolved.startsWith(rootDir + path.sep) || !fs.existsSync(resolved)) {
      return {
        filename: item.filename,
        title: item.title,
        description: item.description,
        content: '-- Migration file unavailable',
      };
    }
    return {
      filename: item.filename,
      title: item.title,
      description: item.description,
      content: fs.readFileSync(resolved, 'utf-8'),
    };
  });
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  // Basic security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // --------------------------------------------------------------------------
  // Public Endpoints (Parent QR Registration & SQL Migration Viewer)
  // --------------------------------------------------------------------------
  app.get('/api/public/colonies', (_req, res) => {
    res.json({
      effectiveDate: balSevaStore.getEffectiveISTDate(),
      colonies: balSevaStore.getPublicColonyDirectory(),
    });
  });

  app.get('/api/public/qr/:qrToken', (req, res) => {
    const qrToken = String(req.params.qrToken || '').trim();
    const ctx = balSevaStore.getPublicQrContext(qrToken);
    if (!ctx) {
      res.status(404).json({
        error: 'This QR code is invalid or currently deactivated. Please check with your ASHA worker.',
      });
      return;
    }
    res.json(ctx);
  });

  app.post('/api/public/register', createRateLimiter(25, 60_000), async (req, res) => {
    try {
      const body = req.body ?? {};
      const receipt = await balSevaStore.registerFamily({
        qrToken: typeof body.qrToken === 'string' ? body.qrToken : undefined,
        fatherName: String(body.fatherName ?? ''),
        motherName: String(body.motherName ?? ''),
        mobile: String(body.mobile ?? ''),
        children: Array.isArray(body.children) ? body.children : [],
        consentAccepted: Boolean(body.consentAccepted),
        consentText: String(body.consentText ?? ''),
        locale: body.locale === 'te' ? 'te' : 'en',
        allowWorkerWaitlist: false,
        actor: null,
      });
      res.status(201).json({ receipt });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/public/lookup-token', createRateLimiter(20, 60_000), (req, res) => {
    const body = req.body ?? {};
    const receipt = balSevaStore.lookupOwnToken({
      mobile: String(body.mobile ?? ''),
      referenceCode: typeof body.referenceCode === 'string' ? body.referenceCode : undefined,
      qrToken: typeof body.qrToken === 'string' ? body.qrToken : undefined,
    });
    if (!receipt) {
      res.status(404).json({
        error: 'No matching registration found. Please verify your 10-digit mobile number and reference code (or colony).',
      });
      return;
    }
    res.json({ receipt });
  });

  app.get('/api/public/sql-migrations', (_req, res) => {
    res.json({ artifacts: readSqlArtifacts() });
  });

  // --------------------------------------------------------------------------
  // Authentication Endpoints (First-run Admin Setup + Staff Login)
  // --------------------------------------------------------------------------
  app.get('/api/auth/status', (_req, res) => {
    res.json({
      adminClaimed: balSevaStore.isAdminClaimed(),
      envAdminConfigured: balSevaStore.getEnvAdminConfigured(),
      effectiveDate: balSevaStore.getEffectiveISTDate(),
    });
  });

  app.post('/api/auth/claim-admin', createRateLimiter(10, 60_000), (req, res) => {
    try {
      const body = req.body ?? {};
      const user = balSevaStore.claimFirstAdmin({
        fullName: String(body.fullName ?? ''),
        email: String(body.email ?? ''),
        mobile: String(body.mobile ?? ''),
        password: String(body.password ?? ''),
      });
      const token = crypto.randomBytes(32).toString('hex');
      activeSessions.set(token, { userId: user.id, expiresAt: Date.now() + SESSION_TTL_MS });
      res.status(201).json({ token, user });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/auth/login', createRateLimiter(15, 60_000), (req, res) => {
    const body = req.body ?? {};
    const email = String(body.email ?? '');
    const password = String(body.password ?? '');
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const user = balSevaStore.authenticateStaff(email, password);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const token = crypto.randomBytes(32).toString('hex');
    activeSessions.set(token, { userId: user.id, expiresAt: Date.now() + SESSION_TTL_MS });
    res.json({ token, user });
  });

  app.get('/api/auth/me', requireStaffAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.staffUser });
  });

  app.post('/api/auth/logout', requireStaffAuth, (req: AuthedRequest, res) => {
    if (req.bearerToken) {
      activeSessions.delete(req.bearerToken);
    }
    res.json({ ok: true });
  });

  // --------------------------------------------------------------------------
  // Staff Dashboard & Queue Management (ASHA Worker, Supervisor, Super Admin)
  // --------------------------------------------------------------------------
  app.get('/api/staff/dashboard', requireStaffAuth, (req: AuthedRequest, res) => {
    try {
      const colonyId = typeof req.query.colonyId === 'string' ? req.query.colonyId : undefined;
      const sessionDate = typeof req.query.date === 'string' ? req.query.date : undefined;
      const data = balSevaStore.getStaffDashboard(req.staffUser!, { colonyId, sessionDate });
      res.json(data);
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.patch('/api/staff/tokens/:tokenId/status', requireStaffAuth, (req: AuthedRequest, res) => {
    try {
      const tokenId = String(req.params.tokenId);
      const status = req.body?.status as QueueStatus;
      const note = typeof req.body?.note === 'string' ? req.body.note : '';
      const validStatuses: QueueStatus[] = ['waiting', 'called', 'queue_completed', 'absent', 'waitlisted'];
      if (!validStatuses.includes(status)) {
        res.status(400).json({ error: 'Invalid queue status.' });
        return;
      }
      const updated = balSevaStore.updateTokenStatus(req.staffUser!, tokenId, status, note);
      res.json({ token: updated });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.patch('/api/staff/tokens/:tokenId/correct', requireStaffAuth, (req: AuthedRequest, res) => {
    try {
      const tokenId = String(req.params.tokenId);
      const body = req.body ?? {};
      const updated = balSevaStore.correctRegistration(req.staffUser!, tokenId, {
        fatherName: String(body.fatherName ?? ''),
        motherName: String(body.motherName ?? ''),
        mobile: String(body.mobile ?? ''),
        children: Array.isArray(body.children) ? body.children : [],
        reason: String(body.reason ?? ''),
      });
      res.json({ token: updated });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/staff/waitlist-register', requireStaffAuth, async (req: AuthedRequest, res) => {
    try {
      const body = req.body ?? {};
      const receipt = await balSevaStore.registerFamily({
        colonyId: String(body.colonyId ?? ''),
        fatherName: String(body.fatherName ?? ''),
        motherName: String(body.motherName ?? ''),
        mobile: String(body.mobile ?? ''),
        children: Array.isArray(body.children) ? body.children : [],
        consentAccepted: Boolean(body.consentAccepted),
        consentText: String(body.consentText ?? 'Parent verbal and digital consent recorded by ASHA worker'),
        locale: body.locale === 'te' ? 'te' : 'en',
        allowWorkerWaitlist: true,
        actor: req.staffUser!,
      });
      res.status(201).json({ receipt });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/staff/sessions/:sessionId/close', requireStaffAuth, (req: AuthedRequest, res) => {
    try {
      const session = balSevaStore.closeSession(req.staffUser!, String(req.params.sessionId));
      res.json({ session });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.get('/api/staff/reports', requireStaffAuth, (req: AuthedRequest, res) => {
    try {
      const rawType = String(req.query.type || 'daily');
      const type = rawType === 'colony' || rawType === 'monthly' ? rawType : 'daily';
      const date = typeof req.query.date === 'string' ? req.query.date : undefined;
      const month = typeof req.query.month === 'string' ? req.query.month : undefined;
      const report = balSevaStore.getReports(req.staffUser!, { type, date, month });
      res.json(report);
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.get('/api/staff/qr-codes', requireStaffAuth, (req: AuthedRequest, res) => {
    try {
      res.json({ qrCodes: balSevaStore.listQrCodes(req.staffUser!) });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  // --------------------------------------------------------------------------
  // Super Administrator & Supervisor Routes
  // --------------------------------------------------------------------------
  app.post(
    '/api/admin/sessions/:sessionId/reopen',
    requireStaffAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res) => {
      try {
        const reason = String(req.body?.reason ?? '');
        const session = balSevaStore.reopenSession(
          req.staffUser!,
          String(req.params.sessionId),
          reason,
        );
        res.json({ session });
      } catch (err) {
        const mapped = mapDomainError(err);
        res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
      }
    },
  );

  app.get('/api/admin/colonies', requireStaffAuth, (req: AuthedRequest, res) => {
    const allowed = new Set(balSevaStore.getAllowedColonyIds(req.staffUser!));
    res.json({ colonies: balSevaStore.listColonies().filter((c) => allowed.has(c.id)) });
  });

  app.post('/api/admin/colonies', requireStaffAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    try {
      const result = balSevaStore.createColony(req.staffUser!, req.body ?? {});
      res.status(201).json(result);
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.patch(
    '/api/admin/colonies/:colonyId',
    requireStaffAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res) => {
      try {
        const colony = balSevaStore.updateColony(
          req.staffUser!,
          String(req.params.colonyId),
          req.body ?? {},
        );
        res.json({ colony });
      } catch (err) {
        const mapped = mapDomainError(err);
        res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
      }
    },
  );

  app.get('/api/admin/workers', requireStaffAuth, (req: AuthedRequest, res) => {
    try {
      res.json({ workers: balSevaStore.listStaffUsers(req.staffUser!) });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/admin/workers', requireStaffAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    try {
      const worker = balSevaStore.createStaffUser(req.staffUser!, req.body ?? {});
      res.status(201).json({ worker });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.patch(
    '/api/admin/workers/:workerId',
    requireStaffAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res) => {
      try {
        const worker = balSevaStore.updateStaffUser(
          req.staffUser!,
          String(req.params.workerId),
          req.body ?? {},
        );
        res.json({ worker });
      } catch (err) {
        const mapped = mapDomainError(err);
        res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
      }
    },
  );

  app.post('/api/admin/qr-codes', requireStaffAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    try {
      const qrCode = balSevaStore.createQrCode(req.staffUser!, req.body ?? {});
      res.status(201).json({ qrCode });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.patch(
    '/api/admin/qr-codes/:qrId',
    requireStaffAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res) => {
      try {
        const qrCode = balSevaStore.updateQrCode(
          req.staffUser!,
          String(req.params.qrId),
          req.body ?? {},
        );
        res.json({ qrCode });
      } catch (err) {
        const mapped = mapDomainError(err);
        res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
      }
    },
  );

  app.get('/api/admin/audit-logs', requireStaffAuth, (req: AuthedRequest, res) => {
    try {
      res.json({ logs: balSevaStore.getAuditLogs(req.staffUser!) });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  // --------------------------------------------------------------------------
  // Frontend Serving (Vite Dev Middleware or Production Static Build)
  // --------------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BalSeva server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start BalSeva server:', err);
  process.exit(1);
});
