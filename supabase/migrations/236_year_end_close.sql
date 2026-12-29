-- 236: year-end closing. One journal moves the income and cost accounts of a calendar year into 3210-01.
-- Owner decision 2026-12-29: straight into 3210-01, made by the system when accounting presses the button.
--
-- * close_fiscal_year(p_year): approved journal dated 31 December, source_key 'CLOSE:<year>:<n>'. Refused while the year
--   still runs, while journals of the year wait for approval, when an earlier year is still open, or when it is closed already.
-- * reopen_fiscal_year(p_year, p_reason): reverses that journal (source_key 'REV:<id>', also 31 December), latest year first.
--   Nothing is deleted, so both stay in the books. After a correction the year is closed again.
-- * fiscal_year_status(): per year the income, cost and profit without closing journals, what waits, and who closed it.
--   leftover <> 0 on a closed year = a journal was added after the closing: reopen and close again.
-- * _closing_journals(): the closing journals and their reversals.
--
-- Income = codes 4xxx, cost = 5xxx and up. Not account_category: hand-made accounts hold other spellings ('expenses' on dev).
-- The period lock (165) applies: with December locked, unlock it, close, then lock it again.
-- Rights: accounting and management (can_write('accounting')), admin as everywhere.
-- Run it before the frontend that calls it. Changes no existing row. Re-running is safe.
-- Rollback: drop function public.close_fiscal_year(int), public.reopen_fiscal_year(int, text), public.fiscal_year_status(), public._closing_journals();
begin;

create or replace function public._closing_journals()
returns table (id uuid, year int, is_active boolean)
language sql stable security definer set search_path = public as $$
  with c as (
    select j.id, split_part(j.source_key, ':', 2)::int as year, r.id as rev_id
    from journal_entries j
    left join journal_entries r on r.source_key = 'REV:' || j.id
    where j.source_key ~ '^CLOSE:[0-9]{4}:'
  )
  select c.id, c.year, c.rev_id is null from c
  union all
  select c.rev_id, c.year, false from c where c.rev_id is not null;
$$;
revoke all on function public._closing_journals() from public, anon, authenticated;

create or replace function public.close_fiscal_year(p_year int)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_end date := make_date(p_year, 12, 31);
  v_equity uuid;
  v_jv uuid;
  v_no text;
  v_n int;
  v_net numeric(15,2);
begin
  if not coalesce(public.can_write('accounting'), false) then
    raise exception 'ไม่มีสิทธิ์ปิดบัญชี' using errcode = '42501';
  end if;
  if p_year is null then raise exception 'กรุณาระบุปีที่จะปิด'; end if;
  perform pg_advisory_xact_lock(hashtext('fiscal_year_close'));

  if v_end >= (now() at time zone 'Asia/Bangkok')::date then
    raise exception 'ปิดบัญชีปี % ได้ตั้งแต่วันที่ 1 มกราคม %', p_year + 543, p_year + 544;
  end if;
  if exists (select 1 from _closing_journals() c where c.year = p_year and c.is_active) then
    raise exception 'ปิดบัญชีปี % แล้ว', p_year + 543;
  end if;
  if exists (select 1 from _closing_journals() c where c.year > p_year and c.is_active) then
    raise exception 'ปีหลังจากปี % ปิดบัญชีไปแล้ว ให้ยกเลิกการปิดปีหลังก่อน', p_year + 543;
  end if;
  select count(*) into v_n from journal_entries
   where entry_date between make_date(p_year, 1, 1) and v_end
     and coalesce(accounting_status, '') not in ('approved', 'อนุมัติแล้ว', 'posted', 'ยกเลิก', 'cancelled');
  if v_n > 0 then
    raise exception 'ยังมี JV ของปี % รออนุมัติ % ใบ ให้อนุมัติหรือยกเลิกก่อนปิดบัญชี', p_year + 543, v_n;
  end if;
  if exists (
    select 1 from journal_entry_lines l
    join journal_entries j on j.id = l.journal_entry_id
    join chart_of_accounts a on a.id = l.account_id
    where j.entry_date < make_date(p_year, 1, 1) and j.accounting_status in ('approved', 'อนุมัติแล้ว', 'posted')
      and a.account_code ~ '^[4-9]'
    group by a.id having sum(l.debit - l.credit) <> 0
  ) then
    raise exception 'ปีก่อนปี % ยังไม่ปิดบัญชี ให้ปิดปีเก่าก่อน', p_year + 543;
  end if;
  select id into v_equity from chart_of_accounts where account_code = '3210-01' and coalesce(is_active, true);
  if v_equity is null then raise exception 'ไม่พบบัญชี 3210-01 ที่เปิดใช้งาน จึงปิดบัญชีไม่ได้'; end if;

  v_no := public.generate_journal_entry_no(v_end, 'JV');
  select count(*) + 1 into v_n from journal_entries where source_key like 'CLOSE:' || p_year || ':%';
  insert into journal_entries (entry_no, entry_date, source_module, reference_type, description, accounting_status, source_key, created_by)
  values (v_no, v_end, 'manual', 'MANUAL', 'ปิดบัญชีสิ้นปี ' || (p_year + 543), 'รอดำเนินการ', 'CLOSE:' || p_year || ':' || v_n, auth.uid())
  returning id into v_jv;

  -- the opposite of each account's balance
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  select v_jv, b.id, greatest(-b.net, 0), greatest(b.net, 0), 'ปิดบัญชีสิ้นปี ' || (p_year + 543)
  from (
    select a.id, sum(l.debit - l.credit) as net
    from journal_entry_lines l
    join journal_entries j on j.id = l.journal_entry_id
    join chart_of_accounts a on a.id = l.account_id
    where j.entry_date <= v_end and j.accounting_status in ('approved', 'อนุมัติแล้ว', 'posted')
      and a.account_code ~ '^[4-9]'
    group by a.id
  ) b where b.net <> 0;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'ปี % ไม่มียอดรายได้หรือค่าใช้จ่ายให้ปิด', p_year + 543; end if;

  select sum(debit - credit) into v_net from journal_entry_lines where journal_entry_id = v_jv; -- profit > 0
  if v_net <> 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
    values (v_jv, v_equity, greatest(-v_net, 0), greatest(v_net, 0),
            case when v_net > 0 then 'กำไรสุทธิปี ' else 'ขาดทุนสุทธิปี ' end || (p_year + 543));
  end if;
  update journal_entries set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now() where id = v_jv;
  return v_no;
