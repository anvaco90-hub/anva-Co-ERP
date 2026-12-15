-- Checks for migration 153 (first expense payment approves the expense's own AP journal).
-- Run the whole file in the Supabase SQL editor after 153.
-- It runs in ONE statement that always ends by raising an exception, so every test row is rolled back.
-- Success = the error message "OK: all 153 checks passed (test data rolled back)".
-- Needs one active bank account in company_payment_accounts.

create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  items jsonb := '[{"item_name":"TEST-153","quantity":1,"unit_price":1000}]';
  v_e expenses%rowtype;
  v_c expenses%rowtype;
  v_pa company_payment_accounts%rowtype;
  v_approved_at timestamptz;
  v_msg text;
begin
  select * into v_pa from company_payment_accounts where kind = 'bank' and is_active limit 1;
  if not found then raise exception 'setup: no active bank account in company_payment_accounts'; end if;

  -- vat_excluded 1000 -> total 1070, AP journal posted 'รอดำเนินการ'
  v_e := create_expense('{"tax_type":"vat_excluded"}', items);
  if (select accounting_status from journal_entries where id = v_e.journal_entry_id) <> 'รอดำเนินการ'
     or (select accounting_status from expenses where id = v_e.id) <> 'รอดำเนินการ' then
    raise exception 'check0: new EXP journal is not pending';
  end if;

  -- check1: the first installment approves the EXP journal, and the 097 trigger copies it onto the expense
  perform pay_expense(v_e.id, 500, current_date, 'transfer', v_pa.id, null, null, '[]', null);
  if (select accounting_status from journal_entries where id = v_e.journal_entry_id) <> 'อนุมัติแล้ว' then
    raise exception 'check1: EXP journal not approved after the first payment';
  end if;
  if (select accounting_status from expenses where id = v_e.id) <> 'อนุมัติแล้ว' then
    raise exception 'check1: expenses.accounting_status not approved after the first payment';
  end if;
  select approved_at into v_approved_at from journal_entries where id = v_e.journal_entry_id;
  if v_approved_at is null then raise exception 'check1: approved_at not set'; end if;

  -- check2: the second installment closes the expense and changes nothing on the EXP journal
  perform pay_expense(v_e.id, 570, current_date, 'transfer', v_pa.id, null, null, '[]', null);
  if (select accounting_status || '/' || approved_at::text from journal_entries where id = v_e.journal_entry_id)
     <> 'อนุมัติแล้ว/' || v_approved_at::text then
    raise exception 'check2: EXP journal changed by the second payment';
  end if;
  if (select accounting_status from expenses where id = v_e.id) <> 'อนุมัติแล้ว' then
    raise exception 'check2: expenses.accounting_status changed by the second payment';
  end if;
  if (select count(*) from payment_transactions
      where document_type = 'EXP' and document_id = v_e.id and coalesce(status, 'active') <> 'cancelled') <> 2 then
    raise exception 'check2: expected 2 live payments';
  end if;

  -- check3: a cancelled expense is refused and its journal stays cancelled
  v_c := create_expense('{"tax_type":"vat_excluded"}', items);
  perform cancel_expense(v_c.id, 'TEST-153');
  v_msg := pg_temp.err(format('select pay_expense(%L, 100, current_date, %L, %L, null, null, %L, null)',
                              v_c.id, 'transfer', v_pa.id, '[]'));
  if v_msg not like '%ยกเลิกแล้ว%' then raise exception 'check3: got [%]', v_msg; end if;
  if (select accounting_status from journal_entries where id = v_c.journal_entry_id) <> 'ยกเลิก'
     or (select status || '/' || accounting_status from expenses where id = v_c.id) <> 'ยกเลิก/ยกเลิก' then
    raise exception 'check3: cancelled EXP or its journal was touched';
  end if;

  raise exception 'OK: all 153 checks passed (test data rolled back)';
end $$;
