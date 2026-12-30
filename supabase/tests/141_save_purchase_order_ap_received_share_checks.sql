-- save_purchase_order AP debt after editing a received PO (migration 141). Run in the SQL Editor of project uvtwigedoqnjevamcvre. Rolls back (ends with raise exception RESULT).
-- Needs one vendor and one stock item (inventory_items). A PO of 10 x 100 (net 1,070), 6 received, then edited to 12 x 100 (net 1,284).
do $$
declare
  v_out text := '';
  v_vendor uuid;
  v_item uuid;
  v_po uuid;
  v_poi uuid;
  v_debt numeric;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select id into v_vendor from vendors limit 1;
  select id into v_item from inventory_items limit 1;
  v_po := (public.save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_item, 'item_name', 'ZZ ap share', 'quantity', 10, 'unit', 'ชุด', 'unit_price', 100)),
    '{"total_amount":1000,"grand_total":1070,"vat_rate":7,"vat_amount":70,"net_amount":1070}'::jsonb)->>'id')::uuid;
  select id into v_poi from purchase_order_items where po_id = v_po;
  perform public.confirm_goods_receipt(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_poi, 'item_id', v_item, 'item_name', 'ZZ ap share', 'unit', 'ชุด', 'qty_received', 6, 'unit_cost', 100, 'raw_unit_price', 100)));
  select total_debt into v_debt from accounts_payable where po_id = v_po;
  v_out := v_out || format(E'\n1 after receipt of 6: debt %s (expect 642) %s', v_debt, case when abs(v_debt - 642) < 0.02 then 'ok' else 'FAIL' end);

  perform public.save_purchase_order(v_po, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('id', v_poi, 'item_id', v_item, 'item_name', 'ZZ ap share', 'quantity', 12, 'unit', 'ชุด', 'unit_price', 100, 'price', 100)),
    '{"total_amount":1200,"grand_total":1284,"vat_rate":7,"vat_amount":84,"net_amount":1284}'::jsonb);
  select total_debt into v_debt from accounts_payable where po_id = v_po;
  v_out := v_out || format(E'\n2 after edit to 12: debt %s (expect 642 = 6 of 12 x 1,284) %s', v_debt, case when abs(v_debt - 642) < 0.02 then 'ok' else 'FAIL' end);

  perform public.confirm_goods_receipt(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_poi, 'item_id', v_item, 'item_name', 'ZZ ap share', 'unit', 'ชุด', 'qty_received', 6, 'unit_cost', 100, 'raw_unit_price', 100)));
  select total_debt into v_debt from accounts_payable where po_id = v_po;
  v_out := v_out || format(E'\n3 after receiving the rest: debt %s (expect 1284) %s', v_debt, case when abs(v_debt - 1284) < 0.02 then 'ok' else 'FAIL' end);
  raise exception 'RESULT:%', v_out;
end $$;
