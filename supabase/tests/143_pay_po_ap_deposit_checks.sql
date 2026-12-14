-- pay_po_ap deposit_to_clear check (migration 143). Run in the SQL Editor of project uvtwigedoqnjevamcvre. Rolls back (ends with raise exception RESULT).
-- Needs one vendor and one stock item. PO 10 x 100 (net 1,070): deposit 321 before receipt, receipt of 10 clears it, then a payment that
-- asks to clear 321 again must be refused, and one with 0 must go through.
do $$
declare
  v_out text := '';
  v_vendor uuid;
  v_item uuid;
  v_po uuid;
  v_poi uuid;
  v_pay jsonb;
  v_n int;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select id into v_vendor from vendors limit 1;
  select id into v_item from inventory_items limit 1;
  v_pay := jsonb_build_object('cash_bank_account_code','1110-02','ap_trade_code','2110-01','advance_deposit_code','1170-01',
    'wht_account_code','2120-02','payment_channel','1110-02','method_label','โอนเงิน','company_bank_code','1110-02','total_payable',1070);
  v_po := (public.save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_item, 'item_name', 'ZZ dep check', 'quantity', 10, 'unit', 'ชุด', 'unit_price', 100)),
    '{"total_amount":1000,"grand_total":1070,"vat_rate":7,"vat_amount":70,"net_amount":1070}'::jsonb)->>'id')::uuid;
  select id into v_poi from purchase_order_items where po_id = v_po;

  perform public.pay_po_ap('PO', v_po, 321, '2031-01-05', 0, v_pay || '{"payment_stage":"deposit","is_pre_receipt_deposit":true}'::jsonb);
  begin -- 1 clearing before any receipt: the deposit is still there, so 321 is allowed to be asked, but 400 is not
    perform public.pay_po_ap('PO', v_po, 100, '2031-01-05', 321, v_pay || '{"payment_stage":"installment","deposit_to_clear":400}'::jsonb);
    v_out := v_out || E'\n1 clear 400 with 321 held: FAIL (accepted)';
  exception when others then
    v_out := v_out || E'\n1 clear 400 with 321 held: ' || case when sqlerrm like '%เกินมัดจำคงค้าง%' then 'ok (refused)' else 'FAIL(' || sqlerrm || ')' end;
  end;

  perform public.confirm_goods_receipt(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_poi, 'item_id', v_item, 'item_name', 'ZZ dep check', 'unit', 'ชุด', 'qty_received', 10, 'unit_cost', 100, 'raw_unit_price', 100)));
  begin -- 2 the receipt cleared the deposit: asking again is refused
    perform public.pay_po_ap('PO', v_po, 749, '2031-01-06', 321, v_pay || '{"payment_stage":"remaining","deposit_to_clear":321}'::jsonb);
    v_out := v_out || E'\n2 clear 321 again after the receipt: FAIL (accepted)';
  exception when others then
    v_out := v_out || E'\n2 clear 321 again after the receipt: ' || case when sqlerrm like '%เกินมัดจำคงค้าง%' then 'ok (refused)' else 'FAIL(' || sqlerrm || ')' end;
  end;

  begin -- 3 the same payment with 0 to clear goes through
    perform public.pay_po_ap('PO', v_po, 749, '2031-01-06', 321, v_pay || '{"payment_stage":"remaining","deposit_to_clear":0}'::jsonb);
    select count(*) into v_n from payment_transactions where document_id = v_po;
    v_out := v_out || format(E'\n3 clear 0: payments=%s %s', v_n, case when v_n = 2 then 'ok' else 'FAIL' end);
  exception when others then v_out := v_out || E'\n3 clear 0: FAIL(' || sqlerrm || ')'; end;
  raise exception 'RESULT:%', v_out;
end $$;
