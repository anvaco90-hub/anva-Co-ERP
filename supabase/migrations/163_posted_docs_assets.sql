-- ============================================================================
-- Migration 163: cancel an asset depreciation posting (DEP) with a journal reversal
--
--  Fixes an existing bug: the "ยกเลิกงวด" button (AssetManagementPage.jsx) only set
--  asset_depreciation_postings.status = 'cancelled' and left the approved 5240-01 / 1590-01
--  journal in the ledger, so re-posting the period doubled the depreciation.
--
--  Live bodies / columns read from dev_schema.sql (dump 2026-12-15):
--    asset_depreciation_postings L5346 (id, posting_no, period_start, period_end,
--      total_depreciation, asset_count, journal_entry_id (nullable), created_by, created_at,
--      status text default 'posted' (nullable, no CHECK; values used: 'posted', 'cancelled'));
--    journal_entries L6078 (approved_by, approved_at, source_key exist);
--    can_write L555, sales_billing_void_journal L4144, unpost_module_jvs L4925.
--  Later redefinitions: grep over supabase/migrations: sales_billing_void_journal only in 051
--  (before the dump), can_write only in 080, the table only in 065/066; 144-162 do not
--  redefine them. audit_note comes from 157 (revoked from authenticated, so this function is
--  SECURITY DEFINER). This migration creates ONE new function; no existing body is replaced.
--
--  cancel_asset_depreciation_posting(p_posting_id uuid, p_reason text) returns void (new):
--    - role: can_write('accounting') (same check and errcode 42501 as unpost_module_jvs;
--      service_role passes inside can_write). Every other refusal uses the default P0001.
--    - reason required; the posting is locked FOR UPDATE and must be 'posted'
--      (coalesce(status, 'posted'): the column is nullable with default 'posted').
--    - journal (asset_depreciation_postings.journal_entry_id; the page posts it with
--      reference_type 'ADJ', reference_id NULL, created pending and approved last):
--        * NULL journal_entry_id: no journal step (the page writes jvRow?.id || null).
--        * missing journal row: refused ('ยกเลิกงวดไม่ได้: ไม่พบสมุดรายวัน ...').
--        * a journal with source_key 'REV:' || journal_entry_id already exists: refused
--          (already reversed; same marker as 162 / Task 10 reverse_journal_entry).
--        * pending original (the page's approve step failed): sales_billing_void_journal sets
--          it 'ยกเลิก'; no reversal needed.
--        * approved original: sales_billing_void_journal inserts a mirrored reversal in
--          'รอดำเนินการ' dated current_date (the original is untouched, no app.void_journal);
--          the reversal is found as 162 does (reference_type + reference_id IS NOT DISTINCT
--          FROM (NULL here) + description 'กลับรายการ ' || description, pending, newest) and
--          APPROVED here with source_key 'REV:' || original id, so the ledger nets to zero.
--          No reversal found: refused (a half-reversed ledger is worse).
--          shortcut: reversal found by reference + description (the helper returns nothing);
--          upgrade by making sales_billing_void_journal return the new id.
--        * cancelled original: nothing to do.
--    - period lock: no explicit check here. The Task 11 trigger on journal_entries refuses the
--      reversal insert when current_date's period is locked (the reversal is dated
--      current_date, not the original period_end).
--    - sets status 'cancelled'; audit_note('asset_depreciation_postings', id, 'CANCEL',
--      posting_no, reason). (asset_depreciation_postings has no 157 row trigger.)
--    - grants: revoke from public, anon; grant authenticated.
--
-- Idempotent. FILE ONLY: not applied. Apply as one transaction on dev first; reload the
-- PostgREST schema afterwards.
-- ============================================================================
begin;

