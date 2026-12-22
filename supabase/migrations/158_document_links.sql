-- ============================================================================
-- Migration 158: document_links(p_type, p_id) -- the single "what is linked" query
--  - Used by the UI delete dialog (src/lib/documentLinks.js) and, from Task 4, by the
--    BEFORE DELETE guard (it raises with the first 3 doc_no). Rows = documents or
--    journals that reference (p_type, p_id); no rows = nothing links to it.
--  - Output: doc_type text, doc_id uuid, doc_no text, status text, relation text.
--    doc_type codes: QT BL INV CN DN PR PO GR AP PV(payment_transactions) PAY(payment
--    preparation) EXP ASSET ISS ADJ LOT(stock_lots) JV DEP(depreciation posting) PAYROLL,
--    and from PROJECT also BOQ RET LABOR(daily_labor_sheets) FLEET SITE(staff_site_logs).
--    Every code has a Thai label in src/lib/docTypeLabels.js (tests/documentLinks.test.js).
--  - Input p_type codes: QT BOQ BL INV CN DN PR PO GR PAY EXP ISS ADJ ITEM ASSET PROJECT
--    RET LABOR FLEET SITE JV. DN (delivery_notes): nothing references a DN and no DN
--    posts a journal (no journal insert for delivery_notes in dev_schema.sql or
--    migrations 111-157), so DN returns no rows today; it still checks journals by
--    reference_id in case a DN JV is added later.
--  - Unknown p_type, null p_type or null p_id RAISE (errcode 22023):
--      'document_links: ประเภทเอกสารไม่รองรับ (unknown document type): <type>'
--      'document_links: ไม่ระบุเอกสาร (p_id is null)'
--    Raise, not empty: the delete guard reads "no rows" as "safe to delete", so an empty
--    answer for a typo would fail open.
--
--  Cancelled rows: a referencing row in its table's cancelled status is NOT returned,
--  EXCEPT where the referencing FK is NO ACTION/RESTRICT (the FK still blocks the delete,
--  so the row is returned with its real status and the user gets a named reason instead
--  of a raw FK error; design spec 5.1). Those any-status columns are:
--    delivery_notes.quotation_id (RESTRICT), tax_receipts.billing_id, purchase_orders.pr_id,
--    goods_receipts.po_id, quotations/journal_entries/payroll_entries/stock_issues.project_id,
--    stock_adjustments/stock_lots.source_project_id, payroll_entries.expense_id.
--  ITEM is a separate rule, not an FK one: delete_inventory_item_cascade nulls
--  purchase_order_items/quotation_items.item_id and deletes stock_issue_items,
--  stock_adjustments and stock_lots, so the FK never blocks an item delete. ITEM returns
--  lots, issue lines and adjustments in any status (real stock history), and PO/QT lines
--  only when the parent PO/QT is not cancelled (cancelled links do not block, Review Focus 2).
--  PROJECT also returns the live (not cancelled) rows of the ON DELETE SET NULL tables that
--  carry project_id: boqs, sales_invoices, tax_receipts, credit_notes, delivery_notes,
--  purchase_requisitions, purchase_orders, expenses, retention_guarantees (RET),
--  daily_labor_lines -> daily_labor_sheets (LABOR, sheet not 'ยกเลิก'), and fleet_card_expenses
--  (FLEET) / staff_site_logs (SITE), which have no status column (any row). Policy (Task 7
--  controller ruling): a project is deletable only when no live document points at it.
--  Without these rows the FK would silently null the project link of those documents.
--  payment_transactions.project_id and tax_records.project_id (SET NULL) are not listed: they
--  hang off a document listed here or its journal (owner may still review). The existing
--  journal_entries.project_id row (JV, any status) is unchanged. Each added row is one
--  project_id filter per table, the same cost shape as the existing QT/JV rows.
--  Callers that want live links only (e.g. Task 6 cancel_purchase_requisition, which is
--  allowed when every PO is cancelled) must filter on the returned status.
--  ASSET returns no rows for an asset id that does not exist: a UI caller must not read
--  "no rows" as "deletable" without first having loaded the asset.
--
--  Cancelled values per table (from CHECK constraints / cancel RPCs in dev_schema.sql 2026-12-15):
--    quotations.status 'cancelled'            sales_invoices.status 'ยกเลิก'
--    tax_receipts.status 'ยกเลิก' (CHECK)      credit_notes.status 'ยกเลิก' (null = issued)
--    delivery_notes.status 'ยกเลิก' (CHECK)    purchase_requisitions.status 'cancelled' (CHECK)
--    purchase_orders.status 'cancelled' (CHECK) goods_receipts.accounting_status 'ยกเลิก'
--    accounts_payable.status 'cancelled'      payment_transactions.status 'cancelled' (null = active)
--    payment_preparations.status 'ยกเลิก'      expenses.status 'ยกเลิก'
--    journal_entries.accounting_status 'ยกเลิก' (others: 'รอดำเนินการ', 'รออนุมัติ', 'อนุมัติแล้ว')
--    asset_depreciation_postings.status 'cancelled'  payroll_entries.status 'cancelled' (CHECK)
--    stock_issues.approval_status 'ไม่อนุมัติ' (rejected) and 'ยกเลิก' (cancelled, migration 162;
--      the ISS rows below are NO ACTION FK rows, returned with any status by design)
--    stock_lots, stock_adjustments, company_assets: no cancelled status.
--
--  Journals of a document = journal_entries with reference_id = the document id (ANY
--  reference_type: uuids are unique, and the type codes differ from the doc codes:
--  BL='INV', INV='RC' or 'CN', GR='RI', CN JV points at its INV/BL, PAY JVs point at the
--  payment_transactions row or the PO) UNION the header's own journal_entry_id column.
--  Module journals (RET/LABOR/FLEET/SITE) match on journal_entries.source_key prefix.
--
--  Mapping verified on dev_schema.sql (2026-12-15) and migrations 144-157 (no change to
--  these tables). Deviations from the plan text:
--    - BL also returns its journals (reference_id = BL id, posted by on_sales_invoice_status_change);
--      the plan's journal list omits BL, which would orphan a posted BL's JV.
--    - PO also returns its direct payment JVs (reference_id = PO id) and journals of its GRs come via GR.
--    - PAY accepts a payment_preparations id OR a payment_transactions id (both mean "payment").
--    - SITE: the journal prefix is 'ALLOC:<YYYY-MM>:' (allocPrefix in src/lib/moduleJournal.js);
--      p_id is a staff_site_logs or staff_salaries row id, whose month selects the prefix.
--    - FLEET: prefix is month-level 'FLEET:<YYYY-MM>:' from fleet_card_expenses.transaction_date.
--    - EXP also returns payroll_entries.expense_id (FK NO ACTION).
--  Left out: none of the plan's tables/columns is missing on the dump.
-- Idempotent. Apply as one transaction; reload the PostgREST schema afterwards.
-- ============================================================================
begin;

