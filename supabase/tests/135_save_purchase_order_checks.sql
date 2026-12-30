-- save_purchase_order checks (migration 135). Run in the SQL Editor of project uvtwigedoqnjevamcvre. Rolls back (ends with raise exception RESULT).
-- Before 135 every case reports FAIL(function does not exist); after it every case must report ok.
do $$
declare
  v_out text := '';
  v_vendor uuid;
  v_id uuid;
  v_n int;
  v_row purchase_orders%rowtype;
  v_extra jsonb;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select id into v_vendor from vendors limit 1;
  v_extra := jsonb_build_object('buyer_name','ZZ buyer','payment_type','credit','payment_status','รอชำระเงิน','total_amount',200,'grand_total',214,
    'tax_type','vat_excluded','vat_rate',7,'vat_amount',14,'wht_rate',0,'wht_amount',0,'net_amount',214,'notes','ZZ note','customer_name','ZZ cust');

  -- 1 direct PO: header, items and extra fields land together
  begin
    v_id := (public.save_purchase_order(null, null, null, v_vendor,
      '[{"item_name":"ZZ a","quantity":2,"unit":"ชิ้น","unit_price":100}]'::jsonb, v_extra)->>'id')::uuid;
    select * into v_row from purchase_orders where id = v_id;
    select count(*) into v_n from purchase_order_items where po_id = v_id;
    v_out := v_out || format(E'\n1 direct: po_no=%s items=%s total=%s grand=%s buyer=%s %s', v_row.po_no, v_n, v_row.total_amount, v_row.grand_total, v_row.buyer_name,
      case when v_row.po_no is not null and v_n = 1 and v_row.total_amount = 200 and v_row.grand_total = 214 and v_row.buyer_name = 'ZZ buyer' and v_row.pr_id is null then 'ok' else 'FAIL' end);
  exception when others then v_out := v_out || E'\n1 direct: FAIL(' || sqlerrm || ')'; end;

  -- 2 edit: items replaced, extra fields overwrite, missing key clears
  begin
    perform public.save_purchase_order(v_id, null, null, v_vendor,
      '[{"item_name":"ZZ b","quantity":1,"unit":"ชิ้น","unit_price":50}]'::jsonb, jsonb_build_object('buyer_name','ZZ buyer 2','total_amount',50,'grand_total',50));
    select * into v_row from purchase_orders where id = v_id;
    select count(*) into v_n from purchase_order_items where po_id = v_id and item_name = 'ZZ b';
    v_out := v_out || format(E'\n2 edit: b_items=%s buyer=%s notes=%s %s', v_n, v_row.buyer_name, coalesce(v_row.notes, 'null'),
      case when v_n = 1 and v_row.buyer_name = 'ZZ buyer 2' and v_row.notes is null and v_row.total_amount = 50 then 'ok' else 'FAIL' end);
  exception when others then v_out := v_out || E'\n2 edit: FAIL(' || sqlerrm || ')'; end;

  -- 3 empty items refused, nothing left behind
  begin
    select count(*) into v_n from purchase_orders;
    perform public.save_purchase_order(null, null, null, v_vendor, '[]'::jsonb, '{}'::jsonb);
    v_out := v_out || E'\n3 empty items: FAIL(was accepted)';
  exception when others then
    v_out := v_out || E'\n3 empty items: ' || case when sqlerrm like '%อย่างน้อย 1 รายการ%' then 'ok' else 'FAIL(' || sqlerrm || ')' end;
  end;

  -- 4 bad quantity in a direct PO rolls the whole PO back (inner block = savepoint)
  begin
    select count(*) into v_n from purchase_orders where project_id is null and po_no like 'PO%';
    begin
      perform public.save_purchase_order(null, null, null, v_vendor, '[{"item_name":"ZZ c","quantity":0,"unit_price":1}]'::jsonb, '{}'::jsonb);
    exception when others then null; end;
    v_out := v_out || E'\n4 bad qty: ' || case when (select count(*) from purchase_orders where project_id is null and po_no like 'PO%') = v_n then 'ok' else 'FAIL(PO left behind)' end;
  exception when others then v_out := v_out || E'\n4 bad qty: FAIL(' || sqlerrm || ')'; end;

  raise exception 'RESULT:%', v_out;
end $$;
