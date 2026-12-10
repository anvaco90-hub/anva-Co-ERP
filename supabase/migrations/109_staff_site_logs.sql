-- 109: staff site days for office-cost allocation (accounting module).
--   site_staff: people tracked for site work, with division (โยธา/โซล่าเซลล์/ออฟฟิศ).
--     Kept apart from HR employees: HR tables are closed to accounting by 080.
--   staff_site_logs: days per person per month per site (project_id null = office).
-- RLS: read for any signed-in role, write for can_write('accounting').
begin;

create table if not exists public.site_staff (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  division text not null default 'โยธา' check (division in ('โยธา', 'โซล่าเซลล์', 'ออฟฟิศ')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.staff_site_logs (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.site_staff(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  project_id uuid references public.projects(id) on delete set null,
  days numeric(5,1) not null check (days > 0 and days <= 31),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists ix_staff_site_logs_month on public.staff_site_logs (month);
create index if not exists ix_staff_site_logs_staff on public.staff_site_logs (staff_id);

do $$
declare t text;
begin
  foreach t in array array['site_staff', 'staff_site_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.get_my_role()) is not null)', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.can_write(%L))) with check ((select public.can_write(%L)))',
      t || '_write', t, 'accounting', 'accounting');
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

commit;
