-- ============================================================
-- Migration 089: Employee Salary, Position & Department History
-- ============================================================

begin;

CREATE INDEX IF NOT EXISTS idx_employee_history_emp_id
  ON public.employee_history(emp_id, created_at DESC);

ALTER TABLE public.employee_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "employee_history_auth_all" ON public.employee_history;
DROP POLICY IF EXISTS "employee_history_hr" ON public.employee_history;
CREATE POLICY "employee_history_hr" ON public.employee_history
  FOR ALL TO authenticated
  USING ((select public.can_write('hr')))
  WITH CHECK ((select public.can_write('hr')));
REVOKE ALL ON public.employee_history FROM anon;

commit;

notify pgrst, 'reload schema';

