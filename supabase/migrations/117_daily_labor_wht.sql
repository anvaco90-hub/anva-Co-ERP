-- Migration 117: withholding tax on daily labor sheets.
--   daily_labor_sheets.wht_rate: 0 / 1 / 3 % withheld from each worker (ภ.ง.ด.3, persons).
--   Posting the sheet (113/114) credits WHT to 2120-01 and writes one WHT_3 tax record per worker.
begin;
alter table public.daily_labor_sheets add column if not exists wht_rate numeric(5,2) not null default 0;
alter table public.daily_labor_sheets drop constraint if exists daily_labor_sheets_wht_rate_check;
alter table public.daily_labor_sheets add constraint daily_labor_sheets_wht_rate_check check (wht_rate in (0, 1, 3));
commit;
