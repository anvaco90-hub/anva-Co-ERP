import { computeDeliveryProgress, canRequestPurchase, canCreatePrFromQuotation } from './quotationStockCheck.js'
import { computeQuotationWorkflow, getCustomerApprovalDisplay } from './salesFlowUtils.js'
import { formatThaiDate } from './accounting.js'

const step = (num, key, title, state, badge, detail = '', docs = []) => ({ num, key, title, state, badge, detail, docs })

/** States of the 8-step chart shared by the QT, PR and PO pages. */
export function buildDocumentChain({
  quotation = null,
  prs = [],
  pos = [],
  invoices = [],
  issues = [],
  items = [],
  stockRows = [],
  stockSummary = null,
  uncoveredCount = 0,
  currentId = null,
}) {
  const flow = computeQuotationWorkflow({ quotation, prs, pos, invoices, issues, stockSummary })
  const { activePRs, activePOs, activeIssues, receivedPoCount, partialPoCount } = flow
  const hasQt = Boolean(quotation)
  const approval = getCustomerApprovalDisplay(quotation || {})
  const approved = canCreatePrFromQuotation(quotation)
  const shortage = Number(stockSummary?.shortageCount || 0)
  const hasDocs = activePRs.length > 0 || activePOs.length > 0
  const noPurchase = !hasDocs && shortage === 0

  const doc = (id, no, base) => ({ id, no, to: `${base}/${id}`, current: id === currentId })
  const prDocs = activePRs.map((p) => doc(p.id, p.pr_no, '/purchasing/pr'))
  const poDocs = activePOs.map((p) => doc(p.id, p.po_no, '/purchasing/po'))

  const salesStep = (num, key, title, state, badge, detail, docs) =>
    hasQt ? step(num, key, title, state, badge, detail, docs) : step(num, key, title, 'off', 'ไม่มีใบเสนอราคา')

  const quote = salesStep(1, 'quote', 'ใบเสนอราคา', 'done', 'เสร็จสิ้นแล้ว', '',
    hasQt ? [doc(quotation.id, quotation.quotation_no, '/quotations')] : [])

  const isSent = hasQt && quotation.status !== 'draft'
  const sent = salesStep(2, 'sent', 'ส่งลูกค้า', isSent ? 'done' : 'active', isSent ? 'ส่งลูกค้าแล้ว' : 'กำลังดำเนินการ')

  const approvedStep = salesStep(3, 'approved', 'ลูกค้าอนุมัติ',
    approval.isApproved ? 'done' : quotation?.status === 'sent' ? 'active' : 'pending',
    approval.statusShort, approval.shortLabel)

  let pr
  if (activePRs.length > 0) {
    pr = uncoveredCount > 0
      ? step(4, 'pr', 'ใบขอซื้อ (PR)', 'active', `ยังขาด ${uncoveredCount} รายการ`, '', prDocs)
      : step(4, 'pr', 'ใบขอซื้อ (PR)', 'done', `เปิดแล้ว ${activePRs.length} ใบ`, '', prDocs)
  } else if (activePOs.length > 0) {
    pr = step(4, 'pr', 'ใบขอซื้อ (PR)', 'off', 'ไม่มี PR', 'สั่งซื้อตรง')
  } else if (noPurchase) {
    pr = step(4, 'pr', 'ใบขอซื้อ (PR)', 'off', 'ไม่ต้องสั่งซื้อ')
  } else if (canRequestPurchase(quotation)) {
    pr = step(4, 'pr', 'ใบขอซื้อ (PR)', 'active', 'รอเปิด PR', `ขาดสต็อก ${shortage} รายการ`)
  } else {
    pr = step(4, 'pr', 'ใบขอซื้อ (PR)', 'pending', 'ใบเสนอราคาปิดแล้ว')
  }

  // shortcut: a partly ordered PR counts as done, compare line quantities if that misleads.
  const waitingPr = activePRs.some((r) => r.status !== 'ordered' && !activePOs.some((o) => o.pr_id === r.id))
  let po
  if (waitingPr) po = step(5, 'po', 'ใบสั่งซื้อ (PO)', 'active', 'รอเปิด PO', '', poDocs)
  else if (activePOs.length > 0) po = step(5, 'po', 'ใบสั่งซื้อ (PO)', 'done', `ออกแล้ว ${activePOs.length} ใบ`, '', poDocs)
  else if (noPurchase) po = step(5, 'po', 'ใบสั่งซื้อ (PO)', 'off', 'ไม่ต้องสั่งซื้อ')
  else po = step(5, 'po', 'ใบสั่งซื้อ (PO)', 'pending', 'ขั้นตอนถัดไป')

  let receive
  if (activePOs.length > 0) {
    const all = receivedPoCount === activePOs.length
    const some = receivedPoCount > 0 || partialPoCount > 0
    receive = step(6, 'receive', 'รับของเข้าคลัง', all ? 'done' : 'active',
      all ? 'รับครบแล้ว' : some ? 'รับบางส่วน' : 'รอรับของ', `${receivedPoCount}/${activePOs.length} PO`)
  } else if (noPurchase) {
    receive = step(6, 'receive', 'รับของเข้าคลัง', 'off', 'ไม่ต้องสั่งซื้อ')
  } else {
    receive = step(6, 'receive', 'รับของเข้าคลัง', 'pending', 'ขั้นตอนถัดไป')
  }

  const delivery = computeDeliveryProgress(items, stockRows)
  const deliveredAll = delivery.totalOrdered > 0 && delivery.totalRemaining === 0
  const issuable = Number(stockSummary?.issuableCount || 0)
  let deliver
  if (!hasQt) deliver = step(7, 'deliver', 'เบิกส่งมอบ', 'off', 'ไม่เกี่ยวข้อง')
  else if (items.length > 0 && delivery.totalOrdered === 0) deliver = step(7, 'deliver', 'เบิกส่งมอบ', 'off', 'ไม่ต้องเบิก')
  else if (deliveredAll) deliver = step(7, 'deliver', 'เบิกส่งมอบ', 'done', 'ส่งมอบครบ')
  else if (approved && (issuable > 0 || activeIssues.length > 0)) {
    deliver = step(7, 'deliver', 'เบิกส่งมอบ', 'active', delivery.isPartialDelivered ? 'ส่งบางส่วน' : 'พร้อมเบิก',
      `ส่งแล้ว ${delivery.totalIssued}/${delivery.totalOrdered}`)
  } else {
    deliver = step(7, 'deliver', 'เบิกส่งมอบ', 'pending', approved ? 'รอของเข้าสต็อก' : 'รอลูกค้าอนุมัติ')
  }

  const ar = hasQt
    ? step(8, 'ar', 'บัญชี (AR)',
        flow.step5State === 'done' ? 'done' : flow.step5State === 'pending' ? 'pending' : 'active',
        flow.step5Badge, flow.step5Detail)
    : step(8, 'ar', 'บัญชี (AR)', 'off', 'ไม่เกี่ยวข้อง')

  return [quote, sent, approvedStep, pr, po, receive, deliver, ar]
}

