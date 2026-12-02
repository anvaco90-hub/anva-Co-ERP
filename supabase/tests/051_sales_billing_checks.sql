-- Checks for migration 051 (sales billing posting + cascade cancel).
-- Run whole file in the Supabase SQL editor. Seeds its own data and ends in ROLLBACK.
-- Needs only chart_of_accounts codes 1130-01, 2130-01, 2130-02, 1160-01, 4110-01, 4110-02, 4120-01, 1110-02.

begin;

create temp table _ids (k text primary key, v uuid) on commit drop;

-- amount on one side ('dr' | 'cr') of a JV for an account code
create function pg_temp.jv_amt(p_jv uuid, p_code text, p_side text) returns numeric language sql as $$
  select coalesce(sum(case when p_side = 'dr' then l.debit else l.credit end), 0)
  from journal_entry_lines l join chart_of_accounts a on a.id = l.account_id
  where l.journal_entry_id = p_jv and a.account_code = p_code;
$$;
create function pg_temp.id(p_k text) returns uuid language sql as $$ select v from _ids where k = p_k $$;

-- seed: customer, QT project 107,000 with 2 installments 50/50, QT product
do $$
declare v_cust uuid; v_qt uuid; v_qt2 uuid; v_i1 uuid; v_i2 uuid;
begin
  insert into customers (customer_name) values ('TEST-051 ลูกค้า') returning id into v_cust;
  insert into quotations (quotation_no, customer_id, customer_name, type, subtotal, vat_rate, vat_amount,
                          total_amount, grand_total, status, payment_plan, vat_point)
  values ('TEST-051-QT1-' || gen_random_uuid(), v_cust, 'TEST-051 ลูกค้า', 'project', 100000, 7, 7000,
          107000, 107000, 'approved', 'installments', 'inv')
  returning id into v_qt;
  insert into quotation_installments (quotation_id, seq, label, amount_type, amount_value)
  values (v_qt, 1, 'งวด 1', 'percent', 50) returning id into v_i1;
  insert into quotation_installments (quotation_id, seq, label, amount_type, amount_value)
  values (v_qt, 2, 'งวด 2', 'percent', 50) returning id into v_i2;
  insert into quotations (quotation_no, customer_id, customer_name, type, subtotal, vat_rate, vat_amount,
                          total_amount, grand_total, status, payment_plan, vat_point)
  values ('TEST-051-QT2-' || gen_random_uuid(), v_cust, 'TEST-051 ลูกค้า', 'product', 10000, 7, 700,
          10700, 10700, 'approved', 'single', 'bl')
  returning id into v_qt2;
  insert into _ids values ('cust', v_cust), ('qt', v_qt), ('qt2', v_qt2), ('i1', v_i1), ('i2', v_i2);
end $$;

-- 1. BL (vat_point inv) -> Dr 1130-01 53,500 / Cr 4110-02 50,000 / Cr 2130-02 3,500; no tax_records
do $$
declare v_bl uuid; v_jv uuid;
begin
  insert into sales_invoices (invoice_no, quotation_id, customer_id, installment_id, installment_seq, issue_date,
                              subtotal, vat_rate, vat_amount, total_amount, remaining_amount, status, vat_point, is_legacy)
  values ('TEST-051-BL1-' || gen_random_uuid(), pg_temp.id('qt'), pg_temp.id('cust'), pg_temp.id('i1'), 1, current_date,
          50000, 7, 3500, 53500, 53500, 'รอเก็บเงิน', 'inv', false)
  returning id into v_bl;
  insert into _ids values ('bl1', v_bl);

  select id into strict v_jv from journal_entries where reference_type = 'INV' and reference_id = v_bl;
  assert pg_temp.jv_amt(v_jv, '1130-01', 'dr') = 53500, 'check1: Dr 1130-01 53,500';
  assert pg_temp.jv_amt(v_jv, '4110-02', 'cr') = 50000, 'check1: Cr 4110-02 50,000';
  assert pg_temp.jv_amt(v_jv, '2130-02', 'cr') = 3500, 'check1: Cr 2130-02 3,500';
  assert pg_temp.jv_amt(v_jv, '2130-01', 'cr') = 0, 'check1: no 2130-01';
  assert (select count(*) from journal_entry_lines where journal_entry_id = v_jv) = 3, 'check1: 3 lines';
  assert not exists (select 1 from tax_records where journal_entry_id = v_jv), 'check1: no tax_records';
