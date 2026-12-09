-- Checks for migration 100 (reimbursement saved but flag not set).
-- Run the whole file in the Supabase SQL editor after 100.
-- It runs in ONE statement that always ends by raising an exception, so every test row is rolled back.
-- Success = the error message "OK: all 100 checks passed (test data rolled back)".

create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  items jsonb := '[{"item_name":"TEST-100","quantity":1,"unit_price":1000}]';
  v_e expenses%rowtype;
  v_pa company_payment_accounts%rowtype;
  v_jv uuid;
  v_adv uuid;
  v_msg text;
  v_live int;
begin
  select * into v_pa from company_payment_accounts where kind = 'bank' and is_active limit 1;
  v_e := create_expense('{"tax_type":"vat_excluded"}', items);
  v_adv := (pay_expense(v_e.id, 500, current_date, 'employee_advance', null, null, null, '[]', 'TEST-100')).id;

  -- the half-saved reimbursement: JV and payment row exist, the expense flag still says "waiting"
  insert into journal_entries (entry_no, entry_date, reference_type, reference_id, description, accounting_status)
  values ('TEST-100-R', current_date, 'PAY', v_e.id, 'TEST-100', 'อนุมัติแล้ว') returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  values (v_jv, acct_role('employee_advance_payable'), 500, 0, 'TEST-100'), (v_jv, v_pa.account_id, 0, 500, 'TEST-100');
  insert into payment_transactions (transaction_no, document_type, document_id, document_no, payment_stage,
    payment_method, payment_channel, amount, amount_paid, payment_date, journal_entry_id)
  values ('TEST-100-PV', 'AP', v_e.id, v_e.expense_no, 'advance_reimburse', 'transfer', 'TEST', 500, 500, current_date, v_jv);

  -- check1: the advance cannot be cancelled on its own
  v_msg := pg_temp.err(format('select cancel_expense_payment(%L, %L)', v_adv, 'TEST-100'));
  if v_msg not like '%คืนเงินสำรองจ่ายแล้ว%' then raise exception 'check1: got [%]', v_msg; end if;

  -- and no further advance can be added
  v_msg := pg_temp.err(format('select pay_expense(%L, 100, current_date, %L, null, null, null, %L, %L)', v_e.id, 'employee_advance', '[]', 'TEST-100'));
  if v_msg not like '%คืนเงินสำรองจ่ายของเอกสารนี้แล้ว%' then raise exception 'check1: pay got [%]', v_msg; end if;

  -- check2: going back takes the reimbursement back as well as the advance
  perform set_expense_status(v_e.id, 'รอดำเนินการ', 'TEST-100');
  select count(*) into v_live from payment_transactions where document_id = v_e.id and coalesce(status, 'active') <> 'cancelled';
  if v_live <> 0 then raise exception 'check2: % payments still live', v_live; end if;
  if (select count(*) from journal_entries where reference_id = v_e.id and description like 'กลับรายการ%') <> 1 then
    raise exception 'check2: approved reimbursement journal not reversed';
  end if;
  if (select reimbursement_status from expenses where id = v_e.id) <> 'none' then raise exception 'check2: flag left'; end if;

  raise exception 'OK: all 100 checks passed (test data rolled back)';
end $$;
