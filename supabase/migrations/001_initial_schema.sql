-- ============================================================================
-- BalSeva – Digital Child Welfare Services
-- ASHA Smart Vaccination – QR Registration & Daily Token Management System
-- Migration 001: Core Relational Schema (Supabase PostgreSQL)
-- ============================================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Custom Enum Types
DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('super_admin', 'supervisor', 'asha_worker', 'parent');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.child_gender AS ENUM ('Male', 'Female', 'Other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.queue_status AS ENUM ('waiting', 'called', 'queue_completed', 'absent', 'waitlisted');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.session_status AS ENUM ('open', 'closed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- 1. profiles (linked to auth.users for RBAC)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  email TEXT NOT NULL UNIQUE,
  mobile TEXT CHECK (mobile IS NULL OR mobile ~ '^[6-9][0-9]{9}$'),
  role public.user_role NOT NULL DEFAULT 'asha_worker',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_active ON public.profiles(is_active);

-- ----------------------------------------------------------------------------
-- 2. colonies
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.colonies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{3,24}$'),
  name TEXT NOT NULL CHECK (char_length(trim(name)) >= 2),
  name_telugu TEXT,
  vaccination_centre TEXT NOT NULL,
  ward_number TEXT,
  district TEXT NOT NULL DEFAULT 'Hyderabad',
  daily_limit INTEGER NOT NULL DEFAULT 100 CHECK (daily_limit BETWEEN 1 AND 500),
  allow_waitlist BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_colonies_code ON public.colonies(code);
CREATE INDEX IF NOT EXISTS idx_colonies_active ON public.colonies(is_active);

-- ----------------------------------------------------------------------------
-- 3. asha_workers
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.asha_workers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID UNIQUE REFERENCES public.profiles(id) ON DELETE SET NULL,
  worker_code TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  mobile TEXT NOT NULL CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  email TEXT NOT NULL UNIQUE,
  supervisor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_asha_workers_profile ON public.asha_workers(profile_id);
CREATE INDEX IF NOT EXISTS idx_asha_workers_supervisor ON public.asha_workers(supervisor_id);

-- ----------------------------------------------------------------------------
-- 4. colony_assignments (maps ASHA workers to colonies)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.colony_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_id UUID NOT NULL REFERENCES public.asha_workers(id) ON DELETE CASCADE,
  colony_id UUID NOT NULL REFERENCES public.colonies(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (worker_id, colony_id)
);

CREATE INDEX IF NOT EXISTS idx_colony_assignments_worker ON public.colony_assignments(worker_id) WHERE is_active = TRUE;
CREATE INDEX IF NOT EXISTS idx_colony_assignments_colony ON public.colony_assignments(colony_id) WHERE is_active = TRUE;

-- ----------------------------------------------------------------------------
-- 5. qr_codes (unique scannable QR identifiers per colony)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.qr_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  colony_id UUID NOT NULL REFERENCES public.colonies(id) ON DELETE CASCADE,
  assigned_worker_id UUID REFERENCES public.asha_workers(id) ON DELETE SET NULL,
  qr_token TEXT NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(12), 'hex'),
  label TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  scan_count INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_qr_codes_colony ON public.qr_codes(colony_id);
CREATE INDEX IF NOT EXISTS idx_qr_codes_token_active ON public.qr_codes(qr_token) WHERE is_active = TRUE;

-- ----------------------------------------------------------------------------
-- 6. vaccination_sessions (daily IST sessions per colony, archived never deleted)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vaccination_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  colony_id UUID NOT NULL REFERENCES public.colonies(id) ON DELETE RESTRICT,
  session_date DATE NOT NULL, -- Indian Standard Time (Asia/Kolkata) calendar date
  daily_limit INTEGER NOT NULL DEFAULT 100 CHECK (daily_limit BETWEEN 1 AND 500),
  last_token_number INTEGER NOT NULL DEFAULT 0 CHECK (last_token_number >= 0),
  last_waitlist_number INTEGER NOT NULL DEFAULT 0 CHECK (last_waitlist_number >= 0),
  status public.session_status NOT NULL DEFAULT 'open',
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  closed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reopened_at TIMESTAMPTZ,
  reopened_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reopen_reason TEXT,
  summary_snapshot JSONB,
  UNIQUE (colony_id, session_date)
);

CREATE INDEX IF NOT EXISTS idx_sessions_date_colony ON public.vaccination_sessions(session_date DESC, colony_id);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON public.vaccination_sessions(status);

-- ----------------------------------------------------------------------------
-- 7. parents (minimal PII — strictly no Aadhaar or unnecessary sensitive data)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.parents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  colony_id UUID NOT NULL REFERENCES public.colonies(id) ON DELETE RESTRICT,
  father_name TEXT NOT NULL CHECK (char_length(trim(father_name)) >= 2),
  mother_name TEXT NOT NULL CHECK (char_length(trim(mother_name)) >= 2),
  mobile TEXT NOT NULL CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_parents_mobile ON public.parents(mobile);
CREATE INDEX IF NOT EXISTS idx_parents_colony ON public.parents(colony_id);

