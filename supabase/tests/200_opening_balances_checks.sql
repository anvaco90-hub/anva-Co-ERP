-- Checks for migration 200. Run the whole file in the SQL Editor after 200.
-- Expected result: ERROR "OK: all 200 checks passed (test data rolled back)". The error rolls everything back.
-- Any other message lists the check that failed. Never run part of this file on its own.
-- It borrows one profile, switches its role in turn and acts as that user. Today must not be in a locked period.

create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

-- debit minus credit of every journal line on accounts matching the code or the category
create or replace function pg_temp.bal(p_key text) returns numeric language sql as $$
  select coalesce(sum(l.debit - l.credit), 0)
    from public.journal_entry_lines l join public.chart_of_accounts a on a.id = l.account_id
   where a.account_code = p_key or a.account_category = p_key;
$$;

do $$
declare
  v_uid uuid;
  v_eq text;
  v_ar text;
  v_ap text;
  v_rev0 numeric;
  v_eq0 numeric;
  v_ar0 numeric;
  v_ap0 numeric;
  v_inv0 numeric;
  v_bl uuid;
  v_leg uuid;
  v_apr jsonb;
  v_item jsonb;
  v_no text;
  v_n bigint;
  v_msg text;
begin
  select id into v_uid from public.profiles order by id limit 1;
  if v_uid is null then raise exception 'no profile to test with'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  update public.profiles set role = 'accounting', is_active = true where id = v_uid;

  v_eq := acct_role_code('opening_balance_equity');
  v_ar := acct_role_code('ar_trade');
  v_ap := acct_role_code('ap_trade');
  v_rev0 := pg_temp.bal('Revenue'); v_eq0 := pg_temp.bal(v_eq); v_ar0 := pg_temp.bal(v_ar);
  v_ap0 := pg_temp.bal(v_ap); v_inv0 := pg_temp.bal('1140-01');

  -- check1: AR opening 1000 -> Dr AR / Cr equity, approved, no tax row
  insert into sales_invoices (invoice_no, issue_date, subtotal, total_amount, remaining_amount, vat_amount,
                              status, is_legacy, is_opening_balance)
  values ('TEST-200-AR-' || gen_random_uuid(), current_date, 1000, 1000, 1000, 0, 'รอเก็บเงิน', true, true)
  returning id into v_bl;
  if (select count(*) from journal_entries where reference_type = 'INV' and reference_id = v_bl
        and accounting_status = 'อนุมัติแล้ว') <> 1 then raise exception 'check1: AR opening JV not approved'; end if;
  if pg_temp.bal(v_ar) - v_ar0 <> 1000 or pg_temp.bal(v_eq) - v_eq0 <> -1000 then raise exception 'check1: AR opening amounts'; end if;

  -- check2: AP opening 1000 -> Dr equity / Cr AP
  v_apr := create_ap_opening(null, 'TEST-200 vendor', null, current_date, current_date, 1000);
  if pg_temp.bal(v_ap) - v_ap0 <> -1000 then raise exception 'check2: AP opening not credited'; end if;
  if (select remaining_amount from accounts_payable where id = (v_apr->>'ap_id')::uuid) <> 1000 then
    raise exception 'check2: AP row';
  end if;

  -- check3: general opening journal
  v_no := create_opening_journal(current_date, (select id from chart_of_accounts where account_code = '1110-02'),
                                 acct_role('opening_balance_equity'), 1000, 'TEST-200');
  if (select accounting_status from journal_entries where entry_no = v_no) <> 'อนุมัติแล้ว' then
    raise exception 'check3: opening JV not approved';
  end if;

  -- check4: store creates an item with 10 x 100 -> Dr 1140-01 / Cr equity, one migration lot
  update public.profiles set role = 'store' where id = v_uid;
  v_item := create_item_with_opening('TEST-200-1', 'TEST-200 item', 'ชิ้น', null, 10, 100, 0, null, current_date);
  if pg_temp.bal('1140-01') - v_inv0 <> 1000 then raise exception 'check4: inventory not debited'; end if;
  if (select count(*) from stock_lots where item_id = (v_item->>'item_id')::uuid and lot_type = 'migration'
        and qty_remaining = 10) <> 1 then raise exception 'check4: lot'; end if;

  -- check5: revenue untouched, every journal made here is balanced and approved
  if pg_temp.bal('Revenue') <> v_rev0 then raise exception 'check5: an opening balance touched revenue'; end if;
  if exists (select 1 from journal_entries j join journal_entry_lines l on l.journal_entry_id = j.id
              where j.created_at = now()
              group by j.id having sum(l.debit) <> sum(l.credit) or bool_or(j.accounting_status <> 'อนุมัติแล้ว')) then
    raise exception 'check5: unbalanced or pending journal';
  end if;

  -- check6: roles
  v_msg := pg_temp.err($q$select create_ap_opening(null, 'x', null, current_date, current_date, 1)$q$);
  if v_msg not like '%ไม่มีสิทธิ์%' then raise exception 'check6: store must not create AP openings (%)', v_msg; end if;
  update public.profiles set role = 'purchasing' where id = v_uid;
  v_msg := pg_temp.err($q$select create_item_with_opening('TEST-200-2', 'TEST-200 other', 'ชิ้น', null, 1, 1, 0, null, current_date)$q$);
  if v_msg not like '%ไม่มีสิทธิ์%' then raise exception 'check6: purchasing must not create items (%)', v_msg; end if;

  -- check7: a failure keeps nothing (duplicate item name; locked period)
  update public.profiles set role = 'admin' where id = v_uid;
  select count(*) into v_n from journal_entries;
  v_msg := pg_temp.err($q$select create_item_with_opening('TEST-200-3', 'TEST-200 item', 'ชิ้น', null, 1, 1, 0, null, current_date)$q$);
  if v_msg not like '%inventory_items_name_unique%'
     or exists (select 1 from inventory_items where item_code = 'TEST-200-3') then
    raise exception 'check7: duplicate name was saved (%)', v_msg;
  end if;
  perform set_period_lock('2000-01-01', '2000-01-31', 'TEST-200');
  v_msg := pg_temp.err($q$select create_ap_opening(null, 'TEST-200 locked', null, '2000-01-15', '2000-01-15', 1)$q$);
  if v_msg not like '%งวดบัญชีถูกล็อก%' or exists (select 1 from accounts_payable where vendor_name = 'TEST-200 locked')
     or (select count(*) from journal_entries) <> v_n then
    raise exception 'check7: locked period left data behind (%)', v_msg;
  end if;

  -- check8: an ordinary legacy billing note still credits revenue_legacy
  insert into sales_invoices (invoice_no, issue_date, subtotal, total_amount, remaining_amount, vat_amount,
                              status, is_legacy)
  values ('TEST-200-LEG-' || gen_random_uuid(), current_date, 1000, 1000, 1000, 0, 'รอเก็บเงิน', true)
  returning id into v_leg;
  if (select count(*) from journal_entries j join journal_entry_lines l on l.journal_entry_id = j.id
       where j.reference_id = v_leg and l.account_id = acct_role('revenue_legacy') and l.credit = 1000) <> 1 then
    raise exception 'check8: non-opening legacy BL changed';
  end if;

  -- check9: cancelling the opening billing note brings AR back
  v_ar0 := pg_temp.bal(v_ar);
  perform cancel_sales_document('BL', v_bl, 'TEST-200');
  if pg_temp.bal(v_ar) - v_ar0 <> -1000 then raise exception 'check9: cancel did not reverse the opening JV'; end if;
  -- bal() counts every status, so also require the reversal to be approved
  if (select count(*) from journal_entries where reference_type = 'INV' and reference_id = v_bl
        and accounting_status = 'อนุมัติแล้ว') <> 2 then
    raise exception 'check9: the reversal journal is not approved';
  end if;

  raise exception 'OK: all 200 checks passed (test data rolled back)';
end $$;
