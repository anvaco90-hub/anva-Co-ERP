-- 152: WHT rate is typed freely on every screen (0 to 15 %), so daily_labor_sheets.wht_rate (migration 117 allowed only 0, 1, 3) must accept the same range.
-- Other server checks: create_cash_tax_receipt / create_tax_receipt already accept 0..100; other wht_rate columns are numeric(5,2) with no list check.
-- Idempotent. Apply on uvtwigedoqnjevamcvre first, then nlcqwnarugheqhlbipfr.
begin;

alter table public.daily_labor_sheets drop constraint if exists daily_labor_sheets_wht_rate_check;
alter table public.daily_labor_sheets add constraint daily_labor_sheets_wht_rate_check check (wht_rate >= 0 and wht_rate <= 15);

commit;
