import { poQtyOf, preVat, siteCostLines, stockRowsOf } from './jobCostSheet.js'

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export const THAI_MONTH_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
]

const isCancelled = (status) => {
  const s = String(status || '').trim().toLowerCase()
  return s === 'cancelled' || s === 'canceled' || s === 'void' || s.includes('ยกเลิก')
}

const matchesYearMonth = (isoDate, year, month) => {
  if (!isoDate) return false
  const str = String(isoDate).slice(0, 10)
  const [y, m] = str.split('-').map(Number)
  if (!y || y !== Number(year)) return false
  if (month !== 'ALL' && Number(month) > 0 && m !== Number(month)) return false
  return true
}

export function buildMonthlyJobCostRows({
  year,
  month = 'ALL',
  projects = [],
  purchaseOrders = [],
  expenses = [],
  stockIssues = [],
  stockAdjustments = [],
  salesInvoices = [],
  taxReceipts = [],
  creditNotes = [],
  lotUsage = [],
  stockIns = [],
  fleet = [],
  laborLines = [],
  retentionPayments = [],
  payrollEntries = [],
  officeByProject = new Map(),
}) {
  const map = new Map()
  const ensureRow = (p) => {
    if (!p?.id) return null
    if (!map.has(p.id)) {
      map.set(p.id, {
        project_id: p.id,
        project_code: p.project_code || '-',
        project_name: p.project_name || 'ไม่ระบุชื่อโครงการ',
        revenue: 0,
        poCost: 0,
        expenseCost: 0,
        storeIssued: 0,
        storeReturned: 0,
        storeTransferredOut: 0,
        storeNetCost: 0,
        laborCost: 0,
        officeCost: 0,
        totalCost: 0,
        grossProfit: 0,
        marginPct: 0,
      })
    }
    return map.get(p.id)
  }

  for (const p of projects || []) ensureRow(p)

  for (const inv of salesInvoices || []) {
    if (!inv?.project_id || isCancelled(inv.status)) continue
    if (!matchesYearMonth(inv.issue_date || inv.created_at, year, month)) continue
    const row = map.get(inv.project_id)
    if (row) row.revenue = round2(row.revenue + preVat(inv))
  }

  // a cash sale is a receipt without a BL; the receipt of a BL only collects revenue counted above
  for (const rc of taxReceipts || []) {
    if (!rc?.project_id || rc.billing_id || isCancelled(rc.status)) continue
    if (!matchesYearMonth(rc.issue_date || rc.created_at, year, month)) continue
    const row = map.get(rc.project_id)
    if (row) row.revenue = round2(row.revenue + preVat(rc))
  }

  // a credit note lowers revenue in the month it is issued, not the month of its invoice.
  // It must name a BL (invoice_id) or a cash sale (tax_receipt_id), the two sources of revenue above.
  for (const cn of creditNotes || []) {
    if (!cn?.project_id || !(cn.invoice_id || cn.tax_receipt_id) || isCancelled(cn.status)) continue
    if (!matchesYearMonth(cn.issue_date || cn.created_at, year, month)) continue
    const row = map.get(cn.project_id)
    if (row) row.revenue = round2(row.revenue - preVat(cn))
  }

  for (const po of purchaseOrders || []) {
    if (!po?.project_id || isCancelled(po.status)) continue
    if (!matchesYearMonth(po.order_date || po.created_at, year, month)) continue
    const row = map.get(po.project_id)
    if (row) row.poCost = round2(row.poCost + preVat(po))
  }

  // 177: direct stock-in (no PO) with a project is that project's purchase, in the month of its journal
  for (const j of stockIns || []) {
    if (!j?.project_id || j.accounting_status !== 'อนุมัติแล้ว') continue
    if (!matchesYearMonth(j.entry_date, year, month)) continue
    const row = map.get(j.project_id)
    if (row) row.poCost = round2(row.poCost + (j.journal_entry_lines || []).reduce((s, l) => s + Number(l.debit || 0), 0))
  }

  for (const exp of expenses || []) {
    if (!exp?.project_id || exp?.po_id || isCancelled(exp.status)) continue
    if (!matchesYearMonth(exp.expense_date || exp.created_at, year, month)) continue
    const row = map.get(exp.project_id)
    if (row) row.expenseCost = round2(row.expenseCost + preVat(exp))
  }

  // Same rule as the project cost sheet (lots first, then the PO quantity), including the credit for own PO lots
  // used by another project. Split over all dates first, then keep the month, so the PO quantity is used only once.
  for (const row of map.values()) {
    const id = row.project_id
    const poQty = poQtyOf((purchaseOrders || []).filter((po) => po?.project_id === id && !isCancelled(po.status)))
    const stock = stockRowsOf(
      (stockIssues || []).filter((i) => i?.project_id === id),
      (stockAdjustments || []).filter((x) => x?.source_project_id === id),
      poQty,
      id,
      lotUsage || [],
      lotUsage || []
    )
    for (const r of stock) {
      if (r.inPo || !matchesYearMonth(r.date, year, month)) continue
      if (r.kind === 'issue') row.storeIssued = round2(row.storeIssued + r.amount)
      else if (r.kind === 'return') row.storeReturned = round2(row.storeReturned - r.amount)
      else row.storeTransferredOut = round2(row.storeTransferredOut - r.amount)
    }
  }

  // fleet card, paid daily labour, retention payments and payroll
  for (const l of siteCostLines({ fleet, laborLines, retentionPayments, payrollEntries })) {
    const row = map.get(l.project_id)
    if (row && matchesYearMonth(l.date, year, month)) row.laborCost = round2(row.laborCost + l.amount)
  }

  // office expenses and salaries shared by site days, per 'YYYY-MM'
  for (const row of map.values()) {
    for (const [ym, amount] of Object.entries(officeByProject.get(row.project_id)?.months || {})) {
      if (matchesYearMonth(`${ym}-01`, year, month)) row.officeCost = round2(row.officeCost + amount)
    }
  }

  const rows = []
  for (const r of map.values()) {
    // negative in a month that only returned stock issued earlier, or whose PO lots went to another project
    r.storeNetCost = round2(r.storeIssued - r.storeReturned - r.storeTransferredOut)
    r.totalCost = round2(r.poCost + r.expenseCost + r.storeNetCost + r.laborCost + r.officeCost)
    r.grossProfit = round2(r.revenue - r.totalCost)
    r.marginPct = r.revenue > 0 ? round2((r.grossProfit / r.revenue) * 100) : 0
    if (r.revenue !== 0 || r.totalCost !== 0 || r.storeNetCost !== 0) {
      rows.push(r)
    }
  }

  return rows.sort((a, b) => b.totalCost - a.totalCost || b.revenue - a.revenue)
}

