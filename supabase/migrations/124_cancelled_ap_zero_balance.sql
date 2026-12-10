-- 124: an accounts_payable row with status 'cancelled' never keeps a balance
-- Why: after cancelling PO2026-0002 the AP row was 'cancelled' but still showed
--      total_debt = remaining_amount = 23,994.75, so AP aging counted a cancelled PO.
--      102 zeroes AP rows inside cancel_purchase_order, yet the live row came back with its
--      old debt (the writer that sets status 'cancelled' is not in the repo, so the cause is unproven).
--      A row-level trigger fixes it for every writer instead of chasing one.
-- Rows with paid_amount > 0 are left alone: 102 refuses to cancel a PO that still has payments.
-- Idempotent. Applied 102-104 are not edited.
begin;

create or replace function public.ap_cancelled_zero_balance()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'cancelled' and coalesce(new.paid_amount, 0) = 0 then
    new.total_debt := 0;
    new.remaining_amount := 0;
  end if;
  return new;
end $$;

drop trigger if exists trg_ap_cancelled_zero_balance on public.accounts_payable;
create trigger trg_ap_cancelled_zero_balance
  before insert or update on public.accounts_payable
  for each row execute function public.ap_cancelled_zero_balance();

-- backfill rows already cancelled with a balance (e.g. AP-PO2026-0002)
update public.accounts_payable
set total_debt = 0, remaining_amount = 0, updated_at = now()
where status = 'cancelled' and coalesce(paid_amount, 0) = 0
  and (coalesce(total_debt, 0) <> 0 or coalesce(remaining_amount, 0) <> 0);

commit;

notify pgrst, 'reload schema';
