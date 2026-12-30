-- Checks for migration 220. Run in the SQL Editor after 220. Needs one active admin user.
-- Expected result: ERROR "OK: all 220 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_cash uuid := (select id from public.chart_of_accounts where account_code = '1110-01');
  v_ap uuid := (select id from public.chart_of_accounts where account_code = '2110-01');
  v_jv uuid;
  v_jv2 uuid;
  v_jv3 uuid;
  v_exp uuid;
  v_exp2 uuid;
  v_pay uuid;
  v_paid uuid;
  v_ret uuid;
  v_boq uuid;
  v_qt uuid;
  v_dep uuid;
  v_sql text;
  v_msg text;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- made as the owner, like an RPC: an approved journal and a paid payment preparation
  insert into journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
    values ('CHECK-220-A', current_date, 'MANUAL', 'CHECK 220', 'รอดำเนินการ') returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values (v_jv, v_cash, 10, 0), (v_jv, v_ap, 0, 10);
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv;
  insert into payment_preparations (pay_no, status) values ('CHECK-220-PAID', 'โอนจ่ายแล้ว') returning id into v_paid;
  insert into payment_preparation_items (payment_preparation_id, description) values (v_paid, 'CHECK 220');
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, base_amount, vat_amount, wht_amount, status)
    values ('INPUT_VAT', 1, 2099, '2099-01-10', 'CHECK-220-VAT', 100, 7, 0, 'รอยื่นภาษี');

  set local role authenticated;
  v_exp := (create_expense('{"tax_type":"vat_excluded","vat_rate":7,"description":"CHECK 220"}',
    '[{"item_name":"CHECK 220","quantity":1,"unit_price":100}]')).id;

  -- 1. what the pages do still works
  insert into journal_entries (entry_no, entry_date, reference_type, description, accounting_status, source_module)
    values ('CHECK-220-B', current_date, 'MANUAL', 'CHECK 220', 'รอดำเนินการ', 'manual') returning id into v_jv2;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values (v_jv2, v_cash, 10, 0), (v_jv2, v_ap, 0, 10);
  update journal_entries set accounting_status = 'อนุมัติแล้ว', approved_at = now() where id = v_jv2;
  update expenses set pay_reminder = 'transfer', payee_bank_name = 'CHECK', is_asset = true where id = v_exp;
  insert into payment_preparations (pay_no, status) values ('CHECK-220-NEW', 'รอดำเนินการ') returning id into v_pay;
  insert into payment_preparation_items (payment_preparation_id, description) values (v_pay, 'CHECK 220');
  delete from payment_preparations where id = v_pay;
  if exists (select 1 from payment_preparations where id = v_pay) then raise exception 'FAIL 1: a pending preparation was not deleted'; end if;
  insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no, base_amount, vat_amount, wht_amount, status)
    values ('WHT_3', 1, 2099, '2099-01-10', 'CHECK-220', 100, 0, 3, 'รอยื่นภาษี');
  update tax_records set status = 'ยกเลิก' where document_no = 'CHECK-220';
  insert into journal_entries (entry_no, entry_date, reference_type, description, accounting_status, source_module)
    values ('CHECK-220-P', current_date, 'MANUAL', 'CHECK 220', 'รอดำเนินการ', 'manual') returning id into v_jv3;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values (v_jv3, v_cash, 10, 0), (v_jv3, v_ap, 0, 10);

  -- 2. direct changes to closed data are refused
  foreach v_sql in array array[
    format('insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values (%L, %L, 5, 0)', v_jv, v_cash),
    format('update journal_entries set entry_date = entry_date - 40 where id = %L', v_jv),
    $q$insert into journal_entries (entry_no, entry_date, reference_type, description, accounting_status) values ('CHECK-220-C', current_date, 'MANUAL', 'x', 'อนุมัติแล้ว')$q$,
    format('update expenses set total_amount = 1 where id = %L', v_exp),
    $q$insert into expenses (expense_no, description) values ('CHECK-220', 'x')$q$,
    format('update expense_items set unit_price = 1 where expense_id = %L', v_exp),
    format('delete from expense_items where expense_id = %L', v_exp),
    format('update payment_preparations set status = %L where id = %L', 'รอดำเนินการ', v_paid),
    format('delete from payment_preparations where id = %L', v_paid),
    format('delete from payment_preparation_items where payment_preparation_id = %L', v_paid),
    $q$insert into payment_preparations (pay_no, status) values ('CHECK-220-D', 'โอนจ่ายแล้ว')$q$,
    $q$insert into tax_records (tax_type, tax_month, tax_year, document_date, document_no) values ('INPUT_VAT', 1, 2099, '2099-01-10', 'CHECK-220-V')$q$,
    $q$update tax_records set vat_amount = 1 where document_no = 'CHECK-220-VAT'$q$,
    $q$delete from tax_records where document_no = 'CHECK-220-VAT'$q$,
    format('update journal_entry_lines set journal_entry_id = %L where journal_entry_id = %L', v_jv, v_jv3)
  ] loop
    v_msg := '';
    begin execute v_sql; exception when others then v_msg := sqlerrm; end;
    if v_msg not like '%โดยตรงไม่ได้%' and v_msg not like 'JV ที่อนุมัติแล้ว%' then
      raise exception 'FAIL 2: not refused (%): %', v_msg, v_sql;
    end if;
  end loop;

  -- 3. instalments are replaced as a whole; a bad row keeps the old ones
  perform replace_expense_schedule(v_exp, '[{"due_date":"2099-01-01","amount":60},{"due_date":"2099-02-01","amount":47,"note":"x"}]');
  begin
    perform replace_expense_schedule(v_exp, '[{"due_date":"2099-03-01","amount":1},{"due_date":null,"amount":2}]');
    raise exception 'FAIL 3: a row without a date was saved';
  exception when not_null_violation then null; end;
  if (select string_agg(seq || ':' || amount::numeric(12,0), ',' order by seq) from expense_payment_schedules where expense_id = v_exp) is distinct from '1:60,2:47' then
    raise exception 'FAIL 3: the instalments are wrong';
  end if;
  insert into retention_guarantees (retention_no, contractor_name, trade_type, contract_amount, retention_amount, release_date)
    values ('CHECK-220', 'CHECK 220', 'general', 1000, 50, '2099-01-01') returning id into v_ret;
  perform replace_retention_payments(v_ret, '[{"kind":"work","pay_date":"2099-01-01","amount":10}]');
  perform replace_retention_payments(v_ret, '[{"kind":"work","pay_date":"2099-01-02","amount":20}]');
  if (select string_agg(amount::int::text, ',') from retention_payments where retention_id = v_ret) is distinct from '20' then
    raise exception 'FAIL 3: the retention payments are wrong';
  end if;

  -- 4. a BOQ is converted once; again after its quotation is cancelled. The creator is the signed-in user
  insert into boqs (boq_no, title) values ('CHECK-220', 'CHECK 220') returning id into v_boq;
  v_qt := (convert_boq_to_quotation(v_boq,
    jsonb_build_object('quotation_no', 'CHECK-220-1', 'customer_name', 'CHECK 220', 'type', 'project', 'created_by', gen_random_uuid()),
    '[{"item_name":"a","quantity":1}]')->>'id')::uuid;
  if (select created_by from quotations where id = v_qt) is distinct from v_uid then raise exception 'FAIL 4: the creator came from the page'; end if;
  v_msg := '';
  begin
    perform convert_boq_to_quotation(v_boq, '{"quotation_no":"CHECK-220-2","customer_name":"CHECK 220","type":"project"}', '[{"item_name":"a","quantity":1}]');
  exception when others then v_msg := sqlerrm; end;
  if v_msg not like '%อยู่แล้ว%' then raise exception 'FAIL 4: converted twice (%)', v_msg; end if;
  reset role;
  update quotations set status = 'cancelled' where id = v_qt;
  set local role authenticated;
  perform convert_boq_to_quotation(v_boq, '{"quotation_no":"CHECK-220-3","customer_name":"CHECK 220","type":"project"}', '[{"item_name":"a","quantity":1}]');

  -- 5. an expense whose asset was depreciated: cancel the depreciation first
  v_exp2 := (create_expense('{"tax_type":"vat_exempt","description":"CHECK 220 asset"}',
    '[{"item_name":"CHECK 220","quantity":1,"unit_price":100}]')).id;
  reset role;
  insert into company_assets (asset_code, asset_name, category, purchase_date, start_use_date, purchase_cost, status, source_expense_id)
    values ('CHECK-220', 'CHECK 220', 'CHECK', '2098-01-01', '2098-01-01', 100, 'in_use', v_exp2);
  insert into asset_depreciation_postings (posting_no, period_start, period_end, total_depreciation, asset_count, status)
    values ('CHECK-220', '2098-01-01', '2098-01-31', 1, 1, 'posted') returning id into v_dep;
  v_msg := '';
  begin perform cancel_expense(v_exp2, 'check'); exception when others then v_msg := sqlerrm; end;
  if v_msg not like '%ลงค่าเสื่อมราคาแล้ว%' then raise exception 'FAIL 5: cancelled with posted depreciation (%)', v_msg; end if;
  update asset_depreciation_postings set status = 'cancelled' where id = v_dep;
  perform cancel_expense(v_exp2, 'check');
  if (select status from company_assets where asset_code = 'CHECK-220') <> 'disposed' then raise exception 'FAIL 5: the asset is still in use'; end if;

  if has_function_privilege('anon', 'public.replace_expense_schedule(uuid, jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.replace_retention_payments(uuid, jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.convert_boq_to_quotation(uuid, jsonb, jsonb)', 'EXECUTE') then
    raise exception 'FAIL 6: a new function is open to anon';
  end if;
  raise exception 'OK: all 220 checks passed';
end $$;
