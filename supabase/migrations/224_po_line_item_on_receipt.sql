-- 224: receiving a purchase writes the item back to a purchase line that has none.
-- Bug: a line without item_id is matched to the store by name, but the match was not saved. The next part receipt matched by
-- name again, so renaming the item in between sent the rest to a new item.
-- An item already chosen on the purchase is kept. Lines received before this file are not changed.
-- confirm_goods_receipt is patched in place, marker po-item-224. Re-running is safe. Independent of the frontend.
-- Rollback: in the function replace the marked text by the anchor below.
begin;

do $do$
declare
  v_fn regprocedure := 'public.confirm_goods_receipt(uuid, jsonb)'::regprocedure;
  v_anchor text := 'set qty_received = coalesce(qty_received, 0) + v_qty';
  def text := pg_get_functiondef(v_fn);
  cnt int;
begin
  if position('po-item-224' in def) > 0 then
    raise notice 'already patched (224), skipped';
    return;
  end if;
  cnt := (length(def) - length(replace(def, v_anchor, ''))) / length(v_anchor);
  if cnt <> 1 then
    raise exception '%: anchor found % times, expected 1, nothing was changed', v_fn, cnt;
  end if;
  execute replace(def, v_anchor, v_anchor || ', item_id = coalesce(item_id, v_item_id) /* po-item-224 */');
end $do$;

commit;
