-- Accounts the sales billing chain (050/051, CreditNoteModal, company bank/cash pickers) posts to.
-- Some databases were created without the 003/012 chart seed. Insert-only: existing rows are never changed.
insert into public.chart_of_accounts (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values
  ('1110-01', 'เงินสดในมือ', 'Cash on Hand', 'Asset', true, true),
  ('1110-02', 'เงินฝากกระแสรายวัน/ออมทรัพย์ ธนาคารกสิกรไทย', 'Bank Account - KBANK', 'Asset', true, true),
  ('1110-03', 'เงินฝากกระแสรายวัน/ออมทรัพย์ ธนาคารไทยพาณิชย์', 'Bank Account - SCB', 'Asset', true, true),
  ('1120-01', 'เงินสดย่อยสำนักงานและสโตร์', 'Petty Cash', 'Asset', true, true),
  ('1130-01', 'ลูกหนี้การค้า', 'Accounts Receivable - Trade', 'Asset', true, true),
  ('1160-01', 'ภาษีเงินได้หัก ณ ที่จ่ายถูกหัก (รอนำส่ง)', 'Withholding Tax Deducted at Source', 'Asset', true, true),
  ('2130-01', 'ภาษีขาย', 'Output VAT', 'Liability', true, true),
  ('2130-02', 'ภาษีขายยังไม่ถึงกำหนด', 'Undue Output VAT', 'Liability', true, true),
  ('4110-01', 'รายได้จากงานรับเหมาก่อสร้างและวิศวกรรม', 'Revenue from Construction & Engineering', 'Revenue', true, true),
  ('4110-02', 'รายได้จากงานติดตั้งระบบโซล่าเซลล์', 'Revenue from Solar Rooftop EPC', 'Revenue', true, true),
  ('4120-01', 'รายได้จากการขายสินค้าและวัสดุ', 'Sales Revenue - Construction Materials', 'Revenue', true, true)
on conflict (account_code) do nothing;

-- 047 added 'CN' to this check, but some databases never got it; INV-sourced credit notes post with reference_type 'CN'.
alter table public.journal_entries drop constraint if exists journal_entries_reference_type_check;
alter table public.journal_entries add constraint journal_entries_reference_type_check
  check (reference_type in ('INV', 'RC', 'RI', 'EXP', 'PAY', 'MANUAL', 'ISS', 'ADJ', 'PAY_PAYROLL', 'CN'));
