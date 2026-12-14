-- 105: daily / temporary labor sheets.
--   daily_labor_sheets: one pay round (title, period, lead worker who receives the combined transfer).
--   daily_labor_lines: worker x site x date range x daily rate. A worker moving sites gets one line per site.
-- A plan/record only: no journal here. Paying it still goes through expenses / payment preparation.
-- RLS follows 080: read for any signed-in role, write for can_write('expenses').
begin;
create index if not exists ix_daily_labor_lines_sheet on public.daily_labor_lines (sheet_id);
create index if not exists ix_daily_labor_lines_project on public.daily_labor_lines (project_id);

do $$
declare t text;
begin
  foreach t in array array['daily_labor_sheets', 'daily_labor_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.get_my_role()) is not null)', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.can_write(%L))) with check ((select public.can_write(%L)))',
      t || '_write', t, 'expenses', 'expenses');
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

commit;

