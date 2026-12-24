-- 200: opening balances post a balanced, approved journal in the same transaction (audit C3).
-- Bugs:
--   * AR opening (legacy billing note) credited revenue_legacy, so last years' receivables became this year's revenue.
--   * AP opening and the starting stock of a new item posted no journal: paying the AP debited a payable that was
--     never credited, and issuing the stock credited 1140-01 that was never debited.
--   * The chart-of-accounts opening form wrote header, lines and approval from the browser, ignoring the approval
--     result and leaving an empty header when the lines failed.
-- Now: the contra account of every opening balance is the account role 'opening_balance_equity' (Equity, default
-- 3210-01 retained earnings brought forward, changeable on the account settings page).
--   * AR: on_sales_invoice_status_change credits it when is_opening_balance, and approves the journal.
--   * create_ap_opening, create_item_with_opening, create_opening_journal: one call each.
--   * AP and item journals are 'MANUAL' with a reference_id (document-owned: not reversible on the journal page).
--     The general opening journal has no reference_id, so it can be reversed there.
-- Not done: rows saved before this migration keep their old journal (or none). An AP opening has no cancel
-- function (it had none before).
-- Needs 057, 060, 080, 164, 171 (checked below; the check script also needs 165). Re-running is safe. Run in the SQL Editor as one script, BEFORE deploying the
-- frontend that calls these functions. Reload the PostgREST schema afterwards.

begin;

-- the AR opening journal is approved, so cancelling its billing note must approve the reversal too (171)
do $do$
begin
  if to_regprocedure('public.sales_approve_void_reversal(uuid, text)') is null then
    raise exception 'ต้องรัน migration 171 ก่อน 200 (ยังไม่ได้เปลี่ยนอะไร)';
  end if;
end $do$;

insert into public.chart_of_accounts (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values ('3210-01', 'กำไร (ขาดทุน) สะสมยกมา', 'Retained Earnings', 'Equity', true, true)
on conflict (account_code) do nothing;

insert into public.accounting_account_roles (role_key, label, account_id, required_category)
select 'opening_balance_equity', 'บัญชีคู่ของยอดยกมา', a.id, 'Equity'
  from public.chart_of_accounts a
 where a.account_code = '3210-01' and a.account_category = 'Equity' and coalesce(a.is_active, true)
on conflict (role_key) do nothing;

do $do$
begin
  if not exists (select 1 from public.accounting_account_roles where role_key = 'opening_balance_equity') then
    raise exception 'ตั้งบทบาท opening_balance_equity ไม่ได้: บัญชี 3210-01 ต้องเปิดใช้งานและอยู่หมวด Equity (ยังไม่ได้เปลี่ยนอะไร)';
  end if;
end $do$;

-- AR opening balance (body of 060; only the v_opening branches are new)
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
  v_opening boolean := coalesce(new.is_opening_balance, false);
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
    if v_opening then
      -- the sale belongs to an earlier period: no revenue, no output VAT
      v_rev_id := acct_role('opening_balance_equity');
    else
      v_rev_id := acct_role(case when v_legacy then 'revenue_legacy'
                                 when v_qt_type = 'product' then 'revenue_product' else 'revenue_project' end);
      v_vat_id := acct_role(case when v_vat_inv then 'output_vat_undue' else 'output_vat' end);
    end if;

    v_doc_date := coalesce(new.issue_date, current_date);
    v_subtotal := round(coalesce(new.subtotal, 0), 2);
    v_vat := round(coalesce(new.vat_amount, 0), 2);
    v_total := round(coalesce(new.total_amount, v_subtotal + v_vat), 2);
    v_contact := coalesce(new.contact_id, new.customer_id);
    if v_opening then
      v_subtotal := v_total;
      v_vat := 0;
    end if;

    insert into journal_entries (
      entry_no, entry_date, reference_type, reference_id, project_id,
      description, accounting_status, created_by
    ) values (
      generate_journal_entry_no(v_doc_date, 'JV'), v_doc_date, 'INV', new.id, new.project_id,
      case when v_opening then 'ยอดยกมาลูกหนี้การค้า ' else 'ตั้งลูกหนี้การค้าและบันทึกรายได้ตามใบแจ้งหนี้ ' end || new.invoice_no,
      'รอดำเนินการ', new.created_by
    ) returning id into v_jv_id;

    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_ar_id, v_contact, v_total, 0, 'ลูกหนี้การค้า - ' || new.invoice_no);

    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_rev_id, v_contact, 0, v_subtotal,
      case when v_opening then 'ยอดยกมา - ' else 'รายได้จากงานรับเหมา/ขาย - ' end || new.invoice_no);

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

    if v_opening then
      update journal_entries
         set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now()
       where id = v_jv_id;
    end if;
  end if;

  return new;
