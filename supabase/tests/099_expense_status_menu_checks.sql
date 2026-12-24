-- Checks for migration 099 (expense status menu).
-- Run the whole file in the Supabase SQL editor after 099.
-- It runs in ONE statement that always ends by raising an exception, so every test row is rolled back.
-- Success = the error message "OK: all 099 checks passed (test data rolled back)".

create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  items jsonb := '[{"item_name":"TEST-099","quantity":1,"unit_price":1000}]';
  v_e expenses%rowtype;
  v_pa company_payment_accounts%rowtype;
  v_jv uuid;
  v_prep uuid;
  v_pt uuid;
  v_msg text;
  v_live int;
begin
  select * into v_pa from company_payment_accounts where kind = 'bank' and is_active limit 1;
  v_e := create_expense('{"tax_type":"vat_excluded"}', items);

  -- check1: unpaid labels swap freely, no reason needed
  perform set_expense_status(v_e.id, 'รอชำระเงิน');
  if (select status from expenses where id = v_e.id) <> 'รอชำระเงิน' then raise exception 'check1: label not set'; end if;

  -- check2: going back from paid needs a reason, cancels the payment and its journal
  perform pay_expense(v_e.id, 1070, current_date, 'transfer', v_pa.id, null, null, '[]', null);
  v_msg := pg_temp.err(format('select set_expense_status(%L, %L)', v_e.id, 'รอดำเนินการ'));
  if v_msg not like '%เหตุผล%' then raise exception 'check2: got [%]', v_msg; end if;
  perform set_expense_status(v_e.id, 'รอดำเนินการ', 'TEST-099');
  -- the payment journal is approved at once, so it is reversed, not cancelled
  select count(*) into v_live from payment_transactions p
  where p.document_id = v_e.id and p.status <> 'cancelled';
  if v_live <> 0 then raise exception 'check2: payment still live'; end if;
  if (select coalesce(sum(l.debit - l.credit), 0) from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
       where l.account_id = v_pa.account_id and j.accounting_status <> 'ยกเลิก'
         and j.reference_id in (select id from payment_transactions where document_id = v_e.id)) <> 0 then
    raise exception 'check2: the payment journal was not reversed';
  end if;

  -- check3: advance + reimbursement, then back to "waiting for reimbursement" keeps the advance
  perform pay_expense(v_e.id, 1070, current_date, 'employee_advance', null, null, null, '[]', 'TEST-099');
  insert into journal_entries (entry_no, entry_date, reference_type, reference_id, description, accounting_status)
  values ('TEST-099-R', current_date, 'PAY', v_e.id, 'TEST-099', 'อนุมัติแล้ว') returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  values (v_jv, acct_role('employee_advance_payable'), 1070, 0, 'TEST-099'), (v_jv, v_pa.account_id, 0, 1070, 'TEST-099');
  insert into payment_transactions (transaction_no, document_type, document_id, document_no, payment_stage,
    payment_method, payment_channel, amount, amount_paid, payment_date, journal_entry_id)
  values ('TEST-099-PV', 'AP', v_e.id, v_e.expense_no, 'advance_reimburse', 'transfer', 'TEST', 1070, 1070, current_date, v_jv);
  update expenses set reimbursement_status = 'คืนเงินแล้ว' where id = v_e.id;

  perform set_expense_status(v_e.id, 'รอคืนเงินสำรองจ่าย', 'TEST-099');
  if (select reimbursement_status from expenses where id = v_e.id) <> 'รอคืนเงินสำรองจ่าย' then
    raise exception 'check3: reimbursement not reopened';
  end if;
  if (select status from payment_transactions where transaction_no = 'TEST-099-PV') <> 'cancelled' then
    raise exception 'check3: reimbursement payment still live';
  end if;
  if (select count(*) from journal_entries where reference_id = v_e.id and description like 'กลับรายการ%') <> 1 then
    raise exception 'check3: approved reimbursement journal not reversed';
  end if;
  select count(*) into v_live from payment_transactions
  where document_type = 'EXP' and document_id = v_e.id and status <> 'cancelled';
  if v_live <> 1 then raise exception 'check3: advance payment gone (% live)', v_live; end if;
  perform set_expense_status(v_e.id, 'รอดำเนินการ', 'TEST-099');
  if (select reimbursement_status from expenses where id = v_e.id) <> 'none' then raise exception 'check3: advance flag left'; end if;

  -- check4: a payment made by a PAY preparation can only be undone by voiding the preparation
  insert into payment_preparations (pay_no, status) values ('TEST-099', 'โอนจ่ายแล้ว') returning id into v_prep;
  insert into payment_preparation_items (payment_preparation_id, expense_id, description, gross_amount, net_amount)
  values (v_prep, v_e.id, 'TEST-099', 1070, 1070);
  v_pt := (pay_expense(v_e.id, 1070, current_date, 'transfer', v_pa.id, 'TEST-099', null, '[]', null)).id;
  v_msg := pg_temp.err(format('select cancel_expense_payment(%L, %L)', v_pt, 'TEST-099'));
  if v_msg not like '%ใบเตรียมจ่าย%' then raise exception 'check4: cancel got [%]', v_msg; end if;
  v_msg := pg_temp.err(format('select set_expense_status(%L, %L, %L)', v_e.id, 'ยกเลิก', 'TEST-099'));
  if v_msg not like '%ใบเตรียมจ่าย%' then raise exception 'check4: status got [%]', v_msg; end if;
  perform void_payment_preparation(v_prep, 'TEST-099');
  if (select status from payment_transactions where id = v_pt) <> 'cancelled' then raise exception 'check4: void did not cancel'; end if;

  -- check5: cancelling a paid EXP cancels its payment too
  perform pay_expense(v_e.id, 500, current_date, 'transfer', v_pa.id, null, null, '[]', null);
  perform set_expense_status(v_e.id, 'ยกเลิก', 'TEST-099');
  if (select status || '/' || accounting_status from expenses where id = v_e.id) <> 'ยกเลิก/ยกเลิก' then
    raise exception 'check5: EXP still live';
  end if;
  select count(*) into v_live from payment_transactions where document_id = v_e.id and status <> 'cancelled';
  if v_live <> 0 then raise exception 'check5: % payments still live', v_live; end if;

  raise exception 'OK: all 099 checks passed (test data rolled back)';
end $$;
