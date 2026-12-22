// Per-project cost sheet: contract, billed installments, received, cost buckets, what is left.
// All cost amounts are pre-VAT (VAT is claimed back, not a project cost).
import { fleetVat } from './moduleJournal.js'
import {
  isApprovedQuotationStatus,
  isCancelledStatus,
  isStockIssuePosted,
  lotTransfersOutOf,
  lotUsageByLine,
  normalizeBudgetCategory,
  poBoughtItemIdsOf,
  resolveExpenseBudgetCategory,
  splitIssueLineQty,
} from './projectFinancials.js'
import { BUDGET_CATEGORIES, baht } from './projects.js'

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const live = (rows = []) => rows.filter((r) => !isCancelledStatus(r?.status))
const sum = (rows, f) => r2(rows.reduce((s, r) => s + (Number(f(r)) || 0), 0))
// subtotal defaults to 0 in the DB (POForm never writes it), so 0 means "not filled" and the total less VAT is used
const preVat = (d) => Number(d?.subtotal) || Number(d?.after_discount) || (Number(d?.grand_total) || Number(d?.total_amount) || 0) - Number(d?.vat_amount || 0)

export const COST_BUCKETS = [
  ['materials', 'ค่าของ / วัสดุ'],
  ['stock', 'เบิกจากสต็อก (สุทธิ)'],
  ['transport', 'ค่าขนส่ง'],
  ['fuel', 'ค่าน้ำมัน'],
  ['labor', 'ค่าแรง / ผู้รับเหมา'],
  ['office', 'ค่าใช้จ่ายออฟฟิศ (ปันส่วน)'],
  ['salary', 'เงินเดือนออฟฟิศ (ปันส่วน)'],
  ['other', 'ค่าใช้จ่ายอื่นๆ'],
]

/** Expense category -> bucket. */
export function expenseBucket(e) {
  const c = `${e?.expense_category || ''} ${e?.description || ''}`
  if (/ค่าแรง|ผู้รับเหมา|ช่าง/.test(c)) return 'labor'
  if (/น้ำมัน/.test(c)) return 'fuel'
  if (/ขนส่ง/.test(c)) return 'transport'
  if (/วัสดุ|สินค้า|อุปกรณ์|ก่อสร้าง/.test(c)) return 'materials'
  return 'other'
}

/** Contract from approved quotations (else active ones, else project.contract_amount as a VAT-inclusive total). */
export function contractOf(project, quotations = []) {
  const active = live(quotations)
  const approved = active.filter((q) => isApprovedQuotationStatus(q.status))
  const qs = approved.length ? approved : active
  if (qs.length) {
    // after_discount / subtotal carry the VAT inside when the quotation's prices include it
    const subtotal = sum(qs, (q) => Number((Number(q.after_discount) > 0 ? q.after_discount : q.subtotal) || 0) - (q.tax_type === 'vat_included' ? Number(q.vat_amount || 0) : 0))
    const vat = sum(qs, (q) => q.vat_amount)
    return { subtotal, vat, total: r2(subtotal + vat), source: qs.map((q) => q.quotation_no).join(', ') }
  }
  const total = r2(project?.contract_amount)
  const subtotal = r2(total / 1.07)
  return { subtotal, vat: r2(total - subtotal), total, source: total ? 'มูลค่าสัญญาในโครงการ' : '' }
}

