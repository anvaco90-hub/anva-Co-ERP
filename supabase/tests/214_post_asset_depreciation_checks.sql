-- Run in the SQL Editor AFTER 214. Creates test rows and rolls everything back (ends with an "OK" error on purpose).
begin;

do $do$
declare
  v_uid uuid;
  v_no text;
  v_count integer;
  v_ok integer := 0;
begin
  if to_regprocedure('public.post_asset_depreciation(date, date, numeric, integer)') is null then
    raise exception 'ยังไม่ได้รัน migration 214 บนฐานข้อมูลนี้ ให้รันไฟล์ใน supabase/migrations ก่อน';
  end if;
  select id into v_uid from public.profiles where role = 'admin' and is_active limit 1;
  if v_uid is null then raise exception 'ไม่พบผู้ใช้ admin สำหรับทดสอบ'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  v_no := public.post_asset_depreciation(date '1990-01-01', date '1990-12-31', 100, 1);
  if not exists (select 1 from public.journal_entries j where j.entry_no = v_no and j.accounting_status = 'อนุมัติแล้ว'
                  and (select sum(debit) - sum(credit) from public.journal_entry_lines where journal_entry_id = j.id) = 0) then
    raise exception 'FAIL 1: journal not approved or not balanced';
  end if;
  v_ok := v_ok + 1;

  select count(*) into v_count from public.journal_entries;
  begin
    perform public.post_asset_depreciation(date '1990-12-01', date '1991-01-31', 50, 1);
    raise exception 'FAIL 2: overlapping period accepted';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
    v_ok := v_ok + 1;
  end;
  if (select count(*) from public.journal_entries) <> v_count then raise exception 'FAIL 3: stray journal left'; end if;
  v_ok := v_ok + 1;

  perform public.cancel_asset_depreciation_posting((select id from public.asset_depreciation_postings where posting_no = v_no), 'test');
  perform public.post_asset_depreciation(date '1990-01-01', date '1990-12-31', 100, 1);
  v_ok := v_ok + 1;

  if has_function_privilege('anon', 'public.post_asset_depreciation(date, date, numeric, integer)', 'EXECUTE') then
    raise exception 'FAIL 5: anon can run it';
  end if;
  v_ok := v_ok + 1;

  raise exception 'OK: all % checks passed (test data rolled back)', v_ok;
end $do$;

rollback;
