-- Undo migration 080: restore the saved policies and the old purchasing role checks.
-- Run only if 080 breaks something. Needs public.policy_backup_080 (kept after this script).

begin;

do $$
declare
  p record;
  r record;
  def text;
  new_check constant text := 'not public.can_write(''purchasing'') /* can-write-080 */';
  from_071 constant text := $old$coalesce(auth.role(), '') <> 'service_role' and coalesce(get_my_role(), '') <> all ('{purchasing,store,admin}'::text[])$old$;
  from_inline constant text := $old$get_my_role() is null or get_my_role() not in ('purchasing','store','admin')$old$;
begin
  if not exists (select 1 from public.policy_backup_080) then
    raise exception 'public.policy_backup_080 is empty, nothing to restore';
  end if;

  for p in select policyname, tablename from pg_policies
    where schemaname = 'public' and policyname ~ '_080_(read|write|store_read)$' loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;

  for p in select * from public.policy_backup_080 loop
    execute format('create policy %I on public.%I as %s for %s to %s %s %s',
      p.policyname, p.tablename, p.permissive, p.cmd, array_to_string(p.roles, ', '),
      case when p.qual is null then '' else 'using (' || p.qual || ')' end,
      case when p.with_check is null then '' else 'with check (' || p.with_check || ')' end);
  end loop;

  -- The four functions guarded by 071 get that form back, the other five the inline form.
  for r in
    select pr.oid, pr.proname from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
    where n.nspname = 'public' and pr.proname in (
      'create_purchase_requisition', 'update_purchase_requisition', 'delete_purchase_requisition',
      'create_purchase_order', 'update_purchase_order', 'cancel_purchase_order', 'delete_purchase_order',
      'confirm_goods_receipt', 'post_goods_receipt_accounting_and_ap')
  loop
    def := pg_get_functiondef(r.oid);
    execute replace(def, new_check,
      case when r.proname in ('create_purchase_requisition', 'create_purchase_order',
                              'confirm_goods_receipt', 'post_goods_receipt_accounting_and_ap')
        then from_071 else from_inline end);
  end loop;
end $$;

drop function public.can_write(text);
drop function public.module_write_roles(text);

commit;

notify pgrst, 'reload schema';
