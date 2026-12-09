-- Permissions audit (READ-ONLY): run in the SQL Editor of project uvtwigedoqnjevamcvre.
-- Set the row limit to "No limit", run, then Export > CSV.
-- One statement on purpose: the SQL Editor shows only the last result.
select section, name, detail
from (
  -- 1) accounts still on the retired 'hr' role
  select '1_hr_accounts' as section,
         p.id::text as name,
         jsonb_build_object('full_name', p.full_name, 'is_active', p.is_active) as detail
  from public.profiles p
  where p.role = 'hr'

  union all

  -- 2) every table and whether RLS is on
  select '2_tables', c.relname::text,
         jsonb_build_object('rls', c.relrowsecurity, 'acl', c.relacl::text)
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p')

  union all

  -- 3) live policies
  select '3_policies', pl.tablename || ' / ' || pl.policyname,
         jsonb_build_object('cmd', pl.cmd, 'permissive', pl.permissive, 'roles', pl.roles::text,
                            'using', pl.qual, 'with_check', pl.with_check)
  from pg_policies pl
  where pl.schemaname = 'public'

  union all

  -- 4) security definer functions (they bypass RLS)
  select '4_definer_functions', f.oid::regprocedure::text,
         jsonb_build_object('acl', f.proacl::text, 'definition', pg_get_functiondef(f.oid))
  from pg_proc f
  join pg_namespace n on n.oid = f.pronamespace
  where n.nspname = 'public' and f.prosecdef and f.prokind = 'f'
) audit
order by section, name;
