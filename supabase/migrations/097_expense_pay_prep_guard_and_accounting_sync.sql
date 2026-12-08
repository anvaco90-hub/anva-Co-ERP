-- 097: an EXP waiting in a PAY preparation cannot be cancelled,
--      and approving (or un-approving) its journal updates expenses.accounting_status.
begin;

-- a trigger, not a check inside cancel_expense: the PO cancel/delete triggers (096) update expenses directly
create or replace function public.expense_block_cancel_in_pay_prep()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_no text;
begin
  select p.pay_no into v_no
  from payment_preparation_items i
  join payment_preparations p on p.id = i.payment_preparation_id
  where i.expense_id = new.id and p.status in ('รอดำเนินการ', 'อนุมัติแล้ว')
  limit 1;
  if v_no is not null then
    raise exception 'EXP % อยู่ในใบเตรียมจ่าย % ให้ยกเลิกใบเตรียมจ่ายก่อน', new.expense_no, v_no;
  end if;
  return new;
end $$;
revoke all on function public.expense_block_cancel_in_pay_prep() from public, anon, authenticated;

drop trigger if exists trg_expense_block_cancel_in_pay_prep on public.expenses;
create trigger trg_expense_block_cancel_in_pay_prep
  before update of status on public.expenses
  for each row when (new.status = 'ยกเลิก' and old.status is distinct from 'ยกเลิก')
  execute function public.expense_block_cancel_in_pay_prep();

-- cancellation is not mirrored: cancel_expense sets the EXP itself
create or replace function public.expense_sync_accounting_status()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update expenses set accounting_status = new.accounting_status
  where journal_entry_id = new.id and status is distinct from 'ยกเลิก';
  return new;
end $$;
revoke all on function public.expense_sync_accounting_status() from public, anon, authenticated;

drop trigger if exists trg_expense_sync_accounting on public.journal_entries;
create trigger trg_expense_sync_accounting
  after update of accounting_status on public.journal_entries
  for each row when (new.accounting_status in ('รอดำเนินการ', 'อนุมัติแล้ว')
                     and old.accounting_status is distinct from new.accounting_status)
  execute function public.expense_sync_accounting_status();

-- backfill journals approved before this migration
update public.expenses e set accounting_status = j.accounting_status
from public.journal_entries j
where j.id = e.journal_entry_id
  and e.status is distinct from 'ยกเลิก'
  and j.accounting_status in ('รอดำเนินการ', 'อนุมัติแล้ว')
  and e.accounting_status is distinct from j.accounting_status;

commit;
