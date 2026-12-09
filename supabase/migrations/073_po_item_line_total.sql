-- 073: keep purchase_order_items.total_amount = round(quantity * unit_price, 2).
-- Why: update_purchase_order (005/006) changes quantity / unit_price but never total_amount, so after a PO edit
-- the line total shown on the PO detail is stale (qty 3 x 100 showed 200.00 while the PO summary said 300.00).
-- A trigger fixes every writer at once (the RPC, the client fallback insert, create_purchase_order).
-- Idempotent: safe to run twice. Existing rows are backfilled; PO headers are NOT touched.
-- Not done: purchase_orders.total_amount / grand_total / net_amount are still written by the client form.
begin;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'purchase_order_items' and column_name = 'total_amount'
  ) then
    raise exception '073: purchase_order_items.total_amount does not exist, nothing to keep in sync';
  end if;
end $$;

create or replace function public.po_item_line_total()
returns trigger language plpgsql set search_path = public as $$
begin
  new.total_amount := round(coalesce(new.quantity, 0) * coalesce(new.unit_price, 0), 2);
  return new;
end $$;

drop trigger if exists trg_po_item_line_total on public.purchase_order_items;
create trigger trg_po_item_line_total
  before insert or update of quantity, unit_price on public.purchase_order_items
  for each row execute function public.po_item_line_total();

-- backfill rows whose stored line total disagrees with quantity x unit_price
update public.purchase_order_items
set total_amount = round(coalesce(quantity, 0) * coalesce(unit_price, 0), 2)
where total_amount is distinct from round(coalesce(quantity, 0) * coalesce(unit_price, 0), 2);

commit;

notify pgrst, 'reload schema';
