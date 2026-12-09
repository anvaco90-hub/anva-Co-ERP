-- Checks for migration 095 (stored WHT of a bill line must match what pay_expense books).
-- Run the whole file in the Supabase SQL editor after 095. Needs one unpaid RPC expense without WHT.
-- It runs in ONE statement that always ends by raising an exception, so every test row is rolled back.
-- Success = the error message "OK: all 095 checks passed (test data rolled back)".

create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  v_bank uuid;
  v_exp uuid;
  v_prep uuid := gen_random_uuid();
  v_msg text;
  v_res payment_preparations%rowtype;
begin
  select id into v_bank from company_payment_accounts where kind = 'bank' and is_active order by sort_order limit 1;
  select id into v_exp from expenses_with_payment
  where is_legacy = false and po_id is null and journal_entry_id is not null and remaining_amount >= 1
    and coalesce(wht_amount, 0) = 0 and expense_date <= current_date limit 1;
  if v_bank is null or v_exp is null then raise exception 'setup: need a bank account and an unpaid expense without WHT'; end if;

  insert into payment_preparations (id, pay_no, mode, recipient_name, total_gross, total_wht, net_amount, status)
  values (v_prep, 'TEST095-A', 'bill_batch', 'TEST-095', 1, 0.5, 0.5, 'อนุมัติแล้ว');
  insert into payment_preparation_items (payment_preparation_id, seq, expense_id, description, gross_amount, wht_amount, net_amount)
  values (v_prep, 1, v_exp, 'TEST-095', 1, 0.5, 0.5);

  -- check1: a WHT that pay_expense would not book is refused and nothing is paid
  v_msg := pg_temp.err(format('select pay_payment_preparation(%L, current_date, %L)', v_prep, v_bank));
  if v_msg not like '%ตอนจ่าย%' then raise exception 'check1: expected a WHT mismatch, got [%]', v_msg; end if;
  if exists (select 1 from payment_transactions where slip_reference_no = 'TEST095-A') then
    raise exception 'check1: a payment was left behind';
  end if;

  -- check2: matching amounts still pay
  update payment_preparation_items set wht_amount = 0, net_amount = 1 where payment_preparation_id = v_prep;
  update payment_preparations set total_wht = 0, net_amount = 1 where id = v_prep;
  v_res := pay_payment_preparation(v_prep, current_date, v_bank);
  if v_res.status <> 'โอนจ่ายแล้ว' then raise exception 'check2: status %', v_res.status; end if;

  raise exception 'OK: all 095 checks passed (test data rolled back)';
end $$;
