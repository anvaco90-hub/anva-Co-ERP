-- Combined migrations 135-153, for ONE paste and ONE run in the SQL Editor of uvtwigedoqnjevamcvre.
-- One transaction: if any part fails, nothing is saved. Safe to run again, also when some of these were applied before.
-- Bodies are the migration files as they are, except: each file's own begin/commit is removed,
-- and the stray text "gi" at the end of 149 is left out.

begin;

-- 139 changed the return type of this function. Without this drop, 135 fails on a database that already has 139.
drop function if exists public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb);

-- ============================================================
-- 135_save_purchase_order.sql
-- ============================================================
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


notify pgrst, 'reload schema';

-- ============================================================
-- 136_save_purchase_order_payment_state.sql
-- ============================================================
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


notify pgrst, 'reload schema';

-- ============================================================
-- 137_save_purchase_order_no_random_number.sql
-- ============================================================
-- 137: save_purchase_order no longer falls back to a random PO number (code review of 135, finding 3).
-- Before: a direct PO took its number from next_doc_no('PO') inside a begin / exception block and, if that failed for any reason,
-- used 'PO' || YYMM || a random 4 digits: outside the PO series, able to collide on the unique po_no, and the real cause was hidden.
-- Now: next_doc_no('PO') is called plainly, so its error reaches the user and nothing is saved. create_purchase_order (used for a PO from a PR)
-- is not touched and keeps its own fallback.
-- Everything else is the 136 body, unchanged. Idempotent: create or replace, same signature. After running: reload the PostgREST schema.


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


notify pgrst, 'reload schema';

-- ============================================================
-- 138_save_purchase_order_single_update.sql
-- ============================================================
-- 138: save_purchase_order writes the PO row once (ponytail review of 136 / 137, finding 4).
-- Before: for an edit the function wrote the browser's remaining_amount and payment_status into the PO row, then overwrote remaining_amount,
-- then overwrote payment_status: three updates, each one running trg_sync_po_to_ap (which updates the AP row), and a wrong value held
-- for a moment inside the transaction.
-- Now: remaining_amount and payment_status are worked out first (net_amount from p_extra, paid total from the locked PO row) and written
-- by the one update. Same results as 136 / 137; same signature; the 136 and 137 checks must still report ok.
-- Live body after this file: 138. Do not re-run 135, 136 or 137 (they hold older bodies of the same function).
-- Idempotent: create or replace. After running: reload the PostgREST schema (the notify below does it).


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

  return v_id;
end $$;

revoke all on function public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb) to authenticated;


notify pgrst, 'reload schema';

-- ============================================================
-- 139_save_purchase_order_returns_state.sql
-- ============================================================
-- 139: save_purchase_order returns jsonb instead of a uuid (ponytail review of 136 / 137, finding 2).
-- Before: it returned only the PO id, so after saving a paid PO the form worked out its "owed more / paid too much" message from the paid
-- total it read when the page opened. After a payment made meanwhile the message could be missing or wrong.
-- Now: it returns {id, had_payment, paid, owed}: id of the PO, whether the PO had a payment when the row was locked, the paid total read
-- under the lock, and owed = net_amount - paid (negative = paid too much; null on create). POForm builds the message from these.
-- A return type cannot be changed by create or replace, so the old function is dropped first (same transaction, so there is no gap).
-- Everything else is the 138 body, unchanged. Live body after this file: 139. Do not re-run 135, 136, 137 or 138.
-- After running: reload the PostgREST schema (the notify below does it). The checks in supabase/tests/135..137 were changed to read ->>'id'.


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


notify pgrst, 'reload schema';

-- ============================================================
-- 140_credit_note_cap_trigger.sql
-- ============================================================
-- DB-side cap for credit notes: active CNs of one tax invoice (or of one legacy BL) never add up to more than its total.
-- The client already checks this (creditNoteAccounting.js); this makes a direct insert or update obey it too.
-- Fires only when total_amount, status or the parent link changes, so patching journal_entry_id on an old row is not blocked.
create or replace function public.credit_notes_cap_check()
returns trigger
language plpgsql
as $$
declare
  v_cap numeric;
  v_used numeric;
  v_label text;