// Stock issued, returned (negative) and handed to other projects (negative) for the project.
// inPo rows are already paid for through the project's PO: shown, not added. kind: issue | return | transfer.
function stockRowsOf(issues, adjustments, poBought, projectId, lotUsage, transfersOut) {
  const priced = (line, qty, base, kind, inPo = false) => {
    const item = line.inventory_items || {}
    const unitCost = Number(line.unit_cost) > 0 ? Number(line.unit_cost) : Number(item.avg_unit_cost || 0)
    return { ...base, kind, itemName: item.item_name || '-', unit: item.unit || '', qty, unitCost, amount: r2(qty * unitCost), inPo }
  }
  const usageByLine = lotUsageByLine(lotUsage)
  const issued = issues
    .filter((i) => !isCancelledStatus(i.status) && isStockIssuePosted(i))
    .flatMap((i) => (i.stock_issue_items || []).flatMap((l, n) => {
      const base = { id: `${i.id}-${n}`, no: i.issue_no, date: i.issue_date }
      const { inPoQty, costQty } = splitIssueLineQty(l, { projectId, usage: usageByLine.get(l.id) || [], bought: poBought })
      return [
        ...(costQty > 0 || inPoQty === 0 ? [priced(l, costQty, base, 'issue')] : []),
        ...(inPoQty > 0 ? [priced(l, inPoQty, { ...base, id: `${base.id}-po` }, 'issue', true)] : []),
      ]
    }))
  const returned = adjustments
    .map((a) => ({ a, diff: Number(a.qty_after || 0) - Number(a.qty_before || 0) }))
    .filter((x) => x.diff > 0)
    .map(({ a, diff }) => priced(a, -diff, { id: a.id, no: a.adj_no, date: a.created_at }, 'return', a.item_id != null && poBought.has(a.item_id)))
  // valued at the lot's cost: what this project's PO paid for those units
  const handedOut = lotTransfersOutOf(transfersOut, projectId).map((u, n) => {
    const iss = u.stock_issues
    const to = iss.projects?.project_code || (iss.project_id ? 'โครงการอื่น' : 'ใช้ในออฟฟิศ')
    return {
      id: `out-${iss.id}-${n}`, no: iss.issue_no, date: iss.issue_date, kind: 'transfer',
      itemName: `${u.inventory_items?.item_name || '-'} (เบิกไป ${to})`, unit: u.inventory_items?.unit || '',
      qty: -Number(u.qty || 0), unitCost: Number(u.lot_unit_cost || 0), amount: r2(-Number(u.qty || 0) * Number(u.lot_unit_cost || 0)), inPo: false,
    }
  })
  return [...issued, ...returned, ...handedOut]
}

function storeSummaryOf(rows) {
  const counted = rows.filter((r) => !r.inPo)
  const issuedTotal = sum(counted.filter((r) => r.kind === 'issue'), (r) => r.amount)
  const returnedTotal = -sum(counted.filter((r) => r.kind === 'return'), (r) => r.amount)
  const transferredOut = -sum(counted.filter((r) => r.kind === 'transfer'), (r) => r.amount)
  const netStoreDelta = r2(issuedTotal - returnedTotal - transferredOut)
  return { issuedTotal, returnedTotal, transferredOut, netStoreDelta, netStoreCost: Math.max(0, netStoreDelta) }
}

