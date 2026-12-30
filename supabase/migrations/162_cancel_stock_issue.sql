-- ============================================================================
-- Migration 162: cancel an approved stock issue (ISS)
--
--  Live bodies read from dev_schema.sql (dump 2026-12-15): _finalize_stock_issue_posting 84,
--  approve_stock_issue 363, confirm_stock_issue 1399, reject_stock_issue 4035,
--  sales_billing_void_journal 4144, consume_stock_lots_fifo 1462, adjust_stock lot insert 289.
--  No later migration redefines them (grep over supabase/migrations: the last definers are
--  043/079/091/130, all before the dump; 144 only calls sales_billing_void_journal; 157-161
--  do not touch them). This migration creates ONE new function and widens ONE check; no
--  existing function body is replaced.
--
--  1. stock_issues_approval_status_check: live set (dev_schema.sql L6703) is exactly
--     รออนุมัติ, อนุมัติแล้ว, ไม่อนุมัติ. Recreated with 'ยกเลิก' added. No trigger, view or
--     function in the dump enumerates the set (only approve/reject compare single values).
--
--  2. cancel_stock_issue(p_issue_id uuid, p_reason text) returns void (new):
--     - role guard copied from approve/reject_stock_issue (admin, management, store,
--       purchasing; service_role bypass; errcode 42501). The requester may be the approver.
--       Every other refusal uses the default SQLSTATE P0001 (src/lib/permissions.js maps
--       42501 to a "view only" message).
--     - reason required; the issue is locked FOR UPDATE and must be 'อนุมัติแล้ว'. This
--       includes direct issues (confirm_stock_issue p_require_approval := false), whose
--       approved_by is NULL.
--     - stock: for each line, qty_on_hand += quantity and one stock_lots row
--       (lot_type 'adjustment', received_date current_date, qty_received = qty_remaining =
--       quantity, source_project_id NULL = back in the central store). FIFO consumption is
--       not recorded per lot, so the exact lots cannot be restored.
--       Lot cost c = coalesce(nullif(line.unit_cost, 0), current avg_unit_cost): the same
--       fallback _finalize_stock_issue_posting L128 used to value the JV.
--     - avg_unit_cost: an issue never changed the average (dev_schema L117-120). The restored
--       quantity is blended with the moving-average formula round((q*a + n*c)/(q+n), 2)
--       (q, a = current qty/avg, n = line quantity). When no receipt moved the average since
--       the issue, c = a and the formula returns a unchanged; when receipts moved it, the
--       blend is the correct moving average. One formula covers both cases of the plan.
--       When q <= 0 the lot cost c is used instead (as adjust_stock does), so the formula
--       never divides by zero or blends a negative on-hand.
--       Lines are processed in item_id order and each line re-reads qty/avg, so an item that
--       appears on two lines is blended twice correctly.
--     - deleted items: stock_issue_items.item_id is a NO ACTION FK, so every remaining line
--       has its item. The pre-161 delete_inventory_item_cascade deleted the item's issue
--       lines first, so a lost item shows up as a missing line. An issue with a JV and no
--       lines left is refused ('ยกเลิกไม่ได้: ไม่พบรายการวัสดุในใบเบิก ...').
--       shortcut: an issue that lost only SOME lines is not detected (its JV reversal is
--       full while the stock restore is partial); upgrade by storing the posted total on
--       stock_issues, or once 161 is live (items with history can no longer be deleted).
--     - journal: stock_issues.journal_entry_id (reference_type 'ISS', created approved by
--       _finalize_stock_issue_posting). NULL (zero value or missing accounts) = no journal
--       step. Otherwise sales_billing_void_journal(jv, null): an approved JV gets a mirrored
--       reversal in status 'รอดำเนินการ', dated current_date; the original is untouched (no
--       app.void_journal needed). The reversal is then APPROVED here, found as migration 144
--       does (reference_type + reference_id + description 'กลับรายการ ' || description,
--       pending, newest), so the ledger nets to zero. If the original was approved and no
--       reversal is found, the cancel is refused (a half-reversed ledger is worse).
--       shortcut: reversal found by reference + description (sales_billing_void_journal
--       returns nothing); upgrade by making that helper return the new id.
--       A pending original is cancelled by the helper itself ('ยกเลิก'); an already
--       cancelled original needs nothing.
--     - returns (fix round 1): adjust_stock returns are stock_adjustments rows with
--       source_project_id and qty_after > qty_before; they carry no link to the issue.
--       Per item of this issue (quantities summed per item), with the project's
--         returned = sum(qty_after - qty_before) of its returns of that item, and
--         issued_other = sum(quantity) of its OTHER posted issues of that item
--           (approval_status not in รออนุมัติ / ไม่อนุมัติ / ยกเลิก),
--       the cancel is refused when returned > issued_other: some of the returned stock can
--       only have come from this issue, so restoring this issue's full quantity would put it
--       back twice. Message 'ยกเลิกไม่ได้ เพราะมีการคืนของจากใบเบิกนี้แล้ว ต้องปรับสต็อกก่อนยกเลิก'.
--       Same derivation as src/lib/returnableQty.js (issued − returned, per project + item).
--       shortcut: returns are not linked per issue, so the check is per project + item and
--       attributes returns to other issues first; office/site/customer issues (project_id
--       NULL) are not checked because their returns have no project to match. Upgrade by
--       storing the issue id on the return.
--     - double reversal (fix round 1): refused when a journal with
--       source_key = 'REV:' || journal_entry_id already exists ('ยกเลิกไม่ได้ เพราะสมุดรายวัน
--       ของใบเบิกนี้ถูกกลับรายการแล้ว'); the approved reversal gets that source_key, the same
--       "already reversed" marker Task 10's reverse_journal_entry uses. The partial unique
--       index ux_journal_entries_source_key (source_key not null) allows one per original and
--       is a second guard; 'REV:' does not match the module prefixes RET:/LABOR:/FLEET:/ALLOC:
--       that unpost_module_jvs deletes by. A journal_entry_id whose journal row is missing is
--       refused ('ยกเลิกไม่ได้: ไม่พบสมุดรายวันของใบเบิก ...').
--       All refusals run before any stock or journal change.
--     - period lock: no explicit check here. The Task 11 trigger on journal_entries refuses
--       the reversal insert when current_date's period is locked (the reversal is dated
--       current_date, not the original JV date).
--     - sets approval_status 'ยกเลิก', reject_reason = reason (approved_by/approved_at keep
--       the original approval); audit_note('stock_issues', id, 'CANCEL', issue_no, reason).
--       The 157 audit trigger on stock_issues also logs the UPDATE.
--     - grants: revoke from public, anon; grant authenticated.
--
-- Idempotent. FILE ONLY: not applied. Apply as one transaction on dev first; reload the
-- PostgREST schema afterwards.
-- ============================================================================
begin;

