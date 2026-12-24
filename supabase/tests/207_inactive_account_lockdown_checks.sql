-- Run in the SQL Editor AFTER 207. Acts as a signed-in stranger, then an admin; rolls everything back (ends with "OK" error).
begin;

do $do$
declare
  v_uid uuid;
  v_sql text;
  v_rows bigint;
  v_ok integer := 0;
begin
  if to_regprocedure('public.assert_active_user()') is null then
    raise exception 'ยังไม่ได้รัน migration 207 บนฐานข้อมูลนี้ ให้รันไฟล์ใน supabase/migrations ก่อน';
  end if;
  select id into v_uid from public.profiles where role = 'admin' and is_active limit 1;
  if v_uid is null then raise exception 'ไม่พบผู้ใช้ admin สำหรับทดสอบ'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  set local role authenticated;

  foreach v_sql in array array['view_general_ledger', 'view_trial_balance', 'project_purchasing_summary'] loop
    if to_regclass('public.' || v_sql) is null then continue; end if;
    begin
      execute format('select count(*) from public.%I', v_sql) into v_rows;
    exception when insufficient_privilege then
      v_rows := 0;
    end;
    if v_rows > 0 then raise exception 'FAIL: stranger reads % rows from %', v_rows, v_sql; end if;
    v_ok := v_ok + 1;
  end loop;

  foreach v_sql in array array[
    'select public.next_monthly_doc_no(''T207'', current_date)',
    'select public.generate_journal_entry_no(current_date, ''T207'')',
    'select * from public.document_links(''PO'', gen_random_uuid())',
    'select public.next_doc_no(''T207'')'
  ] loop
    begin
      execute v_sql;
      raise exception 'FAIL: stranger allowed: %', v_sql;
    exception when others then
      if sqlerrm like 'FAIL%' then raise; end if;
      if sqlstate <> '42501' then raise exception 'FAIL: refused for another reason (%): %', sqlerrm, v_sql; end if;
      v_ok := v_ok + 1;
    end;
  end loop;

  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  perform public.next_monthly_doc_no('T207', current_date);
  perform public.generate_journal_entry_no(current_date, 'T207');
  select count(*) into v_rows from public.view_general_ledger;
  v_ok := v_ok + 1;

  reset role;
  raise exception 'OK: all % checks passed, admin sees % ledger rows (test data rolled back)', v_ok, v_rows;
end $do$;

rollback;
