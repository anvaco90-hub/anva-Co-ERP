-- 240 (was 236 on branch fix-project-date): daily labor lines paid by the hour, with the worker's position and job detail.
--
-- * daily_labor_lines.position / work_detail: what the worker is and what was done.
-- * daily_labor_lines.pay_unit: 'day' (default, every existing row) or 'hour'. daily_rate is the rate per pay_unit.
-- * daily_labor_lines.hours: hours paid; only on 'hour' lines.
-- * save_daily_labor_sheet: same as 188 plus the four line keys. A line without pay_unit is a day line.
-- * Access: the existing daily_labor_lines policies (105) cover the new columns.
--
-- Idempotent; changes no existing row. Run dev, then preview, then production (back up first).
-- Rollback: re-run 188, then
--   alter table public.daily_labor_lines drop column position, drop column work_detail, drop column pay_unit, drop column hours;

begin;

alter table public.daily_labor_lines
  add column if not exists position text,
  add column if not exists work_detail text,
  add column if not exists pay_unit text not null default 'day',
  add column if not exists hours numeric(7,2);

do $do$
begin
  if not exists (select 1 from pg_constraint where conname = 'daily_labor_lines_pay_unit_check') then
    alter table public.daily_labor_lines
      add constraint daily_labor_lines_pay_unit_check
      check (pay_unit = 'day' or (pay_unit = 'hour' and coalesce(hours, 0) > 0));
  end if;
end $do$;

create or replace function public.save_daily_labor_sheet(p_sheet_id uuid, p_header jsonb, p_lines jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb);
  v_id uuid := p_sheet_id;
  v_status text := coalesce(nullif(h->>'status', ''), 'ร่าง');
  l jsonb;
  i int := 0;
begin
  if not public.can_write('expenses') then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  if coalesce(btrim(h->>'title'), '') = '' then raise exception 'กรุณาระบุชื่อรายการ'; end if;
  if v_status not in ('ร่าง', 'จ่ายแล้ว', 'ยกเลิก') then raise exception 'สถานะไม่ถูกต้อง'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'ต้องมีอย่างน้อย 1 รายการ';
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    if coalesce(btrim(l->>'worker_name'), '') = '' then raise exception 'กรุณาระบุชื่อทุกรายการ'; end if;
    if coalesce((l->>'daily_rate')::numeric, 0) <= 0 then raise exception 'อัตราค่าแรงต้องมากกว่า 0'; end if;
    if coalesce(nullif(l->>'pay_unit', ''), 'day') not in ('day', 'hour') then raise exception 'หน่วยค่าแรงไม่ถูกต้อง'; end if;
    if l->>'pay_unit' = 'hour' and coalesce(nullif(l->>'hours', '')::numeric, 0) <= 0 then raise exception 'จำนวนชั่วโมงต้องมากกว่า 0'; end if;
    if (l->>'end_date')::date < (l->>'start_date')::date then raise exception 'วันที่เริ่ม-สิ้นสุดไม่ถูกต้อง'; end if;
  end loop;

  if v_id is null then
    insert into daily_labor_sheets (title, lead_name, lead_bank_name, lead_bank_account_no, notes, status, paid_date, wht_rate)
    values (btrim(h->>'title'), nullif(btrim(h->>'lead_name'), ''), nullif(btrim(h->>'lead_bank_name'), ''),
            nullif(btrim(h->>'lead_bank_account_no'), ''), nullif(btrim(h->>'notes'), ''), v_status,
            nullif(h->>'paid_date', '')::date, coalesce((h->>'wht_rate')::numeric, 0))
    returning id into v_id;
  else
    perform 1 from daily_labor_sheets where id = v_id for update;
    if not found then raise exception 'ไม่พบรายการค่าแรง'; end if;
    update daily_labor_sheets set
      title = btrim(h->>'title'),
      lead_name = nullif(btrim(h->>'lead_name'), ''),
      lead_bank_name = nullif(btrim(h->>'lead_bank_name'), ''),
      lead_bank_account_no = nullif(btrim(h->>'lead_bank_account_no'), ''),
      notes = nullif(btrim(h->>'notes'), ''),
      status = v_status,
      paid_date = case when h ? 'paid_date' then nullif(h->>'paid_date', '')::date else paid_date end,
      wht_rate = case when h ? 'wht_rate' then coalesce((h->>'wht_rate')::numeric, 0) else wht_rate end,
      updated_at = now()
    where id = v_id;
    delete from daily_labor_lines where sheet_id = v_id;
  end if;

  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    insert into daily_labor_lines (sheet_id, seq, worker_name, project_id, start_date, end_date, days, daily_rate, amount, pay_via_lead, note,
                                   position, work_detail, pay_unit, hours)
    values (v_id, i, btrim(l->>'worker_name'), nullif(l->>'project_id', '')::uuid, (l->>'start_date')::date, (l->>'end_date')::date,
            nullif(l->>'days', '')::numeric, (l->>'daily_rate')::numeric, coalesce((l->>'amount')::numeric, 0),
            coalesce((l->>'pay_via_lead')::boolean, false), nullif(btrim(l->>'note'), ''),
            nullif(btrim(l->>'position'), ''), nullif(btrim(l->>'work_detail'), ''), coalesce(nullif(l->>'pay_unit', ''), 'day'),
            case when l->>'pay_unit' = 'hour' then (l->>'hours')::numeric end);
  end loop;
  return v_id;
end;
$$;

revoke execute on function public.save_daily_labor_sheet(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_daily_labor_sheet(uuid, jsonb, jsonb) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
