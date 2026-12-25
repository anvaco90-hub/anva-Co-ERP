-- 225: every item knows its last purchase price, and a return to the store is booked at that price.
-- Why: forms suggested avg_unit_cost, which since 222 is the average of the lots that are left, not what was paid last. A
-- return was booked at the cost sent by the page, without a check.
-- What: inventory_items.last_unit_cost = unit cost (before VAT) of the newest receipt with a price: received date, then
-- entry time. null = never bought. A trigger on stock_lots keeps it, so cancelling a purchase brings back the price before it.
-- adjust_stock ignores the cost it is sent: an increase uses last_unit_cost, or the average when the item was never bought.
-- Issues, decreases and the stock value still go by lot (222). Posted returns are not changed.
-- Known effect: goods issued at 150 and returned after a purchase at 170 lower the project cost by 170 each (user decision).
-- adjust_stock is patched in place, marker last-price-225. Re-running is safe.
-- Needs 222. Run it before the frontend that reads last_unit_cost; the frontend before it keeps working.
-- Running 222 again after this file removes the guard on last_unit_cost: run this file again as well.
-- Rollback: put the anchor below back in adjust_stock, drop trigger trg_stock_lot_z_last_cost and function _item_last_cost(),
--   restore _stock_value_guard() of 222, then drop the column (only with the frontend before it).
begin;

alter table public.inventory_items add column if not exists last_unit_cost numeric(15,2);

create or replace function public._item_last_cost()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_item uuid := case when tg_op = 'DELETE' then old.item_id else new.item_id end;
begin
  -- lock first, read in the next statement: two receipts at the same time must not write the older price
  perform 1 from inventory_items where id = v_item for update;
  update inventory_items i
     set last_unit_cost = s.cost
    from (select (select l.unit_cost from stock_lots l
                   where l.item_id = v_item and l.lot_type = 'receipt' and l.unit_cost > 0
                   order by l.received_date desc, l.created_at desc, l.id desc limit 1) as cost) s
   where i.id = v_item and i.last_unit_cost is distinct from s.cost;
  return null;
end $$;
revoke all on function public._item_last_cost() from public, anon, authenticated;

drop trigger if exists trg_stock_lot_z_last_cost on public.stock_lots;
create trigger trg_stock_lot_z_last_cost
  after insert or delete or update of unit_cost, received_date, lot_type on public.stock_lots
  for each row execute function public._item_last_cost();

-- items bought before this file
update public.inventory_items i
   set last_unit_cost = s.unit_cost
  from (select distinct on (item_id) item_id, unit_cost from public.stock_lots
         where lot_type = 'receipt' and unit_cost > 0
         order by item_id, received_date desc, created_at desc, id desc) s
 where s.item_id = i.id and i.last_unit_cost is distinct from s.unit_cost;

-- 222 with one more column: a user may edit an item, but not its value or its last price
create or replace function public._stock_value_guard()
returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    if coalesce(new.stock_value, 0) <> (case when tg_op = 'INSERT' then 0 else old.stock_value end) then
      raise exception 'แก้มูลค่าสต็อกโดยตรงไม่ได้ ต้องทำผ่านหน้าจอของระบบ' using errcode = '42501';
    end if;
    if new.last_unit_cost is distinct from (case when tg_op = 'INSERT' then null else old.last_unit_cost end) then
      raise exception 'แก้ราคาซื้อล่าสุดโดยตรงไม่ได้ ราคานี้มาจากการรับของ' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

do $do$
declare
  v_fn regprocedure := 'public.adjust_stock(uuid, uuid, numeric, numeric, text)'::regprocedure;
  v_anchor text := 'when coalesce(p_unit_cost, 0) > 0 then round(p_unit_cost, 2)';
  v_last text := '(select i.last_unit_cost from public.inventory_items i where i.id = p_item_id)';
  def text := pg_get_functiondef(v_fn);
  cnt int;
begin
  if position('last-price-225' in def) > 0 then
    raise notice 'already patched (225), skipped';
    return;
  end if;
  cnt := (length(def) - length(replace(def, v_anchor, ''))) / length(v_anchor);
  if cnt <> 1 then
    raise exception '%: anchor found % times, expected 1, nothing was changed', v_fn, cnt;
  end if;
  execute replace(def, v_anchor, '/* last-price-225 */ when ' || v_last || ' is not null then ' || v_last);
end $do$;

notify pgrst, 'reload schema';

commit;
