-- 222: stock is valued by lot, first in first out, in account 1140-01 as well. The moving average is no longer used.
-- Why: the year-end stock value must be the cost of the goods that are left. Until now an issue was booked at the average
-- cost although the quantity was already cut from the oldest lots.
-- What: every lot carries its booked value (stock_lots.value_remaining). Two triggers on stock_lots keep that value, an
-- append-only ledger (stock_lot_moves) and the item totals (inventory_items.stock_value; avg_unit_cost is now the average of
-- the lots that are left). The stock functions take their journal amounts from the lots.
-- This replaces the item-level values of 218 (table stock_value_moves), which are removed at the end.
-- Existing lots start at quantity x unit cost, dated on the day this file runs: there is no balance by date before that day.
-- Posted journals are not changed, so 1140-01 can differ from the lots by the amount that existed before this file.
-- Six live functions are patched in place, marker lot-cost-222. Re-running is safe.
-- Needs 175, 176, 204 and 218. Run it before the frontend that reads inventory_items.stock_value.
-- Before running: save this database's function bodies with supabase/tests/export_stock_functions.sql (they differ per
--   database), and check that "items where stock <> sum of lots" in supabase/tests/migration_status.sql is 0. From now on an
--   issue is refused when the lots hold less than the quantity.
-- Rollback, in this order, in one transaction:
--   1. drop trigger trg_stock_lot_value and trg_stock_lot_ledger on public.stock_lots, trg_stock_value_guard on public.inventory_items
--   2. alter table public.stock_lots alter column value_remaining drop not null
--   3. drop function public.consume_stock_lots_fifo(uuid, numeric), public.consume_stock_lots_fifo_recorded(uuid, numeric, uuid, uuid)
--   4. create the saved bodies of these two and of the six patched functions; revoke the two from public, anon, authenticated
--   5. run 218 again: it creates its table, trigger and helpers. The old rows of stock_value_moves are gone for good, so items
--      are tracked again from their next movement.
begin;

alter table public.stock_lots add column if not exists value_remaining numeric(15,2);
alter table public.inventory_items add column if not exists stock_value numeric(15,2) not null default 0;
alter table public.stock_issue_lot_usage add column if not exists value numeric(15,2);

