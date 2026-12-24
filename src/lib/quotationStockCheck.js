import { normalizeName } from './contactsUtils.js'
import { isCancelledStatus } from './projectFinancials.js'
import { buildPurchaseItemsFromQuotation, computeRemainingPrItems } from './purchasingPricing.js'
import { getCustomerApprovalDisplay } from './salesFlowUtils.js'
import { round2 } from './tax.js'
import { supabase as defaultSupabase } from './supabase.js'

/**
 * Determine whether purchasing can open PRs / withdraw Store stock for a quotation.
 * Strictly gated behind customer approval (draft/sent/rejected/expired return false).
 */
export function canCreatePrFromQuotation(quotation) {
  return canRequestPurchase(quotation) && getCustomerApprovalDisplay(quotation).isApproved
}

/** PR may be opened before customer approval; only dead quotations are closed. Stock issue and billing keep canCreatePrFromQuotation. */
export function canRequestPurchase(quotation) {
  return Boolean(quotation) && !isCancelledStatus(quotation.status) && quotation.status !== 'expired'
}

const SERVICE_UNITS = new Set([
  'งาน',
  'watt',
  'w',
  'kw',
  'kwp',
  'เหมา',
  'lot',
  'ls',
  'ครั้ง',
  'จุด',
  'ระบบ',
  'job',
  'service',
])

const SERVICE_KEYWORDS = [
  'ค่าแรง',
  'ค่าบริการ',
  'ค่าติดตั้ง',
  'ค่าดำเนินการ',
  'ค่าสำรวจ',
  'ค่าออกแบบ',
  'ค่าขนส่ง',
  'installation',
  'commissioning',
  'labor',
  'labour',
  'service fee',
]

/**
 * ตรวจว่ารายการในใบเสนอราคาเป็นหมวดค่าแรงหรือค่าบริการ (ข้ามการเช็กสต็อกคลังสินค้า)
 * @param {object} item
 * @returns {boolean}
 */
export function isServiceOrLaborItem(item) {
  if (!item || typeof item !== 'object') return false
  const unit = String(item.unit || '').trim().toLowerCase()
  if (unit && SERVICE_UNITS.has(unit)) return true

  const name = normalizeName(item.item_name)
  if (!name) return false
  return SERVICE_KEYWORDS.some((kw) => name.includes(kw))
}

/**
 * รวมจำนวนสินค้าที่เคยเบิกออกจากสโตร์ส่งมอบลูกค้าไปแล้ว (อ้างอิงตาม item_id)
 * ใช้หักลบเพื่อไม่ให้เบิกซ้ำหรือสั่งซื้อเกินยอดขาย
 * นับใบที่รออนุมัติด้วย (ขอเบิกไปแล้ว) แต่ไม่นับใบที่ไม่อนุมัติ
 */
export function buildIssuedQtyByItemId(issues = []) {
  const map = new Map()
  for (const iss of issues || []) {
    // ไม่อนุมัติ / ยกเลิก (162 คืนสต็อกแล้ว) = ไม่ได้เบิกออกไป
    if (isCancelledStatus(iss?.approval_status)) continue
    for (const it of iss?.stock_issue_items || []) {
      if (!it?.item_id) continue
      const cur = map.get(it.item_id) || 0
      map.set(it.item_id, round2(cur + Math.max(0, Number(it.quantity) || 0)))
    }
  }
  return map
}

/** ตัดสต็อกแล้วจริงเฉพาะใบที่อนุมัติ (079: ค่าเริ่มต้น 'อนุมัติแล้ว') ใช้กับต้นทุนและรายงาน */
// defined in projectFinancials.js (a leaf module) so cost helpers share it without an import cycle
export { isStockIssuePosted } from './projectFinancials.js'

/**
 * เทียบรายการใบเสนอราคากับยอดคงเหลือจริงใน `inventory_items.qty_on_hand` รายบรรทัด
 * หากส่ง `alreadyIssuedQtyByItemId` มาด้วย ระบบจะหักยอดที่เคยเบิกส่งมอบลูกค้าไปแล้วออกก่อน
 * (เช่น ขาย 5 เบิกไปแล้ว 4 -> ต้องการเพิ่มอีก 1, ถ้าสโตร์มี 0 -> ขาดแค่ 1 ไม่ใช่ 5)
 * @param {Array} quotationItems
 * @param {Array} inventoryItems
 * @param {Map|Object} alreadyIssuedQtyByItemId
 * @returns {Array}
 */
