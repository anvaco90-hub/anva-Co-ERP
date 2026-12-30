-- 241: the trial balance, income statement, balance sheet and yearly profit are for accounting and management (and admin) only.
-- Owner decision 2026-12-29. Before, every signed-in role could read them.
--
-- trial_balance (235, also feeds the balance sheet), income_statement (237) and fiscal_year_status (236) now ask
-- can_write('accounting') instead of "has a role". Patched in place, marker statements-241. Changes no row.
-- Not covered: the journals themselves stay readable by every role (080), other pages need them.
-- Needs 235-237. Any order with the frontend. Re-running is safe.
-- Rollback: in the three functions replace the new condition by: public.get_my_role() is null
begin;

do $do$
declare
  v_fn regprocedure;
  def text;
  v_old text := 'if public.get_my_role() is null then';
  cnt int;
begin
  foreach v_fn in array array['public.trial_balance(date, date)', 'public.income_statement(date, date)', 'public.fiscal_year_status()']::regprocedure[] loop
    def := pg_get_functiondef(v_fn);
    if position('statements-241' in def) > 0 then
      raise notice '%: already patched (241), skipped', v_fn;
      continue;
    end if;
    cnt := (length(def) - length(replace(def, v_old, ''))) / length(v_old);
    if cnt <> 1 then raise exception '%: anchor found % times, expected 1, nothing was changed', v_fn, cnt; end if;
    execute replace(def, v_old, 'if not coalesce(public.can_write(''accounting''), false) then /* statements-241 */');
  end loop;
end $do$;

commit;

notify pgrst, 'reload schema';
