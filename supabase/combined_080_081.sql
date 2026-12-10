-- Combined 080 + 081, one paste into the SQL Editor. One transaction: any error rolls back both.
-- 080 rewrites RLS write policies per module (can_write). 081 locks profiles. Not a migration itself.
begin;

-- ===== 080_module_permissions.sql =====
-- MIGRATION 080: per-department write permissions (mirrors src/lib/permissions.js)
-- Spec: docs/superpowers/specs/2026-12-07-role-permissions-design.md
-- 1. module_write_roles() / can_write(): the matrix. admin and service_role always pass.
-- 2. Replaces every policy on the tables below with one read and one write policy.
--    The old policies are saved in public.policy_backup_080 (undo: supabase/tests/080_rollback.sql).
-- 3. Lets manager and accounting use the purchase and goods receipt functions.
-- Independent of 079. Safe to run again.
-- shortcut: tables under 'shared' stay writable by every department because goods receipt, stock issue and
-- payments post journals from the web app; narrow them when those postings move into RPCs.
-- Not covered: profiles, doc_sequences*, fleet_card_expenses, retention_guarantees, inventory_stock,
-- purchase_audit_log, and table grants for anon (pre-deploy fix).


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

create temp table map_080 (tbl text, module text) on commit drop;
insert into map_080 values
  ('projects', 'projects'),
  ('project_budget_items', 'projects'),
  ('quotations', 'quotations'),
  ('quotation_items', 'quotations'),
  ('quotation_installments', 'quotations'),
  ('boqs', 'quotations'),
  ('boq_items', 'quotations'),
  ('sales_invoices', 'sales_docs'),
  ('sales_invoice_items', 'sales_docs'),
  ('credit_notes', 'sales_docs'),
  ('tax_receipts', 'sales_docs'),
  ('tax_receipt_items', 'sales_docs'),
  ('purchase_requisitions', 'purchasing'),
  ('purchase_requisition_items', 'purchasing'),
  ('purchase_orders', 'purchasing'),
  ('purchase_order_items', 'purchasing'),
  ('goods_receipts', 'purchasing'),
  ('goods_receipt_items', 'purchasing'),
  ('vendors', 'purchasing'),
  ('stock_issues', 'stock_issue'),
  ('stock_issue_items', 'stock_issue'),
  ('item_categories', 'stock_master'),
  ('internal_expense_categories', 'expenses'),
  ('chart_of_accounts', 'accounting'),
  ('accounting_account_roles', 'accounting'),
  ('company_payment_accounts', 'accounting'),
  ('payment_preparations', 'accounting'),
  ('payment_preparation_items', 'accounting'),
  ('payment_transactions', 'accounting'),
  ('withholding_taxes', 'accounting'),
  ('withholding_tax_items', 'accounting'),
  ('asset_categories', 'accounting'),
  ('asset_depreciation_postings', 'accounting'),
  ('company_assets', 'accounting'),
  ('employees', 'hr'),
  ('attendance_records', 'hr'),
  ('leave_requests', 'hr'),
  ('payroll_entries', 'hr'),
  ('journal_entries', 'shared'),
  ('journal_entry_lines', 'shared'),
  ('accounts_payable', 'shared'),
  ('tax_records', 'shared'),
  ('inventory_items', 'shared'),
  ('stock_lots', 'shared'),
  ('stock_adjustments', 'shared'),
  ('contacts', 'shared'),
  ('customers', 'shared'),
  ('contact_attachments', 'shared'),
  ('contact_bank_accounts', 'shared');

-- Backup of the policies about to be dropped. Filled once, so a second run keeps the originals.
create table if not exists public.policy_backup_080 as
  select tablename, policyname, permissive, roles, cmd, qual, with_check from pg_policies where false;
alter table public.policy_backup_080 enable row level security;
revoke all on public.policy_backup_080 from anon, authenticated;
insert into public.policy_backup_080
  select p.tablename, p.policyname, p.permissive, p.roles, p.cmd, p.qual, p.with_check
  from pg_policies p join map_080 m on m.tbl = p.tablename
  where p.schemaname = 'public' and not exists (select 1 from public.policy_backup_080);

do $$
declare
  m record;
  p record;
  v_read text;
