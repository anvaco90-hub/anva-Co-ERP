import { round2 } from './tax.js'
/**
 * Determine whether Supabase returned any real operational records across ERP modules.
 * Prevents Dashboard from forcing fake simulation data just because `sales_invoices` is empty.
 */
export function hasAnyLiveData(realData) {
  if (!realData || typeof realData !== 'object') return false
  const keys = [
    'invoices',
    'quotations',
    'purchaseOrders',
    'apList',
    'expenses',
    'paymentTx',
    'projects',
    'inventoryItems',
  ]
  return keys.some((k) => Array.isArray(realData[k]) && realData[k].length > 0)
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
    (t) => t?.document_type !== 'INV' && t?.document_type !== 'RC'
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
