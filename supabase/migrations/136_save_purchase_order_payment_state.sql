-- 136: save_purchase_order owns the payment state of an edited PO (code review of 135, findings 1 and 2).
-- Before: POForm computed remaining_amount and payment_status from the paid total it read when the page opened, sent them in p_extra,
-- then re-synced accounts_payable with a second browser write using the same old number. A payment made between page load and save
-- was overwritten (PO shown as unpaid, payable twice), and a failed AP write only logged a warning.
-- Now, on an edit, the function locks the PO row first (pay_po_ap locks the same row, so a payment either lands before the save or waits
-- for it), then after the update it
--   1. sets remaining_amount = net_amount - current deposit_paid_amount (never below 0);
--   2. if the PO had a payment (paid > 0 and status 'ชำระครบแล้ว' / 'จ่ายมัดจำแล้ว'), sets payment_status to 'จ่ายมัดจำแล้ว' when more than 0.05 is
--      still owed, else 'ชำระครบแล้ว'; without a payment it keeps what p_extra says;
--   3. if the PO had a payment, re-syncs the earliest accounts_payable row of the PO: debt = net_amount x received share of the new total,
--      paid = current paid total, remaining = debt - paid, status 'paid' / 'partial'. Same rule POForm used, now in the same transaction.
-- Create paths are unchanged. p_extra keys remaining_amount and payment_status are ignored for an edit of a PO with a payment.
-- Side effect: the AP row is now updated by this function (security definer) for any user who may write purchasing, not only accounting roles.
-- Idempotent: create or replace, same signature as 135. After running: reload the PostgREST schema (the notify below does it).

begin;

create or replace function public.save_purchase_order(
  p_po_id uuid,
  p_pr_id uuid,
  p_project_id uuid,
  p_vendor_id uuid,
  p_items jsonb,
  p_extra jsonb default '{}'::jsonb
) returns uuid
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
    perform public.update_purchase_order(p_po_id, p_vendor_id, p_items);
    v_id := p_po_id;
  elsif p_pr_id is not null then
    v_id := public.create_purchase_order(p_pr_id, p_project_id, p_vendor_id, p_items);
  else
    begin
      v_po_no := public.next_doc_no('PO');
    exception when others then
      v_po_no := 'PO' || to_char(current_date, 'YYMM') || lpad(floor(random() * 9000 + 1000)::text, 4, '0');
    end;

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
    remaining_amount = r.remaining_amount,
    payment_channel_requested = r.payment_channel_requested,
    payment_status = r.payment_status,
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

  if p_po_id is not null then
    select net_amount, total_amount into v_net, v_sub from purchase_orders where id = v_id;
    v_remaining := round(coalesce(v_net, 0) - v_paid, 2);

    update purchase_orders set remaining_amount = greatest(0, v_remaining) where id = v_id;

    if v_had_payment then
      update purchase_orders
      set payment_status = case when v_remaining > 0.05 then 'จ่ายมัดจำแล้ว' else 'ชำระครบแล้ว' end
      where id = v_id;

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
  end if;

  return v_id;
end $$;

revoke all on function public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
