// Per-project cost sheet: contract, billed installments, received, cost buckets, what is left.
// All cost amounts are pre-VAT (VAT is claimed back, not a project cost).
import { fleetVat } from './moduleJournal.js'
import {
  isApprovedQuotationStatus,
  isCancelledStatus,
  isStockIssuePosted,
  normalizeBudgetCategory,
  resolveExpenseBudgetCategory,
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

// Marks as inPo the issued quantity the PO already paid for, oldest issue first, at most (issued - returned).
function splitByPo(rows, poQty) {
  const left = new Map()
  for (const r of rows) if (poQty.has(r.itemId)) left.set(r.itemId, (left.get(r.itemId) || 0) + r.qty)
  for (const [id, net] of left) left.set(id, Math.min(Math.max(net, 0), poQty.get(id)))
  const part = (r, qty, inPo, id = r.id) => ({ ...r, id, qty, amount: r2(qty * r.unitCost), inPo })
  return [...rows]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .flatMap((r) => {
      const take = r.qty > 0 ? Math.min(r.qty, left.get(r.itemId) || 0) : 0
      if (!take) return [r]
      left.set(r.itemId, left.get(r.itemId) - take)
      return take === r.qty ? [part(r, take, true)] : [part(r, take, true), part(r, r2(r.qty - take), false, `${r.id}-rest`)]
    })
}

// Stock issued (and returned, negative) for the project.
export function stockRowsOf(issues, adjustments, poQty) {
  const row = (line, qty, base) => {
    const item = line.inventory_items || {}
    const itemId = line.item_id ?? item.id
    const unitCost = Number(line.unit_cost) > 0 ? Number(line.unit_cost) : Number(item.avg_unit_cost || 0)
    return { ...base, itemId, itemName: item.item_name || '-', unit: item.unit || '', qty, unitCost, amount: r2(qty * unitCost), inPo: false }
  }
  const issued = issues
    .filter((i) => !isCancelledStatus(i.status) && isStockIssuePosted(i))
    .flatMap((i) => (i.stock_issue_items || []).map((l, n) => row(l, Number(l.quantity) || 0, { id: `${i.id}-${n}`, no: i.issue_no, date: i.issue_date || i.created_at })))
  const returned = adjustments
    .map((a) => ({ a, diff: Number(a.qty_after || 0) - Number(a.qty_before || 0) }))
    .filter((x) => x.diff > 0)
    .map(({ a, diff }) => row(a, -diff, { id: a.id, no: a.adj_no, date: a.created_at }))
  return splitByPo([...issued, ...returned], poQty)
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

export function buildJobCostSheet({
  budgetItems = [],
  stockIssues = [],
  stockAdjustments = [],
  project = {},
  quotations = [],
  plannedInstallments = [],
  billings = [],
  receipts = [],
  pos = [],
  expenses = [],
  fleet = [],
  laborLines = [],
  retentionPayments = [],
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

  // costs: every amount becomes one line; buckets, categories and months all come from the lines
  const livePos = live(pos)
  const stockRows = stockRowsOf(stockIssues, stockAdjustments, poQtyOf(livePos))
  const charged = stockRows.filter((x) => !x.inPo)
  const issuedTotal = sum(charged.filter((x) => x.qty > 0), (x) => x.amount)
  const returnedTotal = r2(-sum(charged.filter((x) => x.qty < 0), (x) => x.amount))
  const netStoreDelta = r2(issuedTotal - returnedTotal)
  const store = { issuedTotal, returnedTotal, netStoreDelta, netStoreCost: Math.max(0, netStoreDelta) }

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
  // a PO-linked expense is the PO's bill: counted once through the PO
  for (const e of live(expenses).filter((x) => !x.po_id)) {
    const k = expenseBucket(e)
    // remaining_amount includes VAT: its share of the total is applied to the pre-VAT cost
    const unpaid = e.pay_status === 'รอชำระเงิน' || e.pay_status === 'ชำระบางส่วน' ? r2((preVat(e) * Number(e.remaining_amount || 0)) / (Number(e.total_amount) || 1)) : 0
    add('expense', k, resolveExpenseBudgetCategory(e), preVat(e), e.id, e.expense_no, e.expense_date, e.description || e.expense_category || '-', { detail: e.vendor_name || '', split: expenseSplit(e, r2(preVat(e))), unpaid })
    if (k === 'materials') addVendor(e.vendor_name || e.expense_category || 'ไม่ระบุร้าน', r2(preVat(e)))
  }
  for (const r of charged) add('stock', 'stock', 0, r.amount, r.id, r.no, r.date, r.itemName)
  for (const f of fleet) add('fleet', 'fuel', 4, fleetVat(f).base, f.id, f.slip_no, f.transaction_date, f.vehicle_plate || 'ค่าน้ำมัน')
  const laborPaid = laborLines.filter((l) => l.sheet_status === 'จ่ายแล้ว')
  for (const l of laborPaid) add('labor', 'labor', 1, l.amount, l.id, null, l.end_date, l.worker_name || 'ค่าแรงรายวัน')
  for (const p of retentionPayments) add('retention', 'labor', 3, p.amount, p.id, p.retention_no, p.pay_date, p.contractor_name || 'ค่าประกันงาน')

  const total = (rows) => sum(rows, (l) => l.amount)
  const buckets = Object.fromEntries(COST_BUCKETS.map(([k]) => [k, total(lines.filter((l) => l.bucket === k))]))
  buckets.office = r2(officeAllocated)
  buckets.salary = r2(salaryAllocated)
  const sources = Object.fromEntries(['po', 'expense', 'stock', 'fleet', 'labor', 'retention'].map((k) => [k, total(lines.filter((l) => l.source === k))]))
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
    store,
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
    buckets,
    vendors: [...byVendor.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
    laborPending: sum(laborLines.filter((l) => l.sheet_status === 'ร่าง'), (l) => l.amount),
    totalCost,
    leftAfterCost: r2(received.subtotal - totalCost),
    // the budget stands for the cost until actual spending passes it
    projectedMargin: r2(contract.subtotal - Math.max(budget, totalCost)),
  }
}

/** Cost documents per source, biggest first, kept only when they match the search text. Rows already in a PO show but add nothing. */
export function costDocGroups(sheet, search = '') {
  const term = search.trim().toLowerCase()
  const stock = sheet.stockRows.map((r) => ({ ...r, label: r.itemName, detail: `${r.qty} ${r.unit} × ${baht(r.unitCost)}` }))
  return ['po', 'expense', 'stock', 'fleet', 'labor', 'retention']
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