end $$;

create or replace function public.reopen_fiscal_year(p_year int, p_reason text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_orig journal_entries%rowtype;
  v_rev uuid;
  v_no text;
begin
  if not coalesce(public.can_write('accounting'), false) then
    raise exception 'ไม่มีสิทธิ์ยกเลิกการปิดบัญชี' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิกปิดบัญชี'; end if;
  perform pg_advisory_xact_lock(hashtext('fiscal_year_close'));

  select j.* into v_orig from journal_entries j join _closing_journals() c on c.id = j.id where c.year = p_year and c.is_active;
  if not found then raise exception 'ปี % ยังไม่ได้ปิดบัญชี', p_year + 543; end if;
  if exists (select 1 from _closing_journals() c where c.year > p_year and c.is_active) then
    raise exception 'ปีหลังจากปี % ปิดบัญชีไปแล้ว ให้ยกเลิกการปิดปีหลังก่อน', p_year + 543;
  end if;

  v_no := public.generate_journal_entry_no(v_orig.entry_date, 'JV');
  insert into journal_entries (entry_no, entry_date, source_module, reference_type, description, accounting_status, source_key, created_by)
  values (v_no, v_orig.entry_date, 'manual', 'MANUAL', 'กลับรายการ ' || v_orig.entry_no || ': ' || trim(p_reason), 'รอดำเนินการ', 'REV:' || v_orig.id, auth.uid())
  returning id into v_rev;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  select v_rev, account_id, credit, debit, 'กลับรายการ ' || coalesce(line_description, '') from journal_entry_lines where journal_entry_id = v_orig.id;
  update journal_entries set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now() where id = v_rev;
  perform public.audit_note('journal_entries', v_orig.id, 'REVERSE', v_orig.entry_no, trim(p_reason));
  return v_no;
end $$;

create or replace function public.fiscal_year_status()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if public.get_my_role() is null then
    raise exception 'ไม่มีสิทธิ์ดูการปิดบัญชี' using errcode = '42501';
  end if;
  return (
    with closing as (select * from _closing_journals()),
    pl as (
      select extract(year from j.entry_date)::int as y, a.account_code ~ '^4' as is_income,
             l.credit - l.debit as net, exists (select 1 from closing c where c.id = j.id) as is_closing
      from journal_entry_lines l
      join journal_entries j on j.id = l.journal_entry_id
      join chart_of_accounts a on a.id = l.account_id
      where j.accounting_status in ('approved', 'อนุมัติแล้ว', 'posted')
        and a.account_code ~ '^[4-9]'
    ),
    years as (
      select distinct extract(year from entry_date)::int as y from journal_entries
      where coalesce(accounting_status, '') not in ('ยกเลิก', 'cancelled')
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'year', y.y,
      'income', (select coalesce(sum(net), 0) from pl where pl.y = y.y and is_income and not is_closing),
      'cost', (select coalesce(-sum(net), 0) from pl where pl.y = y.y and not is_income and not is_closing),
      'leftover', (select coalesce(sum(net), 0) from pl where pl.y = y.y),
      'pending', (select count(*) from journal_entries j where extract(year from j.entry_date) = y.y
                   and coalesce(j.accounting_status, '') not in ('approved', 'อนุมัติแล้ว', 'posted', 'ยกเลิก', 'cancelled')),
      'ended', make_date(y.y, 12, 31) < (now() at time zone 'Asia/Bangkok')::date,
      'closing', (select jsonb_build_object('entry_no', j.entry_no, 'at', j.approved_at, 'by', p.full_name)
                  from closing c join journal_entries j on j.id = c.id left join profiles p on p.id = j.approved_by
                  where c.year = y.y and c.is_active)
    ) order by y.y desc), '[]'::jsonb)
    from years y);
end $$;

revoke all on function public.close_fiscal_year(int), public.reopen_fiscal_year(int, text), public.fiscal_year_status() from public, anon;
grant execute on function public.close_fiscal_year(int), public.reopen_fiscal_year(int, text), public.fiscal_year_status() to authenticated;

commit;

notify pgrst, 'reload schema';
