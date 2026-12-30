-- Checks for migration 225. Run in the SQL Editor after 225. Needs one active admin user and one active payment account.
-- Expected result: ERROR "OK: all 225 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_pay text := (select a.account_code from public.company_payment_accounts c join public.chart_of_accounts a on a.id = c.account_id
                 where c.is_active limit 1);
  v_a uuid;
  v_b uuid;
  v_vendor uuid;
  v_po uuid;
  v_adj uuid;
  v_price numeric;
  v_booked numeric;
  v_msg text;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  if v_pay is null then raise exception 'SKIP: needs an active payment account'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  insert into inventory_items (item_code, item_name, unit) values ('CHECK-225-A', 'CHECK 225 A ' || gen_random_uuid(), 'ชิ้น') returning id into v_a;

  -- 1: the newest received date wins, not the last entry; goods without a price do not count
  perform receive_stock_direct(v_a, 5, 150, current_date - 2, null, v_pay, null);
  perform receive_stock_direct(v_a, 5, 120, current_date - 1, null, v_pay, null);
  perform receive_stock_direct(v_a, 5, 50, current_date - 9, null, v_pay, null);
  perform receive_stock_direct(v_a, 1, 0, current_date - 1, null, v_pay, null);
  select last_unit_cost into v_price from inventory_items where id = v_a;
  if v_price is distinct from 120 then raise exception 'FAIL 1: last price %, expected 120', v_price; end if;

  -- 2: a return is booked at the last price, whatever cost is sent, and is not a purchase itself
  v_adj := adjust_stock_by(v_a, null, 2, 999, 'check 225');
  select sum(l.debit) into v_booked from journal_entry_lines l
    join stock_adjustments s on s.journal_entry_id = l.journal_entry_id where s.id = v_adj;
  if v_booked is distinct from 240 or (select unit_cost from stock_adjustments where id = v_adj) <> 120
     or not exists (select 1 from stock_lots where item_id = v_a and lot_type = 'adjustment' and unit_cost = 120 and value_remaining = 240) then
    raise exception 'FAIL 2: return booked %, expected 240', v_booked;
  end if;

  -- 3: a purchase sets the price; cancelling it brings back the one before it
  insert into vendors (vendor_code, vendor_name) values ('CHECK-225', 'CHECK 225') returning id into v_vendor;
  v_po := (save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_a, 'item_name', 'CHECK 225', 'quantity', 2, 'unit', 'ชิ้น', 'unit_price', 90, 'price', 90)),
    '{"total_amount":180,"grand_total":192.6,"vat_rate":7,"vat_amount":12.6,"net_amount":192.6,"tax_type":"vat_excluded"}')->>'id')::uuid;
  perform confirm_goods_receipt(v_po, (select jsonb_agg(jsonb_build_object('po_item_id', id, 'qty_received', quantity, 'unit_cost', unit_price))
    from purchase_order_items where po_id = v_po));
  if (select last_unit_cost from inventory_items where id = v_a) is distinct from 90 then raise exception 'FAIL 3: the purchase did not set the price'; end if;
  perform cancel_purchase_order(v_po, 'check');
  if (select last_unit_cost from inventory_items where id = v_a) is distinct from 120 then raise exception 'FAIL 3: cancelling did not bring back the price'; end if;

  -- 4: an item that was never bought: no last price, a return uses the cost it was entered with
  v_b := (create_item_with_opening('CHECK-225-B', 'CHECK 225 B ' || gen_random_uuid(), 'ชิ้น', null, 3, 20, 0, null, current_date)->>'item_id')::uuid;
  v_adj := adjust_stock_by(v_b, null, 1, 999, 'check 225');
  if (select last_unit_cost from inventory_items where id = v_b) is not null
     or (select unit_cost from stock_adjustments where id = v_adj) <> 20 then
    raise exception 'FAIL 4: opening item, return at %', (select unit_cost from stock_adjustments where id = v_adj);
  end if;

  -- 5: a user can not type the last price
  begin
    set local role authenticated;
    update inventory_items set last_unit_cost = 1 where id = v_a;
    v_msg := 'accepted';
  exception when insufficient_privilege then v_msg := sqlerrm;
  end;
  reset role;
  if v_msg not like '%ราคาซื้อล่าสุด%' then raise exception 'FAIL 5: %', v_msg; end if;

  -- 6: every item agrees with its receipts
  if exists (
    select 1 from inventory_items i
     where i.last_unit_cost is distinct from (select l.unit_cost from stock_lots l
       where l.item_id = i.id and l.lot_type = 'receipt' and l.unit_cost > 0
       order by l.received_date desc, l.created_at desc, l.id desc limit 1)) then
    raise exception 'FAIL 6: an item does not match its newest receipt';
  end if;

  raise exception 'OK: all 225 checks passed';
end $$;
