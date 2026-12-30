-- Checks for migration 075 (void_payment_preparation).
-- Run the whole file in the Supabase SQL editor after 072, 074 and 075.
-- One DO block that always ends by raising, so every test row is rolled back.
-- Success = the error message "OK: all 075 checks passed (test data rolled back)".
-- Failure = any other message, naming the check. NOT covered: EXP-linked items (needs a posted EXP, test by hand).
do $$
declare
  v_bank uuid;
  v_a uuid := gen_random_uuid();   -- paid, pending JV
  v_b uuid := gen_random_uuid();   -- paid, approved JV
  v_c uuid := gen_random_uuid();   -- paid, WHT filed
  v_d uuid := gen_random_uuid();   -- not paid yet
  v_res payment_preparations%rowtype;
  v_pt payment_transactions%rowtype;
  v_jv journal_entries%rowtype;
  v_n int;
  v_failed boolean;
begin
  select c.id into v_bank from company_payment_accounts c where c.kind = 'bank' and c.is_active order by c.sort_order limit 1;
  if v_bank is null then raise exception 'setup: no active bank payment account'; end if;

  -- helper rows: three direct-payment preps, WHT 3 on 100
  insert into payment_preparations (id, pay_no, mode, recipient_name, total_gross, total_wht, net_amount, wht_rate, status)
  values (v_a, 'TEST075-A', 'direct_payment', 'TEST-075 A', 100, 3, 97, 3, 'อนุมัติแล้ว'),
         (v_b, 'TEST075-B', 'direct_payment', 'TEST-075 B', 100, 3, 97, 3, 'อนุมัติแล้ว'),
         (v_c, 'TEST075-C', 'direct_payment', 'TEST-075 C', 100, 3, 97, 3, 'อนุมัติแล้ว'),
         (v_d, 'TEST075-D', 'direct_payment', 'TEST-075 D', 100, 3, 97, 3, 'อนุมัติแล้ว');
  insert into payment_preparation_items (payment_preparation_id, seq, description, account_code, gross_amount, wht_rate, wht_amount, net_amount)
  select id, 1, 'TEST-075', '2110-01', 100, 3, 3, 97 from payment_preparations where id in (v_a, v_b, v_c, v_d);

  perform pay_payment_preparation(v_a, current_date, v_bank, 'WHT_3', null, null);
  perform pay_payment_preparation(v_b, current_date, v_bank, 'WHT_3', null, null);
  perform pay_payment_preparation(v_c, current_date, v_bank, 'WHT_3', null, null);

  -- check1: a reason is required
  v_failed := false;
  begin
    perform void_payment_preparation(v_a, '  ');
  exception when others then
    v_failed := sqlerrm like '%เหตุผล%';
  end;
  if not v_failed then raise exception 'check1: empty reason was not rejected'; end if;

  -- check2: void a paid prep: prep + PV cancelled, JV (approved on payment) reversed, WHT record 'ยกเลิก'
  v_res := void_payment_preparation(v_a, 'ทดสอบยกเลิก A');
  if v_res.status <> 'ยกเลิก' or v_res.cancel_reason <> 'ทดสอบยกเลิก A' or v_res.cancelled_at is null then
    raise exception 'check2: prep row % / % / %', v_res.status, v_res.cancel_reason, v_res.cancelled_at;
  end if;
  select * into v_pt from payment_transactions where document_type = 'PAY' and document_id = v_a;
  if v_pt.status <> 'cancelled' or v_pt.cancelled_at is null then raise exception 'check2: PV status %', v_pt.status; end if;
  select * into v_jv from journal_entries where id = v_pt.journal_entry_id;
  if v_jv.accounting_status <> 'อนุมัติแล้ว' or not exists (
    select 1 from journal_entries where reference_id = v_jv.reference_id and reference_type = v_jv.reference_type and id <> v_jv.id
      and description like 'กลับรายการ%' and accounting_status = 'อนุมัติแล้ว') then
    raise exception 'check2: JV % (%) was not reversed', v_jv.entry_no, v_jv.accounting_status;
  end if;
  select count(*) into v_n from tax_records where journal_entry_id = v_pt.journal_entry_id and status <> 'ยกเลิก';
  if v_n <> 0 then raise exception 'check2: % WHT records still active', v_n; end if;

  -- check3: voiding twice is rejected; a cancelled prep cannot be paid again
  v_failed := false;
  begin
    perform void_payment_preparation(v_a, 'ซ้ำ');
  exception when others then
    v_failed := sqlerrm like '%ถูกยกเลิกแล้ว%';
  end;
  if not v_failed then raise exception 'check3: second void was not rejected'; end if;
  v_failed := false;
  begin
    perform pay_payment_preparation(v_a, current_date, v_bank, 'WHT_3', null, null);
  exception when others then
    v_failed := sqlerrm like '%ถูกยกเลิกแล้ว%';
  end;
  if not v_failed then raise exception 'check3: cancelled prep could be paid'; end if;

  -- check4: approved JV is kept and a balanced reversing JV is created
  select journal_entry_id into v_pt.journal_entry_id from payment_transactions where document_type = 'PAY' and document_id = v_b;
  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_pt.journal_entry_id;
  perform void_payment_preparation(v_b, 'ทดสอบยกเลิก B');
  select * into v_jv from journal_entries where id = v_pt.journal_entry_id;
  if v_jv.accounting_status <> 'อนุมัติแล้ว' then raise exception 'check4: original JV changed to %', v_jv.accounting_status; end if;
  select count(*) into v_n from journal_entries
  where reference_id = v_jv.reference_id and reference_type = v_jv.reference_type and id <> v_jv.id and description like 'กลับรายการ%';
  if v_n <> 1 then raise exception 'check4: % reversing JV rows', v_n; end if;
  select count(*) into v_n from journal_entries r
  where r.reference_id = v_jv.reference_id and r.id <> v_jv.id and r.description like 'กลับรายการ%'
    and (select sum(debit) from journal_entry_lines where journal_entry_id = r.id) = (select sum(credit) from journal_entry_lines where journal_entry_id = v_jv.id);
  if v_n <> 1 then raise exception 'check4: reversing JV totals do not mirror the original'; end if;

  -- check5: WHT already filed blocks the void and nothing is changed
  update tax_records set status = 'ยื่นภาษีแล้ว'
  where journal_entry_id = (select journal_entry_id from payment_transactions where document_type = 'PAY' and document_id = v_c);
  v_failed := false;
  begin
    perform void_payment_preparation(v_c, 'ทดสอบยื่นแล้ว');
  exception when others then
    v_failed := sqlerrm like '%ยื่นแล้ว%';
  end;
  if not v_failed then raise exception 'check5: filed WHT did not block the void'; end if;
  if (select status from payment_preparations where id = v_c) <> 'โอนจ่ายแล้ว' then raise exception 'check5: prep C changed'; end if;
  if (select status from payment_transactions where document_type = 'PAY' and document_id = v_c) = 'cancelled' then raise exception 'check5: PV C cancelled'; end if;

  -- check6: an unpaid prep is simply cancelled (no ledger rows involved)
  v_res := void_payment_preparation(v_d, 'ทดสอบยังไม่จ่าย');
  if v_res.status <> 'ยกเลิก' then raise exception 'check6: status %', v_res.status; end if;
  if exists (select 1 from payment_transactions where document_type = 'PAY' and document_id = v_d) then
    raise exception 'check6: unexpected payment rows for D';
  end if;

  raise exception 'OK: all 075 checks passed (test data rolled back)';
end $$;