begin
  if coalesce(new.status, 'ออกแล้ว') = 'ยกเลิก' then
    return new;
  end if;

  if new.tax_receipt_id is not null then
    -- lock the parent so two concurrent CNs are checked one after the other
    select total_amount, receipt_no into v_cap, v_label from tax_receipts where id = new.tax_receipt_id for update;
    select coalesce(sum(total_amount), 0) into v_used from credit_notes
      where tax_receipt_id = new.tax_receipt_id and id <> new.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก';
  elsif new.invoice_id is not null then
    -- legacy BL path: CNs taken straight off the BL (CNs of a tax invoice carry tax_receipt_id and are counted above)
    select total_amount, invoice_no into v_cap, v_label from sales_invoices where id = new.invoice_id for update;
    select coalesce(sum(total_amount), 0) into v_used from credit_notes
      where invoice_id = new.invoice_id and tax_receipt_id is null and id <> new.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก';
  else
    return new;
  end if;

  if v_cap is not null and new.total_amount + v_used > v_cap + 0.01 then
    raise exception 'ยอดใบลดหนี้ % บาท เกินยอดคงเหลือที่ลดหนี้ได้ของ % (% บาท)',
      round(new.total_amount, 2), v_label, round(greatest(v_cap - v_used, 0), 2)
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists trg_credit_notes_cap_check on public.credit_notes;
create trigger trg_credit_notes_cap_check
  before insert or update of total_amount, status, tax_receipt_id, invoice_id on public.credit_notes
  for each row execute function public.credit_notes_cap_check();

-- ============================================================
-- 141_save_purchase_order_ap_received_share.sql
-- ============================================================
-- 141: save_purchase_order keeps the AP debt at the received value when a PO with received goods is edited (T8).
-- Before: trg_sync_po_to_ap resets the AP total_debt to the whole PO net on every PO update. Editing a partly received PO with no payment
-- left the debt at the full net (1,284) while only 6 of 12 units (642) were received; after a receipt the debt was the received value.
-- 136 / 138 / 139 already scaled the debt, but only when the PO had a payment. Now the same scaling runs for every edit of a PO that has
-- received goods; the AP paid_amount is kept as it is when there was no PO payment. A PO with nothing received is left as before.
-- Everything else is the 139 body, unchanged; the return type is the same, so create or replace is enough. Live body after this file: 141.
-- Do not re-run 135-139. Reload the PostgREST schema after running (the notify below does it).


create or replace function public.save_purchase_order(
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
  v_ap_paid numeric;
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

  if v_had_payment or p_po_id is not null then
    select net_amount, total_amount into v_net, v_sub from purchase_orders where id = v_id;

    select coalesce(sum(least(coalesce(qty_received, 0), quantity) * unit_price), 0)
      into v_received_value from purchase_order_items where po_id = v_id;
    v_ap_debt := case when coalesce(v_sub, 0) > 0
      then round(coalesce(v_net, 0) * least(1, v_received_value / v_sub), 2) else 0 end;

    if v_ap_debt > 0 then
      select id, case when v_had_payment then v_paid else coalesce(paid_amount, 0) end into v_ap_id, v_ap_paid
        from accounts_payable where po_id = v_id order by created_at asc limit 1;
      if v_ap_id is not null then
        v_ap_remaining := greatest(0, round(v_ap_debt - v_ap_paid, 2));
        update accounts_payable set
          total_debt = v_ap_debt,
          paid_amount = v_ap_paid,
          remaining_amount = v_ap_remaining,
          status = case when v_ap_remaining <= 0.05 then 'paid' when v_ap_paid > 0 then 'partial' else status end,
          updated_at = now()
        where id = v_ap_id;
      end if;
    end if;
  end if;

  return jsonb_build_object('id', v_id, 'had_payment', v_had_payment, 'paid', v_paid, 'owed', v_remaining);
end $$;

revoke all on function public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb) to authenticated;


notify pgrst, 'reload schema';

