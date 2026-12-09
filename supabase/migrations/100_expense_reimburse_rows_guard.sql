-- MIGRATION 100: a reimbursement counts even when the flag was not set
--   The reimbursement is saved by the client in 3 steps (JV, payment_transactions, expenses.reimbursement_status).
--   If the last step fails, set_expense_status and cancel_expense_payment (both read only the flag) would undo
--   the advance and leave the reimbursement journal live, and pay_expense would still take another advance.
--   All three now also look for the active advance_reimburse row.
-- Safe to run again. After it: reload the PostgREST schema (last line).

begin;

do $do$
declare
  r record;
  def text;
begin
  for r in
    select * from (values
      ('public.set_expense_status(uuid, text, text)',
       $a$if v_e.reimbursement_status = 'คืนเงินแล้ว' then$a$,
       $p$if v_e.reimbursement_status = 'คืนเงินแล้ว' or exists (
         select 1 from payment_transactions
         where document_id = v_e.id and payment_stage = 'advance_reimburse'
           and coalesce(status, 'active') <> 'cancelled') then -- reimburse-rows-100$p$),
      ('public.cancel_expense_payment(uuid, text)',
       $a$if v_pt.payment_method = 'employee_advance' and v_e.reimbursement_status = 'คืนเงินแล้ว' then$a$,
       $p$if v_pt.payment_method = 'employee_advance' and (v_e.reimbursement_status = 'คืนเงินแล้ว' or exists (
         select 1 from payment_transactions
         where document_id = v_e.id and payment_stage = 'advance_reimburse'
           and coalesce(status, 'active') <> 'cancelled')) then -- reimburse-rows-100$p$),
      ('public.pay_expense(uuid, numeric, date, text, uuid, text, text, jsonb, text)',
       $a$if p_method = 'employee_advance' and v_e.reimbursement_status = 'คืนเงินแล้ว' then$a$,
       $p$if p_method = 'employee_advance' and (v_e.reimbursement_status = 'คืนเงินแล้ว' or exists (
         select 1 from payment_transactions
         where document_id = v_e.id and payment_stage = 'advance_reimburse'
           and coalesce(status, 'active') <> 'cancelled')) then -- reimburse-rows-100$p$)
    ) as t(fn, anchor, patch)
  loop
    def := pg_get_functiondef(r.fn::regprocedure);
    if position('reimburse-rows-100' in def) = 0 then
      if (length(def) - length(replace(def, r.anchor, ''))) / length(r.anchor) <> 1 then
        raise exception 'anchor not found exactly once in %, nothing was changed', r.fn;
      end if;
      execute replace(def, r.anchor, r.patch);
    end if;
  end loop;
end $do$;

commit;

notify pgrst, 'reload schema';
