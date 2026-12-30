-- 249: items that still have a random code (MAT- + 7 digits) get the next running code of their own category.
-- Decided by the user on 2026-12-30: the system is not in real use yet, so no printed document carries the old codes.
--   Do not run it on a project where real documents with MAT- codes have been issued.
-- Items without a category go to "ไม่มีหมวด" (NC), like new items since 248. Order: oldest item first.
-- An item whose category has no prefix keeps its code. Other codes that start with MAT- (not 7 digits) are not touched.
-- The code is also copied as text into quotation, billing, tax receipt, BOQ and project budget lines: those follow the item.
--   Stock, lots, journals and purchase lines use the item id, so nothing changes there. audit_log keeps the old codes.
-- Needs 248. Re-running is safe: it only finds items that still have a random code. Independent of the frontend.
-- Rollback: 249_checks.sql lists old and new codes from audit_log; set them back in the same six tables.
begin;

do $do$
declare
  v_nc uuid;
  v_tab text;
  n int;
begin
  if to_regprocedure('public._uncategorised_category()') is null then
    raise exception 'ต้องรัน migration 248 (uncategorised_item_code) ก่อน 249 (ยังไม่ได้เปลี่ยนอะไร)';
  end if;
  v_nc := public._uncategorised_category(); -- takes the lock of 248 first, in the same order as a receipt
  -- no item may be added while the numbers are given out
  lock table public.inventory_items in share row exclusive mode;

  create temp table item_code_249 on commit drop as
  with todo as (
    select i.id, i.item_code as old_code, i.created_at, c.id as category_id,
           coalesce(nullif(btrim(c.code_prefix), ''), case when c.id = v_nc then 'NC' end) as prefix
      from public.inventory_items i
      join public.item_categories c on c.id = coalesce(i.category_id, v_nc)
     where i.item_code ~ '^MAT-[0-9]{7}$'
  ), numbered as (
    select t.*,
           row_number() over (partition by upper(t.prefix) order by t.created_at, t.old_code)
           + coalesce((select max(ltrim(substr(x.item_code, length(t.prefix) + 1), '-_')::int)
                         from public.inventory_items x
                        where upper(left(x.item_code, length(t.prefix))) = upper(t.prefix)
                          and substr(x.item_code, length(t.prefix) + 1) ~ '^[-_]?[0-9]{1,9}$'
                          and x.item_code !~ '^MAT-[0-9]{7}$'), 0) as seq_no
      from todo t
     where t.prefix is not null
  )
  select id, old_code, category_id, prefix || '-' || lpad(seq_no::text, greatest(3, length(seq_no::text)), '0') as new_code from numbered;

  update public.inventory_items i set item_code = m.new_code, category_id = m.category_id from item_code_249 m where i.id = m.id;
  get diagnostics n = row_count;
  raise notice 'inventory_items: % codes changed', n;

  foreach v_tab in array array['quotation_items', 'sales_invoice_items', 'tax_receipt_items', 'boq_items', 'project_budget_items'] loop
    execute format('update public.%I d set item_code = m.new_code from item_code_249 m where d.item_code = m.old_code', v_tab);
    get diagnostics n = row_count;
    raise notice '%: % lines changed', v_tab, n;
  end loop;
end $do$;

commit;
