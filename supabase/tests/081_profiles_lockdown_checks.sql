-- Checks for migration 081. Run the whole file in the SQL Editor after 081.
-- Expected result: ERROR "OK: all 081 checks passed (test data rolled back)". The error rolls everything back.
-- Any other message lists what failed. Never run part of this file on its own.
-- It borrows one profile, switches its role in turn and acts as that user.

do $$
declare
  v_uid uuid;
  v_role text;
  v_total bigint;
  v_seen bigint;
  v_rows bigint;
  v_denied boolean;
  v_fail text[] := '{}';
begin
  select id into v_uid from public.profiles order by id limit 1;
  if v_uid is null then
    raise exception 'no profile to test with';
  end if;
  select count(*) into v_total from public.profiles;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  foreach v_role in array array['management', 'accounting', 'purchasing', 'store'] loop
    update public.profiles set role = v_role, is_active = true where id = v_uid;
    set local role authenticated;

    update public.profiles set role = 'admin' where id = v_uid;
    get diagnostics v_rows = row_count;
    if v_rows <> 0 then v_fail := v_fail || format('%s can make itself admin', v_role); end if;

    delete from public.profiles where id = v_uid;
    get diagnostics v_rows = row_count;
    if v_rows <> 0 then v_fail := v_fail || format('%s can delete a profile', v_role); end if;

    v_denied := false;
    begin
      insert into public.profiles (id, full_name, role, is_active) values (gen_random_uuid(), 'check', 'admin', true);
    exception
      when insufficient_privilege then v_denied := true;
      when others then null;
    end;
    if not v_denied then v_fail := v_fail || format('%s can insert a profile', v_role); end if;

    select count(*) into v_seen from public.profiles;
    if v_seen <> v_total then v_fail := v_fail || format('%s reads %s of %s names', v_role, v_seen, v_total); end if;

    reset role;
  end loop;

  update public.profiles set role = 'admin', is_active = true where id = v_uid;
  set local role authenticated;
  update public.profiles set full_name = full_name where id = v_uid;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then v_fail := v_fail || 'admin cannot update a profile'::text; end if;
  reset role;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'anon', true);
  v_denied := false;
  begin
    set local role anon;
    select count(*) into v_seen from public.profiles;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  reset role;
  if not v_denied then v_fail := v_fail || 'a caller without login can read profiles'::text; end if;

  if cardinality(v_fail) > 0 then
    raise exception E'081 checks FAILED (% problems):\n%', cardinality(v_fail), array_to_string(v_fail, E'\n');
  end if;
  raise exception 'OK: all 081 checks passed (test data rolled back)';
end $$;
