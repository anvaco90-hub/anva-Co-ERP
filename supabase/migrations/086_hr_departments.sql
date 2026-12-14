-- ============================================================
-- Migration 086: HR Departments Registry (หมวดหมู่แผนกและรหัสแผนก)
-- ============================================================

begin;

INSERT INTO public.hr_departments (dept_code, dept_name) VALUES
  ('ENG', 'วิศวกรรมและโครงการ'),
  ('ACC', 'บัญชีและการเงิน'),
  ('PUR', 'จัดซื้อ'),
  ('STR', 'สโตร์และคลังสินค้า'),
  ('SAL', 'ขายและการตลาด'),
  ('HR',  'ทรัพยากรบุคคล'),
  ('ADM', 'ธุรการและบริหาร')
ON CONFLICT (dept_code) DO NOTHING;

ALTER TABLE public.hr_departments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hr_departments_auth_all" ON public.hr_departments;
DROP POLICY IF EXISTS "hr_departments_hr" ON public.hr_departments;
CREATE POLICY "hr_departments_hr" ON public.hr_departments
  FOR ALL TO authenticated
  USING ((select public.can_write('hr')))
  WITH CHECK ((select public.can_write('hr')));
REVOKE ALL ON public.hr_departments FROM anon;

commit;

notify pgrst, 'reload schema';

