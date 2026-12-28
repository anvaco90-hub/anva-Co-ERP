-- Checks for migration 229. Run in the SQL Editor after 229. Needs one vendor, one stock item and the accounts 1110-02, 2110-01, 1170-01.
-- Expected result: ERROR "OK: all 229 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_vendor uuid := (select id from public.vendors limit 1);
  v_item uuid := (select id from public.inventory_items limit 1);
  v_key constant text := 'delivery-notes/2031-01/00000000-0000-0000-0000-000000000229-slip.pdf';
  v_po uuid;
  v_pay jsonb;
  r record;
begin
  if v_vendor is null or v_item is null then raise exception 'SKIP: needs a vendor and a stock item'; end if;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  v_pay := jsonb_build_object('cash_bank_account_code','1110-02','ap_trade_code','2110-01','advance_deposit_code','1170-01',
    'wht_account_code','2120-02','payment_channel','1110-02','method_label','โอนเงิน','company_bank_code','1110-02',
    'total_payable',1070,'payment_stage','deposit','is_pre_receipt_deposit',true);
  v_po := (public.save_purchase_order(null, null, null, v_vendor,
    jsonb_build_array(jsonb_build_object('item_id', v_item, 'item_name', 'ZZ slip check', 'quantity', 10, 'unit', 'ชุด', 'unit_price', 100)),
    '{"total_amount":1000,"grand_total":1070,"vat_rate":7,"vat_amount":70,"net_amount":1070}'::jsonb)->>'id')::uuid;

  -- 1: a reference and a slip are both kept
  perform public.pay_po_ap('PO', v_po, 100, '2031-01-05', 0,
    v_pay || jsonb_build_object('slip_reference_no', 'REF-229', 'attachment_url', v_key));
  select * into r from payment_transactions where document_id = v_po and payment_date = '2031-01-05';
  if r.slip_reference_no is distinct from 'REF-229' or r.slip_keys is distinct from jsonb_build_array(v_key) then
    raise exception 'FAIL 1: % / %', r.slip_reference_no, r.slip_keys;
  end if;

  -- 2: a slip without a reference: the page sends the key in both fields
  perform public.pay_po_ap('PO', v_po, 100, '2031-01-06', 100,
    v_pay || jsonb_build_object('slip_reference_no', v_key, 'attachment_url', v_key));
  select * into r from payment_transactions where document_id = v_po and payment_date = '2031-01-06';
  if r.slip_reference_no is not null or r.slip_keys is distinct from jsonb_build_array(v_key) then
    raise exception 'FAIL 2: % / %', r.slip_reference_no, r.slip_keys;
  end if;

  -- 3: a reference without a slip
  perform public.pay_po_ap('PO', v_po, 100, '2031-01-07', 200,
    v_pay || jsonb_build_object('slip_reference_no', 'REF-3', 'attachment_url', null));
  select * into r from payment_transactions where document_id = v_po and payment_date = '2031-01-07';
  if r.slip_reference_no is distinct from 'REF-3' or r.slip_keys is distinct from '[]'::jsonb then
    raise exception 'FAIL 3: % / %', r.slip_reference_no, r.slip_keys;
  end if;

  raise exception 'OK: all 229 checks passed';
end $$;
