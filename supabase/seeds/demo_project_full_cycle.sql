-- =====================================================================================
-- Demo project DEMO-2569-001: one project through the whole chain, start to finish.
-- Target: dev only (uvtwigedoqnjevamcvre). Run the whole file once in the SQL Editor.
--
-- Every money step calls the same RPC the app calls, so stock lots, JVs, AP, VAT and
-- receipts are posted by the database exactly as when a user clicks through the pages.
-- The script acts as the first active admin in profiles (request.jwt.claims), so the RPC
-- role checks and created_by columns see a real user.
--
-- Chain:
--   1 project            6 GR (stock in, JV, input VAT, AP)
--   2 budget by category 7 pay AP (pay_po_ap)
--   3 BOQ                8 issue stock to the project + approve
--   4 QT + 3 installments 9 project expense (subcontract labour) + pay
--   5 PR -> PO           10 BL per installment -> tax receipt (paid in full)
--                        11 project status = completed
--
-- Idempotent: stops with a notice if DEMO-2569-001 already exists. All-or-nothing: one
-- transaction, any RPC error rolls everything back.
-- shortcut: no removal script. Posted docs are guarded (159/164); remove the demo through
--   the app's cancel flows, or ask for a reversal script if needed.
-- =====================================================================================
begin;

do $$
declare
  v_admin uuid;
  v_project uuid;
  v_vendor uuid;
  v_boq uuid;
  v_qt uuid;
  v_pr uuid;
  v_po jsonb;
  v_po_id uuid;
  v_po_no text;
  v_items jsonb;
  v_issue uuid;
  v_exp public.expenses;
  v_pay_acct uuid;
  v_inst record;
  v_bl public.sales_invoices;
  v_sub numeric;
  v_vat numeric;
  v_qt_total constant numeric := 321000.00;   -- 300,000 + VAT 7%
