-- Checks for migration 233. Run the whole file in the SQL Editor after 233. Needs one active admin user.
-- Expected result: ERROR "OK: all 233 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_name text := 'CHECK 233 ' || gen_random_uuid();
  v_a uuid;
  v_b uuid;
  v_vendor uuid;
  v_pr uuid;
  v_po uuid;
  v_line uuid;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  insert into inventory_items (item_code, item_name, unit) values ('CHECK-233-A', v_name || ' A', 'ชิ้น') returning id into v_a;
  insert into inventory_items (item_code, item_name, unit) values ('CHECK-233-B', v_name || ' B', 'ชิ้น') returning id into v_b;
  insert into vendors (vendor_code, vendor_name) values ('CHECK-233', 'CHECK 233') returning id into v_vendor;

  -- 1. a new requisition keeps the chosen item; a line without one stays without
  v_pr := save_purchase_requisition(null, null, null, jsonb_build_array(
    jsonb_build_object('item_id', v_a, 'item_name', v_name || ' A', 'quantity', 2, 'unit', 'ชิ้น', 'estimated_price', 10),
    jsonb_build_object('item_id', null, 'item_name', v_name || ' free', 'quantity', 1, 'unit', 'ชิ้น', 'estimated_price', 10)), '{}'::jsonb);
  select id into v_line from purchase_requisition_items where pr_id = v_pr and item_name = v_name || ' A';
  if (select item_id from purchase_requisition_items where id = v_line) is distinct from v_a then raise exception 'FAIL 1: the chosen item was lost'; end if;
  if (select item_id from purchase_requisition_items where pr_id = v_pr and id <> v_line) is not null then raise exception 'FAIL 1: a line without an item got one'; end if;

  -- 2. editing: the line follows the new item, an added line keeps its own
  perform save_purchase_requisition(v_pr, null, null, jsonb_build_array(
    jsonb_build_object('id', v_line, 'item_id', v_b, 'item_name', v_name || ' B', 'quantity', 2, 'unit', 'ชิ้น', 'estimated_price', 10),
    jsonb_build_object('item_id', v_a, 'item_name', v_name || ' A', 'quantity', 1, 'unit', 'ชิ้น', 'estimated_price', 10)), '{}'::jsonb);
  if (select item_id from purchase_requisition_items where id = v_line) is distinct from v_b then raise exception 'FAIL 2: the changed line kept the old item'; end if;
  if (select item_id from purchase_requisition_items where pr_id = v_pr and id <> v_line) is distinct from v_a then raise exception 'FAIL 2: the added line has no item'; end if;

  -- 3. requisition, order and receipt end in the same item, although it was renamed in between
  update inventory_items set item_name = v_name || ' B renamed' where id = v_b;
  v_po := (save_purchase_order(null, v_pr, null, v_vendor,
    (select jsonb_agg(jsonb_build_object('pr_item_id', id, 'item_id', item_id, 'item_name', item_name, 'quantity', quantity, 'unit', unit, 'unit_price', 10))
       from purchase_requisition_items where id = v_line),
    '{"total_amount":20,"grand_total":20,"vat_rate":0,"vat_amount":0,"net_amount":20,"tax_type":"none"}')->>'id')::uuid;
  perform confirm_goods_receipt(v_po, (select jsonb_agg(jsonb_build_object('po_item_id', id, 'qty_received', 2, 'unit_cost', 10)) from purchase_order_items where po_id = v_po));
  if (select qty_on_hand from inventory_items where id = v_b) is distinct from 2 then raise exception 'FAIL 3: the goods went to another item'; end if;

  -- 4. an unused item on a requisition can still be deleted; the line stays without the link
  perform delete_inventory_item_cascade(v_a);
  if (select count(*) from purchase_requisition_items where pr_id = v_pr and item_name = v_name || ' A' and item_id is null) <> 1 then
    raise exception 'FAIL 4: the line of the deleted item is wrong';
  end if;

  raise exception 'OK: all 233 checks passed';
end $$;
