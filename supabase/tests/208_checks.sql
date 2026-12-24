-- Checks for migration 208. Run in the SQL Editor after 208. Needs one active accounting user.
-- Expected result: ERROR "OK: all 208 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_acc uuid := (select id from public.profiles where role = 'accounting' and is_active limit 1);
  v_asset uuid;
  v_sold uuid;
  v_jv uuid;
  v_set text;
begin
  if v_acc is null then raise exception 'SKIP: needs an active accounting user'; end if;
  -- bought in December 1990, used from January 1991; the posting covers 1990 only
  insert into company_assets (asset_code, asset_name, category, purchase_date, start_use_date, purchase_cost, status, created_at)
    values ('CHECK-208-' || gen_random_uuid(), 'CHECK 208', 'CHECK', '1990-12-20', '1991-01-05', 1000, 'in_use', now() + interval '1 day') returning id into v_asset;
  insert into asset_depreciation_postings (posting_no, period_start, period_end, total_depreciation, asset_count, status, created_at)
    values ('CHECK-208-' || gen_random_uuid(), '1990-01-01', '1990-12-31', 1, 1, 'posted', now() + interval '2 days');
  -- disposed with a journal, registered after every posting
  insert into journal_entries (entry_no, entry_date, source_module, reference_type, description, accounting_status)
    values ('CHECK-208-' || gen_random_uuid(), '1992-01-01', 'manual', 'ADJ', 'CHECK 208', 'รอดำเนินการ') returning id into v_jv;
  insert into company_assets (asset_code, asset_name, category, purchase_date, start_use_date, purchase_cost, status, disposal_date, disposal_journal_entry_id, created_at)
    values ('CHECK-208-' || gen_random_uuid(), 'CHECK 208 sold', 'CHECK', '1991-01-01', '1991-01-01', 1000, 'disposed', '1992-01-01', v_jv, now() + interval '3 days') returning id into v_sold;
  perform set_config('request.jwt.claims', json_build_object('sub', v_acc, 'role', 'authenticated')::text, true);

  set local role authenticated;
  update company_assets set purchase_cost = 1200 where id = v_asset; -- the 1990 posting is before its first use
  begin
    update company_assets set start_use_date = '1990-12-25' where id = v_asset;
    raise exception 'FAIL 1: start date moved into a posted period';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;

  foreach v_set in array array['useful_life_years = 10', 'salvage_value = 50', 'start_use_date = ''1991-06-01''', 'brought_forward_depreciation = 100'] loop
    begin
      execute format('update company_assets set %s where id = $1', v_set) using v_sold;
      raise exception 'FAIL 2: % changed after the disposal', v_set;
    exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  end loop;
  update company_assets set asset_name = 'CHECK 208 b', notes = 'x' where id = v_sold;
  reset role;
  raise exception 'OK: all 208 checks passed';
end $$;
