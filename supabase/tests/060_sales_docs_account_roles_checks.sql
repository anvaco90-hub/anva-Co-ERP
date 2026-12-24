-- Checks for migration 060 (BL / INV posting reads accounts from accounting_account_roles).
-- Run the whole file in the Supabase SQL editor after 057 and 060. One statement that always ends by raising,
-- so every test row and role change is rolled back.
-- Success = the error message "OK: all 060 checks passed (test data rolled back)".
-- Failure = any other message, naming the check (e.g. "check2: Dr test AR").

create or replace function pg_temp.jv_amt(p_jv uuid, p_code text, p_side text) returns numeric language sql as $$
  select coalesce(sum(case when p_side = 'dr' then l.debit else l.credit end), 0)
  from journal_entry_lines l join chart_of_accounts a on a.id = l.account_id
  where l.journal_entry_id = p_jv and a.account_code = p_code;
$$;
create or replace function pg_temp.lines(p_jv uuid) returns bigint language sql as $$
  select count(*) from journal_entry_lines where journal_entry_id = p_jv;
$$;
create or replace function pg_temp.bl_jv(p_bl uuid) returns uuid language sql as $$
  select id from journal_entries where reference_type = 'INV' and reference_id = p_bl;
$$;
-- runs p_sql, returns the error message ('' when it did not raise)
create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  v_bl sales_invoices%rowtype;
  v_old_bl sales_invoices%rowtype;
  v_inv tax_receipts%rowtype;
  v_jv uuid;
  v_old_jv uuid;
  v_rev uuid;
  v_ar_test uuid;
  v_leg uuid;
  v_items jsonb := '[{"item_name":"ติดตั้ง","quantity":1,"unit_price":1000}]';