end $$;

-- 2. create_tax_receipt WHT 3% -> Dr 1110-02 52,000, Dr 1160-01 1,500 / Cr 1130-01 53,500;
--    Dr 2130-02 3,500 / Cr 2130-01 3,500; one OUTPUT_VAT row; BL เก็บเงินแล้ว
do $$
declare v_inv public.tax_receipts; v_bl sales_invoices%rowtype; v_jv journal_entries%rowtype;
begin
  v_inv := public.create_tax_receipt(pg_temp.id('bl1'), current_date, current_date, '1110-02', 3, '["slip-1.jpg"]'::jsonb, 'test');
  insert into _ids values ('inv1', v_inv.id);

  assert v_inv.receipt_no like 'IV' || to_char(current_date, 'YYYYMM') || '____', 'check2: receipt_no format';
  assert v_inv.wht_amount = 1500 and v_inv.net_received = 52000 and v_inv.total_amount = 53500, 'check2: amounts';
  select * into strict v_jv from journal_entries where id = v_inv.journal_entry_id;
  assert v_jv.reference_type = 'RC' and v_jv.reference_id = v_inv.id, 'check2: JV references RC / tax_receipts.id';
  assert v_jv.accounting_status = 'รอดำเนินการ', 'check2: JV pending';
  assert pg_temp.jv_amt(v_jv.id, '1110-02', 'dr') = 52000, 'check2: Dr bank 52,000';
  assert pg_temp.jv_amt(v_jv.id, '1160-01', 'dr') = 1500, 'check2: Dr 1160-01 1,500';
  assert pg_temp.jv_amt(v_jv.id, '1130-01', 'cr') = 53500, 'check2: Cr 1130-01 53,500';
  assert pg_temp.jv_amt(v_jv.id, '2130-02', 'dr') = 3500, 'check2: Dr 2130-02 3,500';
  assert pg_temp.jv_amt(v_jv.id, '2130-01', 'cr') = 3500, 'check2: Cr 2130-01 3,500';
  assert (select sum(debit) - sum(credit) from journal_entry_lines where journal_entry_id = v_jv.id) = 0, 'check2: balanced';
  assert (select count(*) from tax_records where journal_entry_id = v_jv.id and tax_type = 'OUTPUT_VAT'
            and document_no = v_inv.receipt_no and vat_amount = 3500 and base_amount = 50000) = 1, 'check2: one OUTPUT_VAT row';
  select * into v_bl from sales_invoices where id = pg_temp.id('bl1');
  assert v_bl.status = 'เก็บเงินแล้ว' and v_bl.paid_amount = 53500 and v_bl.remaining_amount = 0, 'check2: BL paid';
end $$;

-- 3. second create_tax_receipt on same BL raises
do $$
begin
  begin
    perform public.create_tax_receipt(pg_temp.id('bl1'), current_date, current_date, '1110-02', 3, '["slip-2.jpg"]'::jsonb, null);
    raise exception 'check3: expected error';
  exception when others then
    assert sqlerrm = 'BL นี้ออกใบเสร็จแล้ว', 'check3: wrong error: ' || sqlerrm;
  end;
end $$;