-- no foreign keys: cancelling a purchase deletes its lots, and the history must stay
create table if not exists public.stock_lot_moves (
  id bigint generated always as identity primary key,
  lot_id uuid not null,
  item_id uuid not null,
  qty numeric(12,2) not null,
  amount numeric(15,2) not null,
  move_date date not null,
  received_date date not null,
  lot_type text,
  unit_cost numeric(15,2) not null,
  is_opening boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists stock_lot_moves_item_idx on public.stock_lot_moves (item_id, move_date);
create index if not exists stock_lot_moves_lot_idx on public.stock_lot_moves (lot_id);
alter table public.stock_lot_moves enable row level security;
drop policy if exists stock_lot_moves_read on public.stock_lot_moves;
create policy stock_lot_moves_read on public.stock_lot_moves for select to authenticated
  using ((select public.get_my_role()) is not null);
revoke all on public.stock_lot_moves from public, anon, authenticated;
grant select on public.stock_lot_moves to authenticated;

-- first run only, before the triggers exist, so nothing is counted twice
do $do$
begin
  if exists (select 1 from pg_trigger where tgname = 'trg_stock_lot_ledger' and tgrelid = 'public.stock_lots'::regclass) then
    raise notice 'opening values already recorded (222), skipped';
    return;
  end if;

  update public.stock_lots set value_remaining = round(qty_remaining * unit_cost, 2);
  insert into public.stock_lot_moves (lot_id, item_id, qty, amount, move_date, received_date, lot_type, unit_cost, is_opening)
    select id, item_id, qty_remaining, value_remaining, current_date, received_date, lot_type, unit_cost, true
    from public.stock_lots where qty_remaining > 0;
  update public.inventory_items i
     set stock_value = s.value, avg_unit_cost = round(s.value / s.qty, 2)
    from (select item_id, sum(qty_remaining) as qty, sum(value_remaining) as value
          from public.stock_lots where qty_remaining > 0 group by item_id) s
   where s.item_id = i.id;

  -- issues that are already approved: what their journal credited, so that cancelling one gives exactly that back.
  -- A line that found too few lots keeps only its share: the cancellation books the rest into a lot of its own.
  update public.stock_issue_lot_usage u
     set value = s.share + case when s.n = 1 and s.used = s.quantity then s.amount - s.shares else 0 end
    from (
      select x.*, sum(x.share) over (partition by x.issue_item_id) as shares
      from (
        select lu.id, lu.issue_item_id, l.quantity, a.amount,
               round(a.amount * lu.qty / l.quantity, 2) as share,
               sum(lu.qty) over (partition by lu.issue_item_id) as used,
               row_number() over (partition by lu.issue_item_id order by lu.qty desc, lu.id) as n
        from public.stock_issue_lot_usage lu
        join public.stock_issue_items l on l.id = lu.issue_item_id
        join public.stock_issues i on i.id = l.issue_id
        cross join lateral (
          select coalesce(-(select sum(m.amount) from public.stock_value_moves m where m.ref_id = l.id),
                          round(l.quantity * l.unit_cost, 2)) as amount) a
        where i.approval_status <> 'ยกเลิก'
      ) x
    ) s
   where s.id = u.id;
end $do$;

-- the value of a lot follows its quantity; the last piece takes everything that is left
create or replace function public._stock_lot_value()
returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.value_remaining := coalesce(new.value_remaining, round(new.qty_remaining * new.unit_cost, 2));
  elsif new.value_remaining is distinct from old.value_remaining then
    null; -- the caller sets the value: a posted receipt or a cancelled issue
  elsif new.qty_remaining = 0 then
    new.value_remaining := 0;
  elsif new.qty_remaining < old.qty_remaining then
    new.value_remaining := old.value_remaining
      - least(round((old.qty_remaining - new.qty_remaining) * new.unit_cost, 2), old.value_remaining);
  end if;
  return new;
end $$;

create or replace function public._stock_lot_ledger()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_lot stock_lots%rowtype;
  v_qty numeric := coalesce(new.qty_remaining, 0) - coalesce(old.qty_remaining, 0);
  v_amount numeric := coalesce(new.value_remaining, 0) - coalesce(old.value_remaining, 0);
  v_sum_qty numeric;
  v_sum_value numeric;
begin
  if v_qty = 0 and v_amount = 0 then return null; end if;
  if tg_op = 'DELETE' then v_lot := old; else v_lot := new; end if;

  -- same dates as the journals: a receipt on its received date, everything else today
  insert into stock_lot_moves (lot_id, item_id, qty, amount, move_date, received_date, lot_type, unit_cost)
  values (v_lot.id, v_lot.item_id, v_qty, v_amount,
          case when tg_op = 'INSERT' or (tg_op = 'UPDATE' and v_qty = 0) then v_lot.received_date else current_date end,
          v_lot.received_date, v_lot.lot_type, v_lot.unit_cost);

  -- lock first, add up in the next statement: otherwise a second receipt at the same time writes an old total
  perform 1 from inventory_items where id = v_lot.item_id for update;
  select coalesce(sum(qty_remaining), 0), coalesce(sum(value_remaining), 0) into v_sum_qty, v_sum_value
    from stock_lots where item_id = v_lot.item_id;
  update inventory_items
     set stock_value = v_sum_value,
         avg_unit_cost = case when v_sum_qty > 0 then round(v_sum_value / v_sum_qty, 2) else avg_unit_cost end
   where id = v_lot.item_id;
  return null;
end $$;

drop trigger if exists trg_stock_lot_value on public.stock_lots;
create trigger trg_stock_lot_value before insert or update on public.stock_lots
  for each row execute function public._stock_lot_value();
drop trigger if exists trg_stock_lot_ledger on public.stock_lots;
create trigger trg_stock_lot_ledger after insert or update or delete on public.stock_lots
  for each row execute function public._stock_lot_ledger();
alter table public.stock_lots alter column value_remaining set not null;

-- a user may edit an item, but not its value
create or replace function public._stock_value_guard()
returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon')
     and coalesce(new.stock_value, 0) <> (case when tg_op = 'INSERT' then 0 else old.stock_value end) then
    raise exception 'แก้มูลค่าสต็อกโดยตรงไม่ได้ ต้องทำผ่านหน้าจอของระบบ' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists trg_stock_value_guard on public.inventory_items;
create trigger trg_stock_value_guard before insert or update on public.inventory_items
  for each row execute function public._stock_value_guard();

-- both now return the value taken, and refuse when the lots hold less than the quantity
drop function if exists public.consume_stock_lots_fifo(uuid, numeric);
drop function if exists public.consume_stock_lots_fifo_recorded(uuid, numeric, uuid, uuid);

create function public.consume_stock_lots_fifo_recorded(p_item_id uuid, p_qty numeric, p_issue_id uuid, p_issue_item_id uuid)
returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v_rem numeric := round(greatest(0, coalesce(p_qty, 0)), 2);
  v_total numeric := 0;
  v_lot record;
  v_take numeric;
  v_left numeric;
begin
  for v_lot in
    select id, qty_remaining, value_remaining, unit_cost, lot_type, source_project_id
    from stock_lots
    where item_id = p_item_id and qty_remaining > 0
    order by received_date, created_at, id
    for update
  loop
    exit when v_rem <= 0;
    v_take := least(v_rem, v_lot.qty_remaining);
    update stock_lots set qty_remaining = v_lot.qty_remaining - v_take where id = v_lot.id returning value_remaining into v_left;
    if p_issue_id is not null then
      insert into stock_issue_lot_usage (issue_id, issue_item_id, lot_id, item_id, lot_type, source_project_id, qty, lot_unit_cost, value)
      values (p_issue_id, p_issue_item_id, v_lot.id, p_item_id, v_lot.lot_type, v_lot.source_project_id,
              v_take, v_lot.unit_cost, v_lot.value_remaining - v_left);
    end if;
    v_total := v_total + v_lot.value_remaining - v_left;
    v_rem := v_rem - v_take;
  end loop;
  if v_rem > 0 then
    raise exception 'จำนวนในล็อตของวัสดุไม่พอ (ขาด %) ต้องตรวจสอบสต็อกก่อน', v_rem;
  end if;
  return v_total;
end $$;

create function public.consume_stock_lots_fifo(p_item_id uuid, p_qty numeric)
returns numeric
language sql security definer set search_path = public as $$
  select public.consume_stock_lots_fifo_recorded(p_item_id, p_qty, null, null);
$$;

-- splits the amount booked to 1140-01 for a goods receipt over its lots; the rounding goes to the largest line.
-- A lot that was already issued from keeps its value.
create or replace function public._stock_value_receipt(p_grn_id uuid, p_amount numeric)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update stock_lots sl
     set value_remaining = s.share + case when s.n = 1 then p_amount - s.shares else 0 end
    from (
      select x.*, sum(x.share) over () as shares
      from (
        select l.id as lot_id,
               round(p_amount * gri.qty_received * gri.unit_cost / sum(gri.qty_received * gri.unit_cost) over (), 2) as share,
               row_number() over (order by gri.qty_received * gri.unit_cost desc, gri.id) as n
        from goods_receipt_items gri
        join stock_lots l on l.grn_item_id = gri.id
        where gri.grn_id = p_grn_id and gri.qty_received * gri.unit_cost > 0
      ) x
    ) s
   where sl.id = s.lot_id and sl.qty_remaining = sl.qty_received;
end $$;

revoke all on function public._stock_lot_value() from public, anon, authenticated;
revoke all on function public._stock_lot_ledger() from public, anon, authenticated;
revoke all on function public.consume_stock_lots_fifo(uuid, numeric) from public, anon, authenticated;
revoke all on function public.consume_stock_lots_fifo_recorded(uuid, numeric, uuid, uuid) from public, anon, authenticated;
revoke all on function public._stock_value_receipt(uuid, numeric) from public, anon, authenticated;

-- Patches. The marker is checked once per function, then all anchors of that function are applied together.
-- Line endings are normalised on both sides: some live bodies, and this file when pasted on Windows, use CRLF.
do $do$
declare
  r record;
  p record;
  def text;
  cnt int;
begin
  create temp table _patch_222 (n serial, fn text, anchor text, patched text) on commit drop;
  insert into _patch_222 (fn, anchor, patched) values
    ('public._finalize_stock_issue_posting(uuid)',
     'v_total numeric(15,2) := 0;',
     'v_total numeric(15,2) := 0; /* lot-cost-222 */ v_line_value numeric(15,2);'),
    ('public._finalize_stock_issue_posting(uuid)',
     'PERFORM public.consume_stock_lots_fifo_recorded(v_line.item_id, v_line.quantity, p_issue_id, v_line.id);',
     'v_line_value := null; v_line_value := public.consume_stock_lots_fifo_recorded(v_line.item_id, v_line.quantity, p_issue_id, v_line.id);'),
    ('public._finalize_stock_issue_posting(uuid)',
     'SET unit_cost = coalesce(nullif(v_avg_cost, 0), nullif(unit_cost, 0), 0)',
     'SET unit_cost = round(v_line_value / v_line.quantity, 2)'),
    ('public._finalize_stock_issue_posting(uuid)',
     'public._stock_value_out(v_line.item_id, v_line.id, v_line.quantity * v_avg_cost)',
     'v_line_value'),
    ('public.adjust_stock(uuid, uuid, numeric, numeric, text)',
     'perform public.consume_stock_lots_fifo(p_item_id, v_abs_qty);',
     '/* lot-cost-222 */ v_val := public.consume_stock_lots_fifo(p_item_id, v_abs_qty); v_eff_cost := round(v_val / v_abs_qty, 2); update public.stock_adjustments set unit_cost = v_eff_cost where id = v_adj_id;'),
    ('public.adjust_stock(uuid, uuid, numeric, numeric, text)',
     'v_val := case when v_diff > 0 then public._stock_value_in(p_item_id, v_adj_id, v_abs_qty * v_eff_cost) when v_diff < 0 then public._stock_value_out(p_item_id, v_adj_id, v_abs_qty * v_eff_cost) else 0 end;',
     'v_val := case when v_diff > 0 then round(v_abs_qty * v_eff_cost, 2) else v_val end;'),
    ('public.receive_stock_direct(uuid, numeric, numeric, date, uuid, text, text)',
     'perform public._stock_value_in(p_item_id, v_lot_id, v_val);',
     '/* lot-cost-222 */'),
    ('public.cancel_stock_issue(uuid, text)',
     'perform public._stock_value_undo(v_line.item_id, v_line.id, v_line.quantity * v_c);',
     '/* lot-cost-222 */'),
    ('public.cancel_stock_issue(uuid, text)',
     'set qty_remaining = round(coalesce(qty_remaining, 0) + v_u.qty, 2)',
     'set qty_remaining = round(coalesce(qty_remaining, 0) + v_u.qty, 2), value_remaining = value_remaining + coalesce(v_u.value, round(v_u.qty * v_u.lot_unit_cost, 2))'),
    ('public.cancel_stock_issue(uuid, text)',
     $a$      if v_n = 0 then
        insert into stock_lots (
          item_id, source_project_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_at
        ) values (
          v_line.item_id, v_u.source_project_id, v_u.lot_type, current_date, v_u.qty, v_u.qty, v_u.lot_unit_cost, now()$a$,
     $a$      if v_n = 0 then
        insert into stock_lots (
          item_id, source_project_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_at, value_remaining
        ) values (
          v_line.item_id, v_u.source_project_id, v_u.lot_type, current_date, v_u.qty, v_u.qty, v_u.lot_unit_cost, now(), v_u.value$a$),
    ('public.cancel_purchase_order(uuid, text)',
     'perform public._stock_value_undo(v_lot.item_id, (select grn_item_id from stock_lots where id = v_lot.id), -v_lot.q * v_lot.c);',
     '/* lot-cost-222 */'),
    -- it runs after the lot insert and would overwrite the average of the lots
    ('public.confirm_goods_receipt(uuid, jsonb)',
     $a$      avg_unit_cost = case
        when (v_cur_qty + v_qty) > 0 then round(((v_cur_qty * v_cur_cost) + (v_qty * v_cost)) / (v_cur_qty + v_qty), 2)
        else v_cost
      end,$a$,
     '      /* lot-cost-222 */');

  for r in select fn from _patch_222 group by fn order by min(n) loop
    def := replace(pg_get_functiondef(r.fn::regprocedure), chr(13), '');
    if position('lot-cost-222' in def) > 0 then
      raise notice '% already patched (222), skipped', r.fn;
      continue;
    end if;
    for p in select replace(anchor, chr(13), '') as anchor, replace(patched, chr(13), '') as patched
             from _patch_222 where fn = r.fn order by n loop
      cnt := (length(def) - length(replace(def, p.anchor, ''))) / length(p.anchor);
      if cnt <> 1 then
        raise exception '%: anchor found % times, expected 1, nothing was changed: %', r.fn, cnt, left(p.anchor, 80);
      end if;
      def := replace(def, p.anchor, p.patched);
    end loop;
    execute def;
  end loop;
end $do$;

-- the values of 218 are replaced: remove them, unless something still uses them
do $do$
declare
  v_used text;
begin
  select string_agg(p.oid::regprocedure::text, ', ') into v_used
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname not in ('_stock_value_opening', '_stock_value_in', '_stock_value_out', '_stock_value_undo')
     and p.prosrc ~ '_stock_value_(opening|in|out|undo)\M|stock_value_moves';
  if v_used is not null then
    raise exception 'still using the values of 218, nothing was changed: %', v_used;
  end if;
end $do$;
drop trigger if exists trg_stock_value_opening on public.inventory_items;
drop function if exists public._stock_value_opening();
drop function if exists public._stock_value_undo(uuid, uuid, numeric);
drop function if exists public._stock_value_in(uuid, uuid, numeric);
drop function if exists public._stock_value_out(uuid, uuid, numeric);
drop table if exists public.stock_value_moves;

commit;

notify pgrst, 'reload schema';
