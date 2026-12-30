-- 229: pay_po_ap stores the payment slip in payment_transactions.slip_keys, like pay_expense and pay_payment_preparation.
-- Why: the page sends the file key as payload attachment_url, but the function never saved it. The key survived only in
-- slip_reference_no, and only when no reference was typed; with a reference (or a cheque remark) the file was lost.
-- What: slip_keys = [attachment_url]; slip_reference_no keeps only what the user typed.
-- Patches the live body, so later changes to pay_po_ap are kept. The page needs no change: it already sends both values,
-- so this can run before or after the frontend. Old payments are not touched. Re-running is safe (marker po-slip-229).
-- Rollback: re-run the create or replace of pay_po_ap from 143.
begin;

do $do$
declare
  v_fn constant regprocedure := 'public.pay_po_ap(text, uuid, numeric, date, numeric, jsonb)'::regprocedure;
  v_col constant text := 'slip_reference_no,';
  v_val constant text := 'v_pay->>''slip_reference_no'',';
  def text := pg_get_functiondef(v_fn);
  a text;
  cnt int;
begin
  if position('po-slip-229' in def) > 0 then
    return;
  end if;
  foreach a in array array[v_col, v_val] loop
    cnt := (length(def) - length(replace(def, a, ''))) / length(a);
    if cnt <> 1 then
      raise exception 'pay_po_ap: anchor % found % times, expected 1, nothing was changed', a, cnt;
    end if;
  end loop;

  def := replace(def, v_col, 'slip_reference_no, slip_keys,');
  def := replace(def, v_val,
    '/* po-slip-229 */ nullif(v_pay->>''slip_reference_no'', v_pay->>''attachment_url''), '
    || 'case when nullif(btrim(v_pay->>''attachment_url''), '''') is null then ''[]''::jsonb '
    || 'else jsonb_build_array(btrim(v_pay->>''attachment_url'')) end,');
  execute def;
end $do$;

notify pgrst, 'reload schema';

commit;
