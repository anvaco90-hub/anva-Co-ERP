-- Checks for migration 059 (pay_expense / cancel_expense_payment).
-- Run the whole file in the Supabase SQL editor after 057, 058, 059.
-- All checks run in ONE statement that always ends by raising an exception, so every test row is rolled back
-- whatever transaction mode the editor uses.
-- Success = the error message "OK: all 059 checks passed (test data rolled back)".
-- Failure = any other message, naming the check (e.g. "check2: wht sum").
-- Test EXPs are made with create_expense (058), so each non-PO EXP has its AP JV (Dr expense / Cr ap_trade).

create or replace function pg_temp.jv_amt(p_jv uuid, p_code text, p_side text) returns numeric language sql as $$
  select coalesce(sum(case when p_side = 'dr' then l.debit else l.credit end), 0)
  from journal_entry_lines l join chart_of_accounts a on a.id = l.account_id
  where l.journal_entry_id = p_jv and a.account_code = p_code;
$$;
-- runs p_sql, returns the error message ('' when it did not raise)
create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;
-- a non-PO EXP of one line (p_price), tax type p_tax (vat 7%), WHT p_wht % with form p_form
create or replace function pg_temp.mk_exp(p_price numeric, p_tax text, p_wht numeric, p_form text) returns uuid
language sql as $$
  select (create_expense(
    jsonb_build_object('tax_type', p_tax, 'vat_rate', 7, 'wht_rate', p_wht, 'wht_form', p_form,
                       'description', 'TEST-059 ค่าใช้จ่าย'),
    jsonb_build_array(jsonb_build_object('item_name', 'TEST-059', 'quantity', 1, 'unit_price', p_price)))).id;
$$;
create or replace function pg_temp.pay_status(p_id uuid) returns text language sql as $$
  select pay_status from expenses_with_payment where id = p_id;
$$;
-- net Dr - Cr on account p_code over the EXP's AP JV and all its payment JVs (reversals included)
create or replace function pg_temp.ap_net(p_exp uuid, p_code text) returns numeric language sql as $$
  select coalesce(sum(l.debit - l.credit), 0)
  from journal_entry_lines l
  join chart_of_accounts a on a.id = l.account_id and a.account_code = p_code
  join journal_entries j on j.id = l.journal_entry_id and j.accounting_status <> 'ยกเลิก'
  where (j.reference_type = 'EXP' and j.reference_id = p_exp)
     or (j.reference_type = 'PAY' and j.reference_id in
          (select id from payment_transactions where document_type = 'EXP' and document_id = p_exp));
$$;

do $$
declare
  v_ap text := acct_role_code('ap_trade');
  v_p3 text := acct_role_code('wht_payable_pnd3');
  v_adv text := acct_role_code('employee_advance_payable');
  v_bank uuid; v_bank_code text;
  v_cash uuid; v_cash_code text;
  v_e uuid;
  v_pt payment_transactions%rowtype;
  v_pt2 payment_transactions%rowtype;
  v_vendor uuid;
  v_po uuid;
  v_po_pt uuid;
  v_rev uuid;
