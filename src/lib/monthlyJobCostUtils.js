import { isStockIssuePosted, lotUsageByLine, poBoughtItemIdsOf, splitIssueLineQty } from './projectFinancials.js'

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

// 175: the part of a line taken from the project's own PO lots is already in its PO cost
const sumIssueItems = (iss, bought, usageByLine) =>
  (iss?.stock_issue_items || []).reduce((sum, line) => {
    const { costQty } = splitIssueLineQty(line, { projectId: iss.project_id, usage: usageByLine.get(line?.id) || [], bought: bought || new Set() })
    const unitCost =
      Number(line?.unit_cost) > 0 ? Number(line.unit_cost) : Number(line?.inventory_items?.avg_unit_cost || 0)
    return sum + costQty * unitCost
  }, 0)

export function buildMonthlyJobCostRows({
  year,
  month = 'ALL',
  projects = [],
  purchaseOrders = [],
  expenses = [],
  stockIssues = [],
  stockAdjustments = [],
  salesInvoices = [],
  lotUsage = [],
  stockIns = [],
}) {
  const map = new Map()
  const usageByLine = lotUsageByLine(lotUsage)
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
        totalCost: 0,
        grossProfit: 0,
        marginPct: 0,
      })
    }
    return map.get(p.id)
  }

  for (const p of projects || []) ensureRow(p)

  // items bought on a project's POs (any month) are already in its PO cost
  const poBought = new Map()
  for (const po of purchaseOrders || []) {
    if (!po?.project_id || isCancelled(po.status)) continue
    poBought.set(po.project_id, new Set([...(poBought.get(po.project_id) || []), ...poBoughtItemIdsOf([po])]))
  }

  for (const inv of salesInvoices || []) {
    if (!inv?.project_id || isCancelled(inv.status)) continue
    if (!matchesYearMonth(inv.issue_date || inv.created_at, year, month)) continue
    const row = map.get(inv.project_id)
    if (row) row.revenue = round2(row.revenue + Number(inv.total_amount || 0))
  }

  for (const po of purchaseOrders || []) {
    if (!po?.project_id || isCancelled(po.status)) continue
    if (!matchesYearMonth(po.order_date || po.created_at, year, month)) continue
    const row = map.get(po.project_id)
    if (row) {
      const amt = Number(po.grand_total > 0 ? po.grand_total : po.total_amount || 0)
      row.poCost = round2(row.poCost + amt)
    }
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
    if (row) row.expenseCost = round2(row.expenseCost + Number(exp.total_amount || 0))
  }

  for (const iss of stockIssues || []) {
    if (!iss?.project_id || isCancelled(iss.status)) continue
    if (!isStockIssuePosted(iss)) continue
    if (!matchesYearMonth(iss.issue_date || iss.created_at, year, month)) continue
    const row = map.get(iss.project_id)
    if (row) row.storeIssued = round2(row.storeIssued + sumIssueItems(iss, poBought.get(iss.project_id), usageByLine))
  }

  for (const adj of stockAdjustments || []) {
    if (!adj?.source_project_id) continue
    const delta = Number(adj.qty_after || 0) - Number(adj.qty_before || 0)
    if (delta <= 0) continue
    if (poBought.get(adj.source_project_id)?.has(adj.item_id ?? adj.inventory_items?.id)) continue
    if (!matchesYearMonth(adj.created_at, year, month)) continue
    const row = map.get(adj.source_project_id)
    if (row) {
      const uc = Number(adj.unit_cost) > 0 ? Number(adj.unit_cost) : Number(adj.inventory_items?.avg_unit_cost || 0)
      row.storeReturned = round2(row.storeReturned + delta * uc)
    }
  }

  // 175: a project's PO lots used by another project's (or office) approved issue: credit the buying project,
  // in the month of that issue, at the lot cost
  for (const u of lotUsage || []) {
    const iss = u?.stock_issues
    if (u?.lot_type !== 'receipt' || !u.source_project_id || !iss || iss.project_id === u.source_project_id) continue
    if (isCancelled(iss.status) || !isStockIssuePosted(iss)) continue
    if (!matchesYearMonth(iss.issue_date || iss.created_at, year, month)) continue
    const row = map.get(u.source_project_id)
    if (row) row.storeTransferredOut = round2(row.storeTransferredOut + Number(u.qty || 0) * Number(u.lot_unit_cost || 0))
  }

  const rows = []
  for (const r of map.values()) {
    // the credit is not clamped at 0: it gives back PO cost, not store cost
    r.storeNetCost = round2(Math.max(0, r.storeIssued - r.storeReturned) - r.storeTransferredOut)
    r.totalCost = round2(r.poCost + r.expenseCost + r.storeNetCost)
    r.grossProfit = round2(r.revenue - r.totalCost)
    r.marginPct = r.revenue > 0 ? round2((r.grossProfit / r.revenue) * 100) : 0
    if (r.revenue > 0 || r.totalCost > 0) {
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
  lotUsage = [],
  stockIns = [],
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
      lotUsage,
      stockIns,
    })

    const revenue = round2(rows.reduce((s, r) => s + r.revenue, 0))
    const poCost = round2(rows.reduce((s, r) => s + r.poCost, 0))
    const expenseCost = round2(rows.reduce((s, r) => s + r.expenseCost, 0))
    const storeNetCost = round2(rows.reduce((s, r) => s + r.storeNetCost, 0))
    const totalCost = round2(poCost + expenseCost + storeNetCost)
    const grossProfit = round2(revenue - totalCost)
    const marginPct = revenue > 0 ? round2((grossProfit / revenue) * 100) : 0

    return {
      month: monthNum,
      label,
      revenue,
      poCost,
      expenseCost,
      storeNetCost,
      totalCost,
      grossProfit,
      marginPct,
    }
  })
}