create or replace function public.document_links(p_type text, p_id uuid)
returns table (doc_type text, doc_id uuid, doc_no text, status text, relation text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ref_id uuid := p_id;   -- journals whose reference_id is this id belong to the document
  v_jv uuid[] := '{}';     -- plus these journal ids (header journal_entry_id columns)
  v_prefix text;           -- plus module journals whose source_key starts with this
  v_journals boolean := false;
  v_month text;
  v_asset company_assets%rowtype;
begin
  if p_type is null or p_type not in (
    'QT', 'BOQ', 'BL', 'INV', 'CN', 'DN', 'PR', 'PO', 'GR', 'PAY', 'EXP', 'ISS', 'ADJ',
    'ITEM', 'ASSET', 'PROJECT', 'RET', 'LABOR', 'FLEET', 'SITE', 'JV'
  ) then
    raise exception 'document_links: ประเภทเอกสารไม่รองรับ (unknown document type): %', coalesce(p_type, '<null>')
      using errcode = '22023';
  end if;
  if p_id is null then
    raise exception 'document_links: ไม่ระบุเอกสาร (p_id is null)' using errcode = '22023';
  end if;

  if p_type = 'QT' then
    return query
    select * from (
      select 'BL'::text, b.id, b.invoice_no, b.status, 'child'::text
        from sales_invoices b where b.quotation_id = p_id and b.status <> 'ยกเลิก'
      union all
      select 'INV', r.id, r.receipt_no, r.status, 'child'
        from tax_receipts r where r.quotation_id = p_id and r.status <> 'ยกเลิก'
      union all
      select 'CN', c.id, c.cn_no, c.status, 'child'
        from credit_notes c where c.quotation_id = p_id and coalesce(c.status, 'ออกแล้ว') <> 'ยกเลิก'
      union all  -- FK RESTRICT: any status
      select 'DN', d.id, d.dn_no, d.status, 'child'
        from delivery_notes d where d.quotation_id = p_id
      union all
      select 'PR', pr.id, pr.pr_no, pr.status, 'child'
        from purchase_requisitions pr where pr.quotation_id = p_id and pr.status <> 'cancelled'
      union all
      select 'PO', po.id, po.po_no, po.status, 'child'
        from purchase_orders po where po.quotation_id = p_id and po.status <> 'cancelled'
    ) t(dt, di, dn, ds, rl) order by 1, 3;

  elsif p_type = 'BOQ' then
    return query
    select 'QT'::text, q.id, q.quotation_no, q.status, 'child'::text
      from quotations q where q.boq_id = p_id and coalesce(q.status, '') not in ('cancelled', 'canceled', 'ยกเลิก', 'rejected', 'ไม่อนุมัติ')
     order by 3;

  elsif p_type = 'BL' then
    return query
    select * from (
      select 'INV'::text, r.id, r.receipt_no, r.status, 'child'::text  -- FK NO ACTION: any status
        from tax_receipts r where r.billing_id = p_id
      union all
      select 'CN', c.id, c.cn_no, c.status, 'child'
        from credit_notes c where c.invoice_id = p_id and coalesce(c.status, 'ออกแล้ว') <> 'ยกเลิก'
    ) t(dt, di, dn, ds, rl) order by 1, 3;
    v_journals := true;

  elsif p_type = 'INV' then
    return query
    select 'CN'::text, c.id, c.cn_no, c.status, 'child'::text
      from credit_notes c where c.tax_receipt_id = p_id and coalesce(c.status, 'ออกแล้ว') <> 'ยกเลิก'
     order by 3;
    select coalesce(array_agg(r.journal_entry_id), '{}') into v_jv from tax_receipts r where r.id = p_id;
    v_journals := true;

  elsif p_type = 'CN' then
    select coalesce(array_agg(c.journal_entry_id), '{}') into v_jv from credit_notes c where c.id = p_id;
    v_journals := true;

  elsif p_type = 'DN' then
    v_journals := true;  -- no DN journals exist today; reference_id match only

  elsif p_type = 'PR' then
    return query
    select 'PO'::text, po.id, po.po_no, po.status, 'child'::text  -- FK NO ACTION: any status
      from purchase_orders po where po.pr_id = p_id
     order by 3;

  elsif p_type = 'PO' then
    return query
    select * from (
      select 'GR'::text, g.id, g.grn_no, g.accounting_status, 'child'::text  -- FK NO ACTION: any status
        from goods_receipts g where g.po_id = p_id
      union all
      select 'PV', pt.id, pt.transaction_no, coalesce(pt.status, 'active'), 'payment'
        from payment_transactions pt
       where coalesce(pt.status, 'active') <> 'cancelled'
         and ((pt.document_type = 'PO' and pt.document_id = p_id)
           or (pt.document_type = 'AP' and pt.document_id in (select ap.id from accounts_payable ap where ap.po_id = p_id)))
      union all
      select 'AP', ap.id, ap.ap_no, ap.status, 'payment'
        from accounts_payable ap
       where ap.po_id = p_id and coalesce(ap.status, '') <> 'cancelled'
         and (coalesce(ap.paid_amount, 0) > 0
           or exists (select 1 from payment_transactions pt
                       where pt.document_type = 'AP' and pt.document_id = ap.id
                         and coalesce(pt.status, 'active') <> 'cancelled'))
      union all
      select 'EXP', e.id, e.expense_no, e.status, 'child'
        from expenses e where e.po_id = p_id and e.status <> 'ยกเลิก'
    ) t(dt, di, dn, ds, rl) order by 1, 3;
    v_journals := true;

  elsif p_type = 'GR' then
    select coalesce(array_agg(g.journal_entry_id), '{}') into v_jv from goods_receipts g where g.id = p_id;
    v_journals := true;

  elsif p_type = 'PAY' then
    -- a payment_preparations id (its JVs hang off payment_transactions document_type 'PAY')
    -- or a payment_transactions id (its JV has reference_id = the transaction id)
    select coalesce(array_agg(pt.journal_entry_id), '{}') into v_jv
      from payment_transactions pt
     where pt.id = p_id or (pt.document_type = 'PAY' and pt.document_id = p_id);
    v_journals := true;

  elsif p_type = 'EXP' then
    return query
    select * from (
      select 'PV'::text, pt.id, pt.transaction_no, coalesce(pt.status, 'active'), 'payment'::text
        from payment_transactions pt
       where pt.document_type = 'EXP' and pt.document_id = p_id and coalesce(pt.status, 'active') <> 'cancelled'
      union all
      select distinct 'PAY', pp.id, pp.pay_no, pp.status, 'payment'
        from payment_preparation_items i join payment_preparations pp on pp.id = i.payment_preparation_id
       where i.expense_id = p_id and pp.status <> 'ยกเลิก'
      union all
      select 'ASSET', a.id, a.asset_code, a.status, 'child'
        from company_assets a where a.source_expense_id = p_id
      union all  -- FK NO ACTION: any status
      select 'PAYROLL', pe.id, pe.run_code, pe.status, 'child'
        from payroll_entries pe where pe.expense_id = p_id
    ) t(dt, di, dn, ds, rl) order by 1, 3;
    select coalesce(array_agg(e.journal_entry_id), '{}') into v_jv from expenses e where e.id = p_id;
    v_journals := true;

  elsif p_type = 'ISS' then
    select coalesce(array_agg(s.journal_entry_id), '{}') into v_jv from stock_issues s where s.id = p_id;
    v_journals := true;

  elsif p_type = 'ADJ' then
    select coalesce(array_agg(a.journal_entry_id), '{}') into v_jv from stock_adjustments a where a.id = p_id;
    v_journals := true;

  elsif p_type = 'ITEM' then
    -- lots / issue lines / adjustments: any status (stock history the cascade would delete);
    -- PO / QT lines: only live parents (the cascade nulls their item_id, so the FK never blocks)
    return query
    select * from (
      select 'LOT'::text, l.id, coalesce(g.grn_no, l.lot_type || ' ' || l.received_date::text), l.lot_type, 'stock'::text
        from stock_lots l
        left join goods_receipt_items gi on gi.id = l.grn_item_id
        left join goods_receipts g on g.id = gi.grn_id
       where l.item_id = p_id
      union all
      select distinct 'ISS', s.id, s.issue_no, s.approval_status, 'stock'
        from stock_issue_items si join stock_issues s on s.id = si.issue_id
       where si.item_id = p_id
      union all
      select 'ADJ', a.id, a.adj_no, null::text, 'stock'
        from stock_adjustments a where a.item_id = p_id
      union all
      select distinct 'PO', po.id, po.po_no, po.status, 'line'
        from purchase_order_items pi join purchase_orders po on po.id = pi.po_id
       where pi.item_id = p_id and po.status <> 'cancelled'
      union all
      select distinct 'QT', q.id, q.quotation_no, q.status, 'line'
        from quotation_items qi join quotations q on q.id = qi.quotation_id
       where qi.item_id = p_id and coalesce(q.status, '') not in ('cancelled', 'canceled', 'ยกเลิก', 'rejected', 'ไม่อนุมัติ')
    ) t(dt, di, dn, ds, rl) order by 1, 3;

  elsif p_type = 'ASSET' then
    select * into v_asset from company_assets a where a.id = p_id;
    if found then
      -- shortcut: asset_depreciation_postings is period-level (no per-asset link), so any
      -- non-cancelled posting whose period_end >= the asset's purchase date (or any posting at
      -- all when the date is null) blocks; upgrade to a per-asset posting-lines table if this
      -- blocks too many deletes.
      return query
      select 'DEP'::text, d.id, d.posting_no, d.status, 'depreciation'::text
        from asset_depreciation_postings d
       where coalesce(d.status, 'posted') <> 'cancelled'
         and (coalesce(v_asset.purchase_date, v_asset.start_use_date) is null
           or d.period_end >= coalesce(v_asset.purchase_date, v_asset.start_use_date))
       order by 3;
      if v_asset.source_expense_id is not null then
        v_ref_id := v_asset.source_expense_id;
        select coalesce(array_agg(e.journal_entry_id), '{}') into v_jv from expenses e where e.id = v_asset.source_expense_id;
        v_journals := true;
      end if;
    end if;

  elsif p_type = 'PROJECT' then
    -- NO ACTION FKs (QT, JV, PAYROLL, ISS, ADJ, LOT): any status.
    -- ON DELETE SET NULL FKs (the rest): live rows only, so a delete never silently strips
    -- a live document of its project (cost) link; cancelled values as in the branches above.
    return query
    select * from (
      select 'QT'::text, q.id, q.quotation_no, q.status, 'project'::text
        from quotations q where q.project_id = p_id
      union all
      select 'BOQ', b.id, b.boq_no, b.status, 'project'
        from boqs b where b.project_id = p_id and coalesce(b.status, '') <> 'cancelled'
      union all
      select 'BL', s.id, s.invoice_no, s.status, 'project'
        from sales_invoices s where s.project_id = p_id and s.status <> 'ยกเลิก'
      union all
      select 'INV', r.id, r.receipt_no, r.status, 'project'
        from tax_receipts r where r.project_id = p_id and r.status <> 'ยกเลิก'
      union all
      select 'CN', c.id, c.cn_no, c.status, 'project'
        from credit_notes c where c.project_id = p_id and coalesce(c.status, 'ออกแล้ว') <> 'ยกเลิก'
      union all
      select 'DN', d.id, d.dn_no, d.status, 'project'
        from delivery_notes d where d.project_id = p_id and d.status <> 'ยกเลิก'
      union all
      select 'PR', pr.id, pr.pr_no, pr.status, 'project'
        from purchase_requisitions pr where pr.project_id = p_id and pr.status <> 'cancelled'
      union all
      select 'PO', po.id, po.po_no, po.status, 'project'
        from purchase_orders po where po.project_id = p_id and po.status <> 'cancelled'
      union all
      select 'EXP', e.id, e.expense_no, e.status, 'project'
        from expenses e where e.project_id = p_id and e.status <> 'ยกเลิก'
      union all
      select 'RET', g.id, g.retention_no, g.status, 'project'
        from retention_guarantees g where g.project_id = p_id and coalesce(g.status, '') <> 'cancelled'
      union all  -- project is on the line; one row per sheet
      select distinct 'LABOR', sh.id, sh.title, sh.status, 'project'
        from daily_labor_lines dl join daily_labor_sheets sh on sh.id = dl.sheet_id
       where dl.project_id = p_id and sh.status <> 'ยกเลิก'
      union all  -- no status column: any row
      select 'FLEET', f.id, coalesce(f.slip_no, f.transaction_date::text), null::text, 'project'
        from fleet_card_expenses f where f.project_id = p_id
      union all  -- no status column: any row
      select 'SITE', sl.id, sl.month, null::text, 'project'
        from staff_site_logs sl where sl.project_id = p_id
      union all
      select 'JV', j.id, j.entry_no, j.accounting_status, 'project'
        from journal_entries j where j.project_id = p_id
      union all
      select 'PAYROLL', pe.id, pe.run_code, pe.status, 'project'
        from payroll_entries pe where pe.project_id = p_id
      union all
      select 'ISS', s.id, s.issue_no, s.approval_status, 'project'
        from stock_issues s where s.project_id = p_id
      union all
      select 'ADJ', a.id, a.adj_no, null::text, 'project'
        from stock_adjustments a where a.source_project_id = p_id
      union all
      select 'LOT', l.id, l.lot_type || ' ' || l.received_date::text, l.lot_type, 'project'
        from stock_lots l where l.source_project_id = p_id
    ) t(dt, di, dn, ds, rl) order by 1, 3;

  elsif p_type = 'RET' then
    v_prefix := 'RET:' || p_id::text || ':';
    v_ref_id := null;
    v_journals := true;

  elsif p_type = 'LABOR' then
    v_prefix := 'LABOR:' || p_id::text || ':';
    v_ref_id := null;
    v_journals := true;

  elsif p_type = 'FLEET' then
    select to_char(f.transaction_date, 'YYYY-MM') into v_month from fleet_card_expenses f where f.id = p_id;
    if v_month is not null then
      v_prefix := 'FLEET:' || v_month || ':';
      v_ref_id := null;
      v_journals := true;
    end if;

  elsif p_type = 'SITE' then
    select m into v_month from (
      select l.month as m from staff_site_logs l where l.id = p_id
      union all
      select s.month from staff_salaries s where s.id = p_id
    ) t limit 1;
    if v_month is not null then
      v_prefix := 'ALLOC:' || v_month || ':';
      v_ref_id := null;
      v_journals := true;
    end if;

  elsif p_type = 'JV' then
    return query
    select 'JV'::text, j.id, j.entry_no, j.accounting_status, 'approved'::text
      from journal_entries j where j.id = p_id
       and j.accounting_status in ('approved', 'อนุมัติแล้ว', 'posted');  -- same approved set as 159 rule 4 / 164 guards
  end if;

  if v_journals then
    return query
    select 'JV'::text, j.id, j.entry_no, j.accounting_status, 'journal'::text
      from journal_entries j
     where coalesce(j.accounting_status, '') <> 'ยกเลิก'
       and ((v_ref_id is not null and j.reference_id = v_ref_id)
         or j.id = any(v_jv)
         or (v_prefix is not null and left(j.source_key, length(v_prefix)) = v_prefix))
     order by j.entry_no;
  end if;
