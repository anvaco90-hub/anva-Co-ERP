-- Run after 146. Expect every row to say ok. Changes nothing.
select 'one row' as check_name, case when count(*) = 1 then 'ok' else 'FAIL ' || count(*) end as result from public.company_profile
union all
select 'three policies', case when count(*) = 3 then 'ok' else 'FAIL ' || count(*) end
  from pg_policies where schemaname = 'public' and tablename = 'company_profile'
union all
select 'anon has no access', case when not has_table_privilege('anon', 'public.company_profile', 'select') then 'ok' else 'FAIL' end
union all
select 'tax id is checked', case when exists (
  select 1 from pg_constraint where conrelid = 'public.company_profile'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%tax_id%'
) then 'ok' else 'FAIL' end;
