-- ============================================================
-- Migration 071: HR Departments Registry (หมวดหมู่แผนกและรหัสแผนก)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.hr_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dept_code text UNIQUE NOT NULL,
  dept_name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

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
CREATE POLICY "hr_departments_auth_all" ON public.hr_departments
  FOR ALL USING (auth.role() = 'authenticated')
  WITH CHECK (auth.role() = 'authenticated');
