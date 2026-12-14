-- 139: save_purchase_order returns jsonb instead of a uuid (ponytail review of 136 / 137, finding 2).
-- Before: it returned only the PO id, so after saving a paid PO the form worked out its "owed more / paid too much" message from the paid
-- total it read when the page opened. After a payment made meanwhile the message could be missing or wrong.
-- Now: it returns {id, had_payment, paid, owed}: id of the PO, whether the PO had a payment when the row was locked, the paid total read
-- under the lock, and owed = net_amount - paid (negative = paid too much; null on create). POForm builds the message from these.
-- A return type cannot be changed by create or replace, so the old function is dropped first (same transaction, so there is no gap).
-- Everything else is the 138 body, unchanged. Live body after this file: 139. Do not re-run 135, 136, 137 or 138.
-- After running: reload the PostgREST schema (the notify below does it). The checks in supabase/tests/135..137 were changed to read ->>'id'.

begin;

drop function if exists public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb);

create function public.save_purchase_order(
  p_po_id uuid,
  p_pr_id uuid,
  p_project_id uuid,
  p_vendor_id uuid,
  p_items jsonb,
  p_extra jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_po_no text;
  v_item jsonb;
  v_name text;
  v_qty numeric;
  v_price numeric;
  v_total numeric(15,2) := 0;
  v_po purchase_orders%rowtype;
  v_had_payment boolean := false;
  v_paid numeric;
  v_net numeric;
  v_sub numeric;
  v_remaining numeric;
  v_received_value numeric;
  v_ap_debt numeric;
  v_ap_id uuid;
  v_ap_remaining numeric;
begin
  if not public.can_write('purchasing') then
    raise exception 'ไม่มีสิทธิ์บันทึกใบสั่งซื้อ' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ต้องมีรายการอย่างน้อย 1 รายการ';
  end if;

  if p_po_id is not null then
    select * into v_po from purchase_orders where id = p_po_id for update;
    if not found then raise exception 'ไม่พบใบสั่งซื้อ'; end if;
    v_paid := coalesce(v_po.deposit_paid_amount, 0);
    v_had_payment := v_paid > 0 and v_po.payment_status in ('ชำระครบแล้ว', 'จ่ายมัดจำแล้ว');
    v_remaining := round(coalesce((jsonb_populate_record(null::public.purchase_orders, coalesce(p_extra, '{}'::jsonb))).net_amount, 0) - v_paid, 2);
    perform public.update_purchase_order(p_po_id, p_vendor_id, p_items);
    v_id := p_po_id;
  elsif p_pr_id is not null then
    v_id := public.create_purchase_order(p_pr_id, p_project_id, p_vendor_id, p_items);
  else
    v_po_no := public.next_doc_no('PO');

    insert into purchase_orders (po_no, pr_id, project_id, vendor_id, order_date, status, created_at)
    values (v_po_no, null, p_project_id, p_vendor_id, current_date, 'open', now())
    returning id into v_id;

    for v_item in select * from jsonb_array_elements(p_items) loop
      v_name := trim(coalesce(v_item->>'item_name', ''));
      v_qty := coalesce(nullif(v_item->>'quantity', '')::numeric, 1);
      v_price := coalesce(nullif(v_item->>'unit_price', '')::numeric, 0);
      if v_name = '' then raise exception 'ชื่อรายการห้ามว่าง'; end if;
      if v_qty <= 0 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
      if v_price < 0 then raise exception 'ราคาต่อหน่วยไม่ถูกต้อง'; end if;
      insert into purchase_order_items (po_id, item_id, item_name, quantity, unit, unit_price, total_amount)
      values (
        v_id,
        nullif(v_item->>'item_id', '')::uuid,
        v_name,
        v_qty,
        coalesce(nullif(v_item->>'unit', ''), 'รายการ'),
        v_price,
        round(v_qty * v_price, 2)
      );
      v_total := v_total + round(v_qty * v_price, 2);
    end loop;

    update purchase_orders set total_amount = v_total, grand_total = v_total where id = v_id;
  end if;

  update public.purchase_orders po set
    buyer_name = r.buyer_name,
    payment_type = r.payment_type,
    deposit_type = r.deposit_type,
    deposit_percent = r.deposit_percent,
    deposit_amount = r.deposit_amount,
    remaining_amount = case when p_po_id is not null then greatest(0, v_remaining) else r.remaining_amount end,
    payment_channel_requested = r.payment_channel_requested,
    payment_status = case when v_had_payment then (case when v_remaining > 0.05 then 'จ่ายมัดจำแล้ว' else 'ชำระครบแล้ว' end) else r.payment_status end,
    quotation_id = r.quotation_id,
    sales_quotation_no = r.sales_quotation_no,
    quotation_no = r.quotation_no,
    quotation_date = r.quotation_date,
    quotation_url = r.quotation_url,
    total_amount = r.total_amount,
    grand_total = r.grand_total,
    tax_type = r.tax_type,
    vat_rate = r.vat_rate,
    vat_amount = r.vat_amount,
    wht_rate = r.wht_rate,
    wht_amount = r.wht_amount,
    net_amount = r.net_amount,
    vendor_tax_invoice_no = r.vendor_tax_invoice_no,
    tax_invoice_date = r.tax_invoice_date,
    expected_delivery_date = r.expected_delivery_date,
    delivery_address = r.delivery_address,
    notes = r.notes,
    project_id = r.project_id,
    customer_name = r.customer_name,
    custom_project_name = r.custom_project_name,
    custom_vendor_name = r.custom_vendor_name
  from jsonb_populate_record(null::public.purchase_orders, coalesce(p_extra, '{}'::jsonb)) r
  where po.id = v_id;

  if v_had_payment then
    select net_amount, total_amount into v_net, v_sub from purchase_orders where id = v_id;

    select coalesce(sum(least(coalesce(qty_received, 0), quantity) * unit_price), 0)
      into v_received_value from purchase_order_items where po_id = v_id;
    v_ap_debt := case when coalesce(v_sub, 0) > 0
      then round(coalesce(v_net, 0) * least(1, v_received_value / v_sub), 2) else 0 end;

    if v_ap_debt > 0 then
      select id into v_ap_id from accounts_payable where po_id = v_id order by created_at asc limit 1;
      if v_ap_id is not null then
        v_ap_remaining := greatest(0, round(v_ap_debt - v_paid, 2));
        update accounts_payable set
          total_debt = v_ap_debt,
          paid_amount = v_paid,
          remaining_amount = v_ap_remaining,
          status = case when v_ap_remaining <= 0.05 then 'paid' else 'partial' end,
          updated_at = now()
        where id = v_ap_id;
      end if;
    end if;
  end if;

  return jsonb_build_object('id', v_id, 'had_payment', v_had_payment, 'paid', v_paid, 'owed', v_remaining);
end $$;

revoke all on function public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
