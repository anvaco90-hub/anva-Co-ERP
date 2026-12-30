-- 182: lock anon out of the API (audit X1, X2, X3, X5).
-- Probe on preview 2026-12-22 with the anon key (read only): anon read doc_sequences (5 rows), fleet_card_expenses (1)
-- and purchase_audit_log (3), and could call rpc get_my_role. The app never runs as anon: /login only calls
-- auth.signInWithPassword, the Cloudflare file API forwards the user's JWT, and files go to R2 (no supabase.storage).
--
-- X1  inventory_stock, doc_sequences, fleet_card_expenses, purchase_audit_log, retention_guarantees: every policy that
--     is literally true (allow_all, read_fleet, write_fleet, read_retention, write_retention, ...) is dropped.
--     - fleet_card_expenses, retention_guarantees: the rules of their sibling tables fleet_vehicles / retention_payments
--       (read: any active role; write: can_write('accounting'), the same gate the pages check with requireWrite).
--     - purchase_audit_log: read for the roles its read_audit policy already named (AuditPanel). Writes stay with the
--       SECURITY DEFINER PR/PO RPCs.
--     - doc_sequences, inventory_stock: no policy at all. Only SECURITY DEFINER functions touch them (next_doc_no,
--       generate_doc_no, generate_item_code, delete_inventory_item_cascade, clear_mock_store_data).
-- X2  anon loses every table and sequence privilege in public. Privileges granted to PUBLIC (dev: 14 store/purchasing
--     tables, from 017/018) are moved to authenticated and service_role unchanged, then taken from PUBLIC, so signed-in
--     users keep exactly what they had. New tables, sequences and functions made by postgres stop granting anon.
--     shortcut: Postgres still gives PUBLIC execute on every new function, so a new SECURITY DEFINER function is
--     anon-callable until its migration runs `revoke ... from public, anon` (the repo convention). Re-run check C below
--     after each migration; upgrade with `alter default privileges for role postgres revoke execute on functions from
--     public` once functions of extensions added later are known to cope.
-- X3  every SECURITY DEFINER function in public (trigger functions and extension functions excepted): execute is taken
--     from PUBLIC and anon. authenticated and service_role keep exactly the access they have now (granted explicitly
--     first where it came through PUBLIC). consume_stock_lots_fifo and _consume_lots also lose authenticated: only
--     SECURITY DEFINER functions call them (_finalize_stock_issue_posting, adjust_stock), the app never does, and any
--     signed-in user could empty an item's lots with them.
--     adjust_stock stays granted to authenticated (178 shortcut: the deployed preview build still calls it).
-- X5  storage bucket item-images: its insert/update/delete policies are dropped (the app uploads to R2). The bucket
--     stays public, so old image URLs keep working.
--
-- The checks at the end raise, and nothing is kept, if a true policy, an anon table or sequence privilege, or an
-- anon-callable SECURITY DEFINER function is left. Check C on its own, to re-run any time:
--   select p.oid::regprocedure from pg_proc p
--   where p.pronamespace = 'public'::regnamespace and p.prosecdef
--     and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
--     and has_function_privilege('anon', p.oid, 'EXECUTE');
--
-- Re-running is safe. Run in the SQL Editor as one script. Reload the PostgREST schema afterwards.

begin;

-- X1: drop the true policies, then the role rules
do $do$
declare
  r record;
begin
  for r in
    select tablename, policyname from pg_policies
    where schemaname = 'public'
      and tablename in ('inventory_stock', 'doc_sequences', 'fleet_card_expenses', 'purchase_audit_log', 'retention_guarantees')
      and (qual = 'true' or with_check = 'true')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $do$;

alter table if exists public.inventory_stock enable row level security;
alter table if exists public.doc_sequences enable row level security;
alter table public.fleet_card_expenses enable row level security;
alter table public.purchase_audit_log enable row level security;
alter table public.retention_guarantees enable row level security;

drop policy if exists fleet_card_expenses_read on public.fleet_card_expenses;
create policy fleet_card_expenses_read on public.fleet_card_expenses
  for select to authenticated using ((select public.get_my_role()) is not null);
drop policy if exists fleet_card_expenses_write on public.fleet_card_expenses;
create policy fleet_card_expenses_write on public.fleet_card_expenses
  for all to authenticated
  using ((select public.can_write('accounting'))) with check ((select public.can_write('accounting')));