-- 4. cancel QT: preview lists INV as block; real call raises and leaves BL 2 รอเก็บเงิน
do $$
declare v_bl2 uuid;
begin
  insert into sales_invoices (invoice_no, quotation_id, customer_id, installment_id, installment_seq, issue_date,
                              subtotal, vat_rate, vat_amount, total_amount, remaining_amount, status, vat_point, is_legacy)
  values ('TEST-051-BL2-' || gen_random_uuid(), pg_temp.id('qt'), pg_temp.id('cust'), pg_temp.id('i2'), 2, current_date,
          50000, 7, 3500, 53500, 53500, 'รอเก็บเงิน', 'inv', false)
  returning id into v_bl2;
  insert into _ids values ('bl2', v_bl2);

  assert exists (select 1 from public.cancel_sales_document('QT', pg_temp.id('qt'), 'x', true) c
                 where c.doc_type = 'INV' and c.doc_id = pg_temp.id('inv1') and c.action = 'block'), 'check4: preview INV block';
  assert exists (select 1 from public.cancel_sales_document('QT', pg_temp.id('qt'), 'x', true) c
                 where c.doc_type = 'BL' and c.doc_id = v_bl2 and c.action = 'cancel'), 'check4: preview BL2 cancel';

  begin
    perform public.cancel_sales_document('QT', pg_temp.id('qt'), 'x');
    raise exception 'check4: expected error';
  exception when others then
    assert sqlerrm like 'ต้องออกใบลดหนี้ก่อน: %', 'check4: wrong error: ' || sqlerrm;
  end;
  assert (select status from sales_invoices where id = v_bl2) = 'รอเก็บเงิน', 'check4: BL2 unchanged';
  assert (select status from quotations where id = pg_temp.id('qt')) = 'approved', 'check4: QT unchanged';
end $$;

-- 5. cancel BL 2 -> BL ยกเลิก, its pending JV ยกเลิก, no reversing JV
do $$
declare v_jv uuid;
begin
  select id into strict v_jv from journal_entries where reference_type = 'INV' and reference_id = pg_temp.id('bl2');
  perform public.cancel_sales_document('BL', pg_temp.id('bl2'), 'x');
  assert (select status from sales_invoices where id = pg_temp.id('bl2')) = 'ยกเลิก', 'check5: BL2 cancelled';
  assert (select cancelled_at is not null and cancel_reason = 'x' from sales_invoices where id = pg_temp.id('bl2')), 'check5: cancel fields';
  assert (select accounting_status from journal_entries where id = v_jv) = 'ยกเลิก', 'check5: JV cancelled';
  assert (select count(*) from journal_entries where reference_type = 'INV' and reference_id = pg_temp.id('bl2')) = 1, 'check5: no reversal JV';
end $$;

-- 5b. approved JV -> reversing JV (lines swapped, dated today, prefixed), original unchanged
do $$
declare v_bl3 uuid; v_jv uuid; v_rev journal_entries%rowtype;
begin
  insert into sales_invoices (invoice_no, quotation_id, customer_id, installment_id, installment_seq, issue_date,
                              subtotal, vat_rate, vat_amount, total_amount, remaining_amount, status, vat_point, is_legacy)
  values ('TEST-051-BL3-' || gen_random_uuid(), pg_temp.id('qt'), pg_temp.id('cust'), pg_temp.id('i2'), 2, current_date - 40,
          50000, 7, 3500, 53500, 53500, 'รอเก็บเงิน', 'inv', false)
  returning id into v_bl3;
  select id into strict v_jv from journal_entries where reference_type = 'INV' and reference_id = v_bl3;
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv;

  perform public.cancel_sales_document('BL', v_bl3, 'x');
  assert (select accounting_status from journal_entries where id = v_jv) = 'อนุมัติแล้ว', 'check5b: original stays approved';
  select * into strict v_rev from journal_entries
  where reference_type = 'INV' and reference_id = v_bl3 and id <> v_jv;
  assert v_rev.entry_date = current_date, 'check5b: reversal dated today';
  assert v_rev.description like 'กลับรายการ %', 'check5b: reversal description';
  assert pg_temp.jv_amt(v_rev.id, '1130-01', 'cr') = 53500, 'check5b: Cr 1130-01';
  assert pg_temp.jv_amt(v_rev.id, '4110-02', 'dr') = 50000, 'check5b: Dr 4110-02';
  assert pg_temp.jv_amt(v_rev.id, '2130-02', 'dr') = 3500, 'check5b: Dr 2130-02';
  assert (select count(*) from journal_entry_lines where journal_entry_id = v_rev.id) = 3, 'check5b: 3 lines';
