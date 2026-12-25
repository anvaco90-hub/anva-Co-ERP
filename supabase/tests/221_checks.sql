-- Checks for migration 221. Run in the SQL Editor after 221. Needs one active admin user.
-- Expected result: ERROR "OK: all 221 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_other uuid := (select id from public.profiles where role = 'purchasing' and is_active limit 1);
  v_staff uuid;
  v_days text;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into site_staff (name) values ('CHECK-221') returning id into v_staff;

  -- 1. a save replaces its own month only
  perform replace_site_logs('2098-01', jsonb_build_array(jsonb_build_object('staff_id', v_staff, 'days', 9)));
  perform replace_site_logs('2098-02', jsonb_build_array(jsonb_build_object('staff_id', v_staff, 'days', 3)));
  perform replace_site_logs('2098-02', jsonb_build_array(
    jsonb_build_object('staff_id', v_staff, 'project_id', null, 'days', 4.5, 'note', ' '),
    jsonb_build_object('staff_id', v_staff, 'days', 6, 'note', 'x')));
  select string_agg(month || ':' || days || ':' || coalesce(note, '-'), ',' order by month, days) into v_days
    from staff_site_logs where staff_id = v_staff;
  if v_days is distinct from '2098-01:9.0:-,2098-02:4.5:-,2098-02:6.0:x' then raise exception 'FAIL 1: wrong rows (%)', v_days; end if;

  -- 2. a bad row keeps the old ones
  begin
    perform replace_site_logs('2098-02', jsonb_build_array(
      jsonb_build_object('staff_id', v_staff, 'days', 1), jsonb_build_object('staff_id', v_staff, 'days', 32)));
    raise exception 'FAIL 2: 32 days were saved';
  exception when check_violation then null; end;
  if (select sum(days) from staff_site_logs where staff_id = v_staff and month = '2098-02') is distinct from 10.5 then
    raise exception 'FAIL 2: the old rows are gone';
  end if;

  -- 3. an empty list clears the month
  perform replace_site_logs('2098-02', '[]');
  if exists (select 1 from staff_site_logs where staff_id = v_staff and month = '2098-02') then raise exception 'FAIL 3: the month was not cleared'; end if;

  -- 4. a role without the accounting right, and anon, are refused
  if v_other is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
    begin
      perform replace_site_logs('2098-01', '[]');
      raise exception 'FAIL 4: purchasing could save';
    exception when insufficient_privilege then null; end;
  end if;
  if has_function_privilege('anon', 'public.replace_site_logs(text, jsonb)', 'EXECUTE') then raise exception 'FAIL 4: open to anon'; end if;
  raise exception 'OK: all 221 checks passed';
end $$;
