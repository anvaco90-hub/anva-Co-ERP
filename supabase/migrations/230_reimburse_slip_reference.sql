-- 230: reimburse_expense_advance no longer writes the slip's file key into payment_transactions.slip_reference_no.
-- Why: with a slip and no typed reference, the key was used as the reference (same fault as 229 fixed for PO payments).
-- What: slip_reference_no keeps only what the user typed. The slip itself is already stored in slip_keys.
-- Patches the live body, so later changes to the function are kept. The page needs no change: run before or after the frontend.
-- Old reimbursements are not touched. Re-running is safe (marker reimburse-slip-230).
-- Rollback: re-run the create or replace of reimburse_expense_advance from 168.
begin;

do $do$
declare
  v_fn constant regprocedure := 'public.reimburse_expense_advance(uuid, uuid, date, text, text, text)'::regprocedure;
  v_anchor constant text := 'coalesce(nullif(btrim(p_slip_reference), ''''), nullif(btrim(p_slip_key), '''')),';
  def text := pg_get_functiondef(v_fn);
  cnt int;
begin
  if position('reimburse-slip-230' in def) > 0 then
    return;
  end if;
  cnt := (length(def) - length(replace(def, v_anchor, ''))) / length(v_anchor);
  if cnt <> 1 then
    raise exception 'reimburse_expense_advance: anchor found % times, expected 1, nothing was changed', cnt;
  end if;
  execute replace(def, v_anchor, '/* reimburse-slip-230 */ nullif(btrim(p_slip_reference), ''''),');
end $do$;

notify pgrst, 'reload schema';

commit;
