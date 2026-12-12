-- ============================================================================
-- BalSeva – Digital Child Welfare Services
-- Migration 002: Row Level Security (RLS) & Transactional IST Token Functions
-- ============================================================================

-- Helper: Get current IST (Asia/Kolkata) calendar date
CREATE OR REPLACE FUNCTION public.current_ist_date()
RETURNS DATE
LANGUAGE sql
STABLE
AS $$
  SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date;
$$;

-- Helper: Check authenticated user's role
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = TRUE;
$$;

-- Helper: Check if authenticated ASHA worker is assigned to a colony
CREATE OR REPLACE FUNCTION public.is_assigned_to_colony(target_colony_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.colony_assignments ca
    JOIN public.asha_workers aw ON aw.id = ca.worker_id
    WHERE aw.profile_id = auth.uid()
      AND aw.is_active = TRUE
      AND ca.colony_id = target_colony_id
      AND ca.is_active = TRUE
  );
$$;

-- ----------------------------------------------------------------------------
-- Transactional Helper: Auto-close stale sessions & get/create today's IST session
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_today_session(p_colony_id UUID)
RETURNS public.vaccination_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := public.current_ist_date();
  v_colony public.colonies;
  v_session public.vaccination_sessions;
BEGIN
  SELECT * INTO v_colony FROM public.colonies WHERE id = p_colony_id AND is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'COLONY_INACTIVE_OR_NOT_FOUND';
  END IF;

  -- Auto-close any previous days' open sessions for this colony
  UPDATE public.vaccination_sessions
  SET status = 'closed',
      closed_at = now()
  WHERE colony_id = p_colony_id
    AND session_date < v_today
    AND status = 'open';

  -- Atomically create today's session if missing (token sequence starts fresh at 001)
  INSERT INTO public.vaccination_sessions (colony_id, session_date, daily_limit, status)
  VALUES (p_colony_id, v_today, v_colony.daily_limit, 'open')
  ON CONFLICT (colony_id, session_date) DO NOTHING;

  -- Lock the session row FOR UPDATE to serialize simultaneous token requests
  SELECT * INTO v_session
  FROM public.vaccination_sessions
  WHERE colony_id = p_colony_id AND session_date = v_today
  FOR UPDATE;

  RETURN v_session;
END;
$$;

