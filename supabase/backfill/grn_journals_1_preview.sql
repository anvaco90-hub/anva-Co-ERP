-- Read only. Goods receipts that have no live 'RI' journal entry, and what the backfill would post.
-- jv_vat should equal tax_vat. exp_jv_exists = true means an expense journal may already carry this purchase:
-- leave that receipt to accounting.
with missing as (
  select gr.id, gr.grn_no, gr.po_id, gr.received_date,
         (select round(coalesce(sum(i.qty_received * coalesce(i.unit_cost, 0)), 0), 2)
            from public.goods_receipt_items i where i.grn_id = gr.id) as base,
         case when gr.po_id is null then 7
              else (select t.eff_vat_rate from public.resolve_po_effective_tax(gr.po_id) t) end as vat_rate
  from public.goods_receipts gr
  where not exists (select 1 from public.journal_entries j
                    where j.reference_type = 'RI' and j.reference_id = gr.id and j.accounting_status <> 'ยกเลิก')
)
select m.grn_no,
       p.po_no,
       m.received_date,
       m.base as jv_inventory_1140,
       case when m.vat_rate > 0 then round(m.base * m.vat_rate / 100.0, 2) else 0 end as jv_vat,
       m.base + case when m.vat_rate > 0 then round(m.base * m.vat_rate / 100.0, 2) else 0 end as jv_payable_2110,
       (select sum(t.vat_amount) from public.tax_records t
         where t.tax_type = 'INPUT_VAT' and t.document_no = m.grn_no and t.status <> 'ยกเลิก') as tax_vat,
       (select sum(a.total_debt) from public.accounts_payable a where a.po_id = m.po_id) as ap_total_of_po,
       exists (select 1 from public.expenses e
                 join public.journal_entries j on j.reference_type = 'EXP' and j.reference_id = e.id
                where e.po_id = m.po_id and j.accounting_status <> 'ยกเลิก') as exp_jv_exists
from missing m
left join public.purchase_orders p on p.id = m.po_id
order by m.grn_no;
