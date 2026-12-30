-- Was numbered 171 until 2026-12-23 (another branch used the same number). Markers in the live functions keep 171.
-- 198: expense accounts that exist on dev but were missing on preview (5260-01 is in no earlier migration).
-- Existing codes are left untouched. Idempotent.
begin;

insert into chart_of_accounts
  (account_code, account_name_th, account_name_en, account_category, is_active, is_system_default)
values
  ('5140-01', 'ต้นทุนค่าเช่าเครื่องจักรและยานพาหนะโครงการ', 'Machinery & Equipment Rental', 'Expense', true, false),
  ('5230-01', 'ค่าสาธารณูปโภค ค่าโทรศัพท์ และอินเทอร์เน็ต', 'Utilities', 'Expense', true, false),
  ('5250-01', 'ค่าธรรมเนียมธนาคารและค่าที่ปรึกษา', 'Bank & Professional Fees', 'Expense', true, false),
  ('5260-01', 'ค่าซ่อมแซมและบำรุงรักษา', 'Repair & Maintenance', 'Expense', true, false)
on conflict (account_code) do nothing;

commit;