/**
 * The four steps of one PO in working order, plus one sentence that says what to do next.
 * rows are [label, value] pairs. An empty badge means the screen shows its usual word for that state.
 */
export function buildPoDocumentSteps({ pr = null, po, grns = [], fullyReceived = false, term = '' }) {
  const cancelled = po.status === 'cancelled'
  const received = grns.filter((g) => g.accounting_status !== 'ยกเลิก')
  const later = (state) => (cancelled ? 'off' : fullyReceived ? 'done' : state)
  const lastReceived = received.map((g) => g.received_date).sort().at(-1)

  const poStep = (num, key, title, state, badge, rows, docs = []) => ({ num, key, title, state, badge, rows, docs })

  const steps = [
    pr
      ? poStep(1, 'pr', 'ใบขอซื้อ (PR)', 'done', '', [['วันที่ขอ', formatThaiDate(pr.request_date)]], [{ id: pr.id, no: pr.pr_no, to: `/purchasing/pr/${pr.id}`, current: false }])
      : poStep(1, 'pr', 'ใบขอซื้อ (PR)', 'off', '', [['ที่มา', 'สั่งซื้อตรง ไม่มี PR']]),
    poStep(2, 'po', 'ใบสั่งซื้อ (PO)', cancelled ? 'off' : 'done', cancelled ? 'ยกเลิกแล้ว' : '', [['วันที่สั่ง', formatThaiDate(po.order_date)]], [{ id: po.id, no: po.po_no, to: `/purchasing/po/${po.id}`, current: true }]),
    poStep(3, 'receive', 'ใบรับของ (RI)', later('active'), !cancelled && !fullyReceived && received.length > 0 ? 'รับแล้วบางส่วน' : '', lastReceived ? [['รับล่าสุด', formatThaiDate(lastReceived)]] : [], received.map((g) => ({ id: g.id, no: g.grn_no, to: '/store?tab=receipts', current: false }))),
    poStep(4, 'close', 'ส่งต่อบัญชี', later('pending'), '', term ? [['เงื่อนไขจ่าย', term]] : []),
  ]
  const summary = cancelled ? 'ใบสั่งซื้อนี้ถูกยกเลิก ไม่มีขั้นตอนถัดไป'
    : fullyReceived ? 'ครบทุกขั้นตอนแล้ว'
    : received.length > 0 ? 'ขั้นตอนถัดไป: รับของส่วนที่เหลือ'
    : 'ขั้นตอนถัดไป: รับของเข้าสโตร์'
  return { steps, summary }
}
