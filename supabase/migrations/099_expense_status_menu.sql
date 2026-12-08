-- MIGRATION 099: status menu on the expense list
--   1) set_expense_status: change an EXP's business status and move the books with it, in one transaction.
--      Going back from paid cancels the employee reimbursement, then every active payment.
--   2) cancel_expense_payment refuses a payment made by a paid PAY preparation (void the preparation instead).
--      void_payment_preparation marks its own transaction so it can still cancel those payments.
-- Safe to run again. After it: reload the PostgREST schema (last line).

begin;

do $do$
declare
  def text;
  anchor text;
begin
  def := pg_get_functiondef('public.cancel_expense_payment(uuid, text)'::regprocedure);
  if position('pay-prep-guard-099' in def) = 0 then
    anchor := 'perform sales_billing_void_journal(v_pt.journal_entry_id, null);';
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'anchor not found exactly once in cancel_expense_payment, nothing was changed';
    end if;
    execute replace(def, anchor, $patch$-- pay-prep-guard-099
  if exists (
    select 1 from payment_preparations p
    join payment_preparation_items i on i.payment_preparation_id = p.id
    where p.pay_no = v_pt.slip_reference_no and p.status = 'โอนจ่ายแล้ว' and i.expense_id = v_e.id
      and coalesce(current_setting('app.voiding_pay_prep', true), '') <> p.pay_no
  ) then
    raise exception 'รายการจ่ายนี้มาจากใบเตรียมจ่าย % ให้ยกเลิกใบเตรียมจ่ายแทน', v_pt.slip_reference_no;
  end if;

  $patch$ || anchor);
  end if;

  def := pg_get_functiondef('public.void_payment_preparation(uuid, text)'::regprocedure);
  if position('pay-prep-guard-099' in def) = 0 then
    anchor := 'perform cancel_expense_payment(';
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'anchor not found exactly once in void_payment_preparation, nothing was changed';
    end if;
    execute replace(def, anchor, $patch$-- pay-prep-guard-099
      perform set_config('app.voiding_pay_prep', v_p.pay_no, true);
      $patch$ || anchor);
  end if;
end $do$;

create or replace function public.set_expense_status(p_id uuid, p_status text, p_reason text default null)
returns public.expenses
language plpgsql security definer set search_path = public as $$
declare
  v_e expenses%rowtype;
  v_pt record;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์เปลี่ยนสถานะค่าใช้จ่าย';
  end if;
  if p_status is null or p_status not in ('รอดำเนินการ', 'รอชำระเงิน', 'รอคืนเงินสำรองจ่าย', 'ยกเลิก') then
    raise exception 'สถานะไม่ถูกต้อง';
  end if;

  select * into v_e from expenses where id = p_id for update;
  if not found then raise exception 'ไม่พบใบค่าใช้จ่าย'; end if;
  if v_e.status = 'ยกเลิก' then raise exception 'ใบค่าใช้จ่ายถูกยกเลิกแล้ว'; end if;
  if coalesce(v_e.is_legacy, false) or (v_e.po_id is null and v_e.journal_entry_id is null) then
    raise exception 'เอกสารค่าใช้จ่ายเดิมเปลี่ยนสถานะไม่ได้';
  end if;

  -- a PO-linked EXP is paid and un-paid through its PO; only the two unpaid labels can change here
  if v_e.po_id is not null then
    if p_status not in ('รอดำเนินการ', 'รอชำระเงิน')
       or (select paid_amount from expenses_with_payment where id = p_id) > 0 then
      raise exception 'EXP นี้ผูกกับ PO ให้จัดการการจ่ายเงินผ่าน PO';
    end if;
  else
    if p_status = 'รอคืนเงินสำรองจ่าย' and v_e.reimbursement_status is distinct from 'คืนเงินแล้ว' then
      raise exception 'ใบนี้ยังไม่ได้คืนเงินพนักงาน ให้บันทึกการจ่ายแบบพนักงานสำรองจ่าย';
    end if;

    -- 1) take back the reimbursement first: cancel_expense_payment refuses an advance that was repaid
    if v_e.reimbursement_status = 'คืนเงินแล้ว' then
      if coalesce(btrim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิก'; end if;
      if not exists (select 1 from payment_transactions
                     where document_id = v_e.id and payment_stage = 'advance_reimburse'
                       and coalesce(status, 'active') <> 'cancelled') then
        raise exception 'ไม่พบรายการคืนเงินของเอกสารนี้ ตรวจสอบก่อนเปลี่ยนสถานะ';
      end if;
      for v_pt in
        select id, journal_entry_id from payment_transactions
        where document_id = v_e.id and payment_stage = 'advance_reimburse'
          and coalesce(status, 'active') <> 'cancelled'
        for update
      loop
        if v_pt.journal_entry_id is null then
          raise exception 'รายการคืนเงินไม่มีรายการบัญชี (JV) ผูกอยู่ ตรวจสอบก่อนเปลี่ยนสถานะ';
        end if;
        perform sales_billing_void_journal(v_pt.journal_entry_id, null);
        update payment_transactions
        set status = 'cancelled', cancelled_at = now(), cancel_reason = btrim(p_reason)
        where id = v_pt.id;
      end loop;
      update expenses
      set reimbursement_status = 'รอคืนเงินสำรองจ่าย', reimbursement_date = null, updated_at = now()
      where id = v_e.id
      returning * into v_e;
      if p_status = 'รอคืนเงินสำรองจ่าย' then return v_e; end if;
    end if;

    -- 2) then every active payment (WHT-filed and PAY-preparation guards live in cancel_expense_payment)
    for v_pt in
      select id from payment_transactions
      where document_type = 'EXP' and document_id = v_e.id
        and coalesce(payment_stage, '') <> 'advance_reimburse'
        and coalesce(status, 'active') <> 'cancelled'
      order by created_at desc, id
    loop
      perform cancel_expense_payment(v_pt.id, p_reason);
    end loop;

    if p_status = 'ยกเลิก' then
      return cancel_expense(v_e.id, p_reason);
    end if;
  end if;

  update expenses set status = p_status, updated_at = now() where id = p_id returning * into v_e;
  return v_e;
end $$;

revoke all on function public.set_expense_status(uuid, text, text) from public, anon, service_role;
grant execute on function public.set_expense_status(uuid, text, text) to authenticated;

commit;

notify pgrst, 'reload schema';
