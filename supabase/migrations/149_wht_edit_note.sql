-- Editing a WHT document keeps a history note on its rows; the page shows it as a badge.
-- Also makes sure no old tax_type check is left, so the ภ.ง.ด.1ก/2ก/3ก ids can be saved (015 dropped it).
-- Safe to run again.
-- test 15-12-69
begin;

alter table public.tax_records add column if not exists edit_note text;
alter table public.tax_records drop constraint if exists tax_records_tax_type_check;

notify pgrst, 'reload schema';
commit;
gi