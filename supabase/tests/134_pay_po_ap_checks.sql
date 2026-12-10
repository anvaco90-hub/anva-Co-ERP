-- pay_po_ap checks (migrations 133 + 134). Run in the SQL Editor of project uvtwigedoqnjevamcvre. Rolls back (ends with raise exception RESULT).
-- Before 133/134 every case reports FAIL(function does not exist); after them every case must report ok.
-- Uses an existing vendor and the account codes 1110-02, 2110-01, 1170-01, 2120-02, 5250-01 from the live chart.
do $$
declare
  v_out text := '';
  v_vendor uuid;
  v_po uuid;
  v_ap uuid;
  v_r jsonb;
  v_n int;
  v_paid numeric;
  v_st text;
  v_pay jsonb;
  v_d numeric;
  v_c numeric;
  v_contact uuid;
  v_desc text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select id into v_vendor from vendors limit 1;
  select id into v_contact from contacts limit 1;
  v_pay := jsonb_build_object('cash_bank_account_code','1110-02','ap_trade_code','2110-01','advance_deposit_code','1170-01',
    'wht_account_code','2120-02','payment_stage','full','payment_channel','1110-02','method_label','โอนเงิน','company_bank_code','1110-02','total_payable',1000);

  -- 1 full payment, PO without AP rows
  begin
    insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, status) values ('ZZT-1', v_vendor, 1000, 1000, 'open') returning id into v_po;
    v_r := public.pay_po_ap('PO', v_po, 1000, '2031-01-05', 0, v_pay);
    select deposit_paid_amount, payment_status into v_paid, v_st from purchase_orders where id = v_po;
    select count(*) into v_n from payment_transactions where document_id = v_po;
    select sum(debit), sum(credit) into v_d, v_c from journal_entry_lines where journal_entry_id = (v_r->>'jv_id')::uuid;
    select accounting_status, description into v_st, v_desc from journal_entries where id = (v_r->>'jv_id')::uuid;
    v_out := v_out || format(E'\n1 full: paid=%s jv=%s tx=%s dr=%s cr=%s %s', v_paid, v_st, v_n, v_d, v_c,
      case when v_paid = 1000 and v_st = 'อนุมัติแล้ว' and v_n = 1 and v_d = v_c and v_desc like '%ผ่าน โอนเงิน%' then 'ok' else 'FAIL(' || v_desc || ')' end);
  exception when others then v_out := v_out || E'\n1 full: FAIL(' || sqlerrm || ')'; end;

  -- 2 partial then closing payment, PO with AP row
  begin
    insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, status) values ('ZZT-2', v_vendor, 1000, 1000, 'open') returning id into v_po;
    insert into accounts_payable (ap_no, po_id, vendor_name, due_date, total_debt, paid_amount, remaining_amount, status)
      values ('ZZT-AP2', v_po, 'ZZ test', '2031-02-01', 1000, 0, 1000, 'pending') returning id into v_ap;
    perform public.pay_po_ap('PO', v_po, 400, '2031-01-05', 0, v_pay);
    perform public.pay_po_ap('PO', v_po, 600, '2031-01-05', 400, v_pay);
    select deposit_paid_amount, payment_status into v_paid, v_st from purchase_orders where id = v_po;
    -- trg_sync_po_to_ap resets total_debt to the value received (0 here) on every PO update, so only the paid amount is checked
    select paid_amount into v_d from accounts_payable where id = v_ap;
    select count(*) into v_n from payment_transactions where document_id = v_po;
    v_out := v_out || format(E'\n2 partial+close: po_paid=%s ap_paid=%s tx=%s %s', v_paid, v_d, v_n,
      case when v_paid = 1000 and v_d = 1000 and v_n = 2 then 'ok' else 'FAIL' end);
  exception when others then v_out := v_out || E'\n2 partial+close: FAIL(' || sqlerrm || ')'; end;

  -- 3 overpay refused
  begin
    insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, status) values ('ZZT-3', v_vendor, 1000, 1000, 'open') returning id into v_po;
    perform public.pay_po_ap('PO', v_po, 1001, '2031-01-05', 0, v_pay);
    v_out := v_out || E'\n3 overpay: FAIL(was accepted)';
  exception when others then
    v_out := v_out || E'\n3 overpay: ' || case when sqlerrm like '%เกินยอดค้างชำระ%' then 'ok' else 'FAIL(' || sqlerrm || ')' end;
  end;

  -- 4 stale expected paid refused
  begin
    insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, status) values ('ZZT-4', v_vendor, 1000, 1000, 'open') returning id into v_po;
    perform public.pay_po_ap('PO', v_po, 100, '2031-01-05', 5, v_pay);
    v_out := v_out || E'\n4 stale: FAIL(was accepted)';
  exception when others then
    v_out := v_out || E'\n4 stale: ' || case when sqlerrm like 'paid total changed%' then 'ok' else 'FAIL(' || sqlerrm || ')' end;
  end;

  -- 5 cancelled PO refused
  begin
    insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, status) values ('ZZT-5', v_vendor, 1000, 1000, 'cancelled') returning id into v_po;
    perform public.pay_po_ap('PO', v_po, 100, '2031-01-05', 0, v_pay);
    v_out := v_out || E'\n5 cancelled: FAIL(was accepted)';
  exception when others then
    v_out := v_out || E'\n5 cancelled: ' || case when sqlerrm like '%ถูกยกเลิกแล้ว%' then 'ok' else 'FAIL(' || sqlerrm || ')' end;
  end;

  -- 6 WHT payment: tax_records row, JV balanced
  begin
    insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, status) values ('ZZT-6', v_vendor, 1000, 1000, 'open') returning id into v_po;
    v_r := public.pay_po_ap('PO', v_po, 970, '2031-01-05', 0,
      v_pay || jsonb_build_object('contact_id',v_contact,'wht_amount',30,'wht_rate',3,'wht_form_type','WHT_53','wht_tax_type','WHT_53','tax_base_amount',1000));
    select count(*) into v_n from tax_records where journal_entry_id = (v_r->>'jv_id')::uuid and wht_amount = 30 and status = 'รอยื่นภาษี';
    select sum(debit), sum(credit) into v_d, v_c from journal_entry_lines where journal_entry_id = (v_r->>'jv_id')::uuid;
    v_out := v_out || format(E'\n6 wht: tax_records=%s dr=%s cr=%s %s', v_n, v_d, v_c, case when v_n = 1 and v_d = v_c and v_d = 1000 then 'ok' else 'FAIL' end);
  exception when others then v_out := v_out || E'\n6 wht: FAIL(' || sqlerrm || ')'; end;

  -- 6b WHT payment without any payee contact refused, nothing left behind
  begin
    insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, status) values ('ZZT-6B', v_vendor, 1000, 1000, 'open') returning id into v_po;
    perform public.pay_po_ap('PO', v_po, 970, '2031-01-05', 0, v_pay || jsonb_build_object('wht_amount',30,'wht_rate',3,'wht_form_type','WHT_53','wht_tax_type','WHT_53','tax_base_amount',1000));
    v_out := v_out || E'\n6b wht no contact: FAIL(was accepted)';
  exception when others then
    select count(*) into v_n from payment_transactions where document_id = v_po;
    v_out := v_out || E'\n6b wht no contact: ' || case when sqlerrm like '%ไม่พบผู้รับเงิน%' and v_n = 0 then 'ok' else 'FAIL(' || sqlerrm || ')' end;
  end;

  -- 7 negative WHT refused
  begin
    insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, status) values ('ZZT-7', v_vendor, 1000, 1000, 'open') returning id into v_po;
    perform public.pay_po_ap('PO', v_po, 100, '2031-01-05', 0, v_pay || jsonb_build_object('wht_amount', -5));
    v_out := v_out || E'\n7 negative wht: FAIL(was accepted)';
  exception when others then
    v_out := v_out || E'\n7 negative wht: ' || case when sqlerrm like '%ไม่ติดลบ%' then 'ok' else 'FAIL(' || sqlerrm || ')' end;
  end;

  -- 8 unbalanced JV refused (pre-receipt deposit with a deposit to clear), nothing left behind
  begin
    insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, status) values ('ZZT-8', v_vendor, 1000, 1000, 'open') returning id into v_po;
    perform public.pay_po_ap('PO', v_po, 100, '2031-01-05', 0, v_pay || jsonb_build_object('is_pre_receipt_deposit', true, 'deposit_to_clear', 50));
    v_out := v_out || E'\n8 unbalanced: FAIL(was accepted)';
  exception when others then
    select count(*) into v_n from payment_transactions where document_id = v_po;
    v_out := v_out || E'\n8 unbalanced: ' || case when sqlerrm like '%ไม่สมดุล%' and v_n = 0 then 'ok' else 'FAIL(' || sqlerrm || ')' end;
  end;

  -- 9 pre-receipt deposit, no AP rows
  begin
    insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, status) values ('ZZT-9', v_vendor, 1000, 1000, 'open') returning id into v_po;
    perform public.pay_po_ap('PO', v_po, 300, '2031-01-05', 0, v_pay || jsonb_build_object('is_pre_receipt_deposit', true, 'payment_stage', 'deposit'));
    select deposit_paid_amount, payment_status into v_paid, v_st from purchase_orders where id = v_po;
    v_out := v_out || format(E'\n9 pre-receipt: paid=%s status=%s %s', v_paid, v_st, case when v_paid = 300 and v_st = 'จ่ายมัดจำแล้ว' then 'ok' else 'FAIL' end);
  exception when others then v_out := v_out || E'\n9 pre-receipt: FAIL(' || sqlerrm || ')'; end;

  -- 10 AP document, partly then fully
  begin
    insert into accounts_payable (ap_no, vendor_name, due_date, total_debt, paid_amount, remaining_amount, status)
      values ('ZZT-AP10', 'ZZ test', '2031-02-01', 500, 0, 500, 'pending') returning id into v_ap;
    perform public.pay_po_ap('AP', v_ap, 200, '2031-01-05', 0, v_pay || jsonb_build_object('total_payable', 500));
    select status into v_st from accounts_payable where id = v_ap;
    v_out := v_out || E'\n10a ap partial: ' || case when v_st = 'partial' then 'ok' else 'FAIL(' || v_st || ')' end;
    perform public.pay_po_ap('AP', v_ap, 300, '2031-01-05', 200, v_pay || jsonb_build_object('total_payable', 500));
    select status, paid_amount into v_st, v_paid from accounts_payable where id = v_ap;
    v_out := v_out || E'\n10b ap full: ' || case when v_st = 'paid' and v_paid = 500 then 'ok' else 'FAIL(' || v_st || ' ' || v_paid || ')' end;
  exception when others then v_out := v_out || E'\n10 ap: FAIL(' || sqlerrm || ')'; end;

  -- 11 caller without purchasing rights refused
  begin
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    insert into purchase_orders (po_no, vendor_id, total_amount, grand_total, status) values ('ZZT-11', v_vendor, 1000, 1000, 'open') returning id into v_po;
    perform public.pay_po_ap('PO', v_po, 100, '2031-01-05', 0, v_pay);
    v_out := v_out || E'\n11 no role: FAIL(was accepted)';
  exception when others then
    v_out := v_out || E'\n11 no role: ' || case when sqlerrm like '%ไม่มีสิทธิ์%' then 'ok' else 'check(' || sqlerrm || ')' end;
  end;

  raise exception 'RESULT:%', v_out;
end $$;
