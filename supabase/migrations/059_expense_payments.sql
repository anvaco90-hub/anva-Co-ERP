-- EXP payments (expenses not linked to a PO): pay per installment with proportional WHT + cancel one payment.
-- Spec: docs/superpowers/specs/2026-12-03-expense-module-design.md §3. Needs 057 (acct_role, company_payment_accounts)
-- and 058 (expenses.po_id/wht_form/is_legacy, payment_transactions.slip_keys/status/cancelled_at/cancel_reason).
-- Paid / remaining = sum(amount_paid + wht_amount) of the EXP's non-cancelled payment_transactions (same rule as
-- the expenses_with_payment view). EXP linked to a PO is paid through the PO flow (PaymentActionModal).

-- payment_transactions was created by different migrations (013/014 vs 015/016); make sure the columns used here exist.
alter table public.payment_transactions add column if not exists payment_channel text;
alter table public.payment_transactions add column if not exists amount numeric(15,2);
alter table public.payment_transactions add column if not exists amount_paid numeric(15,2) default 0;
alter table public.payment_transactions add column if not exists cash_source text;
alter table public.payment_transactions add column if not exists company_bank_account text;
alter table public.payment_transactions add column if not exists created_by uuid default auth.uid();

-- the 013/014 table restricts payment_method to transfer/cheque/cash; add employee_advance (NOT VALID: old rows untouched)
do $$
begin
  if exists (select 1 from pg_constraint
             where conname = 'payment_transactions_payment_method_check'
               and conrelid = 'public.payment_transactions'::regclass) then
    alter table public.payment_transactions drop constraint payment_transactions_payment_method_check;
    alter table public.payment_transactions add constraint payment_transactions_payment_method_check
      check (payment_method in ('transfer', 'cheque', 'cash', 'employee_advance')) not valid;
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- pay_expense: one payment (PV) of a non-PO EXP, atomic.
-- JV: Dr ap_trade amount / Cr payment account (amount - wht) / Cr wht_payable_pnd3|53 wht
--     (employee_advance: Cr employee_advance_payable instead of a cash/bank account)
-- WHT per payment: the payment that closes the EXP takes the rest, else round(wht_total * amount / total, 2)
-- ------------------------------------------------------------------------------
create or replace function public.pay_expense(
  p_expense_id uuid,
  p_amount numeric,
  p_pay_date date,
  p_method text,
  p_payment_account_id uuid,
  p_reference text,
  p_notes text,
  p_slip_keys jsonb,
  p_advance_payer text
) returns public.payment_transactions
language plpgsql security definer set search_path = public as $$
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
  if p_method = 'employee_advance' and v_e.reimbursement_status = 'คืนเงินแล้ว' then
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

-- ------------------------------------------------------------------------------
-- cancel_expense_payment: void the payment JV (pending -> ยกเลิก, approved -> reversing JV) and its WHT tax_records.
-- ------------------------------------------------------------------------------
create or replace function public.cancel_expense_payment(p_payment_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_pt payment_transactions%rowtype;
  v_e expenses%rowtype;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ยกเลิกการจ่ายเงิน';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'กรุณาระบุเหตุผลการยกเลิก';
  end if;

  select * into v_pt from payment_transactions where id = p_payment_id;
  if not found or v_pt.document_type <> 'EXP' then
    raise exception 'ไม่พบรายการจ่ายเงินของ EXP';
  end if;
  -- same lock order as pay_expense (EXP row first), then the payment row.
  -- The dashboard writes PO payments as document_type 'EXP' + the PO id: those are not EXP payments.
  select * into v_e from expenses where id = v_pt.document_id for update;
  if not found or v_e.po_id is not null then
    raise exception 'ไม่พบรายการจ่ายเงินของ EXP';
  end if;
  if coalesce(v_e.is_legacy, false) then
    raise exception 'EXP รูปแบบเดิม ยกเลิกการจ่ายผ่านหน้านี้ไม่ได้';
  end if;
  -- old ExpenseFormModal rows: their payment JV is the whole expense posting, voiding it would undo the expense
  if v_e.journal_entry_id is null then
    raise exception 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้ ยกเลิกการจ่ายผ่านหน้านี้ไม่ได้';
  end if;
  select * into v_pt from payment_transactions where id = p_payment_id for update;
  if coalesce(v_pt.status, 'active') = 'cancelled' then
    raise exception 'รายการจ่ายเงินนี้ถูกยกเลิกแล้ว';
  end if;
  if v_pt.journal_entry_id is not null and exists (
       select 1 from tax_records where journal_entry_id = v_pt.journal_entry_id and status = 'ยื่นภาษีแล้ว') then
    raise exception 'ภาษีหัก ณ ที่จ่ายของรายการนี้ยื่นแล้ว ยกเลิกไม่ได้';
  end if;
  -- the employee was already paid back (ExpensesPage reimbursement): that posting is outside this payment
  if v_pt.payment_method = 'employee_advance' and v_e.reimbursement_status = 'คืนเงินแล้ว' then
    raise exception 'คืนเงินสำรองจ่ายแล้ว ยกเลิกการจ่ายนี้ไม่ได้';
  end if;

  perform sales_billing_void_journal(v_pt.journal_entry_id, null);

  update payment_transactions
  set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason
  where id = p_payment_id;

  -- undo what pay_expense set for an advance, unless another active advance payment remains
  if v_pt.payment_method = 'employee_advance' and not exists (
       select 1 from payment_transactions
       where document_type = 'EXP' and document_id = v_e.id and payment_method = 'employee_advance'
         and coalesce(status, 'active') <> 'cancelled') then
    update expenses
    set payment_source = 'company_bank', reimbursement_status = 'none', advance_payer_name = null, updated_at = now()
    where id = v_e.id;
  end if;
end;
$$;

revoke all on function public.pay_expense(uuid, numeric, date, text, uuid, text, text, jsonb, text) from public, anon, service_role;
revoke all on function public.cancel_expense_payment(uuid, text) from public, anon, service_role;
grant execute on function public.pay_expense(uuid, numeric, date, text, uuid, text, text, jsonb, text) to authenticated;
grant execute on function public.cancel_expense_payment(uuid, text) to authenticated;

notify pgrst, 'reload schema';
