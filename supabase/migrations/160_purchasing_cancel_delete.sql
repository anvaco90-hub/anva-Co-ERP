-- ============================================================================
-- Migration 160: PR cancel RPC + PO delete refuses paid POs
--
--  Live bodies read from dev_schema.sql (dump 2026-12-15): cancel_purchase_order 887,
--  delete_purchase_order 2132, delete_purchase_requisition 2156. No later migration
--  redefines them (grep "function delete_purchase_order|cancel_purchase_order|
--  delete_purchase_requisition" over migrations: only 005/006, plus 102 which patched
--  cancel_purchase_order in place before the dump; 157-159 do not touch them).
--
--  1. delete_purchase_order: live body, plus ONE check after the goods-receipt check:
--     refuse when deposit_paid_amount > 0 or a non-cancelled payment_transactions row
--     exists (document_type 'PO' for this PO, or 'AP' for this PO's accounts_payable rows;
--     same predicate as cancel_purchase_order). Message:
--       'ลบไม่ได้ เพราะมีการจ่ายเงินแล้ว — ยกเลิกรายการจ่ายก่อน'
--     Raised with the default SQLSTATE P0001 (errorMessage() in src/lib/permissions.js maps
--     42501 to "view only"). Everything else (permission, audit row, PR reset to 'pending')
--     is unchanged. The 159 delete guard still runs on the final DELETE (links, ownership).
--
--  2. cancel_purchase_requisition(p_pr_id uuid, p_reason text) returns void (new):
--     - can_write('purchasing'), reason required, PR must exist and not be cancelled;
--     - allowed only when no purchase_orders row with pr_id = this PR has status
--       <> 'cancelled' (document_links('PR') returns POs of ANY status because the FK is
--       NO ACTION, so this function filters on status itself);
--     - sets status 'cancelled', updated_at; writes purchase_audit_log (doc_type 'PR',
--       action 'cancel', old/new _pr_snapshot; same pattern as cancel_purchase_order) and
--       audit_note('purchase_requisitions', id, 'CANCEL', pr_no, reason).
--     purchase_audit_log_action_check already allows 'cancel': no change.
--     purchase_requisitions_status_check already allows 'cancelled': no change.
--
--  3. DECISION (plan Task 6, Step 1): delete_purchase_requisition is NOT patched.
--     A PR whose POs are all cancelled is cancelled with cancel_purchase_requisition, not
--     deleted: the cancelled PO rows still reference it (FK purchase_orders.pr_id NO ACTION),
--     so a delete would fail on the FK anyway, and the 159 guard refuses it with the PO
--     numbers. The live check ("any PO references it") stays as is.
--
--  4. create_purchase_order (final fix D): live body dev_schema.sql L1827-1873 (last migration
--     definitions 017/031 predate the dump; none of 032-165 redefines it), plus ONE block after
--     the role check: when p_pr_id is set, lock the PR row FOR UPDATE and refuse status
--     'cancelled' ('ใบขอซื้อนี้ถูกยกเลิกแล้ว ออกใบสั่งซื้อไม่ได้', P0001). Before, a cancelled PR was
--     revived to 'ordered' by any new PO (save_purchase_order calls this function when p_pr_id is
--     set). The lock mirrors cancel_purchase_requisition's, so a concurrent cancel cannot be
--     overwritten. Nothing else changed (no search_path added, grants kept by create or replace).
--     Other paths that set a PR to 'ordered': grep "'ordered'" over dev_schema.sql and
--     migrations finds only this function (L1868); the rest reset 'ordered' -> 'pending'.
--     Not covered: a direct table UPDATE of purchase_requisitions.status through the generic
--     write policy (no status trigger exists).
--
-- Idempotent. Apply as one transaction; reload the PostgREST schema afterwards.
-- ============================================================================
begin;

