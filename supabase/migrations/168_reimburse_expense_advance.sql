-- ============================================================================
-- Migration 168: reimburse an employee advance in one RPC (audit A1, 2026-12-22)
--
--  Why: ExpensesPage.handleConfirmReimburse wrote the reimbursement from the browser in 5 calls
--  (JV header, JV lines, payment_transactions, approve JV, expenses update). The expense row was
--  neither locked nor status-checked (`.eq('id', exp.id)` only), so two tabs or a retry after a
--  late failure posted the bank credit twice. A failed step after the JV could also leave an
--  orphan JV (rollbackJv was best effort).
--
--  reimburse_expense_advance(p_expense_id, p_payment_account_id, p_pay_date, p_slip_reference,
--  p_slip_key, p_slip_name) does the same postings in one transaction:
--    - role check as pay_expense (admin / accounting / management; auth.uid() null = SQL editor)
--    - payment account must be an active company_payment_accounts row of kind 'bank'
--    - `select ... for update` on the expense, then refuses: missing, cancelled, legacy, already
--      reimbursed (reimbursement_status 'คืนเงินแล้ว' or an active payment_stage 'advance_reimburse'
--      row: the same test pay_expense / cancel_expense_payment use, marker reimburse-rows-100)
--    - amount = sum of the expense's active payment_method 'employee_advance' payments (as the
--      client computed it); refuses when 0
--    - liability account = acct_role('employee_advance_payable') (pay_expense credited it)
--    - PV-REIMB number from next_monthly_doc_no, skipping numbers already taken (unique column)
--    - JV 'PAY' prefix, reference_type 'PAY', reference_id = expense id (unchanged from the client),
--      inserted pending, lines Dr liability / Cr bank, then approved, so
--      trg_verify_journal_balance runs
--    - payment_transactions row: document_type 'AP' (not 'EXP': expenses_with_payment sums EXP rows
--      as paid), payment_stage 'advance_reimburse', fields as the client wrote them
--    - expenses.reimbursement_status 'คืนเงินแล้ว', reimbursement_date = p_pay_date
--  The slip file is still uploaded to R2 by the client before the call (p_slip_key).
--
--  Rollback: drop function public.reimburse_expense_advance(uuid, uuid, date, text, text, text);
--  and restore the client flow from git. Rows it wrote stay (they are normal postings).
--  Idempotent (create or replace). Reload the PostgREST schema afterwards.
-- ============================================================================
begin;