-- 1. status check -------------------------------------------------------------
alter table public.stock_issues drop constraint if exists stock_issues_approval_status_check;
alter table public.stock_issues add constraint stock_issues_approval_status_check
  check (approval_status = any (array['รออนุมัติ'::text, 'อนุมัติแล้ว'::text, 'ไม่อนุมัติ'::text, 'ยกเลิก'::text]));

-- 2. cancel_stock_issue --------------------------------------------------------
create or replace function public.cancel_stock_issue(p_issue_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_issue stock_issues%rowtype;
  v_line record;
  v_q numeric(12,2);
  v_a numeric(15,2);
  v_c numeric(15,2);
  v_lines int;
  v_orig journal_entries%rowtype;
  v_rev uuid;
  v_chk record;
  v_ret numeric;
  v_iss numeric;
begin
  -- role-guard-079 (same as approve/reject_stock_issue)
  if coalesce(auth.role(), '') <> 'service_role'
     and coalesce(public.get_my_role(), '') <> all (array['admin','management','store','purchasing']) then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิก'; end if;

  select * into v_issue from stock_issues where id = p_issue_id for update;
  if not found then raise exception 'ไม่พบใบเบิกสินค้า'; end if;
  if v_issue.approval_status <> 'อนุมัติแล้ว' then
    raise exception 'ยกเลิกได้เฉพาะใบเบิกที่อนุมัติแล้ว (สถานะปัจจุบัน "%")', v_issue.approval_status;
  end if;

  select count(*) into v_lines from stock_issue_items where issue_id = p_issue_id;
  if v_lines = 0 and v_issue.journal_entry_id is not null then
    raise exception 'ยกเลิกไม่ได้: ไม่พบรายการวัสดุในใบเบิก % (วัสดุอาจถูกลบไปแล้ว) — ใช้การปรับยอดสต็อกและกลับรายการบัญชีแทน', v_issue.issue_no;
  end if;

  -- returns already booked from this project would be restored twice (see header)
  if v_issue.project_id is not null then
    for v_chk in
      select item_id from stock_issue_items where issue_id = p_issue_id group by item_id
    loop
      select coalesce(sum(a.qty_after - a.qty_before), 0) into v_ret
        from stock_adjustments a
       where a.source_project_id = v_issue.project_id and a.item_id = v_chk.item_id
         and a.qty_after > a.qty_before;
      select coalesce(sum(si.quantity), 0) into v_iss
        from stock_issue_items si join stock_issues s on s.id = si.issue_id
       where s.project_id = v_issue.project_id and si.item_id = v_chk.item_id and s.id <> p_issue_id
         and s.approval_status not in ('รออนุมัติ', 'ไม่อนุมัติ', 'ยกเลิก');
      if v_ret > v_iss then
        raise exception 'ยกเลิกไม่ได้ เพราะมีการคืนของจากใบเบิกนี้แล้ว ต้องปรับสต็อกก่อนยกเลิก';
      end if;
    end loop;
  end if;

  if v_issue.journal_entry_id is not null then
    select * into v_orig from journal_entries where id = v_issue.journal_entry_id for update;
    if not found then
      raise exception 'ยกเลิกไม่ได้: ไม่พบสมุดรายวันของใบเบิก %', v_issue.issue_no;
    end if;
    if exists (select 1 from journal_entries where source_key = 'REV:' || v_issue.journal_entry_id) then
      raise exception 'ยกเลิกไม่ได้ เพราะสมุดรายวันของใบเบิกนี้ถูกกลับรายการแล้ว';
    end if;
  end if;

  -- stock back in: quantity + one adjustment lot per line; average blended (see header)
  for v_line in
    select * from stock_issue_items where issue_id = p_issue_id order by item_id, id
  loop
    select coalesce(qty_on_hand, 0), coalesce(avg_unit_cost, 0) into v_q, v_a
      from inventory_items where id = v_line.item_id for update;
    if not found then raise exception 'ไม่พบวัสดุของรายการในใบเบิก %', v_issue.issue_no; end if;
    v_c := coalesce(nullif(v_line.unit_cost, 0), v_a);

    update inventory_items
       set qty_on_hand = v_q + v_line.quantity,
           avg_unit_cost = case when v_q > 0
                                then round((v_q * v_a + v_line.quantity * v_c) / (v_q + v_line.quantity), 2)
                                else v_c end,
           updated_at = now()
     where id = v_line.item_id;

    insert into stock_lots (
      item_id, source_project_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_at
    ) values (
      v_line.item_id, null, 'adjustment', current_date, v_line.quantity, v_line.quantity, v_c, now()
    );
  end loop;

  -- journal: reverse and approve the reversal so the ledger nets to zero
  if v_issue.journal_entry_id is not null then
    perform sales_billing_void_journal(v_issue.journal_entry_id, null);
    if v_orig.accounting_status = 'อนุมัติแล้ว' then
      select id into v_rev from journal_entries
       where reference_type = v_orig.reference_type and reference_id is not distinct from v_orig.reference_id
         and accounting_status = 'รอดำเนินการ'
         and description = 'กลับรายการ ' || coalesce(v_orig.description, v_orig.entry_no)
       order by created_at desc, entry_no desc limit 1;
      if v_rev is null then
        raise exception 'ยกเลิกไม่ได้: สร้างรายการกลับบัญชีของใบเบิก % ไม่สำเร็จ', v_issue.issue_no;
      end if;
      update journal_entries
         set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now(),
             source_key = 'REV:' || v_issue.journal_entry_id
       where id = v_rev;
    end if;
  end if;

  update stock_issues
     set approval_status = 'ยกเลิก', reject_reason = trim(p_reason)
   where id = p_issue_id;
  perform public.audit_note('stock_issues', p_issue_id, 'CANCEL', v_issue.issue_no, trim(p_reason));
end $$;

revoke all on function public.cancel_stock_issue(uuid, text) from public, anon;
grant execute on function public.cancel_stock_issue(uuid, text) to authenticated;

commit;

-- ============================================================================
-- PENDING-OWNER checks (dev uvtwigedoqnjevamcvre only, after applying 157-162).
-- Run each block separately in the SQL Editor. Every block ends in ROLLBACK, so no
-- test data is left behind. Run a whole block at once: the issue id is kept in the
-- transaction-local setting t.iss. Substitute <ADMIN_UUID> = profiles.id of an active
-- admin (admin can read journals and audit_log in the same block). The JV needs account
-- codes 1140-01 and 5110-01 or 5230-01 (office); if they are missing no JV is posted: note it.
-- ============================================================================
--
-- -- 1. Full cycle: direct office issue of 3 from a test item (qty 10 @ 100), then cancel.
-- --    Expect: must_be_7, then qty 10 / avg 100.00, one new 'adjustment' lot of 3 @ 100,
-- --    status 'ยกเลิก' + reject_reason 'test 162', two ISS journals both 'อนุมัติแล้ว',
-- --    per-account sums over both journals = 0, one audit_log CANCEL row, and 1b refused.
-- begin;
-- insert into public.inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost)
--   values ('TEST-162', 'test 162 item', 'ชิ้น', 10, 100);
-- insert into public.stock_lots (item_id, lot_type, qty_received, qty_remaining, unit_cost)
--   select id, 'adjustment', 10, 10, 100 from public.inventory_items where item_code = 'TEST-162';
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- select set_config('t.iss', public.confirm_stock_issue(null, jsonb_build_array(jsonb_build_object(
--   'item_id', (select id from public.inventory_items where item_code = 'TEST-162'), 'quantity', 3)),
--   'test 162', 'office', 'ตัดวัสดุไปใช้', null, false)::text, true);
-- select qty_on_hand as must_be_7 from public.inventory_items where item_code = 'TEST-162';
-- select public.cancel_stock_issue(current_setting('t.iss')::uuid, 'test 162');
-- select qty_on_hand as must_be_10, avg_unit_cost as must_be_100 from public.inventory_items where item_code = 'TEST-162';
-- select lot_type, qty_received, qty_remaining, unit_cost from public.stock_lots
--  where item_id = (select id from public.inventory_items where item_code = 'TEST-162') order by created_at;
-- select approval_status, reject_reason from public.stock_issues where id = current_setting('t.iss')::uuid;
-- select j.entry_no, j.accounting_status, j.description, sum(l.debit) dr, sum(l.credit) cr
--   from public.journal_entries j join public.journal_entry_lines l on l.journal_entry_id = j.id
--  where j.reference_type = 'ISS' and j.reference_id = current_setting('t.iss')::uuid group by 1, 2, 3;
-- select l.account_id, sum(l.debit - l.credit) as must_be_0
--   from public.journal_entries j join public.journal_entry_lines l on l.journal_entry_id = j.id
--  where j.reference_type = 'ISS' and j.reference_id = current_setting('t.iss')::uuid group by 1;
-- select action, note from public.audit_log where record_id = current_setting('t.iss')::uuid and action = 'CANCEL';
-- -- 1b. cancelling twice: expect 'ยกเลิกได้เฉพาะใบเบิกที่อนุมัติแล้ว (สถานะปัจจุบัน "ยกเลิก")'.
-- select public.cancel_stock_issue(current_setting('t.iss')::uuid, 'again');
-- rollback;
--
-- -- 2. Average moved since the issue: block 1 up to must_be_7, then insert before the cancel:
-- --      reset role;
-- --      update public.inventory_items set avg_unit_cost = 130 where item_code = 'TEST-162';
-- --      set local role authenticated;
-- --    Expect after the cancel: qty 10, avg = round((7*130 + 3*100)/10, 2) = 121.00, lot cost 100.
--
-- -- 3. Pending and rejected issues are refused (expect 'ยกเลิกได้เฉพาะใบเบิกที่อนุมัติแล้ว ...').
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- select public.cancel_stock_issue((select id from public.stock_issues where approval_status = 'รออนุมัติ' limit 1), 'test 162');
-- rollback;
--
-- -- 4. Empty reason is refused (expect 'กรุณาระบุเหตุผลการยกเลิก').
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
-- select public.cancel_stock_issue((select id from public.stock_issues where approval_status = 'อนุมัติแล้ว' limit 1), '  ');
-- rollback;
--
-- -- 5. A role outside admin/management/store/purchasing (e.g. 'accounting') is refused with
-- --    'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' (42501). Substitute <ACC_UUID>.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<ACC_UUID>","role":"authenticated"}', true);
-- select public.cancel_stock_issue((select id from public.stock_issues where approval_status = 'อนุมัติแล้ว' limit 1), 'test 162');
-- rollback;
--
-- -- 6. anon cannot execute: expect "permission denied for function cancel_stock_issue".
-- begin; set local role anon;
-- select public.cancel_stock_issue(gen_random_uuid(), 'x');
-- rollback;
--
-- -- 7. Returns block the cancel (I1): block 1 with project <PROJ_ID> instead of office
-- --    (confirm_stock_issue('<PROJ_ID>', ..., 'project', ..., false)), then book a return of 2
-- --    from that project before the cancel (as postgres: reset role; then
-- --      insert into public.stock_adjustments (adj_no, item_id, source_project_id, qty_before, qty_after, unit_cost, reason)
-- --      select 'ADJ-T162', id, '<PROJ_ID>', qty_on_hand, qty_on_hand + 2, 100, 'คืนของ test 162'
-- --        from public.inventory_items where item_code = 'TEST-162';
-- --    set local role authenticated;). The project has no other issue of TEST-162, so
-- --    returned 2 > issued_other 0. Expect: 'ยกเลิกไม่ได้ เพราะมีการคืนของจากใบเบิกนี้แล้ว
-- --    ต้องปรับสต็อกก่อนยกเลิก'. End with rollback;
--
-- -- 8. Already reversed journal (I2): block 1 up to must_be_7, then as postgres (reset role;)
-- --      insert into public.journal_entries (entry_no, entry_date, reference_type, description, accounting_status, source_key)
-- --      select 'JV-T162', current_date, 'MANUAL', 'test 162 reversal', 'รอดำเนินการ',
-- --             'REV:' || journal_entry_id from public.stock_issues where id = current_setting('t.iss')::uuid;
-- --    set local role authenticated; then cancel. Expect: 'ยกเลิกไม่ได้ เพราะสมุดรายวันของ
-- --    ใบเบิกนี้ถูกกลับรายการแล้ว', and qty still 7. End with rollback;
-- -- 8b. In block 1 (successful cancel) also check the reversal carries the marker:
-- -- select source_key from public.journal_entries
-- --  where reference_type = 'ISS' and reference_id = current_setting('t.iss')::uuid and source_key like 'REV:%';
