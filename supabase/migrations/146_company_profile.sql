-- Company identity used on every printed document, entered in ตั้งค่าบัญชี > ข้อมูลบริษัท.
-- One row only (id = true). Needs 080 (get_my_role, can_write). Safe to run again.
begin;

create table if not exists public.company_profile (
  id boolean primary key default true check (id),
  name text not null default '',
  tax_id text not null default '' check (tax_id = '' or tax_id ~ '^\d{13}$'),
  branch_code text not null default '00000' check (branch_code ~ '^\d{5}$'),
  address text not null default '',
  postcode text not null default '',
  phone text not null default '',
  signer_name text not null default '',
  signature_key text,
  stamp_key text,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

insert into public.company_profile (id, name)
values (true, 'บริษัท แอนวา แอนด์ โค จำกัด')
on conflict (id) do nothing;

alter table public.company_profile enable row level security;
drop policy if exists company_profile_read on public.company_profile;
create policy company_profile_read on public.company_profile
  for select to authenticated using (public.get_my_role() is not null);
drop policy if exists company_profile_insert on public.company_profile;
create policy company_profile_insert on public.company_profile
  for insert to authenticated with check (public.can_write('accounting'));
drop policy if exists company_profile_update on public.company_profile;
create policy company_profile_update on public.company_profile
  for update to authenticated using (public.can_write('accounting')) with check (public.can_write('accounting'));

revoke all on public.company_profile from anon, authenticated;
grant select, insert, update on public.company_profile to authenticated;

commit;
