-- Checks for migrations 204 and 205. Run in the SQL Editor after both. Needs one active accounting user.
-- Expected result: ERROR "OK: all 204/205 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_acc uuid := (select id from public.profiles where role = 'accounting' and is_active limit 1);
  v_money uuid := (select id from public.chart_of_accounts where account_category = 'Asset' and coalesce(is_active, true) order by account_code limit 1);
  v_gain uuid := (select id from public.chart_of_accounts where account_category = 'Revenue' and coalesce(is_active, true) order by account_code limit 1);
  v_loss uuid := (select id from public.chart_of_accounts where account_category = 'Expense' and coalesce(is_active, true) order by account_code limit 1);
  v_day date := (now() at time zone 'Asia/Bangkok')::date;
  v_n int := (select count(*) from public.asset_depreciation_postings where status is distinct from 'cancelled');
  v_last date := (select max(period_end) from public.asset_depreciation_postings where status is distinct from 'cancelled');
  v_item uuid;
  v_issue uuid;
  v_asset uuid;
  v_jv uuid;
  v_bal numeric;
  v_cnt int;
begin
  if v_acc is null or v_gain is null or v_loss is null then raise exception 'SKIP: needs an accounting user and revenue / expense accounts'; end if;

  -- 204: an office issue is booked to the account of the role
  if position('office-account-204' in pg_get_functiondef('public._finalize_stock_issue_posting(uuid)'::regprocedure)) = 0 then
    raise exception 'FAIL 1: posting function not patched';
  end if;
  insert into inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
    values ('CHECK-204', 'CHECK 204 ' || gen_random_uuid(), 'ชิ้น', 5, 10) returning id into v_item;
  insert into stock_lots (item_id, qty_received, qty_remaining, unit_cost) values (v_item, 5, 5, 10);
  insert into stock_issues (issue_no, issue_target) values ('CHECK-204-' || gen_random_uuid(), 'office') returning id into v_issue;
  insert into stock_issue_items (issue_id, item_id, quantity, unit_cost) values (v_issue, v_item, 2, 10);
  perform public._finalize_stock_issue_posting(v_issue);
  if not exists (select 1 from stock_issues s join journal_entry_lines l on l.journal_entry_id = s.journal_entry_id
                  where s.id = v_issue and l.debit = 20
                    and l.account_id = (select account_id from accounting_account_roles where role_key = 'office_supplies_expense')) then
    raise exception 'FAIL 2: office issue not booked to the role account';
  end if;

  -- 205
  if v_last > v_day then raise exception 'SKIP 205 (204 passed): depreciation is posted beyond today (%)', v_last; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_acc, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into company_assets (asset_code, asset_name, category, purchase_date, start_use_date, purchase_cost, status)
    values ('CHECK-205-' || gen_random_uuid(), 'CHECK 205', 'CHECK', v_day, v_day, 1000, 'in_use') returning id into v_asset;
  begin
    update company_assets set status = 'disposed' where id = v_asset;
    raise exception 'FAIL 3: disposed without a journal';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin
    perform public.dispose_asset(v_asset, v_day, 1000, 300, 100, v_n, 700, v_money, v_loss);
    raise exception 'FAIL 4: a gain was booked to an expense account';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin
    perform public.dispose_asset(v_asset, v_day, 1000, 300, 100, v_n + 1, 700, v_money, v_gain);
    raise exception 'FAIL 5: stale page accepted';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;

  perform public.dispose_asset(v_asset, v_day, 1000, 300, 100, v_n, 700, v_money, v_gain);
  select disposal_journal_entry_id into v_jv from company_assets where id = v_asset and status = 'disposed' and disposal_date = v_day;
  select sum(debit) - sum(credit), count(*) into v_bal, v_cnt from journal_entry_lines where journal_entry_id = v_jv;
  if v_jv is null or v_bal <> 0 or v_cnt <> 6 then raise exception 'FAIL 6: journal % balance % lines %', v_jv, v_bal, v_cnt; end if;
  if not exists (select 1 from journal_entry_lines where journal_entry_id = v_jv and account_id = v_gain and credit = 100) then
    raise exception 'FAIL 7: gain is not 100';
  end if;
  if not exists (select 1 from journal_entries where id = v_jv and accounting_status = 'อนุมัติแล้ว') then raise exception 'FAIL 8: journal not approved'; end if;
  begin
    update company_assets set status = 'in_use' where id = v_asset;
    raise exception 'FAIL 9: put back in use without reversing the journal';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin
    delete from company_assets where id = v_asset;
    raise exception 'FAIL 10: disposed asset deleted';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;

  perform public.cancel_asset_disposal(v_asset, 'check');
  if not exists (select 1 from company_assets where id = v_asset and status = 'in_use' and disposal_journal_entry_id is null and disposal_date is null) then
    raise exception 'FAIL 11: asset not back in use';
  end if;
  if (select sum(l.debit) - sum(l.credit) from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
       where j.reference_id = v_asset and j.accounting_status = 'อนุมัติแล้ว' and l.account_id = v_gain) <> 0 then
    raise exception 'FAIL 12: ledger not back to zero';
  end if;

  perform public.dispose_asset(v_asset, v_day, 1000, 300, 100, v_n, 0, null, v_loss); -- scrapped after a cancel
  if not exists (select 1 from company_assets a join journal_entry_lines l on l.journal_entry_id = a.disposal_journal_entry_id
                  where a.id = v_asset and l.account_id = v_loss and l.debit = 600) then
    raise exception 'FAIL 13: loss is not 600';
  end if;

  reset role;
  raise exception 'OK: all 204/205 checks passed';
end $$;
