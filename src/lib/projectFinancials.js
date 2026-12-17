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
 * Resolve true contract amount for a project without fake hardcoded constants.
 * Priority:
 *   1. Explicit `project.contract_amount > 0`
 *   2. Approved/accepted quotations linked to `project_id`
 *   3. Latest active (non-cancelled) quotation linked to `project_id`
 *   4. Latest active BOQ selling price (`grand_total`)
 */
export function resolveProjectContractInfo(project, quotations = [], boqs = []) {
  const explicitContract = Number(project?.contract_amount || 0)
  if (explicitContract > 0) {
    return {
      amount: round2(explicitContract),
      sourceLabel: 'มูลค่าสัญญาที่บันทึกไว้ในโครงการ',
      sourceType: 'project',
      docNo: null,
    }
  }

  const activeQuotes = (quotations || []).filter((q) => !isCancelledStatus(q?.status))
  const approvedQuotes = activeQuotes.filter((q) => isApprovedQuotationStatus(q?.status))

  if (approvedQuotes.length > 0) {
    const sumApproved = approvedQuotes.reduce(
      (s, q) => s + Number(q?.grand_total > 0 ? q.grand_total : q?.total_amount || 0),
      0
    )
    if (sumApproved > 0) {
      return {
        amount: round2(sumApproved),
        sourceLabel:
          approvedQuotes.length === 1
            ? `อ้างอิงใบเสนอราคาที่อนุมัติ (${approvedQuotes[0].quotation_no})`
            : `รวมจาก ${approvedQuotes.length} ใบเสนอราคาที่อนุมัติ`,
        sourceType: 'quotation_approved',
        docNo: approvedQuotes[0].quotation_no || null,
      }
    }
  }

  if (activeQuotes.length > 0) {
    const latestQuote = activeQuotes[0]
    const quoteAmt = Number(
      latestQuote?.grand_total > 0 ? latestQuote.grand_total : latestQuote?.total_amount || 0
    )
    if (quoteAmt > 0) {
      return {
        amount: round2(quoteAmt),
        sourceLabel: `อ้างอิงใบเสนอราคาล่าสุด (${latestQuote.quotation_no})`,
        sourceType: 'quotation_pending',
        docNo: latestQuote.quotation_no || null,
      }
    }
  }

  const activeBoqs = (boqs || []).filter((b) => !isCancelledStatus(b?.status))
  if (activeBoqs.length > 0) {
    const boqSelling = Number(activeBoqs[0]?.grand_total || 0)
    if (boqSelling > 0) {
      return {
        amount: round2(boqSelling),
        sourceLabel: `ประมาณการขายจาก ${activeBoqs[0].boq_no || 'BOQ'}`,
        sourceType: 'boq',
        docNo: activeBoqs[0].boq_no || null,
      }
    }
  }

  return {
    amount: 0,
    sourceLabel: 'ยังไม่ได้ระบุสัญญาหรือใบเสนอราคา',
    sourceType: 'none',
    docNo: null,
  }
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

/**
 * Compute warehouse material issue cost minus returns (`stock_adjustments` where qty_after > qty_before).
 */
export function calculateStoreMaterialNetCost(stockIssues = [], stockAdjustments = [], poBoughtItemIds = new Set()) {
  // items bought on this project's POs are already counted at PO cost: counting their store issue again would double them
  const isPoBought = (id) => id != null && poBoughtItemIds.has(id)
  let issuedTotal = 0
  for (const iss of stockIssues || []) {
    if (!iss || isCancelledStatus(iss.status)) continue
    if (iss.approval_status === 'รออนุมัติ' || iss.approval_status === 'ไม่อนุมัติ') continue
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
