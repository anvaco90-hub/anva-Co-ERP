-- MIGRATION 075: void_payment_preparation — ยกเลิกใบเตรียมจ่าย (รวมใบที่โอนจ่ายแล้ว) ในธุรกรรมเดียว
-- ปัญหา (พบตอนทดสอบบนเว็บ 2026-12-04): ใบที่ 'โอนจ่ายแล้ว' ยกเลิกไม่ได้ ถ้าบันทึกผิดต้องไปแก้ JV / PV / ภาษีหัก ณ ที่จ่ายด้วยมือ
-- ทำ:
--   1) สถานะ 'รอดำเนินการ' / 'อนุมัติแล้ว'  -> ยกเลิกอย่างเดียว (ยังไม่มีรายการบัญชี)
--   2) สถานะ 'โอนจ่ายแล้ว':
--      - รายการผูก EXP: ยกเลิกทุก payment_transactions ที่ pay_payment_preparation สร้างผ่าน pay_expense (slip_reference_no = pay_no)
--        ด้วย cancel_expense_payment (059) ซึ่งกลับ JV + tax_records ของมัน ยอดค้างของ EXP คำนวณจาก payment_transactions จึงกลับเอง
--      - รายการจ่ายตรง: payment_transactions 'PAY' ของใบนี้ -> status 'cancelled', JV รอดำเนินการ -> 'ยกเลิก' / อนุมัติแล้ว -> JV กลับรายการ
--        (sales_billing_void_journal, ตัวเดียวกับที่ cancel_expense_payment ใช้), tax_records ของ JV -> 'ยกเลิก'
--   3) ปฏิเสธเมื่อภาษีหัก ณ ที่จ่ายของรายการนั้นยื่นแล้ว (status 'ยื่นภาษีแล้ว') ทั้งธุรกรรมย้อนกลับ ไม่ยกเลิกครึ่งเดียว
--   4) ใบที่ยกเลิกแล้วคืนสถานะไม่ได้ ถ้าจะจ่ายใหม่ให้สร้างใบใหม่
-- เพิ่มคอลัมน์ cancelled_at / cancel_reason ใน payment_preparations (รันซ้ำได้)
-- ไม่แตะ: pay_payment_preparation (072/074), pay_expense, cancel_expense_payment
-- หลังรัน: reload PostgREST schema (บรรทัด notify ท้ายไฟล์)

begin;

alter table public.payment_preparations add column if not exists cancelled_at timestamptz;
alter table public.payment_preparations add column if not exists cancel_reason text;

create or replace function public.void_payment_preparation(p_id uuid, p_reason text)
returns public.payment_preparations
language plpgsql security definer set search_path = public as $$
declare
  v_p payment_preparations%rowtype;
  v_pt record;
  v_exp_items int;
  v_exp_voided int := 0;
  v_direct_items int;
  v_direct_voided int := 0;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ยกเลิกใบเตรียมจ่าย';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'กรุณาระบุเหตุผลการยกเลิก';
  end if;

  -- ล็อกแถวก่อนตรวจสถานะ: โอนจ่ายกับยกเลิกพร้อมกัน คนหลังจะเห็นสถานะใหม่และถูกปฏิเสธ
  select * into v_p from payment_preparations where id = p_id for update;
  if not found then
    raise exception 'ไม่พบใบเตรียมจ่าย';
  end if;
  if v_p.status = 'ยกเลิก' then
    raise exception 'ใบเตรียมจ่าย % ถูกยกเลิกแล้ว', v_p.pay_no;
  end if;

  if v_p.status = 'โอนจ่ายแล้ว' then
    select count(*) filter (where expense_id is not null), count(*) filter (where expense_id is null)
    into v_exp_items, v_direct_items
    from payment_preparation_items where payment_preparation_id = v_p.id;

    -- ตรวจก่อนแตะข้อมูล: ภาษีหัก ณ ที่จ่ายของใบนี้ยื่นแล้วหรือยัง (ทั้งฝั่ง EXP และฝั่งจ่ายตรง)
    if exists (
      select 1
      from payment_transactions pt
      join tax_records t on t.journal_entry_id = pt.journal_entry_id
      where coalesce(pt.status, 'active') <> 'cancelled'
        and t.status = 'ยื่นภาษีแล้ว'
        and ((pt.document_type = 'PAY' and pt.document_id = v_p.id)
             or (pt.document_type = 'EXP' and pt.slip_reference_no = v_p.pay_no
                 and pt.document_id in (select expense_id from payment_preparation_items
                                        where payment_preparation_id = v_p.id and expense_id is not null)))
    ) then
      raise exception 'ภาษีหัก ณ ที่จ่ายของใบเตรียมจ่าย % ยื่นแล้ว ยกเลิกไม่ได้', v_p.pay_no;
    end if;

    -- รายการผูก EXP: ยกเลิกการจ่ายแต่ละ PV ผ่าน cancel_expense_payment (กลับ JV + tax_records ของมัน)
    for v_pt in
      select id from payment_transactions
      where document_type = 'EXP' and slip_reference_no = v_p.pay_no
        and coalesce(status, 'active') <> 'cancelled'
        and document_id in (select expense_id from payment_preparation_items
                            where payment_preparation_id = v_p.id and expense_id is not null)
      order by created_at, id
    loop
      perform cancel_expense_payment(v_pt.id, 'ยกเลิกใบเตรียมจ่าย ' || v_p.pay_no || ': ' || btrim(p_reason));
      v_exp_voided := v_exp_voided + 1;
    end loop;
    if v_exp_voided <> v_exp_items then
      raise exception 'ข้อมูลการจ่ายของรายการ EXP ในใบ % ไม่ครบ (มี % รายการ พบการจ่าย % รายการ) ตรวจสอบก่อนยกเลิก', v_p.pay_no, v_exp_items, v_exp_voided;
    end if;

    -- รายการจ่ายตรง: PV เดียวของใบนี้
    for v_pt in
      select id, journal_entry_id from payment_transactions
      where document_type = 'PAY' and document_id = v_p.id and coalesce(status, 'active') <> 'cancelled'
      for update
    loop
      perform sales_billing_void_journal(v_pt.journal_entry_id, null);
      update payment_transactions
      set status = 'cancelled', cancelled_at = now(),
          cancel_reason = 'ยกเลิกใบเตรียมจ่าย ' || v_p.pay_no || ': ' || btrim(p_reason)
      where id = v_pt.id;
      v_direct_voided := v_direct_voided + 1;
    end loop;
    if (v_direct_items > 0) <> (v_direct_voided > 0) then
      raise exception 'ข้อมูลการจ่ายตรงของใบ % ไม่ครบ ตรวจสอบก่อนยกเลิก', v_p.pay_no;
    end if;
  end if;

  update payment_preparations
  set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = btrim(p_reason), updated_at = now()
  where id = v_p.id
  returning * into v_p;

  return v_p;
end;
$$;

revoke all on function public.void_payment_preparation(uuid, text) from public, anon, service_role;
grant execute on function public.void_payment_preparation(uuid, text) to authenticated;

commit;

notify pgrst, 'reload schema';
