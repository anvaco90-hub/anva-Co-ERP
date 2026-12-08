-- confirm_stock_issue / approve_stock_issue / adjust_stock look up account 5110-01 by code and skip the
-- journal entry without an error when it is missing. Migrations 003 and 012 seed it, but the live database
-- did not have it. Office issues use 5230-01 if present and fall back to 5110-01.
-- Safe to run again: an existing 5110-01, renamed or not, is left as it is.
insert into public.chart_of_accounts
  (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values
  ('5110-01', 'ต้นทุนวัสดุก่อสร้างและอุปกรณ์', 'Cost of Materials and Equipment', 'Expense', true, true)
on conflict (account_code) do nothing;
