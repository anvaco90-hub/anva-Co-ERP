-- 205: post_asset_depreciation(p_start, p_end, p_total, p_asset_count) posts one period in ONE transaction (audit H7).
-- The page created the journal, its lines, the posting row and the approval as four calls, and checked for an
-- earlier posting in the browser only: two users could depreciate one period twice, or leave a stray journal.
-- The exclusion constraint makes overlapping live periods impossible; cancelled periods can be posted again.
-- The amount comes from the page (same calculation as before). Reversal stays in cancel_asset_depreciation_posting (163).
-- Needs 132 and 163. Re-running is safe. Run BEFORE deploying the page that calls it.
-- Rollback: drop function public.post_asset_depreciation(date, date, numeric, integer);
--           alter table public.asset_depreciation_postings drop constraint asset_depreciation_no_overlap;

begin;

do $do$
declare
  v_dups text;
begin
  if exists (select 1 from pg_constraint where conname = 'asset_depreciation_no_overlap') then
    return;
  end if;
  select string_agg(format('%s / %s', a.posting_no, b.posting_no), '; ') into v_dups
    from public.asset_depreciation_postings a
    join public.asset_depreciation_postings b
      on b.id > a.id
     and coalesce(a.status, 'posted') <> 'cancelled' and coalesce(b.status, 'posted') <> 'cancelled'
     and daterange(a.period_start, a.period_end, '[]') && daterange(b.period_start, b.period_end, '[]');
  if v_dups is not null then
    raise exception 'มีงวดค่าเสื่อมราคาที่ทับซ้อนกันอยู่แล้ว ยกเลิกงวดซ้ำก่อน แล้วรันใหม่: %', v_dups;
  end if;
  alter table public.asset_depreciation_postings
    add constraint asset_depreciation_no_overlap
    exclude using gist (daterange(period_start, period_end, '[]') with &&)
    where (coalesce(status, 'posted') <> 'cancelled');
end $do$;

create or replace function public.post_asset_depreciation(p_start date, p_end date, p_total numeric, p_asset_count integer)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_total numeric(15,2) := round(coalesce(p_total, 0), 2);
  v_exp uuid;
  v_acc uuid;
  v_no text;
  v_jv uuid;
begin
  if not coalesce(public.can_write('accounting'), false) then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_start > p_end then raise exception 'ช่วงงวดไม่ถูกต้อง'; end if;
  if v_total <= 0 then raise exception 'ไม่มียอดค่าเสื่อมราคาสำหรับช่วงเวลาที่เลือก'; end if;

  select id into v_exp from chart_of_accounts where account_code = '5240-01';
  select id into v_acc from chart_of_accounts where account_code = '1590-01';
  if v_exp is null or v_acc is null then
    raise exception 'ไม่พบผังบัญชี 5240-01 / 1590-01 จึงยกเลิกการบันทึกค่าเสื่อมราคา';
  end if;

  v_no := public.generate_journal_entry_no(p_end, 'DEP');
  insert into journal_entries (entry_no, entry_date, source_module, reference_type, description, accounting_status)
  values (v_no, p_end, 'manual', 'ADJ', format('บันทึกค่าเสื่อมราคาสินทรัพย์ถาวร งวด %s ถึง %s', p_start, p_end), 'รอดำเนินการ')
  returning id into v_jv;

  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  values (v_jv, v_exp, v_total, 0, format('ค่าเสื่อมราคาสินทรัพย์ (%s รายการ)', coalesce(p_asset_count, 0))),
         (v_jv, v_acc, 0, v_total, format('ค่าเสื่อมราคาสะสม (%s - %s)', p_start, p_end));

  begin
    insert into asset_depreciation_postings (posting_no, period_start, period_end, total_depreciation, asset_count, journal_entry_id, status)
    values (v_no, p_start, p_end, v_total, coalesce(p_asset_count, 0), v_jv, 'posted');
  exception when exclusion_violation then
    raise exception 'ช่วงเวลา % ถึง % มีการบันทึกบัญชีค่าเสื่อมราคาไปแล้ว (กรุณายกเลิกงวดเดิมในแท็บประวัติก่อนหากต้องการคำนวณใหม่)', p_start, p_end;
  end;

  update journal_entries set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now() where id = v_jv;
  return v_no;
end $$;

revoke all on function public.post_asset_depreciation(date, date, numeric, integer) from public, anon;
grant execute on function public.post_asset_depreciation(date, date, numeric, integer) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
