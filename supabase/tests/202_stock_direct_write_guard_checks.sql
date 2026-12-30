-- Checks for migration 202. Run in the SQL Editor after 202. Needs at least one active store user and one accounting user.
-- Expected result: ERROR "OK: all 202 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_store uuid := (select id from public.profiles where role = 'store' and is_active limit 1);
  v_acc uuid := (select id from public.profiles where role = 'accounting' and is_active limit 1);
  v_item uuid;
  v_n int;
begin
  if v_store is null or v_acc is null then raise exception 'SKIP: needs an active store user and an active accounting user'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_store, 'role', 'authenticated')::text, true);
  -- since 215 a page cannot create stock directly, so the item and its lot are made as the owner, like an RPC
  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
    values ('CHECK-202', 'CHECK 202 ' || gen_random_uuid(), 'ชิ้น', 5, 10) returning id into v_item;
  insert into stock_lots (item_id, qty_received, qty_remaining, unit_cost) values (v_item, 5, 5, 10);
  set local role authenticated;
  update inventory_items set unit = 'กล่อง' where id = v_item;
  begin
    update inventory_items set qty_on_hand = 99 where id = v_item;
    raise exception 'FAIL 1: store changed qty_on_hand directly';
  exception when insufficient_privilege then null; end;
  update stock_lots set qty_remaining = 99 where item_id = v_item;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL 2: store changed a lot directly'; end if;

  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_acc, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
    values ('CHECK-202B', 'CHECK 202B ' || gen_random_uuid(), 'ชิ้น', 0, 0);
  begin
    update inventory_items set avg_unit_cost = 1 where id = v_item;
    raise exception 'FAIL 3: accounting changed the average cost directly';
  exception when insufficient_privilege then null; end;
  begin
    insert into stock_lots (item_id, qty_received, qty_remaining, unit_cost) values (v_item, 1, 1, 1);
    raise exception 'FAIL 4: accounting added a lot directly';
  exception when insufficient_privilege then null; end;

  reset role;
  update inventory_items set qty_on_hand = 6 where id = v_item; -- as the owner, like an RPC
  raise exception 'OK: all 202 checks passed';
end $$;
