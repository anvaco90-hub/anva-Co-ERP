-- credit_notes cap trigger (migration 140). Run in the SQL Editor of project uvtwigedoqnjevamcvre. Rolls back (ends with raise exception RESULT).
-- Needs one active tax invoice (tax_receipts, status 'ออกแล้ว') with at least 10 baht of creditable amount left.
do $$
declare
  v_out text := '';
  v_r record;
  v_left numeric;
  v_cn uuid;
begin
  select * into v_r from tax_receipts where status = 'ออกแล้ว' and total_amount > 10 order by created_at desc limit 1;
  select v_r.total_amount - coalesce(sum(total_amount), 0) into v_left from credit_notes where tax_receipt_id = v_r.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก';
  v_out := v_out || format(E'\ninvoice %s total %s creditable %s', v_r.receipt_no, v_r.total_amount, v_left);

  begin -- 1 over the cap is refused
    insert into credit_notes (cn_no, invoice_id, tax_receipt_id, subtotal, vat_amount, total_amount, status)
      values ('ZZ-CAP-1', v_r.billing_id, v_r.id, v_left + 1, 0, v_left + 1, 'ออกแล้ว');
    v_out := v_out || E'\n1 over cap: FAIL (accepted)';
  exception when check_violation then v_out := v_out || E'\n1 over cap: ok (refused)';
            when others then v_out := v_out || E'\n1 over cap: FAIL(' || sqlerrm || ')'; end;

  begin -- 2 exactly the remaining amount is accepted, then one baht more is refused
    insert into credit_notes (cn_no, invoice_id, tax_receipt_id, subtotal, vat_amount, total_amount, status)
      values ('ZZ-CAP-2', v_r.billing_id, v_r.id, v_left, 0, v_left, 'ออกแล้ว') returning id into v_cn;
    v_out := v_out || E'\n2 exact remaining: ok';
    begin
      insert into credit_notes (cn_no, invoice_id, tax_receipt_id, subtotal, vat_amount, total_amount, status)
        values ('ZZ-CAP-3', v_r.billing_id, v_r.id, 1, 0, 1, 'ออกแล้ว');
      v_out := v_out || E'\n3 one more baht: FAIL (accepted)';
    exception when check_violation then v_out := v_out || E'\n3 one more baht: ok (refused)'; end;
    -- 4 cancelled CN does not count, and cancelling is allowed
    update credit_notes set status = 'ยกเลิก' where id = v_cn;
    insert into credit_notes (cn_no, invoice_id, tax_receipt_id, subtotal, vat_amount, total_amount, status)
      values ('ZZ-CAP-4', v_r.billing_id, v_r.id, v_left, 0, v_left, 'ออกแล้ว');
    v_out := v_out || E'\n4 cancel frees the cap: ok';
  exception when others then v_out := v_out || E'\n2-4: FAIL(' || sqlerrm || ')'; end;
  raise exception 'RESULT:%', v_out;
end $$;
