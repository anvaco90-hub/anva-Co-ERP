import { round2 } from './tax.js'
import { preVat, siteCostLines } from './jobCostSheet.js'
import { isCancelledStatus } from './projectFinancials.js'

/** Expenses that are a cost of their own; the cost of a PO-linked expense is already in its PO. */
export const isCostExpense = (exp) => !exp.po_id && !isCancelledStatus(exp.status)

/**
 * Revenue before VAT, one dated row per document: BL and cash sales (receipts without a BL), less credit notes.
 * An opening balance is an old debt carried in, not a new sale.
 */
export function dashboardRevenueRows({ invoices = [], cashSales = [], creditNotes = [] }) {
  const sales = [...invoices, ...cashSales]
  const byId = new Map(sales.map((d) => [d.id, d]))
  const row = (doc, sale, amount, isSale) => ({
    date: doc.issue_date,
    amount,
    isSale,
    projectId: sale.project_id || null,
    projectName: sale.projects?.project_name || sale.notes || 'งานทั่วไป',
    projectCode: sale.projects?.project_code || 'PRJ',
  })
  const live = (rows) => rows.filter((d) => !isCancelledStatus(d.status))
  return [
    ...live(sales).filter((d) => !d.is_opening_balance).map((d) => row(d, d, round2(preVat(d)), true)),
    ...live(creditNotes)
      .filter((c) => c.invoice_id || c.tax_receipt_id)
      .map((c) => row(c, byId.get(c.invoice_id) || byId.get(c.tax_receipt_id) || c, -round2(preVat(c)), false)),
  ]
}

/** Cost before VAT, one dated row per document: expenses without a PO, and POs in the month they are ordered. */
export function dashboardCostRows({ expenses = [], purchaseOrders = [], stockIns = [], fleet = [], laborLines = [], retentionPayments = [], payrollEntries = [] }) {
  return [
    ...siteCostLines({ fleet, laborLines, retentionPayments, payrollEntries }).map((l) => ({ date: l.date, amount: l.amount })),
    // 177: bought straight into the store for a project, no PO and no expense
    ...stockIns.filter((j) => j.accounting_status === 'อนุมัติแล้ว')
      .map((j) => ({ date: j.entry_date, amount: round2((j.journal_entry_lines || []).reduce((s, l) => s + Number(l.debit || 0), 0)) })),
    ...expenses.filter(isCostExpense).map((e) => ({ date: e.expense_date, amount: round2(preVat(e)) })),
    ...purchaseOrders.filter((po) => !isCancelledStatus(po.status)).map((po) => ({ date: po.order_date, amount: round2(preVat(po)) })),
  ]
}

/**
 * Resolve reference date for AR aging buckets (fixed reference date only in Demo Mode).
 */
export function getDashboardAgingReferenceDate(isDemoMode) {
  return isDemoMode ? new Date('2026-11-13') : new Date()
}

const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
const TH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
const EN_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * Dashboard quick presets relative to refDate: this year, this quarter, this month, previous month.
 * Each preset carries the filter state it sets (filterYear, filterMonth, start/end for a custom range).
 */
export function getDashboardPeriodPresets(refDate) {
  const pad = (n) => String(n).padStart(2, '0')
  const y = refDate.getFullYear()
  const m = refDate.getMonth() + 1
  const q = Math.ceil(m / 3)
  const qFirst = q * 3 - 2
  const qLast = q * 3
  const monthPreset = (id, yy, mm) => ({
    id,
    label: `${TH_SHORT[mm - 1]} ${String(yy + 543).slice(-2)}`,
    title: `ประจำเดือน ${TH_MONTHS[mm - 1]} ${yy + 543} (${EN_SHORT[mm - 1]} ${yy})`,
    filterYear: String(yy),
    filterMonth: String(mm),
    start: '',
    end: '',
  })
  return [
    { id: 'year', label: `ปี ${y + 543}`, title: `ปี พ.ศ. ${y + 543} (${y} ทั้งปี)`, filterYear: String(y), filterMonth: 'all', start: '', end: '' },
    {
      id: 'quarter',
      label: `ไตรมาส ${q}`,
      title: `ไตรมาสที่ ${q} / ${y + 543} (${TH_SHORT[qFirst - 1]} - ${TH_SHORT[qLast - 1]} ${y})`,
      filterYear: String(y),
      filterMonth: 'all',
      start: `${y}-${pad(qFirst)}-01`,
      end: `${y}-${pad(qLast)}-${pad(new Date(y, qLast, 0).getDate())}`,
    },
    monthPreset('month', y, m),
    m === 1 ? monthPreset('prevMonth', y - 1, 12) : monthPreset('prevMonth', y, m - 1),
  ]
}

/**
 * Aggregate total payments executed and payment channel shares from live `payment_transactions`
 * (including pre-receipt PO deposits) with fallback to AP + Expense records.
 */
export function computeDashboardPaymentMetrics({
  apList = [],
  expenses = [],
  paymentTx = [],
}) {
  const apPaidAmount = round2(
    (apList || []).reduce((sum, ap) => sum + Number(ap?.paid_amount || 0), 0)
  )
  const expensesPaidAmount = round2(
    (expenses || [])
      // RPC docs: an approved journal only means the debt is booked, not that it was paid
      .filter((exp) => exp?.status === 'จ่ายเงินแล้ว' || (exp?.is_legacy !== false && exp?.accounting_status === 'อนุมัติแล้ว'))
      .reduce((sum, exp) => sum + Number(exp?.total_amount || 0), 0)
  )

  const disburseTx = (paymentTx || []).filter(
    (t) => t?.document_type !== 'INV' && t?.document_type !== 'RC' && t?.status !== 'cancelled'
  )

  let transfer = 0
  let cash = 0
  let cheque = 0

  if (disburseTx.length > 0) {
    for (const tx of disburseTx) {
      const amt = Number(tx?.amount_paid ?? tx?.amount ?? 0)
      if (amt <= 0) continue
      const ch = String(tx?.payment_channel || tx?.payment_method || '').toLowerCase()
      if (ch.includes('สด') || ch.includes('cash')) cash += amt
      else if (ch.includes('เช็ค') || ch.includes('cheque')) cheque += amt
      else transfer += amt
    }
  } else {
    for (const exp of expenses || []) {
      const amt = Number(exp?.total_amount || 0)
      if (exp?.payment_method === 'เงินสด') cash += amt
      else if (exp?.payment_method === 'เช็ค') cheque += amt
      else transfer += amt
    }
    transfer += apPaidAmount
  }

  const txTotal = round2(transfer + cash + cheque)
  const fallbackTotal = round2(apPaidAmount + expensesPaidAmount)
  const totalPaymentsExecuted = disburseTx.length > 0 ? Math.max(txTotal, fallbackTotal) : fallbackTotal

  const distTotal = txTotal || 1
  return {
    apPaidAmount,
    expensesPaidAmount,
    totalPaymentsExecuted,
    transfer: round2(transfer),
    cash: round2(cash),
    cheque: round2(cheque),
    transferPct: ((transfer / distTotal) * 100).toFixed(0),
    cashPct: ((cash / distTotal) * 100).toFixed(0),
    chequePct: ((cheque / distTotal) * 100).toFixed(0),
  }
}
