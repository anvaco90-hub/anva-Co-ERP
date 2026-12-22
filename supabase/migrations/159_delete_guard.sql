-- ============================================================================
-- Migration 159: ownership defaults, BEFORE DELETE guard, approved-journal bypass
--
--  1. created_by (verified on dev_schema.sql 2026-12-15; migrations 144-158 add or change
--     no created_by on these tables):
--     - has the column, NO default -> set default auth.uid():
--         journal_entries, credit_notes, quotations, boqs, tax_receipts
--     - no column -> add created_by uuid references profiles(id) on delete set null default auth.uid():
--         projects, company_assets, retention_guarantees, fleet_card_expenses
--       (auth.uid() is evaluated once for existing rows at ALTER time: NULL in the SQL Editor)
--     - already default auth.uid(), untouched:
--         expenses, sales_invoices, purchase_orders, purchase_requisitions, delivery_notes,
--         daily_labor_sheets, inventory_items
--     - stamp trigger trg_00_stamp_created_by (BEFORE INSERT OR UPDATE OF created_by, all 16 tables):
--         new.created_by := coalesce(new.created_by, auth.uid()).
--       Why: a default is ignored when the client sends created_by: null explicitly.
--       creditNoteAccounting.js L447/L522 send `created_by: userId` and CreditNoteModal never
--       passes userId (default null), so every CN is stored with NULL owner and its save-failure
--       rollback (L456/L563) would be refused by rule 2 for a non-admin user.
--       Rows existing before this migration keep NULL: only admin/management can delete them.
--     - final fix E: the same trigger also fires BEFORE UPDATE OF created_by. Outside maintenance
--       (rule 0 below) and for roles other than admin/management it silently pins
--       new.created_by := old.created_by (no error), so a user cannot take over a colleague's row
--       with `update ... set created_by = auth.uid()` and then pass rule 2. INSERT is unchanged
--       (fill NULL only). Side effect: QuotationForm.jsx (~L979) sends created_by = editor on every
--       save; a non-admin editor no longer becomes the QT owner (a NULL-owner QT stays NULL).
--
--  2. unpost_module_jvs: live body (dev_schema.sql 4925 = migration 114, identical) plus ONE line
--     `perform set_config('app.void_journal','on',true);` before its two deletes. Permission and
--     filed-tax checks and the return value (row count of the journal delete) are unchanged.
--     Final fix B: the live prefix check `^[A-Z_]+:.+` accepted 'REV:<id>' (approved reversals
--     made by 162-164) and LIKE wildcards, and the bypass then deleted them. Now a whitelist
--     `^(RET|LABOR|FLEET|ALLOC):[^%_\\]+$` (the four prefixes built in src/lib/moduleJournal.js:
--     retentionPrefix, laborPrefix, fleetPrefix, allocPrefix = SITE allocation; P0001 Thai
--     message otherwise), and all three `like p_prefix || '%'` became the literal
--     `left(source_key, length(p_prefix)) = p_prefix`.
--     post_module_jvs is not touched: its live body (dev_schema.sql L3947, = 114) has no prefix
--     check of its own, it calls unpost_module_jvs(p_prefix) first (so a bad prefix raises
--     there) and already matches keys with left(e->>'key', length(p_prefix)) = p_prefix, so a
--     'REV:' key cannot be forged through it.
--
--  3. enforce_delete_policy() BEFORE DELETE row trigger trg_00_delete_guard on the 16 tables.
--     Rules, in order:
--       (0) maintenance: auth.role() = 'service_role', or session_user = 'postgres' with NO JWT
--           claims (auth.role() is null) -> allow. current_user is NOT used: SECURITY DEFINER
--           RPCs run as postgres. DEVIATION from the brief ("session_user = 'postgres'" alone):
--           also requiring "no claims" keeps migrations, reset scripts, pg_cron and plain SQL
--           Editor passing, while a SQL Editor session that sets request.jwt.claims is treated as
--           that user, so rules 1-4 can be tested on dev without the API. API sessions
--           (session_user = 'authenticator') never match rule 0.
--       (1) auth.uid() null -> 'ลบไม่ได้: ไม่ทราบผู้ใช้งาน'.
--       (J) journal_entries with current_setting('app.void_journal', true) = 'on' -> allow.
--           DEVIATION: the brief applies the bypass to rule 4 only. unpost_module_jvs runs in an
--           API session, so rule 2 would refuse an accounting user re-posting a module JV created
--           by another user (or any JV from before this migration: created_by NULL) and rule 3
--           would see the approved JV's own self row. unpost_module_jvs keeps its own
--           can_write('accounting') check; the setting is transaction-local and set_config is
--           not reachable through PostgREST (pg_catalog is not an exposed schema).
--       (C) credit_notes deleted by an FK cascade (pg_trigger_depth() > 1; only
--           credit_notes.invoice_id -> sales_invoices is ON DELETE CASCADE between guarded
--           tables) with status 'ยกเลิก' -> allow. The parent BL already passed this guard and
--           document_links('BL') ignores cancelled CNs (Review Focus 2); without this, a
--           cancelled CN made by another user would block deleting its BL.
--       (2) role not admin/management and created_by is distinct from auth.uid()
--           -> 'ลบไม่ได้: ลบได้เฉพาะรายการที่ตัวเองสร้าง'.
--       (3) document_links(type, id) non-empty (the row's own JV self row excluded)
--           -> 'ลบไม่ได้: มีเอกสารที่เกี่ยวข้องอยู่ (<first 3 doc_no>)'.
--       (4) journal_entries with accounting_status in ('approved', 'อนุมัติแล้ว', 'posted') -> refuse
--           (final fix A: same approved set as the 164 line/header guards and 158 JV self row).
--     Table -> document_links type (each checked against the 158 branch of the same name):
--       projects PROJECT, boqs BOQ, quotations QT, delivery_notes DN,
--       purchase_requisitions PR, purchase_orders PO, inventory_items ITEM,
--       company_assets ASSET, retention_guarantees RET (prefix 'RET:<id>:'),
--       daily_labor_sheets LABOR (prefix 'LABOR:<sheet id>:'), fleet_card_expenses FLEET
--       (month prefix 'FLEET:<YYYY-MM>:' from transaction_date), expenses EXP,
--       sales_invoices BL, tax_receipts INV, credit_notes CN, journal_entries JV
--       (158 returns a self row only for an approved JV, same three-value set as rule 4; a pending
--       JV returns nothing).
--     Trigger order: Postgres fires same-timing row triggers in name order (byte order).
--       'trg_00_delete_guard' < 'trg_po_delete_expense' (migration 096, BEFORE DELETE on
--       purchase_orders, cancels the linked expense), so a refused delete raises before that
--       side effect runs. The audit trigger (157) is AFTER and only runs for allowed deletes.
--
--  Delete paths that pass through the guard (all keep auth.uid() of the caller):
--    - delete_purchase_order / delete_purchase_requisition: a refusal raises and rolls back the
--      whole call (its purchase_audit_log insert and the PR status reset included).
--      Behaviour change: a PO with a live expense (document_links('PO') returns EXP) is now
--      refused; before, trg_po_delete_expense cancelled that expense on delete.
--    - delete_inventory_item_cascade / clear_mock_store_data: they delete lots, issue lines and
--      adjustments and null PO/QT item_id BEFORE deleting the item, so rule 3 finds nothing;
--      rule 2 now limits a 'store' user to items they created.
--    - cancel_* RPCs: they update status, they do not delete guarded rows (grep "delete from"
--      in dev_schema.sql and migrations 120-158: only the 5 functions named here delete them).
--    - post_module_jvs / unpost_module_jvs: rule (J).
--    - client save-failure rollbacks (creditNoteAccounting.js, receivePayment.js,
--      ExpensesPage.jsx, AssetManagementPage.jsx, ItemsMaster.jsx): delete a pending row the
--      same user just created, with no links (ReceiptsList.jsx L373 deletes stock_lots, not
--      guarded).
--
-- Idempotent. Apply as one transaction; reload the PostgREST schema afterwards.
-- ============================================================================
begin;

-- 1. Ownership --------------------------------------------------------------
alter table public.journal_entries alter column created_by set default auth.uid();
alter table public.credit_notes    alter column created_by set default auth.uid();
alter table public.quotations      alter column created_by set default auth.uid();
alter table public.boqs            alter column created_by set default auth.uid();
alter table public.tax_receipts    alter column created_by set default auth.uid();

alter table public.projects             add column if not exists created_by uuid references public.profiles(id) on delete set null default auth.uid();
alter table public.company_assets       add column if not exists created_by uuid references public.profiles(id) on delete set null default auth.uid();
alter table public.retention_guarantees add column if not exists created_by uuid references public.profiles(id) on delete set null default auth.uid();
alter table public.fleet_card_expenses  add column if not exists created_by uuid references public.profiles(id) on delete set null default auth.uid();

create or replace function public.stamp_created_by()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    return new;
  end if;
  -- UPDATE OF created_by: only maintenance (159 rule 0) and admin/management may change the owner;
  -- anyone else is silently pinned to the old value (no error: QuotationForm re-sends created_by)
  if auth.role() = 'service_role' or (session_user = 'postgres' and auth.role() is null) then
    return new;
  end if;
  if coalesce(public.get_my_role(), '') not in ('admin', 'management') then
    new.created_by := old.created_by;
  end if;
  return new;
end $$;

-- 2. Journal bypass inside unpost_module_jvs -------------------------------------
create or replace function public.unpost_module_jvs(p_prefix text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare v_n int;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  -- module prefixes only (moduleJournal.js laborPrefix/fleetPrefix/allocPrefix/retentionPrefix);
  -- no LIKE wildcards or backslash, so 'REV:<id>' reversals and other keys can never match
  if coalesce(p_prefix, '') !~ '^(RET|LABOR|FLEET|ALLOC):[^%_\\]+$' then
    raise exception 'รหัสอ้างอิงการลงบัญชีไม่ถูกต้อง (รองรับเฉพาะ RET/LABOR/FLEET/ALLOC): %', p_prefix;
  end if;
  if exists (
    select 1 from public.tax_records t join public.journal_entries j on j.id = t.journal_entry_id
     where left(j.source_key, length(p_prefix)) = p_prefix and t.status = 'ยื่นภาษีแล้ว'
  ) then
    raise exception 'มีรายการภาษีที่ยื่นแล้ว ยกเลิกหรือลงบัญชีใหม่ไม่ได้';
  end if;
  perform set_config('app.void_journal','on',true);
  delete from public.tax_records t using public.journal_entries j
   where j.id = t.journal_entry_id and left(j.source_key, length(p_prefix)) = p_prefix;
  delete from public.journal_entries where left(source_key, length(p_prefix)) = p_prefix;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- 3. Delete guard -----------------------------------------------------------
create or replace function public.enforce_delete_policy()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type text;
  v_links text;
begin
  -- (0) maintenance: service key, or a postgres session without any JWT claims
  if auth.role() = 'service_role' or (session_user = 'postgres' and auth.role() is null) then
    return old;
  end if;

  -- (1) an API session must name its user
  if auth.uid() is null then
    raise exception 'ลบไม่ได้: ไม่ทราบผู้ใช้งาน' using errcode = '42501';
  end if;

  -- (J) unpost_module_jvs / reverse_journal_entry (they check their own permission)
  if tg_table_name = 'journal_entries' and current_setting('app.void_journal', true) = 'on' then
    return old;
  end if;

  -- (C) cancelled CN removed by the cascade of its BL (the BL already passed this guard)
  if tg_table_name = 'credit_notes' and pg_trigger_depth() > 1 then
    if old.status = 'ยกเลิก' then
      return old;
    end if;
  end if;

  -- (2) ownership
  if coalesce(public.get_my_role(), '') not in ('admin', 'management')
     and old.created_by is distinct from auth.uid() then
    raise exception 'ลบไม่ได้: ลบได้เฉพาะรายการที่ตัวเองสร้าง';  -- P0001: errorMessage() maps 42501 to "view only"
  end if;

  -- (3) links
  v_type := case tg_table_name
    when 'projects' then 'PROJECT'
    when 'boqs' then 'BOQ'
    when 'quotations' then 'QT'
    when 'delivery_notes' then 'DN'
    when 'purchase_requisitions' then 'PR'
    when 'purchase_orders' then 'PO'
    when 'inventory_items' then 'ITEM'
    when 'company_assets' then 'ASSET'
    when 'retention_guarantees' then 'RET'
    when 'daily_labor_sheets' then 'LABOR'
    when 'fleet_card_expenses' then 'FLEET'
    when 'expenses' then 'EXP'
    when 'sales_invoices' then 'BL'
    when 'tax_receipts' then 'INV'
    when 'credit_notes' then 'CN'
    when 'journal_entries' then 'JV'
  end;
  if v_type is null then
    -- fail closed: a table attached here without a mapping must not delete unchecked
    raise exception 'enforce_delete_policy: no document type for table %', tg_table_name;
  end if;

  select string_agg(coalesce(l.doc_no, l.doc_type), ', ') into v_links
    from (
      select d.doc_no, d.doc_type
        from public.document_links(v_type, old.id) d
       where not (d.doc_type = 'JV' and d.doc_id = old.id)  -- an approved JV's self row: rule 4 decides
       limit 3
    ) l;
  if v_links is not null then
    raise exception 'ลบไม่ได้: มีเอกสารที่เกี่ยวข้องอยู่ (%)', v_links using errcode = '23503';
  end if;

  -- (4) approved journals: reverse, do not delete
  if tg_table_name = 'journal_entries' then
    if old.accounting_status in ('approved', 'อนุมัติแล้ว', 'posted') then  -- same set as the 164 guards
      raise exception 'ลบไม่ได้: สมุดรายวันอนุมัติแล้ว ให้ใช้การกลับรายการแทน';  -- P0001, as rule 2
    end if;
  end if;

  return old;
end $$;

revoke all on function public.enforce_delete_policy() from public, anon, authenticated;
revoke all on function public.stamp_created_by() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'projects', 'boqs', 'quotations', 'delivery_notes', 'purchase_requisitions', 'purchase_orders',
    'inventory_items', 'company_assets', 'retention_guarantees', 'daily_labor_sheets',
    'fleet_card_expenses', 'expenses', 'sales_invoices', 'tax_receipts', 'credit_notes', 'journal_entries'
  ] loop
    -- no skip-if-missing: all 16 exist on dev, and a missing table must fail the migration
    execute format('drop trigger if exists trg_00_stamp_created_by on public.%I', t);
    execute format('create trigger trg_00_stamp_created_by before insert or update of created_by on public.%I
                      for each row execute function public.stamp_created_by()', t);
    execute format('drop trigger if exists trg_00_delete_guard on public.%I', t);
    execute format('create trigger trg_00_delete_guard before delete on public.%I
                      for each row execute function public.enforce_delete_policy()', t);
  end loop;
end $$;

commit;

-- ============================================================================
-- PENDING-OWNER checks (dev uvtwigedoqnjevamcvre only, after applying 159).
-- Run each block separately in the SQL Editor. Every block ends in ROLLBACK, so the
-- deletes and inserts below are undone. Substitute:
--   <ADMIN_UUID>   profiles.id of an active admin
--   <ACC1_UUID>    profiles.id of an active 'accounting' user
--   <ACC2_UUID>    profiles.id of a second active 'accounting' user
--   <PUR_UUID>     profiles.id of an active 'purchasing' user
--   <PUR2_UUID>    profiles.id of a second active 'purchasing' user (or any non-admin)
-- A "pick" query that returns no row means dev has no such data: note it, do not create data
-- outside the block.
-- Rule 0 needs "no claims": a block that sets request.jwt.claims is treated as that user.
-- ============================================================================
--
-- -- 0. Triggers attached, guard sorts first on purchase_orders (expect trg_00_delete_guard first).
-- select tgname from pg_trigger
--  where tgrelid = 'public.purchase_orders'::regclass and not tgisinternal
--    and tgtype & 8 = 8 and tgtype & 2 = 2   -- DELETE, BEFORE
--  order by tgname;
-- select count(*) as must_be_16 from pg_trigger where tgname = 'trg_00_delete_guard';
--
-- -- 1. QT with a live BL (expect: ลบไม่ได้: มีเอกสารที่เกี่ยวข้องอยู่ (BL-...)).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- delete from public.quotations where id = (select quotation_id from public.sales_invoices
--   where status <> 'ยกเลิก' and quotation_id is not null limit 1);
-- rollback;
--
-- -- 2. Unlinked draft PR deleted by its creator (expect: DELETE 1).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<PUR_UUID>","role":"authenticated"}', true);
-- insert into public.purchase_requisitions (pr_no, status) values ('PR-TEST-159', 'pending') returning id, created_by;
-- -- (if the insert fails on a NOT NULL column, add that column with a dummy value)
-- delete from public.purchase_requisitions where pr_no = 'PR-TEST-159';
-- rollback;
--
-- -- 3. Same PR deleted by another non-admin user (expect: ลบไม่ได้: ลบได้เฉพาะรายการที่ตัวเองสร้าง).
-- --    If RLS hides the row from the second user the delete shows DELETE 0 instead: note it.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<PUR_UUID>","role":"authenticated"}', true);
-- insert into public.purchase_requisitions (pr_no, status) values ('PR-TEST-159', 'pending');
-- select set_config('request.jwt.claims', '{"sub":"<PUR2_UUID>","role":"authenticated"}', true);
-- delete from public.purchase_requisitions where pr_no = 'PR-TEST-159';
-- rollback;
--
-- -- 4. No user: claims without sub (expect: ลบไม่ได้: ไม่ทราบผู้ใช้งาน). Runs as postgres (no
-- --    set role) so RLS cannot hide the row; the anon claims alone take it out of rule 0.
-- --    A real anon API call (anon key, no login) is the end-to-end version of this check.
-- begin;
-- select set_config('request.jwt.claims', '{"role":"anon"}', true);
-- delete from public.purchase_requisitions where id = (select id from public.purchase_requisitions limit 1);
-- rollback;
--
-- -- 5. SQL Editor maintenance (no claims, session_user postgres): allowed by rule 0.
-- --    Expect 'postgres' and DELETE 1 (or an FK error from a referencing row, which is not the guard).
-- begin;
-- select session_user, auth.role();
-- delete from public.purchase_requisitions where id = (select pr.id from public.purchase_requisitions pr
--   where not exists (select 1 from public.purchase_orders po where po.pr_id = pr.id) limit 1);
-- rollback;
--
-- -- 6. post_module_jvs twice on an approved module JV (expect 1 and 1; same count of 'LABOR:x:' rows).
-- --    Uses codes 5240-01 / 1590-01; swap for any two active account codes if missing.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC1_UUID>","role":"authenticated"}', true);
-- select public.post_module_jvs('LABOR:x:', '[{"key":"LABOR:x:1","date":"2026-12-01","description":"test 159",
--   "lines":[{"code":"5240-01","debit":100,"credit":0},{"code":"1590-01","debit":0,"credit":100}]}]'::jsonb);
-- select public.post_module_jvs('LABOR:x:', '[{"key":"LABOR:x:1","date":"2026-12-01","description":"test 159",
--   "lines":[{"code":"5240-01","debit":100,"credit":0},{"code":"1590-01","debit":0,"credit":100}]}]'::jsonb);
-- select count(*) as must_be_1 from public.journal_entries where source_key like 'LABOR:x:%';
-- -- 6b. re-post by a DIFFERENT accounting user, and over a JV with NULL created_by (old rows)
-- reset role;  -- postgres with no claims (rule 0), to null the owner like a pre-159 row;
-- select set_config('request.jwt.claims', '{}', true);  -- claims cleared, else the fix-E pin keeps the owner
-- update public.journal_entries set created_by = null where source_key like 'LABOR:x:%';
-- select set_config('request.jwt.claims', '{"sub":"<ACC2_UUID>","role":"authenticated"}', true);
-- set local role authenticated;
-- select public.post_module_jvs('LABOR:x:', '[{"key":"LABOR:x:1","date":"2026-12-01","description":"test 159",
--   "lines":[{"code":"5240-01","debit":100,"credit":0},{"code":"1590-01","debit":0,"credit":100}]}]'::jsonb);
-- select count(*) as must_be_1 from public.journal_entries where source_key like 'LABOR:x:%';
-- rollback;
--
-- -- 7. Approved manual JV (no source_key) deleted by an admin (expect: ลบไม่ได้: สมุดรายวันอนุมัติแล้ว ...).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- delete from public.journal_entries where id = (select id from public.journal_entries
--   where accounting_status = 'อนุมัติแล้ว' and source_key is null limit 1);
-- rollback;
--
-- -- 8. created_by stamp: an explicit null is replaced by the caller (expect created_by = <ACC1_UUID>).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC1_UUID>","role":"authenticated"}', true);
-- insert into public.journal_entries (entry_no, entry_date, description, accounting_status, created_by)
--   values ('JV-TEST-159', current_date, 'test 159', 'รอดำเนินการ', null) returning created_by;
-- delete from public.journal_entries where entry_no = 'JV-TEST-159';  -- expect DELETE 1 (own pending JV)
-- rollback;
--
-- -- 9. (final fix B) unpost_module_jvs refuses anything but RET/LABOR/FLEET/ALLOC prefixes
-- --    (expect 'รหัสอ้างอิงการลงบัญชีไม่ถูกต้อง (รองรับเฉพาะ RET/LABOR/FLEET/ALLOC): ...' for 9a-9c;
-- --    run each separately because the first error aborts the transaction). 9d: post_module_jvs
-- --    with a REV: prefix is refused the same way (it calls unpost first).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC1_UUID>","role":"authenticated"}', true);
-- select public.unpost_module_jvs('REV:');                 -- 9a
-- rollback;
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC1_UUID>","role":"authenticated"}', true);
-- select public.unpost_module_jvs('LABOR:%');              -- 9b
-- rollback;
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC1_UUID>","role":"authenticated"}', true);
-- select public.unpost_module_jvs('LABOR:a_');             -- 9c
-- rollback;
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC1_UUID>","role":"authenticated"}', true);
-- select public.post_module_jvs('REV:x', '[{"key":"REV:x1","date":"2026-12-01","description":"forge",
--   "lines":[{"code":"5240-01","debit":1,"credit":0},{"code":"1590-01","debit":0,"credit":1}]}]'::jsonb);  -- 9d
-- rollback;
-- -- 9e. the four real prefixes still pass the check (expect 0 each: nothing posted under them).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC1_UUID>","role":"authenticated"}', true);
-- select public.unpost_module_jvs('RET:00000000-0000-0000-0000-000000000000:'),
--        public.unpost_module_jvs('LABOR:00000000-0000-0000-0000-000000000000:'),
--        public.unpost_module_jvs('FLEET:1999-01:'), public.unpost_module_jvs('ALLOC:1999-01:');
-- rollback;
--
-- -- 10. (final fix E) created_by takeover is pinned: a non-admin sets created_by on a colleague's
-- --     row (expect UPDATE 1 but created_by unchanged = <PUR_UUID>); an admin may change it.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<PUR_UUID>","role":"authenticated"}', true);
-- insert into public.purchase_requisitions (pr_no, status) values ('PR-TEST-159E', 'pending');
-- select set_config('request.jwt.claims', '{"sub":"<PUR2_UUID>","role":"authenticated"}', true);
-- update public.purchase_requisitions set created_by = '<PUR2_UUID>' where pr_no = 'PR-TEST-159E';
-- -- (UPDATE 0 means RLS hides the row from PUR2: note it, the pin is then not reached)
-- select created_by as must_be_pur_uuid from public.purchase_requisitions where pr_no = 'PR-TEST-159E';
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- update public.purchase_requisitions set created_by = '<ADMIN_UUID>' where pr_no = 'PR-TEST-159E'
--   returning created_by;  -- expect <ADMIN_UUID>
-- rollback;
--
-- -- 11. (final fix A) an approved JV set to 'posted' by maintenance is still refused by rule 4
-- --     (expect 'ลบไม่ได้: สมุดรายวันอนุมัติแล้ว ...'; the API path is refused earlier by 164 check 3d).
-- begin;
-- update public.journal_entries set accounting_status = 'posted'
--  where id = (select id from public.journal_entries where accounting_status = 'อนุมัติแล้ว' and source_key is null limit 1)
--  returning id;  -- no claims: maintenance may flip it
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- delete from public.journal_entries where id = (select id from public.journal_entries where accounting_status = 'posted' limit 1);
-- rollback;