export function checkQuotationStock(
  quotationItems = [],
  inventoryItems = [],
  alreadyIssuedQtyByItemId = new Map()
) {
  const invById = new Map()
  const invByName = new Map()

  for (const inv of inventoryItems || []) {
    if (!inv) continue
    if (inv.id && !invById.has(inv.id)) invById.set(inv.id, inv)
    const key = normalizeName(inv.item_name)
    if (key && !invByName.has(key)) invByName.set(key, inv)
  }

  const remainingIssuedById = new Map()
  if (alreadyIssuedQtyByItemId instanceof Map) {
    for (const [k, v] of alreadyIssuedQtyByItemId.entries()) {
      remainingIssuedById.set(k, Math.max(0, Number(v) || 0))
    }
  } else if (alreadyIssuedQtyByItemId && typeof alreadyIssuedQtyByItemId === 'object') {
    for (const [k, v] of Object.entries(alreadyIssuedQtyByItemId)) {
      remainingIssuedById.set(k, Math.max(0, Number(v) || 0))
    }
  }

  return (quotationItems || []).map((qItem) => {
    const itemName = String(qItem?.item_name || '').trim()
    const unit = String(qItem?.unit || '').trim()
    const totalOrdered = Math.max(0, round2(Number(qItem?.quantity) || 0))
    const trackedInvById = qItem?.item_id ? invById.get(qItem.item_id) || null : null

    if (!trackedInvById && isServiceOrLaborItem(qItem)) {
      return {
        quotationItemId: qItem?.id || null,
        itemName,
        unit,
        needed: totalOrdered,
        totalOrdered,
        alreadyIssued: 0,
        inStock: null,
        issueQty: 0,
        shortfall: 0,
        status: 'service',
        itemId: null,
        itemCode: null,
        inventoryUnit: null,
      }
    }

    const inv = trackedInvById || invByName.get(normalizeName(itemName)) || null

    if (!inv) {
      return {
        quotationItemId: qItem?.id || null,
        itemName,
        unit,
        needed: totalOrdered,
        totalOrdered,
        alreadyIssued: 0,
        inStock: 0,
        issueQty: 0,
        shortfall: totalOrdered,
        status: 'not_in_inventory',
        itemId: null,
        itemCode: null,
        inventoryUnit: null,
      }
    }

    const availIssued = Number(remainingIssuedById.get(inv.id) || 0)
    const alreadyIssued = Math.min(totalOrdered, round2(Math.max(0, availIssued)))
    if (availIssued > 0) {
      remainingIssuedById.set(inv.id, round2(Math.max(0, availIssued - alreadyIssued)))
    }

    const needed = Math.max(0, round2(totalOrdered - alreadyIssued))
    const inStock = Math.max(0, round2(Number(inv.qty_on_hand) || 0))
    const issueQty = round2(Math.min(needed, inStock))
    const shortfall = round2(Math.max(0, needed - inStock))

    let status = 'out_of_stock'
    if (needed <= 0 || inStock >= needed) {
      status = 'enough'
    } else if (inStock > 0) {
      status = 'partial'
    }

    return {
      quotationItemId: qItem?.id || null,
      itemName,
      unit,
      needed,
      totalOrdered,
      alreadyIssued,
      inStock,
      issueQty,
      shortfall,
      status,
      itemId: inv.id || null,
      itemCode: inv.item_code || null,
      inventoryUnit: inv.unit || null,
    }
  })
}

/**
 * สรุปจำนวนรายการตามสถานะสต็อก
 * @param {Array} stockRows
 */
export function summarizeQuotationStock(stockRows = []) {
  const rows = stockRows || []
  let enoughCount = 0
  let partialCount = 0
  let outOfStockCount = 0
  let notInInventoryCount = 0
  let serviceCount = 0
  let issuableCount = 0
  let owedCount = 0

  for (const row of rows) {
    if (!row) continue
    if (row.status === 'enough') enoughCount += 1
    else if (row.status === 'partial') partialCount += 1
    else if (row.status === 'out_of_stock') outOfStockCount += 1
    else if (row.status === 'not_in_inventory') notInInventoryCount += 1
    else if (row.status === 'service') serviceCount += 1

    if (Number(row.issueQty) > 0) issuableCount += 1
    // store-tracked lines the customer is still owed (lines with no store item cannot be judged)
    if (Number(row.needed) > 0 && row.status !== 'service' && row.status !== 'not_in_inventory') owedCount += 1
  }

  return {
    totalItems: rows.length,
    totalChecked: rows.length - serviceCount,
    enoughCount,
    partialCount,
    outOfStockCount,
    notInInventoryCount,
    serviceCount,
    shortageCount: partialCount + outOfStockCount + notInInventoryCount,
    issuableCount,
    owedCount,
  }
}

