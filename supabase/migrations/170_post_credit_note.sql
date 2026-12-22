-- 170: post a credit note in one transaction (audit S1).
-- Before: creditNoteAccounting.js wrote CN row, JV, lines, tax record, CN link, (legacy BL update) and the
-- JV approval as 5-6 separate requests, and on failure tried to delete them from the client. The delete
-- guard (159) can refuse those deletes and the error was swallowed, so a "rolled back" CN, a pending JV and
-- a negative output VAT record could stay behind and eat the CN cap.
-- Now: the client still computes amounts and lines (calculation logic unchanged) and sends them here; this
-- function writes everything or nothing.
--
-- Checks kept server-side:
--   * same write permission the direct writes needed (RLS: credit_notes can_write('sales_docs'),
--     journal_entries can_write('shared'))
--   * CN cap: trg_credit_notes_cap_check (140) on the insert, locks the parent INV / BL
--   * lines: every line has an account, debit = credit = CN total
--   * balance on approve: trg_verify_journal_balance; period lock (165) on the JV insert
--
-- Legacy BL path (no tax_receipt_id): remaining_amount is reduced from the locked BL row, not from the
-- client's copy, so two CNs saved close together cannot both start from the same remaining amount.
--
-- Callers: src/lib/creditNoteAccounting.js createCreditNote (CreditNoteModal).
-- Run in the SQL Editor as one script. Re-running only replaces the function.

begin;

