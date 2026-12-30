// Reads everything buildJobCostSheet needs for one project. Used by the summary report and the project page.
import { retentionPaymentCosts } from './retention.js'
import { buildJobCostSheet, writeOffIssues } from './jobCostSheet.js'
import { fetchAll, supabase as defaultSupabase } from './supabase.js'
import { OFFICE_EXPENSE_COLUMNS, allocateOfficeCost, allocateSalaries, officeCost, officeShareValues, runsInMonth } from './siteAllocation.js'

// one source failing (e.g. a migration not applied yet) must not blank the whole sheet;
// paged, so a source past 1000 rows is read whole instead of cut short (audit G4)
async function safe(label, makeQuery, warn) {
  const { data, error } = await fetchAll(makeQuery)
  if (error) warn.push(`${label}: ${error.message}`)
  return data || []
}

const STOCK_ITEM = 'inventory_items(id, item_name, unit)'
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

// timestamps and ids go in the URL, so they are sent in parts
const inParts = async (label, values, makeQuery, warn) => {
  const parts = []
  for (let i = 0; i < values.length; i += 100) parts.push(values.slice(i, i + 100))
  return (await Promise.all(parts.map((p) => safe(label, () => makeQuery(p), warn)))).flat()
}

/** Write-offs among the adjustments as issue and lot usage rows (writeOffIssues). A failed read warns and returns none:
 * without the lots, units the project already paid for would be costed again. */
export async function loadWriteOffs(adjustments, { client = defaultSupabase, warn = [] } = {}) {
  const outs = adjustments.filter((a) => Number(a.qty_after) < Number(a.qty_before))
  const failed = []
  const read = (values, makeQuery) => inParts('lot ที่ตัดชำรุด', [...new Set(values)], makeQuery, failed)
  const moves = await read(outs.map((a) => a.created_at), (p) => client.from('stock_lot_moves').select('id, lot_id, item_id, qty, unit_cost, lot_type, created_at').in('created_at', p))
  const lots = await read(moves.filter((m) => Number(m.qty) < 0).map((m) => m.lot_id), (p) => client.from('stock_lots').select('id, source_project_id').in('id', p))
  if (failed.length) {
    warn.push(failed[0])
    return { issues: [], usage: [] }
  }
  const sourceOf = new Map(lots.map((l) => [l.id, l.source_project_id]))
  return writeOffIssues(outs, moves.map((m) => ({ ...m, source_project_id: sourceOf.get(m.lot_id) })))
}

const laborRows = (rows) => rows.map((l) => ({ ...l, sheet_status: l.daily_labor_sheets?.status }))
const retentionRows = (rows) => rows.flatMap((r) => {
  const costs = retentionPaymentCosts(r, r.retention_payments || [])
  return (r.retention_payments || []).map((p, n) => ({ ...p, amount: costs[n], id: `${r.id}-${n}`, retention_no: r.retention_no, contractor_name: r.contractor_name }))
})

/** Every project with its quotations: what officeShareValues needs. */
export async function loadContractProjects(client, warn) {
  const [projects, quotations] = await Promise.all([
    safe('โครงการ', () => client.from('projects').select('id, project_code, project_name, status, start_date, end_date, contract_extension_end, contract_amount, contract_quotation_id'), warn),
    safe('ใบเสนอราคา', () => client.from('quotations').select('id, project_id, quotation_no, status, tax_type, subtotal, after_discount, vat_amount, issue_date, created_at'), warn),
  ])
  return projects.map((p) => ({ ...p, quotations: quotations.filter((q) => q.project_id === p.id) }))
}

