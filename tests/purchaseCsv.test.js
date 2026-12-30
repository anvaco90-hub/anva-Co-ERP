import test from 'node:test'
import assert from 'node:assert/strict'
import { flowCsvRows, pendingPoCsvRows, receivedCsvRows } from '../src/lib/purchaseCsv.js'

const po = { po_no: 'PO-1', order_date: '2026-12-02', custom_vendor_name: 'ร้าน A', status: 'partial', expected_delivery_date: '2026-12-20', vat_type: 'no_vat', total_amount: 100, projects: { project_code: 'PJ-1', project_name: 'หลังคา' }, purchase_order_items: [{ quantity: 1, unit_price: 100 }] }
const pr = { pr_no: 'PR-1', request_date: '2026-12-01', status: 'pending', custom_project_name: 'งานพิเศษ' }

test('received items export the receipt, not the purchase requisition', () => {
  assert.deepEqual(receivedCsvRows([{ received_date: '2026-12-05', grn_no: 'GR-1', po_no: 'PO-1', item_name: 'สายไฟ', quantity: 2, unit: 'ม้วน', unit_cost: 50, total_value: 100, vendor_name: 'ร้าน A', project_name: 'PJ-1 หลังคา' }]), [
    { วันที่รับ: '2026-12-05', เลขที่รับ: 'GR-1', 'เลขที่ PO': 'PO-1', รายการ: 'สายไฟ', จำนวน: 2, หน่วย: 'ม้วน', 'ราคา/หน่วย': 50, มูลค่ารวม: 100, ผู้ขาย: 'ร้าน A', โครงการ: 'PJ-1 หลังคา' },
  ])
})

test('orders waiting for goods export as PO rows with the status in words', () => {
  assert.deepEqual(pendingPoCsvRows([po]), [
    { 'เลขที่ PO': 'PO-1', วันที่สั่งซื้อ: '2026-12-02', ผู้ขาย: 'ร้าน A', โครงการ: 'PJ-1 หลังคา', ยอดสุทธิ: 100, วันครบกำหนดส่ง: '2026-12-20', สถานะ: 'รับบางส่วน' },
  ])
})

test('the flow has one row per PO, and keeps a PR without a PO and a PO without a PR', () => {
  const rows = flowCsvRows([{ pr, linkedPos: [po, { ...po, po_no: 'PO-2' }] }, { pr, linkedPos: [] }, { pr: null, linkedPos: [po] }])
  assert.deepEqual(rows.map((r) => [r['เลขที่ PR'], r['สถานะ PR'], r['เลขที่ PO'], r['ยอดสุทธิ PO'], r['สถานะ PO'], r.โครงการ]), [
    ['PR-1', 'รอสั่งซื้อ', 'PO-1', 100, 'รับบางส่วน', 'งานพิเศษ'],
    ['PR-1', 'รอสั่งซื้อ', 'PO-2', 100, 'รับบางส่วน', 'งานพิเศษ'],
    ['PR-1', 'รอสั่งซื้อ', '', '', '', 'งานพิเศษ'],
    ['', '', 'PO-1', 100, 'รับบางส่วน', 'PJ-1 หลังคา'],
  ])
  assert.ok(rows.every((r) => Object.keys(r).join() === Object.keys(rows[0]).join()))
})
