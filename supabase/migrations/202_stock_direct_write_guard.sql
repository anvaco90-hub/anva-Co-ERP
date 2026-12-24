-- 202: close direct writes to stock quantities. 080 left inventory_items, stock_lots and stock_adjustments writable by
-- every department because the web app moved stock itself. Every movement is a SECURITY DEFINER RPC now (177, 178, 179,
-- 162, confirm_stock_issue ...), so a direct write could only skip the approval and the journal. Same idea as 185.
-- What the web app still writes directly, and stays allowed:
--   ItemsMaster: new item with an opening quantity and its opening lot (stock_master = store, admin)
--   ReceiptsList quick create: new item with quantity 0 and cost 0 (every department, as before)
--   ItemsMaster / StockList edit: name, unit, category, reorder point, image; average cost for stock_master only
-- RPCs run as the function owner, so neither the trigger nor the policies apply to them.
-- Rollback: drop trigger trg_inventory_items_direct_write on public.inventory_items; drop policy stock_lots_202_opening on
--   public.stock_lots; recreate stock_lots_080_write and stock_adjustments_080_write for all with can_write('shared').
-- Re-running is safe.
begin;

create or replace function public.inventory_items_direct_write()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user <> 'authenticated' then return new; end if;
  if tg_op = 'UPDATE' and new.qty_on_hand is distinct from old.qty_on_hand then
    raise exception 'แก้จำนวนคงเหลือตรงไม่ได้ ใช้หน้ารับของ เบิกของ หรือปรับสต็อกเท่านั้น' using errcode = '42501';
  end if;
  if not public.can_write('stock_master')
     and ((tg_op = 'INSERT' and (coalesce(new.qty_on_hand, 0) <> 0 or coalesce(new.avg_unit_cost, 0) <> 0))
       or (tg_op = 'UPDATE' and new.avg_unit_cost is distinct from old.avg_unit_cost)) then
    raise exception 'เฉพาะฝ่ายสโตร์หรือผู้ดูแลระบบตั้งยอดเริ่มต้นและแก้ต้นทุนเฉลี่ยได้' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.inventory_items_direct_write() from public, anon;

drop trigger if exists trg_inventory_items_direct_write on public.inventory_items;
create trigger trg_inventory_items_direct_write before insert or update on public.inventory_items
  for each row execute function public.inventory_items_direct_write();

-- lots: insert only (the opening lot), by stock_master. adjustments: RPC only. Read policies are unchanged.
drop policy if exists stock_lots_080_write on public.stock_lots;
drop policy if exists stock_lots_202_opening on public.stock_lots;
create policy stock_lots_202_opening on public.stock_lots for insert to authenticated
  with check ((select public.can_write('stock_master')));
drop policy if exists stock_adjustments_080_write on public.stock_adjustments;

commit;

notify pgrst, 'reload schema';
