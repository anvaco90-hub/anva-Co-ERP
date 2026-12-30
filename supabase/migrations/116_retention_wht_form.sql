-- Migration 116: WHT form per contractor retention: 'WHT_3' (ภ.ง.ด.3, person) or 'WHT_53' (ภ.ง.ด.53, company).
--   null = old rows: the app guesses from the contractor name.
begin;
alter table public.retention_guarantees add column if not exists wht_form text;
alter table public.retention_guarantees drop constraint if exists retention_guarantees_wht_form_check;
alter table public.retention_guarantees add constraint retention_guarantees_wht_form_check
  check (wht_form is null or wht_form in ('WHT_3', 'WHT_53'));
commit;
