-- Checks for migration 222. Run in the SQL Editor after 222. Needs one active admin user and one active payment account.
-- Expected result: ERROR "OK: all 222 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_pay text := (select a.account_code from public.company_payment_accounts c join public.chart_of_accounts a on a.id = c.account_id
                 where c.is_active limit 1);
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_d uuid;
  v_e uuid;
  v_f uuid;
  v_h uuid;
  v_vendor uuid;
  v_po uuid;
  v_iss uuid;
  v_adj uuid;
  v_lots uuid[];
  v_before numeric;
  v_value numeric;
  v_msg text;
  r record;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  if v_pay is null then raise exception 'SKIP: needs an active payment account'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- helpers, gone with the rollback
  execute $f$create function pg_temp.gl() returns numeric language sql as
    'select coalesce(sum(l.debit - l.credit), 0) from public.journal_entry_lines l
       join public.journal_entries j on j.id = l.journal_entry_id
       join public.chart_of_accounts a on a.id = l.account_id
      where a.account_code = ''1140-01'' and j.accounting_status <> ''ยกเลิก'''$f$;
  execute $f$create function pg_temp.credit(p_issue uuid) returns numeric language sql as
    'select coalesce(sum(l.credit), 0) from public.stock_issues i
       join public.journal_entry_lines l on l.journal_entry_id = i.journal_entry_id
       join public.chart_of_accounts a on a.id = l.account_id where i.id = p_issue and a.account_code = ''1140-01'''$f$;
  execute $f$create function pg_temp.item(p_code text) returns uuid language sql as
    'insert into public.inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
     values (p_code, p_code || gen_random_uuid(), ''ชิ้น'', 0, 0) returning id'$f$;
  -- an approved issue with one or two lines; the line cost is only the estimate of the request
  execute $f$create function pg_temp.issue(p_item uuid, p_qty numeric, p_item2 uuid default null, p_qty2 numeric default null)
    returns uuid language plpgsql as '
    declare v uuid;
    begin
      insert into public.stock_issues (issue_no, issue_target, approval_status)
        values (''CHECK-222-'' || gen_random_uuid(), ''project'', ''อนุมัติแล้ว'') returning id into v;
      insert into public.stock_issue_items (issue_id, item_id, quantity, unit_cost) values (v, p_item, p_qty, 50);
      if p_item2 is not null then
        insert into public.stock_issue_items (issue_id, item_id, quantity, unit_cost) values (v, p_item2, p_qty2, 50);
      end if;
      perform public._finalize_stock_issue_posting(v);
      return v;
    end'$f$;

  -- 1: two receipts at different prices
  v_before := pg_temp.gl();
  v_a := pg_temp.item('CHECK-222-A');
  perform receive_stock_direct(v_a, 8, 150, current_date - 1, null, v_pay, null);
  perform receive_stock_direct(v_a, 2, 170, current_date, null, v_pay, null);
  select stock_value, avg_unit_cost into r from inventory_items where id = v_a;
  if pg_temp.gl() - v_before <> 1540 or r.stock_value <> 1540 or r.avg_unit_cost <> 154 then
    raise exception 'FAIL 1: journal %, value %, unit cost %', pg_temp.gl() - v_before, r.stock_value, r.avg_unit_cost;
  end if;
  if (select move_date from stock_lot_moves where item_id = v_a order by id limit 1) <> current_date - 1 then
    raise exception 'FAIL 1: a receipt must be dated on its received date';
  end if;
  select array_agg(id order by received_date) into v_lots from stock_lots where item_id = v_a;

  -- 2: the oldest lot leaves first, at its own cost
  v_iss := pg_temp.issue(v_a, 8);
  select stock_value, avg_unit_cost into r from inventory_items where id = v_a;
  if pg_temp.credit(v_iss) <> 1200 or pg_temp.gl() - v_before <> 340 or r.stock_value <> 340 or r.avg_unit_cost <> 170
     or (select unit_cost from stock_issue_items where issue_id = v_iss) <> 150 then
    raise exception 'FAIL 2: credit %, value %, unit cost %', pg_temp.credit(v_iss), r.stock_value, r.avg_unit_cost;
  end if;

  -- 3: cancelling puts it back into the same lots
  perform cancel_stock_issue(v_iss, 'check');
  if (select array_agg(id order by received_date) from stock_lots where item_id = v_a) <> v_lots
     or (select array_agg(qty_remaining order by received_date) from stock_lots where item_id = v_a) <> array[8, 2]::numeric[]
     or (select array_agg(value_remaining order by received_date) from stock_lots where item_id = v_a) <> array[1200, 340]::numeric[]
     or pg_temp.gl() - v_before <> 1540 then
    raise exception 'FAIL 3: cancelling did not restore the lots';
  end if;

  -- 4: an issue over two lots
  v_iss := pg_temp.issue(v_a, 9);
  if pg_temp.credit(v_iss) <> 1370 or pg_temp.gl() - v_before <> 170 then raise exception 'FAIL 4: credit %', pg_temp.credit(v_iss); end if;

  -- 5: a purchase with VAT included, where quantity x unit cost is not the booked amount
  insert into vendors (vendor_code, vendor_name) values ('CHECK-222', 'CHECK 222') returning id into v_vendor;
  v_b := pg_temp.item('CHECK-222-B');
  v_before := pg_temp.gl();
  v_po := (save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_b, 'item_name', 'CHECK 222', 'quantity', 10000, 'unit', 'ชิ้น', 'unit_price', 0.26, 'price', 0.26)),
    '{"total_amount":2600,"grand_total":2600,"vat_rate":7,"vat_amount":170.09,"net_amount":2600,"tax_type":"vat_included"}')->>'id')::uuid;
  perform confirm_goods_receipt(v_po, (select jsonb_agg(jsonb_build_object('po_item_id', id, 'qty_received', quantity, 'unit_cost', unit_price))
    from purchase_order_items where po_id = v_po));
  if pg_temp.gl() - v_before <> 2429.91 or (select value_remaining from stock_lots where item_id = v_b) <> 2429.91 then
    raise exception 'FAIL 5: journal %, lot %', pg_temp.gl() - v_before, (select value_remaining from stock_lots where item_id = v_b);
  end if;

  -- 6: the last piece takes everything that is left
  v_iss := pg_temp.issue(v_b, 9000);
  if pg_temp.credit(v_iss) <> 2160 then raise exception 'FAIL 6: first issue %', pg_temp.credit(v_iss); end if;
  v_iss := pg_temp.issue(v_b, 1000);
  if pg_temp.credit(v_iss) <> 269.91 or (select stock_value from inventory_items where id = v_b) <> 0 then
    raise exception 'FAIL 6: last issue %', pg_temp.credit(v_iss);
  end if;

  -- 7: a decrease uses the cost of the lots, not the typed one; an increase at the last price (the same before and after 225)
  v_c := pg_temp.item('CHECK-222-C');
  perform receive_stock_direct(v_c, 5, 100, current_date - 1, null, v_pay, null);
  perform receive_stock_direct(v_c, 5, 120, current_date, null, v_pay, null);
  v_before := pg_temp.gl();
  v_adj := adjust_stock(v_c, null, 4, 999, 'check 222');
  if pg_temp.gl() - v_before <> -620 or (select unit_cost from stock_adjustments where id = v_adj) <> 103.33 then
    raise exception 'FAIL 7: decrease booked %', pg_temp.gl() - v_before;
  end if;
  v_adj := adjust_stock(v_c, null, 6, 120, 'check 222');
  if pg_temp.gl() - v_before <> -380 or (select stock_value from inventory_items where id = v_c) <> 720 then
    raise exception 'FAIL 7: increase booked %', pg_temp.gl() - v_before;
  end if;

  -- 8: a purchase with two lines: the lots add up to the journal; cancelling it leaves nothing
  v_d := pg_temp.item('CHECK-222-D');
  v_before := pg_temp.gl();
  select coalesce(sum(stock_value), 0) into v_value from inventory_items;
  v_po := (save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_c, 'item_name', 'CHECK 222', 'quantity', 7, 'unit', 'ชิ้น', 'unit_price', 33.33, 'price', 33.33),
                      jsonb_build_object('item_id', v_d, 'item_name', 'CHECK 222', 'quantity', 3, 'unit', 'ชิ้น', 'unit_price', 0.77, 'price', 0.77)),
    '{"total_amount":235.62,"grand_total":235.62,"vat_rate":7,"vat_amount":15.41,"net_amount":235.62,"tax_type":"vat_included"}')->>'id')::uuid;
  perform confirm_goods_receipt(v_po, (select jsonb_agg(jsonb_build_object('po_item_id', id, 'qty_received', quantity, 'unit_cost', unit_price))
    from purchase_order_items where po_id = v_po));
  if pg_temp.gl() - v_before <> 220.21 or (select sum(stock_value) from inventory_items) - v_value <> 220.21 then
    raise exception 'FAIL 8: journal %, lots %', pg_temp.gl() - v_before, (select sum(stock_value) from inventory_items) - v_value;
  end if;
  select array_agg(sl.id) into v_lots from stock_lots sl join goods_receipt_items g on g.id = sl.grn_item_id
    join purchase_order_items p on p.id = g.po_item_id where p.po_id = v_po;
  perform cancel_purchase_order(v_po, 'check');
  if pg_temp.gl() <> v_before or (select sum(stock_value) from inventory_items) <> v_value
     or cardinality(v_lots) <> 2
     or exists (select 1 from stock_lot_moves where lot_id = any (v_lots) group by lot_id having sum(qty) <> 0 or sum(amount) <> 0) then
    raise exception 'FAIL 8: cancelling the purchase left a value behind';
  end if;

  -- 9: a lot without cost is issued at 0, not at the estimate of the request
  v_e := pg_temp.item('CHECK-222-E');
  perform receive_stock_direct(v_e, 3, 0, current_date, null, v_pay, null);
  v_iss := pg_temp.issue(v_e, 3);
  if (select unit_cost from stock_issue_items where issue_id = v_iss) <> 0 or pg_temp.credit(v_iss) <> 0 then
    raise exception 'FAIL 9: a lot without cost was issued at %', (select unit_cost from stock_issue_items where issue_id = v_iss);
  end if;

  -- 10: the item says more than its lots hold (the refusal also rolls this mismatch back)
  begin
    update inventory_items set qty_on_hand = qty_on_hand + 5 where id = v_a;
    perform pg_temp.issue(v_a, 4);
    raise exception 'issued';
  exception when others then
    get stacked diagnostics v_msg = message_text;
  end;
  if v_msg not like '%จำนวนในล็อต%' then raise exception 'FAIL 10: %', v_msg; end if;

  -- 11: an issue from before 222 gives back what its journal took, not quantity x lot cost
  v_f := pg_temp.item('CHECK-222-F');
  perform receive_stock_direct(v_f, 8, 150, current_date, null, v_pay, null);
  v_iss := pg_temp.issue(v_f, 8);
  update stock_issue_lot_usage set value = 1232 where issue_id = v_iss;
  perform cancel_stock_issue(v_iss, 'check');
  if (select value_remaining from stock_lots where item_id = v_f) <> 1232 then
    raise exception 'FAIL 11: the lot got back %', (select value_remaining from stock_lots where item_id = v_f);
  end if;

  -- 12: one issue with two lines, each at the cost of its own lots; C holds 6 at 120
  v_iss := pg_temp.issue(v_f, 1, v_c, 6);
  if (select unit_cost from stock_issue_items where issue_id = v_iss and item_id = v_f) <> 150
     or (select unit_cost from stock_issue_items where issue_id = v_iss and item_id = v_c) <> 120
     or pg_temp.credit(v_iss) <> 870 then
    raise exception 'FAIL 12: credit %', pg_temp.credit(v_iss);
  end if;

  -- 13: opening stock of a new item
  v_h := (create_item_with_opening('CHECK-222-H', 'CHECK 222 ' || gen_random_uuid(), 'ชิ้น', null, 3, 7, 0, null, current_date)->>'item_id')::uuid;
  if (select stock_value from inventory_items where id = v_h) <> 21 then raise exception 'FAIL 13: opening stock has no value'; end if;

  -- 14: ledger, lots and item agree
  for r in
    select i.item_code, i.qty_on_hand, i.stock_value, l.qty, l.value, m.qty as m_qty, m.value as m_value
    from inventory_items i
    left join lateral (select coalesce(sum(qty_remaining), 0) as qty, coalesce(sum(value_remaining), 0) as value from stock_lots where item_id = i.id) l on true
    left join lateral (select coalesce(sum(qty), 0) as qty, coalesce(sum(amount), 0) as value from stock_lot_moves where item_id = i.id) m on true
    where i.item_code like 'CHECK-222-%'
  loop
    if r.qty <> r.qty_on_hand or r.m_qty <> r.qty or r.value <> r.stock_value or r.m_value <> r.value then
      raise exception 'FAIL 14: %', row_to_json(r);
    end if;
  end loop;

  -- 15: users read the ledger and change nothing
  if not has_table_privilege('authenticated', 'public.stock_lot_moves', 'SELECT')
     or has_table_privilege('authenticated', 'public.stock_lot_moves', 'INSERT,UPDATE,DELETE')
     or has_table_privilege('anon', 'public.stock_lot_moves', 'SELECT,INSERT,UPDATE,DELETE')
     or not (select relrowsecurity from pg_class where oid = 'public.stock_lot_moves'::regclass) then
    raise exception 'FAIL 15: rights on stock_lot_moves';
  end if;
  if has_function_privilege('authenticated', 'public.consume_stock_lots_fifo(uuid, numeric)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.consume_stock_lots_fifo_recorded(uuid, numeric, uuid, uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.consume_stock_lots_fifo(uuid, numeric)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public._stock_value_receipt(uuid, numeric)', 'EXECUTE') then
    raise exception 'FAIL 15: a client can call an internal stock function';
  end if;
  v_msg := 'accepted';
  begin
    set local role authenticated;
    update inventory_items set stock_value = 1 where id = v_a;
  exception when insufficient_privilege then
    v_msg := 'refused';
  end;
  reset role;
  if v_msg <> 'refused' then raise exception 'FAIL 15: a user changed stock_value'; end if;
  v_msg := 'accepted';
  begin
    set local role authenticated;
    insert into inventory_items (item_code, item_name, unit, stock_value) values ('CHECK-222-X', 'CHECK 222 X', 'ชิ้น', 5);
  exception when insufficient_privilege then
    v_msg := 'refused';
  end;
  reset role;
  if v_msg <> 'refused' then raise exception 'FAIL 15: a user created an item with a stock value'; end if;

  raise exception 'OK: all 222 checks passed';
end $$;
