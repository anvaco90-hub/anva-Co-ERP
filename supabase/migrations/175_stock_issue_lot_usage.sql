-- 175: record which stock lots each approved issue line consumed (audit P10, owner chose lot tracking 2026-12-22).
-- Bug: project cost counts a project PO at full cost and skips the project's store issues of any item that PO
-- bought (projectFinancials.js / jobCostSheet.js / monthlyJobCostUtils.js). The skip is by item, not quantity
-- or lot, so:
--   * under-count: project A buys 10 of X on its PO, issues 15 of X; the 5 from central stock are never costed.
--   * double count: project B issues X that A's PO bought; B costs it and A still carries the full PO.
-- consume_stock_lots_fifo cuts lots FIFO but records nothing, so which project's lot was used is lost.
--
-- 1. public.stock_issue_lot_usage: one row per (issue line, lot) cut, with a snapshot of the lot's type,
--    source project and unit cost. Written only by the function below (SECURITY DEFINER); app roles read only.
--    RLS read: any signed-in user with a role (same rule as the store / journal read policies, migration 080).
-- 2. public.consume_stock_lots_fifo_recorded(item, qty, issue, issue line): the same FIFO cut as
--    consume_stock_lots_fifo (same order: received_date, created_at, id; same rounding) plus the usage rows.
--    If the lots cover less than the quantity (legacy stock without lots), the uncovered part is not recorded;
--    the app values that part with the old rule.
-- 3. _finalize_stock_issue_posting: patched in place (pg_get_functiondef + anchor, marker lot-usage-175) to call
--    the recorded variant. Everything else in the function (174 costing, JV) is unchanged.
--    consume_stock_lots_fifo stays for adjust_stock (stock decreases are not project issues).
--
-- Not done: no backfill (issues before 175 have no usage rows: the app keeps the old rule for them);
-- cancel_stock_issue (162) is unchanged: a cancelled issue is not posted, so its usage rows are ignored.
-- shortcut: consume_stock_lots_fifo is still granted to anon/authenticated (dev_schema L9569-9570), so a client
-- can cut lots directly; out of scope here, belongs with the X security items.
--
-- Run in the SQL Editor as one script. Re-running is safe. Reload the PostgREST schema afterwards.

begin;

-- 1. table
create table if not exists public.stock_issue_lot_usage (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.stock_issues(id) on delete cascade,
  issue_item_id uuid not null references public.stock_issue_items(id) on delete cascade,
  lot_id uuid references public.stock_lots(id) on delete set null,
  item_id uuid not null references public.inventory_items(id),
  lot_type text,
  source_project_id uuid references public.projects(id) on delete set null,
  qty numeric(12,2) not null check (qty > 0),
  lot_unit_cost numeric(15,2) not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_stock_issue_lot_usage_item on public.stock_issue_lot_usage (issue_item_id);
create index if not exists idx_stock_issue_lot_usage_issue on public.stock_issue_lot_usage (issue_id);
create index if not exists idx_stock_issue_lot_usage_source on public.stock_issue_lot_usage (source_project_id)
  where lot_type = 'receipt';

alter table public.stock_issue_lot_usage enable row level security;
drop policy if exists stock_issue_lot_usage_read on public.stock_issue_lot_usage;
create policy stock_issue_lot_usage_read on public.stock_issue_lot_usage
  for select to authenticated
  using ((select public.get_my_role()) is not null);
revoke all on public.stock_issue_lot_usage from public, anon, authenticated;
grant select on public.stock_issue_lot_usage to authenticated;

-- 2. FIFO cut that records the lots it used
create or replace function public.consume_stock_lots_fifo_recorded(
  p_item_id uuid, p_qty numeric, p_issue_id uuid, p_issue_item_id uuid
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rem numeric := greatest(0, coalesce(p_qty, 0));
  v_lot record;
  v_take numeric;
begin
  if p_item_id is null or v_rem <= 0 then
    return;
  end if;

  for v_lot in
    select id, qty_remaining, unit_cost, lot_type, source_project_id
    from public.stock_lots
    where item_id = p_item_id and coalesce(qty_remaining, 0) > 0
    order by received_date asc, created_at asc, id asc
    for update
  loop
    exit when v_rem <= 0;
    v_take := least(v_rem, v_lot.qty_remaining);
    update public.stock_lots
    set qty_remaining = round(v_lot.qty_remaining - v_take, 2)
    where id = v_lot.id;
    insert into public.stock_issue_lot_usage
      (issue_id, issue_item_id, lot_id, item_id, lot_type, source_project_id, qty, lot_unit_cost)
    values
      (p_issue_id, p_issue_item_id, v_lot.id, p_item_id, v_lot.lot_type, v_lot.source_project_id,
       round(v_take, 2), coalesce(v_lot.unit_cost, 0));
    v_rem := round(v_rem - v_take, 2);
  end loop;
end $$;

revoke all on function public.consume_stock_lots_fifo_recorded(uuid, numeric, uuid, uuid) from public, anon, authenticated;

-- 3. approval posts through the recorded cut
do $do$
declare
  def text;
  anchor constant text := 'PERFORM public.consume_stock_lots_fifo(v_line.item_id, v_line.quantity);';
  cnt int;
begin
  def := pg_get_functiondef('public._finalize_stock_issue_posting(uuid)'::regprocedure);
  if position('lot-usage-175' in def) > 0 then
    raise notice '_finalize_stock_issue_posting already patched (175), skipped';
    return;
  end if;
  cnt := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  if cnt <> 1 then
    raise exception '_finalize_stock_issue_posting: anchor found % times, expected 1, nothing was changed', cnt;
  end if;
  execute replace(def, anchor,
    '/* lot-usage-175 */ PERFORM public.consume_stock_lots_fifo_recorded(v_line.item_id, v_line.quantity, p_issue_id, v_line.id);');
end $do$;

commit;

notify pgrst, 'reload schema';
