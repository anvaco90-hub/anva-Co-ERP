-- SUPERSEDED by migrations/199_cancel_reversal_converge.sql. Do not run: it breaks PO and sales cancels.
-- Kept because it was applied on dev and tests check that 199 undoes it. "167" below is now 195_payment_*.
-- 170: the cancel / edit paths 167 left out also approve their reversal journal.
--  * cancel_sales_document (CN, tax receipt, BL), cancel_purchase_order (goods receipts) and update_expense.
--  * The calls are swapped in the LIVE function bodies; 167's void_journal_and_approve(jv) does the work.
--    It passes no document no, so sales documents call sales_billing_void_journal(null, no) after it
--    to still void the output VAT rows found by document no.
--  * update_expense replaces the journal: when the old one was approved, the new one is approved too, or the
--    expense would drop out of the books until someone approved it.
--  * A pending original is simply cancelled, as before. No backfill. Needs 167.
--
-- Idempotent. Apply as one transaction on dev first; reload the PostgREST schema afterwards.
begin;

do $do$
declare
  t record;
  def text;
begin
  -- plpgsql does not check called functions when one is created: without 167 every cancel would fail at run time
  if to_regprocedure('public.void_journal_and_approve(uuid)') is null then
    raise exception 'apply migration 167 first, nothing was changed';
  end if;
  for t in
    select * from (values
      ('public.cancel_sales_document(text, uuid, text, boolean)', 1,
       'perform sales_billing_void_journal((select journal_entry_id from credit_notes where id = v_ids[i]), v_nos[i]);',
       'perform void_journal_and_approve((select journal_entry_id from credit_notes where id = v_ids[i])); perform sales_billing_void_journal(null, v_nos[i]); -- jv-reversal-approve-170-cn'),
      ('public.cancel_sales_document(text, uuid, text, boolean)', 2,
       'perform sales_billing_void_journal((select journal_entry_id from tax_receipts where id = v_ids[i]), v_nos[i]);',
       'perform void_journal_and_approve((select journal_entry_id from tax_receipts where id = v_ids[i])); perform sales_billing_void_journal(null, v_nos[i]); -- jv-reversal-approve-170-inv'),
      ('public.cancel_sales_document(text, uuid, text, boolean)', 3,
       'perform sales_billing_void_journal(v_jv.id, v_nos[i]);',
       'perform void_journal_and_approve(v_jv.id); perform sales_billing_void_journal(null, v_nos[i]); -- jv-reversal-approve-170-bl'),
      ('public.cancel_purchase_order(uuid, text)', 4,
       'perform sales_billing_void_journal(v_gr.journal_entry_id, null);',
       'perform void_journal_and_approve(v_gr.journal_entry_id); -- jv-reversal-approve-170-gr'),
      ('public.update_expense(uuid, jsonb, jsonb)', 5,
       'perform sales_billing_void_journal(v_exp.journal_entry_id, null);',
       'perform void_journal_and_approve(v_exp.journal_entry_id); -- jv-reversal-approve-170-exp'),
      ('public.update_expense(uuid, jsonb, jsonb)', 6,
       'perform expense_post_journal(p_id);',
       'perform expense_post_journal(p_id);
    update journal_entries set accounting_status = ''อนุมัติแล้ว'', approved_by = auth.uid(), approved_at = now()
     where id = (select journal_entry_id from expenses where id = p_id) and accounting_status = ''รอดำเนินการ''
       and exists (select 1 from journal_entries o where o.id = v_exp.journal_entry_id and o.accounting_status = ''อนุมัติแล้ว''); -- jv-reversal-approve-170-new')
    ) as x(fn, step, anchor, patch)
    order by step
  loop
    def := pg_get_functiondef(t.fn::regprocedure);
    -- the marker is the trailing comment of the patch
    if position(substring(t.patch from 'jv-reversal-approve-170-[a-z]+') in def) = 0 then
      if (length(def) - length(replace(def, t.anchor, ''))) / length(t.anchor) <> 1 then
        raise exception 'anchor not found exactly once in %, nothing was changed', t.fn;
      end if;
      execute replace(def, t.anchor, t.patch);
    end if;
  end loop;
end $do$;

commit;

notify pgrst, 'reload schema';
