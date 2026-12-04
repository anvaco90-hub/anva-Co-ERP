-- MIGRATION 078: ปรับ void_payment_preparation (075) ตามผล code review — ไม่แก้ไฟล์ 075 ที่รันแล้ว
--   1) นับจำนวน EXP แบบ distinct expense_id (ใบที่มีหลายรายการของ EXP เดียวกันไม่ถูกปฏิเสธผิด)
--   2) การจ่ายตรงที่ไม่มี journal_entry_id: raise แทนการติด 'cancelled' เงียบๆ โดยไม่ย้อน JV
-- ที่เหลือเหมือน 075 ทุกบรรทัด (create or replace, รันซ้ำได้)

begin;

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

  select * into v_p from payment_preparations where id = p_id for update;
  if not found then
    raise exception 'ไม่พบใบเตรียมจ่าย';
  end if;
  if v_p.status = 'ยกเลิก' then
    raise exception 'ใบเตรียมจ่าย % ถูกยกเลิกแล้ว', v_p.pay_no;
  end if;

  if v_p.status = 'โอนจ่ายแล้ว' then
    select count(distinct expense_id), count(*) filter (where expense_id is null)
    into v_exp_items, v_direct_items
    from payment_preparation_items where payment_preparation_id = v_p.id;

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
    -- หนึ่ง EXP จ่ายได้หลาย PV จึงต้องไม่น้อยกว่าจำนวน EXP ที่ไม่ซ้ำ (ไม่ใช้ <> เหมือน 075)
    if v_exp_voided < v_exp_items then
      raise exception 'ข้อมูลการจ่ายของรายการ EXP ในใบ % ไม่ครบ (มี % EXP พบการจ่าย % รายการ) ตรวจสอบก่อนยกเลิก', v_p.pay_no, v_exp_items, v_exp_voided;
    end if;

    for v_pt in
      select id, journal_entry_id from payment_transactions
      where document_type = 'PAY' and document_id = v_p.id and coalesce(status, 'active') <> 'cancelled'
      for update
    loop
      if v_pt.journal_entry_id is null then
        raise exception 'การจ่ายของใบ % ไม่มีรายการบัญชี (JV) ผูกอยู่ ตรวจสอบก่อนยกเลิก', v_p.pay_no;
      end if;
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
