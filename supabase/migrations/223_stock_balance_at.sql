-- 223: the stock that was left at the end of a day, lot by lot, with the balance of account 1140-01 on the same day.
-- The printed stock report reads it. Read only. Needs 222. Run it before the frontend that calls it. Re-running is safe.
-- One jsonb value, because PostgREST cuts a list of rows at 1,000.
-- Days before start_date are incomplete: the ledger of 222 begins there.
-- Rollback: drop function public.stock_balance_at(date);
begin;

create or replace function public.stock_balance_at(p_date date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if public.get_my_role() is null then
    raise exception 'ไม่มีสิทธิ์ดูยอดสต็อก' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'start_date', (select coalesce(min(move_date) filter (where is_opening), min(move_date)) from stock_lot_moves),
    'lots', (
      select coalesce(jsonb_agg(jsonb_build_object('item_id', item_id, 'lot_id', lot_id, 'received_date', received_date,
                                                   'qty', qty, 'value', value) order by item_id, received_date, lot_id), '[]'::jsonb)
      from (
        select item_id, lot_id, min(received_date) as received_date, sum(qty) as qty, sum(amount) as value
        from stock_lot_moves where move_date <= p_date
        group by item_id, lot_id having sum(qty) <> 0 or sum(amount) <> 0
      ) b),
    'gl', case when public.can_write('accounting') then (
      select jsonb_build_object(
        'approved', coalesce(sum(l.debit - l.credit) filter (where j.accounting_status in ('approved', 'อนุมัติแล้ว', 'posted')), 0),
        'pending', coalesce(sum(l.debit - l.credit) filter (where j.accounting_status not in ('approved', 'อนุมัติแล้ว', 'posted')), 0))
      from journal_entry_lines l
      join journal_entries j on j.id = l.journal_entry_id
      join chart_of_accounts a on a.id = l.account_id
      where a.account_code = '1140-01' and j.entry_date <= p_date
        and j.accounting_status not in ('ยกเลิก', 'cancelled')) end);
end $$;

revoke all on function public.stock_balance_at(date) from public, anon;
grant execute on function public.stock_balance_at(date) to authenticated;

commit;

notify pgrst, 'reload schema';
