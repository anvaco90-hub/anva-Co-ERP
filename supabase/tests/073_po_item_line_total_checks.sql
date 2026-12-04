-- Checks for migration 073 (po_item_line_total trigger).
-- Run the whole file in the Supabase SQL editor after 073.
-- One DO block that always ends by raising, so every test row is rolled back.
-- Success = the error message "OK: all 073 checks passed (test data rolled back)".
-- Failure = any other message, naming the check.
do $$
declare
  v_po uuid;
  v_item uuid;
  v_total numeric;
  v_stale int;
begin
  select id into v_po from purchase_orders order by created_at desc limit 1;
  if v_po is null then raise exception 'setup: no purchase_orders row to hang a test item on'; end if;

  -- check1: insert without total_amount gets quantity x unit_price
  insert into purchase_order_items (po_id, item_name, quantity, unit, unit_price)
  values (v_po, 'TEST-073', 3, 'ชุด', 100) returning id, total_amount into v_item, v_total;
  if v_total <> 300 then raise exception 'check1: insert total %', v_total; end if;

  -- check2: changing quantity recomputes the line total
  update purchase_order_items set quantity = 2 where id = v_item;
  select total_amount into v_total from purchase_order_items where id = v_item;
  if v_total <> 200 then raise exception 'check2: qty update total %', v_total; end if;

  -- check3: changing unit_price recomputes it, rounded to 2 decimals
  update purchase_order_items set unit_price = 33.33, quantity = 3 where id = v_item;
  select total_amount into v_total from purchase_order_items where id = v_item;
  if v_total <> 99.99 then raise exception 'check3: price update total %', v_total; end if;

  -- check4: a caller-supplied total_amount cannot desync the line
  update purchase_order_items set quantity = 1, total_amount = 9999 where id = v_item;
  select total_amount into v_total from purchase_order_items where id = v_item;
  if v_total <> 33.33 then raise exception 'check4: explicit total_amount survived, total %', v_total; end if;

  -- check5: after the backfill no row disagrees
  select count(*) into v_stale from purchase_order_items
  where total_amount is distinct from round(coalesce(quantity, 0) * coalesce(unit_price, 0), 2);
  if v_stale <> 0 then raise exception 'check5: % rows still stale', v_stale; end if;

  raise exception 'OK: all 073 checks passed (test data rolled back)';
end $$;
