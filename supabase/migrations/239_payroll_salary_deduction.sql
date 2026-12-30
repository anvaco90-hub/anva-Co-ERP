-- 239 (was 235 on branch fix-project-date): payroll_entries.salary_deduction, a baht amount HR or the manager takes off one person's pay.
--
-- * Comes off net_pay only: base_salary, gross_pay, social security and withholding tax do not change.
-- * Null for everyone without a deduction (the app sends the column only when there is one, as with work_days in 234).
-- * Access: the existing payroll_entries policies (227) cover the new column.
--
-- Idempotent; changes no existing row. Run dev, then preview, then production (back up first).
-- Rollback: alter table public.payroll_entries drop column salary_deduction;

begin;

alter table public.payroll_entries
  add column if not exists salary_deduction numeric(14,2);

do $do$
begin
  if not exists (select 1 from pg_constraint where conname = 'payroll_entries_salary_deduction_check') then
    alter table public.payroll_entries
      add constraint payroll_entries_salary_deduction_check check (salary_deduction >= 0);
  end if;
end $do$;

commit;

notify pgrst, 'reload schema';
