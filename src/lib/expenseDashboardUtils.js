import { round2 } from './tax.js'
import { isCancelledStatus } from './projectFinancials.js'
import { REMINDER_CHANNELS, nextDueInstallment, reminderChannel, reminderFor } from './paymentReminders.js'
import { localToday, localYmd } from './dates.js'
import { formatThaiDate } from './accounting.js'

const THAI_SHORT_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']

export function isExpensePaid(exp) {
  if (!exp) return false
  const s = String(exp.status || '').trim().toLowerCase()
  const rs = String(exp.reimbursement_status || '').trim()
  if (s === 'รอคืนเงินสำรองจ่าย' || rs === 'รอคืนเงินสำรองจ่าย') return false
  return s === 'จ่ายเงินแล้ว' || s === 'paid'
}

export function isExpensePending(exp) {
  if (!exp || isCancelledStatus(exp.status)) return false
  return !isExpensePaid(exp)
}

export function isExpensePendingApproval(exp) {
  if (!exp || isCancelledStatus(exp.status)) return false
  const acc = String(exp.accounting_status || '').trim().toLowerCase()
  const st = String(exp.status || '').trim().toLowerCase()
  if (exp.is_legacy === false) return acc === 'รอดำเนินการ' // their status never tracks approval
  return acc === 'รอดำเนินการ' || acc === 'pending' || st === 'รอดำเนินการ' || st === 'pending' || st === 'draft'
}

function toIsoDate(val) {
  if (!val) return ''
  return String(val).slice(0, 10)
}

function diffDaysBetween(fromIso, toIso) {
  if (!fromIso || !toIso) return null
  const a = new Date(`${fromIso}T00:00:00`)
  const b = new Date(`${toIso}T00:00:00`)
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null
  return Math.round((b.getTime() - a.getTime()) / 86400000)
}

function monthKeyFromIso(iso) {
  const s = toIsoDate(iso)
  return s.length >= 7 ? s.slice(0, 7) : ''
}

