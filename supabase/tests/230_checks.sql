-- Checks for migration 230. Run in the SQL Editor after 230. Needs one active admin user, one active bank payment account and account 5110-01.
-- Expected result: ERROR "OK: all 230 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_bank uuid := (select id from public.company_payment_accounts where kind = 'bank' and is_active and account_id is not null limit 1);
  v_key constant text := 'payment-slips/2031-01/check-230.png';
  v_exp uuid;
  v_ref text;
  r record;
begin
  if v_uid is null or v_bank is null then raise exception 'SKIP: needs an active admin user and a bank payment account'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- 1: a slip without a reference; 2: a slip with one
  foreach v_ref in array array['', 'REF-230'] loop
    v_exp := (public.create_expense(
      jsonb_build_object('expense_date', current_date, 'due_date', current_date, 'tax_type', 'vat_exempt', 'vat_rate', 7,
        'wht_rate', 0, 'description', 'CHECK 230', 'expense_kind', 'general'),
      '[{"item_name":"CHECK 230","quantity":1,"unit_price":100,"discount_percent":0,"account_code":"5110-01"}]'::jsonb)).id;
    perform public.pay_expense(v_exp, 100, current_date, 'employee_advance', null, null, null, '[]'::jsonb, 'CHECK 230');
    perform public.reimburse_expense_advance(v_exp, v_bank, current_date, v_ref, v_key, 'check-230.png');

    select * into r from payment_transactions where document_id = v_exp and payment_stage = 'advance_reimburse';
    if r.slip_reference_no is distinct from nullif(v_ref, '') or r.slip_keys is distinct from jsonb_build_array(v_key) then
      raise exception 'FAIL with reference "%": % / %', v_ref, r.slip_reference_no, r.slip_keys;
    end if;
  end loop;

  raise exception 'OK: all 230 checks passed';
end $$;
