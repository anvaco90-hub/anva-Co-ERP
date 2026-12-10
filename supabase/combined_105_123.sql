-- Combined migrations 105-123, for one paste into the SQL Editor of uvtwigedoqnjevamcvre.
-- One transaction: any error rolls back everything. Each file's own begin/commit is removed.
-- Not a migration itself (kept outside migrations/). Run once; steps are idempotent (if not exists / or replace).
-- Does NOT include 102-104 of this branch (cancel_po_with_reversal, goods_receipts_accounting_status, cancelled_po_reset_received_qty): already applied.
-- 121-123 were 102-104 of branch fix-project-date; renamed to avoid the number clash.
begin;

-- ===== prerequisite from 080_module_permissions.sql: only can_write() / module_write_roles() =====
-- (080's policy rewrite is NOT included; this database lacked can_write, which 102-120 call)
create or replace function public.module_write_roles(p_module text)
returns text[] language plpgsql immutable as $$
declare v_roles text[];
begin
  v_roles := case p_module
    when 'projects'     then array['management']
    when 'quotations'   then array['management','accounting','purchasing','store']
    when 'sales_docs'   then array['management','accounting']
    when 'purchasing'   then array['management','accounting','purchasing','store']
    when 'stock_issue'  then array['purchasing','store']
    when 'stock_master' then array['store']
    when 'expenses'     then array['management','accounting','purchasing']
    when 'accounting'   then array['management','accounting']
    when 'hr'           then array['management']
    when 'shared'       then array['management','accounting','purchasing','store']
  end;
  if v_roles is null then
    raise exception 'unknown permission module: %', p_module;
  end if;
  return v_roles;
end $$;

create or replace function public.can_write(p_module text)
returns boolean language plpgsql stable set search_path = public as $$
declare
  v_roles text[] := public.module_write_roles(p_module);
  v_role text;
begin
  if coalesce(auth.role(), '') = 'service_role' then
    return true;
  end if;
  v_role := coalesce(public.get_my_role(), '');
  return v_role = 'admin' or v_role = any (v_roles);
end $$;

revoke all on function public.module_write_roles(text), public.can_write(text) from public, anon;
grant execute on function public.module_write_roles(text), public.can_write(text) to authenticated, service_role;


-- ===== 105_daily_labor.sql =====
-- 105: daily / temporary labor sheets.
--   daily_labor_sheets: one pay round (title, period, lead worker who receives the combined transfer).
--   daily_labor_lines: worker x site x date range x daily rate. A worker moving sites gets one line per site.
-- A plan/record only: no journal here. Paying it still goes through expenses / payment preparation.
-- RLS follows 080: read for any signed-in role, write for can_write('expenses').

create table if not exists public.daily_labor_sheets (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  lead_name text,
  lead_bank_name text,
  lead_bank_account_no text,
  notes text,
  status text not null default 'ร่าง' check (status in ('ร่าง', 'จ่ายแล้ว', 'ยกเลิก')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.daily_labor_lines (
  id uuid primary key default gen_random_uuid(),
  sheet_id uuid not null references public.daily_labor_sheets(id) on delete cascade,
  seq int not null,
  worker_name text not null,
  project_id uuid references public.projects(id) on delete set null,
  start_date date not null,
  end_date date not null,
  days numeric(6,2),                -- null = whole range; typed when days off are excluded
  daily_rate numeric(15,2) not null check (daily_rate > 0),
  amount numeric(15,2) not null,
  pay_via_lead boolean not null default false,
  note text,
  check (end_date >= start_date)
);
create index if not exists ix_daily_labor_lines_sheet on public.daily_labor_lines (sheet_id);
create index if not exists ix_daily_labor_lines_project on public.daily_labor_lines (project_id);

do $$
declare t text;
begin
  foreach t in array array['daily_labor_sheets', 'daily_labor_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.get_my_role()) is not null)', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.can_write(%L))) with check ((select public.can_write(%L)))',
      t || '_write', t, 'expenses', 'expenses');
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;


-- ===== 106_fleet_card_fields.sql =====
-- 106: fleet card (fuel) entry fields + vehicle list.
--   fleet_card_expenses (010/011) gains: division (โยธา/โซล่าเซลล์/ออฟฟิศ), site_name (free-typed site), paid_date.
--   slip_no (tax invoice no.) becomes optional: some slips arrive later. Unique stays.
--   fleet_vehicles: the plate list entries pick from.
-- RLS: fleet_card_expenses keeps its 010 policies; fleet_vehicles reads for any signed-in role, writes for can_write('accounting').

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


-- ===== 107_retention_payments.sql =====
-- 107: contractor retention (ค่าประกันงาน) on the existing retention_guarantees (010/011).
--   Adds work detail, VAT 7% / WHT 3% switches with stored amounts, bank account, notes.
--   retention_payments: any number of payments; kind 'work' pays the work part, 'retention' releases the held amount.
--   release_date = the date the retention falls due (reminded 30 days ahead in the app).
-- RLS: retention_guarantees keeps its 010 policies; retention_payments reads for any signed-in role, writes for can_write('accounting').

alter table public.retention_guarantees add column if not exists work_detail text;
alter table public.retention_guarantees add column if not exists vat_enabled boolean not null default false;
alter table public.retention_guarantees add column if not exists wht_enabled boolean not null default true;
alter table public.retention_guarantees add column if not exists vat_amount numeric(15,2) not null default 0;
alter table public.retention_guarantees add column if not exists wht_amount numeric(15,2) not null default 0;
alter table public.retention_guarantees add column if not exists total_amount numeric(15,2) not null default 0;
alter table public.retention_guarantees add column if not exists bank_name text;
alter table public.retention_guarantees add column if not exists bank_account_no text;
alter table public.retention_guarantees add column if not exists notes text;

create table if not exists public.retention_payments (
  id uuid primary key default gen_random_uuid(),
  retention_id uuid not null references public.retention_guarantees(id) on delete cascade,
  kind text not null default 'work' check (kind in ('work', 'retention')),
  pay_date date not null,
  amount numeric(15,2) not null check (amount > 0),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists ix_retention_payments_retention on public.retention_payments (retention_id);

alter table public.retention_payments enable row level security;
drop policy if exists retention_payments_read on public.retention_payments;
create policy retention_payments_read on public.retention_payments
  for select to authenticated using ((select public.get_my_role()) is not null);
drop policy if exists retention_payments_write on public.retention_payments;
create policy retention_payments_write on public.retention_payments
  for all to authenticated
  using ((select public.can_write('accounting'))) with check ((select public.can_write('accounting')));
grant select, insert, update, delete on public.retention_payments to authenticated;


-- ===== 108_po_tax_filing.sql =====
-- 108: input-VAT filing month on purchase orders.
--   purchase_orders.tax_filing_month ('YYYY-MM'), tax_filed_at, tax_filed_by.
--   set_po_tax_filing(ids, month): accounting/management mark (month) or unmark (null) POs.
--   Only the three filing columns change; PO status and amounts are untouched.

alter table public.purchase_orders add column if not exists tax_filing_month text;
alter table public.purchase_orders add column if not exists tax_filed_at timestamptz;
alter table public.purchase_orders add column if not exists tax_filed_by uuid;
alter table public.purchase_orders drop constraint if exists purchase_orders_tax_filing_month_check;
alter table public.purchase_orders add constraint purchase_orders_tax_filing_month_check
  check (tax_filing_month is null or tax_filing_month ~ '^\d{4}-(0[1-9]|1[0-2])$');
create index if not exists ix_purchase_orders_tax_filing_month on public.purchase_orders (tax_filing_month);

create or replace function public.set_po_tax_filing(p_ids uuid[], p_month text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare v_n int;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์บันทึกการยื่นภาษี' using errcode = '42501';
  end if;
  if p_month is not null and p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'เดือนที่ยื่นภาษีไม่ถูกต้อง: %', p_month;
  end if;
  update public.purchase_orders
     set tax_filing_month = p_month,
         tax_filed_at = case when p_month is null then null else now() end,
         tax_filed_by = case when p_month is null then null else auth.uid() end
   where id = any(p_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function public.set_po_tax_filing(uuid[], text) from public;
grant execute on function public.set_po_tax_filing(uuid[], text) to authenticated;


-- ===== 109_staff_site_logs.sql =====
-- 109: staff site days for office-cost allocation (accounting module).
--   site_staff: people tracked for site work, with division (โยธา/โซล่าเซลล์/ออฟฟิศ).
--     Kept apart from HR employees: HR tables are closed to accounting by 080.
--   staff_site_logs: days per person per month per site (project_id null = office).
-- RLS: read for any signed-in role, write for can_write('accounting').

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


-- ===== 110_project_contract_extension.sql =====
-- 110: contract extension end date on projects (job cost sheet).
--   projects writes are management-only (080); accounting sets only this field through set_project_extension.

alter table public.projects add column if not exists contract_extension_end date;

create or replace function public.set_project_extension(p_id uuid, p_date date)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (public.can_write('accounting') or public.can_write('projects')) then
    raise exception 'ไม่มีสิทธิ์แก้วันต่อสัญญา' using errcode = '42501';
  end if;
  update public.projects set contract_extension_end = p_date where id = p_id;
  if not found then
    raise exception 'ไม่พบโครงการ';
  end if;
end $$;

revoke all on function public.set_project_extension(uuid, date) from public;
grant execute on function public.set_project_extension(uuid, date) to authenticated;


-- ===== 111_delivery_notes.sql =====
-- 111: sales delivery notes (ใบส่งสินค้า), partial deliveries against a quotation.
--   items jsonb: [{ quotation_item_id, item_name, description, unit, quantity }]
--   dn_no: DN-YYMM-#### from a sequence (gaps possible on rollback; never reused).
--   No stock or journal effect: stock leaves through store issues as today.
-- RLS: read for any signed-in role, write for can_write('sales_docs').

create sequence if not exists public.delivery_note_seq;

create table if not exists public.delivery_notes (
  id uuid primary key default gen_random_uuid(),
  dn_no text not null unique default ('DN-' || to_char(now(), 'YYMM') || '-' || lpad(nextval('public.delivery_note_seq')::text, 4, '0')),
  quotation_id uuid not null references public.quotations(id) on delete restrict,
  project_id uuid references public.projects(id) on delete set null,
  delivery_date date not null default current_date,
  customer_name text,
  delivery_address text,
  receiver_name text,
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  notes text,
  status text not null default 'ออกแล้ว' check (status in ('ออกแล้ว', 'ยกเลิก')),
  cancel_reason text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists ix_delivery_notes_quotation on public.delivery_notes (quotation_id);

alter table public.delivery_notes enable row level security;
drop policy if exists delivery_notes_read on public.delivery_notes;
create policy delivery_notes_read on public.delivery_notes
  for select to authenticated using ((select public.get_my_role()) is not null);
drop policy if exists delivery_notes_write on public.delivery_notes;
create policy delivery_notes_write on public.delivery_notes
  for all to authenticated
  using ((select public.can_write('sales_docs'))) with check ((select public.can_write('sales_docs')));
grant select, insert, update on public.delivery_notes to authenticated;
grant usage on sequence public.delivery_note_seq to authenticated;


-- ===== 112_staff_salaries.sql =====
-- Migration 112: monthly salary per site_staff person, for office salary allocation by site days.
--   staff_salaries: one amount per person per month.
-- RLS: salaries are sensitive, so read and write both need can_write('accounting').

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


-- ===== 113_module_journal_entries.sql =====
-- Migration 113: post journal entries for the new accounting modules
-- (daily labor, fleet card, office cost and salary allocation).
--   journal_entries.source_key: '<MODULE>:<doc or month>:<project|none>' marks a JV made by a module.
--   post_module_jvs(prefix, entries): atomically replaces every JV whose source_key starts with prefix.
--     entries = [{ key, date, project_id, description, lines: [{ code, debit, credit, desc }] }]
--     Each entry must balance and every code must exist in chart_of_accounts, or nothing is written.
--   unpost_module_jvs(prefix): deletes those JVs (lines cascade).
--   Seeds 5150-01 (office cost allocated to projects) if missing.
-- Both functions need can_write('accounting').

alter table public.journal_entries add column if not exists source_key text;
create unique index if not exists ux_journal_entries_source_key on public.journal_entries (source_key) where source_key is not null;

insert into public.chart_of_accounts (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values ('5150-01', 'ค่าใช้จ่ายออฟฟิศปันส่วนเข้าโครงการ', 'Office Overhead Allocated to Projects', 'Expense', true, true)
on conflict (account_code) do nothing;

create or replace function public.unpost_module_jvs(p_prefix text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare v_n int;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if coalesce(p_prefix, '') !~ '^[A-Z_]+:.+' then
    raise exception 'source prefix ไม่ถูกต้อง: %', p_prefix;
  end if;
  delete from public.journal_entries where source_key like p_prefix || '%';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.post_module_jvs(p_prefix text, p_entries jsonb)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  e jsonb;
  l jsonb;
  v_jv uuid;
  v_acc uuid;
  v_dr numeric;
  v_cr numeric;
  v_n int := 0;
begin
  perform public.unpost_module_jvs(p_prefix); -- also checks permission and prefix
  for e in select * from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) loop
    if left(e->>'key', length(p_prefix)) <> p_prefix then
      raise exception 'key % ไม่ขึ้นต้นด้วย %', e->>'key', p_prefix;
    end if;
    select coalesce(sum(round((x->>'debit')::numeric, 2)), 0), coalesce(sum(round((x->>'credit')::numeric, 2)), 0)
      into v_dr, v_cr from jsonb_array_elements(e->'lines') x;
    if v_dr <= 0 or v_dr <> v_cr then
      raise exception 'สมุดรายวัน % ไม่สมดุล (เดบิต % / เครดิต %)', e->>'key', v_dr, v_cr;
    end if;

    insert into public.journal_entries (entry_no, entry_date, reference_type, project_id, description, accounting_status, source_key)
    values (generate_journal_entry_no((e->>'date')::date, 'JV'), (e->>'date')::date, 'MANUAL',
            nullif(e->>'project_id', '')::uuid, e->>'description', 'อนุมัติแล้ว', e->>'key')
    returning id into v_jv;

    for l in select * from jsonb_array_elements(e->'lines') loop
      select id into v_acc from public.chart_of_accounts where account_code = l->>'code';
      if v_acc is null then
        raise exception 'ไม่พบผังบัญชี %', l->>'code';
      end if;
      insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
      values (v_jv, v_acc, round(coalesce((l->>'debit')::numeric, 0), 2), round(coalesce((l->>'credit')::numeric, 0), 2), l->>'desc');
    end loop;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function public.post_module_jvs(text, jsonb), public.unpost_module_jvs(text) from public, anon;
grant execute on function public.post_module_jvs(text, jsonb), public.unpost_module_jvs(text) to authenticated;


-- ===== 114_module_jv_tax_records.sql =====
-- Migration 114: module JVs (113) also write tax_records, so their VAT/WHT reach the tax reports.
--   tax_records.party_name: name shown when there is no contact (e.g. a contractor typed by name).
--   post_module_jvs: each entry may carry tax: [{ tax_type, base, vat, wht_rate, wht, doc_no, party_name }],
--     inserted with the entry's date/project and linked to its JV.
--   unpost_module_jvs: refuses when a linked tax record is already filed ('ยื่นภาษีแล้ว'),
--     else deletes the linked tax records with the JVs.
-- Needs 113 applied first.

alter table public.tax_records add column if not exists party_name text;

create or replace function public.unpost_module_jvs(p_prefix text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare v_n int;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if coalesce(p_prefix, '') !~ '^[A-Z_]+:.+' then
    raise exception 'source prefix ไม่ถูกต้อง: %', p_prefix;
  end if;
  if exists (
    select 1 from public.tax_records t join public.journal_entries j on j.id = t.journal_entry_id
     where j.source_key like p_prefix || '%' and t.status = 'ยื่นภาษีแล้ว'
  ) then
    raise exception 'มีรายการภาษีที่ยื่นแล้ว ยกเลิกหรือลงบัญชีใหม่ไม่ได้';
  end if;
  delete from public.tax_records t using public.journal_entries j
   where j.id = t.journal_entry_id and j.source_key like p_prefix || '%';
  delete from public.journal_entries where source_key like p_prefix || '%';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.post_module_jvs(p_prefix text, p_entries jsonb)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  e jsonb;
  l jsonb;
  t jsonb;
  v_jv uuid;
  v_acc uuid;
  v_dr numeric;
  v_cr numeric;
  v_date date;
  v_n int := 0;
begin
  perform public.unpost_module_jvs(p_prefix); -- also checks permission, prefix and filed tax
  for e in select * from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) loop
    if left(e->>'key', length(p_prefix)) <> p_prefix then
      raise exception 'key % ไม่ขึ้นต้นด้วย %', e->>'key', p_prefix;
    end if;
    select coalesce(sum(round((x->>'debit')::numeric, 2)), 0), coalesce(sum(round((x->>'credit')::numeric, 2)), 0)
      into v_dr, v_cr from jsonb_array_elements(e->'lines') x;
    if v_dr <= 0 or v_dr <> v_cr then
      raise exception 'สมุดรายวัน % ไม่สมดุล (เดบิต % / เครดิต %)', e->>'key', v_dr, v_cr;
    end if;
    v_date := (e->>'date')::date;

    insert into public.journal_entries (entry_no, entry_date, reference_type, project_id, description, accounting_status, source_key)
    values (generate_journal_entry_no(v_date, 'JV'), v_date, 'MANUAL',
            nullif(e->>'project_id', '')::uuid, e->>'description', 'อนุมัติแล้ว', e->>'key')
    returning id into v_jv;

    for l in select * from jsonb_array_elements(e->'lines') loop
      select id into v_acc from public.chart_of_accounts where account_code = l->>'code';
      if v_acc is null then
        raise exception 'ไม่พบผังบัญชี %', l->>'code';
      end if;
      insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
      values (v_jv, v_acc, round(coalesce((l->>'debit')::numeric, 0), 2), round(coalesce((l->>'credit')::numeric, 0), 2), l->>'desc');
    end loop;

    for t in select * from jsonb_array_elements(coalesce(e->'tax', '[]'::jsonb)) loop
      if t->>'tax_type' not in ('INPUT_VAT', 'WHT_3', 'WHT_53') then
        raise exception 'tax_type ไม่ถูกต้อง: %', t->>'tax_type';
      end if;
      insert into public.tax_records (
        tax_type, tax_month, tax_year, document_date, document_no, project_id, party_name,
        base_amount, vat_amount, wht_rate, wht_amount, status, journal_entry_id
      ) values (
        t->>'tax_type', extract(month from v_date)::int, extract(year from v_date)::int, v_date, t->>'doc_no',
        nullif(e->>'project_id', '')::uuid, t->>'party_name',
        round(coalesce((t->>'base')::numeric, 0), 2), round(coalesce((t->>'vat')::numeric, 0), 2),
        coalesce((t->>'wht_rate')::numeric, 0), round(coalesce((t->>'wht')::numeric, 0), 2), 'รอยื่นภาษี', v_jv
      );
    end loop;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function public.post_module_jvs(text, jsonb), public.unpost_module_jvs(text) from public, anon;
grant execute on function public.post_module_jvs(text, jsonb), public.unpost_module_jvs(text) to authenticated;


-- ===== 115_fleet_card_vat.sql =====
-- Migration 115: fleet card input VAT.
--   fleet_card_expenses.vat_claim: the amount includes 7% VAT on a full tax invoice that may be claimed
--   (not for passenger cars). Posting the month (113/114) then splits VAT to 1150-01 and writes INPUT_VAT tax_records.
alter table public.fleet_card_expenses add column if not exists vat_claim boolean not null default false;

-- ===== 116_retention_wht_form.sql =====
-- Migration 116: WHT form per contractor retention: 'WHT_3' (ภ.ง.ด.3, person) or 'WHT_53' (ภ.ง.ด.53, company).
--   null = old rows: the app guesses from the contractor name.
alter table public.retention_guarantees add column if not exists wht_form text;
alter table public.retention_guarantees drop constraint if exists retention_guarantees_wht_form_check;
alter table public.retention_guarantees add constraint retention_guarantees_wht_form_check
  check (wht_form is null or wht_form in ('WHT_3', 'WHT_53'));

-- ===== 117_daily_labor_wht.sql =====
-- Migration 117: withholding tax on daily labor sheets.
--   daily_labor_sheets.wht_rate: 0 / 1 / 3 % withheld from each worker (ภ.ง.ด.3, persons).
--   Posting the sheet (113/114) credits WHT to 2120-01 and writes one WHT_3 tax record per worker.
alter table public.daily_labor_sheets add column if not exists wht_rate numeric(5,2) not null default 0;
alter table public.daily_labor_sheets drop constraint if exists daily_labor_sheets_wht_rate_check;
alter table public.daily_labor_sheets add constraint daily_labor_sheets_wht_rate_check check (wht_rate in (0, 1, 3));

-- ===== 118_daily_labor_paid_date.sql =====
-- Migration 118: pay date on daily labor sheets; posting (113/114) dates the JV and WHT records on it.
alter table public.daily_labor_sheets add column if not exists paid_date date;

-- ===== 119_expense_contractor_trade.sql =====
-- Migration 119: contractor type on credit expenses paid to a contractor (pay_reminder = 'contractor').
--   expenses.contractor_trade: 'โยธา' (civil) or 'โซล่าเซลล์' (solar).
alter table public.expenses add column if not exists contractor_trade text;
alter table public.expenses drop constraint if exists expenses_contractor_trade_check;
alter table public.expenses add constraint expenses_contractor_trade_check
  check (contractor_trade is null or contractor_trade in ('โยธา', 'โซล่าเซลล์'));

-- ===== 120_expense_payee_bank_billing_date.sql =====
-- Migration 120: on credit expenses, the payee's bank account and the billing (ใบวางบิล / ใบแจ้งหนี้) date.
alter table public.expenses add column if not exists payee_bank_name text;
alter table public.expenses add column if not exists payee_bank_account_no text;
alter table public.expenses add column if not exists billing_date date;

-- ===== 121_wht_filed_lock.sql =====
-- ============================================================================
-- Migration 121 (was 102): WHT filed date + lock (ภาษีหัก ณ ที่จ่ายที่ยื่นแล้ว)
--  - tax_records.filed_at / filed_by: stamped by trigger when status -> 'ยื่นภาษีแล้ว'
--  - filed WHT rows are locked: no edits, no cancel, no delete.
--    Unlock = set status back to 'รอยื่นภาษี' (clears filed_at); other columns must stay unchanged.
--  - Same rule as 078 (void pay-prep refuses filed WHT), now enforced for every writer.
-- Idempotent. Apply as one transaction; reload the PostgREST schema afterwards.
-- ============================================================================

alter table public.tax_records
  add column if not exists filed_at timestamptz,
  add column if not exists filed_by uuid;

-- backfill: rows already filed get their last update time (best known filing time)
update public.tax_records
set filed_at = coalesce(updated_at, created_at, now())
where tax_type like 'WHT%' and status = 'ยื่นภาษีแล้ว' and filed_at is null;

create index if not exists idx_tax_records_wht_filed_at
  on public.tax_records (filed_at) where tax_type like 'WHT%';

create or replace function public.tax_records_wht_filed_guard()
returns trigger
language plpgsql
as $$
declare
  -- columns that may change on a filed row; everything else is locked
  v_free text[] := array['status', 'filed_at', 'filed_by', 'updated_at', 'include_e_signature'];
begin
  if tg_op = 'DELETE' then
    if old.tax_type like 'WHT%' and old.status = 'ยื่นภาษีแล้ว' then
      raise exception 'ภาษีหัก ณ ที่จ่าย % ยื่นแล้ว ลบไม่ได้ (รีเซ็ตเป็น "รอยื่นภาษี" ก่อน)', old.document_no;
    end if;
    return old;
  end if;

  if new.tax_type not like 'WHT%' and old.tax_type not like 'WHT%' then
    return new;
  end if;

  if old.status = 'ยื่นภาษีแล้ว' then
    if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
      raise exception 'ภาษีหัก ณ ที่จ่าย % ยื่นแล้ว แก้ไขไม่ได้ (รีเซ็ตเป็น "รอยื่นภาษี" ก่อน)', old.document_no;
    end if;
    if new.status = 'ยื่นภาษีแล้ว' then
      new.filed_at := coalesce(new.filed_at, old.filed_at, now());
    elsif new.status = 'รอยื่นภาษี' then
      new.filed_at := null;
      new.filed_by := null;
    else
      raise exception 'ภาษีหัก ณ ที่จ่าย % ยื่นแล้ว เปลี่ยนเป็น "%" ไม่ได้ (รีเซ็ตเป็น "รอยื่นภาษี" ก่อน)', old.document_no, new.status;
    end if;
  elsif new.status = 'ยื่นภาษีแล้ว' then
    new.filed_at := coalesce(new.filed_at, now());
    new.filed_by := coalesce(new.filed_by, auth.uid());
  else
    new.filed_at := null;
    new.filed_by := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_tax_records_wht_filed_guard on public.tax_records;
create trigger trg_tax_records_wht_filed_guard
  before update or delete on public.tax_records
  for each row execute function public.tax_records_wht_filed_guard();

-- rows inserted already filed (e.g. imports) also get a filing time
create or replace function public.tax_records_wht_filed_stamp()
returns trigger
language plpgsql
as $$
begin
  if new.tax_type like 'WHT%' and new.status = 'ยื่นภาษีแล้ว' then
    new.filed_at := coalesce(new.filed_at, now());
    new.filed_by := coalesce(new.filed_by, auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists trg_tax_records_wht_filed_stamp on public.tax_records;
create trigger trg_tax_records_wht_filed_stamp
  before insert on public.tax_records
  for each row execute function public.tax_records_wht_filed_stamp();


-- ===== 122_bl_partial_receipts.sql =====
-- ==============================================================================
-- 122 (was 103): BL paid in full or in parts (ใบวางบิลจ่ายเต็มหรือแบ่งจ่าย)
--  - drop ux_inv_active_billing: a BL may now have several active receipts (INV)
--  - create_tax_receipt(+ p_amount): amount incl. VAT for this receipt (null = whole remaining).
--    VAT split pro rata; the receipt that settles the BL takes the exact remainder.
--    BL stays 'รอเก็บเงิน' until fully paid; paid_amount/remaining_amount track the receipts.
--  - cancel_sales_document: cascades over every active receipt of a BL; cancelling one receipt
--    recomputes paid/remaining from the receipts still active.
-- Bodies copied from 060 (create_tax_receipt) and 054 (cancel_sales_document); only the marked parts change.
-- Apply as one transaction; reload the PostgREST schema afterwards.
-- ==============================================================================

drop index if exists public.ux_inv_active_billing;
create index if not exists idx_tax_receipts_billing_active
  on public.tax_receipts (billing_id) where status <> 'ยกเลิก';

-- old 7-arg signature would make PostgREST calls ambiguous next to the 8-arg one
drop function if exists public.create_tax_receipt(uuid, date, date, text, numeric, jsonb, text);

create or replace function public.create_tax_receipt(
  p_billing_id uuid,
  p_issue_date date,
  p_received_date date,
  p_receive_account_code text,
  p_wht_rate numeric,
  p_slip_keys jsonb,
  p_notes text,
  p_amount numeric default null
) returns public.tax_receipts
language plpgsql security definer set search_path = public as $$
declare
  v_bl sales_invoices%rowtype;
  v_inv tax_receipts%rowtype;
  v_jv_id uuid;
  v_recv_id uuid;
  v_ar_id uuid;
  v_wht_id uuid;
  v_sub numeric(15,2);
  v_vat numeric(15,2);
  v_total numeric(15,2);
  v_wht_rate numeric := coalesce(p_wht_rate, 0);
  v_wht numeric(15,2);
  v_net numeric(15,2);
  v_contact uuid;
  v_vat_inv boolean;
  v_paid numeric(15,2);
  v_paid_sub numeric(15,2);
  v_left numeric(15,2);
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ออกใบเสร็จ';
  end if;
  if p_slip_keys is null or jsonb_typeof(p_slip_keys) <> 'array' or jsonb_array_length(p_slip_keys) = 0 then
    raise exception 'ต้องแนบสลิปอย่างน้อย 1 ไฟล์';
  end if;
  if p_issue_date is null or p_received_date is null then
    raise exception 'กรุณาระบุวันที่ออกเอกสารและวันที่รับเงิน';
  end if;
  if v_wht_rate < 0 or v_wht_rate > 100 then
    raise exception 'อัตราหัก ณ ที่จ่ายไม่ถูกต้อง';
  end if;
  if p_receive_account_code is null
     or not (p_receive_account_code like '1110-%' or p_receive_account_code like '1120-%') then
    raise exception 'บัญชีรับเงินไม่ถูกต้อง';
  end if;

  select * into v_bl from sales_invoices where id = p_billing_id for update;
  if not found then
    raise exception 'ไม่พบใบวางบิล';
  end if;
  if v_bl.status = 'ยกเลิก' then
    raise exception 'BL ถูกยกเลิกแล้ว';
  end if;
  -- AR must have been posted by the BL
  if v_bl.status <> 'รอเก็บเงิน' then
    raise exception 'BL ต้องอยู่สถานะรอเก็บเงิน';
  end if;
  -- 103: a BL may be paid in several receipts; paid so far = its active receipts
  select coalesce(sum(total_amount), 0), coalesce(sum(subtotal), 0) into v_paid, v_paid_sub
  from tax_receipts where billing_id = p_billing_id and status <> 'ยกเลิก';
  -- paid_amount above the receipts = settled by the old receipt flow, whose journal we cannot see
  if coalesce(v_bl.paid_amount, 0) > v_paid + 0.005 then
    raise exception 'BL นี้มีการรับชำระแบบเดิมแล้ว ออกใบเสร็จไม่ได้';
  end if;
  -- a legacy CN (keyed on the BL) already credited AR: crediting it again would double count
  if exists (select 1 from credit_notes where invoice_id = v_bl.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก')
     or abs(coalesce(v_bl.remaining_amount, v_bl.total_amount) - (v_bl.total_amount - v_paid)) > 0.005 then
    raise exception 'BL นี้มีใบลดหนี้แล้ว ออกใบเสร็จไม่ได้';
  end if;
  v_left := round(coalesce(v_bl.total_amount, 0) - v_paid, 2);
  if v_left <= 0 then
    raise exception 'BL นี้รับชำระครบแล้ว';
  end if;
  if p_amount is not null and (p_amount <= 0 or round(p_amount, 2) > v_left) then
    raise exception 'ยอดรับชำระต้องมากกว่า 0 และไม่เกินยอดคงเหลือ % บาท', v_left;
  end if;

  v_recv_id := sales_billing_account_id(p_receive_account_code);
  v_ar_id := acct_role('ar_trade');
  v_wht_id := acct_role('wht_receivable');

  -- same as computeReceiptAmounts (src/lib/salesDocuments.js): VAT pro rata, last receipt takes the remainder
  v_total := round(coalesce(p_amount, v_left), 2);
  if v_total >= v_left then
    v_sub := round(coalesce(v_bl.subtotal, 0), 2) - v_paid_sub;
  else
    v_sub := round(coalesce(v_bl.subtotal, 0) * v_total / v_bl.total_amount, 2);
  end if;
  v_vat := v_total - v_sub;
  v_wht := round(v_sub * v_wht_rate / 100, 2);
  v_net := v_total - v_wht;
  v_contact := coalesce(v_bl.contact_id, v_bl.customer_id);
  v_vat_inv := coalesce(v_bl.vat_point = 'inv', false) and not coalesce(v_bl.is_legacy, false);

  insert into tax_receipts (
    receipt_no, billing_id, quotation_id, customer_id, contact_id, project_id,
    issue_date, received_date, receive_account_code,
    subtotal, vat_rate, vat_amount, total_amount, wht_rate, wht_amount, net_received,
    slip_keys, status, created_by, notes
  ) values (
    next_monthly_doc_no('IV', p_issue_date), v_bl.id, v_bl.quotation_id, v_bl.customer_id, v_bl.contact_id, v_bl.project_id,
    p_issue_date, p_received_date, p_receive_account_code,
    v_sub, coalesce(v_bl.vat_rate, 7), v_vat, v_total, v_wht_rate, v_wht, v_net,
    p_slip_keys, 'ออกแล้ว', auth.uid(), p_notes
  ) returning * into v_inv;

  insert into journal_entries (
    entry_no, entry_date, reference_type, reference_id, project_id,
    description, accounting_status, created_by
  ) values (
    generate_journal_entry_no(p_issue_date, 'JV'), p_issue_date, 'RC', v_inv.id, v_bl.project_id,
    'รับชำระเงินตามใบเสร็จ ' || v_inv.receipt_no || ' (ใบแจ้งหนี้ ' || v_bl.invoice_no || ')',
    'รอดำเนินการ', auth.uid()
  ) returning id into v_jv_id;

  if v_net > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_recv_id, v_contact, v_net, 0, 'รับชำระเงิน - ' || v_inv.receipt_no);
  end if;
  if v_wht > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_wht_id, v_contact, v_wht, 0, 'ภาษีถูกหัก ณ ที่จ่าย - ' || v_inv.receipt_no);
  end if;
  insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
  values (v_jv_id, v_ar_id, v_contact, 0, v_total, 'ล้างลูกหนี้การค้า - ' || v_bl.invoice_no);

  if v_vat_inv and v_vat > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role('output_vat_undue'), v_contact, v_vat, 0, 'โอนภาษีขายยังไม่ถึงกำหนด - ' || v_inv.receipt_no);
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role('output_vat'), v_contact, 0, v_vat, 'ภาษีขาย - ' || v_inv.receipt_no);

    insert into tax_records (
      tax_type, tax_month, tax_year, document_date, document_no,
      contact_id, project_id, base_amount, vat_amount, status, journal_entry_id
    ) values (
      'OUTPUT_VAT', extract(month from p_issue_date)::int, extract(year from p_issue_date)::int,
      p_issue_date, v_inv.receipt_no, v_contact, v_bl.project_id, v_sub, v_vat, 'รอยื่นภาษี', v_jv_id
    );
  end if;

  update tax_receipts set journal_entry_id = v_jv_id where id = v_inv.id returning * into v_inv;

  update sales_invoices
  set paid_amount = v_paid + v_total,
      remaining_amount = greatest(0, total_amount - (v_paid + v_total)),
      status = case when total_amount - (v_paid + v_total) <= 0.005 then 'เก็บเงินแล้ว' else 'รอเก็บเงิน' end
  where id = v_bl.id;

  return v_inv;
end;
$$;

revoke all on function public.create_tax_receipt(uuid, date, date, text, numeric, jsonb, text, numeric) from public, anon, service_role;
grant execute on function public.create_tax_receipt(uuid, date, date, text, numeric, jsonb, text, numeric) to authenticated;

create or replace function public.cancel_sales_document(
  p_doc_type text,
  p_doc_id uuid,
  p_reason text,
  p_preview boolean default false
) returns table(doc_type text, doc_id uuid, doc_no text, action text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_types text[] := '{}';
  v_ids uuid[] := '{}';
  v_nos text[] := '{}';
  v_actions text[] := '{}';
  v_filed boolean[] := '{}';
  v_qt record;
  v_bl record;
  v_inv record;
  v_cn record;
  v_jv record;
  v_blockers text;
  v_inv_id uuid;
  v_rcpt_sum numeric(15,2);
  i int;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ยกเลิกเอกสาร';
  end if;
  if p_doc_type not in ('QT', 'BL', 'INV', 'CN') then
    raise exception 'ประเภทเอกสารไม่ถูกต้อง: %', p_doc_type;
  end if;
  if not coalesce(p_preview, false) and coalesce(btrim(p_reason), '') = '' then
    raise exception 'กรุณาระบุเหตุผลการยกเลิก';
  end if;

  -- ---- collect the docs to cancel, top-down ----
  if p_doc_type = 'QT' then
    select id, quotation_no, status into v_qt from quotations where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if v_qt.status = 'cancelled' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
    v_types := v_types || 'QT'::text; v_ids := v_ids || v_qt.id; v_nos := v_nos || v_qt.quotation_no::text;
    v_actions := v_actions || 'cancel'::text;
  elsif p_doc_type = 'BL' then
    perform 1 from sales_invoices where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if (select status from sales_invoices where id = p_doc_id) = 'ยกเลิก' then
      raise exception 'เอกสารถูกยกเลิกแล้ว';
    end if;
  elsif p_doc_type = 'INV' then
    select id, status into v_inv from tax_receipts where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if v_inv.status = 'ยกเลิก' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
  elsif p_doc_type = 'CN' then
    select id, cn_no, status, tax_receipt_id into v_cn from credit_notes where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if v_cn.status = 'ยกเลิก' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
    -- pre-054 rows: a BL cancelled by status only must not be revived through its CN
    if exists (select 1 from tax_receipts r join sales_invoices b on b.id = r.billing_id
               where r.id = v_cn.tax_receipt_id and b.status = 'ยกเลิก') then
      raise exception 'BL ถูกยกเลิกแล้ว ยกเลิกใบลดหนี้ไม่ได้';
    end if;
    v_types := v_types || 'CN'::text; v_ids := v_ids || v_cn.id; v_nos := v_nos || v_cn.cn_no::text;
    v_actions := v_actions || 'cancel'::text;
  end if;

  if p_doc_type in ('QT', 'BL') then
    for v_bl in
      select id, invoice_no, paid_amount from sales_invoices
      where status <> 'ยกเลิก'
        and ((p_doc_type = 'BL' and id = p_doc_id) or (p_doc_type = 'QT' and quotation_id = p_doc_id))
      order by installment_seq nulls last, issue_date, invoice_no
      for update
    loop
      -- 103: a BL can have several active receipts (partial payments)
      perform 1 from tax_receipts where billing_id = v_bl.id and status <> 'ยกเลิก' for update;
      select coalesce(sum(total_amount), 0) into v_rcpt_sum
      from tax_receipts where billing_id = v_bl.id and status <> 'ยกเลิก';
      v_types := v_types || 'BL'::text; v_ids := v_ids || v_bl.id; v_nos := v_nos || v_bl.invoice_no::text;
      if coalesce(v_bl.paid_amount, 0) > v_rcpt_sum + 0.005
         or (v_rcpt_sum = 0 and exists (select 1 from credit_notes where invoice_id = v_bl.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก')) then
        v_actions := v_actions || 'block'::text;
      else
        v_actions := v_actions || 'cancel'::text;
      end if;
      -- INV + CN rows of this BL go right after it
      for v_inv_id in
        select id from tax_receipts where billing_id = v_bl.id and status <> 'ยกเลิก' order by created_at
      loop
        v_types := v_types || 'INV'::text; v_ids := v_ids || v_inv_id;
        v_nos := v_nos || (select receipt_no from tax_receipts where id = v_inv_id)::text;
        v_actions := v_actions || 'cancel'::text;
        for v_cn in
          select id, cn_no from credit_notes
          where tax_receipt_id = v_inv_id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก'
          order by created_at
          for update
        loop
          v_types := v_types || 'CN'::text; v_ids := v_ids || v_cn.id; v_nos := v_nos || v_cn.cn_no::text;
          v_actions := v_actions || 'cancel'::text;
        end loop;
      end loop;
      v_inv_id := null;
    end loop;
  elsif p_doc_type = 'INV' then
    v_types := v_types || 'INV'::text; v_ids := v_ids || p_doc_id;
    v_nos := v_nos || (select receipt_no from tax_receipts where id = p_doc_id)::text;
    v_actions := v_actions || 'cancel'::text;
    for v_cn in
      select id, cn_no from credit_notes
      where tax_receipt_id = p_doc_id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก'
      order by created_at
      for update
    loop
      v_types := v_types || 'CN'::text; v_ids := v_ids || v_cn.id; v_nos := v_nos || v_cn.cn_no::text;
      v_actions := v_actions || 'cancel'::text;
    end loop;
  end if;

  -- ---- a doc whose output VAT is already filed cannot be voided ----
  for i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    v_filed := v_filed || (v_actions[i] = 'cancel' and v_types[i] <> 'QT' and exists (
      select 1 from tax_records t
      where t.status = 'ยื่นภาษีแล้ว'
        and ((t.tax_type = 'OUTPUT_VAT' and t.document_no = v_nos[i])
             or t.journal_entry_id in (select j.id from journal_entries j
                                       where v_types[i] = 'BL' and j.reference_type = 'INV' and j.reference_id = v_ids[i])
             or t.journal_entry_id = (select r.journal_entry_id from tax_receipts r
                                      where v_types[i] = 'INV' and r.id = v_ids[i])
             or t.journal_entry_id = (select c.journal_entry_id from credit_notes c
                                      where v_types[i] = 'CN' and c.id = v_ids[i]))));
    if v_filed[i] then
      v_actions[i] := 'block';
    end if;
  end loop;

  if not coalesce(p_preview, false) then
    select string_agg(n, ', ') into v_blockers
    from unnest(v_nos, v_filed) as t(n, f) where f;
    if v_blockers is not null then
      raise exception 'ภาษีขายยื่นแล้ว ต้องออกใบลดหนี้: %', v_blockers;
    end if;
    select string_agg(n, ', ') into v_blockers
    from unnest(v_nos, v_actions, v_filed) as t(n, a, f) where a = 'block' and not f;
    if v_blockers is not null then
      raise exception 'BL รับชำระหรือลดหนี้แบบเดิมแล้ว ยกเลิกไม่ได้: %', v_blockers;
    end if;

    -- ---- apply bottom-up: CN, INV, BL, QT ----
    for i in reverse coalesce(array_length(v_ids, 1), 0) .. 1 loop
      if v_types[i] = 'CN' then
        perform sales_billing_void_journal((select journal_entry_id from credit_notes where id = v_ids[i]), v_nos[i]);
        update credit_notes
        set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = p_reason
        where id = v_ids[i];
        -- undo createCreditNote's BL changes: remaining net of the BL's still-active CNs
        update sales_invoices b
        set remaining_amount = greatest(0, b.total_amount - coalesce(b.paid_amount, 0)
              - coalesce((select sum(c.total_amount) from credit_notes c
                          where c.invoice_id = b.id and coalesce(c.status, 'ออกแล้ว') <> 'ยกเลิก'), 0))
        where b.id = (select invoice_id from credit_notes where id = v_ids[i]) and b.status <> 'ยกเลิก';
        update sales_invoices b
        set status = case
              when b.remaining_amount > 0 then 'รอเก็บเงิน'
              when exists (select 1 from tax_receipts r where r.billing_id = b.id and r.status <> 'ยกเลิก') then 'เก็บเงินแล้ว'
              else b.status end
        where b.id = (select invoice_id from credit_notes where id = v_ids[i]) and b.status <> 'ยกเลิก';
      elsif v_types[i] = 'INV' then
        perform sales_billing_void_journal((select journal_entry_id from tax_receipts where id = v_ids[i]), v_nos[i]);
        update tax_receipts
        set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = p_reason
        where id = v_ids[i];
        -- BL stays: paid = its still-active receipts (103: partial payments), back to awaiting payment
        update sales_invoices b
        set paid_amount = coalesce((select sum(r.total_amount) from tax_receipts r
                                    where r.billing_id = b.id and r.status <> 'ยกเลิก'), 0),
            remaining_amount = greatest(0, b.total_amount
              - coalesce((select sum(r.total_amount) from tax_receipts r
                          where r.billing_id = b.id and r.status <> 'ยกเลิก'), 0)
              - coalesce((select sum(c.total_amount) from credit_notes c
                          where c.invoice_id = b.id and coalesce(c.status, 'ออกแล้ว') <> 'ยกเลิก'), 0)),
            status = 'รอเก็บเงิน'
        where b.id = (select billing_id from tax_receipts where id = v_ids[i]) and b.status <> 'ยกเลิก';
      elsif v_types[i] = 'BL' then
        for v_jv in
          select id from journal_entries
          where reference_type = 'INV' and reference_id = v_ids[i] and accounting_status <> 'ยกเลิก'
            and coalesce(description, '') not like 'กลับรายการ%'
        loop
          perform sales_billing_void_journal(v_jv.id, v_nos[i]);
        end loop;
        -- BL with no JV (e.g. draft) may still carry a tax record by document no
        perform sales_billing_void_journal(null, v_nos[i]);
        update sales_invoices
        set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = p_reason
        where id = v_ids[i];
      elsif v_types[i] = 'QT' then
        update quotations set status = 'cancelled' where id = v_ids[i];
      end if;
    end loop;
  end if;

  return query select * from unnest(v_types, v_ids, v_nos, v_actions);
end;
$$;

revoke all on function public.cancel_sales_document(text, uuid, text, boolean) from public, anon, service_role;
grant execute on function public.cancel_sales_document(text, uuid, text, boolean) to authenticated;


-- ===== 123_expense_payment_schedule.sql =====
-- 123 (was 104): credit expense payment schedule + reminder channel.
--   * expenses.pay_reminder: which reminder rule applies (cheque 14/7 days, transfer 7/3, contractor 3/0).
--   * expense_payment_schedules: planned installments (due date + amount). Payments fill them in seq order;
--     nothing here moves money or journals, so it is a plan only.
-- RLS follows 080: read for any signed-in role, write for can_write('expenses').

alter table public.expenses add column if not exists pay_reminder text;
alter table public.expenses drop constraint if exists expenses_pay_reminder_check;
alter table public.expenses add constraint expenses_pay_reminder_check
  check (pay_reminder is null or pay_reminder in ('cheque', 'transfer', 'contractor'));

create table if not exists public.expense_payment_schedules (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses(id) on delete cascade,
  seq int not null,
  due_date date not null,
  amount numeric(15,2) not null check (amount > 0),
  note text,
  created_at timestamptz not null default now(),
  unique (expense_id, seq)
);
create index if not exists ix_expense_payment_schedules_due on public.expense_payment_schedules (due_date);

alter table public.expense_payment_schedules enable row level security;
drop policy if exists expense_payment_schedules_read on public.expense_payment_schedules;
create policy expense_payment_schedules_read on public.expense_payment_schedules
  for select to authenticated using ((select public.get_my_role()) is not null);
drop policy if exists expense_payment_schedules_write on public.expense_payment_schedules;
create policy expense_payment_schedules_write on public.expense_payment_schedules
  for all to authenticated
  using ((select public.can_write('expenses'))) with check ((select public.can_write('expenses')));

grant select, insert, update, delete on public.expense_payment_schedules to authenticated;


commit;
