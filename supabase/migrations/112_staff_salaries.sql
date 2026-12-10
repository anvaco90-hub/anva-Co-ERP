-- Migration 112: monthly salary per site_staff person, for office salary allocation by site days.
--   staff_salaries: one amount per person per month.
-- RLS: salaries are sensitive, so read and write both need can_write('accounting').
begin;

create table if not exists public.staff_salaries (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.site_staff(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount numeric(15,2) not null check (amount >= 0),
  created_at timestamptz not null default now(),
  unique (staff_id, month)
);

alter table public.staff_salaries enable row level security;
drop policy if exists staff_salaries_all on public.staff_salaries;
create policy staff_salaries_all on public.staff_salaries for all to authenticated
  using ((select public.can_write('accounting'))) with check ((select public.can_write('accounting')));
grant select, insert, update, delete on public.staff_salaries to authenticated;

commit;