end $$;

-- 6. legacy BL (pre-posted the old way) + create_tax_receipt -> no 2130-02 lines, no new tax_records
do $$
declare v_bl uuid; v_old_jv uuid; v_inv public.tax_receipts; v_tax_before int;
begin
  insert into sales_invoices (invoice_no, customer_id, issue_date, subtotal, vat_rate, vat_amount, total_amount,
                              remaining_amount, status, vat_point, is_legacy)
  values ('TEST-051-LEG-' || gen_random_uuid(), pg_temp.id('cust'), current_date, 20000, 7, 1400, 21400,
          21400, 'ฉบับร่าง', 'inv', true)
  returning id into v_bl;
  -- simulate the old posting: JV + OUTPUT_VAT tax record already made
  insert into journal_entries (entry_no, entry_date, reference_type, reference_id, description, accounting_status)
  values ('TEST-051-LEGJV-' || gen_random_uuid(), current_date, 'INV', v_bl, 'legacy', 'รอดำเนินการ')
  returning id into v_old_jv;
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, base_amount, vat_amount, status, journal_entry_id)
  values ('OUTPUT_VAT', extract(month from current_date)::int, extract(year from current_date)::int, current_date,
          'TEST-051-LEG', 20000, 1400, 'รอยื่นภาษี', v_old_jv);
  -- legacy row that already has its JV: moving to รอเก็บเงิน is a no-op
  update sales_invoices set status = 'รอเก็บเงิน' where id = v_bl;
  assert (select count(*) from journal_entries where reference_type = 'INV' and reference_id = v_bl) = 1, 'check6: legacy with JV untouched';

  select count(*) into v_tax_before from tax_records;
  v_inv := public.create_tax_receipt(v_bl, current_date, current_date, '1110-02', 0, '["slip.jpg"]'::jsonb, null);
  assert (select count(*) from tax_records) = v_tax_before, 'check6: no new tax_records';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '2130-02', 'dr') + pg_temp.jv_amt(v_inv.journal_entry_id, '2130-02', 'cr') = 0, 'check6: no 2130-02';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '2130-01', 'cr') = 0, 'check6: no 2130-01';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1110-02', 'dr') = 21400, 'check6: Dr bank 21,400';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1130-01', 'cr') = 21400, 'check6: Cr AR 21,400';
end $$;

