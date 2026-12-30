-- Checks for migration 249. Run the whole file in the SQL Editor after 249. Read-only.
-- Expected result: a table of old and new codes (empty when there was nothing to change). An ERROR "FAIL ..." is what is wrong.
do $$
declare
  t text;
  v_bad text;
begin
  -- 1: no random code is left on an item whose category has a prefix
  select string_agg(i.item_code, ', ') into v_bad
    from public.inventory_items i left join public.item_categories c on c.id = i.category_id
   where i.item_code ~ '^MAT-[0-9]{7}$' and (c.id is null or nullif(btrim(c.code_prefix), '') is not null);
  if v_bad is not null then raise exception 'FAIL 1: still random: %', v_bad; end if;

  -- 2: every changed item has the prefix of the category it was given
  select string_agg(l.new_row->>'item_code', ', ') into v_bad
    from public.audit_log l join public.item_categories c on c.id = (l.new_row->>'category_id')::uuid
   where l.table_name = 'inventory_items' and l.action = 'UPDATE' and l.old_row->>'item_code' ~ '^MAT-[0-9]{7}$'
     and l.new_row->>'item_code' <> l.old_row->>'item_code'
     and not starts_with(l.new_row->>'item_code', coalesce(nullif(btrim(c.code_prefix), ''), 'NC') || '-');
  if v_bad is not null then raise exception 'FAIL 2: wrong prefix: %', v_bad; end if;

  -- 3: no line still shows the old code of a changed item
  foreach t in array array['quotation_items', 'sales_invoice_items', 'tax_receipt_items', 'boq_items', 'project_budget_items'] loop
    execute format($q$select string_agg(distinct d.item_code, ', ') from public.%I d
      where d.item_code ~ '^MAT-[0-9]{7}$'
        and exists (select 1 from public.audit_log l where l.table_name = 'inventory_items' and l.action = 'UPDATE'
                     and l.old_row->>'item_code' = d.item_code and l.new_row->>'item_code' <> d.item_code)$q$, t) into v_bad;
    if v_bad is not null then raise exception 'FAIL 3: % still has %', t, v_bad; end if;
  end loop;
end $$;

select l.old_row->>'item_code' as old_code, l.new_row->>'item_code' as new_code, l.new_row->>'item_name' as item_name, c.name as category
  from public.audit_log l left join public.item_categories c on c.id = (l.new_row->>'category_id')::uuid
 where l.table_name = 'inventory_items' and l.action = 'UPDATE' and l.old_row->>'item_code' ~ '^MAT-[0-9]{7}$'
   and l.new_row->>'item_code' <> l.old_row->>'item_code'
 order by 2;
    