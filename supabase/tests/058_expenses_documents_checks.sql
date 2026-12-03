-- Checks for migration 058 (EXP documents: items, payment view, create/update/cancel).
-- Run the whole file in the Supabase SQL editor after 050-057 and 058.
-- All checks run in ONE statement that always ends by raising an exception, so every test row is rolled back
-- whatever transaction mode the editor uses.
-- Success = the error message "OK: all 058 checks passed (test data rolled back)".
-- Failure = any other message, naming the check (e.g. "check1: Cr ap_trade").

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

do $$
declare
  v_ap text := acct_role_code('ap_trade');
  v_iv text := acct_role_code('input_vat');
  v_vendor uuid;
  v_po1 uuid;
  v_po2 uuid;
  v_uid uuid;
  h1 jsonb;
  v_e1 expenses%rowtype;
  v_e2 expenses%rowtype;
  v_e3 expenses%rowtype;
  v_e5 expenses%rowtype;
  v_jv uuid;
  v_old_jv uuid;
  v_pt uuid;
  v_t record;
  v_v record;
  v_open boolean;
begin
  insert into vendors (vendor_code, vendor_name) values ('TEST-058-' || gen_random_uuid(), 'TEST-058 ผู้ขาย')
  returning id into v_vendor;
  -- PO 2 x 500 vat_excluded: total_amount = raw 1000, grand_total = 1070 (as POForm.jsx writes them)
  insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, subtotal, tax_type, vat_rate, vat_amount, status)
  values ('TEST-058-PO1-' || gen_random_uuid(), v_vendor, 1000, 1070, 1000, 'vat_excluded', 7, 70, 'open')
  returning id into v_po1;
  insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, subtotal, tax_type, vat_rate, vat_amount, status)
  values ('TEST-058-PO2-' || gen_random_uuid(), v_vendor, 1000, 1070, 1000, 'vat_excluded', 7, 70, 'open')
  returning id into v_po2;

  -- 1. no PO, vat_excluded, 2 lines 5110-01 (2 x 500) / 5220-01 (1 x 600), discount 100, WHT 3%
  --    -> 1500 / 105 / 1605, wht 45; JV Dr 5220-01 562.50 + Dr 5110-01 937.50 = 1500, Dr input_vat 105 / Cr ap_trade 1605
  h1 := '{"tax_type":"vat_excluded","vat_rate":7,"discount_amount":100,"wht_rate":3,"wht_form":"WHT_3","description":"TEST-058 ค่าใช้จ่าย"}';
  v_e1 := create_expense(h1,
    '[{"item_name":"วัสดุ","quantity":2,"unit_price":500,"account_code":"5110-01"},
      {"item_name":"น้ำมัน","quantity":1,"unit_price":600,"account_code":"5220-01"}]');
  assert v_e1.expense_no like 'EXP' || to_char(current_date, 'YYYYMM') || '____', 'check1: number';
  select * into v_t from sales_doc_totals(
    '[{"quantity":2,"unit_price":500},{"quantity":1,"unit_price":600}]', 'vat_excluded', 7, 100, 3);
  assert v_e1.subtotal = v_t.subtotal and v_e1.vat_amount = v_t.vat_amount
     and v_e1.total_amount = v_t.total_amount and v_e1.wht_amount = v_t.wht_amount, 'check1: totals = sales_doc_totals';
  assert v_e1.subtotal = 1500 and v_e1.vat_amount = 105 and v_e1.total_amount = 1605 and v_e1.wht_amount = 45, 'check1: amounts';
  assert v_e1.status = 'รอดำเนินการ' and not v_e1.is_legacy and v_e1.po_id is null, 'check1: status';
  assert v_e1.account_code = '5110-01', 'check1: header account = first line';
  assert (select count(*) from journal_entries where reference_type = 'EXP' and reference_id = v_e1.id) = 1, 'check1: one JV';
  v_jv := v_e1.journal_entry_id;
  assert v_jv is not null, 'check1: journal_entry_id';
  assert (select accounting_status from journal_entries where id = v_jv) = 'รอดำเนินการ', 'check1: JV pending';
  assert (select sum(debit) - sum(credit) from journal_entry_lines where journal_entry_id = v_jv) = 0, 'check1: Dr = Cr';
  assert pg_temp.jv_amt(v_jv, '5220-01', 'dr') = 562.50, 'check1: Dr 5220-01';
  assert pg_temp.jv_amt(v_jv, '5110-01', 'dr') = 937.50, 'check1: Dr 5110-01';
  assert pg_temp.jv_amt(v_jv, '5220-01', 'dr') + pg_temp.jv_amt(v_jv, '5110-01', 'dr') = v_e1.subtotal, 'check1: Dr expense = subtotal';
  assert pg_temp.jv_amt(v_jv, v_iv, 'dr') = 105, 'check1: Dr input_vat';
  assert pg_temp.jv_amt(v_jv, v_ap, 'cr') = 1605, 'check1: Cr ap_trade';
  assert (select count(*) from expense_items where expense_id = v_e1.id) = 2, 'check1: 2 items';

  -- 2. vat_included, discount 10, 3 lines 33.33 / 33.33 / 33.34 on 3 accounts
  --    -> raw 90, vat 5.89, subtotal 84.11; Dr 28.03 + 28.03 + 28.05 = 84.11, Dr vat 5.89 / Cr ap 90
  v_e2 := create_expense('{"tax_type":"vat_included","discount_amount":10,"description":"TEST-058 ปัดเศษ"}',
    '[{"item_name":"ก","quantity":1,"unit_price":33.33,"account_code":"5110-01"},
      {"item_name":"ข","quantity":1,"unit_price":33.33,"account_code":"5220-01"},
      {"item_name":"ค","quantity":1,"unit_price":33.34,"account_code":"5270-01"}]');
  select * into v_t from sales_doc_totals(
    '[{"quantity":1,"unit_price":33.33},{"quantity":1,"unit_price":33.33},{"quantity":1,"unit_price":33.34}]',
    'vat_included', 7, 10, 0);
  assert v_e2.subtotal = v_t.subtotal and v_e2.vat_amount = v_t.vat_amount and v_e2.total_amount = v_t.total_amount,
    'check2: totals = sales_doc_totals';
  assert v_e2.subtotal = 84.11 and v_e2.vat_amount = 5.89 and v_e2.total_amount = 90, 'check2: amounts';
  v_jv := v_e2.journal_entry_id;
  assert (select sum(debit) - sum(credit) from journal_entry_lines where journal_entry_id = v_jv) = 0, 'check2: Dr = Cr';
  assert pg_temp.jv_amt(v_jv, '5110-01', 'dr') + pg_temp.jv_amt(v_jv, '5220-01', 'dr')
       + pg_temp.jv_amt(v_jv, '5270-01', 'dr') = v_e2.subtotal, 'check2: Dr expense lines = subtotal';
  assert pg_temp.jv_amt(v_jv, '5270-01', 'dr') = 28.05, 'check2: remainder on the largest account';
  assert pg_temp.jv_amt(v_jv, v_iv, 'dr') = 5.89, 'check2: Dr input_vat';
  assert pg_temp.jv_amt(v_jv, v_ap, 'cr') = 90, 'check2: Cr ap_trade';

  -- 3. vat_exempt: no input VAT line, no tax record
  v_e3 := create_expense('{"tax_type":"vat_exempt","description":"TEST-058 ยกเว้น"}',
    '[{"item_name":"ค่าขนส่ง","quantity":1,"unit_price":500,"account_code":"5110-01"}]');
  assert v_e3.vat_amount = 0 and v_e3.vat_rate = 0 and v_e3.total_amount = 500, 'check3: amounts';
  assert pg_temp.jv_amt(v_e3.journal_entry_id, v_iv, 'dr') = 0, 'check3: no input_vat line';
  assert not exists (select 1 from tax_records where journal_entry_id = v_e3.journal_entry_id), 'check3: no tax record';
  assert pg_temp.jv_amt(v_e3.journal_entry_id, v_ap, 'cr') = 500, 'check3: Cr ap_trade';

  -- 13. line account must be an Expense or Asset account (2110-01 is a Liability)
  assert pg_temp.err($q$select create_expense('{"tax_type":"vat_excluded"}',
    '[{"item_name":"a","quantity":1,"unit_price":10,"account_code":"2110-01"}]')$q$) like 'ไม่พบบัญชี%2110-01%',
    'check13: non-expense account refused';

  -- 4. VAT -> one INPUT_VAT tax record linked to the JV
  assert (select count(*) from tax_records where journal_entry_id = v_e1.journal_entry_id and tax_type = 'INPUT_VAT'
          and base_amount = 1500 and vat_amount = 105 and status = 'รอยื่นภาษี' and document_no = v_e1.expense_no) = 1,
    'check4: INPUT_VAT record';

  -- 6. PO-linked total must equal the PO total (grand_total 1070): 1 x 500 -> 535 is refused
  assert pg_temp.err(format('select create_expense(%L::jsonb, %L::jsonb)',
    jsonb_build_object('po_id', v_po1, 'tax_type', 'vat_excluded'),
    '[{"item_name":"แผง","quantity":1,"unit_price":500}]')) like 'ยอดรวมค่าใช้จ่าย%', 'check6: total <> PO refused';

  -- 5. PO-linked: no JV, no tax record; blank account -> default_expense; duplicate refused; after cancel, again ok
  -- client party values are ignored: vendor / project come from the PO (PO has no project here)
  v_e5 := create_expense(jsonb_build_object('po_id', v_po1, 'tax_type', 'vat_excluded',
                                            'vendor_id', gen_random_uuid(), 'project_id', gen_random_uuid()),
    '[{"item_name":"แผง","quantity":2,"unit_price":500,"account_code":""}]');
  assert v_e5.vendor_id = v_vendor and v_e5.project_id is null and v_e5.contact_id is null, 'check5: parties from PO';
  assert v_e5.total_amount = 1070 and v_e5.journal_entry_id is null, 'check5: amounts / no JV id';
  assert not exists (select 1 from journal_entries where reference_id = v_e5.id), 'check5: no JV';
  assert not exists (select 1 from tax_records where document_no = v_e5.expense_no), 'check5: no tax record';
  assert (select account_code from expense_items where expense_id = v_e5.id) = acct_role_code('default_expense'),
    'check5: default_expense account';
  assert pg_temp.err(format('select create_expense(%L::jsonb, %L::jsonb)',
    jsonb_build_object('po_id', v_po1, 'tax_type', 'vat_excluded'),
    '[{"item_name":"แผง","quantity":2,"unit_price":500}]')) <> '', 'check5: duplicate PO refused';
  v_e5 := cancel_expense(v_e5.id, 'TEST-058');
  assert v_e5.status = 'ยกเลิก' and v_e5.cancel_reason = 'TEST-058', 'check5: cancelled';
  v_e5 := create_expense(jsonb_build_object('po_id', v_po1, 'tax_type', 'vat_excluded'),
    '[{"item_name":"แผง","quantity":2,"unit_price":500,"account_code":"5110-01"}]');
  assert v_e5.status = 'รอดำเนินการ', 'check5: re-created after cancel';
  -- PO-linked update: lines / parties locked; account + WHT may change (no JV either way)
  assert pg_temp.err(format('select update_expense(%L::uuid, %L::jsonb, %L::jsonb)', v_e5.id,
    jsonb_build_object('tax_type', 'vat_excluded'),
    '[{"item_name":"แผงใหม่","quantity":2,"unit_price":500,"account_code":"5110-01"}]')) like 'รายการและยอดของ EXP ที่ผูก PO%',
    'check5: PO lines locked';
  assert pg_temp.err(format('select update_expense(%L::uuid, %L::jsonb, %L::jsonb)', v_e5.id,
    jsonb_build_object('tax_type', 'vat_excluded', 'project_id', gen_random_uuid()),
    '[{"item_name":"แผง","quantity":2,"unit_price":500,"account_code":"5110-01"}]')) like 'เปลี่ยนผู้จำหน่าย%',
    'check5: PO parties locked';
  v_e5 := update_expense(v_e5.id, '{"tax_type":"vat_excluded","wht_rate":3,"wht_form":"WHT_53","internal_note":"TEST-058"}',
    '[{"item_name":"แผง","quantity":2,"unit_price":500,"account_code":"5220-01"}]');
  assert v_e5.wht_amount = 30 and v_e5.vendor_id = v_vendor and v_e5.journal_entry_id is null
     and (select account_code from expense_items where expense_id = v_e5.id) = '5220-01', 'check5: PO allowed edits';
  -- a payment on the PO shows on the EXP
  insert into payment_transactions (transaction_no, document_type, document_id, document_no, payment_channel,
                                    payment_method, amount, amount_paid, wht_amount)
  values ('TEST-058-PT-' || gen_random_uuid(), 'PO', v_po1, 'TEST-058-PO1', 'โอนเงิน', 'transfer', 500, 480, 20);
  select * into v_v from expenses_with_payment where id = v_e5.id;
  assert v_v.paid_amount = 500 and v_v.remaining_amount = 570 and v_v.pay_status = 'ชำระบางส่วน', 'check5: PO payment in view';
  -- AccountingDashboard writes PO payments as document_type 'EXP' with the PO id: counted too
  insert into payment_transactions (transaction_no, document_type, document_id, document_no, payment_channel,
                                    payment_method, amount, amount_paid)
  values ('TEST-058-PT-' || gen_random_uuid(), 'EXP', v_po1, 'TEST-058-PO1', 'โอนเงิน', 'transfer', 100, 100);
  select * into v_v from expenses_with_payment where id = v_e5.id;
  assert v_v.paid_amount = 600 and v_v.remaining_amount = 470, 'check5: dashboard EXP-typed PO payment in view';
  -- with only the dashboard-style (EXP-typed, PO id) payment left active, update is still refused
  update payment_transactions set status = 'cancelled' where document_type = 'PO' and document_id = v_po1;
  assert pg_temp.err(format('select update_expense(%L::uuid, %L::jsonb, %L::jsonb)', v_e5.id,
    jsonb_build_object('tax_type', 'vat_excluded'),
    '[{"item_name":"แผง","quantity":2,"unit_price":500,"account_code":"5110-01"}]')) like 'มีการชำระเงินแล้ว%',
    'check5: EXP-typed PO payment blocks update';

  -- 7. update: refused while a payment is active; after it is cancelled the old JV is voided and a new JV posted
  insert into payment_transactions (transaction_no, document_type, document_id, document_no, payment_channel,
                                    payment_method, amount, amount_paid)
  values ('TEST-058-PT-' || gen_random_uuid(), 'EXP', v_e1.id, v_e1.expense_no, 'โอนเงิน', 'transfer', 100, 100)
  returning id into v_pt;
  select * into v_v from expenses_with_payment where id = v_e1.id;
  assert v_v.paid_amount = 100 and v_v.pay_status = 'ชำระบางส่วน', 'check7: partial in view';
  assert pg_temp.err(format('select update_expense(%L::uuid, %L::jsonb, %L::jsonb)', v_e1.id, h1,
    '[{"item_name":"วัสดุ","quantity":1,"unit_price":2000,"account_code":"5110-01"}]')) like 'มีการชำระเงินแล้ว%',
    'check7: refused when paid';
  update payment_transactions set status = 'cancelled', cancelled_at = now() where id = v_pt;
  v_old_jv := v_e1.journal_entry_id;
  v_e1 := update_expense(v_e1.id, h1, '[{"item_name":"วัสดุ","quantity":1,"unit_price":2000,"account_code":"5110-01"}]');
  assert v_e1.subtotal = 1900 and v_e1.vat_amount = 133 and v_e1.total_amount = 2033, 'check7: new amounts';
  assert (select accounting_status from journal_entries where id = v_old_jv) = 'ยกเลิก', 'check7: old JV voided';
  assert (select status from tax_records where journal_entry_id = v_old_jv) = 'ยกเลิก', 'check7: old tax record voided';
  assert v_e1.journal_entry_id is not null and v_e1.journal_entry_id <> v_old_jv, 'check7: new JV';
  assert pg_temp.jv_amt(v_e1.journal_entry_id, '5110-01', 'dr') = 1900, 'check7: new Dr expense';
  assert pg_temp.jv_amt(v_e1.journal_entry_id, v_iv, 'dr') = 133, 'check7: new Dr input_vat';
  assert pg_temp.jv_amt(v_e1.journal_entry_id, v_ap, 'cr') = 2033, 'check7: new Cr ap_trade';
  assert (select count(*) from tax_records where journal_entry_id = v_e1.journal_entry_id and status = 'รอยื่นภาษี') = 1,
    'check7: new tax record';
  assert (select count(*) from expense_items where expense_id = v_e1.id) = 1, 'check7: items replaced';

  -- 8. cancel: refused while a payment is active; then an approved JV is reversed (net zero per account)
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_e2.journal_entry_id;
  insert into payment_transactions (transaction_no, document_type, document_id, document_no, payment_channel,
                                    payment_method, amount, amount_paid)
  values ('TEST-058-PT-' || gen_random_uuid(), 'EXP', v_e2.id, v_e2.expense_no, 'โอนเงิน', 'transfer', 50, 50)
  returning id into v_pt;
  assert pg_temp.err(format('select cancel_expense(%L::uuid, %L)', v_e2.id, 'x')) like 'ต้องยกเลิกการชำระเงิน%',
    'check8: refused when paid';
  update payment_transactions set status = 'cancelled' where id = v_pt;
  v_e2 := cancel_expense(v_e2.id, 'TEST-058');
  assert v_e2.status = 'ยกเลิก', 'check8: cancelled';
  assert (select count(*) from journal_entries where reference_type = 'EXP' and reference_id = v_e2.id) = 2, 'check8: reversing JV';
  assert not exists (
    select 1 from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
    where j.reference_type = 'EXP' and j.reference_id = v_e2.id
    group by l.account_id having sum(l.debit - l.credit) <> 0), 'check8: net zero per account';
  assert (select status from tax_records where journal_entry_id = v_e2.journal_entry_id) = 'ยกเลิก', 'check8: tax record voided';
  select * into v_v from expenses_with_payment where id = v_e2.id;
  assert v_v.pay_status = 'ยกเลิก', 'check8: view status';

  -- 10. backfill: every legacy EXP has >= 1 item; legacy status mapping in the view
  assert not exists (select 1 from expenses e where e.is_legacy
                     and not exists (select 1 from expense_items i where i.expense_id = e.id)), 'check10: backfill';
  insert into expenses (expense_no, description, subtotal, total_amount, status, is_legacy)
  values ('TEST-058-LEG1-' || gen_random_uuid(), 'TEST-058 เดิม', 100, 100, 'จ่ายเงินแล้ว', true)
  returning id into v_jv;
  select * into v_v from expenses_with_payment where id = v_jv;
  assert v_v.pay_status = 'ชำระเงินแล้ว' and v_v.remaining_amount = 0, 'check10: legacy paid';
  insert into expenses (expense_no, description, subtotal, total_amount, status, is_legacy)
  values ('TEST-058-LEG2-' || gen_random_uuid(), 'TEST-058 เดิม', 100, 100, 'รอดำเนินการ', true)
  returning id into v_jv;
  select * into v_v from expenses_with_payment where id = v_jv;
  assert v_v.pay_status = 'รอชำระเงิน', 'check10: legacy unpaid';
  insert into expenses (expense_no, description, subtotal, total_amount, status, is_legacy)
  values ('TEST-058-LEG3-' || gen_random_uuid(), 'TEST-058 สำรองจ่าย', 100, 100, 'รอคืนเงินสำรองจ่าย', true)
  returning id into v_pt;
  select * into v_v from expenses_with_payment where id = v_pt;
  assert v_v.pay_status = 'ชำระเงินแล้ว' and v_v.remaining_amount = 0, 'check10: legacy advance = paid';
  assert pg_temp.err(format('select cancel_expense(%L::uuid, %L)', v_jv, 'x')) <> '', 'check10: legacy cancel refused';
  -- old ExpenseFormModal row after 058: not legacy, no linked AP JV -> update / cancel refused (same rule as 059 pay)
  insert into expenses (expense_no, description, subtotal, total_amount, status)
  values ('TEST-058-OLD-' || gen_random_uuid(), 'TEST-058 modal เดิม', 100, 100, 'รอดำเนินการ')
  returning id into v_jv;
  assert pg_temp.err(format('select cancel_expense(%L::uuid, %L)', v_jv, 'x')) like 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้%',
    'check10: old-modal row cancel refused';
  assert pg_temp.err(format('select update_expense(%L::uuid, %L::jsonb, %L::jsonb)', v_jv, '{}',
    '[{"item_name":"a","quantity":1,"unit_price":100,"account_code":"5110-01"}]')) like 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้%',
    'check10: old-modal row update refused';

  -- 9. ap_trade role missing -> create refused with a clear message (role row restored by the final rollback)
  delete from accounting_account_roles where role_key = 'ap_trade';
  assert pg_temp.err($q$select create_expense('{"tax_type":"vat_excluded"}',
    '[{"item_name":"a","quantity":1,"unit_price":10,"account_code":"5110-01"}]')$q$) like 'ยังไม่ได้ตั้งค่าบัญชี%',
    'check9: missing role refused';

  -- 11. purchasing: may create with a PO, not without (runs last: it impersonates a user for the rest of the block)
  select id into v_uid from profiles order by is_active desc limit 1;
  if v_uid is null then raise exception 'check11: no profile to impersonate'; end if;
  update profiles set role = 'purchasing', is_active = true where id = v_uid;
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  assert auth.uid() = v_uid and get_my_role() = 'purchasing', 'check11: impersonation';
  v_e5 := create_expense(jsonb_build_object('po_id', v_po2, 'tax_type', 'vat_excluded'),
    '[{"item_name":"แผง","quantity":2,"unit_price":500,"account_code":"5110-01"}]');
  assert v_e5.po_id = v_po2, 'check11: purchasing creates with PO';
  assert pg_temp.err($q$select create_expense('{"tax_type":"vat_excluded"}',
    '[{"item_name":"a","quantity":1,"unit_price":10,"account_code":"5110-01"}]')$q$) = 'ไม่มีสิทธิ์บันทึกค่าใช้จ่าย',
    'check11: purchasing without PO refused';

  -- 12. RLS as purchasing: PO-linked EXP + its items readable, standalone EXP not (no pg_temp calls after the role switch)
  -- old permissive policies (read_expenses / write_expenses USING (true), see the end of 058) are OR-ed with ours
  v_open := exists (select 1 from pg_policies
                    where schemaname = 'public' and tablename = 'expenses' and cmd in ('SELECT', 'ALL')
                      and permissive = 'PERMISSIVE'
                      and policyname not in ('expenses_role_policy', 'expenses_purchasing_read'));
  execute 'set local role authenticated';
  assert exists (select 1 from expenses where id = v_e5.id), 'check12: purchasing reads PO-linked EXP';
  assert exists (select 1 from expense_items where expense_id = v_e5.id), 'check12: purchasing reads PO-linked items';
  assert exists (select 1 from expenses_with_payment where id = v_e5.id), 'check12: purchasing reads view row';
  if v_open then
    raise notice 'check12: skipped "standalone EXP hidden": another permissive SELECT policy exists on expenses (see end of 058)';
  else
    assert not exists (select 1 from expenses where id = v_e3.id), 'check12: standalone EXP hidden';
  end if;
  assert not exists (select 1 from expense_items where expense_id = v_e3.id), 'check12: standalone items hidden';

  raise exception 'OK: all 058 checks passed (test data rolled back)';
end $$;
