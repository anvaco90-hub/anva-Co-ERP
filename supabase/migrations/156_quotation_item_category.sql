-- Quotation lines: BOQ category, stable line order, and "hide from customer print"
begin;
alter table public.quotation_items
  add column if not exists category text,
  add column if not exists sort_order integer not null default 0,
  add column if not exists print_hidden boolean not null default false;
commit;
notify pgrst, 'reload schema';
