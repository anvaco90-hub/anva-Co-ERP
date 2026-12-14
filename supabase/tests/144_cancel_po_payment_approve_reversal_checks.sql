-- cancel_po_payment approves its reversal JV (migration 144). Run in the SQL Editor of project uvtwigedoqnjevamcvre. Rolls back (ends with raise exception RESULT).
-- Needs one vendor and one stock item. PO 10 x 100 (net 1,070), deposit 321 paid, then the payment is cancelled.
do $$
declare
  v_out text := '';
  v_vendor uuid;
  v_item uuid;
  v_po uuid;
  v_pay jsonb;
  v_pt uuid;
  v_jv uuid;
  v_n int;
  v_st text;
  v_dr numeric;
  v_cr numeric;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select id into v_vendor from vendors limit 1;
  select id into v_item from inventory_items limit 1;
  v_pay := jsonb_build_object('cash_bank_account_code','1110-02','ap_trade_code','2110-01','advance_deposit_code','1170-01',
    'wht_account_code','2120-02','payment_channel','1110-02','method_label','โอนเงิน','company_bank_code','1110-02','total_payable',1070);
  v_po := (public.save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_item, 'item_name', 'ZZ cancel check', 'quantity', 10, 'unit', 'ชุด', 'unit_price', 100)),
    '{"total_amount":1000,"grand_total":1070,"vat_rate":7,"vat_amount":70,"net_amount":1070}'::jsonb)->>'id')::uuid;
  perform public.pay_po_ap('PO', v_po, 321, '2031-01-05', 0, v_pay || '{"payment_stage":"deposit","is_pre_receipt_deposit":true}'::jsonb);
  select id, journal_entry_id into v_pt, v_jv from payment_transactions where document_id = v_po;
  select accounting_status into v_st from journal_entries where id = v_jv;
  v_out := v_out || E'\n0 payment JV status: ' || v_st;

  perform public.cancel_po_payment(v_pt, 'test');
  select count(*) into v_n from journal_entries where reference_type = 'PAY' and reference_id = v_po and accounting_status = 'อนุมัติแล้ว' and description like 'กลับรายการ%';
  v_out := v_out || format(E'\n1 approved reversal JVs: %s %s', v_n, case when v_n = 1 then 'ok' else 'FAIL' end);
  select count(*) into v_n from journal_entries where reference_type = 'PAY' and reference_id = v_po and accounting_status = 'รอดำเนินการ';
  v_out := v_out || format(E'\n2 pending JVs left: %s %s', v_n, case when v_n = 0 then 'ok' else 'FAIL' end);
  select coalesce(sum(l.debit),0), coalesce(sum(l.credit),0) into v_dr, v_cr
  from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
  where j.reference_type = 'PAY' and j.reference_id = v_po and j.accounting_status = 'อนุมัติแล้ว';
  v_out := v_out || format(E'\n3 approved JVs of the PO net to zero by account: Dr %s Cr %s %s', v_dr, v_cr, case when v_dr = v_cr and v_dr = 642 then 'ok' else 'FAIL' end);
  raise exception 'RESULT:%', v_out;
end $$;
