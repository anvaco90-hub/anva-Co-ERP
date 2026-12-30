-- Checks for migration 224. Run in the SQL Editor after 224. Needs one active admin user.
-- Expected result: ERROR "OK: all 224 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_name text := 'CHECK 224 ' || gen_random_uuid();
  v_item uuid;
  v_other uuid;
  v_vendor uuid;
  v_po uuid;
  v_line uuid;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  insert into inventory_items (item_code, item_name, unit) values ('CHECK-224-A', v_name, 'ชิ้น') returning id into v_item;
  insert into inventory_items (item_code, item_name, unit) values ('CHECK-224-B', v_name || ' B', 'ชิ้น') returning id into v_other;
  insert into vendors (vendor_code, vendor_name) values ('CHECK-224', 'CHECK 224') returning id into v_vendor;

  -- 1: a line without an item gets the item that was matched by name, already at the first part receipt
  v_po := (save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', null, 'item_name', v_name, 'quantity', 5, 'unit', 'ชิ้น', 'unit_price', 10, 'price', 10)),
    '{"total_amount":50,"grand_total":53.5,"vat_rate":7,"vat_amount":3.5,"net_amount":53.5,"tax_type":"vat_excluded"}')->>'id')::uuid;
  select id into v_line from purchase_order_items where po_id = v_po;
  if (select item_id from purchase_order_items where id = v_line) is not null then raise exception 'SKIP: the purchase already has the item'; end if;
  perform confirm_goods_receipt(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_line, 'qty_received', 2, 'unit_cost', 10)));
  if (select item_id from purchase_order_items where id = v_line) is distinct from v_item then raise exception 'FAIL 1: the purchase line has no item'; end if;

  -- 2: renaming the item in between does not send the rest to a new item
  update inventory_items set item_name = v_name || ' renamed' where id = v_item;
  perform confirm_goods_receipt(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_line, 'qty_received', 3, 'unit_cost', 10)));
  if (select qty_on_hand from inventory_items where id = v_item) <> 5
     or (select qty_received from purchase_order_items where id = v_line) <> 5 then
    raise exception 'FAIL 2: the second receipt went to another item';
  end if;

  -- 3: an item chosen on the purchase is kept, whatever the name says
  v_po := (save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_other, 'item_name', v_name || ' renamed', 'quantity', 1, 'unit', 'ชิ้น', 'unit_price', 10, 'price', 10)),
    '{"total_amount":10,"grand_total":10.7,"vat_rate":7,"vat_amount":0.7,"net_amount":10.7,"tax_type":"vat_excluded"}')->>'id')::uuid;
  select id into v_line from purchase_order_items where po_id = v_po;
  perform confirm_goods_receipt(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_line, 'qty_received', 1, 'unit_cost', 10)));
  if (select item_id from purchase_order_items where id = v_line) <> v_other or (select qty_on_hand from inventory_items where id = v_other) <> 1 then
    raise exception 'FAIL 3: the chosen item was replaced';
  end if;

  raise exception 'OK: all 224 checks passed';
end $$;
