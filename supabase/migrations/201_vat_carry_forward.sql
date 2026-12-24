-- 201: vat_carry_forwards keeps the input VAT credit brought forward into a month (PP.30), one row per tax month.
-- It was kept in each browser's localStorage, so another computer saw 0 and a different VAT payable.
-- New table only, no existing data is touched. Amounts typed before must be typed once more. Re-running is safe.
-- Run before deploying the page that reads it. Rollback: drop table public.vat_carry_forwards;
begin;

create table if not exists public.vat_carry_forwards (
  year integer not null,
  month integer not null check (month between 1 and 12),
  amount numeric(15,2) not null default 0 check (amount >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (year, month)
);

alter table public.vat_carry_forwards enable row level security;
revoke all on public.vat_carry_forwards from anon;
grant select, insert, update on public.vat_carry_forwards to authenticated;
grant all on public.vat_carry_forwards to service_role;

-- every department can open the tax report, so every department reads it; only accounting writes
drop policy if exists vat_carry_forwards_accounting on public.vat_carry_forwards; -- from the first draft of this file
drop policy if exists vat_carry_forwards_read on public.vat_carry_forwards;
create policy vat_carry_forwards_read on public.vat_carry_forwards for select to authenticated
  using ((select public.can_write('shared')));
drop policy if exists vat_carry_forwards_insert on public.vat_carry_forwards;
create policy vat_carry_forwards_insert on public.vat_carry_forwards for insert to authenticated
  with check ((select public.can_write('accounting')));
drop policy if exists vat_carry_forwards_update on public.vat_carry_forwards;
create policy vat_carry_forwards_update on public.vat_carry_forwards for update to authenticated
  using ((select public.can_write('accounting'))) with check ((select public.can_write('accounting')));

create or replace function public.stamp_vat_carry_forward() returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
revoke execute on function public.stamp_vat_carry_forward() from public, anon;
drop trigger if exists trg_stamp_vat_carry_forward on public.vat_carry_forwards;
create trigger trg_stamp_vat_carry_forward before insert or update on public.vat_carry_forwards
  for each row execute function public.stamp_vat_carry_forward();

commit;

notify pgrst, 'reload schema';