-- 1. delete_purchase_order ---------------------------------------------------
create or replace function public.delete_purchase_order(p_po_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_po purchase_orders%rowtype;
begin
  if not public.can_write('purchasing') /* can-write-080 */ then raise exception 'ไม่มีสิทธิ์ลบใบสั่งซื้อ'; end if;
  select * into v_po from purchase_orders where id = p_po_id for update;
  if not found then raise exception 'ไม่พบใบสั่งซื้อ'; end if;
  if exists (select 1 from goods_receipts where po_id = p_po_id) then
    raise exception 'ลบไม่ได้ เพราะมีการรับของแล้ว — ใช้ "ยกเลิก" แทน';
  end if;
  /* po-delete-paid-160 */
  if coalesce(v_po.deposit_paid_amount, 0) > 0 or exists (
       select 1 from payment_transactions pt
       where coalesce(pt.status, 'active') <> 'cancelled'
         and ((pt.document_type = 'PO' and pt.document_id = p_po_id)
           or (pt.document_type = 'AP' and pt.document_id in (select id from accounts_payable where po_id = p_po_id)))) then
    raise exception 'ลบไม่ได้ เพราะมีการจ่ายเงินแล้ว — ยกเลิกรายการจ่ายก่อน';
  end if;
  insert into purchase_audit_log (doc_type, doc_id, doc_no, action, reason, old_data)
  values ('PO', p_po_id, v_po.po_no, 'delete', p_reason, _po_snapshot(p_po_id));
  if v_po.pr_id is not null then
    update purchase_requisitions set status = 'pending' where id = v_po.pr_id and status = 'ordered';
  end if;
  delete from purchase_orders where id = p_po_id;
end $$;

-- 2. cancel_purchase_requisition --------------------------------------------
create or replace function public.cancel_purchase_requisition(p_pr_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_pr purchase_requisitions%rowtype; v_old jsonb; v_live text;
begin
  if not public.can_write('purchasing') then raise exception 'ไม่มีสิทธิ์ยกเลิกใบขอซื้อ'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิก'; end if;
  select * into v_pr from purchase_requisitions where id = p_pr_id for update;
  if not found then raise exception 'ไม่พบใบขอซื้อ'; end if;
  if v_pr.status = 'cancelled' then raise exception 'ใบขอซื้อนี้ยกเลิกแล้ว'; end if;
  select string_agg(po.po_no, ', ' order by po.po_no) into v_live
    from purchase_orders po
   where po.pr_id = p_pr_id and coalesce(po.status, '') <> 'cancelled';
  if v_live is not null then
    raise exception 'ยกเลิกไม่ได้ เพราะมีใบสั่งซื้อที่ยังไม่ยกเลิก (%) — ยกเลิกใบสั่งซื้อก่อน', v_live;
  end if;
  v_old := _pr_snapshot(p_pr_id);
  update purchase_requisitions set status = 'cancelled', updated_at = now() where id = p_pr_id;
  insert into purchase_audit_log (doc_type, doc_id, doc_no, action, reason, old_data, new_data)
  values ('PR', p_pr_id, v_pr.pr_no, 'cancel', trim(p_reason), v_old, _pr_snapshot(p_pr_id));
  perform public.audit_note('purchase_requisitions', p_pr_id, 'CANCEL', v_pr.pr_no, trim(p_reason));
end $$;

revoke all on function public.cancel_purchase_requisition(uuid, text) from public, anon;
grant execute on function public.cancel_purchase_requisition(uuid, text) to authenticated;

-- 3. create_purchase_order: refuse a cancelled PR (final fix D) ---------------
create or replace function public.create_purchase_order(p_pr_id uuid, p_project_id uuid, p_vendor_id uuid, p_items jsonb)
returns uuid
language plpgsql
security definer
as $$
declare
  v_po_id uuid;
  v_po_no text;
  v_item jsonb;
  v_total numeric(15,2) := 0;
  v_pr_status text;
begin
  -- role-guard-071
  if not public.can_write('purchasing') /* can-write-080 */ then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  /* pr-cancelled-160: lock the PR like cancel_purchase_requisition, so a concurrent cancel cannot be overwritten with 'ordered' */
  if p_pr_id is not null then
    select status into v_pr_status from purchase_requisitions where id = p_pr_id for update;
    if v_pr_status = 'cancelled' then
      raise exception 'ใบขอซื้อนี้ถูกยกเลิกแล้ว ออกใบสั่งซื้อไม่ได้';
    end if;
  end if;
  -- คำนวณรหัส PO ใหม่
  begin
    v_po_no := next_doc_no('PO');
  exception when others then
    v_po_no := 'PO' || to_char(current_date, 'YYMM') || lpad(floor(random()*9000 + 1000)::text, 4, '0');
  end;

  insert into purchase_orders (po_no, pr_id, project_id, vendor_id, order_date, status, created_at)
  values (v_po_no, p_pr_id, p_project_id, p_vendor_id, current_date, 'open', now())
  returning id into v_po_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_total := v_total + (coalesce((v_item->>'quantity')::numeric, 1) * coalesce((v_item->>'unit_price')::numeric, 0));
    insert into purchase_order_items (po_id, pr_item_id, item_name, quantity, unit, unit_price, total_amount)
    values (
      v_po_id,
      case when (v_item->>'pr_item_id') is not null and (v_item->>'pr_item_id') <> '' then (v_item->>'pr_item_id')::uuid else null end,
      v_item->>'item_name',
      coalesce((v_item->>'quantity')::numeric, 1),
      coalesce(v_item->>'unit', 'รายการ'),
      coalesce((v_item->>'unit_price')::numeric, 0),
      coalesce((v_item->>'quantity')::numeric, 1) * coalesce((v_item->>'unit_price')::numeric, 0)
    );
  end loop;

  update purchase_orders set total_amount = v_total, grand_total = v_total where id = v_po_id;

  if p_pr_id is not null then
    update purchase_requisitions set status = 'ordered', updated_at = now() where id = p_pr_id;
  end if;

  return v_po_id;
end;
$$;

commit;

-- ============================================================================
-- PENDING-OWNER checks (dev uvtwigedoqnjevamcvre only, after applying 157-160).
-- Run each block separately in the SQL Editor. Every block ends in ROLLBACK.
-- Substitute <PUR_UUID> = profiles.id of an active admin or 'purchasing' user.
-- A "pick" query that returns no row means dev has no such data: note it.
-- ============================================================================
--
-- -- 1. PO with a deposit or live payment, no goods receipt
-- --    (expect: ลบไม่ได้ เพราะมีการจ่ายเงินแล้ว — ยกเลิกรายการจ่ายก่อน).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<PUR_UUID>","role":"authenticated"}', true);
-- select public.delete_purchase_order((select po.id from public.purchase_orders po
--   where not exists (select 1 from public.goods_receipts g where g.po_id = po.id)
--     and (coalesce(po.deposit_paid_amount, 0) > 0 or exists (select 1 from public.payment_transactions pt
--          where pt.document_type = 'PO' and pt.document_id = po.id and coalesce(pt.status, 'active') <> 'cancelled'))
--   limit 1), 'test 160');
-- rollback;
--
-- -- 2. PO with a goods receipt (expect: ลบไม่ได้ เพราะมีการรับของแล้ว — ใช้ "ยกเลิก" แทน).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<PUR_UUID>","role":"authenticated"}', true);
-- select public.delete_purchase_order((select po_id from public.goods_receipts limit 1), 'test 160');
-- rollback;
--
-- -- 3. PR whose only POs are cancelled: cancel succeeds (expect status cancelled, one
-- --    purchase_audit_log 'cancel' row, one audit_log 'CANCEL' row).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<PUR_UUID>","role":"authenticated"}', true);
-- select pr.id, pr.pr_no from public.purchase_requisitions pr
--  where pr.status <> 'cancelled'
--    and exists (select 1 from public.purchase_orders po where po.pr_id = pr.id)
--    and not exists (select 1 from public.purchase_orders po where po.pr_id = pr.id and po.status <> 'cancelled')
--  limit 1;  -- copy the id into <PR_ID>
-- select public.cancel_purchase_requisition('<PR_ID>', 'test 160');
-- select status from public.purchase_requisitions where id = '<PR_ID>';
-- select action from public.purchase_audit_log where doc_id = '<PR_ID>' order by changed_at desc limit 1;
-- select action, note from public.audit_log where record_id = '<PR_ID>' and action = 'CANCEL';
-- -- 3b. the same PR still cannot be deleted (cancelled PO rows reference it): expect the
-- --     159 guard 'ลบไม่ได้: มีเอกสารที่เกี่ยวข้องอยู่ (PO...)' or the RPC's own PO message.
-- select public.delete_purchase_requisition('<PR_ID>', 'test 160');
-- rollback;
--
-- -- 4. PR with a live PO (expect: ยกเลิกไม่ได้ เพราะมีใบสั่งซื้อที่ยังไม่ยกเลิก (PO...)).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<PUR_UUID>","role":"authenticated"}', true);
-- select public.cancel_purchase_requisition((select pr_id from public.purchase_orders
--   where status <> 'cancelled' and pr_id is not null limit 1), 'test 160');
-- rollback;
--
-- -- 5. Cancelling a PO returns its PR to 'pending' (expect pending; the PO must have no
-- --    payment and no goods receipt, or cancel_purchase_order reverses/refuses them).
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<PUR_UUID>","role":"authenticated"}', true);
-- select po.id, po.pr_id from public.purchase_orders po join public.purchase_requisitions pr on pr.id = po.pr_id
--  where po.status = 'open' and pr.status = 'ordered'
--    and not exists (select 1 from public.goods_receipts g where g.po_id = po.id)
--    and coalesce(po.deposit_paid_amount, 0) = 0 limit 1;  -- copy into <PO_ID>, <PR_ID>
-- select public.cancel_purchase_order('<PO_ID>', 'test 160');
-- select status from public.purchase_requisitions where id = '<PR_ID>';
-- rollback;
--
-- -- 6. (final fix D) a PO cannot be created from a cancelled PR
-- --    (expect: ใบขอซื้อนี้ถูกยกเลิกแล้ว ออกใบสั่งซื้อไม่ได้; the PR stays 'cancelled').
-- --    If no cancelled PR exists, cancel one first in the same block with check 3's pick.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<PUR_UUID>","role":"authenticated"}', true);
-- select public.save_purchase_order(null, (select id from public.purchase_requisitions where status = 'cancelled' limit 1),
--   null, (select id from public.contacts limit 1),
--   '[{"item_name":"test 160","quantity":1,"unit_price":1}]'::jsonb, '{}'::jsonb);
-- rollback;
