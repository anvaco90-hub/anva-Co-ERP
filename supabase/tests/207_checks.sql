-- Checks for migration 207. Run in the SQL Editor after 207. Needs one active accounting user.
-- Expected result: ERROR "OK: all 207 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_acc uuid := (select id from public.profiles where role = 'accounting' and is_active limit 1);
  v_asset uuid;
  v_post uuid;
  v_set text;
begin
  if v_acc is null then raise exception 'SKIP: needs an active accounting user'; end if;
  -- far past dates, so no real posting covers the test asset
  insert into company_assets (asset_code, asset_name, category, purchase_date, start_use_date, purchase_cost, status, created_at)
    values ('CHECK-207-' || gen_random_uuid(), 'CHECK 207', 'CHECK', '1990-01-01', '1990-01-01', 1000, 'in_use', now() + interval '1 day') returning id into v_asset;
  perform set_config('request.jwt.claims', json_build_object('sub', v_acc, 'role', 'authenticated')::text, true);

  set local role authenticated;
  update company_assets set purchase_cost = 1200, useful_life_years = 4 where id = v_asset; -- nothing posted yet
  reset role;
  insert into asset_depreciation_postings (posting_no, period_start, period_end, total_depreciation, asset_count, status, created_at)
    values ('CHECK-207-' || gen_random_uuid(), '1990-01-01', '1990-12-31', 1, 1, 'posted', now() + interval '2 days') returning id into v_post;

  set local role authenticated;
  foreach v_set in array array['purchase_cost = 900', 'salvage_value = 50', 'useful_life_years = 10', 'depreciate_enabled = false',
    'start_use_date = ''1990-06-01''', 'brought_forward_depreciation = 100', 'asset_account_code = ''9999-99''', 'accum_depr_account_code = ''9999-99'''] loop
    begin
      execute format('update company_assets set %s where id = $1', v_set) using v_asset;
      raise exception 'FAIL 1: % changed after a posting', v_set;
    exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  end loop;
  update company_assets set asset_name = 'CHECK 207 b', assigned_to = 'x', status = 'inactive', purchase_cost = 1200 where id = v_asset;
  reset role;

  update asset_depreciation_postings set status = 'cancelled' where id = v_post;
  set local role authenticated;
  update company_assets set purchase_cost = 900 where id = v_asset;
  reset role;
  raise exception 'OK: all 207 checks passed';
end $$;
