-- 188: save_daily_labor_sheet(p_sheet_id, p_header, p_lines) saves a daily labor sheet in ONE transaction (audit H6).
-- DailyLaborPage saved the header, deleted every line, then inserted the new ones as three calls. A failure after the
-- delete left a sheet marked 'จ่ายแล้ว' with 0 lines, so its labor cost (LABOR journal and project cost) disappeared.
-- Now the sheet row is locked, the header written, the lines replaced and all of it rolled back together on any error.
-- p_header keys: title, lead_name, lead_bank_name, lead_bank_account_no, notes, status, paid_date, wht_rate. paid_date and
-- wht_rate change only when the key is present (the page omits them when unset, as before).
-- Line amounts come from the page (lineAmount in src/lib/dailyLabor.js: working days rule); only structure is checked here.
-- Role: can_write('expenses'), the same gate as the table policy (105). Re-running is safe.
begin;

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
    if coalesce((l->>'daily_rate')::numeric, 0) <= 0 then raise exception 'ค่าแรงต่อวันต้องมากกว่า 0'; end if;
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
    insert into daily_labor_lines (sheet_id, seq, worker_name, project_id, start_date, end_date, days, daily_rate, amount, pay_via_lead, note)
    values (v_id, i, btrim(l->>'worker_name'), nullif(l->>'project_id', '')::uuid, (l->>'start_date')::date, (l->>'end_date')::date,
            nullif(l->>'days', '')::numeric, (l->>'daily_rate')::numeric, coalesce((l->>'amount')::numeric, 0),
            coalesce((l->>'pay_via_lead')::boolean, false), nullif(btrim(l->>'note'), ''));
  end loop;
  return v_id;
end;
$$;

revoke execute on function public.save_daily_labor_sheet(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_daily_labor_sheet(uuid, jsonb, jsonb) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
