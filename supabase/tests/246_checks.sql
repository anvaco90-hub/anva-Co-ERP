-- Checks for migration 246. Run the whole file in the SQL Editor after 246. Needs one active admin user.
-- Expected result: ERROR "OK: all 246 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_loan uuid;
  v_item inventory_items%rowtype;
  v_n bigint := (select count(*) from public.inventory_items);
  v_head jsonb := jsonb_build_object('direction', 'in', 'party_type', 'branch', 'loan_date', (current_date - 400)::text);
  v_new jsonb := jsonb_build_object('item_id', '', 'item_name', ' CHECK 246 ใหม่ ', 'unit', 'ม้วน', 'quantity', 4, 'unit_cost', 25);
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- helper, gone with the rollback
  execute $f$create function pg_temp.refused(p_step text, p_sql text, p_like text) returns void language plpgsql as '
    declare m text := '''';
    begin
      begin execute p_sql; exception when others then m := sqlerrm; end;
      if m not like p_like then raise exception ''FAIL %: %'', p_step, coalesce(nullif(m, ''''), ''not refused''); end if;
    end'$f$;

  -- 1. refused lines leave no item behind
  perform pg_temp.refused('1 no price', format('select save_stock_loan(null, %L, %L)', v_head, jsonb_build_array(v_new - 'unit_cost')), '%ยังไม่เคยมีราคา%');
  perform pg_temp.refused('1 no name', format('select save_stock_loan(null, %L, %L)', v_head, jsonb_build_array(v_new || '{"item_name": " "}')), 'กรุณาเลือกวัสดุ%');
  perform pg_temp.refused('1 lend', format('select save_stock_loan(null, %L, %L)', v_head || '{"direction": "out"}', jsonb_build_array(v_new)), 'ให้ยืมได้เฉพาะ%');
  perform pg_temp.refused('1 twice', format('select save_stock_loan(null, %L, %L)', v_head, jsonb_build_array(v_new, v_new)), 'มีวัสดุชื่อ%');
  if (select count(*) from inventory_items) <> v_n then raise exception 'FAIL 1: an item was left behind'; end if;

  -- 2. an old loan of a new item: waiting, then received at the typed price
  v_loan := save_stock_loan(null, v_head || '{"received_date": ""}', jsonb_build_array(v_new));
  select i.* into v_item from inventory_items i join stock_loan_items l on l.item_id = i.id where l.loan_id = v_loan;
  if v_item.item_name <> 'CHECK 246 ใหม่' or v_item.unit <> 'ม้วน' or v_item.qty_on_hand <> 0 or v_item.item_code !~ '^MAT-\d{7}$' then
    raise exception 'FAIL 2: new item %', to_jsonb(v_item);
  end if;
  perform receive_stock_loan(v_loan, current_date - 390);
  if (select qty_remaining || '@' || value_remaining || ' ' || received_date from stock_lots where item_id = v_item.id) <> '4.00@100.00 ' || current_date
     or (select qty_on_hand from inventory_items where id = v_item.id) <> 4 then raise exception 'FAIL 2: stock'; end if;
  perform pg_temp.refused('2 same name', format('select save_stock_loan(null, %L, %L)', v_head, jsonb_build_array(v_new || '{"item_name": "check 246 ใหม่"}')), 'มีวัสดุชื่อ%');

  -- 3. a new item added while editing, next to an existing line
  perform save_stock_loan(v_loan, v_head, jsonb_build_array(jsonb_build_object('item_id', v_item.id, 'quantity', 4), v_new || '{"item_name": "CHECK 246 B"}'));
  if (select count(*) from stock_loan_items where loan_id = v_loan and quantity = 4) <> 2
     or (select qty_on_hand from inventory_items where item_name = 'CHECK 246 B') <> 4 then raise exception 'FAIL 3: line added'; end if;

  -- 4. any loan and due date; receiving still not in the future
  v_loan := save_stock_loan(null, v_head || jsonb_build_object('loan_date', (current_date + 5)::text, 'due_date', (current_date - 5)::text, 'received_date', ''),
                            jsonb_build_array(jsonb_build_object('item_id', v_item.id, 'quantity', 1)));
  if (select due_date - loan_date from stock_loans where id = v_loan) <> -10 then raise exception 'FAIL 4: dates'; end if;
  perform pg_temp.refused('4 receive', format('select receive_stock_loan(%L, current_date)', v_loan), 'วันที่รับของต้องอยู่ระหว่าง%');

  raise exception 'OK: all 246 checks passed';
end $$;