begin
  for m in select * from map_080 loop
    if to_regclass('public.' || m.tbl) is null then
      raise exception 'table public.% not found', m.tbl;
    end if;
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = m.tbl loop
      execute format('drop policy %I on public.%I', p.policyname, m.tbl);
    end loop;
    execute format('alter table public.%I enable row level security', m.tbl);

    -- HR data is closed to other departments; accounting may read payroll only.
    v_read := case
      when m.tbl = 'payroll_entries' then '(select public.can_write(''hr'')) or (select public.get_my_role()) = ''accounting'''
      when m.module = 'hr' then '(select public.can_write(''hr''))'
      else '(select public.get_my_role()) is not null'
    end;
    execute format('create policy %I on public.%I for select to authenticated using (%s)',
      m.tbl || '_080_read', m.tbl, v_read);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.can_write(%L))) with check ((select public.can_write(%L)))',
      m.tbl || '_080_write', m.tbl, m.module, m.module);
  end loop;
end $$;

-- expenses keep their policies (purchasing sees PO documents only); store gains read access.
drop policy if exists expenses_080_store_read on public.expenses;
create policy expenses_080_store_read on public.expenses
  for select to authenticated using ((select public.get_my_role()) = 'store');
drop policy if exists expense_items_080_store_read on public.expense_items;
create policy expense_items_080_store_read on public.expense_items
  for select to authenticated using ((select public.get_my_role()) = 'store');

-- Swap the role check inside the purchasing functions (071 form and the older inline form).
do $$
declare
  r record;
  def text;
  new_check constant text := 'not public.can_write(''purchasing'') /* can-write-080 */';
  from_071 constant text := $old$coalesce(auth.role(), '') <> 'service_role' and coalesce(get_my_role(), '') <> all ('{purchasing,store,admin}'::text[])$old$;
  from_inline constant text := $old$get_my_role() is null or get_my_role() not in ('purchasing','store','admin')$old$;
  v_done int := 0;
begin
  for r in
    select p.oid, p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'create_purchase_requisition', 'update_purchase_requisition', 'delete_purchase_requisition',
      'create_purchase_order', 'update_purchase_order', 'cancel_purchase_order', 'delete_purchase_order',
      'confirm_goods_receipt', 'post_goods_receipt_accounting_and_ap')
  loop
    def := pg_get_functiondef(r.oid);
    if position('can-write-080' in def) = 0 then
      if position(from_071 in def) = 0 and position(from_inline in def) = 0 then
        -- combined file: this DB has an older role check here; keep it, report it, go on
        raise notice 'role check not found in %, left unchanged', r.sig;
        v_done := v_done + 1;
        continue;
      end if;
      execute replace(replace(def, from_071, new_check), from_inline, new_check);
    end if;
    v_done := v_done + 1;
  end loop;
  if v_done < 9 then
    raise exception 'expected 9 purchasing functions, found %', v_done;
  end if;
end $$;


notify pgrst, 'reload schema';

-- ===== 081_profiles_lockdown.sql =====
-- MIGRATION 081: stop direct changes to profiles (role, active state)
-- Spec: docs/superpowers/specs/2026-12-07-employee-accounts-design.md
-- The policy profiles_allow_all let anyone, signed in or not, make any account an admin.
-- After this: admin_manage_profiles (admin only) is the only write policy; signed-in staff can still read names.
-- The admin-users Edge Function writes with the service role and is not affected.
-- No rollback file: undoing this would reopen the hole. Safe to run again.


drop policy if exists profiles_allow_all on public.profiles;
revoke all on public.profiles from anon;

do $$
declare v_open text;
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'profiles' and cmd in ('ALL', 'UPDATE')
      and with_check like '%get_my_role() = ''admin''%'
  ) then
    raise exception 'no admin write policy on profiles, nothing was changed';
  end if;

  select string_agg(policyname, ', ') into v_open
  from pg_policies
  where schemaname = 'public' and tablename = 'profiles' and cmd <> 'SELECT'
    and (qual = 'true' or with_check = 'true');
  if v_open is not null then
    raise exception 'profiles is still writable by everyone through: %, nothing was changed', v_open;
  end if;
end $$;


notify pgrst, 'reload schema';

commit;

notify pgrst, 'reload schema';
