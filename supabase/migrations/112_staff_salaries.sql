-- Migration 112: monthly salary per site_staff person, for office salary allocation by site days.
--   staff_salaries: one amount per person per month.
-- RLS: salaries are sensitive, so read and write both need can_write('accounting').
begin;

alter table public.staff_salaries enable row level security;
drop policy if exists staff_salaries_all on public.staff_salaries;
create policy staff_salaries_all on public.staff_salaries for all to authenticated
  using ((select public.can_write('accounting'))) with check ((select public.can_write('accounting')));
grant select, insert, update, delete on public.staff_salaries to authenticated;

commit;

