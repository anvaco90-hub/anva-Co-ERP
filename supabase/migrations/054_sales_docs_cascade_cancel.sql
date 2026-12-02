-- ==============================================================================
-- 054: cascade cancel without a CN first.
-- Every sales doc can be cancelled; cancelling one cancels everything below it:
--   QT -> its active BLs -> each BL's active INV -> each INV's active CNs.
-- Every cancelled doc's journal is voided (pending -> 'ยกเลิก', approved -> reversing JV) and its tax records cancelled.
-- Cancelling an INV whose BL stays active puts the BL back to 'รอเก็บเงิน' so a new INV can be issued.
-- Still blocked: a doc whose output VAT is already filed ('ยื่นภาษีแล้ว'), and a legacy BL settled outside the
-- INV flow (old receipt / old CN keyed on the BL), whose settlement journal this function cannot reverse.
-- Rows are returned top-down (QT, BL, INV, CN); they are applied bottom-up (CN first).
-- ==============================================================================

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
      select id into v_inv_id from tax_receipts where billing_id = v_bl.id and status <> 'ยกเลิก' for update;
      v_types := v_types || 'BL'::text; v_ids := v_ids || v_bl.id; v_nos := v_nos || v_bl.invoice_no::text;
      if v_inv_id is null and (
           coalesce(v_bl.paid_amount, 0) > 0
           or exists (select 1 from credit_notes where invoice_id = v_bl.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก')) then
        v_actions := v_actions || 'block'::text;
      else
        v_actions := v_actions || 'cancel'::text;
      end if;
      -- INV + CN rows of this BL go right after it
      if v_inv_id is not null then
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
      end if;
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
              when exists (select 1 from tax_receipts r where r.billing_id = b.id and r.status <> 'ยกเลิก') then 'เก็บเงินแล้ว'
              when b.remaining_amount > 0 then 'รอเก็บเงิน'
              else b.status end
        where b.id = (select invoice_id from credit_notes where id = v_ids[i]) and b.status <> 'ยกเลิก';
      elsif v_types[i] = 'INV' then
        perform sales_billing_void_journal((select journal_entry_id from tax_receipts where id = v_ids[i]), v_nos[i]);
        update tax_receipts
        set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = p_reason
        where id = v_ids[i];
        -- BL stays: back to awaiting payment, so a new INV can be issued
        update sales_invoices b
        set paid_amount = 0,
            remaining_amount = greatest(0, b.total_amount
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
