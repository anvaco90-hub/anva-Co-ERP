// Reads everything buildJobCostSheet needs for one project. Used by the summary report and the project page.
import { retentionPaymentCosts } from './retention.js'
import { buildJobCostSheet } from './jobCostSheet.js'
import { fetchAll, supabase as defaultSupabase } from './supabase.js'
import { allocateOfficeCost, allocateSalaries, officeCost } from './siteAllocation.js'

// one source failing (e.g. a migration not applied yet) must not blank the whole sheet
async function safe(label, q, warn) {
  const { data, error } = await q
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
  issues: ['stock_issues', `id, issue_no, issue_date, approval_status, stock_issue_items(item_id, quantity, unit_cost, ${STOCK_ITEM})`],
  adjustments: ['stock_adjustments', `id, adj_no, item_id, qty_before, qty_after, unit_cost, created_at, ${STOCK_ITEM}`],
}

const laborRows = (rows) => rows.map((l) => ({ ...l, sheet_status: l.daily_labor_sheets?.status }))
const retentionRows = (rows) => rows.flatMap((r) => {
  const costs = retentionPaymentCosts(r, r.retention_payments || [])
  return (r.retention_payments || []).map((p, n) => ({ ...p, amount: costs[n], id: `${r.id}-${n}`, retention_no: r.retention_no, contractor_name: r.contractor_name }))
})

// office cost and salaries shared by site days: project id -> { office, salary }, over the months each project has
async function officeShares(client, logs, projectIds, warn) {
  const shares = new Map(projectIds.map((id) => [id, { office: 0, salary: 0 }]))
  const monthsOf = new Map(projectIds.map((id) => [id, new Set(logs.filter((l) => l.project_id === id).map((l) => l.month))]))
  const months = [...new Set([...monthsOf.values()].flatMap((m) => [...m]))]
  if (!months.length) return shares
  const officeExp = await safe('ค่าใช้จ่ายออฟฟิศ', client.from('expenses').select('expense_date, status, is_asset, subtotal, total_amount, project_id').is('project_id', null), warn)
  const sal = await safe('เงินเดือนออฟฟิศ', client.from('staff_salaries').select('staff_id, month, amount').in('month', months), warn)
  for (const m of months) {
    const monthLogs = logs.filter((l) => l.month === m)
    const office = allocateOfficeCost(officeCost(officeExp.filter((e) => String(e.expense_date).startsWith(m))), monthLogs)
    const salary = allocateSalaries(Object.fromEntries(sal.filter((x) => x.month === m).map((x) => [x.staff_id, x.amount])), monthLogs)
    for (const [id, share] of shares) {
      if (!monthsOf.get(id).has(m)) continue
      share.office += office.find((r) => r.key === id)?.amount || 0
      share.salary += salary.find((r) => r.key === id)?.amount || 0
    }
  }
  return shares
}

/** Actual total cost per project, computed by the same sheet as the project page. */
export async function loadProjectTotals(projects, { client = defaultSupabase, canSeeOffice = false } = {}) {
  const warn = []
  const all = ([table, select]) => safe(table, fetchAll(() => client.from(table).select(select)), warn)
  const [pos, expenses, fleet, labor, retention, issues, adjustments, logs] = await Promise.all([
    // most selects already filter by project; these add the column needed to group
    all(COST.po),
    all([COST.expenses[0], `project_id, ${COST.expenses[1]}`]),
    all([COST.fleet[0], `project_id, ${COST.fleet[1]}`]),
    all([COST.labor[0], `project_id, ${COST.labor[1]}`]),
    all([COST.retention[0], `project_id, ${COST.retention[1]}`]),
    all([COST.issues[0], `project_id, ${COST.issues[1]}`]),
    all([COST.adjustments[0], `source_project_id, ${COST.adjustments[1]}`]),
    canSeeOffice ? all(['staff_site_logs', 'id, staff_id, month, project_id, days']) : [],
  ])
  const shares = await officeShares(client, logs, projects.map((p) => p.id), warn)
  const by = (rows, col = 'project_id') => {
    const map = new Map()
    for (const r of rows) map.set(r[col], [...(map.get(r[col]) || []), r])
    return (id) => map.get(id) || []
  }
  const [poOf, expOf, fleetOf, laborOf, retOf, issOf, adjOf] = [by(pos), by(expenses), by(fleet), by(labor), by(retention), by(issues), by(adjustments, 'source_project_id')]
  const totals = new Map(projects.map((p) => [p.id, buildJobCostSheet({
    project: p,
    pos: poOf(p.id),
    expenses: expOf(p.id),
    fleet: fleetOf(p.id),
    laborLines: laborRows(laborOf(p.id)),
    retentionPayments: retentionRows(retOf(p.id)),
    stockIssues: issOf(p.id),
    stockAdjustments: adjOf(p.id),
    officeAllocated: shares.get(p.id).office,
    salaryAllocated: shares.get(p.id).salary,
  }).totalCost]))
  return { totals, warnings: warn }
}

