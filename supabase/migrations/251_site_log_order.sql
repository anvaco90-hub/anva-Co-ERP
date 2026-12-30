-- 251: replace_site_logs keeps the order the rows were typed in.
-- All rows of one save got the same created_at (now()), so nothing recorded their order and the list could swap after a
-- save. Each row now gets created_at one microsecond after the row before it; the page sorts by it.
-- Same body as 221 otherwise. Needs 221. Any order with the frontend. Re-running is safe; rows saved earlier are not changed.
-- Rollback: run 221 again.
begin;

create or replace function public.replace_site_logs(p_month text, p_rows jsonb)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์บันทึกวันลงหน้างาน' using errcode = '42501';
  end if;
  -- two saves of the same month at the same time would both insert, and double the days
  perform pg_advisory_xact_lock(hashtextextended('site_logs:' || p_month, 0));
  delete from staff_site_logs where month = p_month;
  -- site-log-order-251
  insert into staff_site_logs (staff_id, month, project_id, days, note, created_at)
  select (r->>'staff_id')::uuid, p_month, (r->>'project_id')::uuid, (r->>'days')::numeric, nullif(btrim(r->>'note'), ''),
         now() + n * interval '1 microsecond'
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) with ordinality as t(r, n);
end $$;

revoke all on function public.replace_site_logs(text, jsonb) from public, anon;
grant execute on function public.replace_site_logs(text, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
