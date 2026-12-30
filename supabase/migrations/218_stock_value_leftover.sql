-- 218: an item whose stock reaches zero leaves nothing in account 1140-01.
-- Bug: stock leaves at quantity x average cost, and the average is rounded to 2 decimals. The rounding stayed in 1140-01
-- after the last piece was gone, and it grows with the quantity: 10,000 pieces at 0.26 VAT included are booked in at
-- 2,429.91 and issued at 0.24 = 2,400.00, so 29.91 stayed for ever.
-- Fix: stock_value_moves keeps what each movement put into or took out of 1140-01, per item (journal lines are not per
-- item). The movement that empties the item takes the whole balance; any other one never takes more than the balance.
-- Unit costs on the documents do not change, so a report built from quantity x unit cost can differ from the journal by
-- that leftover on the last issue.
-- An item starts being tracked at its first movement after this file, from quantity x average cost at that moment.
-- Not done: leftovers that are already in 1140-01 stay; journals already posted are not touched.
-- Six live functions are patched in place, marker stock-value-218. Needs 177, 178 and 204. Re-running is safe.
-- Rollback: in the six functions replace each marked statement by the text in its "anchor" below, then
--   drop trigger trg_stock_value_opening on public.inventory_items; drop table public.stock_value_moves;
--   drop the five functions _stock_value_*.
begin;

create table if not exists public.stock_value_moves (
  id bigint generated always as identity primary key,
  item_id uuid not null references public.inventory_items(id) on delete cascade,
  ref_id uuid, -- issue line, goods receipt line, stock adjustment or lot; null = opening value
  amount numeric(15,2) not null,
  created_at timestamptz not null default now()
);
create index if not exists stock_value_moves_item_idx on public.stock_value_moves (item_id);
create index if not exists stock_value_moves_ref_idx on public.stock_value_moves (ref_id);
-- internal: no policy and no grant, only the security definer functions below use it
alter table public.stock_value_moves enable row level security;
revoke all on public.stock_value_moves from public, anon, authenticated;

-- first quantity change of an item: record its value from before the change
create or replace function public._stock_value_opening()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from stock_value_moves where item_id = old.id) then
    insert into stock_value_moves (item_id, amount)
    values (old.id, round(coalesce(old.qty_on_hand, 0) * coalesce(old.avg_unit_cost, 0), 2));
  end if;
  return new;
end $$;

drop trigger if exists trg_stock_value_opening on public.inventory_items;
create trigger trg_stock_value_opening after update of qty_on_hand on public.inventory_items
  for each row when (old.qty_on_hand is distinct from new.qty_on_hand)
  execute function public._stock_value_opening();

-- The callers below have already changed qty_on_hand and hold the lock on the item row.
-- An item with no row is not tracked yet: its opening value will include this amount.
create or replace function public._stock_value_in(p_item_id uuid, p_ref_id uuid, p_amount numeric)
returns numeric
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from stock_value_moves where item_id = p_item_id) then
    insert into stock_value_moves (item_id, ref_id, amount) values (p_item_id, p_ref_id, round(p_amount, 2));
  end if;
  return round(p_amount, 2);
end $$;

-- returns the amount to credit to 1140-01
create or replace function public._stock_value_out(p_item_id uuid, p_ref_id uuid, p_amount numeric)
returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v_balance numeric(15,2);
  v_qty numeric;
  v_out numeric(15,2);
begin
  select sum(amount) into v_balance from stock_value_moves where item_id = p_item_id;
  if v_balance is null then return round(p_amount, 2); end if;
  select coalesce(qty_on_hand, 0) into v_qty from inventory_items where id = p_item_id;
  v_out := greatest(0, case when v_qty <= 0 then v_balance else least(round(p_amount, 2), v_balance) end);
  insert into stock_value_moves (item_id, ref_id, amount) values (p_item_id, p_ref_id, -v_out);
  return v_out;
end $$;

-- takes back what p_ref_id moved; p_fallback is the signed amount for a document from before this file
create or replace function public._stock_value_undo(p_item_id uuid, p_ref_id uuid, p_fallback numeric)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_moved numeric;
begin
  select sum(amount) into v_moved from stock_value_moves where item_id = p_item_id and ref_id = p_ref_id;
  perform _stock_value_in(p_item_id, p_ref_id, coalesce(-v_moved, p_fallback));
