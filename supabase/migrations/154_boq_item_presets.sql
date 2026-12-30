-- 154: headings and items the BOQ form remembers, on top of the 13 built-in headings in src/lib/boqPresets.js.
-- item_name = '' is the heading itself. is_hidden = true removes a heading/item from the list (saved BOQs are not touched).
-- Idempotent. Reload the PostgREST schema after applying.
begin;

create table if not exists public.boq_item_presets (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category <> ''),
  item_name text not null default '',
  unit text,
  unit_cost numeric(15,2) check (unit_cost >= 0),
  is_hidden boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (category, item_name)
);

alter table public.boq_item_presets enable row level security;
revoke all on public.boq_item_presets from anon;
grant select, insert, update on public.boq_item_presets to authenticated;

-- Same roles that may edit a BOQ (migration 080, module 'quotations').
drop policy if exists boq_item_presets_rw on public.boq_item_presets;
create policy boq_item_presets_rw on public.boq_item_presets for all to authenticated
  using ((select public.can_write('quotations')))
  with check ((select public.can_write('quotations')));

commit;

notify pgrst, 'reload schema';
