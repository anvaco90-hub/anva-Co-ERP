-- ============================================================================
-- Migration 167: goods receipt (RI) journals are posted approved (audit P2, 2026-12-22)
--
--  Why: RI journals were inserted 'รอดำเนินการ' (post_goods_receipt_accounting_and_ap,
--  dev_schema.sql L3611) while ISS (079) and PAY (pay_po_ap 143) journals are approved at once.
--  In an approved-only ledger, issuing or paying received stock left 1140-01 / 2110-01 negative
--  until someone approved the RI journal by hand. Owner decision 2026-12-22: post RI approved.
--
--  1. confirm_goods_receipt (live body = dump L1300 + 127 guard): after its single call
--     `perform public.post_goods_receipt_accounting_and_ap(v_grn_id);` it now approves the
--     receipt's pending RI journal (insert pending, lines, then approve: the adjust_stock / pay_po_ap
--     pattern, so trg_verify_journal_balance runs and an unbalanced journal rolls the receipt back).
--     The approval is NOT put inside post_goods_receipt_accounting_and_ap: that function is also
--     called by trg_goods_receipt_items_accounting once per item row, and it rewrites lines only
--     while the journal is pending. confirm_goods_receipt turns that trigger off
--     (anva.skip_gri_trigger) and posts once at the end, so approving there sees every line.
--     Other writers of goods_receipt_items (none in DB functions or src/ today) keep a pending
--     journal, as before.
--  2. cancel_purchase_order (live body = 102 patch): it voids each receipt journal with
--     sales_billing_void_journal, which for an APPROVED journal inserts a PENDING reversal.
--     With (1) every new RI journal is approved, so cancel now approves that reversal right after
--     the void (the 162 cancel_stock_issue pattern, source_key 'REV:' || original id; the unique
--     index ux_journal_entries_source_key allows one per original). A pending original is still
--     set 'ยกเลิก' by the void and nothing else happens.
--
--  Not changed: post_goods_receipt_accounting_and_ap, cancel_po_payment (audit P3, separate),
--  existing pending RI journals (no backfill here; approve them by hand or run a separate,
--  owner-approved backfill).
--
--  Rollback: re-run the pg_get_functiondef rewrite with the two marked blocks removed
--  (/* ri-approve-167 */ and /* ri-rev-approve-167 */). Journals already approved stay approved.
--
--  Idempotent: each patch skips when its marker is in the live body, and stops with nothing
--  changed when its anchor is not found exactly once. Apply as one transaction on dev first,
--  then preview, then production (back up first). Reload the PostgREST schema afterwards.
-- ============================================================================
begin;

-- 1. confirm_goods_receipt approves the receipt journal
do $do$
declare
  def text;
  anchor constant text := 'perform public.post_goods_receipt_accounting_and_ap(v_grn_id);';
  patch constant text := $new$
  /* ri-approve-167 */
  update public.journal_entries
     set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now()
   where reference_type = 'RI' and reference_id = v_grn_id
     and accounting_status = 'รอดำเนินการ';
$new$;
begin
  def := pg_get_functiondef('public.confirm_goods_receipt(uuid, jsonb)'::regprocedure);
  if position('ri-approve-167' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'confirm_goods_receipt: anchor not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, anchor || patch);
  end if;
end $do$;

-- 2. cancel_purchase_order approves the reversal of an approved receipt journal
do $do$
declare
  def text;
  anchor constant text := 'perform sales_billing_void_journal(v_gr.journal_entry_id, null);';
  patch constant text := $new$
      /* ri-rev-approve-167 */
      if v_gr.journal_entry_id is not null and exists (
           select 1 from journal_entries
            where id = v_gr.journal_entry_id and accounting_status = 'อนุมัติแล้ว') then
        update journal_entries
           set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now(),
               source_key = 'REV:' || v_gr.journal_entry_id
         where id = (
           select r.id
             from journal_entries r, journal_entries o
            where o.id = v_gr.journal_entry_id
              and r.reference_type = o.reference_type
              and r.reference_id is not distinct from o.reference_id
              and r.accounting_status = 'รอดำเนินการ'
              and r.description = 'กลับรายการ ' || coalesce(o.description, o.entry_no)
            order by r.created_at desc, r.entry_no desc
            limit 1);
        if not found then
          raise exception 'ยกเลิกไม่ได้: สร้างรายการกลับบัญชีของใบรับของ % ไม่สำเร็จ', v_gr.grn_no;
        end if;
      end if;
$new$;
begin
  def := pg_get_functiondef('public.cancel_purchase_order(uuid, text)'::regprocedure);
  if position('ri-rev-approve-167' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'cancel_purchase_order: anchor not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, anchor || patch);
  end if;
end $do$;

commit;

notify pgrst, 'reload schema';
