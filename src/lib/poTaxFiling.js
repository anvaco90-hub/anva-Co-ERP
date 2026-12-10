// Input-VAT filing from purchase orders: each PO with VAT is assigned to one filing month (YYYY-MM).
import { isCancelledStatus } from './projectFinancials.js'
import { computePoTotals } from './tax.js'

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

/** Base before VAT. purchase_orders.subtotal is never written by POForm, so derive it from total/VAT like PODetail does. */
export const poBeforeVat = (po) => computePoTotals(po).amountBeforeVat

/** POs that can carry input VAT: not cancelled, VAT > 0. */
export const isVatPo = (po) => !isCancelledStatus(po?.status) && Number(po?.vat_amount || 0) > 0

/** view: 'unfiled' | 'filed' | 'all'; month narrows filed POs to one filing month. */
export function filterPoFiling(pos = [], { view = 'unfiled', month = '' } = {}) {
  return pos.filter((p) => {
    if (!isVatPo(p)) return false
    if (view === 'unfiled') return !p.tax_filing_month
    if (view === 'filed') return Boolean(p.tax_filing_month) && (!month || p.tax_filing_month === month)
    return true
  })
}

export function filingTotals(pos = []) {
  return pos.reduce(
    (t, p) => ({ count: t.count + 1, subtotal: r2(t.subtotal + poBeforeVat(p)), vat: r2(t.vat + Number(p.vat_amount || 0)) }),
    { count: 0, subtotal: 0, vat: 0 }
  )
}