export function buildMonthlyTrendForProject({
  year,
  projectId = 'ALL',
  projects = [],
  purchaseOrders = [],
  expenses = [],
  stockIssues = [],
  stockAdjustments = [],
  salesInvoices = [],
  taxReceipts = [],
  creditNotes = [],
  lotUsage = [],
  stockIns = [],
  fleet = [],
  laborLines = [],
  retentionPayments = [],
  payrollEntries = [],
  officeByProject = new Map(),
}) {
  const targetProjects =
    projectId === 'ALL' ? projects : (projects || []).filter((p) => p.id === projectId)

  return THAI_MONTH_SHORT.map((label, idx) => {
    const monthNum = idx + 1
    const rows = buildMonthlyJobCostRows({
      year,
      month: monthNum,
      projects: targetProjects,
      purchaseOrders,
      expenses,
      stockIssues,
      stockAdjustments,
      salesInvoices,
      taxReceipts,
      creditNotes,
      lotUsage,
      stockIns,
      fleet,
      laborLines,
      retentionPayments,
      payrollEntries,
      officeByProject,
    })

    const revenue = round2(rows.reduce((s, r) => s + r.revenue, 0))
    const poCost = round2(rows.reduce((s, r) => s + r.poCost, 0))
    const expenseCost = round2(rows.reduce((s, r) => s + r.expenseCost, 0))
    const storeNetCost = round2(rows.reduce((s, r) => s + r.storeNetCost, 0))
    const laborCost = round2(rows.reduce((s, r) => s + r.laborCost, 0))
    const officeCost = round2(rows.reduce((s, r) => s + r.officeCost, 0))
    const totalCost = round2(poCost + expenseCost + storeNetCost + laborCost + officeCost)
    const grossProfit = round2(revenue - totalCost)
    const marginPct = revenue > 0 ? round2((grossProfit / revenue) * 100) : 0

    return {
      month: monthNum,
      label,
      revenue,
      poCost,
      expenseCost,
      storeNetCost,
      laborCost,
      officeCost,
      totalCost,
      grossProfit,
      marginPct,
    }
  })
}
