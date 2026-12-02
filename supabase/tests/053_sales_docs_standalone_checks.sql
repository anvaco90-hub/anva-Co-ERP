-- Checks for migration 053 (standalone BL / cash INV).
-- Run whole file in the Supabase SQL editor after 050, 051, 052, 053. Seeds its own data and ends in ROLLBACK.

begin;

create temp table _ids (k text primary key, v uuid) on commit drop;

create function pg_temp.jv_amt(p_jv uuid, p_code text, p_side text) returns numeric language sql as $$
  select coalesce(sum(case when p_side = 'dr' then l.debit else l.credit end), 0)
  from journal_entry_lines l join chart_of_accounts a on a.id = l.account_id
  where l.journal_entry_id = p_jv and a.account_code = p_code;
$$;
create function pg_temp.id(p_k text) returns uuid language sql as $$ select v from _ids where k = p_k $$;
-- runs p_sql, returns the error message ('' when it did not raise)
create function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

-- 1. unreferenced BL, product, vat_point bl, 2 x 500 vat_excluded
--    -> 1000 / 70 / 1070; Dr 1130-01 1070 / Cr 4120-01 1000 / Cr 2130-01 70; 1 OUTPUT_VAT; 1 item
do $$
declare v_bl sales_invoices%rowtype; v_jv uuid;
begin
  v_bl := create_billing_note(
    '{"customer_name":"TEST-053 ลูกค้า","sale_type":"product","vat_point":"bl","tax_type":"vat_excluded","vat_rate":7}',
    '[{"item_name":"แผง 550W","quantity":2,"unit_price":500}]');
  insert into _ids values ('bl1', v_bl.id);
  assert v_bl.subtotal = 1000 and v_bl.vat_amount = 70 and v_bl.total_amount = 1070, 'check1: amounts';
  assert v_bl.remaining_amount = 1070 and v_bl.status = 'รอเก็บเงิน', 'check1: status/remaining';
  assert v_bl.invoice_no like 'BL' || to_char(current_date, 'YYYYMM') || '____', 'check1: number';
  select id into strict v_jv from journal_entries where reference_type = 'INV' and reference_id = v_bl.id;
  assert pg_temp.jv_amt(v_jv, '1130-01', 'dr') = 1070, 'check1: Dr 1130-01';
  assert pg_temp.jv_amt(v_jv, '4120-01', 'cr') = 1000, 'check1: Cr 4120-01';
  assert pg_temp.jv_amt(v_jv, '2130-01', 'cr') = 70, 'check1: Cr 2130-01';
  assert (select count(*) from tax_records where journal_entry_id = v_jv and tax_type = 'OUTPUT_VAT') = 1, 'check1: tax record';
  assert (select count(*) from sales_invoice_items where billing_id = v_bl.id) = 1, 'check1: 1 item';
  assert (select total_amount from sales_invoice_items where billing_id = v_bl.id) = 1000, 'check1: item total';
end $$;

-- 2. header amounts are ignored for an unreferenced BL
do $$
declare v_bl sales_invoices%rowtype;
begin
  v_bl := create_billing_note(
    '{"customer_name":"TEST-053 ลูกค้า","sale_type":"product","tax_type":"vat_excluded","total_amount":1,"subtotal":1}',
    '[{"item_name":"แผง 550W","quantity":2,"unit_price":500}]');
  assert v_bl.total_amount = 1070, 'check2: recomputed total';
end $$;

-- 3. bad items are refused
do $$
begin
  assert pg_temp.err($q$select create_billing_note('{"customer_name":"X","sale_type":"project"}',
    '[{"item_name":"a","quantity":0,"unit_price":10}]')$q$) = 'จำนวนต้องมากกว่า 0', 'check3: qty 0';
  assert pg_temp.err($q$select create_billing_note('{"customer_name":"X","sale_type":"project"}', '[]')$q$)
    = 'ต้องมีรายการอย่างน้อย 1 รายการ', 'check3: no items';
  assert pg_temp.err($q$select create_billing_note('{"customer_name":"X","sale_type":"project"}',
    '[{"item_name":" ","quantity":1,"unit_price":10}]')$q$) = 'กรุณาระบุชื่อรายการ', 'check3: blank name';
  assert pg_temp.err($q$select create_billing_note('{"customer_name":"X","sale_type":"project"}',
    '[{"item_name":"a","quantity":1,"unit_price":-1}]')$q$) = 'ราคาต้องไม่ติดลบ', 'check3: negative price';
end $$;