export async function loadProjectCost(projectId, { client = defaultSupabase, canSeeOffice = false } = {}) {
  const warn = []
  const eq = (t, sel, col = 'project_id') => client.from(t).select(sel).eq(col, projectId)
  const [projectRows, budgetItems, quotations, billings, receipts, pos, expenses, fleet, labor, retention, logs, stockIssues, stockAdjustments] = await Promise.all([
    safe('โครงการ', eq('projects', '*', 'id'), warn),
    safe('งบประมาณ', eq('project_budget_items', '*'), warn),
    safe('ใบเสนอราคา', eq('quotations', 'id, quotation_no, status, subtotal, after_discount, vat_amount, grand_total, total_amount, tax_type, issue_date, created_at'), warn),
    safe('ใบวางบิล', eq('sales_invoices', 'id, invoice_no, installment_seq, issue_date, due_date, subtotal, vat_amount, total_amount, status'), warn),
    safe('ใบเสร็จ', eq('tax_receipts', 'billing_id, status, issue_date, subtotal, total_amount, wht_amount, wht_rate, net_received'), warn),
    safe('ใบ PO', eq(...COST.po), warn),
    safe('ค่าใช้จ่าย', eq(...COST.expenses), warn),
    safe('ฟีดการ์ด', eq(...COST.fleet), warn),
    safe('ค่าแรงรายวัน', eq(...COST.labor), warn),
    safe('ค่าประกันงาน', eq(...COST.retention), warn),
    safe('ลงหน้างาน', client.from('staff_site_logs').select('staff_id, month, project_id, days'), warn),
    safe('ใบเบิกพัสดุ', eq(...COST.issues), warn),
    safe('คืนคลัง', eq(...COST.adjustments, 'source_project_id'), warn),
  ])
  // expenses.vendor_id has no foreign key, so the name cannot be embedded in the select above
  const vendorIds = [...new Set(expenses.map((e) => e.vendor_id).filter(Boolean))]
  const vendors = vendorIds.length ? await safe('ร้านของค่าใช้จ่าย', client.from('vendors').select('id, vendor_name').in('id', vendorIds), warn) : []
  const vendorName = Object.fromEntries(vendors.map((v) => [v.id, v.vendor_name]))
  const qIds = quotations.map((q) => q.id)
  const planned = qIds.length ? await safe('แผนงวด', client.from('quotation_installments').select('quotation_id, seq').in('quotation_id', qIds), warn) : []

  // payment_transactions is readable by accounting roles only, so others would see everything as unpaid
  const pay = canSeeOffice ? await safe('สถานะจ่าย', eq('expenses_with_payment', 'id, pay_status, remaining_amount'), warn) : []
  const payById = Object.fromEntries(pay.map((r) => [r.id, r]))

  const share = (await officeShares(client, canSeeOffice ? logs : [], [projectId], warn)).get(projectId)

  return {
    warnings: warn,
    input: {
      project: projectRows[0] || {},
      budgetItems,
      quotations,
      plannedInstallments: planned,
      billings,
      receipts,
      pos,
      expenses: expenses.map((e) => ({ ...e, pay_status: payById[e.id]?.pay_status, remaining_amount: payById[e.id]?.remaining_amount, vendor_name: vendorName[e.vendor_id] })),
      fleet,
      laborLines: laborRows(labor),
      retentionPayments: retentionRows(retention),
      officeAllocated: share.office,
      salaryAllocated: share.salary,
      stockIssues,
      stockAdjustments,
    },
  }
}