create or replace function public.reimburse_expense_advance(
  p_expense_id uuid,
  p_payment_account_id uuid,
  p_pay_date date,
  p_slip_reference text default null,
  p_slip_key text default null,
  p_slip_name text default null
) returns public.payment_transactions
language plpgsql security definer set search_path = public as $$
declare
  v_e expenses%rowtype;
  v_pa company_payment_accounts%rowtype;
  v_pt payment_transactions%rowtype;
  v_liab_id uuid;
  v_bank_code text;
  v_net numeric(15,2);
  v_pv text;
  v_jv_id uuid;
  v_payer text;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์บันทึกการคืนเงินสำรองจ่าย';
  end if;
  if p_pay_date is null then
    raise exception 'กรุณาระบุวันที่โอนคืน';
  end if;

  select * into v_pa from company_payment_accounts where id = p_payment_account_id;
  if not found or not v_pa.is_active then
    raise exception 'ไม่พบบัญชีธนาคาร หรือถูกปิดใช้งาน';
  end if;
  if v_pa.kind <> 'bank' then
    raise exception 'การคืนเงินสำรองจ่ายต้องโอนจากบัญชีธนาคาร';
  end if;
  select account_code into v_bank_code from chart_of_accounts where id = v_pa.account_id;
  if v_bank_code is null then
    raise exception 'บัญชีธนาคารนี้ยังไม่ได้ผูกผังบัญชี';
  end if;
  v_liab_id := acct_role('employee_advance_payable');

  -- serialises reimbursements, payments and payment cancels of the same EXP
  select * into v_e from expenses where id = p_expense_id for update;
  if not found then
    raise exception 'ไม่พบเอกสารค่าใช้จ่าย';
  end if;
  if v_e.status = 'ยกเลิก' then
    raise exception 'EXP ถูกยกเลิกแล้ว';
  end if;
  if coalesce(v_e.is_legacy, false) then
    raise exception 'EXP รูปแบบเดิม ใช้การคืนเงินแบบนี้ไม่ได้';
  end if;
  if v_e.reimbursement_status = 'คืนเงินแล้ว' or exists (
       select 1 from payment_transactions
       where document_id = v_e.id and payment_stage = 'advance_reimburse'
         and coalesce(status, 'active') <> 'cancelled') then
    raise exception 'คืนเงินสำรองจ่ายของเอกสาร % แล้ว', v_e.expense_no;
  end if;

  select round(coalesce(sum(coalesce(amount_paid, 0)), 0), 2) into v_net
  from payment_transactions
  where document_type = 'EXP' and document_id = v_e.id and payment_method = 'employee_advance'
    and coalesce(status, 'active') <> 'cancelled';
  if v_net <= 0 then
    raise exception 'ไม่พบรายการพนักงานสำรองจ่ายที่ยังไม่ยกเลิกของ EXP นี้';
  end if;
  v_payer := coalesce(nullif(btrim(v_e.advance_payer_name), ''), 'ผู้สำรองจ่าย');

  loop
    v_pv := next_monthly_doc_no('PV-REIMB', p_pay_date);
    exit when not exists (select 1 from payment_transactions where transaction_no = v_pv);
  end loop;

  insert into journal_entries (
    entry_no, entry_date, reference_type, reference_id, project_id,
    description, accounting_status, created_by
  ) values (
    generate_journal_entry_no(p_pay_date, 'PAY'), p_pay_date, 'PAY', v_e.id, v_e.project_id,
    'โอนคืนเงินสำรองจ่ายค่าใช้จ่าย ' || v_e.expense_no || ' ให้แก่ ' || v_payer || ' [' || v_pv || ']'
      || coalesce(' [สลิป: ' || nullif(btrim(p_slip_name), '') || ']', ''),
    'รอดำเนินการ', auth.uid()
  ) returning id into v_jv_id;

  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  values
    (v_jv_id, v_liab_id, v_net, 0, 'ตัดเคลียร์ยอดเงินสำรองจ่าย - ' || v_e.expense_no),
    (v_jv_id, v_pa.account_id, 0, v_net, 'โอนเงินจากบัญชีบริษัท (' || v_bank_code || ') คืนแก่ ' || v_payer);

  insert into payment_transactions (
    transaction_no, document_type, document_id, document_no, project_id,
    payment_stage, payment_channel, payment_method, amount, amount_paid, payment_date,
    company_bank_account, slip_reference_no, slip_keys, notes, journal_entry_id, status, created_by
  ) values (
    v_pv, 'AP', v_e.id, v_e.expense_no, v_e.project_id,
    'advance_reimburse', 'โอนเงิน', 'transfer', v_net, v_net, p_pay_date,
    v_bank_code, coalesce(nullif(btrim(p_slip_reference), ''), nullif(btrim(p_slip_key), '')),
    case when nullif(btrim(p_slip_key), '') is not null then jsonb_build_array(btrim(p_slip_key)) else '[]'::jsonb end,
    'โอนเงินคืนสำรองจ่ายให้แก่ ' || v_payer, v_jv_id, 'active', auth.uid()
  ) returning * into v_pt;

  update journal_entries
     set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now()
   where id = v_jv_id;

  update expenses
     set reimbursement_status = 'คืนเงินแล้ว', reimbursement_date = p_pay_date, updated_at = now()
   where id = v_e.id;

  return v_pt;
end;
$$;

revoke all on function public.reimburse_expense_advance(uuid, uuid, date, text, text, text) from public, anon;
grant execute on function public.reimburse_expense_advance(uuid, uuid, date, text, text, text) to authenticated;

commit;

notify pgrst, 'reload schema';