create or replace function public.cancel_asset_depreciation_posting(p_posting_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post asset_depreciation_postings%rowtype;
  v_orig journal_entries%rowtype;
  v_rev uuid;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิก'; end if;

  select * into v_post from asset_depreciation_postings where id = p_posting_id for update;
  if not found then raise exception 'ไม่พบงวดค่าเสื่อมราคา'; end if;
  if coalesce(v_post.status, 'posted') <> 'posted' then
    raise exception 'ยกเลิกได้เฉพาะงวดที่ลงบัญชีแล้ว (สถานะปัจจุบัน "%")', v_post.status;
  end if;

  if v_post.journal_entry_id is not null then
    select * into v_orig from journal_entries where id = v_post.journal_entry_id for update;
    if not found then
      raise exception 'ยกเลิกงวดไม่ได้: ไม่พบสมุดรายวันของงวด %', v_post.posting_no;
    end if;
    if exists (select 1 from journal_entries where source_key = 'REV:' || v_post.journal_entry_id) then
      raise exception 'ยกเลิกงวดไม่ได้ เพราะสมุดรายวันของงวดนี้ถูกกลับรายการแล้ว';
    end if;

    -- reverse and approve the reversal so the ledger nets to zero
    perform sales_billing_void_journal(v_post.journal_entry_id, null);
    if v_orig.accounting_status = 'อนุมัติแล้ว' then
      select id into v_rev from journal_entries
       where reference_type = v_orig.reference_type and reference_id is not distinct from v_orig.reference_id
         and accounting_status = 'รอดำเนินการ'
         and description = 'กลับรายการ ' || coalesce(v_orig.description, v_orig.entry_no)
       order by created_at desc, entry_no desc limit 1;
      if v_rev is null then
        raise exception 'ยกเลิกงวดไม่ได้: สร้างรายการกลับบัญชีของงวด % ไม่สำเร็จ', v_post.posting_no;
      end if;
      update journal_entries
         set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now(),
             source_key = 'REV:' || v_post.journal_entry_id
       where id = v_rev;
    end if;
  end if;

  update asset_depreciation_postings set status = 'cancelled' where id = p_posting_id;
  perform public.audit_note('asset_depreciation_postings', p_posting_id, 'CANCEL', v_post.posting_no, trim(p_reason));
end $$;

revoke all on function public.cancel_asset_depreciation_posting(uuid, text) from public, anon;
grant execute on function public.cancel_asset_depreciation_posting(uuid, text) to authenticated;

commit;

-- ============================================================================
-- PENDING-OWNER checks (dev uvtwigedoqnjevamcvre only, after applying 157-163).
-- Run each block separately in the SQL Editor. Every block ends in ROLLBACK, so no test
-- data is left behind. Substitute <ACC_UUID> = profiles.id of an active admin or accounting
-- user. Accounts 5240-01 and 1590-01 must exist in chart_of_accounts.
-- ============================================================================
--
-- -- 0. Residue of the old button (read-only): postings already 'cancelled' whose journal is
-- --    still approved and never reversed. Each row is depreciation still in the ledger; the
-- --    owner decides how to fix (e.g. a manual reversal). Not changed by this migration.
-- select d.posting_no, d.period_start, d.period_end, d.total_depreciation, j.entry_no, j.accounting_status
--   from public.asset_depreciation_postings d join public.journal_entries j on j.id = d.journal_entry_id
--  where d.status = 'cancelled' and j.accounting_status = 'อนุมัติแล้ว'
--    and not exists (select 1 from public.journal_entries r where r.source_key = 'REV:' || j.id);
--
-- -- 1. Full cycle: post a test period (approved JV of 1000), cancel it, re-post the same period.
-- --    Expect: two journals for the cancelled posting (original + 'กลับรายการ ...'), both
-- --    'อนุมัติแล้ว', the reversal with source_key 'REV:<orig id>'; per-account sum over the
-- --    two = 0; one CANCEL audit row; after re-posting, the net 5240-01 effect of all three
-- --    journals = 1000 (one net depreciation). 1b (cancelling twice) is refused.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC_UUID>","role":"authenticated"}', true);
-- insert into public.journal_entries (entry_no, entry_date, source_module, reference_type, description, accounting_status)
--   values ('DEP-T163-1', '2099-01-31', 'manual', 'ADJ', 'test 163 depreciation 2099-01', 'รอดำเนินการ');
-- insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
--   select j.id, c.id, case c.account_code when '5240-01' then 1000 else 0 end, case c.account_code when '1590-01' then 1000 else 0 end, 'test 163'
--     from public.journal_entries j cross join public.chart_of_accounts c
--    where j.entry_no = 'DEP-T163-1' and c.account_code in ('5240-01', '1590-01');
-- insert into public.asset_depreciation_postings (posting_no, period_start, period_end, total_depreciation, asset_count, journal_entry_id, status)
--   select 'DEP-T163-1', '2099-01-01', '2099-01-31', 1000, 1, id, 'posted' from public.journal_entries where entry_no = 'DEP-T163-1';
-- update public.journal_entries set accounting_status = 'อนุมัติแล้ว' where entry_no = 'DEP-T163-1';
-- select public.cancel_asset_depreciation_posting((select id from public.asset_depreciation_postings where posting_no = 'DEP-T163-1'), 'test 163');
-- select status from public.asset_depreciation_postings where posting_no = 'DEP-T163-1';  -- cancelled
-- select j.entry_no, j.accounting_status, j.description, j.source_key
--   from public.journal_entries j where j.reference_type = 'ADJ' and j.description like '%test 163 depreciation 2099-01%';
-- select l.account_id, sum(l.debit - l.credit) as must_be_0
--   from public.journal_entries j join public.journal_entry_lines l on l.journal_entry_id = j.id
--  where j.description like '%test 163 depreciation 2099-01%' group by 1;
-- select action, note from public.audit_log
--  where record_id = (select id from public.asset_depreciation_postings where posting_no = 'DEP-T163-1') and action = 'CANCEL';
-- -- 1b. cancelling twice: expect 'ยกเลิกได้เฉพาะงวดที่ลงบัญชีแล้ว (สถานะปัจจุบัน "cancelled")'.
-- select public.cancel_asset_depreciation_posting((select id from public.asset_depreciation_postings where posting_no = 'DEP-T163-1'), 'again');
-- rollback;
-- -- 1c. Re-post: repeat block 1 up to the cancel, then insert a second journal 'DEP-T163-2' +
-- --     posting for the same period exactly as above and approve it. Expect:
-- --     select sum(l.debit - l.credit) from journal_entries j join journal_entry_lines l on l.journal_entry_id = j.id
-- --      join chart_of_accounts c on c.id = l.account_id
-- --      where c.account_code = '5240-01' and j.description like '%test 163 depreciation 2099-01%';  -- 1000
-- --     End with rollback;
--
-- -- 2. Pending original (approve step failed): as block 1 but skip the approve UPDATE.
-- --    Expect: the original becomes 'ยกเลิก', no 'กลับรายการ' journal, posting 'cancelled'.
-- --    End with rollback;
--
-- -- 3. Already reversed: block 1 up to the approve UPDATE, then as postgres (reset role;)
-- --      insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status, source_key)
-- --      select 'JV-T163', current_date, 'MANUAL', 'test 163 reversal', 'รอดำเนินการ', 'REV:' || id
-- --        from public.journal_entries where entry_no = 'DEP-T163-1';
-- --    set local role authenticated; (re-set the claims) then cancel. Expect 'ยกเลิกงวดไม่ได้
-- --    เพราะสมุดรายวันของงวดนี้ถูกกลับรายการแล้ว' and status still 'posted'. End with rollback;
--
-- -- 4. Empty reason is refused (expect 'กรุณาระบุเหตุผลการยกเลิก').
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC_UUID>","role":"authenticated"}', true);
-- select public.cancel_asset_depreciation_posting((select id from public.asset_depreciation_postings limit 1), '  ');
-- rollback;
--
-- -- 5. A role without accounting write (e.g. 'store') is refused with 'ไม่มีสิทธิ์ลงบัญชี' (42501).
-- --    Substitute <STORE_UUID>.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<STORE_UUID>","role":"authenticated"}', true);
-- select public.cancel_asset_depreciation_posting((select id from public.asset_depreciation_postings limit 1), 'test 163');
-- rollback;
--
-- -- 6. anon cannot execute: expect "permission denied for function cancel_asset_depreciation_posting".
-- begin; set local role anon;
-- select public.cancel_asset_depreciation_posting(gen_random_uuid(), 'x');
-- rollback;
