-- 179: goods receipt locks the item row before it adds stock (audit P6).
-- Bug: confirm_goods_receipt (live body = dump L1240 + 127 guard + 167 patch) reads
--   select coalesce(qty_on_hand, 0), coalesce(avg_unit_cost, 0) into v_cur_qty, v_cur_cost
--   from public.inventory_items where id = v_item_id;
-- with no lock, then writes qty_on_hand = v_cur_qty + v_qty. Two receipts of the same item at the same time
-- (two POs, or a receipt during an issue/adjustment) both read the same on-hand; the later write wins and one
-- quantity is lost, while both lots exist (stock below the lots, average wrong). The 127 guard locks the PO
-- and its lines, not the item.
--
-- Fix: that read becomes SELECT ... FOR UPDATE, so a second writer waits and reads the committed on-hand.
-- Same lock order as the other stock writers (item row, then lots), and the item is locked only after the PO
-- (127), as before. Nothing else in the function changes.
-- Patched in place: pg_get_functiondef + one regex anchor (whitespace-tolerant), marker gr-lock-item-179;
-- raises and changes nothing if the anchor is not found exactly once. Re-running is safe.
--
-- Run in the SQL Editor as one script. Reload the PostgREST schema afterwards.

begin;

do $do$
declare
  def text;
  pat constant text := 'into v_cur_qty, v_cur_cost\s+from public\.inventory_items\s+where id = v_item_id;';
  cnt int;
begin
  def := pg_get_functiondef('public.confirm_goods_receipt(uuid, jsonb)'::regprocedure);
  if position('gr-lock-item-179' in def) > 0 then
    raise notice 'confirm_goods_receipt already patched (179), skipped';
    return;
  end if;
  select count(*) into cnt from regexp_matches(def, pat, 'g');
  if cnt <> 1 then
    raise exception 'confirm_goods_receipt: item read found % times, expected 1, nothing was changed', cnt;
  end if;
  execute regexp_replace(def, pat,
    'into v_cur_qty, v_cur_cost from public.inventory_items where id = v_item_id for update /* gr-lock-item-179 */;');
end $do$;

commit;

notify pgrst, 'reload schema';
