-- 243: a purchase order or expense already filed for one month cannot move straight to another month.
--   Before, choosing every row in the "all" view of the filing page and filing again moved the filed ones silently.
--   To change the month: unmark first (month null), then file again. Filing the same month again changes nothing that matters.
-- A trigger on both tables, so any writer is covered. A refusal undoes the whole call. Changes no row.
-- Needs 108, 242. Any order with the frontend. Re-running is safe.
-- Rollback: drop trigger trg_tax_filing_month_guard on public.purchase_orders;
--   drop trigger trg_tax_filing_month_guard on public.expenses; drop function public.tax_filing_month_guard();
begin;

create or replace function public.tax_filing_month_guard()
returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception '% ยื่นภาษีซื้อเดือน % แล้ว เปลี่ยนเป็นเดือน % ไม่ได้ ต้องยกเลิกการยื่นก่อน',
    coalesce(to_jsonb(old)->>'po_no', to_jsonb(old)->>'expense_no'), old.tax_filing_month, new.tax_filing_month;
end $$;

drop trigger if exists trg_tax_filing_month_guard on public.purchase_orders;
create trigger trg_tax_filing_month_guard before update of tax_filing_month on public.purchase_orders
  for each row when (old.tax_filing_month is not null and new.tax_filing_month <> old.tax_filing_month)
  execute function public.tax_filing_month_guard();

drop trigger if exists trg_tax_filing_month_guard on public.expenses;
create trigger trg_tax_filing_month_guard before update of tax_filing_month on public.expenses
  for each row when (old.tax_filing_month is not null and new.tax_filing_month <> old.tax_filing_month)
  execute function public.tax_filing_month_guard();

revoke all on function public.tax_filing_month_guard() from public, anon, authenticated;

commit;
