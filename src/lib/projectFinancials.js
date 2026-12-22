import { round2 } from './tax.js'
import { BUDGET_CATEGORIES } from './projects.js'

/**
 * Check whether a document status represents a cancelled or rejected state.
 */
export function isCancelledStatus(status) {
  const s = String(status || '').trim().toLowerCase()
  return (
    s === 'ยกเลิก' ||
    s === 'cancelled' ||
    s === 'canceled' ||
    s === 'rejected' ||
    s === 'ไม่อนุมัติ'
  )
}

// stock_issues has no `status` column: approval_status is the only state. Pending never moved stock;
// rejected never did; cancelled (cancel_stock_issue, migration 162) put the stock and the cost back.
const STOCK_ISSUE_NOT_POSTED = new Set(['รออนุมัติ', 'ไม่อนุมัติ', 'ยกเลิก'])

/** True when the issue's stock and cost count (approved, or a legacy row without approval_status). */
export function isStockIssuePosted(issue) {
  return !STOCK_ISSUE_NOT_POSTED.has(issue?.approval_status)
}

/**
 * Check whether a quotation status indicates customer approval or conversion.
 */
export function isApprovedQuotationStatus(status) {
  const s = String(status || '').trim().toLowerCase()
  return (
    s.includes('approved') ||
    s.includes('ลูกค้าอนุมัติ') ||
    s.includes('accepted') ||
    s.includes('converted') ||
    s === 'won'
  )
}

/**
 * Normalize legacy short budget category names into canonical 6 categories.
 */
export function normalizeBudgetCategory(rawCat) {
  const c = String(rawCat || '').trim()
  if (!c) return BUDGET_CATEGORIES[0]
  if (BUDGET_CATEGORIES.includes(c)) return c

  if (c.includes('วัสดุ') || c.includes('อุปกรณ์')) return BUDGET_CATEGORIES[0]
  if (c.includes('แรง')) return BUDGET_CATEGORIES[1]
  if (c.includes('เครื่องจักร') || c.includes('เช่า')) return BUDGET_CATEGORIES[2]
  if (c.includes('ผู้รับเหมา')) return BUDGET_CATEGORIES[3]
  if (c.includes('สำรอง') || c.includes('ฉุกเฉิน')) return BUDGET_CATEGORIES[5]
  if (c.includes('ใช้จ่าย') || c.includes('ดำเนินการ') || c.includes('โสหุ้ย')) {
    return BUDGET_CATEGORIES[4]
  }
  return BUDGET_CATEGORIES[0]
}

/**
 * Map an expense record (`expenses`) to the matching canonical project budget category.
 */
export function resolveExpenseBudgetCategory(exp) {
  const code = String(exp?.account_code || '').trim()
  if (code.startsWith('511')) return BUDGET_CATEGORIES[0]
  if (code.startsWith('512')) return BUDGET_CATEGORIES[1]
  if (code.startsWith('514') || code.startsWith('152')) return BUDGET_CATEGORIES[2]
  if (code.startsWith('513')) return BUDGET_CATEGORIES[3]
  if (code.startsWith('52') || code.startsWith('53')) return BUDGET_CATEGORIES[4]

  const catText = `${exp?.expense_category || ''} ${exp?.description || ''}`
  if (/แรง|ช่าง/i.test(catText)) return BUDGET_CATEGORIES[1]
  if (/เครื่องจักร|เครน|รถ|เช่า/i.test(catText)) return BUDGET_CATEGORIES[2]
  if (/รับเหมา/i.test(catText)) return BUDGET_CATEGORIES[3]
  if (/วัสดุ|อุปกรณ์|สาย|ท่อ|แผง|อินเวอร์เตอร์/i.test(catText)) return BUDGET_CATEGORIES[0]
  return BUDGET_CATEGORIES[4]
}

/**
 * Inventory items a PO paid for: the line's own item_id, plus whatever its goods receipts put into stock
 * (a line edited after receipt can lose its item_id; the lot keeps it).
 */
