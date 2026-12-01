-- Create internal_expense_categories table for shared OPEX categories across users
CREATE TABLE IF NOT EXISTS public.internal_expense_categories (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  label text NOT NULL UNIQUE,
  account_code text NOT NULL DEFAULT '5270-01',
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.internal_expense_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS internal_expense_categories_role_policy ON public.internal_expense_categories;
CREATE POLICY internal_expense_categories_role_policy ON public.internal_expense_categories
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'accounting', 'management'))
  WITH CHECK (public.get_my_role() IN ('admin', 'accounting', 'management'));

GRANT ALL ON TABLE public.internal_expense_categories TO authenticated, service_role;
