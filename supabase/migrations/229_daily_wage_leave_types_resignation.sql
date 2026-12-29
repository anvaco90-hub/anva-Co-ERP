-- 229: daily-wage employees, ceremony leave (wedding / graduation), resignation requests.
-- Spec: docs/superpowers/specs/2026-12-28-hr-daily-wage-leave-resign-design.md
--
-- * employees.employment_type: 'monthly' (default, every existing row) or 'daily'. employees.salary is the rate:
--   baht per month for monthly staff, baht per day for daily staff, so the 191 history trigger keeps working.
-- * employees.ceremony_leave_quota: days a year for leave_type 'ceremony' (default 7).
-- * employees.resign_date: first day the person no longer works here.
-- * payroll_entries.work_days: days paid to a daily employee; null for everyone else.
-- * leave_requests with leave_type 'resign' (start_date = effective date, days = 0): one open or approved request per
--   employee per year. Approving it sets employees.resign_date in the same transaction.
--
-- Idempotent; changes no existing row. Run dev, then preview, then production (back up first).
-- Rollback:
--   drop trigger trg_apply_resignation on public.leave_requests; drop function public.apply_resignation();
--   drop index public.leave_requests_one_resign_per_year;
--   alter table public.employees drop column employment_type, drop column ceremony_leave_quota, drop column resign_date;
--   alter table public.payroll_entries drop column work_days;

begin;

alter table public.employees
  add column if not exists employment_type text not null default 'monthly',
  add column if not exists ceremony_leave_quota integer not null default 7,
  add column if not exists resign_date date;

alter table public.payroll_entries
  add column if not exists work_days numeric(5,1);

do $do$
begin
  if not exists (select 1 from pg_constraint where conname = 'employees_employment_type_check') then
    alter table public.employees
      add constraint employees_employment_type_check check (employment_type in ('monthly', 'daily'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'payroll_entries_work_days_check') then
    alter table public.payroll_entries
      add constraint payroll_entries_work_days_check check (work_days >= 0);
  end if;
end $do$;

create unique index if not exists leave_requests_one_resign_per_year
  on public.leave_requests (emp_id, (extract(year from start_date)))
  where leave_type = 'resign' and status in ('pending', 'manager_approved', 'approved');

create or replace function public.apply_resignation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- a future date only sets resign_date; the app treats the person as inactive from that day
  update employees
     set resign_date = new.start_date,
         status = case when new.start_date <= (now() at time zone 'Asia/Bangkok')::date then 'inactive' else status end
   where id = new.emp_id;
  if not found then
    raise exception 'ไม่พบพนักงานของคำขอลาออกนี้';
  end if;
  return new;
end;
$$;

revoke execute on function public.apply_resignation() from public, anon, authenticated;

drop trigger if exists trg_apply_resignation on public.leave_requests;
create trigger trg_apply_resignation
  after update of status on public.leave_requests
  for each row
  when (new.leave_type = 'resign' and new.status = 'approved' and old.status is distinct from 'approved')
  execute function public.apply_resignation();

commit;

notify pgrst, 'reload schema';
