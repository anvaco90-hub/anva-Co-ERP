-- Posts the missing 'RI' journal entry for goods receipts. Run grn_journals_1_preview.sql first.
-- Same lines as post_goods_receipt_accounting_and_ap, but accounts payable is not touched.
-- New entries are 'รอดำเนินการ' for accounting to approve. Safe to run again: posted receipts are skipped,
-- and so are receipts whose PO already has an expense journal.
-- v_only lists the receipts to post. RI2026-0001, 0002 and 0004 are left out: their accounts payable total
-- is lower than receipt plus VAT, so the VAT on those POs has to be settled first.
do $$
declare
  v_only constant text[] := array['RI2026-0003', 'RI2026-0005', 'RI2026-0006', 'RI2026-0007',
                                  'RI2026-0008', 'RI2026-0009', 'RI2026-0010'];
  r record;
  v_inv uuid;
  v_vat_acc uuid;
  v_ap uuid;
  v_base numeric(15,2);
  v_rate numeric;
  v_vat numeric(15,2);
  v_jv uuid;
  v_count int := 0;
begin
  select id into v_inv from public.chart_of_accounts where account_code = '1140-01';
  select id into v_vat_acc from public.chart_of_accounts where account_code = '1150-01';
  select id into v_ap from public.chart_of_accounts where account_code = '2110-01';
  if v_inv is null or v_vat_acc is null or v_ap is null then
    raise exception 'account 1140-01, 1150-01 or 2110-01 is missing, nothing was posted';
  end if;

  for r in
    select gr.id, gr.grn_no, gr.po_id, gr.received_date, gr.received_by, p.project_id, p.vendor_id
    from public.goods_receipts gr
    left join public.purchase_orders p on p.id = gr.po_id
    where gr.grn_no = any (v_only)
      and not exists (select 1 from public.journal_entries j
                      where j.reference_type = 'RI' and j.reference_id = gr.id and j.accounting_status <> 'ยกเลิก')
      and not exists (select 1 from public.expenses e
                        join public.journal_entries j on j.reference_type = 'EXP' and j.reference_id = e.id
                      where e.po_id = gr.po_id and j.accounting_status <> 'ยกเลิก')
    order by gr.grn_no
  loop
    select round(coalesce(sum(qty_received * coalesce(unit_cost, 0)), 0), 2) into v_base
    from public.goods_receipt_items where grn_id = r.id;
    continue when v_base <= 0;

    v_rate := 7;
    if r.po_id is not null then
      select eff_vat_rate into v_rate from public.resolve_po_effective_tax(r.po_id);
    end if;
    v_vat := case when v_rate > 0 then round(v_base * v_rate / 100.0, 2) else 0 end;

    insert into public.journal_entries (
      entry_no, entry_date, reference_type, reference_id, project_id, description, accounting_status, created_by
    ) values (
      public.generate_journal_entry_no(coalesce(r.received_date, current_date), 'JV'),
      coalesce(r.received_date, current_date), 'RI', r.id, r.project_id,
      'รับวัสดุก่อสร้างเข้าคลังสโตร์และตั้งเจ้าหนี้ตามใบรับของ ' || r.grn_no,
      'รอดำเนินการ', r.received_by
    ) returning id into v_jv;

    insert into public.journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv, v_inv, r.vendor_id, v_base, 0, 'รับวัสดุเข้าสโตร์ - ' || r.grn_no),
           (v_jv, v_ap, r.vendor_id, 0, v_base + v_vat, 'เจ้าหนี้การค้า - ' || r.grn_no);
    if v_vat > 0 then
      insert into public.journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
      values (v_jv, v_vat_acc, r.vendor_id, v_vat, 0, 'ภาษีซื้อ - ' || r.grn_no);
    end if;

    if (select sum(debit) - sum(credit) from public.journal_entry_lines where journal_entry_id = v_jv) <> 0 then
      raise exception 'journal for % does not balance, nothing was posted', r.grn_no;
    end if;

    update public.goods_receipts set journal_entry_id = v_jv where id = r.id;
    update public.tax_records set journal_entry_id = v_jv
    where tax_type = 'INPUT_VAT' and document_no = r.grn_no and status <> 'ยกเลิก' and journal_entry_id is null;
    v_count := v_count + 1;
  end loop;

  raise notice 'posted % journal entries', v_count;
end $$;

-- Result: every receipt journal with its lines.
select gr.grn_no, j.entry_no, j.accounting_status, a.account_code, l.debit, l.credit
from public.journal_entries j
join public.goods_receipts gr on gr.id = j.reference_id
join public.journal_entry_lines l on l.journal_entry_id = j.id
join public.chart_of_accounts a on a.id = l.account_id
where j.reference_type = 'RI'
order by gr.grn_no, a.account_code;