-- 4. unreferenced BL vat_point inv -> Cr 2130-02; INV from it moves 2130-02 -> 2130-01 once
do $$
declare v_bl sales_invoices%rowtype; v_inv tax_receipts%rowtype; v_jv uuid;
begin
  v_bl := create_billing_note(
    '{"customer_name":"TEST-053 ลูกค้า","sale_type":"project","vat_point":"inv","tax_type":"vat_excluded"}',
    '[{"item_name":"ติดตั้ง","quantity":1,"unit_price":1000}]');
  select id into strict v_jv from journal_entries where reference_type = 'INV' and reference_id = v_bl.id;
  assert pg_temp.jv_amt(v_jv, '2130-02', 'cr') = 70, 'check4: Cr 2130-02';
  assert pg_temp.jv_amt(v_jv, '4110-02', 'cr') = 1000, 'check4: Cr 4110-02';
  assert not exists (select 1 from tax_records where journal_entry_id = v_jv), 'check4: no tax record at BL';

  v_inv := create_tax_receipt(v_bl.id, current_date, current_date, '1110-02', 0, '["slip.png"]', null);
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '2130-02', 'dr') = 70, 'check4: Dr 2130-02';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '2130-01', 'cr') = 70, 'check4: Cr 2130-01';
  assert (select count(*) from tax_records where document_no in (v_bl.invoice_no, v_inv.receipt_no)) = 1,
    'check4: one OUTPUT_VAT';
end $$;

-- 5. cash INV project 1 x 1000 vat_excluded, WHT 3%, 1110-02
--    -> total 1070, wht 30, net 1040; Dr 1110-02 1040, Dr 1160-01 30 / Cr 4110-02 1000, Cr 2130-01 70; no 1130-01
do $$
declare v_inv tax_receipts%rowtype;
begin
  v_inv := create_cash_tax_receipt(
    jsonb_build_object('customer_name', 'TEST-053 ลูกค้า', 'sale_type', 'project', 'tax_type', 'vat_excluded',
                       'issue_date', current_date, 'received_date', current_date),
    '[{"item_name":"ติดตั้ง","quantity":1,"unit_price":1000}]', '1110-02', 3, '["slip.png"]');
  insert into _ids values ('cashinv', v_inv.id);
  assert v_inv.billing_id is null, 'check5: no BL';
  assert v_inv.total_amount = 1070 and v_inv.wht_amount = 30 and v_inv.net_received = 1040, 'check5: amounts';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1110-02', 'dr') = 1040, 'check5: Dr 1110-02';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1160-01', 'dr') = 30, 'check5: Dr 1160-01';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '4110-02', 'cr') = 1000, 'check5: Cr 4110-02';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '2130-01', 'cr') = 70, 'check5: Cr 2130-01';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1130-01', 'dr') + pg_temp.jv_amt(v_inv.journal_entry_id, '1130-01', 'cr') = 0,
    'check5: no AR';
  assert (select sum(debit) - sum(credit) from journal_entry_lines where journal_entry_id = v_inv.journal_entry_id) = 0,
    'check5: balanced';
  assert (select count(*) from journal_entries where id = v_inv.journal_entry_id and reference_type = 'RC') = 1, 'check5: RC';
  assert (select count(*) from tax_records where document_no = v_inv.receipt_no and tax_type = 'OUTPUT_VAT') = 1, 'check5: tax record';
  assert (select count(*) from tax_receipt_items where tax_receipt_id = v_inv.id) = 1, 'check5: 1 item';
end $$;

-- 6. cash INV validation
do $$
begin
  assert pg_temp.err($q$select create_cash_tax_receipt(
    jsonb_build_object('customer_name','X','sale_type','project','issue_date',current_date,'received_date',current_date),
    '[{"item_name":"a","quantity":1,"unit_price":10}]', '1110-02', 0, '[]')$q$) = 'ต้องแนบสลิปอย่างน้อย 1 ไฟล์', 'check6: slip';
  assert pg_temp.err($q$select create_cash_tax_receipt(
    jsonb_build_object('customer_name','X','sale_type','project','issue_date',current_date,'received_date',current_date),
    '[{"item_name":"a","quantity":1,"unit_price":10}]', '4110-02', 0, '["s"]')$q$) = 'บัญชีรับเงินไม่ถูกต้อง', 'check6: account';
end $$;

-- 7. a cash INV cannot be cancelled directly
do $$
begin
  assert (select action from cancel_sales_document('INV', pg_temp.id('cashinv'), null, true)
          where doc_id = pg_temp.id('cashinv')) = 'block', 'check7: INV blocked';
end $$;

-- 8. QT-referenced BL: same installment twice is refused
do $$
declare v_qt uuid; v_h jsonb;
begin
  insert into quotations (quotation_no, customer_name, type, subtotal, vat_rate, vat_amount,
                          total_amount, grand_total, status, payment_plan, vat_point)
  values ('TEST-053-QT-' || gen_random_uuid(), 'TEST-053 ลูกค้า', 'project', 1000, 7, 70,
          1070, 1070, 'approved', 'single', 'inv')
  returning id into v_qt;
  v_h := jsonb_build_object('quotation_id', v_qt, 'installment_seq', 1, 'customer_name', 'TEST-053 ลูกค้า',
                            'vat_point', 'inv', 'subtotal', 1000, 'vat_amount', 70, 'total_amount', 1070);
  perform create_billing_note(v_h, '[{"item_name":"งวดที่ 1","quantity":1,"unit_price":1000}]');
  assert pg_temp.err(format('select create_billing_note(%L::jsonb, %L::jsonb)', v_h,
    '[{"item_name":"งวดที่ 1","quantity":1,"unit_price":1000}]')) <> '', 'check8: duplicate installment refused';
end $$;

select 'all 053 checks passed' as result;

rollback;
