-- 233: a requisition line keeps the store item chosen in the form, so the order made from it (232) and the receipt use that item.
-- Before: purchase_requisition_items had no item_id. A line taken from a requisition reached the store by name only.
-- Deleting a store item still works as before: its requisition lines stay and lose the link (on delete set null).
-- Lines saved before this file have no item and are still matched by name at the receipt.
-- Both functions are patched in place, marker pr-item-233. Re-running is safe. Any order with the frontend. Run after 232.
-- Rollback: in each function replace the new texts below by the old ones, then drop the column.
begin;

alter table public.purchase_requisition_items
  add column if not exists item_id uuid references public.inventory_items(id) on delete set null;

create function pg_temp.patch_233(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $fn$
declare
  def text := pg_get_functiondef(p_fn);
  cnt int;
begin
  if position('pr-item-233' in def) > 0 then
    raise notice '%: already patched (233), skipped', p_fn;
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

select pg_temp.patch_233('public.create_purchase_requisition(uuid, text, jsonb)', array[
  ['insert into purchase_requisition_items (pr_id, item_name,',
   'insert into purchase_requisition_items (pr_id, item_id /* pr-item-233 */, item_name,'],
  ['v_item->>''item_name'',',
   'nullif(v_item->>''item_id'', '''')::uuid, v_item->>''item_name'',']
]);

select pg_temp.patch_233('public.update_purchase_requisition(uuid, uuid, text, jsonb)', array[
  ['set item_name = trim(v_item->>''item_name''),',
   'set item_id = nullif(v_item->>''item_id'', '''')::uuid /* pr-item-233 */, item_name = trim(v_item->>''item_name''),'],
  ['insert into purchase_requisition_items (pr_id, item_name,',
   'insert into purchase_requisition_items (pr_id, item_id, item_name,'],
  ['values (p_pr_id, trim(v_item->>''item_name''),',
   'values (p_pr_id, nullif(v_item->>''item_id'', '''')::uuid, trim(v_item->>''item_name''),']
]);

drop function pg_temp.patch_233(regprocedure, text[]);

notify pgrst, 'reload schema';

commit;
