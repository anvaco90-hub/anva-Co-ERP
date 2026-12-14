-- pay_po_ap AP debt on a part received PO (migration 142). Run in the SQL Editor of project uvtwigedoqnjevamcvre. Rolls back (ends with raise exception RESULT).
-- Needs one vendor and one stock item. PO of 10 x 100 (net 1,070): 6 received (debt 642), pay 300, then the rest is received and paid.
do $$
declare
  v_out text := '';
  v_vendor uuid;
  v_item uuid;
  v_po uuid;
  v_poi uuid;
  v_pay jsonb;
  v_debt numeric;
  v_paid numeric;
  v_rem numeric;
  v_st text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select id into v_vendor from vendors limit 1;
  select id into v_item from inventory_items limit 1;
  v_pay := jsonb_build_object('cash_bank_account_code','1110-02','ap_trade_code','2110-01','advance_deposit_code','1170-01',
    'wht_account_code','2120-02','payment_stage','installment','payment_channel','1110-02','method_label','โอนเงิน','company_bank_code','1110-02','total_payable',1070);
  v_po := (public.save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_item, 'item_name', 'ZZ pay share', 'quantity', 10, 'unit', 'ชุด', 'unit_price', 100)),
    '{"total_amount":1000,"grand_total":1070,"vat_rate":7,"vat_amount":70,"net_amount":1070}'::jsonb)->>'id')::uuid;
  select id into v_poi from purchase_order_items where po_id = v_po;
  perform public.confirm_goods_receipt(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_poi, 'item_id', v_item, 'item_name', 'ZZ pay share', 'unit', 'ชุด', 'qty_received', 6, 'unit_cost', 100, 'raw_unit_price', 100)));

  perform public.pay_po_ap('PO', v_po, 300, '2031-01-05', 0, v_pay);
  select total_debt, paid_amount, remaining_amount, status into v_debt, v_paid, v_rem, v_st from accounts_payable where po_id = v_po;
  v_out := v_out || format(E'\n1 pay 300 with 6 of 10 received: debt %s paid %s remaining %s %s (expect 642 / 300 / 342 / partial) %s', v_debt, v_paid, v_rem, v_st,
    case when v_debt = 642 and v_paid = 300 and v_rem = 342 and v_st = 'partial' then 'ok' else 'FAIL' end);

  perform public.confirm_goods_receipt(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_poi, 'item_id', v_item, 'item_name', 'ZZ pay share', 'unit', 'ชุด', 'qty_received', 4, 'unit_cost', 100, 'raw_unit_price', 100)));
  select total_debt, paid_amount, remaining_amount, status into v_debt, v_paid, v_rem, v_st from accounts_payable where po_id = v_po;
  v_out := v_out || format(E'\n2 after receiving the rest: debt %s paid %s remaining %s (expect 1070 / 300 / 770) %s', v_debt, v_paid, v_rem,
    case when v_debt = 1070 and v_paid = 300 and v_rem = 770 then 'ok' else 'FAIL' end);

  perform public.pay_po_ap('PO', v_po, 770, '2031-01-06', 300, v_pay);
  select total_debt, paid_amount, remaining_amount, status into v_debt, v_paid, v_rem, v_st from accounts_payable where po_id = v_po;
  v_out := v_out || format(E'\n3 pay the last 770: debt %s paid %s remaining %s %s (expect 1070 / 1070 / 0 / paid) %s', v_debt, v_paid, v_rem, v_st,
    case when v_debt = 1070 and v_paid = 1070 and v_rem = 0 and v_st = 'paid' then 'ok' else 'FAIL' end);
  raise exception 'RESULT:%', v_out;
end $$;