-- ----------------------------------------------------------------------------
-- 8. daily_tokens (one family token per registration, 001..100 or WL-01..)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.daily_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.vaccination_sessions(id) ON DELETE RESTRICT,
  colony_id UUID NOT NULL REFERENCES public.colonies(id) ON DELETE RESTRICT,
  parent_id UUID NOT NULL REFERENCES public.parents(id) ON DELETE RESTRICT,
  qr_code_id UUID REFERENCES public.qr_codes(id) ON DELETE SET NULL,
  token_number INTEGER NOT NULL CHECK (token_number > 0),
  is_waitlist BOOLEAN NOT NULL DEFAULT FALSE,
  token_display TEXT NOT NULL, -- '001'..'100' or 'WL-01'
  reference_code TEXT NOT NULL UNIQUE, -- e.g., 'BSV-20261212-COL01-001'
  children_count INTEGER NOT NULL CHECK (children_count BETWEEN 1 AND 5),
  current_status public.queue_status NOT NULL DEFAULT 'waiting',
  -- Explicitly distinct from vaccination administration!
  queue_note TEXT,
  registered_via TEXT NOT NULL DEFAULT 'qr_parent', -- 'qr_parent' | 'asha_worker'
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Prevent duplicate token numbers within a colony session
  UNIQUE (session_id, is_waitlist, token_number),
  -- Prevent duplicate family submission for the same mobile inside a session via helper column
  parent_mobile_snapshot TEXT NOT NULL,
  UNIQUE (session_id, parent_mobile_snapshot)
);

CREATE INDEX IF NOT EXISTS idx_daily_tokens_session_status ON public.daily_tokens(session_id, current_status);
CREATE INDEX IF NOT EXISTS idx_daily_tokens_colony_date ON public.daily_tokens(colony_id, registered_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_tokens_ref ON public.daily_tokens(reference_code);
CREATE INDEX IF NOT EXISTS idx_daily_tokens_mobile ON public.daily_tokens(parent_mobile_snapshot);

-- ----------------------------------------------------------------------------
-- 9. children (1 to 5 children linked to a family token & parent)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.children (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID NOT NULL REFERENCES public.parents(id) ON DELETE RESTRICT,
  token_id UUID NOT NULL REFERENCES public.daily_tokens(id) ON DELETE RESTRICT,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  date_of_birth DATE NOT NULL CHECK (date_of_birth <= (now() AT TIME ZONE 'Asia/Kolkata')::date),
  gender public.child_gender NOT NULL,
  age_label_at_registration TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_children_token ON public.children(token_id);
CREATE INDEX IF NOT EXISTS idx_children_parent ON public.children(parent_id);

-- ----------------------------------------------------------------------------
-- 10. registration_status (immutable status transition timeline per token)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.registration_status (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id UUID NOT NULL REFERENCES public.daily_tokens(id) ON DELETE CASCADE,
  previous_status public.queue_status,
  new_status public.queue_status NOT NULL,
  changed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  note TEXT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reg_status_token ON public.registration_status(token_id, changed_at DESC);

-- ----------------------------------------------------------------------------
-- 11. consent_records (parent digital consent log for child data processing)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID NOT NULL REFERENCES public.parents(id) ON DELETE RESTRICT,
  token_id UUID NOT NULL REFERENCES public.daily_tokens(id) ON DELETE RESTRICT,
  consent_version TEXT NOT NULL DEFAULT 'v1.0-balseva-queue',
  consent_text TEXT NOT NULL,
  consented BOOLEAN NOT NULL CHECK (consented = TRUE),
  consented_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_locale TEXT NOT NULL DEFAULT 'en'
);

CREATE INDEX IF NOT EXISTS idx_consent_token ON public.consent_records(token_id);

-- ----------------------------------------------------------------------------
-- 12. audit_logs (immutable trail for corrections, session close/reopen, admin actions)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  colony_id UUID REFERENCES public.colonies(id) ON DELETE SET NULL,
  reason TEXT,
  before_data JSONB,
  after_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_colony ON public.audit_logs(colony_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs(entity_type, entity_id);

-- ----------------------------------------------------------------------------
-- Data Retention Policy Helper (Prevent accidental hard deletion of records)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_record_hard_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Permanent deletion of vaccination queue records is restricted by BalSeva retention policy. Archive sessions instead.';
END;
$$;

DROP TRIGGER IF EXISTS trg_no_delete_sessions ON public.vaccination_sessions;
CREATE TRIGGER trg_no_delete_sessions
  BEFORE DELETE ON public.vaccination_sessions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_record_hard_delete();

DROP TRIGGER IF EXISTS trg_no_delete_tokens ON public.daily_tokens;
CREATE TRIGGER trg_no_delete_tokens
  BEFORE DELETE ON public.daily_tokens
  FOR EACH ROW EXECUTE FUNCTION public.prevent_record_hard_delete();

DROP TRIGGER IF EXISTS trg_no_delete_children ON public.children;
CREATE TRIGGER trg_no_delete_children
  BEFORE DELETE ON public.children
  FOR EACH ROW EXECUTE FUNCTION public.prevent_record_hard_delete();
