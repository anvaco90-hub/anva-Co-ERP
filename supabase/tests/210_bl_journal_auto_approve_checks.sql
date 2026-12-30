-- Checks for migration 210. Run the whole file in the SQL Editor after 210.
-- Expected result: ERROR "OK: all 210 checks passed (test data rolled back)". The error rolls everything back.
-- It borrows one profile and acts as an accounting user. Today must not be in a locked period.

-- debit minus credit of APPROVED journals only: the figure that was wrong before 210
create or replace function pg_temp.bal(p_account uuid) returns numeric language sql as $$
  select coalesce(sum(l.debit - l.credit), 0)
    from public.journal_entry_lines l join public.journal_entries j on j.id = l.journal_entry_id
   where l.account_id = p_account and j.accounting_status = 'อนุมัติแล้ว';
$$;

do $$
declare
  v_uid uuid;
  v_bl uuid;
  v_ar uuid;
  v_acc uuid[];
  v_base numeric[];
  v_note record;
begin
  select id into v_uid from public.profiles order by id limit 1;
  if v_uid is null then raise exception 'no profile to test with'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  update public.profiles set role = 'accounting', is_active = true where id = v_uid;
  v_ar := acct_role('ar_trade');

  -- check1: a billing note with VAT gets an approved, balanced journal
  insert into sales_invoices (invoice_no, issue_date, subtotal, vat_amount, total_amount, remaining_amount,
                              status, is_legacy)
  values ('TEST-210-' || gen_random_uuid(), current_date, 1000, 70, 1070, 1070, 'รอเก็บเงิน', true)
  returning id into v_bl;
  if (select count(*) from journal_entries where reference_type = 'INV' and reference_id = v_bl
        and accounting_status = 'อนุมัติแล้ว' and approved_at is not null) <> 1 then
    raise exception 'check1: BL journal not approved';
  end if;
  if (select sum(l.debit) - sum(l.credit) from journal_entries j join journal_entry_lines l on l.journal_entry_id = j.id
       where j.reference_id = v_bl) <> 0 then
    raise exception 'check1: unbalanced';
  end if;

  -- check2: cancelling gives an approved reversal and nets receivables to zero
  perform cancel_sales_document('BL', v_bl, 'TEST-210');
  if (select count(*) from journal_entries where reference_type = 'INV' and reference_id = v_bl
        and accounting_status = 'อนุมัติแล้ว') <> 2 then
    raise exception 'check2: the reversal journal is not approved';
  end if;
  if (select sum(l.debit - l.credit) from journal_entries j join journal_entry_lines l on l.journal_entry_id = j.id
       where j.reference_id = v_bl and l.account_id = v_ar) <> 0 then
    raise exception 'check2: receivable not back to zero';
  end if;

  -- check3: bill 1070, receive it in full, then cancel (the screens' path)
  v_acc := array[v_ar, acct_role('revenue_project'), acct_role('output_vat'), acct_role('output_vat_undue'),
                 (select id from chart_of_accounts where account_code = '1110-02')];
  v_base := array(select pg_temp.bal(a) from unnest(v_acc) with ordinality as t(a, i) order by i);
  v_note := create_billing_note(
    '{"customer_name":"TEST-210 ลูกค้า","sale_type":"project","vat_point":"inv","tax_type":"vat_excluded"}',
    '[{"item_name":"ติดตั้ง","quantity":1,"unit_price":1000}]');
  if pg_temp.bal(v_ar) - v_base[1] <> 1070 or pg_temp.bal(v_acc[2]) - v_base[2] <> -1000 then
    raise exception 'check3: billing note did not reach receivable and revenue';
  end if;
  perform create_tax_receipt(v_note.id, current_date, current_date, '1110-02', 0, '["slip.png"]', null);
  if pg_temp.bal(v_ar) - v_base[1] <> 0 or pg_temp.bal(v_acc[5]) - v_base[5] <> 1070 then
    raise exception 'check3: receipt did not settle the receivable';
  end if;
  perform cancel_sales_document('BL', v_note.id, 'TEST-210');
  for i in 1 .. array_length(v_acc, 1) loop
    if pg_temp.bal(v_acc[i]) <> v_base[i] then raise exception 'check3: account % not back to its start', i; end if;
  end loop;

  raise exception 'OK: all 210 checks passed (test data rolled back)';
end $$;
