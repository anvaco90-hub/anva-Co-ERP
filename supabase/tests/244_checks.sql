-- Checks for migration 244. Run the whole file in the SQL Editor after 244. Needs one active admin user.
-- Expected result: ERROR "OK: all 244 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_other uuid := (select id from public.profiles where role = 'accounting' and is_active limit 1);
  v_buyer uuid := (select id from public.profiles where role = 'purchasing' and is_active limit 1);
  v_a uuid;
  v_b uuid;
  v_in uuid;
  v_out uuid;
  v_ret uuid;
  v_jv bigint := (select count(*) from public.journal_entries);
  v_project uuid;
  v_d text := current_date::text;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- helpers, gone with the rollback
  execute $f$create function pg_temp.lots(p uuid) returns text language sql as
    'select coalesce(string_agg(trim_scale(qty_remaining) || ''@'' || trim_scale(value_remaining), '' '' order by received_date, created_at, unit_cost), '''')
       from public.stock_lots where item_id = p and qty_remaining > 0'$f$;
  execute $f$create function pg_temp.expect(p_step text, p_item uuid, p_qty numeric, p_lots text) returns void language plpgsql as '
    declare q numeric; l numeric; v numeric; lv numeric;
    begin
      select qty_on_hand, stock_value into q, v from public.inventory_items where id = p_item;
      select coalesce(sum(qty_remaining), 0), coalesce(sum(value_remaining), 0) into l, lv from public.stock_lots where item_id = p_item;
      if q <> p_qty or l <> p_qty or v <> lv or pg_temp.lots(p_item) <> p_lots then
        raise exception ''FAIL %: on hand %, lots % (%), value %/%'', p_step, q, l, pg_temp.lots(p_item), v, lv;
      end if;
    end'$f$;
  execute $f$create function pg_temp.refused(p_step text, p_sql text, p_like text) returns void language plpgsql as '
    declare m text := '''';
    begin
      begin execute p_sql; exception when others then m := sqlerrm; end;
      if m not like p_like then raise exception ''FAIL %: %'', p_step, coalesce(nullif(m, ''''), ''not refused''); end if;
    end'$f$;

  -- item A: two lots, 5 at 100 and 5 at 120. Item B: nothing, never had a price
  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost) values ('CHECK-244-A', 'CHECK 244 A', 'ชิ้น', 10, 0) returning id into v_a;
  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost) values ('CHECK-244-B', 'CHECK 244 B', 'ชิ้น', 0, 0) returning id into v_b;
  insert into stock_lots (item_id, lot_type, received_date, qty_received, qty_remaining, unit_cost) values
    (v_a, 'receipt', current_date - 2, 5, 5, 100), (v_a, 'receipt', current_date - 1, 5, 5, 120);

  -- 1. lend 7: oldest lot first; return 3, then the rest: lots and value exactly as before
  v_out := save_stock_loan(null, jsonb_build_object('direction', 'out', 'party_type', 'other', 'party_name', 'ร้าน ก', 'loan_date', v_d, 'fee', '50'),
                           jsonb_build_array(jsonb_build_object('item_id', v_a, 'quantity', 7)));
  if (select loan_no from stock_loans where id = v_out) !~ ('^BR-' || branch_code() || '-\d{10}$') then raise exception 'FAIL 1: number'; end if;
  perform pg_temp.expect('1 lend', v_a, 3, '3@360');
  perform save_stock_loan_return(v_out, 'return', current_date, null, jsonb_build_array(jsonb_build_object('item_id', v_a, 'quantity', 3)));
  perform pg_temp.expect('1 part back', v_a, 6, '1@100 5@600');
  perform pg_temp.refused('1 too many', format('select save_stock_loan_return(%L, ''return'', current_date, null, %L)', v_out,
    jsonb_build_array(jsonb_build_object('item_id', v_a, 'quantity', 5))), 'จำนวนเกินยอดที่ค้าง (ค้าง 4)');
  -- the loan was really 6: one more goes back, and no lot gets more than it gave
  perform save_stock_loan(v_out, jsonb_build_object('party_type', 'other', 'party_name', 'ร้าน ก', 'loan_date', v_d),
                          jsonb_build_array(jsonb_build_object('item_id', v_a, 'quantity', 6)));
  perform pg_temp.expect('1 corrected', v_a, 7, '2@200 5@600');
  perform save_stock_loan_return(v_out, 'return', current_date, null, jsonb_build_array(jsonb_build_object('item_id', v_a, 'quantity', 3)));
  perform pg_temp.expect('1 all back', v_a, 10, '5@500 5@600');
  perform pg_temp.refused('1 cancel with returns', format('select cancel_stock_loan(%L, ''x'')', v_out), '%ต้องยกเลิกรายการคืนก่อน');
  perform pg_temp.refused('1 below returned', format('select save_stock_loan(%L, %L, %L)', v_out,
    jsonb_build_object('party_type', 'other', 'party_name', 'ร้าน ก', 'loan_date', v_d), jsonb_build_array(jsonb_build_object('item_id', v_a, 'quantity', 5))),
    '%ต้องแก้รายการคืนก่อน');
  -- a return entered by mistake: the goods are out again
  select id into v_ret from stock_loan_returns where loan_id = v_out order by quantity, id limit 1;
  perform cancel_stock_loan_return(v_ret, 'check');
  if (select qty_on_hand from inventory_items where id = v_a) <> 7 then raise exception 'FAIL 1: undone return'; end if;
  perform save_stock_loan_return(v_out, 'lost', current_date, 'หาย', jsonb_build_array(jsonb_build_object('item_id', v_a, 'quantity', 1)));
  if (select qty_on_hand from inventory_items where id = v_a) <> 7 then raise exception 'FAIL 1: a loss moved stock'; end if;
  perform save_stock_loan_return(v_out, 'return', current_date, null, jsonb_build_array(jsonb_build_object('item_id', v_a, 'quantity', 2)));
  if (select qty_on_hand from inventory_items where id = v_a) <> 9 then raise exception 'FAIL 1: return after a loss'; end if;

  -- 2. lending more than there is
  perform pg_temp.refused('2 short', format('select save_stock_loan(null, %L, %L)',
    jsonb_build_object('direction', 'out', 'party_type', 'branch', 'loan_date', v_d), jsonb_build_array(jsonb_build_object('item_id', v_a, 'quantity', 99))), '%คงเหลือไม่พอ%');

  -- 3. borrow: a price is needed once; the lot is not a purchase
  perform pg_temp.refused('3 no price', format('select save_stock_loan(null, %L, %L)',
    jsonb_build_object('direction', 'in', 'party_type', 'branch', 'loan_date', v_d), jsonb_build_array(jsonb_build_object('item_id', v_b, 'quantity', 10))), '%ยังไม่เคยมีราคา%');
  v_in := save_stock_loan(null, jsonb_build_object('direction', 'in', 'party_type', 'branch', 'loan_date', v_d),
                          jsonb_build_array(jsonb_build_object('item_id', v_b, 'quantity', 10, 'unit_cost', 50)));
  perform pg_temp.expect('3 borrow', v_b, 10, '10@500');
  if (select party_name from stock_loans where id = v_in) <> 'สาขาหาดใหญ่' or (select last_unit_cost from inventory_items where id = v_b) is not null
     or (select lot_type from stock_lots where item_id = v_b) <> 'borrow' then raise exception 'FAIL 3: party, last price or lot type'; end if;
  perform save_stock_loan_return(v_in, 'return', current_date, null, jsonb_build_array(jsonb_build_object('item_id', v_b, 'quantity', 4)));
  perform pg_temp.expect('3 return', v_b, 6, '6@300');
  perform pg_temp.refused('3 lost', format('select save_stock_loan_return(%L, ''lost'', current_date, ''x'', %L)', v_in,
    jsonb_build_array(jsonb_build_object('item_id', v_b, 'quantity', 1))), '%เฉพาะของที่ให้ยืม');

  -- 4. the goods were used (4 of 6 left the store), then the return is corrected to 9: 3 are missing, stock stops at 0
  perform consume_stock_lots_fifo(v_b, 4);
  update inventory_items set qty_on_hand = qty_on_hand - 4 where id = v_b;
  select id into v_ret from stock_loan_returns where loan_id = v_in;
  perform update_stock_loan_return(v_ret, 9, current_date, null);
  perform pg_temp.expect('4 correction', v_b, 0, '');
  if (select -sum(qty) from stock_loan_lots where return_id = v_ret and is_shortage) <> 3 then raise exception 'FAIL 4: missing quantity'; end if;
  -- new goods come in: another edit must not cut them for the old shortage
  insert into stock_lots (item_id, lot_type, qty_received, qty_remaining, unit_cost) values (v_b, 'receipt', 20, 20, 70);
  update inventory_items set qty_on_hand = 20 where id = v_b;
  perform update_stock_loan_return(v_ret, 9, current_date, 'หมายเหตุ');
  perform pg_temp.expect('4 edit again', v_b, 20, '20@1400');
  -- back to 4: 3 were never cut, 2 were, so only 2 come back
  perform update_stock_loan_return(v_ret, 4, current_date, null);
  perform pg_temp.expect('4 back', v_b, 22, '2@100 20@1400');
  perform cancel_stock_loan_return(v_ret, 'check');
  if (select qty_on_hand from inventory_items where id = v_b) <> 26 then raise exception 'FAIL 4: undone return'; end if;
  -- cancelling the borrow after 4 of its goods were used: its own 6, then 4 from the others
  perform cancel_stock_loan(v_in, 'check');
  perform pg_temp.expect('4 cancel', v_b, 16, '16@1120');
  perform pg_temp.refused('4 cancelled', format('select cancel_stock_loan(%L, ''x'')', v_in), '%ถูกยกเลิกแล้ว');

  -- 5. removing a line and adding it again
  v_in := save_stock_loan(null, jsonb_build_object('direction', 'in', 'party_type', 'branch', 'loan_date', v_d),
    jsonb_build_array(jsonb_build_object('item_id', v_b, 'quantity', 2), jsonb_build_object('item_id', v_a, 'quantity', 1)));
  perform save_stock_loan(v_in, jsonb_build_object('party_type', 'branch', 'loan_date', v_d), jsonb_build_array(jsonb_build_object('item_id', v_a, 'quantity', 1)));
  if (select qty_on_hand from inventory_items where id = v_b) <> 16 then raise exception 'FAIL 5: removed line'; end if;
  perform save_stock_loan(v_in, jsonb_build_object('party_type', 'branch', 'loan_date', v_d),
    jsonb_build_array(jsonb_build_object('item_id', v_a, 'quantity', 1), jsonb_build_object('item_id', v_b, 'quantity', 3)));
  if (select qty_on_hand from inventory_items where id = v_b) <> 19 then raise exception 'FAIL 5: line added again'; end if;

  -- a project or an item used by a loan shows it as a linked document; a cancelled loan does not hold a project
  insert into projects (project_code, project_name) values ('CHECK-244', 'CHECK 244') returning id into v_project;
  update stock_loans set project_id = v_project where id in (v_in, v_out);
  if (select count(*) from document_links('PROJECT', v_project) where doc_type = 'LOAN') <> 2
     or not exists (select 1 from document_links('ITEM', v_b) where doc_type = 'LOAN') then raise exception 'FAIL 5: linked documents'; end if;
  update stock_loans set project_id = null where id = v_out;
  perform cancel_stock_loan(v_in, 'check');
  if exists (select 1 from document_links('PROJECT', v_project)) then raise exception 'FAIL 5: a cancelled loan holds the project'; end if;
  delete from projects where id = v_project;
  if (select project_id from stock_loans where id = v_in) is not null then raise exception 'FAIL 5: project link left'; end if;
  v_in := save_stock_loan(null, jsonb_build_object('direction', 'in', 'party_type', 'branch', 'loan_date', v_d),
                          jsonb_build_array(jsonb_build_object('item_id', v_b, 'quantity', 1)));

  -- 6. bad input
  perform pg_temp.refused('6 fraction', format('select save_stock_loan(null, %L, %L)',
    jsonb_build_object('direction', 'in', 'party_type', 'branch', 'loan_date', v_d), jsonb_build_array(jsonb_build_object('item_id', v_b, 'quantity', 1.5))), 'จำนวนต้องเป็นจำนวนเต็ม%');
  perform pg_temp.refused('6 future', format('select save_stock_loan(null, %L, %L)',
    jsonb_build_object('direction', 'in', 'party_type', 'branch', 'loan_date', (current_date + 1)::text), jsonb_build_array(jsonb_build_object('item_id', v_b, 'quantity', 1))), '%อนาคต%');
  perform pg_temp.refused('6 no party', format('select save_stock_loan(null, %L, %L)',
    jsonb_build_object('direction', 'in', 'party_type', 'other', 'loan_date', v_d), jsonb_build_array(jsonb_build_object('item_id', v_b, 'quantity', 1))), 'กรุณาระบุว่ายืมกับใคร');

  -- 7. no journal, and rights
  if (select count(*) from journal_entries) <> v_jv then raise exception 'FAIL 7: a journal was made'; end if;
  if has_table_privilege('anon', 'public.stock_loans', 'select') or has_table_privilege('authenticated', 'public.stock_loans', 'insert')
     or has_function_privilege('authenticated', 'public._stock_loan_apply(uuid, uuid, numeric, boolean)', 'execute')
     or has_function_privilege('anon', 'public.save_stock_loan(uuid, jsonb, jsonb)', 'execute') then raise exception 'FAIL 7: grants'; end if;
  if v_other is null then raise notice 'no active accounting user: refusal not checked'; else
    perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
    perform pg_temp.refused('7 accounting', format('select cancel_stock_loan(%L, ''x'')', v_in), 'ไม่มีสิทธิ์%');
  end if;
  if v_buyer is null then raise notice 'no active purchasing user: right not checked'; else
    perform set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
    perform cancel_stock_loan(v_in, 'check');
  end if;

  raise exception 'OK: all 244 checks passed';
end $$;
