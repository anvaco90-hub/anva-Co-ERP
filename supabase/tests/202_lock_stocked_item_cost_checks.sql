-- Checks for migration 202. Run the whole file in the SQL Editor after 202.
-- Expected result: ERROR "OK: all 202 checks passed (test data rolled back)". The error rolls everything back.
-- It borrows one profile and acts as an admin user through the API role.

do $$
declare
  v_uid uuid;
  v_full uuid;
  v_empty uuid;
  v_n int;
  v_msg text := '';
begin
  select id into v_uid from public.profiles order by id limit 1;
  if v_uid is null then raise exception 'no profile to test with'; end if;
  update public.profiles set role = 'admin', is_active = true where id = v_uid;
  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
  values ('TEST-202-F', 'TEST-202 stocked', 'ชิ้น', 5, 100) returning id into v_full;
  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
  values ('TEST-202-E', 'TEST-202 empty', 'ชิ้น', 0, 100) returning id into v_empty;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;

  -- check1: direct cost change on a stocked item is refused
  begin
    update inventory_items set avg_unit_cost = 999 where id = v_full;
  exception when others then
    v_msg := sqlerrm;
  end;
  if v_msg not like '%แก้ต้นทุนเฉลี่ย%' then raise exception 'check1: not refused (%)', v_msg; end if;

  -- check2: other fields, the same cost, and the cost of an empty item still save
  update inventory_items set item_name = 'TEST-202 renamed', avg_unit_cost = 100 where id = v_full;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'check2: rename did not save'; end if;
  update inventory_items set avg_unit_cost = 50 where id = v_empty;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'check2: cost of an empty item did not save'; end if;

  -- check3: a receipt (security definer) still recalculates the average: (5 x 100 + 5 x 0) / 10 = 50
  perform receive_stock_direct(v_full, 5, 0, current_date, null, null, 'TEST-202');
  if (select avg_unit_cost from inventory_items where id = v_full) <> 50 then
    raise exception 'check3: receipt did not update the average cost';
  end if;

  reset role;
  raise exception 'OK: all 202 checks passed (test data rolled back)';
end $$;
