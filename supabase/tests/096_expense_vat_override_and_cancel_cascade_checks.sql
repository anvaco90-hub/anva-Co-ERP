-- Checks for migration 096 (VAT override, asset disposal, PO cancel cascade).
-- Run the whole file in the Supabase SQL editor after 096. Needs one live PO-linked expense.
-- It runs in ONE statement that always ends by raising an exception, so every test row is rolled back.
-- Success = the error message "OK: all 096 checks passed (test data rolled back)".

create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return '';
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  items jsonb := '[{"item_name":"TEST-096","quantity":1,"unit_price":1000}]';
  gross jsonb := '[{"item_name":"TEST-096","quantity":1,"unit_price":1070}]';
  v_e expenses%rowtype;
  v_msg text;
  v_po uuid;
  v_exp uuid;
begin
  -- check1: VAT-excluded keeps the typed VAT and the journal balances
  v_e := create_expense('{"tax_type":"vat_excluded","vat_override":"70.05"}', items);
  if v_e.vat_amount <> 70.05 or v_e.subtotal <> 1000 or v_e.total_amount <> 1070.05 then
    raise exception 'check1: % / % / %', v_e.subtotal, v_e.vat_amount, v_e.total_amount;
  end if;
  if (select sum(debit) - sum(credit) from journal_entry_lines where journal_entry_id = v_e.journal_entry_id) <> 0 then
    raise exception 'check1: journal not balanced';
  end if;

  -- check2: update_expense keeps it too; VAT-included keeps the gross
  v_e := update_expense(v_e.id, '{"tax_type":"vat_included","vat_override":"70.05"}', gross);
  if v_e.vat_amount <> 70.05 or v_e.subtotal <> 999.95 or v_e.total_amount <> 1070 then
    raise exception 'check2: % / % / %', v_e.subtotal, v_e.vat_amount, v_e.total_amount;
  end if;

  -- check3: more than 1 baht off, or no VAT at all, is refused
  v_msg := pg_temp.err(format('select create_expense(%L, %L)', '{"tax_type":"vat_excluded","vat_override":"72"}', items));
  if v_msg not like '%เกิน 1 บาท%' then raise exception 'check3a: got [%]', v_msg; end if;
  v_msg := pg_temp.err(format('select create_expense(%L, %L)', '{"tax_type":"vat_exempt","vat_override":"1"}', items));
  if v_msg not like '%ไม่มี VAT%' then raise exception 'check3b: got [%]', v_msg; end if;

  v_msg := pg_temp.err(format('select create_expense(%L, %L)', jsonb_build_object('po_id', gen_random_uuid(), 'vat_override', 70), items));
  if v_msg = '' then raise exception 'check3c: PO-linked override accepted'; end if;

  -- check4: cancelling the EXP disposes its asset
  insert into company_assets (asset_code, asset_name, category, status, source_expense_id)
  values ('TEST-096', 'TEST-096', 'TEST', 'in_use', v_e.id);
  perform cancel_expense(v_e.id, 'TEST-096');
  if (select status from company_assets where asset_code = 'TEST-096') <> 'disposed' then
    raise exception 'check4: asset still live';
  end if;

  -- check5: cancelling a PO cancels its EXP
  select po_id, id into v_po, v_exp from expenses where po_id is not null and status <> 'ยกเลิก' limit 1;
  if v_po is null then raise exception 'setup: need a live PO-linked expense'; end if;
  update purchase_orders set status = 'cancelled' where id = v_po;
  if (select status || '/' || accounting_status from expenses where id = v_exp) <> 'ยกเลิก/ยกเลิก' then
    raise exception 'check5: EXP still live';
  end if;

  raise exception 'OK: all 096 checks passed (test data rolled back)';
end $$;
