-- MIGRATION 072: โอนจ่ายใบเตรียมจ่าย (PAY) พร้อม JV ใน transaction เดียว
-- ปัญหา (พบตอนทดสอบบนเว็บ 2026-12-04): PaymentPreparationPage.handleMarkPaid และ PaymentPreparationFormModal "pay now"
--   เขียนจากเบราว์เซอร์หลายคำสั่ง ไม่มี JV (เงินออกธนาคารไม่ถูกลงบัญชี), ไม่มี rollback ถ้าคำสั่งกลางทางล้มเหลว,
--   และสองเส้นทางเขียนคนละตาราง (payment_transactions กับ payment_records)
-- แก้: RPC pay_payment_preparation
--   - รายการที่ผูก EXP (expense_id) -> เรียก pay_expense (059) ต่อรายการ: ได้ PV, JV ตัดเจ้าหนี้, tax_records ครบตามกติกาของ EXP
--   - รายการจ่ายตรง (ไม่มี expense_id) -> JV เดียว: Dr บัญชีของรายการ (items.account_code) / Cr บัญชีจ่ายเงิน (net) / Cr ภาษีหัก ณ ที่จ่ายค้างจ่าย
--     + tax_records (ถ้ามี WHT) + payment_transactions (document_type 'PAY')
--   - ล็อกแถวใบเตรียมจ่าย, ตรวจสถานะ, ทำซ้ำไม่ได้ (เรียกซ้ำ -> raise ไม่เกิดรายการซ้ำ)
-- สิทธิ์: admin, accounting, management (เหมือน pay_expense)
-- ตรวจด้วย supabase/tests/072_pay_payment_preparation_checks.sql (rollback เสมอ)
-- ยังไม่ได้ทำ (เก็บไว้เป็นขั้นถัดไป):
--   1) ย้ายผู้เรียกฝั่ง client (handleMarkPaid, PaymentPreparationFormModal) มาเรียก RPC นี้ แล้วลบโค้ด rollback ฝั่ง client
--   2) ยกเลิกการโอนจ่าย (void) ของใบที่จ่ายแล้ว
--   3) ปิด policy "USING (true)" ของ payment_preparations เพื่อไม่ให้ client เปลี่ยนสถานะเป็น 'โอนจ่ายแล้ว' ตรงๆ
-- shortcut: ใบที่มีส่วนลดท้ายบิล (discount_amount > 0) ยังไม่รองรับ, ค่อยเพิ่มเมื่อมีกฎว่าส่วนลดลงบัญชีไหน
-- หลังรัน: reload PostgREST schema (บรรทัด notify ท้ายไฟล์)

begin;

-- payment_transactions ถูกสร้างจากหลาย migration (013/014 vs 015/016): ตารางแบบ 013/014 จำกัด document_type ไว้ที่ PO/RI/EXP/INV/AP
-- ถ้ามี constraint นั้นอยู่ ให้เพิ่ม 'PAY' (NOT VALID: แถวเก่าไม่ถูกแตะ) ถ้าไม่มีก็ไม่ทำอะไร
do $$
begin
  if exists (select 1 from pg_constraint
             where conname = 'payment_transactions_document_type_check'
               and conrelid = 'public.payment_transactions'::regclass) then
    alter table public.payment_transactions drop constraint payment_transactions_document_type_check;
    alter table public.payment_transactions add constraint payment_transactions_document_type_check
      check (document_type in ('PO', 'RI', 'EXP', 'INV', 'AP', 'PAY')) not valid;
  end if;
end $$;

