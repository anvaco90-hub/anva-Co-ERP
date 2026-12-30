-- Checks for migration 206. Run in the SQL Editor after 206. Needs one active accounting user.
-- Expected result: ERROR "OK: all 206 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_acc uuid := (select id from public.profiles where role = 'accounting' and is_active limit 1);
  v_sales uuid := (select id from public.chart_of_accounts where account_category = 'Revenue' and coalesce(is_active, true) order by account_code limit 1);
  v_loss uuid := (select id from public.chart_of_accounts where account_category = 'Expense' and coalesce(is_active, true) order by account_code limit 1);
  v_day date := (now() at time zone 'Asia/Bangkok')::date;
  v_n int := (select count(*) from public.asset_depreciation_postings where status is distinct from 'cancelled');
  v_last date := (select max(period_end) from public.asset_depreciation_postings where status is distinct from 'cancelled');
  v_exp uuid;
  v_asset uuid;
  v_jv uuid;
begin
  if v_acc is null or v_sales is null or v_loss is null then raise exception 'SKIP: needs an accounting user and revenue / expense accounts'; end if;
  if v_last > v_day then raise exception 'SKIP: depreciation is posted beyond today (%)', v_last; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_acc, 'role', 'authenticated')::text, true);

  insert into expenses (expense_no, expense_date, description) values ('CHECK-206-' || gen_random_uuid(), v_day, 'CHECK 206') returning id into v_exp;
  insert into company_assets (asset_code, asset_name, category, purchase_date, start_use_date, purchase_cost, status, source_expense_id)
    values ('CHECK-206-' || gen_random_uuid(), 'CHECK 206', 'CHECK', v_day, v_day, 1000, 'in_use', v_exp) returning id into v_asset;

  perform public.dispose_asset(v_asset, v_day, 1000, 300, 0, v_n, 500, v_sales, v_loss);
  select disposal_journal_entry_id into v_jv from company_assets where id = v_asset;
  if not exists (select 1 from journal_entry_lines where journal_entry_id = v_jv and account_id = v_sales and debit = 500 and line_description like 'โอนรายได้ขาย%') then
    raise exception 'FAIL 1: invoice revenue not moved out';
  end if;
  if (select sum(debit) - sum(credit) from journal_entry_lines where journal_entry_id = v_jv) <> 0
     or not exists (select 1 from journal_entry_lines where journal_entry_id = v_jv and account_id = v_loss and debit = 200) then
    raise exception 'FAIL 2: loss is not 200 or the journal does not balance';
  end if;

  begin
    update expenses set status = 'ยกเลิก' where id = v_exp;
    raise exception 'FAIL 3: expense cancelled under a disposed asset';
  exception when raise_exception then if sqlerrm not like 'ยกเลิกค่าใช้จ่าย%' then raise; end if; end;

  perform public.cancel_asset_disposal(v_asset, 'check');
  update expenses set status = 'ยกเลิก' where id = v_exp;
  if not exists (select 1 from company_assets where id = v_asset and status = 'disposed' and disposal_journal_entry_id is null) then
    raise exception 'FAIL 4: cancelling the expense no longer disposes the asset';
  end if;
  raise exception 'OK: all 206 checks passed';
end $$;
