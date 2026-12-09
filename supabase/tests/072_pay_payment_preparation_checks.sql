-- Checks for migration 072 (pay_payment_preparation).
-- Run the whole file in the Supabase SQL editor after 057, 059, 064, 068, 072.
-- All checks run in ONE statement that always ends by raising an exception, so every test row is rolled back
-- whatever transaction mode the editor uses.
-- Success = the error message "OK: all 072 checks passed (test data rolled back)".
-- Failure = any other message, naming the check (e.g. "check3: jv balance").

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
  v_bank_code text;
  v_p3 text := acct_role_code('wht_payable_pnd3');
  v_ap text := acct_role_code('ap_trade');
  v_prep uuid := gen_random_uuid();
  v_prep2 uuid := gen_random_uuid();
  v_res payment_preparations%rowtype;
  v_pt payment_transactions%rowtype;
  v_dr numeric;
  v_cr numeric;
  v_msg text;
begin
  select c.id, a.account_code into v_bank, v_bank_code
  from company_payment_accounts c join chart_of_accounts a on a.id = c.account_id
  where c.kind = 'bank' and c.is_active order by c.sort_order limit 1;
  if v_bank is null then raise exception 'setup: no active bank payment account'; end if;

  -- direct payment: gross 100, WHT 3 (ภ.ง.ด.3), net 97, approved
  insert into payment_preparations (id, pay_no, mode, recipient_name, total_gross, total_wht, net_amount, wht_rate, status)
  values (v_prep, 'TEST072-A', 'direct_payment', 'TEST-072', 100, 3, 97, 3, 'อนุมัติแล้ว');
  insert into payment_preparation_items (payment_preparation_id, seq, description, account_code, gross_amount, wht_rate, wht_amount, net_amount)
  values (v_prep, 1, 'TEST-072 ค่าบริการ', '2110-01', 100, 3, 3, 97);

  -- check1: WHT form is required when the direct items carry WHT
  v_msg := pg_temp.err(format('select pay_payment_preparation(%L, current_date, %L)', v_prep, v_bank));
  if v_msg not like '%ภ.ง.ด.%' then raise exception 'check1: wht form required, got [%]', v_msg; end if;
  if (select status from payment_preparations where id = v_prep) <> 'อนุมัติแล้ว' then
    raise exception 'check1: status changed by a failed call';
  end if;

  -- check2: successful pay -> status, one PAY payment_transactions row with the JV
  v_res := pay_payment_preparation(v_prep, current_date, v_bank, 'WHT_3', null, null);
  if v_res.status <> 'โอนจ่ายแล้ว' then raise exception 'check2: status %', v_res.status; end if;
  select * into v_pt from payment_transactions where document_type = 'PAY' and document_id = v_prep;
  if not found or v_pt.journal_entry_id is null then raise exception 'check2: payment_transactions / jv missing'; end if;
  if v_pt.amount_paid <> 97 or v_pt.wht_amount <> 3 or v_pt.status <> 'active' then
    raise exception 'check2: amounts net % wht % status %', v_pt.amount_paid, v_pt.wht_amount, v_pt.status;
  end if;

  -- check3: JV is balanced and posts Dr ap 100 / Cr bank 97 / Cr wht payable 3
  select sum(debit), sum(credit) into v_dr, v_cr from journal_entry_lines where journal_entry_id = v_pt.journal_entry_id;
  if v_dr <> v_cr or v_dr <> 100 then raise exception 'check3: jv balance dr % cr %', v_dr, v_cr; end if;
  if (select coalesce(sum(l.debit), 0) from journal_entry_lines l join chart_of_accounts a on a.id = l.account_id
      where l.journal_entry_id = v_pt.journal_entry_id and a.account_code = v_ap) <> 100 then
    raise exception 'check3: Dr ap_trade';
  end if;
  if (select coalesce(sum(l.credit), 0) from journal_entry_lines l join chart_of_accounts a on a.id = l.account_id
      where l.journal_entry_id = v_pt.journal_entry_id and a.account_code = v_bank_code) <> 97 then
    raise exception 'check3: Cr bank';
  end if;
  if (select coalesce(sum(l.credit), 0) from journal_entry_lines l join chart_of_accounts a on a.id = l.account_id
      where l.journal_entry_id = v_pt.journal_entry_id and a.account_code = v_p3) <> 3 then
    raise exception 'check3: Cr wht payable';
  end if;
  if not exists (select 1 from tax_records where journal_entry_id = v_pt.journal_entry_id and wht_amount = 3 and tax_type = 'WHT_3') then
    raise exception 'check3: tax_records';
  end if;

  -- check4: a second call must not pay again
  v_msg := pg_temp.err(format('select pay_payment_preparation(%L, current_date, %L, %L)', v_prep, v_bank, 'WHT_3'));
  if v_msg not like '%โอนจ่ายแล้ว%' then raise exception 'check4: repeat call, got [%]', v_msg; end if;
  if (select count(*) from payment_transactions where document_type = 'PAY' and document_id = v_prep) <> 1 then
    raise exception 'check4: duplicate payment_transactions';
  end if;

  -- check5: a pending doc needs an approver; with one it is approved and paid in one call (no WHT -> no form needed)
  insert into payment_preparations (id, pay_no, mode, recipient_name, total_gross, total_wht, net_amount, status)
  values (v_prep2, 'TEST072-B', 'direct_payment', 'TEST-072', 50, 0, 50, 'รอดำเนินการ');
  insert into payment_preparation_items (payment_preparation_id, seq, description, account_code, gross_amount, net_amount)
  values (v_prep2, 1, 'TEST-072 ค่าบริการ', '2110-01', 50, 50);
  v_msg := pg_temp.err(format('select pay_payment_preparation(%L, current_date, %L)', v_prep2, v_bank));
  if v_msg not like '%ยังไม่ได้รับอนุมัติ%' then raise exception 'check5: pending without approver, got [%]', v_msg; end if;
  v_res := pay_payment_preparation(v_prep2, current_date, v_bank, null, null, 'TEST-072 approver');
  if v_res.status <> 'โอนจ่ายแล้ว' or not (v_res.approved_by_list @> '"TEST-072 approver"'::jsonb) then
    raise exception 'check5: approve+pay, status % approvers %', v_res.status, v_res.approved_by_list;
  end if;

  -- check6: header net <> sum of items is refused
  update payment_preparations set status = 'อนุมัติแล้ว', net_amount = 999 where id = v_prep2;
  v_msg := pg_temp.err(format('select pay_payment_preparation(%L, current_date, %L)', v_prep2, v_bank));
  if v_msg not like '%ไม่ตรงกับยอดสุทธิ%' then raise exception 'check6: total mismatch, got [%]', v_msg; end if;

  raise exception 'OK: all 072 checks passed (test data rolled back)';
end $$;
