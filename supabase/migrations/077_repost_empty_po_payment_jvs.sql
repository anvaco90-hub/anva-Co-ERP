-- MIGRATION 077: ลง JV จ่าย PO ใหม่ให้ 3 การจ่ายที่ JV เดิมไม่มีบรรทัด (ยกเลิกไปแล้วใน 076)
-- ข้อมูลจริง (ตรวจ 2026-12-04): จ่ายเต็มจำนวน ไม่มีค่าธรรมเนียม ไม่มี WHT ไม่มีมัดจำ ไม่ใช่จ่ายก่อนรับของ
--   PV2026117237 PO2026-0002 18,975.00 เงินสด   (cash_source_account ว่าง -> 1110-01 ตามค่าเริ่มต้นของตาราง)
--   PV2026115047 PO2026-0004 44,421.10 โอน 1110-02
--   PV2026115208 PO2026-0005 15,750.00 โอน 1110-02
-- รูปแบบเหมือน PaymentActionModal: Dr. 2110-01 เจ้าหนี้การค้า / Cr. บัญชีเงินสด-ธนาคาร
-- สร้าง JV ใหม่ (เลขใหม่ วันที่ = วันที่จ่ายจริง) สถานะ 'รอดำเนินการ' ให้ฝ่ายบัญชีตรวจแล้วกดอนุมัติเอง
-- แล้วผูก payment_transactions.journal_entry_id ไปที่ JV ใหม่ ส่วนหัวเดิมที่ยกเลิกเก็บไว้เป็นประวัติ
-- รันซ้ำได้: ทำเฉพาะ PV ที่ JV ปัจจุบันเป็น 'ยกเลิก' และไม่มีบรรทัด
-- ปัดเศษ/ผิดดุล: ถ้าเดบิต <> เครดิต หรือไม่พบบัญชี ทั้งธุรกรรม rollback

begin;

do $$
declare
  v_ap uuid;
  v_pt record;
  v_acc uuid;
  v_jv uuid;
  v_n int := 0;
begin
  select id into v_ap from public.chart_of_accounts where account_code = '2110-01';
  if v_ap is null then raise exception 'ไม่พบบัญชี 2110-01 เจ้าหนี้การค้า'; end if;

  for v_pt in
    select pt.id, pt.transaction_no, pt.document_id, pt.document_no, pt.project_id, pt.payment_date,
           pt.amount_paid, pt.payment_method_code
    from (
      select p.*, coalesce(p.company_bank_code, p.cash_source_account, '1110-01') as payment_method_code
      from public.payment_transactions p
      where p.transaction_no in ('PV2026117237', 'PV2026115047', 'PV2026115208')
        and p.document_type = 'PO'
        and coalesce(p.status, 'active') <> 'cancelled'
        and coalesce(p.wht_amount, 0) = 0 and coalesce(p.transfer_fee, 0) = 0
    ) pt
    join public.journal_entries je on je.id = pt.journal_entry_id
    where je.accounting_status = 'ยกเลิก'
      and not exists (select 1 from public.journal_entry_lines l where l.journal_entry_id = je.id)
  loop
    select id into v_acc from public.chart_of_accounts where account_code = v_pt.payment_method_code;
    if v_acc is null then raise exception 'ไม่พบบัญชี % ของ %', v_pt.payment_method_code, v_pt.transaction_no; end if;

    insert into public.journal_entries (entry_no, entry_date, reference_type, reference_id, project_id, description, accounting_status)
    values (
      public.generate_journal_entry_no(v_pt.payment_date, 'JV'), v_pt.payment_date, 'PAY', v_pt.document_id, v_pt.project_id,
      'จ่ายชำระเงินเต็มจำนวน เอกสาร ' || v_pt.document_no || ' [' || v_pt.transaction_no || '] (ลงบัญชีใหม่แทน JV ที่บรรทัดไม่ครบ)',
      'รอดำเนินการ'
    ) returning id into v_jv;

    insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description) values
      (v_jv, v_ap, v_pt.amount_paid, 0, 'ตัดเจ้าหนี้การค้า ' || v_pt.document_no || ' (เต็มจำนวน) [' || v_pt.transaction_no || ']'),
      (v_jv, v_acc, 0, v_pt.amount_paid, 'จ่ายเงินตามเอกสาร ' || v_pt.document_no || ' [' || v_pt.transaction_no || ']');

    update public.payment_transactions set journal_entry_id = v_jv where id = v_pt.id;
    v_n := v_n + 1;
  end loop;

  raise notice '077: ลง JV ใหม่ % รายการ', v_n;
end $$;

commit;
