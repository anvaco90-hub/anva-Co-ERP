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
  resolveExpenseBudgetCategory,
  splitIssueLineQty,
} from './projectFinancials.js'
import { BUDGET_CATEGORIES, baht } from './projects.js'

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const live = (rows = []) => rows.filter((r) => !isCancelledStatus(r?.status))
const sum = (rows, f) => r2(rows.reduce((s, r) => s + (Number(f(r)) || 0), 0))
// subtotal defaults to 0 in the DB (POForm never writes it), so 0 means "not filled" and the total less VAT is used
export const preVat = (d) => Number(d?.subtotal) || Number(d?.after_discount) || (Number(d?.grand_total) || Number(d?.total_amount) || 0) - Number(d?.vat_amount || 0)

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

/** Label per source of a cost line. */
export const COST_SOURCES = {
  po: 'สั่งซื้อ (PO)',
  stockIn: 'รับเข้าสโตร์ตรง (ไม่ผ่าน PO)',
  expense: 'ค่าใช้จ่ายทั่วไป',
  stock: 'เบิกจากสต็อก (หักของคืนแล้ว)',
  fleet: 'ค่าน้ำมัน (ฟีดการ์ด)',
  labor: 'ค่าแรงรายวัน',
  retention: 'ค่าประกันงาน',
  payroll: 'เงินเดือน (รอบจ่ายที่ระบุโครงการ)',
}

export const monthLabel = (m) => (m ? new Date(`${m}-01`).toLocaleDateString('th-TH', { year: '2-digit', month: 'short' }) : 'ไม่ระบุวันที่')

/** Expense category -> bucket. */
export function expenseBucket(e) {
  const c = `${e?.expense_category || ''} ${e?.description || ''}`
  if (/ค่าแรง|ผู้รับเหมา|ช่าง/.test(c)) return 'labor'
  if (/น้ำมัน/.test(c)) return 'fuel'
  if (/ขนส่ง/.test(c)) return 'transport'
  if (/วัสดุ|สินค้า|อุปกรณ์|ก่อสร้าง/.test(c)) return 'materials'
  return 'other'
}

const latestFirst = (a, b) =>
  `${b.issue_date || ''} ${b.created_at || ''} ${b.quotation_no || ''}`.localeCompare(`${a.issue_date || ''} ${a.created_at || ''} ${a.quotation_no || ''}`)

/** Quotations the user can pick as the contract: only while none is approved and there is more than one. Newest first. */
export function quotationChoices(quotations = []) {
  const active = live(quotations)
  return active.length > 1 && !active.some((q) => isApprovedQuotationStatus(q.status)) ? [...active].sort(latestFirst) : []
}

/** Contract from approved quotations; else one unapproved one (the chosen, else the newest);
 * else project.contract_amount as a VAT-inclusive total. */
