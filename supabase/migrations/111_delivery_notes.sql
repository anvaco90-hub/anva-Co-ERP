-- 111: sales delivery notes (ใบส่งสินค้า), partial deliveries against a quotation.
--   items jsonb: [{ quotation_item_id, item_name, description, unit, quantity }]
--   dn_no: DN-YYMM-#### from a sequence (gaps possible on rollback; never reused).
--   No stock or journal effect: stock leaves through store issues as today.
-- RLS: read for any signed-in role, write for can_write('sales_docs').
begin;

create sequence if not exists public.delivery_note_seq;

create table if not exists public.delivery_notes (
  id uuid primary key default gen_random_uuid(),
  dn_no text not null unique default ('DN-' || to_char(now(), 'YYMM') || '-' || lpad(nextval('public.delivery_note_seq')::text, 4, '0')),
  quotation_id uuid not null references public.quotations(id) on delete restrict,
  project_id uuid references public.projects(id) on delete set null,
  delivery_date date not null default current_date,
  customer_name text,
  delivery_address text,
  receiver_name text,
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  notes text,
  status text not null default 'ออกแล้ว' check (status in ('ออกแล้ว', 'ยกเลิก')),
  cancel_reason text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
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
