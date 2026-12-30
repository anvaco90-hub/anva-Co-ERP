-- Checks for migration 250. Run the whole file in the SQL Editor after 250. Needs one active admin user.
-- Expected result: ERROR "OK: all 250 checks passed". Any other message is what failed. Always rolls back.
-- One session cannot save twice at once: check 6 only proves the lock comes before the count. Test two tabs in the app.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_item uuid;
  v_a uuid;
  v_b uuid;
  v_issue uuid;
  v_waiting uuid;
  v_got text;
  v_def text;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  insert into projects (project_code, project_name) values ('CHECK-250-A', 'CHECK 250 A') returning id into v_a;
  insert into projects (project_code, project_name) values ('CHECK-250-B', 'CHECK 250 B') returning id into v_b;
  insert into inventory_items (item_code, item_name, unit) values ('CHECK-250', 'CHECK 250', 'ชิ้น') returning id into v_item;
  -- price 0: no journal, so the checks do not depend on accounts or a closed period
  perform receive_stock_direct(v_item, 10, 0, current_date, null, null, null);
  v_issue := confirm_stock_issue(v_a, jsonb_build_array(jsonb_build_object('item_id', v_item, 'quantity', 4)));
  perform approve_stock_issue(v_issue);
  v_waiting := confirm_stock_issue(v_a, jsonb_build_array(jsonb_build_object('item_id', v_item, 'quantity', 3)));
  if (select qty_on_hand from inventory_items where id = v_item) <> 6 then raise exception 'FAIL 0: test stock is not 6'; end if;

  -- 1: above the limit; the waiting issue of 3 does not count
  begin
    perform adjust_stock_by(v_item, v_a, 5, null, 'check 250');
    v_got := 'saved';
  exception when others then v_got := sqlerrm;
  end;
  if v_got not like 'คืนเกินที่โครงการเบิกไป (คืนได้อีก 4)%' then raise exception 'FAIL 1: return of 5 gave %', v_got; end if;

  -- 2: up to the limit is saved, and the next return sees it
  perform adjust_stock_by(v_item, v_a, 3, null, 'check 250');
  begin
    perform adjust_stock_by(v_item, v_a, 2, null, 'check 250');
    v_got := 'saved';
  exception when others then v_got := sqlerrm;
  end;
  if v_got not like 'คืนเกินที่โครงการเบิกไป (คืนได้อีก 1)%' then raise exception 'FAIL 2: second return gave %', v_got; end if;
  perform adjust_stock_by(v_item, v_a, 1, null, 'check 250');

  -- 3: a project that was issued nothing
  begin
    perform adjust_stock_by(v_item, v_b, 1, null, 'check 250');
    v_got := 'saved';
  exception when others then v_got := sqlerrm;
  end;
  if v_got not like 'คืนเกินที่โครงการเบิกไป (คืนได้อีก 0)%' then raise exception 'FAIL 3: other project gave %', v_got; end if;

  -- 4: not limited: a return without a project, and a write-off with one
  perform adjust_stock_by(v_item, null, 2, null, 'check 250');
  perform adjust_stock_by(v_item, v_b, -1, null, 'check 250');
  if (select qty_on_hand from inventory_items where id = v_item) <> 11 then
    raise exception 'FAIL 4: stock is %, expected 11', (select qty_on_hand from inventory_items where id = v_item);
  end if;

  -- 5: cancelling an issue still works, and is still refused after a return
  begin
    perform cancel_stock_issue(v_issue, 'check 250');
    v_got := 'cancelled';
  exception when others then v_got := sqlerrm;
  end;
  if v_got not like 'ยกเลิกไม่ได้ เพราะมีการคืนของ%' then raise exception 'FAIL 5a: cancel after a return gave %', v_got; end if;
  perform approve_stock_issue(v_waiting);
  perform cancel_stock_issue(v_waiting, 'check 250');
  if (select qty_on_hand from inventory_items where id = v_item) <> 11 then raise exception 'FAIL 5b: cancel did not restore the stock'; end if;

  -- 6: the item row is locked before the count, in both functions
  v_def := pg_get_functiondef('public.adjust_stock_by(uuid, uuid, numeric, numeric, text)'::regprocedure);
  if position('for update' in v_def) = 0 or position('for update' in v_def) > position('from stock_issue_items' in v_def) then
    raise exception 'FAIL 6a: adjust_stock_by counts before it locks';
  end if;
  v_def := pg_get_functiondef('public.cancel_stock_issue(uuid, text)'::regprocedure);
  if position('order by id for update' in v_def) = 0
     or position('order by id for update' in v_def) > position('from stock_adjustments' in v_def) then
    raise exception 'FAIL 6b: cancel_stock_issue checks returns before it locks';
  end if;

  raise exception 'OK: all 250 checks passed';
end $$;