begin
  select c.id, a.account_code into v_bank, v_bank_code
  from company_payment_accounts c join chart_of_accounts a on a.id = c.account_id
  where c.kind = 'bank' and c.is_active order by c.sort_order limit 1;
  select c.id, a.account_code into v_cash, v_cash_code
  from company_payment_accounts c join chart_of_accounts a on a.id = c.account_id
  where c.kind = 'cash' and c.is_active order by c.sort_order limit 1;
  assert v_bank is not null and v_cash is not null, 'setup: need one active cash and one active bank payment account';

  -- 1. one full payment by transfer: 1000 + 70 VAT, WHT 3% = 30 (ภ.ง.ด.3)
  --    -> Dr ap 1070 / Cr bank 1040 / Cr pnd3 30; PV no; status ชำระเงินแล้ว; AP of the EXP nets to 0
  v_e := pg_temp.mk_exp(1000, 'vat_excluded', 3, 'WHT_3');
  assert (select total_amount = 1070 and wht_amount = 30 from expenses where id = v_e), 'setup: create_expense amounts';
  assert pg_temp.pay_status(v_e) = 'รอชำระเงิน', 'check1: unpaid status';
  v_pt := pay_expense(v_e, 1070, current_date, 'transfer', v_bank, 'REF-1', null, '["slip.png"]', null);
  assert v_pt.transaction_no like 'PV' || to_char(current_date, 'YYYYMM') || '____', 'check1: PV number';
  assert v_pt.document_type = 'EXP' and v_pt.document_id = v_e, 'check1: document';
  assert v_pt.amount_paid = 1040 and v_pt.wht_amount = 30, 'check1: amount_paid / wht';
  assert v_pt.payment_stage = 'full' and v_pt.payment_method = 'transfer' and v_pt.status = 'active', 'check1: stage/method/status';
  assert v_pt.slip_keys = '["slip.png"]'::jsonb, 'check1: slip keys';
  assert pg_temp.jv_amt(v_pt.journal_entry_id, v_ap, 'dr') = 1070, 'check1: Dr ap_trade';
  assert pg_temp.jv_amt(v_pt.journal_entry_id, v_bank_code, 'cr') = 1040, 'check1: Cr bank';
  assert pg_temp.jv_amt(v_pt.journal_entry_id, v_p3, 'cr') = 30, 'check1: Cr pnd3';
  assert (select sum(debit) - sum(credit) from journal_entry_lines where journal_entry_id = v_pt.journal_entry_id) = 0,
    'check1: balanced';
  assert (select accounting_status from journal_entries where id = v_pt.journal_entry_id) = 'อนุมัติแล้ว', 'check1: JV approved';
  assert (select count(*) from tax_records where journal_entry_id = v_pt.journal_entry_id
          and tax_type = 'WHT_3' and base_amount = 1000 and wht_amount = 30) = 1, 'check1: WHT tax record';
  assert pg_temp.pay_status(v_e) = 'ชำระเงินแล้ว', 'check1: paid status';
  assert (select remaining_amount from expenses_with_payment where id = v_e) = 0, 'check1: remaining 0';
  assert pg_temp.ap_net(v_e, v_ap) = 0, 'check1: ap_trade of the EXP nets to 0';

  -- 2. three installments 30% / 30% / rest by cash; WHT sums exactly to the document WHT
  --    1234.56 + 86.42 = 1320.98, WHT 37.04 -> 396.29 (wht 11.11), 396.29 (11.11), 528.40 (14.82)
  v_e := pg_temp.mk_exp(1234.56, 'vat_excluded', 3, 'WHT_3');
  assert (select total_amount = 1320.98 and wht_amount = 37.04 from expenses where id = v_e), 'setup: check2 amounts';
  v_pt := pay_expense(v_e, 396.29, current_date, 'cash', v_cash, null, null, '[]', null);
  assert v_pt.wht_amount = 11.11 and v_pt.amount_paid = 385.18 and v_pt.payment_stage = 'installment', 'check2: 1st';
  assert pg_temp.jv_amt(v_pt.journal_entry_id, v_cash_code, 'cr') = 385.18, 'check2: Cr cash';
  assert pg_temp.pay_status(v_e) = 'ชำระบางส่วน', 'check2: partial 1';
  v_pt := pay_expense(v_e, 396.29, current_date, 'cash', v_cash, null, null, '[]', null);
  assert v_pt.wht_amount = 11.11, 'check2: 2nd wht';
  assert pg_temp.pay_status(v_e) = 'ชำระบางส่วน', 'check2: partial 2';
  v_pt := pay_expense(v_e, 528.40, current_date, 'cash', v_cash, null, null, '[]', null);
  assert v_pt.wht_amount = 14.82 and v_pt.payment_stage = 'full', 'check2: 3rd takes the rest';
  assert (select sum(wht_amount) from payment_transactions where document_type = 'EXP' and document_id = v_e) = 37.04,
    'check2: wht sum';
  assert (select sum(t.wht_amount) from tax_records t join payment_transactions p on p.journal_entry_id = t.journal_entry_id
          where p.document_type = 'EXP' and p.document_id = v_e) = 37.04, 'check2: tax records sum';
  assert pg_temp.pay_status(v_e) = 'ชำระเงินแล้ว', 'check2: paid';
  -- WHT bases: 370.36 + 370.36 + rest 493.84 (proportional would be 493.83) = subtotal 1234.56
  assert v_pt.tax_base_amount = 493.84, 'check2: closing base takes the rest';
  assert (select sum(tax_base_amount) from payment_transactions where document_type = 'EXP' and document_id = v_e) = 1234.56,
    'check2: bases sum to subtotal';
  assert (select sum(t.base_amount) from tax_records t join payment_transactions p on p.journal_entry_id = t.journal_entry_id
          where p.document_type = 'EXP' and p.document_id = v_e) = 1234.56, 'check2: tax record bases sum';
  assert pg_temp.ap_net(v_e, v_ap) = 0, 'check2: ap_trade nets to 0';

  -- 3. payment account kind must match the method
  v_e := pg_temp.mk_exp(100, 'vat_exempt', 0, null);
  assert pg_temp.err(format('select pay_expense(%L, 50, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_bank))
    like '%ไม่ตรงกับวิธีชำระ%', 'check3: cash with bank account';
  assert pg_temp.err(format('select pay_expense(%L, 50, current_date, ''transfer'', %L, null, null, ''[]'', null)', v_e, v_cash))
    like '%ไม่ตรงกับวิธีชำระ%', 'check3: transfer with cash account';
  assert pg_temp.err(format('select pay_expense(%L, 50, current_date, ''transfer'', null, null, null, ''[]'', null)', v_e))
    <> '', 'check3: transfer without account';
  -- pay date before the EXP date is refused
  assert pg_temp.err(format('select pay_expense(%L, 50, current_date - 1, ''transfer'', %L, null, null, ''[]'', null)', v_e, v_bank))
    like 'วันที่จ่ายเงินต้องไม่ก่อนวันที่เอกสาร%', 'check3: pay date before EXP date';

  -- 4. no slip is fine
  v_pt := pay_expense(v_e, 100, current_date, 'transfer', v_bank, null, null, '[]', null);
  assert v_pt.slip_keys = '[]'::jsonb and v_pt.amount_paid = 100, 'check4: no slip';

  -- 5. employee advance -> Cr employee_advance_payable; an account id is refused
  v_e := pg_temp.mk_exp(500, 'vat_exempt', 0, null);
  assert pg_temp.err(format('select pay_expense(%L, 500, current_date, ''employee_advance'', %L, null, null, ''[]'', ''สมชาย'')',
    v_e, v_cash)) <> '', 'check5: account with employee_advance';
  v_pt := pay_expense(v_e, 500, current_date, 'employee_advance', null, null, null, '[]', 'สมชาย');
  assert v_pt.payment_method = 'employee_advance', 'check5: method';
  assert pg_temp.jv_amt(v_pt.journal_entry_id, v_adv, 'cr') = 500, 'check5: Cr employee_advance_payable';
  assert pg_temp.jv_amt(v_pt.journal_entry_id, v_ap, 'dr') = 500, 'check5: Dr ap_trade';
  assert pg_temp.err(format('select pay_expense(%L, 1, current_date, ''employee_advance'', null, null, null, ''[]'', '' '')', v_e))
    = 'กรุณาระบุชื่อผู้สำรองจ่าย', 'check5: payer required';
  assert (select payment_source = 'advance_payment' and reimbursement_status = 'รอคืนเงินสำรองจ่าย'
                 and advance_payer_name = 'สมชาย' from expenses where id = v_e), 'check5: reimbursement fields set';
  -- cancel reverts the reimbursement fields
  perform cancel_expense_payment(v_pt.id, 'TEST-059 ยกเลิกสำรองจ่าย');
  assert (select payment_source = 'company_bank' and reimbursement_status = 'none' and advance_payer_name is null
          from expenses where id = v_e), 'check5: reimbursement fields reverted';
  -- an advance already paid back to the employee cannot be cancelled
  v_pt := pay_expense(v_e, 500, current_date, 'employee_advance', null, null, null, '[]', 'สมชาย');
  update expenses set reimbursement_status = 'คืนเงินแล้ว' where id = v_e;
  assert pg_temp.err(format('select cancel_expense_payment(%L, ''x'')', v_pt.id)) like 'คืนเงินสำรองจ่ายแล้ว%',
    'check5: cancel refused after reimbursement';
  -- two advances before reimbursement are fine; a further advance after it is refused (no double reimbursement).
  -- Fresh EXP with 200 still unpaid, so only the reimbursement status can cause the refusal.
  v_e := pg_temp.mk_exp(500, 'vat_exempt', 0, null);
  perform pay_expense(v_e, 200, current_date, 'employee_advance', null, null, null, '[]', 'สมชาย');
  perform pay_expense(v_e, 100, current_date, 'employee_advance', null, null, null, '[]', 'สมชาย');
  assert (select count(*) from payment_transactions where document_type = 'EXP' and document_id = v_e
          and payment_method = 'employee_advance' and status = 'active') = 2, 'check5: second advance before reimbursement ok';
  update expenses set reimbursement_status = 'คืนเงินแล้ว' where id = v_e;
  assert pg_temp.err(format('select pay_expense(%L, 100, current_date, ''employee_advance'', null, null, null, ''[]'', ''สมชาย'')', v_e))
    like 'คืนเงินสำรองจ่ายของเอกสารนี้แล้ว%', 'check5: advance after reimbursement refused';
  assert pg_temp.err(format('select pay_expense(%L, 100, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    = '', 'check5: cash payment after reimbursement still allowed';

  -- 6. refused: over remaining, 0 / negative, cancelled EXP, legacy EXP, EXP without AP JV, PO-linked EXP
  v_e := pg_temp.mk_exp(100, 'vat_excluded', 0, null);
  assert pg_temp.err(format('select pay_expense(%L, 107.01, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    like 'ยอดชำระเกินยอดคงเหลือ%', 'check6: over remaining';
  assert pg_temp.err(format('select pay_expense(%L, 0, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    = 'ยอดชำระต้องมากกว่า 0', 'check6: zero';
  assert pg_temp.err(format('select pay_expense(%L, -5, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    = 'ยอดชำระต้องมากกว่า 0', 'check6: negative';
  perform cancel_expense(v_e, 'TEST-059 ยกเลิก EXP');
  assert pg_temp.err(format('select pay_expense(%L, 10, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    = 'EXP ถูกยกเลิกแล้ว', 'check6: cancelled EXP';
  v_e := pg_temp.mk_exp(100, 'vat_excluded', 0, null);
  update expenses set is_legacy = true where id = v_e;
  assert pg_temp.err(format('select pay_expense(%L, 10, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    like 'EXP รูปแบบเดิม%', 'check6: legacy EXP';
  v_e := pg_temp.mk_exp(100, 'vat_excluded', 0, null);
  update expenses set journal_entry_id = null where id = v_e;
  assert pg_temp.err(format('select pay_expense(%L, 10, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    like 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้%', 'check6: EXP without AP JV';
  -- old-form payment row on an EXP without AP JV: cancel refuses (its JV is the whole expense posting)
  insert into payment_transactions (transaction_no, document_type, document_id, document_no, payment_channel,
                                    payment_method, amount, amount_paid)
  values ('TEST-059-PT-' || gen_random_uuid(), 'EXP', v_e, 'TEST-059-OLD', 'โอนเงิน', 'transfer', 10, 10)
  returning id into v_po_pt;
  assert pg_temp.err(format('select cancel_expense_payment(%L, ''x'')', v_po_pt)) like 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้%',
    'check6: cancel refuses payment of EXP without AP JV';
  -- PO 1000 vat_excluded (grand_total 1070), as 058 checks build it
  insert into vendors (vendor_code, vendor_name) values ('TEST-059-' || gen_random_uuid(), 'TEST-059 ผู้ขาย')
  returning id into v_vendor;
  insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, subtotal, tax_type, vat_rate, vat_amount, status)
  values ('TEST-059-PO-' || gen_random_uuid(), v_vendor, 1000, 1070, 1000, 'vat_excluded', 7, 70, 'open')
  returning id into v_po;
  v_e := (create_expense(jsonb_build_object('po_id', v_po, 'tax_type', 'vat_excluded', 'vat_rate', 7),
          '[{"item_name":"TEST-059 PO","quantity":1,"unit_price":1000}]')).id;
  assert pg_temp.err(format('select pay_expense(%L, 10, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    like '%จ่ายเงินผ่าน PO%', 'check6: PO-linked EXP';
  -- a dashboard PO payment (document_type 'EXP' + PO id) is not an EXP payment: cancel refuses it
  insert into payment_transactions (transaction_no, document_type, document_id, document_no, payment_channel,
                                    payment_method, amount, amount_paid)
  values ('TEST-059-PT-' || gen_random_uuid(), 'EXP', v_po, 'TEST-059-PO', 'โอนเงิน', 'transfer', 100, 100)
  returning id into v_po_pt;
  assert pg_temp.err(format('select cancel_expense_payment(%L, ''x'')', v_po_pt)) = 'ไม่พบรายการจ่ายเงินของ EXP',
    'check6: cancel refuses PO-keyed payment';

  -- 7. second payment beyond what is left is refused; the EXP row is locked with FOR UPDATE
  v_e := pg_temp.mk_exp(1000, 'vat_exempt', 0, null);
  perform pay_expense(v_e, 600, current_date, 'cash', v_cash, null, null, '[]', null);
  assert pg_temp.err(format('select pay_expense(%L, 600, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    like 'ยอดชำระเกินยอดคงเหลือ%', 'check7: second payment over remaining';
  assert pg_get_functiondef('public.pay_expense(uuid, numeric, date, text, uuid, text, text, jsonb, text)'::regprocedure)
    ilike '%for update%', 'check7: for update';

  -- 8. cancel a payment: the JV (approved on payment) is reversed, WHT record voided, remaining restored; twice refused;
  --    an approved JV gets a reversing JV
  v_e := pg_temp.mk_exp(1000, 'vat_excluded', 3, 'WHT_3');
  v_pt := pay_expense(v_e, 535, current_date, 'transfer', v_bank, null, null, '[]', null);
  assert v_pt.wht_amount = 15, 'check8: wht 15';
  assert pg_temp.err(format('select cancel_expense_payment(%L, '' '')', v_pt.id)) <> '', 'check8: reason required';
  perform cancel_expense_payment(v_pt.id, 'TEST-059 ยกเลิก');
  assert (select accounting_status from journal_entries where id = v_pt.journal_entry_id) = 'อนุมัติแล้ว'
    and exists (select 1 from journal_entries where reference_type = 'PAY' and reference_id = v_pt.id and id <> v_pt.journal_entry_id
                and accounting_status = 'อนุมัติแล้ว'), 'check8: JV reversed';
  assert not exists (select 1 from tax_records where journal_entry_id = v_pt.journal_entry_id and status <> 'ยกเลิก'),
    'check8: WHT record voided';
  select * into v_pt2 from payment_transactions where id = v_pt.id;
  assert v_pt2.status = 'cancelled' and v_pt2.cancelled_at is not null and v_pt2.cancel_reason = 'TEST-059 ยกเลิก',
    'check8: payment cancelled';
  assert (select remaining_amount from expenses_with_payment where id = v_e) = 1070, 'check8: remaining restored';
  assert pg_temp.pay_status(v_e) = 'รอชำระเงิน', 'check8: unpaid again';
  assert pg_temp.err(format('select cancel_expense_payment(%L, ''again'')', v_pt.id)) = 'รายการจ่ายเงินนี้ถูกยกเลิกแล้ว',
    'check8: cancel twice';

  v_pt := pay_expense(v_e, 1070, current_date, 'transfer', v_bank, null, null, '[]', null);
  assert v_pt.wht_amount = 30, 'check8: full WHT after cancel';
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_pt.journal_entry_id;
  perform cancel_expense_payment(v_pt.id, 'TEST-059 ยกเลิกหลังอนุมัติ');
  select id into strict v_rev from journal_entries
  where reference_type = 'PAY' and reference_id = v_pt.id and id <> v_pt.journal_entry_id;
  assert pg_temp.jv_amt(v_rev, v_ap, 'cr') = 1070, 'check8: reversing Cr ap_trade';
  assert pg_temp.jv_amt(v_rev, v_bank_code, 'dr') = 1040, 'check8: reversing Dr bank';
  assert pg_temp.jv_amt(v_rev, v_p3, 'dr') = 30, 'check8: reversing Dr pnd3';
  assert (select accounting_status from journal_entries where id = v_pt.journal_entry_id) = 'อนุมัติแล้ว',
    'check8: approved JV untouched';
  assert pg_temp.pay_status(v_e) = 'รอชำระเงิน', 'check8: unpaid after reversal';
  assert pg_temp.ap_net(v_e, v_ap) = -1070, 'check8: AP back to the full debt';

  -- 9. ภ.ง.ด.53 role not set + EXP with WHT_53 -> refused
  v_e := pg_temp.mk_exp(1000, 'vat_excluded', 3, 'WHT_53');
  delete from accounting_account_roles where role_key = 'wht_payable_pnd53';
  assert pg_temp.err(format('select pay_expense(%L, 1070, current_date, ''transfer'', %L, null, null, ''[]'', null)', v_e, v_bank))
    like 'ยังไม่ได้ตั้งค่าบัญชี%', 'check9: pnd53 role missing';

  raise exception 'OK: all 059 checks passed (test data rolled back)';
end $$;
