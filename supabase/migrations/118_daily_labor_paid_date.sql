-- Migration 118: pay date on daily labor sheets; posting (113/114) dates the JV and WHT records on it.
begin;
alter table public.daily_labor_sheets add column if not exists paid_date date;
commit;
