-- ============================================================================
-- Migration 165: accounting period lock
--
--  Live state read first: dev_schema.sql (dump 2026-12-15) journal_entries L6078 (entry_date date
--  NOT NULL), its triggers L7743 / L7799, FKs L8018 / L8024 (created_by -> profiles, project_id ->
--  projects, both NO ACTION: no ON DELETE SET NULL that would turn a profile/project delete into an
--  UPDATE of a locked journal). Migrations 157-164 for audit_note, rule 0, the journal guards and
--  reverse_journal_entry. No earlier migration defines accounting_period_locks or
--  assert_period_open (grep over supabase/migrations).
--
--  1. Table accounting_period_locks(id, start_date, end_date, reason, created_by, created_at,
--     cleared_at, cleared_by, clear_reason). A lock is never deleted: clearing stamps cleared_*,
--     so the history keeps every row.
--     - check start_date <= end_date.
--     - DECISION: overlapping ACTIVE locks are refused. set_period_lock raises a Thai message first;
--       the partial exclusion constraint (gist on daterange, built-in range_ops, no extension) is the
--       race-free backstop (two concurrent calls: the loser gets the English 23P01 error).
--       A cleared lock may overlap anything, so a range can be locked again after clearing.
--     - RLS on; one SELECT policy for signed-in users (auth.uid() is not null): everyone sees the
--       history. No insert/update/delete policy and no write grant: writes only through the two
--       SECURITY DEFINER RPCs below. anon: no grant at all.
--     - Audit: audit_note (157) accepts only CANCEL / REVERSE, so the existing generic row trigger
--       audit_row_change('start_date') is attached to this table (a new trigger here, 157 is not
--       edited): set = INSERT row (with reason), clear = UPDATE row (cleared_* / clear_reason).
--       clear_period_lock ALSO calls audit_note(..., 'CANCEL', ...) with the reason.
--       DEVIATION: set_period_lock does not call audit_note (no allowed action fits a "create");
--       its INSERT row from the trigger is the record. doc_no = start_date for every row.
--
--  2. assert_period_open(p_date date) returns void: raises
--     'งวดบัญชีถูกล็อก (วันที่ ' || p_date || ')' (default errcode P0001; 42501 would read as
--     "view only" in src/lib/permissions.js) when p_date is inside an active lock (inclusive);
--     null p_date passes. SECURITY DEFINER so RLS can never hide a lock row (a hidden lock would
--     fail open). reverse_journal_entry (164) already calls it for the ORIGINAL entry_date through
--     to_regprocedure('public.assert_period_open(date)'): the signature must stay exactly this.
--     Maintenance is NOT bypassed inside it: it is a plain check, the bypass lives in the trigger.
--
--  3. Trigger trg_00_period_lock on journal_entries, BEFORE INSERT OR UPDATE OR DELETE, FOR EACH
--     ROW, no column list (a status-only UPDATE of a journal in a locked range is refused too):
--       INSERT: NEW.entry_date; DELETE: OLD.entry_date;
--       UPDATE: OLD.entry_date, and NEW.entry_date when it changed (the 164 header guard still allows
--       editing entry_date of an approved journal, so moving into AND out of a locked range is
--       refused).
--     Bypass: ONLY the 159/164 rule-0 maintenance case (auth.role() = 'service_role', or
--     session_user = 'postgres' with no JWT claims): migrations, seed scripts,
--     supabase/scripts/reset_transactional_data.sql and the plain SQL Editor keep working while a
--     lock exists. current_user is never used (definer RPCs run as postgres).
--     app.void_journal does NOT bypass: unpost_module_jvs / post_module_jvs of a locked month are
--     refused (intended), as is reverse_journal_entry when TODAY is locked (its reversal row is
--     dated current_date).
--     Trigger order (Postgres fires same-timing row triggers in name byte order). BEFORE triggers
--     on journal_entries after 159/164:
--       trg_00_approved_journal_guard (164, UPDATE OF accounting_status, source_key)
--       trg_00_delete_guard           (159, DELETE)
--       trg_00_period_lock            (165, INSERT/UPDATE/DELETE)   <- this one
--       trg_00_stamp_created_by       (159, INSERT / UPDATE OF created_by; only sets NEW.created_by)
--       trg_verify_journal_balance    (dev_schema L7799, UPDATE OF accounting_status)
--     So the existing guards keep raising their own messages first (their PENDING-OWNER checks in
--     159/164 are unchanged); the lock is checked before created_by is stamped and before the
--     balance check. None of the BEFORE triggers has side effects outside NEW, so the order only
--     decides which message wins. AFTER triggers (trg_expense_sync_accounting, 157
--     trg_audit_row_change) run only for allowed writes.
--     shortcut: the lock is on journal headers only. Lines (journal_entry_lines) of a PENDING
--       journal dated in a locked range can still be inserted/edited/deleted (approved lines are
--       already frozen by 164); approving that journal afterwards is refused (status UPDATE).
--       Upgrade by adding a line trigger that looks up the header's entry_date.
--     shortcut: a pending journal left inside a range when it is locked cannot be approved,
--       cancelled (sales_billing_void_journal flips a PENDING original to 'ยกเลิก') or deleted until
--       the lock is cleared; set_period_lock does not warn about them. Upgrade by listing pending
--       journals of the range on the page before locking.
--
--  4. set_period_lock(p_start date, p_end date, p_reason text) returns uuid and
--     clear_period_lock(p_id uuid, p_reason text) returns void: SECURITY DEFINER, search_path
--     public; role can_write('accounting') (= admin, management, accounting; service_role passes),
--     errcode 42501 only for the role check, every other refusal P0001 (as 162-164).
--     set: both dates required, start <= end, reason required, no overlap with an active lock.
--     clear: reason required, lock row locked FOR UPDATE, unknown id refused, already cleared refused.
--     Grants: revoke from public, anon; execute to authenticated (also assert_period_open, a
--     read-only check). The trigger function is revoked from public, anon, authenticated.
--
--  Interplay (dates the lock sees; checked in the PENDING-OWNER blocks below):
--    - sales_billing_void_journal (cancel INV/BL/CN/EXP/PAY/ISS/DEP...): the reversal is dated
--      current_date, so cancelling a posted document is refused only when TODAY is locked. An
--      approved original is never updated, so its own (locked) date does not matter; a PENDING
--      original is updated to 'ยกเลิก' and is refused when ITS date is locked.
--    - reverse_journal_entry: refused when the original's date OR today is locked.
--    - depreciation JV (AssetManagementPage) is dated period_end: posting a locked month refused.
--    - stock issue JV (approve_stock_issue / _finalize_stock_issue_posting) and adjust_stock are
--      dated the approval day (current_date).
--    - post_module_jvs / unpost_module_jvs: refused when any journal under the prefix, old or new,
--      is in a locked range.
--
-- Idempotent. FILE ONLY: not applied. Apply as one transaction on dev first (after 157-164);
-- reload the PostgREST schema afterwards.
-- ============================================================================
begin;

