-- Checks for migration 097 (PAY preparation guard, accounting status sync).
-- Run the whole file in the Supabase SQL editor after 097.
-- It runs in ONE statement that always ends by raising an exception, so every test row is rolled back.
-- Success = the error message "OK: all 097 checks passed (test data rolled back)".

create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  items jsonb := '[{"item_name":"TEST-097","quantity":1,"unit_price":1000}]';
  v_e expenses%rowtype;
  v_prep uuid;
  v_msg text;
begin
  v_e := create_expense('{"tax_type":"vat_excluded"}', items);

  -- check1: approving the journal approves the EXP
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_e.journal_entry_id;
  if (select accounting_status from expenses where id = v_e.id) <> 'อนุมัติแล้ว' then
    raise exception 'check1: EXP not approved';
  end if;

  -- check2: an EXP in a pending PAY preparation cannot be cancelled
  insert into payment_preparations (pay_no) values ('TEST-097') returning id into v_prep;
  insert into payment_preparation_items (payment_preparation_id, expense_id, description, gross_amount, net_amount)
  values (v_prep, v_e.id, 'TEST-097', 1070, 1070);
  v_msg := pg_temp.err(format('select cancel_expense(%L, %L)', v_e.id, 'TEST-097'));
  if v_msg not like '%ใบเตรียมจ่าย%' then raise exception 'check2: got [%]', v_msg; end if;

  -- check3: once the preparation is cancelled, the EXP can be cancelled
  update payment_preparations set status = 'ยกเลิก' where id = v_prep;
  perform cancel_expense(v_e.id, 'TEST-097');
  if (select status || '/' || accounting_status from expenses where id = v_e.id) <> 'ยกเลิก/ยกเลิก' then
    raise exception 'check3: EXP still live';
  end if;

  raise exception 'OK: all 097 checks passed (test data rolled back)';
end $$;
