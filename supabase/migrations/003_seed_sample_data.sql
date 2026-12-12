-- ============================================================================
-- BalSeva – Digital Child Welfare Services
-- Migration 003: Initial Colonies & Active QR Codes Seed (Safe Idempotent Seed)
-- ============================================================================

INSERT INTO public.colonies (code, name, name_telugu, vaccination_centre, ward_number, district, daily_limit)
VALUES
  ('SHANTI-01', 'Shanti Nagar Colony', 'శాంతి నగర్ కాలనీ', 'PHC Shanti Nagar – Anganwadi Centre 1', 'Ward 12', 'Hyderabad', 100),
  ('GANDHI-02', 'Gandhi Puram Block B', 'గాంధీ పురం బ్లాక్ B', 'Sub-Centre Gandhi Puram – Room 2', 'Ward 18', 'Hyderabad', 100),
  ('LAKSHMI-03', 'Lakshmi Enclave', 'లక్ష్మీ ఎన్‌క్లేవ్', 'UPHC Lakshmi Enclave – Child Care Wing', 'Ward 24', 'Rangareddy', 100)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.qr_codes (colony_id, qr_token, label, is_active)
SELECT id, 'qr-' || lower(code), name || ' Primary Gate QR', TRUE
FROM public.colonies
ON CONFLICT (qr_token) DO NOTHING;

-- Note: After creating your Super Admin user in Supabase Auth Dashboard,
-- promote their profile to super_admin by running:
--
-- INSERT INTO public.profiles (id, full_name, email, role)
-- VALUES ('<YOUR-AUTH-USER-UUID>', 'District Super Admin', 'admin@example.com', 'super_admin')
-- ON CONFLICT (id) DO UPDATE SET role = 'super_admin';
