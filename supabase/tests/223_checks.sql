-- Checks for migration 223. Run in the SQL Editor after 223. Needs one active admin user and one active payment account.
-- Expected result: ERROR "OK: all 223 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_pay text := (select a.account_code from public.company_payment_accounts c join public.chart_of_accounts a on a.id = c.account_id
                 where c.is_active limit 1);
  v_inv uuid := (select id from public.chart_of_accounts where account_code = '1140-01');
  v_cost uuid := (select id from public.chart_of_accounts where account_code = '5110-01');
  v_a uuid;
  v_b uuid;
  v_iss uuid;
  v_jv uuid;
  v_old jsonb;
  v_new jsonb;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  if v_pay is null then raise exception 'SKIP: needs an active payment account'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- [lots, quantity, value] of one item at a date
  execute $f$create function pg_temp.bal(p_item uuid, p_date date) returns numeric[] language sql as
    'select array[count(*), coalesce(sum((l->>''qty'')::numeric), 0), coalesce(sum((l->>''value'')::numeric), 0)]
       from jsonb_array_elements(public.stock_balance_at(p_date)->''lots'') l where l->>''item_id'' = p_item::text'$f$;

  insert into inventory_items (item_code, item_name, unit) values ('CHECK-223-A', 'CHECK 223 A ' || gen_random_uuid(), 'ชิ้น') returning id into v_a;
  insert into inventory_items (item_code, item_name, unit) values ('CHECK-223-B', 'CHECK 223 B ' || gen_random_uuid(), 'ชิ้น') returning id into v_b;

  -- 1: each date shows what was there on that date
  perform receive_stock_direct(v_a, 8, 150, current_date - 10, null, v_pay, null);
  perform receive_stock_direct(v_a, 2, 170, current_date, null, v_pay, null);
  if pg_temp.bal(v_a, current_date - 11) <> array[0, 0, 0]::numeric[]
     or pg_temp.bal(v_a, current_date - 5) <> array[1, 8, 1200]::numeric[]
     or pg_temp.bal(v_a, current_date) <> array[2, 10, 1540]::numeric[] then
    raise exception 'FAIL 1: % and %', pg_temp.bal(v_a, current_date - 5), pg_temp.bal(v_a, current_date);
  end if;

  -- 2: an issue today does not change an earlier date; an empty lot is not listed
  insert into stock_issues (issue_no, issue_target, approval_status) values ('CHECK-223', 'project', 'อนุมัติแล้ว') returning id into v_iss;
  insert into stock_issue_items (issue_id, item_id, quantity, unit_cost) values (v_iss, v_a, 8, 50);
  perform _finalize_stock_issue_posting(v_iss);
  if pg_temp.bal(v_a, current_date) <> array[1, 2, 340]::numeric[] or pg_temp.bal(v_a, current_date - 5) <> array[1, 8, 1200]::numeric[] then
    raise exception 'FAIL 2: % and %', pg_temp.bal(v_a, current_date), pg_temp.bal(v_a, current_date - 5);
  end if;

  -- 3: more lots than one PostgREST page
  insert into stock_lots (item_id, lot_type, received_date, qty_received, qty_remaining, unit_cost)
    select v_b, 'adjustment', current_date, 1, 1, 2 from generate_series(1, 1200);
  if pg_temp.bal(v_b, current_date) <> array[1200, 1200, 2400]::numeric[] then raise exception 'FAIL 3: %', pg_temp.bal(v_b, current_date); end if;

  -- 4: a journal that waits for approval is counted apart; a cancelled one not at all
  v_old := stock_balance_at(current_date)->'gl';
  insert into journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
    values ('CHECK-223', current_date, 'MANUAL', 'CHECK 223', 'รอดำเนินการ') returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values (v_jv, v_inv, 50, 0), (v_jv, v_cost, 0, 50);
  v_new := stock_balance_at(current_date)->'gl';
  if (v_new->>'pending')::numeric - (v_old->>'pending')::numeric <> 50 or v_new->'approved' <> v_old->'approved' then
    raise exception 'FAIL 4: % then %', v_old, v_new;
  end if;
  update journal_entries set accounting_status = 'ยกเลิก' where id = v_jv;
  if stock_balance_at(current_date)->'gl' <> v_old then raise exception 'FAIL 4: a cancelled journal is counted'; end if;

  -- 5: the first day
  if (stock_balance_at(current_date)->>'start_date')::date
     is distinct from (select coalesce(min(move_date) filter (where is_opening), min(move_date)) from stock_lot_moves) then
    raise exception 'FAIL 5: start date';
  end if;

  -- 6: who may see what (the role change is rolled back)
  update profiles set role = 'store' where id = v_uid;
  if jsonb_typeof(stock_balance_at(current_date)->'gl') <> 'null' or pg_temp.bal(v_a, current_date) <> array[1, 2, 340]::numeric[] then
    raise exception 'FAIL 6: a store user must see the lots without the account balance';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  begin
    perform stock_balance_at(current_date);
    raise exception 'FAIL 6: a user without a role can read the balance';
  exception when insufficient_privilege then null;
  end;
  if has_function_privilege('anon', 'public.stock_balance_at(date)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.stock_balance_at(date)', 'EXECUTE') then
    raise exception 'FAIL 6: rights on stock_balance_at';
  end if;

  raise exception 'OK: all 223 checks passed';
end $$;
