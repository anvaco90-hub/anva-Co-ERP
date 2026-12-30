-- Checks for migration 232. Run the whole file in the SQL Editor after 232. Needs one active admin user.
-- Expected result: ERROR "OK: all 232 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_name text := 'CHECK 232 ' || gen_random_uuid();
  v_extra jsonb := '{"total_amount":100,"grand_total":100,"vat_rate":0,"vat_amount":0,"net_amount":100,"tax_type":"none"}';
  v_a uuid;
  v_b uuid;
  v_vendor uuid;
  v_pr uuid;
  v_po uuid;
  v_line uuid;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  insert into inventory_items (item_code, item_name, unit) values ('CHECK-232-A', v_name || ' A', 'ชิ้น') returning id into v_a;
  insert into inventory_items (item_code, item_name, unit) values ('CHECK-232-B', v_name || ' B', 'ชิ้น') returning id into v_b;
  insert into vendors (vendor_code, vendor_name) values ('CHECK-232', 'CHECK 232') returning id into v_vendor;
  insert into purchase_requisitions (pr_no) values ('CHECK-232') returning id into v_pr;

  -- 1. an order made from a requisition keeps the chosen item; a line without one stays without
  v_po := (save_purchase_order(null, v_pr, null, v_vendor, jsonb_build_array(
    jsonb_build_object('item_id', v_a, 'item_name', v_name || ' A', 'quantity', 5, 'unit', 'ชิ้น', 'unit_price', 10),
    jsonb_build_object('item_id', null, 'item_name', v_name || ' free', 'quantity', 5, 'unit', 'ชิ้น', 'unit_price', 10)), v_extra)->>'id')::uuid;
  select id into v_line from purchase_order_items where po_id = v_po and item_name = v_name || ' A';
  if (select item_id from purchase_order_items where id = v_line) is distinct from v_a then raise exception 'FAIL 1: the chosen item was lost'; end if;
  if (select item_id from purchase_order_items where po_id = v_po and id <> v_line) is not null then raise exception 'FAIL 1: a line without an item got one'; end if;

  -- 2. renaming the item before the receipt does not create a new item
  update inventory_items set item_name = v_name || ' A renamed' where id = v_a;
  perform confirm_goods_receipt(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_line, 'qty_received', 2, 'unit_cost', 10)));
  if (select qty_on_hand from inventory_items where id = v_a) is distinct from 2 then raise exception 'FAIL 2: the goods went to another item'; end if;

  -- 3. editing: a received line keeps its item, an added line keeps the chosen one
  perform save_purchase_order(v_po, null, null, v_vendor, jsonb_build_array(
    jsonb_build_object('id', v_line, 'item_id', v_b, 'item_name', v_name || ' A', 'quantity', 6, 'unit', 'ชิ้น', 'unit_price', 10),
    jsonb_build_object('item_id', v_b, 'item_name', v_name || ' B', 'quantity', 4, 'unit', 'ชิ้น', 'unit_price', 10)), v_extra);
  if (select item_id from purchase_order_items where id = v_line) is distinct from v_a then raise exception 'FAIL 3: a received line changed its item'; end if;
  if (select item_id from purchase_order_items where po_id = v_po and id <> v_line) is distinct from v_b then raise exception 'FAIL 3: the added line has no item'; end if;

  -- 4. editing: a line without receipts follows the new item, and the goods go to it
  v_po := (save_purchase_order(null, null, null, v_vendor, jsonb_build_array(
    jsonb_build_object('item_id', v_a, 'item_name', v_name || ' A renamed', 'quantity', 3, 'unit', 'ชิ้น', 'unit_price', 10)), v_extra)->>'id')::uuid;
  select id into v_line from purchase_order_items where po_id = v_po;
  perform save_purchase_order(v_po, null, null, v_vendor, jsonb_build_array(
    jsonb_build_object('id', v_line, 'item_id', v_b, 'item_name', v_name || ' B', 'quantity', 3, 'unit', 'ชิ้น', 'unit_price', 10)), v_extra);
  perform confirm_goods_receipt(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_line, 'qty_received', 3, 'unit_cost', 10)));
  if (select qty_on_hand from inventory_items where id = v_b) is distinct from 3 or (select qty_on_hand from inventory_items where id = v_a) is distinct from 2 then
    raise exception 'FAIL 4: the goods of the changed line went to the old item';
  end if;

  raise exception 'OK: all 232 checks passed';
end $$;