begin
  if exists (select 1 from public.projects where project_code = 'DEMO-2569-001') then
    raise notice 'DEMO-2569-001 already exists, nothing to do';
    return;
  end if;

  select id into v_admin from public.profiles where role = 'admin' and is_active order by full_name limit 1;
  if v_admin is null then raise exception 'no active admin in profiles'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  -- 1 project --------------------------------------------------------------------------
  insert into public.projects (project_code, project_name, client_name, customer_name, site_address,
                               budget_total, contract_amount, start_date, end_date, status)
  values ('DEMO-2569-001', 'โซลาร์รูฟท็อป 10 kWp โรงงานเดโม่ (โครงการตัวอย่าง)',
          'บริษัท เดโม่ แมนูแฟคเจอริ่ง จำกัด', 'บริษัท เดโม่ แมนูแฟคเจอริ่ง จำกัด',
          '99 ถ.พหลโยธิน ต.ตลิ่งชัน อ.เมือง จ.สระบุรี 18000',
          200000, 300000, current_date - 30, current_date, 'in_progress')
  returning id into v_project;

  -- 2 budget by category ---------------------------------------------------------------
  insert into public.project_budget_items (project_id, category, budgeted_amount) values
    (v_project, 'ค่าวัสดุ', 145000),
    (v_project, 'ค่าแรง', 45000),
    (v_project, 'ค่าใช้จ่ายอื่น', 10000);

  -- 3 BOQ ------------------------------------------------------------------------------
  insert into public.boqs (boq_no, title, project_id, customer_name, system_size_kwp, status,
                           total_material_cost, total_labor_cost, total_cost, markup_percent, markup_amount,
                           grand_total, created_by)
  values ('BOQ-DEMO-001', 'BOQ โซลาร์รูฟท็อป 10 kWp', v_project, 'บริษัท เดโม่ แมนูแฟคเจอริ่ง จำกัด', 10, 'approved',
          140000, 40000, 180000, 66.67, 120000, 300000, v_admin)
  returning id into v_boq;

  insert into public.boq_items (boq_id, category, item_name, quantity, unit, material_unit_cost, labor_unit_cost,
                                total_material_cost, total_labor_cost, total_amount, sort_order) values
    (v_boq, 'แผงโซล่าเซลล์', 'แผงโซลาร์ 550W Mono', 20, 'แผง', 4500, 0, 90000, 0, 90000, 1),
    (v_boq, 'อินเวอร์เตอร์', 'อินเวอร์เตอร์ 10kW 3 เฟส', 1, 'เครื่อง', 45000, 0, 45000, 0, 45000, 2),
    (v_boq, 'สายไฟและอุปกรณ์', 'สาย PV 4 sq.mm.', 200, 'เมตร', 25, 0, 5000, 0, 5000, 3),
    (v_boq, 'ค่าแรงติดตั้ง', 'ค่าแรงติดตั้งระบบ', 1, 'งาน', 0, 40000, 0, 40000, 40000, 4);

  -- 4 QT with 3 installments (30 / 40 / 30 %), approved --------------------------------
  insert into public.quotations (quotation_no, issue_date, quotation_date, customer_name, customer_address,
                                 customer_branch, project_id, boq_id, type, tax_type, vat_rate, vat_point,
                                 subtotal, after_discount, vat_amount, total_amount, grand_total,
                                 payment_plan, status, created_by, issued_by, issued_at)
  values ('QT-DEMO-001', current_date - 30, current_date - 30, 'บริษัท เดโม่ แมนูแฟคเจอริ่ง จำกัด',
          '99 ถ.พหลโยธิน ต.ตลิ่งชัน อ.เมือง จ.สระบุรี 18000', 'สำนักงานใหญ่', v_project, v_boq,
          'project', 'vat_excluded', 7, 'inv',
          300000, 300000, 21000, 300000, v_qt_total, 'installments', 'approved', v_admin, v_admin, now())
  returning id into v_qt;

  insert into public.quotation_items (quotation_id, item_name, quantity, unit, unit_price, total_amount, sort_order)
  values (v_qt, 'ติดตั้งระบบโซลาร์รูฟท็อป 10 kWp ครบชุด', 1, 'งาน', 300000, 300000, 1);

  insert into public.quotation_installments (quotation_id, seq, label, amount_type, amount_value) values
    (v_qt, 1, 'มัดจำเริ่มงาน', 'percent', 30),
    (v_qt, 2, 'ติดตั้งแผงและอินเวอร์เตอร์เสร็จ', 'percent', 40),
    (v_qt, 3, 'ส่งมอบงาน', 'percent', 30);

  -- vendor (reused if a previous run left it) ------------------------------------------
  select id into v_vendor from public.vendors where vendor_code = 'V-DEMO-001';
  if v_vendor is null then
    insert into public.vendors (vendor_code, vendor_name, tax_id, address, payment_terms)
    values ('V-DEMO-001', 'บริษัท เดโม่ โซลาร์ ซัพพลาย จำกัด', '0105500000001', 'กรุงเทพมหานคร', 'credit_30')
    returning id into v_vendor;
  end if;

  -- 5 PR -> PO -------------------------------------------------------------------------
  v_pr := public.save_purchase_requisition(null, v_project, 'ขอซื้อวัสดุโครงการตัวอย่าง',
    '[{"item_name":"แผงโซลาร์ 550W Mono","quantity":20,"unit":"แผง","estimated_price":4500},
      {"item_name":"อินเวอร์เตอร์ 10kW 3 เฟส","quantity":1,"unit":"เครื่อง","estimated_price":45000},
      {"item_name":"สาย PV 4 sq.mm.","quantity":200,"unit":"เมตร","estimated_price":25}]'::jsonb,
    jsonb_build_object('customer_name', 'บริษัท เดโม่ แมนูแฟคเจอริ่ง จำกัด',
                       'custom_project_name', 'DEMO-2569-001 โซลาร์รูฟท็อป 10 kWp โรงงานเดโม่ (โครงการตัวอย่าง)',
                       'suggested_vendor', 'บริษัท เดโม่ โซลาร์ ซัพพลาย จำกัด',
                       'quotation_id', v_qt, 'sales_quotation_no', 'QT-DEMO-001'));

  select jsonb_agg(jsonb_build_object('item_name', item_name, 'quantity', quantity, 'unit', unit,
                                      'price', estimated_price, 'unit_price', estimated_price, 'pr_item_id', id))
  into v_items from public.purchase_requisition_items where pr_id = v_pr;

  v_po := public.save_purchase_order(null, v_pr, v_project, v_vendor, v_items, jsonb_build_object(
    'buyer_name', 'ฝ่ายจัดซื้อ', 'payment_type', 'credit', 'deposit_type', 'none', 'deposit_percent', 0,
    'deposit_amount', 0, 'remaining_amount', 149800, 'payment_channel_requested', 'transfer',
    'payment_status', 'รอชำระเงิน', 'quotation_id', v_qt, 'sales_quotation_no', 'QT-DEMO-001',
    'total_amount', 140000, 'grand_total', 149800, 'tax_type', 'vat_excluded', 'vat_rate', 7,
    'vat_amount', 9800, 'wht_rate', 0, 'wht_amount', 0, 'net_amount', 149800,
    'vendor_tax_invoice_no', 'IV-DEMO-0001', 'tax_invoice_date', current_date - 20,
    'expected_delivery_date', current_date - 20, 'project_id', v_project,
    'customer_name', 'บริษัท เดโม่ แมนูแฟคเจอริ่ง จำกัด',
    'custom_project_name', 'DEMO-2569-001 โซลาร์รูฟท็อป 10 kWp โรงงานเดโม่ (โครงการตัวอย่าง)',
    'custom_vendor_name', 'บริษัท เดโม่ โซลาร์ ซัพพลาย จำกัด'));
  v_po_id := (v_po->>'id')::uuid;
  select po_no into v_po_no from public.purchase_orders where id = v_po_id;
  raise notice 'PO % created', v_po_no;

  -- 6 GR: receive everything ----------------------------------------------------------
  select jsonb_agg(jsonb_build_object('po_item_id', id, 'item_id', item_id, 'item_name', item_name, 'unit', unit,
                                      'qty_received', quantity, 'unit_cost', unit_price, 'raw_unit_price', unit_price))
  into v_items from public.purchase_order_items where po_id = v_po_id;
  perform public.confirm_goods_receipt(v_po_id, v_items);

  -- 7 pay the vendor in full -----------------------------------------------------------
  perform public.pay_po_ap('PO', v_po_id, 149800, current_date - 15, 0, jsonb_build_object(
    'document_no', v_po_no, 'total_payable', 149800, 'payment_stage', 'full',
    'method_label', 'โอนเงิน', 'payment_channel', '1110-02',
    'company_bank_account', '1110-02', 'company_bank_code', '1110-02',
    'transfer_fee', 0, 'slip_reference_no', 'DEMO-SLIP-PO', 'wht_rate', 0, 'wht_amount', 0,
    'tax_base_amount', 0, 'is_pre_receipt_deposit', false, 'deposit_to_clear', 0,
    'vendor_id', v_vendor, 'project_id', v_project, 'cash_bank_account_code', '1110-02',
    'ap_trade_code', '2110-01', 'advance_deposit_code', '1170-01',
    'vendor_name', 'บริษัท เดโม่ โซลาร์ ซัพพลาย จำกัด', 'vendor_tax_id', '0105500000001'));

  -- 8 issue all received stock to the project, then approve ----------------------------
  select jsonb_agg(jsonb_build_object('item_id', item_id, 'quantity', quantity::int))
  into v_items from public.purchase_order_items where po_id = v_po_id;
  v_issue := public.confirm_stock_issue(v_project, v_items, 'เบิกวัสดุติดตั้งโครงการตัวอย่าง',
                                        'project', 'ตัดวัสดุไปใช้', null, true);
  perform public.approve_stock_issue(v_issue);

  -- 9 project expense: subcontract installation labour, then pay ----------------------
  v_exp := public.create_expense(
    jsonb_build_object('expense_date', current_date - 10, 'vendor_id', v_vendor, 'project_id', v_project,
                       'quotation_id', v_qt, 'tax_type', 'vat_excluded', 'vat_rate', 7, 'wht_rate', 0,
                       'expense_category', 'งานก่อสร้างและดำเนินงาน',
                       'description', 'ค่าแรงติดตั้งระบบโซลาร์ (ผู้รับเหมาช่วง)', 'expense_kind', 'general'),
    '[{"item_name":"ค่าแรงติดตั้งระบบโซลาร์ 10 kWp","quantity":1,"unit":"งาน","unit_price":40000,"discount_percent":0}]'::jsonb);

  select id into v_pay_acct from public.company_payment_accounts where kind = 'bank' and is_active order by sort_order limit 1;
  if v_pay_acct is null then raise exception 'no active bank account in company_payment_accounts'; end if;
  perform public.pay_expense(v_exp.id, v_exp.total_amount, current_date - 8, 'transfer', v_pay_acct,
                             'DEMO-SLIP-EXP', null, '[]'::jsonb, null);

  -- 10 BL per installment -> tax receipt (received in full) ---------------------------
  for v_inst in
    -- 30/40/30 % of 321,000 split exactly (96,300 / 128,400 / 96,300), so no rounding remainder
    select q.id, q.seq, q.label, round(v_qt_total * q.amount_value / 100, 2) as amount
    from public.quotation_installments q where q.quotation_id = v_qt order by q.seq
  loop
    v_sub := round(v_inst.amount * 100 / 107, 2);
    v_vat := v_inst.amount - v_sub;
    v_bl := public.create_billing_note(
      jsonb_build_object('quotation_id', v_qt, 'installment_id', v_inst.id, 'installment_seq', v_inst.seq,
                         'project_id', v_project, 'issue_date', current_date - 25 + v_inst.seq * 7,
                         'customer_name', 'บริษัท เดโม่ แมนูแฟคเจอริ่ง จำกัด',
                         'customer_address', '99 ถ.พหลโยธิน ต.ตลิ่งชัน อ.เมือง จ.สระบุรี 18000',
                         'customer_branch', 'สำนักงานใหญ่', 'tax_type', 'vat_excluded', 'sale_type', 'project',
                         'vat_point', 'inv', 'discount_amount', 0, 'subtotal', v_sub, 'vat_rate', 7,
                         'vat_amount', v_vat, 'wht_rate', 0, 'wht_amount', 0, 'total_amount', v_inst.amount),
      jsonb_build_array(jsonb_build_object(
        'item_name', 'งวดที่ ' || v_inst.seq || ' (' || v_inst.label || ') ตามใบเสนอราคา QT-DEMO-001',
        'quantity', 1, 'unit_price', v_sub, 'discount_percent', 0)));
    perform public.create_tax_receipt(v_bl.id, current_date - 24 + v_inst.seq * 7, current_date - 24 + v_inst.seq * 7,
                                      '1110-02', 0, '["demo/slip-receipt.png"]'::jsonb, 'รับชำระงวดที่ ' || v_inst.seq);
  end loop;

  -- 11 close the project ----------------------------------------------------------------
  update public.projects set status = 'completed', updated_at = now() where id = v_project;
  raise notice 'DEMO-2569-001 done: project %, QT %, PO %', v_project, v_qt, v_po_no;
end $$;

commit;