export function buildJobCostSheet({
  budgetItems = [],
  stockIssues = [],
  stockAdjustments = [],
  lotUsage = [],
  lotTransfersOut = [],
  project = {},
  quotations = [],
  plannedInstallments = [],
  billings = [],
  receipts = [],
  creditNotes = [],
  pos = [],
  expenses = [],
  fleet = [],
  laborLines = [],
  retentionPayments = [],
  payrollEntries = [],
  stockIns = [],
  officeAllocated = 0,
  salaryAllocated = 0,
}) {
  const contract = contractOf(project, quotations)

  // billed installments (BL) with what was received against each
  const liveReceipts = live(receipts)
  const installments = live(billings)
    .sort((a, b) => (Number(a.installment_seq) || 0) - (Number(b.installment_seq) || 0) || String(a.issue_date).localeCompare(String(b.issue_date)))
    .map((b, i) => {
      const rc = liveReceipts.filter((r) => r.billing_id === b.id)
      const subtotal = r2(preVat(b))
      return {
        id: b.id,
        no: b.invoice_no,
        seq: b.installment_seq || i + 1,
        date: b.issue_date,
        dueDate: b.due_date,
        pct: contract.subtotal ? r2((subtotal / contract.subtotal) * 100) : 0,
        subtotal,
        vat: r2(b.vat_amount),
        total: r2(b.total_amount),
        received: sum(rc, (r) => r.total_amount),
        wht: sum(rc, (r) => r.wht_amount),
        whtRate: rc.length ? Number(rc[rc.length - 1].wht_rate || 0) : null,
        net: sum(rc, (r) => r.net_received ?? Number(r.total_amount || 0) - Number(r.wht_amount || 0)),
      }
    })
  const billed = {
    count: installments.length,
    planned: plannedInstallments.length || installments.length,
    pct: r2(installments.reduce((s, x) => s + x.pct, 0)),
    subtotal: sum(installments, (x) => x.subtotal),
    vat: sum(installments, (x) => x.vat),
    total: sum(installments, (x) => x.total),
  }
  const received = {
    subtotal: sum(liveReceipts, (r) => r.subtotal),
    total: sum(liveReceipts, (r) => r.total_amount),
    wht: sum(liveReceipts, (r) => r.wht_amount),
    net: sum(liveReceipts, (r) => r.net_received ?? Number(r.total_amount || 0) - Number(r.wht_amount || 0)),
  }
  // active credit notes cut revenue (GL Dr revenue); only cash/bank refunds take back money already received
  const liveCns = live(creditNotes)
  const refunds = liveCns.filter((c) => c.refund_method === 'cash' || c.refund_method === 'bank')
  const credited = {
    count: liveCns.length,
    subtotal: sum(liveCns, (c) => c.subtotal),
    total: sum(liveCns, (c) => c.total_amount),
    refunded: sum(refunds, (c) => c.subtotal),
  }

  // costs: every amount becomes one line; buckets, categories and months all come from the lines
  const livePos = live(pos)
  const poBought = poBoughtItemIdsOf(livePos)
  const stockRows = stockRowsOf(stockIssues, stockAdjustments, poBought, project?.id || null, lotUsage, lotTransfersOut)

  const lines = []
  const add = (source, bucket, cat, amount, id, no, date, label, extra = {}) =>
    lines.push({ source, bucket, category: BUDGET_CATEGORIES[cat] ?? cat, amount: r2(amount), id, no, date, label, ...extra })
  const byVendor = new Map()
  const addVendor = (name, amount) => byVendor.set(name, r2((byVendor.get(name) || 0) + amount))

  for (const po of livePos) {
    const amt = r2(preVat(po))
    const v = po.vendors?.vendor_name || po.custom_vendor_name || 'ไม่ระบุร้าน'
    add('po', 'materials', 0, amt, po.id, po.po_no, po.order_date, v, {
      status: po.status,
      detail: (po.purchase_order_items || []).filter((i) => i.item_name).map((i) => `${i.item_name} ${Number(i.quantity)} ${i.unit || ''}`.trim()).join(', '),
    })
    addVendor(v, amt)
  }
  // 177: direct stock-in with this project = bought for it, costed at once like a PO (its lots are skipped when issued)
  for (const j of stockIns.filter((x) => x.accounting_status === 'อนุมัติแล้ว')) {
    add('stockIn', 'materials', 0, sum(j.journal_entry_lines || [], (l) => l.debit), j.id, j.entry_no, j.entry_date, j.description || 'รับเข้าสโตร์ตรง')
  }
  // a PO-linked expense is the PO's bill: counted once through the PO
  for (const e of live(expenses).filter((x) => !x.po_id)) {
    const k = expenseBucket(e)
    add('expense', k, resolveExpenseBudgetCategory(e), preVat(e), e.id, e.expense_no, e.expense_date, e.description || e.expense_category || '-', { detail: e.vendor_name || '' })
    if (k === 'materials') addVendor(e.vendor_name || e.expense_category || 'ไม่ระบุร้าน', r2(preVat(e)))
  }
  for (const r of stockRows.filter((x) => !x.inPo)) add('stock', 'stock', 0, r.amount, r.id, r.no, r.date, r.itemName)
  for (const f of fleet) add('fleet', 'fuel', 4, fleetVat(f).base, f.id, f.slip_no, f.transaction_date, f.vehicle_plate || 'ค่าน้ำมัน')
  const laborPaid = laborLines.filter((l) => l.sheet_status === 'จ่ายแล้ว')
  for (const l of laborPaid) add('labor', 'labor', 1, l.amount, l.id, null, l.end_date, l.worker_name || 'ค่าแรงรายวัน')
  for (const p of retentionPayments) add('retention', 'labor', 3, p.amount, p.id, p.retention_no, p.pay_date, p.contractor_name || 'ค่าประกันงาน')
  // payroll runs saved with this project: employer cost = gross pay + employer social security (payroll posts no JV)
  for (const e of payrollEntries.filter((x) => x.status === 'paid' || x.status === 'approved')) {
    add('payroll', 'labor', 1, Number(e.gross_pay || 0) + Number(e.ssf_employer || 0), e.id, e.run_code, e.pay_date, e.emp_name || 'เงินเดือนพนักงาน')
  }

  const total = (rows) => sum(rows, (l) => l.amount)
  const buckets = Object.fromEntries(COST_BUCKETS.map(([k]) => [k, total(lines.filter((l) => l.bucket === k))]))
  buckets.office = r2(officeAllocated)
  buckets.salary = r2(salaryAllocated)
  const sources = Object.fromEntries(['po', 'stockIn', 'expense', 'stock', 'fleet', 'labor', 'retention', 'payroll'].map((k) => [k, total(lines.filter((l) => l.source === k))]))
  const directCost = total(lines)
  const totalCost = r2(directCost + buckets.office + buckets.salary)

  const budgeted = sum(budgetItems, (i) => i.budgeted_amount)
  const budget = Number(project.budget_total) > 0 ? r2(project.budget_total) : budgeted
  const categories = BUDGET_CATEGORIES.map((name) => {
    const items = budgetItems.filter((i) => normalizeBudgetCategory(i.category) === name)
    return { name, itemsCount: items.length, budgeted: sum(items, (i) => i.budgeted_amount), actual: total(lines.filter((l) => l.category === name)) }
  })
  const months = [...new Set(lines.map((l) => String(l.date || '').slice(0, 7)))].sort()
  const monthly = months.map((month) => ({ month, amount: total(lines.filter((l) => String(l.date || '').slice(0, 7) === month)) }))

  return {
    contract,
    store: storeSummaryOf(stockRows),
    stockRows,
    lines,
    sources,
    directCost,
    budget,
    remaining: r2(budget - directCost),
    usagePct: budget > 0 ? Math.round((directCost / budget) * 1000) / 10 : 0,
    categories,
    monthly,
    installments,
    billed,
    received,
    credited,
    buckets,
    vendors: [...byVendor.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
    laborPending: sum(laborLines.filter((l) => l.sheet_status === 'ร่าง'), (l) => l.amount),
    totalCost,
    leftAfterCost: r2(received.subtotal - credited.refunded - totalCost),
    projectedMargin: r2(contract.subtotal - credited.subtotal - totalCost),
  }
}

/** Cost documents per source, biggest first, kept only when they match the search text. Rows already in a PO show but add nothing. */
export function costDocGroups(sheet, search = '') {
  const term = search.trim().toLowerCase()
  const stock = sheet.stockRows.map((r) => ({ ...r, label: r.itemName, detail: `${r.qty} ${r.unit} × ${baht(r.unitCost)}` }))
  return ['po', 'stockIn', 'expense', 'stock', 'fleet', 'labor', 'retention', 'payroll']
    .map((key) => {
      const rows = (key === 'stock' ? stock : sheet.lines.filter((l) => l.source === key))
        .filter((r) => [r.no, r.label, r.detail].join(' ').toLowerCase().includes(term))
        .sort((a, b) => b.amount - a.amount)
      return { key, rows, amount: sum(rows.filter((r) => !r.inPo), (r) => r.amount) }
    })
    .filter((g) => g.rows.length > 0)
}

/** What the reader must act on. today is YYYY-MM-DD. */
export function projectAlerts(sheet, project = {}, today = '') {
  const out = []
  const add = (tone, title, text) => out.push({ tone, title, text })
  const day = (d) => String(d || '').slice(0, 10)

  if (project.status === 'on_hold') add('bad', 'โครงการหยุดชั่วคราว', 'ตรวจสอบก่อนสั่งซื้อหรือวางบิลเพิ่ม')
  const end = [day(project.end_date), day(project.contract_extension_end)].sort().pop()
  if (end && end < today && !['completed', 'cancelled'].includes(project.status)) add('bad', 'เลยกำหนดสัญญา', `${Math.round((new Date(today) - new Date(end)) / 86400000)} วัน`)

  if (sheet.budget > 0 && sheet.remaining < 0) add('bad', 'ใช้เกินงบรวม', baht(-sheet.remaining))
  // a project whose budget was never split by category has nothing to compare against
  const over = sheet.categories.some((c) => c.budgeted > 0) ? sheet.categories.filter((c) => c.actual > c.budgeted) : []
  if (over.length) add('bad', `เกินงบ ${over.length} หมวด`, over.map((c) => `${c.name.replace(/^หมวด/, '')} ${baht(c.actual - c.budgeted)}`).join(', '))
  if (sheet.contract.subtotal > 0 && sheet.projectedMargin < 0) add('bad', 'คาดว่าขาดทุน', baht(-sheet.projectedMargin))

  const unpaid = sheet.installments.filter((x) => x.total - x.received > 0.01)
  const late = unpaid.filter((x) => x.dueDate && day(x.dueDate) < today)
  const owed = (rows) => baht(sum(rows, (x) => x.total - x.received))
  if (late.length) add('bad', `เลยกำหนดรับเงิน ${late.length} งวด`, `${owed(late)} (รวม VAT)`)
  if (unpaid.length > late.length) add('warn', `รอรับเงิน ${unpaid.length - late.length} งวด`, `${owed(unpaid.filter((x) => !late.includes(x)))} (รวม VAT)`)

  const waiting = sheet.lines.filter((l) => l.source === 'po' && (l.status === 'open' || l.status === 'partial'))
  if (waiting.length) add('warn', `PO ยังรับของไม่ครบ ${waiting.length} ใบ`, baht(sum(waiting, (l) => l.amount)))
  if (sheet.laborPending > 0) add('warn', 'ค่าแรงรายวันค้างจ่าย', `${baht(sheet.laborPending)} (ยังไม่นับในต้นทุน)`)
  return out
}
