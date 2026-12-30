-- Checks for migration 248. Run the whole file in the SQL Editor after 248. Needs one active admin user.
-- Expected result: ERROR "OK: all 248 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_name text := 'CHECK 248 ' || gen_random_uuid();
  v_cat uuid;
  v_prefix text;
  v_first int;
  v_vendor uuid;
  v_po uuid;
  v_loan uuid;
  v_got text;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  v_cat := _uncategorised_category();
  select coalesce(nullif(btrim(code_prefix), ''), 'NC') into v_prefix from item_categories where id = v_cat;
  v_got := _next_uncategorised_code();
  v_first := substr(v_got, length(v_prefix) + 2)::int;
  if exists (select 1 from inventory_items where item_code = v_got) then raise exception 'FAIL 0: the next code is taken'; end if;

  -- 1: two typed names in one receipt get the category and two codes in a row
  insert into vendors (vendor_code, vendor_name) values ('CHECK-248', 'CHECK 248') returning id into v_vendor;
  v_po := (save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(
      jsonb_build_object('item_id', null, 'item_name', v_name || ' A', 'quantity', 1, 'unit', 'ชิ้น', 'unit_price', 10, 'price', 10),
      jsonb_build_object('item_id', null, 'item_name', v_name || ' B', 'quantity', 1, 'unit', 'ชิ้น', 'unit_price', 10, 'price', 10)),
    '{"total_amount":20,"grand_total":21.4,"vat_rate":7,"vat_amount":1.4,"net_amount":21.4,"tax_type":"vat_excluded"}')->>'id')::uuid;
  perform confirm_goods_receipt(v_po, (select jsonb_agg(jsonb_build_object('po_item_id', id, 'qty_received', 1, 'unit_cost', 10))
                                         from purchase_order_items where po_id = v_po));
  select string_agg(item_code, ' ' order by item_code) into v_got from inventory_items
   where item_name like v_name || '%' and category_id = v_cat and qty_on_hand = 1;
  if v_got is distinct from v_prefix || '-' || lpad(v_first::text, greatest(3, length(v_first::text)), '0') || ' '
                         || v_prefix || '-' || lpad((v_first + 1)::text, greatest(3, length((v_first + 1)::text)), '0') then
    raise exception 'FAIL 1: receipt gave %', v_got;
  end if;

  -- 2: a borrowed item, after a number above 999
  insert into inventory_items (item_code, item_name, unit) values (v_prefix || '-' || (v_first + 5000), v_name || ' C', 'ชิ้น');
  v_loan := save_stock_loan(null, jsonb_build_object('direction', 'in', 'party_type', 'branch', 'loan_date', current_date::text),
    jsonb_build_array(jsonb_build_object('item_id', '', 'item_name', v_name || ' D', 'unit', 'ชิ้น', 'quantity', 1, 'unit_cost', 5)));
  select i.item_code || ' ' || (i.category_id = v_cat) into v_got
    from inventory_items i join stock_loan_items l on l.item_id = i.id where l.loan_id = v_loan;
  if v_got is distinct from v_prefix || '-' || (v_first + 5001) || ' true' then raise exception 'FAIL 2: loan gave %', v_got; end if;

  -- 3: the helpers cannot be called from the app
  if has_function_privilege('authenticated', 'public._next_uncategorised_code()', 'execute')
     or has_function_privilege('anon', 'public._uncategorised_category()', 'execute') then
    raise exception 'FAIL 3: a helper is open to the app';
  end if;

  raise exception 'OK: all 248 checks passed';
end $$;