-- ============================================================
-- 142_pay_po_ap_received_share.sql
-- ============================================================
-- 142: pay_po_ap keeps the AP debt at the received value when a part received PO is paid (T2).
-- Before: the PO update inside pay_po_ap fires trg_sync_po_to_ap, which sets the AP total_debt to the whole PO net. Paying a PO with 30 of 60
-- units received raised the debt from 321 to 642 until the rest arrived. 141 fixed the same thing for PO edits; this does it for payments.
-- Now: when something is received, total_debt = net x (received value / PO total) is written together with the paid amount. With nothing
-- received yet (deposit before receipt) the debt is left as the trigger set it. Everything else is the 134 body, unchanged; same signature,
-- so create or replace is enough. Live body after this file: 142. Do not re-run 133 or 134. Reload the PostgREST schema after running.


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


notify pgrst, 'reload schema';

-- ============================================================
-- 143_pay_po_ap_deposit_check.sql
-- ============================================================
-- 143: pay_po_ap refuses a deposit_to_clear above the deposit still held in the advance account (T10).
-- Before: the RPC trusted the page. A final payment that sent deposit_to_clear 321 after the goods receipt had already cleared the deposit
-- cleared it twice (GL 2110-01 +321, 1170-01 -321). Now the RPC reads the uncleared balance itself, the same way the page does
-- (fetchPoPaymentContext): debit minus credit on the advance account over the PO's PAY and RI journals that are not cancelled.
-- The PO row is locked at the top of the function, and the receipt locks it too, so the balance cannot change under the check.
-- Everything else is the 142 body, unchanged; same signature, so create or replace is enough. Live body after this file: 143.
-- Do not re-run 133, 134 or 142. Reload the PostgREST schema after running.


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


notify pgrst, 'reload schema';

-- ============================================================
-- 144_cancel_po_payment_approve_reversal.sql
-- ============================================================
-- MIGRATION 144 (T1): cancel_po_payment approves the reversing journal it creates.
--   Body is migration 102's; the only change is the approval of the reversal JV of an approved payment JV.
--   A payment JV that was still pending is cancelled as before (no reversal). Safe to run again.
--   shortcut: the reversal is found by reference + description (sales_billing_void_journal returns nothing); upgrade
--   by making that helper return the new id.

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


notify pgrst, 'reload schema';

-- ============================================================
-- 145_module_journal_accounts.sql
-- ============================================================
-- Accounts that the module journals post to (site allocation, daily labor, fleet card, retention)
-- but the live chart does not have. Rows copied from 003. Data only; safe to run again.

