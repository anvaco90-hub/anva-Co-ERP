-- MIGRATION 102: cancel a PO that was already received, and cancel a PO payment
--   1. cancel_po_payment(payment_id, reason): voids the payment JV (pending -> 'ยกเลิก', approved -> reversing JV)
--      and its WHT tax_records, marks the payment 'cancelled', and takes the amount back off the PO
--      (deposit_paid_amount, remaining_amount, payment_status) and its AP rows.
--   2. cancel_purchase_order is patched in place (keeps the role check from 080): a PO with receipts can now be
--      cancelled when (a) it has no active payment and (b) nothing from its receipts was issued from stock.
--      Then, per receipt: stock lots deleted, inventory qty and average cost rolled back, the receipt JV voided
--      (INPUT_VAT tax_records too), the receipt marked accounting_status 'ยกเลิก', AP rows zeroed and set
--      'cancelled', and the PR released.
--   3. post_goods_receipt_accounting_and_ap ignores cancelled payments when it works out what is paid.
--   Patched functions are rewritten through pg_get_functiondef so 080/083/092/101 stay in. Each patch checks its
--   anchor and raises (nothing changes) if the live body is not what this file expects. Safe to run again.
--   shortcut: the average cost roll-back is the exact inverse of the receipt's moving-average step only when no
--   other receipt or issue changed the average in between; upgrade to a lot-based cost if that matters.
begin;

-- 1) payments ----------------------------------------------------------------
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

  perform sales_billing_void_journal(v_pt.journal_entry_id, null);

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

-- 2) cancel_purchase_order reverses its receipts ------------------------------
do $$
declare
  def text;
  anchor constant text := 'update purchase_orders set status = ''cancelled''';
  patch constant text := $new$/* po-cancel-reversal-102 */
  declare
    v_gr record;
    v_lot record;
    v_inv record;
    v_new_qty numeric;
  begin
    if coalesce(v_po.deposit_paid_amount, 0) > 0.01 or exists (
         select 1 from payment_transactions pt
         where coalesce(pt.status, 'active') <> 'cancelled'
           and ((pt.document_type = 'PO' and pt.document_id = p_po_id)
             or (pt.document_type = 'AP' and pt.document_id in (select id from accounts_payable where po_id = p_po_id)))) then
      raise exception 'ใบสั่งซื้อนี้มีการจ่ายเงินแล้ว ต้องยกเลิกรายการจ่ายเงินก่อน';
    end if;

    for v_gr in
      select * from goods_receipts
      where po_id = p_po_id and coalesce(accounting_status, '') <> 'ยกเลิก' for update
    loop
      if exists (
           select 1 from stock_lots sl join goods_receipt_items gri on gri.id = sl.grn_item_id
           where gri.grn_id = v_gr.id and sl.qty_remaining < sl.qty_received) then
        raise exception 'ของจากใบรับของ % ถูกเบิกไปแล้ว ต้องคืนของหรือปรับสต็อกก่อนยกเลิก', v_gr.grn_no;
      end if;
      if exists (select 1 from tax_records
                 where tax_type = 'INPUT_VAT' and document_no = v_gr.grn_no and status = 'ยื่นภาษีแล้ว') then
        raise exception 'ภาษีซื้อของใบรับของ % ยื่นแล้ว ยกเลิกไม่ได้', v_gr.grn_no;
      end if;

      for v_lot in
        select sl.id, sl.item_id, sl.qty_received as q, sl.unit_cost as c
        from stock_lots sl join goods_receipt_items gri on gri.id = sl.grn_item_id
        where gri.grn_id = v_gr.id
      loop
        select qty_on_hand, avg_unit_cost into v_inv from inventory_items where id = v_lot.item_id for update;
        v_new_qty := coalesce(v_inv.qty_on_hand, 0) - v_lot.q;
        if v_new_qty < 0 then
          raise exception 'สต็อกคงเหลือน้อยกว่าที่รับจากใบรับของ % ต้องปรับสต็อกก่อนยกเลิก', v_gr.grn_no;
        end if;
        update inventory_items
        set qty_on_hand = v_new_qty,
            avg_unit_cost = case when v_new_qty > 0
              then greatest(0, round((coalesce(v_inv.qty_on_hand, 0) * coalesce(v_inv.avg_unit_cost, 0) - v_lot.q * v_lot.c) / v_new_qty, 2))
              else coalesce(v_inv.avg_unit_cost, 0) end,
            updated_at = now()
        where id = v_lot.item_id;
        delete from stock_lots where id = v_lot.id;
      end loop;

      perform sales_billing_void_journal(v_gr.journal_entry_id, null);
      update tax_records set status = 'ยกเลิก', updated_at = now()
      where tax_type = 'INPUT_VAT' and document_no = v_gr.grn_no and status <> 'ยกเลิก';
      update goods_receipts set accounting_status = 'ยกเลิก' where id = v_gr.id;
    end loop;

    update accounts_payable
    set status = 'cancelled', total_debt = 0, paid_amount = 0, remaining_amount = 0, updated_at = now()
    where po_id = p_po_id and coalesce(status, '') <> 'cancelled';

    if v_po.pr_id is not null then
      update purchase_requisitions set status = 'pending' where id = v_po.pr_id and status = 'ordered';
    end if;
  end;

  $new$;
begin
  def := pg_get_functiondef('public.cancel_purchase_order(uuid, text)'::regprocedure);
  if position('po-cancel-reversal-102' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'cancel_purchase_order: anchor not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, patch || anchor);
  end if;
end $$;

-- 3) receipt posting ignores cancelled payments --------------------------------
do $$
declare
  def text;
  anchor constant text := 'where document_id = v_gr.po_id;';
  fixed constant text := 'where document_id = v_gr.po_id and coalesce(status, ''active'') <> ''cancelled'';';
begin
  def := pg_get_functiondef('public.post_goods_receipt_accounting_and_ap(uuid)'::regprocedure);
  if position(fixed in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'post_goods_receipt_accounting_and_ap: anchor not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, fixed);
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
