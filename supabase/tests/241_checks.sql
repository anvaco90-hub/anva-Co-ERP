-- Checks for migration 241. Run the whole file in the SQL Editor after 241. Needs one active admin user.
-- Expected result: ERROR "OK: all 241 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_role text;
  v_call text;
  v_allowed boolean;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  foreach v_role in array array['admin', 'management', 'accounting', 'purchasing', 'store'] loop
    update profiles set role = v_role where id = v_uid;
    foreach v_call in array array['trial_balance()', 'income_statement()', 'fiscal_year_status()'] loop
      set local role authenticated;
      begin
        execute 'select public.' || v_call;
        v_allowed := true;
      exception when insufficient_privilege then v_allowed := false; end;
      reset role;
      if v_allowed is distinct from (v_role in ('admin', 'management', 'accounting')) then
        raise exception 'FAIL: % for % is allowed = %', v_call, v_role, v_allowed;
      end if;
    end loop;
  end loop;

  raise exception 'OK: all 241 checks passed';
end $$;