create or replace function public.post_credit_note(
  p_cn jsonb,
  p_jv jsonb,
  p_lines jsonb,
  p_invoice_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r credit_notes;
  v_cn credit_notes;
  v_jv_id uuid;
  v_entry_no text := nullif(trim(p_jv->>'entry_no'), '');
  v_dr numeric;
  v_cr numeric;
  v_bad int;
  v_inv sales_invoices;
  v_new_remaining numeric;
  v_user uuid := auth.uid();
begin
  if v_user is not null and not (coalesce(can_write('sales_docs'), false) and coalesce(can_write('shared'), false)) then
    raise exception 'ไม่มีสิทธิ์ออกใบลดหนี้';
  end if;

  r := jsonb_populate_record(null::credit_notes, p_cn);
  if nullif(trim(r.cn_no), '') is null or r.issue_date is null then
    raise exception 'ข้อมูลใบลดหนี้ไม่ครบ (เลขที่/วันที่)';
  end if;
  if coalesce(r.total_amount, 0) <= 0 then
    raise exception 'ยอดเงินใบลดหนี้ต้องมากกว่า 0.00 บาท';
  end if;
  if r.tax_receipt_id is null and r.invoice_id is null then
    raise exception 'ไม่พบเอกสารต้นทางของใบลดหนี้ %', r.cn_no;
  end if;
  if v_entry_no is null then
    raise exception 'ไม่พบเลขที่สมุดรายวันของใบลดหนี้ %', r.cn_no;
  end if;

  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) < 2 then
    raise exception 'รายการบัญชีของใบลดหนี้ % ไม่ครบ', r.cn_no;
  end if;
  select count(*) filter (where nullif(l->>'account_id', '') is null),
         round(coalesce(sum(coalesce((l->>'debit')::numeric, 0)), 0), 2),
         round(coalesce(sum(coalesce((l->>'credit')::numeric, 0)), 0), 2)
    into v_bad, v_dr, v_cr
    from jsonb_array_elements(p_lines) l;
  if v_bad > 0 then
    raise exception 'รายการบัญชีของใบลดหนี้ % ไม่มีรหัสบัญชี % บรรทัด', r.cn_no, v_bad;
  end if;
  if v_dr <> v_cr or v_dr <> round(r.total_amount, 2) then
    raise exception 'รายการบัญชีของใบลดหนี้ % ไม่สมดุล (เดบิต % เครดิต % ยอดใบลดหนี้ %)', r.cn_no, v_dr, v_cr, round(r.total_amount, 2);
  end if;

  -- CN row first: the cap trigger (140) locks the parent and refuses an over-credit
  insert into credit_notes (
    cn_no, invoice_id, tax_receipt_id, status, quotation_id, customer_id, contact_id, project_id,
    issue_date, mode, return_scope, reason, refund_method, subtotal, vat_rate, vat_amount, total_amount,
    journal_entry_id, created_by
  ) values (
    trim(r.cn_no), r.invoice_id, r.tax_receipt_id, coalesce(r.status, 'ออกแล้ว'), r.quotation_id, r.customer_id,
    r.contact_id, r.project_id, r.issue_date, coalesce(r.mode, 'goods'), coalesce(r.return_scope, 'all'), r.reason,
    coalesce(r.refund_method, 'ar'), coalesce(r.subtotal, 0), coalesce(r.vat_rate, 7), coalesce(r.vat_amount, 0),
    r.total_amount, null, coalesce(r.created_by, v_user)
  ) returning * into v_cn;

  -- entry_no clash: retry once with a suffix, like the old client code
  begin
    insert into journal_entries (entry_no, entry_date, source_module, reference_type, reference_id, project_id,
                                 description, accounting_status, created_by)
    values (v_entry_no, v_cn.issue_date, 'manual', coalesce(p_jv->>'reference_type', 'MANUAL'),
            nullif(p_jv->>'reference_id', '')::uuid, v_cn.project_id, p_jv->>'description', 'รอดำเนินการ',
            v_cn.created_by)
    returning id into v_jv_id;
  exception when unique_violation then
    v_entry_no := 'JV-' || v_cn.cn_no || '-' || right(floor(extract(epoch from clock_timestamp()) * 1000)::bigint::text, 4);
    insert into journal_entries (entry_no, entry_date, source_module, reference_type, reference_id, project_id,
                                 description, accounting_status, created_by)
    values (v_entry_no, v_cn.issue_date, 'manual', coalesce(p_jv->>'reference_type', 'MANUAL'),
            nullif(p_jv->>'reference_id', '')::uuid, v_cn.project_id, p_jv->>'description', 'รอดำเนินการ',
            v_cn.created_by)
    returning id into v_jv_id;
  end;

  insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
  select v_jv_id, (l->>'account_id')::uuid, nullif(l->>'contact_id', '')::uuid,
         coalesce((l->>'debit')::numeric, 0), coalesce((l->>'credit')::numeric, 0), l->>'line_description'
    from jsonb_array_elements(p_lines) l;

  -- negative output VAT for ภ.พ.30 (same shape the client used to insert)
  insert into tax_records (tax_type, document_no, document_date, tax_month, tax_year, contact_id, project_id,
                           base_amount, vat_amount, status, journal_entry_id)
  values ('OUTPUT_VAT', v_cn.cn_no, v_cn.issue_date, extract(month from v_cn.issue_date)::int,
          extract(year from v_cn.issue_date)::int, coalesce(v_cn.contact_id, v_cn.customer_id), v_cn.project_id,
          -abs(v_cn.subtotal), -abs(v_cn.vat_amount), 'รอยื่นภาษี', v_jv_id);

  update credit_notes set journal_entry_id = v_jv_id where id = v_cn.id;

  -- legacy BL CN reduces the BL balance; an INV CN only refunds cash/bank and leaves the BL alone
  if v_cn.tax_receipt_id is null then
    select * into v_inv from sales_invoices where id = v_cn.invoice_id for update;
    if not found then
      raise exception 'ไม่พบใบแจ้งหนี้ต้นทางของใบลดหนี้ %', v_cn.cn_no;
    end if;
    v_new_remaining := round(greatest(0, coalesce(v_inv.remaining_amount, v_inv.total_amount) - v_cn.total_amount), 2);
    update sales_invoices
       set remaining_amount = v_new_remaining,
           notes = concat_ws('; ', nullif(v_inv.notes, ''), nullif(trim(p_invoice_note), '')),
           status = case when v_new_remaining <= 0 then 'ลดหนี้ครบถ้วน' else status end
     where id = v_inv.id;
  end if;

  -- approve last; trg_verify_journal_balance refuses an unbalanced JV
  update journal_entries
     set accounting_status = 'อนุมัติแล้ว', approved_by = v_user, approved_at = now()
   where id = v_jv_id;

  return jsonb_build_object(
    'credit_note', to_jsonb(v_cn) || jsonb_build_object('journal_entry_id', v_jv_id),
    'journal_entry_id', v_jv_id,
    'entry_no', v_entry_no,
    'new_remaining', v_new_remaining
  );
end $$;

revoke all on function public.post_credit_note(jsonb, jsonb, jsonb, text) from public, anon;
grant execute on function public.post_credit_note(jsonb, jsonb, jsonb, text) to authenticated;

commit;

notify pgrst, 'reload schema';
