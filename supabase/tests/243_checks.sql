-- Checks for migration 243. Run the whole file in the SQL Editor after 243. Needs one active admin user.
-- Expected result: ERROR "OK: all 243 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_vendor uuid;
  v_po uuid;
  v_new_po uuid;
  v_exp uuid;
  v_msg text;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  insert into vendors (vendor_code, vendor_name) values ('CHECK-243', 'CHECK 243') returning id into v_vendor;
  insert into purchase_orders (po_no, vendor_id, status, vat_amount, total_amount) values ('CHECK-243-1', v_vendor, 'open', 7, 100) returning id into v_po;
  insert into purchase_orders (po_no, vendor_id, status, vat_amount, total_amount) values ('CHECK-243-2', v_vendor, 'open', 7, 100) returning id into v_new_po;
  insert into expenses (expense_no, description, subtotal, vat_amount, total_amount) values ('CHECK-243-3', 'CHECK', 100, 7, 107) returning id into v_exp;

  set local role authenticated;
  perform set_input_vat_filing(array[v_po], array[v_exp], '2026-11');

  -- 1. a filed document refuses another month, and the new one in the same call stays unmarked
  v_msg := '';
  begin perform set_input_vat_filing(array[v_new_po, v_po], '{}', '2026-12'); exception when raise_exception then v_msg := sqlerrm; end;
  if v_msg not like 'CHECK-243-1 %ต้องยกเลิกการยื่นก่อน' then raise exception 'FAIL 1: a filed PO moved (%)', v_msg; end if;
  v_msg := '';
  begin perform set_input_vat_filing(array[v_new_po], array[v_exp], '2026-12'); exception when raise_exception then v_msg := sqlerrm; end;
  if v_msg not like 'CHECK-243-3 %ต้องยกเลิกการยื่นก่อน' then raise exception 'FAIL 1: a filed expense moved (%)', v_msg; end if;
  if exists (select 1 from purchase_orders where id = v_new_po and tax_filing_month is not null)
     or (select tax_filing_month from purchase_orders where id = v_po) is distinct from '2026-11'
     or (select tax_filing_month from expenses where id = v_exp) is distinct from '2026-11' then
    raise exception 'FAIL 1: a refused call changed a month';
  end if;

  -- 2. the same month again is fine; unmark, then another month is fine
  perform set_input_vat_filing(array[v_po], array[v_exp], '2026-11');
  perform set_input_vat_filing(array[v_po], array[v_exp], null);
  perform set_input_vat_filing(array[v_po], array[v_exp], '2026-12');
  if (select tax_filing_month from purchase_orders where id = v_po) is distinct from '2026-12'
     or (select tax_filing_month from expenses where id = v_exp) is distinct from '2026-12' then
    raise exception 'FAIL 2: not moved after unmarking';
  end if;
  reset role;

  raise exception 'OK: all 243 checks passed';
end $$;
