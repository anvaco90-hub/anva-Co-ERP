-- 242: expenses can be marked as filed for input VAT, like purchase orders (108), on the same page.
--   expenses.tax_filing_month ('YYYY-MM'), tax_filed_at, tax_filed_by.
--   set_input_vat_filing(po ids, expense ids, month): marks (month) or unmarks (null) both kinds in one transaction.
--     Marking refuses the whole call when an expense is missing, cancelled, without VAT, or made from a PO: the PO row
--     already stands for that VAT. An expense that only looks like a repeat is not refused; the page asks the user.
--   A filed expense cannot be cancelled and its VAT and base cannot change until it is unmarked (125 does it for POs).
-- The marks do not change tax_records or the PP30 report. closed_data_guard (220) refuses direct writes to the new columns.
-- Needs 108, 220. Run before the new frontend, which reads the new columns; the old one keeps working. Re-running is safe.
-- Rollback: drop trigger trg_expense_tax_filed_guard on public.expenses; drop function public.expense_tax_filed_guard(),
--   public.set_input_vat_filing(uuid[], uuid[], text); then drop the three columns (the marks are lost).
begin;

alter table public.expenses add column if not exists tax_filing_month text;
alter table public.expenses add column if not exists tax_filed_at timestamptz;
alter table public.expenses add column if not exists tax_filed_by uuid;
alter table public.expenses drop constraint if exists expenses_tax_filing_month_check;
alter table public.expenses add constraint expenses_tax_filing_month_check
  check (tax_filing_month is null or tax_filing_month ~ '^\d{4}-(0[1-9]|1[0-2])$');

create or replace function public.expense_tax_filed_guard()
returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status = 'ยกเลิก' and old.status is distinct from new.status then
    raise exception 'ค่าใช้จ่าย % ยื่นภาษีซื้อเดือน % แล้ว ยกเลิกไม่ได้ ต้องยกเลิกการยื่นที่หน้ายื่นภาษีซื้อก่อน',
      old.expense_no, old.tax_filing_month;
  end if;
  if new.vat_amount is distinct from old.vat_amount or new.subtotal is distinct from old.subtotal then
    raise exception 'ค่าใช้จ่าย % ยื่นภาษีซื้อเดือน % แล้ว แก้ยอดก่อน VAT หรือยอด VAT ไม่ได้ ต้องยกเลิกการยื่นที่หน้ายื่นภาษีซื้อก่อน',
      old.expense_no, old.tax_filing_month;
  end if;
  return new;
end $$;

drop trigger if exists trg_expense_tax_filed_guard on public.expenses;
create trigger trg_expense_tax_filed_guard before update on public.expenses
  for each row when (old.tax_filing_month is not null)
  execute function public.expense_tax_filed_guard();

create or replace function public.set_input_vat_filing(p_po_ids uuid[], p_expense_ids uuid[], p_month text)
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_pos int;
  v_expenses int;
  v_bad text;
begin
  if not coalesce(public.can_write('accounting'), false) then
    raise exception 'ไม่มีสิทธิ์บันทึกการยื่นภาษี' using errcode = '42501';
  end if;

  perform 1 from expenses where id = any (p_expense_ids) order by id for update;
  if p_month is not null then
    select string_agg(coalesce(e.expense_no, 'ไม่พบเอกสาร'), ', ' order by e.expense_no) into v_bad
      from (select distinct unnest(p_expense_ids) as id) x
      left join expenses e on e.id = x.id
     where e.id is null or e.status = 'ยกเลิก' or e.po_id is not null or coalesce(e.vat_amount, 0) <= 0;
    if v_bad is not null then
      raise exception 'ยื่นภาษีไม่ได้ เพราะถูกยกเลิก ไม่มี VAT หรือสร้างจาก PO: % กรุณาโหลดหน้าใหม่แล้วเลือกอีกครั้ง', v_bad;
    end if;
  end if;

  v_pos := set_po_tax_filing(coalesce(p_po_ids, '{}'), p_month); -- also checks the month format
  update expenses
     set tax_filing_month = p_month,
         tax_filed_at = case when p_month is null then null else now() end,
         tax_filed_by = case when p_month is null then null else auth.uid() end
   where id = any (p_expense_ids);
  get diagnostics v_expenses = row_count;
  return v_pos + v_expenses;
end $$;

revoke all on function public.expense_tax_filed_guard() from public, anon, authenticated;
revoke all on function public.set_input_vat_filing(uuid[], uuid[], text) from public, anon;
grant execute on function public.set_input_vat_filing(uuid[], uuid[], text) to authenticated;

commit;

notify pgrst, 'reload schema';
