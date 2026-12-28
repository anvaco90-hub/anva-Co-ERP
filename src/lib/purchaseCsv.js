// CSV rows of the purchasing tabs that are not a plain PO or PR list (exportToCSV takes the keys as headers).
import { PO_STATUS, PR_STATUS } from './purchasing.js'
import { computePoTotals } from './tax.js'

export const poAmount = (po) => computePoTotals(po, po.purchase_order_items).netPayable
export const poVendor = (po) => po.custom_vendor_name || po.vendors?.vendor_name
export const projectOf = (r) => r.custom_project_name || (r.projects ? [r.projects.project_code, r.projects.project_name].filter(Boolean).join(' ') : 'ส่วนกลางบริษัท')

export const receivedCsvRows = (items) => items.map((m) => ({
  วันที่รับ: m.received_date,
  เลขที่รับ: m.grn_no,
  'เลขที่ PO': m.po_no,
  รายการ: m.item_name,
  จำนวน: m.quantity,
  หน่วย: m.unit,
  'ราคา/หน่วย': m.unit_cost,
  มูลค่ารวม: m.total_value,
  ผู้ขาย: m.vendor_name,
  โครงการ: m.project_name,
}))

export const pendingPoCsvRows = (pos) => pos.map((p) => ({
  'เลขที่ PO': p.po_no,
  วันที่สั่งซื้อ: p.order_date,
  ผู้ขาย: poVendor(p),
  โครงการ: projectOf(p),
  ยอดสุทธิ: poAmount(p),
  วันครบกำหนดส่ง: p.expected_delivery_date,
  สถานะ: PO_STATUS[p.status]?.label || p.status,
}))

/** entries: { pr, linkedPos }, where pr is null for a PO opened without a PR. */
export const flowCsvRows = (entries) => entries.flatMap(({ pr, linkedPos }) => (linkedPos.length ? linkedPos : [null]).map((p) => ({
  'เลขที่ PR': pr?.pr_no ?? '',
  วันที่ขอ: pr?.request_date ?? '',
  'สถานะ PR': pr ? PR_STATUS[pr.status]?.label || pr.status : '',
  โครงการ: projectOf(pr || p),
  'เลขที่ PO': p?.po_no ?? '',
  วันที่สั่งซื้อ: p?.order_date ?? '',
  ผู้ขาย: (p && poVendor(p)) || '',
  'ยอดสุทธิ PO': p ? poAmount(p) : '',
  'สถานะ PO': p ? PO_STATUS[p.status]?.label || p.status : '',
})))
