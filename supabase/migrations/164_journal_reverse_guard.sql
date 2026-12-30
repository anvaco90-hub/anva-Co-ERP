-- ============================================================================
-- Migration 164: journal reverse, approved-journal guards, ADJ auto-approve,
--                protected account codes
--
--  Live bodies read from dev_schema.sql (dump 2026-12-15):
--    prevent_modifying_approved_journal_lines L4011 (a NO-OP: its approved branch is `null;`),
--      trigger trg_prevent_approved_lines_mod L7775 (BEFORE DELETE OR UPDATE on journal_entry_lines);
--    sales_billing_void_journal L4144; adjust_stock L228 (= 043 + role-guard-071); acct_role L200;
--    can_write L555 / module_write_roles L2549 ('accounting' = admin, management, accounting);
--    trg_coa_protect_role_accounts L4882 (trigger L7715, BEFORE UPDATE OF is_active, account_category);
--    check_journal_entry_balance L1180 (BEFORE UPDATE OF accounting_status, trigger L7799);
--    expense_sync_accounting_status L2410 (AFTER UPDATE OF accounting_status; keys on
--      expenses.journal_entry_id = new.id, so approving a reversal never touches an expense);
--    tax_records L6792 (status, journal_entry_id); accounting_account_roles L5290 (role_key, account_id).
--  Later redefinitions: grep over supabase/migrations: prevent_modifying_approved_journal_lines only
--  in 003/011/016; sales_billing_void_journal only 051; adjust_stock last in 043/071 (091 only
--  mentions it); none of 144-163 redefines these. audit_note comes from 157 (revoked from
--  authenticated, so reverse_journal_entry is SECURITY DEFINER).
--
--  1. prevent_modifying_approved_journal_lines (replaces the no-op; trigger kept as is):
--     UPDATE / DELETE of a line whose journal is approved ('approved', 'อนุมัติแล้ว', 'posted', the
--     live set) raises 'JV ที่อนุมัติแล้วแก้ไข/ลบไม่ได้ ให้ใช้กลับรายการ' (P0001). On UPDATE both OLD and
--     NEW journal_entry_id are checked (a line cannot be moved into an approved journal).
--     INSERT is NOT guarded (the trigger is UPDATE/DELETE only): _finalize_stock_issue_posting,
--     post_module_jvs and cancel flows insert lines into a header that is already approved.
--     shortcut: an API client can still INSERT extra lines into an approved journal; upgrade by
--     moving manual JV entry to an RPC and guarding INSERT for API sessions.
--     Now SECURITY DEFINER so RLS cannot hide the header (a hidden header would read as "not
--     approved" and let the change through).
--  2. trg_00_approved_journal_guard (new, BEFORE UPDATE OF accounting_status, source_key on
--     journal_entries, WHEN old.accounting_status in the line guard's approved set ('approved',
--     'อนุมัติแล้ว', 'posted'), fix round 1): refuses ANY change of accounting_status (final fix A:
--     also approved -> 'posted' / 'approved', which used to pass and then escaped 159 rule 4 and the
--     158 JV self row; those two now test the same three-value set) and any change to source_key
--     ('JV ที่อนุมัติแล้วเปลี่ยนสถานะหรือรหัสอ้างอิงไม่ได้ ให้ใช้กลับรายการ', P0001). Re-saving the same
--     status is allowed. Moving a journal TO approved and every change to a non-approved
--     journal are untouched (the WHEN clause does not fire). Other columns (description,
--     approved_by/at, ...) stay editable. Without it, rule 4 of 159 could be bypassed by flipping the
--     status then deleting, or by setting source_key and calling unpost_module_jvs.
--     Name sorts before trg_verify_journal_balance, so the refusal raises first.
--     Bypass for both guards: current_setting('app.void_journal', true) = 'on' (set only by
--     unpost_module_jvs, migration 159), plus the 159 rule-0 maintenance case (service_role, or
--     session_user 'postgres' with no JWT claims: migrations, reset script, plain SQL Editor).
--     DEVIATION: the plan names app.void_journal as the only bypass; maintenance is added so the
--     guards behave exactly like 159's delete guard (which already lets maintenance delete approved
--     journals). API sessions (session_user 'authenticator') never match it.
--  3. reverse_journal_entry(p_entry_id uuid, p_reason text) returns uuid (new):
--     - role: can_write('accounting') (= admin, management, accounting; service_role passes), as
--       unpost_module_jvs / 163; errcode 42501 only for the role check, every other refusal P0001.
--     - reason required; the original is locked FOR UPDATE; refusals, all BEFORE any write:
--         not 'อนุมัติแล้ว'; source_key not null (a module journal: un-post on its page; or a
--         'REV:' reversal itself); a journal with source_key 'REV:' || id exists (already reversed);
--         reference_id not null, or any base table with a journal_entry_id column (other than
--         journal_entry_lines / tax_records) points at it: the journal belongs to a source document
--         (EXP/INV/CN/PAY/RC/ISS/RI/ADJ/DEP/payroll...) whose own cancel flow reverses it;
--         a filed tax record ('ยื่นภาษีแล้ว'); no lines.
--       Every journal_entry_id column on dev is uuid (expenses, tax_receipts, payment_transactions,
--       asset_depreciation_postings, credit_notes, goods_receipts, payroll_entries,
--       stock_adjustments, stock_issues; dev_schema.sql), so the dynamic `= $1` compares uuid = uuid.
--       Why the document refusal: cancel_expense, cancel_sales_document, cancel_po_payment and
--       void_payment_preparation call sales_billing_void_journal without checking for a 'REV:'
--       marker, so reversing their journal here first would be reversed a second time on cancel.
--       Reversing a module journal would leave its REV row behind when unpost_module_jvs deletes
--       the original by prefix. Result: only manual journals (JournalEntriesPage, opening balance)
--       can be reversed. Owner decision pending for RI / ADJ journals (no undo path today).
--     - REUSES sales_billing_void_journal(p_entry_id, null) (mirrored lines, pending, current_date,
--       original untouched; it also voids non-filed tax_records of the journal). The reversal is
--       found as 162/163 do (reference + description 'กลับรายการ ' || description, pending), but
--       excluding ids that matched BEFORE the call, so an older pending reversal with the same
--       text (manual journals have reference_id NULL) is never picked.
--     - one UPDATE on the reversal: description 'กลับรายการ <entry_no>: <reason>', status
--       'อนุมัติแล้ว', approved_by/at, source_key 'REV:' || original id (unique index
--       ux_journal_entries_source_key allows one per original). check_journal_entry_balance runs.
--     - app.void_journal is NOT set (DEVIATION from the plan header): the function never updates
--       or deletes the original or any line; it only updates the reversal while that row is still
--       pending, which the guards do not cover. A smaller bypass surface.
--     - period lock: the reversal row is dated current_date, so Task 11's journal_entries trigger
--       checks TODAY only. To refuse an original dated in a locked period (Review Focus 5) the
--       function calls public.assert_period_open(<original entry_date>) when that function exists
--       (Task 11 interface, migration 165); before 165 the call is skipped.
--     - audit_note('journal_entries', original id, 'REVERSE', entry_no, reason); the 157 row trigger
--       also logs the INSERT/UPDATE of the reversal.
--     - grants: revoke from public, anon; grant authenticated.
--  4. adjust_stock: live body unchanged except ONE statement after its two lines are inserted:
--     `update public.journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv_id;`
--     (the 130 / pay_po_ap pattern: insert pending, lines, then approve, so
--     check_journal_entry_balance runs; ISS inserts approved directly and skips that check).
--     Existing pending ADJ journals are NOT backfilled (approve them by hand in JournalEntriesPage).
--     ADJ paths checked: delete_inventory_item_cascade / clear_mock_store_data delete
--     stock_adjustments, never journals; AdjustStock.jsx / ItemsMaster.jsx never write journals.
--  5. trg_coa_protect_code (new, BEFORE UPDATE OF account_code on chart_of_accounts): refuses a
--     changed account_code when the OLD code is one hard-coded in DB function bodies or the account
--     is in accounting_account_roles. List = plan's 1140-01, 5110-01, 5230-01, 5240-01, 1590-01
--     plus (DEVIATION, found by grep of dev_schema.sql function bodies) 2110-01 and 1150-01
--     (post_goods_receipt_accounting_and_ap raises when missing, pay_payment_preparation fallback)
--     and 5250-01 (pay_po_ap fee). Same list in src/lib/journalGuards.js PROTECTED_ACCOUNT_CODES.
--     Active / category protection stays with coa_protect_role_accounts (no duplicate trigger).
--
--  NOTE for Task 11 (period lock, migration 165): the header guard still allows editing
--  entry_date (and other non-status columns) of an approved journal, so the period-lock trigger
--  must check BOTH OLD.entry_date and NEW.entry_date on UPDATE (moving a journal into or out of a
--  locked range must both be refused).
--
--  Callers that write journal headers / lines, checked against the new guards
--  (grep "update journal_entr", "delete from journal_entr" over dev_schema.sql and
--  supabase/migrations/*.sql incl. 157-163; grep .from('journal_entr...').update/delete/upsert in src/):
--    DB, move a journal TO approved (allowed, WHEN clause does not fire on a pending OLD):
--      cancel_po_payment L844 (approves its pending reversal), create_cash_tax_receipt L1720,
--      create_tax_receipt L2052, pay_expense L2968 (+153: also approves the pending EXP journal),
--      pay_payment_preparation L3219, pay_po_ap L3460, 162 cancel_stock_issue and
--      163 cancel_asset_depreciation_posting (approve + set source_key on the PENDING reversal),
--      adjust_stock (this migration).
--    DB, other writes:
--      sales_billing_void_journal L4155: sets 'ยกเลิก' only on a PENDING journal (allowed); an
--        approved original is left untouched and gets a new reversal (allowed: INSERT).
--      post_goods_receipt_accounting_and_ap L3742: deletes lines only while its RI journal is
--        'รอดำเนินการ' (allowed).
--      unpost_module_jvs (159) / post_module_jvs: hard-delete approved module journals (lines go
--        by ON DELETE CASCADE): app.void_journal = 'on' (allowed).
--      cancel_expense / cancel_expense_of_cancelled_po: update expenses.accounting_status, not
--        journal_entries (unaffected). No function sets an approved journal to 'ยกเลิก'.
--      expense_sync_accounting_status / check_journal_entry_balance: triggers, no journal write.
--    Client (src/):
--      approve buttons TO approved: JournalEntriesPage L101, GeneralLedgerView L67,
--        ChartOfAccountsPage L433 (opening balance), creditNoteAccounting L463/L551,
--        receivePayment L264, AssetManagementPage L611, ExpensesPage L359 (allowed; re-approving an
--        approved row keeps the same status, allowed; writing 'อนุมัติแล้ว' over a legacy 'approved' /
--        'posted' row is now refused, final fix A).
--      save-failure rollbacks deleting lines/header: creditNoteAccounting L16-17, receivePayment
--        L181/L252-253, AssetManagementPage L567-568, ExpensesPage L301-302: each runs only before
--        its approve step (approve is the last statement), so the journal is still pending (allowed).
--    SQL check scripts (supabase/tests/*.sql; fix round 1):
--      083_grn_accounts_required_checks L40 and 101_grn_clears_vendor_advance_checks L47 flip
--        approved RI/PAY journals to 'ยกเลิก' with admin JWT claims (not maintenance): they now set
--        app.void_journal = 'on' right before the flip (the script's final error rolls it back).
--        083 also renames 1140-01 / 1150-01 / 2110-01: it now disables coa_protect_code inside its
--        transaction first (only when the trigger exists).
--      101 L67-68 update lines of its own PENDING 'TEST-101-P' journal (allowed). Every other
--        script that writes journals runs with no claims (maintenance) or service_role claims
--        (134-151, incl. 144's approved -> pending flip), which both guards let through;
--        058/080/081/094/150 set authenticated claims but write no journal or account code after.
--  FK actions on journal_entry_lines: only journal_entry_id ON DELETE CASCADE (no SET NULL that
--  would turn into a guarded UPDATE).
--
-- Idempotent. FILE ONLY: not applied. Apply as one transaction on dev first (after 157-163);
-- reload the PostgREST schema afterwards.
-- ============================================================================
begin;

-- 1. approved-line guard -------------------------------------------------------
create or replace function public.prevent_modifying_approved_journal_lines()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
begin
  -- unpost_module_jvs, or maintenance (same rule 0 as enforce_delete_policy, migration 159)
  if current_setting('app.void_journal', true) = 'on'
     or auth.role() = 'service_role' or (session_user = 'postgres' and auth.role() is null) then
    return coalesce(new, old);
  end if;

  if tg_op = 'UPDATE' then
    v_ids := array[old.journal_entry_id, new.journal_entry_id];
  else
    v_ids := array[old.journal_entry_id];
  end if;

  if exists (select 1 from journal_entries
              where id = any (v_ids) and accounting_status in ('approved', 'อนุมัติแล้ว', 'posted')) then
    raise exception 'JV ที่อนุมัติแล้วแก้ไข/ลบไม่ได้ ให้ใช้กลับรายการ';  -- P0001: 42501 would read as "view only"
  end if;

  return coalesce(new, old);
end $$;

revoke all on function public.prevent_modifying_approved_journal_lines() from public, anon, authenticated;

-- 2. approved-header guard ------------------------------------------------------
create or replace function public.prevent_modifying_approved_journal_header()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_setting('app.void_journal', true) = 'on'
     or auth.role() = 'service_role' or (session_user = 'postgres' and auth.role() is null) then
    return new;
  end if;
  -- any status change of an approved journal (even approved -> 'posted', which 159 rule 4 /
  -- document_links once missed: no CHECK on accounting_status) or touching source_key (final fix A)
  if new.accounting_status is distinct from old.accounting_status
     or new.source_key is distinct from old.source_key then
    raise exception 'JV ที่อนุมัติแล้วเปลี่ยนสถานะหรือรหัสอ้างอิงไม่ได้ ให้ใช้กลับรายการ';
  end if;
  return new;
end $$;

revoke all on function public.prevent_modifying_approved_journal_header() from public, anon, authenticated;

drop trigger if exists trg_00_approved_journal_guard on public.journal_entries;
create trigger trg_00_approved_journal_guard
  before update of accounting_status, source_key on public.journal_entries
  for each row
  when (old.accounting_status in ('approved', 'อนุมัติแล้ว', 'posted'))  -- same set as the line guard
  execute function public.prevent_modifying_approved_journal_header();

-- 3. reverse_journal_entry ------------------------------------------------------
create or replace function public.reverse_journal_entry(p_entry_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_orig journal_entries%rowtype;
  v_desc text;
  v_before uuid[];
  v_rev uuid;
  v_tbl text;
  v_hit boolean;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการกลับรายการ'; end if;

  select * into v_orig from journal_entries where id = p_entry_id for update;
  if not found then raise exception 'ไม่พบสมุดรายวัน'; end if;
  if v_orig.accounting_status is distinct from 'อนุมัติแล้ว' then
    raise exception 'กลับรายการได้เฉพาะสมุดรายวันที่อนุมัติแล้ว (สถานะปัจจุบัน "%")', v_orig.accounting_status;
  end if;
  if v_orig.source_key like 'REV:%' then
    raise exception 'สมุดรายวัน % เป็นรายการกลับบัญชีอยู่แล้ว กลับรายการซ้ำไม่ได้', v_orig.entry_no;
  end if;
  if v_orig.source_key is not null then
    raise exception 'สมุดรายวัน % สร้างจากหน้าโมดูล ให้ยกเลิกลงบัญชีที่หน้าต้นทางแทน', v_orig.entry_no;
  end if;
  if exists (select 1 from journal_entries where source_key = 'REV:' || p_entry_id) then
    raise exception 'สมุดรายวัน % ถูกกลับรายการแล้ว', v_orig.entry_no;
  end if;

  -- a journal owned by a source document is reversed by that document's cancel (see header)
  if v_orig.reference_id is not null then
    raise exception 'สมุดรายวัน % มาจากเอกสารต้นทาง (%) ให้ยกเลิกที่เอกสารต้นทางแทน', v_orig.entry_no, coalesce(v_orig.reference_type, '-');
  end if;
  for v_tbl in
    select c.table_name
      from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema = 'public' and c.column_name = 'journal_entry_id' and t.table_type = 'BASE TABLE'
       and c.table_name not in ('journal_entry_lines', 'tax_records')
  loop
    execute format('select exists (select 1 from public.%I where journal_entry_id = $1)', v_tbl) into v_hit using p_entry_id;
    if v_hit then
      raise exception 'สมุดรายวัน % ผูกกับเอกสารต้นทาง (%) ให้ยกเลิกที่เอกสารต้นทางแทน', v_orig.entry_no, v_tbl;
    end if;
  end loop;

  if exists (select 1 from tax_records where journal_entry_id = p_entry_id and status = 'ยื่นภาษีแล้ว') then
    raise exception 'มีรายการภาษีที่ยื่นแล้ว กลับรายการไม่ได้';
  end if;
  if not exists (select 1 from journal_entry_lines where journal_entry_id = p_entry_id) then
    raise exception 'สมุดรายวัน % ไม่มีรายการบัญชี ไม่มีอะไรให้กลับรายการ', v_orig.entry_no;
  end if;

  -- locked period of the ORIGINAL (Task 11 checks only the reversal's own date, current_date)
  if to_regprocedure('public.assert_period_open(date)') is not null then
    execute 'select public.assert_period_open($1)' using v_orig.entry_date;
  end if;

  -- reuse the existing reversal routine, then approve the reversal it creates
  v_desc := 'กลับรายการ ' || coalesce(v_orig.description, v_orig.entry_no);
  select coalesce(array_agg(id), '{}') into v_before from journal_entries
   where reference_type is not distinct from v_orig.reference_type
     and reference_id is not distinct from v_orig.reference_id
     and accounting_status = 'รอดำเนินการ' and description = v_desc;

  perform sales_billing_void_journal(p_entry_id, null);

  select id into v_rev from journal_entries
   where reference_type is not distinct from v_orig.reference_type
     and reference_id is not distinct from v_orig.reference_id
     and accounting_status = 'รอดำเนินการ' and description = v_desc
     and id <> all (v_before)
   order by created_at desc, entry_no desc limit 1;
  if v_rev is null then
    raise exception 'กลับรายการไม่สำเร็จ: ไม่พบรายการกลับบัญชีของ %', v_orig.entry_no;
  end if;

  update journal_entries
     set description = 'กลับรายการ ' || v_orig.entry_no || ': ' || trim(p_reason),
         accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now(),
         source_key = 'REV:' || p_entry_id
   where id = v_rev;

  perform public.audit_note('journal_entries', p_entry_id, 'REVERSE', v_orig.entry_no, trim(p_reason));
  return v_rev;
end $$;

revoke all on function public.reverse_journal_entry(uuid, text) from public, anon;
grant execute on function public.reverse_journal_entry(uuid, text) to authenticated;

-- 4. adjust_stock: ADJ journal approved like ISS / PAY ------------------------------
create or replace function public.adjust_stock(p_item_id uuid, p_source_project_id uuid, p_new_qty numeric, p_unit_cost numeric, p_reason text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_adj_id uuid;
  v_adj_no text;
  v_cur_qty numeric(12,2) := 0;
  v_cur_avg numeric(15,2) := 0;
  v_eff_cost numeric(15,2) := 0;
  v_diff numeric(12,2) := 0;
  v_abs_qty numeric(12,2) := 0;
  v_next_avg numeric(15,2) := 0;
  v_val numeric(15,2) := 0;
  v_inv_acc_id uuid;
  v_cost_acc_id uuid;
  v_jv_no text;
  v_jv_id uuid;
begin
  -- role-guard-071
  if coalesce(auth.role(), '') <> 'service_role' and coalesce(get_my_role(), '') <> all ('{store,admin}'::text[]) then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  select coalesce(qty_on_hand, 0), coalesce(avg_unit_cost, 0)
  into v_cur_qty, v_cur_avg
  from public.inventory_items
  where id = p_item_id
  for update;

  v_eff_cost := case
    when coalesce(p_unit_cost, 0) > 0 then round(p_unit_cost, 2)
    else round(v_cur_avg, 2)
  end;

  begin
    v_adj_no := public.next_doc_no('ADJ');
  exception when others then
    v_adj_no := 'ADJ' || to_char(current_date, 'YYMM') || lpad(floor(random()*9000 + 1000)::text, 4, '0');
  end;

  insert into public.stock_adjustments (
    adj_no, item_id, source_project_id, qty_before, qty_after, unit_cost, reason, created_at
  ) values (
    v_adj_no, p_item_id, p_source_project_id, v_cur_qty, p_new_qty, v_eff_cost, p_reason, now()
  ) returning id into v_adj_id;

  v_diff := p_new_qty - v_cur_qty;
  v_abs_qty := abs(v_diff);

  if v_diff > 0 then
    v_next_avg := case
      when p_new_qty > 0 then round(((v_cur_qty * v_cur_avg) + (v_abs_qty * v_eff_cost)) / p_new_qty, 2)
      else v_eff_cost
    end;

    update public.inventory_items
    set qty_on_hand = p_new_qty,
        avg_unit_cost = v_next_avg,
        updated_at = now()
    where id = p_item_id;

    insert into public.stock_lots (
      item_id, source_project_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_at
    ) values (
      p_item_id, p_source_project_id, 'adjustment', current_date, v_abs_qty, v_abs_qty, v_eff_cost, now()
    );
  else
    update public.inventory_items
    set qty_on_hand = p_new_qty,
        updated_at = now()
    where id = p_item_id;

    if v_diff < 0 then
      perform public.consume_stock_lots_fifo(p_item_id, v_abs_qty);
    end if;
  end if;

  v_val := round(v_abs_qty * v_eff_cost, 2);
  if v_val > 0 and v_diff <> 0 then
    select id into v_inv_acc_id from public.chart_of_accounts where account_code = '1140-01' limit 1;
    select id into v_cost_acc_id from public.chart_of_accounts where account_code = '5110-01' limit 1;

    if v_inv_acc_id is not null and v_cost_acc_id is not null then
      begin
        v_jv_no := public.generate_journal_entry_no(current_date, 'JV');
      exception when others then
        v_jv_no := 'JV' || to_char(current_date, 'YYYYMM') || lpad(floor(random()*9000 + 1000)::text, 4, '0');
      end;

      insert into public.journal_entries (
        entry_no, entry_date, reference_type, reference_id, project_id, description, accounting_status
      ) values (
        v_jv_no, current_date, 'ADJ', v_adj_id, p_source_project_id,
        case when v_diff > 0 then 'รับคืนพัสดุเข้าสโตร์ ' else 'ตัดปรับปรุง/ชำรุดพัสดุ ' end || v_adj_no || ': ' || coalesce(p_reason, ''),
        'รอดำเนินการ'
      ) returning id into v_jv_id;

      if v_diff > 0 then
        insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description) values
          (v_jv_id, v_inv_acc_id, v_val, 0, 'รับคืนวัสดุเข้าสต็อก - ' || v_adj_no),
          (v_jv_id, v_cost_acc_id, 0, v_val, 'ลดต้นทุนวัสดุโครงการ - ' || v_adj_no);
      else
        insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description) values
          (v_jv_id, v_cost_acc_id, v_val, 0, 'ตัดวัสดุชำรุด/สูญหาย - ' || v_adj_no),
          (v_jv_id, v_inv_acc_id, 0, v_val, 'ลดยอดสต็อกวัสดุ - ' || v_adj_no);
      end if;

      -- adj-auto-approve-164: approved like ISS / PAY; after the lines so check_journal_entry_balance runs
      update public.journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv_id;

      update public.stock_adjustments set journal_entry_id = v_jv_id where id = v_adj_id;
    end if;
  end if;

  return v_adj_id;
end;
$$;

-- 5. protected account codes ---------------------------------------------------
create or replace function public.trg_coa_protect_code()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.account_code is distinct from old.account_code
     and (old.account_code = any (array['1140-01', '5110-01', '5230-01', '5240-01', '1590-01', '2110-01', '1150-01', '5250-01'])
          or exists (select 1 from public.accounting_account_roles where account_id = old.id)) then
    raise exception 'เปลี่ยนรหัสบัญชี % ไม่ได้: ระบบใช้รหัสนี้ลงบัญชีอัตโนมัติ (บทบาทบัญชี/ฟังก์ชันระบบ)', old.account_code;
  end if;
  return new;
end $$;

revoke all on function public.trg_coa_protect_code() from public, anon, authenticated;

drop trigger if exists coa_protect_code on public.chart_of_accounts;
create trigger coa_protect_code
  before update of account_code on public.chart_of_accounts
  for each row execute function public.trg_coa_protect_code();

commit;

-- ============================================================================
-- PENDING-OWNER checks (dev uvtwigedoqnjevamcvre only, after applying 157-164).
-- Run each block separately in the SQL Editor. Every block ends in ROLLBACK, so no test
-- data is left behind. Run a whole block at once (ids are kept in transaction-local
-- settings t.*). Substitute <ADMIN_UUID> = profiles.id of an active admin (can read audit_log
-- in the same block), <ACC_UUID> = an active admin or accounting user, <STORE_UUID> = an active
-- store user. Accounts 5240-01 and 1590-01 must exist.
-- A block that sets request.jwt.claims runs as that user (159 rule 0 does not apply).
-- ============================================================================
--
-- -- 1. Reverse an approved manual JV: expect a new journal 'อนุมัติแล้ว' with source_key
-- --    'REV:<orig id>', description 'กลับรายการ JV-T164: test 164', per-account sum over both = 0,
-- --    one REVERSE audit row; 1b (second reverse) and 1c (reverse the reversal) refused.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status, source_module)
--   values ('JV-T164', current_date, 'MANUAL', 'test 164', 'รอดำเนินการ', 'manual');  -- reference_type check allows MANUAL, not JV
-- insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
--   select j.id, c.id, case c.account_code when '5240-01' then 500 else 0 end, case c.account_code when '1590-01' then 500 else 0 end, 'test 164'
--     from public.journal_entries j cross join public.chart_of_accounts c
--    where j.entry_no = 'JV-T164' and c.account_code in ('5240-01', '1590-01');
-- update public.journal_entries set accounting_status = 'อนุมัติแล้ว' where entry_no = 'JV-T164';
-- select set_config('t.jv', (select id::text from public.journal_entries where entry_no = 'JV-T164'), true);
-- select set_config('t.rev', public.reverse_journal_entry(current_setting('t.jv')::uuid, 'test 164')::text, true);
-- select entry_no, accounting_status, source_key, description from public.journal_entries where id = current_setting('t.rev')::uuid;
-- select l.account_id, sum(l.debit - l.credit) as must_be_0 from public.journal_entry_lines l
--  where l.journal_entry_id in (current_setting('t.jv')::uuid, current_setting('t.rev')::uuid) group by 1;
-- select action, note from public.audit_log where record_id = current_setting('t.jv')::uuid and action = 'REVERSE';
-- -- 1b. expect 'สมุดรายวัน JV-T164 ถูกกลับรายการแล้ว'
-- select public.reverse_journal_entry(current_setting('t.jv')::uuid, 'again');
-- rollback;
-- -- 1c. repeat block 1 up to t.rev, then instead of 1b:
-- --     select public.reverse_journal_entry(current_setting('t.rev')::uuid, 'again');
-- --     expect '... เป็นรายการกลับบัญชีอยู่แล้ว กลับรายการซ้ำไม่ได้'. End with rollback;
--
-- -- 2. Editing / deleting a line of an approved JV through the API is refused
-- --    (expect 'JV ที่อนุมัติแล้วแก้ไข/ลบไม่ได้ ให้ใช้กลับรายการ' for each statement; run 2a / 2b
-- --    separately because the first error aborts the transaction).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC_UUID>","role":"authenticated"}', true);
-- update public.journal_entry_lines set debit = debit + 1
--  where id = (select l.id from public.journal_entry_lines l join public.journal_entries j on j.id = l.journal_entry_id
--               where j.accounting_status = 'อนุมัติแล้ว' limit 1);                    -- 2a
-- rollback;
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC_UUID>","role":"authenticated"}', true);
-- delete from public.journal_entry_lines
--  where id = (select l.id from public.journal_entry_lines l join public.journal_entries j on j.id = l.journal_entry_id
--               where j.accounting_status = 'อนุมัติแล้ว' limit 1);                    -- 2b
-- rollback;
--
-- -- 3. Header status flip and source_key change on an approved JV are refused
-- --    (expect 'JV ที่อนุมัติแล้วเปลี่ยนสถานะหรือรหัสอ้างอิงไม่ได้ ให้ใช้กลับรายการ'; 3a / 3b separately);
-- --    3c (description edit) succeeds.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC_UUID>","role":"authenticated"}', true);
-- update public.journal_entries set accounting_status = 'รอดำเนินการ'
--  where id = (select id from public.journal_entries where accounting_status = 'อนุมัติแล้ว' limit 1);   -- 3a
-- rollback;
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC_UUID>","role":"authenticated"}', true);
-- update public.journal_entries set source_key = 'LABOR:hack:1'
--  where id = (select id from public.journal_entries where accounting_status = 'อนุมัติแล้ว' and source_key is null limit 1);  -- 3b
-- rollback;
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC_UUID>","role":"authenticated"}', true);
-- update public.journal_entries set description = description
--  where id = (select id from public.journal_entries where accounting_status = 'อนุมัติแล้ว' limit 1);   -- 3c: UPDATE 1
-- rollback;
-- -- 3d. (final fix A) approved -> 'posted' is refused too (same message as 3a); before the fix
-- --     this passed and the row could then be deleted by its creator.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC_UUID>","role":"authenticated"}', true);
-- update public.journal_entries set accounting_status = 'posted'
--  where id = (select id from public.journal_entries where accounting_status = 'อนุมัติแล้ว' limit 1);   -- 3d
-- rollback;
--
-- -- 4. post_module_jvs re-post still works on an approved module JV (expect 1, 1, must_be_1).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC_UUID>","role":"authenticated"}', true);
-- select public.post_module_jvs('LABOR:x:', '[{"key":"LABOR:x:1","date":"2026-12-01","description":"test 164",
--   "lines":[{"code":"5240-01","debit":100,"credit":0},{"code":"1590-01","debit":0,"credit":100}]}]'::jsonb);
-- select public.post_module_jvs('LABOR:x:', '[{"key":"LABOR:x:1","date":"2026-12-01","description":"test 164",
--   "lines":[{"code":"5240-01","debit":100,"credit":0},{"code":"1590-01","debit":0,"credit":100}]}]'::jsonb);
-- select count(*) as must_be_1 from public.journal_entries where source_key like 'LABOR:x:%';
-- -- 4b. reversing a module JV is refused ('... สร้างจากหน้าโมดูล ให้ยกเลิกลงบัญชีที่หน้าต้นทางแทน')
-- select public.reverse_journal_entry((select id from public.journal_entries where source_key = 'LABOR:x:1'), 'x');
-- rollback;
--
-- -- 5. Cancelling an INV still works (expect: rows from the cancel, no guard error; the INV JV
-- --    still 'อนุมัติแล้ว' and unchanged; a new 'กลับรายการ ...' journal for it). The pick needs a live
-- --    INV with an approved JV and no filed tax record: if it returns no row, note it.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- select set_config('t.inv', (select r.id::text from public.tax_receipts r join public.journal_entries j on j.id = r.journal_entry_id
--   where r.status <> 'ยกเลิก' and j.accounting_status = 'อนุมัติแล้ว'
--     and not exists (select 1 from public.tax_records t where t.journal_entry_id = j.id and t.status = 'ยื่นภาษีแล้ว') limit 1), true);
-- select set_config('t.jv', (select journal_entry_id::text from public.tax_receipts where id = current_setting('t.inv')::uuid), true);
-- select * from public.cancel_sales_document('INV', current_setting('t.inv')::uuid, 'test 164', false);
-- select entry_no, accounting_status, description from public.journal_entries
--  where id = current_setting('t.jv')::uuid
--     or (reference_id = (select reference_id from public.journal_entries where id = current_setting('t.jv')::uuid)
--         and description like 'กลับรายการ %');
-- rollback;
-- -- 5b. Reversing an INV journal directly is refused ('... มาจากเอกสารต้นทาง (INV) ...' or '... ผูกกับเอกสารต้นทาง (tax_receipts) ...').
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- select public.reverse_journal_entry((select r.journal_entry_id from public.tax_receipts r join public.journal_entries j on j.id = r.journal_entry_id
--   where j.accounting_status = 'อนุมัติแล้ว' limit 1), 'x');
-- rollback;
--
-- -- 6. cancel_po_payment still works (expect: no guard error; the payment JV unchanged and still
-- --    'อนุมัติแล้ว'; its 'กลับรายการ ...' reversal 'อนุมัติแล้ว'). Pick needs an active PO payment
-- --    with a journal and no filed WHT: if none, note it.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- select set_config('t.pay', (select p.id::text from public.payment_transactions p
--   where p.journal_entry_id is not null and coalesce(p.status, 'active') <> 'cancelled' and p.document_type in ('PO', 'AP')
--     and not exists (select 1 from public.tax_records t where t.journal_entry_id = p.journal_entry_id and t.status = 'ยื่นภาษีแล้ว')
--   order by p.created_at desc limit 1), true);
-- select set_config('t.jv', (select journal_entry_id::text from public.payment_transactions where id = current_setting('t.pay')::uuid), true);
-- select public.cancel_po_payment(current_setting('t.pay')::uuid, 'test 164');
-- select j.entry_no, j.accounting_status, j.description from public.journal_entries j
--  where j.id = current_setting('t.jv')::uuid
--     or j.description = 'กลับรายการ ' || (select coalesce(o.description, o.entry_no) from public.journal_entries o where o.id = current_setting('t.jv')::uuid);
-- rollback;
--
-- -- 7. ADJ journal is approved (expect accounting_status 'อนุมัติแล้ว', Dr = Cr = 200).
-- begin;
-- insert into public.inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
--   values ('TEST-164', 'test 164 item', 'ชิ้น', 10, 100);
-- insert into public.stock_lots (item_id, lot_type, qty_received, qty_remaining, unit_cost)
--   select id, 'adjustment', 10, 10, 100 from public.inventory_items where item_code = 'TEST-164';
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<STORE_UUID>","role":"authenticated"}', true);
-- select set_config('t.adj', public.adjust_stock((select id from public.inventory_items where item_code = 'TEST-164'),
--   null, 8, null, 'test 164')::text, true);
-- reset role;
-- select j.accounting_status, sum(l.debit) dr, sum(l.credit) cr
--   from public.stock_adjustments a join public.journal_entries j on j.id = a.journal_entry_id
--   join public.journal_entry_lines l on l.journal_entry_id = j.id
--  where a.id = current_setting('t.adj')::uuid group by 1;
-- rollback;
--
-- -- 8. Protected code: renaming 1140-01 is refused ('เปลี่ยนรหัสบัญชี 1140-01 ไม่ได้ ...');
-- --    renaming a non-protected, non-role account succeeds.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC_UUID>","role":"authenticated"}', true);
-- update public.chart_of_accounts set account_code = '1140-99' where account_code = '1140-01';
-- rollback;
--
-- -- 9. anon cannot execute: expect "permission denied for function reverse_journal_entry".
-- begin; set local role anon;
-- select public.reverse_journal_entry(gen_random_uuid(), 'x');
-- rollback;
