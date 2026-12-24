-- 210: every billing note journal is approved when the note is issued (audit H1).
-- Bug: the trigger left the BL journal 'รอดำเนินการ' while the receipt journal (130) was approved at once, so
-- approved-only figures showed negative receivables and no revenue until someone approved each JV by hand.
-- Owner decision 2026-12-24 (Q2): approve it in the same transaction, like receipts and goods receipts (167).
-- 209 already approves opening balances; this removes the "opening only" condition around that update.
-- Cancelling a billing note then creates a reversal that 171 approves.
-- Not done: journals already pending are not touched.
-- 209 replaces the whole trigger body: if 209 is run again, run 210 again after it.
-- supabase/tests/051_sales_billing_checks.sql predates this and still expects a pending BL journal.
-- Needs 171 and 209 (both checked below). Re-running is safe. Run in the SQL Editor as one script.

begin;

do $do$
declare
  c_pattern constant text := 'if v_opening then(\s+update journal_entries[^;]*;)\s*end if;';
  def text;
  cnt int;
begin
  if to_regprocedure('public.sales_approve_void_reversal(uuid, text)') is null then
    raise exception 'ต้องรัน migration 171 ก่อน 210 (ยังไม่ได้เปลี่ยนอะไร)';
  end if;
  def := pg_get_functiondef('public.on_sales_invoice_status_change()'::regprocedure);
  if position('bl-jv-approve-201' in def) > 0 then
    raise notice 'on_sales_invoice_status_change already patched (210), skipped';
    return;
  end if;
  select count(*) into cnt from regexp_matches(def, c_pattern, 'g');
  if cnt <> 1 then
    raise exception 'on_sales_invoice_status_change: pattern found % times, expected 1 (run migration 209 first), nothing was changed', cnt;
  end if;
  execute regexp_replace(def, c_pattern, '/* bl-jv-approve-201 */\1');
end $do$;

commit;
