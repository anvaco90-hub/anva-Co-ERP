-- Phase 2: BL / INV posting reads its accounts from accounting_account_roles (acct_role, 057) instead of
-- hardcoded COA codes. Defaults seed the same codes, so posting is unchanged until a role is re-pointed.
-- Functions are copied verbatim from their latest definition; only the code lookups change:
--   on_sales_invoice_status_change  <- 053   create_tax_receipt <- 051   create_cash_tax_receipt <- 053
-- create_billing_note / cancel_sales_document / sales_billing_void_journal hold no account codes and are not
-- redefined: voids and reversals copy account_id from the original JV lines, so posted documents never read roles.
-- sales_billing_account_id stays for the receive (cash/bank) account chosen per document.
-- Idempotent. Needs 051, 052, 053, 057.

-- Revenue role keys are named by use (defaults = the codes 051/053 hardcoded):
--   revenue_legacy 4110-01 = legacy BL rows (is_legacy), revenue_project 4110-02 = QT/sale type other than
--   'product' (project), revenue_product 4120-01 = QT/sale type 'product'.
-- Known limitation (accepted): create_tax_receipt clears AR (ar_trade) and moves undue VAT (output_vat_undue)
-- using the role's account at INV time, not the account on the BL's JV. If either role is re-pointed between
-- a BL and its INV, that document's AR / undue VAT will not net to zero on one account.
insert into public.accounting_account_roles (role_key, label, account_id, required_category)
select r.role_key, r.label, a.id, r.cat
from (values
  ('ar_trade', 'ลูกหนี้การค้า', '1130-01', 'Asset'),
  ('wht_receivable', 'ภาษีถูกหัก ณ ที่จ่าย', '1160-01', 'Asset'),
  ('output_vat', 'ภาษีขาย', '2130-01', 'Liability'),
  ('output_vat_undue', 'ภาษีขายยังไม่ถึงกำหนด', '2130-02', 'Liability'),
  ('revenue_legacy', 'รายได้ใบวางบิลระบบเดิม (legacy)', '4110-01', 'Revenue'),
  ('revenue_project', 'รายได้งานโครงการ/ติดตั้ง', '4110-02', 'Revenue'),
  ('revenue_product', 'รายได้จากการขายสินค้า', '4120-01', 'Revenue')
) as r(role_key, label, code, cat)
join public.chart_of_accounts a on a.account_code = r.code
  and a.account_category = r.cat and coalesce(a.is_active, true)
on conflict (role_key) do nothing;

-- ------------------------------------------------------------------------------
-- BL trigger (from 053)
-- ------------------------------------------------------------------------------
create or replace function public.on_sales_invoice_status_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ar_id uuid;
  v_rev_id uuid;
  v_vat_id uuid;
  v_jv_id uuid;
  v_doc_date date;
  v_subtotal numeric(15,2);
  v_vat numeric(15,2);
  v_total numeric(15,2);
  v_contact uuid;
  v_qt_type text;
  v_vat_inv boolean;
  v_legacy boolean := coalesce(new.is_legacy, false);
