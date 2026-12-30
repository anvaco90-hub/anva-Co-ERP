-- Run in the SQL Editor AFTER 212. Creates test rows and rolls everything back (ends with an "OK" error on purpose).
begin;

do $do$
declare
  v_uid uuid;
  v_n integer;
  v_ok integer := 0;
  c_date date := date '1990-01-31';
begin
  if to_regprocedure('public.cancel_payroll_run(text, date, text)') is null then
    raise exception 'ยังไม่ได้รัน migration 212 บนฐานข้อมูลนี้ ให้รันไฟล์ใน supabase/migrations ก่อน';
  end if;
  select id into v_uid from public.profiles where role = 'admin' and is_active limit 1;
  if v_uid is null then raise exception 'ไม่พบผู้ใช้ admin สำหรับทดสอบ'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  insert into public.payroll_entries (run_code, pay_period_start, pay_period_end, pay_date, emp_name, base_salary, gross_pay, net_pay, status)
  values ('TEST-212', date '1990-01-01', c_date, c_date, 'T1', 100, 100, 100, 'paid'),
         ('TEST-212', date '1990-01-01', c_date, c_date, 'T2', 100, 100, 100, 'paid');

  begin
    perform public.cancel_payroll_run('TEST-212', c_date, '  ');
    raise exception 'FAIL 1: cancelled without a reason';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
    v_ok := v_ok + 1;
  end;

  insert into public.tax_filings (form, year, month) values ('WHT_1', 1990, 1);
  begin
    perform public.cancel_payroll_run('TEST-212', c_date, 'test');
    raise exception 'FAIL 2: cancelled after the return was filed';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
    v_ok := v_ok + 1;
  end;
  delete from public.tax_filings where form = 'WHT_1' and year = 1990 and month = 1;

  v_n := public.cancel_payroll_run('TEST-212', c_date, 'test');
  if v_n <> 2 then raise exception 'FAIL 3: cancelled % rows, expected 2', v_n; end if;
  v_ok := v_ok + 1;
  if exists (select 1 from public.payroll_entries where run_code = 'TEST-212'
              and (status <> 'cancelled' or cancel_reason <> 'test' or cancelled_by <> v_uid)) then
    raise exception 'FAIL 4: rows not marked';
  end if;
  v_ok := v_ok + 1;

  begin
    perform public.cancel_payroll_run('TEST-212', c_date, 'again');
    raise exception 'FAIL 5: cancelled twice';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
    v_ok := v_ok + 1;
  end;

  if has_function_privilege('anon', 'public.cancel_payroll_run(text, date, text)', 'EXECUTE') then
    raise exception 'FAIL 6: anon can run it';
  end if;
  v_ok := v_ok + 1;

  raise exception 'OK: all % checks passed (test data rolled back)', v_ok;
end $do$;

rollback;
