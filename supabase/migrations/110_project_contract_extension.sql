-- 110: contract extension end date on projects (job cost sheet).
--   projects writes are management-only (080); accounting sets only this field through set_project_extension.
begin;

alter table public.projects add column if not exists contract_extension_end date;

create or replace function public.set_project_extension(p_id uuid, p_date date)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (public.can_write('accounting') or public.can_write('projects')) then
    raise exception 'ไม่มีสิทธิ์แก้วันต่อสัญญา' using errcode = '42501';
  end if;
  update public.projects set contract_extension_end = p_date where id = p_id;
  if not found then
    raise exception 'ไม่พบโครงการ';
  end if;
end $$;

revoke all on function public.set_project_extension(uuid, date) from public;
grant execute on function public.set_project_extension(uuid, date) to authenticated;

commit;