-- 1. lock table ------------------------------------------------------------------
create table if not exists public.accounting_period_locks (
  id uuid primary key default gen_random_uuid(),
  start_date date not null,
  end_date date not null,
  reason text not null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  cleared_at timestamptz,
  cleared_by uuid references public.profiles(id) on delete set null,
  clear_reason text,
  constraint accounting_period_locks_range_check check (start_date <= end_date),
  constraint accounting_period_locks_no_overlap
    exclude using gist (daterange(start_date, end_date, '[]') with &&) where (cleared_at is null)
);

alter table public.accounting_period_locks enable row level security;

drop policy if exists accounting_period_locks_read on public.accounting_period_locks;
create policy accounting_period_locks_read on public.accounting_period_locks
  for select to authenticated
  using ((select auth.uid()) is not null);

revoke all on public.accounting_period_locks from public, anon, authenticated;
grant select on public.accounting_period_locks to authenticated;

-- audit rows (157's generic row trigger; 157 itself is not edited)
drop trigger if exists trg_audit_row_change on public.accounting_period_locks;
create trigger trg_audit_row_change
  after insert or update or delete on public.accounting_period_locks
  for each row execute function public.audit_row_change('start_date');

-- 2. the check ---------------------------------------------------------------------
create or replace function public.assert_period_open(p_date date)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_date is null then
    return;
  end if;
  if exists (select 1 from accounting_period_locks
              where cleared_at is null and p_date between start_date and end_date) then
    raise exception '%', 'งวดบัญชีถูกล็อก (วันที่ ' || p_date || ')';  -- P0001: 42501 would read as "view only"
  end if;
end $$;

revoke all on function public.assert_period_open(date) from public, anon;
grant execute on function public.assert_period_open(date) to authenticated;

-- 3. journal_entries trigger -----------------------------------------------------------
create or replace function public.enforce_period_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- maintenance only (same rule 0 as 159 / 164); app.void_journal deliberately does NOT bypass
  if auth.role() = 'service_role' or (session_user = 'postgres' and auth.role() is null) then
    return coalesce(new, old);
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    perform public.assert_period_open(old.entry_date);
  end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.entry_date is distinct from old.entry_date) then
    perform public.assert_period_open(new.entry_date);
  end if;

  return coalesce(new, old);
