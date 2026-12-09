-- Journal entries for RI2026-0001, 0002 and 0004. Their POs are VAT included, but these older receipts stored
-- the unit cost with VAT inside, so the VAT is taken out of the receipt total instead of added on top.
-- Accounts payable, stock cost and tax records are not changed. Safe to run again.
do $$
declare
  r record;
  v_inv uuid;
  v_vat_acc uuid;
  v_ap uuid;
  v_gross numeric(15,2);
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
    select gr.id, gr.grn_no, gr.received_date, gr.received_by,
           p.project_id, p.vendor_id, p.tax_type, p.vat_rate, p.grand_total
    from public.goods_receipts gr
    join public.purchase_orders p on p.id = gr.po_id
    where gr.grn_no in ('RI2026-0001', 'RI2026-0002', 'RI2026-0004')
      and not exists (select 1 from public.journal_entries j
                      where j.reference_type = 'RI' and j.reference_id = gr.id and j.accounting_status <> 'ยกเลิก')
    order by gr.grn_no
  loop
    select round(coalesce(sum(qty_received * coalesce(unit_cost, 0)), 0), 2) into v_gross
    from public.goods_receipt_items where grn_id = r.id;
    if r.tax_type <> 'vat_included' or v_gross <> r.grand_total then
      raise exception '% does not look like a VAT included receipt of the whole PO, nothing was posted', r.grn_no;
    end if;
    v_vat := round(v_gross * r.vat_rate / (100 + r.vat_rate), 2);

    insert into public.journal_entries (
      entry_no, entry_date, reference_type, reference_id, project_id, description, accounting_status, created_by
    ) values (
      public.generate_journal_entry_no(r.received_date, 'JV'), r.received_date, 'RI', r.id, r.project_id,
      'รับวัสดุก่อสร้างเข้าคลังสโตร์และตั้งเจ้าหนี้ตามใบรับของ ' || r.grn_no,
      'รอดำเนินการ', r.received_by
    ) returning id into v_jv;

    insert into public.journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv, v_inv, r.vendor_id, v_gross - v_vat, 0, 'รับวัสดุเข้าสโตร์ - ' || r.grn_no),
           (v_jv, v_vat_acc, r.vendor_id, v_vat, 0, 'ภาษีซื้อ - ' || r.grn_no),
           (v_jv, v_ap, r.vendor_id, 0, v_gross, 'เจ้าหนี้การค้า - ' || r.grn_no);

    update public.goods_receipts set journal_entry_id = v_jv where id = r.id;
    v_count := v_count + 1;
  end loop;

  raise notice 'posted % journal entries', v_count;
end $$;

select gr.grn_no, j.entry_no, a.account_code, l.debit, l.credit
from public.journal_entries j
join public.goods_receipts gr on gr.id = j.reference_id
join public.journal_entry_lines l on l.journal_entry_id = j.id
join public.chart_of_accounts a on a.id = l.account_id
where j.reference_type = 'RI' and gr.grn_no in ('RI2026-0001', 'RI2026-0002', 'RI2026-0004')
order by gr.grn_no, a.account_code;
