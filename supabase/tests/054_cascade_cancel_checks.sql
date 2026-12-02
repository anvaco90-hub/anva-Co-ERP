-- Checks for migration 054 (cascade cancel of QT -> BL -> INV -> CN, no CN required first).
-- Run the whole file in the Supabase SQL editor after 050-054.
-- All checks run in ONE statement that always ends by raising an exception, so every test row is rolled back.
-- Success = the error message "OK: all 054 checks passed (test data rolled back)".
-- Failure = any other message, naming the check (e.g. "check2: BL back to รอเก็บเงิน").

-- net Dr - Cr per account over the still-active JVs of the given references (0 everywhere = fully reversed)
create or replace function pg_temp.open_net(p_refs uuid[]) returns numeric language sql as $$
  select coalesce(sum(abs(n)), 0) from (
    select sum(l.debit - l.credit) as n
    from journal_entries j join journal_entry_lines l on l.journal_entry_id = j.id
    where j.reference_id = any(p_refs) and j.accounting_status <> 'ยกเลิก'
    group by l.account_id
  ) t;
$$;
create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;
-- a CN on an INV, as createCreditNote writes it: pending JV Dr revenue + Dr 2130-01 / Cr 1110-02
create or replace function pg_temp.mk_cn(p_inv tax_receipts) returns credit_notes language plpgsql as $$
declare
  v_jv uuid;
  v_cn credit_notes;
begin
  insert into journal_entries (entry_no, entry_date, reference_type, reference_id, description, accounting_status)
  values (generate_journal_entry_no(current_date, 'JV'), current_date, 'CN', p_inv.id, 'TEST-054 CN', 'รอดำเนินการ')
  returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values
    (v_jv, sales_billing_account_id('4110-02'), p_inv.subtotal, 0),
    (v_jv, sales_billing_account_id('2130-01'), p_inv.vat_amount, 0),
    (v_jv, sales_billing_account_id('1110-02'), 0, p_inv.total_amount);
  insert into credit_notes (cn_no, invoice_id, tax_receipt_id, subtotal, vat_amount, total_amount, journal_entry_id, status)
  values ('TEST-054-CN-' || gen_random_uuid(), p_inv.billing_id, p_inv.id, p_inv.subtotal, p_inv.vat_amount,
          p_inv.total_amount, v_jv, 'ออกแล้ว')
  returning * into v_cn;
  update journal_entries set reference_id = v_cn.id where id = v_jv;
  return v_cn;
end $$;

do $$
declare
  v_bl sales_invoices%rowtype;
  v_inv tax_receipts%rowtype;
  v_cn credit_notes%rowtype;
  v_qt uuid;
  v_seq text;
