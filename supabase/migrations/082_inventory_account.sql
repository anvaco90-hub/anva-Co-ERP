-- The goods receipt functions look up account 1140-01 by code and skip the journal entry without an error
-- when it is missing. Migrations 003 and 012 seed it, but the live database did not have it.
-- Safe to run again: an existing 1140-01, renamed or not, is left as it is.
insert into public.chart_of_accounts
  (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values
  ('1140-01', 'สินค้า/วัสดุก่อสร้างคงเหลือ', 'Inventory - Construction Materials', 'Asset', true, true)
on conflict (account_code) do nothing;
