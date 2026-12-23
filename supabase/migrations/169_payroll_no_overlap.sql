-- ============================================================================
-- Migration 169: the database refuses paying one employee twice for overlapping periods
--                (audit H2, 2026-12-22)
--
--  Why: the duplicate-pay check lived only in the browser (hrUtils.findDuplicatePayrollEmployees,
--  run before savePayrollRun's plain insert). payroll_entries had only non-unique indexes
--  (dev_schema.sql L7659-7671), so two HR users, or one user in two tabs, could post the same
--  period at the same time and both inserts succeeded.
--
--  Rule (same as the client check): for one emp_id, no two rows whose status is not 'cancelled'
--  may have overlapping [pay_period_start, pay_period_end] ranges (both ends inclusive).
--  Rows with emp_id null (employee deleted, FK ON DELETE SET NULL) are not checked.
--  Enforced by an exclusion constraint (needs btree_gist for `emp_id with =`), so concurrent
--  inserts are serialised by the index: the second one fails with SQLSTATE 23P01, and the whole
--  run insert (one statement in savePayrollRun) is rolled back.
--
--  Existing data: if overlapping active rows already exist the migration stops with the list and
--  changes nothing. Cancel the duplicate rows (status 'cancelled') first, then run again.
--
--  Rollback: alter table public.payroll_entries drop constraint payroll_entries_no_overlap;
--  Idempotent: skips when the constraint exists. Reload the PostgREST schema afterwards.
-- ============================================================================
begin;

create extension if not exists btree_gist with schema extensions;

do $do$
declare
  v_dups text;
begin
  if exists (select 1 from pg_constraint where conname = 'payroll_entries_no_overlap') then
    return;
  end if;

  select string_agg(format('%s (%s %s..%s / %s %s..%s)', coalesce(a.emp_name, a.emp_id::text),
                           a.run_code, a.pay_period_start, a.pay_period_end,
                           b.run_code, b.pay_period_start, b.pay_period_end), '; ')
    into v_dups
    from public.payroll_entries a
    join public.payroll_entries b
      on b.emp_id = a.emp_id and b.id > a.id
     and b.status <> 'cancelled' and a.status <> 'cancelled'
     and daterange(a.pay_period_start, a.pay_period_end, '[]') && daterange(b.pay_period_start, b.pay_period_end, '[]');
  if v_dups is not null then
    raise exception 'มีเงินเดือนจ่ายซ้ำงวดทับกันอยู่แล้ว ยกเลิกแถวที่ซ้ำก่อน แล้วรันใหม่: %', v_dups;
  end if;

  alter table public.payroll_entries
    add constraint payroll_entries_no_overlap
    exclude using gist (
      emp_id with =,
      daterange(pay_period_start, pay_period_end, '[]') with &&
    ) where (status <> 'cancelled' and emp_id is not null);
end $do$;

commit;

notify pgrst, 'reload schema';