end $$;

-- splits the amount booked to 1140-01 for a goods receipt over its lines; the rounding goes to the largest line
create or replace function public._stock_value_receipt(p_grn_id uuid, p_amount numeric)
returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from stock_value_moves where ref_id in (select id from goods_receipt_items where grn_id = p_grn_id);
  perform _stock_value_in(s.item_id, s.id, s.share + case when s.n = 1 then p_amount - s.shares else 0 end)
  from (
    select x.*, sum(x.share) over () as shares
    from (
      select gri.id, sl.item_id,
             round(p_amount * gri.qty_received * gri.unit_cost / sum(gri.qty_received * gri.unit_cost) over (), 2) as share,
             row_number() over (order by gri.qty_received * gri.unit_cost desc, gri.id) as n
      from goods_receipt_items gri
      join stock_lots sl on sl.grn_item_id = gri.id
      where gri.grn_id = p_grn_id and gri.qty_received * gri.unit_cost > 0
    ) x
  ) s
  -- an old receipt that is posted late: its goods are already in the opening value
  where not exists (
    select 1 from stock_lots sl join stock_value_moves m on m.item_id = sl.item_id
     where sl.grn_item_id = s.id and m.ref_id is null and m.created_at > sl.created_at);
end $$;

revoke all on function public._stock_value_opening() from public, anon, authenticated;
revoke all on function public._stock_value_in(uuid, uuid, numeric) from public, anon, authenticated;
revoke all on function public._stock_value_out(uuid, uuid, numeric) from public, anon, authenticated;
revoke all on function public._stock_value_undo(uuid, uuid, numeric) from public, anon, authenticated;
revoke all on function public._stock_value_receipt(uuid, numeric) from public, anon, authenticated;

do $do$
declare
  r record;
  def text;
  cnt int;
begin
  for r in select * from (values
    ('public._finalize_stock_issue_posting(uuid)',
     'v_total := v_total + round(v_line.quantity * v_avg_cost, 2);',
     'v_total := v_total + public._stock_value_out(v_line.item_id, v_line.id, v_line.quantity * v_avg_cost);'),
    ('public.adjust_stock(uuid, uuid, numeric, numeric, text)',
     'v_val := round(v_abs_qty * v_eff_cost, 2);',
     'v_val := case when v_diff > 0 then public._stock_value_in(p_item_id, v_adj_id, v_abs_qty * v_eff_cost) when v_diff < 0 then public._stock_value_out(p_item_id, v_adj_id, v_abs_qty * v_eff_cost) else 0 end;'),
    ('public.receive_stock_direct(uuid, numeric, numeric, date, uuid, text, text)',
     'returning id into v_lot_id;',
     'returning id into v_lot_id; perform public._stock_value_in(p_item_id, v_lot_id, v_val);'),
    ('public.post_goods_receipt_accounting_and_ap(uuid)',
     '/* advance-clear-101 */',
     'perform public._stock_value_receipt(p_grn_id, v_subtotal); /* advance-clear-101 */'),
    ('public.cancel_stock_issue(uuid, text)',
     'v_rest := v_line.quantity;',
     'perform public._stock_value_undo(v_line.item_id, v_line.id, v_line.quantity * v_c); v_rest := v_line.quantity;'),
    ('public.cancel_purchase_order(uuid, text)',
     'delete from stock_lots where id = v_lot.id;',
     'perform public._stock_value_undo(v_lot.item_id, (select grn_item_id from stock_lots where id = v_lot.id), -v_lot.q * v_lot.c); delete from stock_lots where id = v_lot.id;')
  ) as t(fn, anchor, patched)
  loop
    def := pg_get_functiondef(r.fn::regprocedure);
    if position('stock-value-218' in def) > 0 then
      raise notice '% already patched (218), skipped', r.fn;
      continue;
    end if;
    cnt := (length(def) - length(replace(def, r.anchor, ''))) / length(r.anchor);
    if cnt <> 1 then
      raise exception '%: anchor found % times, expected 1, nothing was changed', r.fn, cnt;
    end if;
    execute replace(def, r.anchor, '/* stock-value-218 */ ' || r.patched);
  end loop;
end $do$;

commit;

notify pgrst, 'reload schema';
