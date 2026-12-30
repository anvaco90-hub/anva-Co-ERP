-- 135: one RPC saves a PO together with its quotation link and the ~28 extra fields (known-bugs D1, PO side).
-- Before: POForm called create_ / update_purchase_order (or inserted purchase_orders / purchase_order_items directly for a
-- direct PO, ignoring an item insert error), then a second UPDATE (applyExtraFields) for quotation_id and the rest. If the second
-- step failed the PO existed without its link, or without its items.
-- Now: save_purchase_order does it all in one transaction.
--   p_po_id not null           -> update_purchase_order (as it is: role check, received-qty rules, audit log stay in one place)
--   p_po_id null, p_pr_id set  -> create_purchase_order (as it is: also sets the PR to 'ordered')
--   p_po_id null, p_pr_id null -> direct PO, created here (create_purchase_order needs a PR)
-- p_extra carries the extra fields. They are read with jsonb_populate_record on purchase_orders, so each value is cast to the
-- column's own type; a missing or null key clears the column, same as the old UPDATE that always sent every field.
-- Idempotent: create or replace. After running: reload the PostgREST schema (the notify below does it).

begin;

do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'purchase_order_items' and column_name = 'item_id') then
    raise exception '135 needs purchase_order_items.item_id';
  end if;
end $$;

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
begin
  if not public.can_write('purchasing') then
    raise exception 'ไม่มีสิทธิ์บันทึกใบสั่งซื้อ' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ต้องมีรายการอย่างน้อย 1 รายการ';
  end if;

  if p_po_id is not null then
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

  return v_id;
end $$;

revoke all on function public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
