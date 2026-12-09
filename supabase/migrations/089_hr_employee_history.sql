-- ============================================================
-- Migration 089: Employee Salary, Position & Department History
-- ============================================================

begin;

CREATE TABLE IF NOT EXISTS public.employee_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  emp_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  change_type text NOT NULL DEFAULT 'update',
  old_department text,
  new_department text,
  old_position text,
  new_position text,
  old_salary numeric(14,2),
  new_salary numeric(14,2),
  old_status text,
  new_status text,
  effective_date date NOT NULL DEFAULT CURRENT_DATE,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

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
