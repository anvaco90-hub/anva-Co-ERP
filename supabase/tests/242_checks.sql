-- Checks for migration 242. Run the whole file in the SQL Editor after 242. Needs one active admin user.
-- Expected result: ERROR "OK: all 242 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_vendor uuid;
  v_po uuid;
  v_exp uuid;
  v_linked uuid;
  v_novat uuid;
  v_gone uuid;
  v_id uuid;
  v_msg text;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  insert into vendors (vendor_code, vendor_name) values ('CHECK-242', 'CHECK 242') returning id into v_vendor;
  insert into purchase_orders (po_no, vendor_id, status, vat_amount, total_amount) values ('CHECK-242', v_vendor, 'open', 7, 100) returning id into v_po;
  insert into expenses (expense_no, description, subtotal, vat_amount, total_amount) values ('CHECK-242-1', 'CHECK', 100, 7, 107) returning id into v_exp;
  insert into expenses (expense_no, description, subtotal, vat_amount, total_amount, po_id) values ('CHECK-242-2', 'CHECK', 100, 7, 107, v_po) returning id into v_linked;
  insert into expenses (expense_no, description, subtotal, vat_amount, total_amount) values ('CHECK-242-3', 'CHECK', 100, 0, 100) returning id into v_novat;
  insert into expenses (expense_no, description, subtotal, vat_amount, total_amount, status) values ('CHECK-242-4', 'CHECK', 100, 7, 107, 'ยกเลิก') returning id into v_gone;

  -- 1. one bad expense refuses the whole call: the good ones stay unmarked
  set local role authenticated;
  foreach v_id in array array[v_linked, v_novat, v_gone, gen_random_uuid()] loop
    v_msg := '';
    begin perform set_input_vat_filing(array[v_po], array[v_exp, v_id], '2026-12'); exception when raise_exception then v_msg := sqlerrm; end;
    if v_msg not like 'ยื่นภาษีไม่ได้%' then raise exception 'FAIL 1: a bad expense was accepted (%)', v_msg; end if;
  end loop;
  if exists (select 1 from purchase_orders where id = v_po and tax_filing_month is not null)
     or exists (select 1 from expenses where id = v_exp and tax_filing_month is not null) then
    raise exception 'FAIL 1: a refused call left marks behind';
  end if;
  v_msg := '';
  begin perform set_input_vat_filing('{}', array[v_exp], '2026-13'); exception when raise_exception then v_msg := sqlerrm; end;
  if v_msg not like '%เดือนที่ยื่นภาษีไม่ถูกต้อง%' then raise exception 'FAIL 1: month 13 was accepted (%)', v_msg; end if;

  -- 2. both kinds together
  if set_input_vat_filing(array[v_po], array[v_exp], '2026-12') <> 2 then raise exception 'FAIL 2: wrong count'; end if;
  reset role;
  if (select tax_filing_month from purchase_orders where id = v_po) is distinct from '2026-12'
     or not exists (select 1 from expenses where id = v_exp and tax_filing_month = '2026-12' and tax_filed_at is not null and tax_filed_by = v_uid) then
    raise exception 'FAIL 2: not marked';
  end if;

  -- 3. a filed expense: no cancel, no change of VAT or base; the invoice number is still open
  v_msg := '';
  begin update expenses set status = 'ยกเลิก' where id = v_exp; exception when raise_exception then v_msg := sqlerrm; end;
  if v_msg not like '%ยกเลิกไม่ได้%' then raise exception 'FAIL 3: a filed expense was cancelled (%)', v_msg; end if;
  v_msg := '';
  begin update expenses set vat_amount = 8 where id = v_exp; exception when raise_exception then v_msg := sqlerrm; end;
  if v_msg not like '%แก้ยอด%' then raise exception 'FAIL 3: the VAT of a filed expense changed (%)', v_msg; end if;
  v_msg := '';
  begin update expenses set subtotal = 90 where id = v_exp; exception when raise_exception then v_msg := sqlerrm; end;
  if v_msg not like '%แก้ยอด%' then raise exception 'FAIL 3: the base of a filed expense changed (%)', v_msg; end if;
  update expenses set vendor_tax_invoice_no = 'INV-242' where id = v_exp;

  -- 4. after unmarking, both are open again
  set local role authenticated;
  if set_input_vat_filing(array[v_po], array[v_exp], null) <> 2 then raise exception 'FAIL 4: wrong count'; end if;
  reset role;
  if exists (select 1 from expenses where id = v_exp and (tax_filing_month is not null or tax_filed_at is not null or tax_filed_by is not null))
     or exists (select 1 from purchase_orders where id = v_po and tax_filing_month is not null) then
    raise exception 'FAIL 4: still marked';
  end if;
  update expenses set vat_amount = 8 where id = v_exp;
  update expenses set status = 'ยกเลิก' where id = v_exp;

  -- 5. rights
  if has_function_privilege('anon', 'public.set_input_vat_filing(uuid[], uuid[], text)', 'EXECUTE') then raise exception 'FAIL 5: open to anon'; end if;
  update profiles set role = 'store' where id = v_uid;
  v_msg := '';
  set local role authenticated;
  begin perform set_input_vat_filing('{}', '{}', '2026-12'); exception when insufficient_privilege then v_msg := 'refused'; end;
  reset role;
  if v_msg <> 'refused' then raise exception 'FAIL 5: the store role can file'; end if;

  raise exception 'OK: all 242 checks passed';
end $$;
