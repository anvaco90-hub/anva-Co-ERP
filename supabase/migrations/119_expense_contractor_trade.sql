-- Migration 119: contractor type on credit expenses paid to a contractor (pay_reminder = 'contractor').
--   expenses.contractor_trade: 'โยธา' (civil) or 'โซล่าเซลล์' (solar).
begin;
alter table public.expenses add column if not exists contractor_trade text;
alter table public.expenses drop constraint if exists expenses_contractor_trade_check;
alter table public.expenses add constraint expenses_contractor_trade_check
  check (contractor_trade is null or contractor_trade in ('โยธา', 'โซล่าเซลล์'));
commit;
