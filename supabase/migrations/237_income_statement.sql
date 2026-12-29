-- 237: income statement for a date range (audit H2). The page "งบกำไรขาดทุน" reads income_statement; read only.
-- The balance sheet needs no SQL of its own: it reads trial_balance (235).
--
-- * income_statement(p_from, p_to): credit - debit per income and cost account (codes 4xxx and up, same rule as 236), and
--   the number of journals still waiting inside the range. Null p_from = from the first journal, null p_to = no end.
--   Only approved journals count, as in 235.
--   Year-end closing journals and their reversals (236) are left out: with them a closed year would show zero.
--   Ordinary reversals stay in.
--   Security definer, because _closing_journals() is closed to users; every role may read journals already.
-- Needs 236. Run it before the frontend that calls it. Changes no row. Re-running is safe.
-- Rollback: drop function public.income_statement(date, date);
begin;

create or replace function public.income_statement(p_from date default null, p_to date default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if public.get_my_role() is null then
    raise exception 'ไม่มีสิทธิ์ดูงบกำไรขาดทุน' using errcode = '42501';
  end if;
  if p_from > p_to then
    raise exception 'วันที่เริ่มต้นต้องไม่หลังวันที่สิ้นสุด';
  end if;
  return jsonb_build_object(
    'rows', (
      select coalesce(jsonb_agg(to_jsonb(b) order by b.account_code), '[]'::jsonb)
      from (
        select a.id as account_id, a.account_code, coalesce(a.account_name_th, a.account_name) as account_name,
               sum(l.credit - l.debit) as amount
        from journal_entries j
        join journal_entry_lines l on l.journal_entry_id = j.id
        join chart_of_accounts a on a.id = l.account_id
        where j.accounting_status in ('approved', 'อนุมัติแล้ว', 'posted')
          and a.account_code ~ '^[4-9]'
          and (p_from is null or j.entry_date >= p_from)
          and (p_to is null or j.entry_date <= p_to)
          and not exists (select 1 from _closing_journals() c where c.id = j.id)
        group by a.id
      ) b
      where b.amount <> 0),
    'pending', (
      select count(*) from journal_entries j
      where coalesce(j.accounting_status, '') not in ('approved', 'อนุมัติแล้ว', 'posted', 'ยกเลิก', 'cancelled')
        and (p_from is null or j.entry_date >= p_from)
        and (p_to is null or j.entry_date <= p_to)));
end $$;

revoke all on function public.income_statement(date, date) from public, anon;
grant execute on function public.income_statement(date, date) to authenticated;

commit;

notify pgrst, 'reload schema';
