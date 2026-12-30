-- 187: the period lock covers journal lines too (audit A4; the first shortcut in 165).
-- 165 locks journal_entries rows only. Lines of a PENDING journal dated in a locked range could still be inserted,
-- edited or deleted (approved lines are frozen by 164's trg_prevent_approved_lines_mod); only approving it later
-- was refused.
-- Now trg_00_period_lock_lines, BEFORE INSERT OR UPDATE OR DELETE on journal_entry_lines, checks the entry_date of
-- the line's journal with assert_period_open (165): the old journal on UPDATE/DELETE, the new one on INSERT and when
-- journal_entry_id changes. Same maintenance bypass as 165 (service_role, or the plain SQL Editor as postgres).
-- A cascade from deleting a journal finds no header row any more and passes: the header delete itself was already
-- checked by 165's trigger.
-- Re-running is safe. Run in the SQL Editor as one script.

begin;

create or replace function public.enforce_period_lock_lines()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() = 'service_role' or (session_user = 'postgres' and auth.role() is null) then
    return coalesce(new, old);
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    perform public.assert_period_open((select entry_date from journal_entries where id = old.journal_entry_id));
  end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.journal_entry_id is distinct from old.journal_entry_id) then
    perform public.assert_period_open((select entry_date from journal_entries where id = new.journal_entry_id));
  end if;

  return coalesce(new, old);
end $$;

revoke all on function public.enforce_period_lock_lines() from public, anon, authenticated;

drop trigger if exists trg_00_period_lock_lines on public.journal_entry_lines;
create trigger trg_00_period_lock_lines
  before insert or update or delete on public.journal_entry_lines
  for each row execute function public.enforce_period_lock_lines();

commit;
