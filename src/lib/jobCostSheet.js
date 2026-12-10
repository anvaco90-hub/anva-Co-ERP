// Per-project cost sheet: contract, billed installments, received, cost buckets, what is left.
// All cost amounts are pre-VAT (VAT is claimed back, not a project cost).
import { isApprovedQuotationStatus, isCancelledStatus } from './projectFinancials.js'

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const live = (rows = []) => rows.filter((r) => !isCancelledStatus(r?.status))
const sum = (rows, f) => r2(rows.reduce((s, r) => s + (Number(f(r)) || 0), 0))
const preVat = (d) => Number(d?.subtotal ?? d?.after_discount ?? d?.total_amount ?? 0)

export const COST_BUCKETS = [
  ['materials', 'ค่าของ / วัสดุ'],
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
    const subtotal = sum(qs, (q) => (Number(q.after_discount) > 0 ? q.after_discount : q.subtotal))
    const vat = sum(qs, (q) => q.vat_amount)
    return { subtotal, vat, total: r2(subtotal + vat), source: qs.map((q) => q.quotation_no).join(', ') }
  }
  const total = r2(project?.contract_amount)
  const subtotal = r2(total / 1.07)
  return { subtotal, vat: r2(total - subtotal), total, source: total ? 'มูลค่าสัญญาในโครงการ' : '' }
}

export function buildJobCostSheet({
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

  // costs
  const buckets = Object.fromEntries(COST_BUCKETS.map(([k]) => [k, 0]))
  const add = (k, v) => (buckets[k] = r2(buckets[k] + (Number(v) || 0)))
  const byVendor = new Map()
  for (const po of live(pos)) {
    const amt = r2(preVat(po))
    add('materials', amt)
    const v = po.vendors?.vendor_name || po.custom_vendor_name || 'ไม่ระบุร้าน'
    byVendor.set(v, r2((byVendor.get(v) || 0) + amt))
  }
  // a PO-linked expense is the PO's bill: counted once through the PO
  for (const e of live(expenses).filter((x) => !x.po_id)) {
    const k = expenseBucket(e)
    add(k, preVat(e))
    if (k === 'materials') {
      const v = e.vendor_name || e.expense_category || 'ไม่ระบุร้าน'
      byVendor.set(v, r2((byVendor.get(v) || 0) + r2(preVat(e))))
    }
  }
  for (const f of fleet) add('fuel', f.amount)
  const laborPaid = laborLines.filter((l) => l.sheet_status === 'จ่ายแล้ว')
  for (const l of laborPaid) add('labor', l.amount)
  for (const p of retentionPayments) add('labor', p.amount)
  add('office', officeAllocated)
  add('salary', salaryAllocated)
  const totalCost = r2(Object.values(buckets).reduce((s, v) => s + v, 0))

  return {
    contract,
    installments,
    billed,
    received,
    buckets,
    vendors: [...byVendor.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
    laborPending: sum(laborLines.filter((l) => l.sheet_status === 'ร่าง'), (l) => l.amount),
    totalCost,
    leftAfterCost: r2(received.subtotal - totalCost),
    projectedMargin: r2(contract.subtotal - totalCost),
  }
}
