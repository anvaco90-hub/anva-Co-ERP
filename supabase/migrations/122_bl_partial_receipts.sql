-- ==============================================================================
-- 122 (was 103): BL paid in full or in parts (ใบวางบิลจ่ายเต็มหรือแบ่งจ่าย)
--  - drop ux_inv_active_billing: a BL may now have several active receipts (INV)
--  - create_tax_receipt(+ p_amount): amount incl. VAT for this receipt (null = whole remaining).
--    VAT split pro rata; the receipt that settles the BL takes the exact remainder.
--    BL stays 'รอเก็บเงิน' until fully paid; paid_amount/remaining_amount track the receipts.
--  - cancel_sales_document: cascades over every active receipt of a BL; cancelling one receipt
--    recomputes paid/remaining from the receipts still active.
-- Bodies copied from 060 (create_tax_receipt) and 054 (cancel_sales_document); only the marked parts change.
-- Apply as one transaction; reload the PostgREST schema afterwards.
-- ==============================================================================
begin;

drop index if exists public.ux_inv_active_billing;
create index if not exists idx_tax_receipts_billing_active
  on public.tax_receipts (billing_id) where status <> 'ยกเลิก';

-- old 7-arg signature would make PostgREST calls ambiguous next to the 8-arg one
drop function if exists public.create_tax_receipt(uuid, date, date, text, numeric, jsonb, text);