drop policy if exists retention_guarantees_read on public.retention_guarantees;
create policy retention_guarantees_read on public.retention_guarantees
  for select to authenticated using ((select public.get_my_role()) is not null);
drop policy if exists retention_guarantees_write on public.retention_guarantees;
create policy retention_guarantees_write on public.retention_guarantees
  for all to authenticated
  using ((select public.can_write('accounting'))) with check ((select public.can_write('accounting')));

drop policy if exists read_audit on public.purchase_audit_log;
drop policy if exists purchase_audit_log_read on public.purchase_audit_log;
create policy purchase_audit_log_read on public.purchase_audit_log
  for select to authenticated
  using ((select public.get_my_role()) = any (array['admin', 'purchasing', 'store', 'management', 'accounting']));

-- X2: tables and sequences
do $do$
declare
  r record;
  kind text;
begin
  -- what PUBLIC holds moves to authenticated and service_role unchanged; anon, which only had it through PUBLIC, loses it
  for r in
    select c.oid::regclass as obj, c.relkind, string_agg(distinct a.privilege_type, ', ') as privs
    from pg_class c
    cross join lateral aclexplode(c.relacl) a
    where c.relnamespace = 'public'::regnamespace and a.grantee = 0
    group by c.oid, c.relkind
  loop
    kind := case when r.relkind = 'S' then 'sequence' else 'table' end;
    execute format('grant %s on %s %s to authenticated, service_role', r.privs, kind, r.obj);
    execute format('revoke all on %s %s from public', kind, r.obj);
  end loop;
end $do$;

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke all on functions from anon;

-- X3: SECURITY DEFINER functions
do $do$
declare
  r record;
begin
  for r in
    select p.oid, p.oid::regprocedure as sig, p.proname
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    if r.proname in ('consume_stock_lots_fifo', '_consume_lots') then
      execute format('revoke execute on routine %s from authenticated', r.sig);
    elsif has_function_privilege('authenticated', r.oid, 'EXECUTE') then
      execute format('grant execute on routine %s to authenticated', r.sig);
    end if;
    if has_function_privilege('service_role', r.oid, 'EXECUTE') then
      execute format('grant execute on routine %s to service_role', r.sig);
    end if;
    execute format('revoke execute on routine %s from public, anon', r.sig);
  end loop;
end $do$;

-- X5: no writes into bucket item-images (own block: if this role may not drop storage policies, only X5 is skipped)
do $do$
declare
  r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and cmd <> 'SELECT'
      and (coalesce(qual, '') || coalesce(with_check, '')) like '%item-images%'
  loop
    execute format('drop policy %I on storage.objects', r.policyname);
  end loop;
exception when insufficient_privilege then
  raise warning 'X5 skipped: no right to drop storage policies here. Delete the insert/update/delete policies of bucket item-images in Dashboard > Storage > Policies.';
end $do$;

-- checks: raise and keep nothing if anything is left open
do $do$
declare
  bad text;
begin
  select string_agg(tablename || '.' || policyname, ', ') into bad from pg_policies
  where schemaname = 'public'
    and tablename in ('inventory_stock', 'doc_sequences', 'fleet_card_expenses', 'purchase_audit_log', 'retention_guarantees')
    and (qual = 'true' or with_check = 'true');
  if bad is not null then raise exception '182 check A: true policies left: %', bad; end if;

  select string_agg(c.oid::regclass::text, ', ') into bad from pg_class c
  where c.relnamespace = 'public'::regnamespace
    and ((c.relkind in ('r', 'p', 'v', 'm', 'f')
          and has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'))
      or (c.relkind = 'S' and has_sequence_privilege('anon', c.oid, 'USAGE, SELECT, UPDATE')));
  if bad is not null then raise exception '182 check B: anon still has rights on: %', bad; end if;

  select string_agg(p.oid::regprocedure::text, ', ') into bad from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prosecdef
    and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
    and has_function_privilege('anon', p.oid, 'EXECUTE');
  if bad is not null then raise exception '182 check C: anon can still run: %', bad; end if;

  select string_agg(p.oid::regprocedure::text, ', ') into bad from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname in ('consume_stock_lots_fifo', '_consume_lots')
    and has_function_privilege('authenticated', p.oid, 'EXECUTE');
  if bad is not null then raise exception '182 check D: signed-in users can still run: %', bad; end if;
end $do$;

commit;

notify pgrst, 'reload schema';
