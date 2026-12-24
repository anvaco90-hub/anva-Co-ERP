-- Run in the SQL Editor AFTER 204. Creates test rows and rolls everything back (ends with an "OK" error on purpose).
begin;

do $do$
declare
  v_uid uuid;
  r jsonb;
  v_id uuid;
  v_line uuid;
  v_ok integer := 0;
  h jsonb := jsonb_build_object('quotation_no', 'TEST-204-ZZZ', 'customer_name', 'T', 'status', 'draft', 'issue_date', current_date);
begin
  if to_regprocedure('public.save_quotation_with_items(uuid, jsonb, jsonb, timestamptz)') is null then
    raise exception 'ยังไม่ได้รัน migration 204 บนฐานข้อมูลนี้ ให้รันไฟล์ใน supabase/migrations ก่อน';
  end if;
  select id into v_uid from public.profiles where role = 'admin' and is_active limit 1;
  if v_uid is null then raise exception 'ไม่พบผู้ใช้ admin สำหรับทดสอบ'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  r := public.save_quotation_with_items(null, h, '[{"item_name":"A","quantity":1,"unit_price":10,"total_amount":10}]');
  v_id := (r->>'id')::uuid;
  select id into v_line from public.quotation_items where quotation_id = v_id;
  if v_line is null then raise exception 'FAIL 1: new quotation has no line'; end if;
  v_ok := v_ok + 1;

  perform public.save_quotation_with_items(v_id, h, jsonb_build_array(
    jsonb_build_object('id', v_line, 'item_name', 'A2', 'quantity', 2), jsonb_build_object('id', v_line, 'item_name', 'B', 'quantity', 1)));
  if (select count(*) from public.quotation_items where quotation_id = v_id) <> 2
     or not exists (select 1 from public.quotation_items where id = v_line and item_name = 'A2') then
    raise exception 'FAIL 2: line id not kept';
  end if;
  v_ok := v_ok + 1;

  begin
    perform public.save_quotation_with_items(v_id, h, '[{"item_name":"C","quantity":"not a number"}]');
    raise exception 'FAIL 3: bad line accepted';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  if (select count(*) from public.quotation_items where quotation_id = v_id) <> 2 then raise exception 'FAIL 4: lines lost after a failed save'; end if;
  v_ok := v_ok + 2;

  perform public.save_quotation_with_items(v_id, h, null);
  if (select count(*) from public.quotation_items where quotation_id = v_id) <> 2 then raise exception 'FAIL 5: null items removed lines'; end if;
  v_ok := v_ok + 1;

  begin
    perform public.save_quotation_with_items(v_id, h, null, timestamptz '2000-01-01');
    raise exception 'FAIL 6: stale save accepted';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
    v_ok := v_ok + 1;
  end;

  if has_function_privilege('anon', 'public.save_quotation_with_items(uuid, jsonb, jsonb, timestamptz)', 'EXECUTE') then
    raise exception 'FAIL 7: anon can run it';
  end if;
  v_ok := v_ok + 1;

  raise exception 'OK: all % checks passed (test data rolled back)', v_ok;
end $do$;

rollback;
