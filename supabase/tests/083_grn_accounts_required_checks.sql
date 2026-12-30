-- Checks for migration 083. Run the whole file in the SQL Editor after 083.
-- Expected result: ERROR "OK: all 083 checks passed (test data rolled back)". The error rolls everything back.
-- Any other message lists what failed. Never run part of this file on its own.
-- It borrows one posted goods receipt, cancels its journal and renames accounts, then rolls all of it back.

do $$
declare
  v_uid uuid;
  v_grn uuid;
  v_jv uuid;
  v_code text;
  v_msg text;
  v_diff numeric;
  v_lines int;
  v_fail text[] := '{}';
begin
  select id into v_uid from public.profiles where role = 'admin' and is_active order by id limit 1;
  if v_uid is null then
    raise exception 'no active admin profile to test with';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  select gr.id into v_grn
  from public.goods_receipts gr
  cross join lateral public.resolve_po_effective_tax(gr.po_id) t
  where gr.po_id is not null and t.eff_vat_rate > 0
    and (select sum(qty_received * coalesce(unit_cost, 0)) from public.goods_receipt_items where grn_id = gr.id) > 0
  order by gr.grn_no desc
  limit 1;
  if v_grn is null then
    raise exception 'no goods receipt with VAT to test with';
  end if;

  if position('can-write-080' in pg_get_functiondef('public.post_goods_receipt_accounting_and_ap(uuid)'::regprocedure)) = 0 then
    v_fail := v_fail || 'the 080 role check is gone'::text;
  end if;

  perform set_config('app.void_journal', 'on', true);  -- allow test cleanup past 164 guard
  update public.journal_entries set accounting_status = 'ยกเลิก'
  where reference_type = 'RI' and reference_id = v_grn;
  update public.goods_receipts set journal_entry_id = null where id = v_grn;

  -- allow the test renames past 164 coa_protect_code (the error at the end rolls this back too)
  if exists (select 1 from pg_trigger where tgname = 'coa_protect_code' and tgrelid = 'public.chart_of_accounts'::regclass) then
    execute 'alter table public.chart_of_accounts disable trigger coa_protect_code';
  end if;
  foreach v_code in array array['1140-01', '1150-01', '2110-01'] loop
    update public.chart_of_accounts set account_code = 'X' || v_code where account_code = v_code;
    v_msg := null;
    begin
      perform public.post_goods_receipt_accounting_and_ap(v_grn);
    exception when others then
      v_msg := sqlerrm;
    end;
    if v_msg is null or position(v_code in v_msg) = 0 then
      v_fail := v_fail || format('missing %s: expected an error naming it, got %s', v_code, coalesce(v_msg, 'no error'));
    end if;
    update public.chart_of_accounts set account_code = v_code where account_code = 'X' || v_code;
  end loop;

  v_jv := public.post_goods_receipt_accounting_and_ap(v_grn);
  select count(*), sum(debit) - sum(credit) into v_lines, v_diff
  from public.journal_entry_lines where journal_entry_id = v_jv;
  -- 101 adds two lines when the PO has an advance to clear
  if exists (select 1 from public.journal_entry_lines l join public.accounting_account_roles a on a.account_id = l.account_id
             where l.journal_entry_id = v_jv and a.role_key = 'advance_deposit') then
    v_lines := v_lines - 2;
  end if;
  if v_jv is null or v_lines <> 3 or v_diff <> 0 then
    v_fail := v_fail || format('with all accounts: expected 3 balanced lines, got %s lines, difference %s', v_lines, v_diff);
  end if;

  if cardinality(v_fail) > 0 then
    raise exception E'083 checks FAILED (% problems):\n%', cardinality(v_fail), array_to_string(v_fail, E'\n');
  end if;
  raise exception 'OK: all 083 checks passed (test data rolled back)';
end $$;
