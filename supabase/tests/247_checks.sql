-- Checks for migration 247. Run the whole file in the SQL Editor after 247. Needs one active admin user.
-- Expected result: ERROR "OK: all 247 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_item uuid;
  v_loan uuid;
  v_msg text := '';
  v_head jsonb := jsonb_build_object('direction', 'in', 'party_type', 'branch', 'loan_date', current_date::text, 'received_date', current_date::text);
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- helpers, gone with the rollback
  execute $f$create function pg_temp.lines(p_item uuid, p_qty int, p_more jsonb) returns jsonb language sql as
    'select jsonb_build_array(jsonb_build_object(''item_id'', p_item, ''quantity'', p_qty, ''unit_cost'', 50) || p_more)'$f$;
  execute $f$create function pg_temp.expect(p_step text, p_loan uuid, p_rate numeric, p_qty numeric) returns void language plpgsql as '
    declare r numeric; q numeric;
    begin
      select li.daily_rate, i.qty_on_hand into r, q from public.stock_loan_items li join public.inventory_items i on i.id = li.item_id where li.loan_id = p_loan;
      if r is distinct from p_rate or q is distinct from p_qty then raise exception ''FAIL %: rate %, on hand %'', p_step, r, q; end if;
    end'$f$;

  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost) values ('CHECK-247', 'CHECK 247', 'ชิ้น', 0, 0) returning id into v_item;

  v_loan := save_stock_loan(null, v_head, pg_temp.lines(v_item, 10, '{"daily_rate": "20.50"}'));
  perform pg_temp.expect('1 saved', v_loan, 20.50, 10);
  perform save_stock_loan(v_loan, v_head, pg_temp.lines(v_item, 10, '{"daily_rate": "30"}'));
  perform pg_temp.expect('2 only the rate changed', v_loan, 30, 10);
  perform save_stock_loan(v_loan, v_head, pg_temp.lines(v_item, 8, '{}'));
  perform pg_temp.expect('3 no key keeps the rate', v_loan, 30, 8);
  begin
    perform save_stock_loan(v_loan, v_head, pg_temp.lines(v_item, 8, '{"daily_rate": "-1"}'));
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg not like 'ค่าเช่าต่อวันติดลบ%' then raise exception 'FAIL 4 negative: %', coalesce(nullif(v_msg, ''), 'not refused'); end if;
  perform save_stock_loan(v_loan, v_head, pg_temp.lines(v_item, 8, '{"daily_rate": ""}'));
  perform pg_temp.expect('5 emptied', v_loan, 0, 8);
  if has_function_privilege('anon', 'public.save_stock_loan(uuid, jsonb, jsonb)', 'execute') then raise exception 'FAIL 6: grants'; end if;

  -- 7. a new item (246) with a rate, on a loan date before today and a due date before that
  v_loan := save_stock_loan(null, v_head || jsonb_build_object('loan_date', (current_date - 30)::text, 'due_date', (current_date - 40)::text),
    '[{"item_id": "", "item_name": "CHECK 247 NEW", "unit": "ชิ้น", "quantity": 3, "unit_cost": 25, "daily_rate": "7.5"}]');
  perform pg_temp.expect('7 new item with a rate', v_loan, 7.5, 3);

  raise exception 'OK: all 247 checks passed';
end $$;
