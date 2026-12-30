-- Checks for migration 101. Run the whole file in the SQL Editor after 101.
-- Expected result: ERROR "OK: all 101 checks passed (test data rolled back)". The error rolls everything back.
-- Any other message lists what failed. Never run part of this file on its own.
-- It borrows one posted goods receipt and cancels its PO's journals, then rolls all of it back.

do $$
declare
  v_uid uuid;
  v_grn uuid;
  v_po uuid;
  v_jv uuid;
  v_pay uuid;
  v_adv uuid;
  v_ap uuid;
  v_gross numeric;
  v_dr numeric;
  v_cr numeric;
  v_diff numeric;
  r record;
  v_fail text[] := '{}';
begin
  select id into v_uid from public.profiles where role = 'admin' and is_active order by id limit 1;
  if v_uid is null then
    raise exception 'no active admin profile to test with';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  select gr.id, gr.po_id into v_grn, v_po
  from public.goods_receipts gr
  where gr.po_id is not null
    and (select sum(qty_received * coalesce(unit_cost, 0)) from public.goods_receipt_items where grn_id = gr.id) > 1
  order by gr.grn_no desc
  limit 1;
  if v_grn is null then
    raise exception 'no goods receipt to test with';
  end if;
  v_adv := public.acct_role('advance_deposit');
  for r in select unnest(array['can-write-080', 'accounts-required-083', 'satang-092', 'advance-clear-101']) as marker loop
    if position(r.marker in pg_get_functiondef('public.post_goods_receipt_accounting_and_ap(uuid)'::regprocedure)) = 0 then
      v_fail := v_fail || format('marker %s is missing from the function', r.marker);
    end if;
  end loop;
  select id into v_ap from public.chart_of_accounts where account_code = '2110-01';

  perform set_config('app.void_journal', 'on', true);  -- allow test cleanup past 164 guard
  update public.journal_entries set accounting_status = 'ยกเลิก'
  where (reference_type = 'PAY' and reference_id = v_po)
     or (reference_type = 'RI' and reference_id in (select id from public.goods_receipts where po_id = v_po));
  update public.goods_receipts set journal_entry_id = null where id = v_grn;

  -- no advance: nothing extra
  v_jv := public.post_goods_receipt_accounting_and_ap(v_grn);
  select sum(credit) into v_gross from public.journal_entry_lines where journal_entry_id = v_jv;
  if exists (select 1 from public.journal_entry_lines where journal_entry_id = v_jv and account_id = v_adv) then
    v_fail := v_fail || 'no advance: the journal touched the advance account'::text;
  end if;

  insert into public.journal_entries (entry_no, entry_date, reference_type, reference_id, description, accounting_status)
  values ('TEST-101-P', current_date, 'PAY', v_po, 'TEST-101', 'รอดำเนินการ') returning id into v_pay;
  insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  values (v_pay, v_adv, 1, 0, 'TEST-101'), (v_pay, v_ap, 0, 1, 'TEST-101');

  -- advance smaller than the receipt, then larger; each posted twice to prove a rerun does not add up
  for r in select * from (values ('small advance', 1::numeric), ('large advance', v_gross + 1000)) as t(label, amount)
  loop
    update public.journal_entry_lines set debit = r.amount where journal_entry_id = v_pay and account_id = v_adv;
    update public.journal_entry_lines set credit = r.amount where journal_entry_id = v_pay and account_id = v_ap;
    perform public.post_goods_receipt_accounting_and_ap(v_grn);
    v_jv := public.post_goods_receipt_accounting_and_ap(v_grn);

    select coalesce(sum(debit) filter (where account_id = v_ap), 0), coalesce(sum(credit) filter (where account_id = v_adv), 0),
           sum(debit) - sum(credit)
    into v_dr, v_cr, v_diff
    from public.journal_entry_lines where journal_entry_id = v_jv;
    if v_dr <> least(r.amount, v_gross) or v_cr <> least(r.amount, v_gross) or v_diff <> 0 then
      v_fail := v_fail || format('%s: expected %s cleared, got Dr %s Cr %s difference %s', r.label, least(r.amount, v_gross), v_dr, v_cr, v_diff);
    end if;
  end loop;

  -- an advance that a payment already cleared is not cleared again
  insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  values (v_pay, v_adv, 0, v_gross + 1000, 'TEST-101'), (v_pay, v_ap, v_gross + 1000, 0, 'TEST-101');
  v_jv := public.post_goods_receipt_accounting_and_ap(v_grn);
  if exists (select 1 from public.journal_entry_lines where journal_entry_id = v_jv and account_id = v_adv) then
    v_fail := v_fail || 'already cleared: the advance was cleared twice'::text;
  end if;

  if cardinality(v_fail) > 0 then
    raise exception E'101 checks FAILED (% problems):\n%', cardinality(v_fail), array_to_string(v_fail, E'\n');
  end if;
  raise exception 'OK: all 101 checks passed (test data rolled back)';
end $$;
