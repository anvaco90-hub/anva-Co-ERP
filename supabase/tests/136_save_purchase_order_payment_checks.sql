-- save_purchase_order payment-state checks (migration 136). Run in the SQL Editor of project uvtwigedoqnjevamcvre. Rolls back (ends with raise exception RESULT).
-- Before 136 cases 1, 2 and 3 report FAIL; after it every case must report ok.
-- Not covered: two sessions at the same instant. The lock (for update on the PO row, also taken by pay_po_ap) was checked by reading the code and by a regex in tests/savePurchaseOrder.test.js only.
-- A "stale page" is simulated by passing p_extra with the paid state the page saw (nothing paid) after the PO was already paid in the database.
do $$
declare
  v_out text := '';
  v_vendor uuid;
  v_po uuid;
  v_item uuid;
  v_row purchase_orders%rowtype;
  v_ap_row accounts_payable%rowtype;
  v_items jsonb := '[{"item_name":"ZZ a","quantity":10,"unit":"ชิ้น","unit_price":100}]'::jsonb;
  v_stale jsonb := '{"total_amount":1000,"grand_total":1000,"net_amount":1000,"remaining_amount":1000,"payment_status":"รอชำระเงิน"}'::jsonb;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select id into v_vendor from vendors limit 1;

  -- 1 a payment made after the page loaded is kept: status and remaining come from the database
  begin
    v_po := public.save_purchase_order(null, null, null, v_vendor, v_items, v_stale);
    update purchase_orders set deposit_paid_amount = 400, payment_status = 'จ่ายมัดจำแล้ว' where id = v_po;
    select id into v_item from purchase_order_items where po_id = v_po;
    perform public.save_purchase_order(v_po, null, null, v_vendor,
      jsonb_build_array(jsonb_build_object('id', v_item, 'item_name', 'ZZ a', 'quantity', 10, 'unit', 'ชิ้น', 'unit_price', 100)), v_stale);
    select * into v_row from purchase_orders where id = v_po;
    v_out := v_out || format(E'\n1 stale page: status=%s remaining=%s paid=%s %s', v_row.payment_status, v_row.remaining_amount, v_row.deposit_paid_amount,
      case when v_row.payment_status = 'จ่ายมัดจำแล้ว' and v_row.remaining_amount = 600 and v_row.deposit_paid_amount = 400 then 'ok' else 'FAIL' end);
  exception when others then v_out := v_out || E'\n1 stale page: FAIL(' || sqlerrm || ')'; end;

  -- 2 paid in full: total down to the paid amount closes it, total up reopens it as partial
  begin
    v_po := public.save_purchase_order(null, null, null, v_vendor, v_items, v_stale);
    update purchase_orders set deposit_paid_amount = 1000, payment_status = 'ชำระครบแล้ว' where id = v_po;
    select id into v_item from purchase_order_items where po_id = v_po;
    perform public.save_purchase_order(v_po, null, null, v_vendor,
      jsonb_build_array(jsonb_build_object('id', v_item, 'item_name', 'ZZ a', 'quantity', 12, 'unit', 'ชิ้น', 'unit_price', 100)),
      '{"total_amount":1200,"grand_total":1200,"net_amount":1200}'::jsonb);
    select * into v_row from purchase_orders where id = v_po;
    v_out := v_out || format(E'\n2 paid up: status=%s remaining=%s', v_row.payment_status, v_row.remaining_amount);
    if not (v_row.payment_status = 'จ่ายมัดจำแล้ว' and v_row.remaining_amount = 200) then v_out := v_out || ' FAIL';
    else
      perform public.save_purchase_order(v_po, null, null, v_vendor,
        jsonb_build_array(jsonb_build_object('id', v_item, 'item_name', 'ZZ a', 'quantity', 8, 'unit', 'ชิ้น', 'unit_price', 100)),
        '{"total_amount":800,"grand_total":800,"net_amount":800}'::jsonb);
      select * into v_row from purchase_orders where id = v_po;
      v_out := v_out || format(' | down: status=%s remaining=%s %s', v_row.payment_status, v_row.remaining_amount,
        case when v_row.payment_status = 'ชำระครบแล้ว' and v_row.remaining_amount = 0 then 'ok' else 'FAIL' end);
    end if;
  exception when others then v_out := v_out || E'\n2 paid up: FAIL(' || sqlerrm || ')'; end;

  -- 3 the AP row is re-synced with the current paid total in the same call
  begin
    v_po := public.save_purchase_order(null, null, null, v_vendor, v_items, v_stale);
    update purchase_order_items set qty_received = 5 where po_id = v_po;
    update purchase_orders set deposit_paid_amount = 400, payment_status = 'จ่ายมัดจำแล้ว' where id = v_po;
    -- trg_sync_po_to_ap already created this PO's AP row (debt = whole net, paid = greatest(old, paid)); the save must scale the debt to what was received
    select id into v_item from purchase_order_items where po_id = v_po;
    perform public.save_purchase_order(v_po, null, null, v_vendor,
      jsonb_build_array(jsonb_build_object('id', v_item, 'item_name', 'ZZ a', 'quantity', 10, 'unit', 'ชิ้น', 'unit_price', 100)), v_stale);
    select * into v_ap_row from accounts_payable where po_id = v_po order by created_at asc limit 1;
    v_out := v_out || format(E'\n3 AP sync: debt=%s paid=%s remaining=%s status=%s %s', v_ap_row.total_debt, v_ap_row.paid_amount, v_ap_row.remaining_amount, v_ap_row.status,
      case when v_ap_row.total_debt = 500 and v_ap_row.paid_amount = 400 and v_ap_row.remaining_amount = 100 and v_ap_row.status = 'partial' then 'ok' else 'FAIL' end);
  exception when others then v_out := v_out || E'\n3 AP sync: FAIL(' || sqlerrm || ')'; end;

  -- 4 a PO with no payment keeps the status the form sends, remaining = net
  begin
    v_po := public.save_purchase_order(null, null, null, v_vendor, v_items, v_stale);
    select id into v_item from purchase_order_items where po_id = v_po;
    perform public.save_purchase_order(v_po, null, null, v_vendor,
      jsonb_build_array(jsonb_build_object('id', v_item, 'item_name', 'ZZ a', 'quantity', 10, 'unit', 'ชิ้น', 'unit_price', 100)),
      '{"total_amount":1000,"grand_total":1000,"net_amount":1000,"remaining_amount":1,"payment_status":"รอชำระเงิน"}'::jsonb);
    select * into v_row from purchase_orders where id = v_po;
    v_out := v_out || format(E'\n4 unpaid: status=%s remaining=%s %s', v_row.payment_status, v_row.remaining_amount,
      case when v_row.payment_status = 'รอชำระเงิน' and v_row.remaining_amount = 1000 then 'ok' else 'FAIL' end);
  exception when others then v_out := v_out || E'\n4 unpaid: FAIL(' || sqlerrm || ')'; end;

  raise exception 'RESULT:%', v_out;
end $$;
