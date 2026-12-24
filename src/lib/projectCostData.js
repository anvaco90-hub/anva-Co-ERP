// Reads everything buildJobCostSheet needs for one project. Used by the summary report and the project page.
import { retentionPaymentCosts } from './retention.js'
import { buildJobCostSheet } from './jobCostSheet.js'
import { fetchAll, supabase as defaultSupabase } from './supabase.js'
import { allocateOfficeCost, allocateSalaries, officeCost } from './siteAllocation.js'

// one source failing (e.g. a migration not applied yet) must not blank the whole sheet;
// paged, so a source past 1000 rows is read whole instead of cut short (audit G4)
async function safe(label, makeQuery, warn) {
  const { data, error } = await fetchAll(makeQuery)
  if (error) warn.push(`${label}: ${error.message}`)
  return data || []
}

const STOCK_ITEM = 'inventory_items(id, item_name, unit, avg_unit_cost)'
// one select per cost source, shared by the single-project and all-projects loaders
const COST = {
  po: ['purchase_orders', '*, vendors(vendor_name), purchase_order_items(po_id, item_id, item_name, quantity, unit, goods_receipt_items(stock_lots(item_id)))'],
  expenses: ['expenses', 'id, expense_no, expense_date, status, po_id, vendor_id, subtotal, vat_amount, total_amount, expense_category, account_code, description, expense_items(line_total, account_code)'],
  fleet: ['fleet_card_expenses', 'id, slip_no, vehicle_plate, amount, vat_claim, transaction_date'],
  labor: ['daily_labor_lines', 'id, worker_name, amount, end_date, daily_labor_sheets(status)'],
  retention: ['retention_guarantees', 'id, retention_no, contractor_name, contract_amount, vat_enabled, wht_enabled, retention_payments(amount, pay_date)'],
  issues: ['stock_issues', `id, issue_no, issue_date, approval_status, stock_issue_items(id, item_id, quantity, unit_cost, ${STOCK_ITEM})`],
  adjustments: ['stock_adjustments', `id, adj_no, item_id, qty_before, qty_after, unit_cost, created_at, ${STOCK_ITEM}`],
  creditNotes: ['credit_notes', 'id, cn_no, invoice_id, issue_date, status, subtotal, vat_amount, total_amount, refund_method'],
  payroll: ['payroll_entries', 'id, run_code, emp_name, pay_date, gross_pay, ssf_employer, status'],
  stockIns: ['journal_entries', 'id, entry_no, entry_date, description, accounting_status, journal_entry_lines(debit)'],
}

const laborRows = (rows) => rows.map((l) => ({ ...l, sheet_status: l.daily_labor_sheets?.status }))
const retentionRows = (rows) => rows.flatMap((r) => {
  const costs = retentionPaymentCosts(r, r.retention_payments || [])
  return (r.retention_payments || []).map((p, n) => ({ ...p, amount: costs[n], id: `${r.id}-${n}`, retention_no: r.retention_no, contractor_name: r.contractor_name }))
})

// office cost and salaries shared by site days: project id -> { office, salary }, over the months each project has.
// Only those months are read: every project's logs there (the split base) and office expenses dated in them.
async function officeShares(client, siteMonths, projectIds, warn) {
  const shares = new Map(projectIds.map((id) => [id, { office: 0, salary: 0, months: {} }]))
  const monthsOf = new Map(projectIds.map((id) => [id, new Set(siteMonths.filter((l) => l.project_id === id).map((l) => l.month))]))
  const months = [...new Set([...monthsOf.values()].flatMap((m) => [...m]))].sort()
  if (!months.length) return shares
  const [y, last] = months[months.length - 1].split('-').map(Number)
  const after = last === 12 ? `${y + 1}-01-01` : `${y}-${String(last + 1).padStart(2, '0')}-01`
  const [logs, officeExp, sal] = await Promise.all([
    safe('ลงหน้างาน', () => client.from('staff_site_logs').select('staff_id, month, project_id, days').in('month', months), warn),
    safe('ค่าใช้จ่ายออฟฟิศ', () => client.from('expenses').select('expense_date, status, is_asset, subtotal, total_amount, project_id').is('project_id', null).gte('expense_date', `${months[0]}-01`).lt('expense_date', after), warn),
    safe('เงินเดือนออฟฟิศ', () => client.from('staff_salaries').select('staff_id, month, amount').in('month', months), warn),
  ])
  for (const m of months) {
    const monthLogs = logs.filter((l) => l.month === m)
    const office = allocateOfficeCost(officeCost(officeExp.filter((e) => String(e.expense_date).startsWith(m))), monthLogs)
    const salary = allocateSalaries(Object.fromEntries(sal.filter((x) => x.month === m).map((x) => [x.staff_id, x.amount])), monthLogs)
    for (const [id, share] of shares) {
      if (!monthsOf.get(id).has(m)) continue
      const o = office.find((r) => r.key === id)?.amount || 0
      const s = salary.find((r) => r.key === id)?.amount || 0
      share.office += o
      share.salary += s
      share.months[m] = o + s
    }
  }
  return shares
}

