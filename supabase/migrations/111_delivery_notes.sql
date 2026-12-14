-- 111: sales delivery notes (ใบส่งสินค้า), partial deliveries against a quotation.
--   items jsonb: [{ quotation_item_id, item_name, description, unit, quantity }]
--   dn_no: DN-YYMM-#### from a sequence (gaps possible on rollback; never reused).
--   No stock or journal effect: stock leaves through store issues as today.
-- RLS: read for any signed-in role, write for can_write('sales_docs').
begin;

create sequence if not exists public.delivery_note_seq;
create index if not exists ix_delivery_notes_quotation on public.delivery_notes (quotation_id);

alter table public.delivery_notes enable row level security;
drop policy if exists delivery_notes_read on public.delivery_notes;
create policy delivery_notes_read on public.delivery_notes
  for select to authenticated using ((select public.get_my_role()) is not null);
drop policy if exists delivery_notes_write on public.delivery_notes;
create policy delivery_notes_write on public.delivery_notes
  for all to authenticated
  using ((select public.can_write('sales_docs'))) with check ((select public.can_write('sales_docs')));
grant select, insert, update on public.delivery_notes to authenticated;
grant usage on sequence public.delivery_note_seq to authenticated;

commit;

