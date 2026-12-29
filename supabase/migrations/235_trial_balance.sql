-- 235: trial balance for a date range (audit H2). The page "งบทดลอง" reads trial_balance; read only.
--
-- * trial_balance(p_from, p_to): per account the balance before p_from, the debits and credits in the range, and the
--   number of journals still waiting up to p_to. Null p_from = from the first journal, null p_to = no end.
--   Only approved journals count (owner decision 2026-12-29); same approved set as 164 and 223.
--   Lines without an account are returned with a null account, so a gap shows instead of vanishing.
--   Security invoker: the caller's RLS on journals and accounts applies.
--   One jsonb value, because PostgREST cuts a list of rows at 1,000.
-- * view_trial_balance summed lines of waiting and cancelled journals too: the status test sat in a LEFT JOIN.
--   Fixed in place with the same columns. No screen reads it. security_invoker is repeated, because a replace drops it (216).
--
-- Balances run on across years: income and cost accounts start again only after a year-end closing journal.
-- Run it before the frontend that calls it. Re-running is safe.
-- Rollback: drop function public.trial_balance(date, date); the view can stay.
begin;

create or replace function public.trial_balance(p_from date default null, p_to date default null)
returns jsonb
language plpgsql stable security invoker set search_path = public as $$
begin
  if public.get_my_role() is null then
    raise exception 'ไม่มีสิทธิ์ดูงบทดลอง' using errcode = '42501';
  end if;
  if p_from > p_to then
    raise exception 'วันที่เริ่มต้นต้องไม่หลังวันที่สิ้นสุด';
  end if;
  return jsonb_build_object(
    'rows', (
      select coalesce(jsonb_agg(to_jsonb(b) order by b.account_code nulls last), '[]'::jsonb)
      from (
        select a.id as account_id, a.account_code, coalesce(a.account_name_th, a.account_name) as account_name,
               coalesce(sum(l.debit - l.credit) filter (where j.entry_date < p_from), 0) as opening,
               coalesce(sum(l.debit) filter (where p_from is null or j.entry_date >= p_from), 0) as debit,
               coalesce(sum(l.credit) filter (where p_from is null or j.entry_date >= p_from), 0) as credit
        from journal_entries j
        join journal_entry_lines l on l.journal_entry_id = j.id
        left join chart_of_accounts a on a.id = l.account_id
        where j.accounting_status in ('approved', 'อนุมัติแล้ว', 'posted')
          and (p_to is null or j.entry_date <= p_to)
        group by a.id
      ) b
      where b.opening <> 0 or b.debit <> 0 or b.credit <> 0),
    'pending', (
      select count(*) from journal_entries j
      where coalesce(j.accounting_status, '') not in ('approved', 'อนุมัติแล้ว', 'posted', 'ยกเลิก', 'cancelled')
        and (p_to is null or j.entry_date <= p_to)));
end $$;

revoke all on function public.trial_balance(date, date) from public, anon;
grant execute on function public.trial_balance(date, date) to authenticated;

create or replace view public.view_trial_balance with (security_invoker = true) as
select
  coa.id as account_id,
  coa.account_code,
  coalesce(coa.account_name_th, coa.account_name) as account_name_th,
  coalesce(coa.account_category, initcap(coa.account_type)) as account_category,
  coalesce(sum(jel.debit) filter (where je.id is not null), 0) as total_debit,
  coalesce(sum(jel.credit) filter (where je.id is not null), 0) as total_credit,
  case
    when coalesce(coa.account_category, initcap(coa.account_type)) in ('Asset', 'Expense')
      then coalesce(sum(jel.debit - jel.credit) filter (where je.id is not null), 0)
    else coalesce(sum(jel.credit - jel.debit) filter (where je.id is not null), 0)
  end as net_balance
from chart_of_accounts coa
left join journal_entry_lines jel on jel.account_id = coa.id
left join journal_entries je on je.id = jel.journal_entry_id and je.accounting_status in ('approved', 'อนุมัติแล้ว', 'posted')
where coalesce(coa.is_active, true) = true
group by coa.id, coa.account_code, coa.account_name_th, coa.account_name, coa.account_category, coa.account_type
order by coa.account_code;

commit;

notify pgrst, 'reload schema';
