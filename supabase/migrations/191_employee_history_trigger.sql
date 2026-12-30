-- 191: employee_history is written by the database, not by the browser (audit H10).
-- 089 made the table but only EmployeeDetailModal wrote to it, after the employees update and ignoring errors, so a
-- failed insert, another screen, or a SQL fix left a salary / position / department / status change with no history row.
-- AFTER UPDATE trigger on employees writes one row when salary, position, department or status changes; the modal no
-- longer inserts (it would duplicate). change_type matches the old client rule: salary | position | status | update.
-- No backfill: older changes stay as they are. Idempotent. Run in the SQL Editor; no schema reload needed.
begin;

create or replace function public.log_employee_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sal boolean := coalesce(old.salary, 0) is distinct from coalesce(new.salary, 0);
  v_pos boolean := coalesce(btrim(old.position), '') is distinct from coalesce(btrim(new.position), '')
                or coalesce(btrim(old.department), '') is distinct from coalesce(btrim(new.department), '');
  v_stat boolean := coalesce(old.status, 'active') is distinct from coalesce(new.status, 'active');
begin
  if not (v_sal or v_pos or v_stat) then
    return new;
  end if;
  insert into employee_history (
    emp_id, change_type, old_department, new_department, old_position, new_position,
    old_salary, new_salary, old_status, new_status, effective_date
  ) values (
    new.id,
    case
      when v_sal and not v_pos and not v_stat then 'salary'
      when v_pos and not v_sal and not v_stat then 'position'
      when v_stat and not v_sal and not v_pos then 'status'
      else 'update'
    end,
    nullif(btrim(old.department), ''), nullif(btrim(new.department), ''),
    nullif(btrim(old.position), ''), nullif(btrim(new.position), ''),
    coalesce(old.salary, 0), coalesce(new.salary, 0),
    coalesce(old.status, 'active'), coalesce(new.status, 'active'),
    current_date
  );
  return new;
end;
$$;

revoke execute on function public.log_employee_history() from public, anon, authenticated;

drop trigger if exists trg_employee_history on public.employees;
create trigger trg_employee_history
  after update of salary, position, department, status on public.employees
  for each row execute function public.log_employee_history();

commit;