create or replace function public.create_tax_receipt(
  p_billing_id uuid,
  p_issue_date date,
  p_received_date date,
  p_receive_account_code text,
  p_wht_rate numeric,
  p_slip_keys jsonb,
  p_notes text,
  p_amount numeric default null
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
  v_paid numeric(15,2);
  v_paid_sub numeric(15,2);
  v_left numeric(15,2);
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
  -- AR must have been posted by the BL
  if v_bl.status <> 'รอเก็บเงิน' then
    raise exception 'BL ต้องอยู่สถานะรอเก็บเงิน';
  end if;
  -- 103: a BL may be paid in several receipts; paid so far = its active receipts
  select coalesce(sum(total_amount), 0), coalesce(sum(subtotal), 0) into v_paid, v_paid_sub
  from tax_receipts where billing_id = p_billing_id and status <> 'ยกเลิก';
  -- paid_amount above the receipts = settled by the old receipt flow, whose journal we cannot see
  if coalesce(v_bl.paid_amount, 0) > v_paid + 0.005 then
    raise exception 'BL นี้มีการรับชำระแบบเดิมแล้ว ออกใบเสร็จไม่ได้';
  end if;
  -- a legacy CN (keyed on the BL) already credited AR: crediting it again would double count
  if exists (select 1 from credit_notes where invoice_id = v_bl.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก')
     or abs(coalesce(v_bl.remaining_amount, v_bl.total_amount) - (v_bl.total_amount - v_paid)) > 0.005 then
    raise exception 'BL นี้มีใบลดหนี้แล้ว ออกใบเสร็จไม่ได้';
  end if;
  v_left := round(coalesce(v_bl.total_amount, 0) - v_paid, 2);
  if v_left <= 0 then
    raise exception 'BL นี้รับชำระครบแล้ว';
  end if;
  if p_amount is not null and (p_amount <= 0 or round(p_amount, 2) > v_left) then
    raise exception 'ยอดรับชำระต้องมากกว่า 0 และไม่เกินยอดคงเหลือ % บาท', v_left;
  end if;

  v_recv_id := sales_billing_account_id(p_receive_account_code);
  v_ar_id := acct_role('ar_trade');
  v_wht_id := acct_role('wht_receivable');

  -- same as computeReceiptAmounts (src/lib/salesDocuments.js): VAT pro rata, last receipt takes the remainder
  v_total := round(coalesce(p_amount, v_left), 2);
  if v_total >= v_left then
    v_sub := round(coalesce(v_bl.subtotal, 0), 2) - v_paid_sub;
  else
    v_sub := round(coalesce(v_bl.subtotal, 0) * v_total / v_bl.total_amount, 2);
  end if;
  v_vat := v_total - v_sub;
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
  set paid_amount = v_paid + v_total,
      remaining_amount = greatest(0, total_amount - (v_paid + v_total)),
      status = case when total_amount - (v_paid + v_total) <= 0.005 then 'เก็บเงินแล้ว' else 'รอเก็บเงิน' end
  where id = v_bl.id;

  return v_inv;
end;
$$;

revoke all on function public.create_tax_receipt(uuid, date, date, text, numeric, jsonb, text, numeric) from public, anon, service_role;
grant execute on function public.create_tax_receipt(uuid, date, date, text, numeric, jsonb, text, numeric) to authenticated;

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
  v_filed boolean[] := '{}';
  v_qt record;
  v_bl record;
  v_inv record;
  v_cn record;
  v_jv record;
  v_blockers text;
  v_inv_id uuid;
  v_rcpt_sum numeric(15,2);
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

  -- ---- collect the docs to cancel, top-down ----
  if p_doc_type = 'QT' then
    select id, quotation_no, status into v_qt from quotations where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if v_qt.status = 'cancelled' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
    v_types := v_types || 'QT'::text; v_ids := v_ids || v_qt.id; v_nos := v_nos || v_qt.quotation_no::text;
    v_actions := v_actions || 'cancel'::text;
  elsif p_doc_type = 'BL' then
    perform 1 from sales_invoices where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if (select status from sales_invoices where id = p_doc_id) = 'ยกเลิก' then
      raise exception 'เอกสารถูกยกเลิกแล้ว';
    end if;
  elsif p_doc_type = 'INV' then
    select id, status into v_inv from tax_receipts where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if v_inv.status = 'ยกเลิก' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
  elsif p_doc_type = 'CN' then
    select id, cn_no, status, tax_receipt_id into v_cn from credit_notes where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if v_cn.status = 'ยกเลิก' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
    -- pre-054 rows: a BL cancelled by status only must not be revived through its CN
    if exists (select 1 from tax_receipts r join sales_invoices b on b.id = r.billing_id
               where r.id = v_cn.tax_receipt_id and b.status = 'ยกเลิก') then
      raise exception 'BL ถูกยกเลิกแล้ว ยกเลิกใบลดหนี้ไม่ได้';
    end if;
    v_types := v_types || 'CN'::text; v_ids := v_ids || v_cn.id; v_nos := v_nos || v_cn.cn_no::text;
    v_actions := v_actions || 'cancel'::text;
  end if;

  if p_doc_type in ('QT', 'BL') then
    for v_bl in
      select id, invoice_no, paid_amount from sales_invoices
      where status <> 'ยกเลิก'
        and ((p_doc_type = 'BL' and id = p_doc_id) or (p_doc_type = 'QT' and quotation_id = p_doc_id))
      order by installment_seq nulls last, issue_date, invoice_no
      for update
    loop
      -- 103: a BL can have several active receipts (partial payments)
      perform 1 from tax_receipts where billing_id = v_bl.id and status <> 'ยกเลิก' for update;
      select coalesce(sum(total_amount), 0) into v_rcpt_sum
      from tax_receipts where billing_id = v_bl.id and status <> 'ยกเลิก';
      v_types := v_types || 'BL'::text; v_ids := v_ids || v_bl.id; v_nos := v_nos || v_bl.invoice_no::text;
      if coalesce(v_bl.paid_amount, 0) > v_rcpt_sum + 0.005
         or (v_rcpt_sum = 0 and exists (select 1 from credit_notes where invoice_id = v_bl.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก')) then
        v_actions := v_actions || 'block'::text;
      else
        v_actions := v_actions || 'cancel'::text;
      end if;
      -- INV + CN rows of this BL go right after it
      for v_inv_id in
        select id from tax_receipts where billing_id = v_bl.id and status <> 'ยกเลิก' order by created_at
      loop
        v_types := v_types || 'INV'::text; v_ids := v_ids || v_inv_id;
        v_nos := v_nos || (select receipt_no from tax_receipts where id = v_inv_id)::text;
        v_actions := v_actions || 'cancel'::text;
        for v_cn in
          select id, cn_no from credit_notes
          where tax_receipt_id = v_inv_id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก'
          order by created_at
          for update
        loop
          v_types := v_types || 'CN'::text; v_ids := v_ids || v_cn.id; v_nos := v_nos || v_cn.cn_no::text;
          v_actions := v_actions || 'cancel'::text;
        end loop;
      end loop;
      v_inv_id := null;
    end loop;
  elsif p_doc_type = 'INV' then
    v_types := v_types || 'INV'::text; v_ids := v_ids || p_doc_id;
    v_nos := v_nos || (select receipt_no from tax_receipts where id = p_doc_id)::text;
    v_actions := v_actions || 'cancel'::text;
    for v_cn in
      select id, cn_no from credit_notes
      where tax_receipt_id = p_doc_id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก'
      order by created_at
      for update
    loop
      v_types := v_types || 'CN'::text; v_ids := v_ids || v_cn.id; v_nos := v_nos || v_cn.cn_no::text;
      v_actions := v_actions || 'cancel'::text;
    end loop;
  end if;

  -- ---- a doc whose output VAT is already filed cannot be voided ----
  for i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    v_filed := v_filed || (v_actions[i] = 'cancel' and v_types[i] <> 'QT' and exists (
      select 1 from tax_records t
      where t.status = 'ยื่นภาษีแล้ว'
        and ((t.tax_type = 'OUTPUT_VAT' and t.document_no = v_nos[i])
             or t.journal_entry_id in (select j.id from journal_entries j
                                       where v_types[i] = 'BL' and j.reference_type = 'INV' and j.reference_id = v_ids[i])
             or t.journal_entry_id = (select r.journal_entry_id from tax_receipts r
                                      where v_types[i] = 'INV' and r.id = v_ids[i])
             or t.journal_entry_id = (select c.journal_entry_id from credit_notes c
                                      where v_types[i] = 'CN' and c.id = v_ids[i]))));
    if v_filed[i] then
      v_actions[i] := 'block';
    end if;
  end loop;

  if not coalesce(p_preview, false) then
    select string_agg(n, ', ') into v_blockers
    from unnest(v_nos, v_filed) as t(n, f) where f;
    if v_blockers is not null then
      raise exception 'ภาษีขายยื่นแล้ว ต้องออกใบลดหนี้: %', v_blockers;
    end if;
    select string_agg(n, ', ') into v_blockers
    from unnest(v_nos, v_actions, v_filed) as t(n, a, f) where a = 'block' and not f;
    if v_blockers is not null then
      raise exception 'BL รับชำระหรือลดหนี้แบบเดิมแล้ว ยกเลิกไม่ได้: %', v_blockers;
    end if;

    -- ---- apply bottom-up: CN, INV, BL, QT ----
    for i in reverse coalesce(array_length(v_ids, 1), 0) .. 1 loop
      if v_types[i] = 'CN' then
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
              when b.remaining_amount > 0 then 'รอเก็บเงิน'
              when exists (select 1 from tax_receipts r where r.billing_id = b.id and r.status <> 'ยกเลิก') then 'เก็บเงินแล้ว'
              else b.status end
        where b.id = (select invoice_id from credit_notes where id = v_ids[i]) and b.status <> 'ยกเลิก';
      elsif v_types[i] = 'INV' then
        perform sales_billing_void_journal((select journal_entry_id from tax_receipts where id = v_ids[i]), v_nos[i]);
        update tax_receipts
        set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = p_reason
        where id = v_ids[i];
        -- BL stays: paid = its still-active receipts (103: partial payments), back to awaiting payment
        update sales_invoices b
        set paid_amount = coalesce((select sum(r.total_amount) from tax_receipts r
                                    where r.billing_id = b.id and r.status <> 'ยกเลิก'), 0),
            remaining_amount = greatest(0, b.total_amount
              - coalesce((select sum(r.total_amount) from tax_receipts r
                          where r.billing_id = b.id and r.status <> 'ยกเลิก'), 0)
              - coalesce((select sum(c.total_amount) from credit_notes c
                          where c.invoice_id = b.id and coalesce(c.status, 'ออกแล้ว') <> 'ยกเลิก'), 0)),
            status = 'รอเก็บเงิน'
        where b.id = (select billing_id from tax_receipts where id = v_ids[i]) and b.status <> 'ยกเลิก';
      elsif v_types[i] = 'BL' then
        for v_jv in
          select id from journal_entries
          where reference_type = 'INV' and reference_id = v_ids[i] and accounting_status <> 'ยกเลิก'
            and coalesce(description, '') not like 'กลับรายการ%'
        loop
          perform sales_billing_void_journal(v_jv.id, v_nos[i]);
        end loop;
        -- BL with no JV (e.g. draft) may still carry a tax record by document no
        perform sales_billing_void_journal(null, v_nos[i]);
        update sales_invoices
        set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = p_reason
        where id = v_ids[i];
      elsif v_types[i] = 'QT' then
        update quotations set status = 'cancelled' where id = v_ids[i];
      end if;
    end loop;
  end if;

  return query select * from unnest(v_types, v_ids, v_nos, v_actions);
end;
$$;

revoke all on function public.cancel_sales_document(text, uuid, text, boolean) from public, anon, service_role;
grant execute on function public.cancel_sales_document(text, uuid, text, boolean) to authenticated;

commit;
