-- Standalone sales documents: BL / INV issued without a reference document, with their own line items.
-- Spec: docs/superpowers/specs/2026-12-02-sales-docs-standalone-ui-design.md. Idempotent. Needs 050, 051, 052.

-- ------------------------------------------------------------------------------
-- Header columns: customer snapshot + sale type + tax type (used when there is no QT)
-- ------------------------------------------------------------------------------
alter table public.sales_invoices
  add column if not exists sale_type text,
  add column if not exists customer_name text,
  add column if not exists customer_tax_id text,
  add column if not exists customer_address text,
  add column if not exists customer_branch text,
  add column if not exists tax_type text;

alter table public.tax_receipts
  add column if not exists sale_type text,
  add column if not exists customer_name text,
  add column if not exists customer_tax_id text,
  add column if not exists customer_address text,
  add column if not exists customer_branch text,
  add column if not exists tax_type text,
  add column if not exists discount_amount numeric(15,2) default 0;

-- cash sale INV has no BL
alter table public.tax_receipts alter column billing_id drop not null;

alter table public.sales_invoices drop constraint if exists sales_invoices_sale_type_check;
alter table public.sales_invoices add constraint sales_invoices_sale_type_check
  check (sale_type is null or sale_type in ('project', 'product'));
alter table public.sales_invoices drop constraint if exists sales_invoices_tax_type_check;
alter table public.sales_invoices add constraint sales_invoices_tax_type_check
  check (tax_type is null or tax_type in ('vat_included', 'vat_excluded', 'vat_exempt'));
alter table public.tax_receipts drop constraint if exists tax_receipts_sale_type_check;
alter table public.tax_receipts add constraint tax_receipts_sale_type_check
  check (sale_type is null or sale_type in ('project', 'product'));
alter table public.tax_receipts drop constraint if exists tax_receipts_tax_type_check;
alter table public.tax_receipts add constraint tax_receipts_tax_type_check
  check (tax_type is null or tax_type in ('vat_included', 'vat_excluded', 'vat_exempt'));

-- ------------------------------------------------------------------------------
-- Line items
-- ------------------------------------------------------------------------------
create table if not exists public.sales_invoice_items (
  id uuid primary key default gen_random_uuid(),
  billing_id uuid not null references public.sales_invoices(id) on delete cascade,
  seq int not null,
  item_id uuid,
  item_code text,
  item_name text not null,
  description text,
  quantity numeric(12,2) not null check (quantity > 0),
  unit text,
  unit_price numeric(15,2) not null default 0 check (unit_price >= 0),
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  total_amount numeric(15,2) not null default 0,
  created_at timestamptz default now()
);
create index if not exists idx_sales_invoice_items_billing on public.sales_invoice_items (billing_id, seq);

create table if not exists public.tax_receipt_items (
  id uuid primary key default gen_random_uuid(),
  tax_receipt_id uuid not null references public.tax_receipts(id) on delete cascade,
  seq int not null,
  item_id uuid,
  item_code text,
  item_name text not null,
  description text,
  quantity numeric(12,2) not null check (quantity > 0),
  unit text,
  unit_price numeric(15,2) not null default 0 check (unit_price >= 0),
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  total_amount numeric(15,2) not null default 0,
  created_at timestamptz default now()
);
create index if not exists idx_tax_receipt_items_receipt on public.tax_receipt_items (tax_receipt_id, seq);

alter table public.sales_invoice_items enable row level security;
drop policy if exists sales_invoice_items_role_policy on public.sales_invoice_items;
create policy sales_invoice_items_role_policy on public.sales_invoice_items
  for all to authenticated
  using (public.get_my_role() in ('admin', 'accounting', 'management'))
  with check (public.get_my_role() in ('admin', 'accounting', 'management'));

alter table public.tax_receipt_items enable row level security;
drop policy if exists tax_receipt_items_role_policy on public.tax_receipt_items;
create policy tax_receipt_items_role_policy on public.tax_receipt_items
  for all to authenticated
  using (public.get_my_role() in ('admin', 'accounting', 'management'))
  with check (public.get_my_role() in ('admin', 'accounting', 'management'));

grant all on table public.sales_invoice_items, public.tax_receipt_items to authenticated, service_role;

-- ------------------------------------------------------------------------------
-- Amount math, same as calculateTaxBreakdown (src/lib/tax.js) + computeDocTotals (src/lib/salesDocForm.js)
-- p_items: [{item_name, quantity, unit_price, discount_percent, ...}]
-- ------------------------------------------------------------------------------
create or replace function public.sales_doc_line_total(p_item jsonb) returns numeric
language sql immutable as $$
  select round(coalesce((p_item->>'quantity')::numeric, 0) * coalesce((p_item->>'unit_price')::numeric, 0)
               * (1 - coalesce((p_item->>'discount_percent')::numeric, 0) / 100), 2)
