-- Checks for migration 251. Run in the SQL Editor after 251. Needs one active admin user.
-- Expected result: ERROR "OK: all 251 checks passed". Any other message is what failed. Always rolls back.
do $$
declare
  v_uid uuid := (select id from public.profiles where role = 'admin' and is_active limit 1);
  v_other uuid := (select id from public.profiles where role = 'purchasing' and is_active limit 1);
  v_staff uuid;
  v_got text;
begin
  if v_uid is null then raise exception 'SKIP: needs an active admin user'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into site_staff (name) values ('CHECK-251') returning id into v_staff;

  -- 1. the typed order is kept, and a second save in another order replaces it
  perform replace_site_logs('2098-02', (select jsonb_agg(jsonb_build_object('staff_id', v_staff, 'days', d) order by o)
    from unnest(array[7, 2, 9, 1, 5, 3]) with ordinality as t(d, o)));
  select string_agg(days::int::text, ',' order by created_at, id) into v_got from staff_site_logs where staff_id = v_staff;
  if v_got is distinct from '7,2,9,1,5,3' then raise exception 'FAIL 1: order is %', v_got; end if;
  perform replace_site_logs('2098-02', jsonb_build_array(
    jsonb_build_object('staff_id', v_staff, 'days', 6, 'note', ' x '), jsonb_build_object('staff_id', v_staff, 'days', 4, 'note', ' ')));
  select string_agg(days::int || ':' || coalesce(note, '-'), ',' order by created_at, id) into v_got from staff_site_logs where staff_id = v_staff;
  if v_got is distinct from '6:x,4:-' then raise exception 'FAIL 1: second save gave %', v_got; end if;

  -- 2. an empty list clears the month
  perform replace_site_logs('2098-02', '[]');
  if exists (select 1 from staff_site_logs where staff_id = v_staff) then raise exception 'FAIL 2: the month was not cleared'; end if;

  -- 3. a role without the accounting right, and anon, are refused
  if v_other is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
    begin
      perform replace_site_logs('2098-02', '[]');
      raise exception 'FAIL 3: purchasing could save';
    exception when insufficient_privilege then null; end;
  end if;
  if has_function_privilege('anon', 'public.replace_site_logs(text, jsonb)', 'EXECUTE') then raise exception 'FAIL 3: open to anon'; end if;
  raise exception 'OK: all 251 checks passed';
end $$;