/**
 * Company-wide costs outside PO and expenses, for the monthly report and the dashboard.
 * Payroll is readable by HR only (090), so other roles get an empty list, as on the project sheet.
 */
export async function loadSiteCosts({ client = defaultSupabase, canSeeOffice = false, projectIds = [] } = {}) {
  const warnings = []
  const all = (label, [table, select]) => safe(label, () => client.from(table).select(`project_id, ${select}`), warnings)
  const [fleet, labor, retention, payroll, stockIns, siteMonths] = await Promise.all([
    all('ฟลีตการ์ด', COST.fleet),
    all('ค่าแรงรายวัน', COST.labor),
    all('ค่าประกันงาน', COST.retention),
    all('เงินเดือน', COST.payroll),
    safe('รับเข้าสโตร์ตรง', () => client.from(COST.stockIns[0]).select(`project_id, ${COST.stockIns[1]}`).eq('reference_type', 'STK-IN'), warnings),
    canSeeOffice && projectIds.length ? safe('ลงหน้างาน', () => client.from('staff_site_logs').select('id, project_id, month'), warnings) : [],
  ])
  const officeByProject = await officeShares(client, siteMonths, projectIds, warnings)
  return {
    warnings,
    stockIns,
    fleet,
    laborLines: laborRows(labor),
    // retentionRows drops the project, so it is put back for the per-project split
    retentionPayments: retention.flatMap((r) => retentionRows([r]).map((p) => ({ ...p, project_id: r.project_id }))),
    payrollEntries: payroll,
    officeByProject,
  }
}

/** Per project, from the same sheet as the project page: actual total cost and credit notes (both pre-VAT). */
export async function loadProjectTotals(projects, { client = defaultSupabase, canSeeOffice = false } = {}) {
  const warn = []
  // most selects are written for one project; group adds the column needed to split the rows
  const all = ([table, select], group = 'project_id') => safe(table, () => client.from(table).select(`${group}, ${select}`), warn)
  const [pos, expenses, fleet, labor, retention, issues, adjustments, creditNotes, payroll, stockIns, lotUsage, siteMonths] = await Promise.all([
    safe(COST.po[0], () => client.from(COST.po[0]).select(COST.po[1]), warn),
    all(COST.expenses),
    all(COST.fleet),
    all(COST.labor),
    all(COST.retention),
    all(COST.issues),
    all(COST.adjustments, 'source_project_id'),
    all(COST.creditNotes),
    all(COST.payroll),
    safe('journal_entries', () => client.from(COST.stockIns[0]).select(`project_id, ${COST.stockIns[1]}`).eq('reference_type', 'STK-IN'), warn),
    safe('stock_issue_lot_usage', () => client.from('stock_issue_lot_usage').select('id, issue_item_id, qty, lot_unit_cost, lot_type, source_project_id, stock_issues(id, project_id, issue_date, approval_status)'), warn),
    canSeeOffice ? safe('staff_site_logs', () => client.from('staff_site_logs').select('id, project_id, month'), warn) : [],
  ])
  const shares = await officeShares(client, siteMonths, projects.map((p) => p.id), warn)
  const by = (rows, keyOf = (r) => r.project_id) => {
    const map = new Map()
    for (const r of rows) {
      const k = keyOf(r)
      if (!map.has(k)) map.set(k, [])
      map.get(k).push(r)
    }
    return (id) => map.get(id) || []
  }
  const [poOf, expOf, fleetOf, laborOf, retOf, issOf, cnOf, payrollOf, stockInOf] = [pos, expenses, fleet, labor, retention, issues, creditNotes, payroll, stockIns].map((rows) => by(rows))
  const adjOf = by(adjustments, (r) => r.source_project_id)
  const usedOf = by(lotUsage, (r) => r.stock_issues?.project_id)
  const sourceOf = by(lotUsage, (r) => r.source_project_id)
  const totals = new Map()
  const credits = new Map()
  for (const p of projects) {
    const sheet = buildJobCostSheet({
      project: p,
      pos: poOf(p.id),
      expenses: expOf(p.id),
      fleet: fleetOf(p.id),
      laborLines: laborRows(laborOf(p.id)),
      retentionPayments: retentionRows(retOf(p.id)),
      stockIssues: issOf(p.id),
      stockAdjustments: adjOf(p.id),
      creditNotes: cnOf(p.id),
      payrollEntries: payrollOf(p.id),
      stockIns: stockInOf(p.id),
      lotUsage: usedOf(p.id),
      lotTransfersOut: sourceOf(p.id),
      officeAllocated: shares.get(p.id).office,
      salaryAllocated: shares.get(p.id).salary,
    })
    totals.set(p.id, sheet.totalCost)
    credits.set(p.id, sheet.credited.subtotal)
  }
  return { totals, credits, warnings: warn }
}