begin
  if new.status = 'รอเก็บเงิน' and (tg_op = 'INSERT' or old.status is distinct from 'รอเก็บเงิน')
     -- legacy rows post only on insert or the draft transition (not e.g. CN-cancel restoring รอเก็บเงิน)
     and (not v_legacy or tg_op = 'INSERT' or old.status = 'ฉบับร่าง') then
    if exists (select 1 from journal_entries where reference_type = 'INV' and reference_id = new.id) then
      return new;
    end if;

    select coalesce((select type from quotations where id = new.quotation_id), new.sale_type) into v_qt_type;
    v_vat_inv := not v_legacy and coalesce(new.vat_point = 'inv', false);

    v_ar_id := acct_role('ar_trade');
    v_rev_id := acct_role(case when v_legacy then 'revenue_legacy'
                               when v_qt_type = 'product' then 'revenue_product' else 'revenue_project' end);
    v_vat_id := acct_role(case when v_vat_inv then 'output_vat_undue' else 'output_vat' end);

    v_doc_date := coalesce(new.issue_date, current_date);
    v_subtotal := round(coalesce(new.subtotal, 0), 2);
    v_vat := round(coalesce(new.vat_amount, 0), 2);
    v_total := round(coalesce(new.total_amount, v_subtotal + v_vat), 2);
    v_contact := coalesce(new.contact_id, new.customer_id);

    insert into journal_entries (
      entry_no, entry_date, reference_type, reference_id, project_id,
      description, accounting_status, created_by
    ) values (
      generate_journal_entry_no(v_doc_date, 'JV'), v_doc_date, 'INV', new.id, new.project_id,
      'ตั้งลูกหนี้การค้าและบันทึกรายได้ตามใบแจ้งหนี้ ' || new.invoice_no,
      'รอดำเนินการ', new.created_by
    ) returning id into v_jv_id;

    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_ar_id, v_contact, v_total, 0, 'ลูกหนี้การค้า - ' || new.invoice_no);

    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_rev_id, v_contact, 0, v_subtotal, 'รายได้จากงานรับเหมา/ขาย - ' || new.invoice_no);

    if v_vat > 0 then
      insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
      values (v_jv_id, v_vat_id, v_contact, 0, v_vat,
        case when v_vat_inv then 'ภาษีขายยังไม่ถึงกำหนด - ' else 'ภาษีขาย - ' end || new.invoice_no);

      if not v_vat_inv then
        insert into tax_records (
          tax_type, tax_month, tax_year, document_date, document_no,
          contact_id, project_id, base_amount, vat_amount, status, journal_entry_id
        ) values (
          'OUTPUT_VAT', extract(month from v_doc_date)::int, extract(year from v_doc_date)::int,
          v_doc_date, new.invoice_no, v_contact, new.project_id, v_subtotal, v_vat, 'รอยื่นภาษี', v_jv_id
        );
      end if;
    end if;
  end if;

  return new;
end;
$$;

