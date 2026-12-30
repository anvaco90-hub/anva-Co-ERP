-- Was numbered 168 until 2026-12-23 (another branch used the same number). Markers in the live functions keep 168.
-- 196: a PO names the project budget category it spends (job cost sheet).
-- Before: every PO was costed as materials, even a labour or subcontract PO.
--
--  * purchase_orders.budget_category: nullable; null = materials, as before. No backfill.
--  * save_purchase_order: one assignment added to the LIVE body (135-141 replaced it several times, so it is
--    not retyped here). Marker 'po-budget-category-168'. A caller that sends no budget_category keeps the
--    stored value.
--
-- Idempotent. Apply as one transaction on dev first; reload the PostgREST schema afterwards.
begin;

alter table public.purchase_orders add column if not exists budget_category text;

do $do$
declare
  fn constant regprocedure := 'public.save_purchase_order(uuid, uuid, uuid, uuid, jsonb, jsonb)'::regprocedure;
  anchor constant text := 'custom_vendor_name = r.custom_vendor_name';
  def text := pg_get_functiondef(fn);
begin
  if position('po-budget-category-168' in def) > 0 then
    return;
  end if;
  if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
    raise exception 'anchor not found exactly once in %, nothing was changed', fn;
  end if;
  execute replace(def, anchor,
    anchor || ',' || chr(10) ||
    '    budget_category = case when p_extra ? ''budget_category'' then r.budget_category else po.budget_category end -- po-budget-category-168');
end $do$;

commit;

notify pgrst, 'reload schema';