end $$;

revoke all on function public.document_links(text, uuid) from public, anon;
grant execute on function public.document_links(text, uuid) to authenticated;

commit;

-- ============================================================================
-- PENDING-OWNER checks (dev uvtwigedoqnjevamcvre only, after applying 158).
-- Run each block separately in the SQL Editor; every block ends in ROLLBACK and
-- only reads existing rows (no inserts). A block whose "pick" query returns no row
-- has no test data on dev: note it, do not create data.
-- ============================================================================
--
-- -- 0. Grants: authenticated has EXECUTE, anon does not (expect t / f).
-- select has_function_privilege('authenticated', 'public.document_links(text, uuid)', 'execute'),
--        has_function_privilege('anon', 'public.document_links(text, uuid)', 'execute');
--
-- -- 1. A QT with a live BL returns that BL (expect a row doc_type 'BL', relation 'child').
-- begin;
-- select q.quotation_no, l.* from (select quotation_id from public.sales_invoices
--   where status <> 'ยกเลิก' and quotation_id is not null limit 1) b
--   join public.quotations q on q.id = b.quotation_id
--   cross join lateral public.document_links('QT', q.id) l;
-- rollback;
--
-- -- 2. A QT whose only BL is cancelled returns no BL row (expect 0 rows with doc_type 'BL').
-- begin;
-- select q.quotation_no, l.* from public.quotations q
--   cross join lateral public.document_links('QT', q.id) l
--  where q.id = (select b.quotation_id from public.sales_invoices b
--                 where b.status = 'ยกเลิก' and b.quotation_id is not null
--                   and not exists (select 1 from public.sales_invoices b2
--                                    where b2.quotation_id = b.quotation_id and b2.status <> 'ยกเลิก')
--                 limit 1)
--    and l.doc_type = 'BL';
-- rollback;
--
-- -- 3. A PO with an active deposit/payment returns the payment (expect doc_type 'PV', relation 'payment').
-- begin;
-- select po.po_no, l.* from (select document_id from public.payment_transactions
--   where document_type = 'PO' and coalesce(status, 'active') <> 'cancelled' limit 1) pt
--   join public.purchase_orders po on po.id = pt.document_id
--   cross join lateral public.document_links('PO', po.id) l;
-- rollback;
--
-- -- 4. An item with a stock lot returns the lot (expect doc_type 'LOT').
-- begin;
-- select i.item_code, l.* from (select item_id from public.stock_lots limit 1) s
--   join public.inventory_items i on i.id = s.item_id
--   cross join lateral public.document_links('ITEM', i.id) l
--  where l.doc_type = 'LOT';
-- rollback;
--
-- -- 5. An asset bought on/before a non-cancelled posting's period_end returns that posting (expect doc_type 'DEP').
-- begin;
-- select a.asset_code, a.purchase_date, l.* from public.company_assets a
--   cross join lateral public.document_links('ASSET', a.id) l
--  where a.id = (select a2.id from public.company_assets a2
--                 where exists (select 1 from public.asset_depreciation_postings d
--                                where coalesce(d.status, 'posted') <> 'cancelled'
--                                  and d.period_end >= a2.purchase_date)
--                 limit 1)
--    and l.doc_type = 'DEP';
-- rollback;
--
-- -- 6. Journals: a posted GR returns its JV; a cancelled journal is never returned.
-- begin;
-- select g.grn_no, l.* from (select id, grn_no from public.goods_receipts where journal_entry_id is not null limit 1) g
--   cross join lateral public.document_links('GR', g.id) l;
-- select count(*) as must_be_0 from public.journal_entries j
--   cross join lateral public.document_links('JV', j.id) l where j.accounting_status = 'ยกเลิก';
-- rollback;
--
-- -- 7. Module journals: a posted retention returns its RET: journals.
-- begin;
-- select r.retention_no, l.* from public.retention_guarantees r
--   cross join lateral public.document_links('RET', r.id) l
--  where exists (select 1 from public.journal_entries j where j.source_key like 'RET:' || r.id || ':%')
--  limit 5;
-- rollback;
--
-- -- 8. Unknown type and null id raise 22023 (expect: "document_links: ประเภทเอกสารไม่รองรับ (unknown document type): ZZZ").
-- begin; select * from public.document_links('ZZZ', gen_random_uuid()); rollback;
-- begin; select * from public.document_links('QT', null); rollback;
--
-- -- 9. As an API user (RLS bypass is intended: security definer). Replace <USER_UUID>.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"<USER_UUID>","role":"authenticated"}', true);
-- select * from public.document_links('PO', (select id from public.purchase_orders limit 1));
-- rollback;
-- begin; set local role anon;
-- select * from public.document_links('PO', gen_random_uuid());  -- expect: permission denied for function document_links
-- rollback;
