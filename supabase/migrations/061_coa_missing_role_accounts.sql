-- Adds the COA accounts that roles from 057/060 expect but this database lacked, then binds those roles.
-- Real data: 2130-01 is "Accrued Payroll" and 2140-01 is "Social Security Payable" (category 'liabilities'),
-- so output_vat and retention_payable use new codes 2130-03 and 2140-02. Existing accounts are never changed.
-- Idempotent. Needs 057, 060.
insert into public.chart_of_accounts (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values
  ('2110-01', 'เจ้าหนี้การค้า', 'Accounts Payable - Trade', 'Liability', true, true),
  ('1150-01', 'ภาษีซื้อ', 'Input VAT', 'Asset', true, true),
  ('2120-01', 'ภาษีเงินได้หัก ณ ที่จ่ายค้างจ่าย (ภ.ง.ด. 3)', 'Withholding Tax Payable - PND 3', 'Liability', true, true),
  ('2120-02', 'ภาษีเงินได้หัก ณ ที่จ่ายค้างจ่าย (ภ.ง.ด. 53)', 'Withholding Tax Payable - PND 53', 'Liability', true, true),
  ('2130-03', 'ภาษีขาย', 'Output VAT', 'Liability', true, true),
  ('2140-02', 'เงินประกันผลงานค้างจ่าย', 'Retention Payable', 'Liability', true, true)
on conflict (account_code) do nothing;

insert into public.accounting_account_roles (role_key, label, account_id, required_category)
select r.role_key, r.label, a.id, r.cat
from (values
  ('ap_trade', 'เจ้าหนี้การค้า', '2110-01', 'Liability'),
  ('input_vat', 'ภาษีซื้อ', '1150-01', 'Asset'),
  ('wht_payable_pnd3', 'ภาษีหัก ณ ที่จ่ายค้างจ่าย (ภ.ง.ด.3)', '2120-01', 'Liability'),
  ('wht_payable_pnd53', 'ภาษีหัก ณ ที่จ่ายค้างจ่าย (ภ.ง.ด.53)', '2120-02', 'Liability'),
  ('output_vat', 'ภาษีขาย', '2130-03', 'Liability'),
  ('retention_payable', 'เงินประกันผลงานค้างจ่าย', '2140-02', 'Liability')
) as r(role_key, label, code, cat)
join public.chart_of_accounts a on a.account_code = r.code
  and a.account_category = r.cat and coalesce(a.is_active, true)
on conflict (role_key) do nothing;

notify pgrst, 'reload schema';
