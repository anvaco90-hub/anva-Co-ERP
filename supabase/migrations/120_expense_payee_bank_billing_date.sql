-- Migration 120: on credit expenses, the payee's bank account and the billing (ใบวางบิล / ใบแจ้งหนี้) date.
begin;
alter table public.expenses add column if not exists payee_bank_name text;
alter table public.expenses add column if not exists payee_bank_account_no text;
alter table public.expenses add column if not exists billing_date date;
commit;