create or replace function public.pay_payment_preparation(
  p_id uuid,
  p_pay_date date,
  p_payment_account_id uuid,
  p_wht_form text default null,      -- 'WHT_3' | 'WHT_53' ต้องระบุเมื่อรายการจ่ายตรงมีภาษีหัก ณ ที่จ่าย
  p_slip_keys jsonb default null,
  p_approver text default null       -- ใช้เมื่อใบยัง 'รอดำเนินการ' (pay now = อนุมัติ + โอนจ่ายในครั้งเดียว)
) returns public.payment_preparations
language plpgsql security definer set search_path = public as $$
declare
  v_p payment_preparations%rowtype;
  v_pa company_payment_accounts%rowtype;
  v_it record;
  v_acc record;
  v_pt_id uuid := gen_random_uuid();
  v_pv text;
  v_jv_id uuid;
  v_method text;
  v_contact uuid;
  v_credit_code text;
  v_wht_id uuid;
  v_acc_id uuid;
  v_gross numeric(15,2);
  v_wht numeric(15,2);
  v_net numeric(15,2);
  v_all_net numeric(15,2);
  v_dr numeric(15,2);
  v_cr numeric(15,2);
  v_approved jsonb;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์โอนจ่ายเงิน';
  end if;
  if p_pay_date is null then
    raise exception 'กรุณาระบุวันที่โอนจ่าย';
  end if;
  if p_payment_account_id is null then
    raise exception 'กรุณาเลือกบัญชีจ่ายเงิน';
  end if;
  if p_slip_keys is not null and jsonb_typeof(p_slip_keys) <> 'array' then
    raise exception 'รูปแบบไฟล์สลิปไม่ถูกต้อง';
  end if;
  if p_wht_form is not null and p_wht_form not in ('WHT_3', 'WHT_53') then
    raise exception 'แบบ ภ.ง.ด. ของภาษีหัก ณ ที่จ่ายไม่ถูกต้อง';
  end if;

  select * into v_pa from company_payment_accounts where id = p_payment_account_id;
  if not found or not v_pa.is_active then
    raise exception 'ไม่พบบัญชีจ่ายเงิน หรือถูกปิดใช้งาน';
  end if;
  v_method := case v_pa.kind when 'cash' then 'cash' else 'transfer' end;
  select account_code into v_credit_code from chart_of_accounts where id = v_pa.account_id;

  -- ล็อกแถวก่อนตรวจสถานะ: สองคนกดโอนจ่ายพร้อมกัน คนที่สองจะเห็นสถานะ 'โอนจ่ายแล้ว' และถูกปฏิเสธ
  select * into v_p from payment_preparations where id = p_id for update;
  if not found then
    raise exception 'ไม่พบใบเตรียมจ่าย';
  end if;
  if v_p.status = 'โอนจ่ายแล้ว' then
    raise exception 'ใบเตรียมจ่าย % โอนจ่ายแล้ว', v_p.pay_no;
  end if;
  if v_p.status = 'ยกเลิก' then
    raise exception 'ใบเตรียมจ่าย % ถูกยกเลิกแล้ว', v_p.pay_no;
  end if;

  v_approved := coalesce(v_p.approved_by_list, '[]'::jsonb);
  if v_p.status = 'รอดำเนินการ' then
    if coalesce(btrim(p_approver), '') = '' then
      raise exception 'ใบเตรียมจ่าย % ยังไม่ได้รับอนุมัติ (ระบุชื่อผู้อนุมัติ หรืออนุมัติก่อนโอนจ่าย)', v_p.pay_no;
    end if;
    if not v_approved @> to_jsonb(btrim(p_approver)) then
      v_approved := v_approved || to_jsonb(btrim(p_approver));
    end if;
  elsif v_p.status <> 'อนุมัติแล้ว' then
    raise exception 'สถานะใบเตรียมจ่ายไม่ถูกต้อง (%)', v_p.status;
  end if;

  if coalesce(v_p.discount_amount, 0) > 0 then
    raise exception 'ใบเตรียมจ่ายที่มีส่วนลดท้ายบิลยังไม่รองรับการโอนจ่ายผ่านระบบนี้';
  end if;

  select coalesce(sum(net_amount), 0) into v_all_net from payment_preparation_items where payment_preparation_id = v_p.id;
  if not exists (select 1 from payment_preparation_items where payment_preparation_id = v_p.id) then
    raise exception 'ใบเตรียมจ่าย % ไม่มีรายการ', v_p.pay_no;
  end if;
  if abs(v_all_net - coalesce(v_p.net_amount, 0)) > 0.01 then
    raise exception 'ยอดรายการรวม (%) ไม่ตรงกับยอดสุทธิของใบเตรียมจ่าย (%)', v_all_net, v_p.net_amount;
  end if;

  -- contact: journal_entry_lines.contact_id ไม่มี FK แต่ payment_transactions.contact_id มี: ใช้เฉพาะที่มีใน contacts จริง
  select id into v_contact from contacts where id = v_p.vendor_id;

  -- 1) รายการที่ผูก EXP: จ่ายผ่าน pay_expense (ยอดที่ตัดเจ้าหนี้ = gross ของรายการ, WHT คำนวณจากตัว EXP)
  --    EXP แบบเดิม/ผูก PO/ยังไม่ตั้งเจ้าหนี้ -> pay_expense raise และทั้ง transaction ถูกย้อนกลับ
  for v_it in
    select expense_id, gross_amount from payment_preparation_items
    where payment_preparation_id = v_p.id and expense_id is not null
    order by seq, id
  loop
    perform pay_expense(
      v_it.expense_id, v_it.gross_amount, p_pay_date, v_method, p_payment_account_id,
      v_p.pay_no, 'จ่ายตามใบเตรียมจ่าย ' || v_p.pay_no, p_slip_keys, null
    );
  end loop;

  -- 2) รายการจ่ายตรง (ไม่มี expense_id): JV เดียว
  select coalesce(sum(gross_amount), 0), coalesce(sum(wht_amount), 0), coalesce(sum(net_amount), 0)
  into v_gross, v_wht, v_net
  from payment_preparation_items where payment_preparation_id = v_p.id and expense_id is null;

  if v_gross > 0 then
    if abs(v_gross - v_wht - v_net) > 0.01 then
      raise exception 'ยอดรายการจ่ายตรงไม่สมดุล (ยอดรวม % - ภาษี % <> สุทธิ %)', v_gross, v_wht, v_net;
    end if;
    if v_net <= 0 then
      raise exception 'ยอดจ่ายสุทธิหลังหักภาษี ณ ที่จ่ายต้องมากกว่า 0';
    end if;
    if v_wht > 0 then
      if p_wht_form is null then
        raise exception 'กรุณาระบุแบบ ภ.ง.ด. ของภาษีหัก ณ ที่จ่าย';
      end if;
      v_wht_id := acct_role(case p_wht_form when 'WHT_3' then 'wht_payable_pnd3' else 'wht_payable_pnd53' end);
    end if;

    -- PV{YYYYMM}{running}: ข้ามเลขที่ PaymentActionModal / pay_expense ใช้ไปแล้ว (คอลัมน์ unique ร่วมกัน)
    loop
      v_pv := next_monthly_doc_no('PV', p_pay_date);
      exit when not exists (select 1 from payment_transactions where transaction_no = v_pv);
    end loop;

    insert into journal_entries (
      entry_no, entry_date, reference_type, reference_id, project_id,
      description, accounting_status, created_by
    ) values (
      generate_journal_entry_no(p_pay_date, 'JV'), p_pay_date, 'PAY', v_pt_id, null,
      'จ่ายตามใบเตรียมจ่าย ' || v_p.pay_no || ' (' || v_pv || ')', 'รอดำเนินการ', auth.uid()
    ) returning id into v_jv_id;

    for v_acc in
      select coalesce(nullif(btrim(account_code), ''), '2110-01') as code, sum(gross_amount) as amt
      from payment_preparation_items
      where payment_preparation_id = v_p.id and expense_id is null
      group by 1 order by 1
    loop
      select id into v_acc_id from chart_of_accounts where account_code = v_acc.code and coalesce(is_active, true);
      if v_acc_id is null then
        raise exception 'ไม่พบผังบัญชี % (รายการในใบเตรียมจ่าย)', v_acc.code;
      end if;
      insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
      values (v_jv_id, v_acc_id, v_p.vendor_id, v_acc.amt, 0, 'จ่ายตามใบเตรียมจ่าย - ' || v_p.pay_no);
    end loop;

    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_pa.account_id, v_p.vendor_id, 0, v_net, 'จ่ายเงิน - ' || v_pv);

    if v_wht > 0 then
      insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
      values (v_jv_id, v_wht_id, v_p.vendor_id, 0, v_wht, 'ภาษีหัก ณ ที่จ่าย - ' || v_pv);

      insert into tax_records (
        tax_type, tax_month, tax_year, document_date, document_no,
        contact_id, project_id, base_amount, vat_amount, wht_rate, wht_amount, status, journal_entry_id
      ) values (
        p_wht_form, extract(month from p_pay_date)::int, extract(year from p_pay_date)::int,
        p_pay_date, v_p.pay_no || ' (' || v_pv || ')',
        v_contact, null, v_gross, 0, coalesce(v_p.wht_rate, 0), v_wht, 'รอยื่นภาษี', v_jv_id
      );
    end if;

    -- ตรวจ JV สมดุลก่อนจบ (กันข้อมูลที่ผ่านด่านด้านบนแต่ลงบัญชีไม่ตรงกัน)
    select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into v_dr, v_cr
    from journal_entry_lines where journal_entry_id = v_jv_id;
    if v_dr <> v_cr then
      raise exception 'JV ไม่สมดุล (เดบิต % เครดิต %)', v_dr, v_cr;
    end if;

    insert into payment_transactions (
      id, transaction_no, document_type, document_id, document_no, contact_id, project_id,
      payment_stage, payment_method, payment_channel, amount, amount_paid, payment_date,
      company_bank_account, cash_source, slip_reference_no, notes, journal_entry_id,
      wht_rate, wht_amount, wht_form_type, tax_base_amount, slip_keys, status, created_by
    ) values (
      v_pt_id, v_pv, 'PAY', v_p.id, v_p.pay_no, v_contact, null,
      'full', v_method, v_pa.display_name, v_net, v_net, p_pay_date,
      case when v_method = 'transfer' then v_credit_code end, case when v_method = 'cash' then v_credit_code end,
      v_p.pay_no, 'จ่ายเงินตามใบเตรียมจ่าย ' || v_p.pay_no || ': ' || coalesce(v_p.request_reason, ''), v_jv_id,
      case when v_wht > 0 then coalesce(v_p.wht_rate, 0) else 0 end, v_wht,
      case when v_wht > 0 then p_wht_form end, v_gross, coalesce(p_slip_keys, '[]'::jsonb), 'active', auth.uid()
    );
  end if;

  update payment_preparations
  set status = 'โอนจ่ายแล้ว', approved_by_list = v_approved, updated_at = now()
  where id = v_p.id
  returning * into v_p;

  return v_p;
end;
$$;

revoke all on function public.pay_payment_preparation(uuid, date, uuid, text, jsonb, text) from public, anon, service_role;
grant execute on function public.pay_payment_preparation(uuid, date, uuid, text, jsonb, text) to authenticated;

commit;

notify pgrst, 'reload schema';