/**
 * สร้างรายการสำหรับเปิด PR เฉพาะรายการที่สต็อกไม่พอ (shortfall = needed - qty_on_hand)
 * ข้ามรายการที่สต็อกพอและรายการค่าแรง/บริการ โดยใช้ตรรกะราคาต้นทุนเดิมจาก purchasingPricing.js
 */
export function buildShortfallPrItems({
  quotation = {},
  quotationItems = [],
  boqItems = [],
  inventoryItems = [],
  alreadyIssuedQtyByItemId = new Map(),
  mode = 'cost_baseline',
}) {
  const stockRows = checkQuotationStock(quotationItems, inventoryItems, alreadyIssuedQtyByItemId)
  const shortagePairs = []

  ;(quotationItems || []).forEach((qIt, idx) => {
    const stock = stockRows[idx]
    if (stock && stock.shortfall > 0) {
      shortagePairs.push({ qIt, stock })
    }
  })

  if (shortagePairs.length === 0) return []

  const pricedRows = buildPurchaseItemsFromQuotation({
    quotation,
    quotationItems: shortagePairs.map((p) => p.qIt),
    boqItems,
    inventoryItems,
    mode,
  })

  return pricedRows.map((row, idx) => {
    const { stock } = shortagePairs[idx]
    return {
      ...row,
      quantity: String(stock.shortfall),
      neededQty: stock.needed,
      inStockQty: stock.inStock,
      shortfallQty: stock.shortfall,
      stockStatus: stock.status,
    }
  })
}

/**
 * สร้างรายการสำหรับหน้าเบิกของ (/store/issue/new) จากยอดที่พร้อมเบิกในคลัง
 * รวมรายการที่มี item_id เดียวกัน, หักยอดที่เคยเบิกไปแล้ว (ป้องกันการเบิกซ้ำ/เบิกเกิน),
 * และคุมจำนวนไม่ให้เกิน qty_on_hand ที่เป็นจำนวนเต็ม
 */
export function buildIssuableStockLines(
  quotationItems = [],
  inventoryItems = [],
  alreadyIssuedQtyByItemId = new Map()
) {
  const stockRows = checkQuotationStock(quotationItems, inventoryItems, alreadyIssuedQtyByItemId)
  const aggregated = new Map()

  for (const row of stockRows) {
    // needed หักยอดที่เบิกแล้วมาแล้ว: 0 = เบิกจ่ายส่งมอบครบแล้ว ล็อกไม่ให้เบิกซ้ำ!
    if (!row?.itemId || !(row.inStock > 0) || !(row.needed > 0)) continue
    const maxWholeStock = Math.floor(row.inStock)
    if (maxWholeStock <= 0) continue

    const existing = aggregated.get(row.itemId)
    if (existing) {
      existing.needed = round2(existing.needed + row.needed)
      existing.qty = Math.min(Math.round(existing.needed), maxWholeStock)
    } else {
      const qty = Math.min(Math.round(row.needed), maxWholeStock)
      if (qty > 0) {
        aggregated.set(row.itemId, { item_id: row.itemId, needed: row.needed, maxWholeStock, qty })
      }
    }
  }

  return Array.from(aggregated.values()).map(({ item_id, qty }) => ({
    item_id,
    quantity: String(qty),
  }))
}

/**
 * Group positive remaining `stock_lots` rows by `item_id` and source project (or central store).
 * Keeps zero-quantity lots out and puts project-originated lots before central store stock.
 */
export function summarizeItemLotSources(stockLots = []) {
  const byItem = {}
  for (const lot of stockLots || []) {
    const itemId = lot?.item_id
    const qty = Number(lot?.qty_remaining || 0)
    if (!itemId || !(qty > 0)) continue

    const projectId = lot?.source_project_id || null
    const proj = Array.isArray(lot?.projects) ? lot.projects[0] : lot?.projects
    const isCentral = !projectId
    const key = isCentral ? '__central__' : String(projectId)

    if (!byItem[itemId]) byItem[itemId] = new Map()
    const existing = byItem[itemId].get(key)
    if (existing) {
      existing.qty = Math.round((existing.qty + qty) * 1000) / 1000
    } else {
      byItem[itemId].set(key, {
        projectId,
        projectCode: isCentral ? null : proj?.project_code || null,
        projectName: isCentral ? 'คลังกลาง' : proj?.project_name || proj?.project_code || 'โครงการอื่น',
        qty: Math.round(qty * 1000) / 1000,
        isCentral,
      })
    }
  }

  const result = {}
  for (const [itemId, map] of Object.entries(byItem)) {
    result[itemId] = Array.from(map.values()).sort((a, b) => {
      if (a.isCentral !== b.isCentral) return a.isCentral ? 1 : -1
      return b.qty - a.qty
    })
  }
  return result
}

