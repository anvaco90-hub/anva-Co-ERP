-- Was numbered 167 until 2026-12-23 (another branch used the same number). Markers in the live functions keep 167.
-- 195: cancelling a payment or an expense approves its reversal journal (owner decision, 2026-12-22).
-- Before: sales_billing_void_journal (051) mirrors an approved JV as 'รอดำเนินการ', so the books kept showing a
-- cancelled payment as paid until someone approved the reversal by hand. PO payments (144), stock issues (162)
-- and depreciation (163) already approve theirs.
--
--  * new void_journal_and_approve(jv): void as before, then approve the reversal only if the original was approved.
--  * the call is swapped in the LIVE bodies of cancel_expense_payment, cancel_expense, void_payment_preparation and
--    set_expense_status (099 patched two of them, so none is retyped here). Marker 'jv-reversal-approve-167'.
--  * sales_billing_void_journal is unchanged: 162 / 163 / 164 expect its pending reversal.
--  * not covered: update_expense (an edit, not a cancel), sales document and GR cancels. No backfill.
--
-- Idempotent. Apply as one transaction on dev first; reload the PostgREST schema afterwards.
begin;

create or replace function public.void_journal_and_approve(p_jv_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_orig journal_entries%rowtype;
  v_desc text;
  v_before uuid[];
  v_rev uuid;
begin
  select * into v_orig from journal_entries where id = p_jv_id for update;
  v_desc := 'กลับรายการ ' || coalesce(v_orig.description, v_orig.entry_no);

  -- an older pending reversal with the same text may exist (update_expense): only approve the new one
  select coalesce(array_agg(id), '{}') into v_before from journal_entries
   where reference_type is not distinct from v_orig.reference_type
     and reference_id is not distinct from v_orig.reference_id
     and accounting_status = 'รอดำเนินการ' and description = v_desc;

  perform sales_billing_void_journal(p_jv_id, null);

  if v_orig.accounting_status is distinct from 'อนุมัติแล้ว' then
    return;
  end if;

  select id into v_rev from journal_entries
   where reference_type is not distinct from v_orig.reference_type
     and reference_id is not distinct from v_orig.reference_id
     and accounting_status = 'รอดำเนินการ' and description = v_desc
     and id <> all (v_before)
   order by created_at desc, entry_no desc limit 1;
  if v_rev is null then
    raise exception 'กลับรายการไม่สำเร็จ: ไม่พบรายการกลับบัญชีของ %', v_orig.entry_no;
  end if;

  update journal_entries
     set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now()
   where id = v_rev;
end $$;

revoke all on function public.void_journal_and_approve(uuid) from public, anon, authenticated, service_role;

do $do$
declare
  t record;
  def text;
  anchor text;
begin
  for t in
    select * from (values
      ('public.cancel_expense_payment(uuid, text)', 'v_pt'),
      ('public.cancel_expense(uuid, text)', 'v_exp'),
      ('public.void_payment_preparation(uuid, text)', 'v_pt'),
      ('public.set_expense_status(uuid, text, text)', 'v_pt')
    ) as x(fn, rec)
  loop
    def := pg_get_functiondef(t.fn::regprocedure);
    if position('jv-reversal-approve-167' in def) = 0 then
      anchor := format('perform sales_billing_void_journal(%s.journal_entry_id, null);', t.rec);
      if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
        raise exception 'anchor not found exactly once in %, nothing was changed', t.fn;
      end if;
      execute replace(def, anchor,
        format('perform void_journal_and_approve(%s.journal_entry_id); -- jv-reversal-approve-167', t.rec));
    end if;
  end loop;
end $do$;

commit;
