-- ============================================================
-- Migration 087: Allow deleting employees safely
-- Keep historical payroll_entries (which store emp_name & department)
-- by setting emp_id = NULL on employee deletion.
-- ============================================================

begin;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE constraint_schema = 'public'
      AND table_name = 'payroll_entries'
      AND constraint_name = 'payroll_entries_emp_id_fkey'
  ) THEN
    ALTER TABLE public.payroll_entries
      DROP CONSTRAINT payroll_entries_emp_id_fkey;
  END IF;

  ALTER TABLE public.payroll_entries
    ADD CONSTRAINT payroll_entries_emp_id_fkey
    FOREIGN KEY (emp_id) REFERENCES public.employees(id) ON DELETE SET NULL;
END $$;

commit;

notify pgrst, 'reload schema';
