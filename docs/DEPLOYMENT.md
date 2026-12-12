# BalSeva – Deployment, Supabase Setup & Testing Guide

## 1. Supabase Database Setup

1. Create a new project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** in your Supabase Dashboard and execute the migration scripts in order:
   - `supabase/migrations/001_initial_schema.sql` — Creates all 12 tables (`profiles`, `colonies`, `asha_workers`, `colony_assignments`, `qr_codes`, `vaccination_sessions`, `parents`, `daily_tokens`, `children`, `registration_status`, `consent_records`, `audit_logs`), UUID primary keys, foreign keys, indexes, and hard-delete protection triggers.
   - `supabase/migrations/002_rls_and_transactions.sql` — Enables Row Level Security (RLS) across all tables, installs `Asia/Kolkata` IST daily session automation (`ensure_today_session`), and installs the atomic token RPC (`register_family_and_issue_token`) using row-level `FOR UPDATE` locks to prevent duplicate tokens under concurrent load.
   - `supabase/migrations/003_seed_sample_data.sql` — Seeds initial colonies and active QR codes.
3. In **Authentication → Users**, create your first Super Administrator account, then promote it in SQL Editor:
   ```sql
   INSERT INTO public.profiles (id, full_name, email, role)
   VALUES ('<AUTH_USER_UUID>', 'Super Admin', 'admin@balseva.gov.in', 'super_admin')
   ON CONFLICT (id) DO UPDATE SET role = 'super_admin';
   ```
4. Copy **Project URL** and **anon public key** from **Settings → API**. Never expose the `service_role` key in frontend code.

## 2. Environment Variables

Create `.env` (or configure in Vercel Project Settings → Environment Variables):

```env
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-public-key
APP_URL=https://your-vercel-domain.vercel.app
```

> When `VITE_SUPABASE_URL` is omitted (such as in local preview), BalSeva automatically runs against the built-in Express backend (`server.ts`) with full atomic IST token sequencing, RBAC, and persistent server storage.

## 3. GitHub & Vercel Deployment

1. Push the repository to GitHub:
   ```bash
   git init
   git add .
   git commit -m "Initial BalSeva ASHA Smart Vaccination Queue System"
   git branch -M main
   git remote add origin https://github.com/<your-org>/balseva-asha-vaccination.git
   git push -u origin main
   ```
2. Import the repository in [vercel.com](https://vercel.com):
   - **Framework Preset**: Vite
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
   - Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Environment Variables.
   - Deploy. Every push to `main` automatically deploys over HTTPS.

## 4. Mandatory Verification & Testing Checklist

1. **Single Child Registration**: Scan a colony QR URL (`/?qr=qr-shanti-01`), register 1 child, verify token `001` is generated with accurate IST age calculation.
2. **Multi-Child Family Registration (5 Children)**: Register 5 children under one parent, verify a single family token (`002`) lists all 5 children and shows `5 Children`.
3. **Two Colonies Isolation**: Scan QR codes for `Shanti Nagar Colony` and `Gandhi Puram Block B`; verify independent `001` token sequences per colony.
4. **Daily Limit (100 Tokens) & Simultaneous Load**: Run the built-in verification test suite (`Admin → Verification & SQL`) or send concurrent `POST /api/public/register` requests; confirm zero duplicate token numbers and automatic block at token `100` (with worker waitlist support).
5. **IST Daily Reset & Archival**: Verify that changing the IST calendar date starts fresh at `001` while archiving previous sessions read-only.
6. **Role & Privacy Isolation**:
   - Parents cannot query or view other families' records.
   - ASHA Worker A assigned to Colony 1 cannot view or update Colony 2's registrations.
   - Closed sessions reject edits from workers until reopened by a Super Administrator with an audit reason.
