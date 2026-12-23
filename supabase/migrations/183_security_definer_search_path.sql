-- 183: pin search_path on SECURITY DEFINER functions (audit X4).
-- dev dump 2026-12-22: create_purchase_order, create_purchase_requisition and next_doc_no are SECURITY DEFINER with no
-- search_path, so they resolve names through the caller's path (search-path hijack). Every other definer in the repo
-- already sets one. The loop below catches any such function, including ones that exist only on preview or production.
--
-- The path is `public, extensions`: the Supabase default path minus "$user", so every name these bodies resolve today
-- still resolves the same way (the three known bodies use only public tables and built-ins). No body changes.
-- Note: CREATE OR REPLACE resets a function's settings. Re-running an old migration that redefines one of these
-- (017, 031, 160) drops the pin again; keep `set search_path = public` in any new definition.
--
-- The check at the end raises, and nothing is kept, if a definer without search_path is left.
-- Re-running is safe. Run in the SQL Editor as one script. Reload the PostgREST schema afterwards.

begin;

do $do$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('alter routine %s set search_path = public, extensions', r.sig);
    raise notice '183: pinned search_path on %', r.sig;
  end loop;
end $do$;

do $do$
declare
  bad text;
begin
  select string_agg(p.oid::regprocedure::text, ', ') into bad from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e');
  if bad is not null then raise exception '183 check: SECURITY DEFINER without search_path: %', bad; end if;
end $do$;

commit;

notify pgrst, 'reload schema';