-- 7. BL vat_point bl (product QT) -> Cr 4120-01 + Cr 2130-01 + tax_records; its INV posts no VAT lines
do $$
declare v_bl uuid; v_no text; v_jv uuid; v_inv public.tax_receipts;
begin
  v_no := 'TEST-051-BLB-' || gen_random_uuid();
  insert into sales_invoices (invoice_no, quotation_id, customer_id, installment_seq, issue_date,
                              subtotal, vat_rate, vat_amount, total_amount, remaining_amount, status, vat_point, is_legacy)
  values (v_no, pg_temp.id('qt2'), pg_temp.id('cust'), 1, current_date,
          10000, 7, 700, 10700, 10700, 'รอเก็บเงิน', 'bl', false)
  returning id into v_bl;
  insert into _ids values ('blb', v_bl);
  select id into strict v_jv from journal_entries where reference_type = 'INV' and reference_id = v_bl;
  assert pg_temp.jv_amt(v_jv, '1130-01', 'dr') = 10700, 'check7: Dr AR';
  assert pg_temp.jv_amt(v_jv, '4120-01', 'cr') = 10000, 'check7: Cr 4120-01 (product)';
  assert pg_temp.jv_amt(v_jv, '2130-01', 'cr') = 700, 'check7: Cr 2130-01';
  assert pg_temp.jv_amt(v_jv, '2130-02', 'cr') = 0, 'check7: no 2130-02';
  assert (select count(*) from tax_records where journal_entry_id = v_jv and tax_type = 'OUTPUT_VAT'
            and document_no = v_no and document_date = current_date and vat_amount = 700) = 1, 'check7: BL tax record';

  v_inv := public.create_tax_receipt(v_bl, current_date, current_date, '1110-02', 0, '["slip.jpg"]'::jsonb, null);
  insert into _ids values ('invb', v_inv.id);
  assert not exists (select 1 from journal_entry_lines l join chart_of_accounts a on a.id = l.account_id
                     where l.journal_entry_id = v_inv.journal_entry_id and a.account_code in ('2130-01', '2130-02')), 'check7: INV no VAT lines';
  assert not exists (select 1 from tax_records where journal_entry_id = v_inv.journal_entry_id), 'check7: INV no tax_records';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1110-02', 'dr') = 10700, 'check7: Dr bank';
  assert pg_temp.jv_amt(v_inv.journal_entry_id, '1130-01', 'cr') = 10700, 'check7: Cr AR';
end $$;

-- 8. INV cannot be cancelled directly; empty slips raise
do $$
begin
  begin
    perform public.cancel_sales_document('INV', pg_temp.id('inv1'), 'x');
    raise exception 'check8: expected error';
  exception when others then
    assert sqlerrm like 'ต้องออกใบลดหนี้ก่อน: %', 'check8: wrong error: ' || sqlerrm;
  end;
  begin
    perform public.create_tax_receipt(pg_temp.id('bl2'), current_date, current_date, '1110-02', 0, '[]'::jsonb, null);
    raise exception 'check8: expected slip error';
  exception when others then
    assert sqlerrm = 'ต้องแนบสลิปอย่างน้อย 1 ไฟล์', 'check8: wrong error: ' || sqlerrm;
  end;
end $$;

