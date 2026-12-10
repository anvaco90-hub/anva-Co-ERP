-- 106: fleet card (fuel) entry fields + vehicle list.
--   fleet_card_expenses (010/011) gains: division (โยธา/โซล่าเซลล์/ออฟฟิศ), site_name (free-typed site), paid_date.
--   slip_no (tax invoice no.) becomes optional: some slips arrive later. Unique stays.
--   fleet_vehicles: the plate list entries pick from.
-- RLS: fleet_card_expenses keeps its 010 policies; fleet_vehicles reads for any signed-in role, writes for can_write('accounting').
begin;

alter table public.fleet_card_expenses add column if not exists division text;
alter table public.fleet_card_expenses add column if not exists site_name text;
alter table public.fleet_card_expenses add column if not exists paid_date date;
alter table public.fleet_card_expenses alter column slip_no drop not null;
alter table public.fleet_card_expenses drop constraint if exists fleet_card_expenses_division_check;
alter table public.fleet_card_expenses add constraint fleet_card_expenses_division_check
  check (division is null or division in ('โยธา', 'โซล่าเซลล์', 'ออฟฟิศ'));
create index if not exists ix_fleet_card_expenses_date on public.fleet_card_expenses (transaction_date);

create table if not exists public.fleet_vehicles (
  id uuid primary key default gen_random_uuid(),
  plate text not null unique,
  note text,
  created_at timestamptz not null default now()
);
insert into public.fleet_vehicles (plate)
  select distinct trim(vehicle_plate) from public.fleet_card_expenses
  where coalesce(trim(vehicle_plate), '') <> ''
on conflict (plate) do nothing;

alter table public.fleet_vehicles enable row level security;
drop policy if exists fleet_vehicles_read on public.fleet_vehicles;
create policy fleet_vehicles_read on public.fleet_vehicles
  for select to authenticated using ((select public.get_my_role()) is not null);
drop policy if exists fleet_vehicles_write on public.fleet_vehicles;
create policy fleet_vehicles_write on public.fleet_vehicles
  for all to authenticated
  using ((select public.can_write('accounting'))) with check ((select public.can_write('accounting')));
grant select, insert, update, delete on public.fleet_vehicles to authenticated;

commit;
