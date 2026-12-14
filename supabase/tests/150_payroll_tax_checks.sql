-- Run after 150 in the SQL Editor. Ends with raise exception 'RESULT: ...' so nothing is saved.
do $$
declare
  v_out text := '';
  v_emp uuid;
  v_count int;
  v_row record;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

  insert into employees (emp_code, full_name, department, position, id_card_no, address)
  values ('ZZ150', 'นายทดสอบ ภาษี', 'ทดสอบ', 'ทดสอบ', '1101700000001', '1 ต.ก อ.ข จ.ยะลา 95000') returning id into v_emp;

  insert into payroll_entries (run_code, pay_period_start, pay_period_end, pay_date, emp_id, gross_pay, wht_amount, status)
  values ('ZZ150', '2031-01-01', '2031-01-31', '2031-01-31', v_emp, 30000, 500, 'paid'),
         ('ZZ150', '2031-02-01', '2031-02-28', '2031-02-28', v_emp, 30000, 500, 'cancelled'),
         ('ZZ150', '2030-12-01', '2030-12-31', '2030-12-31', v_emp, 30000, 500, 'paid');

  select count(*) into v_count from payroll_tax_rows(2031) where emp_id = v_emp;
  select * into v_row from payroll_tax_rows(2031) where emp_id = v_emp limit 1;
  v_out := v_out || format(E'\n1 only paid rows of the year: %s', case when v_count = 1 then 'ok' else 'FAIL' end);
  v_out := v_out || format(E'\n2 returns id card, address and amounts: %s', case when v_row.id_card_no = '1101700000001' and v_row.address like '1 %' and v_row.gross_pay = 30000 and v_row.wht_amount = 500 then 'ok' else 'FAIL' end);
  v_out := v_out || format(E'\n3 anon cannot call it: %s', case when not has_function_privilege('anon', 'public.payroll_tax_rows(int)', 'execute') then 'ok' else 'FAIL' end);

  insert into tax_filings (form, year, month) values ('WHT_1', 2031, 1);
  begin
    insert into tax_filings (form, year, month) values ('WHT_1', 2031, 1);
    v_out := v_out || E'\n4 one filing per period: FAIL';
  exception when unique_violation then
    v_out := v_out || E'\n4 one filing per period: ok';
  end;
  v_out := v_out || format(E'\n5 tax_filings has RLS and no anon read: %s', case when (select relrowsecurity from pg_class where oid = 'public.tax_filings'::regclass) and not has_table_privilege('anon', 'public.tax_filings', 'select') then 'ok' else 'FAIL' end);

  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  begin
    perform * from payroll_tax_rows(2031);
    v_out := v_out || E'\n6 a user without a role is refused: FAIL';
  exception when insufficient_privilege then
    v_out := v_out || E'\n6 a user without a role is refused: ok';
  end;

  -- information only: paid payroll whose employee was deleted blocks that year's ภ.ง.ด.1ก
  select count(*) into v_count from payroll_entries where status = 'paid' and emp_id is null and run_code <> 'ZZ150';
  v_out := v_out || format(E'\n7 paid payroll rows with no employee (info): %s', v_count);

  raise exception 'RESULT:%', v_out;
end $$;
