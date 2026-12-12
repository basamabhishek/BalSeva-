import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { balSevaStore } from './src/server/store.ts';
import { isSupabaseServerEnabled, supabaseBackend } from './src/server/supabaseBackend.ts';
import type { QueueStatus, StaffUser } from './src/types.ts';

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

async function resolveUserById(userId: string): Promise<StaffUser | null> {
  if (isSupabaseServerEnabled()) {
    return supabaseBackend.getUserById(userId);
  }
  return balSevaStore.getUserById(userId);
}

async function requireStaffAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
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
  try {
    const user = await resolveUserById(sess.userId);
    if (!user) {
      activeSessions.delete(token);
      res.status(401).json({ error: 'Account inactive or not found.' });
      return;
    }
    sess.expiresAt = Date.now() + SESSION_TTL_MS;
    req.staffUser = user;
    req.bearerToken = token;
    next();
  } catch (err) {
    const mapped = mapDomainError(err);
    res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
  }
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
  if (msg.startsWith('SUPABASE_SCHEMA_NOT_APPLIED:')) {
    return { status: 503, code: 'SUPABASE_SCHEMA_NOT_APPLIED', message: msg };
  }
  if (msg.startsWith('DUPLICATE_REGISTRATION:')) {
    const [, tokenDisplay, refCode] = msg.split(':');
    return {
      status: 409,
      code: 'DUPLICATE_REGISTRATION',
      message: `This mobile number is already registered today in this colony (Token ${tokenDisplay}${refCode && refCode !== 'TODAY' ? `, Ref: ${refCode}` : ''}). Use "Find My Token" to view or download your token.`,
    };
  }
  switch (msg) {
    case 'QR_CODE_INVALID_OR_INACTIVE':
      return {
        status: 404,
        code: msg,
        message: 'This QR code is inactive or invalid. Please contact the ASHA worker at the centre.',
      };
    case 'COLONY_INACTIVE':
    case 'COLONY_NOT_FOUND':
      return { status: 404, code: msg, message: 'Selected colony is currently inactive or unavailable.' };
    case 'SESSION_CLOSED_FOR_TODAY':
      return {
        status: 409,
        code: msg,
        message: "Today's vaccination registration session is already closed for this colony.",
      };
    case 'DAILY_LIMIT_REACHED':
      return {
        status: 409,
        code: msg,
        message: "Today's registration is full. Please contact the ASHA worker for waiting list assistance.",
      };
    case 'FORBIDDEN_COLONY_ACCESS':
      return {
        status: 403,
        code: msg,
        message: 'Access denied: You are only permitted to manage your assigned colonies.',
      };
    case 'SESSION_CLOSED_IMMUTABLE':
      return {
        status: 409,
        code: msg,
        message: 'This vaccination session is closed and archived. Only a Super Administrator can reopen it.',
      };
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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-BalSeva-API', '1');
    next();
  });

  // --------------------------------------------------------------------------
  // Public Endpoints (Parent QR Registration)
  // --------------------------------------------------------------------------
  app.get('/api/public/colonies', async (_req, res) => {
    try {
      if (isSupabaseServerEnabled()) {
        const colonies = await supabaseBackend.getPublicColonyDirectory();
        res.json({ effectiveDate: supabaseBackend.getEffectiveISTDate(), colonies });
        return;
      }
      res.json({
        effectiveDate: balSevaStore.getEffectiveISTDate(),
        colonies: balSevaStore.getPublicColonyDirectory(),
      });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.get('/api/public/qr/:qrToken', async (req, res) => {
    try {
      const qrToken = String(req.params.qrToken || '').trim();
      const ctx = isSupabaseServerEnabled()
        ? await supabaseBackend.getPublicQrContext(qrToken)
        : balSevaStore.getPublicQrContext(qrToken);
      if (!ctx) {
        res.status(404).json({
          error: 'This QR code is invalid or currently deactivated. Please check with your ASHA worker.',
        });
        return;
      }
      res.json(ctx);
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/public/register', createRateLimiter(25, 60_000), async (req, res) => {
    try {
      const body = req.body ?? {};
      const payload = {
        qrToken: typeof body.qrToken === 'string' ? body.qrToken : undefined,
        fatherName: String(body.fatherName ?? ''),
        motherName: String(body.motherName ?? ''),
        mobile: String(body.mobile ?? ''),
        children: Array.isArray(body.children) ? body.children : [],
        consentAccepted: Boolean(body.consentAccepted),
        consentText: String(body.consentText ?? ''),
        locale: (body.locale === 'te' ? 'te' : 'en') as 'en' | 'te',
        allowWorkerWaitlist: false,
        actor: null,
      };
      const receipt = isSupabaseServerEnabled()
        ? await supabaseBackend.registerFamily(payload)
        : await balSevaStore.registerFamily(payload);
      res.status(201).json({ receipt });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/public/lookup-token', createRateLimiter(20, 60_000), async (req, res) => {
    try {
      const body = req.body ?? {};
      const input = {
        mobile: String(body.mobile ?? ''),
        referenceCode: typeof body.referenceCode === 'string' ? body.referenceCode : undefined,
        qrToken: typeof body.qrToken === 'string' ? body.qrToken : undefined,
      };
      const receipt = isSupabaseServerEnabled()
        ? await supabaseBackend.lookupOwnToken(input)
        : balSevaStore.lookupOwnToken(input);
      if (!receipt) {
        res.status(404).json({
          error: 'No matching registration found. Please verify your 10-digit mobile number and reference code (or colony).',
        });
        return;
      }
      res.json({ receipt });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  // --------------------------------------------------------------------------
  // Authentication Endpoints (First-run Admin Setup + Staff Login)
  // --------------------------------------------------------------------------
  app.get('/api/auth/status', async (_req, res) => {
    try {
      if (isSupabaseServerEnabled()) {
        res.json({
          adminClaimed: await supabaseBackend.isAdminClaimed(),
          envAdminConfigured: false,
          effectiveDate: supabaseBackend.getEffectiveISTDate(),
        });
        return;
      }
      res.json({
        adminClaimed: balSevaStore.isAdminClaimed(),
        envAdminConfigured: balSevaStore.getEnvAdminConfigured(),
        effectiveDate: balSevaStore.getEffectiveISTDate(),
      });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/auth/claim-admin', createRateLimiter(10, 60_000), async (req, res) => {
    try {
      const body = req.body ?? {};
      const input = {
        fullName: String(body.fullName ?? ''),
        email: String(body.email ?? ''),
        mobile: String(body.mobile ?? ''),
        password: String(body.password ?? ''),
      };
      const user = isSupabaseServerEnabled()
        ? await supabaseBackend.claimFirstAdmin(input)
        : balSevaStore.claimFirstAdmin(input);
      const token = crypto.randomBytes(32).toString('hex');
      activeSessions.set(token, { userId: user.id, expiresAt: Date.now() + SESSION_TTL_MS });
      res.status(201).json({ token, user });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/auth/login', createRateLimiter(15, 60_000), async (req, res) => {
    try {
      const body = req.body ?? {};
      const email = String(body.email ?? '');
      const password = String(body.password ?? '');
      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }
      const user = isSupabaseServerEnabled()
        ? await supabaseBackend.authenticateStaff(email, password)
        : balSevaStore.authenticateStaff(email, password);
      if (!user) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      const token = crypto.randomBytes(32).toString('hex');
      activeSessions.set(token, { userId: user.id, expiresAt: Date.now() + SESSION_TTL_MS });
      res.json({ token, user });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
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
  app.get('/api/staff/dashboard', requireStaffAuth, async (req: AuthedRequest, res) => {
    try {
      const colonyId = typeof req.query.colonyId === 'string' ? req.query.colonyId : undefined;
      const sessionDate = typeof req.query.date === 'string' ? req.query.date : undefined;
      const data = isSupabaseServerEnabled()
        ? await supabaseBackend.getStaffDashboard(req.staffUser!, { colonyId, sessionDate })
        : balSevaStore.getStaffDashboard(req.staffUser!, { colonyId, sessionDate });
      res.json(data);
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.patch('/api/staff/tokens/:tokenId/status', requireStaffAuth, async (req: AuthedRequest, res) => {
    try {
      const tokenId = String(req.params.tokenId);
      const status = req.body?.status as QueueStatus;
      const note = typeof req.body?.note === 'string' ? req.body.note : '';
      const validStatuses: QueueStatus[] = ['waiting', 'called', 'queue_completed', 'absent', 'waitlisted'];
      if (!validStatuses.includes(status)) {
        res.status(400).json({ error: 'Invalid queue status.' });
        return;
      }
      const updated = isSupabaseServerEnabled()
        ? await supabaseBackend.updateTokenStatus(req.staffUser!, tokenId, status, note)
        : balSevaStore.updateTokenStatus(req.staffUser!, tokenId, status, note);
      res.json({ token: updated });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.patch('/api/staff/tokens/:tokenId/correct', requireStaffAuth, async (req: AuthedRequest, res) => {
    try {
      const tokenId = String(req.params.tokenId);
      const body = req.body ?? {};
      const payload = {
        fatherName: String(body.fatherName ?? ''),
        motherName: String(body.motherName ?? ''),
        mobile: String(body.mobile ?? ''),
        children: Array.isArray(body.children) ? body.children : [],
        reason: String(body.reason ?? ''),
      };
      const updated = isSupabaseServerEnabled()
        ? await supabaseBackend.correctRegistration(req.staffUser!, tokenId, payload)
        : balSevaStore.correctRegistration(req.staffUser!, tokenId, payload);
      res.json({ token: updated });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/staff/waitlist-register', requireStaffAuth, async (req: AuthedRequest, res) => {
    try {
      const body = req.body ?? {};
      const payload = {
        colonyId: String(body.colonyId ?? ''),
        fatherName: String(body.fatherName ?? ''),
        motherName: String(body.motherName ?? ''),
        mobile: String(body.mobile ?? ''),
        children: Array.isArray(body.children) ? body.children : [],
        consentAccepted: Boolean(body.consentAccepted),
        consentText: String(body.consentText ?? 'Parent verbal and digital consent recorded by ASHA worker'),
        locale: (body.locale === 'te' ? 'te' : 'en') as 'en' | 'te',
        allowWorkerWaitlist: true,
        actor: req.staffUser!,
      };
      const receipt = isSupabaseServerEnabled()
        ? await supabaseBackend.registerFamily(payload)
        : await balSevaStore.registerFamily(payload);
      res.status(201).json({ receipt });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/staff/sessions/:sessionId/close', requireStaffAuth, async (req: AuthedRequest, res) => {
    try {
      const sessionId = String(req.params.sessionId);
      const session = isSupabaseServerEnabled()
        ? await supabaseBackend.closeSession(req.staffUser!, sessionId)
        : balSevaStore.closeSession(req.staffUser!, sessionId);
      res.json({ session });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.get('/api/staff/reports', requireStaffAuth, async (req: AuthedRequest, res) => {
    try {
      const rawType = String(req.query.type || 'daily');
      const type = rawType === 'colony' || rawType === 'monthly' ? rawType : 'daily';
      const date = typeof req.query.date === 'string' ? req.query.date : undefined;
      const month = typeof req.query.month === 'string' ? req.query.month : undefined;
      const report = isSupabaseServerEnabled()
        ? await supabaseBackend.getReports(req.staffUser!, { type, date, month })
        : balSevaStore.getReports(req.staffUser!, { type, date, month });
      res.json(report);
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.get('/api/staff/qr-codes', requireStaffAuth, async (req: AuthedRequest, res) => {
    try {
      const qrCodes = isSupabaseServerEnabled()
        ? await supabaseBackend.listQrCodes(req.staffUser!)
        : balSevaStore.listQrCodes(req.staffUser!);
      res.json({ qrCodes });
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
    async (req: AuthedRequest, res) => {
      try {
        const reason = String(req.body?.reason ?? '');
        const sessionId = String(req.params.sessionId);
        const session = isSupabaseServerEnabled()
          ? await supabaseBackend.reopenSession(req.staffUser!, sessionId, reason)
          : balSevaStore.reopenSession(req.staffUser!, sessionId, reason);
        res.json({ session });
      } catch (err) {
        const mapped = mapDomainError(err);
        res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
      }
    },
  );

  app.get('/api/admin/colonies', requireStaffAuth, async (req: AuthedRequest, res) => {
    try {
      if (isSupabaseServerEnabled()) {
        res.json({ colonies: await supabaseBackend.listColonies(req.staffUser!) });
        return;
      }
      const allowed = new Set(balSevaStore.getAllowedColonyIds(req.staffUser!));
      res.json({ colonies: balSevaStore.listColonies().filter((c) => allowed.has(c.id)) });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/admin/colonies', requireStaffAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
    try {
      const result = isSupabaseServerEnabled()
        ? await supabaseBackend.createColony(req.staffUser!, req.body ?? {})
        : balSevaStore.createColony(req.staffUser!, req.body ?? {});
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
    async (req: AuthedRequest, res) => {
      try {
        const colonyId = String(req.params.colonyId);
        const colony = isSupabaseServerEnabled()
          ? await supabaseBackend.updateColony(req.staffUser!, colonyId, req.body ?? {})
          : balSevaStore.updateColony(req.staffUser!, colonyId, req.body ?? {});
        res.json({ colony });
      } catch (err) {
        const mapped = mapDomainError(err);
        res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
      }
    },
  );

  app.delete(
    '/api/admin/colonies/:colonyId',
    requireStaffAuth,
    requireSuperAdmin,
    async (req: AuthedRequest, res) => {
      try {
        const colonyId = String(req.params.colonyId);
        const result = isSupabaseServerEnabled()
          ? await supabaseBackend.deleteColony(req.staffUser!, colonyId)
          : balSevaStore.deleteColony(req.staffUser!, colonyId);
        res.json(result);
      } catch (err) {
        const mapped = mapDomainError(err);
        res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
      }
    },
  );

  app.get('/api/admin/workers', requireStaffAuth, async (req: AuthedRequest, res) => {
    try {
      const workers = isSupabaseServerEnabled()
        ? await supabaseBackend.listStaffUsers(req.staffUser!)
        : balSevaStore.listStaffUsers(req.staffUser!);
      res.json({ workers });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/admin/workers', requireStaffAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
    try {
      const worker = isSupabaseServerEnabled()
        ? await supabaseBackend.createStaffUser(req.staffUser!, req.body ?? {})
        : balSevaStore.createStaffUser(req.staffUser!, req.body ?? {});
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
    async (req: AuthedRequest, res) => {
      try {
        const workerId = String(req.params.workerId);
        const worker = isSupabaseServerEnabled()
          ? await supabaseBackend.updateStaffUser(req.staffUser!, workerId, req.body ?? {})
          : balSevaStore.updateStaffUser(req.staffUser!, workerId, req.body ?? {});
        res.json({ worker });
      } catch (err) {
        const mapped = mapDomainError(err);
        res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
      }
    },
  );

  app.post('/api/admin/qr-codes', requireStaffAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
    try {
      const qrCode = isSupabaseServerEnabled()
        ? await supabaseBackend.createQrCode(req.staffUser!, req.body ?? {})
        : balSevaStore.createQrCode(req.staffUser!, req.body ?? {});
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
    async (req: AuthedRequest, res) => {
      try {
        const qrId = String(req.params.qrId);
        const qrCode = isSupabaseServerEnabled()
          ? await supabaseBackend.updateQrCode(req.staffUser!, qrId, req.body ?? {})
          : balSevaStore.updateQrCode(req.staffUser!, qrId, req.body ?? {});
        res.json({ qrCode });
      } catch (err) {
        const mapped = mapDomainError(err);
        res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
      }
    },
  );

  app.get('/api/admin/audit-logs', requireStaffAuth, async (req: AuthedRequest, res) => {
    try {
      const logs = isSupabaseServerEnabled()
        ? await supabaseBackend.getAuditLogs(req.staffUser!)
        : balSevaStore.getAuditLogs(req.staffUser!);
      res.json({ logs });
    } catch (err) {
      const mapped = mapDomainError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  // Clean JSON 404 for any unmatched API route
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // --------------------------------------------------------------------------
  // Frontend Serving (Vite Dev Middleware or Production Static Build)
  // --------------------------------------------------------------------------
  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const useViteDev = process.env.NODE_ENV === 'development' || !fs.existsSync(distIndex);

  if (useViteDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `BalSeva server running on http://0.0.0.0:${PORT} (storage: ${isSupabaseServerEnabled() ? 'Supabase PostgreSQL' : 'Local Express store'})`,
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start BalSeva server:', err);
  process.exit(1);
});
