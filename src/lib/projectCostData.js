// Reads everything buildJobCostSheet needs for one project. Used by the summary report and the project page.
import { retentionPaymentCosts } from './retention.js'
import { supabase as defaultSupabase, fetchAll } from './supabase.js'
import { allocateOfficeCost, allocateSalaries, officeCost } from './siteAllocation.js'

// one source failing (e.g. a migration not applied yet) must not blank the whole sheet;
// paged, so a source past 1000 rows is read whole instead of cut short (audit G4)
async function safe(label, makeQuery, warn) {
  const { data, error } = await fetchAll(makeQuery)
  if (error) warn.push(`${label}: ${error.message}`)
  return data || []
}

export async function loadProjectCost(projectId, { client = defaultSupabase, canSeeOffice = false } = {}) {
  const warn = []
  const eq = (t, sel, col = 'project_id') => () => client.from(t).select(sel).eq(col, projectId)
  const stockItem = 'inventory_items(id, item_name, unit, avg_unit_cost)'
  const [projectRows, budgetItems, quotations, billings, receipts, creditNotes, pos, expenses, fleet, labor, retention, ownLogs, stockIssues, stockAdjustments, lotUsage, lotTransfersOut, payroll, stockIns] = await Promise.all([
    safe('โครงการ', eq('projects', '*', 'id'), warn),
    safe('งบประมาณ', eq('project_budget_items', '*'), warn),
    safe('ใบเสนอราคา', eq('quotations', 'id, quotation_no, status, subtotal, after_discount, vat_amount, grand_total, total_amount, tax_type, issue_date, created_at'), warn),
    safe('ใบวางบิล', eq('sales_invoices', 'id, invoice_no, installment_seq, issue_date, due_date, subtotal, vat_amount, total_amount, status'), warn),
    safe('ใบเสร็จ', eq('tax_receipts', 'billing_id, status, issue_date, subtotal, total_amount, wht_amount, wht_rate, net_received'), warn),
    safe('ใบลดหนี้', eq('credit_notes', 'id, cn_no, issue_date, status, subtotal, vat_amount, total_amount, refund_method'), warn),
    safe('ใบ PO', eq('purchase_orders', 'id, po_no, order_date, status, subtotal, total_amount, grand_total, vat_amount, custom_vendor_name, vendors(vendor_name), purchase_order_items(po_id, item_id, item_name, quantity, unit, goods_receipt_items(stock_lots(item_id)))'), warn),
    safe('ค่าใช้จ่าย', eq('expenses', 'id, expense_no, expense_date, status, po_id, vendor_id, subtotal, vat_amount, total_amount, expense_category, account_code, description'), warn),
    safe('ฟีดการ์ด', eq('fleet_card_expenses', 'id, slip_no, vehicle_plate, amount, vat_claim, transaction_date'), warn),
    safe('ค่าแรงรายวัน', eq('daily_labor_lines', 'id, worker_name, amount, end_date, daily_labor_sheets(status)'), warn),
    safe('ค่าประกันงาน', eq('retention_guarantees', 'id, retention_no, contractor_name, contract_amount, vat_enabled, wht_enabled, retention_payments(amount, pay_date)'), warn),
    canSeeOffice ? safe('ลงหน้างาน', eq('staff_site_logs', 'month'), warn) : [],
    safe('ใบเบิกพัสดุ', eq('stock_issues', `id, issue_no, issue_date, approval_status, stock_issue_items(id, item_id, quantity, unit_cost, ${stockItem})`), warn),
    safe('คืนคลัง', eq('stock_adjustments', `id, adj_no, item_id, qty_before, qty_after, unit_cost, created_at, ${stockItem}`, 'source_project_id'), warn),
    // 175: lots this project's issues used, and this project's PO lots used by other issues
    safe('lot ที่เบิก', () => client.from('stock_issue_lot_usage').select('issue_item_id, qty, lot_type, source_project_id, stock_issues!inner(project_id)').eq('stock_issues.project_id', projectId), warn),
    safe('lot ที่โครงการอื่นเบิก', () => client.from('stock_issue_lot_usage').select('qty, lot_unit_cost, lot_type, source_project_id, inventory_items(item_name, unit), stock_issues(id, issue_no, issue_date, project_id, approval_status, projects(project_code))').eq('source_project_id', projectId).eq('lot_type', 'receipt'), warn),
    safe('รอบจ่ายเงินเดือน', eq('payroll_entries', 'id, run_code, emp_name, pay_date, gross_pay, ssf_employer, status'), warn),
    // 177: direct stock-in (no PO) for this project, read from its journal (Dr 1140-01)
    safe('รับเข้าสโตร์ตรง', () => eq('journal_entries', 'id, entry_no, entry_date, description, accounting_status, journal_entry_lines(debit)')().eq('reference_type', 'STK-IN'), warn),
  ])
  // expenses.vendor_id has no foreign key, so the name cannot be embedded in the select above
  const vendorIds = [...new Set(expenses.map((e) => e.vendor_id).filter(Boolean))]
  const vendors = vendorIds.length ? await safe('ร้านของค่าใช้จ่าย', () => client.from('vendors').select('id, vendor_name').in('id', vendorIds), warn) : []
  const vendorName = Object.fromEntries(vendors.map((v) => [v.id, v.vendor_name]))
  const qIds = quotations.map((q) => q.id)
  const planned = qIds.length ? await safe('แผนงวด', () => client.from('quotation_installments').select('quotation_id, seq').in('quotation_id', qIds), warn) : []

  // office cost share for each month this project has site days
  // only those months are read: every project's logs there (the split base) and office expenses dated in them
  const months = [...new Set(ownLogs.map((l) => l.month))].sort()
  let officeAllocated = 0
  let salaryAllocated = 0
  if (months.length) {
    const logs = await safe('ลงหน้างาน', () => client.from('staff_site_logs').select('staff_id, month, project_id, days').in('month', months), warn)
    const [y, m] = months[months.length - 1].split('-').map(Number)
    const after = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
    const officeExp = await safe('ค่าใช้จ่ายออฟฟิศ', () => client.from('expenses').select('expense_date, status, is_asset, subtotal, total_amount, project_id').is('project_id', null).gte('expense_date', `${months[0]}-01`).lt('expense_date', after), warn)
    for (const m of months) {
      const cost = officeCost(officeExp.filter((e) => String(e.expense_date).startsWith(m)))
      const row = allocateOfficeCost(cost, logs.filter((l) => l.month === m)).find((r) => r.key === projectId)
      officeAllocated += row?.amount || 0
    }
    const sal = await safe('เงินเดือนออฟฟิศ', () => client.from('staff_salaries').select('staff_id, month, amount').in('month', months), warn)
    for (const m of months) {
      const salaries = Object.fromEntries(sal.filter((s) => s.month === m).map((s) => [s.staff_id, s.amount]))
      salaryAllocated += allocateSalaries(salaries, logs.filter((l) => l.month === m)).find((r) => r.key === projectId)?.amount || 0
    }
  }

  return {
    warnings: warn,
    input: {
      project: projectRows[0] || {},
      budgetItems,
      quotations,
      plannedInstallments: planned,
      billings,
      receipts,
      creditNotes,
      pos,
      expenses: expenses.map((e) => ({ ...e, vendor_name: vendorName[e.vendor_id] })),
      fleet,
      laborLines: labor.map((l) => ({ ...l, sheet_status: l.daily_labor_sheets?.status })),
      retentionPayments: retention.flatMap((r) => {
        const costs = retentionPaymentCosts(r, r.retention_payments || [])
        return (r.retention_payments || []).map((p, n) => ({ ...p, amount: costs[n], id: `${r.id}-${n}`, retention_no: r.retention_no, contractor_name: r.contractor_name }))
      }),
      officeAllocated,
      salaryAllocated,
      stockIssues,
      stockAdjustments,
      payrollEntries: payroll,
      lotUsage,
      lotTransfersOut,
      stockIns,
    },
  }
}