export function poBoughtItemIdsOf(purchaseOrders = []) {
  const lines = purchaseOrders.flatMap((po) => po?.purchase_order_items || [])
  const lots = lines.flatMap((l) => l.goods_receipt_items || []).flatMap((g) => g.stock_lots || [])
  return new Set([...lines, ...lots].map((r) => r.item_id).filter(Boolean))
}

/** stock_issue_lot_usage rows (migration 175) grouped by issue_item_id. */
export function lotUsageByLine(usage = []) {
  const m = new Map()
  for (const u of usage || []) {
    if (!u?.issue_item_id) continue
    if (!m.has(u.issue_item_id)) m.set(u.issue_item_id, [])
    m.get(u.issue_item_id).push(u)
  }
  return m
}

/**
 * Split one approved issue line of a project into the quantity already paid through the project's own PO
 * (inPoQty, not costed again) and the quantity to cost at the issue price (costQty).
 * Own = lots received on this project's PO (usage lot_type 'receipt', source_project_id = project).
 * The part the usage rows do not cover (issues before migration 175, or lots short of on-hand) keeps the old
 * rule: skipped when the item was bought on the project's PO.
 */
export function splitIssueLineQty(line, { projectId = null, usage = [], bought = new Set() } = {}) {
  const qty = Number(line?.quantity) || 0
  const recorded = usage.reduce((s, u) => s + (Number(u.qty) || 0), 0)
  const own = projectId
    ? usage.filter((u) => u.lot_type === 'receipt' && u.source_project_id === projectId).reduce((s, u) => s + (Number(u.qty) || 0), 0)
    : 0
  const itemId = line?.item_id ?? line?.inventory_items?.id
  const rest = Math.max(0, qty - recorded)
  const inPoQty = round2(Math.min(qty, own + (itemId != null && bought.has(itemId) ? rest : 0)))
  return { inPoQty, costQty: round2(qty - inPoQty) }
}

/**
 * Usage rows where another project's (or an office) approved issue used lots bought on `projectId`'s PO.
 * Each is a credit to `projectId`: its PO carried the full cost, the other issue costs those units again.
 * Rows embed stock_issues(project_id, approval_status, ...).
 */
export function lotTransfersOutOf(usage = [], projectId) {
  return (usage || []).filter((u) => {
    const iss = u?.stock_issues
    return u?.lot_type === 'receipt' && projectId && u.source_project_id === projectId && iss &&
      iss.project_id !== projectId && !isCancelledStatus(iss.status) && isStockIssuePosted(iss)
  })
}

/**
 * Compute warehouse material issue cost minus returns (`stock_adjustments` where qty_after > qty_before).
 */
export function calculateStoreMaterialNetCost(stockIssues = [], stockAdjustments = [], poBoughtItemIds = new Set()) {
  // items bought on this project's POs are already counted at PO cost: counting their store issue again would double them
  const isPoBought = (id) => id != null && poBoughtItemIds.has(id)
  let issuedTotal = 0
  for (const iss of stockIssues || []) {
    if (!iss || isCancelledStatus(iss.status)) continue
    if (!isStockIssuePosted(iss)) continue
    for (const line of iss.stock_issue_items || []) {
      if (isPoBought(line?.item_id ?? line?.inventory_items?.id)) continue
      const unitCost =
        Number(line?.unit_cost) > 0
          ? Number(line.unit_cost)
          : Number(line?.inventory_items?.avg_unit_cost || 0)
      issuedTotal += (Number(line?.quantity) || 0) * unitCost
    }
  }

  let returnedTotal = 0
  for (const adj of stockAdjustments || []) {
    if (!adj) continue
    if (isPoBought(adj.item_id ?? adj.inventory_items?.id)) continue
    const diff = Number(adj.qty_after || 0) - Number(adj.qty_before || 0)
    if (diff > 0) {
      const unitCost =
        Number(adj?.unit_cost) > 0
          ? Number(adj.unit_cost)
          : Number(adj?.inventory_items?.avg_unit_cost || 0)
      returnedTotal += diff * unitCost
    }
  }

  const netStoreDelta = round2(issuedTotal - returnedTotal)

  return {
    issuedTotal: round2(issuedTotal),
    returnedTotal: round2(returnedTotal),
    netStoreDelta,
    netStoreCost: Math.max(0, netStoreDelta),
  }
}
