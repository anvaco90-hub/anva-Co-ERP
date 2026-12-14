-- Accounts that the module journals post to (site allocation, daily labor, fleet card, retention)
-- but the live chart does not have. Rows copied from 003. Data only; safe to run again.
begin;

insert into public.chart_of_accounts (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values
  ('2110-02', 'เจ้าหนี้ผู้รับเหมาช่วงและบริการ', 'Subcontractor Accounts Payable', 'Liability', true, true),
  ('5120-01', 'ต้นทุนค่าแรงงานก่อสร้างและหน้างาน', 'Direct Construction Labor Cost', 'Expense', true, true),
  ('5130-01', 'ต้นทุนค่าจ้างผู้รับเหมาช่วง', 'Subcontractor Cost', 'Expense', true, true),
  ('5210-01', 'เงินเดือนและค่าตอบแทนพนักงาน', 'Salaries and Employee Benefits', 'Expense', true, true),
  ('5220-01', 'ค่าน้ำมันเชื้อเพลิงและค่าเดินทาง (Fleet Card)', 'Fuel & Traveling Expenses', 'Expense', true, true)
on conflict (account_code) do nothing;

commit;

-- Check: expect 5 rows.
-- select account_code, account_name_th, account_category, is_active from public.chart_of_accounts
-- where account_code in ('2110-02', '5120-01', '5130-01', '5210-01', '5220-01') order by 1;