insert into public.chart_of_accounts (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values
  ('2110-02', 'เจ้าหนี้ผู้รับเหมาช่วงและบริการ', 'Subcontractor Accounts Payable', 'Liability', true, true),
  ('5120-01', 'ต้นทุนค่าแรงงานก่อสร้างและหน้างาน', 'Direct Construction Labor Cost', 'Expense', true, true),
  ('5130-01', 'ต้นทุนค่าจ้างผู้รับเหมาช่วง', 'Subcontractor Cost', 'Expense', true, true),
  ('5210-01', 'เงินเดือนและค่าตอบแทนพนักงาน', 'Salaries and Employee Benefits', 'Expense', true, true),
  ('5220-01', 'ค่าน้ำมันเชื้อเพลิงและค่าเดินทาง (Fleet Card)', 'Fuel & Traveling Expenses', 'Expense', true, true)
on conflict (account_code) do nothing;


-- Check: expect 5 rows.
-- select account_code, account_name_th, account_category, is_active from public.chart_of_accounts
-- where account_code in ('2110-02', '5120-01', '5130-01', '5210-01', '5220-01') order by 1;

-- ============================================================
-- 146_company_profile.sql
-- ============================================================
-- Company identity used on every printed document, entered in ตั้งค่าบัญชี > ข้อมูลบริษัท.
-- One row only (id = true). Needs 080 (get_my_role, can_write). Safe to run again.

create table if not exists public.company_profile (
  id boolean primary key default true check (id),
  name text not null default '',
  tax_id text not null default '' check (tax_id = '' or tax_id ~ '^\d{13}$'),
  branch_code text not null default '00000' check (branch_code ~ '^\d{5}$'),
  address text not null default '',
  postcode text not null default '',
  phone text not null default '',
  signer_name text not null default '',
  signature_key text,
  stamp_key text,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

insert into public.company_profile (id, name)
values (true, 'บริษัท แอนวา แอนด์ โค จำกัด')
on conflict (id) do nothing;

alter table public.company_profile enable row level security;
drop policy if exists company_profile_read on public.company_profile;
create policy company_profile_read on public.company_profile
  for select to authenticated using (public.get_my_role() is not null);
drop policy if exists company_profile_insert on public.company_profile;
create policy company_profile_insert on public.company_profile
  for insert to authenticated with check (public.can_write('accounting'));
drop policy if exists company_profile_update on public.company_profile;
create policy company_profile_update on public.company_profile
  for update to authenticated using (public.can_write('accounting')) with check (public.can_write('accounting'));

revoke all on public.company_profile from anon, authenticated;
grant select, insert, update on public.company_profile to authenticated;

-- ============================================================
-- 147_wht_payee_complete.sql
-- ============================================================
-- WHT rows carry the same payee fields whoever wrote them (pay_expense, pay_po_ap,
-- pay_payment_preparation, post_module_jvs, manual form). Filled here so no payment RPC changes.
-- Needs 146. Safe to run again.

alter table public.tax_records add column if not exists recipient_branch text;
alter table public.tax_records add column if not exists wht_condition smallint not null default 1;
alter table public.tax_records drop constraint if exists tax_records_wht_condition_check;
alter table public.tax_records add constraint tax_records_wht_condition_check check (wht_condition in (1, 2, 3));
alter table public.tax_records add column if not exists payer_snapshot jsonb;

create or replace function public.tax_records_wht_payee_fill()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_name text;
  v_tax text;
  v_branch text;
  v_addr text;
begin
  if new.tax_type not like 'WHT%' then
    return new;
  end if;
  -- on update, act only when the row is being marked filed
  if tg_op = 'UPDATE' and not (new.status = 'ยื่นภาษีแล้ว' and old.status is distinct from new.status) then
    return new;
  end if;

  select c.company_name, c.tax_id, c.branch_code, c.address into v_name, v_tax, v_branch, v_addr
    from contacts c where c.id = new.contact_id;
  if not found then
    select v.vendor_name, v.tax_id, null, v.address into v_name, v_tax, v_branch, v_addr
      from vendors v where v.id = new.contact_id;
  end if;
  -- labor and retention rows only carry a name: use it only when exactly one contact has it
  -- shortcut: name matching; add a contact picker to those forms if names collide
  if v_name is null and new.contact_id is null and nullif(btrim(new.party_name), '') is not null
     and (select count(*) from contacts c where btrim(c.company_name) = btrim(new.party_name)) = 1 then
    select c.id, c.company_name, c.tax_id, c.branch_code, c.address into new.contact_id, v_name, v_tax, v_branch, v_addr
      from contacts c where btrim(c.company_name) = btrim(new.party_name);
  end if;

  new.recipient_name := coalesce(nullif(btrim(new.recipient_name), ''), nullif(btrim(v_name), ''), nullif(btrim(new.party_name), ''));
  new.recipient_tax_id := coalesce(nullif(btrim(new.recipient_tax_id), ''), nullif(regexp_replace(coalesce(v_tax, ''), '\D', '', 'g'), ''));
  new.recipient_branch := coalesce(nullif(btrim(new.recipient_branch), ''), nullif(btrim(v_branch), ''));
  new.recipient_address := coalesce(nullif(btrim(new.recipient_address), ''), nullif(btrim(v_addr), ''));

  if tg_op = 'UPDATE' then
    new.payer_snapshot := (select to_jsonb(p) - 'id' - 'updated_at' - 'updated_by' from company_profile p limit 1);
  end if;
  return new;
end $$;

revoke all on function public.tax_records_wht_payee_fill() from public, anon;

drop trigger if exists trg_tax_records_wht_payee_fill on public.tax_records;
create trigger trg_tax_records_wht_payee_fill
  before insert or update on public.tax_records
  for each row execute function public.tax_records_wht_payee_fill();

-- ============================================================
-- 148_wht_payee_postal_taxid.sql
-- ============================================================
-- The WHT payee trigger of 147, plus: the contact's postal code goes on the address,
-- and a placeholder tax id ('-', all zeros, not 13 digits) is never copied or preferred.
-- Needs 147. Safe to run again. Rows already stored are not changed.

create or replace function public.tax_records_wht_payee_fill()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_name text;
  v_tax text;
  v_branch text;
  v_addr text;
  v_post text;
  v_row_tax text;
begin
  if new.tax_type not like 'WHT%' then
    return new;
  end if;
  -- on update, act only when the row is being marked filed
  if tg_op = 'UPDATE' and not (new.status = 'ยื่นภาษีแล้ว' and old.status is distinct from new.status) then
    return new;
  end if;

  select c.company_name, c.tax_id, c.branch_code, c.address, c.postal_code into v_name, v_tax, v_branch, v_addr, v_post
    from contacts c where c.id = new.contact_id;
  if not found then
    select v.vendor_name, v.tax_id, null, v.address into v_name, v_tax, v_branch, v_addr
      from vendors v where v.id = new.contact_id;
  end if;
  -- labor and retention rows only carry a name: use it only when exactly one contact has it
  -- shortcut: name matching; add a contact picker to those forms if names collide
  if v_name is null and new.contact_id is null and nullif(btrim(new.party_name), '') is not null
     and (select count(*) from contacts c where btrim(c.company_name) = btrim(new.party_name)) = 1 then
    select c.id, c.company_name, c.tax_id, c.branch_code, c.address, c.postal_code into new.contact_id, v_name, v_tax, v_branch, v_addr, v_post
      from contacts c where btrim(c.company_name) = btrim(new.party_name);
  end if;

  -- the postal code is its own column; skip it when the address already ends with one
  if nullif(btrim(v_addr), '') is not null and nullif(btrim(v_post), '') is not null and btrim(v_addr) !~ '\d{5}$' then
    v_addr := btrim(v_addr) || ' ' || btrim(v_post);
  end if;
  v_tax := regexp_replace(coalesce(v_tax, ''), '\D', '', 'g');
  if v_tax !~ '^\d{13}$' or v_tax ~ '^0+$' then
    v_tax := null;
  end if;

  -- digits only, as resolveWhtRow reads the row
  v_row_tax := regexp_replace(coalesce(new.recipient_tax_id, ''), '\D', '', 'g');
  if v_row_tax !~ '^\d{13}$' or v_row_tax ~ '^0+$' then
    v_row_tax := null;
  end if;

  new.recipient_name := coalesce(nullif(btrim(new.recipient_name), ''), nullif(btrim(v_name), ''), nullif(btrim(new.party_name), ''));
  -- a placeholder on the row ('-', zeros) gives way to the contact's real tax id
  new.recipient_tax_id := coalesce(v_row_tax, v_tax, nullif(btrim(new.recipient_tax_id), ''));
  new.recipient_branch := coalesce(nullif(btrim(new.recipient_branch), ''), nullif(btrim(v_branch), ''));
  new.recipient_address := coalesce(nullif(btrim(new.recipient_address), ''), nullif(btrim(v_addr), ''));

  if tg_op = 'UPDATE' then
    new.payer_snapshot := (select to_jsonb(p) - 'id' - 'updated_at' - 'updated_by' from company_profile p limit 1);
  end if;
  return new;
end $$;

-- ============================================================
-- 149_wht_edit_note.sql
-- ============================================================
-- Editing a WHT document keeps a history note on its rows; the page shows it as a badge.
-- Also makes sure no old tax_type check is left, so the ภ.ง.ด.1ก/2ก/3ก ids can be saved (015 dropped it).
-- Safe to run again.
-- test 15-12-69

alter table public.tax_records add column if not exists edit_note text;
alter table public.tax_records drop constraint if exists tax_records_tax_type_check;

notify pgrst, 'reload schema';

-- ============================================================
-- 150_payroll_tax_filing.sql
-- ============================================================
-- ============================================================
-- Migration 150: ภ.ง.ด.1 / 1ก from payroll
-- employees.address, a read of paid payroll tax lines, and the filed status of each return.
-- Salaries are not copied into tax_records, which every role can read.
-- Safe to run again.
-- ============================================================


alter table public.employees add column if not exists address text;

-- accounting cannot read payroll_entries or employees (090, 080), so this returns only what the return needs
create or replace function public.payroll_tax_rows(p_year int)
returns table (emp_id uuid, emp_name text, id_card_no text, address text, pay_date date, gross_pay numeric, wht_amount numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.can_write('accounting') or public.can_write('hr'), false) then
    raise exception 'ไม่มีสิทธิ์ดูข้อมูลภาษีเงินเดือน' using errcode = '42501';
  end if;
  return query
    select p.emp_id, coalesce(e.full_name, p.emp_name)::text, e.id_card_no::text, e.address::text,
           p.pay_date, p.gross_pay, p.wht_amount
    from public.payroll_entries p
    left join public.employees e on e.id = p.emp_id
    where p.status = 'paid'
      and p.pay_date >= make_date(p_year, 1, 1) and p.pay_date < make_date(p_year + 1, 1, 1)
    order by p.pay_date;
end $$;

revoke all on function public.payroll_tax_rows(int) from public, anon;
grant execute on function public.payroll_tax_rows(int) to authenticated, service_role;

create table if not exists public.tax_filings (
  form     text not null check (form in ('WHT_1', 'WHT_1K')),
  year     int  not null,
  month    int  not null check (month between 0 and 12), -- 0 = annual
  filed_at timestamptz not null default now(),
  filed_by uuid default auth.uid(),
  primary key (form, year, month),
  check ((form = 'WHT_1K') = (month = 0))
);

alter table public.tax_filings enable row level security;
revoke all on public.tax_filings from anon;
grant select, insert, delete on public.tax_filings to authenticated, service_role;

drop policy if exists tax_filings_read on public.tax_filings;
create policy tax_filings_read on public.tax_filings for select to authenticated
  using ((select public.can_write('accounting')) or (select public.can_write('hr')));
drop policy if exists tax_filings_insert on public.tax_filings;
create policy tax_filings_insert on public.tax_filings for insert to authenticated
  with check ((select public.can_write('accounting')));
drop policy if exists tax_filings_delete on public.tax_filings;
create policy tax_filings_delete on public.tax_filings for delete to authenticated
  using ((select public.can_write('accounting')));


notify pgrst, 'reload schema';

-- ============================================================
-- 151_tax_filing_totals.sql
-- ============================================================
-- ============================================================
-- Migration 151: keep the totals of a filed ภ.ง.ด.1 / 1ก
-- The screen warns when payroll changes after filing. Rows filed before this have no totals.
-- Safe to run again.
-- ============================================================


alter table public.tax_filings add column if not exists total_gross numeric(14,2);
alter table public.tax_filings add column if not exists total_wht numeric(14,2);


notify pgrst, 'reload schema';

-- ============================================================
-- 152_wht_rate_range_0_15.sql
-- ============================================================
-- 152: WHT rate is typed freely on every screen (0 to 15 %), so daily_labor_sheets.wht_rate (migration 117 allowed only 0, 1, 3) must accept the same range.
-- Other server checks: create_cash_tax_receipt / create_tax_receipt already accept 0..100; other wht_rate columns are numeric(5,2) with no list check.
-- Idempotent. Apply on uvtwigedoqnjevamcvre first, then nlcqwnarugheqhlbipfr.

alter table public.daily_labor_sheets drop constraint if exists daily_labor_sheets_wht_rate_check;
alter table public.daily_labor_sheets add constraint daily_labor_sheets_wht_rate_check check (wht_rate >= 0 and wht_rate <= 15);

-- ============================================================
-- 153_pay_expense_approves_expense_jv.sql
-- ============================================================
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

notify pgrst, 'reload schema';
