-- ============================================================
-- Migration 151: keep the totals of a filed ภ.ง.ด.1 / 1ก
-- The screen warns when payroll changes after filing. Rows filed before this have no totals.
-- Safe to run again.
-- ============================================================

begin;

alter table public.tax_filings add column if not exists total_gross numeric(14,2);
alter table public.tax_filings add column if not exists total_wht numeric(14,2);

commit;

notify pgrst, 'reload schema';