// project id -> { office, salary, months }. Office cost is shared by contract value over the projects running in each
// month; salaries by each person's site days, over the months the project has any.
async function officeShares(client, siteMonths, projectIds, warn, canSeeOffice) {
  const shares = new Map(projectIds.map((id) => [id, { office: 0, salary: 0, months: {} }]))
  if (!canSeeOffice || !projectIds.length) return shares
  const add = (id, kind, month, amount) => {
    const share = shares.get(id)
    if (!share || !amount) return
    share[kind] += amount
    share.months[month] = (share.months[month] || 0) + amount
  }

  const contracts = await loadContractProjects(client, warn)
  const mine = contracts.filter((p) => shares.has(p.id) && p.start_date)
  const logMonths = [...new Set(siteMonths.filter((l) => shares.has(l.project_id)).map((l) => l.month))].sort()
  const [officeExp, logs, sal] = await Promise.all([
    // only from the first month one of these projects runs; months after their end drop out below
    mine.length ? safe('ค่าใช้จ่ายออฟฟิศ', () => client.from('expenses').select(OFFICE_EXPENSE_COLUMNS).is('project_id', null)
      .gte('expense_date', `${mine.map((p) => p.start_date.slice(0, 7)).sort()[0]}-01`), warn) : [],
    logMonths.length ? safe('ลงหน้างาน', () => client.from('staff_site_logs').select('staff_id, month, project_id, days').in('month', logMonths), warn) : [],
    logMonths.length ? safe('เงินเดือนออฟฟิศ', () => client.from('staff_salaries').select('staff_id, month, amount').in('month', logMonths), warn) : [],
  ])
  for (const m of new Set(officeExp.map((e) => String(e.expense_date).slice(0, 7)))) {
    if (!mine.some((p) => runsInMonth(p, m))) continue
    const rows = officeExp.filter((e) => String(e.expense_date).startsWith(m))
    for (const r of allocateOfficeCost(officeCost(rows).byAccount, officeShareValues(contracts, m).values)) add(r.key, 'office', m, r.amount)
  }
  for (const m of logMonths) {
    const salaries = Object.fromEntries(sal.filter((x) => x.month === m).map((x) => [x.staff_id, x.amount]))
    for (const r of allocateSalaries(salaries, logs.filter((l) => l.month === m))) add(r.key, 'salary', m, r.amount)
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
  const officeByProject = await officeShares(client, siteMonths, projectIds, warnings, canSeeOffice)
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
    safe('stock_issue_lot_usage', () => client.from('stock_issue_lot_usage').select('id, issue_item_id, item_id, qty, created_at, lot_unit_cost, lot_type, source_project_id, stock_issues(id, project_id, issue_date, approval_status)'), warn),
    canSeeOffice ? safe('staff_site_logs', () => client.from('staff_site_logs').select('id, project_id, month'), warn) : [],
  ])
  const [shares, writeOffs] = await Promise.all([
    officeShares(client, siteMonths, projects.map((p) => p.id), warn, canSeeOffice),
    loadWriteOffs(adjustments, { client, warn }),
  ])
  const by = (rows, keyOf = (r) => r.project_id) => {
    const map = new Map()
    for (const r of rows) {
      const k = keyOf(r)
      if (!map.has(k)) map.set(k, [])
      map.get(k).push(r)
    }
    return (id) => map.get(id) || []
  }
  const [poOf, expOf, fleetOf, laborOf, retOf, issOf, cnOf, payrollOf, stockInOf] = [pos, expenses, fleet, labor, retention, [...issues, ...writeOffs.issues], creditNotes, payroll, stockIns].map((rows) => by(rows))
  const adjOf = by(adjustments, (r) => r.source_project_id)
  const allUsage = [...lotUsage, ...writeOffs.usage]
  const usedOf = by(allUsage, (r) => r.stock_issues?.project_id)
  const sourceOf = by(allUsage, (r) => r.source_project_id)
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
  const [projectRows, budgetItems, quotations, billings, receipts, creditNotes, pos, expenses, fleet, labor, retention, siteMonths, stockIssues, stockAdjustments, lotUsage, lotTransfersOut, payroll, stockIns, lotItemAdjustments] = await Promise.all([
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
    // 175: lots this project's issues used, and this project's PO lots and returned goods used by other issues
    safe('lot ที่เบิก', () => client.from('stock_issue_lot_usage').select('issue_item_id, qty, created_at, lot_type, source_project_id, stock_issues!inner(project_id)').eq('stock_issues.project_id', projectId), warn),
    safe('lot ที่โครงการอื่นเบิก', () => client.from('stock_issue_lot_usage').select('item_id, qty, created_at, lot_unit_cost, lot_type, source_project_id, inventory_items(item_name, unit), stock_issues(id, issue_no, issue_date, project_id, approval_status, projects(project_code))').eq('source_project_id', projectId).in('lot_type', ['receipt', 'adjustment']), warn),
    safe('รอบจ่ายเงินเดือน', eq(...COST.payroll), warn),
    // 177: direct stock-in (no PO) for this project, read from its journal (Dr 1140-01)
    safe('รับเข้าสโตร์ตรง', () => eq(...COST.stockIns)().eq('reference_type', 'STK-IN'), warn),
    // adjustments by anyone of items this project has lots of: a write-off of those lots credits it
    safe('ตัดชำรุดโดยผู้อื่น', () => client.from('stock_adjustments').select('id, adj_no, item_id, source_project_id, qty_before, qty_after, unit_cost, created_at, projects:source_project_id(project_code), inventory_items!inner(id, item_name, unit, stock_lots!inner(id))').eq('inventory_items.stock_lots.source_project_id', projectId), warn),
  ])
  const writeOffs = await loadWriteOffs([
    ...stockAdjustments.map((a) => ({ ...a, source_project_id: projectId })),
    ...lotItemAdjustments.filter((a) => a.source_project_id !== projectId),
  ], { client, warn })
  // expenses.vendor_id has no foreign key, so the name cannot be embedded in the select above
  const vendorIds = [...new Set(expenses.map((e) => e.vendor_id).filter(Boolean))]
  const vendors = vendorIds.length ? await safe('ร้านของค่าใช้จ่าย', () => client.from('vendors').select('id, vendor_name').in('id', vendorIds), warn) : []
  const vendorName = Object.fromEntries(vendors.map((v) => [v.id, v.vendor_name]))
  const qIds = quotations.map((q) => q.id)
  const planned = qIds.length ? await safe('แผนงวด', () => client.from('quotation_installments').select('quotation_id, seq').in('quotation_id', qIds), warn) : []

  // payment_transactions is readable by accounting roles only, so others would see everything as unpaid
  const pay = canSeeOffice ? await safe('สถานะจ่าย', eq('expenses_with_payment', 'id, pay_status, remaining_amount'), warn) : []
  const payById = Object.fromEntries(pay.map((r) => [r.id, r]))

  const share = (await officeShares(client, siteMonths, [projectId], warn, canSeeOffice)).get(projectId)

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
      stockIssues: [...stockIssues, ...writeOffs.issues.filter((i) => i.project_id === projectId)],
      stockAdjustments,
      payrollEntries: payroll,
      lotUsage: [...lotUsage, ...writeOffs.usage.filter((u) => u.stock_issues.project_id === projectId)],
      lotTransfersOut: [...lotTransfersOut, ...writeOffs.usage.filter((u) => u.source_project_id === projectId)],
      stockIns,
    },
  }
}
