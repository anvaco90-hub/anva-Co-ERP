-- 125: a PO whose input VAT is filed (purchase_orders.tax_filing_month, from 108) cannot be cancelled.
-- Why: cancelling reverses the receipts and cancels tax_records, which would change a month that is already filed.
-- Check lives in a trigger, so any writer is covered and cancel_purchase_order stays untouched.
-- To cancel: unmark the PO in the PO tax filing page (set_po_tax_filing(ids, null)), then cancel.
-- Idempotent.
begin;

create or replace function public.po_block_cancel_if_tax_filed()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled'
     and new.tax_filing_month is not null then
    raise exception 'ใบสั่งซื้อ % ยื่นภาษีซื้อเดือน % แล้ว ยกเลิกไม่ได้ ต้องยกเลิกการยื่นภาษีของ PO ก่อน',
      new.po_no, new.tax_filing_month;
  end if;
  return new;
end $$;

drop trigger if exists trg_po_block_cancel_if_tax_filed on public.purchase_orders;
create trigger trg_po_block_cancel_if_tax_filed
  before update of status on public.purchase_orders
  for each row execute function public.po_block_cancel_if_tax_filed();

commit;

notify pgrst, 'reload schema';
