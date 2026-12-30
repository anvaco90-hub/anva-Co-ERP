-- Checks for migration 219. Run in the SQL Editor after 219. Needs one active admin user.
-- Expected result: ERROR "OK: all 219 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_adv uuid := (select account_id from public.accounting_account_roles where role_key = 'advance_deposit');
  v_ap uuid := (select id from public.chart_of_accounts where account_code = '2110-01');
  v_adv0 numeric;
  v_ap0 numeric;
  v_vendor uuid;
  v_item uuid;
  v_po uuid;
  v_jv uuid;
  v_pay uuid;
  v_open uuid;
  v_exp uuid;
  v_ok boolean;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- 1. numbers over 9999
  insert into journal_no_sequences (prefix, ym, last_no) values ('ZZ', '209901', 9999);
  insert into doc_sequences_monthly (prefix, ym, last_no) values ('ZZ', '209901', 9999);
  if generate_journal_entry_no('2099-01-15', 'ZZ') <> 'ZZ20990110000' or generate_journal_entry_no('2099-01-15', 'ZZ') <> 'ZZ20990110001'
     or next_monthly_doc_no('ZZ', '2099-01-15') <> 'ZZ20990110000' or generate_journal_entry_no('2099-02-15', 'ZZ') <> 'ZZ2099020001' then
    raise exception 'FAIL 1: number over 9999 is cut';
  end if;

  -- 2. deposit 300, receive 1,000, cancel the deposit, then the PO
  select coalesce(sum(debit - credit) filter (where account_id = v_adv), 0), coalesce(sum(debit - credit) filter (where account_id = v_ap), 0)
    into v_adv0, v_ap0 from journal_entry_lines;
  insert into vendors (vendor_code, vendor_name) values ('CHECK-219', 'CHECK 219') returning id into v_vendor;
  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
    values ('CHECK-219', 'CHECK 219 ' || gen_random_uuid(), 'ชิ้น', 0, 0) returning id into v_item;
  v_po := (save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_item, 'item_name', 'CHECK 219', 'quantity', 10, 'unit', 'ชิ้น', 'unit_price', 100, 'price', 100)),
    '{"total_amount":1000,"grand_total":1000,"vat_rate":0,"vat_amount":0,"net_amount":1000,"tax_type":"none"}')->>'id')::uuid;
  insert into journal_entries (entry_no, entry_date, reference_type, reference_id, description, accounting_status)
    values ('ZZ-CHECK-219', current_date, 'PAY', v_po, 'CHECK 219 deposit', 'รอดำเนินการ') returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values
    (v_jv, v_adv, 300, 0), (v_jv, (select id from chart_of_accounts where account_code = '1110-01'), 0, 300);
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv;
  insert into payment_transactions (transaction_no, document_type, document_id, document_no, payment_stage, payment_channel, payment_date, amount_paid, journal_entry_id, is_pre_receipt_deposit)
    values ('ZZ-CHECK-219', 'PO', v_po, 'CHECK-219', 'deposit', '1110-01', current_date, 300, v_jv, true) returning id into v_pay;
  update purchase_orders set deposit_paid_amount = 300, remaining_amount = 700 where id = v_po;
  perform confirm_goods_receipt(v_po, (select jsonb_agg(jsonb_build_object('po_item_id', id, 'qty_received', 10, 'unit_cost', 100)) from purchase_order_items where po_id = v_po));
  perform cancel_po_payment(v_pay, 'check');
  if (select coalesce(sum(debit - credit), 0) from journal_entry_lines where account_id = v_adv) <> v_adv0 then
    raise exception 'FAIL 2: the advance account is not back to its start';
  end if;
  if (select coalesce(sum(debit - credit), 0) from journal_entry_lines where account_id = v_ap) <> v_ap0 - 1000 then
    raise exception 'FAIL 2: the payable is not 1,000';
  end if;
  perform cancel_purchase_order(v_po, 'check');
  if (select coalesce(sum(debit - credit), 0) from journal_entry_lines where account_id = v_adv) <> v_adv0
     or (select coalesce(sum(debit - credit), 0) from journal_entry_lines where account_id = v_ap) <> v_ap0 then
    raise exception 'FAIL 3: cancelling the PO left a balance';
  end if;

  -- 4. opening payable: cancel once, not twice
  v_open := (create_ap_opening(null, 'CHECK 219', 'CHECK-219', current_date, current_date, 500)->>'ap_id')::uuid;
  perform cancel_ap_opening(v_open, 'check');
  if (select coalesce(sum(debit - credit), 0) from journal_entry_lines where account_id = v_ap) <> v_ap0
     or (select status from accounts_payable where id = v_open) <> 'cancelled' then
    raise exception 'FAIL 4: the opening payable was not reversed';
  end if;
  v_ok := false;
  begin perform cancel_ap_opening(v_open, 'check'); exception when others then v_ok := sqlerrm like '%ถูกยกเลิกแล้ว%'; end;
  if not v_ok then raise exception 'FAIL 4: cancelled twice'; end if;

  -- 5. VAT of a locked month (2099-01 is free of locks and documents)
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, base_amount, vat_amount, wht_amount, status)
    values ('INPUT_VAT', 1, 2099, '2099-01-10', 'CHECK-219', 100, 7, 0, 'รอยื่นภาษี') returning id into v_exp;
  insert into accounting_period_locks (start_date, end_date, reason) values ('2099-01-01', '2099-01-31', 'check');
  v_ok := false;
  begin update tax_records set status = 'ยกเลิก' where id = v_exp; exception when others then v_ok := sqlerrm like '%ล็อกงวดแล้ว%'; end;
  if not v_ok then raise exception 'FAIL 5: VAT of a locked month was cancelled'; end if;
  update accounting_period_locks set cleared_at = now() where start_date = '2099-01-01';
  update tax_records set status = 'ยกเลิก' where id = v_exp;

  if has_function_privilege('authenticated', 'public._po_advance_rebalance(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.cancel_ap_opening(uuid, text)', 'EXECUTE') then
    raise exception 'FAIL 6: an internal function is open';
  end if;
  raise exception 'OK: all 219 checks passed';
end $$;