-- ------------------------------------------------------------------------------
-- INV from BL (from 051)
-- ------------------------------------------------------------------------------
create or replace function public.create_tax_receipt(
  p_billing_id uuid,
  p_issue_date date,
  p_received_date date,
  p_receive_account_code text,
  p_wht_rate numeric,
  p_slip_keys jsonb,
  p_notes text
) returns public.tax_receipts
language plpgsql security definer set search_path = public as $$
declare
  v_bl sales_invoices%rowtype;
  v_inv tax_receipts%rowtype;
  v_jv_id uuid;
  v_recv_id uuid;
  v_ar_id uuid;
  v_wht_id uuid;
  v_sub numeric(15,2);
  v_vat numeric(15,2);
  v_total numeric(15,2);
  v_wht_rate numeric := coalesce(p_wht_rate, 0);
  v_wht numeric(15,2);
  v_net numeric(15,2);
  v_contact uuid;
  v_vat_inv boolean;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ออกใบเสร็จ';
  end if;
  if p_slip_keys is null or jsonb_typeof(p_slip_keys) <> 'array' or jsonb_array_length(p_slip_keys) = 0 then
    raise exception 'ต้องแนบสลิปอย่างน้อย 1 ไฟล์';
  end if;
  if p_issue_date is null or p_received_date is null then
    raise exception 'กรุณาระบุวันที่ออกเอกสารและวันที่รับเงิน';
  end if;
  if v_wht_rate < 0 or v_wht_rate > 100 then
    raise exception 'อัตราหัก ณ ที่จ่ายไม่ถูกต้อง';
  end if;
  if p_receive_account_code is null
     or not (p_receive_account_code like '1110-%' or p_receive_account_code like '1120-%') then
    raise exception 'บัญชีรับเงินไม่ถูกต้อง';
  end if;

  select * into v_bl from sales_invoices where id = p_billing_id for update;
  if not found then
    raise exception 'ไม่พบใบวางบิล';
  end if;
  if v_bl.status = 'ยกเลิก' then
    raise exception 'BL ถูกยกเลิกแล้ว';
  end if;
  if exists (select 1 from tax_receipts where billing_id = p_billing_id and status <> 'ยกเลิก') then
    raise exception 'BL นี้ออกใบเสร็จแล้ว';
  end if;
  -- AR must have been posted by the BL and not partly settled by the old receipt flow
  if v_bl.status <> 'รอเก็บเงิน' then
    raise exception 'BL ต้องอยู่สถานะรอเก็บเงิน';
  end if;
  if coalesce(v_bl.paid_amount, 0) > 0 then
    raise exception 'BL นี้มีการรับชำระบางส่วนแล้ว';
  end if;
  -- a legacy CN (keyed on the BL) already credited AR: crediting the full total again would double count
  if exists (select 1 from credit_notes where invoice_id = v_bl.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก')
     or coalesce(v_bl.remaining_amount, v_bl.total_amount) <> v_bl.total_amount then
    raise exception 'BL นี้มีใบลดหนี้แล้ว ออกใบเสร็จไม่ได้';
  end if;

  v_recv_id := sales_billing_account_id(p_receive_account_code);
  v_ar_id := acct_role('ar_trade');
  v_wht_id := acct_role('wht_receivable');

  -- same as computeReceiptAmounts (src/lib/salesDocuments.js)
  v_sub := round(coalesce(v_bl.subtotal, 0), 2);
  v_vat := round(coalesce(v_bl.vat_amount, 0), 2);
  v_total := round(coalesce(v_bl.total_amount, 0), 2);
  v_wht := round(v_sub * v_wht_rate / 100, 2);
  v_net := v_total - v_wht;
  v_contact := coalesce(v_bl.contact_id, v_bl.customer_id);
  v_vat_inv := coalesce(v_bl.vat_point = 'inv', false) and not coalesce(v_bl.is_legacy, false);

  insert into tax_receipts (
    receipt_no, billing_id, quotation_id, customer_id, contact_id, project_id,
    issue_date, received_date, receive_account_code,
    subtotal, vat_rate, vat_amount, total_amount, wht_rate, wht_amount, net_received,
    slip_keys, status, created_by, notes
  ) values (
    next_monthly_doc_no('IV', p_issue_date), v_bl.id, v_bl.quotation_id, v_bl.customer_id, v_bl.contact_id, v_bl.project_id,
    p_issue_date, p_received_date, p_receive_account_code,
    v_sub, coalesce(v_bl.vat_rate, 7), v_vat, v_total, v_wht_rate, v_wht, v_net,
    p_slip_keys, 'ออกแล้ว', auth.uid(), p_notes
  ) returning * into v_inv;

  insert into journal_entries (
    entry_no, entry_date, reference_type, reference_id, project_id,
    description, accounting_status, created_by
  ) values (
    generate_journal_entry_no(p_issue_date, 'JV'), p_issue_date, 'RC', v_inv.id, v_bl.project_id,
    'รับชำระเงินตามใบเสร็จ ' || v_inv.receipt_no || ' (ใบแจ้งหนี้ ' || v_bl.invoice_no || ')',
    'รอดำเนินการ', auth.uid()
  ) returning id into v_jv_id;

  if v_net > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_recv_id, v_contact, v_net, 0, 'รับชำระเงิน - ' || v_inv.receipt_no);
  end if;
  if v_wht > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_wht_id, v_contact, v_wht, 0, 'ภาษีถูกหัก ณ ที่จ่าย - ' || v_inv.receipt_no);
  end if;
  insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
  values (v_jv_id, v_ar_id, v_contact, 0, v_total, 'ล้างลูกหนี้การค้า - ' || v_bl.invoice_no);

  if v_vat_inv and v_vat > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role('output_vat_undue'), v_contact, v_vat, 0, 'โอนภาษีขายยังไม่ถึงกำหนด - ' || v_inv.receipt_no);
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role('output_vat'), v_contact, 0, v_vat, 'ภาษีขาย - ' || v_inv.receipt_no);

    insert into tax_records (
      tax_type, tax_month, tax_year, document_date, document_no,
      contact_id, project_id, base_amount, vat_amount, status, journal_entry_id
    ) values (
      'OUTPUT_VAT', extract(month from p_issue_date)::int, extract(year from p_issue_date)::int,
      p_issue_date, v_inv.receipt_no, v_contact, v_bl.project_id, v_sub, v_vat, 'รอยื่นภาษี', v_jv_id
    );
  end if;

  update tax_receipts set journal_entry_id = v_jv_id where id = v_inv.id returning * into v_inv;

  update sales_invoices
  set status = 'เก็บเงินแล้ว', paid_amount = total_amount, remaining_amount = 0
  where id = v_bl.id;

  return v_inv;
