-- Checks for migration 200. Run in the SQL Editor after 200.
-- Expected result: ERROR "OK: all 200 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_id uuid;
  v_no text := 'QT-CHECK-200-' || gen_random_uuid();
  h jsonb;
  one jsonb := '[{"item_name":"A","quantity":2,"unit":"ชิ้น","base_cost":5,"unit_price":10,"discount_percent":0,"total_amount":20,"category":"หมวด","sort_order":0,"print_hidden":true}]';
  v_msg text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  h := jsonb_build_object('quotation_no', v_no, 'type', 'product', 'issue_date', '2026-12-24', 'customer_name', 'ลูกค้าทดสอบ',
    'markup_percent', 0, 'discount_mode', 'none', 'header_discount_type', 'amount', 'header_discount_value', 0,
    'grand_total', 20, 'status', 'approved');

  v_id := public.save_quotation(null, h, one);
  if (select status from quotations where id = v_id) <> 'draft' then raise exception 'FAIL 1: a new quotation is not draft'; end if;
  if (select count(*) from quotation_items where quotation_id = v_id and category = 'หมวด' and print_hidden and total_amount = 20) <> 1 then
    raise exception 'FAIL 2: item columns were not saved'; end if;

  -- a bad line must keep the old header and the old items
  begin
    perform public.save_quotation(v_id, h || '{"customer_name":"เปลี่ยน"}', '[{"item_name":"B","quantity":0,"unit_price":1,"total_amount":1,"sort_order":0,"print_hidden":false}]', 'draft');
    raise exception 'FAIL 3: a zero quantity was accepted';
  exception when check_violation then null; end;
  if (select customer_name from quotations where id = v_id) <> 'ลูกค้าทดสอบ'
     or (select string_agg(item_name, ',') from quotation_items where quotation_id = v_id) is distinct from 'A' then
    raise exception 'FAIL 4: a failed save changed the quotation'; end if;

  -- approved by someone else while the form was open
  update quotations set status = 'approved' where id = v_id;
  begin
    perform public.save_quotation(v_id, h, one, 'draft');
    v_msg := 'accepted';
  exception when raise_exception then v_msg := sqlerrm; end;
  if v_msg not like 'สถานะใบเสนอราคาเปลี่ยนไปแล้ว%' then raise exception 'FAIL 5: stale save: %', v_msg; end if;

  -- null items keeps the lines; the status in the header is ignored
  perform public.save_quotation(v_id, h || '{"customer_name":"ชื่อใหม่","status":"draft"}', null, 'approved');
  if not exists (select 1 from quotations where id = v_id and status = 'approved' and customer_name = 'ชื่อใหม่')
     or (select count(*) from quotation_items where quotation_id = v_id) <> 1 then
    raise exception 'FAIL 6: header-only save'; end if;

  begin
    perform public.save_quotation(v_id, h, '[]', 'approved');
    v_msg := 'accepted';
  exception when raise_exception then v_msg := sqlerrm; end;
  if v_msg not like 'กรุณาระบุรายการ%' then raise exception 'FAIL 7: empty items: %', v_msg; end if;

  begin
    perform public.save_quotation(null, h, one);
    raise exception 'FAIL 8: a duplicate number was accepted';
  exception when unique_violation then null; end;

  if has_function_privilege('anon', 'public.save_quotation(uuid, jsonb, jsonb, text)', 'execute') then
    raise exception 'FAIL 9: anon can execute'; end if;
  raise exception 'OK: all 200 checks passed';
end $$;
