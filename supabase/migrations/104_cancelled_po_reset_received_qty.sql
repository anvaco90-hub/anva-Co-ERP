-- 104: a cancelled PO whose receipts were all reversed shows received qty 0
-- Why: 102 reverses stock + JV of every receipt when a PO is cancelled but left
--      purchase_order_items.qty_received untouched, so a cancelled PO still showed
--      "3 / 3" and "received 100%".
-- Rule: zero qty_received only when the PO is cancelled AND it has no live receipt
--      (every goods_receipts row is accounting_status 'ยกเลิก' or there is none that is live),
--      so a PO cancelled without reversal keeps its real received qty.
-- Idempotent. Applied 102/103 are not edited.
begin;

create or replace function public.po_cancel_reset_received_qty()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled'
     and exists (select 1 from goods_receipts where po_id = new.id)
     and not exists (
       select 1 from goods_receipts
       where po_id = new.id and coalesce(accounting_status, '') <> 'ยกเลิก') then
    update purchase_order_items set qty_received = 0 where po_id = new.id and qty_received <> 0;
  end if;
  return new;
end $$;

revoke all on function public.po_cancel_reset_received_qty() from public, anon, authenticated;

drop trigger if exists trg_po_cancel_reset_received_qty on public.purchase_orders;
create trigger trg_po_cancel_reset_received_qty
  after update of status on public.purchase_orders
  for each row execute function public.po_cancel_reset_received_qty();

-- backfill: cancelled POs that already have all receipts reversed (e.g. PO2026-0002)
update purchase_order_items i
set qty_received = 0
from purchase_orders p
where i.po_id = p.id and p.status = 'cancelled' and i.qty_received <> 0
  and exists (select 1 from goods_receipts g where g.po_id = p.id)
  and not exists (select 1 from goods_receipts g
                  where g.po_id = p.id and coalesce(g.accounting_status, '') <> 'ยกเลิก');

commit;

notify pgrst, 'reload schema';