export async function loadProjectCost(projectId, { client = defaultSupabase, canSeeOffice = false } = {}) {
  const warn = []
  const eq = (t, sel, col = 'project_id') => () => client.from(t).select(sel).eq(col, projectId)
  const [projectRows, budgetItems, quotations, billings, receipts, creditNotes, pos, expenses, fleet, labor, retention, siteMonths, stockIssues, stockAdjustments, lotUsage, lotTransfersOut, payroll, stockIns] = await Promise.all([
    safe('โครงการ', eq('projects', '*', 'id'), warn),
    safe('งบประมาณ', eq('project_budget_items', '*'), warn),
    safe('ใบเสนอราคา', eq('quotations', 'id, quotation_no, status, subtotal, after_discount, vat_amount, grand_total, total_amount, tax_type, issue_date, created_at'), warn),
    safe('ใบวางบิล', eq('sales_invoices', 'id, invoice_no, installment_seq, issue_date, due_date, subtotal, vat_amount, total_amount, status'), warn),
    safe('ใบเสร็จ', eq('tax_receipts', 'billing_id, status, issue_date, subtotal, total_amount, wht_amount, wht_rate, net_received'), warn),
    safe('ใบลดหนี้', eq(...COST.creditNotes), warn),
    safe('ใบ PO', eq(...COST.po), warn),
    safe('ค่าใช้จ่าย', eq(...COST.expenses), warn),
    safe('ฟีดการ์ด', eq(...COST.fleet), warn),
    safe('ค่าแรงรายวัน', eq(...COST.labor), warn),
    safe('ค่าประกันงาน', eq(...COST.retention), warn),
    canSeeOffice ? safe('ลงหน้างาน', eq('staff_site_logs', 'project_id, month'), warn) : [],
    safe('ใบเบิกพัสดุ', eq(...COST.issues), warn),
    safe('คืนคลัง', eq(...COST.adjustments, 'source_project_id'), warn),
    // 175: lots this project's issues used, and this project's PO lots used by other issues
    safe('lot ที่เบิก', () => client.from('stock_issue_lot_usage').select('issue_item_id, qty, lot_type, source_project_id, stock_issues!inner(project_id)').eq('stock_issues.project_id', projectId), warn),
    safe('lot ที่โครงการอื่นเบิก', () => client.from('stock_issue_lot_usage').select('qty, lot_unit_cost, lot_type, source_project_id, inventory_items(item_name, unit), stock_issues(id, issue_no, issue_date, project_id, approval_status, projects(project_code))').eq('source_project_id', projectId).eq('lot_type', 'receipt'), warn),
    safe('รอบจ่ายเงินเดือน', eq(...COST.payroll), warn),
    // 177: direct stock-in (no PO) for this project, read from its journal (Dr 1140-01)
    safe('รับเข้าสโตร์ตรง', () => eq(...COST.stockIns)().eq('reference_type', 'STK-IN'), warn),
  ])
  // expenses.vendor_id has no foreign key, so the name cannot be embedded in the select above
  const vendorIds = [...new Set(expenses.map((e) => e.vendor_id).filter(Boolean))]
  const vendors = vendorIds.length ? await safe('ร้านของค่าใช้จ่าย', () => client.from('vendors').select('id, vendor_name').in('id', vendorIds), warn) : []
  const vendorName = Object.fromEntries(vendors.map((v) => [v.id, v.vendor_name]))
  const qIds = quotations.map((q) => q.id)
  const planned = qIds.length ? await safe('แผนงวด', () => client.from('quotation_installments').select('quotation_id, seq').in('quotation_id', qIds), warn) : []

  // payment_transactions is readable by accounting roles only, so others would see everything as unpaid
  const pay = canSeeOffice ? await safe('สถานะจ่าย', eq('expenses_with_payment', 'id, pay_status, remaining_amount'), warn) : []
  const payById = Object.fromEntries(pay.map((r) => [r.id, r]))

  const share = (await officeShares(client, siteMonths, [projectId], warn)).get(projectId)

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
      expenses: expenses.map((e) => ({ ...e, pay_status: payById[e.id]?.pay_status, remaining_amount: payById[e.id]?.remaining_amount, vendor_name: vendorName[e.vendor_id] })),
      fleet,
      laborLines: laborRows(labor),
      retentionPayments: retentionRows(retention),
      officeAllocated: share.office,
      salaryAllocated: share.salary,
      stockIssues,
      stockAdjustments,
      payrollEntries: payroll,
      lotUsage,
      lotTransfersOut,
      stockIns,
    },
  }
}