/**
 * Subtract item quantities already requested on existing active PRs for the same quotation
 * from computed shortfall PR items so duplicate PR lines are avoided.
 */
export function summarizeQuotationPrCoverage(shortfallItems = [], existingPrItems = []) {
  const requestedByName = new Map()

  for (const prItem of existingPrItems || []) {
    const key = normalizeName(prItem?.item_name)
    const qty = Math.max(0, Number(prItem?.quantity || 0))
    if (!key || !(qty > 0)) continue

    const entry = requestedByName.get(key) || { qty: 0, prNos: new Set() }
    entry.qty = Math.round((entry.qty + qty) * 1000) / 1000
    if (prItem?.pr_no) entry.prNos.add(String(prItem.pr_no).trim())
    requestedByName.set(key, entry)
  }

  const uncoveredItems = []
  let coveredCount = 0
  const coverageByName = new Map()

  for (const sItem of shortfallItems || []) {
    const key = normalizeName(sItem?.item_name)
    const needed = Math.max(0, Number(sItem?.quantity || 0))
    if (!key || !(needed > 0)) continue

    const reqEntry = requestedByName.get(key)
    const requestedQty = reqEntry ? reqEntry.qty : 0
    const uncoveredQty = Math.round(Math.max(0, needed - requestedQty) * 1000) / 1000
    const isFullyCovered = uncoveredQty <= 0
    const prNos = reqEntry ? Array.from(reqEntry.prNos) : []

    coverageByName.set(key, {
      requestedQty,
      uncoveredQty,
      isFullyCovered,
      prNos,
    })

    if (isFullyCovered) {
      coveredCount += 1
    } else {
      uncoveredItems.push({
        ...sItem,
        quantity: String(uncoveredQty),
        alreadyRequestedQty: Math.round(Math.min(needed, requestedQty) * 1000) / 1000,
      })
    }
  }

  const getItemCoverage = (itemName) => {
    const key = normalizeName(itemName)
    if (!key) {
      return { requestedQty: 0, uncoveredQty: 0, isFullyCovered: false, prNos: [] }
    }
    if (coverageByName.has(key)) {
      return coverageByName.get(key)
    }
    const reqEntry = requestedByName.get(key)
    if (reqEntry) {
      return {
        requestedQty: reqEntry.qty,
        uncoveredQty: 0,
        isFullyCovered: true,
        prNos: Array.from(reqEntry.prNos),
      }
    }
    return { requestedQty: 0, uncoveredQty: 0, isFullyCovered: false, prNos: [] }
  }

  return {
    uncoveredItems,
    uncoveredCount: uncoveredItems.length,
    coveredCount,
    getItemCoverage,
  }
}

/**
 * ตัดสต็อกสินค้าจากสโตร์ส่งมอบลูกค้าโดยตรง (งานขาย)
 * เบิกจ่ายตามยอดที่พร้อมเบิก (หักยอดที่เคยเบิกไปแล้ว) และลงบันทึกบัญชี GL + FIFO Stock Lots ทันที
 */