export function contractOf(project, quotations = []) {
  const active = live(quotations)
  const approved = active.filter((q) => isApprovedQuotationStatus(q.status))
  const qs = approved.length ? approved : [active.find((q) => q.id === project?.contract_quotation_id) || [...active].sort(latestFirst)[0]].filter(Boolean)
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

// item_id -> quantity the project's POs bought. A line edited after receipt can lose its item_id; the lot keeps it.
export function poQtyOf(pos) {
  const out = new Map()
  for (const l of pos.flatMap((po) => po.purchase_order_items || [])) {
    const id = l.item_id || (l.goods_receipt_items || []).flatMap((g) => g.stock_lots || []).find((s) => s.item_id)?.item_id
    if (id) out.set(id, (out.get(id) || 0) + (l.quantity == null ? Infinity : Number(l.quantity) || 0))
  }
  return out
}

const byDate = (a, b) => String(a.base.date).localeCompare(String(b.base.date))
const qtyByItem = (rows, f) => rows.reduce((m, r) => m.set(r.itemId, (m.get(r.itemId) || 0) + f(r)), new Map())
const takeFrom = (left, id, want) => {
  const n = Math.min(want, left.get(id) || 0)
  if (n > 0) left.set(id, left.get(id) - n)
  return n
}

// Stock issued, returned (negative) and handed to other projects (negative) for the project.
/**
 * Write-offs (stock_adjustments that lower the stock) as posted issues to the project picked on them, with the lots
 * they cut, in the shape of stock_issues / stock_issue_lot_usage rows.
 * moves: stock_lot_moves (222) with source_project_id of the lot. They hold no adjustment id: both rows are written in
 * one transaction, so item and created_at are equal. Without moves (before 222) the old item rule applies.
 */
export function writeOffIssues(adjustments = [], moves = []) {
  const keyOf = (r) => `${r.item_id}|${r.created_at}`
  const cuts = new Map()
  for (const m of moves) if (Number(m.qty) < 0) cuts.set(keyOf(m), [...(cuts.get(keyOf(m)) || []), m])
  const issues = []
  const usage = []
  for (const a of adjustments) {
    const quantity = r2(Number(a.qty_before || 0) - Number(a.qty_after || 0))
    if (!(quantity > 0)) continue
    const head = { id: a.id, issue_no: a.adj_no, issue_date: a.created_at, project_id: a.source_project_id ?? null, projects: a.projects, approval_status: 'อนุมัติแล้ว', writeOff: true }
    const item = a.inventory_items || {}
    issues.push({ ...head, stock_issue_items: [{ id: a.id, item_id: a.item_id, quantity, unit_cost: a.unit_cost, inventory_items: { ...item, item_name: `${item.item_name || '-'} (ตัดชำรุด/ลดยอด)` } }] })
    for (const m of cuts.get(keyOf(a)) || []) {
      usage.push({ issue_item_id: a.id, item_id: a.item_id, qty: -Number(m.qty), lot_unit_cost: m.unit_cost, lot_type: m.lot_type, source_project_id: m.source_project_id ?? null, created_at: a.created_at, inventory_items: item, stock_issues: head })
    }
  }
  return { issues, usage }
}

// inPo rows are already paid for through the project's PO: shown, not added. kind: issue | return | transfer.
// Lots recorded at issue (175) decide first. Quantity no lot covers is inPo up to what the PO bought,
// oldest issue first, at most (issued - returned).
// Returned units go to an 'adjustment' lot of the project. Units from its own lots were never credited by the
// return, so they stay its cost: reissued to it they are inPo again, used elsewhere they are a credit.
// A write-off is costed like an issue to the project picked on it (writeOffIssues), but its units never reach the site.
// shortcut: a returned lot can mix own and charged units, own ones are taken first.
// Upgrade when returns record which issue line they came from.
export function stockRowsOf(issues, adjustments, poQty, projectId = null, lotUsage = [], transfersOut = []) {
  const priced = (line, qty, base, kind, inPo) => {
    const item = line.inventory_items || {}
    const unitCost = Number(line.unit_cost || 0)
    return { ...base, kind, itemName: item.item_name || '-', unit: item.unit || '', qty, unitCost, amount: r2(qty * unitCost), inPo }
  }
  const itemIdOf = (line) => line.item_id ?? line.inventory_items?.id
  const usageByLine = lotUsageByLine(lotUsage)
  const issued = issues
    .filter((i) => !isCancelledStatus(i.status) && isStockIssuePosted(i))
    .flatMap((i) => (i.stock_issue_items || []).map((line, n) => {
      const qty = Number(line.quantity) || 0
      const usage = usageByLine.get(line.id) || []
      return {
        line, qty, itemId: itemIdOf(line), writeOff: Boolean(i.writeOff),
        base: { id: `${i.id}-${n}`, no: i.issue_no, date: i.issue_date || i.created_at },
        own: splitIssueLineQty(line, { projectId, usage }).inPoQty,
        again: projectId ? usage.filter((u) => u.lot_type === 'adjustment' && u.source_project_id === projectId).reduce((s, u) => s + (Number(u.qty) || 0), 0) : 0,
        // the lots are cut at approval; issue_date has no time, so it cannot be ordered against a return of the same day
        at: usage.find((u) => u.created_at)?.created_at || i.issue_date || i.created_at,
        uncovered: Math.max(0, r2(qty - usage.reduce((s, u) => s + (Number(u.qty) || 0), 0))),
      }
    }))
    .sort(byDate)
  const returned = adjustments
    .map((a) => ({ line: a, qty: Number(a.qty_after || 0) - Number(a.qty_before || 0), itemId: itemIdOf(a), base: { id: a.id, no: a.adj_no, date: a.created_at } }))
    .filter((x) => x.qty > 0)
    .sort(byDate)

  const ownQty = qtyByItem(issued, (x) => x.own)
  const uncoveredQty = qtyByItem(issued, (x) => x.uncovered)
  const handed = lotTransfersOutOf(transfersOut, projectId).map((u) => ({
    u, itemId: u.item_id, qty: Number(u.qty || 0), at: u.created_at || u.stock_issues.issue_date || u.stock_issues.created_at,
  }))

  // own units per item, in time order: atSite = issued to the project, inStore = returned and not used since
  const atSite = new Map()
  const inStore = new Map()
  const move = (from, to, id, want) => {
    const n = takeFrom(from, id, want)
    if (n > 0) to?.set(id, (to.get(id) || 0) + n)
    return n
  }
  const timeOf = (e) => Date.parse(e.at) || 0
  const events = [
    ...issued.map((x) => ({ at: x.at, run: () => {
      x.reused = move(inStore, x.writeOff ? null : atSite, x.itemId, x.again)
      if (!x.writeOff) atSite.set(x.itemId, (atSite.get(x.itemId) || 0) + x.own)
    } })),
    ...returned.map((x) => ({ at: x.base.date, run: () => { x.own = move(atSite, inStore, x.itemId, x.qty) } })),
    ...handed.map((x) => ({ at: x.at, run: () => { x.credit = x.u.lot_type === 'receipt' ? x.qty : move(inStore, null, x.itemId, x.qty) } })),
  ]
  events.sort((a, b) => timeOf(a) - timeOf(b)).forEach((e) => e.run())

  // returned units that were charged when issued
  const returnedRestQty = qtyByItem(returned, (x) => x.qty - x.own)
  const poLeft = new Map()
  for (const [id, bought] of poQty) {
    const own = ownQty.get(id) || 0
    // returns first give back units from own lots, which were never charged
    const returnedRest = returnedRestQty.get(id) || 0
    poLeft.set(id, Math.min(Math.max(0, (uncoveredQty.get(id) || 0) - returnedRest), Math.max(0, bought - own)))
  }
  const split = (x, sign, kind, inPoQty) => {
    const rest = r2(x.qty - inPoQty)
    return [
      ...(inPoQty > 0 ? [priced(x.line, sign * inPoQty, { ...x.base, id: rest ? `${x.base.id}-po` : x.base.id }, kind, true)] : []),
      ...(rest || inPoQty <= 0 ? [priced(x.line, sign * rest, x.base, kind, false)] : []),
    ]
  }
  // valued at the lot's cost: what this project's PO paid for those units
  const handedOut = handed.filter((x) => x.credit > 0).map(({ u, credit }, n) => {
    const iss = u.stock_issues
    const to = iss.projects?.project_code || (iss.project_id ? 'โครงการอื่น' : 'ใช้ในออฟฟิศ')
    return {
      id: `out-${iss.id}-${n}`, no: iss.issue_no, date: iss.issue_date || iss.created_at, kind: 'transfer',
      itemName: `${u.inventory_items?.item_name || '-'} (${iss.writeOff ? 'ตัดชำรุด/ลดยอด' : 'เบิกไป'} ${to})`, unit: u.inventory_items?.unit || '',
      qty: -credit, unitCost: Number(u.lot_unit_cost || 0), amount: r2(-credit * Number(u.lot_unit_cost || 0)), inPo: false,
    }
  })
  return [
    ...issued.flatMap((x) => split(x, 1, 'issue', r2(x.own + x.reused + takeFrom(poLeft, x.itemId, x.uncovered)))),
    ...returned.flatMap((x) => split(x, -1, 'return', x.own)),
    ...handedOut,
  ]
}

function storeSummaryOf(rows) {
  const counted = rows.filter((r) => !r.inPo)
  const issuedTotal = sum(counted.filter((r) => r.kind === 'issue'), (r) => r.amount)
  const returnedTotal = r2(-sum(counted.filter((r) => r.kind === 'return'), (r) => r.amount))
  const transferredOut = r2(-sum(counted.filter((r) => r.kind === 'transfer'), (r) => r.amount))
  const netStoreDelta = r2(issuedTotal - returnedTotal - transferredOut)
  return { issuedTotal, returnedTotal, transferredOut, netStoreDelta, netStoreCost: Math.max(0, netStoreDelta) }
}

// The expense's pre-VAT amount shared over its lines' categories; the last share takes the rounding rest.
// line_total may include VAT, so it is only used as a proportion.
function expenseSplit(e, amount) {
  const rows = (e.expense_items || []).filter((i) => Number(i.line_total) > 0)
  const whole = sum(rows, (i) => i.line_total)
  if (!whole) return undefined
  let rest = amount
  return rows.map((i, n) => {
    const share = n === rows.length - 1 ? rest : r2((amount * Number(i.line_total)) / whole)
    rest = r2(rest - share)
    return { category: resolveExpenseBudgetCategory({ ...e, account_code: i.account_code || e.account_code }), amount: share }
  })
}

/**
 * Project costs that are not a PO, an expense or a store movement. One rule for the project sheet,
 * the monthly report and the dashboard.
 */
export function siteCostLines({ fleet = [], laborLines = [], retentionPayments = [], payrollEntries = [] }) {
  const line = (row, source, bucket, cat, amount, no, date, label) =>
    ({ source, bucket, cat, amount: r2(amount), id: row.id, no, date, label, project_id: row.project_id || null })
  return [
    ...fleet.map((f) => line(f, 'fleet', 'fuel', 4, fleetVat(f).base, f.slip_no, f.transaction_date, f.vehicle_plate || 'ค่าน้ำมัน')),
    ...laborLines.filter((l) => l.sheet_status === 'จ่ายแล้ว').map((l) => line(l, 'labor', 'labor', 1, l.amount, null, l.end_date, l.worker_name || 'ค่าแรงรายวัน')),
    ...retentionPayments.map((p) => line(p, 'retention', 'labor', 3, p.amount, p.retention_no, p.pay_date, p.contractor_name || 'ค่าประกันงาน')),
    // payroll runs: employer cost = gross pay + employer social security (payroll posts no JV)
    ...payrollEntries.filter((x) => x.status === 'paid' || x.status === 'approved')
      .map((e) => line(e, 'payroll', 'labor', 1, Number(e.gross_pay || 0) + Number(e.ssf_employer || 0), e.run_code, e.pay_date, e.emp_name || 'เงินเดือนพนักงาน')),
  ]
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
  // without a BL (invoice_id) it belongs to a cash sale: not in the contract, so only its refund counts
  const billCns = liveCns.filter((c) => c.invoice_id)
  const credited = {
    count: billCns.length,
    subtotal: sum(billCns, (c) => c.subtotal),
    total: sum(billCns, (c) => c.total_amount),
    refunded: sum(refunds, (c) => c.subtotal),
  }

  // costs: every amount becomes one line; buckets, categories and months all come from the lines
  const livePos = live(pos)
  const stockRows = stockRowsOf(stockIssues, stockAdjustments, poQtyOf(livePos), project?.id || null, lotUsage, lotTransfersOut)
  const charged = stockRows.filter((x) => !x.inPo)

  const lines = []
  const add = (source, bucket, cat, amount, id, no, date, label, extra = {}) =>
    lines.push({ source, bucket, category: BUDGET_CATEGORIES[cat] ?? cat, amount: r2(amount), id, no, date, label, ...extra })
  const byVendor = new Map()
  const addVendor = (name, amount) => byVendor.set(name, r2((byVendor.get(name) || 0) + amount))

  for (const po of livePos) {
    const amt = r2(preVat(po))
    const v = po.vendors?.vendor_name || po.custom_vendor_name || 'ไม่ระบุร้าน'
    const cat = normalizeBudgetCategory(po.budget_category)
    const i = BUDGET_CATEGORIES.indexOf(cat)
    add('po', i === 0 ? 'materials' : i === 1 || i === 3 ? 'labor' : 'other', cat, amt, po.id, po.po_no, po.order_date, v, {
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
    // remaining_amount includes VAT: its share of the total is applied to the pre-VAT cost
    const unpaid = e.pay_status === 'รอชำระเงิน' || e.pay_status === 'ชำระบางส่วน' ? r2((preVat(e) * Number(e.remaining_amount || 0)) / (Number(e.total_amount) || 1)) : 0
    add('expense', k, resolveExpenseBudgetCategory(e), preVat(e), e.id, e.expense_no, e.expense_date, e.description || e.expense_category || '-', { detail: e.vendor_name || '', split: expenseSplit(e, r2(preVat(e))), unpaid })
    if (k === 'materials') addVendor(e.vendor_name || e.expense_category || 'ไม่ระบุร้าน', r2(preVat(e)))
  }
  for (const r of charged) add('stock', 'stock', 0, r.amount, r.id, r.no, r.date, r.itemName)
  for (const x of siteCostLines({ fleet, laborLines, retentionPayments, payrollEntries })) add(x.source, x.bucket, x.cat, x.amount, x.id, x.no, x.date, x.label)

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
    return { name, itemsCount: items.length, budgeted: sum(items, (i) => i.budgeted_amount), actual: total(lines.flatMap((l) => l.split || [l]).filter((l) => l.category === name)) }
  })
  const months = [...new Set(lines.map((l) => String(l.date || '').slice(0, 7)))].sort()
  const monthly = months.map((month) => ({ month, amount: total(lines.filter((l) => String(l.date || '').slice(0, 7) === month)) }))

  return {
    contract,
    store: storeSummaryOf(stockRows),
    // counted as used, but not yet received (PO) or paid (expense)
    pending: { po: total(lines.filter((l) => l.source === 'po' && (l.status === 'open' || l.status === 'partial'))), expense: sum(lines, (l) => l.unpaid) },
    stockRows,
    lines,
    sources,
    directCost,
    budget,
    // typed budget not yet given to a category (negative: items exceed it); 0 when the budget is the item sum
    unallocated: r2(budget - budgeted),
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
    // the budget stands for the cost until actual spending passes it
    projectedMargin: r2(contract.subtotal - credited.subtotal - Math.max(budget, totalCost)),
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
  if (sheet.pending.expense > 0) add('warn', 'ค่าใช้จ่ายยังไม่จ่าย', `${baht(sheet.pending.expense)} (นับในต้นทุนแล้ว)`)
  if (sheet.laborPending > 0) add('warn', 'ค่าแรงรายวันค้างจ่าย', `${baht(sheet.laborPending)} (ยังไม่นับในต้นทุน)`)
  return out
}
