-- Checks for migration 057 (account roles + company payment accounts).
-- Run the whole file in the Supabase SQL editor after 057. One statement, always ends by raising,
-- so every test change is rolled back. Success = "OK: all 057 checks passed (test data rolled back)".

create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  v_exp uuid;
  v_inact uuid;
  v_ap uuid;
  v_free uuid;
begin
  -- 1. default mapping
  assert acct_role('ap_trade') = (select id from chart_of_accounts where account_code = '2110-01'), 'check1: ap_trade';
  assert acct_role_code('ap_trade') = '2110-01', 'check1: acct_role_code';

  -- 2. missing role row is refused
  delete from accounting_account_roles where role_key = 'employee_advance_payable';
  assert pg_temp.err($q$select acct_role('employee_advance_payable')$q$) like '%ยังไม่ได้ตั้งค่าบัญชี%', 'check2: missing role';

  -- 3. wrong category refused
  select id into v_exp from chart_of_accounts where account_category = 'Expense' and coalesce(is_active, true) limit 1;
  assert v_exp is not null, 'check3: need an Expense account';
  assert pg_temp.err(format($q$update accounting_account_roles set account_id = %L where role_key = 'ap_trade'$q$, v_exp)) like '%ต้องอยู่ในหมวด%', 'check3: category';

  -- 4. inactive account refused
  insert into chart_of_accounts (account_code, account_name_th, account_category, is_active)
    values ('9999-57', 'TEST-057', 'Liability', false) returning id into v_inact;
  assert pg_temp.err(format($q$update accounting_account_roles set account_id = %L where role_key = 'ap_trade'$q$, v_inact)) like '%ถูกปิดใช้งาน%', 'check4: inactive';

  -- 5. deactivating a role account refused
  select account_id into v_ap from accounting_account_roles where role_key = 'ap_trade';
  assert pg_temp.err(format($q$update chart_of_accounts set is_active = false where id = %L$q$, v_ap)) like '%ปิดบัญชี%', 'check5: deactivate role account';

  -- 6. payment accounts seed + protection
  assert (select count(*) from company_payment_accounts c join chart_of_accounts a on a.id = c.account_id
          where (a.account_code in ('1110-01', '1120-01') and c.kind = 'cash')
             or (a.account_code in ('1110-02', '1110-03') and c.kind = 'bank')) = 4, 'check6: seed rows';
  assert pg_temp.err($q$update chart_of_accounts set is_active = false
    where id = (select account_id from company_payment_accounts where is_active limit 1)$q$) like '%ปิดบัญชี%', 'check6: deactivate payment account';

  -- 7. positive control: unbound account can be deactivated
  insert into chart_of_accounts (account_code, account_name_th, account_category)
    values ('9998-57', 'TEST-057 free', 'Expense') returning id into v_free;
  update chart_of_accounts set is_active = false where id = v_free;

  -- 8. recategorising a bound account refused
  assert pg_temp.err(format($q$update chart_of_accounts set account_category = 'Expense' where id = %L$q$, v_ap)) like '%เปลี่ยนหมวด%', 'check8: recategorise';

  -- 9. payment account must be active Asset
  assert pg_temp.err(format($q$insert into company_payment_accounts (account_id, kind, display_name) values (%L, 'bank', 'x')$q$, v_exp)) like '%ต้องอยู่ในหมวด Asset%', 'check9: payment category';
  assert pg_temp.err(format($q$insert into company_payment_accounts (account_id, kind, display_name) values (%L, 'bank', 'x')$q$, v_inact)) <> '', 'check9: payment inactive';

  -- 10. seed bound the new advance account
  assert acct_role_code('ap_trade') = '2110-01' and (select count(*) from accounting_account_roles) >= 7, 'check10: roles seeded';

  raise exception 'OK: all 057 checks passed (test data rolled back)';
end $$;
