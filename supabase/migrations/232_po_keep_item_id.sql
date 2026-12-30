-- 232: a purchase order line keeps the store item chosen in the form.
-- Bug 1: create_purchase_order (order made from a requisition) dropped item_id, so the receipt had to find the item by name.
--   An item renamed before the receipt, or two items with one name, sent the goods to a new or a wrong item.
-- Bug 2: update_purchase_order never wrote item_id. A line changed to another item kept the old item and received into it;
--   a line added while editing had no item.
-- A line that already has receipts keeps its item. A line without a chosen item is still matched by name at the receipt.
-- Orders saved before this file are not changed.
-- Both functions are patched in place, marker po-item-232. Re-running is safe. Independent of the frontend.
-- Rollback: in each function replace the new texts below by the old ones.
begin;

create function pg_temp.patch_232(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $fn$
declare
  def text := pg_get_functiondef(p_fn);
  cnt int;
begin
  if position('po-item-232' in def) > 0 then
    raise notice '%: already patched (232), skipped', p_fn;
    return;
  end if;
  for i in 1 .. array_length(p_pairs, 1) loop
    cnt := (length(def) - length(replace(def, p_pairs[i][1], ''))) / length(p_pairs[i][1]);
    if cnt <> 1 then
      raise exception '%: anchor "%" found % times, expected 1, nothing was changed', p_fn, p_pairs[i][1], cnt;
    end if;
    def := replace(def, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute def;
end $fn$;

select pg_temp.patch_232('public.create_purchase_order(uuid, uuid, uuid, jsonb)', array[
  ['insert into purchase_order_items (po_id, pr_item_id, item_name,',
   'insert into purchase_order_items (po_id, pr_item_id, item_id /* po-item-232 */, item_name,'],
  ['v_item->>''item_name'',',
   'nullif(v_item->>''item_id'', '''')::uuid, v_item->>''item_name'',']
]);

select pg_temp.patch_232('public.update_purchase_order(uuid, uuid, jsonb)', array[
  ['update purchase_order_items set item_name = v_name,',
   'update purchase_order_items set item_id = case when v_poi.qty_received > 0 then v_poi.item_id else nullif(v_item->>''item_id'', '''')::uuid end /* po-item-232 */, item_name = v_name,'],
  ['insert into purchase_order_items (po_id, item_name,',
   'insert into purchase_order_items (po_id, item_id, item_name,'],
  ['values (p_po_id, v_name,',
   'values (p_po_id, nullif(v_item->>''item_id'', '''')::uuid, v_name,']
]);

drop function pg_temp.patch_232(regprocedure, text[]);

commit;
