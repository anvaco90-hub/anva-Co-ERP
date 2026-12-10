-- 107: contractor retention (ค่าประกันงาน) on the existing retention_guarantees (010/011).
--   Adds work detail, VAT 7% / WHT 3% switches with stored amounts, bank account, notes.
--   retention_payments: any number of payments; kind 'work' pays the work part, 'retention' releases the held amount.
--   release_date = the date the retention falls due (reminded 30 days ahead in the app).
-- RLS: retention_guarantees keeps its 010 policies; retention_payments reads for any signed-in role, writes for can_write('accounting').
begin;

alter table public.retention_guarantees add column if not exists work_detail text;
alter table public.retention_guarantees add column if not exists vat_enabled boolean not null default false;
alter table public.retention_guarantees add column if not exists wht_enabled boolean not null default true;
alter table public.retention_guarantees add column if not exists vat_amount numeric(15,2) not null default 0;
alter table public.retention_guarantees add column if not exists wht_amount numeric(15,2) not null default 0;
alter table public.retention_guarantees add column if not exists total_amount numeric(15,2) not null default 0;
alter table public.retention_guarantees add column if not exists bank_name text;
alter table public.retention_guarantees add column if not exists bank_account_no text;
alter table public.retention_guarantees add column if not exists notes text;

create table if not exists public.retention_payments (
  id uuid primary key default gen_random_uuid(),
  retention_id uuid not null references public.retention_guarantees(id) on delete cascade,
  kind text not null default 'work' check (kind in ('work', 'retention')),
  pay_date date not null,
  amount numeric(15,2) not null check (amount > 0),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists ix_retention_payments_retention on public.retention_payments (retention_id);

alter table public.retention_payments enable row level security;
drop policy if exists retention_payments_read on public.retention_payments;
create policy retention_payments_read on public.retention_payments
  for select to authenticated using ((select public.get_my_role()) is not null);
drop policy if exists retention_payments_write on public.retention_payments;
create policy retention_payments_write on public.retention_payments
  for all to authenticated
  using ((select public.can_write('accounting'))) with check ((select public.can_write('accounting')));
grant select, insert, update, delete on public.retention_payments to authenticated;

commit;
