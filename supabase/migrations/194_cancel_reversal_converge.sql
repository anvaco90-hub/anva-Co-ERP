-- 194: one version of the cancel functions after two branches were merged (2026-12-23).
-- Both branches used numbers 167-171, and two files approve the same reversal journals in different ways:
--   A. 170_document_cancel_reversal_approved: swaps the void call for void_journal_and_approve.
--   B. 167_ri_journal_approved (cancel_purchase_order) and 171_sales_cancel_approve_reversal
--      (cancel_sales_document): keep the void call and approve the reversal after it.
-- A then B: B stops, its anchor is gone. B then A: A installs, then every cancel of a document with an approved
-- journal fails, because B no longer finds a pending reversal.
-- B is kept: it also stamps source_key 'REV:' || original id, so a journal can be reversed only once.
--
-- 1. cancel_sales_document and cancel_purchase_order: the swaps made by A are put back. Skipped where A never ran.
-- 2. update_expense: the two changes only A makes are added where they are missing.
-- No data is changed.
--
-- Order. The files 167-171 are named in full because the numbers repeat. One file at a time, stop at the first error.
--   dev (has A, not B): 194, then 167_ri_journal_approved, 168_reimburse_expense_advance, 169_payroll_no_overlap,
--     170_post_credit_note, 171_sales_cancel_approve_reversal, 172 to 193.
--     Between 194 and 171_sales a cancelled sales document or PO leaves its reversal journal pending.
--   preview (has B): 167_payment_cancel_reversal_approved, 168_po_budget_category, 169_project_contract_quotation,
--     171_expense_accounts, then 194. Never 170_document_cancel_reversal_approved.
--   production (has neither; back up first): every missing file up to 193 in file name order, without
--     170_document_cancel_reversal_approved, then 194.
-- After 194 never run 170_document_cancel_reversal_approved again.
--
-- Idempotent. Run in the SQL Editor as one script. Needs 167_payment_cancel_reversal_approved.
begin;

do $do$
declare
  t record;
  def text;
begin
  -- plpgsql does not check called functions when one is created: without it every expense edit would fail
  if to_regprocedure('public.void_journal_and_approve(uuid)') is null then
    raise exception 'apply 167_payment_cancel_reversal_approved first, nothing was changed';
  end if;

  -- 1. put the original void calls back
  for t in
    select * from (values
      ('public.cancel_sales_document(text, uuid, text, boolean)', 1,
       'perform void_journal_and_approve((select journal_entry_id from credit_notes where id = v_ids[i])); perform sales_billing_void_journal(null, v_nos[i]); -- jv-reversal-approve-170-cn',
       'perform sales_billing_void_journal((select journal_entry_id from credit_notes where id = v_ids[i]), v_nos[i]);'),
      ('public.cancel_sales_document(text, uuid, text, boolean)', 2,
       'perform void_journal_and_approve((select journal_entry_id from tax_receipts where id = v_ids[i])); perform sales_billing_void_journal(null, v_nos[i]); -- jv-reversal-approve-170-inv',
       'perform sales_billing_void_journal((select journal_entry_id from tax_receipts where id = v_ids[i]), v_nos[i]);'),
      ('public.cancel_sales_document(text, uuid, text, boolean)', 3,
       'perform void_journal_and_approve(v_jv.id); perform sales_billing_void_journal(null, v_nos[i]); -- jv-reversal-approve-170-bl',
       'perform sales_billing_void_journal(v_jv.id, v_nos[i]);'),
      ('public.cancel_purchase_order(uuid, text)', 4,
       'perform void_journal_and_approve(v_gr.journal_entry_id); -- jv-reversal-approve-170-gr',
       'perform sales_billing_void_journal(v_gr.journal_entry_id, null);')
    ) as x(fn, step, swapped, original)
    order by step
  loop
    def := pg_get_functiondef(t.fn::regprocedure);
    if position(substring(t.swapped from 'jv-reversal-approve-170-[a-z]+') in def) > 0 then
      if (length(def) - length(replace(def, t.swapped, ''))) / length(t.swapped) <> 1 then
        raise exception 'swapped call not found exactly once in %, nothing was changed', t.fn;
      end if;
      execute replace(def, t.swapped, t.original);
    end if;
  end loop;

  -- 2. editing an expense: approve the reversal, and the new journal when the old one was approved (same text as 170)
  for t in
    select * from (values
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
