-- ============================================================
-- Migration 090: only HR writers read payroll (accounting loses the read access 080 gave it)
-- Safe to run again.
-- ============================================================

begin;

drop policy if exists payroll_entries_080_read on public.payroll_entries;
create policy payroll_entries_080_read on public.payroll_entries
  for select to authenticated
  using ((select public.can_write('hr')));

commit;

notify pgrst, 'reload schema';
