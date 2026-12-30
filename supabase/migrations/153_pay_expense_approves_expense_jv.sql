-- 153: the first payment of an expense also approves the expense's own AP journal (owner decision B, 2026-12-15).
-- Before: pay_expense approved only its own PAY journal (jv-auto-approve-130). The EXP's AP journal
-- (expense_post_journal, reference_type 'EXP', expenses.journal_entry_id) stayed 'รอดำเนินการ' until an accountant
-- approved it in JournalEntriesPage, so a paid expense still showed accounting_status 'รอดำเนินการ'.
-- Now: after the payment row and its journal are in, pay_expense approves that AP journal when it is still
-- 'รอดำเนินการ'. Trigger trg_expense_sync_accounting (097) then copies 'อนุมัติแล้ว' onto expenses.accounting_status.
-- Supersedes the 130 note "expense_post_journal (EXP JV keeps its approval flow)" only for expenses that get a payment.
-- Unpaid expenses keep the manual approval.
-- Same transaction as the payment: if check_journal_entry_balance refuses the AP journal (not balanced), the whole
-- payment fails and nothing is saved. Skipped (no error) when the journal is missing, already approved or cancelled.
-- Later payments change nothing (the journal is no longer 'รอดำเนินการ').
-- Body = live pay_expense from dev_schema.sql (071/080/100/130 patches included) plus one statement,
-- marker 'exp-jv-approve-153'. Signature, owner, security definer, search_path and grants unchanged.

begin;

