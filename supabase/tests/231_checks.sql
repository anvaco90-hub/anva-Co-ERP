-- Checks for migration 231. Run the whole file in the SQL Editor after 231. Needs one active admin user, one active bank
-- payment account and accounts 1110-02, 1170-01, 2110-01, 2120-02, 5110-01.
-- Expected result: ERROR "OK: all 231 checks passed". Any other message is what failed. Always rolls back.
create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

-- balance per account of everything that is not cancelled
create or replace function pg_temp.gl() returns jsonb language sql as $$
  select coalesce(jsonb_object_agg(account_id, s), '{}') from (
    select l.account_id, sum(l.debit - l.credit) as s
      from public.journal_entry_lines l join public.journal_entries j on j.id = l.journal_entry_id
     where j.accounting_status <> 'ยกเลิก' group by 1 having sum(l.debit - l.credit) <> 0) t
$$;

create or replace function pg_temp.new_exp() returns uuid language sql as $$
  select (public.create_expense(
    jsonb_build_object('expense_date', current_date, 'due_date', current_date, 'tax_type', 'vat_exempt', 'vat_rate', 7,
      'wht_rate', 0, 'description', 'CHECK 231', 'expense_kind', 'general'),
    '[{"item_name":"CHECK 231","quantity":1,"unit_price":100,"discount_percent":0,"account_code":"5110-01"}]'::jsonb)).id
$$;

-- a preparation of 100 for each expense
create or replace function pg_temp.new_pay(p_no text, p_exps uuid[], p_status text) returns uuid language plpgsql as $$
declare v_id uuid;
begin
  insert into public.payment_preparations (pay_no, status, total_gross, net_amount)
    values (p_no, p_status, 100 * cardinality(p_exps), 100 * cardinality(p_exps)) returning id into v_id;
  insert into public.payment_preparation_items (payment_preparation_id, seq, expense_id, description, gross_amount, net_amount)
    select v_id, n, e, 'CHECK 231', 100, 100 from unnest(p_exps) with ordinality t(e, n);
  return v_id;
end $$;

create or replace function pg_temp.ids(p_plan jsonb) returns uuid[] language sql as $$
  select coalesce(array_agg((v->>'id')::uuid), '{}') from jsonb_array_elements(p_plan->'rows') v
$$;

create or replace function pg_temp.types(p_plan jsonb) returns text language sql as $$
  select coalesce(string_agg(v->>'type', ',' order by n), '') from jsonb_array_elements(p_plan->'rows') with ordinality t(v, n)
$$;

do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_buyer uuid := (select id from public.profiles where role = 'purchasing' and is_active limit 1);
  v_bank uuid := (select id from public.company_payment_accounts where kind = 'bank' and is_active and account_id is not null limit 1);
  v_admin_claims text;
  v_gl0 jsonb;
  v_vendor uuid;
  v_item uuid;
  v_name text := 'CHECK 231 ' || gen_random_uuid();
  v_pr uuid;
  v_po uuid;
  v_pv uuid;
  v_a uuid;
  v_b uuid;
  v_pay uuid;
  v_jv uuid;
  v_tax uuid;
  v_plan jsonb;
  v_msg text;
