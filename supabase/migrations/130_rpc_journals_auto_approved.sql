-- 130: journals posted by payment and receipt RPCs are approved in the same transaction (known-bugs M3).
-- Before: pay_expense, pay_payment_preparation, create_tax_receipt and create_cash_tax_receipt left their JV
-- 'รอดำเนินการ' until an accountant pressed approve in JournalEntriesPage. Owner decision: the RPC approves.
-- Each function gets one extra statement after its lines are in, so check_journal_entry_balance still runs
-- (balanced, not empty). It is skipped when the debit total is 0 so a zero JV cannot fail the whole payment.
-- Void paths already handle approved JVs (sales_billing_void_journal: approved -> reversing JV).
-- Not touched: confirm_stock_issue (already inserts 'อนุมัติแล้ว'), expense_post_journal (EXP JV keeps its approval flow),
-- and JVs that already exist (no backfill: approve those by hand in JournalEntriesPage).
-- Idempotent: marker 'jv-auto-approve-130'. Stops with "nothing was changed" if an anchor is not found exactly once.

begin;

do $$
declare
  r record;
  def text;
  approve constant text :=
    $s$update journal_entries set accounting_status = 'อนุมัติแล้ว'
  where id = v_jv_id and (select coalesce(sum(debit), 0) from journal_entry_lines where journal_entry_id = v_jv_id) > 0; -- jv-auto-approve-130$s$;
begin
  for r in
    select * from (values
      ('public.pay_expense(uuid, numeric, date, text, uuid, text, text, jsonb, text)',
       $a$  -- same fields the old reimbursement flow (ExpenseFormModal / ExpensesPage) reads for "รอคืนเงินสำรองจ่าย"$a$,
       true),
      ('public.pay_payment_preparation(uuid, date, uuid, text, jsonb, text)',
       $a$    if v_dr <> v_cr then
      raise exception 'JV ไม่สมดุล (เดบิต % เครดิต %)', v_dr, v_cr;
    end if;$a$,
       false),
      ('public.create_tax_receipt(uuid, date, date, text, numeric, jsonb, text, numeric)',
       $a$update tax_receipts set journal_entry_id = v_jv_id where id = v_inv.id returning * into v_inv;$a$,
       false),
      ('public.create_cash_tax_receipt(jsonb, jsonb, text, numeric, jsonb)',
       $a$update tax_receipts set journal_entry_id = v_jv_id where id = v_inv.id returning * into v_inv;$a$,
       false)
    ) as t(fn, anchor, before_anchor)
  loop
    def := pg_get_functiondef(r.fn::regprocedure);
    if position('jv-auto-approve-130' in def) = 0 then
      if (length(def) - length(replace(def, r.anchor, ''))) / length(r.anchor) <> 1 then
        raise exception 'anchor not found exactly once in %, nothing was changed', r.fn;
      end if;
      if r.before_anchor then
        def := replace(def, r.anchor, '  ' || approve || E'\n\n' || r.anchor);
      else
        def := replace(def, r.anchor, r.anchor || E'\n  ' || approve);
      end if;
      execute def;
    end if;
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';
