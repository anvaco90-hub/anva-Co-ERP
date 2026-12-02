-- Sales billing documents (QT -> BL -> INV -> CN): posting by VAT point + atomic cascade cancel. Idempotent.
-- Spec: docs/superpowers/specs/2026-12-02-sales-billing-documents-design.md §6.2, §6.3

alter table public.tax_receipts add column if not exists notes text;

-- QT cancel writes 'cancelled'; widen the old status check only where it exists (NOT VALID: existing rows untouched)
do $$
begin
  if exists (select 1 from pg_constraint
             where conname = 'quotations_status_check' and conrelid = 'public.quotations'::regclass) then
    alter table public.quotations drop constraint quotations_status_check;
    alter table public.quotations add constraint quotations_status_check
      check (status in ('draft','sent','approved','rejected','expired','partial','cancelled')) not valid;
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- Helpers (internal: no execute grant to API roles)
-- ------------------------------------------------------------------------------
create or replace function public.sales_billing_account_id(p_code text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from chart_of_accounts where account_code = p_code limit 1;
  if v_id is null then
    raise exception 'ไม่พบผังบัญชี %', p_code;
  end if;
  return v_id;
end;
$$;

-- Pending JV -> 'ยกเลิก'; approved JV -> new reversing JV (lines swapped, dated today), original untouched.
-- Linked tax_records (by JV id, or OUTPUT_VAT by document no) -> 'ยกเลิก'.
create or replace function public.sales_billing_void_journal(p_jv_id uuid, p_doc_no text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_jv journal_entries%rowtype;
  v_new_id uuid;
begin
  if p_jv_id is not null then
    select * into v_jv from journal_entries where id = p_jv_id for update;
    if v_jv.accounting_status = 'รอดำเนินการ' then
      update journal_entries set accounting_status = 'ยกเลิก' where id = p_jv_id;
    elsif v_jv.accounting_status = 'อนุมัติแล้ว' then
      insert into journal_entries (
        entry_no, entry_date, reference_type, reference_id, project_id,
        description, accounting_status, created_by
      ) values (
        generate_journal_entry_no(current_date, 'JV'), current_date, v_jv.reference_type, v_jv.reference_id, v_jv.project_id,
        'กลับรายการ ' || coalesce(v_jv.description, v_jv.entry_no), 'รอดำเนินการ', auth.uid()
      ) returning id into v_new_id;

      insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
      select v_new_id, account_id, contact_id, credit, debit, 'กลับรายการ ' || coalesce(line_description, '')
      from journal_entry_lines where journal_entry_id = p_jv_id;
    end if;
  end if;

  update tax_records set status = 'ยกเลิก', updated_at = now()
  where status <> 'ยกเลิก'
    and ((p_jv_id is not null and journal_entry_id = p_jv_id)
         or (p_doc_no is not null and tax_type = 'OUTPUT_VAT' and document_no = p_doc_no));
end;
$$;

-- ------------------------------------------------------------------------------
-- BL (sales_invoices) posting by VAT point
-- vat_point 'inv': Dr 1130-01 total / Cr revenue subtotal / Cr 2130-02 vat, no tax_records
-- vat_point 'bl' (or null = pre-feature rows): Cr 2130-01 + OUTPUT_VAT tax_records (old behaviour)
-- is_legacy: a row that already has an 'INV' JV is untouched; a legacy draft moving to 'รอเก็บเงิน'
--   posts the pre-feature way (Dr 1130-01 / Cr 4110-01 / Cr 2130-01 + OUTPUT_VAT tax_records)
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

    select type into v_qt_type from quotations where id = new.quotation_id;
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

drop trigger if exists trg_sales_invoice_accounting on public.sales_invoices;
create trigger trg_sales_invoice_accounting
  after insert or update of status on public.sales_invoices
  for each row execute function public.on_sales_invoice_status_change();

-- ------------------------------------------------------------------------------
-- INV (tax_receipts): create + post in one transaction
-- Dr receive account net_received, Dr 1160-01 wht / Cr 1130-01 total
-- plus Dr 2130-02 / Cr 2130-01 vat and OUTPUT_VAT tax_records when BL vat_point='inv' and not legacy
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
  v_ar_id := sales_billing_account_id('1130-01');
  v_wht_id := sales_billing_account_id('1160-01');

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
    values (v_jv_id, sales_billing_account_id('2130-02'), v_contact, v_vat, 0, 'โอนภาษีขายยังไม่ถึงกำหนด - ' || v_inv.receipt_no);
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, sales_billing_account_id('2130-01'), v_contact, 0, v_vat, 'ภาษีขาย - ' || v_inv.receipt_no);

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
-- Cascade cancel (spec §6.3, rule B). QT -> active BLs; BL -> its INV; INV -> its CNs.
-- Blocks on an active INV not fully offset by active CNs, on INV itself, and on a BL
-- settled outside the INV flow (legacy receipt / legacy CN) since reversing its JV would double count.
-- A BL whose INV is fully offset by CNs is cancelled by status only: the INV + CN journals already
-- net revenue, AR and VAT to zero, so its JV is not reversed and the INV/CNs stay as legal records.
-- ------------------------------------------------------------------------------
create or replace function public.cancel_sales_document(
  p_doc_type text,
  p_doc_id uuid,
  p_reason text,
  p_preview boolean default false
) returns table(doc_type text, doc_id uuid, doc_no text, action text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_types text[] := '{}';
  v_ids uuid[] := '{}';
  v_nos text[] := '{}';
  v_actions text[] := '{}';
  v_reverse boolean[] := '{}';
  v_filed boolean[] := '{}';
  v_qt record;
  v_bl record;
  v_inv record;
  v_cn record;
  v_jv record;
  v_offset numeric;
  v_blockers text;
  i int;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ยกเลิกเอกสาร';
  end if;
  if p_doc_type not in ('QT', 'BL', 'INV', 'CN') then
    raise exception 'ประเภทเอกสารไม่ถูกต้อง: %', p_doc_type;
  end if;
  if not coalesce(p_preview, false) and coalesce(btrim(p_reason), '') = '' then
    raise exception 'กรุณาระบุเหตุผลการยกเลิก';
  end if;

  if p_doc_type = 'QT' then
    select id, quotation_no, status into v_qt from quotations where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if v_qt.status = 'cancelled' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
    v_types := v_types || 'QT'::text; v_ids := v_ids || v_qt.id; v_nos := v_nos || v_qt.quotation_no::text;
    v_actions := v_actions || 'cancel'::text; v_reverse := v_reverse || false;
  elsif p_doc_type = 'INV' then
    select id, receipt_no into v_inv from tax_receipts where id = p_doc_id and status <> 'ยกเลิก';
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    v_types := v_types || 'INV'::text; v_ids := v_ids || v_inv.id; v_nos := v_nos || v_inv.receipt_no::text;
    v_actions := v_actions || 'block'::text; v_reverse := v_reverse || false;
  elsif p_doc_type = 'CN' then
    select id, cn_no, status, tax_receipt_id into v_cn from credit_notes where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if v_cn.status = 'ยกเลิก' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
    -- BL cancelled by status only (fully offset INV): reviving the sale via CN cancel would leave a dead BL with revenue
    if exists (select 1 from tax_receipts r join sales_invoices b on b.id = r.billing_id
               where r.id = v_cn.tax_receipt_id and b.status = 'ยกเลิก') then
      raise exception 'BL ถูกยกเลิกแล้ว ยกเลิกใบลดหนี้ไม่ได้';
    end if;
    v_types := v_types || 'CN'::text; v_ids := v_ids || v_cn.id; v_nos := v_nos || v_cn.cn_no::text;
    v_actions := v_actions || 'cancel'::text; v_reverse := v_reverse || true;
  elsif p_doc_type = 'BL' then
    perform 1 from sales_invoices where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if (select status from sales_invoices where id = p_doc_id) = 'ยกเลิก' then
      raise exception 'เอกสารถูกยกเลิกแล้ว';
    end if;
  end if;

  if p_doc_type in ('QT', 'BL') then
    for v_bl in
      select id, invoice_no, paid_amount from sales_invoices
      where status <> 'ยกเลิก'
        and ((p_doc_type = 'BL' and id = p_doc_id) or (p_doc_type = 'QT' and quotation_id = p_doc_id))
      order by installment_seq nulls last, issue_date, invoice_no
      for update
    loop
      select id, receipt_no, total_amount into v_inv
      from tax_receipts where billing_id = v_bl.id and status <> 'ยกเลิก';

      if found then
        select coalesce(sum(total_amount), 0) into v_offset
        from credit_notes where tax_receipt_id = v_inv.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก';
        if v_offset < v_inv.total_amount then
          v_types := v_types || 'INV'::text; v_ids := v_ids || v_inv.id; v_nos := v_nos || v_inv.receipt_no::text;
          v_actions := v_actions || 'block'::text; v_reverse := v_reverse || false;
        end if;
        v_types := v_types || 'BL'::text; v_ids := v_ids || v_bl.id; v_nos := v_nos || v_bl.invoice_no::text;
        v_actions := v_actions || 'cancel'::text; v_reverse := v_reverse || false;
      elsif coalesce(v_bl.paid_amount, 0) > 0
         or exists (select 1 from credit_notes where invoice_id = v_bl.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก') then
        v_types := v_types || 'BL'::text; v_ids := v_ids || v_bl.id; v_nos := v_nos || v_bl.invoice_no::text;
        v_actions := v_actions || 'block'::text; v_reverse := v_reverse || false;
      else
        v_types := v_types || 'BL'::text; v_ids := v_ids || v_bl.id; v_nos := v_nos || v_bl.invoice_no::text;
        v_actions := v_actions || 'cancel'::text; v_reverse := v_reverse || true;
      end if;
    end loop;
  end if;

  -- a doc whose journals/tax records would be voided is a blocker when its output VAT is already filed
  for i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    v_filed := v_filed || (v_actions[i] = 'cancel' and v_reverse[i] and exists (
      select 1 from tax_records t
      where t.status = 'ยื่นภาษีแล้ว'
        and ((t.tax_type = 'OUTPUT_VAT' and t.document_no = v_nos[i])
             or t.journal_entry_id in (select j.id from journal_entries j
                                       where v_types[i] = 'BL' and j.reference_type = 'INV' and j.reference_id = v_ids[i])
             or t.journal_entry_id = (select c.journal_entry_id from credit_notes c
                                      where v_types[i] = 'CN' and c.id = v_ids[i]))));
    if v_filed[i] then
      v_actions[i] := 'block';
    end if;
  end loop;

  if not coalesce(p_preview, false) then
    select string_agg(n, ', ') into v_blockers
    from unnest(v_nos, v_actions, v_filed) as t(n, a, f) where a = 'block' and not f;
    if v_blockers is not null then
      raise exception 'ต้องออกใบลดหนี้ก่อน: %', v_blockers;
    end if;
    select string_agg(n, ', ') into v_blockers
    from unnest(v_nos, v_filed) as t(n, f) where f;
    if v_blockers is not null then
      raise exception 'ภาษีขายยื่นแล้ว ต้องออกใบลดหนี้: %', v_blockers;
    end if;

    for i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
      if v_types[i] = 'QT' then
        update quotations set status = 'cancelled' where id = v_ids[i];
      elsif v_types[i] = 'BL' then
        if v_reverse[i] then
          for v_jv in
            select id from journal_entries
            where reference_type = 'INV' and reference_id = v_ids[i] and accounting_status <> 'ยกเลิก'
          loop
            perform sales_billing_void_journal(v_jv.id, v_nos[i]);
          end loop;
          -- BL with no JV (e.g. draft) may still carry a tax record by document no
          perform sales_billing_void_journal(null, v_nos[i]);
        end if;
        update sales_invoices
        set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = p_reason
        where id = v_ids[i];
      elsif v_types[i] = 'CN' then
        perform sales_billing_void_journal((select journal_entry_id from credit_notes where id = v_ids[i]), v_nos[i]);
        update credit_notes
        set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = p_reason
        where id = v_ids[i];
        -- undo createCreditNote's BL changes: remaining net of the BL's still-active CNs
        update sales_invoices b
        set remaining_amount = greatest(0, b.total_amount - coalesce(b.paid_amount, 0)
              - coalesce((select sum(c.total_amount) from credit_notes c
                          where c.invoice_id = b.id and coalesce(c.status, 'ออกแล้ว') <> 'ยกเลิก'), 0))
        where b.id = (select invoice_id from credit_notes where id = v_ids[i]) and b.status <> 'ยกเลิก';
        update sales_invoices b
        set status = case
              when exists (select 1 from tax_receipts r where r.billing_id = b.id and r.status <> 'ยกเลิก') then 'เก็บเงินแล้ว'
              when b.remaining_amount > 0 then 'รอเก็บเงิน'
              else b.status end
        where b.id = (select invoice_id from credit_notes where id = v_ids[i]) and b.status <> 'ยกเลิก';
      end if;
    end loop;
  end if;

  return query select * from unnest(v_types, v_ids, v_nos, v_actions);
end;
$$;

-- ------------------------------------------------------------------------------
-- Grants: RPCs to authenticated only; helpers to nobody (owner-only)
-- ------------------------------------------------------------------------------
revoke all on function public.sales_billing_account_id(text) from public, anon, authenticated, service_role;
revoke all on function public.sales_billing_void_journal(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.create_tax_receipt(uuid, date, date, text, numeric, jsonb, text) from public, anon, service_role;
revoke all on function public.cancel_sales_document(text, uuid, text, boolean) from public, anon, service_role;
grant execute on function public.create_tax_receipt(uuid, date, date, text, numeric, jsonb, text) to authenticated;
grant execute on function public.cancel_sales_document(text, uuid, text, boolean) to authenticated;
