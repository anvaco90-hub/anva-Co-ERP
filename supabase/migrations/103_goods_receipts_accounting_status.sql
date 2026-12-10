-- 103: goods_receipts.accounting_status
-- Why: migration 102 (cancel_purchase_order reversal) and PurchasingHub read/write
--      goods_receipts.accounting_status, but the live table (created by 003_purchasing)
--      never got the column (013 only adds it inside "create table if not exists").
--      Symptom: cancelling a received PO fails with
--      'column "accounting_status" does not exist'.
-- Idempotent. Existing rows get the default; 102 treats null/default as "not cancelled".
begin;

alter table public.goods_receipts
  add column if not exists accounting_status text default 'รอดำเนินการ';

commit;

-- After running: reload the PostgREST schema (Dashboard > API > Reload schema, or: notify pgrst, 'reload schema';)
notify pgrst, 'reload schema';
