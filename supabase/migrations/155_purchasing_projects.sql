-- MIGRATION 155: purchasing may manage projects and open expense documents linked to a project.
-- Spec: docs/superpowers/specs/2026-12-17-project-access-status-report-design.md
-- Before applying, compare the live body with this one (080 is the only earlier definition):
--   select pg_get_functiondef('public.module_write_roles(text)'::regprocedure);
-- Idempotent. The added policies only widen SELECT; expense_check_role still blocks non-PO writes.

begin;

create or replace function public.module_write_roles(p_module text)
returns text[] language plpgsql immutable as $$
declare v_roles text[];
begin
  v_roles := case p_module
    when 'projects'     then array['management','purchasing']
    when 'quotations'   then array['management','accounting','purchasing','store']
    when 'sales_docs'   then array['management','accounting']
    when 'purchasing'   then array['management','accounting','purchasing','store']
    when 'stock_issue'  then array['purchasing','store']
    when 'stock_master' then array['store']
    when 'expenses'     then array['management','accounting','purchasing']
    when 'accounting'   then array['management','accounting']
    when 'hr'           then array['management']
    when 'shared'       then array['management','accounting','purchasing','store']
  end;
  if v_roles is null then
    raise exception 'unknown permission module: %', p_module;
  end if;
  return v_roles;
end $$;

drop policy if exists expenses_155_purchasing_project_read on public.expenses;
create policy expenses_155_purchasing_project_read on public.expenses for select to authenticated
  using ((select public.get_my_role()) = 'purchasing' and project_id is not null);

drop policy if exists expense_items_155_purchasing_project_read on public.expense_items;
create policy expense_items_155_purchasing_project_read on public.expense_items for select to authenticated
  using ((select public.get_my_role()) = 'purchasing' and exists (
    select 1 from public.expenses e where e.id = expense_items.expense_id and e.project_id is not null));

commit;

notify pgrst, 'reload schema';