end $$;

revoke all on function public.enforce_period_lock() from public, anon, authenticated;

drop trigger if exists trg_00_period_lock on public.journal_entries;
create trigger trg_00_period_lock
  before insert or update or delete on public.journal_entries
  for each row execute function public.enforce_period_lock();

-- 4. RPCs ----------------------------------------------------------------------------
create or replace function public.set_period_lock(p_start date, p_end date, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hit accounting_period_locks%rowtype;
  v_id uuid;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ล็อกงวดบัญชี' using errcode = '42501';
  end if;
  if p_start is null or p_end is null then
    raise exception 'กรุณาระบุวันที่เริ่มต้นและวันที่สิ้นสุดของงวด';
  end if;
  if p_start > p_end then
    raise exception 'วันที่เริ่มต้นต้องไม่หลังวันที่สิ้นสุด';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'กรุณาระบุเหตุผลการล็อกงวด';
  end if;

  select * into v_hit from accounting_period_locks
   where cleared_at is null
     and daterange(start_date, end_date, '[]') && daterange(p_start, p_end, '[]')
   order by start_date limit 1;
  if found then
    raise exception 'ช่วงวันที่ซ้อนกับงวดที่ล็อกอยู่ (% ถึง %) ให้ปลดล็อกงวดเดิมก่อน', v_hit.start_date, v_hit.end_date;
  end if;

  insert into accounting_period_locks (start_date, end_date, reason, created_by)
  values (p_start, p_end, trim(p_reason), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.clear_period_lock(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lock accounting_period_locks%rowtype;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ปลดล็อกงวดบัญชี' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'กรุณาระบุเหตุผลการปลดล็อกงวด';
  end if;

  select * into v_lock from accounting_period_locks where id = p_id for update;
  if not found then
    raise exception 'ไม่พบงวดบัญชีที่ล็อก';
  end if;
  if v_lock.cleared_at is not null then
    raise exception 'งวด % ถึง % ปลดล็อกไปแล้ว', v_lock.start_date, v_lock.end_date;
  end if;

  update accounting_period_locks
     set cleared_at = now(), cleared_by = auth.uid(), clear_reason = trim(p_reason)
   where id = p_id;

  perform public.audit_note('accounting_period_locks', p_id, 'CANCEL', v_lock.start_date::text,
    'ปลดล็อกงวด ' || v_lock.start_date || ' ถึง ' || v_lock.end_date || ': ' || trim(p_reason));
end $$;

revoke all on function public.set_period_lock(date, date, text) from public, anon;
revoke all on function public.clear_period_lock(uuid, text) from public, anon;
grant execute on function public.set_period_lock(date, date, text) to authenticated;
grant execute on function public.clear_period_lock(uuid, text) to authenticated;

commit;

-- ============================================================================
-- PENDING-OWNER checks (dev uvtwigedoqnjevamcvre only, after applying 157-165).
-- Run each block separately in the SQL Editor (paste the whole block, run once). Every block
-- ends in ROLLBACK, so no lock, journal, stock or audit row is left behind.
-- The SQL Editor sends a block as one query and stops at the first error, so each EXPECTED
-- refusal is wrapped in a DO block that catches it and stores the message in a
-- transaction-local setting (t.r*); the handler runs after the failed statement is undone. The
-- last SELECT of each block shows every outcome in one row: compare each column with the
-- "expect" comment. 'NOT REFUSED' / 'OK' mean the statement went through.
-- Substitute <ADMIN_UUID> = profiles.id of an active admin (passes the accounting and stock
-- approver checks), <STORE_UUID> = an active store user. Test month 2020-01 must have no real
-- journals (select count(*) from journal_entries where entry_date between '2020-01-01' and
-- '2020-01-31'). Accounts 5240-01 and 1590-01 must exist. A block that sets request.jwt.claims
-- runs as that user (rule 0 off). A "pick" that finds no row shows 'NO ROW': note it.
-- ============================================================================
--
-- -- 0. Structure. Expect BEFORE triggers in this order: trg_00_approved_journal_guard,
-- --    trg_00_delete_guard, trg_00_period_lock, trg_00_stamp_created_by, trg_verify_journal_balance;
-- --    only the read policy; authenticated SELECT only, no anon row.
-- select tgname from pg_trigger where tgrelid = 'public.journal_entries'::regclass
--    and not tgisinternal and tgtype & 2 = 2 order by tgname;
-- select polname, polcmd from pg_policy where polrelid = 'public.accounting_period_locks'::regclass;
-- select grantee, privilege_type from information_schema.role_table_grants
--  where table_name = 'accounting_period_locks' and grantee in ('anon', 'authenticated');
--
-- -- 1. Lock 2020-01; insert / approve / move / delete a JV dated inside are refused; clearing
-- --    lets them through; history keeps both rows.
-- --    Expect r1a..r1f = 'งวดบัญชีถูกล็อก (วันที่ 2020-01-15)' (r1b: 2020-01-31; r1d/r1e: 2020-01-15;
-- --    r1f: 2020-01-20), r1g = 'NOT REFUSED', r1h = 'ช่วงวันที่ซ้อนกับงวดที่ล็อกอยู่ (2020-01-01 ถึง 2020-01-31) ...',
-- --    r1i = 'NOT REFUSED', r1j = 'งวด 2020-01-01 ถึง 2020-01-31 ปลดล็อกไปแล้ว'.
-- --    The two later SELECTs: 2 lock rows (one cleared with its reason, one active); audit rows
-- --    INSERT, UPDATE, CANCEL, INSERT for doc_no 2020-01-01.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
--   values ('JV-T165-A', '2020-01-15', 'MANUAL', 'test 165', 'รอดำเนินการ');   -- pending, made BEFORE the lock
-- insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
--   select j.id, c.id, case c.account_code when '5240-01' then 100 else 0 end, case c.account_code when '1590-01' then 100 else 0 end, 'test 165'
--     from public.journal_entries j cross join public.chart_of_accounts c
--    where j.entry_no = 'JV-T165-A' and c.account_code in ('5240-01', '1590-01');
-- select set_config('t.lock', public.set_period_lock('2020-01-01', '2020-01-31', 'test 165')::text, true);
-- do $$ begin   -- 1a. insert inside
--   insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
--     values ('JV-T165-B', '2020-01-15', 'MANUAL', 'test 165', 'รอดำเนินการ');
--   perform set_config('t.r1a', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r1a', sqlerrm, true); end $$;
-- do $$ begin   -- 1b. insert on the last day (inclusive)
--   insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
--     values ('JV-T165-B', '2020-01-31', 'MANUAL', 'test 165', 'รอดำเนินการ');
--   perform set_config('t.r1b', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r1b', sqlerrm, true); end $$;
-- do $$ begin   -- 1c. status-only update (approve) of the JV inside
--   update public.journal_entries set accounting_status = 'อนุมัติแล้ว' where entry_no = 'JV-T165-A';
--   perform set_config('t.r1c', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r1c', sqlerrm, true); end $$;
-- do $$ begin   -- 1d. moving it OUT of the range (OLD date)
--   update public.journal_entries set entry_date = '2020-02-15' where entry_no = 'JV-T165-A';
--   perform set_config('t.r1d', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r1d', sqlerrm, true); end $$;
-- do $$ begin   -- 1e. deleting it
--   delete from public.journal_entries where entry_no = 'JV-T165-A';
--   perform set_config('t.r1e', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r1e', sqlerrm, true); end $$;
-- do $$ begin   -- 1f. a journal outside moved INTO the range (NEW date); both statements undone together
--   insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
--     values ('JV-T165-C', '2020-02-15', 'MANUAL', 'test 165', 'รอดำเนินการ');
--   update public.journal_entries set entry_date = '2020-01-20' where entry_no = 'JV-T165-C';
--   perform set_config('t.r1f', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r1f', sqlerrm, true); end $$;
-- do $$ begin   -- 1g. day after the end is open
--   insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
--     values ('JV-T165-D', '2020-02-01', 'MANUAL', 'test 165', 'รอดำเนินการ');
--   perform set_config('t.r1g', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r1g', sqlerrm, true); end $$;
-- do $$ begin   -- 1h. overlapping active lock
--   perform public.set_period_lock('2020-01-20', '2020-02-10', 'overlap');
--   perform set_config('t.r1h', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r1h', sqlerrm, true); end $$;
-- select public.clear_period_lock(current_setting('t.lock')::uuid, 'test 165 clear');
-- do $$ begin   -- 1i. after clearing: insert inside and approve JV-T165-A both go through
--   insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
--     values ('JV-T165-B', '2020-01-15', 'MANUAL', 'test 165', 'รอดำเนินการ');
--   update public.journal_entries set accounting_status = 'อนุมัติแล้ว' where entry_no = 'JV-T165-A';
--   perform set_config('t.r1i', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r1i', sqlerrm, true); end $$;
-- do $$ begin   -- 1j. clearing twice
--   perform public.clear_period_lock(current_setting('t.lock')::uuid, 'again');
--   perform set_config('t.r1j', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r1j', sqlerrm, true); end $$;
-- select public.set_period_lock('2020-01-01', '2020-01-31', 'test 165 again');   -- 1k. lock the same range again
-- select start_date, end_date, reason, cleared_at is not null as cleared, clear_reason
--   from public.accounting_period_locks where start_date = '2020-01-01' order by created_at;
-- select action, doc_no, note from public.audit_log
--  where table_name = 'accounting_period_locks' and doc_no = '2020-01-01' order by at;
-- select current_setting('t.r1a', true) r1a, current_setting('t.r1b', true) r1b, current_setting('t.r1c', true) r1c,
--        current_setting('t.r1d', true) r1d, current_setting('t.r1e', true) r1e, current_setting('t.r1f', true) r1f,
--        current_setting('t.r1g', true) r1g, current_setting('t.r1h', true) r1h, current_setting('t.r1i', true) r1i,
--        current_setting('t.r1j', true) r1j;
-- rollback;
--
-- -- 2. Reversal of an approved manual JV dated in a locked month is refused by
-- --    reverse_journal_entry's assert_period_open(original date) (164); after clearing, it works.
-- --    Expect r2a = 'งวดบัญชีถูกล็อก (วันที่ 2020-01-15)', r2b = 'NOT REFUSED'.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
--   values ('JV-T165-R', '2020-01-15', 'MANUAL', 'test 165', 'รอดำเนินการ');
-- insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
--   select j.id, c.id, case c.account_code when '5240-01' then 100 else 0 end, case c.account_code when '1590-01' then 100 else 0 end, 'test 165'
--     from public.journal_entries j cross join public.chart_of_accounts c
--    where j.entry_no = 'JV-T165-R' and c.account_code in ('5240-01', '1590-01');
-- update public.journal_entries set accounting_status = 'อนุมัติแล้ว' where entry_no = 'JV-T165-R';
-- select set_config('t.lock', public.set_period_lock('2020-01-01', '2020-01-31', 'test 165')::text, true);
-- do $$ begin
--   perform public.reverse_journal_entry((select id from public.journal_entries where entry_no = 'JV-T165-R'), 'x');
--   perform set_config('t.r2a', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r2a', sqlerrm, true); end $$;
-- select public.clear_period_lock(current_setting('t.lock')::uuid, 'test 165');
-- do $$ begin
--   perform public.reverse_journal_entry((select id from public.journal_entries where entry_no = 'JV-T165-R'), 'x');
--   perform set_config('t.r2b', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r2b', sqlerrm, true); end $$;
-- select current_setting('t.r2a', true) r2a, current_setting('t.r2b', true) r2b;
-- rollback;
--
-- -- 3. Cancelling a posted INV is refused ONLY when TODAY is locked (sales_billing_void_journal
-- --    dates its reversal current_date). Pick: a live INV whose approved JV is dated BEFORE today,
-- --    with no filed tax record.
-- --    3a: lock exactly the original JV's date (not today): expect r3a = 'NOT REFUSED', and the
-- --        SELECT after it shows the original JV still 'อนุมัติแล้ว' with its old date and a
-- --        'กลับรายการ ...' journal dated today.
-- --    3b: (fresh block) lock today: expect r3b = 'งวดบัญชีถูกล็อก (วันที่ <today>)'.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- select set_config('t.inv', coalesce((select r.id::text from public.tax_receipts r join public.journal_entries j on j.id = r.journal_entry_id
--   where r.status <> 'ยกเลิก' and j.accounting_status = 'อนุมัติแล้ว' and j.entry_date < current_date
--     and not exists (select 1 from public.tax_records t where t.journal_entry_id = j.id and t.status = 'ยื่นภาษีแล้ว')
--   order by j.entry_date desc limit 1), ''), true);
-- select set_config('t.jv', coalesce((select journal_entry_id::text from public.tax_receipts where id::text = current_setting('t.inv')), ''), true);
-- select case when current_setting('t.inv') = '' then 'NO ROW' else 'picked' end as pick;
-- select public.set_period_lock(j.entry_date, j.entry_date, 'test 165 original date')
--   from public.journal_entries j where j.id::text = current_setting('t.jv');
-- do $$ begin   -- 3a
--   perform public.cancel_sales_document('INV', current_setting('t.inv')::uuid, 'test 165', false);
--   perform set_config('t.r3a', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r3a', sqlerrm, true); end $$;
-- select entry_no, entry_date, accounting_status, description from public.journal_entries
--  where id::text = current_setting('t.jv')
--     or (description like 'กลับรายการ %' and entry_date = current_date and created_at >= now() - interval '1 minute');
-- select current_setting('t.r3a', true) r3a;
-- rollback;
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- select set_config('t.inv', coalesce((select r.id::text from public.tax_receipts r join public.journal_entries j on j.id = r.journal_entry_id
--   where r.status <> 'ยกเลิก' and j.accounting_status = 'อนุมัติแล้ว'
--     and not exists (select 1 from public.tax_records t where t.journal_entry_id = j.id and t.status = 'ยื่นภาษีแล้ว')
--   limit 1), ''), true);
-- select public.set_period_lock(current_date, current_date, 'test 165 today');
-- do $$ begin   -- 3b
--   perform public.cancel_sales_document('INV', current_setting('t.inv')::uuid, 'test 165', false);
--   perform set_config('t.r3b', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r3b', sqlerrm, true); end $$;
-- select case when current_setting('t.inv') = '' then 'NO ROW' end as pick, current_setting('t.r3b', true) r3b;
-- rollback;
--
-- -- 4. Module JV of a locked month: un-post and re-post refused (intended); after clearing,
-- --    un-post works. Expect r4a = r4b = 'งวดบัญชีถูกล็อก (วันที่ 2020-01-15)', r4c = 'NOT REFUSED'.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- select public.post_module_jvs('LABOR:t165:', '[{"key":"LABOR:t165:1","date":"2020-01-15","description":"test 165",
--   "lines":[{"code":"5240-01","debit":100,"credit":0},{"code":"1590-01","debit":0,"credit":100}]}]'::jsonb);
-- select set_config('t.lock', public.set_period_lock('2020-01-01', '2020-01-31', 'test 165')::text, true);
-- do $$ begin   -- 4a. un-post
--   perform public.unpost_module_jvs('LABOR:t165:');
--   perform set_config('t.r4a', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r4a', sqlerrm, true); end $$;
-- do $$ begin   -- 4b. re-post (it un-posts first)
--   perform public.post_module_jvs('LABOR:t165:', '[{"key":"LABOR:t165:1","date":"2020-01-15","description":"test 165",
--     "lines":[{"code":"5240-01","debit":100,"credit":0},{"code":"1590-01","debit":0,"credit":100}]}]'::jsonb);
--   perform set_config('t.r4b', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r4b', sqlerrm, true); end $$;
-- select public.clear_period_lock(current_setting('t.lock')::uuid, 'test 165');
-- do $$ begin   -- 4c
--   perform public.unpost_module_jvs('LABOR:t165:');
--   perform set_config('t.r4c', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r4c', sqlerrm, true); end $$;
-- select current_setting('t.r4a', true) r4a, current_setting('t.r4b', true) r4b, current_setting('t.r4c', true) r4c;
-- rollback;
--
-- -- 5. Depreciation JV (client insert dated period_end) and stock JVs (dated the approval day).
-- --    Expect r5a = 'งวดบัญชีถูกล็อก (วันที่ 2020-01-31)';
-- --    r5b (cancel an approved stock issue while TODAY is locked) = 'งวดบัญชีถูกล็อก (วันที่ <today>)'
-- --      or 'NO ROW' when dev has no approved issue with a journal;
-- --    r5c (approve a pending stock issue while TODAY is locked) = same message, or 'NO ROW';
-- --    r5d (adjust_stock as store user, extra) = same message.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- select public.set_period_lock('2020-01-01', '2020-01-31', 'test 165');
-- do $$ begin   -- 5a
--   insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
--     values ('JV-T165-DEP', '2020-01-31', 'MANUAL', 'ค่าเสื่อมราคา test 165', 'รอดำเนินการ');
--   perform set_config('t.r5a', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r5a', sqlerrm, true); end $$;
-- select public.set_period_lock(current_date, current_date, 'test 165 today');
-- do $$ declare v uuid; begin   -- 5b
--   select id into v from public.stock_issues where approval_status = 'อนุมัติแล้ว' and journal_entry_id is not null
--    order by created_at desc limit 1;
--   if v is null then perform set_config('t.r5b', 'NO ROW', true); return; end if;
--   perform public.cancel_stock_issue(v, 'test 165');
--   perform set_config('t.r5b', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r5b', sqlerrm, true); end $$;
-- do $$ declare v uuid; begin   -- 5c
--   select id into v from public.stock_issues where approval_status = 'รออนุมัติ' order by created_at desc limit 1;
--   if v is null then perform set_config('t.r5c', 'NO ROW', true); return; end if;
--   perform public.approve_stock_issue(v);
--   perform set_config('t.r5c', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r5c', sqlerrm, true); end $$;
-- reset role;
-- insert into public.inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
--   values ('TEST-165', 'test 165 item', 'ชิ้น', 10, 100);
-- insert into public.stock_lots (item_id, lot_type, qty_received, qty_remaining, unit_cost)
--   select id, 'adjustment', 10, 10, 100 from public.inventory_items where item_code = 'TEST-165';
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<STORE_UUID>","role":"authenticated"}', true);
-- do $$ begin   -- 5d
--   perform public.adjust_stock((select id from public.inventory_items where item_code = 'TEST-165'), null, 8, null, 'test 165');
--   perform set_config('t.r5d', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r5d', sqlerrm, true); end $$;
-- select current_setting('t.r5a', true) r5a, current_setting('t.r5b', true) r5b,
--        current_setting('t.r5c', true) r5c, current_setting('t.r5d', true) r5d;
-- rollback;
--
-- -- 6. Maintenance bypass: a plain SQL Editor session (no claims) inserts and deletes inside a
-- --    locked range. Expect 'postgres', null, INSERT 0 1, DELETE 1 (no error).
-- begin;
-- insert into public.accounting_period_locks (start_date, end_date, reason) values ('2020-01-01', '2020-01-31', 'test 165');
-- select session_user, auth.role();
-- insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status)
--   values ('JV-T165-M', '2020-01-15', 'MANUAL', 'test 165', 'รอดำเนินการ');
-- delete from public.journal_entries where entry_no = 'JV-T165-M';
-- rollback;
--
-- -- 7. Permissions. Expect r7a = 'ไม่มีสิทธิ์ล็อกงวดบัญชี' (store user),
-- --    r7b / r7c = 'permission denied for table accounting_period_locks',
-- --    r7d = 'permission denied for function set_period_lock', r7e = 'permission denied for table ...'.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<STORE_UUID>","role":"authenticated"}', true);
-- do $$ begin perform public.set_period_lock('2020-01-01', '2020-01-31', 'x'); perform set_config('t.r7a', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r7a', sqlerrm, true); end $$;
-- do $$ begin insert into public.accounting_period_locks (start_date, end_date, reason) values ('2020-01-01', '2020-01-31', 'x');
--   perform set_config('t.r7b', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r7b', sqlerrm, true); end $$;
-- do $$ begin update public.accounting_period_locks set cleared_at = now(); perform set_config('t.r7c', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r7c', sqlerrm, true); end $$;
-- set local role anon;
-- do $$ begin perform public.set_period_lock('2020-01-01', '2020-01-31', 'x'); perform set_config('t.r7d', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r7d', sqlerrm, true); end $$;
-- do $$ begin perform count(*) from public.accounting_period_locks; perform set_config('t.r7e', 'NOT REFUSED', true);
-- exception when others then perform set_config('t.r7e', sqlerrm, true); end $$;
-- select current_setting('t.r7a', true) r7a, current_setting('t.r7b', true) r7b, current_setting('t.r7c', true) r7c,
--        current_setting('t.r7d', true) r7d, current_setting('t.r7e', true) r7e;
-- rollback;
