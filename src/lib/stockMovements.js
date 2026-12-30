import { isStockIssuePosted } from './projectFinancials.js'

/**
 * Per item in/out/adjust quantities for a period, for the stock report.
 * - in: lots received (PO receipt, direct stock-in, opening). Adjustment lots are left out: a return made with
 *   adjust_stock is already in `adj` (its stock_adjustments row), and a cancel before migration 176 put the
 *   stock back as an adjustment lot that only undoes that cancelled issue.
 * - out: posted issues only. A cancelled issue is left out with its restore (176 puts the stock back into the
 *   lots it came from, so no lot shows it), which keeps every cancel net zero whichever migration it ran under.
 * - loanMoves: stock_loan_lots rows (244), + into stock, - out of it; borrowed lots are left out of `lots` because their
 *   row is here. A shortage row moved nothing.
 * - adj: qty_after - qty_before of each stock_adjustments row (returns +, write-offs -).
 */
export function stockMovementsOf({ lots = [], issues = [], adjustments = [], loanMoves = [] }) {
  const map = {}
  const row = (id) => (map[id] ||= { inQty: 0, outQty: 0, adjQty: 0 })
  for (const lot of lots) {
    if (lot?.item_id && lot.lot_type !== 'adjustment' && lot.lot_type !== 'borrow') row(lot.item_id).inQty += Number(lot.qty_received || 0)
  }
  for (const iss of issues.filter(isStockIssuePosted)) {
    for (const line of iss.stock_issue_items || []) {
      if (line?.item_id) row(line.item_id).outQty += Number(line.quantity || 0)
    }
  }
  for (const m of loanMoves) {
    if (m.is_shortage) continue
    const qty = Number(m.qty || 0)
    if (qty > 0) row(m.item_id).inQty += qty
    else row(m.item_id).outQty -= qty
  }
  for (const adj of adjustments) {
    if (adj?.item_id) row(adj.item_id).adjQty += Number(adj.qty_after || 0) - Number(adj.qty_before || 0)
  }
  return map
}