end;
$$;

-- ------------------------------------------------------------------------------
-- Cash INV without BL (from 053)
-- ------------------------------------------------------------------------------
create or replace function public.create_cash_tax_receipt(
  p_header jsonb,
  p_items jsonb,
  p_receive_account_code text,
  p_wht_rate numeric,
  p_slip_keys jsonb
) returns public.tax_receipts
language plpgsql security definer set search_path = public as $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb);
  v_inv tax_receipts%rowtype;
  v_jv_id uuid;
  v_issue date := nullif(h->>'issue_date', '')::date;
  v_received date := nullif(h->>'received_date', '')::date;
  v_sale_type text := nullif(h->>'sale_type', '');
  v_tax_type text := coalesce(nullif(h->>'tax_type', ''), 'vat_excluded');
  v_vat_rate numeric := coalesce(nullif(h->>'vat_rate', '')::numeric, 7);
  v_discount numeric := coalesce(nullif(h->>'discount_amount', '')::numeric, 0);
  v_wht_rate numeric := coalesce(p_wht_rate, 0);
  v_sub numeric; v_vat numeric; v_total numeric; v_wht numeric; v_net numeric;
  v_contact uuid := coalesce(nullif(h->>'contact_id', '')::uuid, nullif(h->>'customer_id', '')::uuid);
  v_project uuid := nullif(h->>'project_id', '')::uuid;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ออกใบเสร็จ';
  end if;
  if p_slip_keys is null or jsonb_typeof(p_slip_keys) <> 'array' or jsonb_array_length(p_slip_keys) = 0 then
    raise exception 'ต้องแนบสลิปอย่างน้อย 1 ไฟล์';
  end if;
  if v_issue is null or v_received is null then
    raise exception 'กรุณาระบุวันที่ออกเอกสารและวันที่รับเงิน';
  end if;
  if v_wht_rate < 0 or v_wht_rate > 100 then
    raise exception 'อัตราหัก ณ ที่จ่ายไม่ถูกต้อง';
  end if;
  if p_receive_account_code is null
     or not (p_receive_account_code like '1110-%' or p_receive_account_code like '1120-%') then
    raise exception 'บัญชีรับเงินไม่ถูกต้อง';
  end if;
  if coalesce(btrim(h->>'customer_name'), '') = '' then raise exception 'กรุณาเลือกลูกค้า'; end if;
  if v_sale_type is null then raise exception 'กรุณาเลือกประเภทงาน'; end if;
  perform sales_doc_check_items(p_items);

  select t.subtotal, t.vat_amount, t.total_amount, t.wht_amount into v_sub, v_vat, v_total, v_wht
  from sales_doc_totals(p_items, v_tax_type, v_vat_rate, v_discount, v_wht_rate) t;
  if v_total <= 0 then raise exception 'ยอดใบเสร็จต้องมากกว่า 0'; end if;
  v_net := v_total - v_wht;

  insert into tax_receipts (
    receipt_no, billing_id, quotation_id, customer_id, contact_id, project_id,
    issue_date, received_date, receive_account_code,
    customer_name, customer_tax_id, customer_address, customer_branch, sale_type, tax_type, discount_amount,
    subtotal, vat_rate, vat_amount, total_amount, wht_rate, wht_amount, net_received,
    slip_keys, status, created_by, notes
  ) values (
    next_monthly_doc_no('IV', v_issue), null, null,
    nullif(h->>'customer_id', '')::uuid, nullif(h->>'contact_id', '')::uuid, v_project,
    v_issue, v_received, p_receive_account_code,
    btrim(h->>'customer_name'), nullif(h->>'customer_tax_id', ''), nullif(h->>'customer_address', ''),
    nullif(h->>'customer_branch', ''), v_sale_type, v_tax_type, v_discount,
    v_sub, case when v_tax_type = 'vat_exempt' then 0 else v_vat_rate end, v_vat, v_total, v_wht_rate, v_wht, v_net,
    p_slip_keys, 'ออกแล้ว', auth.uid(), nullif(h->>'notes', '')
  ) returning * into v_inv;

  insert into tax_receipt_items (tax_receipt_id, seq, item_id, item_code, item_name, description,
                                 quantity, unit, unit_price, discount_percent, total_amount)
  select v_inv.id, e.ord::int, nullif(e.val->>'item_id', '')::uuid, nullif(e.val->>'item_code', ''),
         btrim(e.val->>'item_name'), nullif(e.val->>'description', ''),
         (e.val->>'quantity')::numeric, nullif(e.val->>'unit', ''), coalesce((e.val->>'unit_price')::numeric, 0),
         coalesce((e.val->>'discount_percent')::numeric, 0), sales_doc_line_total(e.val)
  from jsonb_array_elements(p_items) with ordinality as e(val, ord);

  insert into journal_entries (
    entry_no, entry_date, reference_type, reference_id, project_id,
    description, accounting_status, created_by
  ) values (
    generate_journal_entry_no(v_issue, 'JV'), v_issue, 'RC', v_inv.id, v_project,
    'ขายเงินสดตามใบกำกับภาษี/ใบเสร็จ ' || v_inv.receipt_no,
    'รอดำเนินการ', auth.uid()
  ) returning id into v_jv_id;

  if v_net > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, sales_billing_account_id(p_receive_account_code), v_contact, v_net, 0, 'รับเงินขายสด - ' || v_inv.receipt_no);
  end if;
  if v_wht > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role('wht_receivable'), v_contact, v_wht, 0, 'ภาษีถูกหัก ณ ที่จ่าย - ' || v_inv.receipt_no);
  end if;
  if v_sub > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role(case when v_sale_type = 'product' then 'revenue_product' else 'revenue_project' end),
            v_contact, 0, v_sub, 'รายได้จากงานรับเหมา/ขาย - ' || v_inv.receipt_no);
  end if;
  if v_vat > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role('output_vat'), v_contact, 0, v_vat, 'ภาษีขาย - ' || v_inv.receipt_no);
    insert into tax_records (
      tax_type, tax_month, tax_year, document_date, document_no,
      contact_id, project_id, base_amount, vat_amount, status, journal_entry_id
    ) values (
      'OUTPUT_VAT', extract(month from v_issue)::int, extract(year from v_issue)::int,
      v_issue, v_inv.receipt_no, v_contact, v_project, v_sub, v_vat, 'รอยื่นภาษี', v_jv_id
    );
  end if;

  update tax_receipts set journal_entry_id = v_jv_id where id = v_inv.id returning * into v_inv;
  return v_inv;
end;
$$;

notify pgrst, 'reload schema';
