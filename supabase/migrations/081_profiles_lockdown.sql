-- MIGRATION 081: stop direct changes to profiles (role, active state)
-- Spec: docs/superpowers/specs/2026-12-07-employee-accounts-design.md
-- The policy profiles_allow_all let anyone, signed in or not, make any account an admin.
-- After this: admin_manage_profiles (admin only) is the only write policy; signed-in staff can still read names.
-- The admin-users Edge Function writes with the service role and is not affected.
-- No rollback file: undoing this would reopen the hole. Safe to run again.

begin;

drop policy if exists profiles_allow_all on public.profiles;
revoke all on public.profiles from anon;

do $$
declare v_open text;
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'profiles' and cmd in ('ALL', 'UPDATE')
      and with_check like '%get_my_role() = ''admin''%'
  ) then
    raise exception 'no admin write policy on profiles, nothing was changed';
  end if;

  select string_agg(policyname, ', ') into v_open
  from pg_policies
  where schemaname = 'public' and tablename = 'profiles' and cmd <> 'SELECT'
    and (qual = 'true' or with_check = 'true');
  if v_open is not null then
    raise exception 'profiles is still writable by everyone through: %, nothing was changed', v_open;
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