-- 9. CN cancel restores the BL sub-ledger (undoes createCreditNote's remaining/status change)
do $$
declare v_cn uuid; v_cn_no text; v_jv uuid; v_bl uuid; v_cn2 uuid; v_cn2_no text;
begin
  -- 9a. CN on an INV-flow BL (BLB from check 7): simulate createCreditNote (approved JV, negative tax record, BL changes)
  v_cn_no := 'TEST-051-CN1-' || gen_random_uuid();
  insert into journal_entries (entry_no, entry_date, reference_type, reference_id, description, accounting_status)
  values ('TEST-051-CNJV-' || gen_random_uuid(), current_date, 'MANUAL', pg_temp.id('blb'), 'cn', 'รอดำเนินการ')
  returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit)
  select v_jv, id, 10000, 0 from chart_of_accounts where account_code = '4120-01'
  union all select v_jv, id, 700, 0 from chart_of_accounts where account_code = '2130-01'
  union all select v_jv, id, 0, 10700 from chart_of_accounts where account_code = '1110-02';
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv;
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, base_amount, vat_amount, status, journal_entry_id)
  values ('OUTPUT_VAT', extract(month from current_date)::int, extract(year from current_date)::int, current_date,
          v_cn_no, -10000, -700, 'รอยื่นภาษี', v_jv);
  insert into credit_notes (cn_no, invoice_id, tax_receipt_id, customer_id, subtotal, vat_amount, total_amount, refund_method, journal_entry_id)
  values (v_cn_no, pg_temp.id('blb'), pg_temp.id('invb'), pg_temp.id('cust'), 10000, 700, 10700, 'bank', v_jv)
  returning id into v_cn;
  update sales_invoices set remaining_amount = 0, status = 'ลดหนี้ครบถ้วน' where id = pg_temp.id('blb');

  perform public.cancel_sales_document('CN', v_cn, 'x');
  assert (select status from credit_notes where id = v_cn) = 'ยกเลิก', 'check9a: CN cancelled';
  assert (select status = 'เก็บเงินแล้ว' and remaining_amount = 0 from sales_invoices where id = pg_temp.id('blb')), 'check9a: BL back to เก็บเงินแล้ว';
  assert (select accounting_status from journal_entries where id = v_jv) = 'อนุมัติแล้ว', 'check9a: CN JV kept';
  assert (select count(*) from journal_entries where reference_type = 'MANUAL' and reference_id = pg_temp.id('blb')
            and description like 'กลับรายการ %') = 1, 'check9a: CN JV reversed';
  assert (select status from tax_records where document_no = v_cn_no) = 'ยกเลิก', 'check9a: CN tax record cancelled';

  -- 9b. legacy BL with two old-flow CNs (no INV): cancelling one restores remaining net of the other, status รอเก็บเงิน
  insert into sales_invoices (invoice_no, customer_id, issue_date, subtotal, vat_rate, vat_amount, total_amount,
                              remaining_amount, status, vat_point, is_legacy)
  values ('TEST-051-LEG2-' || gen_random_uuid(), pg_temp.id('cust'), current_date, 20000, 7, 1400, 21400,
          0, 'ลดหนี้ครบถ้วน', null, true)
  returning id into v_bl;
  v_cn2_no := 'TEST-051-CN2-' || gen_random_uuid();
  insert into credit_notes (cn_no, invoice_id, customer_id, subtotal, vat_amount, total_amount)
  values (v_cn2_no, v_bl, pg_temp.id('cust'), 10000, 700, 10700) returning id into v_cn2;
  insert into credit_notes (cn_no, invoice_id, customer_id, subtotal, vat_amount, total_amount)
  values ('TEST-051-CN3-' || gen_random_uuid(), v_bl, pg_temp.id('cust'), 5000, 350, 5350);

  perform public.cancel_sales_document('CN', v_cn2, 'x');
  assert (select status = 'รอเก็บเงิน' and remaining_amount = 16050 from sales_invoices where id = v_bl), 'check9b: BL remaining 21,400 - 5,350';
  assert not exists (select 1 from journal_entries where reference_type = 'INV' and reference_id = v_bl), 'check9b: no JV posted on restore';
end $$;

-- 10. legacy draft -> รอเก็บเงิน with no JV posts the old way (4110-01 / 2130-01 + tax record), ignoring vat_point
do $$
declare v_bl uuid; v_no text; v_jv uuid;
begin
  v_no := 'TEST-051-LEG3-' || gen_random_uuid();
  insert into sales_invoices (invoice_no, customer_id, issue_date, subtotal, vat_rate, vat_amount, total_amount,
                              remaining_amount, status, vat_point, is_legacy)
  values (v_no, pg_temp.id('cust'), current_date, 30000, 7, 2100, 32100, 32100, 'ฉบับร่าง', 'inv', true)
  returning id into v_bl;
  assert not exists (select 1 from journal_entries where reference_type = 'INV' and reference_id = v_bl), 'check10: draft posts nothing';
  update sales_invoices set status = 'รอเก็บเงิน' where id = v_bl;
  select id into strict v_jv from journal_entries where reference_type = 'INV' and reference_id = v_bl;
  assert pg_temp.jv_amt(v_jv, '1130-01', 'dr') = 32100, 'check10: Dr 1130-01';
  assert pg_temp.jv_amt(v_jv, '4110-01', 'cr') = 30000, 'check10: Cr 4110-01';
  assert pg_temp.jv_amt(v_jv, '2130-01', 'cr') = 2100, 'check10: Cr 2130-01';
  assert (select count(*) from journal_entry_lines where journal_entry_id = v_jv) = 3, 'check10: 3 lines';
  assert (select count(*) from tax_records where journal_entry_id = v_jv and tax_type = 'OUTPUT_VAT'
            and document_no = v_no and vat_amount = 2100) = 1, 'check10: OUTPUT_VAT row';