end;
$$;

-- internal: two-line approved journal. Never callable from the API (it has no role check).
create or replace function public._post_opening_journal(
  p_date date, p_debit_account uuid, p_credit_account uuid, p_amount numeric, p_description text, p_reference_id uuid
) returns text
language plpgsql set search_path = public as $$
declare
  v_jv_id uuid;
  v_jv_no text := public.generate_journal_entry_no(p_date, 'JV');
begin
  insert into journal_entries (entry_no, entry_date, source_module, reference_type, reference_id, description, accounting_status, created_by)
  values (v_jv_no, p_date, 'manual', 'MANUAL', p_reference_id, p_description, 'รอดำเนินการ', auth.uid())
  returning id into v_jv_id;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description) values
    (v_jv_id, p_debit_account, p_amount, 0, p_description),
    (v_jv_id, p_credit_account, 0, p_amount, p_description);
  -- approved after the lines, so check_journal_entry_balance sees them
  update journal_entries
     set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now()
   where id = v_jv_id;
  return v_jv_no;
end $$;
revoke all on function public._post_opening_journal(date, uuid, uuid, numeric, text, uuid) from public, anon, authenticated;

create or replace function public.create_ap_opening(
  p_vendor_id uuid, p_vendor_name text, p_invoice_no text, p_invoice_date date, p_due_date date, p_amount numeric
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_amount numeric(15,2) := round(coalesce(p_amount, 0), 2);
  v_date date := coalesce(p_invoice_date, current_date);
  v_name text := nullif(trim(p_vendor_name), '');
  v_ap_id uuid;
  v_ap_no text;
  v_jv_no text;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if v_name is null then raise exception 'กรุณาระบุชื่อผู้จำหน่าย'; end if;
  if v_amount <= 0 then raise exception 'ยอดหนี้ยกมาต้องมากกว่า 0'; end if;

  v_ap_no := public.next_monthly_doc_no('AP-OB-', v_date);
  insert into accounts_payable (ap_no, vendor_id, vendor_name, invoice_no, invoice_date, due_date,
                                total_debt, paid_amount, remaining_amount, status, credit_days)
  values (v_ap_no, p_vendor_id, v_name,
          coalesce(nullif(trim(p_invoice_no), ''), v_ap_no), v_date, coalesce(p_due_date, v_date),
          v_amount, 0, v_amount, 'pending', 30)
  returning id into v_ap_id;

  v_jv_no := public._post_opening_journal(v_date, acct_role('opening_balance_equity'), acct_role('ap_trade'),
                                          v_amount, 'ยอดยกมาเจ้าหนี้การค้า ' || v_ap_no || ' ' || v_name, v_ap_id);
  return jsonb_build_object('ap_id', v_ap_id, 'ap_no', v_ap_no, 'entry_no', v_jv_no);
end $$;
revoke all on function public.create_ap_opening(uuid, text, text, date, date, numeric) from public, anon;
grant execute on function public.create_ap_opening(uuid, text, text, date, date, numeric) to authenticated;

create or replace function public.create_item_with_opening(
  p_item_code text, p_item_name text, p_unit text, p_category_id uuid, p_qty numeric, p_unit_cost numeric,
  p_reorder_point numeric, p_image_url text, p_date date
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_qty numeric(12,2) := round(coalesce(p_qty, 0), 2);
  v_cost numeric(15,2) := round(coalesce(p_unit_cost, 0), 2);
  v_date date := coalesce(p_date, current_date);
  v_val numeric(15,2);
  v_item_id uuid;
  v_inv_acc uuid;
  v_jv_no text;
begin
  if not public.can_write('stock_master') then
    raise exception 'ไม่มีสิทธิ์เพิ่มวัสดุ' using errcode = '42501';
  end if;
  if nullif(trim(p_item_name), '') is null then raise exception 'กรุณาระบุชื่อวัสดุ'; end if;
  if v_qty < 0 or v_cost < 0 then raise exception 'จำนวนและต้นทุนต้องไม่ติดลบ'; end if;

  -- a duplicate code or name raises 23505 as is: the page retries with the next code
  insert into inventory_items (item_code, item_name, unit, category_id, qty_on_hand, reorder_point, avg_unit_cost, image_url, updated_at)
  values (p_item_code, trim(p_item_name), coalesce(nullif(trim(p_unit), ''), 'ชิ้น'), p_category_id, v_qty,
          coalesce(p_reorder_point, 0), v_cost, p_image_url, now())
  returning id into v_item_id;

  if v_qty > 0 then
    insert into stock_lots (item_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_by)
    values (v_item_id, 'migration', v_date, v_qty, v_qty, v_cost, auth.uid());

    v_val := round(v_qty * v_cost, 2);
    if v_val > 0 then
      select id into v_inv_acc from chart_of_accounts where account_code = '1140-01';
      if v_inv_acc is null then raise exception 'ไม่พบบัญชี 1140-01 ในผังบัญชี — ยังไม่ได้บันทึกวัสดุ'; end if;
      v_jv_no := public._post_opening_journal(v_date, v_inv_acc, acct_role('opening_balance_equity'),
                   v_val, 'ยอดตั้งต้นวัสดุ ' || p_item_code || ' ' || trim(p_item_name), v_item_id);
    end if;
  end if;

  return jsonb_build_object('item_id', v_item_id, 'entry_no', v_jv_no);
end $$;
revoke all on function public.create_item_with_opening(text, text, text, uuid, numeric, numeric, numeric, text, date) from public, anon;
grant execute on function public.create_item_with_opening(text, text, text, uuid, numeric, numeric, numeric, text, date) to authenticated;

create or replace function public.create_opening_journal(
  p_date date, p_debit_account_id uuid, p_credit_account_id uuid, p_amount numeric, p_description text
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_amount numeric(15,2) := round(coalesce(p_amount, 0), 2);
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if p_date is null then raise exception 'กรุณาระบุวันที่ยกยอด'; end if;
  if v_amount <= 0 then raise exception 'ยอดยกมาต้องมากกว่า 0'; end if;
  if p_debit_account_id is not distinct from p_credit_account_id
     or (select count(*) from chart_of_accounts
          where id in (p_debit_account_id, p_credit_account_id) and coalesce(is_active, true)) <> 2 then
    raise exception 'กรุณาเลือกบัญชีเดบิตและเครดิตที่เปิดใช้งานและไม่ซ้ำกัน';
  end if;
  return public._post_opening_journal(p_date, p_debit_account_id, p_credit_account_id, v_amount,
                                      coalesce(nullif(trim(p_description), ''), 'ยอดยกมาต้นงวด'), null);
end $$;
revoke all on function public.create_opening_journal(date, uuid, uuid, numeric, text) from public, anon;
grant execute on function public.create_opening_journal(date, uuid, uuid, numeric, text) to authenticated;

commit;

notify pgrst, 'reload schema';
