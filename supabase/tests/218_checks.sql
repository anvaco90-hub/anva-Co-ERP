-- Valid only before 222, which replaces the values of 218: after it use 222_checks.sql.
-- Checks for migration 218. Run in the SQL Editor after 218. Needs one active admin user.
-- Expected result: ERROR "OK: all 218 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_inv uuid := (select id from public.chart_of_accounts where account_code = '1140-01');
  v_start numeric;
  v_item uuid;
  v_po uuid;
  v_poi uuid;
  v_issue uuid;
  v_vendor uuid;
  v_round int;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  select coalesce(sum(debit - credit), 0) into v_start from journal_entry_lines where account_id = v_inv;

  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
    values ('CHECK-218', 'CHECK 218 ' || gen_random_uuid(), 'ชิ้น', 0, 0) returning id into v_item;
  insert into vendors (vendor_code, vendor_name) values ('CHECK-218', 'CHECK 218') returning id into v_vendor;
  v_po := (save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_item, 'item_name', 'CHECK 218', 'quantity', 10000, 'unit', 'ชิ้น', 'unit_price', 0.26, 'price', 0.26)),
    '{"total_amount":2600,"grand_total":2600,"vat_rate":7,"vat_amount":170.09,"net_amount":2600,"tax_type":"vat_included"}')->>'id')::uuid;
  select id into v_poi from purchase_order_items where po_id = v_po;
  perform confirm_goods_receipt(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_poi, 'qty_received', 10000, 'unit_cost', 0.26)));
  if (select sum(debit - credit) from journal_entry_lines where account_id = v_inv) - v_start <> 2429.91 then
    raise exception 'FAIL 1: receipt not booked at 2429.91';
  end if;

  -- twice: issue everything, then cancel; then issue in two parts
  for v_round in 1 .. 2 loop
    insert into stock_issues (issue_no, issue_target, approval_status) values ('CHECK-218-' || gen_random_uuid(), 'project', 'อนุมัติแล้ว') returning id into v_issue;
    insert into stock_issue_items (issue_id, item_id, quantity, unit_cost) values (v_issue, v_item, 10000, 0.24);
    perform _finalize_stock_issue_posting(v_issue);
    if (select coalesce(sum(debit - credit), 0) from journal_entry_lines where account_id = v_inv) <> v_start then
      raise exception 'FAIL 2: 1140-01 is not empty after the last piece (round %)', v_round;
    end if;
    perform cancel_stock_issue(v_issue, 'check');
    if (select sum(debit - credit) from journal_entry_lines where account_id = v_inv) - v_start <> 2429.91 then
      raise exception 'FAIL 3: cancelling the issue did not restore the value (round %)', v_round;
    end if;
  end loop;
  foreach v_round in array array[9000, 1000] loop
    insert into stock_issues (issue_no, issue_target) values ('CHECK-218-' || gen_random_uuid(), 'project') returning id into v_issue;
    insert into stock_issue_items (issue_id, item_id, quantity, unit_cost) values (v_issue, v_item, v_round, 0.24);
    perform _finalize_stock_issue_posting(v_issue);
  end loop;
  if (select coalesce(sum(debit - credit), 0) from journal_entry_lines where account_id = v_inv) <> v_start then
    raise exception 'FAIL 4: 1140-01 is not empty after two part issues';
  end if;

  if has_table_privilege('authenticated', 'public.stock_value_moves', 'SELECT,INSERT,UPDATE,DELETE')
     or has_function_privilege('authenticated', 'public._stock_value_in(uuid, uuid, numeric)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public._stock_value_out(uuid, uuid, numeric)', 'EXECUTE') then
    raise exception 'FAIL 5: a signed-in user can reach the stock values directly';
  end if;
  raise exception 'OK: all 218 checks passed';
end $$;
