-- Checks for migration 155. Run in the SQL Editor after 155.
-- Expected result: ERROR "OK: all 155 checks passed". Any other message lists what failed. Changes nothing.
do $$
declare v_fail text[] := '{}';
begin
  if not ('purchasing' = any (public.module_write_roles('projects'))) then
    v_fail := v_fail || 'purchasing cannot write projects'::text;
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and cmd = 'SELECT'
      and policyname in ('expenses_155_purchasing_project_read', 'expense_items_155_purchasing_project_read')) <> 2 then
    v_fail := v_fail || 'purchasing read policies missing'::text;
  end if;
  if cardinality(v_fail) > 0 then
    raise exception '155 checks FAILED: %', array_to_string(v_fail, '; ');
  end if;
  raise exception 'OK: all 155 checks passed';
end $$;
