-- Checks for migration 059 (pay_expense / cancel_expense_payment).
-- Run the whole file in the Supabase SQL editor after 057, 058, 059.
-- All checks run in ONE statement that always ends by raising an exception, so every test row is rolled back
-- whatever transaction mode the editor uses.
-- Success = the error message "OK: all 059 checks passed (test data rolled back)".
-- Failure = any other message, naming the check (e.g. "check2: wht sum").
-- Test EXPs are inserted directly (no PO, not legacy, no setup JV) so the amounts below are exact.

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
-- a non-PO EXP with the given amounts
create or replace function pg_temp.mk_exp(p_sub numeric, p_vat numeric, p_wht numeric, p_form text) returns uuid
language sql as $$
  insert into expenses (expense_no, description, expense_date, subtotal, vat_rate, vat_amount,
                        wht_rate, wht_amount, total_amount, wht_form)
  values ('TEST-059-' || gen_random_uuid(), 'TEST-059 ค่าใช้จ่าย', current_date, p_sub, 7, p_vat,
          case when p_wht > 0 then 3 else 0 end, p_wht, p_sub + p_vat, p_form)
  returning id;
$$;
create or replace function pg_temp.pay_status(p_id uuid) returns text language sql as $$
  select pay_status from expenses_with_payment where id = p_id;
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
  v_po uuid;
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
  --    -> Dr ap 1070 / Cr bank 1040 / Cr pnd3 30; PV no; status ชำระเงินแล้ว
  v_e := pg_temp.mk_exp(1000, 70, 30, 'WHT_3');
  assert pg_temp.pay_status(v_e) = 'รอชำระเงิน', 'check1: unpaid status';
  v_pt := pay_expense(v_e, 1070, current_date, 'transfer', v_bank, 'REF-1', null, '["slip.png"]', null);
  assert v_pt.transaction_no like 'PV' || to_char(current_date, 'YYYYMM') || '____', 'check1: PV number';
  assert v_pt.document_type = 'EXP' and v_pt.document_id = v_e, 'check1: document';
  assert v_pt.amount_paid = 1040 and v_pt.wht_amount = 30, 'check1: amount_paid / wht';
  assert v_pt.payment_stage = 'full' and v_pt.payment_method = 'transfer' and v_pt.status = 'active', 'check1: stage/method/status';
  assert pg_temp.jv_amt(v_pt.journal_entry_id, v_ap, 'dr') = 1070, 'check1: Dr ap_trade';
  assert pg_temp.jv_amt(v_pt.journal_entry_id, v_bank_code, 'cr') = 1040, 'check1: Cr bank';
  assert pg_temp.jv_amt(v_pt.journal_entry_id, v_p3, 'cr') = 30, 'check1: Cr pnd3';
  assert (select sum(debit) - sum(credit) from journal_entry_lines where journal_entry_id = v_pt.journal_entry_id) = 0,
    'check1: balanced';
  assert (select accounting_status from journal_entries where id = v_pt.journal_entry_id) = 'รอดำเนินการ', 'check1: JV pending';
  assert (select count(*) from tax_records where journal_entry_id = v_pt.journal_entry_id
          and tax_type = 'WHT_3' and base_amount = 1000 and wht_amount = 30) = 1, 'check1: WHT tax record';
  assert pg_temp.pay_status(v_e) = 'ชำระเงินแล้ว', 'check1: paid status';
  assert (select remaining_amount from expenses_with_payment where id = v_e) = 0, 'check1: remaining 0';

  -- 2. three installments 30% / 30% / rest by cash; WHT sums exactly to the document WHT
  --    1234.56 + 86.42 = 1320.98, WHT 37.04 -> 396.29 (wht 11.11), 396.29 (11.11), 528.40 (14.82)
  v_e := pg_temp.mk_exp(1234.56, 86.42, 37.04, 'WHT_3');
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

  -- 3. payment account kind must match the method
  v_e := pg_temp.mk_exp(100, 0, 0, null);
  assert pg_temp.err(format('select pay_expense(%L, 50, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_bank))
    like '%ไม่ตรงกับวิธีชำระ%', 'check3: cash with bank account';
  assert pg_temp.err(format('select pay_expense(%L, 50, current_date, ''transfer'', %L, null, null, ''[]'', null)', v_e, v_cash))
    like '%ไม่ตรงกับวิธีชำระ%', 'check3: transfer with cash account';
  assert pg_temp.err(format('select pay_expense(%L, 50, current_date, ''transfer'', null, null, null, ''[]'', null)', v_e))
    <> '', 'check3: transfer without account';

  -- 4. no slip is fine
  v_pt := pay_expense(v_e, 100, current_date, 'transfer', v_bank, null, null, '[]', null);
  assert v_pt.slip_keys = '[]'::jsonb and v_pt.amount_paid = 100, 'check4: no slip';

  -- 5. employee advance -> Cr employee_advance_payable; an account id is refused
  v_e := pg_temp.mk_exp(500, 0, 0, null);
  assert pg_temp.err(format('select pay_expense(%L, 500, current_date, ''employee_advance'', %L, null, null, ''[]'', ''สมชาย'')',
    v_e, v_cash)) <> '', 'check5: account with employee_advance';
  v_pt := pay_expense(v_e, 500, current_date, 'employee_advance', null, null, null, '[]', 'สมชาย');
  assert v_pt.payment_method = 'employee_advance', 'check5: method';
  assert pg_temp.jv_amt(v_pt.journal_entry_id, v_adv, 'cr') = 500, 'check5: Cr employee_advance_payable';
  assert pg_temp.jv_amt(v_pt.journal_entry_id, v_ap, 'dr') = 500, 'check5: Dr ap_trade';

  -- 6. refused: over remaining, 0 / negative, cancelled EXP, PO-linked EXP, legacy EXP
  v_e := pg_temp.mk_exp(100, 7, 0, null);
  assert pg_temp.err(format('select pay_expense(%L, 107.01, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    like 'ยอดชำระเกินยอดคงเหลือ%', 'check6: over remaining';
  assert pg_temp.err(format('select pay_expense(%L, 0, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    = 'ยอดชำระต้องมากกว่า 0', 'check6: zero';
  assert pg_temp.err(format('select pay_expense(%L, -5, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    = 'ยอดชำระต้องมากกว่า 0', 'check6: negative';
  update expenses set status = 'ยกเลิก' where id = v_e;
  assert pg_temp.err(format('select pay_expense(%L, 10, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    = 'EXP ถูกยกเลิกแล้ว', 'check6: cancelled EXP';
  v_e := pg_temp.mk_exp(100, 7, 0, null);
  update expenses set is_legacy = true where id = v_e;
  assert pg_temp.err(format('select pay_expense(%L, 10, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    like 'EXP รูปแบบเดิม%', 'check6: legacy EXP';
  select p.id into v_po from purchase_orders p
  where not exists (select 1 from expenses x where x.po_id = p.id and x.status <> 'ยกเลิก') limit 1;
  if v_po is null then
    raise notice 'check6: PO-linked case skipped (no purchase_orders row without an active EXP)';
  else
    v_e := pg_temp.mk_exp(100, 7, 0, null);
    update expenses set po_id = v_po where id = v_e;
    assert pg_temp.err(format('select pay_expense(%L, 10, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
      like '%จ่ายเงินผ่าน PO%', 'check6: PO-linked EXP';
  end if;

  -- 7. second payment beyond what is left is refused; the EXP row is locked with FOR UPDATE
  v_e := pg_temp.mk_exp(1000, 0, 0, null);
  perform pay_expense(v_e, 600, current_date, 'cash', v_cash, null, null, '[]', null);
  assert pg_temp.err(format('select pay_expense(%L, 600, current_date, ''cash'', %L, null, null, ''[]'', null)', v_e, v_cash))
    like 'ยอดชำระเกินยอดคงเหลือ%', 'check7: second payment over remaining';
  assert pg_get_functiondef('public.pay_expense(uuid, numeric, date, text, uuid, text, text, jsonb, text)'::regprocedure)
    ilike '%for update%', 'check7: for update';

  -- 8. cancel a payment: pending JV -> ยกเลิก, WHT record voided, remaining restored; twice refused;
  --    an approved JV gets a reversing JV
  v_e := pg_temp.mk_exp(1000, 70, 30, 'WHT_3');
  v_pt := pay_expense(v_e, 535, current_date, 'transfer', v_bank, null, null, '[]', null);
  assert v_pt.wht_amount = 15, 'check8: wht 15';
  assert pg_temp.err(format('select cancel_expense_payment(%L, '' '')', v_pt.id)) <> '', 'check8: reason required';
  perform cancel_expense_payment(v_pt.id, 'TEST-059 ยกเลิก');
  assert (select accounting_status from journal_entries where id = v_pt.journal_entry_id) = 'ยกเลิก', 'check8: JV voided';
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

  -- 9. ภ.ง.ด.53 role not set + EXP with WHT_53 -> refused
  delete from accounting_account_roles where role_key = 'wht_payable_pnd53';
  v_e := pg_temp.mk_exp(1000, 70, 30, 'WHT_53');
  assert pg_temp.err(format('select pay_expense(%L, 1070, current_date, ''transfer'', %L, null, null, ''[]'', null)', v_e, v_bank))
    like 'ยังไม่ได้ตั้งค่าบัญชี%', 'check9: pnd53 role missing';

  raise exception 'OK: all 059 checks passed (test data rolled back)';
end $$;
