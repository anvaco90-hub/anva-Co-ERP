-- 143: pay_po_ap refuses a deposit_to_clear above the deposit still held in the advance account (T10).
-- Before: the RPC trusted the page. A final payment that sent deposit_to_clear 321 after the goods receipt had already cleared the deposit
-- cleared it twice (GL 2110-01 +321, 1170-01 -321). Now the RPC reads the uncleared balance itself, the same way the page does
-- (fetchPoPaymentContext): debit minus credit on the advance account over the PO's PAY and RI journals that are not cancelled.
-- The PO row is locked at the top of the function, and the receipt locks it too, so the balance cannot change under the check.
-- Everything else is the 142 body, unchanged; same signature, so create or replace is enough. Live body after this file: 143.
-- Do not re-run 133, 134 or 142. Reload the PostgREST schema after running.

begin;

create or replace function public.pay_po_ap(
  p_doc_type text,
  p_doc_id uuid,
  p_amount numeric,
  p_pay_date date,
  p_expected_paid numeric,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay jsonb := coalesce(p_payload, '{}'::jsonb);
  v_amount numeric := round(coalesce(p_amount, 0), 2);
  v_fee numeric := round(coalesce(nullif(v_pay->>'transfer_fee', '')::numeric, 0), 2);
  v_wht numeric := round(coalesce(nullif(v_pay->>'wht_amount', '')::numeric, 0), 2);
  v_dep numeric := round(coalesce(nullif(v_pay->>'deposit_to_clear', '')::numeric, 0), 2);
  v_pre boolean := coalesce(nullif(v_pay->>'is_pre_receipt_deposit', '')::boolean, false);
  v_total_payable numeric := round(coalesce(nullif(v_pay->>'total_payable', '')::numeric, 0), 2);
  v_date date := coalesce(p_pay_date, current_date);

  v_doc_no text;
  v_status text;
  v_pay_status text;
  v_paid numeric;
  v_ceiling numeric;
  v_total numeric;
  v_outstanding numeric;
  v_new_paid numeric;
  v_remaining numeric;

  v_cash_id uuid;
  v_ap_id uuid;
  v_adv_id uuid;
  v_wht_id uuid;
  v_fee_id uuid;
  v_cash_code text := v_pay->>'cash_bank_account_code';
  v_ap_code text := v_pay->>'ap_trade_code';
  v_adv_code text := v_pay->>'advance_deposit_code';
  v_wht_code text := v_pay->>'wht_account_code';

  v_voucher text;
  v_jv_no text;
  v_jv_id uuid;
  v_payment_id uuid;
  v_stage text := coalesce(nullif(v_pay->>'payment_stage', ''), 'full');
  v_channel text := coalesce(nullif(v_pay->>'payment_channel', ''), 'โอนเงิน');
  v_method_label text := coalesce(nullif(v_pay->>'method_label', ''), coalesce(nullif(v_pay->>'payment_channel', ''), 'โอนเงิน'));
  v_stage_label text;
  v_primary_acc uuid;
  v_primary_amt numeric;
  v_debit numeric;
  v_credit numeric;
  v_contact uuid;
  v_vendor_name text := coalesce(nullif(v_pay->>'vendor_name', ''), 'คู่ค้า');
  v_project uuid := nullif(v_pay->>'project_id', '')::uuid;
  v_po_net numeric;
  v_po_sub numeric;
  v_recv_value numeric;
  v_recv_debt numeric;
  v_uncleared numeric;
begin
  if not public.can_write('purchasing') then
    raise exception 'ไม่มีสิทธิ์จ่ายเงิน (ต้องมีสิทธิ์จัดซื้อ)';
  end if;
  if p_doc_type not in ('PO', 'AP') then
    raise exception 'จ่ายเงินเอกสารประเภท % ด้วยฟังก์ชันนี้ไม่ได้', p_doc_type;
  end if;
  if v_amount <= 0 then
    raise exception 'ยอดชำระต้องมากกว่า 0 บาท';
  end if;
  if v_fee < 0 or v_wht < 0 or v_dep < 0 then
    raise exception 'ค่าธรรมเนียม ภาษีหัก ณ ที่จ่าย และยอดล้างมัดจำต้องไม่ติดลบ';
  end if;

  -- lock the document row: a second payer waits here and then fails the paid-total check below
  if p_doc_type = 'PO' then
    select po_no, status, payment_status, coalesce(deposit_paid_amount, 0),
           greatest(coalesce(grand_total, 0), coalesce(net_amount, 0), coalesce(total_amount, 0))
      into v_doc_no, v_status, v_pay_status, v_paid, v_ceiling
      from purchase_orders where id = p_doc_id for update;
  else
    select ap_no, status, null, coalesce(paid_amount, 0), coalesce(total_debt, 0)
      into v_doc_no, v_status, v_pay_status, v_paid, v_ceiling
      from accounts_payable where id = p_doc_id for update;
  end if;
  if v_doc_no is null then
    raise exception 'ไม่พบเอกสาร % ที่จะจ่ายเงิน', p_doc_type;
  end if;
  if lower(coalesce(v_status, '')) in ('cancelled', 'canceled', 'ยกเลิก') or coalesce(v_pay_status, '') = 'ยกเลิก' then
    raise exception 'เอกสาร % ถูกยกเลิกแล้ว จ่ายเงินไม่ได้', v_doc_no;
  end if;

  if abs(v_paid - round(coalesce(p_expected_paid, 0), 2)) > 0.005 then
    raise exception 'paid total changed: ยอดที่จ่ายแล้วของ % เปลี่ยนไป (หน้านี้ %, ปัจจุบัน %) อาจมีคนจ่ายไปแล้ว', v_doc_no, round(coalesce(p_expected_paid, 0), 2), v_paid;
  end if;

  -- the page's document total, bounded by what the row itself says; falls back to the row when the page sent none
  v_total := case when v_total_payable > 0 then v_total_payable else v_ceiling end;
  if v_total > v_ceiling + 0.05 then
    raise exception 'ยอดเอกสารที่ส่งมา (%) เกินยอดของ % (%)', v_total, v_doc_no, v_ceiling;
  end if;
  v_outstanding := round(v_total - v_paid, 2);
  if v_outstanding <= 0.05 then
    raise exception 'เอกสาร % ชำระเงินครบถ้วนแล้ว ไม่สามารถทำรายการชำระซ้ำได้', v_doc_no;
  end if;
  if v_amount > v_outstanding + 0.01 then
    raise exception 'ยอดชำระ % เกินยอดค้างชำระ % ของ %', v_amount, v_outstanding, v_doc_no;
  end if;
  v_new_paid := round(v_paid + v_amount, 2);
  v_remaining := greatest(0, round(v_outstanding - v_amount, 2));

  -- accounts
  select id into v_cash_id from chart_of_accounts where account_code = v_cash_code;
  select id into v_ap_id from chart_of_accounts where account_code = v_ap_code;
  select id into v_adv_id from chart_of_accounts where account_code = v_adv_code;
  select id into v_wht_id from chart_of_accounts where account_code = v_wht_code;
  select id into v_fee_id from chart_of_accounts where account_code = '5250-01';
  if v_cash_id is null then
    raise exception 'ไม่พบบัญชีเงินสด/ธนาคาร (%) ในผังบัญชี', v_cash_code;
  end if;
  if v_fee > 0 and v_fee_id is null then
    raise exception 'ไม่พบบัญชีค่าธรรมเนียมธนาคาร (5250-01) ในผังบัญชี';
  end if;
  if (v_pre or v_dep > 0) and v_adv_id is null then
    raise exception 'ไม่พบบัญชีเงินจ่ายล่วงหน้า/มัดจำ (%) ในผังบัญชี', v_adv_code;
  end if;
  if v_dep > 0 and p_doc_type = 'PO' then
    select coalesce(sum(l.debit - l.credit), 0) into v_uncleared
      from journal_entries je
      join journal_entry_lines l on l.journal_entry_id = je.id and l.account_id = v_adv_id
     where je.reference_type in ('PAY', 'RI')
       and coalesce(je.accounting_status, '') <> 'ยกเลิก'
       and (je.reference_id = p_doc_id or je.reference_id in (select id from goods_receipts where po_id = p_doc_id));
    if v_dep > greatest(round(v_uncleared, 2), 0) + 0.01 then
      raise exception 'ล้างมัดจำ % เกินมัดจำคงค้างของ % (% บาท) อาจมีการล้างไปแล้วตอนรับของ', v_dep, v_doc_no, greatest(round(v_uncleared, 2), 0);
    end if;
  end if;
  if not v_pre and v_ap_id is null then
    raise exception 'ไม่พบบัญชีเจ้าหนี้การค้า (%) ในผังบัญชี', v_ap_code;
  end if;
  if v_wht > 0 and v_wht_id is null then
    raise exception 'ไม่พบบัญชีภาษีหัก ณ ที่จ่ายค้างจ่าย (%) ในผังบัญชี', v_wht_code;
  end if;

  if v_wht > 0 then
    select id into v_contact from contacts where id = coalesce(nullif(v_pay->>'contact_id', '')::uuid, nullif(v_pay->>'vendor_id', '')::uuid);
    if v_contact is null then
      raise exception 'ไม่พบผู้รับเงิน (contact) ของผู้ขายสำหรับภาษีหัก ณ ที่จ่าย — ยังไม่ได้บันทึกการจ่ายเงิน';
    end if;
  end if;

  v_voucher := public.next_monthly_doc_no('PV', v_date);
  v_jv_no := public.generate_journal_entry_no(v_date, 'PAY');
  v_stage_label := case v_stage
    when 'deposit' then 'มัดจำงวดแรก'
    when 'installment' then 'แบ่งจ่ายบางส่วน (งวด)'
    when 'remaining' then 'งวดคงเหลือปิดยอด'
    else 'เต็มจำนวน' end;

  -- JV header first as 'รออนุมัติ' (the balance trigger runs on approval); approved at the end
  insert into journal_entries (entry_no, entry_date, reference_type, reference_id, project_id, description, accounting_status)
  values (
    v_jv_no, v_date, 'PAY', p_doc_id, v_project,
    'จ่ายชำระเงิน' || v_stage_label || ' เอกสาร ' || v_doc_no || ' (' || v_vendor_name || ') ผ่าน ' || v_method_label || ' [' || v_voucher || ']',
    'รออนุมัติ'
  ) returning id into v_jv_id;

  v_primary_acc := case when v_pre and v_adv_id is not null then v_adv_id else v_ap_id end;
  v_primary_amt := round(v_amount + v_wht + v_dep, 2);

  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  values (v_jv_id, v_primary_acc, v_primary_amt, 0,
    case when v_pre then 'จ่ายมัดจำ/ล่วงหน้าก่อนรับของ ' || v_doc_no || ' (' || v_stage_label || ') [' || v_voucher || ']'
         else 'ตัดเจ้าหนี้การค้า ' || v_doc_no || ' (' || v_stage_label || ') [' || v_voucher || ']' end);
  if v_fee > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
    values (v_jv_id, v_fee_id, v_fee, 0, 'ค่าธรรมเนียมโอนเงินธนาคาร - ' || v_doc_no);
  end if;
  if v_dep > 0 and not v_pre then
    insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
    values (v_jv_id, v_adv_id, 0, v_dep, 'ล้างยอดเงินมัดจำล่วงหน้า - ' || v_doc_no);
  end if;
  if v_wht > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
    values (v_jv_id, v_wht_id, 0, v_wht,
      'ภาษีหัก ณ ที่จ่าย ' || coalesce(v_pay->>'wht_rate', '0') || '% (' || coalesce(v_pay->>'wht_form_type', '') || ') - ' || v_doc_no);
  end if;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  values (v_jv_id, v_cash_id, 0, round(v_amount + v_fee, 2), 'จ่ายเงินตามเอกสาร ' || v_doc_no || ' (' || v_method_label || ') [' || v_voucher || ']');

  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into v_debit, v_credit
    from journal_entry_lines where journal_entry_id = v_jv_id;
  if v_debit <= 0 or abs(v_debit - v_credit) > 0.005 then
    raise exception 'รายการบัญชีไม่สมดุล (เดบิต % เครดิต %) — ยังไม่ได้บันทึกการจ่ายเงิน', v_debit, v_credit;
  end if;

  insert into payment_transactions (
    transaction_no, document_type, document_id, document_no, contact_id, vendor_id, project_id,
    payment_stage, payment_channel, payment_date, amount_paid, transfer_fee,
    vendor_bank_name, vendor_bank_account, vendor_promptpay_no,
    company_bank_code, company_bank_account, slip_reference_no,
    cheque_no, cheque_bank, cheque_date, cheque_payee_name, cash_voucher_no, cash_source_account,
    journal_entry_id, notes, wht_rate, wht_amount, wht_form_type, tax_base_amount, is_pre_receipt_deposit, created_by
  ) values (
    v_voucher, p_doc_type, p_doc_id, v_doc_no,
    nullif(v_pay->>'contact_id', '')::uuid, nullif(v_pay->>'vendor_id', '')::uuid, v_project,
    v_stage, v_channel, v_date, v_amount, v_fee,
    v_pay->>'vendor_bank_name', v_pay->>'vendor_bank_account', v_pay->>'vendor_promptpay_no',
    v_pay->>'company_bank_code', v_pay->>'company_bank_account', v_pay->>'slip_reference_no',
    v_pay->>'cheque_no', v_pay->>'cheque_bank', nullif(v_pay->>'cheque_date', '')::date, v_pay->>'cheque_payee_name',
    v_pay->>'cash_voucher_no', v_pay->>'cash_source_account',
    v_jv_id, v_pay->>'notes',
    coalesce(nullif(v_pay->>'wht_rate', '')::numeric, 0), v_wht, v_pay->>'wht_form_type',
    coalesce(nullif(v_pay->>'tax_base_amount', '')::numeric, 0), v_pre, auth.uid()
  ) returning id into v_payment_id;

  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv_id;

  if v_wht > 0 then
    insert into tax_records (
      tax_type, tax_month, tax_year, document_date, document_no, vendor_tax_invoice_no,
      contact_id, project_id, base_amount, vat_amount, wht_rate, wht_amount, status, journal_entry_id
    ) values (
      case when v_pay->>'wht_tax_type' = 'WHT_3' then 'WHT_3' else 'WHT_53' end,
      extract(month from v_date)::int, extract(year from v_date)::int, v_date,
      v_doc_no || ' (' || v_voucher || ')', v_voucher,
      v_contact, v_project, round(coalesce(nullif(v_pay->>'tax_base_amount', '')::numeric, 0), 2), 0,
      coalesce(nullif(v_pay->>'wht_rate', '')::numeric, 0), v_wht, 'รอยื่นภาษี', v_jv_id
    );
  end if;

  if p_doc_type = 'PO' then
    update purchase_orders
       set deposit_paid_amount = v_new_paid,
           remaining_amount = v_remaining,
           payment_status = case when v_remaining <= 0.05 then 'ชำระครบแล้ว' else 'จ่ายมัดจำแล้ว' end,
           updated_at = now()
     where id = p_doc_id;
    -- AP rows of the PO: the debt is the value received so far (the PO update above made the trigger set it to the whole net)
    select net_amount, total_amount into v_po_net, v_po_sub from purchase_orders where id = p_doc_id;
    select coalesce(sum(least(coalesce(qty_received, 0), quantity) * unit_price), 0)
      into v_recv_value from purchase_order_items where po_id = p_doc_id;
    v_recv_debt := case when coalesce(v_po_sub, 0) > 0 and v_recv_value > 0
      then round(coalesce(v_po_net, 0) * least(1, v_recv_value / v_po_sub), 2) else null end;
    update accounts_payable
       set total_debt = coalesce(v_recv_debt, total_debt),
           paid_amount = v_new_paid,
           remaining_amount = greatest(0, round(coalesce(v_recv_debt, total_debt) - v_new_paid, 2)),
           status = case
             when greatest(0, round(coalesce(v_recv_debt, total_debt) - v_new_paid, 2)) <= 0.05 and coalesce(v_recv_debt, total_debt) > 0 then 'paid'
             when v_new_paid > 0 then 'partial'
             else 'pending' end,
           updated_at = now()
     where po_id = p_doc_id
       and lower(coalesce(status, '')) not in ('cancelled', 'canceled', 'ยกเลิก');
  else
    update accounts_payable
       set paid_amount = v_new_paid,
           remaining_amount = v_remaining,
           status = case when v_remaining <= 0.05 then 'paid' else 'partial' end,
           updated_at = now()
     where id = p_doc_id;
  end if;

  return jsonb_build_object(
    'voucher_no', v_voucher, 'jv_no', v_jv_no, 'jv_id', v_jv_id,
    'payment_id', v_payment_id, 'remaining', v_remaining, 'stage', v_stage
  );
end;
$$;

revoke all on function public.pay_po_ap(text, uuid, numeric, date, numeric, jsonb) from public, anon;
grant execute on function public.pay_po_ap(text, uuid, numeric, date, numeric, jsonb) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