end $$;

-- 11. filed output VAT blocks cancel: preview shows block, real call raises and changes nothing
do $$
declare v_bl uuid; v_no text; v_jv uuid;
begin
  v_no := 'TEST-051-BLF-' || gen_random_uuid();
  insert into sales_invoices (invoice_no, customer_id, issue_date, subtotal, vat_rate, vat_amount, total_amount,
                              remaining_amount, status, vat_point, is_legacy)
  values (v_no, pg_temp.id('cust'), current_date, 10000, 7, 700, 10700, 10700, 'รอเก็บเงิน', 'bl', false)
  returning id into v_bl;
  insert into _ids values ('blf', v_bl);
  select id into strict v_jv from journal_entries where reference_type = 'INV' and reference_id = v_bl;
  update tax_records set status = 'ยื่นภาษีแล้ว' where journal_entry_id = v_jv;

  assert exists (select 1 from public.cancel_sales_document('BL', v_bl, 'x', true) c
                 where c.doc_id = v_bl and c.action = 'block'), 'check11: preview block';
  begin
    perform public.cancel_sales_document('BL', v_bl, 'x');
    raise exception 'check11: expected error';
  exception when others then
    assert sqlerrm = 'ภาษีขายยื่นแล้ว ต้องออกใบลดหนี้: ' || v_no, 'check11: wrong error: ' || sqlerrm;
  end;
  assert (select status from sales_invoices where id = v_bl) = 'รอเก็บเงิน', 'check11: BL unchanged';
  assert (select accounting_status from journal_entries where id = v_jv) = 'รอดำเนินการ', 'check11: JV unchanged';
  assert (select status from tax_records where journal_entry_id = v_jv) = 'ยื่นภาษีแล้ว', 'check11: tax record unchanged';
end $$;

-- 12. create_tax_receipt rejects a non cash/bank receive account
do $$
begin
  begin
    perform public.create_tax_receipt(pg_temp.id('blf'), current_date, current_date, '4110-02', 0, '["slip.jpg"]'::jsonb, null);
    raise exception 'check12: expected error';
  exception when others then
    assert sqlerrm = 'บัญชีรับเงินไม่ถูกต้อง', 'check12: wrong error: ' || sqlerrm;
  end;
end $$;

-- 13. cancel a BL whose INV is fully offset by active CNs -> status only: BL ยกเลิก, BL JV / INV / CN untouched;
--     the CN can then no longer be cancelled
do $$
declare v_bl_jv uuid; v_cn uuid; v_jv_count int;
begin
  insert into credit_notes (cn_no, invoice_id, tax_receipt_id, customer_id, subtotal, vat_amount, total_amount)
  values ('TEST-051-CN4-' || gen_random_uuid(), pg_temp.id('bl1'), pg_temp.id('inv1'), pg_temp.id('cust'), 50000, 3500, 53500)
  returning id into v_cn;
  update sales_invoices set remaining_amount = 0 where id = pg_temp.id('bl1');
  select id into strict v_bl_jv from journal_entries where reference_type = 'INV' and reference_id = pg_temp.id('bl1');
  select count(*) into v_jv_count from journal_entries;

  assert exists (select 1 from public.cancel_sales_document('BL', pg_temp.id('bl1'), 'x', true) c
                 where c.doc_id = pg_temp.id('bl1') and c.action = 'cancel'), 'check13: preview BL cancel';
  assert not exists (select 1 from public.cancel_sales_document('BL', pg_temp.id('bl1'), 'x', true) c
                     where c.action = 'block'), 'check13: preview no blockers';
  perform public.cancel_sales_document('BL', pg_temp.id('bl1'), 'x');
  assert (select status from sales_invoices where id = pg_temp.id('bl1')) = 'ยกเลิก', 'check13: BL cancelled';
  assert (select accounting_status from journal_entries where id = v_bl_jv) = 'รอดำเนินการ', 'check13: BL JV untouched';
  assert (select count(*) from journal_entries) = v_jv_count, 'check13: no reversal JV';
  assert (select status from tax_receipts where id = pg_temp.id('inv1')) = 'ออกแล้ว', 'check13: INV kept';
  assert (select status from credit_notes where id = v_cn) = 'ออกแล้ว', 'check13: CN kept';
  assert (select count(*) from tax_records where document_no = (select receipt_no from tax_receipts where id = pg_temp.id('inv1'))
            and status <> 'ยกเลิก') = 1, 'check13: INV tax record kept';

  begin
    perform public.cancel_sales_document('CN', v_cn, 'x');
    raise exception 'check13: expected CN cancel error';
  exception when others then
    assert sqlerrm = 'BL ถูกยกเลิกแล้ว ยกเลิกใบลดหนี้ไม่ได้', 'check13: wrong error: ' || sqlerrm;
  end;
