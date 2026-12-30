-- 126: after a PO has a live goods receipt, its vendor and VAT/WHT terms are locked (M12).
-- Why: the receipt posts a JV, INPUT_VAT and an AP row using the PO's vendor, tax_type, vat_rate and wht_rate at that moment.
--      Editing them later left PO, AP and JV disagreeing, and later receipts used different terms than earlier ones.
-- Quantity edits stay allowed: update_purchase_order locks item name/unit/price of received lines and
--      refuses a quantity below what was received, so posted amounts do not move.
-- A cancelled receipt (accounting_status 'ยกเลิก') does not lock. Old NULL values are not treated as a change.
-- To change the terms: cancel the receipt first (cancel the PO reverses its receipts).
-- Idempotent.
begin;

create or replace function public.po_lock_terms_after_receipt()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.vendor_id is distinct from old.vendor_id and old.vendor_id is not null)
     or (new.tax_type is distinct from old.tax_type and old.tax_type is not null)
     or (new.vat_rate is distinct from old.vat_rate and old.vat_rate is not null)
     or (new.wht_rate is distinct from old.wht_rate and old.wht_rate is not null) then
    if exists (select 1 from goods_receipts g
               where g.po_id = old.id and coalesce(g.accounting_status, '') <> 'ยกเลิก') then
      raise exception 'ใบสั่งซื้อ % รับของแล้ว แก้ผู้ขาย ประเภท VAT หรือ WHT ไม่ได้ (บัญชีและเจ้าหนี้ลงไปแล้ว)', old.po_no;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_po_lock_terms_after_receipt on public.purchase_orders;
create trigger trg_po_lock_terms_after_receipt
  before update of vendor_id, tax_type, vat_rate, wht_rate on public.purchase_orders
  for each row execute function public.po_lock_terms_after_receipt();

commit;

notify pgrst, 'reload schema';