$$;

create or replace function public.sales_doc_totals(
  p_items jsonb, p_tax_type text, p_vat_rate numeric, p_discount numeric, p_wht_rate numeric,
  out subtotal numeric, out vat_amount numeric, out total_amount numeric, out wht_amount numeric
) language plpgsql immutable as $$
declare
  v_raw numeric;
  v_rate numeric := case when p_tax_type = 'vat_exempt' then 0 else coalesce(p_vat_rate, 7) end;
begin
  select round(greatest(0, coalesce(sum(public.sales_doc_line_total(e.val)), 0) - coalesce(p_discount, 0)), 2)
    into v_raw from jsonb_array_elements(p_items) as e(val);
  if p_tax_type = 'vat_included' and v_rate > 0 then
    vat_amount := round(v_raw * v_rate / (100 + v_rate), 2);
    subtotal := greatest(0, round(v_raw - vat_amount, 2));
    total_amount := v_raw;
  elsif coalesce(p_tax_type, 'vat_excluded') = 'vat_excluded' and v_rate > 0 then
    subtotal := v_raw;
    vat_amount := round(v_raw * v_rate / 100, 2);
    total_amount := round(v_raw + vat_amount, 2);
  else
    subtotal := v_raw; vat_amount := 0; total_amount := v_raw;
  end if;
  wht_amount := round(subtotal * coalesce(p_wht_rate, 0) / 100, 2);
end;
$$;

-- reject bad rows before any insert so the error is in Thai, not a check-constraint name
create or replace function public.sales_doc_check_items(p_items jsonb) returns void
language plpgsql immutable as $$
declare e jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ต้องมีรายการอย่างน้อย 1 รายการ';
  end if;
  for e in select * from jsonb_array_elements(p_items) loop
    if coalesce(btrim(e->>'item_name'), '') = '' then raise exception 'กรุณาระบุชื่อรายการ'; end if;
    if coalesce((e->>'quantity')::numeric, 0) <= 0 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
    if coalesce((e->>'unit_price')::numeric, 0) < 0 then raise exception 'ราคาต้องไม่ติดลบ'; end if;
    if coalesce((e->>'discount_percent')::numeric, 0) not between 0 and 100 then
      raise exception 'ส่วนลดต้องอยู่ระหว่าง 0-100%%';
    end if;
  end loop;
end;
$$;

