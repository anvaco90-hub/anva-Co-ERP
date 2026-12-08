-- MIGRATION 101: a goods receipt clears the advance paid for its PO
--   A PO paid before the goods arrive is booked Dr advance_deposit. Only a later payment cleared it, so a PO
--   paid in full up front kept both the advance and the receipt's payable open for good.
--   The receipt journal now also posts Dr 2110-01 / Cr advance_deposit, up to this receipt's value.
--   The function is patched in place to keep what 080, 083 and 092 put into it. Journals already approved
--   are not rewritten. Safe to run again.
begin;

do $$
declare
  def text;
  anchor constant text := 'update public.goods_receipts';
  patch constant text := $new$/* advance-clear-101 */
    declare
      v_adv_id uuid;
      v_clear numeric(15,2);
    begin
      -- not acct_role(): it raises when unmapped, which would stop every receipt
      select account_id into v_adv_id from public.accounting_account_roles where role_key = 'advance_deposit';
      select coalesce(sum(l.debit - l.credit), 0) into v_clear
      from public.journal_entry_lines l
      join public.journal_entries j on j.id = l.journal_entry_id
      where l.account_id = v_adv_id and j.accounting_status <> 'ยกเลิก' and j.id <> v_jv_id
        and ((j.reference_type = 'PAY' and j.reference_id = v_gr.po_id)
          or (j.reference_type = 'RI' and j.reference_id in
                (select id from public.goods_receipts where po_id = v_gr.po_id)));

      v_clear := least(v_clear, v_net);
      if v_clear > 0 then
        insert into public.journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
        values
          (v_jv_id, v_ap_acc_id, v_po.vendor_id, v_clear, 0, 'ตัดเจ้าหนี้ด้วยเงินมัดจำ - ' || v_gr.grn_no),
          (v_jv_id, v_adv_id, v_po.vendor_id, 0, v_clear, 'ล้างเงินมัดจำจ่ายล่วงหน้า - ' || v_gr.grn_no);
      end if;
    end;

    $new$;
begin
  def := pg_get_functiondef('public.post_goods_receipt_accounting_and_ap(uuid)'::regprocedure);
  if position('advance-clear-101' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'anchor not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, patch || anchor);
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