export async function executeQuotationDirectStockIssue({
  quotation,
  quotationItems = [],
  inventoryItems = [],
  alreadyIssuedQtyByItemId = new Map(),
  client = defaultSupabase,
}) {
  if (!quotation?.id) throw new Error('ไม่พบข้อมูลใบเสนอราคา')

  const lines = buildIssuableStockLines(quotationItems, inventoryItems, alreadyIssuedQtyByItemId)
  if (!lines || lines.length === 0) {
    const goods = checkQuotationStock(quotationItems, inventoryItems, alreadyIssuedQtyByItemId).filter((r) => r.status !== 'service')
    if (goods.length > 0 && goods.every((r) => r.needed <= 0)) {
      return { ok: false, reason: 'already_delivered', message: 'มีใบเบิกครบตามใบเสนอราคาแล้ว (รวมใบที่รออนุมัติ) ไม่ต้องเบิกเพิ่ม', lineCount: 0, totalQty: 0 }
    }
    return {
      ok: false,
      reason: 'no_issuable_lines',
      message: 'ไม่มีสินค้าที่พร้อมเบิกตัดสต็อกในสโตร์ (อาจส่งมอบครบแล้วหรือสต็อกเป็น 0)',
      lineCount: 0,
      totalQty: 0,
    }
  }

  const payload = lines.map((l) => ({
    item_id: l.item_id,
    quantity: Math.max(1, Math.round(Number(l.quantity) || 0)),
  }))

  const cust = String(quotation.customer_name || 'ลูกค้า').trim()
  const targetSummary = `งานขายส่งมอบลูกค้า (${cust})${quotation.quotation_no ? ` [QT: ${quotation.quotation_no}]` : ''}`
  const formattedNotes = `[ปลายทาง: ${targetSummary} | เหตุผล: ขายสินค้า / ส่งมอบให้ลูกค้า] เบิกจ่ายสินค้าส่งมอบลูกค้าตามใบเสนอราคา ${quotation.quotation_no || ''}`.trim()

  const issueArgs = {
    p_project_id: quotation.project_id || null,
    p_items: payload,
    p_notes: formattedNotes,
    p_issue_target: 'customer',
    p_issue_reason: 'ขายสินค้า / ส่งมอบให้ลูกค้า',
    p_target_location: cust || null,
  }
  let res = await client.rpc('confirm_stock_issue', { ...issueArgs, p_require_approval: false })
  // PGRST202 = DB ที่ยังไม่รัน 079 (ไม่มี p_require_approval); error อื่นห้าม retry เพราะจะได้ใบ "รออนุมัติ"
  if (res.error?.code === 'PGRST202') res = await client.rpc('confirm_stock_issue', issueArgs)
  if (res.error) throw new Error(res.error.message)
  const createdIssueId = res.data || null

  const totalQty = payload.reduce((sum, l) => sum + l.quantity, 0)
  return {
    ok: true,
    issueId: createdIssueId,
    lineCount: payload.length,
    totalQty,
    message: `เบิกจ่ายตัดสต็อกส่งมอบลูกค้าเรียบร้อยแล้ว (${payload.length} รายการ, รวม ${totalQty} ชิ้น)`,
  }
}

/**
 * What is still on the way for a quotation: PO quantity not yet received (received goods are already in qty_on_hand),
 * plus the part of each active PR that no PO has taken.
 */
export function listOrderedItems({ prs = [], pos = [] } = {}) {
  const activePos = (pos || []).filter((po) => po && !isCancelledStatus(po.status))
  const openPrs = (prs || []).filter((pr) => pr && !isCancelledStatus(pr.status))
  const onTheWay = activePos.flatMap((po) =>
    (po.purchase_order_items || []).map((i) => ({
      ...i,
      quantity: Math.max(0, round2(Number(i.quantity || 0) - Number(i.qty_received || 0))),
      pr_no: po.po_no,
    }))
  )
  const notYetOrdered = openPrs.flatMap((pr) => {
    const taken = activePos.filter((po) => po.pr_id === pr.id).flatMap((po) => po.purchase_order_items || [])
    return computeRemainingPrItems(pr.purchase_requisition_items || [], taken).items.map((i) => ({ ...i, pr_no: pr.pr_no }))
  })
  return [...onTheWay, ...notYetOrdered].filter((i) => Number(i.quantity) > 0)
}

export function computeDeliveryProgress(items = [], stockRows = []) {
  let ordered = 0
  let issued = 0
  ;(items || []).forEach((it, idx) => {
    const stock = stockRows[idx]
    if (!stock || stock.status === 'service') return
    const qty = Math.max(0, Number(it?.quantity || 0))
    ordered += qty
    issued += Math.min(qty, Number(stock.alreadyIssued || 0))
  })
  const totalRemaining = Math.max(0, round2(ordered - issued))
  return {
    totalOrdered: round2(ordered),
    totalIssued: round2(issued),
    totalRemaining,
    isPartialDelivered: issued > 0 && totalRemaining > 0,
  }
}

/** What a quotation is still short of, after stock issued to it and everything already on a PR or PO. */
export function computeQuotationShortfall({ quotation, items = [], boqItems = [], inventoryItems = [], linkedDocs = {} }) {
  const alreadyIssuedQtyByItemId = buildIssuedQtyByItemId(linkedDocs.issues || [])
  const stockRows = checkQuotationStock(items, inventoryItems, alreadyIssuedQtyByItemId)
  const shortfallItems = buildShortfallPrItems({
    quotation: quotation || {},
    quotationItems: items,
    boqItems,
    inventoryItems,
    alreadyIssuedQtyByItemId,
    mode: 'cost_baseline',
  })
  const orderedItems = listOrderedItems(linkedDocs)
  return {
    alreadyIssuedQtyByItemId,
    stockRows,
    stockSummary: summarizeQuotationStock(stockRows),
    shortfallItems,
    orderedItems,
    prCoverage: summarizeQuotationPrCoverage(shortfallItems, orderedItems),
  }
}
