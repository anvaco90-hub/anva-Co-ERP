-- 203: cancel a payroll run (audit H3). Owner decision 2026-12-24 (Q3): cancel only, no approval step yet.
-- A run is the rows sharing run_code + pay_date. They become 'cancelled' with a reason; nothing is deleted.
-- payroll posts no journal and marks no OT as paid, so there is nothing else to undo.
-- Readers already skip cancelled rows: the 169 overlap rule (so the period can be entered again),
-- payroll_tax_rows (ภ.ง.ด.1 / 1ก) and job cost.
-- Refused when the ภ.ง.ด.1 of that month (or ภ.ง.ด.1ก of that year) is already filed, or a linked expense is active.
-- Needs 150 (tax_filings). Re-running is safe. Run in the SQL Editor BEFORE deploying the frontend.

begin;

alter table public.payroll_entries
  add column if not exists cancel_reason text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid;

create or replace function public.cancel_payroll_run(p_run_code text, p_pay_date date, p_reason text)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := nullif(trim(p_reason), '');
  v_count integer;
begin
  if not coalesce(public.can_write('hr'), false) then
    raise exception 'ไม่มีสิทธิ์ยกเลิกเงินเดือน' using errcode = '42501';
  end if;
  if v_reason is null then raise exception 'กรุณาระบุเหตุผลที่ยกเลิก'; end if;

  perform 1 from payroll_entries
    where run_code = p_run_code and pay_date = p_pay_date and status <> 'cancelled' for update;
  if not found then raise exception 'ไม่พบรอบจ่ายนี้ หรือถูกยกเลิกไปแล้ว'; end if;

  if exists (select 1 from tax_filings
              where year = extract(year from p_pay_date)
                and ((form = 'WHT_1' and month = extract(month from p_pay_date)) or form = 'WHT_1K')) then
    raise exception 'ยื่น ภ.ง.ด.1 ของงวดนี้แล้ว ยกเลิกไม่ได้ ให้ยกเลิกสถานะการยื่นก่อน';
  end if;
  if exists (select 1 from payroll_entries p join expenses x on x.id = p.expense_id
              where p.run_code = p_run_code and p.pay_date = p_pay_date and p.status <> 'cancelled'
                and x.status <> 'ยกเลิก') then
    raise exception 'รอบนี้ผูกกับค่าใช้จ่ายที่ยังใช้งานอยู่ ให้ยกเลิกค่าใช้จ่ายก่อน';
  end if;

  if exists (select 1 from payroll_entries p join journal_entries j on j.id = p.journal_entry_id
              where p.run_code = p_run_code and p.pay_date = p_pay_date and p.status <> 'cancelled'
                and j.accounting_status <> 'ยกเลิก') then
    raise exception 'รอบนี้ผูกกับรายการสมุดรายวันที่ยังใช้งานอยู่ ให้กลับรายการก่อน';
  end if;

  update payroll_entries
     set status = 'cancelled', cancel_reason = v_reason, cancelled_at = now(), cancelled_by = auth.uid()
   where run_code = p_run_code and pay_date = p_pay_date and status <> 'cancelled';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke all on function public.cancel_payroll_run(text, date, text) from public, anon;
grant execute on function public.cancel_payroll_run(text, date, text) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
