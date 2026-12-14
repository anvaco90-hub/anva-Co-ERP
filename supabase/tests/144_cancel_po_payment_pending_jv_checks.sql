-- cancel_po_payment with a still-pending payment JV (migration 144): the JV is just cancelled, no reversal.
-- Run in the SQL Editor of project uvtwigedoqnjevamcvre. Rolls back (ends with raise exception RESULT).
-- The page cannot produce this state (pay_po_ap approves its JV), so the JV is set back to pending here.
-- Needs one vendor and one stock item. PO 10 x 100 (net 1,070), deposit 321.
do $$
declare
  v_out text := '';
  v_vendor uuid;
  v_item uuid;
  v_po uuid;
  v_pt uuid;
  v_jv uuid;
  v_n int;
  v_st text;
  v_pst text;
  v_paid numeric;
  v_rem numeric;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select id into v_vendor from vendors limit 1;
  select id into v_item from inventory_items limit 1;
  v_po := (public.save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_item, 'item_name', 'ZZ cancel check', 'quantity', 10, 'unit', 'ชุด', 'unit_price', 100)),
    '{"total_amount":1000,"grand_total":1070,"vat_rate":7,"vat_amount":70,"net_amount":1070}'::jsonb)->>'id')::uuid;
  perform public.pay_po_ap('PO', v_po, 321, '2031-01-05', 0,
    '{"cash_bank_account_code":"1110-02","ap_trade_code":"2110-01","advance_deposit_code":"1170-01","wht_account_code":"2120-02","payment_channel":"1110-02","method_label":"โอนเงิน","company_bank_code":"1110-02","total_payable":1070,"payment_stage":"deposit","is_pre_receipt_deposit":true}'::jsonb);
  select id, journal_entry_id into v_pt, v_jv from payment_transactions where document_id = v_po;
  update journal_entries set accounting_status = 'รอดำเนินการ' where id = v_jv;

  perform public.cancel_po_payment(v_pt, 'test');

  select accounting_status into v_st from journal_entries where id = v_jv;
  v_out := v_out || format(E'\n1 payment JV status: %s %s', v_st, case when v_st = 'ยกเลิก' then 'ok' else 'FAIL' end);
  select count(*) into v_n from journal_entries where reference_type = 'PAY' and reference_id = v_po and id <> v_jv;
  v_out := v_out || format(E'\n2 reversal JVs: %s %s', v_n, case when v_n = 0 then 'ok' else 'FAIL' end);
  select status into v_st from payment_transactions where id = v_pt;
  select payment_status, deposit_paid_amount, remaining_amount into v_pst, v_paid, v_rem from purchase_orders where id = v_po;
  v_out := v_out || format(E'\n3 payment %s, PO %s paid %s remaining %s %s', v_st, v_pst, v_paid, v_rem,
    case when v_st = 'cancelled' and v_pst = 'รอชำระเงิน' and v_paid = 0 and v_rem = 1070 then 'ok' else 'FAIL' end);
  select count(*) into v_n from accounts_payable where po_id = v_po and coalesce(status, '') <> 'cancelled' and coalesce(paid_amount, 0) <> 0;
  v_out := v_out || format(E'\n4 AP rows still showing paid: %s %s', v_n, case when v_n = 0 then 'ok' else 'FAIL' end);
  raise exception 'RESULT:%', v_out;
end $$;
