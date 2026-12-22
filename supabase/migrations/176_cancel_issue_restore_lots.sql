-- 176: cancelling an approved stock issue puts the stock back into the lots it was cut from (audit P10 follow-up).
-- Bug: cancel_stock_issue (162) always inserts a NEW lot per line (lot_type 'adjustment', source_project_id NULL,
-- received_date today), because 162 had no record of which lots the issue cut. Since 175 the cut is recorded in
-- stock_issue_lot_usage, so a cancel can undo it exactly. Without this, cancelling an issue that took project A's
-- PO lot hands the quantity to the central store: the next project that issues it is costed for it and A is never
-- credited (jobCostSheet / monthlyJobCostUtils credit only receipt lots whose source_project_id is A).
-- Seen on preview 2026-12-22: ISS2026-0009 cut lot 82b2e8ce (4 -> 3); its cancel left 82b2e8ce at 3 and made
-- adjustment lot a61a5eeb with 1.
--
-- cancel_stock_issue is patched in place (pg_get_functiondef + one regex anchor on its stock_lots insert, marker
-- restore-lots-176). Per issue line, instead of the single adjustment lot:
--   * every usage row of the line: qty_remaining += usage qty on its lot (same lot, same received_date, so its
--     FIFO place, type, source project and cost come back as they were);
--     the lot was deleted (usage.lot_id set null) or is gone: a new lot is inserted with the usage snapshot
--     (lot_type, source_project_id, lot_unit_cost), received_date today;
--   * the quantity no usage row covers (issues approved before 175, or lots that ran short at approval) keeps
--     the 162 behaviour: one adjustment lot at the line cost, source_project_id NULL.
-- Unchanged: qty_on_hand and avg_unit_cost (162 moving-average blend at the line cost), the returns check, the
-- journal reversal, status and audit. Usage rows are kept as history; a cancelled issue is not posted, so the
-- reports already ignore them, and a cancelled issue cannot be approved again.
-- Idempotent: skipped when the marker is present; raises (nothing changed) if the anchor is not found exactly once.
--
-- Run in the SQL Editor as one script. Re-running is safe. Reload the PostgREST schema afterwards.

begin;

do $do$
declare
  def text;
  pat constant text := 'insert into stock_lots \(.*?v_c, now\(\)\s*\);';
  cnt int;
begin
  def := pg_get_functiondef('public.cancel_stock_issue(uuid, text)'::regprocedure);
  if position('restore-lots-176' in def) > 0 then
    raise notice 'cancel_stock_issue already patched (176), skipped';
    return;
  end if;
  select count(*) into cnt from regexp_matches(def, pat, 'g');
  if cnt <> 1 then
    raise exception 'cancel_stock_issue: stock_lots insert found % times, expected 1, nothing was changed', cnt;
  end if;
  select count(*) into cnt from regexp_matches(def, 'v_iss numeric;', 'g');
  if cnt <> 1 then
    raise exception 'cancel_stock_issue: declare anchor found % times, expected 1, nothing was changed', cnt;
  end if;

  def := regexp_replace(def, 'v_iss numeric;', 'v_iss numeric; v_u record; v_rest numeric; v_n int;');
  def := regexp_replace(def, pat, $r$/* restore-lots-176: back into the lots this line cut (175 usage); only the unrecorded rest becomes an adjustment lot */
    v_rest := v_line.quantity;
    for v_u in
      select * from stock_issue_lot_usage where issue_item_id = v_line.id order by created_at, id
    loop
      v_n := 0;
      if v_u.lot_id is not null then
        update stock_lots set qty_remaining = round(coalesce(qty_remaining, 0) + v_u.qty, 2) where id = v_u.lot_id;
        get diagnostics v_n = row_count;
      end if;
      if v_n = 0 then
        insert into stock_lots (
          item_id, source_project_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_at
        ) values (
          v_line.item_id, v_u.source_project_id, v_u.lot_type, current_date, v_u.qty, v_u.qty, v_u.lot_unit_cost, now()
        );
      end if;
      v_rest := v_rest - v_u.qty;
    end loop;
    if v_rest > 0 then
      insert into stock_lots (
        item_id, source_project_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_at
      ) values (
        v_line.item_id, null, 'adjustment', current_date, v_rest, v_rest, v_c, now()
      );
    end if;$r$);
  execute def;
end $do$;

commit;

notify pgrst, 'reload schema';