begin
  -- 0. every new role is seeded on the code that used to be hardcoded
  assert acct_role_code('ar_trade') = '1130-01', 'check0: ar_trade';
  assert acct_role_code('wht_receivable') = '1160-01', 'check0: wht_receivable';
  assert acct_role_code('output_vat') is not null, 'check0: output_vat'; -- the code is changeable in settings
  assert acct_role_code('output_vat_undue') = '2130-02', 'check0: output_vat_undue';
  assert acct_role_code('revenue_legacy') = '4110-01', 'check0: revenue_legacy';
  assert acct_role_code('revenue_project') = '4110-02', 'check0: revenue_project';
  assert acct_role_code('revenue_product') = '4120-01', 'check0: revenue_product';

  -- 1. defaults post exactly what 051/053 posted
  -- 1a. BL product, vat_point bl: Dr 1130-01 1070 / Cr 4120-01 1000 / Cr 2130-01 70
  v_bl := create_billing_note(
    '{"customer_name":"TEST-060 ลูกค้า","sale_type":"product","vat_point":"bl","tax_type":"vat_excluded"}', v_items);
  v_jv := pg_temp.bl_jv(v_bl.id);
  assert pg_temp.jv_amt(v_jv, '1130-01', 'dr') = 1070, 'check1a: Dr 1130-01';
  assert pg_temp.jv_amt(v_jv, '4120-01', 'cr') = 1000, 'check1a: Cr 4120-01';
  assert pg_temp.jv_amt(v_jv, acct_role_code('output_vat'), 'cr') = 70, 'check1a: Cr 2130-01';
  assert pg_temp.lines(v_jv) = 3, 'check1a: 3 lines';
  assert (select count(*) from tax_records where journal_entry_id = v_jv and tax_type = 'OUTPUT_VAT') = 1, 'check1a: tax record';

  -- 1b. BL project, vat_point inv: Dr 1130-01 1070 / Cr 4110-02 1000 / Cr 2130-02 70
  v_bl := create_billing_note(
    '{"customer_name":"TEST-060 ลูกค้า","sale_type":"project","vat_point":"inv","tax_type":"vat_excluded"}', v_items);
  v_jv := pg_temp.bl_jv(v_bl.id);
  assert pg_temp.jv_amt(v_jv, '1130-01', 'dr') = 1070, 'check1b: Dr 1130-01';
  assert pg_temp.jv_amt(v_jv, '4110-02', 'cr') = 1000, 'check1b: Cr 4110-02';
  assert pg_temp.jv_amt(v_jv, '2130-02', 'cr') = 70, 'check1b: Cr 2130-02';
  assert pg_temp.lines(v_jv) = 3, 'check1b: 3 lines';

  -- 1c. INV from 1b, WHT 3%: Dr 1110-02 1040, Dr 1160-01 30 / Cr 1130-01 1070; Dr 2130-02 70 / Cr 2130-01 70
  v_inv := create_tax_receipt(v_bl.id, current_date, current_date, '1110-02', 3, '["slip.png"]', null);
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1110-02', 'dr') = 1040, 'check1c: Dr 1110-02';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1160-01', 'dr') = 30, 'check1c: Dr 1160-01';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1130-01', 'cr') = 1070, 'check1c: Cr 1130-01';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '2130-02', 'dr') = 70, 'check1c: Dr 2130-02';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, acct_role_code('output_vat'), 'cr') = 70, 'check1c: Cr 2130-01';
  assert pg_temp.lines(v_inv.journal_entry_id) = 5, 'check1c: 5 lines';

  -- 1d. cash INV product, WHT 3%: Dr 1110-02 1040, Dr 1160-01 30 / Cr 4120-01 1000, Cr 2130-01 70
  v_inv := create_cash_tax_receipt(
    jsonb_build_object('customer_name', 'TEST-060 ลูกค้า', 'sale_type', 'product', 'tax_type', 'vat_excluded',
                       'issue_date', current_date, 'received_date', current_date),
    v_items, '1110-02', 3, '["slip.png"]');
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1110-02', 'dr') = 1040, 'check1d: Dr 1110-02';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1160-01', 'dr') = 30, 'check1d: Dr 1160-01';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '4120-01', 'cr') = 1000, 'check1d: Cr 4120-01';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, acct_role_code('output_vat'), 'cr') = 70, 'check1d: Cr 2130-01';
  assert pg_temp.lines(v_inv.journal_entry_id) = 4, 'check1d: 4 lines';

  -- 1e. legacy BL inserted as รอเก็บเงิน: Cr 4110-01 (legacy revenue), Cr 2130-01
  insert into sales_invoices (invoice_no, issue_date, subtotal, vat_rate, vat_amount, total_amount,
                              remaining_amount, status, vat_point, is_legacy)
  values ('TEST-060-LEG1-' || gen_random_uuid(), current_date, 1000, 7, 70, 1070, 1070, 'รอเก็บเงิน', 'inv', true)
  returning id into v_leg;
  v_jv := pg_temp.bl_jv(v_leg);
  assert pg_temp.jv_amt(v_jv, '1130-01', 'dr') = 1070, 'check1e: Dr 1130-01';
  assert pg_temp.jv_amt(v_jv, '4110-01', 'cr') = 1000, 'check1e: Cr 4110-01';
  assert pg_temp.jv_amt(v_jv, acct_role_code('output_vat'), 'cr') = 70, 'check1e: Cr 2130-01';
  assert pg_temp.lines(v_jv) = 3, 'check1e: 3 lines';

  -- BL posted under the default ar_trade, JV approved, kept for check3
  v_old_bl := create_billing_note(
    '{"customer_name":"TEST-060 ลูกค้า","sale_type":"project","vat_point":"inv","tax_type":"vat_excluded"}', v_items);
  v_old_jv := pg_temp.bl_jv(v_old_bl.id);
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_old_jv;

  -- 2. ar_trade re-pointed -> a new BL debits the new account
  insert into chart_of_accounts (account_code, account_name_th, account_category)
    values ('9990-60', 'TEST-060 AR', 'Asset') returning id into v_ar_test;
  update accounting_account_roles set account_id = v_ar_test where role_key = 'ar_trade';
  v_bl := create_billing_note(
    '{"customer_name":"TEST-060 ลูกค้า","sale_type":"project","vat_point":"inv","tax_type":"vat_excluded"}', v_items);
  v_jv := pg_temp.bl_jv(v_bl.id);
  assert pg_temp.jv_amt(v_jv, '9990-60', 'dr') = 1070, 'check2: Dr test AR';
  assert pg_temp.jv_amt(v_jv, '1130-01', 'dr') = 0, 'check2: no 1130-01';

  -- 3. cancelling the BL posted before the change reverses its own JV lines (1130-01), not the new role
  perform cancel_sales_document('BL', v_old_bl.id, 'TEST-060');
  select id into strict v_rev from journal_entries
  where reference_type = 'INV' and reference_id = v_old_bl.id and id <> v_old_jv;
  assert pg_temp.jv_amt(v_rev, '1130-01', 'cr') = 1070, 'check3: Cr 1130-01';
  assert pg_temp.jv_amt(v_rev, '9990-60', 'cr') + pg_temp.jv_amt(v_rev, '9990-60', 'dr') = 0, 'check3: no test AR';
  assert pg_temp.jv_amt(v_rev, '4110-02', 'dr') = 1000, 'check3: Dr 4110-02';
  assert pg_temp.jv_amt(v_rev, '2130-02', 'dr') = 70, 'check3: Dr 2130-02';
  assert pg_temp.lines(v_rev) = 3, 'check3: 3 lines';

  -- 5. each revenue type posts to its own role (each role re-pointed to its own test account)
  insert into chart_of_accounts (account_code, account_name_th, account_category)
    values ('9991-60', 'TEST-060 rev legacy', 'Revenue'), ('9992-60', 'TEST-060 rev project', 'Revenue'),
           ('9993-60', 'TEST-060 rev product', 'Revenue');
  update accounting_account_roles r set account_id = a.id
  from chart_of_accounts a
  where (r.role_key, a.account_code) in (('revenue_legacy', '9991-60'), ('revenue_project', '9992-60'),
                                         ('revenue_product', '9993-60'));
  v_bl := create_billing_note(
    '{"customer_name":"TEST-060 ลูกค้า","sale_type":"product","vat_point":"bl","tax_type":"vat_excluded"}', v_items);
  assert pg_temp.jv_amt(pg_temp.bl_jv(v_bl.id), '9993-60', 'cr') = 1000, 'check5: BL product -> revenue_product';
  v_bl := create_billing_note(
    '{"customer_name":"TEST-060 ลูกค้า","sale_type":"project","vat_point":"inv","tax_type":"vat_excluded"}', v_items);
  assert pg_temp.jv_amt(pg_temp.bl_jv(v_bl.id), '9992-60', 'cr') = 1000, 'check5: BL project -> revenue_project';
  insert into sales_invoices (invoice_no, issue_date, subtotal, vat_rate, vat_amount, total_amount,
                              remaining_amount, status, vat_point, is_legacy)
  values ('TEST-060-LEG2-' || gen_random_uuid(), current_date, 1000, 7, 70, 1070, 1070, 'รอเก็บเงิน', 'inv', true)
  returning id into v_leg;
  assert pg_temp.jv_amt(pg_temp.bl_jv(v_leg), '9991-60', 'cr') = 1000, 'check5: legacy BL -> revenue_legacy';
  v_inv := create_cash_tax_receipt(
    jsonb_build_object('customer_name', 'TEST-060 ลูกค้า', 'sale_type', 'product', 'tax_type', 'vat_excluded',
                       'issue_date', current_date, 'received_date', current_date),
    v_items, '1110-02', 0, '["slip.png"]');
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '9993-60', 'cr') = 1000, 'check5: cash product -> revenue_product';
  v_inv := create_cash_tax_receipt(
    jsonb_build_object('customer_name', 'TEST-060 ลูกค้า', 'sale_type', 'project', 'tax_type', 'vat_excluded',
                       'issue_date', current_date, 'received_date', current_date),
    v_items, '1110-02', 0, '["slip.png"]');
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '9992-60', 'cr') = 1000, 'check5: cash project -> revenue_project';

  -- 4. role row missing -> BL refused with a clear message
  delete from accounting_account_roles where role_key = 'ar_trade';
  assert pg_temp.err($q$select create_billing_note(
    '{"customer_name":"TEST-060 ลูกค้า","sale_type":"project","tax_type":"vat_excluded"}',
    '[{"item_name":"a","quantity":1,"unit_price":10}]')$q$) like '%ยังไม่ได้ตั้งค่าบัญชี%', 'check4: missing role';

  raise exception 'OK: all 060 checks passed (test data rolled back)';
end $$;