begin
  if v_uid is null or v_bank is null then raise exception 'SKIP: needs an active admin user and a bank payment account'; end if;
  v_admin_claims := json_build_object('sub', v_uid, 'role', 'authenticated')::text;
  perform set_config('request.jwt.claims', v_admin_claims, true);

  -- 1. PR -> PO, received and partly paid
  v_gl0 := pg_temp.gl();
  insert into vendors (vendor_code, vendor_name) values ('CHECK-231', 'CHECK 231') returning id into v_vendor;
  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
    values ('CHECK-231', v_name, 'ชิ้น', 0, 0) returning id into v_item;
  insert into purchase_requisitions (pr_no) values ('CHECK-231') returning id into v_pr;
  -- same name on both: before 232 an order made from a requisition loses item_id and the receipt goes by name
  v_po := (save_purchase_order(null, v_pr, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_item, 'item_name', v_name, 'quantity', 10, 'unit', 'ชิ้น', 'unit_price', 100, 'price', 100)),
    '{"total_amount":1000,"grand_total":1000,"vat_rate":0,"vat_amount":0,"net_amount":1000,"tax_type":"none"}')->>'id')::uuid;
  perform pay_po_ap('PO', v_po, 300, current_date, 0, '{"cash_bank_account_code":"1110-02","ap_trade_code":"2110-01",
    "advance_deposit_code":"1170-01","wht_account_code":"2120-02","payment_channel":"1110-02","method_label":"โอนเงิน",
    "company_bank_code":"1110-02","total_payable":1000,"payment_stage":"deposit","is_pre_receipt_deposit":true}'::jsonb);
  select id into v_pv from payment_transactions where document_id = v_po;
  perform confirm_goods_receipt(v_po, (select jsonb_agg(jsonb_build_object('po_item_id', id, 'qty_received', 10, 'unit_cost', 100)) from purchase_order_items where po_id = v_po));
  if (select qty_on_hand from inventory_items where id = v_item) <> 10 then raise exception 'SETUP 1: the receipt did not reach the test item'; end if;

  v_plan := cancel_plan('PR', array[v_pr]);
  if pg_temp.types(v_plan) <> 'PO,PV' or v_plan->>'refusal' is not null then raise exception 'FAIL 1: plan %', v_plan; end if;
  if (select status from purchase_orders where id = v_po) = 'cancelled' or (select status from payment_transactions where id = v_pv) = 'cancelled'
     or (select qty_on_hand from inventory_items where id = v_item) <> 10 then
    raise exception 'FAIL 1: the trial left something changed';
  end if;

  -- a document that was not ticked stops everything
  v_msg := pg_temp.err(format('select public.cancel_with_blockers(%L, %L, %L, %L)', 'PR', array[v_pr], 'check', array[v_po]));
  if v_msg not like '%ยังไม่ได้เลือก%' or (select status from purchase_requisitions where id = v_pr) = 'cancelled' then
    raise exception 'FAIL 1: missing tick gave [%]', v_msg;
  end if;

  -- a buyer may cancel the order but not its payment: told in the plan, refused in the run
  if v_buyer is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
    if cancel_plan('PO', array[v_po])->>'refusal' is null then raise exception 'FAIL 1: the plan of a buyer has no refusal'; end if;
    v_msg := pg_temp.err(format('select public.cancel_with_blockers(%L, %L, %L, %L)', 'PO', array[v_po], 'check', array[v_pv]));
    if v_msg not like '%ไม่มีสิทธิ์%' or (select status from purchase_orders where id = v_po) = 'cancelled' then
      raise exception 'FAIL 1: a buyer got [%]', v_msg;
    end if;
    perform set_config('request.jwt.claims', v_admin_claims, true);
  end if;

  perform cancel_with_blockers('PR', array[v_pr], 'check', pg_temp.ids(v_plan));
  if (select status from purchase_requisitions where id = v_pr) <> 'cancelled' or (select status from purchase_orders where id = v_po) <> 'cancelled'
     or (select status from payment_transactions where id = v_pv) <> 'cancelled' then
    raise exception 'FAIL 1: not everything was cancelled';
  end if;
  if (select qty_on_hand from inventory_items where id = v_item) <> 0 then raise exception 'FAIL 1: stock is not back to 0'; end if;
  if pg_temp.gl() <> v_gl0 then raise exception 'FAIL 1: the books are not back to the start'; end if;

  -- 2. two bills in one paid preparation: cancelling one sends the other back to unpaid
  v_a := pg_temp.new_exp();
  v_b := pg_temp.new_exp();
  v_pay := pg_temp.new_pay('CHECK-231-A', array[v_a, v_b], 'อนุมัติแล้ว');
  perform pay_payment_preparation(v_pay, current_date, v_bank);
  v_plan := cancel_plan('EXP', array[v_a]);
  if pg_temp.types(v_plan) <> 'PAY' or v_plan->>'refusal' is not null
     or v_plan->'rows'->0->>'note' not like '%' || (select expense_no from expenses where id = v_b) || '%' then
    raise exception 'FAIL 2: plan %', v_plan;
  end if;
  perform cancel_with_blockers('EXP', array[v_a], 'check', array[v_pay]);
  if (select status from expenses where id = v_a) <> 'ยกเลิก' or (select status from expenses where id = v_b) = 'ยกเลิก'
     or (select status from payment_preparations where id = v_pay) <> 'ยกเลิก'
     or exists (select 1 from payment_transactions where document_id = v_b and status <> 'cancelled') then
    raise exception 'FAIL 2: wrong documents cancelled';
  end if;

  -- 3. filed WHT blocks everything; after unlocking, one payment is cancelled through its preparation
  v_pay := pg_temp.new_pay('CHECK-231-B', array[v_b], 'อนุมัติแล้ว');
  perform pay_payment_preparation(v_pay, current_date, v_bank);
  select id, journal_entry_id into v_pv, v_jv from payment_transactions where document_id = v_b and status <> 'cancelled';
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, base_amount, vat_amount, wht_amount, status, journal_entry_id)
    values ('WHT_3', extract(month from current_date)::int, extract(year from current_date)::int, current_date, 'CHECK-231', 100, 0, 3, 'รอยื่นภาษี', v_jv)
    returning id into v_tax;
  update tax_records set status = 'ยื่นภาษีแล้ว' where id = v_tax;
  if pg_temp.types(cancel_plan('EXP', array[v_b])) <> 'PAY,WT' or pg_temp.types(cancel_plan('PAY', array[v_pay])) <> 'WT' then
    raise exception 'FAIL 3: the filed WHT is not in the plan';
  end if;
  v_msg := pg_temp.err(format('select public.cancel_with_blockers(%L, %L, %L, %L)', 'EXP', array[v_b], 'check', array[v_pay, v_tax]));
  if v_msg not like '%ยื่นภาษีแล้ว%' or (select status from payment_preparations where id = v_pay) <> 'โอนจ่ายแล้ว' then
    raise exception 'FAIL 3: filed WHT gave [%]', v_msg;
  end if;
  update tax_records set status = 'รอยื่นภาษี' where id = v_tax;
  v_plan := cancel_plan('PAYMENT', array[v_pv]);
  if pg_temp.types(v_plan) <> 'PAY' or v_plan->>'refusal' is not null then raise exception 'FAIL 3: plan of a payment %', v_plan; end if;
  perform cancel_with_blockers('PAYMENT', array[v_pv], 'check', array[v_pay]);
  if (select status from payment_transactions where id = v_pv) <> 'cancelled' or (select status from expenses where id = v_b) = 'ยกเลิก' then
    raise exception 'FAIL 3: the payment is not cancelled, or the expense is';
  end if;

  -- 4. back to unpaid keeps the expense
  v_pay := pg_temp.new_pay('CHECK-231-C', array[v_b], 'อนุมัติแล้ว');
  perform pay_payment_preparation(v_pay, current_date, v_bank);
  perform cancel_with_blockers('EXP', array[v_b], 'check', array[v_pay], 'รอชำระเงิน');
  if (select status from expenses where id = v_b) <> 'รอชำระเงิน' or (select status from payment_preparations where id = v_pay) <> 'ยกเลิก' then
    raise exception 'FAIL 4: status %', (select status from expenses where id = v_b);
  end if;

  -- 5. two expenses at once that share a preparation
  v_a := pg_temp.new_exp();
  v_pay := pg_temp.new_pay('CHECK-231-D', array[v_a, v_b], 'อนุมัติแล้ว');
  perform pay_payment_preparation(v_pay, current_date, v_bank);
  v_plan := cancel_plan('EXP', array[v_a, v_b]);
  if pg_temp.types(v_plan) <> 'PAY' or v_plan->>'refusal' is not null then raise exception 'FAIL 5: plan %', v_plan; end if;
  perform cancel_with_blockers('EXP', array[v_a, v_b], 'check', array[v_pay]);
  if exists (select 1 from expenses where id in (v_a, v_b) and status <> 'ยกเลิก') then raise exception 'FAIL 5: an expense is still live'; end if;
  if pg_temp.gl() <> v_gl0 then raise exception 'FAIL 5: the books are not back to the start'; end if;

  -- 6. an expense made from an order: cancelled without the order; the order is stopped by the waiting preparation
  insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, subtotal, tax_type, vat_rate, vat_amount, status)
    values ('CHECK-231-PO', v_vendor, 1000, 1070, 1000, 'vat_excluded', 7, 70, 'open') returning id into v_po;
  v_a := (create_expense(jsonb_build_object('po_id', v_po, 'tax_type', 'vat_excluded'),
    '[{"item_name":"CHECK 231","quantity":2,"unit_price":500,"account_code":"5110-01"}]')).id;
  if cancel_plan('EXP', array[v_a]) <> '{"rows": [], "refusal": null}' then raise exception 'FAIL 6: plan %', cancel_plan('EXP', array[v_a]); end if;
  v_pay := pg_temp.new_pay('CHECK-231-E', array[v_a], 'รอดำเนินการ');
  v_plan := cancel_plan('PO', array[v_po]);
  if pg_temp.types(v_plan) <> 'PAY' or v_plan->>'refusal' is not null then raise exception 'FAIL 6: plan of the order %', v_plan; end if;
  perform cancel_with_blockers('PO', array[v_po], 'check', array[v_pay]);
  if (select status from purchase_orders where id = v_po) <> 'cancelled' or (select status from expenses where id = v_a) <> 'ยกเลิก' then
    raise exception 'FAIL 6: the order or its expense is still live';
  end if;

  raise exception 'OK: all 231 checks passed%', case when v_buyer is null then ' (no purchasing user: the permission check was skipped)' else '' end;
end $$;