CREATE OR REPLACE FUNCTION "public"."pay_expense"("p_expense_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_method" "text", "p_payment_account_id" "uuid", "p_reference" "text", "p_notes" "text", "p_slip_keys" "jsonb", "p_advance_payer" "text") RETURNS "public"."payment_transactions"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_e expenses%rowtype;
  v_pa company_payment_accounts%rowtype;
  v_pt payment_transactions%rowtype;
  v_pt_id uuid := gen_random_uuid();
  v_amt numeric(15,2) := round(coalesce(p_amount, 0), 2);
  v_total numeric(15,2);
  v_wht_total numeric(15,2);
  v_paid numeric(15,2);
  v_wht_paid numeric(15,2);
  v_base_paid numeric(15,2);
  v_remaining numeric(15,2);
  v_wht numeric(15,2);
  v_net numeric(15,2);
  v_base numeric(15,2);
  v_closes boolean;
  v_ap_id uuid;
  v_credit_id uuid;
  v_credit_code text;
  v_wht_id uuid;
  v_pv text;
  v_jv_id uuid;
  v_contact uuid;
  v_kind text;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์บันทึกการจ่ายเงิน';
  end if;
  if p_pay_date is null then
    raise exception 'กรุณาระบุวันที่จ่ายเงิน';
  end if;
  if v_amt <= 0 then
    raise exception 'ยอดชำระต้องมากกว่า 0';
  end if;
  if p_method is null or p_method not in ('cash', 'transfer', 'employee_advance') then
    raise exception 'วิธีชำระเงินไม่ถูกต้อง';
  end if;
  if p_slip_keys is not null and jsonb_typeof(p_slip_keys) <> 'array' then
    raise exception 'รูปแบบไฟล์สลิปไม่ถูกต้อง';
  end if;

  if p_method = 'employee_advance' then
    if p_payment_account_id is not null then
      raise exception 'พนักงานสำรองจ่ายต้องไม่ระบุบัญชีจ่ายเงิน';
    end if;
    if coalesce(btrim(p_advance_payer), '') = '' then
      raise exception 'กรุณาระบุชื่อผู้สำรองจ่าย';
    end if;
    v_credit_id := acct_role('employee_advance_payable');
  else
    if p_payment_account_id is null then
      raise exception 'กรุณาเลือกบัญชีจ่ายเงิน';
    end if;
    select * into v_pa from company_payment_accounts where id = p_payment_account_id;
    if not found or not v_pa.is_active then
      raise exception 'ไม่พบบัญชีจ่ายเงิน หรือถูกปิดใช้งาน';
    end if;
    v_kind := case p_method when 'cash' then 'cash' else 'bank' end;
    if v_pa.kind <> v_kind then
      raise exception 'บัญชีจ่ายเงินไม่ตรงกับวิธีชำระ (เงินสดต้องใช้บัญชีเงินสด, โอนต้องใช้บัญชีธนาคาร)';
    end if;
    v_credit_id := v_pa.account_id;
  end if;
  select account_code into v_credit_code from chart_of_accounts where id = v_credit_id;

  -- serialises concurrent payments / cancels of the same EXP
  select * into v_e from expenses where id = p_expense_id for update;
  if not found then
    raise exception 'ไม่พบเอกสารค่าใช้จ่าย';
  end if;
  if v_e.status = 'ยกเลิก' then
    raise exception 'EXP ถูกยกเลิกแล้ว';
  end if;
  if coalesce(v_e.is_legacy, false) then
    raise exception 'EXP รูปแบบเดิม ใช้การจ่ายเงินแบบนี้ไม่ได้';
  end if;
  if v_e.po_id is not null then
    raise exception 'EXP นี้ผูกกับ PO ให้จ่ายเงินผ่าน PO';
  end if;
  -- Dr ap_trade needs the AP posted by create_expense (old ExpenseFormModal rows have none)
  if v_e.journal_entry_id is null then
    raise exception 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้ จ่ายผ่านหน้านี้ไม่ได้';
  end if;
  -- Reimbursing the employee pays back the sum of this EXP's payments with payment_method = 'employee_advance'
  -- and status active. A further advance before reimbursement is fine (it joins that sum); one after it is not,
  -- because the reimbursement is already done and would not include it.
  if p_method = 'employee_advance' and (v_e.reimbursement_status = 'คืนเงินแล้ว' or exists (
         select 1 from payment_transactions
         where document_id = v_e.id and payment_stage = 'advance_reimburse'
           and coalesce(status, 'active') <> 'cancelled')) then -- reimburse-rows-100
    raise exception 'คืนเงินสำรองจ่ายของเอกสารนี้แล้ว บันทึกสำรองจ่ายเพิ่มไม่ได้';
  end if;
  if p_pay_date < v_e.expense_date then
    raise exception 'วันที่จ่ายเงินต้องไม่ก่อนวันที่เอกสาร (%)', v_e.expense_date;
  end if;
  v_contact := coalesce(v_e.contact_id, v_e.vendor_id);  -- same contact as the AP line of expense_post_journal (058)

  v_total := round(coalesce(v_e.total_amount, 0), 2);
  v_wht_total := round(coalesce(v_e.wht_amount, 0), 2);
  if v_total <= 0 then
    raise exception 'ยอดรวมเอกสารต้องมากกว่า 0';
  end if;
  if v_wht_total > 0 then
    if v_e.wht_form = 'WHT_3' then
      v_wht_id := acct_role('wht_payable_pnd3');
    elsif v_e.wht_form = 'WHT_53' then
      v_wht_id := acct_role('wht_payable_pnd53');
    else
      raise exception 'กรุณาระบุแบบ ภ.ง.ด. ของภาษีหัก ณ ที่จ่าย';
    end if;
  end if;
  v_ap_id := acct_role('ap_trade');

  select coalesce(sum(coalesce(amount_paid, 0) + coalesce(wht_amount, 0)), 0), coalesce(sum(coalesce(wht_amount, 0)), 0),
         coalesce(sum(coalesce(tax_base_amount, 0)), 0)
  into v_paid, v_wht_paid, v_base_paid
  from payment_transactions
  where document_type = 'EXP' and document_id = v_e.id and coalesce(status, 'active') <> 'cancelled';

  v_remaining := v_total - v_paid;
  if v_amt > v_remaining then
    raise exception 'ยอดชำระเกินยอดคงเหลือ (คงเหลือ %)', v_remaining;
  end if;

  v_closes := v_remaining - v_amt <= 0.005;
  if v_closes then
    v_wht := v_wht_total - v_wht_paid;
  else
    v_wht := least(round(v_wht_total * v_amt / v_total, 2), v_wht_total - v_wht_paid);
  end if;
  v_wht := greatest(v_wht, 0);
  v_net := v_amt - v_wht;
  if v_net <= 0 then
    raise exception 'ยอดจ่ายสุทธิหลังหักภาษี ณ ที่จ่ายต้องมากกว่า 0';
  end if;
  -- WHT base per payment; the closing payment takes the rest so the bases sum to subtotal exactly
  if v_closes then
    v_base := round(coalesce(v_e.subtotal, 0), 2) - v_base_paid;
  else
    v_base := round(coalesce(v_e.subtotal, 0) * v_amt / v_total, 2);
  end if;

  -- PaymentActionModal also writes PV{YYYYMM}{random 4 digits} into the same unique column: skip numbers it took
  loop
    v_pv := next_monthly_doc_no('PV', p_pay_date);
    exit when not exists (select 1 from payment_transactions where transaction_no = v_pv);
  end loop;

  insert into journal_entries (
    entry_no, entry_date, reference_type, reference_id, project_id,
    description, accounting_status, created_by
  ) values (
    generate_journal_entry_no(p_pay_date, 'JV'), p_pay_date, 'PAY', v_pt_id, v_e.project_id,
    'จ่ายชำระค่าใช้จ่าย ' || v_e.expense_no || ' (' || v_pv || ')', 'รอดำเนินการ', auth.uid()
  ) returning id into v_jv_id;

  insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
  values (v_jv_id, v_ap_id, v_contact, v_amt, 0, 'ตัดเจ้าหนี้ - ' || v_e.expense_no);
  insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
  values (v_jv_id, v_credit_id, v_contact, 0, v_net,
    case when p_method = 'employee_advance' then 'พนักงานสำรองจ่าย - ' else 'จ่ายเงิน - ' end || v_pv);
  if v_wht > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_wht_id, v_contact, 0, v_wht, 'ภาษีหัก ณ ที่จ่าย - ' || v_pv);

    insert into tax_records (
      tax_type, tax_month, tax_year, document_date, document_no,
      contact_id, project_id, base_amount, vat_amount, wht_rate, wht_amount, status, journal_entry_id
    ) values (
      v_e.wht_form, extract(month from p_pay_date)::int, extract(year from p_pay_date)::int,
      p_pay_date, v_e.expense_no || ' (' || v_pv || ')',
      v_contact, v_e.project_id, v_base, 0, coalesce(v_e.wht_rate, 0), v_wht, 'รอยื่นภาษี', v_jv_id
    );
  end if;

  insert into payment_transactions (
    id, transaction_no, document_type, document_id, document_no, contact_id, vendor_id, project_id,
    payment_stage, payment_method, payment_channel, amount, amount_paid, payment_date,
    company_bank_account, cash_source, slip_reference_no, notes, journal_entry_id,
    wht_rate, wht_amount, wht_form_type, tax_base_amount, slip_keys, status, created_by
  ) values (
    v_pt_id, v_pv, 'EXP', v_e.id, v_e.expense_no, v_e.contact_id, v_e.vendor_id, v_e.project_id,
    case when v_closes then 'full' else 'installment' end, p_method,
    case when p_method = 'employee_advance' then 'พนักงานสำรองจ่าย' || coalesce(': ' || nullif(btrim(p_advance_payer), ''), '')
         else v_pa.display_name end,
    v_net, v_net, p_pay_date,
    case when p_method = 'transfer' then v_credit_code end, case when p_method = 'cash' then v_credit_code end,
    p_reference, p_notes, v_jv_id,
    case when v_wht > 0 then coalesce(v_e.wht_rate, 0) else 0 end, v_wht,
    case when v_wht > 0 then v_e.wht_form end, v_base, coalesce(p_slip_keys, '[]'::jsonb), 'active', auth.uid()
  ) returning * into v_pt;

  update journal_entries set accounting_status = 'อนุมัติแล้ว'
  where id = v_jv_id and (select coalesce(sum(debit), 0) from journal_entry_lines where journal_entry_id = v_jv_id) > 0; -- jv-auto-approve-130

  -- owner decision B (153): the first payment also approves the EXP's own AP journal; trigger 097 syncs expenses.accounting_status
  update journal_entries set accounting_status = 'อนุมัติแล้ว', approved_at = now()
  where id = v_e.journal_entry_id and reference_type = 'EXP' and accounting_status = 'รอดำเนินการ'; -- exp-jv-approve-153

  -- same fields the old reimbursement flow (ExpenseFormModal / ExpensesPage) reads for "รอคืนเงินสำรองจ่าย"
  if p_method = 'employee_advance' then
    update expenses
    set payment_source = 'advance_payment', reimbursement_status = 'รอคืนเงินสำรองจ่าย',
        advance_payer_name = btrim(p_advance_payer), updated_at = now()
    where id = v_e.id;
  end if;

  return v_pt;
end;
$$;


ALTER FUNCTION "public"."pay_expense"("p_expense_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_method" "text", "p_payment_account_id" "uuid", "p_reference" "text", "p_notes" "text", "p_slip_keys" "jsonb", "p_advance_payer" "text") OWNER TO "postgres";

REVOKE ALL ON FUNCTION "public"."pay_expense"("p_expense_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_method" "text", "p_payment_account_id" "uuid", "p_reference" "text", "p_notes" "text", "p_slip_keys" "jsonb", "p_advance_payer" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."pay_expense"("p_expense_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_method" "text", "p_payment_account_id" "uuid", "p_reference" "text", "p_notes" "text", "p_slip_keys" "jsonb", "p_advance_payer" "text") TO "authenticated";

commit;