-- ----------------------------------------------------------------------------
-- Transactional RPC: Register Family & Generate Atomic Sequential Daily Token
-- Prevents duplicate tokens under simultaneous load via row-level FOR UPDATE lock
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_family_and_issue_token(
  p_qr_token TEXT,
  p_father_name TEXT,
  p_mother_name TEXT,
  p_mobile TEXT,
  p_children JSONB, -- [{ "full_name": "...", "date_of_birth": "YYYY-MM-DD", "gender": "Male|Female|Other", "age_label": "..." }]
  p_consent_text TEXT,
  p_locale TEXT DEFAULT 'en',
  p_allow_worker_waitlist BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_qr public.qr_codes;
  v_colony public.colonies;
  v_session public.vaccination_sessions;
  v_today DATE := public.current_ist_date();
  v_child_count INTEGER;
  v_child JSONB;
  v_dob DATE;
  v_parent_id UUID;
  v_token_id UUID;
  v_next_num INTEGER;
  v_is_waitlist BOOLEAN := FALSE;
  v_token_display TEXT;
  v_ref_code TEXT;
  v_existing_token public.daily_tokens;
  v_waiting_ahead INTEGER;
BEGIN
  -- 1. Validate QR token & active colony
  SELECT * INTO v_qr FROM public.qr_codes WHERE qr_token = p_qr_token AND is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_CODE_INVALID_OR_INACTIVE';
  END IF;

  SELECT * INTO v_colony FROM public.colonies WHERE id = v_qr.colony_id AND is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'COLONY_INACTIVE';
  END IF;

  -- 2. Validate parent inputs
  IF trim(coalesce(p_father_name, '')) = '' OR trim(coalesce(p_mother_name, '')) = '' THEN
    RAISE EXCEPTION 'PARENT_NAME_REQUIRED';
  END IF;
  IF p_mobile !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'INVALID_MOBILE_NUMBER';
  END IF;

  v_child_count := jsonb_array_length(coalesce(p_children, '[]'::jsonb));
  IF v_child_count < 1 OR v_child_count > 5 THEN
    RAISE EXCEPTION 'INVALID_CHILDREN_COUNT';
  END IF;

  -- 3. Lock today's IST session (prevents race conditions on token sequence)
  v_session := public.ensure_today_session(v_colony.id);

  IF v_session.status = 'closed' THEN
    RAISE EXCEPTION 'SESSION_CLOSED_FOR_TODAY';
  END IF;

  -- 4. Duplicate registration check (same mobile in same colony & day)
  SELECT * INTO v_existing_token
  FROM public.daily_tokens
  WHERE session_id = v_session.id
    AND parent_mobile_snapshot = p_mobile;

  IF FOUND THEN
    RAISE EXCEPTION 'DUPLICATE_REGISTRATION:%', v_existing_token.token_display;
  END IF;

  -- 5. Enforce daily capacity limit (default 100)
  IF v_session.last_token_number >= v_session.daily_limit THEN
    IF p_allow_worker_waitlist AND v_colony.allow_waitlist AND (
      public.get_my_role() IN ('super_admin', 'asha_worker')
      OR current_setting('request.jwt.claim.role', true) = 'service_role'
    ) THEN
      v_is_waitlist := TRUE;
      v_next_num := v_session.last_waitlist_number + 1;
      v_token_display := 'WL-' || lpad(v_next_num::text, 2, '0');
      UPDATE public.vaccination_sessions
      SET last_waitlist_number = v_next_num
      WHERE id = v_session.id;
    ELSE
      RAISE EXCEPTION 'DAILY_LIMIT_REACHED';
    END IF;
  ELSE
    v_is_waitlist := FALSE;
    v_next_num := v_session.last_token_number + 1;
    v_token_display := lpad(v_next_num::text, 3, '0');
    UPDATE public.vaccination_sessions
    SET last_token_number = v_next_num
    WHERE id = v_session.id;
  END IF;

  -- 6. Create parent record
  INSERT INTO public.parents (colony_id, father_name, mother_name, mobile)
  VALUES (v_colony.id, trim(p_father_name), trim(p_mother_name), p_mobile)
  RETURNING id INTO v_parent_id;

  -- 7. Create daily token
  v_ref_code := 'BSV-' || to_char(v_today, 'YYYYMMDD') || '-' || v_colony.code || '-' || v_token_display;

  INSERT INTO public.daily_tokens (
    session_id, colony_id, parent_id, qr_code_id,
    token_number, is_waitlist, token_display, reference_code,
    children_count, current_status, registered_via, parent_mobile_snapshot
  ) VALUES (
    v_session.id, v_colony.id, v_parent_id, v_qr.id,
    v_next_num, v_is_waitlist, v_token_display, v_ref_code,
    v_child_count,
    CASE WHEN v_is_waitlist THEN 'waitlisted'::public.queue_status ELSE 'waiting'::public.queue_status END,
    CASE WHEN p_allow_worker_waitlist THEN 'asha_worker' ELSE 'qr_parent' END,
    p_mobile
  )
  RETURNING id INTO v_token_id;

  -- 8. Insert children (strictly disallow future DOB)
  FOR v_child IN SELECT * FROM jsonb_array_elements(p_children)
  LOOP
    v_dob := (v_child->>'date_of_birth')::date;
    IF v_dob > v_today THEN
      RAISE EXCEPTION 'FUTURE_DOB_NOT_ALLOWED';
    END IF;

    INSERT INTO public.children (parent_id, token_id, full_name, date_of_birth, gender, age_label_at_registration)
    VALUES (
      v_parent_id,
      v_token_id,
      trim(v_child->>'full_name'),
      v_dob,
      (v_child->>'gender')::public.child_gender,
      coalesce(v_child->>'age_label', '')
    );
  END LOOP;

  -- 9. Log initial status & consent
  INSERT INTO public.registration_status (token_id, previous_status, new_status, note)
  VALUES (
    v_token_id,
    NULL,
    CASE WHEN v_is_waitlist THEN 'waitlisted'::public.queue_status ELSE 'waiting'::public.queue_status END,
    'Initial registration completed'
  );

  INSERT INTO public.consent_records (parent_id, token_id, consent_text, consented, client_locale)
  VALUES (v_parent_id, v_token_id, p_consent_text, TRUE, coalesce(p_locale, 'en'));

  -- Increment QR scan metric
  UPDATE public.qr_codes SET scan_count = scan_count + 1 WHERE id = v_qr.id;

  -- Calculate estimated queue position ahead
  SELECT count(*) INTO v_waiting_ahead
  FROM public.daily_tokens
  WHERE session_id = v_session.id
    AND is_waitlist = FALSE
    AND current_status IN ('waiting', 'called')
    AND id <> v_token_id;

  RETURN jsonb_build_object(
    'token_id', v_token_id,
    'token_number', v_next_num,
    'token_display', v_token_display,
    'is_waitlist', v_is_waitlist,
    'reference_code', v_ref_code,
    'session_date', v_today,
    'colony_name', v_colony.name,
    'vaccination_centre', v_colony.vaccination_centre,
    'children_count', v_child_count,
    'waiting_ahead', v_waiting_ahead
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- Enable Row Level Security (RLS) on ALL tables
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.colonies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asha_workers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.colony_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vaccination_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.children ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registration_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- PROFILES: Own profile or Admin/Supervisor read; Super Admin full control
DROP POLICY IF EXISTS "profiles_select_self_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_self_or_admin" ON public.profiles
  FOR SELECT USING (id = auth.uid() OR public.get_my_role() IN ('super_admin', 'supervisor'));

DROP POLICY IF EXISTS "profiles_admin_all" ON public.profiles;
CREATE POLICY "profiles_admin_all" ON public.profiles
  FOR ALL USING (public.get_my_role() = 'super_admin');

-- COLONIES: Active colonies readable for QR lookup (only safe metadata via app), Admin full control
DROP POLICY IF EXISTS "colonies_public_read_active" ON public.colonies;
CREATE POLICY "colonies_public_read_active" ON public.colonies
  FOR SELECT USING (is_active = TRUE OR public.get_my_role() IN ('super_admin', 'supervisor'));

DROP POLICY IF EXISTS "colonies_admin_write" ON public.colonies;
CREATE POLICY "colonies_admin_write" ON public.colonies
  FOR ALL USING (public.get_my_role() = 'super_admin');

-- ASHA WORKERS & ASSIGNMENTS: Admin & Supervisor read; Worker sees own record
DROP POLICY IF EXISTS "workers_select_authorized" ON public.asha_workers;
CREATE POLICY "workers_select_authorized" ON public.asha_workers
  FOR SELECT USING (
    profile_id = auth.uid() OR public.get_my_role() IN ('super_admin', 'supervisor')
  );

DROP POLICY IF EXISTS "workers_admin_write" ON public.asha_workers;
CREATE POLICY "workers_admin_write" ON public.asha_workers
  FOR ALL USING (public.get_my_role() = 'super_admin');

DROP POLICY IF EXISTS "assignments_select_authorized" ON public.colony_assignments;
CREATE POLICY "assignments_select_authorized" ON public.colony_assignments
  FOR SELECT USING (
    public.get_my_role() IN ('super_admin', 'supervisor')
    OR EXISTS (SELECT 1 FROM public.asha_workers aw WHERE aw.id = worker_id AND aw.profile_id = auth.uid())
  );

DROP POLICY IF EXISTS "assignments_admin_write" ON public.colony_assignments;
CREATE POLICY "assignments_admin_write" ON public.colony_assignments
  FOR ALL USING (public.get_my_role() = 'super_admin');

-- QR CODES: Active QR codes verifiable by token; Admin full write
DROP POLICY IF EXISTS "qr_codes_select_active_or_staff" ON public.qr_codes;
CREATE POLICY "qr_codes_select_active_or_staff" ON public.qr_codes
  FOR SELECT USING (is_active = TRUE OR public.get_my_role() IN ('super_admin', 'supervisor', 'asha_worker'));

DROP POLICY IF EXISTS "qr_codes_admin_write" ON public.qr_codes;
CREATE POLICY "qr_codes_admin_write" ON public.qr_codes
  FOR ALL USING (public.get_my_role() = 'super_admin');

-- VACCINATION SESSIONS: Scoped to assigned colonies for ASHA workers
DROP POLICY IF EXISTS "sessions_select_staff" ON public.vaccination_sessions;
CREATE POLICY "sessions_select_staff" ON public.vaccination_sessions
  FOR SELECT USING (
    public.get_my_role() IN ('super_admin', 'supervisor')
    OR (public.get_my_role() = 'asha_worker' AND public.is_assigned_to_colony(colony_id))
  );

DROP POLICY IF EXISTS "sessions_close_by_worker_or_admin" ON public.vaccination_sessions;
CREATE POLICY "sessions_close_by_worker_or_admin" ON public.vaccination_sessions
  FOR UPDATE USING (
    public.get_my_role() = 'super_admin'
    OR (public.get_my_role() = 'asha_worker' AND public.is_assigned_to_colony(colony_id) AND status = 'open')
  );

-- PARENTS: NEVER publicly readable! Strictly scoped to assigned colony workers, supervisors, and admins
DROP POLICY IF EXISTS "parents_select_scoped" ON public.parents;
CREATE POLICY "parents_select_scoped" ON public.parents
  FOR SELECT USING (
    public.get_my_role() IN ('super_admin', 'supervisor')
    OR (public.get_my_role() = 'asha_worker' AND public.is_assigned_to_colony(colony_id))
  );

DROP POLICY IF EXISTS "parents_update_scoped" ON public.parents;
CREATE POLICY "parents_update_scoped" ON public.parents
  FOR UPDATE USING (
    public.get_my_role() = 'super_admin'
    OR (public.get_my_role() = 'asha_worker' AND public.is_assigned_to_colony(colony_id))
  );

-- DAILY TOKENS: Strictly no public SELECT (parents receive only their own token from RPC response)
DROP POLICY IF EXISTS "tokens_select_scoped" ON public.daily_tokens;
CREATE POLICY "tokens_select_scoped" ON public.daily_tokens
  FOR SELECT USING (
    public.get_my_role() IN ('super_admin', 'supervisor')
    OR (public.get_my_role() = 'asha_worker' AND public.is_assigned_to_colony(colony_id))
  );

DROP POLICY IF EXISTS "tokens_update_open_session_only" ON public.daily_tokens;
CREATE POLICY "tokens_update_open_session_only" ON public.daily_tokens
  FOR UPDATE USING (
    public.get_my_role() = 'super_admin'
    OR (
      public.get_my_role() = 'asha_worker'
      AND public.is_assigned_to_colony(colony_id)
      AND EXISTS (SELECT 1 FROM public.vaccination_sessions s WHERE s.id = session_id AND s.status = 'open')
    )
  );

-- CHILDREN: Strictly scoped via token's colony; zero public access
DROP POLICY IF EXISTS "children_select_scoped" ON public.children;
CREATE POLICY "children_select_scoped" ON public.children
  FOR SELECT USING (
    public.get_my_role() IN ('super_admin', 'supervisor')
    OR EXISTS (
      SELECT 1 FROM public.daily_tokens t
      WHERE t.id = token_id AND public.is_assigned_to_colony(t.colony_id)
    )
  );

DROP POLICY IF EXISTS "children_update_open_session_only" ON public.children;
CREATE POLICY "children_update_open_session_only" ON public.children
  FOR UPDATE USING (
    public.get_my_role() = 'super_admin'
    OR EXISTS (
      SELECT 1
      FROM public.daily_tokens t
      JOIN public.vaccination_sessions s ON s.id = t.session_id
      WHERE t.id = token_id
        AND s.status = 'open'
        AND public.is_assigned_to_colony(t.colony_id)
    )
  );

-- REGISTRATION STATUS & CONSENT RECORDS
DROP POLICY IF EXISTS "reg_status_select_scoped" ON public.registration_status;
CREATE POLICY "reg_status_select_scoped" ON public.registration_status
  FOR SELECT USING (
    public.get_my_role() IN ('super_admin', 'supervisor')
    OR EXISTS (
      SELECT 1 FROM public.daily_tokens t
      WHERE t.id = token_id AND public.is_assigned_to_colony(t.colony_id)
    )
  );

DROP POLICY IF EXISTS "reg_status_insert_staff" ON public.registration_status;
CREATE POLICY "reg_status_insert_staff" ON public.registration_status
  FOR INSERT WITH CHECK (
    public.get_my_role() IN ('super_admin', 'asha_worker')
  );

DROP POLICY IF EXISTS "consent_select_admin_only" ON public.consent_records;
CREATE POLICY "consent_select_admin_only" ON public.consent_records
  FOR SELECT USING (public.get_my_role() IN ('super_admin', 'supervisor'));

-- AUDIT LOGS: Append-only by staff; readable by Admin & Supervisor
DROP POLICY IF EXISTS "audit_select_admin_supervisor" ON public.audit_logs;
CREATE POLICY "audit_select_admin_supervisor" ON public.audit_logs
  FOR SELECT USING (public.get_my_role() IN ('super_admin', 'supervisor'));

DROP POLICY IF EXISTS "audit_insert_staff" ON public.audit_logs;
CREATE POLICY "audit_insert_staff" ON public.audit_logs
  FOR INSERT WITH CHECK (public.get_my_role() IN ('super_admin', 'supervisor', 'asha_worker'));

-- Grant execute permissions for parent registration RPC
GRANT EXECUTE ON FUNCTION public.register_family_and_issue_token TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_ist_date TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- Recent Update: Keep asha_workers synced automatically when Admin edits a profile name/mobile
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_profile_to_asha_worker()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.asha_workers
  SET full_name = NEW.full_name,
      mobile = COALESCE(NEW.mobile, mobile),
      is_active = NEW.is_active,
      updated_at = now()
  WHERE profile_id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_profile_to_asha_worker ON public.profiles;
CREATE TRIGGER trg_sync_profile_to_asha_worker
  AFTER UPDATE OF full_name, mobile, is_active ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_profile_to_asha_worker();

-- ----------------------------------------------------------------------------
-- Recent Update: Allow Super Admin to delete a colony (or archive it if tokens exist)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_or_archive_colony(p_colony_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_colony public.colonies;
  v_token_count INTEGER;
BEGIN
  IF NOT (
    public.get_my_role() = 'super_admin'
    OR current_setting('request.jwt.claim.role', true) = 'service_role'
  ) THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;

  SELECT * INTO v_colony FROM public.colonies WHERE id = p_colony_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'COLONY_NOT_FOUND';
  END IF;

  SELECT count(*) INTO v_token_count
  FROM public.daily_tokens
  WHERE colony_id = p_colony_id;

  IF v_token_count > 0 THEN
    -- Preserve historical vaccination registrations; deactivate colony & QR codes
    UPDATE public.colonies SET is_active = FALSE, updated_at = now() WHERE id = p_colony_id;
    UPDATE public.qr_codes SET is_active = FALSE, updated_at = now() WHERE colony_id = p_colony_id;
    DELETE FROM public.colony_assignments WHERE colony_id = p_colony_id;

    RETURN jsonb_build_object(
      'deleted', FALSE,
      'archived', TRUE,
      'colony_name', v_colony.name
    );
  END IF;

  -- No tokens recorded for this colony: remove empty auto-created sessions & delete colony
  ALTER TABLE public.vaccination_sessions DISABLE TRIGGER trg_no_delete_sessions;
  DELETE FROM public.vaccination_sessions WHERE colony_id = p_colony_id;
  ALTER TABLE public.vaccination_sessions ENABLE TRIGGER trg_no_delete_sessions;

  DELETE FROM public.colonies WHERE id = p_colony_id;

  RETURN jsonb_build_object(
    'deleted', TRUE,
    'archived', FALSE,
    'colony_name', v_colony.name
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_or_archive_colony TO authenticated;
