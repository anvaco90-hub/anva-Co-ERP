// Input-VAT filing: each PO or expense with VAT is assigned to one filing month (YYYY-MM).
// An expense made from a PO is left out: the PO row stands for its VAT.
import { isCancelledStatus } from './projectFinancials.js'
import { computePoTotals } from './tax.js'

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

/** Base before VAT. purchase_orders.subtotal is never written by POForm, so derive it from total/VAT like PODetail does. */
export const poBeforeVat = (po) => computePoTotals(po).amountBeforeVat

const hasInputVat = (doc) => !isCancelledStatus(doc.status) && Number(doc.vat_amount || 0) > 0

const common = (doc) => ({
  id: doc.id,
  vendorId: doc.vendor_id || null,
  project: doc.projects || null,
  invoiceNo: doc.vendor_tax_invoice_no || '',
  invoiceDate: doc.tax_invoice_date || '',
  vat: Number(doc.vat_amount),
  month: doc.tax_filing_month || null,
})

const poRow = (p) => ({
  ...common(p),
  key: `PO:${p.id}`,
  kind: 'PO',
  no: p.po_no,
  date: p.order_date,
  vendor: p.vendors?.vendor_name || p.custom_vendor_name || '',
  taxId: p.vendors?.tax_id || '',
  base: poBeforeVat(p),
  repeats: [],
})

const expenseRow = (e, vendor) => ({
  ...common(e),
  key: `EXP:${e.id}`,
  kind: 'EXP',
  no: e.expense_no,
  date: e.expense_date,
  vendor: vendor?.vendor_name || e.contacts?.company_name || e.contacts?.business_name || '',
  taxId: vendor?.tax_id || e.contacts?.tax_id || '',
  base: r2(e.subtotal),
})

// '' for a blank or a placeholder such as "-", so two of those never count as equal
const norm = (v) => {
  const s = String(v || '').toLowerCase().replace(/\s+/g, '')
  return /[\p{L}\p{N}]/u.test(s) ? s : ''
}
const sameText = (a, b) => norm(a) !== '' && norm(a) === norm(b)

// Spaces inside the number are ignored, but "PO2026-0004 1/2" is PO2026-0004 and "PO2026-00041" is not.
function mentions(reference, poNo) {
  const no = norm(poNo)
  if (!no) return false
  const pattern = [...no].map((c) => c.replace(/[^\p{L}\p{N}]/u, '\\$&')).join('\\s*')
  return new RegExp(`${pattern}(?!\\d)`, 'i').test(String(reference || ''))
}

function mayRepeat(row, reference, po) {
  const sameVendor = (row.vendorId && row.vendorId === po.vendorId) || sameText(row.vendor, po.vendor)
  const otherVendor = !sameVendor && row.vendorId && po.vendorId
  return mentions(reference, po.no)
    || (sameText(row.invoiceNo, po.invoiceNo) && !otherVendor)
    || (sameVendor && r2(row.vat - po.vat) === 0)
}

/** One list of both kinds, newest first. `repeats` of an expense = the PO rows it may repeat, whatever their filing state. */
export function buildFilingRows({ pos = [], expenses = [], vendors = [] }) {
  const vendorById = new Map(vendors.map((v) => [v.id, v]))
  const poRows = pos.filter(hasInputVat).map(poRow)
  const expenseRows = expenses.filter((e) => !e.po_id && hasInputVat(e)).map((e) => {
    const row = expenseRow(e, vendorById.get(e.vendor_id))
    return { ...row, repeats: poRows.filter((po) => mayRepeat(row, e.reference_no, po)) }
  })
  return [...poRows, ...expenseRows].sort((a, b) => String(b.date).localeCompare(String(a.date)))
}

/** A PO in a repeat warning, with the month its VAT was filed: filing the expense too would claim that VAT twice. */
export const repeatLabel = (po) => (po.month ? `${po.no} (ยื่นแล้ว ${po.month})` : po.no)

/** view: 'unfiled' | 'filed' | 'all'; kind: 'all' | 'PO' | 'EXP'; month narrows filed rows to one filing month. */
export function filterFiling(rows = [], { view = 'unfiled', kind = 'all', month = '' } = {}) {
  return rows.filter((r) => {
    if (kind !== 'all' && r.kind !== kind) return false
    if (view === 'unfiled') return !r.month
    if (view === 'filed') return Boolean(r.month) && (!month || r.month === month)
    return true
  })
}

export function filingTotals(rows = []) {
  return rows.reduce(
    (t, r) => ({ count: t.count + 1, subtotal: r2(t.subtotal + r.base), vat: r2(t.vat + r.vat) }),
    { count: 0, subtotal: 0, vat: 0 }
  )
}
