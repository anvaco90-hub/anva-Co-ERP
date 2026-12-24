-- Checks for migration 217. Run in the SQL Editor after 217. Needs one active accounting user.
-- Expected result: ERROR "OK: all 217 checks passed". Any other message is what failed. Always rolls back.
-- It replaces 214_post_asset_depreciation_checks.sql, which calls the signature that 217 drops.
do $$
declare
  v_acc uuid := (select id from public.profiles where role = 'accounting' and is_active limit 1);
  v_codes text[] := (select array_agg(account_code order by account_code) from (
    select account_code from chart_of_accounts where account_code is not null order by account_code limit 4) c);
  v_a uuid;
  v_b uuid;
  v_no text;
  v_lines jsonb;
  v_before int;
  v_case text;
  v_q uuid;
  v_line uuid;
  v_other uuid := gen_random_uuid();
  r jsonb;
  h jsonb := jsonb_build_object('quotation_no', 'CHECK-217-' || gen_random_uuid(), 'customer_name', 'T', 'issue_date', current_date);
  v_msg text;
begin
  if v_acc is null then raise exception 'SKIP: needs an active accounting user'; end if;
  if cardinality(v_codes) < 4 then raise exception 'SKIP: needs 4 accounts'; end if;
  insert into company_assets (asset_code, asset_name, category, purchase_cost, status) values ('CHECK-217-A-' || gen_random_uuid(), 'A', 'CHECK', 1000, 'in_use') returning id into v_a;
  insert into company_assets (asset_code, asset_name, category, purchase_cost, status) values ('CHECK-217-B-' || gen_random_uuid(), 'B', 'CHECK', 1000, 'disposed') returning id into v_b;
  perform set_config('request.jwt.claims', json_build_object('sub', v_acc, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- two pairs of accounts, one journal
  v_lines := jsonb_build_array(
    jsonb_build_object('code', v_codes[1], 'debit', 60.1, 'credit', 0), jsonb_build_object('code', v_codes[2], 'debit', 40.2, 'credit', 0),
    jsonb_build_object('code', v_codes[3], 'debit', 0, 'credit', 60.1), jsonb_build_object('code', v_codes[4], 'debit', 0, 'credit', 40.2));
  v_no := post_asset_depreciation('1980-01-01', '1980-12-31', v_lines, array[v_a]);
  if not exists (select 1 from journal_entries j where j.entry_no = v_no and j.accounting_status = 'อนุมัติแล้ว'
       and (select count(distinct account_id) = 4 and sum(debit) = 100.3 and sum(credit) = 100.3 from journal_entry_lines where journal_entry_id = j.id))
     or not exists (select 1 from asset_depreciation_postings where posting_no = v_no and total_depreciation = 100.3 and asset_count = 1) then
    raise exception 'FAIL 1: journal does not use the accounts of the lines';
  end if;

  select count(*) into v_before from journal_entries;
  foreach v_case in array array['overlap', 'disposed asset', 'unbalanced', 'unknown account', 'no assets'] loop
    begin
      perform post_asset_depreciation(case v_case when 'overlap' then date '1980-12-01' else '1981-01-01' end, '1981-12-31',
        case v_case when 'unbalanced' then jsonb_set(v_lines, '{0,debit}', '61') when 'unknown account' then jsonb_set(v_lines, '{0,code}', '"NO-SUCH"') else v_lines end,
        case v_case when 'disposed asset' then array[v_a, v_b] when 'no assets' then '{}'::uuid[] else array[v_a] end);
      raise exception 'FAIL 2: accepted: %', v_case;
    exception when raise_exception then
      if sqlerrm like 'FAIL%' then raise; end if;
      v_msg := sqlerrm;
      if v_msg not like (case v_case when 'overlap' then '%ไปแล้ว (กรุณา%' when 'unbalanced' then '%ไม่สมดุล%' when 'unknown account' then '%NO-SUCH%' else '%จำหน่ายหรือลบ%' end) then
        raise exception 'FAIL 2: % refused for another reason: %', v_case, v_msg;
      end if;
    end;
  end loop;
  if (select count(*) from journal_entries) <> v_before then raise exception 'FAIL 3: stray journal left'; end if;

  -- quotation
  r := save_quotation_with_items(null, h || '{"status":"approved"}', '[{"item_name":"A","quantity":1,"unit_price":10,"total_amount":10}]');
  v_q := (r->>'id')::uuid;
  if not exists (select 1 from quotations where id = v_q and status = 'draft' and created_by = v_acc) then raise exception 'FAIL 4: new quotation is not a draft of the user'; end if;
  select id into v_line from quotation_items where quotation_id = v_q;
  perform save_quotation_with_items(v_q, h || jsonb_build_object('status', 'draft', 'created_by', v_other), jsonb_build_array(jsonb_build_object('id', v_line, 'item_name', 'A2', 'quantity', 2)));
  if not exists (select 1 from quotations where id = v_q and created_by = v_acc)
     or not exists (select 1 from quotation_items where id = v_line and item_name = 'A2') then
    raise exception 'FAIL 5: an edit changed the creator or the line id';
  end if;

  update quotations set status = 'cancelled' where id = v_q; -- as the cancel cascade does: updated_at stays
  foreach v_case in array array['status changed', 'empty items', 'new without items', 'no number', 'no customer'] loop
    begin
      perform save_quotation_with_items(
        case when v_case = 'new without items' then null else v_q end,
        case v_case when 'status changed' then h || '{"status":"draft"}' when 'no number' then h || '{"quotation_no":" "}' when 'no customer' then h || '{"customer_name":""}' else h end,
        case v_case when 'empty items' then '[]'::jsonb end);
      raise exception 'FAIL 6: accepted: %', v_case;
    exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  end loop;
  perform save_quotation_with_items(v_q, h, null);
  if not exists (select 1 from quotations where id = v_q and status = 'cancelled')
     or (select count(*) from quotation_items where quotation_id = v_q) <> 1 then raise exception 'FAIL 7: an edit without items changed the status or the lines'; end if;
  reset role;

  if has_function_privilege('anon', 'public.post_asset_depreciation(date, date, jsonb, uuid[])', 'EXECUTE')
     or has_function_privilege('anon', 'public.save_quotation_with_items(uuid, jsonb, jsonb, timestamptz)', 'EXECUTE')
     or to_regprocedure('public.post_asset_depreciation(date, date, numeric, integer)') is not null then
    raise exception 'FAIL 8: anon can run it, or the old depreciation function is still there';
  end if;
  raise exception 'OK: all 217 checks passed';
end $$;