function prevMonthKey(ym) {
  if (!ym || ym.length < 7) return ''
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return ''
  const d = new Date(y, m - 2, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/**
 * Compute all KPIs, monthly paid vs unpaid trends, category/project breakdowns,
 * actionable to-do alerts, and asset depreciation summary for Expense Dashboard.
 */
export function computeExpenseDashboardData({
  expenses = [],
  apList = [],
  taxRecords = [],
  allExpensesForMom = expenses,
  projectFilter = 'all', // 'all' | 'internal' | projectId
  referenceDate = new Date(),
  trendYear = new Date().getFullYear(),
} = {}) {
  const refIso = referenceDate instanceof Date
    ? localYmd(referenceDate)
    : toIsoDate(referenceDate) || localToday()

  const matchProject = (projectId) => {
    if (projectFilter === 'all') return true
    if (projectFilter === 'internal') return !projectId
    return projectId === projectFilter
  }

  const activeExpenses = (expenses || []).filter(
    (e) => !isCancelledStatus(e?.status) && matchProject(e?.project_id)
  )

  const activeAp = (apList || []).filter((ap) => {
    if (isCancelledStatus(ap?.status)) return false
    const projId = ap?.project_id || ap?.purchase_orders?.project_id || null
    return matchProject(projId)
  })

  // 1. KPI: Total Accrual Expenses (pre-VAT subtotal fallback to total_amount)
  const totalAccrualExpense = round2(
    activeExpenses.reduce((sum, e) => sum + Number(e?.subtotal || e?.total_amount || 0), 0)
  )
  const totalGrossExpense = round2(
    activeExpenses.reduce((sum, e) => sum + Number(e?.total_amount || 0), 0)
  )

  // MoM comparison based on latest month in filtered/all expenses vs previous month
  const allActive = (allExpensesForMom || []).filter(
    (e) => !isCancelledStatus(e?.status) && matchProject(e?.project_id)
  )
  const currentYm = refIso.slice(0, 7)
  const lastYm = prevMonthKey(currentYm)
  const thisMonthAccrual = round2(
    allActive
      .filter((e) => monthKeyFromIso(e?.expense_date) === currentYm)
      .reduce((s, e) => s + Number(e?.subtotal || e?.total_amount || 0), 0)
  )
  const prevMonthAccrual = round2(
    allActive
      .filter((e) => monthKeyFromIso(e?.expense_date) === lastYm)
      .reduce((s, e) => s + Number(e?.subtotal || e?.total_amount || 0), 0)
  )
  const momChangePct =
    prevMonthAccrual > 0
      ? round2(((thisMonthAccrual - prevMonthAccrual) / prevMonthAccrual) * 100)
      : null

  // 2. KPI: Pending / Unpaid Payables (EXP pending/reimburse + AP remaining)
  const unpaidExpList = activeExpenses.filter(isExpensePending)
  const unpaidExpTotal = round2(
    unpaidExpList.reduce((sum, e) => sum + Number(e?.total_amount || 0), 0)
  )
  const unpaidApList = activeAp.filter((ap) => Number(ap?.remaining_amount || 0) > 0)
  const unpaidApTotal = round2(
    unpaidApList.reduce((sum, ap) => sum + Number(ap?.remaining_amount || 0), 0)
  )
  const totalOutstandingPayables = round2(unpaidExpTotal + unpaidApTotal)

  // 3. KPI: Cash Outflow vs Pending Approval
  const paidExpensesTotal = round2(
    activeExpenses.filter(isExpensePaid).reduce((sum, e) => sum + Number(e?.total_amount || 0), 0)
  )
  const pendingApprovalList = activeExpenses.filter(isExpensePendingApproval)
  const pendingApprovalTotal = round2(
    pendingApprovalList.reduce((sum, e) => sum + Number(e?.total_amount || 0), 0)
  )

  // 4. KPI: WHT Payable (from tax_records type WHT* or fallback to expenses.wht_amount)
  const whtRecords = (taxRecords || []).filter(
    (t) =>
      !isCancelledStatus(t?.status) &&
      String(t?.tax_type || '').toUpperCase().startsWith('WHT') &&
      matchProject(t?.project_id)
  )
  const whtPendingFromTax = round2(
    whtRecords
      .filter((t) => String(t?.status || '') !== 'ยื่นภาษีแล้ว')
      .reduce((s, t) => s + Number(t?.vat_amount || t?.wht_amount || 0), 0)
  )
  const whtFromExpenses = round2(
    activeExpenses.reduce((s, e) => s + Number(e?.wht_amount || 0), 0)
  )
  const whtTotalPayable = whtRecords.length > 0 ? whtPendingFromTax : whtFromExpenses
  const whtCount = whtRecords.length > 0
    ? whtRecords.filter((t) => String(t?.status || '') !== 'ยื่นภาษีแล้ว').length
    : activeExpenses.filter((e) => Number(e?.wht_amount || 0) > 0).length

  // 5. Monthly Paid vs Unpaid Trend (12 months for trendYear)
  const monthlyTrend = THAI_SHORT_MONTHS.map((label, idx) => ({
    monthIndex: idx,
    label,
    paid: 0,
    unpaid: 0,
    total: 0,
  }))
  activeExpenses.forEach((e) => {
    const iso = toIsoDate(e?.expense_date)
    if (!iso) return
    const y = Number(iso.slice(0, 4))
    const m = Number(iso.slice(5, 7)) - 1
    if (y !== Number(trendYear) || m < 0 || m > 11) return
    const amt = Number(e?.total_amount || 0)
    if (isExpensePaid(e)) monthlyTrend[m].paid = round2(monthlyTrend[m].paid + amt)
    else monthlyTrend[m].unpaid = round2(monthlyTrend[m].unpaid + amt)
    monthlyTrend[m].total = round2(monthlyTrend[m].paid + monthlyTrend[m].unpaid)
  })
  const maxTrendValue = Math.max(...monthlyTrend.map((m) => m.total), 1)

  // 6. Donut Breakdown: Category & Project
  const buildBreakdown = (keyFn, fallbackLabel) => {
    const map = new Map()
    let grand = 0
    for (const e of activeExpenses) {
      const amt = Number(e?.subtotal || e?.total_amount || 0)
      if (amt <= 0) continue
      const label = keyFn(e) || fallbackLabel
      map.set(label, round2((map.get(label) || 0) + amt))
      grand = round2(grand + amt)
    }
    const sorted = [...map.entries()]
      .map(([name, amount]) => ({
        name,
        amount,
        percent: grand > 0 ? round2((amount / grand) * 100) : 0,
      }))
      .sort((a, b) => b.amount - a.amount)

    if (sorted.length <= 5) return { items: sorted, total: grand }
    const top4 = sorted.slice(0, 4)
    const othersAmt = round2(sorted.slice(4).reduce((s, x) => s + x.amount, 0))
    return {
      items: [
        ...top4,
        {
          name: 'หมวด/รายการอื่นๆ',
          amount: othersAmt,
          percent: grand > 0 ? round2((othersAmt / grand) * 100) : 0,
        },
      ],
      total: grand,
    }
  }

  const byCategory = buildBreakdown((e) => e?.expense_category, 'ค่าใช้จ่ายทั่วไป')
  const byProject = buildBreakdown(
    (e) => (e?.project_id ? e?.projects?.project_name || 'โครงการไม่ระบุชื่อ' : 'สำนักงาน / ส่วนกลาง (OPEX)'),
    'สำนักงาน / ส่วนกลาง (OPEX)'
  )

  // 7. Actionable To-Do List (Overdue / Due Soon / Pending Approval / Missing Tax Invoice)
  const todos = []
  for (const e of activeExpenses) {
    const pending = isExpensePending(e)
    const dueIso = toIsoDate(e?.due_date)
    // next unpaid installment (or the whole balance) checked against the channel's reminder days
    const next = pending ? nextDueInstallment(e, e?.payment_schedule || [], e?.paid_amount || 0) : null
    const channel = reminderChannel(e)
    const rem = next ? reminderFor(next.dueDate, refIso, channel) : null

    if (rem) {
      const overdue = rem.level === 'overdue'
      const part = next.seq ? `งวด ${next.seq}/${next.count} · ` : ''
      todos.push({
        id: `exp-${overdue ? 'overdue' : 'duesoon'}-${e.id}`,
        kind: overdue ? 'overdue' : 'due_soon',
        urgency: overdue ? 1 : 2,
        docNo: e.expense_no || 'EXP',
        title: e.description || e.expense_category || (overdue ? 'ค่าใช้จ่ายเกินกำหนดชำระ' : 'ค่าใช้จ่ายใกล้ครบกำหนด'),
        subLabel:
          part +
          REMINDER_CHANNELS[channel].label +
          ' · ' +
          (overdue
            ? `เกินกำหนด ${Math.abs(rem.days)} วัน (${formatThaiDate(next.dueDate)})`
            : rem.days === 0
              ? `ครบกำหนดวันนี้ (${formatThaiDate(next.dueDate)})`
              : `ครบกำหนดใน ${rem.days} วัน (${formatThaiDate(next.dueDate)})`),
        dueDate: next.dueDate,
        amount: next.amount,
        to: '/accounting/expenses?status=waiting_payment',
      })
    } else if (e?.reimbursement_status === 'รอคืนเงินสำรองจ่าย' || e?.status === 'รอคืนเงินสำรองจ่าย') {
      todos.push({
        id: `exp-reimburse-${e.id}`,
        kind: 'approval',
        urgency: 3,
        docNo: e.expense_no || 'EXP',
        title: e.description || 'รอคืนเงินสำรองจ่าย',
        subLabel: `ผู้สำรองจ่าย: ${e.advance_payer_name || '-'}`,
        dueDate: dueIso || toIsoDate(e.expense_date),
        amount: Number(e.total_amount || 0),
        to: '/accounting/expenses?status=pending_reimburse',
      })
    } else if (isExpensePendingApproval(e)) {
      todos.push({
        id: `exp-approve-${e.id}`,
        kind: 'approval',
        urgency: 3,
        docNo: e.expense_no || 'EXP',
        title: e.description || e.expense_category || 'รออนุมัติ / ดำเนินการ',
        subLabel: `วันที่ ${toIsoDate(e.expense_date) || '-'}`,
        dueDate: dueIso || toIsoDate(e.expense_date),
        amount: Number(e.total_amount || 0),
        to: `/accounting/expenses/${e.id}`,
      })
    } else if (Number(e?.vat_amount || 0) > 0 && !String(e?.vendor_tax_invoice_no || '').trim()) {
      todos.push({
        id: `exp-notax-${e.id}`,
        kind: 'missing_tax',
        urgency: 4,
        docNo: e.expense_no || 'EXP',
        title: e.description || e.expense_category || 'ยังไม่ระบุเลขใบกำกับภาษี',
        subLabel: `มี VAT ${round2(e.vat_amount).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท แต่ยังไม่กรอกเลขที่ใบกำกับ`,
        dueDate: toIsoDate(e.expense_date),
        amount: Number(e.total_amount || 0),
        to: '/accounting/expenses',
      })
    }
  }

  for (const ap of unpaidApList) {
    const dueIso = toIsoDate(ap?.due_date)
    const daysUntilDue = dueIso ? diffDaysBetween(refIso, dueIso) : null
    if (daysUntilDue !== null && daysUntilDue <= 7) {
      const overdue = daysUntilDue < 0
      todos.push({
        id: `ap-${ap.id}`,
        kind: overdue ? 'overdue' : 'due_soon',
        urgency: overdue ? 1 : 2,
        docNo: ap.invoice_no || ap.ap_no || 'AP',
        title: `${ap.vendor_name || 'เจ้าหนี้การค้า'} (AP)`,
        subLabel: overdue
          ? `เกินกำหนด ${Math.abs(daysUntilDue)} วัน (${formatThaiDate(dueIso)})`
          : daysUntilDue === 0
            ? `ครบกำหนดวันนี้ (${formatThaiDate(dueIso)})`
            : `ครบกำหนดใน ${daysUntilDue} วัน (${formatThaiDate(dueIso)})`,
        dueDate: dueIso,
        amount: Number(ap.remaining_amount || 0),
        to: '/accounting/ap-aging',
      })
    }
  }

  todos.sort((a, b) => a.urgency - b.urgency || b.amount - a.amount)

  // 8. Assets & Estimated Straight-Line Depreciation (from expenses with is_asset === true)
  const assetExpenses = activeExpenses.filter((e) => Boolean(e?.is_asset))
  let assetGrossCost = 0
  let assetAccumDepr = 0
  for (const asset of assetExpenses) {
    const cost = Number(asset?.subtotal || asset?.total_amount || 0)
    assetGrossCost = round2(assetGrossCost + cost)
    const daysOwned = Math.max(0, diffDaysBetween(toIsoDate(asset?.expense_date), refIso) || 0)
    // Standard 5-year (20% p.a.) straight-line approximation capped at cost
    const estDepr = Math.min(cost, round2(cost * 0.2 * (daysOwned / 365)))
    assetAccumDepr = round2(assetAccumDepr + estDepr)
  }
  const assetNetBookValue = round2(Math.max(0, assetGrossCost - assetAccumDepr))

  return {
    totalAccrualExpense,
    totalGrossExpense,
    expenseCount: activeExpenses.length,
    thisMonthAccrual,
    prevMonthAccrual,
    momChangePct,
    unpaidExpTotal,
    unpaidExpCount: unpaidExpList.length,
    unpaidApTotal,
    unpaidApCount: unpaidApList.length,
    totalOutstandingPayables,
    paidExpensesTotal,
    pendingApprovalTotal,
    pendingApprovalCount: pendingApprovalList.length,
    whtTotalPayable,
    whtCount,
    monthlyTrend,
    maxTrendValue,
    byCategory,
    byProject,
    todos,
    assetsSummary: {
      count: assetExpenses.length,
      grossCost: assetGrossCost,
      accumulatedDepreciation: assetAccumDepr,
      netBookValue: assetNetBookValue,
    },
  }
}
