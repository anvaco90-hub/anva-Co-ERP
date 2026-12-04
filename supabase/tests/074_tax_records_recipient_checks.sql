-- Checks for migration 074 (recipient name / tax id / address on tax_records from pay_payment_preparation).
-- Run the whole file in the Supabase SQL editor after 072 and 074.
-- One DO block that always ends by raising, so every test row is rolled back.
-- Success = the error message "OK: all 074 checks passed (test data rolled back)".
-- Failure = any other message, naming the check.
do $$
declare
  v_bank uuid;
  v_prep uuid := gen_random_uuid();
  v_prep2 uuid := gen_random_uuid();
  v_res payment_preparations%rowtype;
  v_t tax_records%rowtype;
begin
  select c.id into v_bank from company_payment_accounts c where c.kind = 'bank' and c.is_active order by c.sort_order limit 1;
  if v_bank is null then raise exception 'setup: no active bank payment account'; end if;

  -- typed-in recipient (no vendor_id), WHT 3 on 100
  insert into payment_preparations (id, pay_no, mode, recipient_name, vendor_tax_id, vendor_address, vendor_postal_code,
                                    total_gross, total_wht, net_amount, wht_rate, status)
  values (v_prep, 'TEST074-A', 'direct_payment', 'TEST-074 ผู้รับเงิน', '1234567890123', '99 ถ.ทดสอบ', '10110',
          100, 3, 97, 3, 'อนุมัติแล้ว');
  insert into payment_preparation_items (payment_preparation_id, seq, description, account_code, gross_amount, wht_rate, wht_amount, net_amount)
  values (v_prep, 1, 'TEST-074 ค่าบริการ', '2110-01', 100, 3, 3, 97);

  -- check1: the WHT record carries the typed recipient
  v_res := pay_payment_preparation(v_prep, current_date, v_bank, 'WHT_3', null, null);
  select t.* into v_t from tax_records t join payment_transactions pt on pt.journal_entry_id = t.journal_entry_id
  where pt.document_type = 'PAY' and pt.document_id = v_prep;
  if not found then raise exception 'check1: tax_records row missing'; end if;
  if v_t.recipient_name is distinct from 'TEST-074 ผู้รับเงิน' then raise exception 'check1: recipient_name [%]', v_t.recipient_name; end if;
  if v_t.recipient_tax_id is distinct from '1234567890123' then raise exception 'check1: recipient_tax_id [%]', v_t.recipient_tax_id; end if;
  if v_t.recipient_address is distinct from '99 ถ.ทดสอบ 10110' then raise exception 'check1: recipient_address [%]', v_t.recipient_address; end if;

  -- check2: blank tax id / address are stored as null, not as empty strings
  insert into payment_preparations (id, pay_no, mode, recipient_name, vendor_tax_id, vendor_address,
                                    total_gross, total_wht, net_amount, wht_rate, status)
  values (v_prep2, 'TEST074-B', 'direct_payment', 'TEST-074 ไม่มีที่อยู่', '  ', '', 100, 3, 97, 3, 'อนุมัติแล้ว');
  insert into payment_preparation_items (payment_preparation_id, seq, description, account_code, gross_amount, wht_rate, wht_amount, net_amount)
  values (v_prep2, 1, 'TEST-074 ค่าบริการ', '2110-01', 100, 3, 3, 97);
  perform pay_payment_preparation(v_prep2, current_date, v_bank, 'WHT_53', null, null);
  select t.* into v_t from tax_records t join payment_transactions pt on pt.journal_entry_id = t.journal_entry_id
  where pt.document_type = 'PAY' and pt.document_id = v_prep2;
  if v_t.recipient_tax_id is not null or v_t.recipient_address is not null then
    raise exception 'check2: blanks not null, tax_id [%] address [%]', v_t.recipient_tax_id, v_t.recipient_address;
  end if;
  if v_t.tax_type <> 'WHT_53' then raise exception 'check2: tax_type %', v_t.tax_type; end if;

  -- check3: the 072 behaviour is unchanged (status, one PAY row per prep)
  if v_res.status <> 'โอนจ่ายแล้ว' then raise exception 'check3: status %', v_res.status; end if;
  if (select count(*) from payment_transactions where document_type = 'PAY' and document_id = v_prep) <> 1 then
    raise exception 'check3: payment_transactions count';
  end if;

  raise exception 'OK: all 074 checks passed (test data rolled back)';
end $$;
