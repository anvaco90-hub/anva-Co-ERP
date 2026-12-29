-- Checks for migration 238. Run the whole file in the SQL Editor after 238. Needs one active admin user.
-- Expected result: ERROR "OK: all 238 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_emp uuid;
  v_qt uuid;
  v_first uuid;
  v_jv uuid;
  v_acc uuid := (select id from public.chart_of_accounts where account_code = '1110-01');
  v_msg text;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- 1. one attendance row per employee and day; another day is fine
  insert into employees (emp_code, full_name, department, position) values ('CHECK-238', 'CHECK 238', 'CHECK', 'CHECK') returning id into v_emp;
  insert into attendance_records (emp_id, emp_name, work_date) values (v_emp, 'CHECK 238', '1990-01-01'), (v_emp, 'CHECK 238', '1990-01-02');
  v_msg := '';
  begin
    insert into attendance_records (emp_id, emp_name, work_date) values (v_emp, 'CHECK 238', '1990-01-01');
  exception when unique_violation then v_msg := 'refused'; end;
  if v_msg <> 'refused' then raise exception 'FAIL 1: a second row for the same day was accepted'; end if;

  -- 2. the plan and its rows are replaced together, as the signed-in user
  insert into quotations (quotation_no, customer_name, status) values ('CHECK-238', 'CHECK 238', 'draft') returning id into v_qt;
  set local role authenticated;
  perform replace_quotation_installments(v_qt, 'installments', 'bl',
    '[{"seq":1,"label":"a","amount_type":"percent","amount_value":30},{"seq":2,"label":"b","amount_type":"percent","amount_value":70}]');
  if (select string_agg(seq || label || amount_value::int, ',' order by seq) from quotation_installments where quotation_id = v_qt) is distinct from '1a30,2b70'
     or (select payment_plan || vat_point from quotations where id = v_qt) is distinct from 'installmentsbl' then
    raise exception 'FAIL 2: the plan was not saved';
  end if;
  v_msg := '';
  begin
    perform replace_quotation_installments(v_qt, 'installments', 'bl', '[{"seq":1,"label":"x","amount_type":"wrong","amount_value":100}]');
  exception when check_violation then v_msg := 'refused'; end;
  if v_msg <> 'refused' or (select count(*) from quotation_installments where quotation_id = v_qt) <> 2 then
    raise exception 'FAIL 2: a failed save lost the old rows';
  end if;
  reset role;

  -- 3. a billed instalment keeps its row (a draft billing note posts no journal and counts as billed, as on the page)
  select id into v_first from quotation_installments where quotation_id = v_qt and seq = 1;
  insert into sales_invoices (invoice_no, quotation_id, installment_seq, installment_id, customer_name, status, total_amount)
    values ('CHECK-238', v_qt, 1, v_first, 'CHECK 238', 'ฉบับร่าง', 30);
  set local role authenticated;
  perform replace_quotation_installments(v_qt, 'installments', 'bl',
    '[{"seq":1,"label":"changed","amount_type":"percent","amount_value":30},{"seq":2,"label":"c","amount_type":"percent","amount_value":70}]');
  if (select label from quotation_installments where id = v_first) is distinct from 'a'
     or (select label from quotation_installments where quotation_id = v_qt and seq = 2) is distinct from 'c' then
    raise exception 'FAIL 3: billed row changed, or the open row did not';
  end if;
  v_msg := '';
  begin perform replace_quotation_installments(v_qt, 'single', 'bl', '[]'); exception when raise_exception then v_msg := sqlerrm; end;
  if v_msg not like '%มีใบวางบิลแล้ว%' then raise exception 'FAIL 3: a billed plan became a single payment (%)', v_msg; end if;

  -- 4. a pending journal can still be approved; a cancelled one cannot
  insert into journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
    values ('CHECK-238-1', '1990-01-01', 'MANUAL', 'CHECK 238', 'รอดำเนินการ') returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values (v_jv, v_acc, 5, 0), (v_jv, v_acc, 0, 5);
  update journal_entries set accounting_status = 'ยกเลิก' where id = v_jv;
  v_msg := '';
  begin update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv; exception when raise_exception then v_msg := sqlerrm; end;
  if v_msg not like '%ยกเลิกแล้วอนุมัติ%' then raise exception 'FAIL 4: a cancelled journal was approved (%)', v_msg; end if;
  insert into journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
    values ('CHECK-238-2', '1990-01-01', 'MANUAL', 'CHECK 238', 'รอดำเนินการ') returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit) values (v_jv, v_acc, 5, 0), (v_jv, v_acc, 0, 5);
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv;
  reset role;

  -- 5. rights
  if has_function_privilege('anon', 'public.replace_quotation_installments(uuid, text, text, jsonb)', 'EXECUTE') then raise exception 'FAIL 5: open to anon'; end if;
  update profiles set is_active = false where id = v_uid; -- every active role may write quotations
  v_msg := '';
  set local role authenticated;
  begin perform replace_quotation_installments(v_qt, 'installments', 'bl', '[]'); exception when insufficient_privilege then v_msg := 'refused'; end;
  reset role;
  if v_msg <> 'refused' then raise exception 'FAIL 5: an inactive user can change a plan'; end if;

  raise exception 'OK: all 238 checks passed';
end $$;
