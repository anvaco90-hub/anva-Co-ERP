-- MIGRATION 076: ยกเลิกหัว JV จ่าย PO เก่าที่ไม่มีบรรทัด (฿0.00)
-- พบ 2026-12-04: PAY2026115047, PAY2026115208, PAY2026117237 สถานะ 'รออนุมัติ' และ journal_entry_lines = 0
-- เกิดจากโค้ดจ่าย PO รุ่นเก่าสร้างหัวแล้วสร้างบรรทัดไม่สำเร็จ (ปัจจุบัน PaymentActionModal ลบหัวเมื่อบรรทัดล้ม)
-- ทำ: เปลี่ยนเป็น 'ยกเลิก' (เก็บประวัติ ไม่ลบ) เฉพาะ 3 เลขที่นี้ และเฉพาะที่ยังไม่มีบรรทัด รันซ้ำได้
-- ไม่แตะ payment_transactions / สถานะจ่ายของ PO: ผลการจ่ายจริงของ 3 PO นี้ยังไม่มี JV ที่ถูกต้อง
--   ต้องตรวจเองว่าเงินออกจริงหรือไม่ แล้วลงบัญชีด้วย Manual JV ถ้าจำเป็น

begin;

update public.journal_entries je
set accounting_status = 'ยกเลิก'
where je.entry_no in ('PAY2026115047', 'PAY2026115208', 'PAY2026117237')
  and je.accounting_status = 'รออนุมัติ'
  and not exists (select 1 from public.journal_entry_lines l where l.journal_entry_id = je.id);

commit;