-- ------------------------------------------------------------------------------
-- BL trigger: revenue type from the QT, else from the BL's own sale_type
-- (body identical to 051 except v_qt_type)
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

    v_ar_id := sales_billing_account_id('1130-01');
    v_rev_id := sales_billing_account_id(case when v_legacy then '4110-01'
                                              when v_qt_type = 'product' then '4120-01' else '4110-02' end);
    v_vat_id := sales_billing_account_id(case when v_vat_inv then '2130-02' else '2130-01' end);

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
-- create_billing_note: BL + items in one transaction; the trigger above posts the JV.
-- With quotation_id: amounts come from the header (client buildBillingAmounts, as before 053).
-- Without: amounts are recomputed from p_items; header amounts are ignored.
-- ------------------------------------------------------------------------------
create or replace function public.create_billing_note(p_header jsonb, p_items jsonb)
returns public.sales_invoices
language plpgsql security definer set search_path = public as $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb);
  v_bl sales_invoices%rowtype;
  v_qt_id uuid := nullif(h->>'quotation_id', '')::uuid;
  v_qt_status text;
  v_issue date := coalesce(nullif(h->>'issue_date', '')::date, current_date);
  v_sale_type text := nullif(h->>'sale_type', '');
  v_tax_type text := coalesce(nullif(h->>'tax_type', ''), 'vat_excluded');
  v_vat_rate numeric := coalesce(nullif(h->>'vat_rate', '')::numeric, 7);
  v_wht_rate numeric := coalesce(nullif(h->>'wht_rate', '')::numeric, 0);
  v_discount numeric := coalesce(nullif(h->>'discount_amount', '')::numeric, 0);
  v_sub numeric; v_vat numeric; v_total numeric; v_wht numeric;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ออกใบวางบิล';
  end if;
  perform sales_doc_check_items(p_items);

  if v_qt_id is not null then
    select status into v_qt_status from quotations where id = v_qt_id;
    if not found then raise exception 'ไม่พบใบเสนอราคา'; end if;
    if v_qt_status = 'cancelled' then raise exception 'ใบเสนอราคาถูกยกเลิกแล้ว ออกใบวางบิลไม่ได้'; end if;
    if nullif(h->>'installment_seq', '') is null then raise exception 'กรุณาเลือกงวด'; end if;
    v_sub := round(coalesce((h->>'subtotal')::numeric, 0), 2);
    v_vat := round(coalesce((h->>'vat_amount')::numeric, 0), 2);
    v_total := round(coalesce((h->>'total_amount')::numeric, v_sub + v_vat), 2);
    v_wht := round(coalesce((h->>'wht_amount')::numeric, 0), 2);
    if v_total <= 0 then raise exception 'ยอดใบวางบิลต้องมากกว่า 0'; end if;
  else
    if coalesce(btrim(h->>'customer_name'), '') = '' then raise exception 'กรุณาเลือกลูกค้า'; end if;
    if v_sale_type is null then raise exception 'กรุณาเลือกประเภทงาน'; end if;
    select t.subtotal, t.vat_amount, t.total_amount, t.wht_amount into v_sub, v_vat, v_total, v_wht
    from sales_doc_totals(p_items, v_tax_type, v_vat_rate, v_discount, v_wht_rate) t;
    if v_total <= 0 then raise exception 'ยอดใบวางบิลต้องมากกว่า 0'; end if;
  end if;

  insert into sales_invoices (
    invoice_no, quotation_id, installment_id, installment_seq, customer_id, contact_id, project_id,
    issue_date, due_date, customer_name, customer_tax_id, customer_address, customer_branch,
    sale_type, tax_type, vat_point, is_legacy,
    subtotal, discount_amount, vat_rate, vat_amount, wht_rate, wht_amount, total_amount,
    paid_amount, remaining_amount, status, notes, created_by
  ) values (
    next_monthly_doc_no('BL', v_issue), v_qt_id,
    nullif(h->>'installment_id', '')::uuid, nullif(h->>'installment_seq', '')::int,
    nullif(h->>'customer_id', '')::uuid, nullif(h->>'contact_id', '')::uuid, nullif(h->>'project_id', '')::uuid,
    v_issue, coalesce(nullif(h->>'due_date', '')::date, v_issue + 30),
    nullif(h->>'customer_name', ''), nullif(h->>'customer_tax_id', ''), nullif(h->>'customer_address', ''),
    nullif(h->>'customer_branch', ''),
    v_sale_type, v_tax_type,
    coalesce(nullif(h->>'vat_point', ''), case when v_sale_type = 'product' then 'bl' else 'inv' end), false,
    v_sub, v_discount, case when v_tax_type = 'vat_exempt' then 0 else v_vat_rate end, v_vat, v_wht_rate, v_wht, v_total,
    0, v_total, 'รอเก็บเงิน', nullif(h->>'notes', ''), auth.uid()
  ) returning * into v_bl;

  insert into sales_invoice_items (billing_id, seq, item_id, item_code, item_name, description,
                                   quantity, unit, unit_price, discount_percent, total_amount)
  select v_bl.id, e.ord::int, nullif(e.val->>'item_id', '')::uuid, nullif(e.val->>'item_code', ''),
         btrim(e.val->>'item_name'), nullif(e.val->>'description', ''),
         (e.val->>'quantity')::numeric, nullif(e.val->>'unit', ''), coalesce((e.val->>'unit_price')::numeric, 0),
         coalesce((e.val->>'discount_percent')::numeric, 0), sales_doc_line_total(e.val)
  from jsonb_array_elements(p_items) with ordinality as e(val, ord);

  return v_bl;
end;
$$;

-- ------------------------------------------------------------------------------
-- create_cash_tax_receipt: INV without BL (cash sale). One JV 'RC':
-- Dr receive (total - wht), Dr 1160-01 wht / Cr revenue subtotal, Cr 2130-01 vat; OUTPUT_VAT tax record.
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
    values (v_jv_id, sales_billing_account_id('1160-01'), v_contact, v_wht, 0, 'ภาษีถูกหัก ณ ที่จ่าย - ' || v_inv.receipt_no);
  end if;
  if v_sub > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, sales_billing_account_id(case when v_sale_type = 'product' then '4120-01' else '4110-02' end),
            v_contact, 0, v_sub, 'รายได้จากงานรับเหมา/ขาย - ' || v_inv.receipt_no);
  end if;
  if v_vat > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, sales_billing_account_id('2130-01'), v_contact, 0, v_vat, 'ภาษีขาย - ' || v_inv.receipt_no);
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

revoke all on function public.sales_doc_line_total(jsonb) from public, anon;
revoke all on function public.sales_doc_totals(jsonb, text, numeric, numeric, numeric) from public, anon;
revoke all on function public.sales_doc_check_items(jsonb) from public, anon;
revoke all on function public.create_billing_note(jsonb, jsonb) from public, anon, service_role;
revoke all on function public.create_cash_tax_receipt(jsonb, jsonb, text, numeric, jsonb) from public, anon, service_role;
grant execute on function public.create_billing_note(jsonb, jsonb) to authenticated;
grant execute on function public.create_cash_tax_receipt(jsonb, jsonb, text, numeric, jsonb) to authenticated;