end $$;

-- 14. create_tax_receipt refuses a BL already credited by a legacy CN (keyed on the BL) or with remaining <> total
do $$
declare v_bl uuid; v_bl2 uuid;
begin
  insert into sales_invoices (invoice_no, customer_id, issue_date, subtotal, vat_rate, vat_amount, total_amount,
                              remaining_amount, status, vat_point, is_legacy)
  values ('TEST-051-LEG4-' || gen_random_uuid(), pg_temp.id('cust'), current_date, 20000, 7, 1400, 21400,
          21400, 'รอเก็บเงิน', null, true)
  returning id into v_bl;
  insert into credit_notes (cn_no, invoice_id, customer_id, subtotal, vat_amount, total_amount)
  values ('TEST-051-CN5-' || gen_random_uuid(), v_bl, pg_temp.id('cust'), 1000, 70, 1070);
  begin
    perform public.create_tax_receipt(v_bl, current_date, current_date, '1110-02', 0, '["slip.jpg"]'::jsonb, null);
    raise exception 'check14: expected error';
  exception when others then
    assert sqlerrm = 'BL นี้มีใบลดหนี้แล้ว ออกใบเสร็จไม่ได้', 'check14: wrong error: ' || sqlerrm;
  end;

  insert into sales_invoices (invoice_no, customer_id, issue_date, subtotal, vat_rate, vat_amount, total_amount,
                              remaining_amount, status, vat_point, is_legacy)
  values ('TEST-051-LEG5-' || gen_random_uuid(), pg_temp.id('cust'), current_date, 20000, 7, 1400, 21400,
          20330, 'รอเก็บเงิน', null, true)
  returning id into v_bl2;
  begin
    perform public.create_tax_receipt(v_bl2, current_date, current_date, '1110-02', 0, '["slip.jpg"]'::jsonb, null);
    raise exception 'check14: expected remaining error';
  exception when others then
    assert sqlerrm = 'BL นี้มีใบลดหนี้แล้ว ออกใบเสร็จไม่ได้', 'check14: wrong error: ' || sqlerrm;
  end;
  assert not exists (select 1 from tax_receipts where billing_id in (v_bl, v_bl2)), 'check14: no INV created';
end $$;

-- 15. next_monthly_doc_no is not callable by anon / public
do $$
begin
  assert not has_function_privilege('anon', 'public.next_monthly_doc_no(text, date)', 'execute'), 'check15: anon has execute';
  assert has_function_privilege('authenticated', 'public.next_monthly_doc_no(text, date)', 'execute'), 'check15: authenticated lacks execute';
end $$;

select 'all 051 checks passed' as result;

rollback;
