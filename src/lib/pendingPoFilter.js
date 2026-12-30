import { getPoDueStatus } from './poDueStatus.js'

export const PENDING_PO_SORT_OPTIONS = [
  { value: 'order_desc', label: 'PO ล่าสุด (ใหม่ → เก่า)' },
  { value: 'order_asc', label: 'PO เก่าสุด (เก่า → ใหม่)' },
  { value: 'due_asc', label: 'กำหนดส่งใกล้สุด' },
  { value: 'total_desc', label: 'ยอดรวมมาก → น้อย' },
  { value: 'vendor_asc', label: 'ผู้ขาย ก → ฮ' },
]

const sum = (items, key) => (items || []).reduce((s, it) => s + (Number(it[key]) || 0), 0)

const isPartial = (po) => {
  const received = sum(po.purchase_order_items, 'qty_received')
  return received > 0 && received < sum(po.purchase_order_items, 'quantity')
}

const DUE_CODES = {
  overdue: ['overdue'],
  soon: ['today', 'urgent'],
  no_date: ['no_date'],
}

const vendorOf = (po) => po.vendors?.vendor_name || po.custom_vendor_name || ''
const totalOf = (po) => Number(po.grand_total || po.total_amount || 0)
const dueTime = (po) => (po.expected_delivery_date ? new Date(po.expected_delivery_date).getTime() : Infinity)
const orderTime = (po) => new Date(po.order_date || 0).getTime()

const COMPARATORS = {
  order_desc: (a, b) => orderTime(b) - orderTime(a),
  order_asc: (a, b) => orderTime(a) - orderTime(b),
  due_asc: (a, b) => (dueTime(a) === dueTime(b) ? 0 : dueTime(a) < dueTime(b) ? -1 : 1),
  total_desc: (a, b) => totalOf(b) - totalOf(a),
  vendor_asc: (a, b) => vendorOf(a).localeCompare(vendorOf(b), 'th'),
}

export function filterAndSortPendingPos(pos, { status = 'all', due = 'all', sortBy = 'order_desc' } = {}) {
  const cmp = COMPARATORS[sortBy] || COMPARATORS.order_desc
  return (pos || [])
    .filter((po) => {
      if (status === 'partial' && !isPartial(po)) return false
      if (status === 'waiting' && isPartial(po)) return false
      if (due !== 'all' && !DUE_CODES[due]?.includes(getPoDueStatus(po)?.code)) return false
      return true
    })
    .sort((a, b) => cmp(a, b) || String(b.po_no || '').localeCompare(String(a.po_no || ''), undefined, { numeric: true }))
}
