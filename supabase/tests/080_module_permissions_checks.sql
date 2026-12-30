-- Checks for migration 080. Run the whole file in the SQL Editor after 080.
-- Expected result: ERROR "OK: all 080 checks passed (test data rolled back)". The error rolls everything back.
-- Any other message lists what failed.
-- It borrows one profile, switches its role in turn and acts as that user.
-- Inserts use "default values": row level security is checked before NOT NULL, so 42501 means denied and
-- any other error means the write was allowed.
-- Triggers on the checked tables are switched off for the test, because a BEFORE trigger can fail before the
-- security check. The final error rolls that back. Never run part of this file on its own.

do $$
declare
  v_uid uuid;
  v_role text;
  m record;
  f record;
  v_args text;
  v_expected boolean;
  v_denied boolean;
  v_err text;
  v_total bigint;
  v_seen bigint;
  v_tbl text;
  v_fail text[] := '{}';
begin
  select id into v_uid from public.profiles order by id limit 1;
  if v_uid is null then
    raise exception 'no profile to test with';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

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
  -- the list above is the one of 080; later migrations narrowed these tables (202 for stock_lots)
  update map_080 set module = 'accounting'
   where tbl in ('journal_entries', 'journal_entry_lines', 'accounts_payable', 'tax_records', 'contact_bank_accounts');
  update map_080 set module = 'stock_master' where tbl = 'stock_lots';
  grant select on map_080 to authenticated;
  for m in select * from map_080 loop
    execute format('alter table public.%I disable trigger user', m.tbl);
  end loop;

  foreach v_role in array array['admin', 'management', 'accounting', 'purchasing', 'store'] loop
    update public.profiles set role = v_role where id = v_uid;

    -- 1. Every table: insert allowed exactly for the roles of its module.
    for m in select * from map_080 loop
      -- These are written only by RPC: 055 revoked direct writes of the item tables, stock_adjustments has no write policy.
      v_expected := m.tbl not in ('sales_invoice_items', 'tax_receipt_items', 'stock_adjustments')
        and (v_role = 'admin' or v_role = any (public.module_write_roles(m.module)));
      v_denied := false;
      v_err := 'succeeded';
      begin
        set local role authenticated;
        execute format('insert into public.%I default values', m.tbl);
        raise exception using errcode = 'P0099';
      exception
        when insufficient_privilege then v_denied := true; v_err := sqlerrm;
        when others then v_err := sqlerrm;
      end;
      reset role;
      if v_denied = v_expected then
        v_fail := v_fail || format('%s insert %s: expected %s (%s)', v_role, m.tbl, case when v_expected then 'allowed' else 'denied' end, v_err);
      end if;
    end loop;

    -- 2. Purchasing, goods receipt, stock and expense functions: who gets past the role check.
    for f in
      select p.proname, p.proargtypes,
             case when p.proname = 'confirm_stock_issue' then 'stock_issue'
                  when p.proname = 'adjust_stock' then 'stock_master'
                  else 'purchasing' end as module
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in (
        'create_purchase_requisition', 'update_purchase_requisition', 'delete_purchase_requisition',
        'create_purchase_order', 'update_purchase_order', 'cancel_purchase_order', 'delete_purchase_order',
        'confirm_goods_receipt', 'post_goods_receipt_accounting_and_ap', 'confirm_stock_issue', 'adjust_stock')
    loop
      select coalesce(string_agg('null::' || format_type(t, null), ', ' order by i), '') into v_args
        from unnest(f.proargtypes::oid[]) with ordinality as a(t, i);
      -- 192 closed adjust_stock for every user; the pages use adjust_stock_by
      v_expected := f.proname <> 'adjust_stock' and (v_role = 'admin' or v_role = any (public.module_write_roles(f.module)));
      v_denied := false;
      v_err := 'succeeded';
      begin
        set local role authenticated;
        execute format('select public.%I(%s)', f.proname, v_args);
        raise exception using errcode = 'P0099';
      exception
        when insufficient_privilege then v_denied := true; v_err := sqlerrm;
        when others then v_denied := sqlerrm like 'ไม่มีสิทธิ์%'; v_err := sqlerrm;
      end;
      reset role;
      if v_denied = v_expected then
        v_fail := v_fail || format('%s call %s: expected %s (%s)', v_role, f.proname, case when v_expected then 'allowed' else 'denied' end, v_err);
      end if;
    end loop;

    -- 3. Reading: HR (payroll included, see 090) closed to others, expenses open to store.
    foreach v_tbl in array array['employees', 'attendance_records', 'leave_requests', 'payroll_entries', 'expenses', 'journal_entries'] loop
      execute format('select count(*) from public.%I', v_tbl) into v_total;
      if v_total = 0 then
        raise notice 'read check skipped, % is empty', v_tbl;
        continue;
      end if;
      set local role authenticated;
      execute format('select count(*) from public.%I', v_tbl) into v_seen;
      reset role;
      v_expected := case
        when v_tbl in ('employees', 'attendance_records', 'leave_requests') then v_role in ('admin', 'management')
        when v_tbl = 'payroll_entries' then v_role in ('admin', 'management')
        when v_tbl = 'expenses' and v_role = 'purchasing' then null  -- sees PO documents only, may be none
        else true
      end;
      if v_expected is not null and (v_seen > 0) <> v_expected then
        v_fail := v_fail || format('%s read %s: saw %s of %s rows', v_role, v_tbl, v_seen, v_total);
      end if;
    end loop;
  end loop;

  if cardinality(v_fail) > 0 then
    raise exception E'080 checks FAILED (% problems):\n%', cardinality(v_fail), array_to_string(v_fail, E'\n');
  end if;
  raise exception 'OK: all 080 checks passed (test data rolled back)';
end $$;
