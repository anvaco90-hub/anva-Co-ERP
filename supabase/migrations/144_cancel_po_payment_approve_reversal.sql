-- MIGRATION 144 (T1): cancel_po_payment approves the reversing journal it creates.
--   Body is migration 102's; the only change is the approval of the reversal JV of an approved payment JV.
--   A payment JV that was still pending is cancelled as before (no reversal). Safe to run again.
--   shortcut: the reversal is found by reference + description (sales_billing_void_journal returns nothing); upgrade
--   by making that helper return the new id.
begin;

create or replace function public.cancel_po_payment(p_payment_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_pt payment_transactions%rowtype;
  v_po purchase_orders%rowtype;
  v_ap accounts_payable%rowtype;
  v_amt numeric(15,2);
  v_paid numeric(15,2);
  v_po_id uuid;
  v_orig journal_entries%rowtype;
  v_rev uuid;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ยกเลิกการจ่ายเงิน';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'กรุณาระบุเหตุผลการยกเลิก';
  end if;

  select * into v_pt from payment_transactions where id = p_payment_id;
  if not found or v_pt.document_type not in ('PO', 'AP') then
    raise exception 'ไม่พบรายการจ่ายเงินของ PO/เจ้าหนี้';
  end if;

  -- lock the document first, then the payment row
  if v_pt.document_type = 'PO' then
    select * into v_po from purchase_orders where id = v_pt.document_id for update;
    if not found then raise exception 'ไม่พบใบสั่งซื้อของรายการจ่ายนี้'; end if;
    v_po_id := v_po.id;
  else
    select * into v_ap from accounts_payable where id = v_pt.document_id for update;
    if not found then raise exception 'ไม่พบเจ้าหนี้ของรายการจ่ายนี้'; end if;
    v_po_id := v_ap.po_id;
  end if;

  select * into v_pt from payment_transactions where id = p_payment_id for update;
  if coalesce(v_pt.status, 'active') = 'cancelled' then
    raise exception 'รายการจ่ายเงินนี้ถูกยกเลิกแล้ว';
  end if;
  if v_pt.journal_entry_id is not null and exists (
       select 1 from tax_records where journal_entry_id = v_pt.journal_entry_id and status = 'ยื่นภาษีแล้ว') then
    raise exception 'ภาษีหัก ณ ที่จ่ายของรายการนี้ยื่นแล้ว ยกเลิกไม่ได้';
  end if;

  if v_pt.journal_entry_id is not null then
    select * into v_orig from journal_entries where id = v_pt.journal_entry_id;
  end if;
  perform sales_billing_void_journal(v_pt.journal_entry_id, null);
  -- the payment JV was approved at payment time (pay_po_ap), so its reversal is approved with it; otherwise the GL
  -- keeps showing the cancelled payment as paid while the PO and AP already show it unpaid (T1)
  if v_orig.accounting_status = 'อนุมัติแล้ว' then
    select id into v_rev from journal_entries
    where reference_type = v_orig.reference_type and reference_id is not distinct from v_orig.reference_id
      and accounting_status = 'รอดำเนินการ'
      and description = 'กลับรายการ ' || coalesce(v_orig.description, v_orig.entry_no)
    order by created_at desc, entry_no desc limit 1;
    if v_rev is not null then
      update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_rev;
    end if;
  end if;

  update payment_transactions
  set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason
  where id = p_payment_id;

  v_amt := coalesce(nullif(v_pt.amount_paid, 0), v_pt.amount, 0);

  if v_pt.document_type = 'PO' then
    v_paid := greatest(0, round(coalesce(v_po.deposit_paid_amount, 0) - v_amt, 2));
    update purchase_orders
    set deposit_paid_amount = v_paid,
        remaining_amount = coalesce(remaining_amount, 0) + v_amt,
        payment_status = case when v_paid <= 0.05 then 'รอชำระเงิน' else 'จ่ายมัดจำแล้ว' end,
        updated_at = now()
    where id = v_po.id;
    -- same arithmetic as syncPoApPayment / computeApBalance on the client
    update accounts_payable
    set paid_amount = v_paid,
        remaining_amount = greatest(0, round(coalesce(total_debt, 0) - v_paid, 2)),
        status = case when coalesce(total_debt, 0) - v_paid <= 0.05 then 'paid'
                      when v_paid > 0 then 'partial' else 'pending' end,
        updated_at = now()
    where po_id = v_po.id and coalesce(status, '') <> 'cancelled';
  else
    v_paid := greatest(0, round(coalesce(v_ap.paid_amount, 0) - v_amt, 2));
    update accounts_payable
    set paid_amount = v_paid,
        remaining_amount = greatest(0, round(coalesce(total_debt, 0) - v_paid, 2)),
        status = case when coalesce(total_debt, 0) - v_paid <= 0.05 then 'paid'
                      when v_paid > 0 then 'partial' else 'pending' end,
        updated_at = now()
    where id = v_ap.id;
  end if;
end;
$$;

revoke all on function public.cancel_po_payment(uuid, text) from public, anon, service_role;
grant execute on function public.cancel_po_payment(uuid, text) to authenticated;

commit;

notify pgrst, 'reload schema';
