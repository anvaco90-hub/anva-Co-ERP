-- 216: an account with no active profile reads no ledger and takes no document number (audit C1).
-- Sign-up was open, so anyone could get the authenticated role. ALSO turn sign-up off in the Dashboard
-- (Authentication > Sign In / Providers); this file does not do that.
-- 1) three views run with the caller's RLS. 2) internal functions lose EXECUTE for signed-in users (their callers
-- are SECURITY DEFINER). 3) the three functions the pages call refuse a user without an active profile.
-- A later migration that recreates one of those three must keep the assert_active_user() line.
-- Re-running is safe.
-- Rollback: alter view ... reset (security_invoker); grant execute ... to authenticated;

begin;

create or replace function public.assert_active_user()
returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and public.get_my_role() is null then
    raise exception 'บัญชีนี้ยังไม่ได้เปิดใช้งาน' using errcode = '42501';
  end if;
end $$;
revoke all on function public.assert_active_user() from public, anon;
grant execute on function public.assert_active_user() to authenticated, service_role;

alter view if exists public.view_general_ledger set (security_invoker = true);
alter view if exists public.view_trial_balance set (security_invoker = true);
alter view if exists public.project_purchasing_summary set (security_invoker = true);

do $do$
declare
  v_internal text[] := array['next_doc_no', 'generate_doc_no', 'generate_item_code', '_po_snapshot', '_pr_snapshot'];
  v_bad text;
  v_def text;
  v_new text;
  r record;
begin
  -- a caller that runs as the signed-in user would break: stop instead
  select string_agg(p.proname, ', ') into v_bad from pg_proc p
   where p.pronamespace = 'public'::regnamespace and not p.prosecdef and p.proname <> all (v_internal)
     and p.prosrc ~ ('\m(' || array_to_string(v_internal, '|') || ')\s*\(');
  if v_bad is not null then raise exception 'ยังถอนสิทธิ์ไม่ได้ ฟังก์ชันแบบ invoker เรียกใช้อยู่: %', v_bad; end if;

  for r in select p.oid::regprocedure::text as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname = any (v_internal) loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to service_role', r.sig);
  end loop;

  for r in select p.oid, p.proname from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('next_monthly_doc_no', 'generate_journal_entry_no', 'document_links') loop
    v_def := pg_get_functiondef(r.oid);
    continue when v_def like '%c1-active-207%';
    v_new := regexp_replace(v_def, '(\n[ \t]*begin[ \t]*)(\r?\n)', '\1\2  perform public.assert_active_user(); -- c1-active-207\2', 'i');
    if v_new = v_def then raise exception 'ใส่การตรวจบัญชีใน % ไม่ได้', r.proname; end if;
    execute v_new;
  end loop;
end $do$;

commit;

notify pgrst, 'reload schema';
