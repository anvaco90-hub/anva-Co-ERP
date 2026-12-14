-- Create internal_expense_categories table for shared OPEX categories across users

ALTER TABLE public.internal_expense_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS internal_expense_categories_role_policy ON public.internal_expense_categories;
CREATE POLICY internal_expense_categories_role_policy ON public.internal_expense_categories
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'accounting', 'management'))
  WITH CHECK (public.get_my_role() IN ('admin', 'accounting', 'management'));

GRANT ALL ON TABLE public.internal_expense_categories TO authenticated, service_role;

