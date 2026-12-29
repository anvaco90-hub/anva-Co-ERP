-- Checks for migration 245. Run the whole file in the SQL Editor after 245. Needs one active admin user.
-- Expected result: ERROR "OK: all 245 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_other uuid := (select id from public.profiles where role = 'accounting' and is_active limit 1);
  v_item uuid;
  v_loan uuid;
  v_out uuid;
  v_head jsonb := jsonb_build_object('direction', 'in', 'party_type', 'branch', 'loan_date', (current_date - 3)::text);
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- helpers, gone with the rollback
  execute $f$create function pg_temp.expect(p_step text, p_item uuid, p_qty numeric) returns void language plpgsql as '
    declare q numeric; l numeric;
    begin
      select qty_on_hand into q from public.inventory_items where id = p_item;
      select coalesce(sum(qty_remaining), 0) into l from public.stock_lots where item_id = p_item;
      if q <> p_qty or l <> p_qty then raise exception ''FAIL %: on hand %, lots %, expected %'', p_step, q, l, p_qty; end if;
    end'$f$;
  execute $f$create function pg_temp.refused(p_step text, p_sql text, p_like text) returns void language plpgsql as '
    declare m text := '''';
    begin
      begin execute p_sql; exception when others then m := sqlerrm; end;
      if m not like p_like then raise exception ''FAIL %: %'', p_step, coalesce(nullif(m, ''''), ''not refused''); end if;
    end'$f$;
  execute $f$create function pg_temp.lines(p_item uuid, p_qty int) returns jsonb language sql as
    'select jsonb_build_array(jsonb_build_object(''item_id'', p_item, ''quantity'', p_qty, ''unit_cost'', 50))'$f$;

  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost) values ('CHECK-245', 'CHECK 245', 'ชิ้น', 0, 0) returning id into v_item;

  -- 1. not arrived: no stock, also after an edit, and nothing to return
  v_loan := save_stock_loan(null, v_head || '{"received_date": ""}', pg_temp.lines(v_item, 10));
  perform pg_temp.expect('1 waiting', v_item, 0);
  perform save_stock_loan(v_loan, v_head, pg_temp.lines(v_item, 8));
  perform pg_temp.expect('1 edited', v_item, 0);
  perform pg_temp.refused('1 return', format('select save_stock_loan_return(%L, ''return'', current_date, null, %L)', v_loan, pg_temp.lines(v_item, 1)), '%ยังไม่ได้รับของ');

  -- 2. receive: dates, stock, only once
  perform pg_temp.refused('2 too early', format('select receive_stock_loan(%L, current_date - 4)', v_loan), 'วันที่รับของต้องอยู่ระหว่าง%');
  perform pg_temp.refused('2 future', format('select receive_stock_loan(%L, current_date + 1)', v_loan), 'วันที่รับของต้องอยู่ระหว่าง%');
  perform receive_stock_loan(v_loan, current_date - 1);
  perform pg_temp.expect('2 received', v_item, 8);
  if (select lot_type from stock_lots where item_id = v_item) <> 'borrow' then raise exception 'FAIL 2: lot type'; end if;
  perform pg_temp.refused('2 twice', format('select receive_stock_loan(%L, current_date)', v_loan), '%รับของแล้ว');
  perform pg_temp.expect('2 still', v_item, 8);

  -- 3. an edit without the key keeps the receipt; a return before the arrival is refused
  perform save_stock_loan(v_loan, v_head, pg_temp.lines(v_item, 9));
  perform pg_temp.expect('3 edited', v_item, 9);
  perform pg_temp.refused('3 early return', format('select save_stock_loan_return(%L, ''return'', current_date - 2, null, %L)', v_loan, pg_temp.lines(v_item, 1)), 'วันที่คืนต้องอยู่ระหว่าง%');
  perform save_stock_loan_return(v_loan, 'return', current_date, null, pg_temp.lines(v_item, 1));
  perform pg_temp.expect('3 returned', v_item, 8);

  -- 4. undo a receipt entered by mistake: not while goods were returned, then the stock goes back out, and it can be received again
  perform pg_temp.refused('4 with returns', format('select save_stock_loan(%L, %L, %L)', v_loan, v_head || '{"received_date": ""}', pg_temp.lines(v_item, 9)), 'มีรายการคืนแล้ว%');
  perform cancel_stock_loan_return((select id from stock_loan_returns where loan_id = v_loan), 'check');
  perform save_stock_loan(v_loan, v_head || '{"received_date": ""}', pg_temp.lines(v_item, 9));
  perform pg_temp.expect('4 undone', v_item, 0);
  perform receive_stock_loan(v_loan, current_date);
  perform pg_temp.expect('4 again', v_item, 9);

  -- 5. received while saving; lent goods leave at once and can not be received; a waiting loan can be cancelled
  v_out := save_stock_loan(null, v_head || jsonb_build_object('received_date', current_date::text), pg_temp.lines(v_item, 2));
  perform pg_temp.expect('5 at once', v_item, 11);
  v_out := save_stock_loan(null, v_head || '{"direction": "out"}', pg_temp.lines(v_item, 1));
  perform pg_temp.expect('5 lent', v_item, 10);
  perform pg_temp.refused('5 receive lent', format('select receive_stock_loan(%L, current_date)', v_out), '%เฉพาะใบยืมเข้า');
  v_loan := save_stock_loan(null, v_head || '{"received_date": null}', pg_temp.lines(v_item, 5));
  perform cancel_stock_loan(v_loan, 'check');
  perform pg_temp.expect('5 cancelled', v_item, 10);
  perform pg_temp.refused('5 receive cancelled', format('select receive_stock_loan(%L, current_date)', v_loan), '%ถูกยกเลิกแล้ว');

  -- the price is the one on the day of arrival, by the button and by the form
  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost) values ('CHECK-245-B', 'CHECK 245 B', 'ชิ้น', 0, 0) returning id into v_item;
  v_loan := save_stock_loan(null, v_head || '{"received_date": ""}', pg_temp.lines(v_item, 2));
  v_out := save_stock_loan(null, v_head || '{"received_date": ""}', pg_temp.lines(v_item, 2));
  update inventory_items set last_unit_cost = 500 where id = v_item;
  perform receive_stock_loan(v_loan, current_date);
  perform save_stock_loan(v_out, v_head || jsonb_build_object('received_date', current_date::text), pg_temp.lines(v_item, 2));
  if (select count(*) from stock_lots where item_id = v_item and unit_cost = 500 and qty_remaining = 2) <> 2 then raise exception 'FAIL 5: price on arrival'; end if;

  -- 6. rights
  if has_function_privilege('anon', 'public.receive_stock_loan(uuid, date)', 'execute')
     or has_function_privilege('anon', 'public.save_stock_loan(uuid, jsonb, jsonb)', 'execute') then raise exception 'FAIL 6: grants'; end if;
  if v_other is null then raise notice 'no active accounting user: refusal not checked'; else
    v_loan := save_stock_loan(null, v_head || '{"received_date": ""}', pg_temp.lines(v_item, 1));
    perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
    perform pg_temp.refused('6 accounting', format('select receive_stock_loan(%L, current_date)', v_loan), 'ไม่มีสิทธิ์%');
  end if;

  raise exception 'OK: all 245 checks passed';
end $$;
