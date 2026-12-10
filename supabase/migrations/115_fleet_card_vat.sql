-- Migration 115: fleet card input VAT.
--   fleet_card_expenses.vat_claim: the amount includes 7% VAT on a full tax invoice that may be claimed
--   (not for passenger cars). Posting the month (113/114) then splits VAT to 1150-01 and writes INPUT_VAT tax_records.
begin;
alter table public.fleet_card_expenses add column if not exists vat_claim boolean not null default false;
commit;
