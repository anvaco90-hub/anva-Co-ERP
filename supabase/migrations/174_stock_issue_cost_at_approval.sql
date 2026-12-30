-- 174: a stock issue is valued at the moving average on APPROVAL, not at request (audit P1, owner chose
-- to keep moving-average costing 2026-12-22).
-- Bug: confirm_stock_issue writes stock_issue_items.unit_cost = avg_unit_cost when the issue is requested.
-- Stock leaves and the JV (Dr 5110-01 / 5230-01, Cr 1140-01) is posted later, in
-- _finalize_stock_issue_posting on approval, still at that request-time cost. A receipt in between moves
-- the average, so the JV credit no longer matches qty x avg_unit_cost and GL 1140-01 drifts from the
-- stock value StockList / InventoryReportModal show (both qty_on_hand x avg_unit_cost).
-- Fix: in _finalize_stock_issue_posting, per line, take the average read under the item row lock
-- (already FOR UPDATE there), write it back to stock_issue_items.unit_cost, and value the JV with it.
-- Fallback when the average is 0: the request-time cost, as before (old rule nullif(unit_cost,0), avg).
-- Writing the cost back keeps cancel_stock_issue (162) right: it restores stock at line.unit_cost.
-- Unchanged: costing method, direct issues (p_require_approval false: request = approval, same average),
-- already approved issues (no backfill), FIFO lot consumption (lots track quantity / source project only).
--
-- Patched in place: pg_get_functiondef + anchor, marker issue-avg-at-approval-174.
-- Run in the SQL Editor as one script. Re-running is safe: skipped once the marker is present.

begin;

do $do$
declare
  def text;
  anchor constant text := 'v_total := v_total + round(v_line.quantity * coalesce(nullif(v_line.unit_cost, 0), v_avg_cost), 2);';
  cnt int;
begin
  def := pg_get_functiondef('public._finalize_stock_issue_posting(uuid)'::regprocedure);
  if position('issue-avg-at-approval-174' in def) > 0 then
    raise notice '_finalize_stock_issue_posting already patched (174), skipped';
    return;
  end if;
  cnt := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  if cnt <> 1 then
    raise exception '_finalize_stock_issue_posting: anchor found % times, expected 1, nothing was changed', cnt;
  end if;
  execute replace(def, anchor, $new$/* issue-avg-at-approval-174: value the line at the average when stock leaves (approval), store it on the line */
    UPDATE public.stock_issue_items
       SET unit_cost = coalesce(nullif(v_avg_cost, 0), nullif(unit_cost, 0), 0)
     WHERE id = v_line.id
    RETURNING unit_cost INTO v_avg_cost;
    v_total := v_total + round(v_line.quantity * v_avg_cost, 2);$new$);
end $do$;

commit;
