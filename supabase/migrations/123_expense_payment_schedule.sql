-- 123 (was 104): credit expense payment schedule + reminder channel.
--   * expenses.pay_reminder: which reminder rule applies (cheque 14/7 days, transfer 7/3, contractor 3/0).
--   * expense_payment_schedules: planned installments (due date + amount). Payments fill them in seq order;
--     nothing here moves money or journals, so it is a plan only.
-- RLS follows 080: read for any signed-in role, write for can_write('expenses').
begin;

alter table public.expenses add column if not exists pay_reminder text;
alter table public.expenses drop constraint if exists expenses_pay_reminder_check;
alter table public.expenses add constraint expenses_pay_reminder_check
  check (pay_reminder is null or pay_reminder in ('cheque', 'transfer', 'contractor'));

create table if not exists public.expense_payment_schedules (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses(id) on delete cascade,
  seq int not null,
  due_date date not null,
  amount numeric(15,2) not null check (amount > 0),
  note text,
  created_at timestamptz not null default now(),
  unique (expense_id, seq)
);
create index if not exists ix_expense_payment_schedules_due on public.expense_payment_schedules (due_date);

alter table public.expense_payment_schedules enable row level security;
drop policy if exists expense_payment_schedules_read on public.expense_payment_schedules;
create policy expense_payment_schedules_read on public.expense_payment_schedules
  for select to authenticated using ((select public.get_my_role()) is not null);
drop policy if exists expense_payment_schedules_write on public.expense_payment_schedules;
create policy expense_payment_schedules_write on public.expense_payment_schedules
  for all to authenticated
  using ((select public.can_write('expenses'))) with check ((select public.can_write('expenses')));

grant select, insert, update, delete on public.expense_payment_schedules to authenticated;

commit;