begin
  -- 1. INV with a CN: preview cancels INV and its CN, nothing blocked
  v_bl := create_billing_note(
    '{"customer_name":"TEST-054 ลูกค้า","sale_type":"project","vat_point":"inv","tax_type":"vat_excluded"}',
    '[{"item_name":"ติดตั้ง","quantity":1,"unit_price":1000}]');
  v_inv := create_tax_receipt(v_bl.id, current_date, current_date, '1110-02', 0, '["slip.png"]', null);
  v_cn := pg_temp.mk_cn(v_inv);
  select string_agg(doc_type || ':' || action, ',' order by ord) into v_seq
  from cancel_sales_document('INV', v_inv.id, null, true) with ordinality as t(doc_type, doc_id, doc_no, action, ord);
  assert v_seq = 'INV:cancel,CN:cancel', 'check1: preview ' || coalesce(v_seq, 'null');

  -- 2. cancel INV: INV + CN cancelled and reversed, BL back to รอเก็บเงิน and can take a new INV
  perform cancel_sales_document('INV', v_inv.id, 'TEST-054', false);
  assert (select status from tax_receipts where id = v_inv.id) = 'ยกเลิก', 'check2: INV cancelled';
  assert (select cancel_reason from tax_receipts where id = v_inv.id) = 'TEST-054', 'check2: INV reason';
  assert (select status from credit_notes where id = v_cn.id) = 'ยกเลิก', 'check2: CN cancelled';
  assert pg_temp.open_net(array[v_inv.id, v_cn.id]) = 0, 'check2: INV + CN journals reversed';
  assert not exists (select 1 from tax_records where document_no = v_inv.receipt_no and status <> 'ยกเลิก'),
    'check2: INV OUTPUT_VAT cancelled';
  select * into v_bl from sales_invoices where id = v_bl.id;
  assert v_bl.status = 'รอเก็บเงิน', 'check2: BL back to รอเก็บเงิน';
  assert coalesce(v_bl.paid_amount, 0) = 0 and v_bl.remaining_amount = v_bl.total_amount, 'check2: BL amounts reset';
  v_inv := create_tax_receipt(v_bl.id, current_date, current_date, '1110-02', 0, '["slip.png"]', null);
  assert v_inv.status = 'ออกแล้ว', 'check2: new INV on the same BL';

  -- 3. cancel QT with BL -> INV (approved JV) -> CN: every doc cancelled, order QT, BL, INV, CN, all journals net 0
  insert into quotations (quotation_no, customer_name, type, subtotal, vat_rate, vat_amount,
                          total_amount, grand_total, status, payment_plan, vat_point)
  values ('TEST-054-QT-' || gen_random_uuid(), 'TEST-054 ลูกค้า', 'project', 1000, 7, 70,
          1070, 1070, 'approved', 'single', 'inv')
  returning id into v_qt;
  v_bl := create_billing_note(
    jsonb_build_object('quotation_id', v_qt, 'installment_seq', 1, 'customer_name', 'TEST-054 ลูกค้า',
                       'vat_point', 'inv', 'subtotal', 1000, 'vat_amount', 70, 'total_amount', 1070),
    '[{"item_name":"งวดที่ 1","quantity":1,"unit_price":1000}]');
  v_inv := create_tax_receipt(v_bl.id, current_date, current_date, '1110-02', 0, '["slip.png"]', null);
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_inv.journal_entry_id;
  v_cn := pg_temp.mk_cn(v_inv);
  select string_agg(doc_type || ':' || action, ',' order by ord) into v_seq
  from cancel_sales_document('QT', v_qt, null, true) with ordinality as t(doc_type, doc_id, doc_no, action, ord);
  assert v_seq = 'QT:cancel,BL:cancel,INV:cancel,CN:cancel', 'check3: preview ' || coalesce(v_seq, 'null');
  perform cancel_sales_document('QT', v_qt, 'TEST-054', false);
  assert (select status from quotations where id = v_qt) = 'cancelled', 'check3: QT';
  assert (select status from sales_invoices where id = v_bl.id) = 'ยกเลิก', 'check3: BL';
  assert (select status from tax_receipts where id = v_inv.id) = 'ยกเลิก', 'check3: INV';
  assert (select status from credit_notes where id = v_cn.id) = 'ยกเลิก', 'check3: CN';
  assert pg_temp.open_net(array[v_bl.id, v_inv.id, v_cn.id]) = 0, 'check3: all journals net 0';
  assert exists (select 1 from journal_entries where reference_id = v_inv.id and description like 'กลับรายการ%'),
    'check3: approved INV JV reversed by a new JV';

  -- 4. cash INV can be cancelled
  v_inv := create_cash_tax_receipt(
    jsonb_build_object('customer_name', 'TEST-054 ลูกค้า', 'sale_type', 'product', 'tax_type', 'vat_excluded',
                       'issue_date', current_date, 'received_date', current_date),
    '[{"item_name":"แผง","quantity":1,"unit_price":1000}]', '1110-02', 0, '["slip.png"]');
  perform cancel_sales_document('INV', v_inv.id, 'TEST-054', false);
  assert (select status from tax_receipts where id = v_inv.id) = 'ยกเลิก', 'check4: cash INV cancelled';
  assert pg_temp.open_net(array[v_inv.id]) = 0, 'check4: cash INV journal reversed';
  assert not exists (select 1 from tax_records where document_no = v_inv.receipt_no and status <> 'ยกเลิก'),
    'check4: OUTPUT_VAT cancelled';

  -- 5. filed output VAT still blocks
  v_inv := create_cash_tax_receipt(
    jsonb_build_object('customer_name', 'TEST-054 ลูกค้า', 'sale_type', 'product', 'tax_type', 'vat_excluded',
                       'issue_date', current_date, 'received_date', current_date),
    '[{"item_name":"แผง","quantity":1,"unit_price":1000}]', '1110-02', 0, '["slip.png"]');
  update tax_records set status = 'ยื่นภาษีแล้ว' where document_no = v_inv.receipt_no;
  assert (select action from cancel_sales_document('INV', v_inv.id, null, true) where doc_id = v_inv.id) = 'block',
    'check5: preview block';
  assert pg_temp.err(format('select cancel_sales_document(%L, %L::uuid, %L, false)', 'INV', v_inv.id, 'x'))
    = 'ภาษีขายยื่นแล้ว ต้องออกใบลดหนี้: ' || v_inv.receipt_no, 'check5: filed VAT refused';
  assert (select status from tax_receipts where id = v_inv.id) = 'ออกแล้ว', 'check5: INV untouched';

  raise exception 'OK: all 054 checks passed (test data rolled back)';
end $$;
