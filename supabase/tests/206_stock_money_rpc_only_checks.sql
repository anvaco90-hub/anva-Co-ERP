-- Run in the SQL Editor AFTER 206. Acts as a signed-in admin, rolls everything back (ends with an "OK" error on purpose).
begin;

do $do$
declare
  v_uid uuid;
  v_item uuid;
  v_po uuid;
  v_table text;
  v_sql text;
  v_rows integer;
  v_ok integer := 0;
  v_skipped text := '';
begin
  if to_regprocedure('public.rpc_only_writes()') is null then
    raise exception 'ยังไม่ได้รัน migration 206 บนฐานข้อมูลนี้ ให้รันไฟล์ใน supabase/migrations ก่อน';
  end if;
  select id into v_uid from public.profiles where role = 'admin' and is_active limit 1;
  if v_uid is null then raise exception 'ไม่พบผู้ใช้ admin สำหรับทดสอบ'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  select id into v_po from public.purchase_orders limit 1;
  set local role authenticated;

  insert into public.inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
  values ('T206-ITEM', 'T206', 'ชิ้น', 0, 0) returning id into v_item;
  update public.inventory_items set item_name = 'T206 edited', avg_unit_cost = 5 where id = v_item;
  v_ok := v_ok + 2;

  -- database functions must still write the guarded tables for the same signed-in user
  perform public.create_item_with_opening('T206-RPC', 'T206 RPC', 'ชิ้น', null, 1, 0, 0, null, current_date);
  v_ok := v_ok + 1;

  foreach v_sql in array array[
    format('update public.inventory_items set qty_on_hand = 5 where id = %L', v_item),
    format('delete from public.inventory_items where id = %L', v_item),
    'insert into public.inventory_items (item_code, item_name, unit, qty_on_hand) values (''T206-X'', ''x'', ''x'', 3)',
    format('insert into public.stock_lots (item_id, lot_type, received_date, qty_received, qty_remaining, unit_cost) values (%L, ''general'', current_date, 1, 1, 1)', v_item)
  ] loop
    begin
      execute v_sql;
      raise exception 'FAIL: allowed: %', v_sql;
    exception when others then
      if sqlerrm like 'FAIL%' then raise; end if;
      if sqlstate <> '42501' then raise exception 'FAIL: refused for another reason (%): %', sqlerrm, v_sql; end if;
      v_ok := v_ok + 1;
    end;
  end loop;

  -- UPDATE with no rows never fires the trigger, so these need existing data
  foreach v_table in array array['stock_lots', 'stock_adjustments', 'purchase_orders', 'payment_transactions', 'credit_notes'] loop
    begin
      execute format('update public.%I set created_at = created_at + interval ''1 second'' where id = (select id from public.%I limit 1)', v_table, v_table);
      get diagnostics v_rows = row_count;
      if v_rows > 0 then raise exception 'FAIL: direct update allowed on %', v_table; end if;
      v_skipped := v_skipped || ' ' || v_table;
    exception when others then
      if sqlerrm like 'FAIL%' then raise; end if;
      if sqlstate <> '42501' then raise exception 'FAIL: % refused for another reason: %', v_table, sqlerrm; end if;
      v_ok := v_ok + 1;
    end;
  end loop;

  if v_po is not null then
    update public.purchase_orders set quotation_url = quotation_url where id = v_po;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then raise exception 'FAIL: quotation file cannot be attached'; end if;
    v_ok := v_ok + 1;
  end if;

  reset role;
  raise exception 'OK: all % checks passed, no data to test:% (test data rolled back)', v_ok, coalesce(nullif(v_skipped, ''), ' none');
end $do$;

rollback;
