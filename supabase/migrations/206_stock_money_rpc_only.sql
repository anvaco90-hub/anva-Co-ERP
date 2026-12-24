-- 206: stock quantities, PO money and payment records change only through database functions (audit H9).
-- RLS lets a user with the module right write these tables straight through the API, which skips stock lots,
-- journals and status rules. Same technique as 186/202: only direct writes (current_user = authenticated/anon)
-- are refused; SECURITY DEFINER functions and the service role are not affected.
-- Direct writes the pages still make stay allowed:
--   inventory_items: edit master data; create an item with no stock and no cost.
--   purchase_orders: attach the quotation file (quotation_url).
-- A new SECURITY INVOKER function that writes one of these tables will be refused: make it SECURITY DEFINER.
-- Re-running is safe. Run AFTER 200 AND AFTER the new frontend is deployed: the old item page inserts
-- opening stock and stock_lots directly, and this migration refuses that.
-- Rollback: drop function public.rpc_only_writes() cascade;

begin;

create or replace function public.rpc_only_writes()
returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;

  if tg_table_name = 'inventory_items' then
    if tg_op = 'INSERT' and coalesce(new.qty_on_hand, 0) = 0 and coalesce(new.avg_unit_cost, 0) = 0 then return new; end if;
    if tg_op = 'UPDATE' and new.qty_on_hand is not distinct from old.qty_on_hand then return new; end if;
  elsif tg_table_name = 'purchase_orders' then
    if tg_op = 'UPDATE' and (to_jsonb(new) - array['quotation_url', 'updated_at', 'updated_by'])
                          = (to_jsonb(old) - array['quotation_url', 'updated_at', 'updated_by']) then return new; end if;
  end if;

  raise exception 'แก้ไขข้อมูล % โดยตรงไม่ได้ ต้องทำผ่านหน้าจอของระบบ', tg_table_name using errcode = '42501';
end $$;

do $do$
declare
  t text;
begin
  foreach t in array array['inventory_items', 'stock_lots', 'stock_adjustments', 'purchase_orders', 'payment_transactions', 'credit_notes'] loop
    if to_regclass('public.' || t) is null then raise exception 'ไม่พบตาราง %', t; end if;
  end loop;
end $do$;

drop trigger if exists trg_rpc_only_writes on public.inventory_items;
create trigger trg_rpc_only_writes before insert or update or delete on public.inventory_items
  for each row execute function public.rpc_only_writes();
drop trigger if exists trg_rpc_only_writes on public.stock_lots;
create trigger trg_rpc_only_writes before insert or update or delete on public.stock_lots
  for each row execute function public.rpc_only_writes();
drop trigger if exists trg_rpc_only_writes on public.stock_adjustments;
create trigger trg_rpc_only_writes before insert or update or delete on public.stock_adjustments
  for each row execute function public.rpc_only_writes();
drop trigger if exists trg_rpc_only_writes on public.purchase_orders;
create trigger trg_rpc_only_writes before insert or update or delete on public.purchase_orders
  for each row execute function public.rpc_only_writes();
drop trigger if exists trg_rpc_only_writes on public.payment_transactions;
create trigger trg_rpc_only_writes before insert or update or delete on public.payment_transactions
  for each row execute function public.rpc_only_writes();
drop trigger if exists trg_rpc_only_writes on public.credit_notes;
create trigger trg_rpc_only_writes before insert or update or delete on public.credit_notes
  for each row execute function public.rpc_only_writes();

commit;

notify pgrst, 'reload schema';
